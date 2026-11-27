import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

function makeWav(filePath, freqHz, durSec, amp = 0.25, sr = 48000) {
  const n = Math.floor(sr * durSec);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const mod = 0.6 + 0.4 * Math.sin((2 * Math.PI * 3 * i) / sr);
    const sample = Math.max(-1, Math.min(1, amp * mod * Math.sin((2 * Math.PI * freqHz * i) / sr)));
    buf.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  fs.writeFileSync(filePath, buf);
}

function makeMp3(filePath, freqHz, durSec, amp = 0.25) {
  const wav = `${filePath}.tmp.wav`;
  makeWav(wav, freqHz, durSec, amp);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', wav, '-c:a', 'libmp3lame', '-b:a', '128k', filePath]);
  fs.unlinkSync(wav);
}

function decodedAudioStats(mediaPath) {
  const pcm = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-vn', '-i', mediaPath, '-f', 'f32le', '-ac', '1', '-ar', '48000', '-'],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  const n = Math.floor(pcm.length / 4);
  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const v = pcm.readFloatLE(i * 4);
    const a = Math.abs(v);
    if (a > peak) peak = a;
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, n));
  return { rms, peak, rmsDb: 20 * Math.log10(Math.max(rms, 1e-9)) };
}

test('Red-Team Auth & Tunnel: blocks proxy headers, non-loopback Referer, unauth /api/health leaks, and enforces MCP/Reviewer token separation over HTTP', async () => {
  const { createApp } = await import('../dist/orchestrator/main.js');
  const { loadConfig } = await import('../dist/orchestrator/config.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-rt-auth-'));

  // 1. Server with NO WHATIF_AUTH_TOKEN, WITH dedicated WHATIF_MCP_REVIEWER_TOKEN
  const cfg = {
    ...loadConfig(),
    host: '127.0.0.1',
    port: 0,
    dataRoot: dir,
    dbPath: path.join(dir, 'app.db'),
    projectsDir: path.join(dir, 'projects'),
    authToken: null,
    mcpToken: 'dummy-mcp-coding-token-1234567890123456',
    mcpReviewerToken: 'dummy-mcp-reviewer-token-98765432109876',
    allowedOrigins: [],
  };
  const app = createApp(cfg);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    // a. Tunnel proxy headers (Via / CDN-Loop / X-Original-Host / CF-Connecting-IP) with rewritten Host: 127.0.0.1 -> 401
    for (const [hdr, val] of [
      ['via', '1.1 cloudflare'],
      ['cdn-loop', 'cloudflare'],
      ['x-original-host', 'public.example.com'],
      ['cf-connecting-ip', '198.51.100.7'],
    ]) {
      const r = await fetch(`${base}/api/projects`, { headers: { [hdr]: val } });
      assert.equal(r.status, 401, `header ${hdr} with rewritten Host must fail closed with 401`);
    }

    // b. Browser GET via tunnel that stripped X-Forwarded-* but kept Referer -> 401
    const refRes = await fetch(`${base}/api/projects`, {
      headers: { referer: 'https://tunnel-app.trycloudflare.com/projects' },
    });
    assert.equal(refRes.status, 401, 'non-loopback Referer must fail closed with 401');

    // c. Unauthenticated /api/health behind proxy returns ONLY { ok: true } (no skillDir/node path leak)
    const healthProxied = await fetch(`${base}/api/health`, { headers: { 'cf-connecting-ip': '198.51.100.7' } });
    assert.equal(healthProxied.status, 200);
    const healthJson = await healthProxied.json();
    assert.deepEqual(healthJson, { ok: true }, `unauthenticated /api/health must not disclose skillDir/node: ${JSON.stringify(healthJson)}`);

    // d. Raw loopback WITHOUT proxy headers/Origin/Referer still blocks /api/mcp-tool & /api/mcp-tools!
    const rawMcpTools = await fetch(`${base}/api/mcp-tools`);
    assert.equal(rawMcpTools.status, 401, '/api/mcp-tools requires MCP token even on clean loopback');
    const rawMcpCall = await fetch(`${base}/api/mcp-tool`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'whatif_status', arguments: { episode: 'x' } }),
    });
    assert.equal(rawMcpCall.status, 401, '/api/mcp-tool requires MCP token even on clean loopback');

    // e. Strict Reviewer Role Separation over HTTP /api/mcp-tool:
    //    Coding agent creates project + board, calls whatif_review_pack -> CANNOT self-validate with coding token!
    const slug = 'sep-ep';
    const projRoot = path.join(dir, 'projects', slug);
    const epDir = path.join(projRoot, 'src', 'episodes', slug);
    const outDir = path.join(projRoot, 'out', slug);
    fs.mkdirSync(path.join(epDir, 'shots'), { recursive: true });
    fs.mkdirSync(path.join(outDir, 'sheets'), { recursive: true });
    fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify({ id: 'SepEp', slug, aspect: '9:16', script: [{ text: 'Test.' }], shots: [{ id: 'S1' }] }));
    fs.writeFileSync(path.join(epDir, 'timeline.json'), JSON.stringify({ fps: 30, total: 60, segments: [{ shot: 'S1', a: 0, b: 60 }], shots: [{ id: 'S1', len: 60, key: 12 }] }));
    fs.writeFileSync(path.join(epDir, 'shots', 'S1.tsx'), 'export const S1 = () => null;\n');
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), "export { S1 } from './shots/S1';\n");
    fs.writeFileSync(path.join(outDir, 'storyboard.jpg'), Buffer.from('BOARD_BYTES_1'));
    fs.writeFileSync(path.join(outDir, 'sheets', 'sheet-01.jpg'), Buffer.from('SHEET_BYTES_1'));
    app.db.createProject(slug, slug, projRoot);

    const postMcp = async (tokenHeaderName, tokenVal, name, args) => {
      const r = await fetch(`${base}/api/mcp-tool`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', [tokenHeaderName]: tokenVal },
        body: JSON.stringify({ name, arguments: args }),
      });
      return { status: r.status, body: await r.json() };
    };

    const packRes = await postMcp('x-whatif-reviewer-token', cfg.mcpReviewerToken, 'whatif_review_pack', { episode: slug });
    assert.equal(packRes.status, 200);
    assert.equal(packRes.body.ok, true, packRes.body.summary);
    const packToken = packRes.body.data.packToken;
    assert.ok(packToken);

    // Coding agent cannot even call whatif_review_pack when role separation is active
    const codingPackAttempt = await postMcp('x-whatif-mcp-token', cfg.mcpToken, 'whatif_review_pack', { episode: slug });
    assert.equal(codingPackAttempt.body.ok, false, 'coding agent must not call whatif_review_pack under role separation');

    // Pack file must NOT exist inside projectRoot/out/<slug> (unreachable by read_file/shell)
    assert.equal(fs.existsSync(path.join(outDir, '.review-pack.json')), false, 'pack token state must live outside projectRoot');

    // Coding agent trying to self-validate with its coding token -> REFUSED!
    const selfSave = await postMcp('x-whatif-mcp-token', cfg.mcpToken, 'whatif_save_review', {
      episode: slug,
      packToken,
      pass: true,
      summary: 'Self approval attempt',
      issues: [],
    });
    assert.equal(selfSave.body.ok, false, 'coding agent must NOT be able to self-validate when WHATIF_MCP_REVIEWER_TOKEN is set');
    assert.match(selfSave.body.summary, /independent reviewer|X-Whatif-Reviewer-Token|role separation/i);

    // Independent Reviewer using dedicated WHATIF_MCP_REVIEWER_TOKEN -> SUCCEEDS!
    const revSave = await postMcp('x-whatif-reviewer-token', cfg.mcpReviewerToken, 'whatif_save_review', {
      episode: slug,
      packToken,
      pass: true,
      summary: 'Independent reviewer verified sheet-01.jpg.',
      issues: [],
    });
    assert.equal(revSave.body.ok, true, revSave.body.summary);
    const savedRev = JSON.parse(fs.readFileSync(path.join(outDir, 'review.json'), 'utf8'));
    assert.equal(savedRev.callerRole, 'reviewer');
    assert.equal(savedRev.sawImages, true);

    // Backdated edit to S1.tsx AFTER valid review invalidates evidenceHash before render!
    const s1Path = path.join(epDir, 'shots', 'S1.tsx');
    fs.writeFileSync(s1Path, 'export const S1 = () => "TAMPERED";\n');
    const past = new Date(Date.now() - 120_000);
    fs.utimesSync(s1Path, past, past);
    const renderAfterTamper = await postMcp('x-whatif-mcp-token', cfg.mcpToken, 'whatif_run', {
      episode: slug,
      step: 'render',
    });
    assert.equal(renderAfterTamper.body.ok, false, 'backdated source edit after review must still block render via evidenceHash');
    assert.match(renderAfterTamper.body.summary, /STOP BEFORE RENDER/i);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Red-Team Shell & FS: blocks indirect execution (tsc -p, git -c attached, node arbitrary .mjs, ffmpeg overwrite, symlink cat) and secret reads', async () => {
  const { checkCommand } = await import('../dist/tools/shell-policy.js');
  const { defaultRegistry } = await import('../dist/tools/index.js');

  // Indirect execution vectors MUST all be refused
  const attacks = [
    'npx tsc -p src/episodes/ep/tsconfig.json',
    'npx tsc --project=out/evil.json',
    'npx tsc --build',
    'npx eslint --parser out/evil.js src/episodes/ep/shots.tsx',
    'npx eslint --resolve-plugins-relative-to out src/episodes/ep/shots.tsx',
    'git -ccore.pager=sh log',
    'git -cdiff.external=/bin/sh diff',
    'git diff --no-index /etc/passwd /etc/hosts',
    'node scripts/evil.mjs',
    'ffmpeg -y -f lavfi -i anullsrc -t 0.1 out/ep/review.json',
    'ffmpeg -y -i public/ep/voice.wav src/engine/shot.tsx',
    'ffmpeg -filter_complex_script out/f.txt -i public/ep/voice.wav out/ep/a.wav',
    'cat .mcp-token',
    'cat providers.json',
    'cat out/ep/.review-pack.json',
    'cat .modal.toml',
  ];
  for (const cmd of attacks) {
    const chk = checkCommand(cmd);
    assert.equal(chk.ok, false, `attack command must be refused: ${cmd}`);
  }

  // Legitimate commands MUST remain allowed
  for (const okCmd of [
    'npx tsc --noEmit',
    'npx tsc -p tsconfig.json --noEmit',
    'node scripts/stills.mjs ep',
    'git status --short',
    'ffmpeg -y -i public/ep/voice.wav out/ep/check.wav',
  ]) {
    const chk = checkCommand(okCmd);
    assert.equal(chk.ok, true, `legitimate command must stay allowed (${okCmd}): ${chk.ok ? '' : chk.reason}`);
  }

  // Runtime symlink escape via shell `cat` AND sensitive reads via `read_file`
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-rt-fs-'));
  const outsideFile = path.join(os.tmpdir(), `whatif-secret-outside-${Date.now()}.txt`);
  fs.writeFileSync(outsideFile, 'TOP_SECRET_OUTSIDE');
  try {
    fs.mkdirSync(path.join(dir, 'out', 'ep'), { recursive: true });
    fs.symlinkSync(outsideFile, path.join(dir, 'out', 'ep', 'escape.txt'));
    fs.writeFileSync(path.join(dir, '.env'), 'WHATIF_API_KEY=dummy-env-secret\n');
    fs.writeFileSync(path.join(dir, '.mcp-token'), 'dummy-mcp-token\n');
    fs.writeFileSync(path.join(dir, 'providers.json'), '{"key":"dummy"}\n');
    fs.writeFileSync(path.join(dir, 'out', 'ep', '.review-pack.json'), '{"token":"dummy"}\n');

    const reg = defaultRegistry();
    const ctx = { projectId: 'p', projectRoot: dir, dataRoot: dir, skillDir: null, log: () => {} };

    const catSym = await reg.run('shell', { command: 'cat out/ep/escape.txt' }, ctx);
    assert.equal(catSym.ok, false, 'shell cat must refuse symlink escaping projectRoot');
    assert.doesNotMatch(catSym.summary, /TOP_SECRET_OUTSIDE/);

    for (const secretRel of ['.env', '.mcp-token', 'providers.json', 'out/ep/.review-pack.json']) {
      const rf = await reg.run('read_file', { path: secretRel }, ctx);
      assert.equal(rf.ok, false, `read_file must refuse sensitive file ${secretRel}`);
    }

    // Refuse writing modifiable scripts or indirect-execution config files anywhere inside projectRoot (even under src/episodes/ or out/)
    for (const evilWrite of [
      'scripts/stills.mjs',
      'scripts/plan.py',
      'src/episodes/ep/.eslintrc.js',
      'src/episodes/ep/eslint.config.mjs',
      'src/episodes/ep/tsconfig.json',
      'src/episodes/ep/package.json',
      'out/ep/.eslintrc.cjs',
    ]) {
      const wf = await reg.run('write_file', { path: evilWrite, content: 'module.exports = {};\n' }, ctx);
      assert.equal(wf.ok, false, `write_file must refuse modifiable script or tool config ${evilWrite}`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(outsideFile, { force: true });
  }
});

