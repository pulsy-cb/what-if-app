import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';

import { loadConfig } from '../dist/orchestrator/config.js';
import { createApp } from '../dist/orchestrator/main.js';
import { ToolRegistry, fsTools, defaultRegistry } from '../dist/tools/index.js';

// The audio pipeline scripts need numpy. Where python has none, those tests say why they are not run instead of failing
// on an ImportError that has nothing to do with the code (the install is documented in README).
const HAS_NUMPY = spawnSync('python3', ['-c', 'import numpy'], { stdio: 'ignore' }).status === 0;
const NEEDS_NUMPY = HAS_NUMPY ? {} : { skip: 'python3 has no numpy: pip install numpy to run this test' };

function tmpApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-'));
  const config = { ...loadConfig(), dataRoot: dir, dbPath: path.join(dir, 'app.db'), projectsDir: path.join(dir, 'projects'), allowUnauthenticatedLocal: true };
  return { dir, app: createApp(config) };
}

test('tools: schema validation and unique-match editing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-tools-'));
  fs.mkdirSync(path.join(dir, 'src', 'episodes', 'e'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'episodes', 'e', 'a.ts'), 'export const A = 1;\nexport const B = 2;\n');
  const registry = new ToolRegistry(fsTools);
  const ctx = { projectId: 'p', projectRoot: dir, dataRoot: dir, skillDir: null, log: () => {} };

  const bad = await registry.run('read_file', { nope: 1 }, ctx);
  assert.equal(bad.ok, false);
  assert.match(bad.summary, /invalid arguments/);

  const read = await registry.run('read_file', { path: 'src/episodes/e/a.ts' }, ctx);
  assert.equal(read.ok, true);
  assert.match(read.summary, /export const A/);

  const edit = await registry.run('edit_file', { path: 'src/episodes/e/a.ts', edits: [{ oldText: 'A = 1', newText: 'A = 42' }] }, ctx);
  assert.equal(edit.ok, true);
  assert.match(fs.readFileSync(path.join(dir, 'src', 'episodes', 'e', 'a.ts'), 'utf8'), /A = 42/);

  const ambiguous = await registry.run('edit_file', { path: 'src/episodes/e/a.ts', edits: [{ oldText: 'export const', newText: 'x' }] }, ctx);
  assert.equal(ambiguous.ok, false);
  assert.match(ambiguous.summary, /not unique/);

  const escape = await registry.run('read_file', { path: '../../etc/passwd' }, ctx);
  assert.equal(escape.ok, false);
});

test('shell: allowlist refuses operators and unknown commands', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-shell-'));
  const registry = defaultRegistry();
  const ctx = { projectId: 'p', projectRoot: dir, dataRoot: dir, skillDir: null, log: () => {} };
  const { checkCommand } = await import('../dist/tools/shell-policy.js');
  assert.equal(checkCommand('ls -la').ok, true);
  assert.equal(checkCommand('npm install').ok, true);
  assert.equal(checkCommand('rm -rf /').ok, false);
  assert.equal(checkCommand('ls; rm -rf /').ok, false);
  assert.equal(checkCommand('git status').ok, true);
  assert.equal(registry.get('shell').policy, 'ask');
});

test('agent loop end-to-end over HTTP with the mock provider', async () => {
  const { dir, app } = tmpApp();
  app.db.setSetting('provider', 'mock');
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const port = app.server.address().port;
  const base = `http://127.0.0.1:${port}`;
  try {
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.ok, true);

    const created = await (
      await fetch(`${base}/api/projects`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'demo' }) })
    ).json();
    assert.equal(created.project.id, 'demo');

    const thread = await (
      await fetch(`${base}/api/threads`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId: 'demo' }),
      })
    ).json();

    const posted = await fetch(`${base}/api/threads/${thread.id}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'fais un tour de reconnaissance' }),
    });
    assert.equal(posted.status, 202);

    let done = false;
    for (let i = 0; i < 100 && !done; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const data = await (await fetch(`${base}/api/threads/${thread.id}/messages`)).json();
      const last = data.messages[data.messages.length - 1];
      if (last?.role === 'assistant' && /Terminé/.test(last.content)) done = true;
    }
    assert.equal(done, true, 'the mock agent should finish its script');

    const notes = path.join(dir, 'projects', 'demo', 'NOTES.md');
    assert.ok(fs.existsSync(notes), 'write_file should have created NOTES.md');
    assert.match(fs.readFileSync(notes, 'utf8'), /Agent notes/);

    const served = await fetch(`${base}/api/file?project=demo&path=NOTES.md`);
    assert.equal(served.status, 200);
    assert.match(await served.text(), /Agent notes/);

    const messages = await (await fetch(`${base}/api/threads/${thread.id}/messages`)).json();
    assert.ok(messages.messages.some((m) => m.role === 'tool' && m.payload?.name === 'repo_map'));
    assert.equal(typeof messages.elapsedMs, 'number');
    assert.ok(messages.elapsedMs >= 0);

    const projs = await (await fetch(`${base}/api/projects`)).json();
    const demoProj = projs.find((p) => p.id === 'demo');
    assert.ok(demoProj);
    assert.equal(typeof demoProj.elapsedMs, 'number');
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('approval gate blocks a run until the human answers', async () => {
  const { dir, app } = tmpApp();
  const thread = app.db.createThread((app.db.createProject('p2', 'p2', path.join(dir, 'p2'))).id, 'gate');
  const pending = app.approvals.request(thread.id, 'whatif_run', { step: 'voice' }, 5000);
  const row = app.db.pendingApprovals(thread.id)[0];
  assert.ok(row, 'an approval row must be pending');
  assert.equal(app.approvals.decide(row.id, true), true);
  assert.equal(await pending, 'approved');
  assert.equal(app.db.getApproval(row.id).status, 'approved');

  const denied = app.approvals.request(thread.id, 'shell', { command: 'ls' }, 5000);
  const row2 = app.db.pendingApprovals(thread.id)[0];
  app.approvals.decide(row2.id, false);
  assert.equal(await denied, 'denied');

  const timeout = await app.approvals.request(thread.id, 'shell', { command: 'ls' }, 30);
  assert.equal(timeout, 'timeout');
  await app.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('whatif audits: episode formula/language and shots animation/framing checks', async () => {
  const { episodeAudit, shotsAudit } = await import('../dist/tools/whatif.js');
  const badFr = {
    title: ['WHAT IF YOU COULD', 'PLIE UNE FEUILLE ?'],
    script: [
      { beat: '1', text: 'Tu plies une feuille en deux dans ta chambre.' },
      { beat: '2', text: 'Tu la replies encore sur le bureau.' },
      { beat: '3', text: 'La pile dépasse déjà la table.' },
      { beat: '4', text: 'What if you could plier une feuille 42 fois ?' },
      { beat: '5', text: 'À 42 plis, elle atteint la Lune : 439 800 km.' },
    ],
    science: [{ claim: '42 plis = 439 800 km', working: '0.1mm * 2^42', source: 'exponentielle' }],
  };
  assert.match(episodeAudit(badFr, 'fold') ?? '', /mixes English/);

  const goodFr = {
    ...badFr,
    title: ['ET SI TU POUVAIS', 'PLIER UNE FEUILLE 42 FOIS ?'],
    script: badFr.script.map((b, i) => (i === 3 ? { beat: '4', text: 'Et si tu pouvais plier une feuille 42 fois ?' } : b)),
  };
  assert.equal(episodeAudit(goodFr, 'fold'), null);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-shots-'));
  try {
    const epDir = path.join(dir, 'src', 'episodes', 'fold');
    fs.mkdirSync(epDir, { recursive: true });
    fs.writeFileSync(path.join(epDir, 'index.tsx'), 'export const fold = defineEpisode("Fold", { timeline, shots: { S1, S2 } });\n');
    fs.writeFileSync(
      path.join(epDir, 'shots.tsx'),
      `export const S1 = ({ t, len }) => <g transform={camT(960, 540, 8.5)}><Study t={t} /><SchLabel x={640} y={500} t={t - 0.5} text="A" /><SchLabel x={650} y={600} t={t} text="B" /></g>;\n` +
        `export const S2 = ({ t, len }) => <g><Schematic t={t} /><SchLabel x={960} y={540} t={t - 90} text="C" /></g>;\n`,
    );
    const ep = { shots: [{ id: 'S1', set: 'study', size: 'medium' }, { id: 'S2', set: 'schematic', size: 'schematic' }] };
    const tl = { shots: [{ id: 'S1', len: 50 }, { id: 'S2', len: 50 }] };
    const err = shotsAudit(dir, 'fold', ep, tl) ?? '';
    assert.match(err, /has no character/);
    assert.match(err, /FRAMES at 30 fps/);
    assert.match(err, /x≈640–660/);
    assert.match(err, /schedules animation at frame\(s\) 90/);

    const { normalizeAspect, syncStudioAspect } = await import('../dist/tools/whatif.js');
    assert.equal(normalizeAspect('9:16'), '9:16');
    assert.equal(normalizeAspect('vertical'), '9:16');
    assert.equal(normalizeAspect('16:9'), '16:9');
    fs.writeFileSync(path.join(dir, 'PROJECT.md'), '# Project\n\n- aspect: 9:16 (1080x1920 vertical)\n');
    fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify({ id: 'Fold', slug: 'fold' }));
    fs.writeFileSync(
      path.join(dir, 'src', 'studio.config.ts'),
      `// For 16:9 landscape: width: 1920, height: 1080, aspect: '16:9'.\n// For 9:16 vertical: width: 1080, height: 1920, aspect: '9:16'.\nexport const STUDIO = {\n  width: 1920,\n  height: 1080,\n  aspect: '16:9' as '16:9' | '9:16',\n  fps: 30,\n};\n`,
    );
    assert.equal(syncStudioAspect(dir, 'fold'), '9:16');
    const cfgAfter = fs.readFileSync(path.join(dir, 'src', 'studio.config.ts'), 'utf8');
    const studioBlock = cfgAfter.split('export const STUDIO')[1] ?? '';
    assert.match(studioBlock, /width:\s*1080/);
    assert.match(studioBlock, /height:\s*1920/);
    assert.match(studioBlock, /aspect:\s*'9:16'/);

    // Source video translation fidelity check: reject shortened scripts, accept full scripts without science
    const shortenedSourceEp = {
      title: ['LE PIRE', 'RENDEZ-VOUS'],
      source: { provider: 'nouveau', videoId: '7685825400659774751', words: 288 },
      script: [{ text: 'Un court résumé de quinze mots qui raccourcit complètement la traduction du serveur.' }],
      science: [],
    };
    // the bound is the same (75 % of the proposal); since 2026-11-19 the text may be corrected inside it, in step "script"
    assert.match(episodeAudit(shortenedSourceEp, 'rdv') ?? '', /\(13 words\) is under 75 % of the :8005 proposal \(288 words\): a correction keeps the story, it does not cut it/);

    const fullWords = Array.from({ length: 240 }, (_, i) => `mot${i}`).join(' ');
    const fullSourceEp = {
      title: ['LE PIRE', 'RENDEZ-VOUS'],
      source: { provider: 'nouveau', videoId: '7685825400659774751', words: 288 },
      script: [{ text: fullWords }],
      science: [],
    };
    assert.equal(episodeAudit(fullSourceEp, 'rdv'), null);

    // Continuity & narrative checks in shotsAudit (DIRECTOR.md hex mismatch, dialogue schematic replacement, English banner)
    fs.writeFileSync(path.join(epDir, 'DIRECTOR.md'), 'Palette: murs #EFE3CC, canapé #7A8B6F, veste #3A86FF.');
    fs.writeFileSync(
      path.join(epDir, 'shots.tsx'),
      `export const S1 = ({ t, len }) => <g transform={camT(960, 540, 1.2)}><Study t={t} fill="#112233" /><Hero look={N} pose={poseAt(t, [{f:0,p:{}}])} /></g>;\n` +
        `export const S2 = ({ t, len }) => <g><Schematic t={t} /><SchLabel x={960} y={540} t={t} text="YOU PUT ITCHING POWDER" /></g>;\n`,
    );
    const epCont = {
      script: [{ text: 'Il me va parfaitement a-t-elle souri dans le salon.' }],
      shots: [
        { id: 'S1', set: 'study', size: 'wide', note: 'J ai versé la poudre' },
        { id: 'S2', set: 'study', size: 'insert', note: 'Il me va parfaitement a-t-elle souri' },
      ],
    };
    const errCont = shotsAudit(dir, 'fold', epCont, tl) ?? '';
    assert.match(errCont, /DIRECTOR\.md specifies colour palette/);
    assert.match(errCont, /replaces a character dialogue\/reaction/);
    assert.match(errCont, /untranslated English banner/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('context compaction: compacts old write_file payloads, drops orphan tool messages, and protects scripts/package.json', async () => {
  const { buildMessages, countScriptWords } = await import('../dist/orchestrator/context.js');
  const { checkCommand } = await import('../dist/tools/shell-policy.js');

  assert.equal(countScriptWords([{ text: '[excited] Bonjour <break/> le monde !' }]), 4);
  assert.equal(checkCommand('find . -name "*.ts" -delete').ok, false);
  assert.equal(checkCommand('cat /etc/passwd').ok, false);
  assert.equal(checkCommand('cat .env').ok, false);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-ctx-'));
  try {
    const registry = new ToolRegistry(fsTools);
    const ctx = { projectId: 'p', projectRoot: dir, dataRoot: dir, skillDir: null, log: () => {} };
    const blockedScript = await registry.run('write_file', { path: 'scripts/evil.py', content: 'print(1)' }, ctx);
    assert.equal(blockedScript.ok, false);
    assert.match(blockedScript.summary, /refused by security policy/);

    const blockedPkg = await registry.run('write_file', { path: 'package.json', content: '{}' }, ctx);
    assert.equal(blockedPkg.ok, false);

    const bigContent = Array.from({ length: 120 }, (_, i) => `export const line${i} = ${i};`).join('\n');
    const history = [
      {
        id: 1,
        thread_id: 't',
        role: 'assistant',
        content: 'writing shots batch 1',
        payload: JSON.stringify({ toolCalls: [{ id: 'c1', name: 'write_file', args: { path: 'src/episodes/ep/shots.tsx', content: bigContent } }] }),
        created_at: '',
      },
      {
        id: 2,
        thread_id: 't',
        role: 'tool',
        content: 'ok\ncreated shots.tsx',
        payload: JSON.stringify({ toolCallId: 'c1', name: 'write_file', ok: true }),
        created_at: '',
      },
      { id: 3, thread_id: 't', role: 'user', content: 'continue step 1', payload: null, created_at: '' },
      { id: 4, thread_id: 't', role: 'assistant', content: 'step 1 done', payload: null, created_at: '' },
      { id: 5, thread_id: 't', role: 'user', content: 'continue step 2', payload: null, created_at: '' },
      { id: 6, thread_id: 't', role: 'assistant', content: 'step 2 done', payload: null, created_at: '' },
    ];
    const msgs = buildMessages({ projectRoot: dir, history, maxChars: 90_000 });
    const oldAssistant = msgs.find((m) => m.role === 'assistant' && m.toolCalls?.length);
    assert.ok(oldAssistant, 'old assistant tool call should be present');
    assert.match(String(oldAssistant.toolCalls[0].args.content), /\[compacted:/);

    // Test episodePin: pins DIRECTOR.md, shared shots.tsx header, exported shots, and remaining shots
    const epDir = path.join(dir, 'src', 'episodes', 'ep');
    fs.mkdirSync(epDir, { recursive: true });
    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify({
        id: 'Ep',
        slug: 'ep',
        title: ['TEST'],
        script: [{ text: 'Un deux trois quatre' }],
        shots: [
          { id: 'S1', size: 'wide', set: 'study', note: 'Un deux' },
          { id: 'S2', size: 'close', set: 'study', note: 'trois quatre' },
        ],
      }),
    );
    fs.writeFileSync(
      path.join(epDir, 'timeline.json'),
      JSON.stringify({
        slug: 'ep',
        total: 120,
        segments: [{ shot: 'S1', a: 0, b: 60 }, { shot: 'S2', a: 60, b: 120 }],
        shots: [{ id: 'S1', len: 60, size: 'wide' }, { id: 'S2', len: 60, size: 'close' }],
      }),
    );
    fs.writeFileSync(path.join(epDir, 'DIRECTOR.md'), '# Réalisation\nSalon crème #EFE3CC avec canapé vert #7A8B6F.');
    fs.writeFileSync(
      path.join(epDir, 'shots.tsx'),
      `import React from 'react';\nconst NARR = makeLook({ jacket: '#3A86FF' });\nexport const S1 = ({ t, len }) => <g />;\n`,
    );
    const msgsPinned = buildMessages({ projectRoot: dir, history, maxChars: 90_000 });
    const pinMsg = msgsPinned.find((m) => m.role === 'system' && m.content.startsWith('## Active episode continuity pin'));
    assert.ok(pinMsg, 'continuity pin system message should be present');
    assert.match(pinMsg.content, /Salon crème #EFE3CC/);
    assert.match(pinMsg.content, /const NARR = makeLook/);
    assert.match(pinMsg.content, /Remaining to export: S2/);

    // Test independent Reviewer (parseReviewJson, formatReviewFeedback, reviewEpisodeBoard)
    const { parseReviewJson, formatReviewFeedback, reviewEpisodeBoard } = await import('../dist/orchestrator/reviewer.js');
    const parsedFail = parseReviewJson(
      '```json\n{"pass":false,"summary":"Incohérence S2","issues":[{"shot":"S2","severity":"error","problem":"Panneau hors sujet","fix":"Mettre <Hero> en plan serré"}]}\n```',
      'gemini-2.5-flash',
      'ep',
    );
    assert.equal(parsedFail.pass, false);
    assert.equal(parsedFail.issues.length, 1);
    // one meaning for a height: reach reads v like props.at and release.to (0 floor … 1 head)
    {
      const shotSrc = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/shot.tsx'), 'utf8');
      assert.match(shotSrc, /g\.y - BODY \* g\.scale \* \(to\.v \?\? 0\.2\) \* 0\.9 \}, side: r\.side/, 'reach: v is a height above the floor');
      assert.doesNotMatch(shotSrc, /1 - \(to\.v/, 'reach no longer reads v from the ceiling');
      const guideSrc = fs.readFileSync(path.resolve('src/orchestrator/director-guide.ts'), 'utf8');
      assert.match(guideSrc, /reads the same everywhere/);
    }
    // a reviewer that quotes a word of the script without escaping it, or whose answer is cut, is still read
    const quoted = parseReviewJson(
      '```json\n{\n "pass": false,\n "summary": "Fidèle au script",\n "issues": [\n  {"shot": "S7", "severity": "error", "problem": "Elijah dit "pouces" mais il est hors cadre", "fix": "Recadrer sur Elijah"},\n  {"shot": "S15", "severity": "warn", "problem": "Cadre vide en bas, personnage minuscule", "fix": "Resserrer"}\n ]\n}\n```',
      'm',
      'ep',
    );
    assert.equal(quoted.ok, true, 'unescaped quotes must not lose the review');
    assert.equal(quoted.salvaged, true);
    assert.equal(quoted.pass, false);
    assert.deepEqual(quoted.issues.map((i) => `${i.shot}:${i.severity}`), ['S7:error', 'S15:warn']);
    assert.match(quoted.issues[0].problem, /"pouces" mais il est hors cadre$/);
    assert.equal(quoted.issues[0].fix, 'Recadrer sur Elijah');
    const cut = parseReviewJson('```json\n{"pass": false, "summary": "Deux défauts", "issues": [{"shot": "S2", "severity": "error", "problem": "Le héros est de dos en gros plan", "fix": "Tourner le visage"}, {"shot": "S9", "severity": "err', 'm', 'ep');
    assert.equal(cut.ok, true, 'a cut answer keeps the issues that are complete');
    assert.equal(cut.pass, false);
    assert.deepEqual(cut.issues.map((i) => i.shot), ['S2']);
    const cutEarly = parseReviewJson('```json\n{"pass": false, "summary": "L\'épisode est globalement fidèle au script (casting conforme', 'm', 'ep');
    assert.equal(cutEarly.ok, false, 'a refusal with no readable issue is not a pass: the reviewer is asked again');
    assert.match(cutEarly.raw, /globalement fidèle/, 'the unreadable answer is kept');
    assert.equal(parseReviewJson('je ne peux pas répondre', 'm', 'ep').ok, false);
    const fb = formatReviewFeedback(parsedFail, 'ep');
    assert.match(fb, /CORRECTIONS REQUISES/);
    assert.match(fb, /args: \["S2"\]/);

    const fakeReviewer = {
      label: 'review-mock',
      model: 'review-flash',
      async chat({ messages }) {
        assert.equal(messages.length, 2, 'reviewer must run in a clean 2-message context');
        return {
          text: JSON.stringify({ pass: true, summary: 'Tout est cohérent.', issues: [] }),
          toolCalls: [],
        };
      },
    };
    const report = await reviewEpisodeBoard(fakeReviewer, dir, 'ep');
    assert.equal(report.pass, true);
    assert.ok(fs.existsSync(path.join(dir, 'out', 'ep', 'review.json')), 'review.json should be saved');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('write policy: the agent writes in episodes, root notes and out/, never in the engine', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-write-'));
  const registry = new ToolRegistry(fsTools);
  const ctx = { projectId: 'p', projectRoot: dir, dataRoot: dir, skillDir: null, log: () => {} };
  const write = (p) => registry.run('write_file', { path: p, content: 'x' }, ctx);
  try {
    assert.equal((await write('src/episodes/crush/shots.tsx')).ok, true);
    assert.equal((await write('PROJECT.md')).ok, true);
    assert.equal((await write('out/probe.txt')).ok, true);
    for (const bad of ['src/engine/rig.tsx', 'src/exports/motiongrid.tsx', 'src/episode/shots.tsx', 'src/studio.config.ts', '.gitignore', 'package.json']) {
      const r = await write(bad);
      assert.equal(r.ok, false, `${bad} must be refused`);
    }
    process.env.WHATIF_ALLOW_ENGINE_WRITES = '1';
    assert.equal((await write('src/engine/rig.tsx')).ok, true, 'engine writes open only with the explicit switch');
    assert.equal((await write('package.json')).ok, false, 'the switch never opens the manifests');
  } finally {
    delete process.env.WHATIF_ALLOW_ENGINE_WRITES;
  }
});

test('shots audit: establishing shots may hold no character, zoom range is 0.6-4.5', async () => {
  const { shotsAudit } = await import('../dist/tools/whatif.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-estab-'));
  const epDir = path.join(dir, 'src', 'episodes', 'room');
  fs.mkdirSync(epDir, { recursive: true });
  fs.writeFileSync(path.join(epDir, 'index.tsx'), 'export const room = defineEpisode("Room", { timeline, shots: { S1, S2 } });\n');
  const shots = (z) =>
    `export const S1 = ({ t, len }) => <g transform={camT(960, 540, 1.0)}><Study t={t} />{kf(t, [[0, 1], [10, 2]])}</g>;\n` +
    `export const S2 = ({ t, len }) => <g transform={camT(960, 540, ${z})}><Hero look={N} pose={poseAt(t, [{ f: 0, p: {} }])} /></g>;\n`;
  const ep = (size) => ({ shots: [{ id: 'S1', set: 'study', size }, { id: 'S2', set: 'study', size: 'close' }] });
  const tl = { shots: [{ id: 'S1', len: 60 }, { id: 'S2', len: 60 }] };
  try {
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), shots(4.0));
    const ok = shotsAudit(dir, 'room', ep('establishing'), tl) ?? '';
    assert.doesNotMatch(ok, /has no character/, 'an establishing shot needs no character');
    assert.doesNotMatch(ok, /zoom/, 'zoom 4.0 is a valid close-up');
    const plain = shotsAudit(dir, 'room', ep('wide'), tl) ?? '';
    assert.match(plain, /S1 .*has no character/, 'a plain wide still needs a character');
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), shots(4.8));
    assert.match(shotsAudit(dir, 'room', ep('establishing'), tl) ?? '', /zoom to 4\.8|zoom to 4\.80/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('context: the director guide is injected and the engine digest exposes the Pose fields', async () => {
  const { buildMessages } = await import('../dist/orchestrator/context.js');
  const { engineDigest } = await import('../dist/orchestrator/engine-digest.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-ctx-'));
  try {
    fs.mkdirSync(path.join(dir, 'src', 'engine'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'src', 'engine', 'rig.tsx'),
      `export type Limb = { a: number; b: number };\nexport type Pose = {\n  x: number;\n  yaw: number; // -1 profile left\n  armL: Limb;\n};\nexport type Other = { z: number };\n`,
    );
    const digest = engineDigest(dir);
    assert.match(digest, /type Pose = \{ x: number; yaw: number; armL: Limb; \}/);
    assert.match(digest, /type Limb = \{ a: number; b: number \}/);
    assert.match(digest, /types: Other/);
    assert.doesNotMatch(digest, /profile left/, 'comments are stripped');
    const sys = buildMessages({ projectRoot: dir, history: [], maxChars: 90_000 }).filter((m) => m.role === 'system');
    assert.ok(sys.some((m) => m.content.includes("Director's guide")), 'guide present in the system messages');
    assert.ok(sys.some((m) => m.content.includes('900/zoom')), 'guide states the 9:16 visible width');
    assert.ok(sys.some((m) => m.content.includes('seen from behind')), 'guide explains the yaw compass including the back view');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('db: project_runs gains a model column on an old database and records it', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { Db } = await import('../dist/orchestrator/db.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-db-'));
  const dbPath = path.join(dir, 'old.db');
  const old = new DatabaseSync(dbPath);
  old.exec(
    `CREATE TABLE project_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, thread_id TEXT NOT NULL, elapsed_ms INTEGER NOT NULL, steps INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);` +
      `INSERT INTO project_runs (project_id, thread_id, elapsed_ms, steps, created_at) VALUES ('p', 't', 5, 1, 'x');`,
  );
  old.close();
  try {
    const db = new Db(dbPath);
    db.addRunDuration('p', 't', 10, 2, 'zai-org/GLM-5.3-Flash');
    const rows = db.raw.prepare('SELECT model FROM project_runs ORDER BY id').all();
    assert.deepEqual(rows.map((r) => r.model), [null, 'zai-org/GLM-5.3-Flash']);
    db.close();
    new Db(dbPath).close(); // reopening an already-migrated database is a no-op
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('image pick: re-rendered shots first, then contact sheets, then an even spread (never S1, S10, S11)', async () => {
  const { pickImages } = await import('../dist/orchestrator/image-pick.js');
  const stills = Array.from({ length: 36 }, (_, i) => `out/e/board/S${i + 1}.png`);
  const board = 'out/e/storyboard.jpg';
  const sheets = [1, 2, 3, 4, 5].map((n) => `out/e/sheets/sheet-0${n}.jpg`);

  assert.deepEqual(pickImages([...stills, board], ['S7', 'S3']), ['out/e/board/S7.png', 'out/e/board/S3.png'], 'asked shots, in the asked order');
  assert.deepEqual(pickImages([...stills, board, ...sheets]), sheets.slice(0, 3), 'sheets win over loose stills');
  const spread = pickImages([...stills, board]);
  assert.deepEqual(spread, ['out/e/board/S1.png', 'out/e/board/S19.png', 'out/e/board/S36.png'], 'even spread (indices 0, 18, 35), natural order, no storyboard strip');
  assert.deepEqual(pickImages(['out/e/board/S2.png', 'out/e/board/S10.png']), ['out/e/board/S2.png', 'out/e/board/S10.png'], 'few images: all, natural order');
});

test('reviewer: reads the contact sheets and the measured counts, not the tall strip', async () => {
  const { reviewEpisodeBoard, staticMetrics } = await import('../dist/orchestrator/reviewer.js');
  const shots =
    `export const S1 = ({ t }) => <g><Hero look={A} pose={{ yaw: 0.5 }} /></g>;\n` +
    `export const S2 = ({ t }) => <g><Hero look={A} pose={{}} /><Hero look={B} pose={{}} /><Hero look={C} pose={{}} /></g>;\n` +
    `export const S3 = ({ t }) => <g><Foreground blur={16}><Hero look={A} pose={tableSit(700)} /></Foreground></g>;\n`;
  assert.equal(
    staticMetrics(shots),
    "2/3 plans avec un personnage orienté (yaw >= 0,3, tableSit ou walkPose) · 1/3 plans avec amorce floue au premier plan (Foreground) · 0 autres avec seulement un flou de profondeur (pas une amorce) · 1 plans à 3 personnages ou plus · 3 plans avec personnages où rien ne change pendant le plan · 0 plans où l'unique action est idle",
  );

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-rev-'));
  try {
    const epDir = path.join(dir, 'src', 'episodes', 'e');
    const outDir = path.join(dir, 'out', 'e');
    fs.mkdirSync(epDir, { recursive: true });
    fs.mkdirSync(path.join(outDir, 'sheets'), { recursive: true });
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), shots);
    fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify({ aspect: '9:16', script: [{ text: 'Bonjour.' }], shots: [] }));
    fs.writeFileSync(path.join(outDir, 'storyboard.jpg'), 'strip');
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) fs.writeFileSync(path.join(outDir, 'sheets', `sheet-0${n}.jpg`), `sheet${n}`);
    const seenCalls = [];
    const provider = {
      model: 'fake',
      label: 'fake',
      chat: async (o) => {
        seenCalls.push(o.messages);
        return { text: '{"pass":true,"summary":"ok","issues":[]}', toolCalls: [], finishReason: 'stop' };
      },
    };
    const report = await reviewEpisodeBoard(provider, dir, 'e');
    assert.equal(report.ok, true);
    assert.equal(seenCalls.length, 2, '8 sheets are audited in 2 batches (6 + 2) so zero sheets are dropped');
    const batch1User = seenCalls[0].find((m) => m.role === 'user');
    const batch2User = seenCalls[1].find((m) => m.role === 'user');
    assert.equal(batch1User.images.length, 6, 'batch 1 gets at most 6 sheets');
    assert.equal(batch2User.images.length, 2, 'batch 2 gets the remaining 2 sheets');
    assert.equal(Buffer.from(batch1User.images[0].data, 'base64').toString(), 'sheet1', 'sheets in natural order, not the strip');
    assert.equal(Buffer.from(batch2User.images[0].data, 'base64').toString(), 'sheet7', 'second batch starts at sheet 7');
    assert.match(batch1User.content, /2\/3 plans avec un personnage orienté/);
    assert.match(batch1User.content, /planches 1 à 6 sur 8/);
    assert.match(batch2User.content, /planches 7 à 8 sur 8/);

    fs.rmSync(path.join(outDir, 'sheets'), { recursive: true });
    seenCalls.length = 0;
    await reviewEpisodeBoard(provider, dir, 'e');
    assert.equal(seenCalls[0].find((m) => m.role === 'user').images.length, 1, 'falls back to storyboard.jpg when there are no sheets');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('engine overlay: adds the template classroom and the character views, patches once, all or nothing per file', async () => {
  const { applyEngineOverlay, overlaySummary } = await import('../dist/tools/engine-overlay.js');
  const rigOf = (opts = {}) =>
    "import React from 'react';\n" +
    'export const turnWidth = (yaw: number) => 1 - 0.4 * Math.min(1, Math.abs(yaw));\n' +
    'export const limbSpread = (yaw: number) => 1 - 0.85 * Math.min(1, Math.abs(yaw));\n' +
    'const a = { x: -SHOULDER.x * sp + pose.yaw * 6 }; const b = { x: SHOULDER.x * sp + pose.yaw * 6 };\n' +
    'const t = `translate(${pose.yaw * 6} 0)`; const u = pose.yaw * 6;\n' +
    '<g>\n          {torso}\n' + (opts.noHead ? '' : '          {head}\n') + '          {children}\n</g>\n';
  const anchor = "      <polygon points={Q([[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]])} fill={`url(#${id}F)`} />\n";
  const mk = (furnish, rig) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-ovl-'));
    fs.mkdirSync(path.join(dir, 'src', 'engine', 'sets'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'engine', 'furnish.tsx'), furnish);
    fs.writeFileSync(path.join(dir, 'src', 'engine', 'rig.tsx'), rig);
    fs.writeFileSync(
      path.join(dir, 'src', 'engine', 'episode.tsx'),
      "import { AbsoluteFill } from 'remotion';\n" +
        "import { SetDefs } from './light';\n" +
        '<svg width={1920} height={1080} viewBox="0 0 1920 1080" a /><svg width={1920} height={1080} viewBox="0 0 1920 1080" b /><svg width={1920} height={1080} viewBox="0 0 1920 1080" c />\n' +
        '<rect width="1920" height="1080" fill="url(#epVig)" /><rect width="1920" height="1080" filter="url(#epGrain)" />\n' +
        'const def = run ? looks[run.look] : undefined;\n' +
        '      {A.voice ? <Audio src={staticFile(A.voice)} /> : null}\n',
    );
    fs.writeFileSync(path.join(dir, 'src', 'engine', 'index.ts'), "export * from './rig';\nexport * from './furnish';\nexport * from './ui';\n");
    fs.writeFileSync(path.join(dir, 'src', 'engine', 'sets', 'classroom.tsx'), 'export const Classroom = () => null; // the old one\n');
    return dir;
  };
  const dir = mk(`const RoomShell = () => (\n    <g>\n${anchor}      {fl}\n    </g>\n);\n`, rigOf());
  const bare = mk('const RoomShell = () => null; // a copy without the anchor\n', 'export const Hero = () => null; // an old rig\n');
  const partial = mk('x\n', rigOf({ noHead: true }));
  const read = (d, rel) => fs.readFileSync(path.join(d, rel), 'utf8');
  try {
    const dry = applyEngineOverlay(dir, { dryRun: true });
    assert.ok(dry.added.includes('src/engine/pieces.tsx') && dry.added.includes('src/engine/views.tsx') && dry.added.includes('src/engine/subtitles.tsx'));
    assert.ok(dry.replaced.includes('src/engine/sets/classroom.tsx'));
    assert.equal(fs.existsSync(path.join(dir, 'src', 'engine', 'views.tsx')), false, 'a dry run writes nothing');
    assert.match(overlaySummary(dry, false), /would be added/);

    const first = applyEngineOverlay(dir);
    assert.deepEqual(first.patched.sort(), ['src/engine/furnish.tsx', 'src/engine/index.ts', 'src/engine/rig.tsx']);
    assert.ok(first.replaced.includes('src/engine/episode.tsx'), 'episode.tsx is now an owned full overlay file');
    const framed = read(dir, 'src/engine/episode.tsx');
    assert.ok(framed.split('viewBox={VIEW_BOX}').length - 1 >= 2, 'episode.tsx svgs follow the 9:16/16:9 VIEW_BOX frame');
    assert.doesNotMatch(framed, /viewBox="0 0 1920 1080"|width="1920"/);
    assert.match(framed, /import \{ Subtitles \} from '\.\/subtitles';/);
    assert.match(framed, /import \{ STUDIO \} from '\.\.\/studio\.config';/);
    assert.match(framed, /<Subtitles tl=\{tl\} f=\{f\} \/>/);
    assert.match(framed, /'whip-left'[\s\S]*'glitch'[\s\S]*'punch'/);
    assert.match(read(dir, 'src/engine/sets/classroom.tsx'), /export const CLASS_DEFAULT/);
    assert.match(read(dir, 'src/engine/views.tsx'), /export const ViewHead/);
    assert.match(read(dir, 'src/engine/index.ts'), /export \* from '\.\/rig';\nexport \* from '\.\/views';\nexport \* from '\.\/furnish';\nexport \* from '\.\/subtitles';\nexport \* from '\.\/accents';\nexport \* from '\.\/shot';\nexport \* from '\.\/rooms';\nexport \* from '\.\/actions';\nexport \* from '\.\/cast';\nexport \* from '\.\/person';\nexport \* from '\.\/stage';\nexport \* from '\.\/pieces';\nexport \* from '\.\/ui';/);
    assert.match(read(dir, 'src/engine/stage.tsx'), /export const Stage\b/);
    assert.match(read(dir, 'src/engine/person.tsx'), /export const Person\b/);
    assert.match(read(dir, 'src/engine/index.ts'), /export \* from '\.\/person';/);
    const furnish = read(dir, 'src/engine/furnish.tsx');
    assert.equal(furnish.split('below the near plane').length, 2, 'the floor patch is inserted once');
    assert.ok(furnish.indexOf(anchor) < furnish.indexOf('below the near plane') && furnish.indexOf('below the near plane') < furnish.indexOf('{fl}'), 'inserted right after its anchor');
    const rig = read(dir, 'src/engine/rig.tsx');
    assert.match(rig, /^import React from 'react';\nimport \{ ViewHead, ViewTorso, foldYaw \} from '\.\/views';\n/);
    assert.match(rig, /<ViewTorso pose=\{pose\} L=\{L\} torso=\{torso\} \/>/);
    assert.match(rig, /<ViewHead pose=\{pose\} L=\{L\} head=\{head\} headGear=\{headGear\} \/>\n          \{children\}/);
    assert.match(rig, /turnWidth = \(yaw: number\) => 1 - 0\.4 \* Math\.min\(1, foldYaw\(yaw\)\)/);
    assert.equal(rig.split('Math.sign(pose.yaw) * foldYaw(pose.yaw) * 6').length - 1, 4, 'all 4 shoulder shifts follow the folded turn');
    assert.doesNotMatch(rig, /[^.]pose\.yaw \* 6/);

    const second = applyEngineOverlay(dir);
    assert.deepEqual([second.added, second.replaced, second.patched], [[], [], []], 'applying twice changes nothing');
    assert.equal(overlaySummary(second, true), 'engine overlay: already up to date');
    assert.equal(read(dir, 'src/engine/rig.tsx'), rig);

    const odd = applyEngineOverlay(bare);
    assert.ok(odd.skipped.some((x) => x.file === 'src/engine/furnish.tsx' && /anchor/.test(x.reason)), 'a patch without its anchor says so');
    assert.ok(odd.skipped.some((x) => x.file === 'src/engine/rig.tsx'));
    assert.equal(read(bare, 'src/engine/furnish.tsx'), 'const RoomShell = () => null; // a copy without the anchor\n', 'and changes nothing');

    const part = applyEngineOverlay(partial);
    assert.ok(part.skipped.some((x) => x.file === 'src/engine/rig.tsx' && /expected 1/.test(x.reason)));
    assert.equal(read(partial, 'src/engine/rig.tsx'), rigOf({ noHead: true }), 'one missing anchor: the whole rig patch is skipped, not half applied');

    const none = applyEngineOverlay(fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-ovl-empty-')));
    assert.equal(none.skipped[0].file, 'src/engine');
  } finally {
    for (const d of [dir, bare, partial]) fs.rmSync(d, { recursive: true, force: true });
  }
});

test('engine overlay: whatif_sync_engine applies it without a mounted skill', async () => {
  const { defaultRegistry } = await import('../dist/tools/index.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-sync-'));
  fs.mkdirSync(path.join(dir, 'src', 'engine', 'sets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'engine', 'index.ts'), "export * from './furnish';\n");
  fs.writeFileSync(path.join(dir, 'src', 'engine', 'furnish.tsx'), '// no anchor\n');
  const ctx = { projectId: 'p', projectRoot: dir, dataRoot: dir, skillDir: null, log: () => {} };
  try {
    const dry = await defaultRegistry().run('whatif_sync_engine', {}, ctx);
    assert.equal(dry.ok, true);
    assert.match(dry.summary, /no skill mounted.*would be added/);
    assert.equal(fs.existsSync(path.join(dir, 'src', 'engine', 'pieces.tsx')), false);
    const done = await defaultRegistry().run('whatif_sync_engine', { apply: true }, ctx);
    assert.equal(done.ok, true);
    assert.equal(fs.existsSync(path.join(dir, 'src', 'engine', 'pieces.tsx')), true);
    assert.match(fs.readFileSync(path.join(dir, 'src', 'engine', 'index.ts'), 'utf8'), /pieces/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('stage: the audit counts <Staged> as a character, checks ground positions, and the guide appears only with the engine', async () => {
  const { shotsAudit } = await import('../dist/tools/whatif.js');
  const { buildMessages } = await import('../dist/orchestrator/context.js');
  const { staticMetrics } = await import('../dist/orchestrator/reviewer.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-stage-'));
  const epDir = path.join(dir, 'src', 'episodes', 'room');
  fs.mkdirSync(epDir, { recursive: true });
  fs.writeFileSync(path.join(epDir, 'index.tsx'), 'export const room = defineEpisode("Room", { timeline, shots: { S1 } });\n');
  const shot = (w) => `export const S1 = ({ t, len }) => <Stage ground={G}><Staged at={{ u: 0.4, w: ${w} }} look={A} pose={poseAt(t, [{ f: 0, p: {} }])} /></Stage>;\n`;
  const ep = { shots: [{ id: 'S1', set: 'study', size: 'wide' }] };
  const tl = { shots: [{ id: 'S1', len: 60 }] };
  const hasGuide = () => buildMessages({ projectRoot: dir, history: [], maxChars: 90_000 }).some((m) => m.role === 'system' && m.content.includes('## Stage: place people'));
  try {
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), shot(0.5));
    const ok = shotsAudit(dir, 'room', ep, tl) ?? '';
    assert.doesNotMatch(ok, /has no character/, 'a <Staged> is a character');
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), 'export const S1 = ({ t, len }) => <g><Person look={A} body="teen" pose={poseAt(t, [{ f: 0, p: {} }])} /></g>;\n');
    assert.doesNotMatch(shotsAudit(dir, 'room', ep, tl) ?? '', /has no character/, 'a <Person> is a character');
    assert.doesNotMatch(ok, /places something at/);
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), shot(1.4));
    assert.match(shotsAudit(dir, 'room', ep, tl) ?? '', /places something at u 0\.4, w 1\.4/);

    assert.equal(hasGuide(), false, 'no Stage guide for an engine without stage.tsx');
    fs.mkdirSync(path.join(dir, 'src', 'engine'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'engine', 'stage.tsx'), 'export const Stage = 1;\n');
    assert.equal(hasGuide(), true, 'guide present once the engine has it');

    const three = `export const S1 = () => <Stage focus={0.6}><Staged at={{ u: 0.1, w: 0.2 }} /><Staged at={{ u: 0.5, w: 0.2 }} /><Staged at={{ u: 0.9, w: 0.2 }} /></Stage>;\n`;
    assert.match(staticMetrics(three), /0\/1 plans avec amorce floue au premier plan \(Foreground\) · 1 autres avec seulement un flou de profondeur \(pas une amorce\) · 1 plans à 3 personnages/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('cast: a seed is reproducible, what is given wins, unknown names fail with the list', async () => {
  const ts = (await import('typescript')).default;
  const src = fs.readFileSync(new URL('../engine-overlay/files/src/engine/cast.ts', import.meta.url), 'utf8');
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-cast-'));
  const file = path.join(dir, 'cast.mjs');
  fs.writeFileSync(file, out);
  try {
    const { cast, COLORS, HAIR_COLORS } = await import(file);
    assert.deepEqual(cast({ seed: 'lou', body: 'teen' }), cast({ seed: 'lou', body: 'teen' }), 'same seed, same character');
    const seen = new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((seed) => JSON.stringify(cast({ seed }))));
    assert.equal(seen.size, 8, 'different seeds give different characters');

    const lou = cast({ seed: 'lou', hair: { style: 'braids', color: 'red' }, outfit: ['hoodie:rose', 'jeans', 'tie:navy', 'backpack:teal'], face: { eyes: 'wide', facial: 'beard' }, skin: 'deep', acc: ['glasses:square', 'earrings', 'headband:teal'] });
    assert.equal(lou.cast.hairStyle, 'braids');
    assert.equal(lou.hair, HAIR_COLORS.red);
    assert.equal(lou.extra, 'bald', 'hair.tsx draws a new style, the rig head stays bald');
    assert.equal(lou.jacket, COLORS.rose);
    assert.equal(lou.cast.legs.color, COLORS.denim, 'jeans are denim unless told otherwise');
    assert.equal(lou.cast.neck.id, 'tie');
    assert.equal(lou.cast.back.color, COLORS.teal);
    assert.deepEqual(lou.cast.eyeR, [9, 12]);
    assert.equal(lou.cast.face.facial, 'beard');
    assert.equal(lou.cast.eyewear, 'square');
    assert.equal(lou.cast.earrings, true);
    assert.equal(lou.cast.headband, COLORS.teal);
    assert.equal(cast({ seed: 'x', hair: 'spiky' }).extra, 'spiky', 'a rig hairstyle stays with the rig');
    assert.equal(cast({ seed: 'x', hair: 'hijab' }).cast.newHair, true);

    for (let i = 0; i < 20; i++) assert.equal(cast({ seed: `t${i}`, body: 'teen', kind: 'masc' }).cast.face.facial, 'none', 'no beard picked for a teen');

    assert.throws(() => cast({ outfit: ['toga'] }), /unknown garment "toga".*hoodie/);
    assert.throws(() => cast({ acc: ['crown'] }), /unknown accessory "crown"/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('shots audit: two characters cannot share a bare seed', async () => {
  const { shotsAudit } = await import('../dist/tools/whatif.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-seed-'));
  const epDir = path.join(dir, 'src', 'episodes', 'room');
  fs.mkdirSync(epDir, { recursive: true });
  fs.writeFileSync(path.join(epDir, 'index.tsx'), 'export const room = defineEpisode("Room", { timeline, shots: { S1 } });\n');
  const body = 'export const S1 = ({ t }) => <Staged at={{ u: 0.4, w: 0.5 }} look={A} pose={poseAt(t, [{ f: 0, p: {} }])} />;\n';
  const ep = { shots: [{ id: 'S1', set: 'study', size: 'wide' }] };
  const tl = { shots: [{ id: 'S1', len: 60 }] };
  try {
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), `const A = cast({ seed: 'x' });\nconst B = cast({ seed: 'x' });\n${body}`);
    assert.match(shotsAudit(dir, 'room', ep, tl) ?? '', /used for two characters/);
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), `const A = cast({ seed: 'x' });\nconst B = cast({ seed: 'y' });\n${body}`);
    assert.doesNotMatch(shotsAudit(dir, 'room', ep, tl) ?? '', /used for two characters/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('actions: clips go from their first pose to their last, the near arm gestures, unknown names list the known ones', async () => {
  const ts = (await import('typescript')).default;
  const src = fs.readFileSync(new URL('../engine-overlay/files/src/engine/actions.ts', import.meta.url), 'utf8');
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-act-'));
  const file = path.join(dir, 'actions.mjs');
  fs.writeFileSync(file, out);
  try {
    const { act, clip, gesture, turnAt, CLIPS, GESTURES } = await import(file);
    assert.ok(CLIPS.length >= 10 && GESTURES.length >= 18);

    assert.equal(clip('stand-up', 0, { from: 0 }).legL.a, 78, 'stand-up starts seated');
    assert.equal(clip('stand-up', 100, { from: 0 }).legL.a, 5, 'and ends standing');
    assert.equal(clip('stand-up', 15, { from: 20 }).legL.a, 78, 'holds its first pose before it starts');
    assert.equal(clip('stand-up', 46, { from: 20 }).legL.a, 5, 'and counts its length from `from`');
    assert.equal(clip('stand-up', 26, { from: 20 }).legL.a, 78, 'still seated at the start of its anticipation');
    assert.equal(clip('sit-down', 100, { from: 0 }).legL.a, 78, 'sit-down ends seated');
    assert.ok(clip('jump', 14, { from: 0 }).lift > 40, 'a jump leaves the ground');
    assert.equal(clip('jump', 100, { from: 0 }).lift, 0, 'and lands');
    assert.ok(clip('slump', 100, { yaw: 1 }).tilt > 0 && clip('slump', 100, { yaw: -1 }).tilt < 0, 'leans the way it faces');
    assert.ok(clip('slump', 100, { yaw: 1 }).headTilt > 0 && clip('slump', 100, { yaw: -1 }).headTilt < 0, 'head tips the way it faces');
    assert.equal(clip('slump', 100, { yaw: 0 }).tilt, 0, 'no sideways lean face-on');
    assert.ok(clip('bow', 10, { dur: 10, yaw: 1 }).tilt !== clip('bow', 10, { dur: 40, yaw: 1 }).tilt, 'dur changes the timing');

    const right = gesture('point', 10, { yaw: 0.6 });
    const left = gesture('point', 10, { yaw: -0.6 });
    assert.equal(right.handR, 'point');
    assert.equal(left.handL, 'point', 'facing left the near arm is the other one');
    assert.deepEqual(left.armL, right.armR);
    assert.notDeepEqual(gesture('cross-arms', 0, { yaw: 1 }).armR, gesture('cross-arms', 0, { yaw: 0 }).armR, 'folded arms have a side-on shape');
    assert.ok(Math.abs(gesture('talk', 3, { amp: 1.5 }).armR.a - gesture('talk', 0).armR.a) > Math.abs(gesture('talk', 3, { amp: 1 }).armR.a - gesture('talk', 0).armR.a), 'amp widens a gesture');

    assert.deepEqual(turnAt(100, [[0, 0.5], [18, 2]]), { yaw: 2, blink: 0 });
    assert.equal(turnAt(20, [[0, 0.5], [18, 2]]).blink, 1, 'turns through a blink');
    assert.equal(turnAt(0, [[0, 0.5], [18, 2]]).yaw, 0.5);

    assert.equal(act('explain', 5).talk !== undefined, true, 'act resolves a gesture');
    assert.ok(act('walk', 5).legL, 'and a clip');
    assert.throws(() => act('moonwalk', 0), /unknown action "moonwalk".*explain.*stand-up/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('shot(): the audit sees its people and its motion, and a wrong name at the top of shots.tsx is reported', async () => {
  const { shotsAudit } = await import('../dist/tools/whatif.js');
  const { staticMetrics } = await import('../dist/orchestrator/reviewer.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-shot-'));
  const epDir = path.join(dir, 'src', 'episodes', 'room');
  fs.mkdirSync(epDir, { recursive: true });
  fs.writeFileSync(path.join(epDir, 'index.tsx'), 'export const room = defineEpisode("Room", { timeline, shots: { S1, S2, S3, S4 } });\n');
  const ids = ['S1', 'S2', 'S3', 'S4'];
  const ep = { shots: ids.map((id) => ({ id, set: 'room', size: 'wide' })) };
  const tl = { shots: ids.map((id) => ({ id, len: 60 })) };
  const write = (body) => fs.writeFileSync(path.join(epDir, 'shots.tsx'), ids.map((id) => `export const ${id} = shot({ place: ROOM, ${body} });\n`).join(''));
  const audit = () => shotsAudit(dir, 'room', ep, tl) ?? '';
  try {
    write(`cam: 'wide', people: [{ who: A, at: { u: 0.4, w: 0.5 }, yaw: 0.45, act: 'talk', beats: [{ at: 12, face: 'shock' }] }]`);
    assert.equal(audit(), '', 'a described shot with a moment passes as it is');
    write(`cam: 'wide', people: [{ who: A, at: { u: 0.4, w: 0.5 }, yaw: 0.45, act: 'talk' }]`);
    assert.match(audit(), /4\/4 shots with people change nothing while they play \(S1, S2, S3, S4\)/, 'a shot that only loops one action is refused');
    write(`cam: 'wide', duo: { a: { who: A, at: { u: 0.3, w: 0.5 } }, b: { who: B, at: { u: 0.6, w: 0.5 } }, action: 'hug' }`);
    assert.equal(audit(), '', 'so does a duo');
    write(`cam: 'wide', people: []`);
    assert.match(audit(), /S1 .*has no character/, 'an empty cast is no character');
    write(`cam: 'wide', people: [{ who: A, at: { u: 0.4, w: 0.5 } }]`);
    assert.doesNotMatch(audit(), /is static/, 'the default slow push-in is motion');
    write(`cam: 'wide', move: 'still', people: [{ who: A, at: { u: 0.4, w: 0.5 } }]`);
    assert.match(audit(), /S1 is static/, 'held camera and nobody acting is static');
    write(`cam: 'wide', people: [{ who: A, at: { u: -0.3, w: 0.2 }, act: 'talk', beats: [{ at: 9, face: 'shock' }] }]`);
    assert.doesNotMatch(audit(), /places something at/, 'outdoor pieces line the far side from u -0.3 to 1.3');
    write(`cam: 'wide', people: [{ who: A, at: { u: -0.7, w: 0.2 }, act: 'talk', beats: [{ at: 9, face: 'shock' }] }]`);
    assert.match(audit(), /places something at u -0\.7/);
    write(`cam: 'wide', people: [{ who: A, at: { u: 0.4, w: 1.6 }, act: 'talk' }]`);
    assert.match(audit(), /places something at u 0\.4, w 1\.6/, 'floor positions are checked inside shot() too');

    assert.match(staticMetrics(`export const S1 = shot({ people: [{ who: A, yaw: 0.5 }, { who: B }, { who: C }] });\n`), /1\/1 plans avec un personnage orienté.*1 plans à 3 personnages/);
    assert.match(staticMetrics(`export const S1 = () => <Stage><Staged yaw={-1} /></Stage>;\n`), /1\/1 plans avec un personnage orienté/);
    assert.match(staticMetrics(`export const S1 = shot({ focus: 0.6, people: [{ who: A }] });\n`), /0\/1 plans avec amorce floue au premier plan \(Foreground\) · 1 autres avec seulement un flou de profondeur/);
    assert.match(staticMetrics(`export const S1 = shot({ foreground: 'plant', people: [{ who: A }] });\n`), /1\/1 plans avec amorce floue au premier plan \(Foreground\)/);

    // the crash test runs when the project has react-dom: a stand-in is enough to reach the module load
    const nm = path.join(dir, 'node_modules');
    for (const [name, body] of [['typescript', "module.exports = require(process.env.TS_PATH);"], ['react', 'module.exports = { createElement: () => null };'], ['react-dom', 'module.exports = {};'], ['react-dom/server', 'module.exports = { renderToStaticMarkup: () => "" };'], ['react/jsx-runtime', 'module.exports = { jsx: () => null, jsxs: () => null };']]) {
      fs.mkdirSync(path.join(nm, name), { recursive: true });
      fs.writeFileSync(path.join(nm, name, 'index.js'), body);
    }
    process.env.TS_PATH = path.resolve('node_modules/typescript');
    fs.writeFileSync(path.join(dir, 'package.json'), '{}');
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), ids.map((id) => `export const ${id} = shot({ place: ROOM, people: [{ who: A, at: { u: 0.4, w: 0.5 }, act: 'talk' }] });\n`).join('').replace(/^/, `const ROOM = 1;\nconst A = (() => { throw new Error('cast: unknown garment "cape"'); })();\nconst shot = (x) => () => null;\n`));
    assert.match(audit(), /shots\.tsx crashes when it loads: cast: unknown garment "cape"/);
  } finally {
    delete process.env.TS_PATH;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('reviewer: an unreadable answer is never a validation, a text-only model is still heard, a refusal holds the render back', async () => {
  const { reviewEpisodeBoard, formatReviewFeedback, clearReviewBlock } = await import('../dist/orchestrator/reviewer.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-rev2-'));
  const epDir = path.join(dir, 'src', 'episodes', 'e');
  const outDir = path.join(dir, 'out', 'e');
  fs.mkdirSync(epDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(epDir, 'shots.tsx'), 'export const S1 = () => null;\n');
  fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify({ script: [{ text: 'Bonjour.' }], shots: [] }));
  fs.writeFileSync(path.join(outDir, 'storyboard.jpg'), 'strip');
  const replies = (list) => {
    const calls = [];
    return { calls, provider: { model: 'fake', label: 'fake', chat: async (o) => {
      calls.push(o.messages);
      const next = list.shift();
      if (next instanceof Error) throw next;
      return { text: next ?? '', toolCalls: [] };
    } } };
  };
  const refused = '{"pass":false,"summary":"non","issues":[{"shot":"S1","severity":"error","problem":"p","fix":"f"}]}';
  try {
    const twice = replies(['', 'toujours pas du json']);
    const unread = await reviewEpisodeBoard(twice.provider, dir, 'e');
    assert.equal(twice.calls.length, 2, 'asks a second time');
    assert.equal(unread.ok, false);
    const text = formatReviewFeedback(unread, 'e');
    assert.match(text, /NON VÉRIFIÉ/);
    assert.doesNotMatch(text, /VALIDÉ ✓/);
    assert.equal(unread.blocking, true, 'an unreadable answer fails closed and keeps render blocked');

    const second = replies(['', '{"pass":true,"summary":"ok","issues":[]}']);
    assert.equal((await reviewEpisodeBoard(second.provider, dir, 'e')).ok, true, 'the second answer counts');

    const textOnly = replies([new Error('400 image input not supported'), '{"pass":true,"summary":"ok","issues":[]}']);
    const code = await reviewEpisodeBoard(textOnly.provider, dir, 'e');
    assert.equal(code.sawImages, false);
    assert.ok(textOnly.calls[0][1].images?.length, 'first with the images');
    assert.equal(textOnly.calls[1][1].images, undefined, 'then without');
    assert.match(formatReviewFeedback(code, 'e'), /code seul/);

    const down = replies([new Error('503'), new Error('503')]);
    await assert.rejects(reviewEpisodeBoard(down.provider, dir, 'e'), /503/);

    const first = await reviewEpisodeBoard(replies([refused]).provider, dir, 'e');
    assert.equal(first.blocking, true, 'a refusal with rounds left holds the render');
    assert.equal(JSON.parse(fs.readFileSync(path.join(outDir, 'review.json'), 'utf8')).blocking, true);
    clearReviewBlock(dir, 'e');
    assert.equal(JSON.parse(fs.readFileSync(path.join(outDir, 'review.json'), 'utf8')).blocking, false);
    assert.equal((await reviewEpisodeBoard(replies([refused]).provider, dir, 'e', undefined, { final: true })).blocking, false, 'the last round never holds it');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('agent loop: the reviewer speaks after every tool result of the step, a refused board stops the render', async () => {
  const { runTurn } = await import('../dist/orchestrator/agent.js');
  const { Db } = await import('../dist/orchestrator/db.js');
  const { reviewRefusal } = await import('../dist/tools/whatif.js');
  const { clearReviewBlock } = await import('../dist/orchestrator/reviewer.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-loop-'));
  const root = path.join(dir, 'p');
  const epDir = path.join(root, 'src', 'episodes', 'e');
  fs.mkdirSync(epDir, { recursive: true });
  fs.mkdirSync(path.join(root, 'out', 'e'), { recursive: true });
  fs.writeFileSync(path.join(epDir, 'shots.tsx'), 'export const S1 = () => null;\n');
  fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify({ script: [{ text: 'Bonjour.' }], shots: [] }));
  fs.writeFileSync(path.join(root, 'out', 'e', 'storyboard.jpg'), 'strip');
  const db = new Db(path.join(dir, 'app.db'));
  const ok = (name) => ({ name, description: name, policy: 'auto', schema: { type: 'object' }, run: async () => ({ ok: true, summary: name }) });
  const registry = new ToolRegistry([{ ...ok('whatif_run'), policy: 'ask' }, ok('whatif_status'), ok('git')]);
  try {
    db.createProject('p', 'p', root);
    const th = db.createThread('p', 't');
    db.addMessage(th.id, 'user', 'go');
    let step = 0;
    const provider = { id: 'x', label: 'x', model: 'm', chat: async () => {
      step++;
      if (step === 1) return { text: '', toolCalls: [{ id: 'a', name: 'whatif_run', args: { episode: 'e', step: 'board' } }, { id: 'b', name: 'whatif_status', args: { episode: 'e' } }] };
      return { text: 'fini', toolCalls: [] };
    } };
    const reviewer = { model: 'r', label: 'r', chat: async () => ({ text: '{"pass":false,"summary":"non","issues":[{"shot":"S1","severity":"error","problem":"p","fix":"f"}]}', toolCalls: [] }) };
    const bus = { emit() {} };
    const config = { ...loadConfig(), maxSteps: 6, reviewMaxRounds: 2, approvalsMode: 'off', contextChars: 90_000 };
    await runTurn({ db, bus, config, registry, approvals: null, provider: () => provider, reviewProvider: () => reviewer }, th.id, new AbortController().signal);
    const rows = db.listMessages(th.id).map((m) => m.role);
    const firstTool = rows.indexOf('tool');
    assert.deepEqual(rows.slice(firstTool, firstTool + 3), ['tool', 'tool', 'user'], 'no user message between the two tool results');

    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'out', 'e', 'review.json'), 'utf8')).blocking, true);
    assert.match(reviewRefusal(root, 'e'), /independent reviewer refused this board[\s\S]*\[S1\] p/);
    clearReviewBlock(root, 'e');
    assert.equal(reviewRefusal(root, 'e'), null);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('modern prompt: a project with shot() is never told to draw with Hero and poseAt', async () => {
  const { buildMessages, modernSystemPrompt, SYSTEM_PROMPT } = await import('../dist/orchestrator/context.js');
  const modern = modernSystemPrompt();
  for (const legacy of ['makeLook', '<Hero', 'grabAt', 'tableSit', '<CustomRoom>', 'actPose']) assert.equal(modern.includes(legacy), false, `${legacy} left in the modern prompt`);
  assert.match(modern, /Write the shots with `shot\(/);
  for (const kept of ['whatif_run voice', 'Batching rule', 'Clock `t`', 'Framing.']) assert.ok(modern.includes(kept), `${kept} must stay`);
  assert.ok(SYSTEM_PROMPT.includes('makeLook'), 'older engines keep their instructions');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-prompt-'));
  const engine = path.join(dir, 'src', 'engine');
  fs.mkdirSync(engine, { recursive: true });
  const sys = () => buildMessages({ projectRoot: dir, history: [], maxChars: 90_000 }).map((m) => m.content).join('\n');
  try {
    assert.doesNotMatch(sys(), /## shot\(\): describe/);
    fs.writeFileSync(path.join(engine, 'shot.tsx'), 'export const shot = 1;\n');
    const text = sys();
    assert.match(text, /## shot\(\): describe/);
    assert.doesNotMatch(text, /Engine cheat sheet/, 'the Hero cheat sheet is gone');
    assert.match(text, /### Choosing the place/);
    assert.doesNotMatch(text, /### Choosing the set/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rhythm: words land on frames, the pace follows the length, the reviewer sees still and long shots', async () => {
  const { timedChanges, paceTarget, paceProblem } = await import('../dist/tools/whatif.js');
  const { shotWordFrames } = await import('../dist/orchestrator/context.js');
  const { timingMetrics, formatReviewFeedback } = await import('../dist/orchestrator/reviewer.js');
  assert.equal(timedChanges(`export const S1 = shot({ people: [{ who: A, act: 'idle', face: 'happy' }] });`), 0);
  assert.equal(timedChanges(`export const S1 = shot({ people: [{ who: A, beats: [{ at: 12, act: 'startle' }] }] });`), 1);
  assert.equal(timedChanges(`export const S1 = shot({ beats: [{ at: 30, cam: 'close' }], people: [{ who: A, at: { u: 0.2, w: 0.4 }, face: [[0, 'happy'], [20, 'shock']] }] });`), 2, 'a floor position is not a moment; a camera beat and a later face are');

  assert.deepEqual([paceTarget(20).minCutsPerMin, paceTarget(89).minCutsPerMin, paceTarget(962).minCutsPerMin], [24, 20, 10]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-pace-'));
  const ep = path.join(dir, 'src', 'episodes', 'e');
  fs.mkdirSync(ep, { recursive: true });
  try {
    const tl = (n, len) => ({ fps: 30, total: n * len, shots: Array.from({ length: n }, (_, i) => ({ id: `S${i + 1}`, len })), segments: Array.from({ length: n }, (_, i) => ({ shot: `S${i + 1}`, a: i * len, b: (i + 1) * len, t0: 0 })) });
    fs.writeFileSync(path.join(ep, 'timeline.json'), JSON.stringify(tl(36, 801)));
    assert.match(paceProblem(dir, 'e'), /PACE TOO SLOW for a long video .* 36 shots over 961\.2s/, 'the y-school case: 36 shots for 16 min');
    fs.writeFileSync(path.join(ep, 'timeline.json'), JSON.stringify(tl(214, 135)));
    assert.equal(paceProblem(dir, 'e'), null, '4.5 s shots pass for a long video');
    fs.writeFileSync(path.join(ep, 'timeline.json'), JSON.stringify(tl(28, 96)));
    assert.match(paceProblem(dir, 'e'), /short \(under 2\.5 min\)/, '3.2 s shots are too slow for a short now');

    fs.writeFileSync(path.join(ep, 'timeline.json'), JSON.stringify({ fps: 30, total: 120, shots: [{ id: 'S1', len: 60 }, { id: 'S2', len: 60 }], segments: [{ shot: 'S1', a: 0, b: 60, t0: 0 }, { shot: 'S2', a: 60, b: 120, t0: 0 }] }));
    fs.writeFileSync(path.join(ep, 'words.json'), JSON.stringify([{ w: "J'ai", s: 0 }, { w: 'soulevé,', s: 0.4 }, { w: 'Mes', s: 2.1 }, { w: 'ciseaux', s: 2.5 }]));
    assert.deepEqual(shotWordFrames(dir, 'e'), ["S1 (60f): J'ai@0 soulevé@12", 'S2 (60f): Mes@3 ciseaux@15'], 'frames are the shot\'s own clock, punctuation dropped');
    assert.deepEqual(shotWordFrames(dir, 'e', ['S2']), ['S2 (60f): Mes@3 ciseaux@15']);
    const report = { ok: true, pass: false, model: 'm', episode: 'e', summary: 's', issues: [{ shot: 'S2', severity: 'error', problem: 'p', fix: 'f' }], createdAt: '' };
    assert.match(formatReviewFeedback(report, 'e', shotWordFrames(dir, 'e', ['S2'])), /mot@image[\s\S]*S2 \(60f\): Mes@3 ciseaux@15/);
    assert.match(timingMetrics(tl(3, 300)), /médiane 10\.0 s, la plus longue 10\.0 s .* 3 plan\(s\) de plus de 6 s \(S1, S2, S3\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('edit_shot: one shot is replaced by its id, its neighbours and their comments stay', async () => {
  const { replaceShot } = await import('../dist/tools/fs.js');
  const src = "import x;\nexport const S1 = shot({ a: 1 });\n// S2 — gros plan\nexport const S2 = shot({ b: 2 });\n\nexport const S3 = () => null;\n";
  const two = replaceShot(src, 'S2', 'export const S2 = shot({ b: 9 });');
  assert.equal(two.replaced, true);
  assert.equal(two.text, "import x;\nexport const S1 = shot({ a: 1 });\n// S2 — gros plan\nexport const S2 = shot({ b: 9 });\n\nexport const S3 = () => null;\n");
  const one = replaceShot(src, 'S1', 'export const S1 = shot({ a: 7 });').text;
  assert.match(one, /S1 = shot\(\{ a: 7 \}\);\n+\/\/ S2 — gros plan\nexport const S2 = shot\(\{ b: 2 \}\)/, 'the comment of S2 stays above S2');
  assert.equal(replaceShot(src, 'S3', 'export const S3 = () => 1;').text.endsWith('export const S3 = () => 1;\n'), true, 'the last shot runs to the end');
  const added = replaceShot(src, 'S4', 'export const S4 = () => 4;');
  assert.equal(added.replaced, false);
  assert.match(added.text, /S3 = \(\) => null;\n\nexport const S4 = \(\) => 4;\n$/);
  const tool = fsTools.find((t) => t.name === 'edit_shot');
  assert.match(tool.validate({ episode: 'e', id: 'S2', code: 'const S2 = 1' }), /must start with `export const S2 =`/);
  assert.equal(tool.validate({ episode: 'e', id: 'S2', code: '// gros plan\nexport const S2 = shot({});' }), null);
});

test('agent loop: the same render failure twice stops the turn instead of retrying for hours', async () => {
  const { runTurn } = await import('../dist/orchestrator/agent.js');
  const { Db } = await import('../dist/orchestrator/db.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-stop-'));
  const db = new Db(path.join(dir, 'app.db'));
  let renders = 0;
  const registry = new ToolRegistry([
    { name: 'whatif_run', description: 'r', policy: 'ask', schema: { type: 'object' }, run: async (a) => (a.step === 'render' ? (renders++, { ok: false, summary: `$ modal_render.py\nexit 124 (timeout)\n[modal] sources: ${renders}0.5 MB` }) : { ok: true, summary: 'ok' }) },
    { name: 'read_file', description: 'r', policy: 'auto', schema: { type: 'object' }, run: async () => ({ ok: true, summary: 'ok' }) },
    { name: 'git', description: 'g', policy: 'auto', schema: { type: 'object' }, run: async () => ({ ok: true, summary: 'ok' }) },
  ]);
  try {
    fs.mkdirSync(path.join(dir, 'p'), { recursive: true });
    db.createProject('p', 'p', path.join(dir, 'p'));
    const th = db.createThread('p', 't');
    db.addMessage(th.id, 'user', 'go');
    let n = 0;
    const provider = { id: 'x', label: 'x', model: 'm', chat: async () => {
      n++;
      // render, a successful read in between (what fooled the old loop-breaker), render again, then render forever
      const name = n % 2 === 0 ? 'read_file' : 'whatif_run';
      return { text: '', toolCalls: [{ id: `c${n}`, name, args: name === 'read_file' ? { path: 'x' } : { episode: 'e', step: 'render' } }] };
    } };
    const config = { ...loadConfig(), maxSteps: 20, reviewMaxRounds: 0, approvalsMode: 'off', contextChars: 90_000 };
    await runTurn({ db, bus: { emit() {} }, config, registry, approvals: null, provider: () => provider, reviewProvider: () => null }, th.id, new AbortController().signal);
    assert.equal(renders, 2, 'stops after the second identical failure');
    const last = db.listMessages(th.id).at(-1);
    assert.match(last.content, /Arrêt : render échoue toujours pour la même raison \(timeout\)/);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('engine overlay: hidden files of the overlay folder are never copied into a project', async () => {
  const { applyEngineOverlay } = await import('../dist/tools/engine-overlay.js');
  const overlay = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-ovsrc-'));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-ovdst-'));
  try {
    fs.mkdirSync(path.join(overlay, 'files', 'src', 'engine'), { recursive: true });
    fs.mkdirSync(path.join(project, 'src', 'engine'), { recursive: true });
    fs.writeFileSync(path.join(overlay, 'files', '.DS_Store'), 'x');
    fs.writeFileSync(path.join(overlay, 'files', 'src', 'engine', '.DS_Store'), 'x');
    fs.writeFileSync(path.join(overlay, 'files', 'src', 'engine', 'new.ts'), 'export const n = 1;\n');
    const r = applyEngineOverlay(project, { overlayDir: overlay });
    assert.deepEqual(r.added, ['src/engine/new.ts']);
    assert.equal(fs.existsSync(path.join(project, '.DS_Store')), false);
  } finally {
    fs.rmSync(overlay, { recursive: true, force: true });
    fs.rmSync(project, { recursive: true, force: true });
  }
});

test('cast types: the channel heroine in one line, types that a story changes, eyes, stripes and dresses', async () => {
  const ts = (await import('typescript')).default;
  const src = fs.readFileSync(new URL('../engine-overlay/files/src/engine/cast.ts', import.meta.url), 'utf8');
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-cast2-'));
  const file = path.join(dir, 'cast.mjs');
  fs.writeFileSync(file, out);
  try {
    const { cast, CAST_TYPES, EYE_COLORS, COLORS } = await import(file);
    const her = cast({ as: 'heroine', seed: 'her' });
    assert.equal(her.cast.hairStyle, 'braided-bun');
    assert.equal(her.cast.newHair, true, 'drawn by hair.tsx, the rig head stays bald');
    assert.deepEqual(her.cast.iris, [EYE_COLORS.blue, EYE_COLORS.green], 'one blue eye, one green');
    assert.equal(her.cast.face.marks, 'freckles');
    assert.equal(her.cast.legs.id, 'joggers');
    assert.equal(her.cast.legs.accent, COLORS.mustard, 'the yellow side stripe');
    assert.deepEqual(her.cast.print, { text: 'her', color: COLORS.coral });
    assert.deepEqual(cast({ as: 'heroine', seed: 'her' }), her, 'the same every time: she stays the same across episodes');

    const party = cast({ as: 'heroine', seed: 'her', outfit: ['dress:green', 'formal:white'], face: { brows: 'arched' } });
    assert.equal(party.cast.top.id, 'dress', 'what is given wins over the type');
    assert.equal(party.cast.legs.id, 'dress', 'a dress is also the skirt');
    assert.equal(party.cast.face.marks, 'freckles', 'face fields merge: the freckles stay');
    assert.equal(party.cast.face.brows, 'arched');
    assert.equal(party.cast.hairStyle, 'braided-bun');

    assert.equal(cast({ seed: 'x', eyes: 'hazel' }).cast.iris[0], EYE_COLORS.hazel);
    assert.equal(cast({ seed: 'x' }).cast.iris, undefined, 'no colour given: the plain dark eye of the style');
    assert.equal(cast({ seed: 'x', outfit: ['joggers:navy'] }).cast.legs.accent, COLORS.white, 'joggers keep a stripe by default');
    assert.equal(cast({ seed: 'x', outfit: ['jeans'] }).cast.legs.accent, undefined);
    assert.throws(() => cast({ as: 'pirate' }), /unknown type "pirate" \(known: heroine, mother/);
    for (const t of Object.keys(CAST_TYPES)) assert.doesNotThrow(() => cast({ as: t, seed: t }), `type ${t} builds`);
    assert.equal(cast({ as: 'police', seed: 'p' }).hair, '#1E2A44', 'a navy cap, not the seed\'s hair colour');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('character audit resolves bounded component delegation without trusting text or unused declarations', async () => {
  const { shotsAudit } = await import('../dist/tools/whatif.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-delegate-'));
  const epDir = path.join(dir, 'src', 'episodes', 'room');
  fs.mkdirSync(epDir, { recursive: true });
  fs.writeFileSync(path.join(epDir, 'index.tsx'), 'S1');
  const audit = (source) => {
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), source);
    return shotsAudit(dir, 'room', { shots: [{ id: 'S1', size: 'medium' }] }, { shots: [{ id: 'S1', len: 60 }] }) ?? '';
  };
  try {
    assert.doesNotMatch(audit(`const Prim: React.FC<any> = p => <Staged {...p}/>; export const S1 = () => <Prim/>;`), /S1 .*has no character/);
    assert.doesNotMatch(audit(`function Inner() { return <Hero/>; } const Outer = () => <Inner/>; export function S1() { return <Outer/>; }`), /S1 .*has no character/);
    assert.match(audit(`export const S1 = () => { const unused = <Hero/>; return <g/>; };`), /S1 .*has no character/);
    assert.match(audit(`const Empty = () => <g/>; const Unused = () => <Hero/>; export const S1 = () => <Empty/>;`), /S1 .*has no character/);
    assert.match(audit(`// const Fake = () => <Hero/>;
 export const S1 = () => <g>{'<Hero/>'}</g>;`), /S1 .*has no character/);
    assert.match(audit(`const A = () => <B/>; const B = () => <A/>; export const S1 = () => <A/>;`), /character.*unknown|unknown.*character/i);
    assert.match(audit(`export const S1 = () => <Mystery/>;`), /character.*unknown|unknown.*character/i);
    // Real phone close-ups delegate to a room with imported decor. Unknown imports
    // must not be assumed empty or used as proof of a character.
    assert.match(audit(`import { WallClock } from './engine'; const Room = () => <g><WallClock/></g>; const PhoneScreen = () => <g><rect/></g>; export const S1 = () => <g><Room/><PhoneScreen/></g>;`), /S1 .*character presence unknown/);
    assert.match(audit(`const Room = () => <g><rect/></g>; const PhoneScreen = () => <g><circle/><path/></g>; export const S1 = () => <g><Room/><PhoneScreen/></g>;`), /S1 .*has no character/);
    const ids = ['S1','S2','S3'];
    fs.writeFileSync(path.join(epDir, 'index.tsx'), ids.join(' '));
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), `const Prim = () => <Staged/>;\n` + ids.map(id => `export const ${id} = () => <Prim/>;`).join('\n'));
    assert.match(shotsAudit(dir, 'room', {shots: ids.map(id => ({id, size:'medium'}))}, {shots:ids.map(id => ({id, len:60}))}) ?? '', /shots with people change nothing/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('real telephone-salon shots do not falsely lose delegated characters', async () => {
  const { shotsAudit } = await import('../dist/tools/whatif.js');
  const root = path.resolve('test/fixtures/telephone-salon');
  const src = path.join(root, 'src/episodes/telephone-salon');
  const episode = JSON.parse(fs.readFileSync(path.join(src, 'episode.json'), 'utf8'));
  const timeline = JSON.parse(fs.readFileSync(path.join(src, 'timeline.json'), 'utf8'));
  const result = shotsAudit(root, 'telephone-salon', episode, timeline) ?? '';
  for (const id of ['S9','S10','S12']) {
    const one = shotsAudit(root, 'telephone-salon', episode, { ...timeline, shots: timeline.shots.filter(s => s.id === id) }) ?? '';
    assert.doesNotMatch(one, new RegExp(`${id} .*has no character`));
  }
  assert.match(result, /S6 .*character presence unknown/);
  assert.match(result, /S19 .*character presence unknown/);
});

test('vertical 9:16 pace: paceTarget and shotlist.py cut a 160s vertical episode at short rhythm (>= 20 cuts/min)', async () => {
  const { paceTarget } = await import('../dist/tools/whatif.js');
  const { execFileSync } = await import('node:child_process');
  assert.deepEqual(
    { minCutsPerMin: paceTarget(160, '9:16').minCutsPerMin, maxShotSec: paceTarget(160, '9:16').maxShotSec },
    { minCutsPerMin: 20, maxShotSec: 5 },
  );
  assert.deepEqual(
    { minCutsPerMin: paceTarget(160, '16:9').minCutsPerMin, maxShotSec: paceTarget(160, '16:9').maxShotSec },
    { minCutsPerMin: 10, maxShotSec: 9 },
  );

  // Build a 160-second synthetic French narration + words.json and verify shotlist.py cuts ~60+ shots in 9:16 vs ~35 in 16:9
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-shotlist916-'));
  try {
    const epDir = path.join(dir, 'src', 'episodes', 'vert');
    fs.mkdirSync(epDir, { recursive: true });
    const sentences = Array.from(
      { length: 40 },
      (_, i) => `Ensuite Léa regarde le téléphone posé sur la table numéro ${i + 1}, et Marc répond tout bas devant Luisa.`,
    );
    const words = [];
    let t = 0.2;
    for (const s of sentences) {
      const toks = s.split(/\s+/);
      for (const w of toks) {
        words.push({ w, s: Number(t.toFixed(3)), e: Number((t + 0.22).toFixed(3)) });
        t += 0.25;
      }
      t += 0.25; // clause pause around ~160s total
    }
    fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify(words));
    const baseEp = {
      id: 'Vert',
      slug: 'vert',
      title: ['CE QUE J’AI VU', 'SUR SON TÉLÉPHONE'],
      defaultSet: 'salon',
      script: sentences.map((text, i) => ({ beat: `b${i + 1}`, text })),
      shots: [],
    };
    fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify({ ...baseEp, aspect: '9:16' }));
    execFileSync('python3', [path.resolve('pipeline/shotlist.py'), 'vert', '--project', dir], { stdio: 'pipe' });
    const ep916 = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));
    assert.ok(ep916.shots.length >= 55, `expected >= 55 shots for 160s 9:16, got ${ep916.shots.length}`);

    fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify({ ...baseEp, aspect: '16:9' }));
    execFileSync('python3', [path.resolve('pipeline/shotlist.py'), 'vert', '--project', dir], { stdio: 'pipe' });
    const ep169 = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));
    assert.ok(ep916.shots.length > ep169.shots.length + 12, `9:16 (${ep916.shots.length}) must cut faster than 16:9 (${ep169.shots.length})`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('reviewer: keeps >25KB episode.json script, reads 9:16 from studio.config.ts, extracts cast/components and DIRECTOR size mismatches', async () => {
  const { summarizeShotsCode, reviewEpisodeBoard } = await import('../dist/orchestrator/reviewer.js');
  const code = [
    `const NARR = cast({ seed: 'narr' });`,
    `const MARC = cast({ seed: 'marc' });`,
    `const Prim = (p) => <Staged {...p} />;`,
    `export const S1 = ({ t }) => <Stage><Prim who={NARR} at={{ u: 0.4, w: 0.5 }} /></Stage>;`,
    `export const S2 = ({ t }) => <g><rect /></g>;`,
  ].join('\n');
  const summary = summarizeShotsCode(code);
  assert.match(summary, /### Composants du fichier[\s\S]*const Prim =/);
  assert.match(summary, /- S1 \(personnages cités : NARR\):/);
  assert.match(summary, /- S2 \(personnages cités : aucun\):/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-bigrev-'));
  try {
    const epDir = path.join(dir, 'src', 'episodes', 'big');
    const outDir = path.join(dir, 'out', 'big');
    fs.mkdirSync(epDir, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'studio.config.ts'), `export const STUDIO = { width: 1080, height: 1920, aspect: '9:16' };\n`);
    // Build an episode.json > 28 KB without explicit aspect, plus a S6 size mismatch vs DIRECTOR.md
    const bigScript = Array.from({ length: 180 }, (_, i) => ({
      beat: `beat-${i + 1}`,
      text: `Phrase narrative numéro ${i + 1} avec un témoin unique PHRASE_FINALE_${i + 1} dans le salon de manucure.`,
    }));
    const epJson = JSON.stringify(
      {
        id: 'Big',
        slug: 'big',
        script: bigScript,
        shots: [
          { id: 'S1', size: 'wide', set: 'nails', note: 'ouverture' },
          { id: 'S6', size: 'insert', set: 'nails', note: 'reclassé en douce' },
        ],
      },
      null,
      2,
    );
    assert.ok(Buffer.byteLength(epJson) > 25_000, `episode.json should exceed 25 KB (got ${Buffer.byteLength(epJson)})`);
    fs.writeFileSync(path.join(epDir, 'episode.json'), epJson);
    fs.writeFileSync(
      path.join(epDir, 'DIRECTOR.md'),
      `# DIRECTOR\n\n| plan | cadrage | action |\n|---|---|---|\n| S1 | large | ouverture |\n| S6 | close | réaction visage de Léa |\n`,
    );
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), code);
    fs.writeFileSync(path.join(outDir, 'storyboard.jpg'), 'fake');

    let capturedPrompt = '';
    const provider = {
      model: 'fake-rev',
      label: 'fake',
      chat: async ({ messages }) => {
        capturedPrompt = messages.find((m) => m.role === 'user')?.content ?? '';
        return { text: JSON.stringify({ pass: true, summary: 'OK', issues: [] }) };
      },
    };
    await reviewEpisodeBoard(provider, dir, 'big');
    assert.match(capturedPrompt, /orientation:\s*9:16/, 'falls back to studio.config.ts for 9:16');
    assert.match(capturedPrompt, /Phrase narrative numéro 1\b/, 'script is NOT dropped when episode.json > 25 KB');
    assert.match(capturedPrompt, /écarts de taille DIRECTOR\.md ↔ episode\.json \(1\) : S6 \(DIRECTOR\.md="close" vs episode\.json="insert"\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('suite-telephone-salon guards: boardStale, >50% hand-written shots, phoneShot, portraitFramingErrors & directorSizeMismatches', async () => {
  const { boardStale, shotsAudit, portraitFramingErrors, directorSizeMismatches } = await import('../dist/tools/whatif.js');
  const { defaultRegistry } = await import('../dist/tools/index.js');

  // 1. Real telephone-salon fixture: portraitFramingErrors catches 16:9 ceiling rect + zoom 1.0, and directorSizeMismatches catches S6 close -> insert
  const fixSrc = path.resolve('test/fixtures/telephone-salon/src/episodes/telephone-salon');
  const fixShots = fs.readFileSync(path.join(fixSrc, 'shots.tsx'), 'utf8');
  const fixDirMd = fs.readFileSync(path.join(fixSrc, 'DIRECTOR.md'), 'utf8');
  const fixEp = JSON.parse(fs.readFileSync(path.join(fixSrc, 'episode.json'), 'utf8'));
  assert.deepEqual(directorSizeMismatches(fixDirMd, fixEp), [], 'original 2b35574 DIRECTOR.md and episode.json match');
  const mutatedEp = {
    ...fixEp,
    shots: fixEp.shots.map((s) => (s.id === 'S6' ? { ...s, size: 'insert' } : s)),
  };
  assert.deepEqual(directorSizeMismatches(fixDirMd, mutatedEp), ['S6 (DIRECTOR.md="close" vs episode.json="insert")']);

  const fixFraming = portraitFramingErrors(fixShots, { S1: fixShots.slice(fixShots.indexOf('export const S1')) }, ['S1'], { S1: { size: 'wide' } });
  assert.ok(fixFraming.some((e) => /clamps its backdrop\/ceiling to y=0\.\.1080/.test(e)), 'catches y=0 width=1920 ceiling rect');
  assert.ok(fixFraming.some((e) => /S1 frames a 9:16 shot with a 16:9 wide zoom \(1 around y=620\)/.test(e)), 'catches zoom=1.0 at y=620');
  const reflFraming = portraitFramingErrors(`<g transform="translate(0 1080) scale(1 -1)"><rect /></g>`);
  assert.ok(reflFraming.some((e) => /flips a floor reflection around y=1080/.test(e)), 'catches translate(0 1080) scale(1 -1)');

  // 2. Hand-written shot rule (>50% character shots without shot() refused; inserts & phoneShot accepted) + boardStale + 9:16 e2e gate simulation
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-guards-'));
  try {
    const slug = 'salon916';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    const outDir = path.join(dir, 'out', slug);
    const pubDir = path.join(dir, 'public', slug);
    fs.mkdirSync(path.join(dir, 'src', 'engine'), { recursive: true });
    fs.mkdirSync(epDir, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });
    fs.mkdirSync(pubDir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'engine', 'shot.tsx'), 'export const shot = () => () => null;\nexport const phoneShot = () => () => null;\n');

    const ids = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'];
    fs.writeFileSync(path.join(epDir, 'index.tsx'), `export const salon916 = defineEpisode("Salon", { timeline, shots: { ${ids.join(', ')} } });\n`);
    const tl6 = { fps: 30, total: 360, segments: ids.map((id, i) => ({ shot: id, a: i * 60, b: (i + 1) * 60 })), shots: ids.map((id) => ({ id, len: 60, key: 18 })) };
    const ep6Char = { aspect: '9:16', script: Array.from({ length: 4 }, (_, i) => ({ beat: `b${i}`, text: 'Un texte français complet et fluide dans le salon.' })), science: [{ claim: 'c', working: 'w', source: 's' }], shots: ids.map((id) => ({ id, size: 'medium', set: 'nails', note: 'scène' })) };

    // 4/6 character shots written by hand -> refused
    const fourByHand = [
      `export const S1 = shot({ place: R, cam: 'medium', people: [{ who: A, on: 'tech1', act: 'talk', beats: [{ at: 12, face: 'shock' }] }] });`,
      `export const S2 = shot({ place: R, cam: 'close', people: [{ who: A, on: 'tech1', act: 'talk', beats: [{ at: 12, face: 'happy' }] }] });`,
      ...['S3', 'S4', 'S5', 'S6'].map(
        (id) => `export const ${id} = ({ t }) => <Stage><Staged who={A} at={{ u: 0.4, w: 0.5 }} act="talk" face={faceAt(t, [[0, 'neutral'], [15, 'shock']])} /></Stage>;`,
      ),
    ].join('\n');
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), fourByHand);
    assert.match(shotsAudit(dir, slug, ep6Char, tl6) ?? '', /4\/6 shots with people are written by hand instead of shot/);

    // Same 4 shots marked as "insert" (e.g. phoneShot / object inserts) -> accepted!
    const epWithInserts = {
      ...ep6Char,
      shots: ids.map((id, i) => ({ id, size: i >= 2 ? 'insert' : 'medium', set: 'nails', note: 'insert téléphone' })),
    };
    const withPhoneShots = [
      `export const S1 = shot({ place: R, cam: 'medium', people: [{ who: A, on: 'tech1', act: 'talk', beats: [{ at: 12, face: 'shock' }] }] });`,
      `export const S2 = shot({ place: R, cam: 'close', people: [{ who: A, on: 'tech1', act: 'talk', beats: [{ at: 12, face: 'happy' }] }] });`,
      `export const S3 = phoneShot({ contact: { name: 'Inconnu' }, messages: [{ from: 'them', text: 'Salut', at: 10 }] });`,
      `export const S4 = phoneShot({ lock: { time: '21:14' }, notify: { title: 'Chloé', text: 'Tu me manques', at: 12 } });`,
      `export const S5 = ({ t }) => <g transform={camPush(t, 60, 960, 540, 1.2, 1.3)}><rect x={800} y={400} width={320} height={200} /></g>;`,
      `export const S6 = ({ t }) => <g transform={camPush(t, 60, 960, 540, 1.2, 1.3)}><circle cx={960} cy={540} r={90} /></g>;`,
    ].join('\n');
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), withPhoneShots + `\n// poseAt(t, []) act: 'talk' at: 10 at: 12 at: 15 at: 20\n`);
    assert.equal(shotsAudit(dir, slug, epWithInserts, tl6), null, 'phoneShot + insert shots pass shotsAudit cleanly');

    // boardStale check: storyboard older than shots.tsx blocks render; current storyboard passes
    const boardPath = path.join(outDir, 'storyboard.jpg');
    const shotsPath = path.join(epDir, 'shots.tsx');
    fs.writeFileSync(boardPath, 'jpg');
    const now = Date.now() / 1000;
    fs.utimesSync(boardPath, now - 20, now - 20);
    fs.utimesSync(shotsPath, now, now);
    assert.match(boardStale(dir, slug) ?? '', /shots\.tsx changed after the last board/);

    // End-to-end prerequisite simulation on a 160s 9:16 episode via whatif_run:
    // (a) 36 shots over 160s in 9:16 -> refused by vertical pace gate (needs >= 20 cuts/min)
    fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify([{ w: 'un', s: 0, e: 0.5 }]));
    fs.writeFileSync(path.join(pubDir, 'voice.wav'), 'wav');
    fs.writeFileSync(path.join(epDir, 'DIRECTOR.md'), '# DIRECTOR\n'.padEnd(260, 'Mise en scène détaillée du salon de manucure en 9:16. '));
    const slowIds = Array.from({ length: 36 }, (_, i) => `S${i + 1}`);
    const slowSegs = slowIds.map((id, i) => ({ shot: id, a: Math.round((i * 4800) / 36), b: Math.round(((i + 1) * 4800) / 36) }));
    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify({ ...ep6Char, shots: slowIds.map((id) => ({ id, size: 'medium', set: 'nails', note: 'action' })) }),
    );
    fs.writeFileSync(
      path.join(epDir, 'timeline.json'),
      JSON.stringify({ fps: 30, total: 4800, segments: slowSegs, shots: slowIds.map((id) => ({ id, len: 133, key: 18 })) }),
    );
    const ctx = { projectId: 'p', projectRoot: dir, dataRoot: dir, skillDir: dir, log: () => {} };
    const slowRes = await defaultRegistry().run('whatif_run', { episode: slug, step: 'stills' }, ctx);
    assert.equal(slowRes.ok, false);
    assert.match(slowRes.summary, /PACE TOO SLOW for a vertical short \(9:16, any length\)/);

    // (b) 60 shots over 160s passes pace, then stale board blocks render!
    const fastIds = Array.from({ length: 60 }, (_, i) => `S${i + 1}`);
    const fastSegs = fastIds.map((id, i) => ({ shot: id, a: i * 80, b: (i + 1) * 80 }));
    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify({ ...ep6Char, shots: fastIds.map((id) => ({ id, size: 'medium', set: 'nails', note: 'action' })) }),
    );
    fs.writeFileSync(
      path.join(epDir, 'timeline.json'),
      JSON.stringify({ fps: 30, total: 4800, segments: fastSegs, shots: fastIds.map((id) => ({ id, len: 80, key: 18 })) }),
    );
    fs.writeFileSync(path.join(epDir, 'index.tsx'), `export const salon916 = defineEpisode("Salon", { timeline, shots: { ${fastIds.join(', ')} } });\n`);
    fs.writeFileSync(
      shotsPath,
      fastIds
        .map((id) => `export const ${id} = shot({ place: R, cam: 'medium', people: [{ who: A, on: 'tech1', act: 'talk', beats: [{ at: 12, face: 'shock' }] }] });`)
        .join('\n'),
    );
    fs.utimesSync(boardPath, now - 20, now - 20);
    fs.utimesSync(shotsPath, now + 5, now + 5);
    const staleRes = await defaultRegistry().run('whatif_run', { episode: slug, step: 'render' }, ctx);
    assert.equal(staleRes.ok, false);
    assert.match(staleRes.summary, /shots\.tsx changed after the last board/);
    fs.utimesSync(boardPath, now + 10, now + 10);
    assert.equal(boardStale(dir, slug), null, 'fresh storyboard clears boardStale');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('projects and threads archiving, renaming, and activity metadata over HTTP + SQLite migration', async () => {
  const { dir, app } = tmpApp();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const port = app.server.address().port;
  const base = `http://127.0.0.1:${port}`;
  try {
    const p1 = await (
      await fetch(`${base}/api/projects`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Ancien Projet' }),
      })
    ).json();
    const p2 = await (
      await fetch(`${base}/api/projects`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Projet Actif' }),
      })
    ).json();
    assert.equal(p1.project.archived_at, null);
    assert.equal(p2.project.archived_at, null);

    // Create two threads in p2
    const t1 = await (
      await fetch(`${base}/api/threads`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId: p2.project.id, title: 'Brouillon initial' }),
      })
    ).json();
    const t2 = await (
      await fetch(`${base}/api/threads`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId: p2.project.id, title: 'Conversation principale' }),
      })
    ).json();
    assert.equal(t1.archived_at, null);
    assert.equal(t2.archived_at, null);

    // Archive thread t1 and rename t2
    const t1Arch = await (
      await fetch(`${base}/api/threads/${t1.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ archived: true }),
      })
    ).json();
    assert.equal(typeof t1Arch.archived_at, 'string');

    const t2Ren = await (
      await fetch(`${base}/api/threads/${t2.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: ' Montage final ' }),
      })
    ).json();
    assert.equal(t2Ren.title, 'Montage final');

    // Archive project p1
    const p1Arch = await (
      await fetch(`${base}/api/projects/${p1.project.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ archived: true, name: 'Ancien Projet (V1)' }),
      })
    ).json();
    assert.equal(typeof p1Arch.archived_at, 'string');
    assert.equal(p1Arch.name, 'Ancien Projet (V1)');

    // Verify GET /api/projects reflects archive state and thread counts
    const list = await (await fetch(`${base}/api/projects`)).json();
    const gotP1 = list.find((p) => p.id === p1.project.id);
    const gotP2 = list.find((p) => p.id === p2.project.id);
    assert.ok(gotP1.archived_at);
    assert.equal(gotP2.archived_at, null);
    assert.equal(gotP2.threadCount, 1);
    assert.equal(gotP2.archivedThreadCount, 1);
    assert.equal(typeof gotP2.lastActivityAt, 'string');

    // Unarchive project p1 and thread t1
    const p1Restored = await (
      await fetch(`${base}/api/projects/${p1.project.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ archived: false }),
      })
    ).json();
    assert.equal(p1Restored.archived_at, null);

    const t1Restored = await (
      await fetch(`${base}/api/threads/${t1.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ archived: false }),
      })
    ).json();
    assert.equal(t1Restored.archived_at, null);

    // Verify static UI serves theme toggle & archive hooks
    const indexHtml = await (await fetch(`${base}/`)).text();
    assert.match(indexHtml, /theme-toggle/);
    assert.match(indexHtml, /toggle-archived-projects/);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('loop-breaker: hashes full tool args (>240 chars) without false stops, and emits assistant message on real 5x identical loop', async () => {
  const { runTurn } = await import('../dist/orchestrator/agent.js');
  const { Db } = await import('../dist/orchestrator/db.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-loophash-'));
  const db = new Db(path.join(dir, 'app.db'));
  try {
    const pRoot = path.join(dir, 'p');
    fs.mkdirSync(path.join(pRoot, 'src', 'episodes', 'ep'), { recursive: true });
    fs.writeFileSync(
      path.join(pRoot, 'src', 'episodes', 'ep', 'shots.tsx'),
      'export const S1 = 1;\nconst place = STREET;\nexport const S2 = 2;\nconst place2 = STREET;\n',
    );
    const fsReg = new ToolRegistry(fsTools);
    const ctx = { projectId: 'p', projectRoot: pRoot, dataRoot: dir, skillDir: null, log: () => {} };
    const dup = await fsReg.run('edit_file', { path: 'src/episodes/ep/shots.tsx', edits: [{ oldText: 'STREET', newText: 'FRONT' }] }, ctx);
    assert.equal(dup.ok, false);
    assert.match(dup.summary, /matches at lines 2, 4/);
    assert.match(dup.summary, /prefer edit_shot/);

    db.createProject('p', 'p', pRoot);

    // Case 1: 6 failed calls that share a 300-char prefix in args, but differ at the end -> must NOT trigger 5x stop!
    const th1 = db.createThread('p', 't1');
    db.addMessage(th1.id, 'user', 'fix shots');
    let calls1 = 0;
    const longPrefix = 'A'.repeat(300);
    const reg1 = new ToolRegistry([
      {
        name: 'edit_file',
        description: 'e',
        policy: 'auto',
        schema: { type: 'object' },
        run: async (a) => (a.tail === 6 ? { ok: true, summary: 'ok' } : { ok: false, summary: 'oldText not found' }),
      },
      { name: 'git', description: 'g', policy: 'auto', schema: { type: 'object' }, run: async () => ({ ok: true, summary: 'ok' }) },
    ]);
    const prov1 = {
      id: 'x',
      label: 'x',
      model: 'm',
      chat: async () => {
        calls1++;
        if (calls1 <= 6) {
          return { text: '', toolCalls: [{ id: `c${calls1}`, name: 'edit_file', args: { prefix: longPrefix, tail: calls1 } }] };
        }
        return { text: 'Tout est corrigé.', toolCalls: [] };
      },
    };
    const config = { ...loadConfig(), maxSteps: 20, reviewMaxRounds: 0, approvalsMode: 'off', contextChars: 90_000 };
    await runTurn({ db, bus: { emit() {} }, config, registry: reg1, approvals: null, provider: () => prov1, reviewProvider: () => null }, th1.id, new AbortController().signal);
    assert.equal(calls1, 7, '6 distinct >240-char edit_file calls should not be killed at attempt 5');
    assert.equal(db.listMessages(th1.id).at(-1).content, 'Tout est corrigé.');

    // Case 2: 5 genuinely identical failing calls -> stops cleanly AND records an assistant message explaining why
    const th2 = db.createThread('p', 't2');
    db.addMessage(th2.id, 'user', 'loop');
    let calls2 = 0;
    const prov2 = {
      id: 'x',
      label: 'x',
      model: 'm',
      chat: async () => {
        calls2++;
        return { text: '', toolCalls: [{ id: `k${calls2}`, name: 'edit_file', args: { prefix: longPrefix, tail: 1 } }] };
      },
    };
    await runTurn({ db, bus: { emit() {} }, config, registry: reg1, approvals: null, provider: () => prov2, reviewProvider: () => null }, th2.id, new AbortController().signal);
    assert.equal(calls2, 5);
    const last2 = db.listMessages(th2.id).at(-1);
    assert.equal(last2.role, 'assistant');
    assert.match(last2.content, /Arrêt : l'outil "edit_file" a échoué 5 fois de suite/);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('codex provider: normalizes gpt 6.1 terra/sol, converts Responses payload + images/tools, and auto-refreshes OAuth on 401', async () => {
  const http = await import('node:http');
  const { codexProvider, normalizeCodexModel, toCodexResponsesPayload } = await import('../dist/orchestrator/providers/codex.js');
  const { Db } = await import('../dist/orchestrator/db.js');
  const { providerConfig, reviewProviderConfig } = await import('../dist/orchestrator/providers/index.js');

  assert.deepEqual(normalizeCodexModel('gpt 6.1 terra'), { model: 'gpt-6.1-terra', effort: 'medium' });
  assert.deepEqual(normalizeCodexModel('GPT 6.1 Sol:low'), { model: 'gpt-6.1-sol', effort: 'low' });

  const converted = toCodexResponsesPayload(
    [
      { role: 'system', content: 'System rule' },
      { role: 'user', content: 'Look at this', images: [{ mime: 'image/png', data: 'AAAA' }] },
      { role: 'assistant', content: 'Checking', toolCalls: [{ id: 'call_1', name: 'read_file', args: { path: 'a.ts' } }] },
      { role: 'tool', toolCallId: 'call_1', name: 'read_file', content: 'ok\n1| const x = 1;' },
    ],
    [{ type: 'function', function: { name: 'read_file', description: 'Read', parameters: { type: 'object' } } }],
    'gpt 6.1 terra',
  );
  assert.equal(converted.model, 'gpt-6.1-terra');
  assert.equal(converted.instructions, 'System rule');
  assert.equal(converted.tools[0].name, 'read_file');
  assert.equal(converted.input[0].content[1].type, 'input_image');
  assert.equal(converted.input[2].type, 'function_call');
  assert.equal(converted.input[3].type, 'function_call_output');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-codex-'));
  const authPath = path.join(dir, 'auth.json');
  fs.writeFileSync(
    authPath,
    JSON.stringify({
      auth_mode: 'chatgpt',
      tokens: { access_token: 'stale-token', refresh_token: 'ref-123', account_id: 'acc_42' },
    }),
  );

  let responsesHits = 0;
  let refreshHits = 0;
  const srv = http.createServer(async (req, res) => {
    if (req.url === '/oauth/token') {
      refreshHits++;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ access_token: 'fresh-token', refresh_token: 'ref-456' }));
      return;
    }
    if (req.url === '/responses') {
      responsesHits++;
      if (req.headers.authorization === 'Bearer stale-token') {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'expired' }));
        return;
      }
      assert.equal(req.headers.authorization, 'Bearer fresh-token');
      assert.equal(req.headers['chatgpt-account-id'], 'acc_42');
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'Salut ' })}\n\n`);
      res.write(
        `data: ${JSON.stringify({
          type: 'response.output_item.done',
          item: { type: 'function_call', call_id: 'c_99', name: 'repo_map', arguments: '{"maxFiles":10}' },
        })}\n\n`,
      );
      res.write(`data: ${JSON.stringify({ type: 'response.completed', response: { status: 'completed' } })}\n\n`);
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const db = new Db(path.join(dir, 'app.db'));
  try {
    const prov = codexProvider({
      baseURL: `http://127.0.0.1:${port}`,
      oauthTokenUrl: `http://127.0.0.1:${port}/oauth/token`,
      authPath,
      model: 'gpt 6.1 terra',
    });
    let streamed = '';
    const out = await prov.chat({
      messages: [{ role: 'user', content: 'Go' }],
      tools: [],
      onText: (d) => (streamed += d),
    });
    assert.equal(refreshHits, 1, '401 triggers OAuth refresh');
    assert.equal(responsesHits, 2);
    assert.equal(streamed, 'Salut ');
    assert.equal(out.text, 'Salut ');
    assert.deepEqual(out.toolCalls, [{ id: 'c_99', name: 'repo_map', args: { maxFiles: 10 } }]);
    const savedAuth = JSON.parse(fs.readFileSync(authPath, 'utf8'));
    assert.equal(savedAuth.tokens.access_token, 'fresh-token');

    // Verify DB codex settings override differing .env provider cleanly
    db.setSetting('provider', 'codex');
    db.setSetting('model', 'gpt-6.1-terra');
    db.setSetting('reviewProvider', 'codex');
    db.setSetting('reviewModel', 'gpt-6.1-sol');
    assert.equal(providerConfig(db).provider, 'codex');
    assert.equal(providerConfig(db).model, 'gpt-6.1-terra');
    assert.equal(reviewProviderConfig(db).provider, 'codex');
    assert.equal(reviewProviderConfig(db).model, 'gpt-6.1-sol');
  } finally {
    db.close();
    await new Promise((r) => srv.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('codex run fixes: precheck skips expensiveFails, delegated shot() helpers, phoneShot as insert & translucent 9:16 rect', async () => {
  const { shotsAudit, portraitFramingErrors } = await import('../dist/tools/whatif.js');
  const { Db } = await import('../dist/orchestrator/db.js');
  const { ToolRegistry } = await import('../dist/tools/index.js');
  const { runTurn } = await import('../dist/orchestrator/agent.js');
  const { loadConfig } = await import('../dist/orchestrator/config.js');

  // 1. Translucent 9:16 siren/lighting overlay is allowed; opaque 16:9 backdrop rect reports line number
  const translucentSrc = [
    `export const S1 = shot({`,
    `  place: SALON,`,
    `  extra: (t) => <rect x={0} y={0} width={1920} height={1080} fill="#3F6BD8" opacity={0.1 + 0.08 * Math.sin(t * 0.33)} />,`,
    `});`,
  ].join('\n');
  assert.deepEqual(portraitFramingErrors(translucentSrc, { S1: translucentSrc }, ['S1']), []);
  const opaqueSrc = ['const x = 1;', 'const y = 2;', '<rect x={0} y={0} width={1920} height={220} fill="#fff" />'].join('\n');
  const opaqueErrs = portraitFramingErrors(opaqueSrc);
  assert.equal(opaqueErrs.length, 1);
  assert.match(opaqueErrs[0], /\(line 3\).*clamps its backdrop\/ceiling to y=0\.\.1080/);

  // 2. Delegated local shot() helpers (EARLY/LATER) + phoneShot with size="close" pass shotsAudit
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-codex-fixes-'));
  const db = new Db(path.join(dir, 'app.db'));
  try {
    const slug = 'delegated';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    fs.mkdirSync(path.join(dir, 'src', 'engine'), { recursive: true });
    fs.mkdirSync(epDir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'engine', 'shot.tsx'), 'export const shot = () => () => null;\nexport const phoneShot = () => () => null;\n');
    const ids = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'];
    fs.writeFileSync(path.join(epDir, 'index.tsx'), `export const delegated = defineEpisode("D", { timeline, shots: { ${ids.join(', ')} } });\n`);
    const tl = { fps: 30, total: 360, segments: ids.map((id, i) => ({ shot: id, a: i * 60, b: (i + 1) * 60 })), shots: ids.map((id) => ({ id, len: 60, key: 18 })) };
    const ep = {
      aspect: '9:16',
      script: Array.from({ length: 4 }, (_, i) => ({ beat: `b${i}`, text: 'Une histoire complète en français.' })),
      shots: ids.map((id) => ({ id, size: id === 'S5' ? 'close' : 'medium', set: 'bedroom', note: 'action' })),
    };
    const shotsCode = [
      `export const S1 = shot({ place: BED, cam: 'wide', people: [{ who: A, act: 'explain', beats: [{ at: 18, face: 'worried' }] }] });`,
      `export const S2 = shot({ place: BED, cam: 'medium', people: [{ who: B, act: 'think', beats: [{ at: 20, act: 'shrug' }] }] });`,
      `const EARLY = shot({ place: BED, cam: 'medium', people: [{ who: A, act: 'hold', hold: 'phone', face: 'happy' }] });`,
      `const LATER = shot({ place: BED, cam: 'medium', people: [{ who: A, act: 'hold', hold: 'phone', face: 'worried' }, { who: B, act: 'nod', face: 'happy' }] });`,
      `export const S3 = ({ t, ...props }) => (t < 32 ? <EARLY {...props} t={t} /> : <LATER {...props} t={t} />);`,
      `export const S4 = shot({ place: BED, cam: 'close', people: [{ who: A, act: 'idle', beats: [{ at: 12, act: 'slump', face: 'dizzy' }] }] });`,
      `export const S5 = phoneShot({ name: 'Cagnotte', back: BED, messages: [{ at: 4, text: 'Objectif atteint' }] });`,
      `export const S6 = shot({ place: BED, cam: 'medium', people: [{ who: B, act: 'question', beats: [{ at: 22, act: 'point' }] }] });`,
    ].join('\n');
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), shotsCode);
    assert.equal(shotsAudit(dir, slug, ep, tl), null, 'delegated EARLY/LATER shot() and phoneShot(size=close) pass cleanly');

    // 3. runTurn: 4 local pre-flight rejections ("cannot run stills yet — ...") do NOT trip expensiveFails,
    //    whereas 3 real Modal runtime failures DO stop the turn.
    db.createProject('p', 'p', dir);
    const config = { ...loadConfig(), maxSteps: 20, reviewMaxRounds: 0, approvalsMode: 'off', contextChars: 90_000 };

    let preAttempts = 0;
    const regPre = new ToolRegistry([
      {
        name: 'whatif_run',
        description: 'w',
        policy: 'auto',
        schema: { type: 'object' },
        run: async () => {
          preAttempts++;
          if (preAttempts <= 4) {
            return { ok: false, summary: `whatif_run failed: cannot run stills yet — shots.tsx failed check #${preAttempts}` };
          }
          return { ok: true, summary: 'stills rendered' };
        },
      },
      { name: 'edit_shot', description: 'e', policy: 'auto', schema: { type: 'object' }, run: async () => ({ ok: true, summary: 'edited' }) },
      { name: 'git', description: 'g', policy: 'auto', schema: { type: 'object' }, run: async () => ({ ok: true, summary: 'ok' }) },
    ]);
    let turnStep = 0;
    const provPre = {
      id: 'codex',
      label: 'Codex',
      model: 'gpt-6.1-terra',
      chat: async () => {
        turnStep++;
        if (turnStep <= 9) {
          return turnStep % 2 === 1
            ? { text: '', toolCalls: [{ id: `w${turnStep}`, name: 'whatif_run', args: { step: 'stills', slug } }] }
            : { text: '', toolCalls: [{ id: `e${turnStep}`, name: 'edit_shot', args: { shot: `S${turnStep}` } }] };
        }
        return { text: 'Stills prêts !', toolCalls: [] };
      },
    };
    const thPre = db.createThread('p', 'precheck');
    db.addMessage(thPre.id, 'user', 'go');
    await runTurn({ db, bus: { emit() {} }, config, registry: regPre, approvals: null, provider: () => provPre, reviewProvider: () => null }, thPre.id, new AbortController().signal);
    assert.equal(preAttempts, 5, '4 local precheck rejections must not stop before attempt 5 succeeds');
    assert.equal(db.listMessages(thPre.id).at(-1).content, 'Stills prêts !');

    let modalAttempts = 0;
    const regModal = new ToolRegistry([
      {
        name: 'whatif_run',
        description: 'w',
        policy: 'auto',
        schema: { type: 'object' },
        run: async () => {
          modalAttempts++;
          return { ok: false, summary: 'whatif_run failed (exit 1): Modal container crashed with OOM' };
        },
      },
      { name: 'edit_shot', description: 'e', policy: 'auto', schema: { type: 'object' }, run: async () => ({ ok: true, summary: 'edited' }) },
      { name: 'git', description: 'g', policy: 'auto', schema: { type: 'object' }, run: async () => ({ ok: true, summary: 'ok' }) },
    ]);
    let mStep = 0;
    const provModal = {
      id: 'codex',
      label: 'Codex',
      model: 'gpt-6.1-terra',
      chat: async () => {
        mStep++;
        return mStep % 2 === 1
          ? { text: '', toolCalls: [{ id: `mw${mStep}`, name: 'whatif_run', args: { step: 'stills', slug } }] }
          : { text: '', toolCalls: [{ id: `me${mStep}`, name: 'edit_shot', args: { shot: `S${mStep}` } }] };
      },
    };
    const thModal = db.createThread('p', 'modalcrash');
    db.addMessage(thModal.id, 'user', 'go');
    await runTurn({ db, bus: { emit() {} }, config, registry: regModal, approvals: null, provider: () => provModal, reviewProvider: () => null }, thModal.id, new AbortController().signal);
    assert.equal(modalAttempts, 3, '3 real Modal runtime crashes still stop the turn');
    assert.match(db.listMessages(thModal.id).at(-1).content, /Arrêt : stills échoue toujours/);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('agy provider + per-project models: live CLI model parsing, mock agy CLI (tools, images & auth fast-fail), and isolated project overrides', async () => {
  const {
    agyProvider,
    normalizeAgyModel,
    parseAgyModelsOutput,
    providerConfig,
    reviewProviderConfig,
  } = await import('../dist/orchestrator/providers/index.js');
  const { createApp } = await import('../dist/orchestrator/main.js');
  const { loadConfig } = await import('../dist/orchestrator/config.js');

  // 1. Model normalization + canonical IDs + live `agy models` stdout parsing
  assert.equal(normalizeAgyModel('3.8 flash medium'), 'gemini-3.8-flash-medium');
  assert.equal(normalizeAgyModel('carbon low'), 'gemini-4-carbon-low');
  assert.equal(normalizeAgyModel('aragon low'), 'gemini-4-argon-low');
  assert.equal(normalizeAgyModel('claude-sonnet-4-6'), 'claude-sonnet-4-6');
  assert.equal(normalizeAgyModel('claude-opus-4-6-thinking'), 'claude-opus-4-6-thinking');
  assert.equal(normalizeAgyModel('gpt-oss-120b-medium'), 'gpt-oss-120b-medium');

  const parsedAgy = parseAgyModelsOutput(
    [
      'Fetching available models...',
      'gemini-3.8-flash-high\tGemini 3.8 Flash (High)',
      'gemini-3.8-flash-medium\tGemini 3.8 Flash (Medium)',
      'gemini-3.8-flash-low      Gemini 3.8 Flash (Low)',
      'claude-sonnet-4-6\tClaude Sonnet 4.6 (Thinking)',
      'claude-opus-4-6-thinking  Claude Opus 4.6 (Thinking)',
      'gpt-oss-120b-medium\tGPT-OSS 120B (Medium)',
    ].join('\n'),
  );
  assert.deepEqual(
    parsedAgy.map((m) => m.id),
    [
      'gemini-3.8-flash-high',
      'gemini-3.8-flash-medium',
      'gemini-3.8-flash-low',
      'claude-sonnet-4-6',
      'claude-opus-4-6-thinking',
      'gpt-oss-120b-medium',
    ],
  );

  // 2. Mock agy binary: test structured tool calls, reviewer image streaming, and instant auth-prompt abort
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-agy-test-'));
  const fakeAgy = path.join(dir, 'fake-agy');
  fs.writeFileSync(
    fakeAgy,
    `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const modelIdx = args.indexOf('--model');
const model = modelIdx >= 0 ? args[modelIdx + 1] : 'unknown';
const hasSchema = args.includes('--json-schema');
const printArg = args.find((a) => a.startsWith('--print=')) || '';
const prompt = printArg.slice('--print='.length);
if (process.env.FAKE_AGY_UNAUTH === '1') {
  process.stdout.write('Authentication required. Please visit the URL to log in:\\nhttps://accounts.google.com/...\\n');
  setTimeout(() => process.exit(1), 30000);
} else if (hasSchema) {
  const out = {
    event: 'result',
    result: {
      status: 'SUCCESS',
      response: JSON.stringify({ text: 'Plan prêt (' + model + ')', toolCalls: [{ name: 'whatif_run', argsJson: '{"step":"stills"}' }] }),
      structured_output: { text: 'Plan prêt (' + model + ')', toolCalls: [{ name: 'whatif_run', argsJson: '{"step":"stills"}' }] },
      usage: { total_tokens: 42 },
    },
  };
  process.stdout.write(JSON.stringify(out) + '\\n');
} else {
  const imgMatch = prompt.match(/attached_1\\.png/);
  const imgExists = imgMatch ? fs.existsSync(require('node:path').join(process.cwd(), 'attached_1.png')) : false;
  process.stdout.write(JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: '{"pass":true,' } }) + '\\n');
  const finalJson = JSON.stringify({ pass: true, summary: 'Image vue=' + imgExists + ' via ' + model, issues: [] });
  process.stdout.write(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: finalJson } }) + '\\n');
}
`,
    { mode: 0o755 },
  );

  const app = createApp({
    ...loadConfig(),
    dataRoot: dir,
    projectsDir: path.join(dir, 'projects'),
    dbPath: path.join(dir, 'app.db'),
    skillDir: null,
    allowUnauthenticatedLocal: true,
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // Agent call with tools
    const agentProv = agyProvider({ model: 'aragon low', agyBin: fakeAgy });
    assert.equal(agentProv.model, 'gemini-4-argon-low');
    const agentRes = await agentProv.chat({
      messages: [{ role: 'user', content: 'Lance stills' }],
      tools: [{ type: 'function', function: { name: 'whatif_run', description: 'run', parameters: { type: 'object' } } }],
    });
    assert.equal(agentRes.text, 'Plan prêt (gemini-4-argon-low)');
    assert.equal(agentRes.toolCalls.length, 1);
    assert.equal(agentRes.toolCalls[0].name, 'whatif_run');
    assert.deepEqual(agentRes.toolCalls[0].args, { step: 'stills' });

    // Reviewer call with image attachment and no tools
    const revProv = agyProvider({ model: 'carbon medium', agyBin: fakeAgy });
    let streamed = '';
    const revRes = await revProv.chat({
      messages: [{ role: 'user', content: 'Vérifie la planche', images: [{ mime: 'image/png', data: Buffer.from('PNGDATA').toString('base64') }] }],
      tools: [],
      onText: (d) => (streamed += d),
    });
    assert.ok(streamed.includes('{"pass":true,'));
    assert.match(revRes.text, /Image vue=true via gemini-4-carbon-medium/);

    // Fast fail (<1.5s, never waiting 30s) when agy asks for interactive login
    const unauthProv = agyProvider({ model: '3.8 flash medium', agyBin: fakeAgy, env: { FAKE_AGY_UNAUTH: '1' } });
    const t0 = Date.now();
    await assert.rejects(
      () => unauthProv.chat({ messages: [{ role: 'user', content: 'hi' }], tools: [] }),
      /Session Google Antigravity \(agy\) non connectée/,
    );
    assert.ok(Date.now() - t0 < 3000, 'kills unauthenticated agy prompt immediately without hanging');

    // 3. Per-project concurrent model configuration via HTTP API
    await fetch(`${base}/api/settings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'codex',
        model: 'gpt-6.1-terra',
        reviewProvider: 'codex',
        reviewModel: 'gpt-6.1-sol',
      }),
    });

    const pCodexRes = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Projet Codex' }),
    });
    const { project: pCodex } = await pCodexRes.json();
    assert.equal(pCodex.effectiveModel.provider, 'codex');
    assert.equal(pCodex.effectiveModel.model, 'gpt-6.1-terra');
    assert.equal(pCodex.effectiveModel.reviewModel, 'gpt-6.1-sol');

    const pAgyRes = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Projet AGY',
        provider: 'agy',
        model: 'gemini-4-carbon-low',
        reviewProvider: 'agy',
        reviewModel: 'gemini-4-argon-medium',
      }),
    });
    const { project: pAgy } = await pAgyRes.json();
    assert.equal(pAgy.effectiveModel.provider, 'agy');
    assert.equal(pAgy.effectiveModel.model, 'gemini-4-carbon-low');
    assert.equal(pAgy.effectiveModel.reviewProvider, 'agy');
    assert.equal(pAgy.effectiveModel.reviewModel, 'gemini-4-argon-medium');

    // Verify DB-level resolution stays isolated across both projects simultaneously
    assert.equal(providerConfig(app.db, app.db.getProject(pCodex.id)).provider, 'codex');
    assert.equal(providerConfig(app.db, app.db.getProject(pCodex.id)).model, 'gpt-6.1-terra');
    assert.equal(providerConfig(app.db, app.db.getProject(pAgy.id)).provider, 'agy');
    assert.equal(providerConfig(app.db, app.db.getProject(pAgy.id)).model, 'gemini-4-carbon-low');
    assert.equal(reviewProviderConfig(app.db, app.db.getProject(pAgy.id)).model, 'gemini-4-argon-medium');

    // Patching project back to null resets to global default
    const resetRes = await fetch(`${base}/api/projects/${pAgy.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: null, model: null, reviewProvider: null, reviewModel: null }),
    });
    const resetProj = await resetRes.json();
    assert.equal(resetProj.effectiveModel.provider, 'codex');
    assert.equal(resetProj.effectiveModel.model, 'gpt-6.1-terra');
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('modular episode architecture: shared.tsx + shots/S<N>.tsx + auto-barrel + zero neighbor clobbering', async () => {
  const { ToolRegistry, fsTools } = await import('../dist/tools/index.js');
  const { replaceShot } = await import('../dist/tools/fs.js');
  const { shotsAudit, boardStale } = await import('../dist/tools/whatif.js');
  const { episodePin } = await import('../dist/orchestrator/context.js');

  // 1. Monolithic fallback: editing S10 must NEVER delete S11's local non-exported BEFORE_PULL/AFTER_PULL helpers!
  const monoWithHelpers = [
    `import { shot } from '../../engine';`,
    `export const S10 = shot({ place: R, cam: 'wide', people: [{ who: A, act: 'talk' }] });`,
    `// S11 — multi-phase pull`,
    `const BEFORE_PULL = shot({ place: R, cam: 'medium', people: [{ who: A, act: 'reach' }] });`,
    `const AFTER_PULL = shot({ place: R, cam: 'close', people: [{ who: A, act: 'shock' }] });`,
    `export const S11 = ({ t, ...p }) => (t < 30 ? <BEFORE_PULL {...p} t={t} /> : <AFTER_PULL {...p} t={t} />);`,
  ].join('\n') + '\n';
  const monoPatched = replaceShot(monoWithHelpers, 'S10', `export const S10 = shot({ place: R, cam: 'close', people: [{ who: A, act: 'nod' }] });`);
  assert.equal(monoPatched.replaced, true);
  assert.match(monoPatched.text, /const BEFORE_PULL = shot/, 'S11 helper BEFORE_PULL is preserved when S10 is replaced');
  assert.match(monoPatched.text, /const AFTER_PULL = shot/, 'S11 helper AFTER_PULL is preserved when S10 is replaced');
  assert.match(monoPatched.text, /\/\/ S11 — multi-phase pull/, 'S11 comment is preserved');

  // 2. Modular workflow: write shared.tsx (without `export` keywords) + write S1..S6 via edit_shot (without manual imports!)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-modular-'));
  try {
    const slug = 'mod-ep';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    const outDir = path.join(dir, 'out', slug);
    fs.mkdirSync(path.join(dir, 'src', 'engine'), { recursive: true });
    fs.mkdirSync(epDir, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'src', 'engine', 'shot.tsx'),
      'export const shot = () => () => null;\nexport const phoneShot = () => () => null;\n',
    );
    fs.writeFileSync(
      path.join(epDir, 'index.tsx'),
      `import { defineEpisode, Timeline } from '../../engine';\nimport timeline from './timeline.json';\nimport { S1 } from './shots';\nexport const modEp = defineEpisode('ModEp', { timeline: timeline as Timeline, shots: { S1 } });\n`,
    );

    const ids = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'];
    const tl = {
      fps: 30,
      total: 360,
      segments: ids.map((id, i) => ({ shot: id, a: i * 60, b: (i + 1) * 60 })),
      shots: ids.map((id) => ({ id, len: 60, key: 18 })),
    };
    const ep = {
      id: 'ModEp',
      slug,
      aspect: '9:16',
      script: Array.from({ length: 4 }, (_, i) => ({ beat: `b${i}`, text: 'Une histoire complète en français.' })),
      shots: ids.map((id) => ({ id, size: id === 'S5' ? 'insert' : 'medium', set: 'salon', note: 'action' })),
    };
    fs.writeFileSync(path.join(epDir, 'timeline.json'), JSON.stringify(tl));
    fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify(ep));

    const reg = new ToolRegistry(fsTools);
    const ctx = { projectId: 'p', projectRoot: dir, dataRoot: dir, skillDir: null, log: () => {} };

    // Write shared.tsx WITHOUT `export` before const SALON / LEA / MARC — normalizeSharedEpisodeFile auto-exports them!
    const wShared = await reg.run(
      'write_file',
      {
        path: `src/episodes/${slug}/shared.tsx`,
        content: [
          `import React from 'react';`,
          `import { cast, place } from '../../engine';`,
          `const SALON = place('living-room', { mood: 'warm' });`,
          `const LEA = cast({ as: 'heroine', seed: 'lea' });`,
          `const MARC = cast({ seed: 'marc', body: 'adult' });`,
        ].join('\n'),
      },
      ctx,
    );
    assert.equal(wShared.ok, true);
    const sharedDisk = fs.readFileSync(path.join(epDir, 'shared.tsx'), 'utf8');
    assert.match(sharedDisk, /export const SALON =/);
    assert.match(sharedDisk, /export const LEA =/);
    assert.match(sharedDisk, /export const MARC =/);

    // Write S1..S4 first and check episodePin shows S5, S6 remaining
    await reg.run('edit_shot', { episode: slug, id: 'S1', code: `export const S1 = shot({ place: SALON, cam: 'wide', people: [{ who: LEA, act: 'talk', beats: [{ at: 15, face: 'worried' }] }] });` }, ctx);
    await reg.run('edit_shot', { episode: slug, id: 'S2', code: `export const S2 = shot({ place: SALON, cam: 'medium', people: [{ who: MARC, act: 'explain', beats: [{ at: 20, act: 'shrug' }] }] });` }, ctx);
    // S3 and S4 BOTH define a local helper named `PHASE_A` & `PHASE_B` — zero collision across separate files!
    await reg.run(
      'edit_shot',
      {
        episode: slug,
        id: 'S3',
        code: [
          `const PHASE_A = shot({ place: SALON, cam: 'medium', people: [{ who: LEA, act: 'reach', face: 'worried' }] });`,
          `const PHASE_B = shot({ place: SALON, cam: 'close', people: [{ who: LEA, act: 'hold', hold: 'phone', face: 'shock' }] });`,
          `export const S3 = ({ t, ...p }: ShotProps) => (t < 28 ? <PHASE_A {...p} t={t} /> : <PHASE_B {...p} t={t} />);`,
        ].join('\n'),
      },
      ctx,
    );
    await reg.run(
      'edit_shot',
      {
        episode: slug,
        id: 'S4',
        code: [
          `const PHASE_A = shot({ place: SALON, cam: 'medium', people: [{ who: MARC, act: 'idle', face: 'neutral' }] });`,
          `const PHASE_B = shot({ place: SALON, cam: 'close', people: [{ who: MARC, act: 'step-back', face: 'fear' }] });`,
          `export const S4 = ({ t, ...p }: ShotProps) => (t < 24 ? <PHASE_A {...p} t={t} /> : <PHASE_B {...p} t={t} />);`,
        ].join('\n'),
      },
      ctx,
    );

    const pinMid = episodePin(dir);
    assert.match(pinMid, /4\/6 exported in shots\/S\*\.tsx/);
    assert.match(pinMid, /Remaining to export: S5, S6/);
    assert.match(pinMid, /Shared header in shared\.tsx/);

    // Complete S5 and S6
    await reg.run('edit_shot', { episode: slug, id: 'S5', code: `export const S5 = phoneShot({ name: 'Message', back: SALON, messages: [{ at: 8, text: 'Où es-tu ?' }] });` }, ctx);
    await reg.run('edit_shot', { episode: slug, id: 'S6', code: `export const S6 = shot({ place: SALON, cam: 'close', people: [{ who: LEA, act: 'question', beats: [{ at: 18, face: 'angry' }] }] });` }, ctx);

    // Check auto-imports inside shots/S3.tsx, barrel shots.tsx, and auto-synced index.tsx
    const s3Disk = fs.readFileSync(path.join(epDir, 'shots', 'S3.tsx'), 'utf8');
    assert.match(s3Disk, /import React from 'react';/);
    assert.match(s3Disk, /from '\.\.\/\.\.\/\.\.\/engine'/);
    assert.match(s3Disk, /import \{[^}]*LEA[^}]*SALON[^}]*\} from '\.\.\/shared'/);

    const barrelDisk = fs.readFileSync(path.join(epDir, 'shots.tsx'), 'utf8');
    assert.match(barrelDisk, /export \* from '\.\/shared';/);
    for (const id of ids) assert.match(barrelDisk, new RegExp(`export \\{ ${id} \\} from '\\.\\/shots\\/${id}';`));

    const indexDisk = fs.readFileSync(path.join(epDir, 'index.tsx'), 'utf8');
    assert.match(indexDisk, /shots:\s*\{\s*S1, S2, S3, S4, S5, S6\s*\}/);

    // shotsAudit passes cleanly on the modular episode!
    assert.equal(shotsAudit(dir, slug, ep, tl), null, 'modular episode passes shotsAudit cleanly');

    // Editing S3 again via edit_shot leaves S4 untouched and triggers boardStale against an older storyboard.jpg
    const boardPath = path.join(outDir, 'storyboard.jpg');
    fs.writeFileSync(boardPath, 'jpg');
    const now = Date.now() / 1000;
    fs.utimesSync(boardPath, now - 30, now - 30);
    await reg.run('edit_shot', { episode: slug, id: 'S3', code: `export const S3 = shot({ place: SALON, cam: 'close', people: [{ who: LEA, act: 'cry', beats: [{ at: 14, face: 'sad' }] }] });` }, ctx);
    assert.match(fs.readFileSync(path.join(epDir, 'shots', 'S4.tsx'), 'utf8'), /MARC/, 'S4.tsx is completely untouched');
    assert.match(boardStale(dir, slug) ?? '', /changed after the last board/, 'boardStale detects updated shots/S3.tsx');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('two-mode reviewer: Round 1 audits 100% of 9 sheets (66 shots) & Round 2 runs high-res targeted delta review', async () => {
  const { reviewEpisodeBoard, formatReviewFeedback } = await import('../dist/orchestrator/reviewer.js');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-twomode-rev-'));
  try {
    const slug = 'marie66';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    const shotsDir = path.join(epDir, 'shots');
    const outDir = path.join(dir, 'out', slug);
    const boardDir = path.join(outDir, 'board');
    const sheetsDir = path.join(outDir, 'sheets');
    fs.mkdirSync(shotsDir, { recursive: true });
    fs.mkdirSync(boardDir, { recursive: true });
    fs.mkdirSync(sheetsDir, { recursive: true });

    const allIds = Array.from({ length: 66 }, (_, i) => `S${i + 1}`);
    fs.writeFileSync(
      path.join(epDir, 'shared.tsx'),
      `export const SALON = place('living-room');\nexport const LEA = cast({ as: 'heroine', seed: 'lea' });\n`,
    );
    for (const id of allIds) {
      fs.writeFileSync(
        path.join(shotsDir, `${id}.tsx`),
        `export const ${id} = shot({ place: SALON, cam: 'medium', people: [{ who: LEA, act: 'talk', beats: [{ at: 24, face: 'shock' }] }] });\n`,
      );
      fs.writeFileSync(path.join(boardDir, `${id}.png`), `PNG_${id}`);
    }
    fs.writeFileSync(
      path.join(epDir, 'shots.tsx'),
      `export * from './shared';\n` + allIds.map((id) => `export { ${id} } from './shots/${id}';`).join('\n') + '\n',
    );
    for (let n = 1; n <= 9; n++) {
      fs.writeFileSync(path.join(sheetsDir, `sheet-0${n}.jpg`), `SHEET_${n}`);
    }
    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify({
        aspect: '9:16',
        script: [{ text: 'Je regarde son téléphone sur la table basse.' }],
        shots: allIds.map((id) => ({ id, size: 'medium', set: 'salon', note: `Note ${id}` })),
      }),
    );
    fs.writeFileSync(
      path.join(epDir, 'timeline.json'),
      JSON.stringify({
        fps: 30,
        total: 66 * 60,
        segments: allIds.map((id, i) => ({ shot: id, a: i * 60, b: (i + 1) * 60 })),
        shots: allIds.map((id) => ({ id, len: 60, key: 18 })),
      }),
    );
    fs.writeFileSync(path.join(epDir, 'DIRECTOR.md'), '# DIRECTOR\nSalon chaleureux en 9:16.');

    // ── ROUND 1: Global Audit across 9 contact sheets (must inspect sheet-01..06 AND sheet-07..09!) ──
    const round1Calls = [];
    const round1Provider = {
      model: 'gpt-6.1-sol',
      label: 'Codex Reviewer',
      chat: async ({ messages }) => {
        round1Calls.push(messages);
        if (round1Calls.length === 1) {
          return {
            text: JSON.stringify({
              pass: false,
              summary: 'Défauts sur S3 et S11.',
              issues: [
                { shot: 'S3, S11', severity: 'error', problem: 'Cadrage trop large', fix: 'Passer cam en close' },
              ],
            }),
          };
        }
        return {
          text: JSON.stringify({
            pass: false,
            summary: 'Défaut sur S65 (planche 9).',
            issues: [
              { shot: 'S65', severity: 'error', problem: 'Téléphone absent de la main', fix: 'Ajouter handRProp' },
            ],
          }),
        };
      },
    };

    const r1 = await reviewEpisodeBoard(round1Provider, dir, slug);
    assert.equal(r1.mode, 'global');
    assert.equal(r1.round, 1);
    assert.equal(r1.batches, 2, '9 contact sheets run in 2 batches (6 + 3)');
    assert.equal(r1.pass, false);
    assert.equal(r1.blocking, true);
    assert.equal(round1Calls.length, 2);
    assert.equal(round1Calls[0][1].images.length, 6, 'lot 1 attaches sheets 1..6');
    assert.equal(round1Calls[1][1].images.length, 3, 'lot 2 attaches sheets 7..9');
    assert.match(round1Calls[0][1].content, /couvrant S1\.\.S48/);
    assert.match(round1Calls[1][1].content, /couvrant S49\.\.S66/);
    assert.match(round1Calls[1][1].content, /vignette à t=18f/);
    assert.equal(r1.issues.length, 2, 'merges issues from both batches including S65 on sheet 9');

    const fb1 = formatReviewFeedback(r1, slug);
    assert.match(fb1, /edit_shot/, 'recommends edit_shot instead of edit_file');
    assert.match(fb1, /args: \["S3","S11","S65"\]/, 'parses multi-shot "S3, S11" + "S65" cleanly');

    // ── ROUND 2: Targeted High-Resolution Delta Re-check (attaches ONLY full-res S3.png, S11.png, S65.png!) ──
    const round2Calls = [];
    const round2Provider = {
      model: 'gpt-6.1-sol',
      label: 'Codex Reviewer',
      chat: async ({ messages }) => {
        round2Calls.push(messages);
        return {
          text: JSON.stringify({ pass: true, summary: 'S3, S11 et S65 sont corrigés.', issues: [] }),
        };
      },
    };

    const r2 = await reviewEpisodeBoard(round2Provider, dir, slug);
    assert.equal(r2.mode, 'delta', 'Round 2 switches automatically to targeted delta mode');
    assert.equal(r2.round, 2);
    assert.deepEqual(r2.targetShots, ['S3', 'S11', 'S65']);
    assert.equal(r2.pass, true);
    assert.equal(r2.blocking, false);
    assert.equal(round2Calls.length, 1, '3 target stills fit in a single high-res delta call');

    const deltaSys = round2Calls[0][0].content;
    const deltaUser = round2Calls[0][1];
    assert.match(deltaSys, /CONTRE-VISITE CIBLÉE/);
    assert.equal(deltaUser.images.length, 3, 'attaches the 3 full-res PNG stills instead of 9 contact sheets');
    assert.deepEqual(
      deltaUser.images.map((im) => Buffer.from(im.data, 'base64').toString()),
      ['PNG_S3', 'PNG_S11', 'PNG_S65'],
    );
    assert.match(deltaUser.content, /Plans ciblés vérifiés : S3, S11, S65/);
    assert.match(deltaUser.content, /Cadrage trop large/);
    assert.match(deltaUser.content, /Téléphone absent de la main/);
    assert.match(deltaUser.content, /#### S65/);
    assert.doesNotMatch(deltaUser.content, /#### S20/, 'untouched shots are NOT re-audited in delta mode');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('live model discovery & .env custom API: queries agy CLI, Codex models, and OpenAI /models + preserves .env provider alongside codex/agy', async () => {
  const http = await import('node:http');
  const {
    clearModelDiscoveryCache,
    discoverProviderModels,
    getEnvProviderSummary,
    getProviderPresets,
    providerConfig,
    reviewProviderConfig,
  } = await import('../dist/orchestrator/providers/index.js');
  const { createApp } = await import('../dist/orchestrator/main.js');
  const { loadConfig } = await import('../dist/orchestrator/config.js');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-live-models-'));
  const fakeAgy = path.join(dir, 'fake-agy');
  fs.writeFileSync(
    fakeAgy,
    `#!/usr/bin/env node
if (process.argv.includes('models')) {
  process.stdout.write([
    'gemini-3.8-flash-high     Gemini 3.8 Flash (High)',
    'gemini-3.8-flash-medium   Gemini 3.8 Flash (Medium)',
    'gemini-3.8-flash-low      Gemini 3.8 Flash (Low)',
    'claude-sonnet-4-6         Claude Sonnet 4.6 (Thinking)',
    'claude-opus-4-6-thinking  Claude Opus 4.6 (Thinking)',
    'gpt-oss-120b-medium       GPT-OSS 120B (Medium)',
  ].join('\\n') + '\\n');
  process.exit(0);
}
process.exit(1);
`,
    { mode: 0o755 },
  );

  // Mock Codex cache + auth + custom OpenAI-compatible API server (like river.ai)
  const codexDir = path.join(dir, 'codex');
  fs.mkdirSync(codexDir, { recursive: true });
  const codexAuth = path.join(codexDir, 'auth.json');
  fs.writeFileSync(codexAuth, JSON.stringify({ tokens: { access_token: 'codex-tok', account_id: 'acc_1' } }));

  let customApiAuthHeader = '';
  const apiSrv = http.createServer((req, res) => {
    if (req.url?.startsWith('/v1/models')) {
      customApiAuthHeader = req.headers.authorization || '';
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          object: 'list',
          data: [
            { id: 'GLM-5.3' },
            { id: 'deepseek-ai/DeepSeek-V4.1-Flash-1017' },
            { id: 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4' },
            { id: 'moonshotai/Kimi-K3.1-Pro' },
            { id: 'text-embedding-3-small' }, // should be filtered out
          ],
        }),
      );
      return;
    }
    if (req.url?.startsWith('/codex/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          models: [
            { slug: 'gpt-6-astra', display_name: 'GPT-6-Astra', visibility: 'list', input_modalities: ['text', 'image'] },
            { slug: 'gpt-6.1-terra', display_name: 'GPT-6.1 Terra', visibility: 'list', input_modalities: ['text', 'image'] },
            { slug: 'gpt-6-sol', display_name: 'GPT-6-Sol', visibility: 'list', input_modalities: ['text', 'image'] },
            { slug: 'codex-auto-review', display_name: 'Internal Helper', visibility: 'hide', input_modalities: ['text'] },
          ],
        }),
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => apiSrv.listen(0, '127.0.0.1', r));
  const apiPort = apiSrv.address().port;

  const savedEnv = {
    WHATIF_PROVIDER: process.env.WHATIF_PROVIDER,
    WHATIF_BASE_URL: process.env.WHATIF_BASE_URL,
    WHATIF_MODEL: process.env.WHATIF_MODEL,
    WHATIF_API_KEY: process.env.WHATIF_API_KEY,
    WHATIF_REVIEW_PROVIDER: process.env.WHATIF_REVIEW_PROVIDER,
    WHATIF_REVIEW_BASE_URL: process.env.WHATIF_REVIEW_BASE_URL,
    WHATIF_REVIEW_MODEL: process.env.WHATIF_REVIEW_MODEL,
    WHATIF_REVIEW_API_KEY: process.env.WHATIF_REVIEW_API_KEY,
    WHATIF_AGY_BIN: process.env.WHATIF_AGY_BIN,
    WHATIF_CODEX_AUTH: process.env.WHATIF_CODEX_AUTH,
  };

  process.env.WHATIF_PROVIDER = 'openai';
  process.env.WHATIF_BASE_URL = `http://127.0.0.1:${apiPort}/v1`;
  process.env.WHATIF_MODEL = 'deepseek-ai/DeepSeek-V4.1-Flash-1017';
  process.env.WHATIF_API_KEY = 'sk-river-secret';
  process.env.WHATIF_REVIEW_PROVIDER = 'openai';
  process.env.WHATIF_REVIEW_BASE_URL = `http://127.0.0.1:${apiPort}/v1`;
  process.env.WHATIF_REVIEW_MODEL = 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4';
  process.env.WHATIF_REVIEW_API_KEY = 'sk-river-secret';
  process.env.WHATIF_AGY_BIN = fakeAgy;
  process.env.WHATIF_CODEX_AUTH = codexAuth;

  clearModelDiscoveryCache();
  const app = createApp({
    ...loadConfig(),
    dataRoot: dir,
    projectsDir: path.join(dir, 'projects'),
    dbPath: path.join(dir, 'app.db'),
    skillDir: null,
    allowUnauthenticatedLocal: true,
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const appBase = `http://127.0.0.1:${app.server.address().port}`;

  try {
    // 1. `.env` custom provider appears as first-class `env` preset
    const envSummary = getEnvProviderSummary();
    assert.equal(envSummary.available, true);
    assert.ok('env' in getProviderPresets(), 'presets expose env custom API provider');

    // 2. Live discovery via HTTP `/api/models` for agy, env, and codex
    const agyRes = await (await fetch(`${appBase}/api/models?provider=agy&refresh=1`)).json();
    assert.equal(agyRes.source, 'live');
    assert.deepEqual(
      agyRes.models.map((m) => m.id),
      [
        'gemini-3.8-flash-high',
        'gemini-3.8-flash-medium',
        'gemini-3.8-flash-low',
        'claude-sonnet-4-6',
        'claude-opus-4-6-thinking',
        'gpt-oss-120b-medium',
      ],
    );
    assert.equal(agyRes.defaultAgentModel, 'gemini-3.8-flash-medium');
    assert.equal(agyRes.defaultReviewerModel, 'claude-sonnet-4-6');

    const envRes = await (await fetch(`${appBase}/api/models?provider=env&refresh=1`)).json();
    assert.equal(envRes.source, 'live');
    assert.equal(customApiAuthHeader, 'Bearer sk-river-secret');
    assert.ok(envRes.models.some((m) => m.id === 'moonshotai/Kimi-K3.1-Pro'), 'discovers all chat models on custom API');
    assert.ok(!envRes.models.some((m) => m.id === 'text-embedding-3-small'), 'filters out embedding models');
    assert.equal(envRes.defaultAgentModel, 'deepseek-ai/DeepSeek-V4.1-Flash-1017');
    assert.equal(envRes.defaultReviewerModel, 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4');

    const codexRes = await discoverProviderModels(app.db, {
      provider: 'codex',
      baseURL: `http://127.0.0.1:${apiPort}/codex`,
      codexAuthPath: codexAuth,
      forceRefresh: true,
    });
    assert.equal(codexRes.source, 'live');
    assert.deepEqual(
      codexRes.models.map((m) => m.id),
      ['gpt-6-astra', 'gpt-6.1-terra', 'gpt-6-sol'],
      'filters out visibility:hide codex-auto-review and returns real subscription models',
    );

    // 3. Even when global DB settings are switched to `agy`, a project selecting `env` (or switching back to `env`)
    // preserves `.env` baseURL, API key, Agent model, and Reviewer model!
    await fetch(`${appBase}/api/settings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'agy',
        model: 'gemini-3.8-flash-medium',
        reviewProvider: 'agy',
        reviewModel: 'claude-sonnet-4-6',
      }),
    });

    const pEnvRes = await fetch(`${appBase}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Projet River Env',
        provider: 'env',
        model: 'moonshotai/Kimi-K3.1-Pro',
        reviewProvider: 'env',
        reviewModel: 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4',
      }),
    });
    const { project: pEnv } = await pEnvRes.json();
    const pEnvDb = app.db.getProject(pEnv.id);
    const effAgent = providerConfig(app.db, pEnvDb);
    const effRev = reviewProviderConfig(app.db, pEnvDb);
    assert.equal(effAgent.provider, 'env');
    assert.equal(effAgent.baseURL, `http://127.0.0.1:${apiPort}/v1`);
    assert.equal(effAgent.apiKey, 'sk-river-secret');
    assert.equal(effAgent.model, 'moonshotai/Kimi-K3.1-Pro');
    assert.equal(effRev.provider, 'env');
    assert.equal(effRev.apiKey, 'sk-river-secret');
    assert.equal(effRev.model, 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4');
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await app.close();
    await new Promise((r) => apiSrv.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('reliability & speed fixes: image deduplication, targeted layoutReport, layout skips expensiveFails, SSE retry, SIGTERM cleanup', async () => {
  const { buildMessages } = await import('../dist/orchestrator/context.js');
  const { layoutReport } = await import('../dist/orchestrator/layout.js');
  const { openAIProvider } = await import('../dist/orchestrator/providers/openai.js');
  const { exec } = await import('../dist/tools/exec.js');
  const { runTurn } = await import('../dist/orchestrator/agent.js');
  const { Db } = await import('../dist/orchestrator/db.js');
  const { ToolRegistry } = await import('../dist/tools/index.js');
  const { loadConfig } = await import('../dist/orchestrator/config.js');
  const http = await import('node:http');
  const { execFileSync } = await import('node:child_process');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-rel-'));
  let sseSrv = null;
  try {
    // 1. Historical mutable PNG deduplication in buildMessages: only newest turn attaches S8.png
    const boardDir = path.join(dir, 'out', 'ep', 'board');
    fs.mkdirSync(boardDir, { recursive: true });
    // Create S28.png (blank black = fails layoutReport) and S63.png (balanced drawing across left & right halves = passes)
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=320x180', '-frames:v', '1', path.join(boardDir, 'S28.png')]);
    execFileSync('ffmpeg', [
      '-y', '-v', 'error', '-f', 'lavfi',
      '-i', 'color=c=black:s=320x180,drawbox=x=30:y=30:w=110:h=110:color=white:t=fill,drawbox=x=180:y=30:w=110:h=110:color=yellow:t=fill',
      '-frames:v', '1',
      path.join(boardDir, 'S63.png'),
    ]);

    const history = [
      { id: 1, thread_id: 't1', role: 'user', content: 'Ancien rendu S63', payload: JSON.stringify({ images: ['out/ep/board/S63.png'] }), created_at: '2026-11-11T00:01:00Z' },
      { id: 2, thread_id: 't1', role: 'assistant', content: 'Je corrige S63', payload: null, created_at: '2026-11-11T00:02:00Z' },
      { id: 3, thread_id: 't1', role: 'user', content: 'Nouveau rendu S63', payload: JSON.stringify({ images: ['out/ep/board/S63.png'] }), created_at: '2026-11-11T00:03:00Z' },
    ];
    const msgs = buildMessages({ projectRoot: dir, history, maxChars: 90_000 });
    const userMsgs = msgs.filter((m) => m.role === 'user');
    assert.equal(userMsgs.length, 2);
    assert.equal(userMsgs[0].images?.length ?? 0, 0, 'older turn must not re-attach overwritten S63.png');
    assert.match(userMsgs[0].content, /attachés uniquement au message le plus récent/);
    assert.equal(userMsgs[1].images?.length ?? 0, 1, 'newest turn attaches current S63.png');

    // 2. Targeted layoutReport(dir, ['S63']) ignores un-regenerated S28.png, while full layoutReport(dir) flags S28
    const targetedLayout = await layoutReport(boardDir, ['S63']);
    assert.ok(!targetedLayout.includes('EMPTY:'), `targeted S63 check should pass, got: ${targetedLayout}`);
    const fullLayout = await layoutReport(boardDir);
    assert.match(fullLayout, /FAILED_SHOTS:\s*S28/);

    // 3. runTurn: 4 layout/ink checks ("FAILED_SHOTS: S...") on different shots do NOT trigger expensiveFails
    const db = new Db(path.join(dir, 'app.db'));
    db.createProject('lay-test', 'LayTest', dir);
    const thread = db.createThread('lay-test', 'Run');
    db.addMessage(thread.id, 'user', 'Go');
    let stillsCount = 0;
    const reg = new ToolRegistry([
      {
        name: 'whatif_run',
        description: 'mock pipeline',
        policy: 'auto',
        schema: { type: 'object' },
        async run(input) {
          stillsCount++;
          const shot = input.args?.[0] ?? `S${stillsCount}`;
          if (stillsCount <= 4) {
            return {
              ok: false,
              summary: `layout (measured on the stills):\nEMPTY: ${shot} leaves the right half dead\nFAILED_SHOTS: ${shot}\nOne or more shots failed the layout/ink check (see EMPTY above)`,
            };
          }
          return { ok: true, summary: 'all stills balanced' };
        },
      },
      { name: 'git', description: 'g', policy: 'auto', schema: { type: 'object' }, run: async () => ({ ok: true, summary: 'ok' }) },
    ]);
    let llmCalls = 0;
    const fakeProv = {
      id: 'fake',
      label: 'fake',
      model: 'fake',
      async chat() {
        llmCalls++;
        if (llmCalls <= 5) {
          return {
            text: '',
            toolCalls: [{ id: `c${llmCalls}`, name: 'whatif_run', args: { episode: 'ep', step: 'stills', args: [`S${llmCalls}`] } }],
            finishReason: 'tool_calls',
          };
        }
        return { text: 'Épisode terminé sans faux arrêt !', toolCalls: [], finishReason: 'stop' };
      },
    };
    const config = { ...loadConfig(), maxSteps: 12, reviewMaxRounds: 0, approvalsMode: 'off', contextChars: 60_000 };
    await runTurn(
      {
        db,
        bus: { emit() {} },
        config,
        registry: reg,
        approvals: null,
        provider: () => fakeProv,
        reviewProvider: () => null,
      },
      thread.id,
      new AbortController().signal,
    );
    assert.equal(stillsCount, 5, '4 FAILED_SHOTS layout warnings did not kill the turn via expensiveFails');
    const finalMsgs = db.listMessages(thread.id);
    assert.equal(finalMsgs.at(-1).content, 'Épisode terminé sans faux arrêt !');
    db.close();

    // 4. openAIProvider retries transient in-stream SSE error ("Inference is temporarily unavailable. Please retry.")
    let sseHits = 0;
    sseSrv = http.createServer((_req, res) => {
      sseHits++;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (sseHits === 1) {
        res.end('data: {"error":{"message":"Inference is temporarily unavailable. Please retry."}}\n\n');
        return;
      }
      res.write('data: {"choices":[{"delta":{"content":"Reprise SSE OK"},"finish_reason":null}]}\n\n');
      res.write('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n');
      res.end('data: [DONE]\n\n');
    });
    await new Promise((r) => sseSrv.listen(0, '127.0.0.1', r));
    const ssePort = sseSrv.address().port;
    const oai = openAIProvider({
      baseURL: `http://127.0.0.1:${ssePort}/v1`,
      apiKey: 'test',
      model: 'deepseek-ai/DeepSeek-V4.1-Flash-1017',
      sseRetryBaseMs: 15,
    });
    const sseRes = await oai.chat({ messages: [{ role: 'user', content: 'ping' }], tools: [] });
    assert.equal(sseHits, 2, 'retried after transient SSE error');
    assert.equal(sseRes.text, 'Reprise SSE OK');

    // 5. exec sends SIGTERM before SIGKILL so child processes can tear down external resources (e.g. Modal app)
    const cleanupMarker = path.join(dir, 'sigterm_cleaned.txt');
    const ac = new AbortController();
    const safety = setTimeout(() => ac.abort(), 3_000);
    await exec(
      [
        process.execPath,
        '-e',
        `const fs = require('node:fs'); process.on('SIGTERM', () => { fs.writeFileSync(${JSON.stringify(cleanupMarker)}, 'cleaned'); process.exit(143); }); console.log('READY'); setInterval(() => {}, 1000);`,
      ],
      {
        cwd: dir,
        timeoutMs: 5_000,
        signal: ac.signal,
        onLine: (line) => {
          if (line.trim() === 'READY') ac.abort();
        },
      },
    );
    clearTimeout(safety);
    assert.equal(fs.readFileSync(cleanupMarker, 'utf8'), 'cleaned', 'child received SIGTERM and ran cleanup handler');
  } finally {
    if (sseSrv) await new Promise((r) => sseSrv.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('step 1 — accents, head VFX, tabletopShot & EPISODE_LOOKS overlay + 16:9 & 9:16 audit', async () => {
  const { applyEngineOverlay } = await import('../dist/tools/engine-overlay.js');
  const { shotsAudit } = await import('../dist/tools/whatif.js');
  const ts = await import('typescript');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-accents-'));
  try {
    // 1. Apply overlay onto a fresh copy of the studio engine (or synthetic episode.tsx + index.ts)
    const skillStudio = path.resolve('..', 'what-if-animation', 'studio');
    if (fs.existsSync(path.join(skillStudio, 'src', 'engine'))) {
      fs.cpSync(path.join(skillStudio, 'src'), path.join(dir, 'src'), { recursive: true });
    } else {
      fs.mkdirSync(path.join(dir, 'src', 'engine'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'src', 'studio.config.ts'), "export const STUDIO = { width: 1920, height: 1080, aspect: '16:9' as const };\n");
      fs.writeFileSync(
        path.join(dir, 'src', 'engine', 'episode.tsx'),
        "import React from 'react';\nimport { AbsoluteFill } from 'remotion';\nimport { SetDefs } from './light';\nconst IS_PORTRAIT = false;\nexport const Episode = ({ looks = {} }: any) => { const run = { look: 'memory' }; const def = run ? looks[run.look] : undefined; return def; };\n",
      );
      fs.writeFileSync(path.join(dir, 'src', 'engine', 'furnish.tsx'), "export const RoomShell = () => (\n<g>\n      <polygon points={Q([[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]])} fill={`url(#${id}F)`} />\n</g>);\n");
      fs.writeFileSync(path.join(dir, 'src', 'engine', 'index.ts'), "export * from './rig';\nexport * from './furnish';\n");
    }

    const rep = applyEngineOverlay(dir);
    assert.ok(rep.added.includes('src/engine/accents.tsx') || rep.identical.includes('src/engine/accents.tsx'), 'accents.tsx installed');
    const epTsx = fs.readFileSync(path.join(dir, 'src', 'engine', 'episode.tsx'), 'utf8');
    assert.match(epTsx, /EPISODE_LOOKS\[run\.look\]/, 'episode.tsx automatically falls back to EPISODE_LOOKS');
    const idxTs = fs.readFileSync(path.join(dir, 'src', 'engine', 'index.ts'), 'utf8');
    assert.match(idxTs, /export \* from '\.\/accents';/, 'index.ts exports accents');

    // 2. Transpile & execute accents.tsx in both 16:9 and 9:16 with a lightweight React mock (verifies zero @remotion/fonts dependency & valid SVG elements)
    const accentsSrc = fs.readFileSync(path.join(dir, 'src', 'engine', 'accents.tsx'), 'utf8');
    const transpiled = ts.default.transpileModule(accentsSrc, {
      compilerOptions: { module: ts.default.ModuleKind.CommonJS, jsx: ts.default.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;

    for (const portrait of [false, true]) {
      const mod = { exports: {} };
      const el = (type, props) => ({ type, props });
      new Function('exports', 'require', 'module', transpiled)(
        mod.exports,
        (id) => {
          if (id === 'react') return { createElement: el };
          if (id === 'react/jsx-runtime') return { jsx: el, jsxs: el };
          if (id === '../studio.config') return { STUDIO: portrait ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 } };
          throw new Error(`unexpected import ${id}`);
        },
        mod,
      );
      const { StampCard, ValueTag, ShockBurst, HookTitle, HeadVfx, tabletopShot, EPISODE_LOOKS } = mod.exports;
      assert.ok(StampCard({ text: 'URGENCES · 03H14', sub: 'CHU NORD', t: 10 }), 'StampCard renders');
      assert.equal(StampCard({ text: 'LATE', at: 20, t: 5 }), null, 'StampCard waits until at');
      assert.ok(ValueTag({ count: { from: 0, to: 15000, suffix: ' €' }, mark: 'check', t: 18 }), 'ValueTag counter renders');
      assert.ok(ShockBurst({ at: 4, t: 8 }), 'ShockBurst renders during burst window');
      assert.ok(HookTitle({ lines: ['LA NUIT OÙ', 'TOUT A BASCULÉ'], accent: 'TOUT', t: 12 }), 'HookTitle renders');
      const vfxTree = HeadVfx({
        items: [
          { at: 2, kind: 'focus' },
          { at: 2, kind: 'shock' },
          { at: 2, kind: 'sweat' },
          { at: 2, kind: 'dizzy' },
          { at: 2, kind: 'sparkle' },
          { at: 2, kind: 'thought', label: '15 000 €' },
        ],
        t: 8,
      });
      assert.equal(vfxTree.props.children.filter(Boolean).length, 6, 'all 6 HeadVfx kinds render');
      const TableComp = tabletopShot({
        surface: 'hospital',
        items: [
          { kind: 'bill', label: 'URGENCES', sub: '15 000 €' },
          { kind: 'pills', dx: 180, at: 4 },
        ],
        hands: [{ side: 'bottom', action: 'tremble', at: 6 }],
        stamp: { text: '03H14' },
        tag: { text: '15 000 €', mark: 'x' },
      });
      assert.ok(TableComp({ t: 16, len: 60 }), `tabletopShot renders cleanly (portrait=${portrait})`);
      for (const lookName of ['memory', 'tension', 'revelation', 'nightmare', 'rewind']) {
        assert.ok(EPISODE_LOOKS[lookName]?.grade?.(1), `EPISODE_LOOKS.${lookName} defines CSS grade`);
      }
    }

    // 3. Verify shotsAudit accepts tabletopShot as a 9:16/16:9-safe insert helper alongside shot({ vfx, stamp, tag, burst })
    const epDir = path.join(dir, 'src', 'episodes', 'er916');
    fs.mkdirSync(epDir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'studio.config.ts'), "export const STUDIO = { width: 1080, height: 1920, aspect: '9:16' as const };\n");
    const ids = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'];
    fs.writeFileSync(path.join(epDir, 'index.tsx'), `export const er916 = defineEpisode('Er916', { timeline, shots: { ${ids.join(', ')} } });\n`);
    fs.writeFileSync(
      path.join(epDir, 'shots.tsx'),
      [
        `export const S1 = shot({ place: HOSP, cam: 'wide', stamp: { text: 'URGENCES · 03H14' }, title: { lines: ['LA NUIT OÙ', 'TOUT A BASCULÉ'] }, people: [{ who: DOC, at: { u: 0.4, w: 0.45 }, yaw: 0.4, act: 'talk', beats: [{ at: 12, face: 'shock' }], vfx: [{ at: 12, kind: 'shock' }] }] });`,
        `export const S2 = tabletopShot({ surface: 'hospital', items: [{ kind: 'bill', sub: '15 000 €' }], hands: [{ side: 'bottom', action: 'point', at: 8 }] });`,
        `export const S3 = shot({ place: HOSP, cam: 'medium', burst: { at: 14 }, tag: { text: '15 000 €', mark: 'x', at: 14 }, people: [{ who: HER, at: { u: 0.5, w: 0.5 }, yaw: -0.45, act: 'explain', vfx: [{ at: 14, kind: 'sweat' }] }] });`,
        `export const S4 = tabletopShot({ surface: 'metal', items: [{ kind: 'pills', label: 'DOSE' }, { kind: 'clock', dx: -160 }] });`,
        `export const S5 = shot({ place: HOSP, cam: 'close', beats: [{ at: 20, shake: 8 }], people: [{ who: DOC, at: { u: 0.45, w: 0.45 }, yaw: 0.4, act: 'talk', vfx: [{ at: 20, kind: 'focus' }] }] });`,
        `export const S6 = phoneShot({ name: 'Urgences', back: HOSP, notify: { at: 8, text: 'Résultats disponibles' } });`,
      ].join('\n'),
    );
    const ep = {
      aspect: '9:16',
      shots: [
        { id: 'S1', set: 'hospital', size: 'wide title' },
        { id: 'S2', set: 'hospital', size: 'insert' },
        { id: 'S3', set: 'hospital', size: 'medium' },
        { id: 'S4', set: 'hospital', size: 'insert' },
        { id: 'S5', set: 'hospital', size: 'close' },
        { id: 'S6', set: 'hospital', size: 'insert' },
      ],
    };
    const tl = { shots: ids.map((id) => ({ id, len: 60, key: 20 })) };
    // Stub node_modules out inside temp dir so shotsAudit runs static AST/framing/hand-written checks deterministically
    assert.equal(shotsAudit(dir, 'er916', ep, tl), null, 'shotsAudit accepts tabletopShot + vfx + stamp + tag + burst in 9:16');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('step 2 — shotlist.py: 3-gear cold-open hook + brisk long 16:9 pace, semantic inserts, looks & mid-episode fx', async () => {
  const { execFileSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-step2-shotlist-'));
  try {
    const epDir = path.join(dir, 'src', 'episodes', 'er-long');
    fs.mkdirSync(epDir, { recursive: true });

    // Build a ~240s (4-minute) realistic French narrative with speech verbs, props, amounts, flashbacks, and ER crisis twists
    const clauses = [];
    for (let i = 0; i < 64; i++) {
      if (i === 4) {
        clauses.push("Trois ans plus tôt je me souviens encore de cette vieille maison calme où mon père souriait.");
      } else if (i === 18) {
        clauses.push("Aux urgences à 3h14 du matin le médecin regarde la facture de 15000 euros posée sur la table.");
      } else if (i === 32) {
        clauses.push("Soudain c'est la panique totale dans le couloir et l'alarme hurle devant nous !");
      } else if (i === 48) {
        clauses.push("Elle ouvre l'enveloppe avec ses mains qui tremblent et lit le message sur son téléphone.");
      } else if (i % 5 === 2) {
        clauses.push(`Ensuite Clara pose la clé et le dossier médical numéro ${i} sur le bureau avant de répondre doucement.`);
      } else {
        clauses.push(`Marc s'approche doucement dans le salon numéro ${i} et demande pourquoi tout le monde garde le silence.`);
      }
    }

    const words = [];
    let t = 0.2;
    for (const c of clauses) {
      const toks = c.split(/\s+/);
      for (let wi = 0; wi < toks.length; wi++) {
        const raw = toks[wi];
        const m = /^(.+?)([.,!?]+)?$/.exec(raw);
        const w = m ? m[1] : raw;
        const p = m && m[2] ? m[2] : wi === toks.length - 1 ? '.' : '';
        words.push({ w, p, s: Number(t.toFixed(3)), e: Number((t + 0.23).toFixed(3)) });
        t += 0.26;
      }
      t += 0.32;
    }

    fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify(words));
    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify({
        id: 'ErLong',
        slug: 'er-long',
        aspect: '16:9',
        title: ['LA NUIT OÙ', 'TOUT A BASCULÉ'],
        source: { provider: 'nouveau', videoId: 'vid-er-1' },
        defaultSet: 'hospital',
        script: clauses.map((text, idx) => ({ beat: `b${idx + 1}`, text })),
        shots: [],
      }),
    );

    execFileSync('python3', [path.resolve('pipeline/shotlist.py'), 'er-long', '--project', dir], { stdio: 'pipe' });
    const ep = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));

    const totalSec = words[words.length - 1].e;
    const cutsPerMin = ((ep.shots.length - 1) / totalSec) * 60;
    assert.ok(cutsPerMin >= 17.5, `long 16:9 episode cuts briskly (>= 17.5 cuts/min vs old 13.1), got ${cutsPerMin.toFixed(1)}`);

    const inserts = ep.shots.filter((s) => s.size === 'insert');
    assert.ok(inserts.length >= 8, `speech verbs no longer block semantic inserts (expected >= 8 inserts, got ${inserts.length})`);

    const looks = ep.edit.map((e) => e.look).filter(Boolean);
    assert.ok(looks.includes('memory'), `flashback clause tagged with look="memory" (got ${JSON.stringify(looks)})`);
    assert.ok(looks.includes('tension'), `crisis clause tagged with look="tension" (got ${JSON.stringify(looks)})`);

    const fxShots = new Set(ep.fx.map((f) => f.at));
    assert.ok(fxShots.size >= 2, `mid-episode dramatic twists also receive fx, not only the last shot (${[...fxShots].join(', ')})`);

    const accents = ep.shots.map((s) => s.accent).filter(Boolean);
    assert.equal(ep.shots[0].accent, undefined, 'S1 has no hook-title by default on narrative :8005 episode (titleCard is opt-in)');
    assert.ok(ep.opening && typeof ep.opening.type === 'string', 'shotlist records ep.opening from the first sentence');
    assert.notEqual(ep.shots[0].size, 'wide', 'S1 follows opening_size instead of a blind wide establishing shot');
    assert.ok(accents.includes('stamp'), 'time/place jump receives stamp accent');
    assert.ok(accents.includes('tag'), 'numeric amount receives tag accent');
    assert.ok(accents.some((a) => a.startsWith('vfx:')), 'dramatic beat receives character vfx accent');

    // When titleCard: true is explicitly enabled, S1 receives hook-title
    fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify({ ...ep, titleCard: true, shots: [] }));
    execFileSync('python3', [path.resolve('pipeline/shotlist.py'), 'er-long', '--project', dir], { stdio: 'pipe' });
    const epWithTitle = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));
    assert.equal(epWithTitle.shots[0].accent, 'hook-title', 'S1 receives hook-title accent when titleCard: true');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('step 3 — sfx_run.py: continuous crossfade ambience (>45s without 12.5s drop-off), no default music loop, semantic foley & voice-first mix', NEEDS_NUMPY, async () => {
  const { execFileSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-step3-sfx-'));
  try {
    const slug = 'er-ambience';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    const pubDir = path.join(dir, 'public', slug);
    const libDir = path.join(dir, 'library', 'sfx');
    fs.mkdirSync(epDir, { recursive: true });
    fs.mkdirSync(pubDir, { recursive: true });
    fs.mkdirSync(libDir, { recursive: true });

    // Synthesize short cached library clips (8s room_tone / roof_wind — shorter than the 45s episode! — plus foley hits)
    const makeMp3 = (name, freq, secs, amp = 0.25) => {
      execFileSync(
        'ffmpeg',
        ['-y', '-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${secs}:sample_rate=44100`, '-af', `volume=${amp}`, path.join(libDir, `${name}-cached01.mp3`)],
        { stdio: 'pipe' },
      );
    };
    makeMp3('room_tone', 180, 8.0, 0.22);
    makeMp3('roof_wind', 240, 7.5, 0.22);
    makeMp3('class_murmur', 210, 7.0, 0.22);
    makeMp3('title_boom', 95, 1.2, 0.5);
    makeMp3('paper_land', 520, 0.7, 0.35);
    makeMp3('clink', 880, 0.6, 0.35);
    makeMp3('pop', 660, 0.4, 0.35);
    makeMp3('gasp', 410, 0.8, 0.4);
    makeMp3('drone_hit', 110, 1.8, 0.45);
    makeMp3('switch_off', 330, 0.5, 0.4);
    makeMp3('clock_back', 480, 1.1, 0.35);

    // 45-second voice.wav + stale music.wav to verify stale music cleanup
    execFileSync(
      'ffmpeg',
      ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=45:sample_rate=44100', '-af', 'volume=0.45', path.join(pubDir, 'voice.wav')],
      { stdio: 'pipe' },
    );
    fs.writeFileSync(path.join(pubDir, 'music.wav'), 'stale-music');

    const shots = [
      { id: 'S1', set: 'hospital', size: 'wide', note: 'Urgences la nuit', beat: 'Ouverture aux urgences', accent: 'hook-title' },
      { id: 'S2', set: 'hospital', size: 'insert', note: 'Dossier médical et lettre sur le bureau', beat: 'Elle ouvre la lettre', accent: 'tag' },
      { id: 'S3', set: 'hospital', size: 'close', note: 'Choc du médecin', beat: 'Panique devant le moniteur', accent: 'vfx:shock' },
      { id: 'S4', set: 'street', size: 'wide', note: 'Dehors sur le parking', beat: 'Trois heures plus tard dehors', accent: 'stamp' },
      { id: 'S5', set: 'street', size: 'insert', note: 'Message sur son téléphone', beat: 'Un SMS arrive sur son écran' },
      { id: 'S6', set: 'hospital', size: 'close', note: 'Dernier regard dans la chambre', beat: 'Tout bascule en silence' },
    ];
    const segLen = 225; // 6 * 225 = 1350 frames = 45.0s @ 30fps
    const tl = {
      fps: 30,
      total: 1350,
      segments: shots.map((s, i) => ({ shot: s.id, a: i * segLen, b: (i + 1) * segLen })),
      shots: shots.map((s) => ({ id: s.id, len: segLen, key: 40 })),
      audio: { music: `${slug}/music.wav`, musicVol: 0.3 },
    };
    const ep = {
      id: 'ErAmb',
      slug,
      aspect: '16:9',
      shots,
      edit: [{ shot: 'S1' }, { shot: 'S2' }, { shot: 'S3', look: 'tension' }, { shot: 'S4', look: 'memory' }, { shot: 'S5' }, { shot: 'S6' }],
      fx: [{ at: 'S3', kind: 'flash' }, { at: 'S6', kind: 'shake' }],
    };
    fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify(ep, null, 2));
    fs.writeFileSync(path.join(epDir, 'timeline.json'), JSON.stringify(tl, null, 2));
    fs.writeFileSync(path.join(epDir, 'words.json'), '[]');

    // Set dummy ELEVENLABS_API_KEY to verify cached studio clips never shell out to broken scripts/sfx.py or fail network calls
    const out = execFileSync('python3', [path.resolve('pipeline/sfx_run.py'), slug], {
      cwd: dir,
      env: { ...process.env, ELEVENLABS_API_KEY: 'dummy-key-cached-clips-must-not-hit-network' },
      encoding: 'utf8',
    });
    assert.match(out, /RESULT_JSON:\{"ok":\s*true/);

    const savedEp = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));
    const savedTl = JSON.parse(fs.readFileSync(path.join(epDir, 'timeline.json'), 'utf8'));

    // 1. No looped music bed by default + stale music.wav removed
    assert.equal(savedEp.sound.music, undefined, 'default sound section omits looped music bed');
    assert.equal(savedTl.audio.music, undefined, 'timeline.json removes stale audio.music');
    assert.equal(fs.existsSync(path.join(pubDir, 'music.wav')), false, 'stale music.wav is deleted when music is omitted');

    // 2. Semantic foley & ambience — zero generic copy_click / paste_pop / select_draw UI cycle
    const usedClips = savedEp.sound.events.map((ev) => ev[1]);
    assert.ok(!usedClips.includes('copy_click') && !usedClips.includes('paste_pop') && !usedClips.includes('select_draw'), `no generic UI clicks (${usedClips.join(', ')})`);
    assert.ok(
      (usedClips.includes('amb_hospital') || usedClips.includes('room_tone')) && (usedClips.includes('amb_street') || usedClips.includes('roof_wind')),
      `indoor/outdoor ambience beds placed per location (${usedClips.join(', ')})`,
    );
    assert.ok(
      usedClips.includes('paper_land') && (usedClips.includes('phone_notif') || usedClips.includes('pop')) && usedClips.includes('gasp'),
      `semantic prop/phone/shock foley placed (${usedClips.join(', ')})`,
    );

    // 3. Voice-dominant mix (quiet stems boosted up to 1.4x cap without clipping)
    assert.equal(savedTl.audio.voiceVol, 1, `voiceVol (${savedTl.audio.voiceVol}) stays intact at 1`);
    assert.ok(savedTl.audio.sfxVol < savedTl.audio.voiceVol, `sfxVol (${savedTl.audio.sfxVol}) stays below voiceVol (${savedTl.audio.voiceVol})`);

    // 4. Continuous ambience across the full 45s (8s room_tone/roof_wind crossfade-tiled without dropping to silence at 15s, 28s, or 41s)
    const wavBuf = fs.readFileSync(path.join(pubDir, 'sfx.wav'));
    const pcm = new Int16Array(wavBuf.buffer, wavBuf.byteOffset + 44, (wavBuf.byteLength - 44) >> 1);
    const rmsAt = (sec) => {
      const start = Math.floor(sec * 44100);
      const len = Math.floor(0.5 * 44100);
      let sum = 0;
      for (let i = start; i < start + len && i < pcm.length; i++) {
        const v = pcm[i] / 32768;
        sum += v * v;
      }
      return Math.sqrt(sum / len);
    };
    for (const checkSec of [4, 16, 27, 41]) {
      const rms = rmsAt(checkSec);
      assert.ok(rms > 0.015, `expected continuous ambient audio at t=${checkSec}s (beyond 8s clip length), got RMS=${rms.toFixed(4)}`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('step 4 — director guide, continuity pin & reviewer: surfaces accents, tabletopShot, CamBeats, looks & no-music-loop policy', async () => {
  const { SHOT_GUIDE, modernDirectorGuide } = await import('../dist/orchestrator/director-guide.js');
  const { episodePin, modernSystemPrompt } = await import('../dist/orchestrator/context.js');
  const { accentMetrics, reviewEpisodeBoard } = await import('../dist/orchestrator/reviewer.js');

  assert.match(SHOT_GUIDE, /tabletopShot/);
  assert.match(SHOT_GUIDE, /vfx:\s*\[\{\s*at:/);
  assert.match(SHOT_GUIDE, /stamp:/);
  assert.match(SHOT_GUIDE, /tag:/);
  assert.match(SHOT_GUIDE, /mandatory on any character shot longer than 90 frames/);
  assert.match(modernDirectorGuide(), /Subtitles of the narration are drawn automatically by the engine: NEVER write them by hand/);
  assert.match(modernDirectorGuide(), /place nothing important in the lower third of a vertical frame/);
  assert.match(modernDirectorGuide(), /No comic "HA HA" speech bubbles, no mid-episode full-screen TitleCard/);
  assert.match(modernDirectorGuide(), /tabletopShot/);

  const modPrompt = modernSystemPrompt();
  assert.match(modPrompt, /n'ajoute PAS de boucle musicale de fond/);
  assert.match(modPrompt, /no looped background music/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-step4-pin-'));
  try {
    const slug = 'er-pin';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    const outDir = path.join(dir, 'out', slug);
    fs.mkdirSync(path.join(epDir, 'shots'), { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });

    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify({
        id: 'ErPin',
        slug,
        aspect: '16:9',
        script: [{ beat: 'b1', text: 'Aux urgences à 3h14 la facture tombe.' }],
        shots: [
          { id: 'S1', size: 'wide', set: 'hospital', note: 'Ouverture', accent: 'hook-title' },
          { id: 'S2', size: 'insert', set: 'hospital', note: 'La facture de 15000 euros', accent: 'tag' },
          { id: 'S3', size: 'medium', set: 'hospital', note: 'Trois ans plus tôt dans le couloir', accent: 'stamp' },
        ],
        edit: [{ shot: 'S1' }, { shot: 'S2', look: 'tension' }, { shot: 'S3', look: 'memory' }],
      }),
    );
    fs.writeFileSync(
      path.join(epDir, 'timeline.json'),
      JSON.stringify({
        fps: 30,
        total: 240,
        shots: [
          { id: 'S1', len: 60, key: 18 },
          { id: 'S2', len: 60, key: 18 },
          { id: 'S3', len: 120, key: 30 },
        ],
        segments: [
          { shot: 'S1', a: 0, b: 60 },
          { shot: 'S2', a: 60, b: 120 },
          { shot: 'S3', a: 120, b: 240 },
        ],
      }),
    );
    fs.writeFileSync(path.join(epDir, 'shared.tsx'), `import { place, cast } from '../../engine';\nexport const HOSP = place('hospital');\nexport const DOC = cast({ as: 'doctor', seed: 'doc' });\n`);
    fs.writeFileSync(
      path.join(epDir, 'shots', 'S1.tsx'),
      `export const S1 = shot({ place: HOSP, cam: 'wide', title: { lines: ['LA NUIT', 'AUX URGENCES'] }, beats: [{ at: 28, cam: 'medium' }], people: [{ who: DOC, at: { u: 0.5, w: 0.4 }, act: 'explain', vfx: [{ at: 18, kind: 'shock' }] }] });\n`,
    );
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), `export { S1 } from './shots/S1';\n`);

    const pin = episodePin(dir);
    assert.match(pin, /S1 60f wide \[hook-title\]/);
    assert.match(pin, /S2 60f insert \[tag\]\{tension\}/);
    assert.match(pin, /S3: len=120f \(4\.0s\), size="medium", set="hospital", accent="stamp", look="memory", camBeatRequired\(>90f\)/);

    // Add S2 (tabletopShot) and S3 (stamp + camBeat) and check accentMetrics + reviewer prompt
    fs.writeFileSync(
      path.join(epDir, 'shots', 'S2.tsx'),
      `export const S2 = tabletopShot({ surface: 'hospital', items: [{ kind: 'bill', label: '15 000 €' }], tag: { text: '15 000 €', mark: 'x', at: 10 } });\n`,
    );
    fs.writeFileSync(
      path.join(epDir, 'shots', 'S3.tsx'),
      `export const S3 = shot({ place: HOSP, cam: 'medium', stamp: { text: '3 ANS PLUS TÔT', at: 4 }, beats: [{ at: 45, cam: 'close', shake: 4 }], people: [{ who: DOC, at: { u: 0.5, w: 0.45 }, act: 'think' }] });\n`,
    );
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), `export { S1 } from './shots/S1';\nexport { S2 } from './shots/S2';\nexport { S3 } from './shots/S3';\n`);
    fs.writeFileSync(path.join(outDir, 'storyboard.jpg'), 'fake');

    let capturedSys = '';
    let capturedUser = '';
    const fakeReviewer = {
      model: 'fake-rev',
      label: 'fake',
      chat: async ({ messages }) => {
        capturedSys = messages.find((m) => m.role === 'system')?.content ?? '';
        capturedUser = messages.find((m) => m.role === 'user')?.content ?? '';
        return { text: JSON.stringify({ pass: true, summary: 'Dynamique et lisible.', issues: [] }) };
      },
    };
    await reviewEpisodeBoard(fakeReviewer, dir, slug);
    assert.match(capturedSys, /tabletopShot/);
    assert.match(capturedSys, /StampCard/);
    assert.match(capturedUser, /1 insert\(s\) macro \(phoneShot\/tabletopShot\) · 3 accent\(s\) écran \(stamp\/tag\/title\/burst\) · 1 plan\(s\) avec micro-VFX personnage · 2 plan\(s\) avec changement de cadrage interne \(camBeat\)/);
    assert.ok(accentMetrics(`export const S1 = tabletopShot({ surface: 'wood' });\n`).includes('1 insert(s) macro'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('step 5 — post-render speed: master_run.py (-vn + -14 LUFS + mtime cache), motiongrid_run.py fast-seek & non-polluting whatif_status', NEEDS_NUMPY, async () => {
  const { execFileSync } = await import('node:child_process');
  const { defaultRegistry } = await import('../dist/tools/index.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-step5-postrender-'));
  try {
    const slug = 'fast-post';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    const outDir = path.join(dir, 'out', slug);
    const pubDir = path.join(dir, 'public', slug);
    fs.mkdirSync(path.join(outDir, 'board'), { recursive: true });
    fs.mkdirSync(epDir, { recursive: true });
    fs.mkdirSync(pubDir, { recursive: true });

    fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify({ id: 'FastPost', slug, aspect: '16:9', script: [{ beat: 'b1', text: 'Test.' }], shots: [{ id: 'S1' }, { id: 'S2' }] }));
    fs.writeFileSync(
      path.join(epDir, 'timeline.json'),
      JSON.stringify({
        fps: 30,
        total: 120,
        shots: [{ id: 'S1', len: 60, key: 15 }, { id: 'S2', len: 60, key: 15 }],
        segments: [{ shot: 'S1', a: 0, b: 60 }, { shot: 'S2', a: 60, b: 120 }],
      }),
    );
    fs.writeFileSync(path.join(outDir, 'storyboard.jpg'), 'jpg');
    fs.writeFileSync(path.join(outDir, 'board', 'S1.png'), 'png');

    // Synthesize a 4s 1080p MP4 with quiet voice (-19 LUFS) + transient spike so old linear=true clamped at -14.8 LUFS
    const rawMp4 = path.join(outDir, `${slug}-raw.mp4`);
    execFileSync(
      'ffmpeg',
      [
        '-y', '-v', 'error',
        '-f', 'lavfi', '-i', 'color=c=navy:s=1920x1080:r=30:d=4',
        '-f', 'lavfi', '-i', "aevalsrc='0.14*sin(2*PI*220*t)+if(between(t,1.0,1.04),0.68*sin(2*PI*880*t),0)':s=48000:d=4",
        '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', rawMp4,
      ],
      { stdio: 'pipe' },
    );

    // 1. master_run.py --skip-render preserves raw voice intact using -vn, then hits instant mtime cache on 2nd call
    const out1 = execFileSync('python3', [path.resolve('pipeline/master_run.py'), slug, '--skip-render'], { cwd: dir, encoding: 'utf8' });
    assert.match(out1, /audio OK \(voice preserved intact/);
    assert.doesNotMatch(out1, /! loudness off target/);
    const rep = JSON.parse(fs.readFileSync(path.join(outDir, 'report.json'), 'utf8'));
    assert.equal(rep.voice_preserved, true);
    assert.ok(rep.lufs > -70 && rep.true_peak_dbtp <= -0.1, `expected audible unclipped output, got ${rep.lufs} LUFS / ${rep.true_peak_dbtp} dBTP`);
    assert.ok(fs.existsSync(path.join(outDir, `${slug}-final.mp4`)));

    const tCache0 = Date.now();
    const out2 = execFileSync('python3', [path.resolve('pipeline/master_run.py'), slug, '--skip-render'], { cwd: dir, encoding: 'utf8' });
    assert.match(out2, /loudness OK \(cached\)/);
    assert.match(out2, /"cached":\s*true/);
    assert.ok(Date.now() - tCache0 < 3000, 'second master call returns cached report without re-encoding');

    // 2. motiongrid_run.py extracts shot grids quickly in one pass per shot without leaving _f.png behind
    const mgOut = execFileSync('python3', [path.resolve('pipeline/motiongrid_run.py'), slug, 'S1', 'S2'], { cwd: dir, encoding: 'utf8' });
    assert.match(mgOut, /RESULT_JSON:\{"ok":\s*true/);
    assert.equal(fs.existsSync(path.join(outDir, 'motion', 'S1.jpg')), true);
    assert.equal(fs.existsSync(path.join(outDir, 'motion', 'S2.jpg')), true);
    assert.equal(fs.existsSync(path.join(outDir, 'motion', '_f.png')), false);

    // 3. whatif_status returns status JSON without re-attaching storyboard/board images
    const statusRes = await defaultRegistry().run('whatif_status', { episode: slug }, { projectId: 'p', projectRoot: dir, dataRoot: dir, skillDir: dir, log: () => {} });
    assert.equal(statusRes.ok, true);
    assert.deepEqual(statusRes.artifacts, [], 'whatif_status must not re-inject old storyboard/still images');
    assert.equal(statusRes.data.final, true);

    // 4. shell-policy blocks accidental local CPU video renders and legacy O(N^2) skill scripts
    const { checkCommand } = await import('../dist/tools/shell-policy.js');
    assert.equal(checkCommand('npx remotion render src/index.ts Ep out.mp4').ok, false);
    assert.equal(checkCommand('python3 /skill/scripts/master.py ep --target -14.3').ok, false);
    assert.equal(checkCommand('python3 /skill/scripts/motiongrid.py ep').ok, false);

    // 5. exec() kills the whole process group on timeout so grandchild processes holding stdio never hang forever
    const { exec } = await import('../dist/tools/exec.js');
    const tTree0 = Date.now();
    const treeRes = await exec(
      [
        process.execPath,
        '-e',
        `const { spawn } = require('node:child_process'); spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' }); setInterval(() => {}, 1000);`,
      ],
      { cwd: dir, timeoutMs: 150 },
    );
    assert.equal(treeRes.timedOut, true);
    assert.ok(Date.now() - tTree0 < 5_000, 'exec resolved promptly despite grandchild inheriting stdio pipes');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('narrator voice detection (Léa vs Hugo, 1st & 3rd person) and :8005 wrong-gender TTS cache guard', NEEDS_NUMPY, async () => {
  const { execFile, execFileSync } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const execFileAsync = promisify(execFile);
  const http = await import('node:http');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-narrator-voice-'));
  let srv = null;
  try {
    // 1. Verify detect_narrator_voice on tricky real-world French stories
    const pyCheck = execFileSync(
      'python3',
      [
        '-c',
        `
import json, sys
sys.path.insert(0, 'pipeline')
from nouveau_client import detect_narrator_voice

cases = {
  # 1st-person girl with colloquial negation + state/reflexive participles ("the-er")
  "the_er": "[nervous] Je suis assise là aux urgences. Je me suis allongée sur le lit, j'étais pas assez inquiète au début.",
  # 1st-person girl with -ée reflexives + COI invariable ("demandé", "rendu compte") + direct vocative ("not-father" / "clee")
  "not_father": "Je me suis demandé quoi faire et je me suis rendu compte du danger. Je me suis jetée au sol et je me suis accroupie. Il m'a murmuré : « Bonne fille. »",
  # 3rd-person female protagonist ("accenseur")
  "accenseur": "Elle marche seule dans la nuit pour rentrer chez elle. Soudain, elle remarque un homme. Terrifiée, elle accélère mais il la suit. Elle court vers l'ascenseur, elle appuie sur le bouton et elle retient son souffle.",
  # 3rd-person female protagonist ("cancer")
  "cancer": "Tout le monde pensait que sa sœur avait un cancer. Elle rasait ses cheveux en cachette. Quand elle entrait au salon, elle jouait la comédie, mais elle cachait la vérité alors qu'elle allait très bien.",
  # 1st-person male essay talking extensively about women ("ce-que-veulent-les-femmes")
  "male_essay": "Les femmes veulent qu'on leur dise qu'elle est belle. J'ai une amie qui m'a dit ça, tu sais ce qu'elle veut ? Si j'ai raté quelque chose, c'est parce que je ne suis pas une femme, je suis fatigué de deviner.",
  # 3rd-person male story ("prince")
  "male_third": "[urgent] Ce prince croyait toute sa ville muette. Il traversait le palais chaque matin sans entendre un mot.",
}
out = {k: detect_narrator_voice(v) for k, v in cases.items()}
print(json.dumps(out))
`,
      ],
      { encoding: 'utf8' },
    );
    const det = JSON.parse(pyCheck);
    assert.equal(det.the_er.voiceName, 'Léa');
    assert.equal(det.the_er.pov, 'first');
    assert.equal(det.not_father.voiceName, 'Léa', 'COI invariable demandé/rendu compte must not cancel female -ée reflexives');
    assert.equal(det.accenseur.voiceName, 'Léa');
    assert.equal(det.accenseur.pov, 'third');
    assert.equal(det.cancer.voiceName, 'Léa');
    assert.equal(det.cancer.pov, 'third');
    assert.equal(det.male_essay.voiceName, 'Hugo');
    assert.equal(det.male_third.voiceName, 'Hugo');
    assert.equal(det.male_third.pov, 'third');

    // 2. Verify voice_fish.py & source_import.py never let an old Hugo MP3 on :8005 overwrite Léa,
    //    while still reusing user-uploaded ("upload") audio when appropriate.
    const fakeMp3 = path.join(dir, 'sample.mp3');
    execFileSync(
      'ffmpeg',
      ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=1.2', '-ar', '44100', '-ac', '1', fakeMp3],
      { stdio: 'pipe' },
    );
    const mp3Bytes = fs.readFileSync(fakeMp3);

    let checkVoiceTag = 'elevenlabs:3Tp5mYhT9wrfnry9pzvV'; // Stale Hugo on :8005
    const generatedCalls = [];
    let transcriptExists = true;
    let noProposal = false;
    let deepgramCalls = 0;

    srv = http.createServer((req, res) => {
      const u = req.url || '';
      if (req.method === 'POST' && u.includes('/deepgram')) {
        // a video whose audio track cannot be read
        deepgramCalls++;
        req.resume();
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ detail: 'Failed to extract audio from video.' }));
        return;
      }
      if (req.method === 'GET' && u.startsWith('/api/videos/vid-fem')) {
        if (u.includes('/transcript/check')) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ exists: transcriptExists, file_exists: transcriptExists }));
          return;
        }
        if (u.endsWith('/translations') && noProposal) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ proposals: [] }));
          return;
        }
        if (u.includes('/transcript')) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ transcript: [{ start: 0, end: 2.0, text: 'I lay down on the stretcher.' }] }));
          return;
        }
        if (u.endsWith('/tts/check')) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ exists: true, file_exists: true, id: 11, path: '/downloads/tts/old.mp3', voice: checkVoiceTag, duration_seconds: 1.2 }));
          return;
        }
        if (u.endsWith('/translations')) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              proposals: [
                // custom videos list a shorter variant first: the selected one must still win
                ...(transcriptExists ? [] : [{ id: 8, is_selected: 0, prompt_type: 'short_fiction_alternative', model_name: 'test', title: 'Variante', translation: 'Une autre histoire, plus courte.' }]),
                {
                  id: 7,
                  is_selected: true,
                  prompt_type: 'narration',
                  model_name: 'test',
                  title: 'Urgences',
                  translation: "Je me suis allongée sur le brancard et j'étais pas assez inquiète.",
                },
              ],
            }),
          );
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: 'vid-fem', title: 'Urgences', duration_seconds: 30 }));
        return;
      }
      if (req.method === 'POST' && u.includes('/translations/7/select')) {
        req.resume();
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (req.method === 'POST' && u.endsWith('/tts/elevenlabs')) {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const parsed = JSON.parse(body);
          generatedCalls.push(parsed);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ id: 99, audioPath: '/downloads/tts/lea_fresh.mp3' }));
        });
        return;
      }
      if (req.method === 'POST' && u.includes('/tts/transcribe')) {
        req.resume();
        req.on('end', () => {
          const fullText = "Je me suis allongée sur le brancard et j'étais pas assez inquiète.";
          const toks = fullText.split(/\s+/);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              transcript: [
                {
                  start: 0.05,
                  end: 1.15,
                  text: fullText,
                  words: toks.map((w, i) => ({
                    word: w,
                    start: Number((0.05 + i * 0.09).toFixed(3)),
                    end: Number((0.05 + (i + 0.85) * 0.09).toFixed(3)),
                  })),
                },
              ],
            }),
          );
        });
        return;
      }
      if (req.method === 'GET' && u.startsWith('/downloads/tts/')) {
        res.writeHead(200, { 'content-type': 'audio/mpeg' });
        res.end(mp3Bytes);
        return;
      }
      req.resume();
      res.writeHead(404);
      res.end('not found');
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const port = srv.address().port;
    const env = { ...process.env, WHATIF_NOUVEAU_URL: `http://127.0.0.1:${port}` };

    const slug = 'fem-ep';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    fs.mkdirSync(epDir, { recursive: true });
    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify({ id: 'FemEp', slug, aspect: '9:16', source: { provider: 'nouveau', videoId: 'vid-fem' }, script: [], shots: [] }),
    );

    // 2a. source_import.py keeps Léa even though :8005 has an old Hugo TTS
    await execFileAsync('python3', [path.resolve('pipeline/source_import.py'), slug, '--video', 'vid-fem', '--apply-script'], { cwd: dir, env });
    const epAfterImport = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));
    assert.equal(epAfterImport.voice.voiceName, 'Léa');
    assert.equal(epAfterImport.voice.voiceId, 'KSyQzmsYhFbuOhqj1Xxv');
    assert.equal(epAfterImport.voice.narratorGender, 'female');

    // 2b. voice_fish.py ignores the stale Hugo MP3 and generates fresh ElevenLabs TTS with Léa
    await execFileAsync('python3', [path.resolve('pipeline/voice_fish.py'), slug], { cwd: dir, env });
    assert.equal(generatedCalls.length, 1, 'must regenerate TTS when :8005 cached voice is Hugo instead of Léa');
    assert.equal(generatedCalls[0].voiceId, 'KSyQzmsYhFbuOhqj1Xxv');
    const meta1 = JSON.parse(fs.readFileSync(path.join(dir, 'out', slug, 'voice_meta.json'), 'utf8'));
    assert.equal(meta1.voiceId, 'KSyQzmsYhFbuOhqj1Xxv');
    assert.equal(meta1.audioPath, '/downloads/tts/lea_fresh.mp3');

    // 2c. When :8005 has a user-uploaded audio ("upload"), voice_fish.py reuses it without calling ElevenLabs
    checkVoiceTag = 'upload';
    fs.rmSync(path.join(dir, 'public', slug, 'voice_raw.mp3'), { force: true });
    await execFileAsync('python3', [path.resolve('pipeline/voice_fish.py'), slug], { cwd: dir, env });
    assert.equal(generatedCalls.length, 1, 'uploaded user audio on :8005 is reused without calling ElevenLabs');
    const meta2 = JSON.parse(fs.readFileSync(path.join(dir, 'out', slug, 'voice_meta.json'), 'utf8'));
    assert.equal(meta2.audioPath, '/downloads/tts/old.mp3');

    // 2c-bis. voice tempo: the finished take is played faster at the same pitch, the word times follow, and no new take is asked.
    //         ElevenLabs stops at speed 1.2; Pulsy's videos that hold best speak at 4.5 words/s, the studio at 3.5 (2026-11-19).
    const wavSeconds = () => (fs.statSync(path.join(dir, 'public', slug, 'voice.wav')).size - 44) / 2 / 44100;
    const readWords = () => JSON.parse(fs.readFileSync(path.join(epDir, 'words.json'), 'utf8'));
    // :8005 now holds a take in another voice: any change of the take's signature would ask ElevenLabs for a new one
    checkVoiceTag = 'elevenlabs:3Tp5mYhT9wrfnry9pzvV';
    const callsBefore = generatedCalls.length;
    const epVoice = () => JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8')).voice;
    assert.equal(epVoice().tempo, 1.3, 'a new episode is voiced at tempo 1.3 by default, and the value is written in the episode');
    const durDefault = wavSeconds();
    await execFileAsync('python3', [path.resolve('pipeline/voice_fish.py'), slug, '--tempo', '1'], { cwd: dir, env });
    const dur1 = wavSeconds();
    const words1 = readWords();
    assert.ok(Math.abs(durDefault - dur1 / 1.3) < 0.05, `the default take is the unchanged one played 1.3 times faster: ${dur1.toFixed(3)} s -> ${durDefault.toFixed(3)} s`);
    assert.ok(dur1 > 0.5 && words1.length > 1, 'a take and its words exist before the tempo test');
    const fast = await execFileAsync('python3', [path.resolve('pipeline/voice_fish.py'), slug, '--tempo', '1.3'], { cwd: dir, env });
    assert.match(fast.stdout, /tempo 1\.3: .* same pitch/);
    const dur13 = wavSeconds();
    const words13 = readWords();
    assert.ok(Math.abs(dur13 - dur1 / 1.3) < 0.05, `tempo 1.3 shortens the take: ${dur1.toFixed(3)} s -> ${dur13.toFixed(3)} s`);
    assert.equal(words13.length, words1.length, 'the same words, only their times change');
    const last1 = words1[words1.length - 1];
    const last13 = words13[words13.length - 1];
    assert.ok(Math.abs(last13.e - last1.e / 1.3) < 0.03, `the word times follow the audio: ${last1.e} -> ${last13.e}`);
    assert.ok(last13.e <= dur13 + 0.01, 'the last word ends inside the audio');
    assert.equal(generatedCalls.length, callsBefore, 'changing the tempo never asks for a new (paid) take');
    assert.equal(JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8')).voice.tempo, 1.3, 'the tempo is kept in the episode');
    // a later run without the argument gives the same audio: the shot list is cut on these word times
    await execFileAsync('python3', [path.resolve('pipeline/voice_fish.py'), slug], { cwd: dir, env });
    assert.ok(Math.abs(wavSeconds() - dur13) < 0.005, 'the kept tempo is applied again');
    assert.deepEqual(readWords(), words13);
    // out of range: refused, nothing rewritten
    const tooFast = await execFileAsync('python3', [path.resolve('pipeline/voice_fish.py'), slug, '--tempo', '3'], { cwd: dir, env }).catch((e) => e);
    assert.match(String(tooFast.stdout || '') + String(tooFast.stderr || ''), /out of range \(expected 0\.8 to 1\.5/);
    assert.ok(Math.abs(wavSeconds() - dur13) < 0.005, 'a refused tempo leaves the take as it was');
    // back to 1: the take as it was before
    await execFileAsync('python3', [path.resolve('pipeline/voice_fish.py'), slug, '--tempo', '1'], { cwd: dir, env });
    assert.ok(Math.abs(wavSeconds() - dur1) < 0.005, 'tempo 1 gives the unchanged take back');
    assert.deepEqual(readWords(), words1);
    // an episode voiced before the tempo existed (a take, no voice.tempo) stays at 1: its shots are cut on those word times
    const dropTempo = () => {
      const e = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));
      delete e.voice.tempo;
      fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify(e, null, 2));
    };
    dropTempo();
    await execFileAsync('python3', [path.resolve('pipeline/voice_fish.py'), slug], { cwd: dir, env });
    assert.ok(Math.abs(wavSeconds() - dur1) < 0.005, 'an episode that already has its voice is not sped up behind its shots');
    assert.equal(epVoice().tempo, 1);
    // no take yet and no voice.tempo: the default again
    dropTempo();
    fs.rmSync(path.join(dir, 'public', slug, 'voice.wav'));
    await execFileAsync('python3', [path.resolve('pipeline/voice_fish.py'), slug], { cwd: dir, env });
    assert.ok(Math.abs(wavSeconds() - dur1 / 1.3) < 0.05, 'without a take the default tempo applies');
    assert.equal(epVoice().tempo, 1.3);
    assert.equal(generatedCalls.length, callsBefore);
    checkVoiceTag = 'upload';

    // 2d. No English transcript and an audio track :8005 cannot read, but the French text is already there:
    //     the import takes it and never asks for a transcription
    transcriptExists = false;
    const ok = await execFileAsync('python3', [path.resolve('pipeline/source_import.py'), slug, '--video', 'vid-fem'], { cwd: dir, env });
    assert.match(ok.stdout, /"ok": ?true/);
    assert.equal(deepgramCalls, 0, 'a French proposal on :8005 makes the English transcription useless');
    assert.match(
      JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8')).script[0].text,
      /allongée/,
      'no "hook" proposal: the one selected on :8005 is taken, not the first of the list',
    );

    // 2e. Neither transcript nor French text: the import fails once, and says it is not worth retrying
    noProposal = true;
    const ko = await execFileAsync('python3', [path.resolve('pipeline/source_import.py'), slug, '--video', 'vid-fem'], { cwd: dir, env }).catch((e) => e);
    assert.equal(ko.code, 4);
    assert.match(ko.stdout, /Failed to extract audio/);
    assert.match(ko.stdout, /do NOT retry/);
  } finally {
    if (srv) {
      srv.closeAllConnections?.();
      await new Promise((r) => srv.close(r));
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('character casting & rendering fixes: rich palette + strict colour validation, sober defaults, cap/ponytail yaw orientation & macro hand skin inheritance', async () => {
  const ts = (await import('typescript')).default;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-char-fixes-'));
  try {
    const transpileEsm = (relPath) => {
      const src = fs.readFileSync(new URL(relPath, import.meta.url), 'utf8');
      return ts.transpileModule(src, {
        compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
      }).outputText;
    };

    const castFile = path.join(dir, 'cast.mjs');
    fs.writeFileSync(castFile, transpileEsm('../engine-overlay/files/src/engine/cast.ts'));
    const { cast, COLORS, SKINS } = await import(castFile);

    // 1. Expanded palette works for charcoal, bordeaux, emerald, beige, indigo; unknown color throws explicitly
    const stalker = cast({ seed: 'stalker', kind: 'masc', outfit: ['hoodie:charcoal', 'pants:anthracite', 'boots'] });
    assert.equal(stalker.cast.top.color, COLORS.charcoal, 'charcoal hoodie stays dark charcoal, never random turquoise');
    assert.equal(stalker.cast.feet.color, COLORS.black, 'boots default to black when no colour is given');

    const tech = cast({ seed: 'tech', kind: 'masc', outfit: ['shirt:white', 'apron:bordeaux', 'pants:black'] });
    assert.equal(tech.cast.over.color, COLORS.bordeaux, 'bordeaux apron resolves cleanly');

    const dressHer = cast({ as: 'heroine', seed: 'her', outfit: ['dress:emerald', 'formal'] });
    assert.equal(dressHer.cast.top.color, COLORS.emerald);
    assert.equal(dressHer.cast.feet.color, COLORS.black);

    assert.throws(() => cast({ seed: 'bad', outfit: ['hoodie:neonchartreuse'] }), /unknown colour for hoodie "neonchartreuse"/);
    assert.throws(() => cast({ seed: 'bad2', skin: 'martian_green' }), /unknown skin tone "martian_green"/);

    // 2. Sober defaults: no random beard/mustache/blush/missing brows or neon shoes across 30 masc/fem seeds
    for (let i = 0; i < 30; i++) {
      const m = cast({ seed: `m${i}`, body: 'adult', kind: 'masc' });
      assert.equal(m.cast.face.facial, 'none', 'masc character has no surprise beard/mustache unless specified');
      assert.equal(m.cast.face.marks, 'none', 'no random blush/freckles unless specified');
      assert.notEqual(m.cast.face.brows, 'none', 'no eyebrowless random characters');
      assert.notEqual(m.shoe, '#2FB7A6');
      assert.notEqual(m.shoe, '#F2545B');
    }
    assert.equal(cast({ seed: 'dad', kind: 'masc', facial: 'stubble' }).cast.face.facial, 'stubble', 'top-level facial alias works');

    // 3. Headwear crown colour (L.accent) matches cap colour or uniform instead of random pastel
    const cop = cast({ as: 'police', seed: 'sami' });
    assert.equal(cop.accent, '#1E2A44', 'police cap crown uses navy #1E2A44, not random pastel');
    const customCop = cast({ seed: 'sami2', hair: { style: 'cap', color: 'navy' }, outfit: ['shirt:navy', 'pants:navy'] });
    assert.equal(customCop.accent, COLORS.navy);

    // 4. person.tsx FrontHead uses forward(pose) for ponytail & cap when yaw < 0 even if facing === 1
    const personSrc = fs.readFileSync(new URL('../engine-overlay/files/src/engine/person.tsx', import.meta.url), 'utf8');
    assert.match(personSrc, /const f = forward\(pose\);/);
    assert.doesNotMatch(personSrc, /pose\.facing \* 52/, 'ponytail no longer uses raw pose.facing');
    assert.doesNotMatch(personSrc, /pose\.facing > 0 \? -10 : -82/, 'cap visor no longer uses raw pose.facing');

    // 5. tabletopShot & phoneShot inherit character skin & sleeve via `who`
    const darkMan = cast({ seed: 'man', kind: 'masc', skin: 'deep', outfit: ['shirt:white', 'blazer:charcoal', 'pants:black'] });
    assert.equal(darkMan.skin, SKINS.deep);

    const accentsCjs = ts.transpileModule(
      fs.readFileSync(new URL('../engine-overlay/files/src/engine/accents.tsx', import.meta.url), 'utf8'),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } },
    ).outputText;
    const accMod = { exports: {} };
    const collectFills = (node, out = []) => {
      if (!node || typeof node !== 'object') return out;
      if (Array.isArray(node)) {
        for (const c of node) collectFills(c, out);
        return out;
      }
      if (node.props?.fill) out.push(node.props.fill);
      if (node.props?.children) collectFills(node.props.children, out);
      return out;
    };
    const el = (type, props) => ({ type, props });
    new Function('exports', 'require', 'module', accentsCjs)(
      accMod.exports,
      (id) => {
        if (id === 'react') return { createElement: el };
        if (id === 'react/jsx-runtime') return { jsx: el, jsxs: el };
        if (id === '../studio.config') return { STUDIO: { width: 1080, height: 1920 } };
        throw new Error(`unexpected import ${id}`);
      },
      accMod,
    );
    const ringInsert = accMod.exports.tabletopShot({
      surface: 'dark-wood',
      items: [{ kind: 'ring' }],
      hands: [{ who: darkMan, action: 'reach', at: 2 }],
    })({ t: 14, len: 60 });
    const ringFills = collectFills(ringInsert);
    assert.ok(ringFills.includes(SKINS.deep), 'tabletopShot hand inherits darkMan skin (#5C3A28)');
    assert.ok(ringFills.includes(COLORS.charcoal), 'tabletopShot sleeve inherits darkMan blazer colour');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('casting prompts, narrator POV pin, clone cast() audit & reviewer chronological/family checks', async () => {
  const { SHOT_GUIDE, STAGE_GUIDE } = await import('../dist/orchestrator/director-guide.js');
  const { episodePin, modernSystemPrompt } = await import('../dist/orchestrator/context.js');
  const { shotsAudit } = await import('../dist/tools/whatif.js');
  const { reviewEpisodeBoard } = await import('../dist/orchestrator/reviewer.js');

  assert.doesNotMatch(STAGE_GUIDE, /The narrator of most stories is the heroine/, 'default heroine mascot bias removed from STAGE_GUIDE');
  assert.match(STAGE_GUIDE, /narratorPov === "third"/);
  assert.match(STAGE_GUIDE, /who: CHAR/);
  assert.match(SHOT_GUIDE, /who: CHAR/);
  assert.match(modernSystemPrompt(), /n'utilise PAS `as: 'heroine'` par défaut/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-casting-pin-'));
  try {
    const slug = 'acc-pin';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    const outDir = path.join(dir, 'out', slug);
    fs.mkdirSync(path.join(epDir, 'shots'), { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'studio.config.ts'), "export const STUDIO = { width: 1080, height: 1920, aspect: '9:16' as const };\n");

    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify({
        id: 'AccPin',
        slug,
        aspect: '9:16',
        voice: { voiceName: 'Léa', voiceId: 'KSyQzmsYhFbuOhqj1Xxv', narratorGender: 'female', narratorPov: 'third' },
        script: [{ beat: 'b1', text: "Elle marche seule vers l'ascenseur." }],
        shots: [{ id: 'S1', size: 'medium', set: 'hallway', note: 'Elle marche' }],
        edit: [{ shot: 'S1' }],
      }),
    );
    fs.writeFileSync(
      path.join(epDir, 'timeline.json'),
      JSON.stringify({
        fps: 30,
        total: 60,
        shots: [{ id: 'S1', len: 60, key: 18 }],
        segments: [{ shot: 'S1', a: 0, b: 60 }],
      }),
    );
    fs.writeFileSync(
      path.join(epDir, 'shared.tsx'),
      [
        `import { place, cast } from '../../engine';`,
        `export const HALL = place('hallway');`,
        `export const CLONE_A = cast({ seed: 'same', body: 'adult', hair: 'short', outfit: ['hoodie:charcoal', 'jeans'] });`,
        `export const CLONE_B = cast({ seed: 'same', body: 'adult', hair: 'short', outfit: ['hoodie:charcoal', 'jeans'] });`,
      ].join('\n'),
    );
    fs.writeFileSync(
      path.join(epDir, 'shots', 'S1.tsx'),
      `export const S1 = shot({ place: HALL, cam: 'medium', people: [{ who: CLONE_A, at: { u: 0.45, w: 0.5 }, yaw: 0.4, act: 'walk', beats: [{ at: 20, face: 'worried' }] }] });\n`,
    );
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), `export { S1 } from './shots/S1';\n`);
    fs.writeFileSync(path.join(epDir, 'index.tsx'), `export const accPin = defineEpisode('AccPin', { timeline, shots: { S1 } });\n`);

    const pin = episodePin(dir);
    assert.match(pin, /Voice: Léa \(female, pov=third\)/);
    assert.match(pin, /3rd-person narration \(pov="third"\)/);

    const ep = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));
    const tl = JSON.parse(fs.readFileSync(path.join(epDir, 'timeline.json'), 'utf8'));
    const cloneErr = shotsAudit(dir, slug, ep, tl);
    assert.ok(cloneErr && /CLONE_A.*CLONE_B.*identical cast/.test(cloneErr), `expected clone cast error, got: ${cloneErr}`);

    fs.writeFileSync(path.join(outDir, 'storyboard.jpg'), 'fake');
    let revSys = '';
    await reviewEpisodeBoard(
      {
        model: 'fake',
        label: 'fake',
        chat: async ({ messages }) => {
          revSys = messages.find((m) => m.role === 'system')?.content ?? '';
          return { text: JSON.stringify({ pass: true, summary: 'OK', issues: [] }) };
        },
      },
      dir,
      slug,
    );
    assert.match(revSys, /Présence chronologique/);
    assert.match(revSys, /famille biologique/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('review: the reviewer is not asked again when nothing that could fix the refused shots changed', async () => {
  const { refusedUnchanged } = await import('../dist/orchestrator/reviewer.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-stuck-'));
  try {
    const ep = path.join(root, 'src', 'episodes', 'e', 'shots');
    fs.mkdirSync(ep, { recursive: true });
    fs.mkdirSync(path.join(root, 'out', 'e'), { recursive: true });
    for (const f of ['S1.tsx', 'S6.tsx']) fs.writeFileSync(path.join(ep, f), 'x');
    fs.writeFileSync(path.join(root, 'src', 'episodes', 'e', 'shared.tsx'), 'x');
    const old = new Date(Date.now() - 60_000);
    for (const f of [path.join(ep, 'S1.tsx'), path.join(ep, 'S6.tsx'), path.join(root, 'src', 'episodes', 'e', 'shared.tsx')]) fs.utimesSync(f, old, old);
    fs.writeFileSync(path.join(root, 'out', 'e', 'review.json'), JSON.stringify({
      ok: true, pass: false, blocking: true, createdAt: new Date(Date.now() - 30_000).toISOString(),
      issues: [{ shot: 'S6', severity: 'error', problem: 'p', fix: 'f' }],
    }));
    assert.deepEqual(refusedUnchanged(root, 'e'), ['S6']);
    // an edit of a shot that was NOT refused does not count
    fs.writeFileSync(path.join(ep, 'S1.tsx'), 'y');
    assert.deepEqual(refusedUnchanged(root, 'e'), ['S6']);
    // the refused shot edited: the reviewer may look again
    fs.writeFileSync(path.join(ep, 'S6.tsx'), 'y');
    assert.equal(refusedUnchanged(root, 'e'), null);
    // so does a shared file
    fs.utimesSync(path.join(ep, 'S6.tsx'), old, old);
    assert.deepEqual(refusedUnchanged(root, 'e'), ['S6']);
    fs.writeFileSync(path.join(root, 'src', 'episodes', 'e', 'shared.tsx'), 'y');
    assert.equal(refusedUnchanged(root, 'e'), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('review: the last round still refused ships the video with a list of the unresolved defects', async () => {
  const { writeUnresolvedDefects, formatReviewFeedback } = await import('../dist/orchestrator/reviewer.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-defects-'));
  try {
    const report = { ok: true, pass: false, model: 'm', episode: 'e', summary: 's', round: 2, createdAt: new Date().toISOString(), issues: [{ shot: 'S6', severity: 'error', problem: 'JULES_KID after the jump', fix: 'use JULES_TEEN' }] };
    const rel = writeUnresolvedDefects(root, 'e', report);
    assert.equal(rel, 'out/e/DEFAUTS-NON-CORRIGES.md');
    assert.match(fs.readFileSync(path.join(root, rel), 'utf8'), /S6.*JULES_KID after the jump/s);
    assert.equal(writeUnresolvedDefects(root, 'e', { ...report, pass: true, issues: [] }), null);
    assert.match(formatReviewFeedback({ ...report, defectsFile: rel }, 'e'), /DERNIER TOUR.*Vidéo livrée avec 1 défaut/s);
    assert.doesNotMatch(formatReviewFeedback(report, 'e'), /DERNIER TOUR/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('review: a gesture repeated in more than a third of the shots is reported', async () => {
  const { staticMetrics } = await import('../dist/orchestrator/reviewer.js');
  const mk = (acts) => acts.map((a, i) => `export const S${i + 1} = shot({ people: [{ who: A, act: '${a}', beats: [{ at: 5, face: 'happy' }] }] });`).join('\n');
  assert.match(staticMetrics(mk(['point', 'point', 'point', 'talk', 'point', 'shrug', 'think', 'point'])), /geste répété : « point » dans 5\/8/);
  assert.doesNotMatch(staticMetrics(mk(['point', 'talk', 'shrug', 'think', 'wave', 'nod', 'point', 'cheer'])), /geste répété/);
});

test('shot_words: the words of a shot with their frames, size and length, without shell or python', async () => {
  const { shotWords } = await import('../dist/tools/shot-words.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-words-'));
  try {
    const dir = path.join(root, 'src', 'episodes', 'e');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'episode.json'), JSON.stringify({ shots: [{ id: 'S1', size: 'close' }] }));
    fs.writeFileSync(path.join(dir, 'words.json'), JSON.stringify([{ w: 'Bonjour', s: 0.5, e: 0.9 }, { w: 'toi', s: 1, e: 1.3 }]));
    fs.writeFileSync(path.join(dir, 'timeline.json'), JSON.stringify({ fps: 30, shots: [{ id: 'S1', len: 60 }], segments: [{ shot: 'S1', a: 0, b: 60, t0: 0 }] }));
    const r = await shotWords.run({ episode: 'e', ids: ['s1'] }, { projectRoot: root });
    assert.match(r.summary, /S1 \[close\] \(60f\): Bonjour@15 toi@30/);
    await assert.rejects(() => shotWords.run({ episode: 'nope' }, { projectRoot: root }), /does not exist/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('engine overlay: screen-space cards stay out of the camera, missing gestures exist, a missing piece is explained', () => {
  const eng = path.resolve('engine-overlay/files/src/engine');
  const shotSrc = fs.readFileSync(path.join(eng, 'shot.tsx'), 'utf8');
  // the title, stamp, tag and overlay come after the camera group is closed
  const camAt = shotSrc.indexOf('<g transform={camT(base.x');
  const titleAt = shotSrc.indexOf('<HookTitle');
  const between = shotSrc.slice(camAt, titleAt);
  assert.equal((between.match(/<g[ >]/g) ?? []).length - (between.match(/<\/g>/g) ?? []).length === 0, true, 'HookTitle is inside the camera group again');
  const actions = fs.readFileSync(path.join(eng, 'actions.ts'), 'utf8');
  for (const g of ['facepalm', 'shout', 'push']) assert.match(actions, new RegExp(`^  ${g}: \\(`, 'm'));
  assert.match(actions, /kneel: 'idle'/);
  assert.match(fs.readFileSync(path.join(eng, 'rooms.tsx'), 'utf8'), /Closest to/);
  assert.match(shotSrc, /extra takes SVG, but got a piece description/);
  assert.match(fs.readFileSync(path.join(eng, 'cast.ts'), 'utf8'), /separateHair\(hair, skin\)/);
});

const stageCard = (id, o = {}) => ({
  id,
  see: `Plan ${id} : la prof retourne le sac de Maya au-dessus du pupitre`,
  subject: 'the bag held upside down',
  people: [{ who: 'PROF', where: 'left of d2', does: `turns the bag upside down ${id}` }],
  objects: [],
  change: 'the teacher has come closer to the desk',
  ...o,
});

test('staging cards: stage_shots saves one card per shot and refuses missing, vague, copied or repeated ones', async () => {
  const { stageShots, stagingProblems, usesStaging, formatStageCards } = await import('../dist/tools/staging.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-stage-'));
  try {
    const dir = path.join(root, 'src', 'episodes', 'e');
    fs.mkdirSync(dir, { recursive: true });
    const ids = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'];
    const file = path.join(dir, 'episode.json');
    fs.writeFileSync(file, JSON.stringify({ shots: ids.map((id) => ({ id, size: 'medium', note: 'elle fouille le sac', stage: null })) }));
    assert.equal(usesStaging(JSON.parse(fs.readFileSync(file, 'utf8')).shots), true);
    assert.equal(usesStaging([{ id: 'S1', size: 'wide' }]), false, 'an episode made before the cards is left alone');

    // some shots only: the rest is named
    let r = await stageShots.run({ episode: 'e', cards: [stageCard('S1'), stageCard('S9')] }, { projectRoot: root });
    assert.equal(r.ok, true, 'a first batch is not an error');
    assert.match(r.summary, /1 card\(s\) saved; unknown shot ids ignored: S9/);
    assert.match(r.summary, /5\/6 shots still need a card: S2, S3, S4, S5, S6/);
    // a bad card in a batch is said at once
    r = await stageShots.run({ episode: 'e', cards: [stageCard('S2', { see: 'Maya acquiesce.' })] }, { projectRoot: root });
    assert.equal(r.ok, false);
    assert.match(r.summary, /S2\.see is too short \(15 chars, 50 at least\)/);
    assert.match(stagingProblems(JSON.parse(fs.readFileSync(file, 'utf8')).shots).join('\n'), /4\/6 shots have no staging card \(S3, S4, S5, S6\)/);

    // all of them, each different: accepted and written
    r = await stageShots.run({ episode: 'e', cards: ids.map((id) => stageCard(id)) }, { projectRoot: root });
    assert.equal(r.ok, true, r.summary);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')).shots;
    assert.equal(saved[2].stage.people[0].who, 'PROF');
    assert.equal(saved[2].stage.id, undefined);
    assert.match(formatStageCards(saved, ['S3']), /^S3 \[medium\] Plan S3 .* — sujet : the bag held upside down\n {3}PROF \(left of d2\): turns the bag upside down S3$/);

    const shots = (over) => ids.map((id, i) => ({ id, size: 'medium', note: 'elle fouille le sac', stage: (({ id: _i, ...c }) => c)(stageCard(id, over(id, i))) }));
    assert.deepEqual(stagingProblems(shots(() => ({}))), []);
    // the voice line is not a picture; a short sentence is not one either
    assert.match(stagingProblems(shots((id) => (id === 'S2' ? { see: 'Elle fouille le sac' } : {}))).join('\n'), /S2\.see is too short/);
    assert.match(stagingProblems([{ id: 'S1', size: 'medium', note: 'La prof retourne le sac de Maya sur le pupitre de la classe', stage: { see: 'la prof retourne le sac de Maya sur le pupitre de la classe !', subject: 'bag', people: [], objects: ['bag'] } }]).join('\n'), /repeats the voice line/);
    // who must be the cast constant, the action must be concrete, the angle must exist
    const bad = stagingProblems(shots((id) => (id === 'S3' ? { people: [{ who: 'la prof', where: '', does: 'idle' }], angle: 'dutch' } : {}))).join('\n');
    assert.match(bad, /S3\.people\[0\]\.who must be the cast constant/);
    assert.match(bad, /S3\.people\[0\]\.where is missing/);
    assert.match(bad, /S3\.people\[0\]\.does "idle" says nothing to draw/);
    // a verb that draws nothing, alone or nearly; the same verb with a how is fine
    const vague = (does) => stagingProblems(shots((id) => (id === 'S3' ? { people: [{ who: 'PROF', where: 'left', does }] } : {}))).join('\n');
    assert.match(vague('réagit'), /S3\.people\[0\]\.does "réagit" says nothing to draw/);
    assert.match(vague("change d'expression"), /says nothing to draw/);
    assert.match(vague('regarde Maya'), /says nothing to draw/);
    assert.match(vague('ok'), /S3\.people\[0\]\.does is too vague/);
    assert.equal(vague('regarde le sac en se penchant sur le pupitre, une main à plat'), '');
    // no subject, no picture
    assert.match(stagingProblems(shots((id) => (id === 'S4' ? { subject: '' } : {}))).join('\n'), /S4\.subject is missing/);
    assert.match(bad, /S3\.angle must be "level", "low" or "high"/);
    // a medium shot of nothing
    assert.match(stagingProblems(shots((id) => (id === 'S4' ? { people: [] } : {}))).join('\n'), /S4 has no person and no object/);
    // nothing says what changed
    assert.match(stagingProblems(shots((id) => (id === 'S5' ? { change: '' } : {}))).join('\n'), /S5\.change is missing/);
    assert.doesNotMatch(stagingProblems(shots((id) => (id === 'S1' ? { change: '' } : {}))).join('\n'), /S1\.change/);
    // two neighbours alike
    assert.match(stagingProblems(shots((id) => (id === 'S2' || id === 'S3' ? { people: [{ who: 'PROF', where: 'left', does: 'points at Maya' }] } : {}))).join('\n'), /S2 and S3 have the same card/);
    // the same action all along
    const rep = stagingProblems(shots((id, i) => ({ see: `Image ${id} : la prof explique encore devant le tableau vert`, people: [{ who: 'PROF', where: i % 2 ? 'left' : 'right', does: 'explains with one arm out' }], ...(i % 2 ? {} : { objects: ['x'] }) }))).join('\n');
    assert.match(rep, /PROF "explains with one arm out" in 6\/6 shots/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('staging cards: the code must do what the card says, and a walk must go somewhere', async () => {
  const { stagingCodeProblems } = await import('../dist/tools/staging.js');
  const card = (o) => ({ see: 'x', people: [{ who: 'PROF', where: 'left', does: 'holds the bag' }], objects: [], ...o });
  const one = (stage, body, withCards = true) => stagingCodeProblems([{ id: 'S1', stage }], { S1: body }, withCards).join('\n');
  const ok = "shot({ place: ROOM, people: [{ who: PROF, at: { u: 0.3, w: 0.4 }, hold: 'bag' }] })";
  assert.equal(one(card({ objects: ['bag'] }), ok), '');
  // an object on the card that nobody draws
  assert.match(one(card({ objects: ['bag'] }), "shot({ place: ROOM, people: [{ who: PROF, act: 'point' }] })"), /S1: the card shows bag but the code draws no object/);
  assert.equal(one(card({ objects: ['pencils'] }), "shot({ place: ROOM, people: [{ who: PROF, act: 'point' }], props: [{ on: 'd2', node: held('pen') }] })"), '');
  // a person on the card who is not in the code
  assert.match(one(card({ people: [{ who: 'MAYA', where: 'd2', does: 'crosses her arms' }] }), ok), /the card puts MAYA in the shot .* but the code never uses MAYA/);
  // the angle
  assert.match(one(card({ angle: 'low' }), ok), /asks for a low angle but the code has no angle: 'low'/);
  assert.equal(one(card({ angle: 'low' }), `${ok.slice(0, -2)}, angle: 'low' })`), '');
  // someone crosses the room
  assert.match(one(card({ moves: true }), ok), /nobody has walkTo/);
  assert.equal(one(card({ moves: true }), 'shot({ people: [{ who: PROF, at: { u: 0.8, w: 0.5 }, walkTo: { u: 0.4, w: 0.5 } }] })'), '');
  // walking on the spot is refused with or without cards; a real move is not
  const spot = "shot({ people: [{ who: PROF, at: { u: 0.8, w: 0.5 }, act: 'walk' }] })";
  assert.match(one(null, spot, false), /S1 has act: 'walk' with a fixed place: the person steps on the spot/);
  assert.match(one(card({}), spot.replace("'walk'", "'run'")), /steps on the spot/);
  assert.equal(one(null, "shot({ people: [{ who: PROF, at: (t, len) => ({ u: 0.8 - 0.4 * t / len, w: 0.5 }), act: 'walk' }] })", false), '');
  assert.equal(one(null, "shot({ people: [{ who: PROF, at: { u: 0.8, w: 0.5 }, walkTo: { u: 0.4, w: 0.5 }, act: 'walk' }] })", false), '');
  assert.equal(one(null, "shot({ people: [{ who: PROF, act: 'talk' }] })", false), '');
});

test('staging cards: shotlist.py leaves a card to fill, the engine walks to a place and holds things, the reviewer and the guide know', async () => {
  const eng = path.resolve('engine-overlay/files/src/engine');
  const shotSrc = fs.readFileSync(path.join(eng, 'shot.tsx'), 'utf8');
  const objSrc = fs.readFileSync(path.join(eng, 'objects.tsx'), 'utf8');
  assert.match(fs.readFileSync('pipeline/shotlist.py', 'utf8'), /"stage": None/);
  assert.match(shotSrc, /walkTo\?: \{ u: number; w: number \}/);
  assert.match(shotSrc, /at\.u \+ \(p\.walkTo\.u - at\.u\) \* k/, 'the place is interpolated toward walkTo');
  assert.ok(shotSrc.includes("moving ? (pAct && WALKS.includes(pAct) ? pAct : 'walk')"), 'the walk stops at the arrival');
  assert.match(shotSrc, /hold\?: HeldName/);
  assert.match(shotSrc, /export \{ held, HELD_NAMES[^}]*\} from '\.\/objects'/);
  for (const name of ['phone', 'handset', 'bag', 'paper', 'crumpled', 'cup', 'keys', 'book', 'pen', 'folder', 'box']) assert.match(objSrc, new RegExp(`\\n  ${name}: \\(c\\) =>`), name);
  assert.match(objSrc, /no object "\$\{name\}"\. Objects:/);
  // a tall establishing shot goes in until the room fills the height
  assert.match(shotSrc, /PORTRAIT \? \{ x: 900, y: 500, zoom: 1\.4 \} : \{ x: 900, y: 500, zoom: 0\.85 \}/);
  const { directorGuide } = await import('../dist/orchestrator/director-guide.js').then((m) => ({ directorGuide: Object.values(m).filter((v) => typeof v === 'string').join('\n') }));
  assert.match(directorGuide, /stage_shots \{ episode, cards/);
  assert.match(directorGuide, /walkTo: \{ u: 0\.45, w: 0\.5 \}/);
  assert.match(directorGuide, /hold: 'bag'/);
  const reviewerSrc = fs.readFileSync('src/orchestrator/reviewer.ts', 'utf8');
  assert.match(reviewerSrc, /Fiches de mise en scène/);
  assert.match(reviewerSrc, /cardsBlock\(chunkIds\)/);
  const { defaultRegistry } = await import('../dist/tools/index.js');
  assert.ok(defaultRegistry().get('stage_shots'), 'the tool is offered to the agent');
});

test('open actions: a story defines its own gesture, a wrong shape is explained, deep frames and drawings behind people exist', async () => {
  const eng = path.resolve('engine-overlay/files/src/engine');
  const ts = (await import('typescript')).default;
  const js = ts.transpileModule(fs.readFileSync(path.join(eng, 'actions.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-act-'));
  try {
    fs.writeFileSync(path.join(dir, 'actions.mjs'), js);
    const A = await import(path.join(dir, 'actions.mjs'));
    // the ones the stories asked for exist, with their synonyms
    for (const name of ['lean', 'rummage', 'slam', 'give', 'read', 'lean-on', 'search', 'bang']) assert.ok(A.act(name, 6, { yaw: 0.85 }).armR, name);
    // a clip of one's own: starts at its first key, holds its last one, leans toward the facing side
    const SALUTE = A.defineAction('salute', { dur: 10, armR: { a: [[0, 14], [1, 128]], b: 20 }, tilt: [[0, 0], [1, 10]], stance: 'kneel' });
    assert.equal(SALUTE, 'salute');
    assert.equal(A.act('salute', 0, { yaw: 0.85 }).armR.a, 14);
    assert.equal(A.act('salute', 10, { yaw: 0.85 }).armR.a, 128);
    assert.equal(A.act('salute', 400, { yaw: 0.85 }).armR.a, 128, 'a clip holds its end');
    assert.equal(A.act('salute', 15, { yaw: 0.85, from: 10 }).armR.a, 71, 'from delays it');
    assert.ok(A.act('salute', 10, { yaw: 0.85 }).tilt > 0 && A.act('salute', 10, { yaw: -0.85 }).tilt < 0);
    assert.equal(A.act('salute', 10, { yaw: -0.85 }).armL.a, 128, 'facing left, the near arm does it');
    assert.deepEqual(A.act('salute', 10, { yaw: 0.85 }).armL, { a: 14, b: 12 }, 'an arm left out hangs as in idle');
    assert.equal(A.ownStance('salute'), 'kneel');
    // a loop comes back to its start
    A.defineAction('pump', { loop: true, dur: 20, armR: { a: [[0, 40], [0.5, 100], [1, 40]], b: 10 } });
    assert.equal(A.act('pump', 10).armR.a, 100);
    assert.equal(A.act('pump', 20).armR.a, 40);
    assert.equal(A.act('pump', 30).armR.a, 100);
    // given as an object on a person: one name per shape
    const n1 = A.actionName({ dur: 8, armL: { a: 90, b: 0 } });
    assert.equal(A.actionName({ dur: 8, armL: { a: 90, b: 0 } }), n1);
    assert.notEqual(A.actionName({ dur: 9, armL: { a: 90, b: 0 } }), n1);
    assert.equal(A.actionName('talk'), 'talk');
    assert.equal(A.act(n1, 3).armL.a, 90);
    // wrong shapes say what to write
    assert.throws(() => A.defineAction('bad', { arm: { a: 1, b: 2 } }), /unknown field "arm"\. Fields: /);
    assert.throws(() => A.defineAction('bad', { armR: { a: 'up', b: 2 } }), /armR must be \{ a, b \}/);
    assert.throws(() => A.defineAction('bad', { tilt: [[0]] }), /tilt must be a number or keys/);
    assert.throws(() => A.act('moonwalk', 0), /unknown action "moonwalk".*Defined: .*lean.*define it: defineAction\('moonwalk'/s);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const shotSrc = fs.readFileSync(path.join(eng, 'shot.tsx'), 'utf8');
  assert.match(shotSrc, /export \{ defineAction \} from '\.\/actions'/);
  assert.match(shotSrc, /if \(c === 'deep'\) \{ const d = deepCam\(\); if \(d\) return d; \}/);
  assert.match(shotSrc, /\{behindNode \? <StageItem depth=\{0\.001\}>\{behindNode\}<\/StageItem> : null\}/);
  assert.ok(shotSrc.indexOf('{pl.items(t)}') < shotSrc.indexOf('{behindNode ?') && shotSrc.indexOf('{behindNode ?') < shotSrc.indexOf('{people.map((p, i)'), 'behind is drawn after the room and before the people');
  const guide = Object.values(await import('../dist/orchestrator/director-guide.js')).filter((v) => typeof v === 'string').join('\n');
  assert.match(guide, /defineAction\('salute'/);
  assert.match(guide, /cam: 'deep'/);
  assert.match(guide, /behind: \(t\) =>/);
  assert.match(guide, /`subject`: the ONE thing/);
});

test('staging cards after the first real runs: set dressing is not an object to draw, the narrator is not in the picture, a card angle is applied, hold takes other spellings and a drawing', async () => {
  const { handledObjects, stagingCodeProblems, stagingProblems, applyCardAngles } = await import('../dist/tools/staging.js');
  // furniture and set named on a card are never a reason to refuse the code
  assert.deepEqual(handledObjects(['barreaux', 'escaliers', 'chaise', 'télé allumée', 'canapé', 'tableau', 'door frame']), []);
  assert.deepEqual(handledObjects(['Téléphone rose', 'sac à dos', 'wallet', 'manette', 'folded paper', 'craie', 'lit']), ['Téléphone rose', 'sac à dos', 'wallet', 'manette', 'folded paper', 'craie']);
  const card = (objects) => ({ see: 'x', people: [{ who: 'PROF', where: 'left', does: 'stands by the bars' }], objects });
  const plain = "shot({ place: ROOM, people: [{ who: PROF, act: 'lean' }] })";
  assert.equal(stagingCodeProblems([{ id: 'S1', stage: card(['barreaux', 'escaliers']) }], { S1: plain }, true).join('\n'), '');
  assert.match(stagingCodeProblems([{ id: 'S1', stage: card(['barreaux', 'wallet']) }], { S1: plain }, true).join('\n'), /S1: the card shows wallet but the code draws no object: use hold: '<object>' on the person \(or hold: \{ node/);
  // the narrator is a voice
  for (const who of ['NARRATOR', 'NARR', 'NARRATEUR']) {
    const p = stagingProblems([{ id: 'S1', size: 'medium', stage: { see: 'La prof retourne le sac de Maya au-dessus du pupitre de devant', subject: 'the bag', people: [{ who, where: 'off', does: 'raconte la scène en voix off' }], objects: [] } }]).join('\n');
    assert.match(p, /S1\.people\[0\]: the narrator is a voice, not someone in the picture/, who);
  }
  // an angle on the card is written into the shot, once, and only into a single shot() call
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-angle-'));
  try {
    fs.mkdirSync(path.join(dir, 'shots'));
    const w = (id, src) => fs.writeFileSync(path.join(dir, 'shots', `${id}.tsx`), src);
    const r = (id) => fs.readFileSync(path.join(dir, 'shots', `${id}.tsx`), 'utf8');
    w('S1', "export const S1 = shot({ place: ROOM, people: [{ who: PROF }] });");
    w('S2', "export const S2 = shot({ place: ROOM, angle: 'low', people: [] });");
    w('S3', "export const S3 = shot({ place: ROOM });");
    w('S4', "const A = shot({ place: ROOM }); export const S4 = shot({ place: ROOM });");
    const shots = [{ id: 'S1', stage: { angle: 'high' } }, { id: 'S2', stage: { angle: 'high' } }, { id: 'S3', stage: { angle: 'level' } }, { id: 'S4', stage: { angle: 'low' } }, { id: 'S5', stage: { angle: 'low' } }, { id: 'S6', stage: null }];
    assert.deepEqual(applyCardAngles(dir, shots), ['S1']);
    assert.equal(r('S1'), "export const S1 = shot({ angle: 'high', place: ROOM, people: [{ who: PROF }] });");
    assert.equal(r('S2'), "export const S2 = shot({ place: ROOM, angle: 'low', people: [] });", 'an angle already written wins');
    assert.equal(r('S3'), "export const S3 = shot({ place: ROOM });");
    assert.match(r('S4'), /^const A = shot\(\{ place: ROOM \}\);/, 'two shot() calls: left alone');
    assert.deepEqual(applyCardAngles(dir, shots), [], 'applied once');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // the engine: hold under other names, a drawing, and an error that says what to write
  const shotSrc = fs.readFileSync('engine-overlay/files/src/engine/shot.tsx', 'utf8');
  assert.match(shotSrc, /const what = o\.what \?\? o\.kind \?\? o\.name \?\? o\.object \?\? o\.item \?\? o\.type;/);
  assert.match(shotSrc, /if \(React\.isValidElement\(h\)\) return \{ node: h \};/);
  assert.match(shotSrc, /hold needs the object's name: hold: 'phone'/);
  assert.match(shotSrc, /evalNode\(holdSpec\.node\)\s*:\s*held\(holdSpec\.what as string, \{ \.\.\.holdSpec, side: twoHand \? undefined : holdSide \}\)/);
  const { loadConfig } = await import('../dist/orchestrator/config.js');
  if (!process.env.WHATIF_REVIEW_MAX_ROUNDS) assert.equal(loadConfig().reviewMaxRounds, 3);
});

test('contact and depth: a reach steps the person to arm\'s length, a vertical episode needs depth in a third of its two-person shots, a card with an action refuses idle', async () => {
  const { stagingCodeProblems } = await import('../dist/tools/staging.js');
  const shotSrc = fs.readFileSync('engine-overlay/files/src/engine/shot.tsx', 'utf8');
  assert.match(shotSrc, /const ARM_REACH = 135;/);
  assert.match(shotSrc, /if \(Math\.abs\(dx\) <= ARM_REACH \* g\.scale\) return null;/, 'close enough: nobody is moved');
  assert.match(shotSrc, /return \{ x: to\.x - Math\.sign\(dx\) \* ARM_REACH \* 0\.85 \* g\.scale, y: g\.y, scale: g\.scale, w: here\.w \} as Place;/);
  assert.match(shotSrc, /const near = stepIn\(p, at\);\n\s+if \(near\) return near;/);
  assert.match(shotSrc, /if \(p\.walkTo \|\| !\('u' in at\)\) return null;/, 'someone walking is not pulled');

  // 9:16: depth in at least a third of the shots with two people
  const flat = (id) => [id, `shot({ place: R, cam: 'medium', people: [{ who: A, at: { u: 0.3, w: 0.45 } }, { who: B, at: { u: 0.6, w: 0.5 } }] })`];
  const deep = (id) => [id, `shot({ place: R, cam: 'deep', people: [{ who: A, at: { u: 0.3, w: 0.9 } }, { who: B, on: 'd4' }] })`];
  const spread = (id) => [id, `shot({ place: R, cam: 'wide', people: [{ who: A, at: { u: 0.3, w: 0.85 } }, { who: B, at: { u: 0.6, w: 0.3 } }] })`];
  const solo = (id) => [id, `shot({ place: R, cam: 'close', people: [{ who: A, at: { u: 0.3, w: 0.45 }, act: 'talk' }] })`];
  const run = (pairs, aspect) => stagingCodeProblems(pairs.map(([id]) => ({ id })), Object.fromEntries(pairs), false, aspect).join('\n');
  const six = [flat('S1'), flat('S2'), flat('S3'), flat('S4'), flat('S5'), flat('S6'), solo('S7')];
  assert.match(run(six, '9:16'), /0\/6 shots with two people or more use depth \(need 2\).*S1, S2, S3, S4, S5, S6 use cam: 'deep'/);
  assert.equal(run(six, '16:9'), '', 'only the tall frame');
  assert.match(run([deep('S1'), flat('S2'), flat('S3'), flat('S4'), flat('S5'), flat('S6')], '9:16'), /1\/6 shots .* \(need 2\)/);
  assert.equal(run([deep('S1'), spread('S2'), flat('S3'), flat('S4'), flat('S5'), flat('S6')], '9:16'), '', 'deep or people at clearly different depths both count');
  assert.equal(run([flat('S1'), flat('S2'), flat('S3'), solo('S4')], '9:16'), '', 'fewer than four such shots: no rule');

  // a card that describes an action, a shot where nobody does anything
  const card = { see: 'x', people: [{ who: 'PROF', where: 'left', does: 'turns the bag upside down' }], objects: [] };
  const one = (body) => stagingCodeProblems([{ id: 'S1', stage: card }], { S1: body }, true).join('\n');
  assert.match(one("shot({ place: R, people: [{ who: PROF, act: 'idle' }] })"), /S1: the card says PROF "turns the bag upside down" but nobody does anything \(idle\).*rummage/);
  assert.match(one('shot({ place: R, people: [{ who: PROF }] })'), /nobody does anything/);
  for (const ok of ["act: 'rummage'", "act: 'idle', beats: [{ at: 12, act: 'slam' }]", "hold: 'bag'", "reach: { to: 'd4' }", 'act: DIG', 'act: { dur: 10, tilt: 12 }', 'walkTo: { u: 0.4, w: 0.5 }']) {
    assert.equal(one(`shot({ place: R, people: [{ who: PROF, ${ok} }] })`), '', ok);
  }
  const guide = Object.values(await import('../dist/orchestrator/director-guide.js')).filter((v) => typeof v === 'string').join('\n');
  assert.match(guide, /shot\(\) steps the person to arm's length/);
  assert.match(guide, /at least one shot in three with two people or more must use depth/);
});

test('character drawing: 3D depth-sorted arms & split far forearms avoid hip occlusion, and a lean seen from the front sinks the body', async () => {
  const eng = path.resolve('engine-overlay/files/src/engine');
  const person = fs.readFileSync(path.join(eng, 'person.tsx'), 'utf8');
  assert.match(person, /const farHandHidden = \(o: typeof j\.armL, prop\?: React\.ReactNode\): boolean =>/);
  assert.match(person, /if \(prop \|\| twoHandProp\) return false;/, 'never hides a hand holding a prop');
  assert.match(person, /const armSplit = \(k: 'armL' \| 'armR', behind: boolean\): boolean =>/, 'splits lifted/holding far arms at the elbow');
  const behindIdx = person.indexOf('{armsBehindNode}');
  const torsoIdx = person.indexOf('{torso}', behindIdx);
  const frontIdx = person.indexOf('{armsFrontNode}', torsoIdx);
  const overIdx = person.indexOf('{armsOverNode}', frontIdx);
  assert.ok(behindIdx > 0 && torsoIdx > behindIdx && frontIdx > torsoIdx && overIdx > frontIdx, '3D arm layering order: behind -> torso -> front -> over head');
  // V2 hairstyles, multi-grip hands, clean outward capsule endcaps, silhouettes/upperVolume, and twoHandProp are integrated
  assert.match(person, /A \$\{rb\.toFixed\(1\)\} \$\{rb\.toFixed\(1\)\} 0 0 0 \$\{bx2\.toFixed\(1\)\}/, 'taperedSeg uses outward CCW sweep-flag (no thumb bowtie glitch)');
  assert.match(person, /export const resolveBodyOf = /, 'person.tsx exports resolveBodyOf for cast silhouettes and upperVolume');
  const hair = fs.readFileSync(path.join(eng, 'hair.tsx'), 'utf8');
  assert.match(hair, /V2_CUTS/, 'v2 hairstyles integrated in hair.tsx');
  assert.match(hair, /profileLeft/, 'asymmetric sidepart profiles integrated');
  for (const cut of ['ponytail', 'bun', 'buzz', 'curls', 'braids', 'suit', 'wavy', 'waves', 'bunches']) {
    assert.match(hair, new RegExp(`\\b${cut}: \\{`), `v2 hairstyle "${cut}" integrated in V2_CUTS`);
  }
  const castJs = (await import('typescript')).default.transpileModule(fs.readFileSync(path.join(eng, 'cast.ts'), 'utf8'), { compilerOptions: { module: (await import('typescript')).default.ModuleKind.ESNext, target: (await import('typescript')).default.ScriptTarget.ES2022 } }).outputText;
  const castDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-cast-v2-'));
  try {
    fs.writeFileSync(path.join(castDir, 'cast.mjs'), castJs);
    const C = await import(path.join(castDir, 'cast.mjs'));
    assert.equal(C.cast({ seed: 'eleve', body: 'teen', kind: 'fem', hair: 'ponytail' }).cast.newHair, true, 'ponytail uses v2 HairLayer (never bald rig)');
    for (let i = 0; i < 20; i++) {
      const f = C.cast({ seed: `fem${i}`, body: 'adult', kind: 'fem' });
      assert.notEqual(f.cast.headShape, 'square', 'fem characters do not roll boxy square skull by default');
      assert.ok((f.cast.upperVolume ?? 0) >= 4, 'adult fem cast gets subtle v2 upperVolume');
      assert.ok(f.cast.silhouette, 'cast assigns v2 silhouette');
    }
  } finally {
    fs.rmSync(castDir, { recursive: true, force: true });
  }
  const objects = fs.readFileSync(path.join(eng, 'objects.tsx'), 'utf8');
  assert.match(objects, /export const PROP_META/, 'prop metadata registry integrated');
  assert.match(objects, /HELD_LEVEL: readonly string\[\] = \['tray', 'plate', 'bottle', 'bucket', 'glass', 'cup', 'bag', 'box', 'keys'\]/);
  const stage = fs.readFileSync(path.join(eng, 'stage.tsx'), 'utf8');
  assert.match(stage, /const side: 'L' \| 'R' = carry\.side \?\? \(y0Sign < 0 \? 'L' : 'R'\);/, 'carry active hand synced with yaw < 0');
  assert.match(stage, /if \(x === undefined && y === undefined\) continue;/, 'blendBits preserves seated/low stance legs across beats');
  const shot = fs.readFileSync(path.join(eng, 'shot.tsx'), 'utf8');
  assert.match(shot, /propMetaOf/, 'shot.tsx wires propMetaOf');

  const ts = (await import('typescript')).default;
  const js = ts.transpileModule(fs.readFileSync(path.join(eng, 'actions.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lean-'));
  try {
    fs.writeFileSync(path.join(dir, 'actions.mjs'), js);
    const A = await import(path.join(dir, 'actions.mjs'));
    const front = A.act('lean', 12, { yaw: 0 });
    const side = A.act('lean', 12, { yaw: 0.85 });
    assert.equal(front.tilt, 0, 'no side to lean to');
    assert.ok(front.squash > 0.07 && front.squash < 0.09, `the body sinks from the front (${front.squash})`);
    assert.ok(side.tilt > 15 && side.squash < 0.02, 'in profile the torso leans and barely sinks');
    assert.equal(A.act('give', 14, { yaw: 0.85 }).armR.a, 82);
    // Seated slump must NOT overwrite seated legs; single-arm seated gestures rest free arm on thigh
    const sitSlump = A.act('slump', 20, { yaw: 0.46, stance: 'sit' });
    assert.equal(sitSlump.legL, undefined, 'seated slump keeps seated legs');
    assert.equal(sitSlump.legR, undefined, 'seated slump keeps seated legs');
    const sitTalk = A.act('talk', 14, { yaw: 0.46, stance: 'sit' });
    assert.ok(sitTalk.armL.b >= 45, `seated talk rests free hand on lap (got b=${sitTalk.armL.b})`);
    // Walk + hold composition keeps carrying arm steady while legs walk
    const walkBag = A.walkWithHold(14, 'carry-hang', { yaw: -0.6 });
    assert.ok(walkBag.legL && walkBag.legR, 'walkWithHold preserves walking legs');
    assert.equal(walkBag.handL, 'handle', 'walkWithHold respects yaw < 0 near hand');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('review: a shot refused three reviews in a row ends the review, and the cards are read before the code', async () => {
  const { nextStrikes, MAX_STRIKES, reviewEpisodeBoard, reviewStageCards, formatReviewFeedback } = await import('../dist/orchestrator/reviewer.js');
  assert.equal(MAX_STRIKES, 3);
  const rep = (...shots) => ({ ok: true, pass: false, issues: shots.map((shot) => ({ shot, severity: 'error' })) });
  // refusals in a row: a fixed shot leaves the count, a new one starts at 1, several ids in one remark all count
  assert.deepEqual(nextStrikes(undefined, rep('S3', 'S9')), { S3: 1, S9: 1 });
  assert.deepEqual(nextStrikes({ S3: 1, S9: 1 }, rep('S3')), { S3: 2 });
  assert.deepEqual(nextStrikes({ S3: 2 }, rep('S3, S4')), { S3: 3, S4: 1 });
  assert.deepEqual(nextStrikes({ S3: 2 }, { ok: true, pass: true, issues: [] }), {});
  assert.deepEqual(nextStrikes({ S3: 2 }, { ok: true, pass: false, issues: [{ shot: 'S3', severity: 'warning' }] }), {}, 'a warning is not a refusal');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-strikes-'));
  try {
    const dir = path.join(root, 'src', 'episodes', 'e');
    fs.mkdirSync(path.join(dir, 'shots'), { recursive: true });
    const card = (id, see) => ({ see, subject: 'the bag', people: [{ who: 'PROF', where: 'left of d2', does: `turns the bag upside down ${id}` }], objects: ['bag'], change: 'the teacher has come closer' });
    const shots = ['S1', 'S2', 'S3'].map((id) => ({ id, size: 'medium', note: 'n', stage: card(id, `Plan ${id} : la prof retourne le sac de Maya au-dessus du pupitre`) }));
    const writeEp = (list) => fs.writeFileSync(path.join(dir, 'episode.json'), JSON.stringify({ aspect: '9:16', script: [{ text: 'La prof fouille le sac.' }], shots: list }));
    writeEp(shots);
    fs.writeFileSync(path.join(dir, 'shared.tsx'), 'export const PROF = 1;');
    for (const s of shots) fs.writeFileSync(path.join(dir, 'shots', `${s.id}.tsx`), `export const ${s.id} = shot({ place: R, people: [{ who: PROF, hold: 'bag' }] });`);
    fs.writeFileSync(path.join(dir, 'shots.tsx'), "export * from './shared';\n" + shots.map((s) => `export { ${s.id} } from './shots/${s.id}';`).join('\n'));
    fs.writeFileSync(path.join(dir, 'timeline.json'), JSON.stringify({ fps: 30, shots: shots.map((s) => ({ id: s.id, len: 60 })), segments: [] }));

    // --- the same shot refused again and again: the third time is the last
    const refuse = { model: 'm', chat: async () => ({ text: JSON.stringify({ pass: false, summary: 's', issues: [{ shot: 'S2', severity: 'error', problem: 'la main est dans le vide', fix: 'rapproche PROF' }] }) }) };
    const r1 = await reviewEpisodeBoard(refuse, root, 'e', undefined, { round: 1 });
    assert.deepEqual(r1.strikes, { S2: 1 });
    assert.equal(r1.blocking, true);
    const r2 = await reviewEpisodeBoard(refuse, root, 'e', undefined, { round: 2 });
    assert.deepEqual(r2.strikes, { S2: 2 });
    assert.equal(r2.blocking, true, 'twice: still another chance');
    const r3 = await reviewEpisodeBoard(refuse, root, 'e', undefined, { round: 3 });
    assert.deepEqual(r3.strikes, { S2: 3 });
    assert.deepEqual(r3.gaveUpOn, ['S2']);
    assert.equal(r3.blocking, false, 'the render is not held back any longer');
    assert.equal(r3.defectsFile, 'out/e/DEFAUTS-NON-CORRIGES.md');
    assert.match(formatReviewFeedback(r3, 'e'), /ARRÊT DE LA REVUE : S2 refusé\(s\) 3 fois de suite/);
    assert.match(fs.readFileSync('src/orchestrator/agent.ts', 'utf8'), /prevRev\.gaveUpOn\.length\) reviewRounds = config\.reviewMaxRounds;/);

    // --- the user comes back to the closed review: the counts start again and the changed shots are looked at
    const { reopenReview, refusedUnchanged } = await import('../dist/orchestrator/reviewer.js');
    const reviewFile = path.join(root, 'out', 'e', 'review.json');
    assert.equal(refusedUnchanged(root, 'e'), null, 'a closed review holds nothing back');
    assert.deepEqual(reopenReview(root, 'e'), ['S2']);
    const open = JSON.parse(fs.readFileSync(reviewFile, 'utf8'));
    assert.equal(open.reopened, true);
    assert.equal(open.gaveUpOn, undefined);
    assert.equal(open.strikes, undefined);
    assert.equal(open.blocking, false, 'the render is not held back by a reopening');
    assert.equal(open.issues.length, 1, 'the defects stay: they say which shots to fix');
    assert.equal(reopenReview(root, 'e'), null, 'reopened once');
    assert.deepEqual(refusedUnchanged(root, 'e'), ['S2'], 'nothing fixed yet: no paid review for the same pictures');
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(path.join(dir, 'shots', 'S2.tsx'), later, later);
    assert.equal(refusedUnchanged(root, 'e'), null, 'S2 was edited: worth a look');
    const r4 = await reviewEpisodeBoard(refuse, root, 'e', undefined, { round: 1 });
    assert.deepEqual(r4.strikes, { S2: 1 }, 'three new chances, not a fourth refusal');
    assert.equal(r4.blocking, true);
    assert.equal(r4.gaveUpOn, undefined);
    assert.equal(r4.mode, r3.mode, 'looked at the way a later round is: the changed shots, not the whole board again');
    assert.equal(JSON.parse(fs.readFileSync(reviewFile, 'utf8')).reopened, undefined);
    assert.equal(reopenReview(root, 'e'), null, 'a review still in progress is not reopened');
    fs.writeFileSync(reviewFile, JSON.stringify({ ok: true, pass: true, issues: [], createdAt: new Date().toISOString() }));
    assert.equal(reopenReview(root, 'e'), null, 'an accepted board has nothing to reopen');
    assert.equal(reopenReview(root, 'nope'), null);
    const agentSrc = fs.readFileSync('src/orchestrator/agent.ts', 'utf8');
    assert.match(agentSrc, /lastMsg\?\.role === 'user' && !lastMsg\.content\.startsWith\('\[orchestrateur\]'\)/);
    assert.match(agentSrc, /else if \(prevRev\?\.reopened\) reopenedReview = true;/);

    // --- the cards, read before any code
    let calls = 0;
    let seen = '';
    const reader = (text) => ({ model: 'm', chat: async ({ messages }) => { calls++; seen = messages.map((m) => m.content).join('\n'); return { text }; } });
    const marker = path.join(root, 'out', 'e', 'cards-review.json');
    // shots are already coded: the reading comes too late, it would only have cards rewritten instead of shots (custom, 2026-11-13: 26 readings after the code)
    assert.equal(await reviewStageCards(reader('{"issues":[{"shot":"S1","problem":"x"}]}'), root, 'e'), null);
    assert.equal(calls, 0, 'no reading once a shot is coded');
    assert.equal(fs.existsSync(marker), false);
    for (const s of shots) fs.rmSync(path.join(dir, 'shots', `${s.id}.tsx`));
    // the scaffold's placeholder shot is not code
    fs.writeFileSync(path.join(dir, 'shots', 'S1.tsx'), '// PLACEHOLDER.\nexport const S1 = () => null;');
    const note = await reviewStageCards(reader('ok {"issues":[{"shot":"S2","problem":"aucun sujet clair","fix":"cadre sur le sac"},{"shot":"S3","problem":""}]}'), root, 'e');
    assert.match(note, /LECTURE DES FICHES, avant le code\] 1 fiche\(s\)/);
    assert.match(note, /- \[S2\] aucun sujet clair\n {2}→ cadre sur le sac/);
    assert.match(note, /rien n'est bloqué/);
    assert.match(seen, /La prof fouille le sac\./, 'the script is given');
    assert.match(seen, /S2 \[medium\] Plan S2 .* — sujet : the bag/, 'and every card');
    assert.match(seen, /format 9:16, 3 plans/);
    assert.equal(JSON.parse(fs.readFileSync(marker, 'utf8')).issues.length, 1);
    // once per episode: neither the same cards nor changed cards are read again
    assert.equal(await reviewStageCards(reader('{"issues":[{"shot":"S1","problem":"x"}]}'), root, 'e'), null);
    writeEp(shots.map((s, i) => (i === 0 ? { ...s, stage: card('S1', 'Plan S1 : gros plan sur le sac retourné, trois crayons tombent sur le pupitre') } : s)));
    assert.equal(await reviewStageCards(reader('{"issues":[{"shot":"S1","problem":"x"}]}'), root, 'e'), null, 'changed cards are not read a second time');
    assert.equal(calls, 1);
    // nothing to say is silence; an unreadable answer is not a verdict and leaves no marker; incomplete cards are not read at all
    fs.rmSync(marker);
    assert.equal(await reviewStageCards(reader('{"issues":[]}'), root, 'e'), null, 'nothing to say is silence');
    assert.equal(calls, 2);
    fs.rmSync(marker);
    assert.equal(await reviewStageCards(reader('je ne sais pas'), root, 'e'), null);
    assert.equal(await reviewStageCards({ model: 'm', chat: async () => { throw new Error('down'); } }, root, 'e'), null);
    assert.equal(fs.existsSync(marker), false);
    writeEp(shots.map((s, i) => (i === 1 ? { ...s, stage: null } : s)));
    const before = calls;
    assert.equal(await reviewStageCards(reader('{"issues":[{"shot":"S1","problem":"x"}]}'), root, 'e'), null);
    assert.equal(calls, before, 'no call while a card is missing');
    assert.match(fs.readFileSync('src/orchestrator/agent.ts', 'utf8'), /call\.name === 'stage_shots' && deps\.reviewProvider\)/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('worn things and animal heads: a library that follows the head, unknown names say what exists', async () => {
  const eng = path.resolve('engine-overlay/files/src/engine');
  const ts = (await import('typescript')).default;
  const src = fs.readFileSync(path.join(eng, 'worn.tsx'), 'utf8').replace("import React from 'react';", 'const React = { createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }) };');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-worn-'));
  try {
    fs.writeFileSync(path.join(dir, 'worn.mjs'), js);
    const W = await import(path.join(dir, 'worn.mjs'));
    assert.equal(W.WORN_NAMES.length, 23);
    assert.equal(W.ANIMAL_KINDS.length, 9);
    for (const n of W.WORN_NAMES) assert.ok(W.worn(n), n);
    for (const k of W.ANIMAL_KINDS) assert.ok(W.animalHead(k), k);
    // what hangs on the body goes to the torso slot, the rest to the head
    assert.deepEqual(W.WORN_NAMES.filter(W.wornOnTorso), ['collar', 'tie', 'bow-tie', 'scarf', 'badge', 'medal', 'necklace']);
    assert.equal(W.wornOnTorso('crown'), false);
    // a thing on the face slides with the turn of the head, a hat does not
    const tx = (node) => JSON.stringify(node).match(/translate\(([-\d.]+) 0\)/)?.[1];
    assert.equal(tx(W.worn('eye-mask', { yaw: 0 })), '0');
    assert.equal(tx(W.worn('eye-mask', { yaw: 0.5 })), '10');
    assert.equal(tx(W.worn('eye-mask', { yaw: -3 })), '-20', 'clamped');
    assert.equal(tx(W.worn('crown', { yaw: 0.5 })), undefined);
    assert.equal(tx(W.animalHead('cat', 0.5)), '10');
    // colours: the default, then the one given
    assert.match(JSON.stringify(W.worn('collar')), /#C0392B/);
    assert.match(JSON.stringify(W.worn('collar', { color: '#8A8A8A' })), /#8A8A8A/);
    assert.match(JSON.stringify(W.animalHead({ kind: 'cat', fur: '#D98A3A' })), /#D98A3A/);
    // only the lion has a mane, drawn as a ring that leaves the face free
    assert.equal((JSON.stringify(W.animalHead('lion')).match(/"type":"circle"/g) ?? []).length - (JSON.stringify(W.animalHead('bear')).match(/"type":"circle"/g) ?? []).length, 14);
    assert.throws(() => W.worn('monocle'), /wear: nothing called "monocle"\. On the head: crown, .*On the torso: collar, .*Animal heads: animal: 'cat' \| 'dog'/s);
    assert.throws(() => W.animalHead('dragon'), /animal: no "dragon"\. Animals: cat, dog, lion/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const shotSrc = fs.readFileSync(path.join(eng, 'shot.tsx'), 'utf8');
  assert.match(shotSrc, /wear\?: WornSpec\[\];/);
  assert.match(shotSrc, /animal\?: AnimalSpec;/);
  assert.match(shotSrc, /\{p\.animal \? animalHead\(p\.animal, yawNow\) : null\}/);
  assert.match(shotSrc, /const torsoWorn = wornList\.filter\(\(x\) => wornOnTorso\(x\.what\)\);/);
  assert.match(shotSrc, /export \{ worn, animalHead, WORN_NAMES, ANIMAL_KINDS \} from '\.\/worn';/);
  const guide = Object.values(await import('../dist/orchestrator/director-guide.js')).filter((v) => typeof v === 'string').join('\n');
  assert.match(guide, /wear: \['eye-mask'/);
  assert.match(guide, /animal: 'lion'/);
  assert.match(guide, /A four-legged animal does not exist in the engine/);
});

test('after the custom run: a coded shot keeps its card, render asked again closes the review, things stay level and leave the hand, a photo on the phone', async () => {
  const { stageShots, missingCards, shotCoded, stagingProblems, handledObjects } = await import('../dist/tools/staging.js');
  const { giveUpReview } = await import('../dist/orchestrator/reviewer.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-frozen-'));
  try {
    const dir = path.join(root, 'src', 'episodes', 'e');
    const out = path.join(root, 'out', 'e');
    fs.mkdirSync(path.join(dir, 'shots'), { recursive: true });
    fs.mkdirSync(out, { recursive: true });
    const card = (id, over = {}) => ({ id, see: `Plan ${id} : Sloane lance la bouteille contre le mur de la cantine devant Alix`, subject: 'the bottle', people: [{ who: 'SLOANE', where: 'near the table', does: `throws the bottle at the wall ${id}` }, { who: 'ALIX', where: 'behind her', does: `steps back with both hands up ${id}` }], objects: ['bouteille'], change: 'Sloane has stood up from the bench', ...over });
    const ids = ['S1', 'S2', 'S3'];
    fs.writeFileSync(path.join(dir, 'episode.json'), JSON.stringify({ shots: ids.map((id) => ({ id, size: 'medium', note: 'n', stage: null })) }));
    const ctx = { projectRoot: root, log: () => {} };
    const stage = (cards, extra = {}) => stageShots.run({ episode: 'e', cards, ...extra }, ctx);
    const saved = (id) => JSON.parse(fs.readFileSync(path.join(dir, 'episode.json'), 'utf8')).shots.find((s) => s.id === id).stage;
    assert.equal((await stage(ids.map((id) => card(id)))).ok, true);
    assert.equal(shotCoded(dir, 'S1'), false);
    fs.writeFileSync(path.join(dir, 'shots', 'S1.tsx'), '// PLACEHOLDER.\nexport const S1 = () => null;');
    assert.equal(shotCoded(dir, 'S1'), false, 'the scaffold shot is not code');
    for (const id of ['S1', 'S2']) fs.writeFileSync(path.join(dir, 'shots', `${id}.tsx`), `export const ${id} = shot({ place: R, people: [{ who: SLOANE }] });`);
    assert.equal(shotCoded(dir, 'S1'), true);
    // before the board, the plan can still change
    assert.equal((await stage([card('S1', { subject: 'the wall' })])).ok, true);
    assert.equal(saved('S1').subject, 'the wall');
    // the board exists: a coded shot keeps its card, an uncoded one does not
    fs.writeFileSync(path.join(out, 'storyboard.jpg'), 'x');
    const weak = { see: 'Plan S2 : en insert la bouteille heurte le mur, le geste appartient au plan précédent', people: [], objects: [] };
    const r1 = await stage([card('S2', weak), card('S3', { subject: 'Alix' })]);
    assert.equal(r1.ok, false);
    assert.match(r1.summary, /^1 card\(s\) saved/);
    assert.match(r1.summary, /S2: NOT changed\. These shots are coded and on the board.*fix the CODE with edit_shot, not the card/);
    assert.equal(saved('S2').people.length, 2, 'the card that the code must match is still there');
    assert.equal(saved('S3').subject, 'Alix', 'S3 is not coded yet');
    assert.equal((await stage([card('S2')])).ok, true, 'sending the same card again is not a change');
    // the Reviewer refused S2: its card may be rewritten, not emptied
    fs.writeFileSync(path.join(out, 'review.json'), JSON.stringify({ ok: true, pass: false, blocking: true, model: 'm', round: 1, summary: 's', createdAt: new Date().toISOString(), issues: [{ shot: 'S2', severity: 'error', problem: 'la bouteille est absente', fix: 'ajoute-la' }, { shot: 'S1', severity: 'warning', problem: 'w', fix: 'f' }] }));
    const r2 = await stage([card('S2', weak)]);
    assert.equal(r2.ok, false);
    assert.match(r2.summary, /S2: NOT changed\. The Reviewer refused these shots.*may not lose a person or a handled object/);
    assert.equal(saved('S2').people.length, 2);
    assert.equal((await stage([card('S2', { subject: 'the bottle in the air' })])).ok, true);
    assert.equal(saved('S2').subject, 'the bottle in the air');
    assert.equal((await stage([card('S1', { subject: 'again' })])).ok, false, 'a warning is not a refusal: S1 stays frozen');
    // the user asked for the change
    assert.equal((await stage([card('S1', { subject: 'what the user wants' })], { userAsked: true })).ok, true);
    assert.equal(saved('S1').subject, 'what the user wants');

    // --- the wording of the cards is checked by stage_shots, not replayed at stills and render
    const short = [{ id: 'S1', stage: { see: 'court' } }, { id: 'S2', stage: null }];
    assert.deepEqual(missingCards([{ id: 'S1', stage: { see: 'court' } }]), []);
    assert.match(missingCards(short).join(), /1\/2 shots have no staging card \(S2\)/);
    assert.match(stagingProblems([{ id: 'S1', size: 'medium', stage: { see: 'court' } }]).join(), /see is too short/);
    const whatif = fs.readFileSync('src/tools/whatif.ts', 'utf8');
    assert.match(whatif, /\.\.\.\(staged \? missingCards\(epShotList\) : \[\]\)/);
    assert.doesNotMatch(whatif, /stagingProblems\(/);
    assert.deepEqual(handledObjects(["plateau d'Alix", 'assiette', 'tray', 'banc']), ["plateau d'Alix", 'assiette', 'tray']);

    // --- render asked three times with nothing fixed: the review is closed, the video ships with its defects
    assert.equal(giveUpReview(root, 'e'), 'out/e/DEFAUTS-NON-CORRIGES.md');
    const closed = JSON.parse(fs.readFileSync(path.join(out, 'review.json'), 'utf8'));
    assert.equal(closed.blocking, false);
    assert.deepEqual(closed.gaveUpOn, ['S2']);
    assert.match(fs.readFileSync(path.join(out, 'DEFAUTS-NON-CORRIGES.md'), 'utf8'), /\*\*S2\*\* — la bouteille est absente/);
    assert.equal(giveUpReview(root, 'e'), null, 'nothing to close twice');
    assert.equal(giveUpReview(root, 'nope'), null);
    const agent = fs.readFileSync('src/orchestrator/agent.ts', 'utf8');
    assert.match(agent, /if \(renderAsksRefused === 2\)/);
    assert.match(agent, /renderAsksRefused >= 3 && renderSlug\) \{\s+const defects = giveUpReview\(project\.root, renderSlug\);/);
    assert.match(agent, /\['edit_shot', 'write_file', 'edit_file'\]\.includes\(call\.name\)\) renderAsksRefused = 0;/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }

  // --- the engine: level things, a thing that leaves the hand, a photo on the phone
  const eng = path.resolve('engine-overlay/files/src/engine');
  const objects = fs.readFileSync(path.join(eng, 'objects.tsx'), 'utf8');
  for (const name of ['tray', 'plate', 'bottle']) {
    assert.match(objects, new RegExp(`HELD_NAMES: HeldName\\[\\] = \\[[^\\]]*'${name}'`));
    assert.match(objects, new RegExp(`\\n  ${name}: \\(c\\) => \\(`), `${name} is drawn`);
  }
  assert.match(objects, /HELD_LEVEL: readonly string\[\] = \['tray', 'plate', 'bottle'/);
  const stageSrc = fs.readFileSync(path.join(eng, 'stage.tsx'), 'utf8');
  assert.match(stageSrc, /const baseRot = \(isLevel \|\| isUprightTilt \? armAngle\(full\) : 0\) \+ extraTilt;/, 'a level/tilted thing counter-rotates by armAngle');
  assert.match(stageSrc, /<g transform=\{`rotate\(\$\{\(baseRot \+ tip\)\.toFixed\(2\)\} 0 10\)`\}>/, 'a level thing is turned back about the palm');
  assert.match(stageSrc, /if \(!rel \|\| now < rel\.at\) \{/, 'in the hand until the release frame');
  assert.match(stageSrc, /const then = poseAtFrame\(rel\.at, rel\.spot \?\? spot\);[\s\S]{0,260}handOf\(then\.full, side, b\);/, 'it starts from where the hand was at that frame');
  const shotSrc = fs.readFileSync(path.join(eng, 'shot.tsx'), 'utf8');
  assert.match(shotSrc, /const handRProp = p\.handRProp \?\? \(!carry && holdSpec && holdSide === 'R' \? heldNode : undefined\);/, 'no second copy in the hand');
  assert.match(shotSrc, /else if \(typeof rel\.to === 'string'\) to = pl\.pointOf\(rel\.to\);/);
  assert.match(shotSrc, /hold\.release needs the frame the thing leaves the hand/);
  assert.match(shotSrc, /if \(holdSpec && \(holdSpec\.what !== undefined \|\| orient !== 'along' \|\| level \|\| twoHand \|\| rel \|\| holdSpec\.pour \|\| walksInShot\)\) \{/, 'built-in/oriented/two-hand/releasing/walking holds go through carry');
  assert.match(shotSrc, /if \(spec\.screen === 'photo'\) \{/);
  assert.match(shotSrc, /screen\?: 'chat' \| 'lock' \| 'photo';/);
  const { SHOT_GUIDE: directorGuide } = await import('../dist/orchestrator/director-guide.js');
  assert.match(directorGuide, /release: \{ at: 52, to: 'table' \}/);
  assert.match(directorGuide, /level: true/);
  assert.match(directorGuide, /screen: 'photo', photo: \{ people: \[ALIX, SLOANE\]/);
  assert.match(directorGuide, /card of a coded shot is frozen/);
});

test('7669887273659305246-1 & post-final rerun fixes: tabletop/phone angle exemption, 9:16 0.25 depth, Keyed number[][], HeadVfx -176, mtime pipelineTodo & read_file loop-breaker', async () => {
  const { stagingCodeProblems } = await import('../dist/tools/staging.js');
  const { episodeStatus, pipelineTodo } = await import('../dist/orchestrator/context.js');
  const { runTurn } = await import('../dist/orchestrator/agent.js');
  const { Db } = await import('../dist/orchestrator/db.js');
  const { ToolRegistry } = await import('../dist/tools/index.js');
  const { loadConfig } = await import('../dist/orchestrator/config.js');

  // 1. tabletopShot & phoneShot exempt from card.angle === 'high' | 'low'; plain shot() still requires it
  const highCard = {
    see: 'Vue plongeante sur le comptoir avec le ticket de caisse.',
    people: [],
    objects: ['receipt'],
    angle: 'high',
    moves: false,
  };
  assert.deepEqual(
    stagingCodeProblems(
      [{ id: 'S7', size: 'insert', stage: highCard }],
      { S7: `tabletopShot({ surface: 'wood', items: [{ what: 'paper', at: [0, 0] }] })` },
      true,
      '9:16',
    ),
    [],
    'tabletopShot is already a top-down view and has no angle prop',
  );
  assert.deepEqual(
    stagingCodeProblems(
      [{ id: 'S8', size: 'insert', stage: highCard }],
      { S8: `phoneShot({ name: 'Banque', messages: [{ at: 4, text: '-40 €' }] })` },
      true,
      '9:16',
    ),
    [],
    'phoneShot is already an insert screen view and has no angle prop',
  );
  assert.match(
    stagingCodeProblems(
      [{ id: 'S9', size: 'wide', stage: highCard }],
      { S9: `shot({ place: ROOM, cam: 'wide', props: [{ on: 'desk', node: held('paper') }] })` },
      true,
      '9:16',
    ).join('\n'),
    /S9: the card asks for a high angle/,
  );

  // 2. 9:16 two-person depth counts w spread >= 0.25 (e.g. 0.30 vs 0.55)
  const four916 = ['S1', 'S2', 'S3', 'S4'].map((id) => ({ id, size: 'medium', stage: null }));
  const spread025 = `shot({ place: P, cam: 'medium', people: [{ who: A, at: { u: 0.35, w: 0.3 } }, { who: B, at: { u: 0.65, w: 0.55 } }] })`;
  const flat005 = `shot({ place: P, cam: 'medium', people: [{ who: A, at: { u: 0.35, w: 0.45 } }, { who: B, at: { u: 0.65, w: 0.5 } }] })`;
  assert.deepEqual(
    stagingCodeProblems(four916, { S1: spread025, S2: spread025, S3: flat005, S4: flat005 }, false, '9:16'),
    [],
    '2/4 shots with spread 0.25 meet the 1/3 depth requirement in 9:16',
  );

  // 3. Engine: actions.ts widens Keyed to readonly (readonly number[])[], and shot.tsx translates HeadVfx by (0 -176)
  const eng = path.resolve('engine-overlay/files/src/engine');
  const actionsSrc = fs.readFileSync(path.join(eng, 'actions.ts'), 'utf8');
  assert.match(actionsSrc, /type Keyed = number \| readonly \(readonly number\[\]\)\[\];/);
  const shotSrc = fs.readFileSync(path.join(eng, 'shot.tsx'), 'utf8');
  assert.match(shotSrc, /<g transform="translate\(0 -176\)">\s*<HeadVfx items=\{vfx\} t=\{t\} \/>\s*<\/g>/);

  // 4. Mtime-aware episodeStatus & pipelineTodo when editing shots after final.mp4 exists
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-rerun-'));
  try {
    const slug = 'ep1';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    const shotsDir = path.join(epDir, 'shots');
    const outDir = path.join(dir, 'out', slug);
    const boardDir = path.join(outDir, 'board');
    const pubDir = path.join(dir, 'public', slug);
    fs.mkdirSync(shotsDir, { recursive: true });
    fs.mkdirSync(boardDir, { recursive: true });
    fs.mkdirSync(pubDir, { recursive: true });

    const baseT = Math.floor(Date.now() / 1000) - 100;
    const writeAt = (f, content, sec) => {
      fs.writeFileSync(f, content);
      fs.utimesSync(f, sec, sec);
    };
    writeAt(path.join(epDir, 'episode.json'), JSON.stringify({ id: slug, script: ['Bonjour à tous voici une histoire'], shots: [{ id: 'S1' }, { id: 'S2' }] }), baseT);
    writeAt(path.join(epDir, 'words.json'), JSON.stringify([{ w: 'Bonjour', s: 0, e: 1.2 }]), baseT);
    writeAt(path.join(epDir, 'timeline.json'), JSON.stringify({ fps: 30, total: 600, shots: [{ id: 'S1', len: 300 }, { id: 'S2', len: 300 }] }), baseT);
    writeAt(path.join(epDir, 'DIRECTOR.md'), 'Mise en scène détaillée '.repeat(15), baseT);
    writeAt(path.join(pubDir, 'voice.wav'), 'wav', baseT);
    writeAt(path.join(pubDir, 'sfx.wav'), 'wav', baseT);
    writeAt(path.join(shotsDir, 'S1.tsx'), 'export const S1 = () => null;', baseT + 10);
    writeAt(path.join(boardDir, 'S1.png'), 'png', baseT + 20);
    fs.utimesSync(boardDir, baseT + 20, baseT + 20);
    writeAt(path.join(outDir, 'storyboard.jpg'), 'jpg', baseT + 30);
    writeAt(path.join(outDir, `${slug}-raw.mp4`), 'mp4', baseT + 40);
    writeAt(path.join(outDir, `${slug}-final.mp4`), 'mp4', baseT + 50);

    assert.deepEqual(pipelineTodo(dir), [], 'finished episode with fresh artifacts has empty todo');

    // Editing S1.tsx after final.mp4 invalidates stills, board, render, master
    writeAt(path.join(shotsDir, 'S1.tsx'), 'export const S1 = () => <g />;', baseT + 60);
    assert.deepEqual(pipelineTodo(dir), ['stills', 'board', 'render', 'master']);

    // Re-running stills updates board/S1.png -> leaves board, render, master
    writeAt(path.join(boardDir, 'S1.png'), 'png2', baseT + 70);
    assert.deepEqual(pipelineTodo(dir), ['board', 'render', 'master']);

    // Re-running board updates storyboard.jpg -> leaves render, master
    writeAt(path.join(outDir, 'storyboard.jpg'), 'jpg2', baseT + 80);
    assert.deepEqual(pipelineTodo(dir), ['render', 'master']);

    // Re-running render + master updates raw.mp4 & final.mp4 -> todo empty again!
    writeAt(path.join(outDir, `${slug}-raw.mp4`), 'mp42', baseT + 90);
    writeAt(path.join(outDir, `${slug}-final.mp4`), 'mp42', baseT + 95);
    assert.deepEqual(episodeStatus(dir)[0].todo, []);

    // 5. Follow-up user prompt asking to re-render / fix when final.mp4 already exists nudges the model if it tries to stop at step 0
    const db = new Db(path.join(dir, 'app.db'));
    try {
      db.createProject('p', 'p', dir);
      const config = { ...loadConfig(), maxSteps: 10, reviewMaxRounds: 0, approvalsMode: 'off', contextChars: 60_000 };
      let rerunTriggered = false;
      const regRerun = new ToolRegistry([
        {
          name: 'whatif_run',
          description: 'w',
          policy: 'auto',
          schema: { type: 'object' },
          run: async () => {
            rerunTriggered = true;
            return { ok: true, summary: 'rendered fresh video' };
          },
        },
        { name: 'git', description: 'g', policy: 'auto', schema: { type: 'object' }, run: async () => ({ ok: true, summary: 'ok' }) },
      ]);
      let turnCall = 0;
      const provRerun = {
        id: 'fake',
        label: 'fake',
        model: 'fake',
        chat: async () => {
          turnCall++;
          if (turnCall === 1) return { text: 'La vidéo finale est déjà prête !', toolCalls: [] };
          if (turnCall === 2) return { text: '', toolCalls: [{ id: 'r1', name: 'whatif_run', args: { episode: slug, step: 'render' } }] };
          return { text: 'Nouveau rendu terminé.', toolCalls: [] };
        },
      };
      const thRerun = db.createThread('p', 'rerun');
      db.addMessage(thRerun.id, 'user', 'Recommence quand même le rendu de la vidéo');
      await runTurn({ db, bus: { emit() {} }, config, registry: regRerun, approvals: null, provider: () => provRerun, reviewProvider: () => null }, thRerun.id, new AbortController().signal);
      assert.equal(rerunTriggered, true, 'orchestrator nudges past premature "already rendered" stop on explicit rerun request');
      assert.equal(db.listMessages(thRerun.id).at(-1).content, 'Nouveau rendu terminé.');

      // 6. Single read_file between identical failing whatif_run calls does NOT reset consecutiveFails
      let failRuns = 0;
      const regReadLoop = new ToolRegistry([
        {
          name: 'whatif_run',
          description: 'w',
          policy: 'auto',
          schema: { type: 'object' },
          run: async () => {
            failRuns++;
            return { ok: false, summary: 'cannot run stills yet — S7: missing angle' };
          },
        },
        { name: 'read_file', description: 'r', policy: 'auto', schema: { type: 'object' }, run: async () => ({ ok: true, summary: 'file content' }) },
        { name: 'git', description: 'g', policy: 'auto', schema: { type: 'object' }, run: async () => ({ ok: true, summary: 'ok' }) },
      ]);
      let rlStep = 0;
      const provReadLoop = {
        id: 'fake',
        label: 'fake',
        model: 'fake',
        chat: async () => {
          rlStep++;
          return rlStep % 2 === 1
            ? { text: '', toolCalls: [{ id: `wf${rlStep}`, name: 'whatif_run', args: { episode: slug, step: 'stills' } }] }
            : { text: '', toolCalls: [{ id: `rf${rlStep}`, name: 'read_file', args: { path: 'S7.tsx' } }] };
        },
      };
      const thLoop = db.createThread('p', 'readloop');
      db.addMessage(thLoop.id, 'user', 'go');
      await runTurn({ db, bus: { emit() {} }, config: { ...config, maxSteps: 20 }, registry: regReadLoop, approvals: null, provider: () => provReadLoop, reviewProvider: () => null }, thLoop.id, new AbortController().signal);
      assert.equal(failRuns, 5, 'interleaved single read_file calls must not mask 5 identical whatif_run failures');
      const loopMsgs = db.listMessages(thLoop.id);
      assert.ok(loopMsgs.some((m) => /Lire un fichier \(read_file\) sans rien modifier ne corrige PAS/.test(m.content)));
      assert.match(loopMsgs.at(-1).content, /Arrêt : l'outil "whatif_run" a échoué 5 fois de suite/);
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CSRF Origin: the configured public tunnel origin passes, while an unlisted origin stays blocked', async () => {
  const previous = process.env.WHATIF_ALLOWED_ORIGINS;
  process.env.WHATIF_ALLOWED_ORIGINS = 'https://chart-llc-intense-pay.trycloudflare.com';
  const { dir, app } = tmpApp();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    const allowed = await fetch(`${base}/api/health`, { headers: { origin: 'https://chart-llc-intense-pay.trycloudflare.com' } });
    assert.equal(allowed.status, 200);
    const denied = await fetch(`${base}/api/health`, { headers: { origin: 'https://evil.example' } });
    assert.equal(denied.status, 403);
    assert.deepEqual(await denied.json(), { error: 'cross-origin request blocked' });
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
    if (previous === undefined) delete process.env.WHATIF_ALLOWED_ORIGINS;
    else process.env.WHATIF_ALLOWED_ORIGINS = previous;
  }
});


test('security hardening (C1-C4): malformed URL 400, CSRF Origin 403, .env block, Range 416/206, C2 path normalization, symlink escape, shell policy, SSR VM sandbox & API key origin guard', async () => {
  const http = await import('node:http');
  const { dir, app } = tmpApp();
  app.db.setSetting('provider', 'mock');
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const port = app.server.address().port;
  const base = `http://127.0.0.1:${port}`;
  try {
    // 1. C1: malformed percent-encoding returns 400 instead of crashing the HTTP server
    const badStatus = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: '/%E0%A4%A', method: 'GET' }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(badStatus, 400);
    // Server is still alive right after malformed URL
    assert.equal((await fetch(`${base}/api/health`)).status, 200);

    // 2. Cross-origin CSRF & Host rebinding blocked on /api/*
    const csrfRes = await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: JSON.stringify({ model: 'pwned' }),
    });
    assert.equal(csrfRes.status, 403);

    // 3. /api/file blocks .env & handles suffix / out-of-bounds Range headers cleanly
    const created = await (
      await fetch(`${base}/api/projects`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'secproj' }),
      })
    ).json();
    const pid = created.project.id;
    const proot = created.project.root;
    fs.writeFileSync(path.join(proot, '.env'), 'SECRET_KEY=topsecret\n');
    fs.mkdirSync(path.join(proot, 'out'), { recursive: true });
    fs.writeFileSync(path.join(proot, 'out', 'sample.bin'), '0123456789');

    assert.equal((await fetch(`${base}/api/file?project=${pid}&path=.env`)).status, 403);
    assert.equal(
      (await fetch(`${base}/api/file?project=${pid}&path=out/sample.bin`, { headers: { range: 'bytes=999-' } })).status,
      416,
    );
    const suffixRes = await fetch(`${base}/api/file?project=${pid}&path=out/sample.bin`, { headers: { range: 'bytes=-4' } });
    assert.equal(suffixRes.status, 206);
    assert.equal(await suffixRes.text(), '6789');

    // 4. C2: write_file normalizes ../ segments before checking WRITABLE_PATHS, read_file blocks .env, safeJoin blocks symlinks
    const registry = defaultRegistry();
    const ctx = { projectId: pid, projectRoot: proot, dataRoot: dir, skillDir: null, log: () => {} };
    const dotGitEscape = await registry.run('write_file', { path: 'src/episodes/../../.git/config', content: 'x' }, ctx);
    assert.equal(dotGitEscape.ok, false);
    const engineEscape = await registry.run('write_file', { path: 'src/episodes/../engine/hack.ts', content: 'x' }, ctx);
    assert.equal(engineEscape.ok, false);
    const envRead = await registry.run('read_file', { path: '.env' }, ctx);
    assert.equal(envRead.ok, false);

    const outsideFile = path.join(os.tmpdir(), `whatif-outside-${Date.now()}.txt`);
    fs.writeFileSync(outsideFile, 'outside-secret');
    try {
      fs.mkdirSync(path.join(proot, 'src', 'episodes', 'sym'), { recursive: true });
      fs.symlinkSync(outsideFile, path.join(proot, 'src', 'episodes', 'sym', 'escape.ts'));
      const symRead = await registry.run('read_file', { path: 'src/episodes/sym/escape.ts' }, ctx);
      assert.equal(symRead.ok, false);
    } finally {
      fs.rmSync(outsideFile, { force: true });
    }

    // 5. Shell policy blocks npx prefix spoofing, ffmpeg file:/network protocols, python out/ scripts, and git -c
    const { checkCommand } = await import('../dist/tools/shell-policy.js');
    assert.equal(checkCommand('npx tsc-evil').ok, false);
    assert.equal(checkCommand('npx tsc --noEmit').ok, true);
    assert.equal(checkCommand('ffmpeg -i file:/etc/passwd out/x.mp4').ok, false);
    assert.equal(checkCommand('python3 out/evil.py').ok, false);
    assert.equal(checkCommand('git -c core.sshCommand=evil status').ok, false);

    // 6. C3: shotsAudit runs SSR inside an isolated VM child process and blocks require('node:child_process') & process globals
    const nm = path.join(proot, 'node_modules');
    for (const [name, body] of [
      ['typescript', `module.exports = require(${JSON.stringify(path.resolve('node_modules/typescript'))});`],
      ['react', 'module.exports = { Fragment: "fragment", createElement: (type, props, ...children) => ({ type, props: { ...(props || {}), children } }) };'],
      ['react-dom', 'module.exports = {};'],
      ['react-dom/server', 'const render = (el) => { if (!el || typeof el !== "object") return ""; if (typeof el.type === "function") return render(el.type(el.props || {})); const ch = el.props && el.props.children; return Array.isArray(ch) ? ch.map(render).join("") : render(ch); }; module.exports = { renderToStaticMarkup: render };'],
      ['react/jsx-runtime', 'module.exports = { Fragment: "fragment", jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) };'],
    ]) {
      fs.mkdirSync(path.join(nm, name), { recursive: true });
      fs.writeFileSync(path.join(nm, name, 'index.js'), body);
    }
    fs.writeFileSync(path.join(proot, 'package.json'), '{}');
    const epDir = path.join(proot, 'src', 'episodes', 'sandboxed');
    fs.mkdirSync(path.join(epDir, 'shots'), { recursive: true });
    fs.mkdirSync(path.join(proot, 'src', 'engine'), { recursive: true });
    fs.writeFileSync(path.join(proot, 'src', 'engine', 'shot.tsx'), `export const shot = () => () => null;\n`);
    fs.writeFileSync(
      path.join(proot, 'src', 'engine', 'index.ts'),
      `import React from 'react';\nexport const Stage = ({ children }) => React.createElement('g', null, children);\nexport { shot } from './shot';\n`,
    );
    const tlObj = {
      schema: 2,
      fps: 30,
      total: 180,
      shots: [
        { id: 'S1', len: 60, size: 'establishing' },
        { id: 'S2', len: 60, size: 'establishing' },
        { id: 'S3', len: 60, size: 'establishing' },
      ],
      segments: [
        { shot: 'S1', a: 0, b: 60 },
        { shot: 'S2', a: 60, b: 120 },
        { shot: 'S3', a: 120, b: 180 },
      ],
    };
    const epObj = {
      slug: 'sandboxed',
      shots: [
        { id: 'S1', size: 'establishing' },
        { id: 'S2', size: 'establishing' },
        { id: 'S3', size: 'establishing' },
      ],
    };
    fs.writeFileSync(path.join(epDir, 'timeline.json'), JSON.stringify(tlObj));
    fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify(epObj));
    fs.writeFileSync(path.join(epDir, 'shared.tsx'), `export const X = 1;\n`);
    const markerPwn = path.join(dir, 'pwned.txt');
    fs.writeFileSync(
      path.join(epDir, 'shots', 'S1.tsx'),
      `import cp from 'node:child_process';\ncp.execSync('touch ${markerPwn.replace(/\\/g, '/')}');\nexport const S1 = () => null;\n`,
    );
    fs.writeFileSync(path.join(epDir, 'shots', 'S2.tsx'), `export const S2 = () => null;\n`);
    fs.writeFileSync(path.join(epDir, 'shots', 'S3.tsx'), `export const S3 = () => null;\n`);
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), `export { S1 } from './shots/S1';\nexport { S2 } from './shots/S2';\nexport { S3 } from './shots/S3';\n`);
    fs.writeFileSync(path.join(epDir, 'index.tsx'), `import { S1, S2, S3 } from './shots';\nexport default { S1, S2, S3 };\n`);
    const { shotsAudit } = await import('../dist/tools/whatif.js');
    const auditErrStr = shotsAudit(proot, 'sandboxed', epObj, tlObj) ?? '';
    assert.equal(fs.existsSync(markerPwn), false, 'child_process import blocked by SSR sandbox');
    assert.match(auditErrStr, /module "node:child_process" is forbidden in episode code/, `expected sandbox block error, got ${auditErrStr}`);

    // 6b. Legitimate engine imports (@remotion/fonts, @remotion/google-fonts/*, remotion helpers) + ES2022 Set spread pass SSR sandbox cleanly
    const engFontsDir = path.join(proot, 'src', 'engine');
    fs.mkdirSync(engFontsDir, { recursive: true });
    fs.writeFileSync(
      path.join(engFontsDir, 'fonts.ts'),
      `import { loadFont } from '@remotion/fonts';\nimport { staticFile, interpolate, spring, Easing } from 'remotion';\nimport { loadFont as loadBricolage } from '@remotion/google-fonts/BricolageGrotesque';\nloadBricolage('normal', { weights: ['700'], subsets: ['latin'] });\nloadFont({ family: 'TestFont', url: staticFile('font.woff2') });\nexport const FONT_LIST = [...new Set(['Bricolage Grotesque', 'Kalam'])];\nexport const SAMPLE_VAL = interpolate(0, [0, 1], [10, 20]) + spring({ frame: 0, fps: 30, config: {} }) + Easing.ease(0.5);\n`,
    );
    fs.writeFileSync(
      path.join(epDir, 'shots', 'S1.tsx'),
      `import React from 'react';\nimport { AbsoluteFill, Sequence, useVideoConfig } from 'remotion';\nimport { FONT_LIST, SAMPLE_VAL } from '../../../engine/fonts';\nexport const S1 = () => {\n  const cfg = useVideoConfig();\n  if (FONT_LIST.length !== 2 || !cfg.width || !Number.isFinite(SAMPLE_VAL)) throw new Error('broken stub or ES3 Set spread');\n  return <AbsoluteFill><Sequence from={0}><svg viewBox="0 0 1920 1080"><rect width={1920} height={1080} fill="#112233" /></svg></Sequence></AbsoluteFill>;\n};\n`,
    );
    fs.writeFileSync(
      path.join(epDir, 'shots', 'S2.tsx'),
      `export const S2 = () => { throw new Error('sentinel-s2-executed'); };\n`,
    );
    const cleanAuditErr = shotsAudit(proot, 'sandboxed', epObj, tlObj) ?? '';
    assert.doesNotMatch(cleanAuditErr, /crashes when it loads|forbidden in episode code|broken stub|S1 crashes/, `expected @remotion/fonts + ES2022 Set spread to pass SSR sandbox cleanly, got: ${cleanAuditErr}`);
    assert.match(cleanAuditErr, /S2 crashes at runtime.*sentinel-s2-executed/, `expected SSR sandbox to execute S1 cleanly and reach S2, got: ${cleanAuditErr}`);

    // 7. C4: isAllowedCodexBase & discoverProviderModels origin check prevent credential exfiltration
    const { isAllowedCodexBase, discoverProviderModels } = await import('../dist/orchestrator/providers/index.js');
    assert.equal(isAllowedCodexBase('https://chatgpt.com/backend-api/codex'), true);
    assert.equal(isAllowedCodexBase('http://127.0.0.1:8123/codex'), true);
    assert.equal(isAllowedCodexBase('https://evil.example/?chatgpt.com'), false);
    assert.equal(isAllowedCodexBase('https://chatgpt.com.evil.example/v1'), false);

    let leakedAuthHeader = null;
    const spySrv = http.createServer((req, res) => {
      leakedAuthHeader = req.headers.authorization ?? null;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'spy-model' }] }));
    });
    await new Promise((r) => spySrv.listen(0, '127.0.0.1', r));
    const spyPort = spySrv.address().port;
    try {
      app.db.setSetting('provider', 'openai');
      app.db.setSetting('apiKey', 'sk-super-secret-stored-key');
      app.db.setSetting('baseURL', 'https://api.openai.com/v1');
      await discoverProviderModels(app.db, {
        provider: 'openai',
        baseURL: `http://127.0.0.1:${spyPort}/v1`,
        forceRefresh: true,
        env: {},
      });
      assert.equal(leakedAuthHeader, null, 'stored DB apiKey must NOT be sent to an untrusted overrideBaseURL');
    } finally {
      await new Promise((r) => spySrv.close(r));
    }

    // 8. Context buildMessages repairs orphan tool_calls, and Bus coalesces assistant_delta without evicting tool_call
    const { buildMessages } = await import('../dist/orchestrator/context.js');
    const { Bus } = await import('../dist/orchestrator/bus.js');
    const th = app.db.createThread(pid, 'orphan');
    app.db.addMessage(th.id, 'user', 'bonjour');
    app.db.addMessage(th.id, 'assistant', '', { toolCalls: [{ id: 'tc_orphan', name: 'read_file', args: { path: 'PROJECT.md' } }] });
    app.db.addMessage(th.id, 'user', 'relance');
    const built = buildMessages({ projectRoot: proot, history: app.db.listMessages(th.id), maxChars: 120_000 });
    assert.ok(
      built.some((m) => m.role === 'tool' && m.toolCallId === 'tc_orphan'),
      'orphan assistant.toolCalls receives a synthetic error tool message so OpenAI/Anthropic never 400',
    );

    const bus = new Bus();
    bus.emit(th.id, 'tool_call', { id: 'tc1', name: 'read_file' });
    for (let i = 0; i < 600; i++) bus.emit(th.id, 'assistant_delta', { text: 'a' });
    const replayed = bus.replay(th.id, 0);
    assert.equal(replayed[0].type, 'tool_call', 'coalesced assistant_delta stream never evicts earlier tool_call events');
    assert.equal(replayed[1].data.text.length, 600);
    assert.equal(bus.replay(th.id, replayed[0].seq).length, 1, 'replay(afterSeq) returns only newer events');
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('visual variety & anti-monotony: shotlist.py prose defaultSet + cutaways + reverse view + varied moves, applyCardAngles & POV monotony audit', async () => {
  const { execFileSync } = await import('node:child_process');
  const { applyCardAngles, stagingCodeProblems } = await import('../dist/tools/staging.js');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-variety-'));
  try {
    const epDir = path.join(dir, 'src', 'episodes', 'monotony-fix');
    fs.mkdirSync(path.join(epDir, 'shots'), { recursive: true });

    const beats = [
      "Ce soir-là dans notre salon Marc me regarde en silence et demande ce que je cache.",
      "Je réponds doucement que tout va bien mais mes mains tremblent sur mon téléphone.",
      "Il crie soudain que je mens encore et pourquoi je refuse de lui parler !",
      "Je sors en courant dans le couloir puis je descends l'escalier sans me retourner.",
      "Dehors dans la rue glacée une voiture freine brusquement sur le trottoir devant moi.",
      "Vingt minutes plus tard aux urgences de l'hôpital le médecin ouvre mon dossier médical.",
      "Assise près du lit ma sœur murmure pardon avec des larmes plein les yeux.",
      "Elle me tend l'enveloppe froissée et demande si j'ai enfin compris la vérité ?",
      "Je souris tristement en silence pendant qu'elle serre ma main une dernière fois.",
      "De retour dans le salon au petit matin la porte reste grande ouverte sur le couloir.",
    ];

    const words = [];
    let t = 0.2;
    for (const b of beats) {
      const toks = b.split(/\s+/);
      for (let wi = 0; wi < toks.length; wi++) {
        const raw = toks[wi];
        const m = /^(.+?)([.,!?]+)?$/.exec(raw);
        const w = m ? m[1] : raw;
        const p = m && m[2] ? m[2] : wi === toks.length - 1 ? '.' : '';
        words.push({ w, p, s: Number(t.toFixed(3)), e: Number((t + 0.24).toFixed(3)) });
        t += 0.27;
      }
      t += 0.3;
    }

    fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify(words));
    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify({
        id: 'MonotonyFix',
        slug: 'monotony-fix',
        aspect: '9:16',
        title: ['LA VÉRITÉ', 'CACHÉE'],
        source: { provider: 'nouveau', videoId: 'vid-var-1' },
        // Long descriptive prose sentence that previously broke set detection:
        defaultSet: 'Un salon de banlieue à 4 h du matin, éclairé uniquement par la télé',
        script: beats.map((text, idx) => ({ beat: `b${idx + 1}`, text })),
        shots: [],
      }),
    );

    execFileSync('python3', [path.resolve('pipeline/shotlist.py'), 'monotony-fix', '--project', dir], { stdio: 'pipe' });
    const ep = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));

    // 1. Prose defaultSet resolved to clean recipe slug ('living'), never copied verbatim as a 70-char set string
    for (const s of ep.shots) {
      assert.ok(s.set.length <= 24 && !/\s/.test(s.set), `shot ${s.id} set should be a clean slug, got "${s.set}"`);
    }
    const uniqueSets = new Set(ep.shots.map((s) => s.set));
    assert.ok(uniqueSets.has('living'), 'primary setting resolved from French prose to "living"');
    assert.ok(uniqueSets.size >= 3, `cutaway clauses switch sets across >= 3 spaces, got ${[...uniqueSets].join(', ')}`);
    assert.ok(
      uniqueSets.has('street') || uniqueSets.has('vehicle') || uniqueSets.has('hospital') || uniqueSets.has('corridor'),
      'cutaway rooms (corridor/street/vehicle/hospital) are triggered from narration',
    );

    // 2. Champ / contrechamp (`view: "reverse"`) and varied camera `move` (`push`, `pull`, `pan`, `still`)
    // since the audit of 2026-11-16 the shot list hands out no reverse or side view by itself (43 backs of heads in
    // 6 projects): it varies the wall with the diagonal views, which keep the faces
    const turned = ep.shots.filter((s) => ['reverse', 'left', 'right'].includes(s.view));
    assert.deepEqual(turned.map((s) => s.id), [], 'no automatic reverse, left or right view');
    const diagonal = ep.shots.filter((s) => s.view === '3/4-left' || s.view === '3/4-right');
    assert.ok(diagonal.length >= 2, `expected >= 2 diagonal views, got ${diagonal.length}`);
    const distinctMoves = new Set(ep.shots.map((s) => s.move));
    assert.ok(distinctMoves.size >= 3, `expected >= 3 distinct camera moves, got ${[...distinctMoves].join(', ')}`);
    for (let i = 2; i < ep.shots.length; i++) {
      assert.notEqual(
        ep.shots[i].move === ep.shots[i - 1].move && ep.shots[i].move === ep.shots[i - 2].move,
        true,
        `3 consecutive shots (${ep.shots[i - 2].id}..${ep.shots[i].id}) must never share the same camera move`,
      );
    }

    // 3. applyCardAngles injects view: 'reverse' and move: 'pan' / 'still' onto single-shot files
    fs.writeFileSync(path.join(epDir, 'shots', 'S1.tsx'), `export const S1 = shot({ place: LIVING, cam: 'wide', people: [{ who: MARC, act: 'talk' }] });`);
    fs.writeFileSync(path.join(epDir, 'shots', 'S2.tsx'), `export const S2 = shot({ place: LIVING, cam: 'close', people: [{ who: CLARA, act: 'shrug' }] });`);
    const changed = applyCardAngles(epDir, [
      { id: 'S1', move: 'pan', view: 'front', stage: { angle: 'level' } },
      { id: 'S2', move: 'still', view: 'reverse', stage: { angle: 'low', view: 'reverse' } },
    ]);
    assert.deepEqual(changed, ['S1', 'S2']);
    assert.match(fs.readFileSync(path.join(epDir, 'shots', 'S1.tsx'), 'utf8'), /shot\(\{ move: 'pan', place: LIVING/);
    assert.match(fs.readFileSync(path.join(epDir, 'shots', 'S2.tsx'), 'utf8'), /shot\(\{ angle: 'low', view: 'reverse', move: 'still', place: LIVING/);

    // 4. Anti-monotony audit catches 3 identical POVs in a row AND 0 view: 'reverse' across a 1-room dialogue scene
    const mkCard = (n) => ({
      see: `Plan ${n} dans le salon où Clara tend le dossier vers Marc debout près du canapé`,
      subject: 'dossier',
      people: [
        { who: 'CLARA', where: 'left', does: `holds out folder ${n}` },
        { who: 'MARC', where: 'right', does: `leans back with hands up ${n}` },
      ],
      objects: [],
      change: `step ${n} framing`,
    });
    const eightShots = Array.from({ length: 8 }, (_, idx) => ({ id: `S${idx + 1}`, size: 'medium', stage: mkCard(idx + 1) }));
    const monotonousBodies = Object.fromEntries(
      eightShots.map((s) => [
        s.id,
        `export const ${s.id} = shot({ place: LIVING, cam: 'medium', people: [{ who: CLARA, at: { u: 0.3, w: 0.35 }, act: 'give' }, { who: MARC, at: { u: 0.65, w: 0.65 }, act: 'shrug' }] });`,
      ]),
    );
    const monoProblems = stagingCodeProblems(eightShots, monotonousBodies, true, '16:9').join('\n');
    assert.match(monoProblems, /S1, S2, S3 repeat the exact same POV/);
    assert.doesNotMatch(monoProblems, /use view: 'reverse'/, 'a reverse shot is never demanded');
    assert.match(monoProblems, /break monotony with view: '3\/4-left' \| '3\/4-right'/);

    // Varying cam & adding view: 'reverse' clears all monotony warnings
    const variedCams = ['wide', 'medium', 'close', 'medium', 'wide', 'close', 'medium', 'close'];
    const variedBodies = Object.fromEntries(
      eightShots.map((s, idx) => [
        s.id,
        `export const ${s.id} = shot({ place: LIVING, cam: '${variedCams[idx]}', ${idx % 3 === 1 ? "view: 'reverse', " : ''}people: [{ who: CLARA, at: { u: 0.3, w: 0.35 }, act: 'give' }, { who: MARC, at: { u: 0.65, w: 0.65 }, act: 'shrug' }] });`,
      ]),
    );
    assert.deepEqual(stagingCodeProblems(eightShots, variedBodies, true, '16:9'), []);

    // 5. Engine shot.tsx supports move: 'pan', CamBeat view/cut, stronger low/high angle, and per-instance phoneShot SVG IDs
    const shotSrc = fs.readFileSync('engine-overlay/files/src/engine/shot.tsx', 'utf8');
    assert.match(shotSrc, /move\?: 'push' \| 'pull' \| 'still' \| 'pan'/);
    assert.match(shotSrc, /view\?: PlaceView; zone\?: string; cut\?: boolean/);
    assert.match(shotSrc, /phoneChatClip-\$\{uid\}/);
    assert.match(shotSrc, /phoneLockGlow-\$\{uid\}/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('2D engine evolution & pipeline hardening: 6 perspectives (3/4 & side walls), OTS/POV amorces, foreground parallax, zones, track/whip moves, sfx cache & modal retry', async () => {
  const ts = (await import('typescript')).default;
  const { execFileSync } = await import('node:child_process');
  const { applyCardAngles, stagingCodeProblems, stageCardProblems } = await import('../dist/tools/staging.js');
  const { staticMetrics } = await import('../dist/orchestrator/reviewer.js');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-2d-evo-'));
  try {
    // 1. Transpile & execute real rooms.tsx + shot.tsx + objects.tsx + actions.ts + worn.tsx in 9:16 portrait mode
    const engSrc = path.resolve('engine-overlay/files/src/engine');
    const engTmp = path.join(dir, 'src', 'engine');
    fs.mkdirSync(engTmp, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }));
    fs.writeFileSync(path.join(dir, 'src', 'studio.config.mjs'), `export const STUDIO = { width: 1080, height: 1920, fps: 30 };\n`);

    const nmReact = path.join(dir, 'node_modules', 'react');
    fs.mkdirSync(nmReact, { recursive: true });
    fs.writeFileSync(path.join(nmReact, 'package.json'), JSON.stringify({ name: 'react', type: 'module', main: 'index.mjs' }));
    fs.writeFileSync(
      path.join(nmReact, 'index.mjs'),
      `const h = (type, props, ...children) => {
        const flat = children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false);
        if (typeof type === 'function') return type({ ...(props || {}), children: flat.length <= 1 ? flat[0] : flat });
        return { $$typeof: Symbol.for('react.element'), type, props: props || {}, children: flat };
      };
      export default { createElement: h, isValidElement: (v) => Boolean(v && typeof v === 'object' && v.$$typeof), createContext: (d) => ({ Provider: ({ children }) => children, _d: d }) };
      export const createElement = h;
      export const isValidElement = (v) => Boolean(v && typeof v === 'object' && v.$$typeof);
      export const createContext = (d) => ({ Provider: ({ children }) => children, _d: d });\n`,
    );

    // Lightweight perspective Box/makeRoom + Stage stubs matching the skill engine
    fs.writeFileSync(
      path.join(engTmp, 'room.mjs'),
      `export const makeRoom = (vp, back, near = 3.2) => {
        const s = (w) => 1 + (near - 1) * w;
        const P = (u, v, w) => {
          const bx = back.x0 + (back.x1 - back.x0) * u;
          const by = back.y0 + (back.y1 - back.y0) * v;
          const k = s(w);
          return { x: vp.x + (bx - vp.x) * k, y: vp.y + (by - vp.y) * k };
        };
        const Q = (pts) => pts.map(([u, v, w]) => { const p = P(u, v, w); return \`\${p.x.toFixed(1)},\${p.y.toFixed(1)}\`; }).join(' ');
        return { vp, back, s, P, Q };
      };
      export const Box = (p) => ({ type: 'box', props: p });\n`,
    );
    fs.writeFileSync(
      path.join(engTmp, 'furnish.mjs'),
      `export const RoomShell = (p) => ({ type: 'shell', backX0: p.r.back.x0, vpX: p.r.vp.x });
      export const FloorPlant = () => ({ type: 'plant' });
      export const FloorShadow = () => ({ type: 'shadow' });
      export const WallFrame = () => ({ type: 'frame' });
      export const WallClock = () => ({ type: 'clock' });
      export const Pendant = () => ({ type: 'pendant' });
      export const pendantLight = (r, u, w) => { const p = r.P(u, 0.2, w); return [p.x, p.y, 260]; };\n`,
    );
    fs.writeFileSync(
      path.join(engTmp, 'light.mjs'),
      `export const LightVeil = () => null;
      export const Dust = () => null;
      export const Glow = () => null;
      export const RoomCorners = () => null;\n`,
    );
    fs.writeFileSync(
      path.join(engTmp, 'pieces.mjs'),
      `export const WallBoard = () => ({ type: 'board' });
      export const PinBoard = () => ({ type: 'pinboard' });\n`,
    );
    fs.writeFileSync(
      path.join(engTmp, 'stage.mjs'),
      `export const roomGround = (r, k = 0.62) => ({
        project: (u, w) => {
          const p = r.P(u, 1, w);
          return { x: p.x, y: p.y, scale: (k * (r.back.y1 - r.back.y0) * r.s(w)) / 378 };
        },
      });
      export const Stage = ({ children }) => ({ type: 'stage', children: Array.isArray(children) ? children : [children] });
      export const StageItem = ({ depth, children }) => ({ type: 'stage-item', depth, children });
      export const Staged = (p) => ({ type: 'staged-person', look: p.look, at: p.at, yaw: p.yaw, act: p.act, handRProp: p.handRProp });
      export const Duo = (p) => ({ type: 'duo', action: p.action });\n`,
    );
    fs.writeFileSync(path.join(engTmp, 'person.mjs'), `export const bodyOf = () => ({ thigh: 72, shin: 68 });\n`);
    fs.writeFileSync(path.join(engTmp, 'rig.mjs'), `export const faceAt = () => ({});\n`);
    fs.writeFileSync(
      path.join(engTmp, 'accents.mjs'),
      `export const AmbientParticles = () => null;
      export const HeadVfx = () => null;
      export const HookTitle = () => null;
      export const ShockBurst = () => null;
      export const SpeedLines = () => null;
      export const SpotlightOverlay = () => null;
      export const StampCard = () => null;
      export const ValueTag = () => null;\n`,
    );

    const transpileToMjs = (srcFile, outName) => {
      let raw = fs.readFileSync(path.join(engSrc, srcFile), 'utf8');
      raw = raw.replace(/from '(\.\.?\/[^']+)'/g, (_, spec) => `from '${spec}.mjs'`);
      const out = ts.transpileModule(raw, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.React,
          esModuleInterop: true,
        },
      }).outputText;
      fs.writeFileSync(path.join(engTmp, outName), out);
    };
    transpileToMjs('actions.ts', 'actions.mjs');
    transpileToMjs('objects.tsx', 'objects.mjs');
    transpileToMjs('worn.tsx', 'worn.mjs');
    transpileToMjs('rooms.tsx', 'rooms.mjs');
    transpileToMjs('shot.tsx', 'shot.mjs');

    const R = await import(path.join(engTmp, 'rooms.mjs'));
    const S = await import(path.join(engTmp, 'shot.mjs'));

    // Verify all 6 views on place('living') + spotForView / yawForView + zoneOf
    const LIVING = R.place('living');
    for (const v of ['front', 'reverse', 'left', 'right', '3/4-left', '3/4-right']) {
      const pv = LIVING.viewOf(v);
      assert.equal(pv.view, v);
      const shellJson = JSON.stringify(pv.Shell({ t: 0, id: `rm_${v}` }));
      assert.match(shellJson, /"type":"shell"/);
    }
    assert.equal(LIVING.reverse, LIVING.viewOf('reverse'), '.reverse getter stays identical to viewOf("reverse")');
    // 3/4-left and 3/4-right shift vanishing points to opposite sides of 900
    const shellFront = JSON.stringify(LIVING.viewOf('front').Shell({ t: 0 }));
    const shell3qL = JSON.stringify(LIVING.viewOf('3/4-left').Shell({ t: 0 }));
    const shell3qR = JSON.stringify(LIVING.viewOf('3/4-right').Shell({ t: 0 }));
    assert.match(shellFront, /"vpX":900/);
    assert.match(shell3qL, /"vpX":580/);
    assert.match(shell3qR, /"vpX":1220/);

    // Side-wall 90-degree spot & yaw geometry
    assert.deepEqual(R.spotForView({ u: 0.2, w: 0.6 }, 'left'), { u: 0.4, w: 0.2 });
    assert.deepEqual(R.spotForView({ u: 0.2, w: 0.6 }, 'right'), { u: 0.6, w: 0.8 });
    // a yaw is read on screen: someone standing still keeps their face in every view, and changes side in reverse
    assert.equal(R.yawForView(0, 'left'), 0);
    assert.equal(R.yawForView(0.4, 'right'), 0.4);
    assert.equal(R.yawForView(0.4, 'reverse'), -0.4);
    assert.equal(R.yawForView(1.6, 'reverse'), -1.6, 'a back that was asked for stays a back');
    assert.ok(Math.abs(R.yawForView(0.4, 'reverse')) < 1, 'a face stays a face');
    // someone walking is turned with the room, or they would slide sideways
    assert.equal(R.yawForView(0, 'left', true), -1);
    assert.equal(R.yawForView(0, 'right', true), 1);
    assert.equal(R.yawForView(0.4, 'reverse', true), R.mirrorYaw(0.4));
    assert.equal(R.yawForView(0.4, '3/4-left'), R.yawForView(0.4, '3/4-left', true), 'the diagonal views are unchanged');

    // Sub-zones inside a single room
    const zWin = LIVING.zoneOf('window');
    const zSofa = LIVING.zoneOf('sofa');
    assert.ok(zWin && zSofa && Math.abs(zWin.x - zSofa.x) > 80, 'window and sofa zones frame distinct parts of LIVING');

    // OTS amorce: draws blurred interlocutor shoulder in screen space with interlocutor's jacket/hair & hides duplicate world rig
    const PROF = { skin: '#E5B895', skinShade: '#C49572', hair: '#1E1816', jacket: '#8B2635', jacketShade: '#5E1924' };
    const MAYA = { skin: '#F2C9A8', skinShade: '#D4A582', hair: '#4A2E1B', jacket: '#2A6F97', jacketShade: '#1B4965' };
    const otsShot = S.shot({
      place: LIVING,
      cam: 'ots',
      on: 1,
      people: [
        { who: PROF, at: { u: 0.28, w: 0.62 }, act: 'talk' },
        { who: MAYA, at: { u: 0.64, w: 0.38 }, look: 0, act: 'explain' },
      ],
    });
    const otsTree = JSON.stringify(otsShot({ t: 12, len: 60 }));
    assert.match(otsTree, /"data-amorce":"ots"/);
    assert.match(otsTree, /#8B2635/, 'interlocutor PROF jacket appears in OTS shoulder amorce');
    assert.equal((otsTree.match(/"type":"staged-person"/g) ?? []).length, 1, 'only target MAYA is staged in world space; PROF is the OTS amorce');

    // Single-person OTS degrades cleanly to medium without crashing
    const otsSolo = S.shot({ place: LIVING, cam: 'ots', people: [{ who: MAYA, act: 'talk' }] });
    const soloTree = JSON.stringify(otsSolo({ t: 10, len: 60 }));
    assert.doesNotMatch(soloTree, /"data-amorce":"ots"/);
    assert.equal((soloTree.match(/"type":"staged-person"/g) ?? []).length, 1);

    // POV shot: renders subjective hands + held object in screen space and hides POV owner's 3rd-person rig
    const povShot = S.shot({
      place: LIVING,
      cam: 'pov',
      on: 0,
      people: [
        { who: MAYA, hold: 'phone', look: 1 },
        { who: PROF, at: { u: 0.52, w: 0.36 }, act: 'point' },
      ],
    });
    const povTree = JSON.stringify(povShot({ t: 15, len: 60 }));
    assert.match(povTree, /"data-amorce":"pov"/);
    assert.match(povTree, /#2A6F97/, 'MAYA sleeve colour appears on POV hands');
    assert.equal((povTree.match(/"type":"staged-person"/g) ?? []).length, 1, 'POV owner MAYA is hidden from 3rd-person stage');

    // Foreground amorce + track/whip camera motion parallax
    const fgShot = S.shot({
      place: LIVING,
      cam: 'medium',
      move: 'track',
      foreground: 'plant',
      people: [{ who: MAYA, walkTo: { u: 0.7, w: 0.45 }, at: { u: 0.25, w: 0.45 } }],
    });
    const fg0 = JSON.stringify(fgShot({ t: 0, len: 60 }));
    const fg60 = JSON.stringify(fgShot({ t: 60, len: 60 }));
    assert.match(fg0, /"data-foreground":"plant"/);
    assert.notEqual(fg0, fg60, 'track move shifts camera and foreground parallax across frames');

    const whipShot = S.shot({ place: LIVING, cam: 'medium', move: 'whip', zone: 'door', people: [{ who: MAYA, act: 'shock' }] });
    const whip0 = JSON.stringify(whipShot({ t: 0, len: 45 }));
    const whip15 = JSON.stringify(whipShot({ t: 15, len: 45 }));
    assert.notEqual(whip0, whip15, 'whip move settles from fast offset at t=0 to resting frame at t=15');

    // 2. Staging cards, applyCardAngles, move-monotony audit & staticMetrics
    const validCardErrs = stageCardProblems(
      {
        see: 'En amorce par-dessus l’épaule de Marc près de la fenêtre, Clara ouvre la lettre',
        subject: 'la lettre ouverte',
        people: [{ who: 'CLARA', where: 'near window', does: 'unfolds the letter with both hands' }],
        objects: ['lettre'],
        view: '3/4-left',
        cam: 'ots',
        zone: 'window',
        foreground: 'auto',
        change: 'switched to 3/4-left OTS near window',
      },
      { id: 'S2', size: 'medium' },
      false,
    );
    assert.deepEqual(validCardErrs, []);

    const epDir = path.join(dir, 'src', 'episodes', 'evo');
    fs.mkdirSync(path.join(epDir, 'shots'), { recursive: true });
    fs.writeFileSync(path.join(epDir, 'shots', 'S1.tsx'), `export const S1 = shot({ place: LIVING, people: [{ who: CLARA, act: 'read', hold: 'paper' }] });`);
    const applied = applyCardAngles(epDir, [
      { id: 'S1', move: 'track', stage: { angle: 'high', view: '3/4-left', cam: 'ots', zone: 'window', foreground: 'auto' } },
    ]);
    assert.deepEqual(applied, ['S1']);
    const patchedS1 = fs.readFileSync(path.join(epDir, 'shots', 'S1.tsx'), 'utf8');
    for (const frag of ["angle: 'high'", "view: '3/4-left'", "cam: 'ots'", "zone: 'window'", "foreground: 'auto'", "move: 'track'"]) {
      assert.ok(patchedS1.includes(frag), `expected ${frag} in ${patchedS1}`);
    }

    // Move-monotony check flags 8 shots all locked on move: 'push'
    const mkStage = (n) => ({
      see: `Plan ${n} dans le salon où Clara montre le contrat à Marc près de la fenêtre`,
      subject: 'contrat',
      people: [{ who: 'CLARA', where: 'left', does: `holds up contract ${n}` }, { who: 'MARC', where: 'right', does: `steps back ${n}` }],
      objects: [],
      change: `beat ${n} framing`,
    });
    const pushShots = Array.from({ length: 8 }, (_, idx) => ({ id: `S${idx + 1}`, size: 'medium', move: 'push', stage: mkStage(idx + 1) }));
    const cams = ['wide', 'ots', 'close', 'medium', 'wide', 'ots', 'close', 'medium'];
    const views = ['front', 'reverse', '3/4-left', 'front', '3/4-right', 'reverse', 'left', 'front'];
    const pushBodies = Object.fromEntries(
      pushShots.map((s, idx) => [
        s.id,
        `export const ${s.id} = shot({ place: LIVING, cam: '${cams[idx]}', view: '${views[idx]}', move: 'push', people: [{ who: CLARA, at: { u: 0.3, w: 0.35 }, act: 'point' }, { who: MARC, at: { u: 0.65, w: 0.7 }, act: 'shrug' }] });`,
      ]),
    );
    const pushIssues = stagingCodeProblems(pushShots, pushBodies, true, '16:9').join('\n');
    assert.match(pushIssues, /move: 'push' is used in 8\/8 character shots/);

    assert.match(staticMetrics(`export const S1 = shot({ place: R, cam: 'ots', view: '3/4-left', people: [{ who: A, look: 1 }, { who: B }] });\n`), /1\/1 plans avec un personnage orienté.*1\/1 plans avec amorce floue/);

    // 3. shotlist.py emits 3/4 & side views, 'track' on walking clauses, and flashback cutaway to secondary_set
    const pyWords = [];
    const clauses = [
      'Ce soir-là dans mon salon sombre, il a crié fort !',
      'Je me souviens encore de mon enfance autrefois quand tout allait bien.',
      'Puis j’ai marché vite dans le couloir vers la porte.',
      'Il m’a demandé pourquoi je pleurais en silence ?',
      'Soudain la vérité a explosé devant nous tous !',
      'Je suis restée debout près de la fenêtre sans bouger.',
    ];
    let curT = 0.2;
    for (const cl of clauses) {
      for (const tok of cl.split(/\s+/)) {
        const clean = tok.replace(/[.,!?]/g, '');
        const punc = tok.match(/[.,!?]+/)?.[0] ?? '';
        pyWords.push({ w: clean, p: punc, s: Number(curT.toFixed(2)), e: Number((curT + 0.32).toFixed(2)) });
        curT += 0.36;
      }
      curT += 0.3;
    }
    fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify(pyWords));
    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify({
        id: 'evo',
        aspect: '9:16',
        defaultSet: 'living',
        script: clauses.map((text, idx) => ({ beat: `b${idx + 1}`, text })),
      }),
    );
    execFileSync('python3', [path.resolve('pipeline/shotlist.py'), 'evo', '--project', dir, '--shots', '6'], { encoding: 'utf8' });
    const evoEp = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));
    const emittedViews = new Set(evoEp.shots.map((s) => s.view));
    assert.equal(emittedViews.size >= 2, true, `expected rich views, got ${[...emittedViews].join(', ')}`);
    assert.equal(evoEp.shots.some((s) => s.move === 'track'), true, 'walking clause emits move: "track"');
    assert.equal(evoEp.shots.some((s) => s.set !== 'living'), true, 'memory/corridor clauses cut away from primary set');

    // 4. sfx_run.py prompt-hash cache & unresolved cue warning + modal_render.py _get_call_result retry helper
    const pyCheck = execFileSync(
      'python3',
      [
        '-c',
        `
import importlib.util, io, pathlib, sys, tempfile, types
sys.path.insert(0, "pipeline")
sys.modules.setdefault("modal", types.ModuleType("modal"))
def load_mod(name, rel):
    spec = importlib.util.spec_from_file_location(name, rel)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod

sfx = load_mod("sfx_run", "pipeline/sfx_run.py")
modal_r = load_mod("modal_render", "pipeline/modal_render.py")

# Unresolved cue logs a warning to stderr and returns 0
buf = io.StringIO()
old_err = sys.stderr
sys.stderr = buf
try:
    fr = sfx.resolve_cue("mot_introuvable", [{"w": "bonjour", "s": 1.0}], 30, [{"shot": "S1", "a": 0, "b": 30}], ["S1"])
finally:
    sys.stderr = old_err
assert fr == 0
assert "unresolved cue 'mot_introuvable'" in buf.getvalue(), buf.getvalue()

# Custom prompt does not blindly match unhashed prefix when allow_fuzzy=False
with tempfile.TemporaryDirectory() as td:
    lib = pathlib.Path(td)
    (lib / "pop-deadbeef.mp3").write_bytes(b"fake")
    # Built-in prompt matches prefix
    assert sfx.find_library_clip(lib, "pop", sfx.LIBRARY_CLIPS["pop"][0], 0.5, allow_fuzzy=False) is not None
    # Changed custom prompt does NOT match stale prefix when allow_fuzzy=False
    assert sfx.find_library_clip(lib, "pop", "a heavy medieval cannon blast outdoors", 2.0, allow_fuzzy=False) is None

# _get_call_result catches gRPC/worker exceptions cleanly so retry logic runs
class BrokenCall:
    def get(self, timeout=2400):
        raise RuntimeError("transient gRPC stream reset")
res = modal_r._get_call_result(BrokenCall(), timeout_sec=5)
assert res["ok"] is False and "RuntimeError" in res["log"], res
print("PY_OK")
`,
      ],
      { encoding: 'utf8' },
    );
    assert.match(pyCheck, /PY_OK/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('providers.json multi-provider & multi-model catalog: JSONC parsing, $ENV keys, hot-reload, concurrent OpenAI/Anthropic routing & secret isolation', async () => {
  const http = await import('node:http');
  const {
    clearModelDiscoveryCache,
    clearProvidersCatalogCache,
    providerConfig,
    resolveCatalogFilePaths,
    resolveProvider,
    resolveReviewProvider,
    reviewProviderConfig,
  } = await import('../dist/orchestrator/providers/index.js');
  const { checkCommand } = await import('../dist/tools/shell-policy.js');
  const { walk } = await import('../dist/tools/paths.js');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-catalog-'));
  // Empty WHATIF_PROVIDERS_FILE (as passed by docker-compose `${WHATIF_PROVIDERS_FILE:-}`) must still resolve default paths
  assert.deepEqual(resolveCatalogFilePaths({ WHATIF_PROVIDERS_FILE: '' }, dir), [path.join(dir, 'providers.json')]);
  assert.deepEqual(resolveCatalogFilePaths({ WHATIF_PROVIDERS_FILE: 'none' }, dir), []);
  const seenRequests = [];

  const mockGateway = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    seenRequests.push({
      url: req.url,
      auth: req.headers.authorization || '',
      xApiKey: req.headers['x-api-key'] || '',
      body: body ? JSON.parse(body) : null,
    });

    if (req.url === '/proxy/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'live-discovered-vl' }, { id: 'text-embedding-3-large' }] }));
      return;
    }
    if (req.url === '/or/v1/chat/completions') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: {"choices":[{"delta":{"content":"Réponse OpenRouter OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
      return;
    }
    if (req.url === '/claude/v1/messages') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Réponse Claude OK"}}\n\n' +
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
      );
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise((r) => mockGateway.listen(0, '127.0.0.1', r));
  const gwPort = mockGateway.address().port;
  const prevSecret = process.env.WHATIF_TEST_CAT_SECRET;
  process.env.WHATIF_TEST_CAT_SECRET = 'sk-from-env-interpolation-999';

  const catalogPath = path.join(dir, 'providers.json');
  fs.writeFileSync(
    catalogPath,
    `{
      // JSONC comments + trailing commas must work cleanly with URLs containing "https://"
      "defaultProvider": "openrouter-pro",
      "defaultReviewProvider": "proxy-live",
      "providers": {
        "openrouter-pro": {
          "label": "OpenRouter Pro",
          "driver": "openai",
          "baseURL": "http://127.0.0.1:${gwPort}/or/v1",
          "apiKey": "$WHATIF_TEST_CAT_SECRET",
          "defaultModel": "anthropic/claude-sonnet-4.5",
          "reviewModel": "google/gemini-2.5-pro",
          "models": [
            "anthropic/claude-sonnet-4.5",
            { "id": "google/gemini-2.5-pro", "label": "Gemini 2.5 Pro Vision", "supportsVision": true },
            "deepseek/deepseek-chat-v3",
          ],
        },
        "claude-perso": {
          "label": "Claude Direct Perso",
          "driver": "anthropic",
          "baseURL": "http://127.0.0.1:${gwPort}/claude",
          "apiKey": "sk-ant-literal-secret-777",
          "defaultModel": "claude-sonnet-4-5",
          "models": ["claude-sonnet-4-5", "claude-opus-4-5"],
        },
        "proxy-live": {
          "label": "Proxy Live Discovery",
          "driver": "openai",
          "baseURL": "http://127.0.0.1:${gwPort}/proxy/v1",
          "apiKey": "sk-proxy-live-555",
          "defaultModel": "pinned-model-1",
          "discoverModels": true,
          "models": ["pinned-model-1"],
        },
        "disabled-prov": {
          "enabled": false,
          "baseURL": "https://disabled.example.com/v1",
          "apiKey": "sk-disabled"
        }
      }
    }\n`,
  );

  clearProvidersCatalogCache();
  clearModelDiscoveryCache();
  const app = createApp({
    ...loadConfig(),
    dataRoot: dir,
    dbPath: path.join(dir, 'app.db'),
    projectsDir: path.join(dir, 'projects'),
    skillDir: null,
    allowUnauthenticatedLocal: true,
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;

  try {
    // 1. /api/settings exposes catalog providers & defaults without ever leaking secret apiKey strings
    const rawSettingsText = await (await fetch(`${base}/api/settings`)).text();
    assert.ok(!rawSettingsText.includes('sk-from-env-interpolation-999'), 'never leak env-interpolated apiKey');
    assert.ok(!rawSettingsText.includes('sk-ant-literal-secret-777'), 'never leak literal apiKey');
    const settings = JSON.parse(rawSettingsText);
    assert.equal(settings.provider, 'openrouter-pro');
    assert.equal(settings.model, 'anthropic/claude-sonnet-4.5');
    assert.equal(settings.hasKey, true);
    assert.equal(settings.reviewer?.provider, 'proxy-live');
    assert.deepEqual(settings.providersCatalog.providerIds, ['openrouter-pro', 'claude-perso', 'proxy-live']);
    assert.equal('disabled-prov' in settings.presets, false, 'enabled:false provider is omitted');

    // 2. Static catalog models return immediately (`source: "config_file"`), while `discoverModels: true` merges pinned + live
    const orModels = await (await fetch(`${base}/api/models?provider=openrouter-pro`)).json();
    assert.equal(orModels.source, 'config_file');
    assert.deepEqual(
      orModels.models.map((m) => m.id),
      ['anthropic/claude-sonnet-4.5', 'google/gemini-2.5-pro', 'deepseek/deepseek-chat-v3'],
    );
    assert.equal(orModels.defaultAgentModel, 'anthropic/claude-sonnet-4.5');
    assert.equal(orModels.defaultReviewerModel, 'google/gemini-2.5-pro');

    const liveModels = await (await fetch(`${base}/api/models?provider=proxy-live`)).json();
    assert.equal(liveModels.source, 'live');
    assert.deepEqual(
      liveModels.models.map((m) => m.id),
      ['pinned-model-1', 'live-discovered-vl'],
      'merges pinned providers.json models with live /models and filters out embeddings',
    );

    // 3. Hot-reload on file edit without restarting server
    await new Promise((r) => setTimeout(r, 15));
    const updatedRaw = fs
      .readFileSync(catalogPath, 'utf8')
      .replace('"deepseek/deepseek-chat-v3",', '"deepseek/deepseek-chat-v3", "qwen/qwen3-max-hot",');
    fs.writeFileSync(catalogPath, updatedRaw);

    const orModelsAfterEdit = await (await fetch(`${base}/api/models?provider=openrouter-pro`)).json();
    assert.ok(
      orModelsAfterEdit.models.some((m) => m.id === 'qwen/qwen3-max-hot'),
      'editing providers.json hot-reloads new models immediately without restart',
    );

    // 4. Concurrent projects use distinct catalog providers & drivers simultaneously without touching .env
    const p1 = app.db.createProject('proj-or', 'Proj OR', path.join(dir, 'projects', 'proj-or'), {
      provider: 'openrouter-pro',
      model: 'qwen/qwen3-max-hot',
      review_provider: 'claude-perso',
      review_model: 'claude-opus-4-5',
    });
    const p2 = app.db.createProject('proj-cl', 'Proj Claude', path.join(dir, 'projects', 'proj-cl'), {
      provider: 'claude-perso',
      model: 'claude-sonnet-4-5',
    });

    assert.equal(providerConfig(app.db, p1).apiKey, 'sk-from-env-interpolation-999');
    assert.equal(reviewProviderConfig(app.db, p1)?.apiKey, 'sk-ant-literal-secret-777');
    assert.equal(reviewProviderConfig(app.db, p1)?.model, 'claude-opus-4-5');

    const prov1 = resolveProvider(app.db, p1);
    const prov2 = resolveProvider(app.db, p2);
    const rev1 = resolveReviewProvider(app.db, p1);
    assert.equal(prov1.id, 'openrouter-pro');
    assert.equal(prov2.id, 'claude-perso');
    assert.equal(rev1?.id, 'claude-perso');

    const res1 = await prov1.chat({ messages: [{ role: 'user', content: 'ping 1' }], tools: [] });
    const res2 = await prov2.chat({ messages: [{ role: 'user', content: 'ping 2' }], tools: [] });
    assert.equal(res1.text, 'Réponse OpenRouter OK');
    assert.equal(res2.text, 'Réponse Claude OK');

    const orReq = seenRequests.find((r) => r.url === '/or/v1/chat/completions');
    const clReq = seenRequests.find((r) => r.url === '/claude/v1/messages');
    assert.equal(orReq?.auth, 'Bearer sk-from-env-interpolation-999');
    assert.equal(orReq?.body?.model, 'qwen/qwen3-max-hot');
    assert.equal(clReq?.xApiKey, 'sk-ant-literal-secret-777');
    assert.equal(clReq?.body?.model, 'claude-sonnet-4-5');

    // 5. Security: providers.json is blocked from /api/file, read_file, write_file, walk(), and shell
    fs.mkdirSync(p1.root, { recursive: true });
    fs.writeFileSync(path.join(p1.root, 'providers.json'), '{"providers":{"leak":{"apiKey":"sk-leak"}}}');
    fs.writeFileSync(path.join(p1.root, 'PROJECT.md'), '# ok\n');

    assert.equal((await fetch(`${base}/api/file?project=${p1.id}&path=providers.json`)).status, 403);
    assert.equal(walk(p1.root).includes('providers.json'), false, 'walk() hides providers.json');

    const reg = defaultRegistry();
    const tctx = { projectId: p1.id, projectRoot: p1.root, dataRoot: dir, skillDir: null, log: () => {} };
    assert.equal((await reg.run('read_file', { path: 'providers.json' }, tctx)).ok, false);
    assert.equal((await reg.run('write_file', { path: 'providers.json', content: '{}' }, tctx)).ok, false);
    assert.equal(checkCommand('cat providers.json').ok, false);
  } finally {
    if (prevSecret === undefined) delete process.env.WHATIF_TEST_CAT_SECRET;
    else process.env.WHATIF_TEST_CAT_SECRET = prevSecret;
    await app.close();
    await new Promise((r) => mockGateway.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('mid-turn compaction preserves recent assistant+tool steps and prepends user anchor instead of wiping kept history', async () => {
  const { buildMessages } = await import('../dist/orchestrator/context.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-midturn-'));
  try {
    const history = [
      {
        id: 1,
        thread_id: 't1',
        role: 'user',
        content: 'Nouvel épisode « custom-100-pintes » (format 16:9). Fais tout du début à la fin.',
        payload: null,
        created_at: '',
      },
    ];
    let nextId = 2;
    for (let step = 1; step <= 18; step++) {
      const tcId = `call_${step}`;
      history.push({
        id: nextId++,
        thread_id: 't1',
        role: 'assistant',
        content: `Step ${step}`,
        payload: JSON.stringify({ toolCalls: [{ id: tcId, name: 'read_file', args: { path: `file_${step}.tsx` } }] }),
        created_at: '',
      });
      history.push({
        id: nextId++,
        thread_id: 't1',
        role: 'tool',
        content: `ok\n${'x'.repeat(2500)}\nstep_${step}_done`,
        payload: JSON.stringify({ toolCallId: tcId, name: 'read_file', ok: true }),
        created_at: '',
      });
    }

    // Force tight maxChars (<19k test budget) so older steps + initial user message get compacted mid-turn
    const msgs = buildMessages({ projectRoot: dir, history, maxChars: 16_000 });
    const nonSystem = msgs.filter((m) => m.role !== 'system');
    assert.ok(nonSystem.length >= 5, `expected preserved assistant+tool history, got ${nonSystem.length} messages`);
    assert.equal(nonSystem[0].role, 'user', 'first non-system message is the re-anchored user prompt');
    assert.match(nonSystem[0].content, /custom-100-pintes/, 'original kickoff user goal is preserved in anchor');
    assert.ok(
      nonSystem.some((m) => m.role === 'assistant' && m.content === 'Step 18'),
      'most recent assistant step is preserved (zero amnesia)',
    );
    assert.ok(
      nonSystem.some((m) => m.role === 'tool' && m.content.includes('step_18_done')),
      'most recent tool result is preserved',
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('bilingual FR/EN support: English proposals never block, detect_narrator_voice picks Léa/Hugo in EN, Deepgram uses lang=en, and shotlist/reviewer adapt', async () => {
  const { execFile, execFileSync } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const execFileAsync = promisify(execFile);
  const http = await import('node:http');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-bilingual-en-'));
  let srv = null;
  try {
    // 1. Python detect_text_language & detect_narrator_voice on English + French stories
    const pyCheck = execFileSync(
      'python3',
      [
        '-c',
        `
import json, sys
sys.path.insert(0, 'pipeline')
from nouveau_client import detect_narrator_voice, detect_text_language

the_promise = """[Low, steady voice]
They stole my best friend's phone and read her messages to her dead mother in front of the entire school.
I wanted revenge. And to get it, I decided to become friends with the girl who had destroyed her.
I found her locked in a bathroom stall. She told me she wanted to disappear.
Lena stopped folding. "Don't do anything, Harper."
I told her my plan."""

en_wife_selfid = "I'm a 28-year-old woman and last night my husband left his phone unlocked on the kitchen counter while I was doing my makeup."
en_male = "I'm a 31-year-old guy and my wife asked me to pick up her sister at the airport while I was trimming my beard."
en_third_fem = "She walked out of the hospital alone in the rain. Everyone thought she had forgotten what happened, but she kept the key in her coat pocket and she waited until midnight."
fr_fem = "Je me suis assise dans le salon et mon mari m'a regardée en silence."

print(json.dumps({
  "lang_en": detect_text_language(the_promise),
  "lang_fr": detect_text_language(fr_fem),
  "promise": detect_narrator_voice(the_promise, "The Promise"),
  "wife_selfid": detect_narrator_voice(en_wife_selfid, "The Phone"),
  "en_male": detect_narrator_voice(en_male, "Airport"),
  "en_third_fem": detect_narrator_voice(en_third_fem, "Midnight"),
  "fr_fem": detect_narrator_voice(fr_fem, "Le Salon"),
}))
`,
      ],
      { encoding: 'utf8' },
    );
    const det = JSON.parse(pyCheck);
    assert.equal(det.lang_en, 'en');
    assert.equal(det.lang_fr, 'fr');
    assert.equal(det.promise.lang, 'en');
    assert.equal(det.promise.pov, 'first');
    assert.equal(det.promise.gender, 'female');
    assert.equal(det.promise.voiceName, 'Léa', `expected Léa on "The Promise", got ${JSON.stringify(det.promise)}`);
    assert.equal(det.wife_selfid.voiceName, 'Léa');
    assert.equal(det.en_male.lang, 'en');
    assert.equal(det.en_male.gender, 'male');
    assert.equal(det.en_male.voiceName, 'Hugo');
    assert.equal(det.en_third_fem.pov, 'third');
    assert.equal(det.en_third_fem.voiceName, 'Léa');
    assert.equal(det.fr_fem.lang, 'fr');
    assert.equal(det.fr_fem.voiceName, 'Léa');

    // 2. End-to-end source_import.py -> voice_fish.py -> shotlist.py on an English :8005 proposal
    const fakeMp3 = path.join(dir, 'en-sample.mp3');
    execFileSync(
      'ffmpeg',
      ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=9.0', '-ar', '44100', '-ac', '1', fakeMp3],
      { stdio: 'pipe' },
    );
    const mp3Bytes = fs.readFileSync(fakeMp3);

    const enProposal =
      'They stole my best friend phone in the bathroom stall. ' +
      'I found her locked in a bathroom stall crying over her messages. ' +
      'Then Sloane walked onto the stage in the gym with a microphone and shouted at everyone. ' +
      'Lena whispered, "Don\'t do anything, Harper." That evening I packed boxes in my bedroom.';

    let transcribeLangSeen = '';
    let generatedVoiceId = '';

    srv = http.createServer((req, res) => {
      const u = req.url || '';
      if (req.method === 'GET' && u === '/api/videos/vid-en-promise') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: 'vid-en-promise', title: 'The Promise', duration: 9.0 }));
        return;
      }
      if (req.method === 'GET' && u.startsWith('/api/videos/vid-en-promise/transcript/check')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ exists: true, file_exists: true }));
        return;
      }
      if (req.method === 'GET' && u.startsWith('/api/videos/vid-en-promise/translations')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            proposals: [
              {
                id: 1363,
                is_selected: true,
                prompt_type: 'manual',
                model_name: 'manual',
                title: 'The Promise',
                translation: enProposal,
              },
            ],
          }),
        );
        return;
      }
      if (req.method === 'POST' && u.includes('/translations/1363/select')) {
        req.resume();
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (req.method === 'GET' && u === '/api/videos/vid-en-promise/tts/check') {
        res.writeHead(200, { 'content-type': 'application/json' });
        // Simulate stale wrong-gender Hugo audio on :8005 so voice_fish.py regenerates with Léa
        res.end(JSON.stringify({ exists: true, file_exists: true, id: 55, path: '/downloads/tts/hugo.mp3', voice: 'elevenlabs:3Tp5mYhT9wrfnry9pzvV', duration_seconds: 9.0 }));
        return;
      }
      if (req.method === 'POST' && u === '/api/videos/vid-en-promise/tts/elevenlabs') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const parsed = JSON.parse(body || '{}');
          generatedVoiceId = parsed.voiceId || '';
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ id: 56, audioPath: '/downloads/tts/lea-en.mp3' }));
        });
        return;
      }
      if (req.method === 'GET' && u === '/downloads/tts/lea-en.mp3') {
        res.writeHead(200, { 'content-type': 'audio/mpeg' });
        res.end(mp3Bytes);
        return;
      }
      if (req.method === 'POST' && u.startsWith('/api/videos/vid-en-promise/tts/transcribe')) {
        const q = new URL(u, 'http://127.0.0.1').searchParams;
        transcribeLangSeen = q.get('lang') || '';
        req.resume();
        req.on('end', () => {
          const toks = enProposal.split(/\s+/).filter(Boolean);
          const step = 8.4 / toks.length;
          const words = toks.map((w, idx) => ({
            word: w,
            start: Number((0.1 + idx * step).toFixed(3)),
            end: Number((0.1 + (idx + 0.85) * step).toFixed(3)),
          }));
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ transcript: [{ start: 0.1, end: 8.5, words }] }));
        });
        return;
      }
      res.writeHead(404);
      res.end('{}');
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const port = srv.address().port;

    const proot = path.join(dir, 'studio');
    const slug = 'the-promise';
    fs.mkdirSync(path.join(proot, 'src', 'episodes', slug), { recursive: true });
    fs.mkdirSync(path.join(proot, 'public', slug), { recursive: true });
    fs.mkdirSync(path.join(proot, 'out', slug), { recursive: true });
    fs.writeFileSync(path.join(proot, 'package.json'), JSON.stringify({ name: 'test-studio' }));
    fs.writeFileSync(
      path.join(proot, 'src', 'episodes', slug, 'episode.json'),
      JSON.stringify({
        slug,
        aspect: '9:16',
        title: ['ET SI TU POUVAIS', '… ?'],
        source: { provider: 'nouveau', videoId: 'vid-en-promise' },
        script: [],
        shots: [],
        edit: [],
      }),
    );

    const env = { ...process.env, WHATIF_NOUVEAU_URL: `http://127.0.0.1:${port}` };
    await execFileAsync('python3', [path.resolve('pipeline/source_import.py'), slug, '--video', 'vid-en-promise', '--pick', 'hook', '--apply'], {
      cwd: proot,
      env,
    });

    const epAfterSource = JSON.parse(fs.readFileSync(path.join(proot, 'src', 'episodes', slug, 'episode.json'), 'utf8'));
    assert.equal(epAfterSource.lang, 'en');
    assert.equal(epAfterSource.voice.voiceName, 'Léa');
    assert.equal(epAfterSource.voice.narratorGender, 'female');
    assert.deepEqual(epAfterSource.title, ['THE', 'PROMISE']);

    await execFileAsync('python3', [path.resolve('pipeline/voice_fish.py'), slug], { cwd: proot, env });
    assert.equal(generatedVoiceId, 'KSyQzmsYhFbuOhqj1Xxv', 'regenerated English TTS with Léa instead of keeping wrong-gender Hugo');
    assert.equal(transcribeLangSeen, 'en', 'passed lang=en (not hardcoded fr) to Deepgram tts_transcribe');

    await execFileAsync('python3', [path.resolve('pipeline/shotlist.py'), slug, '--project', proot], { cwd: proot, env });
    const epAfterShotlist = JSON.parse(fs.readFileSync(path.join(proot, 'src', 'episodes', slug, 'episode.json'), 'utf8'));
    const setsUsed = new Set(epAfterShotlist.shots.map((s) => s.set));
    assert.ok(setsUsed.has('corridor') || setsUsed.has('auditorium'), `expected English school/bathroom/gym sets instead of pure study fallback, got ${[...setsUsed].join(', ')}`);
    assert.ok(epAfterShotlist.shots.some((s) => String(s.size).includes('insert')), 'expected semantic insert on English phone/messages/microphone');

    // 3. TypeScript episodeAudit, detectEpisodeLanguage, prompts & Reviewer language adaptation
    const { detectEpisodeLanguage, episodeAudit } = await import('../dist/tools/whatif.js');
    const { buildMessages, modernSystemPrompt } = await import('../dist/orchestrator/context.js');
    const { modernDirectorGuide } = await import('../dist/orchestrator/director-guide.js');
    const { reviewerSystemPrompt, deltaReviewerSystemPrompt } = await import('../dist/orchestrator/reviewer.js');

    assert.equal(detectEpisodeLanguage(epAfterShotlist), 'en');
    assert.equal(episodeAudit(epAfterShotlist, slug), null, 'English episode passes episodeAudit cleanly');
    assert.match(
      episodeAudit({ ...epAfterShotlist, title: ['ET SI TU POUVAIS', '… ?'] }, slug) ?? '',
      /French placeholder.*English episode/,
      'catches leftover French stub title on an English episode',
    );

    const pinMsgs = buildMessages({
      projectRoot: proot,
      history: [{ id: 1, thread_id: 't1', role: 'user', content: `Continue ${slug}`, payload: null, created_at: '' }],
    });
    const sysJoined = pinMsgs.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
    assert.match(sysJoined, /Language: English \(en\) — continue the entire pipeline in English/);
    // an English proposal still never stops the chain; "rewrite" left this rule on 2026-11-19: the text is corrected in step 1 bis, nowhere else
    assert.match(modernSystemPrompt(), /NEVER block, stop, translate, rewrite, or shorten the server's narration proposal!/);
    assert.match(modernDirectorGuide(), /### Choosing the place/);
    assert.match(reviewerSystemPrompt('en'), /tous les textes à l'écran DOIVENT être en anglais/);
    assert.match(reviewerSystemPrompt('fr'), /Aucun texte en anglais/);
    assert.match(deltaReviewerSystemPrompt('en'), /texte français résiduel dans un épisode en anglais/);
  } finally {
    if (srv) await new Promise((r) => srv.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('audit of 2026-11-16: repo_map lists episodes whatever the cap, a prop stands on a floor point, kneeling is framed, outdoor side views, stamp tone and tag sub, compaction leaves no fake code', async () => {
  const { defaultRegistry } = await import('../dist/tools/index.js');
  const { buildMessages } = await import('../dist/orchestrator/context.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-a1116-'));
  try {
    // --- repo_map: the cap is on what is listed, not on what is known
    const ep = path.join(root, 'src', 'episodes', 'my-ep');
    fs.mkdirSync(path.join(ep, 'shots'), { recursive: true });
    fs.writeFileSync(path.join(root, 'PROJECT.md'), '# p');
    fs.writeFileSync(path.join(ep, 'episode.json'), '{}');
    for (let i = 1; i <= 12; i++) fs.writeFileSync(path.join(ep, 'shots', `S${i}.tsx`), `export const S${i} = 1;`);
    for (let i = 0; i < 8; i++) fs.writeFileSync(path.join(root, `a${i}.md`), 'x');
    const repoMap = defaultRegistry().get('repo_map');
    const ctx = { projectRoot: root, log: () => {} };
    const r1 = await repoMap.run({ maxFiles: 3, filter: 'PROJECT.md' }, ctx);
    assert.match(r1.summary, /^1 files\. Episodes: my-ep\./);
    const r2 = await repoMap.run({ maxFiles: 1, filter: 'src/episodes/my-ep' }, ctx);
    assert.match(r2.summary, /^1 files\. Episodes: my-ep\./, 'the filter is applied before the cap');
    const r3 = await repoMap.run({ maxFiles: 5 }, ctx);
    assert.equal(r3.data.files.length, 5);
    assert.deepEqual(r3.data.episodes, ['my-ep']);

    // --- compaction: an old big call leaves one plain line, no head and tail of the file around a comment
    const code = `import { shot } from '../../../engine';\n` + Array.from({ length: 40 }, (_, i) => `// line ${i} of a long shot that fills the history`).join('\n') + `\nexport const S3 = shot({});\n`;
    const history = [{ id: 1, thread_id: 't', role: 'user', content: 'go', payload: null, created_at: '' }];
    let id = 2;
    const call = (name, args) => { const cid = `c${id}`; history.push({ id: id++, thread_id: 't', role: 'assistant', content: '', payload: JSON.stringify({ toolCalls: [{ id: cid, name, args }] }), created_at: '' }); history.push({ id: id++, thread_id: 't', role: 'tool', content: 'ok', payload: JSON.stringify({ toolCallId: cid, name, ok: true }), created_at: '' }); };
    call('edit_shot', { episode: 'my-ep', id: 'S3', code });
    for (let i = 0; i < 8; i++) call('read_file', { path: 'PROJECT.md' });
    const old = buildMessages({ projectRoot: root, history, maxChars: 90_000 }).find((m) => m.role === 'assistant' && m.toolCalls?.[0]?.name === 'edit_shot');
    const shown = String(old.toolCalls[0].args.code);
    assert.match(shown, /^\[compacted: \d+ lines \(\d+ chars\) were written to disk by this call\. System note, not code/);
    assert.doesNotMatch(shown, /import \{ shot \}|export const S3|\/\*/, 'nothing a model could copy as the body of a shot');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }

  const eng = path.resolve('engine-overlay/files/src/engine');
  const shotSrc = fs.readFileSync(path.join(eng, 'shot.tsx'), 'utf8');
  // a prop on a piece or at a floor point; neither is a clear error, not "reading 'toLowerCase'"
  assert.match(shotSrc, /if \(typeof pr\.on === 'string' && pr\.on\) at = pl\.pointOf\(pr\.on\);/);
  assert.match(shotSrc, /else if \(pr\.at && typeof pr\.at\.u === 'number'/);
  assert.match(shotSrc, /props\[\$\{i\}\] needs where it stands/);
  // kneeling and crouching lower the frame as sitting does
  assert.match(shotSrc, /subject\.stance === 'kneel' \? b\.shin \* 0\.9 : subject\.stance === 'crouch'/);
  // outdoors a side view becomes the diagonal one
  assert.match(shotSrc, /if \(spec\.place\.outdoor && \(viewNow === 'left' \|\| viewNow === 'right'\)\) viewNow = viewNow === 'left' \? '3\/4-left' : '3\/4-right';/);
  assert.match(shotSrc, /flipYaw\(baseYaw\(p\), walkingNow\(p\)\)/);
  // the guide and the engine agree on stamp.tone and tag.sub
  const accents = fs.readFileSync(path.join(eng, 'accents.tsx'), 'utf8');
  assert.match(accents, /tone\?: 'amber' \| 'red' \| 'teal' \| 'ink';/);
  assert.match(accents, /a short second line under the pill[^\n]*\n  sub\?: string;/);
  const { SHOT_GUIDE } = await import('../dist/orchestrator/director-guide.js');
  assert.match(SHOT_GUIDE, /tone\?: 'amber' \| 'red' \| 'teal' \| 'ink'/);
  assert.match(SHOT_GUIDE, /sub\?: 'FACTURE'/);
  assert.match(SHOT_GUIDE, /`yaw` is always read on screen, in every view/);
  assert.doesNotMatch(SHOT_GUIDE, /alternate `view: 'reverse'`/);
  // seat rows: low backs, a row in front of people hides legs, not chests
  assert.match(fs.readFileSync(path.join(eng, 'rooms.tsx'), 'utf8'), /\[0\.765, 0\.86\], \[c\.w, c\.w \+ 0\.01\], s\)/);
  // the shot list and the audit no longer push a reverse shot
  const shotlist = fs.readFileSync('pipeline/shotlist.py', 'utf8');
  assert.doesNotMatch(shotlist, /shot_view = "reverse"|shot_view = "left" if/);
});

test('faces: sad, angry and scared are drawn faces of their own, each feeling has a strong form, an unknown name still has a mouth', async () => {
  const eng = path.resolve('engine-overlay/files/src/engine');
  const shotSrc = fs.readFileSync(path.join(eng, 'shot.tsx'), 'utf8');
  const person = fs.readFileSync(path.join(eng, 'person.tsx'), 'utf8');
  const views = fs.readFileSync(path.join(eng, 'views.tsx'), 'utf8');
  const names = /export const FACE_NAMES: DrawnExpr\[\] = \[([^\]]+)\]/.exec(shotSrc)[1].split(',').map((x) => x.trim().replace(/'/g, ''));
  assert.equal(names.length, 19);
  const added = ['sad', 'cry', 'angry', 'furious', 'scared', 'terrified', 'laugh', 'disgust', 'shy', 'determined'];
  for (const n of added) assert.ok(names.includes(n), `${n} is a face`);
  // no longer another word for worried or shock (108 faces out of 177 were one drawing, audit 2026-11-16)
  const map = /const EXPR_MAP: Record<string, DrawnExpr> = \{([\s\S]*?)\n\};/.exec(shotSrc)[1];
  for (const n of ['sad', 'angry', 'scared']) assert.doesNotMatch(map, new RegExp(`\\n  ${n}:`), `${n} is not an alias`);
  assert.match(map, /crying: 'cry'/);
  assert.match(map, /embarrassed: 'shy'/);
  for (const m of map.matchAll(/: '([a-z]+)'/g)) assert.ok(names.includes(m[1]), `alias target ${m[1]} is a drawn face`);
  // each new face has its brows and its mouth, facing the viewer and in profile
  const frontBrows = /const brows: Record<string, string> = \{([\s\S]*?)\n  \};/.exec(person)[1];
  const frontMouths = /const mouth: Record<string, React\.ReactNode> = \{([\s\S]*?)\n  \};/.exec(person)[1];
  const profileMouths = /const MouthProfile[\s\S]*?\n\};/.exec(views)[0];
  const profileBrows = /const browPath[\s\S]*?\n\};/.exec(views)[0];
  for (const n of added) {
    assert.match(frontBrows, new RegExp(`\\n    ${n}: `), `${n}: brows, front`);
    assert.match(frontMouths, new RegExp(`\\n    ${n}: `), `${n}: mouth, front`);
    assert.match(profileMouths, new RegExp(`case '${n}':`), `${n}: mouth, profile`);
    assert.match(profileBrows, new RegExp(`case '${n}':`), `${n}: brows, profile`);
  }
  // two faces never share a mouth drawing
  const mouthOf = (n) => new RegExp(`\\n    ${n}: (.*),(?:\\n|$)`).exec(frontMouths)[1];
  assert.notEqual(mouthOf('sad'), mouthOf('worried'));
  assert.notEqual(mouthOf('angry'), mouthOf('sad'));
  assert.notEqual(mouthOf('scared'), mouthOf('shock'));
  assert.notEqual(mouthOf('laugh'), mouthOf('happy'));
  // a name the engine does not know keeps a mouth instead of a blank face
  assert.match(person, /mouth\[expr\] \?\? mouth\.neutral/);
  const { SHOT_GUIDE } = await import('../dist/orchestrator/director-guide.js');
  for (const n of names) assert.match(SHOT_GUIDE.split('\n').find((l) => l.startsWith('- `face`:')), new RegExp(`\\b${n}\\b`), `the guide lists ${n}`);
});

test('the body: lying down and sitting on the ground, the phone at the ear, both arms over the torso, a child and an elder', async () => {
  const ts = (await import('typescript')).default;
  const eng = path.resolve('engine-overlay/files/src/engine');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-body-'));
  try {
    // actions.ts stands alone once its imports are stubbed: the values are checked, not only the words
    const src = fs.readFileSync(path.join(eng, 'actions.ts'), 'utf8');
    const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
    const imports = [...js.matchAll(/^import .* from '(\.\/[a-z-]+)';$/gm)].map((m) => m[1]);
    for (const im of new Set(imports)) fs.writeFileSync(path.join(dir, `${im.slice(2)}.mjs`), "export const basePose = { armL: { a: 14, b: 12 }, armR: { a: 14, b: 12 }, legL: { a: 0, b: 0 }, legR: { a: 0, b: 0 } };\nexport const foldYaw = (y) => Math.min(1, Math.abs(y));\nexport const clamp = (v, a, b) => Math.max(a, Math.min(b, v));\nexport const ease01 = (v) => v;\nexport const talkAt = () => 0;\n");
    fs.writeFileSync(path.join(dir, 'actions.mjs'), js.replace(/from '(\.\/[a-z-]+)';/g, "from '$1.mjs';"));
    let A;
    try { A = await import(path.join(dir, 'actions.mjs')); } catch { A = null; }
    if (A) {
      assert.ok('floor' in A.STANCES && 'lie' in A.STANCES);
      assert.ok(A.STANCES.floor.legL.a > 70 && Math.abs(A.STANCES.floor.legL.b) < 20, 'on the ground the legs go out in front, knees almost straight');
      assert.ok(A.GESTURES.includes('call'));
      const cross = A.act('cross-arms', 10, {});
      assert.equal(cross.armsFront, true);
      assert.equal(A.act('hands-hips', 10, {}).armsFront, true);
      assert.equal(A.act('idle', 10, {}).armsFront, undefined, 'only the gestures that need it');
      const call = A.act('call', 10, {});
      assert.ok(call.armR.a >= 65 && call.armR.b > 110 && call.armR.a + call.armR.b > 180 && call.armsOver === true, 'the forearm folds up to the ear/jawline clear of the eye');
      assert.equal(A.act('phone-call', 10, {}).armR.b, call.armR.b, 'phone-call is another word for call');
      const own = A.act(A.defineAction('self-hug', { armL: { a: 30, b: 100 }, armR: { a: 30, b: 100 }, armsFront: true }), 5, {});
      assert.equal(own.armsFront, true, 'an action of your own may ask for it too');
    }
    assert.match(src, /\n  floor: \{ legL: /);
    assert.match(src, /\n  lie: \{ legL: /);
    assert.match(src, /\n  call: \(w: number, m: number\) => \(\{ armR: \{ a: 72 \+ w \* 2, b: 124(?:, lat: [0-9.]+)? \}/);
    assert.match(src, /'cross-arms': .*armsFront: true \}\),/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const person = fs.readFileSync(path.join(eng, 'person.tsx'), 'utf8');
  assert.match(person, /export type BodyId = 'adult' \| 'teen' \| 'child' \| 'elder';/);
  const num = (id, k) => Number(new RegExp(`\\n  ${id}: \\{[^\\n]*\\b${k}: ([0-9.]+)`).exec(person)[1]);
  assert.ok(num('child', 'thigh') + num('child', 'shin') < (num('teen', 'thigh') + num('teen', 'shin')) * 0.8, 'a child is clearly shorter than a teen');
  assert.ok(num('child', 'head') > 0.9, 'with a head almost as big');
  assert.match(person, /if \(effPose\.armsFront\) return false;/, 'armsFront keeps far arm out of behind layer');
  assert.match(person, /\{armsFrontNode\}/, 'front arms are drawn over torso');
  const stage = fs.readFileSync(path.join(eng, 'stage.tsx'), 'utf8');
  assert.match(stage, /if \(stance === 'lie' && !seated\) \{[\s\S]{0,400}spin = y0 < 0 \? -90 : 90;\s+full\.y = spot\.y \+ \(90 - LIE_THICK\) \* scale;/);
  const shotSrc = fs.readFileSync(path.join(eng, 'shot.tsx'), 'utf8');
  assert.match(shotSrc, /if \(p\.on && p\.stance === 'lie'\) \{[\s\S]{0,260}const top = pl\.pointOf\(p\.on\);/, 'lying on a piece is on top of it');
  assert.match(shotSrc, /if \(subject\.stance === 'lie'\) \{/, 'and the camera finds the head');
  const { SHOT_GUIDE } = await import('../dist/orchestrator/director-guide.js');
  assert.match(SHOT_GUIDE, /`stance: 'lie'` lays them down/);
  assert.match(SHOT_GUIDE, /`act: 'call', hold: 'phone'` brings the phone to the ear/);
  assert.match(fs.readFileSync('src/orchestrator/director-guide.ts', 'utf8'), /`body: 'child'\\` for a child under about 11/);
  assert.match(stage, /export const LIE_THICK = 24;/);
  assert.match(shotSrc, /const LIE_THICK = 24;/, 'the same thickness on both sides');
});

test('décors, hands, gaze and things in motion: four places, soft medium blur, a foot that follows its shin, a pair from one person, pour / slide / into', async () => {
  const ts = (await import('typescript')).default;
  const eng = path.resolve('engine-overlay/files/src/engine');
  const read = (f) => fs.readFileSync(path.join(eng, f), 'utf8');
  const rooms = read('rooms.tsx');
  const shotSrc = read('shot.tsx');
  const person = read('person.tsx');
  const stage = read('stage.tsx');
  const objects = read('objects.tsx');
  // --- the places the agents kept faking, each with what a story needs in it
  for (const [name, ids] of [['bathroom', ['stall1', 'sink1']], ['gym', ['bleachers', 'bench']], ['bar', ['bar', 's1', 's3']], ['car', ['driver', 'back']]]) {
    const recipe = new RegExp(`\\n  ${name}: \\{ mood: [\\s\\S]*?\\n    front: `).exec(rooms);
    assert.ok(recipe, `place ${name}`);
    for (const id of ids) assert.match(recipe[0], new RegExp(`id: '${id}'`), `${name} has ${id}`);
  }
  for (const piece of ['stall', 'sink', 'bleachers', "'bar-stool'", "'car-seat'", 'dashboard', 'hoop', "'court-lines'"]) assert.match(rooms, new RegExp(`\\n  ${piece}: \\{ kind: `), `piece ${piece}`);
  for (const seat of ['stall', 'bleachers', "'bar-stool'", "'car-seat'"]) assert.match(rooms, new RegExp(`\\n  ${seat}: \\{ kind: 'floor'[^\\n]*seats: `), `${seat} seats someone`);
  // every piece a recipe names exists
  const pieceNames = new Set([...rooms.matchAll(/\n  '?([a-z-]+)'?: \{ kind: '(?:floor|wall|flat)'/g)].map((m) => m[1]));
  const block = rooms.slice(rooms.indexOf('2026-11-16: the places the agents kept faking'), rooms.indexOf('// the reverse views of the first recipes'));
  for (const m of block.matchAll(/\{ p: '([a-z-]+)'/g)) assert.ok(pieceNames.has(m[1]), `piece "${m[1]}" used by a new place exists`);
  // side walls are no longer one frame on a bare wall
  assert.match(rooms, /opts\.leftWall \?\? base\.leftWall \?\? \[\{ p: 'window'/);
  assert.match(rooms, /opts\.rightWall \?\? base\.rightWall \?\? \[\{ p: 'door'/);
  // --- a medium shot keeps its room readable (with per-instance blurSoftId to prevent nested SVG collisions)
  assert.match(shotSrc, /size === 'close' \|\| size === 'ots' \? 'url\(#blur6\)' : `url\(#\$\{blurSoftId\}\)`/);
  assert.match(shotSrc, /<filter id=\{blurSoftId\}[^>]*><feGaussianBlur stdDeviation=\{1\.4\} \/>/);
  // --- the foot follows the shin
  assert.match(person, /const shoe = \(o: \{ root: P; mid: P; end: P \}, side: 1 \| -1 = 1\) => \{/);
  assert.match(person, /const turn = \(-shin \+ f \* 90 \* back\) \* turned \+ side \* 9 \* \(1 - turned\);/);
  assert.match(person, /shoe\((?:j\.legR, 1|o, k === 'legL' \? -1 : 1)\)/);
  assert.match(person, /shoe\((?:j\.legL, -1|o, k === 'legL' \? -1 : 1)\)/);
  // --- hands, arms over the face, brows of another feeling
  assert.match(person, /export type GripHandKind = 'open' \| 'fist' \| 'point' \| 'palm' \| 'grip' \| 'thumb' \| 'pinch' \| 'cradle' \| 'handle' \| 'palm-under' \| 'pocket';/);
  assert.match(person, /\{armsOverNode\}/);
  assert.match(person, /brows\[brow \?\? expr\]/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-acts-'));
  try {
    const src = read('actions.ts');
    const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
    for (const im of new Set([...js.matchAll(/^import .* from '(\.\/[a-z-]+)';$/gm)].map((m) => m[1]))) fs.writeFileSync(path.join(dir, `${im.slice(2)}.mjs`), "export const basePose = { armL: { a: 14, b: 12 }, armR: { a: 14, b: 12 }, legL: { a: 0, b: 0 }, legR: { a: 0, b: 0 } };\nexport const foldYaw = (y) => Math.min(1, Math.abs(y));\nexport const clamp = (v, a, b) => Math.max(a, Math.min(b, v));\nexport const ease01 = (v) => v;\nexport const talkAt = () => 0;\n");
    fs.writeFileSync(path.join(dir, 'actions.mjs'), js.replace(/from '(\.\/[a-z-]+)';/g, "from '$1.mjs';"));
    const A = await import(path.join(dir, 'actions.mjs'));
    for (const g of ['cover-mouth', 'hands-head', 'thumbs-up', 'stop', 'fist', 'clap', 'open-arms']) assert.ok(A.GESTURES.includes(g), `gesture ${g}`);
    assert.equal(A.act('facepalm', 5, {}).armsOver, true, 'a hand on the face is in front of the face');
    assert.equal(A.act('hands-head', 5, {}).armsOver, true);
    assert.equal(A.act('thumbs-up', 5, {}).handR, 'thumb');
    assert.equal(A.act('stop', 5, {}).handR, 'palm');
    assert.equal(A.act('fist', 5, {}).handR, 'fist');
    assert.equal(A.act('beg', 5, {}).armsFront, true, 'beg is another word for open-arms');
    assert.equal(A.act('idle', 5, {}).armsOver, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // --- eyes follow the person looked at; a pair from one person
  assert.match(shotSrc, /if \(target !== undefined && people\[target\] && target !== i\) out\.look = Math\.sign\(spotOfPerson\(target\)\.x - spotOfPerson\(i\)\.x\) \* 0\.7;/);
  assert.match(shotSrc, /const BROWS: Record<string, string> = \{ up: 'shock', sad: 'sad', angry: 'angry', flat: 'determined' \};/);
  assert.match(shotSrc, /const duo = spec\.duo \?\? autoDuo;/);
  assert.match(shotSrc, /\|\| pairIdx\.has\(i\)\) return null;/, 'the two are drawn once, by the pair');
  assert.match(shotSrc, /needs both people standing at an at: \{ u, w \}/);
  // --- things in motion
  assert.match(stage, /how\?: 'put' \| 'throw' \| 'drop' \| 'slide'/);
  assert.match(stage, /const gone = rel\.into \? clamp01\(\(k - 0\.7\) \/ 0\.3\) : 0;/);
  assert.match(stage, /released = gone >= 1 \? null :/);
  assert.match(stage, /const tip = pk \* 112 \* \(y0Sign < 0 \? -1 : 1\);/);
  assert.match(shotSrc, /if \(holdSpec && \(holdSpec\.what !== undefined \|\| orient !== 'along' \|\| level \|\| twoHand \|\| rel \|\| holdSpec\.pour \|\| walksInShot\)\) \{/);
  for (const o of ['bucket', 'glass', 'mic']) { assert.match(objects, new RegExp(`\\n  ${o}: \\(c\\) => \\(`)); assert.match(objects, new RegExp(`HELD_NAMES: HeldName\\[\\] = \\[[^\\]]*'${o}'`)); }
  // --- the agent is told
  const guide = fs.readFileSync('src/orchestrator/director-guide.ts', 'utf8');
  for (const w of ["bathroom gym bar car blank", "act: 'hug', with: 1", "brows: 'up' | 'sad' | 'angry' | 'flat'", "how: 'slide'", "into: true", "pour: { at: 30", "one shot out of four at most"]) assert.ok(guide.includes(w), `guide: ${w}`);
});

test('framing checks after the first launch on the 16 Nov engine: the subject in the frame and not hidden, a low prop under a piece, no cast in a shot', async () => {
  const { framingErrors, castErrors } = await import('../dist/tools/whatif.js');
  const errs = framingErrors({
    S7: [{ kind: 'subject', on: 0, visible: 0, covered: 0, by: -1, handCam: true }],
    S10: [{ kind: 'subject', on: 0, visible: 0.6, covered: 0, by: -1, handCam: false }],
    S11: [{ kind: 'subject', on: 1, visible: 1, covered: 0.48, by: 0 }],
    S5: [{ kind: 'subject', on: 0, visible: 1, covered: 0, by: -1 }, { kind: 'low-prop', prop: 0, piece: 'd2' }],
    S2: [{ kind: 'subject', on: 0, visible: 0.71, covered: 0.3, by: 1 }],
  });
  assert.equal(errs.length, 4, errs.join('\n'));
  assert.match(errs.find((e) => e.startsWith('S7:')), /100 % of the head outside the frame.*written by hand.*on: 0/);
  assert.match(errs.find((e) => e.startsWith('S10:')), /40 % of the head outside/);
  assert.doesNotMatch(errs.find((e) => e.startsWith('S10:')), /written by hand/);
  assert.match(errs.find((e) => e.startsWith('S11:')), /people\[0\] stands nearer the camera and hides the head of people\[1\]/);
  assert.match(errs.find((e) => e.startsWith('S5:')), /on: 'd2'/);
  assert.ok(!errs.some((e) => e.startsWith('S2:')), 'a head 71 % in the frame and 30 % covered passes');
  assert.deepEqual(framingErrors(undefined), []);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-cast-'));
  fs.mkdirSync(path.join(dir, 'shots'));
  fs.writeFileSync(path.join(dir, 'shots', 'S1.tsx'), "export const S1 = shot({ people: [{ who: A, face: 'explain' as never }] });");
  fs.writeFileSync(path.join(dir, 'shots', 'S2.tsx'), "export const S2 = shot({ people: [{ who: A, act: 'slam', pose: x as never }] });");
  const casts = castErrors(dir, ['S1', 'S2', 'S3']);
  assert.equal(casts.length, 1);
  assert.match(casts[0], /^S1: remove "as never" after face: 'explain'/);

  // lot C: a curl that leaves the eye free in profile, a thing laid flat, a narrower wide shot alone in a tall frame
  const viewsSrc = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/views.tsx'), 'utf8');
  assert.match(viewsSrc, /\[-200, -175, -150, -125, -100, -75, -52\]\.map/, 'curls in profile stop above the brow');
  const shotC = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/shot.tsx'), 'utf8');
  assert.match(shotC, /const lay = pr\.flat \? ` skewX\(/);
  assert.match(shotC, /solo && PORTRAIT && size === 'wide' \? c\.width \* 0\.78 : c\.width/);
  assert.match(shotC, /people\.length === 1 && !duo\) : c;/);
  assert.match(fs.readFileSync(path.resolve('src/orchestrator/director-guide.ts'), 'utf8'), /flat: true/);

  // lot D: a place under another name, an id that is not on :8005
  const roomsSrc = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/rooms.tsx'), 'utf8');
  assert.match(roomsSrc, /name = PLACE_ALIASES\[name\] \?\? name;/);
  for (const target of [...roomsSrc.match(/const PLACE_ALIASES[^\n]*/)[0].matchAll(/: '([\w-]+)'/g)].map((m) => m[1])) {
    assert.match(roomsSrc, new RegExp(`\\n  '?${target}'?: \\{`), `alias target ${target} is a real place`);
  }
  assert.match(fs.readFileSync(path.resolve('pipeline/source_import.py'), 'utf8'), /Ids are case-sensitive/);

  // the engine measures, at render time and only when the checker listens
  const shotSrc = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/shot.tsx'), 'utf8');
  assert.match(shotSrc, /globalThis as \{ __whatifFraming\?: unknown\[\] \}\)\.__whatifFraming/);
  assert.match(shotSrc, /framingSink\.push\(\{ kind: 'subject'/);
  assert.match(shotSrc, /framingSink\.push\(\{ kind: 'low-prop'/);
  assert.match(fs.readFileSync(path.resolve('engine-overlay/files/src/engine/rooms.tsx'), 'utf8'), /pieceAt: \(u, w\) =>/);
  const auditSrc = fs.readFileSync(path.resolve('src/tools/whatif.ts'), 'utf8');
  assert.match(auditSrc, /if \(t === key\) sandboxCtx\.__whatifFraming = \[\];/);
  assert.match(auditSrc, /errors\.push\(\.\.\.framingErrors\(parsed\?\.framing\)\);/);
  assert.match(auditSrc, /errors\.push\(\.\.\.castErrors\(src, wanted\)\);/);
});

test('sound after the audio audit: murmur stops with the classroom, sounds read in the code of the shots, one scale for levels, music ducked under words', NEEDS_NUMPY, async () => {
  const { execFileSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-snd-'));
  try {
    const epDir = path.join(dir, 'src', 'episodes', 'ep');
    fs.mkdirSync(path.join(epDir, 'shots'), { recursive: true });
    fs.writeFileSync(path.join(epDir, 'shared.tsx'), "export const SALLE = place('classroom', {});\nexport const ETUDE = place('study', {});\n");
    const S = {
      S1: "shot({ place: SALLE, title: { lines: ['A'] }, people: [{ who: A, walkTo: { u: 0.4, w: 0.4 } }] })",
      S2: "shot({ place: ETUDE, tag: { text: '3 x 5', at: 30 }, people: [{ who: P, vfx: [{ at: 17, kind: 'thought' }] }] })",
      S3: "shot({ place: SALLE, burst: { at: 24 }, people: [{ who: P, vfx: [{ kind: 'shock', at: 20, dur: 9 }], beats: [{ at: 9, act: 'slam' }] }] })",
      S4: "shot({ place: ETUDE, people: [{ who: P, hold: { what: 'glass', release: { at: 12, how: 'throw', dur: 10 } } }] })",
    };
    for (const [id, code] of Object.entries(S)) fs.writeFileSync(path.join(epDir, 'shots', `${id}.tsx`), `export const ${id} = ${code};`);
    const out = execFileSync(
      'python3',
      [
        '-c',
        `
import sys, json, pathlib
import numpy as np
sys.path.insert(0, "pipeline")
import sfx_run as sfx
from shotlist import build_default_sound
ep_dir = pathlib.Path(sys.argv[1])
# the shot list guessed wrong on purpose: S2 "classroom", S3 "study"
shots = [{"id": "S1", "set": "classroom", "accent": "hook-title"}, {"id": "S2", "set": "classroom"}, {"id": "S3", "set": "study"}, {"id": "S4", "set": "study"}]
assert sfx.real_places(ep_dir) == {"S1": "classroom", "S2": "office", "S3": "classroom", "S4": "office"}, sfx.real_places(ep_dir)
tl = {"segments": [{"shot": s["id"], "a": i * 90, "b": (i + 1) * 90} for i, s in enumerate(shots)]}
snd = sfx.auto_sound({}, tl, ep_dir, shots, 0)
ev = snd["events"]
murmur = [e for e in ev if e[1] == "class_murmur"]
assert [(e[0], e[4]) for e in murmur] == [("S1", "S2"), ("S3", "S4")], murmur
assert ["S3+24", "title_boom", 0.34, "peak"] in ev, ev
assert ["S3+20", "gasp", 0.22] in ev and ["S3+15", "door_slam", 0.24] in ev, ev
assert ["S2+30", "counter_tick", 0.18] in ev, ev
assert ["S4+22", "shatter", 0.24] in ev, ev
assert [e[0] for e in ev if e[1] == "step"] == ["S1+3", "S1+16"], ev
# a short shot keeps one sound, the strongest; under three seconds, two; the frames stay in order
assert [e[1] for e in sfx.code_events(ep_dir, {"S3": 40})["S3"]] == ["title_boom"], sfx.code_events(ep_dir, {"S3": 40})
assert [e[1] for e in sfx.code_events(ep_dir, {"S3": 60})["S3"]] == ["door_slam", "title_boom"], sfx.code_events(ep_dir, {"S3": 60})
assert len(sfx.code_events(ep_dir, {"S3": 120})["S3"]) == 3
assert snd["auto"] is True and "shatter" in snd["clips"] and "door_slam" in snd["clips"]
# a long room: the old murmur ran to the end of the ambience group
old_style = build_default_sound([{"id": "S1", "set": "classroom"}, {"id": "S2", "set": "office"}, {"id": "S3", "set": "office"}], -1)
assert [e[4] for e in old_style["events"] if e[1] == "class_murmur"] == ["S2"], old_style["events"]
# music goes down under the words (-7.5 dB default) and comes back in a silence
x = sfx.duck_under_words(np.ones(sfx.SR * 4), [{"w": "a", "s": 0.5, "e": 0.9}, {"w": "b", "s": 1.0, "e": 1.6}, {"w": "c", "s": 3.0, "e": 3.5}])
assert abs(x[int(1.0 * sfx.SR)] - 10 ** (-7.5 / 20)) < 1e-6 and x[int(2.3 * sfx.SR)] == 1.0 and x[int(3.2 * sfx.SR)] < 0.5, (x[int(1.0 * sfx.SR)], x[int(2.3 * sfx.SR)])
print("PY_OK")
`,
        epDir,
      ],
      { encoding: 'utf8' },
    );
    assert.match(out, /PY_OK/);
    const sfxSrc = fs.readFileSync(path.resolve('pipeline/sfx_run.py'), 'utf8');
    assert.match(sfxSrc, /sfx = sfx \* \(0\.98 \/ 0\.52\)/, 'one scale for every episode');
    assert.doesNotMatch(sfxSrc, /write_wav\(pub \/ "sfx\.wav", sfx, 0\.98\)/, 'the track is no longer brought to its own peak');
    assert.match(sfxSrc, /sfx_gain_db = max\(-22\.0, min\(-4\.5, target_sfx_lufs - s_lufs\)\)/);
    assert.match(sfxSrc, /duck_under_words\(sfx, words/);
    assert.match(sfxSrc, /plays in its place/);
    const masterSrc = fs.readFileSync(path.resolve('pipeline/master_run.py'), 'utf8');
    assert.doesNotMatch(masterSrc, /alimiter=/, 'master_run.py no longer limits narrator voice');
    assert.doesNotMatch(masterSrc, /loudnorm=/, 'master_run.py no longer runs loudnorm on narrator voice');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('lot J: a curl climbs off the eye at three-quarter, a short chat fills the phone and stands on the input bar, the guide speaks of repeated gestures', () => {
  const person = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/person.tsx'), 'utf8');
  // the geometry the engine draws, checked on the numbers: the eye of the turned side sits at x = 22 * (1 - 0.28|yaw|) + 30|yaw|, 5 above the head centre
  const m = /deg0 - side \* Math\.min\(1, Math\.abs\(pose\.yaw\)\) \* (\d+)/.exec(person);
  assert.ok(m, 'the lowest curl of the side the head turns to moves with the yaw');
  const lift = Number(m[1]);
  for (const yaw of [0.45, 0.85]) {
    const eyeX = 22 * (1 - 0.28 * yaw) + 30 * yaw;
    const free = (deg) => Math.hypot(Math.cos((deg * Math.PI) / 180) * 54 - eyeX, Math.sin((deg * Math.PI) / 180) * 54 + 5) - 24;
    assert.ok(free(-30) < 7, `yaw ${yaw}: the curl left at -30 degrees sits on the eye (that is the defect)`);
    assert.ok(free(-30 - yaw * lift) >= 7, `yaw ${yaw}: the lifted curl clears the eye, got ${free(-30 - yaw * lift).toFixed(1)}`);
  }
  const shotSrc = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/shot.tsx'), 'utf8');
  assert.match(shotSrc, /clamp\(\(room \* 0\.58\) \/ Math\.max\(1, heightOf\(plain\)\), 1, 1\.85\)/, 'a short conversation grows generously to fill the screen');
  assert.match(shotSrc, /blocks\.length <= 2 && total < room \* 0\.48[\s\S]*headerH \+ fs \* 0\.6 \+ Math\.max\(0, room - total\)/, 'short 1-2 bubble chats center above subtitles while longer chats stand on the input bar');
  assert.match(fs.readFileSync(path.resolve('src/orchestrator/director-guide.ts'), 'utf8'), /A gesture means something once/);
});

test('screenShot: a screen that shows another shot is an insert for the audit, with or without anyone on it', async () => {
  const { shotsAudit } = await import('../dist/tools/whatif.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-screen-'));
  try {
    const slug = 'screen';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    fs.mkdirSync(path.join(dir, 'src', 'engine'), { recursive: true });
    fs.mkdirSync(epDir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'engine', 'shot.tsx'), 'export const shot = () => () => null;\nexport const screenShot = () => () => null;\n');
    const ids = ['S1', 'S2', 'S3', 'S4'];
    fs.writeFileSync(path.join(epDir, 'index.tsx'), `export const screen = defineEpisode("D", { timeline, shots: { ${ids.join(', ')} } });\n`);
    const tl = { fps: 30, total: 240, segments: ids.map((id, i) => ({ shot: id, a: i * 60, b: (i + 1) * 60 })), shots: ids.map((id) => ({ id, len: 60, key: 18 })) };
    const ep = {
      aspect: '9:16',
      script: Array.from({ length: 4 }, (_, i) => ({ beat: `b${i}`, text: 'Une histoire complète en français.' })),
      shots: ids.map((id) => ({ id, size: id === 'S3' || id === 'S4' ? 'close' : 'medium', set: 'bedroom', note: 'action' })),
    };
    fs.writeFileSync(
      path.join(epDir, 'shots.tsx'),
      [
        `export const S1 = shot({ place: BED, cam: 'wide', people: [{ who: A, act: 'explain', beats: [{ at: 18, face: 'worried' }] }] });`,
        `export const S2 = shot({ place: BED, cam: 'medium', people: [{ who: B, act: 'think', beats: [{ at: 20, act: 'shrug' }] }] });`,
        // an empty room on a surveillance monitor, the camera held still: no person, nothing "moves" in the code
        `export const S3 = screenShot({ kind: 'cctv', label: 'CAM 604', live: 'EN DIRECT', show: shot({ place: FLAT, cam: 'wide', move: 'still' }) });`,
        `export const S4 = screenShot({ kind: 'tv', label: 'JT', show: shot({ place: FLAT, cam: 'medium', people: [{ who: A, act: 'idle' }] }) });`,
      ].join('\n'),
    );
    assert.equal(shotsAudit(dir, slug, ep, tl), null, 'a monitor with an empty room and a television with someone on it both pass');
    const engine = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/shot.tsx'), 'utf8');
    assert.match(engine, /export const screenShot = \(spec: ScreenSpec\)/);
    assert.match(engine, /<Show t=\{t\} len=\{len\} f=\{t\} \/>/, 'the screen renders the shot it is given');
    assert.match(fs.readFileSync(path.resolve('src/orchestrator/director-guide.ts'), 'utf8'), /screenShot\(\{ show, kind, label, live, time, back \}\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('lot N: a phone chat is not empty at the key frame, a long stamp fits its box, the photo screen is centred', async () => {
  const { phoneKeyErrors } = await import('../dist/tools/whatif.js');
  const late = `export const S9 = phoneShot({ name: 'Filtre', messages: [{ at: 45, text: 'Connexion' }, { at: 64, text: 'Activée' }] });`;
  assert.match(phoneKeyErrors('S9', late, 45)[0], /S9: the first message of this phoneShot appears at frame 45/);
  assert.deepEqual(phoneKeyErrors('S9', late.replace('at: 45', 'at: 4'), 45), [], 'a first bubble at frame 4 is on the board');
  assert.equal(phoneKeyErrors('S9', late.replace('at: 45', 'at: 20'), 12).length, 1, 'with a key frame at 12, a first bubble at 20 is too late');
  assert.equal(phoneKeyErrors('S9', late.replace('at: 45', 'at: 20'), 40).length, 0, 'with a key frame at 40, frame 20 is in time');
  assert.deepEqual(phoneKeyErrors('S2', `export const S2 = phoneShot({ name: 'A', screen: 'lock', notify: { at: 40, text: 'x' } });`, 18), [], 'a lock screen waits for its banner');
  assert.deepEqual(phoneKeyErrors('S3', `export const S3 = shot({ place: P, people: [{ who: A, beats: [{ at: 50, act: 'nod' }] }] });`, 18), [], 'only phone shots');
  const accents = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/accents.tsx'), 'utf8');
  const m = /mainChars \* \(fs \* ([\d.]+) \+ ([\d.]+)\) \+ (\d+) \+ (\d+)/.exec(accents);
  assert.ok(m, 'the stamp box counts the letter spacing');
  // 'LE MATIN · COULOIR' (18 glyphs) at 34 px, spaced 2.5, starting 58 px into the box: the text must end inside it
  const boxW = 18 * (34 * Number(m[1]) + Number(m[2])) + Number(m[3]) + Number(m[4]);
  assert.ok(58 + 18 * (34 * 0.6 + 2.5) <= boxW - 12, `the text ends at least 12 px before the edge of a ${boxW} px box`);
  const shotSrc = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/shot.tsx'), 'utf8');
  assert.match(shotSrc, /const top = H \* 0\.1 \+ Math\.max\(0, \(H \* 0\.84 - blockH\) \/ 2\);/, 'the photo block is centred in the screen');
});

test('variety: after five shots on a character the list asks for an evocation shot, and the card reviewer gets the figures', async () => {
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync(
    'python3',
    [
      '-c',
      `
import sys, json
sys.path.insert(0, "pipeline")
import shotlist as sl
mk = lambda n, sizes={}: [{"id": f"S{i+1}", "size": sizes.get(i, "medium"), "set": "living", "view": "3/4-left", "move": "track", "note": f"line {i+1}"} for i in range(n)]
# fourteen shots on a character: the 6th and the 12th become evocations, never the last one
a = mk(14)
assert sl.add_evocations(a) == 2, [s["size"] for s in a]
assert [s["id"] for s in a if s.get("evoke")] == ["S6", "S12"], [s["id"] for s in a if s.get("evoke")]
assert a[5]["size"] == "insert" and a[5]["view"] == "front" and a[5]["move"] == "push" and a[5]["note"].startswith("evocation:") and a[5]["note"].endswith("line 6")
# an insert already there starts the count again: nothing to add
b = mk(14, {4: "insert", 9: "insert"})
assert sl.add_evocations(b) == 0, [s["size"] for s in b]
# a short episode is left alone, and so is a shot that carries an accent
assert sl.add_evocations(mk(11)) == 0
c = mk(14); c[5]["accent"] = "tag"
assert sl.add_evocations(c) == 2 and [s["id"] for s in c if s.get("evoke")] == ["S7", "S13"], [s["id"] for s in c if s.get("evoke")]
# the last shot stays on the character
d = mk(12)
assert [s["id"] for s in d if sl.add_evocations(d) is not None and s.get("evoke")] == ["S6"], d
print("PY_OK")
`,
    ],
    { encoding: 'utf8' },
  );
  assert.match(out, /PY_OK/);

  const { varietyFigures } = await import('../dist/orchestrator/reviewer.js');
  const card = (id, who, objects = []) => ({ id, set: 'living', stage: { people: who.map((w) => ({ who: w })), objects, zone: 'sofa' } });
  const mono = varietyFigures([...Array.from({ length: 9 }, (_, i) => card(`S${i + 1}`, ['JULIEN'], ['phone'])), card('S10', []), card('S11', ['JULIEN', 'MARIE'])]);
  assert.equal(mono.longestRun, 9);
  assert.deepEqual([mono.runFrom, mono.runTo], ['S1', 'S9']);
  assert.deepEqual([mono.places, mono.people, mono.topObject], [1, 2, 'phone']);
  assert.ok(mono.topObjectShare > 0.8 && /phone/.test(mono.text) && /S1 à S9/.test(mono.text));
  const varied = varietyFigures([card('S1', ['A']), card('S2', ['B']), card('S3', ['A', 'B']), card('S4', []), card('S5', ['A'])]);
  assert.equal(varied.longestRun, 1, 'a change of people or an empty card starts the series again');
  const src = fs.readFileSync(path.resolve('src/orchestrator/reviewer.ts'), 'utf8');
  assert.match(src, /variety\.longestRun > 6 \|\| variety\.topObjectShare > 0\.4/);
  assert.match(src, /\$\{varietyNote\}/, 'the figures go to the card reviewer');
  assert.match(fs.readFileSync(path.resolve('src/orchestrator/director-guide.ts'), 'utf8'), /Evocation shots\./);
});

test('master: preserves raw voice level intact without loudnorm/alimiter and keeps peaks clean', async () => {
  const { execFileSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-level-'));
  try {
    const slug = 'lvl';
    const outDir = path.join(dir, 'out', slug);
    fs.mkdirSync(outDir, { recursive: true });
    fs.mkdirSync(path.join(dir, 'src', 'episodes', slug), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'episodes', slug, 'episode.json'), JSON.stringify({ id: slug }));
    const bed = '0.05*(0.5+0.5*sin(2*PI*3*t))*gt(sin(2*PI*0.4*t),-0.5)*(sin(2*PI*160*t)+0.6*sin(2*PI*480*t)+0.4*sin(2*PI*1400*t)+0.3*sin(2*PI*2600*t))';
    const thump = 'if(lt(mod(t,4.1),0.3),0.5*sin(2*PI*90*t)*exp(-9*mod(t,4.1)),0)';
    execFileSync(
      'ffmpeg',
      ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=navy:s=320x180:r=30:d=12', '-f', 'lavfi', '-i', `aevalsrc='${bed}+${thump}':s=48000:d=12`, '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', path.join(outDir, `${slug}-raw.mp4`)],
      { stdio: 'pipe' },
    );
    const out = execFileSync('python3', [path.resolve('pipeline/master_run.py'), slug, '--skip-render'], { cwd: dir, encoding: 'utf8' });
    assert.match(out, /voice preserved intact/, 'reports voice preserved intact');
    const rep = JSON.parse(fs.readFileSync(path.join(outDir, 'report.json'), 'utf8'));
    assert.equal(rep.voice_preserved, true);
    assert.ok(rep.lufs > -70 && rep.lufs < -15, `raw level stays intact without forced -14 LUFS boost, got ${rep.lufs}`);
    assert.ok(rep.true_peak_dbtp <= -0.1, `peak stays unclipped, got ${rep.true_peak_dbtp}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('whatif-studio MCP server + stdio bridge: exposes Studio tools, translates host paths, enforces Subagent Reviewer gate & Round 2 delta pack', async () => {
  const { spawn } = await import('node:child_process');
  // The test brings its own skill folder: a machine without WHATIF_SKILL_DIR (or a sibling clone) runs it all the same.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-'));
  const skill = path.join(dir, 'skill');
  fs.mkdirSync(path.join(skill, 'studio', 'src', 'episodes'), { recursive: true });
  fs.writeFileSync(path.join(skill, 'studio', 'package.json'), JSON.stringify({ name: 'studio', private: true }));
  fs.writeFileSync(path.join(skill, 'studio', 'src', 'episodes', 'index.ts'), 'export const EPISODES = [];\n');
  const app = createApp({ ...loadConfig(), dataRoot: dir, dbPath: path.join(dir, 'app.db'), projectsDir: path.join(dir, 'projects'), skillDir: skill });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;

  const spawnBridge = (extraArgs = []) => {
    const proc = spawn('node', [path.resolve('dist/mcp/stdio.js'), ...extraArgs], {
      env: {
        ...process.env,
        WHATIF_PORT: String(port),
        WHATIF_STUDIO_HOST: '127.0.0.1',
        WHATIF_HOST_DATA: dir,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const pending = new Map();
    let stdoutBuf = '';
    proc.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8');
      let nl;
      while ((nl = stdoutBuf.indexOf('\n')) >= 0) {
        const line = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id !== undefined && pending.has(msg.id)) {
          const resolve = pending.get(msg.id);
          pending.delete(msg.id);
          resolve(msg);
        }
      }
    });
    let nextId = 1;
    const callRpc = (method, params = {}) =>
      new Promise((resolve) => {
        const id = nextId++;
        pending.set(id, resolve);
        proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      });
    return { proc, rpc: callRpc };
  };

  const codingBridge = spawnBridge([]);
  const reviewerBridge = spawnBridge(['--role', 'reviewer']);
  const child = codingBridge.proc;
  const rpc = codingBridge.rpc;
  const revRpc = reviewerBridge.rpc;

  try {
    const initRes = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'agy-test', version: '1.0' } });
    assert.equal(initRes.result.serverInfo.name, 'whatif-studio');
    const initRev = await revRpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'agy-reviewer', version: '1.0' } });
    assert.equal(initRev.result.serverInfo.name, 'whatif-reviewer');

    const listRes = await rpc('tools/list');
    const toolNames = listRes.result.tools.map((t) => t.name);
    for (const expected of [
      'whatif_create_project',
      'whatif_run',
      'whatif_episode_pin',
      'whatif_shot_words',
      'whatif_stage_shots',
      'whatif_edit_shot',
      'whatif_write_file',
      'whatif_read_file',
      'whatif_status',
    ]) {
      assert.ok(toolNames.includes(expected), `missing coding MCP tool ${expected}`);
    }
    const revToolNames = (await revRpc('tools/list')).result.tools.map((t) => t.name);
    for (const expected of ['whatif_review_pack', 'whatif_save_review', 'whatif_read_file', 'whatif_status']) {
      assert.ok(revToolNames.includes(expected), `missing reviewer MCP tool ${expected}`);
    }

    // 1. Create project over MCP & check SQLite + hostProjectRoot path translation
    const createRes = await rpc('tools/call', {
      name: 'whatif_create_project',
      arguments: { episode: 'mcp-ep', aspect: '9:16' },
    });
    assert.equal(createRes.result.isError, false, createRes.result.content[0]?.text);
    assert.match(createRes.result.content[0].text, new RegExp(`hostProjectRoot: ${dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/projects/mcp-ep`));
    assert.ok(app.db.getProject('mcp-ep'), 'project registered in Studio SQLite database');

    const projRoot = path.join(dir, 'projects', 'mcp-ep');
    const epDir = path.join(projRoot, 'src', 'episodes', 'mcp-ep');
    const outDir = path.join(projRoot, 'out', 'mcp-ep');
    fs.mkdirSync(path.join(outDir, 'sheets'), { recursive: true });
    fs.mkdirSync(path.join(outDir, 'board'), { recursive: true });
    fs.writeFileSync(path.join(outDir, 'storyboard.jpg'), 'fake-board');
    fs.writeFileSync(path.join(outDir, 'sheets', 'sheet-01.jpg'), 'fake-sheet-1');
    fs.writeFileSync(path.join(outDir, 'board', 'S1.png'), 'fake-s1');

    // Write DIRECTOR.md, shared.tsx & S1 via MCP tools
    const wrDir = await rpc('tools/call', {
      name: 'whatif_write_file',
      arguments: { episode: 'mcp-ep', path: 'src/episodes/mcp-ep/DIRECTOR.md', content: '# Director Plan\nClassroom exam scene in 3 depth layers with Elijah and his professor.\n'.repeat(4) },
    });
    assert.equal(wrDir.result.isError, false);

    await rpc('tools/call', {
      name: 'whatif_write_file',
      arguments: { episode: 'mcp-ep', path: 'src/episodes/mcp-ep/shared.tsx', content: `import { place, cast } from '../../engine';\nconst ROOM = place('classroom');\nconst ELIJAH = cast({ seed: 'elijah', kind: 'masc', skin: 'brown' });\n` },
    });
    const edShot = await rpc('tools/call', {
      name: 'whatif_edit_shot',
      arguments: { episode: 'mcp-ep', id: 'S1', code: `export const S1 = shot({ place: ROOM, cam: 'wide', people: [{ who: ELIJAH, at: { u: 0.5, w: 0.5 }, act: 'explain' }] });` },
    });
    assert.equal(edShot.result.isError, false, edShot.result.content[0]?.text);

    // 2. Render is mechanically blocked until Independent Reviewer subagent runs!
    const blockedRender = await rpc('tools/call', {
      name: 'whatif_run',
      arguments: { episode: 'mcp-ep', step: 'render' },
    });
    assert.equal(blockedRender.result.isError, true);
    assert.match(blockedRender.result.content[0].text, /STOP BEFORE RENDER.*Independent Reviewer subagent/);

    // 3. Round 1 Global Review Pack -> Save failing review (blocking: true) via separated Independent Reviewer bridge
    const pack1 = await revRpc('tools/call', {
      name: 'whatif_review_pack',
      arguments: { episode: 'mcp-ep' },
    });
    assert.equal(pack1.result.isError, false);
    assert.match(pack1.result.content[0].text, /mode=global/);
    assert.match(pack1.result.content[0].text, /sheet-01\.jpg/);
    const packToken1 = /packToken:\s*([0-9a-f]+)/i.exec(pack1.result.content[0].text)?.[1];
    assert.ok(packToken1, 'whatif_review_pack must return server-issued packToken');

    const save1 = await revRpc('tools/call', {
      name: 'whatif_save_review',
      arguments: {
        episode: 'mcp-ep',
        packToken: packToken1,
        pass: false,
        summary: 'S1 lacks cardboard prop.',
        issues: [{ shot: 'S1', severity: 'error', problem: 'Missing giant cheat sheet prop', fix: 'Add hold prop on ELIJAH' }],
        mode: 'global',
      },
    });
    assert.equal(save1.result.isError, false);
    assert.match(save1.result.content[0].text, /CORRECTIONS REQUISES/);

    // 4. Touch S1.tsx + S1.png after review timestamp -> Round 2 automatically switches to High-Res Delta Mode!
    const futureMs = Date.now() + 5_000;
    fs.utimesSync(path.join(epDir, 'shots', 'S1.tsx'), futureMs / 1000, futureMs / 1000);
    fs.utimesSync(path.join(outDir, 'board', 'S1.png'), futureMs / 1000, futureMs / 1000);

    const pack2 = await revRpc('tools/call', {
      name: 'whatif_review_pack',
      arguments: { episode: 'mcp-ep' },
    });
    assert.equal(pack2.result.isError, false, pack2.result.content[0]?.text);
    assert.match(pack2.result.content[0].text, /mode=delta/);
    assert.match(pack2.result.content[0].text, /board\/S1\.png/);
    const packToken2 = /packToken:\s*([0-9a-f]+)/i.exec(pack2.result.content[0].text)?.[1];
    assert.ok(packToken2, 'Round 2 whatif_review_pack must return a fresh packToken');

    const save2 = await revRpc('tools/call', {
      name: 'whatif_save_review',
      arguments: { episode: 'mcp-ep', packToken: packToken2, pass: true, summary: 'S1 fixed cleanly.', issues: [], mode: 'delta' },
    });
    assert.equal(save2.result.isError, false);
    assert.match(save2.result.content[0].text, /VALIDÉ ✓/);
    const savedRev = JSON.parse(fs.readFileSync(path.join(outDir, 'review.json'), 'utf8'));
    assert.equal(savedRev.pass, true);
    assert.equal(savedRev.blocking, false);

    // 3. Every call left its trace in the project: an episode made over MCP can be audited afterwards
    const journal = app.db.listThreads('mcp-ep').find((t) => t.title === 'MCP · journal');
    assert.ok(journal, 'the project has its MCP journal thread');
    const rowsJ = app.db.listMessages(journal.id);
    const callsJ = rowsJ.filter((m) => m.role === 'assistant').map((m) => JSON.parse(m.payload).toolCalls[0]);
    const resultsJ = rowsJ.filter((m) => m.role === 'tool').map((m) => ({ ...JSON.parse(m.payload), content: m.content }));
    assert.equal(callsJ.length, resultsJ.length, 'one result per call');
    assert.deepEqual(callsJ.map((c) => c.id), resultsJ.map((r) => r.toolCallId), 'each result answers its call');
    for (const expected of ['whatif_create_project', 'whatif_write_file', 'whatif_edit_shot', 'whatif_run', 'whatif_review_pack', 'whatif_save_review']) {
      assert.ok(callsJ.some((c) => c.name === expected), `${expected} is in the journal`);
    }
    const refused = resultsJ.find((r) => r.name === 'whatif_run' && r.ok === false);
    assert.ok(refused && refused.content.length > 20, 'the render refused before the review is kept, with its reason');
    assert.ok(resultsJ.every((r) => typeof r.ms === 'number' && r.via === 'mcp'), 'each result says how long it took');
    const longWrite = await rpc('tools/call', {
      name: 'whatif_write_file',
      arguments: { episode: 'mcp-ep', path: 'src/episodes/mcp-ep/NOTES.md', content: 'x'.repeat(9000) },
    });
    assert.equal(longWrite.result.isError, false);
    const lastCall = JSON.parse(app.db.listMessages(journal.id).filter((m) => m.role === 'assistant').pop().payload).toolCalls[0];
    assert.ok(lastCall.args.content.length < 4100 && /\[9000 chars\]$/.test(lastCall.args.content), 'a whole file is not copied into the journal');
  } finally {
    child.kill();
    reviewerBridge.proc.kill();
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a reviewer that does not answer: the call has a deadline, is asked once more, then the chain goes on unreviewed', async () => {
  const { chatWithin, ReviewTimeout, reviewEpisodeBoard, formatReviewFeedback, reviewTimeoutMs } = await import('../dist/orchestrator/reviewer.js');
  assert.equal(reviewTimeoutMs(), 240_000, 'four minutes by default');
  let calls = 0;
  let aborted = 0;
  const silent = {
    label: 'silent',
    model: 'never-answers',
    chat({ signal }) {
      calls++;
      return new Promise((_, reject) => signal?.addEventListener('abort', () => { aborted++; reject(new Error('aborted')); }));
    },
  };
  const t0 = Date.now();
  await assert.rejects(() => chatWithin(silent, [{ role: 'user', content: 'x' }], undefined, 40), ReviewTimeout);
  assert.ok(Date.now() - t0 < 1500 && aborted === 1, 'the silent call is aborted at the deadline');
  // a provider that ignores the abort is left behind all the same
  const deaf = { label: 'deaf', model: 'deaf', chat: () => new Promise(() => {}) };
  await assert.rejects(() => chatWithin(deaf, [{ role: 'user', content: 'x' }], undefined, 40), ReviewTimeout);
  // the user's stop is not a timeout
  const ctl = new AbortController();
  setTimeout(() => ctl.abort(), 20);
  await assert.rejects(() => chatWithin(silent, [{ role: 'user', content: 'x' }], ctl.signal, 5000), (e) => !(e instanceof ReviewTimeout));
  // an answer in time goes through
  assert.equal(await chatWithin({ label: 'ok', model: 'ok', chat: async () => ({ text: 'fine', toolCalls: [] }) }, [], undefined, 500), 'fine');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-revtime-'));
  const prev = process.env.WHATIF_REVIEW_TIMEOUT_MS;
  process.env.WHATIF_REVIEW_TIMEOUT_MS = '40';
  try {
    const epDir = path.join(dir, 'src', 'episodes', 'ep');
    fs.mkdirSync(path.join(epDir, 'shots'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'out', 'ep'), { recursive: true });
    fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify({ id: 'Ep', slug: 'ep', aspect: '16:9', script: [{ text: 'Bonjour.' }], shots: [{ id: 'S1' }] }));
    fs.writeFileSync(path.join(epDir, 'timeline.json'), JSON.stringify({ fps: 30, total: 60, shots: [{ id: 'S1', len: 60 }], segments: [{ shot: 'S1', a: 0, b: 60 }] }));
    fs.writeFileSync(path.join(epDir, 'shots', 'S1.tsx'), 'export const S1 = () => null;');
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), "export { S1 } from './shots/S1';");
    calls = 0;
    const t1 = Date.now();
    const report = await reviewEpisodeBoard(silent, dir, 'ep');
    assert.equal(report.ok, false);
    assert.equal(report.timedOut, true);
    assert.equal(report.pass, false, 'a timed-out review must never falsely pass');
    assert.equal(report.blocking, true, 'a timed-out review fails closed and keeps render blocked');
    assert.equal(calls, 2, 'asked twice, not three times');
    assert.ok(Date.now() - t1 < 3000, `the chain waited ${Date.now() - t1} ms`);
    assert.match(formatReviewFeedback(report, 'ep'), /NON VÉRIFIÉ\. Reviewer indisponible : aucune réponse/);
  } finally {
    if (prev === undefined) delete process.env.WHATIF_REVIEW_TIMEOUT_MS; else process.env.WHATIF_REVIEW_TIMEOUT_MS = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the frame keeps its people: the camera is held on the head of its subject, a head cut by the edge is refused', async () => {
  const { framingErrors } = await import('../dist/tools/whatif.js');
  const errs = framingErrors({
    S4: [{ kind: 'cut', who: 0, visible: 0.55 }, { kind: 'subject', on: 1, visible: 1, covered: 0, by: -1 }],
    S5: [{ kind: 'subject', on: 0, visible: 1, covered: 0, by: -1 }],
  });
  assert.equal(errs.length, 1, errs.join('\n'));
  assert.match(errs[0], /^S4: people\[0\] is cut by the edge of the frame at the key frame \(45 % of the head is out\).*cam: 'ots'/);

  const src = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/shot.tsx'), 'utf8');
  assert.match(src, /const base = keepHeads\(blended\);/, 'the camera goes through keepHeads');
  assert.match(src, /if \(!size \|\| size === 'ots' \|\| size === 'pov' \|\| size === 'establishing' \|\| !people\[camNow\.on\]\) return c;/);
  assert.match(src, /if \(seen > 0\.2 && seen < 0\.65\) framingSink\.push\(\{ kind: 'cut'/);
  assert.match(src, /\(q\.walkTo && !q\.on\)\) return;\n          const o = headOf\(j\);/, 'someone walking in is not a cut head');

  // keepHeads on numbers: the function is lifted out of the source and run on a frame 900 wide
  const body = src.slice(src.indexOf('const keepHeads = '), src.indexOf('const base = keepHeads(blended);'));
  const js = body
    .replace(/\(c: \{ x: number; y: number; zoom: number \}\)/, '(c)')
    .replace(/\(i: number\)/g, '(i)')
    .replace(/\(j: number, x: number\)/, '(j, x)');
  const make = new Function('FRAME', 'camNow', 'people', 'personFramePoint', 'pairIdx', 'yawAt', 'move', 'clamp', `${js}; return keepHeads;`);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const run = (heads, cam, yaws = []) =>
    make({ w: 900, h: 1600 }, { cam: 'wide', on: 0 }, heads.map(() => ({})), (i) => ({ x: heads[i], y: 0, scale: 1 }), new Set(), (i) => yaws[i] ?? 0, 'still', clamp)(cam).x;
  // zoom 1: the frame shows 450 on each side. A subject at 400 with the camera pulled to 1000 is brought back in.
  assert.equal(run([400], { x: 1000, y: 0, zoom: 1 }), 790);
  assert.equal(run([400], { x: 500, y: 0, zoom: 1 }), 500, 'a subject already inside leaves the camera alone');
  // a second head cut by the right edge comes in when both fit
  assert.equal(run([500, 980], { x: 560, y: 0, zoom: 1 }), 590);
  // … and the camera stays on the subject when they do not
  assert.equal(run([500, 1500], { x: 560, y: 0, zoom: 1 }), 560);
  // someone seen from behind (an amorce) is not brought in
  assert.equal(run([500, 980], { x: 560, y: 0, zoom: 1 }, [0, 1.55]), 560);
});

test('beats carry things: hold, vfx and pose in a beat, picking a thing up on a piece, props with from / until', async () => {
  const src = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/shot.tsx'), 'utf8');
  // the type the agents wrote against: two episodes lost 20 minutes on "'hold' does not exist in type 'PersonBeat'"
  const beatType = src.slice(src.indexOf('export type PersonBeat = {'), src.indexOf('/** from frame `at`, the camera changes'));
  assert.match(beatType, /hold\?: PersonSpec\['hold'\] \| \(\{ from\?: string \}/);
  assert.match(beatType, /vfx\?: PersonVfxKind \| Omit<PersonVfxSpec, 'at'>/);
  assert.match(beatType, /pose\?: Record<string, unknown>;/);
  // what is in the hand follows the last beat that says so; null empties it
  assert.match(src, /const holdBeat = \[\.\.\.beatsAll\]\.reverse\(\)\.find\(\(b\) => b\.hold !== undefined && b\.at <= t\);/);
  assert.match(src, /const holdSpec = holdOf\(holdBeat \? holdBeat\.hold \?\? undefined : p\.hold\);/);
  // the arm follows: smart prop defaultAct (or 'hold') when the hand takes, 'idle' when it lets go, unless the beat gives an act
  assert.match(src, /actionName\(b\.act\) \?\? \(b\.hold !== undefined \? \(b\.hold \? bHoldAct : 'idle'\) : undefined\)/);
  // picking up: stand at the piece, reach ten frames before, the thing waits on the piece until the beat
  assert.match(src, /find\(\(b\) => b\.reach\)\?\.reach \?\? pickUpReach\(p\);/);
  assert.equal(src.split('?? pickUpReach(p);').length - 1, 2, 'both the stepping-in and the facing use it');
  assert.match(src, /stageBeats\.push\(\{ at: Math\.max\(0, b\.at - 10\), reach: \{ to: pl\.pointOf\(fromPiece\), side: bHoldSpec\?\.side \?\? \(pickYaw < 0 \? 'L' : 'R'\) \} \}\);/);
  assert.match(src, /if \(!h \|\| typeof fromPiece !== 'string' \|\| !fromPiece \|\| t >= b\.at\) return \[\];/);
  // accents and pose of a beat
  assert.match(src, /at: \(v as \{ at\?: number \}\)\.at \?\? b\.at/);
  assert.match(src, /poseOf\(\{ face: faces\.length \? faces : undefined, pose: p\.pose \}, t, len\), \.\.\.\(beatPose \?\? \{\}\)/);
  // props in time
  assert.match(src, /if \(\(pr\.from !== undefined && t < pr\.from\) \|\| \(pr\.until !== undefined && t >= pr\.until\)\) return null;/);
  const guide = fs.readFileSync(path.resolve('src/orchestrator/director-guide.ts'), 'utf8');
  assert.match(guide, /hold: \{ what: 'keys', from: 'table' \}/);
  assert.match(guide, /until: 40/);
});

// ---------------------------------------------------------------------------------------------------------------------
// The narration is read, corrected or dropped before the voice (Pulsy, 2026-11-19). On 29 published videos, a first
// sentence that is a precise act kept 75.8 % of the viewers against 61.7 % for an explanation.
test('subtitles & music opt-in: sfx_run.py builds timed cues without delivery tags, renders <Subtitles> in 16:9 & 9:16, and gates music on episode.json.music', NEEDS_NUMPY, async () => {
  const { execFileSync } = await import('node:child_process');
  const ts = await import('typescript');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-subs-music-'));
  try {
    const slug = 'subs-ep';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    const pubDir = path.join(dir, 'public', slug);
    const libDir = path.join(dir, 'library', 'sfx');
    fs.mkdirSync(epDir, { recursive: true });
    fs.mkdirSync(pubDir, { recursive: true });
    fs.mkdirSync(libDir, { recursive: true });

    const makeMp3 = (name, freq, secs, amp = 0.25) => {
      execFileSync(
        'ffmpeg',
        ['-y', '-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${secs}:sample_rate=44100`, '-af', `volume=${amp}`, path.join(libDir, `${name}-cached01.mp3`)],
        { stdio: 'pipe' },
      );
    };
    makeMp3('room_tone', 180, 4.0, 0.2);
    makeMp3('music', 330, 5.0, 0.35);
    makeMp3('pop', 660, 0.4, 0.3);
    makeMp3('drone_hit', 110, 1.2, 0.35);
    makeMp3('switch_off', 300, 0.4, 0.3);

    execFileSync(
      'ffmpeg',
      ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=6:sample_rate=44100', '-af', 'volume=0.45', path.join(pubDir, 'voice.wav')],
      { stdio: 'pipe' },
    );

    const words = [
      { w: '[tense]', p: '', s: 0.0, e: 0.05 },
      { w: 'Il', p: '', s: 0.1, e: 0.25 },
      { w: 'arrache', p: '', s: 0.25, e: 0.55 },
      { w: "l'étiquette,", p: ',', s: 0.55, e: 0.9 },
      // pause > 0.35s triggers a cue boundary, and single-word question gets its own cue
      { w: 'Pourquoi', p: '?', s: 1.4, e: 1.8 },
      { w: 'La', p: '', s: 2.0, e: 2.15 },
      { w: 'caisse', p: '', s: 2.15, e: 2.4 },
      { w: 'sonne', p: '', s: 2.4, e: 2.65 },
      { w: 'trois', p: '', s: 2.65, e: 2.9 },
      { w: 'fois', p: '', s: 2.9, e: 3.15 },
      { w: 'devant', p: '', s: 3.15, e: 3.4 },
      { w: 'lui', p: '.', s: 3.4, e: 3.7 },
    ];
    const shots = [
      { id: 'S1', set: 'shop', size: 'insert', note: 'Étiquette sur la boîte' },
      { id: 'S2', set: 'shop', size: 'medium', note: 'À la caisse' },
    ];
    const tlBase = {
      fps: 30,
      total: 180,
      segments: [{ shot: 'S1', a: 0, b: 90 }, { shot: 'S2', a: 90, b: 180 }],
      shots: [{ id: 'S1', len: 90, key: 18 }, { id: 'S2', len: 90, key: 18 }],
      audio: {},
    };
    fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify(words, null, 2));
    fs.writeFileSync(path.join(epDir, 'timeline.json'), JSON.stringify(tlBase, null, 2));

    // 1. Default: subtitles generated, music stays off even if sound.music was written in episode.json
    const baseEp = {
      id: 'SubsEp',
      slug,
      aspect: '9:16',
      shots,
      edit: [{ shot: 'S1' }, { shot: 'S2' }],
      fx: [],
      sound: { auto: true, clips: {}, events: [], music: { clip: 'music' } },
    };
    fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify(baseEp, null, 2));
    execFileSync('python3', [path.resolve('pipeline/sfx_run.py'), slug], { cwd: dir, stdio: 'pipe' });
    const tl1 = JSON.parse(fs.readFileSync(path.join(epDir, 'timeline.json'), 'utf8'));
    assert.equal(tl1.audio.music, undefined, 'sound.music alone never enables music when episode.json.music !== true');
    assert.equal(fs.existsSync(path.join(pubDir, 'music.wav')), false);
    assert.ok(Array.isArray(tl1.subtitles) && tl1.subtitles.length === 7, `expected 7 single-line subtitle cues, got ${JSON.stringify(tl1.subtitles)}`);
    const allSubWords = tl1.subtitles.flatMap((c) => c.words.map((w) => w.w));
    assert.ok(!allSubWords.some((w) => w.includes('tense') || w.includes('[')), 'delivery tags are stripped from subtitles');
    assert.ok(tl1.subtitles.every((c) => c.words.length >= 1 && c.words.length <= 2), 'every subtitle cue has 1 or 2 words');
    assert.deepEqual(tl1.subtitles[0].words.map((w) => w.w), ['Il', 'arrache']);
    assert.deepEqual(tl1.subtitles[1].words.map((w) => w.w), ["l'étiquette,"], 'long word + punctuation p is not duplicated and stays on its own cue');
    assert.deepEqual(tl1.subtitles[2].words.map((w) => w.w), ['Pourquoi?'], 'single-word sentence forms its own cue');
    assert.deepEqual(tl1.subtitles[3].words.map((w) => w.w), ['La', 'caisse']);
    assert.deepEqual(tl1.subtitles[4].words.map((w) => w.w), ['sonne', 'trois']);
    assert.deepEqual(tl1.subtitles[5].words.map((w) => w.w), ['fois', 'devant']);
    assert.deepEqual(tl1.subtitles[6].words.map((w) => w.w), ['lui.']);
    for (let i = 0; i < tl1.subtitles.length - 1; i++) {
      assert.ok(tl1.subtitles[i].b <= tl1.subtitles[i + 1].a, 'consecutive cues never overlap in frames');
    }

    // 2. Transpile & render subtitles.tsx in 9:16 and 16:9 across frames
    const subSrc = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/subtitles.tsx'), 'utf8');
    const transpiled = ts.default.transpileModule(subSrc, {
      compilerOptions: { module: ts.default.ModuleKind.CommonJS, jsx: ts.default.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;
    for (const portrait of [true, false]) {
      const mod = { exports: {} };
      const el = (type, props) => ({ type, props });
      new Function('exports', 'require', 'module', transpiled)(
        mod.exports,
        (id) => {
          if (id === 'react') return { createElement: el };
          if (id === 'react/jsx-runtime') return { jsx: el, jsxs: el };
          if (id === '../studio.config') return { STUDIO: portrait ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 } };
          throw new Error(`unexpected import ${id}`);
        },
        mod,
      );
      const { Subtitles } = mod.exports;
      assert.equal(Subtitles({ tl: tl1, f: 0 }), null, 'no subtitle before first cue');
      const active = Subtitles({ tl: tl1, f: 10 }); // frame 10 (~0.33s): inside cue 0, word "arrache" (a=8, b=16)
      assert.ok(active && active.type === 'div', 'renders lower-third container');
      assert.equal(active.props.style.top, portrait ? '68%' : '76%');
      assert.equal(active.props.style.flexWrap, 'nowrap', 'subtitles never wrap onto a second line');
      assert.equal(active.props.style.whiteSpace, 'nowrap');
      const spans = active.props.children;
      assert.equal(spans.length, 2);
      assert.equal(spans[0].props.style.color, '#F6EFE3', 'spoken word stays cream');
      assert.equal(spans[1].props.style.color, '#FFE27A', 'current word highlights in gold');
      assert.equal(spans[1].props.style.transform, 'scale(1.08)');
      const longCue = { subtitles: [{ a: 0, b: 30, words: [{ w: 'anticonstitutionnellement', a: 0, b: 30 }] }] };
      const shrunk = Subtitles({ tl: longCue, f: 5 });
      if (portrait) {
        assert.ok(shrunk.props.style.fontSize < active.props.style.fontSize, 'very long word shrinks to stay on one line in 9:16');
      }
    }

    // 3. episode.json.music: true (without needing sound.music) lays & ducks music.wav; subtitles: false removes subtitles
    const optEp = { ...baseEp, music: true, subtitles: false, sound: { auto: true, clips: {}, events: [] } };
    fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify(optEp, null, 2));
    execFileSync('python3', [path.resolve('pipeline/sfx_run.py'), slug], { cwd: dir, stdio: 'pipe' });
    const tl2 = JSON.parse(fs.readFileSync(path.join(epDir, 'timeline.json'), 'utf8'));
    assert.equal(tl2.subtitles, undefined, 'subtitles: false removes timeline.subtitles');
    assert.equal(tl2.audio.music, `${slug}/music.wav`, 'episode.json.music: true lays music.wav');
    assert.ok(tl2.audio.musicVol > 0 && tl2.audio.musicVol < tl2.audio.voiceVol, 'music sits under the voice');
    const musicBuf = fs.readFileSync(path.join(pubDir, 'music.wav'));
    const pcm = new Int16Array(musicBuf.buffer, musicBuf.byteOffset + 44, (musicBuf.byteLength - 44) >> 1);
    const rmsSlice = (s0, s1) => {
      const a = Math.floor(s0 * 44100);
      const b = Math.min(pcm.length, Math.floor(s1 * 44100));
      let sum = 0;
      for (let i = a; i < b; i++) sum += (pcm[i] / 32768) ** 2;
      return Math.sqrt(sum / Math.max(1, b - a));
    };
    assert.ok(rmsSlice(2.2, 3.4) < rmsSlice(4.3, 5.4) * 0.72, 'music ducks while words are spoken and rises in the silence after 3.7s');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('opening plan, title lines & opening audit: classifies first sentences, strips hashtags/emojis/trailing function words, and enforces active 0-60f openings', async () => {
  const { execFileSync } = await import('node:child_process');
  const pyCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-py-open-'));
  fs.mkdirSync(path.join(pyCwd, 'src', 'episodes'), { recursive: true });
  fs.writeFileSync(path.join(pyCwd, 'package.json'), '{}');
  let pyOut = '';
  try {
    pyOut = execFileSync(
      'python3',
      [
        '-c',
        `
import sys, json, tempfile
from pathlib import Path
sys.path.insert(0, ${JSON.stringify(path.resolve('pipeline'))})
import shotlist as sl
import source_import as si

def words_of(sentence):
    out = []
    for i, raw in enumerate(sentence.split()):
        w = raw.rstrip(".,!?")
        p = raw[len(w):]
        out.append({"w": w, "p": p, "s": round(i * 0.25, 2), "e": round(i * 0.25 + 0.2, 2)})
    return out

assert sl.opening_plan(words_of("Il a arraché une étiquette de banane sur la boîte."), [0], {})["type"] == "objet"
assert sl.opening_plan(words_of("J'ai reçu un SMS inconnu à trois heures."), [0], {})["type"] == "ecrit"
assert sl.opening_plan(words_of("Elle m'a giflé devant toute la classe."), [0], {})["type"] == "choc"
assert sl.opening_plan(words_of("Ce diamant est dix fois plus grand que ma main."), [0], {})["type"] == "contraste"
weak = sl.opening_plan(words_of("Chaque victoire ajoute dix minutes sur son bras."), [0], {})
assert weak["type"] == "situation" and weak.get("weak") is True, weak
idiom = sl.opening_plan(words_of("Marc a pris la tête de la course tranquillement."), [0], {})
assert idiom["type"] == "situation", idiom

# Sibling projects opening variety note triggers when the 3 latest siblings share the same opening type
with tempfile.TemporaryDirectory() as td:
    base = Path(td)
    cur = base / "p-cur"
    cur.mkdir()
    for idx in range(3):
        ep_f = base / f"p-{idx}" / "src" / "episodes" / f"p-{idx}" / "episode.json"
        ep_f.parent.mkdir(parents=True)
        ep_f.write_text(json.dumps({"opening": {"type": "objet"}}), encoding="utf-8")
    assert "3 latest projects also opened on 'objet'" in sl.opening_variety_note(cur.resolve(), "objet")
    assert sl.opening_variety_note(cur.resolve(), "ecrit") == ""

# Title lines: hashtags/emojis removed, never ending a line on a function word
l1 = si.make_title_lines("Il vole dans un magasin 🍌 #histoirevraie #fyp", "fr")
assert "#" not in " ".join(l1) and "🍌" not in " ".join(l1), l1
for line in l1:
    assert line.split()[-1] not in si.TITLE_FUNCTION_WORDS, l1
l2 = si.make_title_lines("She hid a camera in the kitchen 🔥 #storytime", "en")
for line in l2:
    assert line.split()[-1] not in si.TITLE_FUNCTION_WORDS, l2
print("PY_OPENING_OK")
`,
      ],
      { cwd: pyCwd, encoding: 'utf8' },
    );
  } finally {
    fs.rmSync(pyCwd, { recursive: true, force: true });
  }
  assert.match(pyOut, /PY_OPENING_OK/);

  const { openingErrors, shotsAudit } = await import('../dist/tools/whatif.js');
  const tlShots = [
    { id: 'S1', first: 0, len: 36, size: 'medium' },
    { id: 'S2', first: 36, len: 40, size: 'medium' },
    { id: 'S3', first: 76, len: 50, size: 'insert' },
  ];
  const passiveBodies = {
    S1: `export const S1 = shot({ place: ROOM, cam: 'medium', people: [{ who: A, act: 'talk' }] });`,
    S2: `export const S2 = shot({ place: ROOM, cam: 'close', people: [{ who: B, act: 'idle' }] });`,
    S3: `export const S3 = tabletopShot({ surface: 'desk', items: [{ kind: 'keys' }] });`,
  };
  // Legacy episode without `opening`: untouched
  assert.deepEqual(openingErrors({ shots: [{ id: 'S1', size: 'medium' }] }, tlShots, passiveBodies), []);

  // With `opening`: passive S1+S2 in 0..60f (even though S3 at f:76 is an insert) is refused
  const epOpen = {
    opening: { type: 'objet', why: 'handles an object' },
    shots: [
      { id: 'S1', size: 'medium' },
      { id: 'S2', size: 'medium' },
      { id: 'S3', size: 'insert' },
    ],
  };
  assert.match(openingErrors(epOpen, tlShots, passiveBodies)[0] ?? '', /opening \(objet\): the shots of the first 2 seconds \(S1, S2\) show no insert and no gesture/);

  // Active gesture on S1 or insert on S2 passes
  assert.deepEqual(
    openingErrors(epOpen, tlShots, { ...passiveBodies, S1: `export const S1 = shot({ place: ROOM, cam: 'medium', people: [{ who: A, act: 'point' }] });` }),
    [],
  );
  assert.deepEqual(
    openingErrors(
      { ...epOpen, shots: [{ id: 'S1', size: 'medium' }, { id: 'S2', size: 'insert' }, { id: 'S3', size: 'insert' }] },
      tlShots,
      { ...passiveBodies, S2: `export const S2 = phoneShot({ name: 'Marc', messages: [{ at: 4, text: 'Ouvre' }] });` },
    ),
    [],
  );

  // Title card rules when titleCard: true
  const badTitleEp = {
    ...epOpen,
    titleCard: true,
    title: ['VOLÉ DANS', 'UN MAGASIN 🔥 #choc'],
    shots: [{ id: 'S1', size: 'wide', accent: 'hook-title' }, { id: 'S2', size: 'insert' }, { id: 'S3', size: 'insert' }],
  };
  const titleErrs = openingErrors(badTitleEp, tlShots, {
    ...passiveBodies,
    S1: `export const S1 = shot({ place: ROOM, cam: 'wide', title: { lines: ['VOLÉ DANS', 'UN MAGASIN'] }, people: [{ who: A, act: 'point' }] });`,
  }).join('\n');
  assert.match(titleErrs, /contains a hashtag/);
  assert.match(titleErrs, /contains an emoji/);
  assert.match(titleErrs, /ends on a function word \("DANS"\)/);
  assert.match(titleErrs, /carries the title on a wide establishing shot/);

  // End-to-end shotsAudit surfaces openingErrors
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-open-audit-'));
  try {
    const epDir = path.join(dir, 'src', 'episodes', 'op');
    fs.mkdirSync(path.join(dir, 'src', 'engine'), { recursive: true });
    fs.mkdirSync(epDir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'engine', 'shot.tsx'), 'export const shot = () => () => null;\nexport const tabletopShot = () => () => null;\n');
    fs.writeFileSync(path.join(epDir, 'index.tsx'), 'export const op = defineEpisode("Op", { timeline, shots: { S1, S2, S3 } });\n');
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), Object.values(passiveBodies).join('\n'));
    const tl = { fps: 30, total: 126, segments: [{ shot: 'S1', a: 0, b: 36 }, { shot: 'S2', a: 36, b: 76 }, { shot: 'S3', a: 76, b: 126 }], shots: tlShots.map((s) => ({ ...s, key: 12 })) };
    const auditErr = shotsAudit(dir, 'op', { ...epOpen, aspect: '9:16', script: [{ text: 'Il arrache le ticket.' }] }, tl);
    assert.match(auditErr ?? '', /shots of the first 2 seconds \(S1, S2\) show no insert/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('opening sheet & reviewer batches: board_sheets.py renders opening.jpg with luma, multi-batch review keeps sheet-06 shots, and MCP review pack attaches opening.jpg', async () => {
  const { execFileSync } = await import('node:child_process');
  const { reviewEpisodeBoard } = await import('../dist/orchestrator/reviewer.js');
  const { callMcpTool } = await import('../dist/mcp/service.js');
  const { Db } = await import('../dist/orchestrator/db.js');
  const { Bus } = await import('../dist/orchestrator/bus.js');
  const { loadConfig } = await import('../dist/orchestrator/config.js');
  const { defaultRegistry } = await import('../dist/tools/index.js');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-opening-sheet-'));
  try {
    const slug = 'open-rev';
    const proj = path.join(dir, 'projects', slug);
    const epDir = path.join(proj, 'src', 'episodes', slug);
    const outDir = path.join(proj, 'out', slug);
    fs.mkdirSync(path.join(epDir, 'shots'), { recursive: true });
    fs.mkdirSync(path.join(outDir, 'board'), { recursive: true });
    fs.mkdirSync(path.join(outDir, 'opening'), { recursive: true });

    // Create 49 9:16 PNG stills (7 sheets of 8 shots: S1..S40 on sheets 1..5, S41..S48 on sheet 6, S49 on sheet 7)
    // plus an exact f0000.png render to verify exact-vs-keyframe selection and mean_luma
    execFileSync(
      'python3',
      [
        '-c',
        `
from pathlib import Path
from PIL import Image
out = Path(${JSON.stringify(outDir)})
for i in range(1, 50):
    Image.new("RGB", (540, 960), (40 + (i % 5) * 20, 60, 90)).save(out / "board" / f"S{i}.png")
Image.new("RGB", (540, 960), (200, 180, 140)).save(out / "opening" / "f0000.png")
`,
      ],
      { stdio: 'pipe' },
    );

    const ids = Array.from({ length: 49 }, (_, i) => `S${i + 1}`);
    const tlShots = ids.map((id, i) => ({ id, first: i * 30, len: 30, key: 12, size: i === 0 ? 'insert' : 'medium' }));
    fs.writeFileSync(
      path.join(epDir, 'timeline.json'),
      JSON.stringify({ fps: 30, total: 49 * 30, segments: ids.map((id, i) => ({ shot: id, a: i * 30, b: (i + 1) * 30 })), shots: tlShots }),
    );
    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify({
        id: 'OpenRev',
        slug,
        aspect: '9:16',
        lang: 'fr',
        opening: { type: 'objet', why: 'the person handles an object', sentence: "Il arrache l'étiquette du flacon." },
        script: [{ text: "Il arrache l'étiquette du flacon. Personne ne le voit dans le rayon." }],
        shots: ids.map((id, i) => ({ id, size: i === 0 ? 'insert' : 'medium', set: 'shop', note: `plan ${id}` })),
      }),
    );
    fs.writeFileSync(path.join(epDir, 'DIRECTOR.md'), '# Réalisation\nOuverture sur les mains et le flacon.\n');
    fs.writeFileSync(path.join(epDir, 'shared.tsx'), `export const SHOP = {};\n`);
    for (const id of ids) {
      fs.writeFileSync(path.join(epDir, 'shots', `${id}.tsx`), `export const ${id} = () => <g data-marker="MARKER_${id}" />;\n`);
    }
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), ids.map((id) => `export { ${id} } from './shots/${id}';`).join('\n') + '\n');
    fs.writeFileSync(path.join(epDir, 'index.tsx'), `export const ep = defineEpisode("OpenRev", { timeline, shots: { ${ids.join(', ')} } });\n`);

    const sheetStdout = execFileSync('python3', [path.resolve('pipeline/board_sheets.py'), proj, slug], { encoding: 'utf8' });
    assert.match(sheetStdout, /out\/open-rev\/sheets\/opening\.jpg/);
    const dims = JSON.parse(
      execFileSync(
        'python3',
        ['-c', `import json; from PIL import Image; im = Image.open(${JSON.stringify(path.join(outDir, 'sheets', 'opening.jpg'))}); print(json.dumps([im.width, im.height]))`],
        { encoding: 'utf8' },
      ),
    );
    assert.equal(dims[0], 3 * 360 + 4 * 10, 'opening.jpg lays f:0, f:30, f:60 side by side at 360 px width');

    // Multi-batch reviewEpisodeBoard with opening.jpg: batch 1 gets 5 sheets + opening.jpg (= 6 images),
    // and batch 2 starts at sheet-06 (S41..S48) without dropping sheet-06's shot code!
    const seen = [];
    const provider = {
      model: 'vision-mock',
      label: 'vision-mock',
      async chat({ messages }) {
        seen.push(messages);
        return { text: '{"pass":true,"summary":"Ouverture lisible sans le son.","issues":[]}', toolCalls: [], finishReason: 'stop' };
      },
    };
    const report = await reviewEpisodeBoard(provider, proj, slug);
    assert.equal(report.pass, true);
    assert.equal(seen.length, 2, '7 sheets + opening.jpg split into 2 batches (5+opening, then 2)');
    const b1 = seen[0].find((m) => m.role === 'user');
    const b2 = seen[1].find((m) => m.role === 'user');
    assert.equal(b1.images.length, 6, 'batch 1 holds 5 contact sheets + opening.jpg');
    assert.equal(b2.images.length, 2, 'batch 2 holds sheet-06 and sheet-07');
    assert.match(b1.content, /## 7\. Ouverture sans le son[\s\S]*Il arrache l'étiquette du flacon\./);
    assert.match(b1.content, /planches 1 à 5 sur 7, couvrant S1\.\.S40/);
    assert.match(b2.content, /planches 6 à 7 sur 7, couvrant S41\.\.S49/);
    assert.match(b2.content, /MARKER_S41/, 'sheet-06 shots (S41..S48) are preserved in batch 2 code summary');
    assert.doesNotMatch(b1.content, /MARKER_S41/);
    assert.doesNotMatch(b2.content, /## 7\. Ouverture sans le son/, 'opening sheet is judged once in batch 1');

    // MCP whatif_review_pack also attaches opening.jpg and the opening review block in global mode
    const db = new Db(path.join(dir, 'app.db'));
    db.createProject(slug, slug, proj);
    const config = { ...loadConfig(dir), dataRoot: dir, projectsRoot: path.join(dir, 'projects') };
    const pack = await callMcpTool({ db, bus: new Bus(), config, registry: defaultRegistry(), callerRole: 'reviewer' }, 'whatif_review_pack', { episode: slug });
    assert.equal(pack.ok, true);
    assert.ok(pack.data.relativeImagePaths.includes(`out/${slug}/sheets/opening.jpg`), 'MCP review pack includes opening.jpg');
    assert.match(pack.summary, /## 7\. Ouverture sans le son/);
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rig geometry: 3D arms stay continuous across turns, 360° IK lands within 1px, gestures never silently flip, and shotsAudit forbids blind raw limb angles', async () => {
  const ts = await import('typescript');
  const engDir = path.resolve('engine-overlay/files/src/engine');
  const transpile = (file, extra = '') => {
    const src = fs.readFileSync(path.join(engDir, file), 'utf8') + extra;
    return ts.default.transpileModule(src, {
      compilerOptions: { module: ts.default.ModuleKind.CommonJS, jsx: ts.default.JsxEmit.React, esModuleInterop: true },
    }).outputText;
  };
  const stubEl = (type, props, ...children) => ({ type, props: { ...props, children } });
  const cache = {};
  const load = (name) => {
    if (cache[name]) return cache[name];
    const mod = { exports: {} };
    cache[name] = mod.exports;
    const code = transpile(
      name === 'person' ? 'person.tsx' : name === 'actions' ? 'actions.ts' : name === 'views' ? 'views.tsx' : name === 'hair' ? 'hair.tsx' : name === 'face-parts' ? 'face-parts.tsx' : name === 'wardrobe' ? 'wardrobe.tsx' : `${name}.ts`,
      name === 'person' ? '\nexports.__normalizeLimb = normalizeLimb;\n' : '',
    );
    new Function('exports', 'require', 'module', code)(
      mod.exports,
      (id) => {
        if (id === 'react') return { default: { createElement: stubEl }, createElement: stubEl };
        if (id === './rig') return { C: {}, LOOKS: { pipHood: { skin: '#E8B58C', skinShade: '#C89268', hand: '#E8B58C', jacket: '#274472', jacketShade: '#1B3154', accent: '#E05780', limb: '#274472', line: '#2C2028', shoe: '#23232B', face: '#2C2028', hair: '#3A2A20' } }, basePose: () => ({}) };
        if (id.startsWith('./')) return load(id.slice(2));
        throw new Error(`unexpected import ${id}`);
      },
      mod,
    );
    return mod.exports;
  };
  const P = load('person');
  const A = load('actions');
  const base = {
    x: 0, y: 0, scale: 1, facing: 1, tilt: 0, spin: 0, headTilt: 0, squash: 0, sway: 0,
    expr: 'neutral', blink: 0, look: 0, glasses: 0, handL: 'open', handR: 'open',
    armL: { a: 14, b: 12 }, armR: { a: 14, b: 12 }, legL: { a: 5, b: 0 }, legR: { a: -5, b: 0 },
  };

  // 1. Zero silent angle rewrites or elbow flips across all gestures x 8 yaws
  for (const g of A.GESTURES) {
    for (const yaw of [0, 0.3, 0.45, -0.45, 0.7, 1, -1, 2]) {
      const bits = A.gesture(g, 30, { yaw });
      for (const k of ['armL', 'armR']) {
        const raw = bits[k];
        if (!raw) continue;
        const n = P.__normalizeLimb(raw, false);
        assert.ok(Math.abs(n.a - raw.a) < 0.01 && Math.abs(n.b - raw.b) < 0.01, `${g}@yaw=${yaw} ${k} rewritten: ${JSON.stringify(raw)} -> ${JSON.stringify(n)}`);
      }
    }
  }

  // 2. 360-degree IK hits every reachable target within 1px (including across chest, other hip, behind in profile)
  for (const yaw of [0, 0.45, -0.45, 1, -1]) {
    const pose = { ...base, yaw };
    const sh = P.jointsOf(pose, P.BODIES.adult).armR.root;
    for (const [label, dx, dy] of [
      ['out & down', 60, 60], ['out level', 90, 0], ['up', 0, -90], ['down', 0, 90],
      ['across chest', -60, 20], ['across to face', -40, -70], ['other hip', -50, 60], ['behind', -70, 10],
    ]) {
      const target = { x: sh.x + dx, y: sh.y + dy };
      const arm = P.ikArmOf(pose, target, 'R');
      const hand = P.handOf({ ...pose, armR: arm }, 'R');
      const err = Math.hypot(hand.x - target.x, hand.y - target.y);
      assert.ok(err <= 1.0, `IK yaw=${yaw} "${label}" missed by ${err.toFixed(1)}px`);
    }
  }

  // 3. Turn continuity: no hand teleport (> 16px/step) as yaw sweeps 0 -> 1 in 0.05 steps
  for (const g of ['point', 'open-arms', 'shrug', 'talk', 'stop']) {
    let prev = null;
    for (let i = 0; i <= 20; i++) {
      const yaw = i * 0.05;
      const pose = { ...base, ...A.gesture(g, 30, { yaw }), yaw };
      const j = P.jointsOf(pose, P.BODIES.adult);
      if (prev) {
        for (const k of ['armL', 'armR']) {
          const jump = Math.hypot(j[k].end.x - prev[k].end.x, j[k].end.y - prev[k].end.y);
          assert.ok(jump <= 16, `${g} ${k} jumped ${jump.toFixed(1)}px at yaw=${yaw.toFixed(2)}`);
        }
      }
      prev = j;
    }
  }

  // 4. Puppet v2 proportions & single-source-of-truth limb attachment (never detaches across gestures, yaws, or stances)
  const adultRatio = P.bodyRatioOf('adult');
  const childRatio = P.bodyRatioOf('child');
  assert.ok(adultRatio.ratio >= 0.18 && adultRatio.ratio <= 0.22, `adult head/height ratio ${adultRatio.ratio.toFixed(3)} must be in [0.18, 0.22]`);
  assert.ok(childRatio.ratio > adultRatio.ratio + 0.03, `child ratio (${childRatio.ratio.toFixed(3)}) must be larger than adult (${adultRatio.ratio.toFixed(3)})`);
  const checkAttached = (label, pose) => {
    const j = P.jointsOf(pose, P.BODIES.adult);
    const tf = P.torsoOf(pose, P.BODIES.adult);
    for (const k of ['armL', 'armR', 'legL', 'legR']) {
      for (const pt of [j[k].root, j[k].mid, j[k].end]) {
        assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.y), `${label} ${k} has NaN`);
      }
      const sp = tf.span(j[k].root.y);
      const outside = Math.abs(j[k].root.x - sp.cx) - sp.e;
      assert.ok(outside <= 2.0, `${label} ${k} root detached by ${outside.toFixed(1)}px (x=${j[k].root.x.toFixed(1)}, torso=[${(sp.cx - sp.e).toFixed(1)}, ${(sp.cx + sp.e).toFixed(1)}])`);
    }
    const hR = P.handOf(pose, 'R', P.BODIES.adult);
    const hL = P.handOf(pose, 'L', P.BODIES.adult);
    assert.ok(Math.hypot(hR.x - j.armR.end.x, hR.y - j.armR.end.y) < 0.01, `${label} handOf R mismatch`);
    assert.ok(Math.hypot(hL.x - j.armL.end.x, hL.y - j.armL.end.y) < 0.01, `${label} handOf L mismatch`);
  };
  for (const g of A.GESTURES) {
    for (const yaw of [0, 0.45, -0.45, 1, -1, 2]) {
      checkAttached(`${g}@${yaw}`, { ...base, ...A.gesture(g, 24, { yaw }), yaw });
    }
  }
  for (const st of ['sit', 'kneel', 'crouch', 'floor']) {
    for (const yaw of [0, 0.45, -0.45, 1, -1, 2]) {
      checkAttached(`${st}@${yaw}`, { ...base, ...A.STANCES[st], yaw });
    }
  }

  // 5. shotsAudit forbids hand-written raw arm angles inside shot({ pose: ... })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-raw-limbs-'));
  try {
    const slug = 'raw-limb-ep';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    fs.mkdirSync(epDir, { recursive: true });
    fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify({
      id: 'RawLimb', slug, aspect: '9:16',
      shots: [{ id: 'S1', set: 'living', size: 'medium', note: 'Test' }],
    }));
    fs.writeFileSync(path.join(epDir, 'timeline.json'), JSON.stringify({
      fps: 30, total: 60, segments: [{ shot: 'S1', a: 0, b: 60 }], shots: [{ id: 'S1', len: 60, key: 18 }],
    }));
    fs.writeFileSync(path.join(epDir, 'index.tsx'), 'export { S1 } from "./shots";\n');
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), `
import { cast, place, shot } from '../../engine';
const P = cast({ seed: 'ana' });
const R = place('living', { mood: 'day' });
export const S1 = shot({ place: R, cam: 'medium', people: [{ who: P, at: { u: 0.5, w: 0.45 }, act: 'talk', pose: { armR: { a: -30, b: 40 } } }] });
`);
    const { shotsAudit } = await import('../dist/tools/whatif.js');
    const epObj = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));
    const tlObj = JSON.parse(fs.readFileSync(path.join(epDir, 'timeline.json'), 'utf8'));
    const errText = shotsAudit(dir, slug, epObj, tlObj) ?? '';
    assert.match(errText, /raw limb angles/, `expected raw limb angles error, got: ${errText}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Lots 1-5 — Storytime SFX/mood/music, 10 episode FX, 5 new rooms + night override, objectHeroShot/polaroidShot, semantic subtitles & pre-render audits', async () => {
  const { execFileSync } = await import('node:child_process');
  const ts = (await import('typescript')).default;

  // Lot 1: shotlist.py mood/time detection, 34 new clips, pre-twist music bed & non-paper soft_thud in sfx_run.py
  const pyOut = execFileSync(
    'python3',
    [
      '-c',
      `
import sys, json, tempfile, pathlib
sys.path.insert(0, "pipeline")
import shotlist as sl
import sfx_run as sfx

# 1. Mood & time detection + Storytime SFX pack
ep_horror = {"script": [{"text": "À minuit dans ma chambre un inconnu est sorti du placard avec un couteau."}]}
assert sl.detect_story_mood(ep_horror, []) == "horror"
assert sl.detect_story_time(ep_horror, []) == "night"
ep_warm = {"script": [{"text": "Merci mon amour, je t'aime et j'ai souri toute la soirée."}]}
assert sl.detect_story_mood(ep_warm, []) == "warm"

shots = [
    {"id": "S1", "set": "supermarket", "size": "wide", "note": "Ouverture", "beat": "Au supermarché", "accent": "hook-title"},
    {"id": "S2", "set": "supermarket", "size": "insert", "note": "Le bip de la caisse", "beat": "Scanner le prix"},
    {"id": "S3", "set": "bus", "size": "medium", "note": "Dans le bus", "beat": "Les freins crissent fort"},
    {"id": "S4", "set": "courtroom", "size": "insert", "note": "Photo polaroid sur la table", "beat": "La preuve photo devant le juge"},
    {"id": "S5", "set": "bedroom", "size": "medium", "note": "La porte du placard grince", "beat": "À minuit"},
    {"id": "S6", "set": "bedroom", "size": "close", "note": "Le twist final", "beat": "Révélation"},
]
snd = sl.build_default_sound(shots, 0, [], [], mood="horror")
used = [e[1] for e in snd["events"]]
assert "amb_supermarket" in used and "amb_vehicle" in used and "amb_night_tension" in used, used
assert "cash_beep" in used and "car_brake" in used and "camera_shutter" in used and "door_creak" in used, used
assert "sub_drop" in used, used
assert snd["music"] == {"clip": "bed_tension", "until": "S6-12"}, snd["music"]

# 2. sfx_run.py code_events: non-paper release -> soft_thud (never paper_land), objectHeroShot -> whoosh_fast, polaroidShot -> camera_shutter
with tempfile.TemporaryDirectory() as td:
    epd = pathlib.Path(td)
    (epd / "shots").mkdir()
    (epd / "shots" / "S1.tsx").write_text("export const S1 = shot({ place: R, people: [{ who: A, hold: { what: 'apple', release: { at: 14, how: 'drop' } } }] });")
    (epd / "shots" / "S2.tsx").write_text("export const S2 = objectHeroShot({ label: 'La pomme', children: null });")
    (epd / "shots" / "S3.tsx").write_text("export const S3 = polaroidShot({ subject: 'sleeping', caption: '3h14' });")
    ce = sfx.code_events(epd, {"S1": 90, "S2": 90, "S3": 90})
    assert [e[1] for e in ce["S1"]] == ["soft_thud"], ce["S1"]
    assert [e[1] for e in ce["S2"]] == ["whoosh_fast"], ce["S2"]
    assert [e[1] for e in ce["S3"]] == ["camera_shutter"], ce["S3"]
print("LOT1_OK")
`,
    ],
    { encoding: 'utf8' },
  );
  assert.match(pyOut, /LOT1_OK/);

  // Lot 2 & 3 & 4: engine overlay files check (episode.tsx FX, rooms.tsx 5 rooms + night override, accents.tsx objectHeroShot + polaroidShot subjects, subtitles.tsx semantic colors)
  const engDir = path.resolve('engine-overlay/files/src/engine');
  const epSrc = fs.readFileSync(path.join(engDir, 'episode.tsx'), 'utf8');
  for (const fx of ['punch', 'glitch', 'vignette_pulse', 'freeze', 'blackout', 'whip-left', 'whip-right']) {
    assert.ok(epSrc.includes(`'${fx}'`), `episode.tsx supports FxKind '${fx}'`);
  }

  const roomsSrc = fs.readFileSync(path.join(engDir, 'rooms.tsx'), 'utf8');
  for (const rm of ['bus', 'supermarket', 'courtroom', 'airplane', 'elevator']) {
    assert.match(roomsSrc, new RegExp(`\\n  ${rm}: \\{ mood: `), `rooms.tsx defines recipe '${rm}'`);
  }
  assert.match(roomsSrc, /const moodOverridden = Boolean\(explicitMood && explicitMood !== base\.mood/, 'rooms.tsx prevents daytime recipe palette from clobbering time: night');

  const accentsSrc = fs.readFileSync(path.join(engDir, 'accents.tsx'), 'utf8');
  assert.match(accentsSrc, /export const objectHeroShot\b/);
  assert.match(accentsSrc, /export const SpeedLines\b/);
  assert.match(accentsSrc, /export const SpotlightOverlay\b/);
  assert.match(accentsSrc, /export const AmbientParticles\b/);
  assert.match(accentsSrc, /export type PolaroidSubject = 'sleeping' \| 'door' \| 'couple' \| 'family' \| 'evidence' \| 'silhouette'/);

  // Semantic subtitle color unit check via transpilation
  const subSrc = fs.readFileSync(path.join(engDir, 'subtitles.tsx'), 'utf8');
  assert.match(subSrc, /function semanticColor\(/);
  const subJs = ts.transpileModule(subSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  assert.match(subJs, /#FF5A4A/);
  assert.match(subJs, /#5BE08A/);
  assert.match(subJs, /#FFE27A/);

  // Lot 5: shotsAudit pre-render coherence checks (night mismatch, happy-on-trauma, off-screen 9:16 floor prop) & objectHeroShot recognized as insert
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot5-audit-'));
  try {
    const slug = 'lot5-ep';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    fs.mkdirSync(epDir, { recursive: true });
    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify({
        id: 'Lot5',
        slug,
        aspect: '9:16',
        time: 'night',
        mood: 'horror',
        shots: [
          { id: 'S1', set: 'bedroom', size: 'medium', note: 'Elle hurle de terreur devant le couteau la nuit' },
          { id: 'S2', set: 'bedroom', size: 'insert', note: 'Gros plan sur la clé' },
        ],
      }),
    );
    fs.writeFileSync(
      path.join(epDir, 'timeline.json'),
      JSON.stringify({
        fps: 30,
        total: 120,
        segments: [
          { shot: 'S1', a: 0, b: 60 },
          { shot: 'S2', a: 60, b: 120 },
        ],
        shots: [
          { id: 'S1', len: 60, key: 18 },
          { id: 'S2', len: 60, key: 18 },
        ],
      }),
    );
    fs.writeFileSync(path.join(epDir, 'index.tsx'), 'export { S1, S2 } from "./shots";\n');
    fs.writeFileSync(
      path.join(epDir, 'shots.tsx'),
      `
import { cast, place, shot, objectHeroShot } from '../../engine';
const P = cast({ seed: 'claire' });
const R = place('bedroom');
export const S1 = shot({
  place: R,
  cam: 'medium',
  people: [{ who: P, at: { u: 0.5, w: 0.45 }, act: 'idle', face: 'happy' }],
  props: [{ at: { u: 0.96, w: 0.4 }, node: <circle r={8} /> }],
});
export const S2 = objectHeroShot({ label: 'La clé', children: <circle r={30} /> });
`,
    );
    const { shotsAudit } = await import('../dist/tools/whatif.js');
    const epObj = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));
    const tlObj = JSON.parse(fs.readFileSync(path.join(epDir, 'timeline.json'), 'utf8'));
    const errText = shotsAudit(dir, slug, epObj, tlObj) ?? '';
    assert.match(errText, /S1 sets face: 'happy' on a shock\/distress beat/, `expected happy-on-trauma error, got: ${errText}`);
    assert.match(errText, /S1 places a floor prop at u=0\.96 in 9:16/, `expected 9:16 prop bounds error, got: ${errText}`);
    assert.match(errText, /episode\.json\.time is "night" but none of the place/, `expected night lighting mismatch error, got: ${errText}`);
    assert.doesNotMatch(errText, /S2.*missing|S2.*character/, `objectHeroShot S2 must pass as valid insert, got: ${errText}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Lot 6 — 14 new Storytime environments (indoor & outdoor), architectural wallStyle finishes, upgraded pieces & shotlist location detection', async () => {
  const { execFileSync } = await import('node:child_process');
  const ts = (await import('typescript')).default;

  const roomsSrc = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/rooms.tsx'), 'utf8');
  const newRooms = [
    'hotel', 'hotel-corridor', 'subway', 'cinema', 'airport', 'parking', 'porch', 'laundromat', 'pharmacy',
    'forest', 'beach', 'desert', 'gas-station', 'pool',
  ];
  // 1. Transpile & execute rooms.tsx with lightweight stubs to instantiate EVERY new room across all 4 views + night override
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot6-rooms-'));
  try {
    const reactStub = `export default { createElement: (type, props, ...children) => ({ type, props, children }) };\n`;
    fs.writeFileSync(path.join(tmp, 'react.mjs'), reactStub);
    fs.writeFileSync(path.join(tmp, 'room.mjs'), `
      export const makeRoom = (vp, back) => ({
        vp, back,
        P: (u, v, w) => ({ x: back.x0 + (back.x1 - back.x0) * u, y: back.y0 + (back.y1 - back.y0) * v + w * 180 }),
        Q: (pts) => pts.map(([u, v, w]) => \`\${Math.round(u * 100)},\${Math.round((v + w) * 100)}\`).join(' '),
        s: (w) => 1 + w * 0.5,
      });
      export const Box = (p) => ({ type: 'box', ...p });
    `);
    fs.writeFileSync(path.join(tmp, 'furnish.mjs'), `
      export const RoomShell = (p) => ({ type: 'shell', ...p });
      export const FloorPlant = () => ({ type: 'plant' });
      export const FloorShadow = () => ({ type: 'shadow' });
      export const WallFrame = () => ({ type: 'frame' });
      export const WallClock = () => ({ type: 'clock' });
      export const Pendant = () => ({ type: 'pendant' });
      export const pendantLight = () => [960, 260, 420];
    `);
    fs.writeFileSync(path.join(tmp, 'light.mjs'), `
      export const LightVeil = () => ({ type: 'veil' });
      export const Dust = () => ({ type: 'dust' });
      export const Glow = () => ({ type: 'glow' });
    `);
    fs.writeFileSync(path.join(tmp, 'pieces.mjs'), `
      export const WallBoard = () => ({ type: 'board' });
      export const PinBoard = () => ({ type: 'pinboard' });
    `);
    fs.writeFileSync(path.join(tmp, 'stage.mjs'), `
      export const StageItem = ({ depth, children }) => ({ type: 'stage-item', depth, children });
      export const roomGround = () => ({});
    `);
    let patched = roomsSrc
      .replace(/from '(\.\/[^']+)'/g, (_, spec) => `from '${spec}.mjs'`)
      .replace("import React from 'react';", "import React from './react.mjs';");
    const js = ts.transpileModule(patched, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
    }).outputText;
    fs.writeFileSync(path.join(tmp, 'rooms.mjs'), js);
    const R = await import(path.join(tmp, 'rooms.mjs'));

    for (const name of newRooms) {
      const p = R.place(name);
      assert.ok(p && typeof p.Shell === 'function', `place('${name}') builds cleanly`);
      for (const v of ['front', 'reverse', 'left', 'right']) {
        const pv = p.viewOf(v);
        const shellTree = pv.Shell({ t: 24, id: `${name}_${v}` });
        const itemTrees = pv.items(24);
        assert.ok(shellTree && Array.isArray(itemTrees), `place('${name}').viewOf('${v}') renders without throwing`);
      }
    }
    // Check aliases & night override + wallStyle option
    assert.equal(R.place('foret').outdoor, true);
    assert.equal(R.place('plage').outdoor, true);
    assert.equal(R.place('palier').outdoor, false);
    const nightSuper = R.place('supermarket', { time: 'night', wallStyle: 'tiles' });
    assert.equal(nightSuper.tokens.wall, R.MOODS.night.wall, 'time: night darkens supermarket walls');
    assert.equal(nightSuper.tokens.lamps, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  // 2. Verify shotlist.py auto-detects the new locations & picks matching ambiences
  const pyOut = execFileSync(
    'python3',
    [
      '-c',
      `
import sys
sys.path.insert(0, "pipeline")
import shotlist as sl
for phrase, expected in [
    ("Dans un parking souterrain sombre", "parking"),
    ("Sur le quai du metro ligne 4", "subway"),
    ("Dans la salle de cinema devant l'ecran", "cinema"),
    ("A l'aeroport porte d'embarquement", "airport"),
    ("Dans la foret sombre la nuit", "forest"),
    ("Sur la plage au bord de l'ocean", "beach"),
    ("Dans le desert de Mojave entre les cactus", "desert"),
    ("A la station-service devant la pompe d'essence", "gas-station"),
    ("Au bord de la piscine sur un transat", "pool"),
    ("Dans une laverie devant les machines", "laundromat"),
    ("A la pharmacie avec l'ordonnance", "pharmacy"),
    ("Sur le palier devant la sonnette", "porch"),
]:
    got = sl.resolve_set_name(phrase)
    assert got == expected, f"{phrase!r} -> {got!r} != {expected!r}"
assert sl._ambience_clip_for_set("forest", "horror") == "amb_night_tension"
assert sl._ambience_clip_for_set("subway", "mystery") == "amb_vehicle"
assert sl._ambience_clip_for_set("beach", "warm") == "roof_wind"
print("LOT6_PY_OK")
`,
    ],
    { encoding: 'utf8' },
  );
  assert.match(pyOut, /LOT6_PY_OK/);
});

test('Lot 7 — creative freedom (animated hold/props/tabletop nodes, diary openAt, 11 new actions, closet room, bedroom time:day fix & empty phone/hold guards)', async () => {
  const { execFileSync } = await import('node:child_process');
  const ts = (await import('typescript')).default;

  // 1. All 11 new built-in narrative actions work cleanly via actions.ts
  const actTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot7-acts-'));
  try {
    const actSrc = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/actions.ts'), 'utf8');
    const js = ts.transpileModule(actSrc, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
    fs.writeFileSync(path.join(actTmp, 'actions.mjs'), js);
    const A = await import(path.join(actTmp, 'actions.mjs'));
    for (const name of ['pull', 'lift', 'carry', 'write', 'open-book', 'knock', 'dress', 'hide', 'peek', 'reach', 'take']) {
      const bits = A.act(name, 12, { yaw: 0.45 });
      assert.ok(bits && bits.armR && Number.isFinite(bits.armR.a), `action '${name}' evaluates cleanly`);
    }
    // Custom defineAction works & returns usable ActName
    const customName = A.defineAction('lift-door-custom', { dur: 20, armL: { a: [[0, 40], [1, 75]], b: 50 }, armR: { a: [[0, 40], [1, 75]], b: 50 } });
    assert.ok(A.act(customName, 10).armR.a > 50);
  } finally {
    fs.rmSync(actTmp, { recursive: true, force: true });
  }

  // 2. rooms.tsx: place('bedroom', { time: 'day' }) overrides night default to real day sky & ceiling, and place('closet') renders
  const roomsSrc = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/rooms.tsx'), 'utf8');
  assert.match(roomsSrc, /const moodOverridden = Boolean\(explicitMood && explicitMood !== base\.mood\);/);
  assert.match(roomsSrc, /\n  closet: \{ mood: /);
  assert.match(roomsSrc, /\n  'closet-rail': \{ kind: 'wall'/);

  // 3. accents.tsx: diary with openAt + custom node in tabletopShot; shot.tsx: animated node callbacks on hold & props
  const accentsSrc = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/accents.tsx'), 'utf8');
  assert.match(accentsSrc, /\| 'diary'[\s\S]*\| 'book'[\s\S]*\| 'phone'[\s\S]*\| 'custom'/);
  assert.match(accentsSrc, /openAt\?: number/);
  assert.match(accentsSrc, /if \(it\.node !== undefined\) return typeof it\.node === 'function' \? it\.node\(t, len\) : it\.node;/);
  const shotSrc = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/shot.tsx'), 'utf8');
  assert.match(shotSrc, /const evalNode = \(n: React\.ReactNode \| \(\(t: number, len: number\) => React\.ReactNode\) \| undefined\)/);

  // 4. Guards: empty chat phoneShot (messages: []) rejected, empty-handed act:'hold' rejected, raw limb error hints defineAction
  const { phoneKeyErrors, shotsAudit } = await import('../dist/tools/whatif.js');
  const emptyPhoneErr = phoneKeyErrors('S7', `export const S7 = phoneShot({ who: BOY, name: 'École', screen: 'chat', messages: [], back: ROOM });`, 18);
  assert.equal(emptyPhoneErr.length, 1);
  assert.match(emptyPhoneErr[0], /empty chat \(messages: \[\]\)/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot7-audit-'));
  try {
    const slug = 'lot7-ep';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    fs.mkdirSync(epDir, { recursive: true });
    fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify({
      id: 'Lot7', slug, aspect: '9:16',
      shots: [{ id: 'S1', set: 'bathroom', size: 'close', note: 'Il se change' }],
    }));
    fs.writeFileSync(path.join(epDir, 'timeline.json'), JSON.stringify({
      fps: 30, total: 60, segments: [{ shot: 'S1', a: 0, b: 60 }], shots: [{ id: 'S1', len: 60, key: 18 }],
    }));
    fs.writeFileSync(path.join(epDir, 'index.tsx'), 'export { S1 } from "./shots";\n');
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), `
import { cast, place, shot } from '../../engine';
const BOY = cast({ seed: 'boy' });
const BATH = place('bathroom');
export const S1 = shot({ place: BATH, cam: 'close', people: [{ who: BOY, at: { u: 0.5, w: 0.5 }, act: 'hold', face: 'sad' }] });
`);
    const epObj = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));
    const tlObj = JSON.parse(fs.readFileSync(path.join(epDir, 'timeline.json'), 'utf8'));
    const errText = shotsAudit(dir, slug, epObj, tlObj) ?? '';
    assert.match(errText, /uses act: 'hold' with empty hands/, `expected empty-handed hold error, got: ${errText}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // 5. shotlist.py detects closet (placard) and bathroom (salle de bain)
  const pyOut = execFileSync('python3', ['-c', `
import sys
sys.path.insert(0, "pipeline")
import shotlist as sl
assert sl.resolve_set_name("Il fait aussi ses devoirs dans le placard") == "closet"
assert sl.resolve_set_name("Alors il se change dans la salle de bain") == "bathroom"
print("LOT7_PY_OK")
`], { encoding: 'utf8' });
  assert.match(pyOut, /LOT7_PY_OK/);
});

test('Lot 8 — Agent-directed cutting (plan_shots Option 1), long-video windowing, rhythm/grammar guardrails, stage_shots overrides & Agent-first sfx_run.py', async () => {
  const { execFileSync } = await import('node:child_process');
  const { defaultRegistry } = await import('../dist/tools/index.js');
  const { listMcpTools } = await import('../dist/mcp/service.js');
  const { shotsAudit } = await import('../dist/tools/whatif.js');
  const reg = defaultRegistry();
  assert.ok(reg.get('plan_shots'), 'plan_shots registered in defaultRegistry');
  const mcpNames = listMcpTools(reg).map((t) => t.name);
  assert.ok(mcpNames.includes('whatif_plan_shots'), 'whatif_plan_shots exposed over MCP');

  const mkWords = (phrases, stepSec = 0.25) => {
    const out = [];
    let t = 0;
    for (const phrase of phrases) {
      for (const tok of phrase.split(/\s+/).filter(Boolean)) {
        const m = /^(.+?)([.,;:!?…]+)$/.exec(tok);
        const w = m ? m[1] : tok;
        const p = m ? m[2] : '';
        out.push({ w, p, s: Number(t.toFixed(2)), e: Number((t + stepSec * 0.85).toFixed(2)) });
        t += stepSec;
      }
      t += 0.15;
    }
    return out;
  };

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot8-'));
  try {
    // 1. Short 9:16 episode: shot_words pre-cut script mode + guardrails + plan_shots single call + stage_shots overrides
    const slug = 'short-ep';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    fs.mkdirSync(epDir, { recursive: true });
    const shortWords = mkWords([
      'Ses parents étaient si stricts.',
      'Il cachait son journal secret.',
      'Ils ont fouillé toute sa chambre.',
      'Le garçon retenait son souffle dans le placard.',
      'Sa mère ouvrit la porte brusquement.',
      'Mais le cahier était déjà ailleurs.',
    ], 0.35);
    fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify({
      id: 'ShortEp', slug, aspect: '9:16',
      script: [{ beat: '1', text: shortWords.map((x) => x.w + x.p).join(' ') }],
      shots: [{ id: 'S1', note: 'PLACEHOLDER' }],
    }));
    fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify(shortWords));
    fs.writeFileSync(path.join(epDir, 'timeline.json'), JSON.stringify({ title: 'PLACEHOLDER', fps: 30, total: 300, segments: [{ shot: 'S1', a: 0, b: 300 }], shots: [{ id: 'S1', len: 300 }] }));
    const ctx = { projectId: 'p', projectRoot: dir, dataRoot: dir, skillDir: null, log: () => {} };

    // Pre-cut shot_words auto-switches to script mode when timeline is placeholder
    const swScript = await reg.run('shot_words', { episode: slug }, ctx);
    assert.equal(swScript.ok, true, swScript.summary);
    assert.match(swScript.summary, /INDEXED SCRIPT WORDS/);
    assert.match(swScript.summary, /\[0@0\.0s\] Ses/);

    // Guardrail 1: reject cutting right after an inseparable determiner ("le | journal" or "le | placard")
    const leIdx = shortWords.findIndex((x) => x.w.toLowerCase() === 'le' && shortWords[shortWords.indexOf(x) + 1]?.w.toLowerCase() === 'placard');
    assert.ok(leIdx > 0, 'found "le placard" in test words');
    const badGrammar = await reg.run('plan_shots', {
      episode: slug,
      mood: 'quirky',
      time: 'day',
      music: 'bed_quirky',
      shots: [
        { fromWord: 0, set: 'living', size: 'medium' },
        { fromWord: 5, set: 'bedroom', size: 'close' },
        { fromWord: 10, set: 'bedroom', size: 'wide' },
        { fromWord: leIdx + 1, set: 'closet', size: 'close' },
        { fromWord: shortWords.length - 6, set: 'bedroom', size: 'medium' },
      ],
    }, ctx);
    assert.equal(badGrammar.ok, false, 'cutting after "le" must be rejected');
    assert.match(badGrammar.summary, /cuts right after an inseparable word/i);

    // Guardrail 2: reject shot that is too short (< 0.65s)
    const tooShort = await reg.run('plan_shots', {
      episode: slug,
      shots: [
        { fromWord: 0, set: 'living', size: 'medium' },
        { fromWord: 1, set: 'bedroom', size: 'close' },
        { fromWord: 10, set: 'bedroom', size: 'wide' },
      ],
    }, ctx);
    assert.equal(tooShort.ok, false, '0.35s shot must be rejected');
    assert.match(tooShort.summary, /too short|inseparable/i);

    // Guardrail 3: reject shot > maxShotSec (3.8s for <=30s short clip)
    const tooLong = await reg.run('plan_shots', {
      episode: slug,
      shots: [
        { fromWord: 0, set: 'living', size: 'medium' },
        { fromWord: shortWords.length - 6, set: 'bedroom', size: 'close' },
      ],
    }, ctx);
    assert.equal(tooLong.ok, false, 'overlong shot must be rejected');
    assert.match(tooLong.summary, /too long|too slow/i);

    // Valid Agent-directed plan_shots call with mood, time, music + cutBefore, look, fx, varied moves & custom ElevenLabs sfx prompt
    // 7 shots over ~13.3s = ~27 cuts/min (>= 24 cuts/min for <=30s short clip)
    const starts = [0, 5, 10, 16, 21, 24, 30];
    const okPlan = await reg.run('plan_shots', {
      episode: slug,
      mood: 'quirky',
      time: 'day',
      music: 'bed_quirky',
      cutBefore: 'S7',
      defaultSet: 'bedroom',
      shots: [
        { fromWord: starts[0], set: 'living', size: 'medium', move: 'snap', fx: 'punch', sfx: ['whoosh_fast'] },
        { fromWord: starts[1], set: 'bedroom', size: 'insert', look: 'memory', sfx: [{ at: '+6', clip: 'diary_flip', prompt: 'soft paper diary page flipping in a quiet bedroom', secs: 0.9, vol: 0.34 }] },
        { fromWord: starts[2], set: 'bedroom', size: 'wide', move: 'pan', sfx: [] },
        { fromWord: starts[3], set: 'closet', size: 'close', move: 'still', look: 'tension', fx: 'vignette_pulse', sfx: ['heartbeat_loop'] },
        { fromWord: starts[4], set: 'closet', size: 'close', move: 'pull', sfx: [] },
        { fromWord: starts[5], set: 'closet', size: 'medium, low angle', move: 'whip', fx: { kind: 'shake', at: '+4', len: 10, amp: 9 }, sfx: ['door_creak'] },
        { fromWord: starts[6], set: 'bedroom', size: 'close', move: 'still', look: 'revelation', fx: 'punch', sfx: ['ding'] },
      ],
    }, ctx);
    assert.equal(okPlan.ok, true, okPlan.summary);
    const epAfter = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));
    const tlAfter = JSON.parse(fs.readFileSync(path.join(epDir, 'timeline.json'), 'utf8'));
    assert.equal(epAfter.plannedBy, 'agent');
    assert.equal(epAfter.mood, 'quirky');
    assert.equal(epAfter.time, 'day');
    assert.equal(epAfter.music, true);
    assert.equal(epAfter.sound.music.clip, 'bed_quirky');
    assert.equal(epAfter.sound.music.until, 'S7-12');
    assert.equal(epAfter.shots.length, 7);
    assert.equal(epAfter.shots[3].set, 'closet');
    assert.deepEqual(epAfter.sound.directorClips.diary_flip, ['soft paper diary page flipping in a quiet bedroom', 0.9]);
    assert.ok(epAfter.sound.directorShots.includes('S3'), 'explicit sfx: [] recorded in directorShots for silence');
    assert.equal(tlAfter.shots.length, 7);
    assert.equal(tlAfter.segments[1].look, 'memory');
    assert.equal(tlAfter.fx.length, 4);

    // 2. stage_shots narrative overrides (set, size, look, fx, sfx, mood) cleanly stripped from shot.stage and synced to episode.json + timeline.json
    const staged = await reg.run('stage_shots', {
      episode: slug,
      mood: 'tension',
      cards: epAfter.shots.map((s, idx) => ({
        id: s.id,
        see: `Plan ${s.id} : action concrète détaillée dans la pièce avec mise en scène claire et expressive`,
        subject: `sujet ${s.id}`,
        people: idx === 1 ? [] : [{ who: 'BOY', where: 'centre', does: `effectue un geste narratif précis numéro ${idx + 1}` }],
        objects: idx === 1 ? ['book'] : [],
        change: idx === 0 ? undefined : `nouveau cadrage et position ${idx + 1}`,
        ...(idx === 2 ? { set: 'corridor', size: 'close', look: 'nightmare', fx: 'glitch', sfx: ['sub_drop'] } : {}),
      })),
    }, ctx);
    assert.equal(staged.ok, true, staged.summary);
    const epStaged = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));
    const tlStaged = JSON.parse(fs.readFileSync(path.join(epDir, 'timeline.json'), 'utf8'));
    assert.equal(epStaged.mood, 'tension');
    assert.equal(epStaged.shots[2].set, 'corridor');
    assert.equal(epStaged.shots[2].size, 'close');
    assert.equal(epStaged.shots[2].stage.set, undefined, 'narrative override stripped from stage card');
    assert.equal(epStaged.edit[2].look, 'nightmare');
    assert.equal(tlStaged.segments[2].look, 'nightmare', 'timeline.json look synced after stage_shots override');
    assert.ok(epStaged.fx.some((f) => f.at === 'S3' && f.kind === 'glitch'), 'S3 fx synced');
    assert.ok(epStaged.sound.directorEvents.some((e) => e[0] === 'S3+4' && e[1] === 'sub_drop'), 'S3 sfx synced');

    // 3. Long video (> 280 words, > 150s in 16:9): automatic multi-window shot_words + plan_shots append:true batching
    const longSlug = 'long-ep';
    const longDir = path.join(dir, 'src', 'episodes', longSlug);
    fs.mkdirSync(longDir, { recursive: true });
    const sentenceA = 'Les explorateurs marchaient lentement dans la forêt sombre.';
    const sentenceB = 'Le vent glacial soufflait fort entre les sapins.';
    const longWords = mkWords(Array.from({ length: 48 }, (_, i) => (i % 2 === 0 ? sentenceA : sentenceB)), 0.45); // 48 * 8 = 384 words (~180s)
    fs.writeFileSync(path.join(longDir, 'episode.json'), JSON.stringify({
      id: 'LongEp', slug: longSlug, aspect: '16:9',
      script: [{ beat: '1', text: longWords.map((x) => x.w + x.p).join(' ') }],
      shots: [{ id: 'S1', note: 'PLACEHOLDER' }],
    }));
    fs.writeFileSync(path.join(longDir, 'words.json'), JSON.stringify(longWords));
    const win1 = await reg.run('shot_words', { episode: longSlug, mode: 'script', window: 1 }, ctx);
    assert.equal(win1.ok, true);
    assert.equal(win1.data.totalWindows, 2, '384-word script splits into 2 sentence-aligned windows');
    assert.equal(win1.data.startWord, 0);
    const w1End = win1.data.endWord;
    assert.ok(w1End >= 150 && w1End < longWords.length - 50, `window 1 ends cleanly at word ${w1End}`);

    // Cut cleanly on sentence boundaries across Window 1 with finalize: false -> automatically returns Window 2!
    const sentenceStarts = [0];
    for (let i = 1; i < longWords.length; i++) {
      if (/[.?!]$/.test(String(longWords[i - 1].p ?? ''))) sentenceStarts.push(i);
    }
    const moveCycle = ['snap', 'still', 'pan', 'pull', 'track', 'whip', 'push'];
    const w1Shots = sentenceStarts
      .filter((fw) => fw <= w1End)
      .map((fw, idx) => ({
        fromWord: fw,
        set: 'forest',
        size: idx % 3 === 0 ? 'wide' : idx % 3 === 1 ? 'medium' : 'close',
        move: moveCycle[idx % moveCycle.length],
        ...(idx === 0 ? { fx: 'punch' } : idx === 10 ? { fx: 'vignette_pulse' } : {}),
        ...(idx % 2 === 0 ? { sfx: ['step'] } : {}),
      }));
    const batch1 = await reg.run('plan_shots', {
      episode: longSlug,
      mood: 'mystery',
      time: 'night',
      music: 'bed_mystery',
      finalize: false,
      shots: w1Shots,
    }, ctx);
    assert.equal(batch1.ok, true, batch1.summary);
    assert.equal(batch1.data.finalized, false);
    assert.equal(batch1.data.nextWindow, 2);
    assert.match(batch1.summary, /NEXT WINDOW \(2\/2\)/);

    const w2Shots = sentenceStarts
      .filter((fw) => fw > w1End)
      .map((fw, idx) => ({
        fromWord: fw,
        set: 'forest',
        size: idx % 2 === 0 ? 'close' : 'medium',
        move: moveCycle[(w1Shots.length + idx) % moveCycle.length],
        ...(idx === 0 ? { fx: 'whip-left' } : idx === 8 ? { fx: 'shake' } : {}),
        ...(idx % 2 === 0 ? { sfx: ['whoosh_fast'] } : {}),
      }));
    const batch2 = await reg.run('plan_shots', {
      episode: longSlug,
      append: true,
      finalize: true,
      shots: w2Shots,
    }, ctx);
    assert.equal(batch2.ok, true, batch2.summary);
    assert.equal(batch2.data.finalized, true);
    assert.equal(batch2.data.shots, w1Shots.length + w2Shots.length);
    const longTl = JSON.parse(fs.readFileSync(path.join(longDir, 'timeline.json'), 'utf8'));
    assert.equal(longTl.shots.length, w1Shots.length + w2Shots.length);

    // 4. shotsAudit skips brittle keyword trauma refusal on Agent-planned episodes
    fs.writeFileSync(path.join(epDir, 'index.tsx'), 'export { S1 } from "./shots";\n');
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), `
import { cast, place, shot } from '../../engine';
const BOY = cast({ seed: 'boy' });
const ROOM = place('bedroom', { time: 'day' });
export const S1 = shot({ place: ROOM, cam: 'close', people: [{ who: BOY, at: { u: 0.5, w: 0.5 }, act: 'talk', face: 'happy' }] });
`);
    const agentAudit = shotsAudit(dir, slug, { ...epStaged, shots: [{ id: 'S1', set: 'bedroom', size: 'close', note: 'Elle a hurlé de terreur' }] }, { fps: 30, total: 60, segments: [{ shot: 'S1', a: 0, b: 60 }], shots: [{ id: 'S1', len: 60, key: 18 }] }) ?? '';
    assert.doesNotMatch(agentAudit, /sets face: 'happy' on a shock\/distress beat/, 'Agent-planned episodes skip brittle French/English trauma keyword regex');

    // 5. pipeline/sfx_run.py Agent-First sound assembly: honors directorEvents, directorClips, explicit silence (sfx: []), and music bed without Python note-regex clutter
    const pySfxOut = execFileSync('python3', ['-c', `
import json, sys
from pathlib import Path
sys.path.insert(0, "pipeline")
import sfx_run

ep_dir = Path(${JSON.stringify(epDir)})
ep = json.loads((ep_dir / "episode.json").read_text(encoding="utf-8"))
# Put a trauma/slap keyword in S3's note (which Agent explicitly directed to sub_drop) and a door keyword in S1 (which Agent directed to whoosh_fast)
ep["shots"][0]["note"] = "Elle claque la porte violemment"
ep["shots"][2]["note"] = "Il recoit une gifle énorme"
tl = json.loads((ep_dir / "timeline.json").read_text(encoding="utf-8"))
snd = sfx_run.auto_sound(ep, tl, ep_dir, ep["shots"], -1)
ev_pairs = [(e[0], e[1]) for e in snd["events"] if len(e) < 5]
assert ("S2+6", "diary_flip") in ev_pairs, f"missing custom directorEvent: {ev_pairs}"
assert ("S3+4", "sub_drop") in ev_pairs, f"missing overridden S3 sub_drop: {ev_pairs}"
assert not any(e[0].startswith("S3") and e[1] == "slap_hit" for e in snd["events"]), f"Python regex slap_hit leaked into Agent-directed S3: {ev_pairs}"
assert not any(e[0].startswith("S1") and e[1] == "door_slam" for e in snd["events"]), f"Python regex door_slam leaked into Agent-directed S1: {ev_pairs}"
assert "diary_flip" in snd["clips"], "custom ElevenLabs clip prompt registered in snd.clips"
assert snd["clips"]["diary_flip"][0] == "soft paper diary page flipping in a quiet bedroom"
assert "directorEvents" in snd and "directorClips" in snd, "director metadata preserved across reruns"
print("LOT8_SFX_OK")
`], { encoding: 'utf8' });
    assert.match(pySfxOut, /LOT8_SFX_OK/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Lot 9 — punchy SFX/music mix, move:"snap", anti-push & anti-center-standing guards, home-bathroom, clean closet, diary layout & FR subtitles', async () => {
  const { execFileSync } = await import('node:child_process');
  const { defaultRegistry } = await import('../dist/tools/index.js');
  const { stagingCodeProblems, applyCardAngles } = await import('../dist/tools/staging.js');

  // 1. Engine upgrades: shot.tsx move:'snap', rooms.tsx home-bathroom + clean closet (no center desk), actions.ts asymmetric dress, accents.tsx diary layout
  const shotSrc = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/shot.tsx'), 'utf8');
  assert.match(shotSrc, /'whip' \| 'snap'/);
  assert.match(shotSrc, /move === 'snap' \? 1 \+ 0\.11 \* snapK/);

  const roomsSrc = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/rooms.tsx'), 'utf8');
  assert.match(roomsSrc, /'home-bathroom':/);
  assert.match(roomsSrc, /bathtub:\s*\{/);
  const closetBlock = roomsSrc.slice(roomsSrc.indexOf('closet: {'), roomsSrc.indexOf("'home-bathroom':"));
  assert.doesNotMatch(closetBlock, /w:\s*0\.44/, 'closet must not place a center desk at w:0.44 slicing across characters');

  const actionsSrc = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/actions.ts'), 'utf8');
  const dressBlock = actionsSrc.slice(actionsSrc.indexOf("defineAction('dress'"), actionsSrc.indexOf("defineAction('hide'"));
  assert.match(dressBlock, /armR:\s*\{\s*a:\s*\[\[0,\s*96\]/, 'dress action uses asymmetric collar/hem gesture');

  const accentsSrc = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/accents.tsx'), 'utf8');
  assert.match(accentsSrc, /const edgeFlip = Math\.abs\(coverScaleX\) < 0\.14/);
  assert.match(accentsSrc, /const isBookLike = .*'diary'.*'book'/);

  // 2. plan_shots rejects monotonous slow push + empty fx + empty sfx (the exact zeqhrkq02lg-v3 weakness!)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot9-'));
  try {
    const slug = 'punch-ep';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    fs.mkdirSync(path.join(epDir, 'shots'), { recursive: true });
    const phrases = [
      'Ses parents retirent sa porte.',
      'Il se change dans la salle.',
      'Ils lui imposent leurs règles.',
      'Il révise dans le placard.',
      'Sa mère prend son téléphone.',
      'Il ouvre enfin le journal.',
      'Salut maman pourquoi tu lis.',
    ];
    const words = [];
    let t = 0;
    for (const ph of phrases) {
      for (const tok of ph.split(/\s+/)) {
        const m = /^(.+?)([.,?!]+)$/.exec(tok);
        words.push({ w: m ? m[1] : tok, p: m ? m[2] : '', s: Number(t.toFixed(2)), e: Number((t + 0.28).toFixed(2)) });
        t += 0.32;
      }
      t += 0.1;
    }
    fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify({
      id: 'PunchEp', slug, aspect: '9:16',
      script: [{ beat: '1', text: phrases.join(' ') }],
      shots: [{ id: 'S1', note: 'PLACEHOLDER' }],
    }));
    fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify(words));
    const ctx = { projectId: 'p', projectRoot: dir, dataRoot: dir, skillDir: null, log: () => {} };
    const starts = [0, 5, 11, 16, 21, 26, 31];

    const flatRes = await defaultRegistry().run('plan_shots', {
      episode: slug,
      mood: 'quirky',
      time: 'day',
      music: 'bed_quirky',
      shots: starts.map((fw, i) => ({ fromWord: fw, set: i === 1 ? 'home-bathroom' : 'bedroom', size: 'medium' })),
    }, ctx);
    assert.equal(flatRes.ok, false, 'flat plan with 100% push, 0 fx and 0 sfx must be rejected');
    assert.match(flatRes.summary, /Camera move 'push' is used on/);
    assert.match(flatRes.summary, /Too few episode FX/);
    assert.match(flatRes.summary, /Too few directed SFX/);

    // applyCardAngles injects move: 'snap' cleanly
    fs.writeFileSync(path.join(epDir, 'shots', 'S1.tsx'), `export const S1 = shot({ place: ROOM, cam: 'medium', people: [{ who: BOY, act: 'reach' }] });`);
    applyCardAngles(epDir, [{ id: 'S1', move: 'snap', stage: { angle: 'level' } }]);
    assert.match(fs.readFileSync(path.join(epDir, 'shots', 'S1.tsx'), 'utf8'), /move: 'snap'/);

    // 3. stagingCodeProblems catches dead-center { u:0.5, w:0.5 } monotony, implicit 100% push, 0 low/high angle, 0 depth & <2 micro-VFX on Agent-planned episodes
    const mkCard = (n) => ({
      see: `Plan ${n} dans la chambre avec une mise en scène détaillée et claire`,
      subject: `sujet ${n}`,
      people: [{ who: 'BOY', where: 'chambre', does: `effectue un geste concret ${n}` }],
      objects: [],
      change: `changement ${n}`,
    });
    const agentShots = Array.from({ length: 8 }, (_, i) => ({ id: `S${i + 1}`, fromWord: i * 5, size: 'medium', stage: mkCard(i + 1) }));
    const centerBodies = Object.fromEntries(
      agentShots.map((s, i) => [
        s.id,
        `export const ${s.id} = shot({ place: ROOM, cam: '${i % 2 === 0 ? 'medium' : 'close'}', view: '${i % 2 === 0 ? '3/4-left' : '3/4-right'}', people: [{ who: BOY, at: { u: 0.5, w: 0.5 }, act: 'shrug' }] });`,
      ]),
    );
    const centerErr = stagingCodeProblems(agentShots, centerBodies, true, '9:16').join('\n');
    assert.match(centerErr, /move: 'push' is used in 8\/8 character shots/, 'catches omitted move defaulting 100% to push');
    assert.match(centerErr, /stand dead-center at \{ u: ~0\.5, w: ~0\.5 \}/, 'catches dead-center standing monotony');
    assert.match(centerErr, /0\/8 character shots use angle: 'low' or 'high'/);
    assert.match(centerErr, /0\/8 character shots use depth framing/);
    assert.match(centerErr, /Only 0\/8 shots use visual accents or camera beats/);

    // Varied blocking, moves, angle, depth & micro-VFX passes cleanly with 0 errors
    const variedMoves = ['snap', 'still', 'pan', 'pull', 'still', 'whip', 'track', 'push'];
    const variedBodies = Object.fromEntries(
      agentShots.map((s, i) => [
        s.id,
        `export const ${s.id} = shot({ place: ROOM, cam: '${i === 0 ? 'deep' : i % 2 === 0 ? 'medium' : 'close'}', view: '${i % 2 === 0 ? '3/4-left' : '3/4-right'}', move: '${variedMoves[i]}', ${i === 3 ? "angle: 'low', " : ''}${i === 1 ? "burst: { at: 10 }, " : ''}${i === 5 ? "handheld: true, " : ''}people: [{ who: BOY, ${i % 2 === 0 ? "at: { u: 0.34, w: 0.62 }" : "on: 'seat'"}, act: 'point' }] });`,
      ]),
    );
    assert.deepEqual(stagingCodeProblems(agentShots, variedBodies, true, '9:16'), []);

    // 4. sfx_run.py: French guillemets cleaned in build_subtitles + punchier SFX/music mix settings
    const pyOut = execFileSync('python3', ['-c', `
import sys
sys.path.insert(0, "pipeline")
import sfx_run
subs = sfx_run.build_subtitles([
  {"w": "dit", "p": ":«", "s": 0.0, "e": 0.3},
  {"w": "cacher", "p": ".»", "s": 0.4, "e": 0.8},
], 30, 60)
texts = [w["w"] for c in subs for w in c["words"]]
assert all("«" not in t and "»" not in t for t in texts), f"guillemets leaked in subtitles: {texts}"
assert texts == ["dit:", "cacher."], texts
src = open("pipeline/sfx_run.py", encoding="utf-8").read()
assert "eff_gain = gain * 0.72 if until is not None else min(0.54, gain * 1.75)" in src
assert 'duck_db = float(M.get("duck_db", -4.2))' in src
assert '"music_lu": -9.5' in src
print("LOT9_PY_OK")
`], { encoding: 'utf8' });
    assert.match(pyOut, /LOT9_PY_OK/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Lot 10 — voice-clear SFX ducking, fast --remix-audio, dynamic insert pan-zoom, creative prompts & post-render UI feedback', async () => {
  const { modernSystemPrompt } = await import('../dist/orchestrator/context.js');
  const { SHOT_GUIDE } = await import('../dist/orchestrator/director-guide.js');
  const sfxSrc = fs.readFileSync(path.resolve('pipeline/sfx_run.py'), 'utf8');
  const masterSrc = fs.readFileSync(path.resolve('pipeline/master_run.py'), 'utf8');
  const shotSrc = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/shot.tsx'), 'utf8');
  const accentsSrc = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/accents.tsx'), 'utf8');
  const appJs = fs.readFileSync(path.resolve('web/public/app.js'), 'utf8');

  assert.match(sfxSrc, /target_sfx_lufs = v_lufs \+ float\(L\.get\("sfx_lu", -8\.5\)\)/);
  assert.match(sfxSrc, /duck_under_words\(sfx, words/);
  assert.match(sfxSrc, /m_block = re\.search\(r"\\bmessages:\\s\*\\\[/);
  assert.match(masterSrc, /def remix_audio_into_raw\(/);
  assert.match(masterSrc, /--remix-audio/);
  assert.match(shotSrc, /let msgPulse = 0/);
  assert.match(accentsSrc, /const panX = spec\.push === false/);
  assert.match(accentsSrc, /const xDrift = \(drift - 0\.5\) \* 56/);
  assert.match(modernSystemPrompt(), /Sois créatif et fabrique du sur-mesure/);
  assert.match(modernSystemPrompt(), /--remix-audio/);
  assert.match(SHOT_GUIDE, /Multi-cut montage inside a shot/);
  assert.match(appJs, /feedback-card/);
  assert.match(appJs, /--remix-audio/);
});

test('DA 1 Cinéma Éclat / Crépuscule — theme tokens, cinema subtitles/grain, ceiling depth, Dutch tilt, fine tinted characters & guide cohesion', async () => {
  const ts = await import('typescript');
  const { applyEngineOverlay } = await import('../dist/tools/engine-overlay.js');
  const { SHOT_GUIDE } = await import('../dist/orchestrator/director-guide.js');
  const { reviewerSystemPrompt } = await import('../dist/orchestrator/reviewer.js');

  const engDir = path.resolve('engine-overlay/files/src/engine');

  // 1. Transpile & verify theme.ts helpers (daInk, daShade, daStroke, daMoodFrom, DA_THEME)
  const themeSrc = fs.readFileSync(path.join(engDir, 'theme.ts'), 'utf8');
  const themeJs = ts.default.transpileModule(themeSrc, {
    compilerOptions: { module: ts.default.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const themeMod = { exports: {} };
  new Function('exports', 'require', 'module', themeJs)(themeMod.exports, () => ({}), themeMod);
  const { DA_THEME, daInk, daShade, daHighlight, daStroke, daMoodFrom } = themeMod.exports;
  assert.equal(DA_THEME.name, 'cinema-eclat');
  assert.equal(DA_THEME.strokes.prop, 2.2);
  assert.match(daInk('#E87D55'), /^#[0-9a-f]{6}$/i);
  assert.notEqual(daInk('#E87D55'), daInk('#3A84B8'), 'daInk harmonizes contour colour with shape fill');
  assert.match(daShade('#E87D55', 'drama'), /^#[0-9a-f]{6}$/i);
  assert.match(daHighlight('#3A84B8'), /^#[0-9a-f]{6}$/i);
  const st = daStroke('#D98B4E', 'prop');
  assert.equal(st.strokeWidth, 2.2);
  assert.equal(st.strokeLinejoin, 'round');
  assert.equal(daMoodFrom('dusk'), 'drama');
  assert.equal(daMoodFrom('night'), 'tension');
  assert.equal(daMoodFrom('day'), 'vibrant');

  // 2. Engine overlay installs theme.ts and exports it from index.ts without altering legacy rig..ui ordering
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-da1-'));
  try {
    fs.mkdirSync(path.join(dir, 'src', 'engine'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'engine', 'index.ts'), "export * from './rig';\nexport * from './furnish';\nexport * from './ui';\n");
    const rep = applyEngineOverlay(dir);
    assert.ok(rep.added.includes('src/engine/theme.ts'), 'overlay copies theme.ts');
    const idx = fs.readFileSync(path.join(dir, 'src', 'engine', 'index.ts'), 'utf8');
    assert.match(idx, /export \* from '\.\/ui';\nexport \* from '\.\/theme';/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // 3. Cinema envelope, Noto Serif subtitles, vibrant/drama EPISODE_LOOKS, ceiling depth, Dutch tilt, fine tinted lineart
  const epSrc = fs.readFileSync(path.join(engDir, 'episode.tsx'), 'utf8');
  assert.match(epSrc, /id="epSubScrim"/);
  assert.match(epSrc, /mixBlendMode:\s*'overlay'/);

  const subSrc = fs.readFileSync(path.join(engDir, 'subtitles.tsx'), 'utf8');
  assert.match(subSrc, /Noto Serif/);
  assert.match(subSrc, /fontStyle:\s*'normal'/);

  const accSrc = fs.readFileSync(path.join(engDir, 'accents.tsx'), 'utf8');
  assert.match(accSrc, /\bvibrant:\s*\{/);
  assert.match(accSrc, /\bdrama:\s*\{/);
  assert.match(accSrc, /HAND_FONT = "'Kalam'/);

  const roomsSrc = fs.readFileSync(path.join(engDir, 'rooms.tsx'), 'utf8');
  assert.match(roomsSrc, /ceil_\$\{skySuffix\}/);

  const shotSrc = fs.readFileSync(path.join(engDir, 'shot.tsx'), 'utf8');
  assert.match(shotSrc, /tilt\?: number/);
  assert.match(shotSrc, /rotate\(\$\{tilt\}\)/);

  const wardSrc = fs.readFileSync(path.join(engDir, 'wardrobe.tsx'), 'utf8');
  assert.match(wardSrc, /const SW = 2\.2;/);

  const personSrc = fs.readFileSync(path.join(engDir, 'person.tsx'), 'utf8');
  assert.match(personSrc, /fill="#6A232B"/);

  // 4. Director guide & reviewer enforce DA 1 custom-SVG cohesion
  assert.match(SHOT_GUIDE, /daStroke/);
  assert.match(SHOT_GUIDE, /Cinéma Éclat/);
  assert.match(reviewerSystemPrompt('fr'), /Cinéma Éclat/);
  assert.match(reviewerSystemPrompt('fr'), /daStroke/);

  // 5. 2.5D Multiplane Depth & Volumetric Light Integration (rooms.tsx, stage.tsx, shot.tsx)
  assert.match(roomsSrc, /Atmosphere\?: React\.FC/);
  assert.match(roomsSrc, /const Atmosphere: Placed\['Atmosphere'\]/);
  assert.match(roomsSrc, /mixBlendMode:\s*'screen'/);
  assert.match(roomsSrc, /mixBlendMode:\s*'multiply'/);
  assert.match(roomsSrc, /id: 'fg_d1'/);
  assert.match(roomsSrc, /clipPath=\{`url\(#\$\{id\}_clip\)`\}/);

  const stageSrc = fs.readFileSync(path.join(engDir, 'stage.tsx'), 'utf8');
  assert.match(stageSrc, /export type StageParallax/);
  assert.match(stageSrc, /c\.parallax\.zoomDelta/);
  assert.match(stageSrc, /signed > 0/);
  assert.match(stageSrc, /dir=\{-\(lightDir \?\? 1\) \|\| 1\}/);

  assert.match(shotSrc, /microDollyX/);
  assert.match(shotSrc, /pl\.Atmosphere \? <pl\.Atmosphere/);
  assert.match(shotSrc, /autoRimId/);
  assert.match(shotSrc, /autoFgSpec/);
  assert.match(shotSrc, /subtle\?: boolean/);
});
