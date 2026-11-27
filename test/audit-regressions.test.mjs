import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

test('Issue 3: opening verification relies on cryptographic source+timeline+file signatures (never 2s mtime), blocks stale metadata & missing images, marks unproven captures unverified, and validates real renders', async () => {
  const { readOpeningStatus, reviewEpisodeBoard } = await import('../dist/orchestrator/reviewer.js');
  const { callMcpTool } = await import('../dist/mcp/service.js');
  const { Db } = await import('../dist/orchestrator/db.js');
  const { Bus } = await import('../dist/orchestrator/bus.js');
  const { loadConfig } = await import('../dist/orchestrator/config.js');
  const { defaultRegistry } = await import('../dist/tools/index.js');

  // 3a. Unproven PNGs without manifest.json: marked unverified (verified: false, exactFrames: []), never validated as exact
  const unprovDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-reg-open-unprov-'));
  try {
    const slug = 'unprov-open';
    const epDir = path.join(unprovDir, 'src', 'episodes', slug);
    const outDir = path.join(unprovDir, 'out', slug);
    fs.mkdirSync(path.join(epDir, 'shots'), { recursive: true });
    fs.mkdirSync(path.join(outDir, 'board'), { recursive: true });
    fs.mkdirSync(path.join(outDir, 'opening'), { recursive: true });
    execFileSync(
      'python3',
      [
        '-c',
        `
from pathlib import Path
from PIL import Image
out = Path(${JSON.stringify(outDir)})
Image.new("RGB", (540, 960), (220, 40, 180)).save(out / "board" / "S1.png")
for name in ("f0000.png", "f0030.png", "f0060.png"):
    Image.new("RGB", (540, 960), (180, 160, 120)).save(out / "opening" / name)
`,
      ],
      { stdio: 'pipe' },
    );
    const tlObj = {
      fps: 30,
      total: 90,
      segments: [{ shot: 'S1', a: 0, b: 90, t0: 0, t1: 90 }],
      shots: [{ id: 'S1', first: 0, len: 90, key: 18, size: 'insert' }],
    };
    fs.writeFileSync(path.join(epDir, 'timeline.json'), JSON.stringify(tlObj));
    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify({
        id: 'UnprovOpen',
        slug,
        aspect: '9:16',
        lang: 'fr',
        opening: { type: 'objet', why: 'boîte', sentence: 'Il ouvre la boîte.' },
        script: [{ text: 'Il ouvre la boîte.' }],
        shots: [{ id: 'S1', size: 'insert', set: 'shop', note: 'Boîte' }],
      }),
    );
    fs.writeFileSync(path.join(epDir, 'DIRECTOR.md'), '# Réalisation\nPlan insert.\n');
    fs.writeFileSync(path.join(epDir, 'shared.tsx'), 'export const SHOP = {};\n');
    fs.writeFileSync(path.join(epDir, 'shots', 'S1.tsx'), 'export const S1 = () => <g />;\n');
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), "export { S1 } from './shots/S1';\n");
    fs.writeFileSync(path.join(epDir, 'index.tsx'), 'export const ep = defineEpisode("UnprovOpen", { timeline, shots: { S1 } });\n');

    execFileSync('python3', [path.resolve('pipeline/board_sheets.py'), unprovDir, slug], { stdio: 'pipe' });
    const meta = JSON.parse(fs.readFileSync(path.join(outDir, 'sheets', 'opening.json'), 'utf8'));
    assert.equal(meta.verified, false, 'PNGs without render manifest must NOT be marked verified');
    assert.deepEqual(meta.exactFrames, [], 'PNGs without render manifest must NOT be listed in exactFrames');
    assert.deepEqual(meta.unverifiedFrames, [0, 30, 60]);
    const st = readOpeningStatus(unprovDir, slug, tlObj);
    assert.equal(st.verified, false);
    assert.deepEqual(st.exact, []);
  } finally {
    fs.rmSync(unprovDir, { recursive: true, force: true });
  }

  // 3b. REAL pipeline render -> cryptographic manifest.json + opening.json -> then test:
  //     (i) modified shot source WITHOUT new render + misleading mtimes (future PNGs/metadata, backdated TSX),
  //     (ii) modified timeline.json WITHOUT new render + misleading mtimes,
  //     (iii) deleted opening image (f0030.png) while opening.json & opening.jpg remain on disk!
  const skillDir = path.resolve('../what-if-animation');
  const existingNm = [
    path.join(skillDir, 'studio', 'node_modules'),
    ...(() => {
      try {
        const pd = path.resolve('data/projects');
        return fs.readdirSync(pd).map((d) => path.join(pd, d, 'node_modules'));
      } catch {
        return [];
      }
    })(),
  ].find((c) => fs.existsSync(path.join(c, '@remotion', 'renderer')) && fs.existsSync(path.join(c, 'react-dom')));
  assert.ok(existingNm, 'expected local @remotion/renderer node_modules for real pipeline test');

  const realDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-reg-real-open-'));
  const prevRenderEnv = process.env.WHATIF_RENDER;
  process.env.WHATIF_RENDER = 'local';
  const db = new Db(path.join(realDir, 'app.db'));
  try {
    const slug = 'real-open';
    const projRoot = path.join(realDir, 'projects', slug);
    const registry = defaultRegistry();
    const ctx = {
      projectId: slug,
      projectRoot: projRoot,
      dataRoot: realDir,
      skillDir,
      log: () => {},
      signal: new AbortController().signal,
    };

    const created = await registry.run('whatif_new', { episode: slug, aspect: '9:16', force: true }, ctx);
    assert.equal(created.ok, true, created.summary);
    db.createProject(slug, slug, projRoot);
    if (!fs.existsSync(path.join(projRoot, 'node_modules'))) {
      fs.symlinkSync(existingNm, path.join(projRoot, 'node_modules'), 'junction');
    }

    const epDir = path.join(projRoot, 'src', 'episodes', slug);
    const pubDir = path.join(projRoot, 'public', slug);
    const outDir = path.join(projRoot, 'out', slug);
    fs.mkdirSync(pubDir, { recursive: true });
    execFileSync(
      'ffmpeg',
      ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=240:duration=4.2', '-ar', '44100', '-ac', '1', path.join(pubDir, 'voice.wav')],
      { stdio: 'pipe' },
    );

    const words = [
      { w: 'Paul', p: '', s: 0.05, e: 0.35 },
      { w: 'arrache', p: '', s: 0.35, e: 0.8 },
      { w: 'le', p: '', s: 0.8, e: 1.0 },
      { w: 'ticket', p: '.', s: 1.0, e: 1.4 },
      { w: 'Le', p: '', s: 1.55, e: 1.75 },
      { w: 'vigile', p: '', s: 1.75, e: 2.15 },
      { w: 'tourne', p: '', s: 2.15, e: 2.45 },
      { w: 'la', p: '', s: 2.55, e: 2.75 },
      { w: 'tête', p: '.', s: 2.75, e: 3.15 },
      { w: 'Trop', p: '', s: 3.3, e: 3.6 },
      { w: 'tard', p: '.', s: 3.6, e: 3.95 },
    ];
    fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify(words, null, 2));
    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify(
        {
          id: 'RealOpen',
          slug,
          aspect: '9:16',
          lang: 'fr',
          defaultSet: 'office',
          opening: { type: 'objet', why: 'arrache le ticket', sentence: 'Paul arrache le ticket.' },
          script: [
            { beat: '1', text: 'Paul arrache le ticket.' },
            { beat: '2', text: 'Et si tu pouvais changer chaque prix ?' },
            { beat: '3', text: 'Le vigile tourne la tête de trois degrés par seconde.' },
            { beat: '4', text: 'Trop tard ?' },
          ],
          science: [{ claim: '3 degrés/s', working: '3 * 10 = 30 degrés', source: 'Optique 2020' }],
          shots: [
            { id: 'S1', size: 'insert', set: 'office', key: 18, note: 'Ticket arraché' },
            { id: 'S2', size: 'insert', set: 'office', key: 12, note: 'Badge vert du portique' },
            { id: 'S3', size: 'close', set: 'office', key: 12, note: 'Paul regarde le portique' },
            { id: 'S4', size: 'medium', set: 'office', key: 12, note: 'Le vigile avance' },
          ],
          edit: [
            { shot: 'S1', at: 'f:0' },
            { shot: 'S2', at: 'f:45' },
            { shot: 'S3', at: 'f:75' },
            { shot: 'S4', at: 'f:98' },
          ],
          fx: [],
        },
        null,
        2,
      ),
    );
    const baseTimeline = {
      slug,
      title: 'REAL OPEN',
      fps: 30,
      total: 120,
      segments: [
        { shot: 'S1', a: 0, b: 45, t0: 0, t1: 45, line: 'Paul arrache le ticket.' },
        { shot: 'S2', a: 45, b: 75, t0: 0, t1: 30, line: 'Le vigile tourne' },
        { shot: 'S3', a: 75, b: 98, t0: 0, t1: 23, line: 'la tête.' },
        { shot: 'S4', a: 98, b: 120, t0: 0, t1: 22, line: 'Trop tard.' },
      ],
      shots: [
        { id: 'S1', size: 'insert', key: 18, len: 45, first: 0 },
        { id: 'S2', size: 'insert', key: 12, len: 30, first: 45 },
        { id: 'S3', size: 'close', key: 12, len: 23, first: 75 },
        { id: 'S4', size: 'medium', key: 12, len: 22, first: 98 },
      ],
      fx: [],
      audio: { voice: `${slug}/voice.wav`, voiceVol: 1 },
    };
    fs.writeFileSync(path.join(epDir, 'timeline.json'), JSON.stringify(baseTimeline, null, 2));
    fs.writeFileSync(
      path.join(epDir, 'DIRECTOR.md'),
      '# Réalisation & Mise en Scène\n' +
        '1. Architecture : bureau et portique en profondeur (#1030E0, #E8D018, #E02020, #18C840) avec table centrale et arrière-plan.\n' +
        '2. Casting : Paul (adulte, veste sombre) et le vigile (adulte, uniforme).\n' +
        '3. Découpage : S1 insert sur le ticket qui change d’état entre f:0 et f:30, S2 insert sur le voyant vert à f:60, S3 réaction de Paul, S4 vigile.\n',
    );
    fs.writeFileSync(
      path.join(epDir, 'shared.tsx'),
      `import React from 'react';
import { cast, place } from '../../engine';
export const ROOM = place('office');
export const PAUL = cast({ seed: 'paul', body: 'adult', kind: 'masc', hair: 'short', outfit: ['blazer:navy', 'pants:black'] });
export const GUARD = cast({ seed: 'guard', body: 'adult', kind: 'masc', hair: 'buzz', outfit: ['shirt:cream', 'pants:navy'] });
`,
    );

    const s1CodeOriginal = `export const S1: React.FC<ShotProps> = ({ t }) => {
  const fill = t < 10 ? '#1030E0' : t < 25 ? '#E8D018' : '#E02020';
  return (
    <g>
      <rect x={510} y={-260} width={900} height={1600} fill="#181626" />
      <rect x={590} y={40} width={740} height={1000} rx={24} fill={fill} stroke="#F6EFE3" strokeWidth={12} />
      <line x1={630} y1={540} x2={1290} y2={540} stroke="#0B0816" strokeWidth={14} />
    </g>
  );
};`;
    await registry.run('edit_shot', { episode: slug, id: 'S1', code: s1CodeOriginal }, ctx);
    await registry.run(
      'edit_shot',
      {
        episode: slug,
        id: 'S2',
        code: `export const S2: React.FC<ShotProps> = ({ t }) => (
  <g>
    <rect x={510} y={-260} width={900} height={1600} fill="#14201C" />
    <rect x={590} y={40} width={740} height={1000} rx={24} fill="#18C840" stroke="#F6EFE3" strokeWidth={12} />
    <circle cx={960} cy={820 + (t > 8 ? 20 : 0)} r={60} fill="#0B0816" />
  </g>
);`,
      },
      ctx,
    );
    await registry.run(
      'edit_shot',
      {
        episode: slug,
        id: 'S3',
        code: `export const S3 = shot({
  place: ROOM,
  cam: 'close',
  view: '3/4-left',
  people: [{ who: PAUL, at: { u: 0.5, w: 0.55 }, yaw: 0.35, act: 'point', face: 'worried', beats: [{ at: 8, act: 'hands-head', face: 'shock' }] }],
});`,
      },
      ctx,
    );
    await registry.run(
      'edit_shot',
      {
        episode: slug,
        id: 'S4',
        code: `export const S4 = shot({
  place: ROOM,
  cam: 'deep',
  view: 'reverse',
  people: [
    { who: GUARD, at: { u: 0.38, w: 0.88 }, yaw: 0.4, act: 'point', face: 'angry', beats: [{ at: 8, act: 'stop', face: 'furious' }] },
    { who: PAUL, at: { u: 0.66, w: 0.45 }, yaw: -0.4, act: 'cover-mouth', face: 'scared' },
  ],
});`,
      },
      ctx,
    );

    const stillsRes = await registry.run('whatif_run', { episode: slug, step: 'stills' }, ctx);
    assert.equal(stillsRes.ok, true, stillsRes.summary);
    const boardRes = await registry.run('whatif_run', { episode: slug, step: 'board' }, ctx);
    assert.equal(boardRes.ok, true, boardRes.summary);

    // Proven fresh state: manifest.json & opening.json carry matching timelineSig + sourcesSig, verified === true
    const cleanStatus = readOpeningStatus(projRoot, slug, baseTimeline);
    assert.equal(cleanStatus.verified, true);
    assert.equal(cleanStatus.stale, false);
    assert.deepEqual(cleanStatus.exact, [0, 30, 60]);

    const mcpDeps = {
      db,
      bus: new Bus(),
      config: { ...loadConfig(), dataRoot: realDir, projectsDir: path.join(realDir, 'projects'), skillDir },
      registry,
    };

    // (i) Modify S1.tsx WITHOUT a new render, AND set misleading mtimes:
    //     - Backdate S1.tsx 60s into the past
    //     - Push opening/*.png, manifest.json, opening.json, opening.jpg 60s into the future!
    const s1Path = path.join(epDir, 'shots', 'S1.tsx');
    const origS1Raw = fs.readFileSync(s1Path, 'utf8');
    fs.writeFileSync(s1Path, origS1Raw.replace('#1030E0', '#FF8800'));
    const past = new Date(Date.now() - 60_000);
    const future = new Date(Date.now() + 60_000);
    fs.utimesSync(s1Path, past, past);
    for (const f of [
      path.join(outDir, 'opening', 'f0000.png'),
      path.join(outDir, 'opening', 'f0030.png'),
      path.join(outDir, 'opening', 'f0060.png'),
      path.join(outDir, 'opening', 'manifest.json'),
      path.join(outDir, 'sheets', 'opening.json'),
      path.join(outDir, 'sheets', 'opening.jpg'),
    ]) {
      fs.utimesSync(f, future, future);
    }

    // Even BEFORE re-running board_sheets.py (stale opening.json on disk + misleading future mtime!):
    const staleSrcStatus = readOpeningStatus(projRoot, slug, baseTimeline);
    assert.equal(staleSrcStatus.verified, false, 'modified source must invalidate opening verification regardless of mtime');
    assert.equal(staleSrcStatus.stale, true);
    assert.equal(staleSrcStatus.hasSheet, false, 'stale opening.jpg must not be exposed as current');
    assert.deepEqual(staleSrcStatus.exact, []);

    // Both reviewEpisodeBoard and MCP whatif_save_review({ pass: true }) MUST block validation when opening is stale!
    const blockedBoardRev = await reviewEpisodeBoard(
      {
        model: 'vision-real',
        label: 'vision-real',
        async chat() {
          return { text: '{"pass": true, "summary": "Tout semble bon.", "issues": []}', toolCalls: [] };
        },
      },
      projRoot,
      slug,
    );
    assert.equal(blockedBoardRev.pass, false, 'reviewEpisodeBoard must block pass:true when sources changed without re-rendering');
    assert.equal(blockedBoardRev.openingFrames?.verified, false);
    assert.equal(blockedBoardRev.openingFrames?.stale, true);

    // Forged round/maxRounds without packToken is rejected outright by Lot 6 anti-forgery
    const reviewerMcpDeps = { ...mcpDeps, callerRole: 'reviewer' };
    const forgedMcpSave = await callMcpTool(reviewerMcpDeps, 'whatif_save_review', {
      episode: slug,
      pass: true,
      summary: 'Ouverture validée.',
      issues: [],
      mode: 'global',
      round: 5,
      maxRounds: 2,
    });
    assert.equal(forgedMcpSave.ok, false, 'forged whatif_save_review without packToken/with forged round must be refused');

    // Even WITH a fresh server-issued packToken, stale opening metadata MUST still block pass:true!
    fs.rmSync(path.join(outDir, 'review.json'), { force: true });
    const stalePack = await callMcpTool(reviewerMcpDeps, 'whatif_review_pack', { episode: slug, mode: 'global' });
    assert.equal(stalePack.ok, true, stalePack.summary);
    const blockedMcpSave = await callMcpTool(reviewerMcpDeps, 'whatif_save_review', {
      episode: slug,
      packToken: stalePack.data.packToken,
      pass: true,
      summary: 'Ouverture validée.',
      issues: [],
      mode: 'global',
    });
    assert.equal(blockedMcpSave.ok, true, blockedMcpSave.summary);
    assert.equal(blockedMcpSave.data.pass, false, 'MCP whatif_save_review must block pass:true on stale opening metadata');
    assert.equal(blockedMcpSave.data.blocking, true, 'stale opening must remain blocking');

    // Re-running board_sheets.py (still without re-rendering stills, with future mtime on f*.png!) also detects signature mismatch and removes opening.jpg!
    execFileSync('python3', [path.resolve('pipeline/board_sheets.py'), projRoot, slug], { stdio: 'pipe' });
    assert.equal(fs.existsSync(path.join(outDir, 'sheets', 'opening.jpg')), false, 'board_sheets.py must remove stale opening.jpg on source signature mismatch');
    const staleSheetMeta = JSON.parse(fs.readFileSync(path.join(outDir, 'sheets', 'opening.json'), 'utf8'));
    assert.equal(staleSheetMeta.verified, false);
    assert.deepEqual(staleSheetMeta.exactFrames, []);
    assert.deepEqual(staleSheetMeta.staleFrames, [0, 30, 60]);

    // Restore S1.tsx and rebuild board -> verified again!
    fs.writeFileSync(s1Path, origS1Raw);
    execFileSync('python3', [path.resolve('pipeline/board_sheets.py'), projRoot, slug], { stdio: 'pipe' });
    assert.equal(readOpeningStatus(projRoot, slug, baseTimeline).verified, true);

    // (ii) Modify timeline.json WITHOUT a new render + future mtime on opening artifacts -> must also be detected stale!
    const modifiedTl = { ...baseTimeline, segments: [{ ...baseTimeline.segments[0], b: 35 }, { ...baseTimeline.segments[1], a: 35 }] };
    fs.writeFileSync(path.join(epDir, 'timeline.json'), JSON.stringify(modifiedTl, null, 2));
    fs.utimesSync(path.join(epDir, 'timeline.json'), past, past);
    const staleTlStatus = readOpeningStatus(projRoot, slug, modifiedTl);
    assert.equal(staleTlStatus.verified, false, 'modified timeline.json must invalidate opening verification regardless of mtime');
    assert.equal(staleTlStatus.stale, true);

    // Restore timeline.json -> verified again
    fs.writeFileSync(path.join(epDir, 'timeline.json'), JSON.stringify(baseTimeline, null, 2));
    assert.equal(readOpeningStatus(projRoot, slug, baseTimeline).verified, true);

    // (iii) Delete an opening image (`f0030.png`) AFTER `opening.json` and `opening.jpg` were generated:
    //       stale `opening.json` still claims exactFrames=[0,30,60], readOpeningStatus & save_review must catch missing image!
    fs.unlinkSync(path.join(outDir, 'opening', 'f0030.png'));
    const missingImgStatus = readOpeningStatus(projRoot, slug, baseTimeline);
    assert.equal(missingImgStatus.verified, false, 'deleted f0030.png must invalidate opening.json');
    assert.equal(missingImgStatus.stale, true);
    assert.equal(missingImgStatus.hasSheet, false);
    assert.equal(missingImgStatus.reason, 'missing_or_corrupted_opening_image');

    fs.rmSync(path.join(outDir, 'review.json'), { force: true });
    const missingPack = await callMcpTool(reviewerMcpDeps, 'whatif_review_pack', { episode: slug, mode: 'global' });
    assert.equal(missingPack.ok, true, missingPack.summary);
    const blockedMissingImg = await callMcpTool(reviewerMcpDeps, 'whatif_save_review', {
      episode: slug,
      packToken: missingPack.data.packToken,
      pass: true,
      summary: 'Validé.',
      issues: [],
      mode: 'global',
    });
    assert.equal(blockedMissingImg.ok, true, blockedMissingImg.summary);
    assert.equal(blockedMissingImg.data.pass, false, 'missing opening image must block validation');
    assert.equal(blockedMissingImg.data.blocking, true);

    // (iv) CRITICAL: Mutation DURING `render_run.mjs` execution (NOT after!):
    //      First restore a clean verified render so `out/<slug>/opening/manifest.json` exists on disk,
    //      then spawn `render_run.mjs` and mutate `shots/S1.tsx` (and then `timeline.json`) LIVE while `render_run.mjs`
    //      is rendering stills (after bundling finished, before opening frames/manifest complete).
    //      `render_run.mjs` MUST detect `preBundleSigs !== postRenderSigs`, ERASE `manifest.json`, and exit non-zero (`ok: false`)!
    const cleanRerender = await registry.run('whatif_run', { episode: slug, step: 'stills' }, ctx);
    assert.equal(cleanRerender.ok, true, cleanRerender.summary);
    const cleanBoard2 = await registry.run('whatif_run', { episode: slug, step: 'board' }, ctx);
    assert.equal(cleanBoard2.ok, true, cleanBoard2.summary);
    const manifestPath = path.join(outDir, 'opening', 'manifest.json');
    assert.equal(fs.existsSync(manifestPath), true, 'precondition: manifest.json exists before mid-render mutation test');
    assert.equal(readOpeningStatus(projRoot, slug, baseTimeline).verified, true);

    const runRenderMutatingMidFlight = (mutateFn) =>
      new Promise((resolve) => {
        const child = spawn(
          'node',
          [path.resolve('pipeline/render_run.mjs'), '--mode', 'stills', '--slug', slug, '--scale', '0.5'],
          { cwd: projRoot, stdio: ['ignore', 'pipe', 'pipe'] },
        );
        let stdout = '';
        let stderr = '';
        let lineBuf = '';
        let mutatedDuringRender = false;
        let resultAfterMutation = false;

        child.stdout.on('data', (chunk) => {
          const text = chunk.toString('utf8');
          stdout += text;
          lineBuf += text;
          let nl;
          while ((nl = lineBuf.indexOf('\n')) >= 0) {
            const line = lineBuf.slice(0, nl).trim();
            lineBuf = lineBuf.slice(nl + 1);
            if (!mutatedDuringRender && line.startsWith('PROGRESS_JSON:')) {
              const prog = JSON.parse(line.slice('PROGRESS_JSON:'.length));
              // Mutate right after bundling finishes / first still starts rendering — strictly DURING the active render!
              if (prog.stage === 'stills' && prog.done >= 1) {
                mutateFn();
                mutatedDuringRender = true;
              }
            } else if (mutatedDuringRender && line.startsWith('RESULT_JSON:')) {
              resultAfterMutation = true;
            }
          }
        });
        child.stderr.on('data', (chunk) => {
          stderr += chunk.toString('utf8');
        });
        child.on('close', (code) => {
          const resLine = stdout
            .split('\n')
            .map((l) => l.trim())
            .filter((l) => l.startsWith('RESULT_JSON:'))
            .pop();
          const payload = resLine ? JSON.parse(resLine.slice('RESULT_JSON:'.length)) : null;
          resolve({ code, stdout, stderr, payload, mutatedDuringRender, resultAfterMutation });
        });
      });

    // Mid-render mutation #1: mutate `shots/S1.tsx` while stills are actively rendering
    const midSrcRun = await runRenderMutatingMidFlight(() => {
      fs.writeFileSync(s1Path, origS1Raw.replace('#1030E0', '#00CCAA'));
    });
    assert.equal(midSrcRun.mutatedDuringRender, true, 'mutation must occur while render_run.mjs is actively rendering');
    assert.equal(midSrcRun.resultAfterMutation, true, 'RESULT_JSON must be emitted after mid-render mutation');
    assert.equal(midSrcRun.code, 1, 'render_run.mjs must exit with code 1 when sources mutate during render');
    assert.equal(midSrcRun.payload?.ok, false);
    assert.equal(midSrcRun.payload?.reason, 'inputs_mutated_during_render');
    assert.equal(fs.existsSync(manifestPath), false, 'manifest.json MUST be erased/refused when sources mutated during render');
    const afterMidSrcStatus = readOpeningStatus(projRoot, slug, baseTimeline);
    assert.equal(afterMidSrcStatus.verified, false, 'old bundled images must NEVER remain verified against mutated S1.tsx');

    // Restore S1.tsx, run clean render to recreate valid manifest.json, then test mid-render mutation #2 (`timeline.json`)
    fs.writeFileSync(s1Path, origS1Raw);
    assert.equal((await registry.run('whatif_run', { episode: slug, step: 'stills' }, ctx)).ok, true);
    assert.equal(fs.existsSync(manifestPath), true);

    const midTlRun = await runRenderMutatingMidFlight(() => {
      fs.writeFileSync(path.join(epDir, 'timeline.json'), JSON.stringify(modifiedTl, null, 2));
    });
    assert.equal(midTlRun.mutatedDuringRender, true);
    assert.equal(midTlRun.resultAfterMutation, true);
    assert.equal(midTlRun.code, 1, 'render_run.mjs must exit with code 1 when timeline.json mutates during render');
    assert.equal(midTlRun.payload?.ok, false);
    assert.equal(midTlRun.payload?.reason, 'inputs_mutated_during_render');
    assert.equal(fs.existsSync(manifestPath), false, 'manifest.json MUST be erased/refused when timeline.json mutated during render');
    assert.equal(readOpeningStatus(projRoot, slug, modifiedTl).verified, false);
  } finally {
    db.close();
    if (prevRenderEnv === undefined) delete process.env.WHATIF_RENDER;
    else process.env.WHATIF_RENDER = prevRenderEnv;
    fs.rmSync(realDir, { recursive: true, force: true });
  }
});