test('Red-Team Real Subprocess Env Isolation: verifies real spawned child env across source, voice, sfx, local render, modal render, and shell (dummy keys only, zero vendor calls)', async () => {
  const { stepSubprocessEnv } = await import('../dist/tools/whatif.js');
  const { exec, buildSubprocessEnv } = await import('../dist/tools/exec.js');
  const { defaultRegistry } = await import('../dist/tools/index.js');

  const DUMMY = {
    WHATIF_API_KEY: 'dummy-llm-secret-0001',
    WHATIF_AUTH_TOKEN: 'dummy-auth-secret-0002',
    WHATIF_MCP_TOKEN: 'dummy-mcp-secret-0003',
    WHATIF_MCP_REVIEWER_TOKEN: 'dummy-rev-secret-0004',
    ELEVENLABS_API_KEY: 'dummy-el-key-0005',
    MODAL_TOKEN_ID: 'ak-dummy-modal-id-0006',
    MODAL_TOKEN_SECRET: 'as-dummy-modal-sec-0007',
    WHATIF_MODAL_APP: 'dummy-modal-app',
    WHATIF_NOUVEAU_URL: 'http://127.0.0.1:18005',
    WHATIF_SFX_LIB_DIR: '/tmp/dummy-sfx-lib',
  };
  const saved = {};
  for (const [k, v] of Object.entries(DUMMY)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }

  const probeEnv = async (envObj) => {
    const r = await exec(
      [
        'python3',
        '-c',
        `import os, json; keys=${JSON.stringify(Object.keys(DUMMY))}; print(json.dumps({k: os.environ.get(k) for k in keys}))`,
      ],
      { cwd: process.cwd(), env: envObj, timeoutMs: 10_000 },
    );
    assert.equal(r.code, 0, r.stderr);
    return JSON.parse(r.stdout.trim());
  };

  try {
    // 1. Real subprocess for `source` and `voice`: ONLY WHATIF_NOUVEAU_URL
    for (const step of ['source', 'voice']) {
      const seen = await probeEnv(stepSubprocessEnv(step, 'modal'));
      assert.equal(seen.WHATIF_NOUVEAU_URL, DUMMY.WHATIF_NOUVEAU_URL, `${step} must receive WHATIF_NOUVEAU_URL`);
      assert.equal(seen.ELEVENLABS_API_KEY, null, `${step} must NOT receive ELEVENLABS_API_KEY`);
      assert.equal(seen.MODAL_TOKEN_ID, null, `${step} must NOT receive MODAL_TOKEN_ID`);
      assert.equal(seen.MODAL_TOKEN_SECRET, null, `${step} must NOT receive MODAL_TOKEN_SECRET`);
      assert.equal(seen.WHATIF_API_KEY, null, `${step} must NOT receive WHATIF_API_KEY`);
      assert.equal(seen.WHATIF_AUTH_TOKEN, null, `${step} must NOT receive WHATIF_AUTH_TOKEN`);
      assert.equal(seen.WHATIF_MCP_TOKEN, null, `${step} must NOT receive WHATIF_MCP_TOKEN`);
      assert.equal(seen.WHATIF_MCP_REVIEWER_TOKEN, null, `${step} must NOT receive WHATIF_MCP_REVIEWER_TOKEN`);
    }

    // 2. Real subprocess for `sfx`: ONLY ELEVENLABS_API_KEY & WHATIF_SFX_LIB_DIR
    const seenSfx = await probeEnv(stepSubprocessEnv('sfx', 'modal'));
    assert.equal(seenSfx.ELEVENLABS_API_KEY, DUMMY.ELEVENLABS_API_KEY, 'sfx must receive ELEVENLABS_API_KEY');
    assert.equal(seenSfx.WHATIF_SFX_LIB_DIR, DUMMY.WHATIF_SFX_LIB_DIR, 'sfx must receive WHATIF_SFX_LIB_DIR');
    assert.equal(seenSfx.MODAL_TOKEN_ID, null);
    assert.equal(seenSfx.MODAL_TOKEN_SECRET, null);
    assert.equal(seenSfx.WHATIF_API_KEY, null);
    assert.equal(seenSfx.WHATIF_AUTH_TOKEN, null);
    assert.equal(seenSfx.WHATIF_MCP_TOKEN, null);

    // 3. Real subprocess for `render` / `stills` in LOCAL mode: ZERO secrets!
    const seenLocal = await probeEnv(stepSubprocessEnv('render', 'local'));
    for (const k of Object.keys(DUMMY)) {
      assert.equal(seenLocal[k], null, `local render must NOT receive ${k}`);
    }

    // 4. Real subprocess for `render` / `stills` in MODAL mode: ONLY MODAL_TOKEN_* & WHATIF_MODAL_*
    const seenModal = await probeEnv(stepSubprocessEnv('render', 'modal'));
    assert.equal(seenModal.MODAL_TOKEN_ID, DUMMY.MODAL_TOKEN_ID);
    assert.equal(seenModal.MODAL_TOKEN_SECRET, DUMMY.MODAL_TOKEN_SECRET);
    assert.equal(seenModal.WHATIF_MODAL_APP, DUMMY.WHATIF_MODAL_APP);
    assert.equal(seenModal.ELEVENLABS_API_KEY, null);
    assert.equal(seenModal.WHATIF_API_KEY, null);
    assert.equal(seenModal.WHATIF_AUTH_TOKEN, null);
    assert.equal(seenModal.WHATIF_MCP_TOKEN, null);

    // 5. Real subprocess for `shell` / default `buildSubprocessEnv()`: ZERO secrets!
    const seenShell = await probeEnv(buildSubprocessEnv());
    for (const k of Object.keys(DUMMY)) {
      assert.equal(seenShell[k], null, `shell subprocess must NOT receive ${k}`);
    }

    // 6. REAL `whatif_run` tool invocations (source, voice, sfx, render local, render modal, mixcheck)
    //    AND `shell` tool invocation via isolated PATH shims (zero real vendor calls, verifies real argv + child env!)
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-rt-envrun-'));
    const prevPath = process.env.PATH ?? '';
    const prevRender = process.env.WHATIF_RENDER;
    const prevVoiceTempo = process.env.WHATIF_VOICE_TEMPO;
    process.env.WHATIF_VOICE_TEMPO = '1.3';
    try {
      const slug = 'envcheck';
      const fakeBin = path.join(tmpDir, 'fakebin');
      const fakeSkill = path.join(tmpDir, 'skill');
      const proj = path.join(tmpDir, 'proj');
      const epDir = path.join(proj, 'src', 'episodes', slug);
      const outDir = path.join(proj, 'out', slug);
      const captureLog = path.join(tmpDir, 'captures.jsonl');
      fs.mkdirSync(fakeBin, { recursive: true });
      fs.mkdirSync(path.join(fakeSkill, 'scripts'), { recursive: true });
      fs.mkdirSync(path.join(epDir, 'shots'), { recursive: true });
      fs.mkdirSync(path.join(proj, 'public', slug), { recursive: true });
      fs.mkdirSync(path.join(outDir, 'board'), { recursive: true });

      const keysToCheck = [...Object.keys(DUMMY), 'WHATIF_VOICE_TEMPO'];
      const makeShim = (toolLabel) => {
        const shimPath = path.join(fakeBin, toolLabel);
        fs.writeFileSync(
          shimPath,
          `#!${process.execPath}
const fs = require('node:fs');
const keys = ${JSON.stringify(keysToCheck)};
const env = {};
for (const k of keys) env[k] = process.env[k] ?? null;
fs.appendFileSync(${JSON.stringify(captureLog)}, JSON.stringify({ bin: ${JSON.stringify(toolLabel)}, argv: process.argv.slice(2), env }) + '\\n');
process.stdout.write('RESULT_JSON:' + JSON.stringify({ ok: true }) + '\\n');
`,
          { mode: 0o755 },
        );
      };
      makeShim('python3');
      makeShim('npx');

      fs.writeFileSync(path.join(fakeSkill, 'scripts', 'mixcheck.py'), '# dummy\n');
      fs.writeFileSync(
        path.join(epDir, 'episode.json'),
        JSON.stringify({
          id: 'EnvCheck',
          slug,
          aspect: '9:16',
          source: { provider: 'nouveau', videoId: 'vid-env' },
          script: [{ text: 'Paul ouvre le tiroir silencieux.' }],
          shots: [
            { id: 'S1', size: 'medium', set: 'office', key: 12 },
            { id: 'S2', size: 'close', set: 'office', key: 12 },
          ],
        }),
      );
      fs.writeFileSync(
        path.join(epDir, 'words.json'),
        JSON.stringify([
          { w: 'Paul', s: 0.1, e: 0.4 },
          { w: 'ouvre', s: 0.4, e: 0.8 },
          { w: 'le', s: 0.8, e: 1.0 },
          { w: 'tiroir', s: 1.0, e: 1.5 },
        ]),
      );
      fs.writeFileSync(
        path.join(epDir, 'timeline.json'),
        JSON.stringify({
          slug,
          title: 'EnvCheck',
          fps: 30,
          total: 120,
          segments: [
            { shot: 'S1', a: 0, b: 60 },
            { shot: 'S2', a: 60, b: 120 },
          ],
          shots: [
            { id: 'S1', size: 'medium', len: 60, key: 12 },
            { id: 'S2', size: 'close', len: 60, key: 12 },
          ],
          fx: [],
          audio: { voiceVol: 1 },
        }),
      );
      fs.writeFileSync(
        path.join(epDir, 'DIRECTOR.md'),
        '# Réalisation EnvCheck\n'.padEnd(240, ' Architecture des décors, casting et cadrages détaillés pour le contrôle environnement.'),
      );
      fs.writeFileSync(
        path.join(epDir, 'shared.tsx'),
        `import { cast, place } from '../../engine';\nexport const OFFICE = place('office');\nexport const PAUL = cast({ seed: 'paul', body: 'adult', kind: 'masc' });\n`,
      );
      fs.writeFileSync(
        path.join(epDir, 'shots', 'S1.tsx'),
        `export const S1 = shot({ place: OFFICE, cam: 'medium', people: [{ who: PAUL, act: 'idle', face: 'neutral', beats: [{ at: 10, act: 'think', face: 'worried' }] }] });\n`,
      );
      fs.writeFileSync(
        path.join(epDir, 'shots', 'S2.tsx'),
        `export const S2 = shot({ place: OFFICE, cam: 'close', people: [{ who: PAUL, act: 'point', face: 'shock', beats: [{ at: 12, act: 'hands-head', face: 'worried' }] }] });\n`,
      );
      fs.writeFileSync(
        path.join(epDir, 'shots.tsx'),
        `export { S1 } from './shots/S1';\nexport { S2 } from './shots/S2';\n`,
      );
      fs.writeFileSync(
        path.join(epDir, 'index.tsx'),
        `import { defineEpisode } from '../../engine';\nimport timeline from './timeline.json';\nimport { S1, S2 } from './shots';\nexport const envcheck = defineEpisode('EnvCheck', { timeline, shots: { S1, S2 } });\n`,
      );
      fs.writeFileSync(path.join(proj, 'public', slug, 'voice.wav'), Buffer.from('RIFF'));
      fs.writeFileSync(path.join(proj, 'public', slug, 'sfx.wav'), Buffer.from('RIFF'));
      fs.writeFileSync(path.join(outDir, 'storyboard.jpg'), Buffer.from('JPG'));

      process.env.PATH = `${fakeBin}:${prevPath}`;
      const reg = defaultRegistry();
      const runCtx = { projectId: slug, projectRoot: proj, dataRoot: tmpDir, skillDir: fakeSkill, log: () => {} };

      const readLastCapture = () => {
        const lines = fs.readFileSync(captureLog, 'utf8').trim().split('\n').filter(Boolean);
        return JSON.parse(lines[lines.length - 1]);
      };

      // 6a. Real `whatif_run` source
      const rSource = await reg.run('whatif_run', { episode: slug, step: 'source', args: ['--apply'] }, runCtx);
      assert.equal(rSource.ok, true, rSource.summary);
      const capSource = readLastCapture();
      assert.match(capSource.argv[0], /source_import\.py$/);
      assert.deepEqual(capSource.argv.slice(1), [slug, '--apply']);
      assert.equal(capSource.env.WHATIF_NOUVEAU_URL, DUMMY.WHATIF_NOUVEAU_URL);
      assert.equal(capSource.env.ELEVENLABS_API_KEY, null);
      assert.equal(capSource.env.MODAL_TOKEN_ID, null);
      assert.equal(capSource.env.WHATIF_API_KEY, null);
      assert.equal(capSource.env.WHATIF_AUTH_TOKEN, null);
      assert.equal(capSource.env.WHATIF_MCP_TOKEN, null);

      // 6b. Real `whatif_run` voice
      const rVoice = await reg.run('whatif_run', { episode: slug, step: 'voice' }, runCtx);
      assert.equal(rVoice.ok, true, rVoice.summary);
      const capVoice = readLastCapture();
      assert.match(capVoice.argv[0], /voice_fish\.py$/);
      assert.equal(capVoice.env.WHATIF_NOUVEAU_URL, DUMMY.WHATIF_NOUVEAU_URL);
      assert.equal(capVoice.env.WHATIF_VOICE_TEMPO, '1.3');
      assert.equal(capVoice.env.ELEVENLABS_API_KEY, null);
      assert.equal(capVoice.env.MODAL_TOKEN_SECRET, null);
      assert.equal(capVoice.env.WHATIF_API_KEY, null);

      // 6c. Real `whatif_run` sfx
      const rSfx = await reg.run('whatif_run', { episode: slug, step: 'sfx' }, runCtx);
      assert.equal(rSfx.ok, true, rSfx.summary);
      const capSfx = readLastCapture();
      assert.match(capSfx.argv[0], /sfx_run\.py$/);
      assert.equal(capSfx.env.ELEVENLABS_API_KEY, DUMMY.ELEVENLABS_API_KEY);
      assert.equal(capSfx.env.WHATIF_NOUVEAU_URL, null);
      assert.equal(capSfx.env.MODAL_TOKEN_ID, null);
      assert.equal(capSfx.env.WHATIF_API_KEY, null);
      assert.equal(capSfx.env.WHATIF_AUTH_TOKEN, null);

      // 6d. Real `whatif_run` render requires an authoritative signed verdict (fails closed before review, succeeds from staging snapshot after review)
      const { ReviewVerdictStore, computeFullReviewEvidence } = await import('../dist/orchestrator/review-verdicts.js');
      process.env.WHATIF_RENDER = 'local';
      const rUnreviewed = await reg.run('whatif_run', { episode: slug, step: 'render' }, runCtx);
      assert.equal(rUnreviewed.ok, false, 'whatif_run render must fail closed without authoritative verdict');

      const verdictStore = new ReviewVerdictStore({ dataRoot: tmpDir });
      try {
        const ev = computeFullReviewEvidence(proj, slug);
        verdictStore.saveAuthoritativeVerdict({
          version: 2,
          projectId: slug,
          episode: slug,
          ok: true,
          pass: true,
          blocking: false,
          timedOut: false,
          round: 1,
          mode: 'global',
          model: 'mock-reviewer',
          sourceRole: 'server-reviewer',
          roleSeparationEnforced: true,
          summary: 'Signed verdict for subprocess env isolation check.',
          issues: [],
          strikes: {},
          gaveUpOn: [],
          reopened: false,
          sawImages: true,
          evidenceHash: ev.evidenceHash,
          renderContentHash: ev.renderContentHash,
          boardEvidenceHash: ev.boardEvidenceHash,
          createdAt: new Date().toISOString(),
        });
      } finally {
        verdictStore.close();
      }

      // Real `whatif_run` render (LOCAL mode) -> spawns `npx remotion render ...` with ZERO secrets!
      const rLocal = await reg.run('whatif_run', { episode: slug, step: 'render' }, runCtx);
      assert.equal(rLocal.ok, true, rLocal.summary);
      const capLocal = readLastCapture();
      assert.equal(capLocal.bin, 'npx');
      assert.equal(capLocal.argv[0], 'remotion');
      assert.equal(capLocal.argv[1], 'render');
      for (const k of Object.keys(DUMMY)) {
        assert.equal(capLocal.env[k], null, `real local render subprocess leaked ${k}`);
      }

      // 6e. Real `whatif_run` render (MODAL mode) -> spawns `python3 .../modal_render.py` with ONLY MODAL_TOKEN_* & WHATIF_MODAL_APP!
      process.env.WHATIF_RENDER = 'modal';
      const rModal = await reg.run('whatif_run', { episode: slug, step: 'render' }, runCtx);
      assert.equal(rModal.ok, true, rModal.summary);
      const capModal = readLastCapture();
      assert.match(capModal.argv[0], /modal_render\.py$/);
      assert.equal(capModal.env.MODAL_TOKEN_ID, DUMMY.MODAL_TOKEN_ID);
      assert.equal(capModal.env.MODAL_TOKEN_SECRET, DUMMY.MODAL_TOKEN_SECRET);
      assert.equal(capModal.env.WHATIF_MODAL_APP, DUMMY.WHATIF_MODAL_APP);
      assert.equal(capModal.env.ELEVENLABS_API_KEY, null);
      assert.equal(capModal.env.WHATIF_NOUVEAU_URL, null);
      assert.equal(capModal.env.WHATIF_API_KEY, null);
      assert.equal(capModal.env.WHATIF_AUTH_TOKEN, null);
      assert.equal(capModal.env.WHATIF_MCP_TOKEN, null);

      // 6f. Real `whatif_run` mixcheck -> ZERO secrets!
      const rMix = await reg.run('whatif_run', { episode: slug, step: 'mixcheck' }, runCtx);
      assert.equal(rMix.ok, true, rMix.summary);
      const capMix = readLastCapture();
      assert.match(capMix.argv[0], /mixcheck\.py$/);
      for (const k of Object.keys(DUMMY)) {
        assert.equal(capMix.env[k], null, `real mixcheck subprocess leaked ${k}`);
      }

      // 6g. Real `shell` tool running `npx tsc --noEmit` -> ZERO secrets!
      const rShell = await reg.run('shell', { command: 'npx tsc --noEmit' }, runCtx);
      assert.equal(rShell.ok, true, rShell.summary);
      const capShell = readLastCapture();
      assert.equal(capShell.bin, 'npx');
      assert.deepEqual(capShell.argv, ['tsc', '--noEmit']);
      for (const k of Object.keys(DUMMY)) {
        assert.equal(capShell.env[k], null, `real shell subprocess leaked ${k}`);
      }
    } finally {
      process.env.PATH = prevPath;
      if (prevRender === undefined) delete process.env.WHATIF_RENDER;
      else process.env.WHATIF_RENDER = prevRender;
      if (prevVoiceTempo === undefined) delete process.env.WHATIF_VOICE_TEMPO;
      else process.env.WHATIF_VOICE_TEMPO = prevVoiceTempo;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('E2E Isolated Local Pipeline: source -> voice (ASR+1.3) -> plan_shots (music off) -> sfx (voiceVol=1) -> stage_shots (preserves subs/vols) -> local Remotion stills+board -> review -> local render+master (raw voice preserved) -> remix-audio', async () => {
  const skillDir = path.resolve('../what-if-animation');
  const existingNm = path.join(skillDir, 'studio', 'node_modules');
  assert.ok(
    fs.existsSync(path.join(existingNm, '@remotion', 'renderer')),
    `expected isolated scratch Remotion node_modules at ${existingNm}`,
  );

  const { defaultRegistry } = await import('../dist/tools/index.js');
  const { callMcpTool } = await import('../dist/mcp/service.js');
  const { Db } = await import('../dist/orchestrator/db.js');
  const { Bus } = await import('../dist/orchestrator/bus.js');
  const { loadConfig } = await import('../dist/orchestrator/config.js');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-e2e-local-'));
  const mp3Fixture = path.join(tmpDir, 'voice_fixture.mp3');
  makeMp3(mp3Fixture, 210, 4.5, 0.28);
  const mp3Bytes = fs.readFileSync(mp3Fixture);

  const selectedScript =
    'Paul ouvre le tiroir silencieux. Il trouve une lettre jaune pliée. Son voisin frappe déjà à la porte.';
  let selectCalls = 0;

  const srv = http.createServer((req, res) => {
    const u = req.url ?? '/';
    if (req.method === 'POST' && /\/select/.test(u)) {
      selectCalls++;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === 'GET' && /\/videos\/vid-e2e$/.test(u)) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 'vid-e2e', title: 'La lettre jaune', duration_seconds: 5 }));
      return;
    }
    if (req.method === 'GET' && /\/translations$/.test(u)) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          proposals: [
            { id: 1, prompt_type: 'hook', title: 'Autre hook', translation: 'Texte différent qui ne doit pas être choisi.', is_selected: false },
            { id: 2, prompt_type: 'classic', title: 'La lettre jaune', translation: selectedScript, is_selected: true },
          ],
        }),
      );
      return;
    }
    if (req.method === 'GET' && /\/transcript\/check/.test(u)) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ exists: true }));
      return;
    }
    if (req.method === 'GET' && /\/tts\/check/.test(u)) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ exists: true, file_exists: true, path: '/downloads/tts/e2e.mp3', voice: 'upload', id: 7 }));
      return;
    }
    if (req.method === 'GET' && u === '/downloads/tts/e2e.mp3') {
      res.writeHead(200, { 'content-type': 'audio/mpeg' });
      res.end(mp3Bytes);
      return;
    }
    if (req.method === 'POST' && /\/tts\/transcribe/.test(u)) {
      req.resume();
      req.on('end', () => {
        const toks = selectedScript.split(/\s+/).filter(Boolean);
        const step = 4.2 / toks.length;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            transcript: [
              {
                start: 0.1,
                end: 4.3,
                words: toks.map((w, i) => ({
                  word: w,
                  start: Number((0.1 + i * step).toFixed(3)),
                  end: Number((0.1 + (i + 0.85) * step).toFixed(3)),
                })),
              },
            ],
          }),
        );
      });
      return;
    }
    res.writeHead(404);
    res.end('{}');
  });

  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const mockUrl = `http://127.0.0.1:${srv.address().port}`;
  const prevEnv = {
    WHATIF_NOUVEAU_URL: process.env.WHATIF_NOUVEAU_URL,
    WHATIF_RENDER: process.env.WHATIF_RENDER,
    WHATIF_SKILL_DIR: process.env.WHATIF_SKILL_DIR,
  };
  process.env.WHATIF_NOUVEAU_URL = mockUrl;
  process.env.WHATIF_RENDER = 'local';
  process.env.WHATIF_SKILL_DIR = skillDir;

  const db = new Db(path.join(tmpDir, 'app.db'));
  try {
    const slug = 'e2e-chain';
    const projRoot = path.join(tmpDir, 'projects', slug);
    const registry = defaultRegistry();
    const ctx = { projectId: slug, projectRoot: projRoot, dataRoot: tmpDir, skillDir, log: () => {}, signal: new AbortController().signal };

    // 1. Scaffold + symlink local Remotion node_modules
    const created = await registry.run('whatif_new', { episode: slug, video: 'vid-e2e', aspect: '9:16', force: true }, ctx);
    assert.equal(created.ok, true, created.summary);
    db.createProject(slug, slug, projRoot);
    if (!fs.existsSync(path.join(projRoot, 'node_modules'))) {
      fs.symlinkSync(existingNm, path.join(projRoot, 'node_modules'), 'junction');
    }

    // 2. source_import (respects is_selected=2, never mutates server)
    const srcRes = await registry.run('whatif_run', { episode: slug, step: 'source', args: ['--apply'] }, ctx);
    assert.equal(srcRes.ok, true, srcRes.summary);
    assert.equal(selectCalls, 0, 'source step must never mutate :8005 selection');
    const epDir = path.join(projRoot, 'src', 'episodes', slug);
    const epAfterSrc = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));
    assert.equal(epAfterSrc.source.proposalId, 2);

    // 3. voice (reuses upload, verifies ASR overlap, keeps tempo 1.3)
    const voiceRes = await registry.run('whatif_run', { episode: slug, step: 'voice' }, ctx);
    assert.equal(voiceRes.ok, true, voiceRes.summary);
    const epAfterVoice = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));
    assert.equal(epAfterVoice.voice.tempo, 1.3, 'default TTS tempo 1.3 preserved');
    const rawVoiceStats = decodedAudioStats(path.join(projRoot, 'public', slug, 'voice.wav'));

    // 4. plan_shots (music OFF by default, builds timeline.json)
    const planRes = await registry.run(
      'plan_shots',
      {
        episode: slug,
        mood: 'mystery',
        time: 'day',
        defaultSet: 'office',
        shots: [
          { fromWord: 0, set: 'office', size: 'insert', move: 'snap', fx: 'punch', sfx: ['whoosh_fast'] },
          { fromWord: 5, set: 'office', size: 'close', move: 'still', sfx: ['soft_thud'] },
          { fromWord: 11, set: 'office', size: 'medium', move: 'pull', sfx: [] },
        ],
      },
      ctx,
    );
    assert.equal(planRes.ok, true, planRes.summary);
    const epAfterPlan = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));
    assert.equal(epAfterPlan.music, false, 'music OFF by default');

    // 5. Write DIRECTOR.md (>= 200 chars) + shared.tsx + shots S1..S3
    fs.writeFileSync(
      path.join(epDir, 'DIRECTOR.md'),
      '# Réalisation E2E\n' +
        '1. Architecture des décors : bureau lumineux en bois clair (#E8D5B7, #2C3E50) avec fenêtre en arrière-plan, bureau et tiroir au plan moyen, et cadre porte sur le côté droit.\n' +
        '2. Casting : Paul (adulte, cheveux courts, veste bleu marine, pantalon sombre, silhouette cohérente sur tous les plans).\n' +
        '3. Découpage plan par plan : S1 insert tabletop sur le tiroir avec main qui s’approche de l’enveloppe ; S2 gros plan sur Paul qui lit la lettre jaune ; S3 plan moyen sur Paul qui se tourne surpris vers la porte.\n',
    );
    fs.writeFileSync(
      path.join(epDir, 'shared.tsx'),
      `import React from 'react';
import { cast, place } from '../../engine';
export const OFFICE = place('office', { time: 'day' });
export const PAUL = cast({ seed: 'paul', body: 'adult', kind: 'masc', hair: 'short', outfit: ['blazer:navy', 'pants:black'] });
`,
    );
    await registry.run(
      'edit_shot',
      {
        episode: slug,
        id: 'S1',
        code: `export const S1 = tabletopShot({ surface: 'desk', items: [{ kind: 'envelope', label: 'TIROIR', at: { x: 0.5, y: 0.5 } }], hands: [{ who: PAUL, side: 'bottom', at: 6, action: 'reach' }] });`,
      },
      ctx,
    );
    await registry.run(
      'edit_shot',
      {
        episode: slug,
        id: 'S2',
        code: `export const S2 = shot({ place: OFFICE, cam: 'close', view: 'front', people: [{ who: PAUL, at: { u: 0.48, w: 0.52 }, yaw: -0.25, act: 'read', hold: 'paper', face: 'neutral', beats: [{ at: 10, face: 'worried', act: 'think' }] }] });`,
      },
      ctx,
    );
    await registry.run(
      'edit_shot',
      {
        episode: slug,
        id: 'S3',
        code: `export const S3 = shot({ place: OFFICE, cam: 'medium', view: '3/4-left', people: [{ who: PAUL, at: { u: 0.45, w: 0.5 }, yaw: 0.4, act: 'point', face: 'worried', beats: [{ at: 12, act: 'hands-head', face: 'shock' }] }] });`,
      },
      ctx,
    );

    // 6. Run SFX FIRST -> generates subtitles + voiceVol=1 + sfx.wav (with synthetic cached clips in library/sfx)
    const libSfx = path.join(projRoot, 'library', 'sfx');
    fs.mkdirSync(libSfx, { recursive: true });
    makeMp3(path.join(libSfx, 'whoosh_fast-00000000.mp3'), 420, 0.5, 0.35);
    makeMp3(path.join(libSfx, 'soft_thud-00000000.mp3'), 120, 0.4, 0.35);
    makeMp3(path.join(libSfx, 'room_tone-00000000.mp3'), 90, 2.5, 0.08);
    const sfxRes = await registry.run('whatif_run', { episode: slug, step: 'sfx' }, ctx);
    assert.equal(sfxRes.ok, true, sfxRes.summary);
    const tlBeforeStage = JSON.parse(fs.readFileSync(path.join(epDir, 'timeline.json'), 'utf8'));
    assert.equal(tlBeforeStage.audio.voiceVol, 1, 'sfx_run sets voiceVol === 1');
    assert.ok(Array.isArray(tlBeforeStage.subtitles) && tlBeforeStage.subtitles.length > 0, 'sfx_run generates subtitles');
    const savedSubs = tlBeforeStage.subtitles;
    const savedSfxVol = tlBeforeStage.audio.sfxVol;

    // 7. Modify staging (size/look/fx) AFTER sfx -> subtitles & volumes MUST survive!
    const stageRes = await registry.run(
      'stage_shots',
      {
        episode: slug,
        cards: [
          {
            id: 'S1',
            subject: 'Main de Paul sur le tiroir',
            see: 'La main droite de Paul tire doucement le tiroir en bois du bureau pour révéler une enveloppe.',
            people: [],
            objects: ['envelope'],
            angle: 'level',
            view: 'front',
            moves: false,
            change: 'ouverture',
            look: 'tension',
          },
          {
            id: 'S2',
            subject: 'Paul lit la lettre jaune',
            see: 'Plan serré sur Paul qui tient la lettre jaune pliée en main et fronce les sourcils devant le bureau.',
            people: [{ who: 'PAUL', where: 'desk', does: 'lit la lettre jaune tenue dans sa main droite' }],
            objects: ['paper'],
            angle: 'level',
            view: 'front',
            moves: false,
            change: 'gros plan réaction',
          },
          {
            id: 'S3',
            subject: 'Paul surpris',
            see: 'Paul se tourne brusquement vers la porte du bureau en portant les mains à sa tête.',
            people: [{ who: 'PAUL', where: 'desk', does: 'porte les mains à sa tête face à la porte' }],
            objects: [],
            angle: 'level',
            view: '3/4-left',
            moves: false,
            change: 'réaction personnage',
          },
        ],
      },
      ctx,
    );
    assert.equal(stageRes.ok, true, stageRes.summary);
    const tlAfterStage = JSON.parse(fs.readFileSync(path.join(epDir, 'timeline.json'), 'utf8'));
    assert.deepEqual(tlAfterStage.subtitles, savedSubs, 'subtitles MUST survive stage_shots after sfx');
    assert.equal(tlAfterStage.audio.voiceVol, 1, 'voiceVol MUST survive stage_shots');
    assert.equal(tlAfterStage.audio.sfxVol, savedSfxVol, 'sfxVol MUST survive stage_shots');

    // 8. Real local Remotion stills + board
    const stillsRes = await registry.run('whatif_run', { episode: slug, step: 'stills' }, ctx);
    assert.equal(stillsRes.ok, true, stillsRes.summary);
    const boardRes = await registry.run('whatif_run', { episode: slug, step: 'board' }, ctx);
    assert.equal(boardRes.ok, true, boardRes.summary);

    // 9. MCP review gate -> pack -> independent reviewer verdict -> render (strict dual-role separation)
    const mcpBase = {
      db,
      bus: new Bus(),
      config: { ...loadConfig(), dataRoot: tmpDir, projectsDir: path.join(tmpDir, 'projects'), skillDir, renderMode: 'local' },
      registry,
    };
    const codingDeps = { ...mcpBase, callerRole: 'coding-mcp' };
    const reviewerDeps = { ...mcpBase, callerRole: 'reviewer' };
    const renderBlocked = await callMcpTool(codingDeps, 'whatif_run', { episode: slug, step: 'render' });
    assert.equal(renderBlocked.ok, false, 'render must block before review');
    const pack = await callMcpTool(reviewerDeps, 'whatif_review_pack', { episode: slug });
    assert.equal(pack.ok, true, pack.summary);
    const saveRev = await callMcpTool(reviewerDeps, 'whatif_save_review', {
      episode: slug,
      packToken: pack.data.packToken,
      pass: true,
      summary: 'Board et ouverture cohérents.',
      issues: [],
    });
    assert.equal(saveRev.ok, true, saveRev.summary);
    assert.equal(saveRev.data.pass, true);
    assert.equal(saveRev.data.roleSeparationEnforced, true);

    // 10. Real local Remotion video render + auto-master (preserves raw voice!)
    const renderRes = await callMcpTool(codingDeps, 'whatif_run', { episode: slug, step: 'render' });
    assert.equal(renderRes.ok, true, renderRes.summary);
    const finalMp4 = path.join(projRoot, 'out', slug, `${slug}-final.mp4`);
    assert.equal(fs.existsSync(finalMp4), true, 'final.mp4 must be produced by local render + master');
    const finalStats = decodedAudioStats(finalMp4);
    assert.ok(
      Math.abs(finalStats.rmsDb - rawVoiceStats.rmsDb) <= 2.0,
      `final.mp4 decoded RMS (${finalStats.rmsDb.toFixed(2)} dBFS) must track raw voice (${rawVoiceStats.rmsDb.toFixed(2)} dBFS) without loudnorm boost`,
    );

    // 11. Fast --remix-audio preserves full video duration
    const rawDur = Number(
      execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path.join(projRoot, 'out', slug, `${slug}-raw.mp4`)], {
        encoding: 'utf8',
      }).trim(),
    );
    const remixRes = await registry.run('whatif_run', { episode: slug, step: 'master', args: ['--skip-render', '--remix-audio', '--force'] }, ctx);
    assert.equal(remixRes.ok, true, remixRes.summary);
    const rep = JSON.parse(fs.readFileSync(path.join(projRoot, 'out', slug, 'report.json'), 'utf8'));
    assert.equal(rep.voice_preserved, true);
    assert.ok(rep.seconds >= rawDur - 0.15, `remix duration (${rep.seconds}s) must match full video duration (${rawDur}s)`);
  } finally {
    srv.closeAllConnections?.();
    srv.close();
    db.close();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
