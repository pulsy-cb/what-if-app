import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function makeWav(filePath, freqHz, durSec, amp = 0.25, sr = 44100) {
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
    const sample = Math.max(-1, Math.min(1, amp * Math.sin((2 * Math.PI * freqHz * i) / sr)));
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

test('Regression: real whatif_run sfx subprocess discovers clips via WHATIF_SFX_LIB_DIR and auto-discovered ctx.skillDir without paid API', async () => {
  const { defaultRegistry } = await import('../dist/tools/index.js');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-sfx-lib-'));
  const prevSfxLib = process.env.WHATIF_SFX_LIB_DIR;
  const prevSkill = process.env.WHATIF_SKILL_DIR;
  const prevEl = process.env.ELEVENLABS_API_KEY;
  try {
    const slug = 'sfx-lib-ep';
    const projRoot = path.join(tmpDir, 'proj');
    const epDir = path.join(projRoot, 'src', 'episodes', slug);
    const pubDir = path.join(projRoot, 'public', slug);
    const extLib = path.join(tmpDir, 'external-sfx-lib');
    const skillDir = path.join(tmpDir, 'fake-skill');
    const skillLib = path.join(skillDir, 'studio', 'library', 'sfx');

    fs.mkdirSync(epDir, { recursive: true });
    fs.mkdirSync(pubDir, { recursive: true });
    fs.mkdirSync(extLib, { recursive: true });
    fs.mkdirSync(path.join(skillDir, 'scripts'), { recursive: true });
    fs.mkdirSync(skillLib, { recursive: true });

    // Place one custom clip ONLY in external WHATIF_SFX_LIB_DIR, and one ONLY in <ctx.skillDir>/studio/library/sfx
    makeMp3(path.join(extLib, 'custom_chime_ext-00000000.mp3'), 660, 0.5, 0.3);
    makeMp3(path.join(skillLib, 'custom_bell_skill-00000000.mp3'), 520, 0.5, 0.3);
    makeWav(path.join(pubDir, 'voice.wav'), 220, 2.0, 0.25);

    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify({
        id: 'SfxLibEp',
        slug,
        aspect: '9:16',
        music: false,
        script: [{ text: 'Un test court pour les sons.' }],
        shots: [{ id: 'S1', size: 'medium', set: 'office', key: 12 }],
        sound: {
          clips: {
            custom_chime_ext: ['', 0.5],
            custom_bell_skill: ['', 0.5],
          },
          events: [
            ['S1', 'custom_chime_ext', 0.3],
            ['f:15', 'custom_bell_skill', 0.3],
          ],
          levels: { sfx_lu: -8.5 },
        },
      }),
    );
    fs.writeFileSync(
      path.join(epDir, 'words.json'),
      JSON.stringify([
        { w: 'Un', s: 0.1, e: 0.3 },
        { w: 'test', s: 0.3, e: 0.7 },
        { w: 'court', s: 0.7, e: 1.2 },
      ]),
    );
    fs.writeFileSync(
      path.join(epDir, 'timeline.json'),
      JSON.stringify({
        slug,
        title: 'SfxLibEp',
        fps: 30,
        total: 60,
        segments: [{ shot: 'S1', a: 0, b: 60 }],
        shots: [{ id: 'S1', size: 'medium', len: 60, key: 12 }],
        fx: [],
        audio: { voice: `${slug}/voice.wav` },
      }),
    );

    // Deliberately UNSET WHATIF_SKILL_DIR in process.env (simulating auto-discovered config.skillDir)
    // and SET WHATIF_SFX_LIB_DIR to external library fixture; UNSET ELEVENLABS_API_KEY so zero network occurs.
    delete process.env.WHATIF_SKILL_DIR;
    delete process.env.ELEVENLABS_API_KEY;
    process.env.WHATIF_SFX_LIB_DIR = extLib;

    const reg = defaultRegistry();
    const res = await reg.run(
      'whatif_run',
      { episode: slug, step: 'sfx', args: ['--dry'] },
      { projectId: slug, projectRoot: projRoot, dataRoot: tmpDir, skillDir, log: () => {} },
    );
    assert.equal(res.ok, true, res.summary);
    const clips = res.data?.result?.clips ?? {};
    assert.equal(
      clips.custom_chime_ext,
      'custom_chime_ext-00000000.mp3',
      `real sfx_run.py subprocess MUST discover custom_chime_ext via WHATIF_SFX_LIB_DIR, got clips=${JSON.stringify(clips)}`,
    );
    assert.equal(
      clips.custom_bell_skill,
      'custom_bell_skill-00000000.mp3',
      `real sfx_run.py subprocess MUST discover custom_bell_skill via ctx.skillDir fallback even when process.env.WHATIF_SKILL_DIR is unset, got clips=${JSON.stringify(clips)}`,
    );

    // Also run a real non-dry SFX mix and verify sfx.wav is non-silent (actual decoded signal from external lib!)
    const mixRes = await reg.run(
      'whatif_run',
      { episode: slug, step: 'sfx' },
      { projectId: slug, projectRoot: projRoot, dataRoot: tmpDir, skillDir, log: () => {} },
    );
    assert.equal(mixRes.ok, true, mixRes.summary);
    const sfxWav = path.join(pubDir, 'sfx.wav');
    assert.equal(fs.existsSync(sfxWav), true);
    const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', sfxWav, '-f', 'f32le', '-ac', '1', '-ar', '44100', '-']);
    let peak = 0;
    for (let i = 0; i + 4 <= pcm.length; i += 4) peak = Math.max(peak, Math.abs(pcm.readFloatLE(i)));
    assert.ok(peak > 0.05, `real mixed sfx.wav must contain audible signal from external library (peak=${peak})`);
  } finally {
    if (prevSfxLib === undefined) delete process.env.WHATIF_SFX_LIB_DIR;
    else process.env.WHATIF_SFX_LIB_DIR = prevSfxLib;
    if (prevSkill === undefined) delete process.env.WHATIF_SKILL_DIR;
    else process.env.WHATIF_SKILL_DIR = prevSkill;
    if (prevEl === undefined) delete process.env.ELEVENLABS_API_KEY;
    else process.env.ELEVENLABS_API_KEY = prevEl;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Dry mode safety: voice_fish.py --dry and source_import.py --dry make ZERO paid TTS/ASR/transcription/translation calls and mutate nothing', async () => {
  const { defaultRegistry } = await import('../dist/tools/index.js');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-dry-'));
  const paidHits = [];
  const srv = http.createServer((req, res) => {
    const u = req.url ?? '/';
    if (req.method === 'POST' && /\/(tts\/elevenlabs|tts\/fish|tts\/transcribe|deepgram|translations\/generate)/.test(u)) {
      paidHits.push(`${req.method} ${u}`);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, audioPath: '/downloads/tts/should-never-run.mp3', proposals: [] }));
      return;
    }
    if (req.method === 'GET' && /\/videos\/vid-dry$/.test(u)) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 'vid-dry', title: 'Dry video', duration_seconds: 12 }));
      return;
    }
    if (req.method === 'GET' && /\/translations$/.test(u)) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ proposals: [] }));
      return;
    }
    if (req.method === 'GET' && /\/transcript\/check/.test(u)) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ exists: false }));
      return;
    }
    if (req.method === 'GET' && /\/tts\/check/.test(u)) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ exists: false, file_exists: false }));
      return;
    }
    res.writeHead(404);
    res.end('{}');
  });

  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const mockUrl = `http://127.0.0.1:${srv.address().port}`;
  const prevUrl = process.env.WHATIF_NOUVEAU_URL;
  process.env.WHATIF_NOUVEAU_URL = mockUrl;
  try {
    const slug = 'dry-ep';
    const projRoot = path.join(tmpDir, 'proj');
    const epDir = path.join(projRoot, 'src', 'episodes', slug);
    const skillDir = path.join(tmpDir, 'skill');
    fs.mkdirSync(epDir, { recursive: true });
    fs.mkdirSync(path.join(skillDir, 'scripts'), { recursive: true });

    const initialEp = JSON.stringify({
      id: 'DryEp',
      slug,
      aspect: '9:16',
      source: { provider: 'nouveau', videoId: 'vid-dry' },
      script: [{ text: 'Paul vérifie son micro avant le tournage.' }],
      shots: [{ id: 'S1', size: 'medium', set: 'office', key: 12 }],
    });
    fs.writeFileSync(path.join(epDir, 'episode.json'), initialEp);

    const reg = defaultRegistry();
    const ctx = { projectId: slug, projectRoot: projRoot, dataRoot: tmpDir, skillDir, log: () => {} };

    const voiceDry = await reg.run('whatif_run', { episode: slug, step: 'voice', args: ['--dry'] }, ctx);
    assert.equal(voiceDry.ok, true, voiceDry.summary);
    assert.equal(voiceDry.data?.result?.dry, true, `voice --dry must report dry=true, got ${JSON.stringify(voiceDry.data)}`);
    assert.equal(voiceDry.data?.result?.wouldCallPaidTts, true);
    assert.deepEqual(paidHits, [], `voice --dry must NEVER call paid TTS/ASR endpoints: ${JSON.stringify(paidHits)}`);
    assert.equal(fs.existsSync(path.join(projRoot, 'public', slug, 'voice.wav')), false, 'voice --dry must not write voice.wav');
    assert.equal(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'), initialEp, 'voice --dry must not mutate episode.json');

    const srcDry = await reg.run('whatif_run', { episode: slug, step: 'source', args: ['--dry'] }, ctx);
    assert.equal(srcDry.ok, true, srcDry.summary);
    assert.equal(srcDry.data?.result?.dry, true, `source --dry must report dry=true, got ${JSON.stringify(srcDry.data)}`);
    assert.equal(srcDry.data?.result?.wouldTranscribe, true);
    assert.equal(srcDry.data?.result?.wouldTranslate, true);
    assert.deepEqual(paidHits, [], `source --dry must NEVER call paid transcription/translation endpoints: ${JSON.stringify(paidHits)}`);
    assert.equal(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'), initialEp, 'source --dry must not mutate episode.json');
  } finally {
    srv.closeAllConnections?.();
    srv.close();
    if (prevUrl === undefined) delete process.env.WHATIF_NOUVEAU_URL;
    else process.env.WHATIF_NOUVEAU_URL = prevUrl;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Secret isolation in agy CLI subprocess: listAgyModels strips What-If/Modal/ElevenLabs/API secrets from child env', async () => {
  const { listAgyModels } = await import('../dist/orchestrator/providers/agy.js');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-agy-env-'));
  const dumpFile = path.join(tmpDir, 'agy-env.json');
  const fakeAgy = path.join(tmpDir, 'fake-agy');

  const SECRETS = {
    WHATIF_AUTH_TOKEN: 'dummy-auth-agy-001',
    WHATIF_MCP_TOKEN: 'dummy-mcp-agy-002',
    WHATIF_MCP_REVIEWER_TOKEN: 'dummy-rev-agy-003',
    ELEVENLABS_API_KEY: 'dummy-el-agy-004',
    MODAL_TOKEN_ID: 'ak-dummy-agy-005',
    MODAL_TOKEN_SECRET: 'as-dummy-agy-006',
    WHATIF_API_KEY: 'dummy-llm-agy-007',
    WHATIF_REVIEW_API_KEY: 'dummy-revllm-agy-008',
  };
  const saved = {};
  for (const [k, v] of Object.entries(SECRETS)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }

  fs.writeFileSync(
    fakeAgy,
    `#!${process.execPath}
const fs = require('node:fs');
const keys = ${JSON.stringify([...Object.keys(SECRETS), 'GEMINI_FORCE_FILE_STORAGE', 'HOME'])};
const out = {};
for (const k of keys) out[k] = process.env[k] ?? null;
fs.writeFileSync(${JSON.stringify(dumpFile)}, JSON.stringify(out));
console.log('  gemini-3.8-flash-medium  Gemini 3.8 Flash');
`,
    { mode: 0o755 },
  );

  try {
    const res = await listAgyModels({ agyBin: fakeAgy });
    assert.ok(res.models.length >= 1, `expected model list from fake agy, got ${JSON.stringify(res)}`);
    const seen = JSON.parse(fs.readFileSync(dumpFile, 'utf8'));
    assert.equal(seen.GEMINI_FORCE_FILE_STORAGE, 'true');
    for (const k of Object.keys(SECRETS)) {
      assert.equal(seen[k], null, `agy CLI subprocess must NOT inherit secret ${k}`);
    }
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Real HTTP /api/settings credential routing, Sec-Fetch-Site: cross-site block, and reviewer provenance flags', async () => {
  const { createApp } = await import('../dist/orchestrator/main.js');
  const { loadConfig } = await import('../dist/orchestrator/config.js');
  const { resolveProvider, resolveReviewProvider } = await import('../dist/orchestrator/providers/index.js');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-settings-rt-'));
  let seenOpenAiAuth = '';
  let seenAnthropicKey = '';

  const mockLlm = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if ((req.url ?? '').includes('/chat/completions')) {
        seenOpenAiAuth = String(req.headers.authorization ?? '');
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [{ message: { role: 'assistant', content: 'ok-openai' }, finish_reason: 'stop' }],
          }),
        );
        return;
      }
      if ((req.url ?? '').includes('/v1/messages')) {
        seenAnthropicKey = String(req.headers['x-api-key'] ?? '');
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            content: [{ type: 'text', text: 'ok-anthropic' }],
            stop_reason: 'end_turn',
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end('{}');
    });
  });

  await new Promise((resolve) => mockLlm.listen(0, '127.0.0.1', resolve));
  const llmBase = `http://127.0.0.1:${mockLlm.address().port}`;

  const cfg = {
    ...loadConfig(),
    host: '127.0.0.1',
    port: 0,
    dataRoot: tmpDir,
    dbPath: path.join(tmpDir, 'app.db'),
    projectsDir: path.join(tmpDir, 'projects'),
    authToken: null,
    mcpToken: 'dummy-mcp-shared-token-12345678901234',
    mcpReviewerToken: null,
    allowUnauthenticatedLocal: false,
    allowSharedMcpReview: true,
    allowedOrigins: [],
  };
  const app = createApp(cfg);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const localAuthTok = fs.readFileSync(path.join(tmpDir, '.auth-token'), 'utf8').trim();

  try {
    // 1. Sec-Fetch-Site: cross-site MUST be rejected even with rewritten Host: 127.0.0.1 and no proxy headers/Origin/Referer
    const crossSiteRes = await fetch(`${base}/api/projects`, {
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    assert.equal(crossSiteRes.status, 401, 'Sec-Fetch-Site: cross-site must fail closed with 401');

    // 2. Configure provider & reviewer credentials via real authenticated HTTP POST /api/settings
    const dummyPrimaryKey = 'dummy-ui-openai-key-1111';
    const dummyReviewKey = 'dummy-ui-anthropic-key-2222';
    const postRes = await fetch(`${base}/api/settings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-whatif-token': localAuthTok },
      body: JSON.stringify({
        provider: 'openai',
        baseURL: `${llmBase}/v1`,
        model: 'gpt-4.1',
        apiKey: dummyPrimaryKey,
        reviewProvider: 'anthropic',
        reviewBaseURL: llmBase,
        reviewModel: 'claude-sonnet-4-5',
        reviewApiKey: dummyReviewKey,
        reviewerEnabled: 'true',
      }),
    });
    assert.equal(postRes.status, 200);

    // 3. GET /api/settings MUST NOT disclose raw API keys
    const getRes = await fetch(`${base}/api/settings`, {
      headers: { 'x-whatif-token': localAuthTok },
    });
    assert.equal(getRes.status, 200);
    const getText = await getRes.text();
    assert.doesNotMatch(getText, /dummy-ui-openai-key-1111|dummy-ui-anthropic-key-2222/, 'GET /api/settings must never leak raw keys');
    const settingsJson = JSON.parse(getText);
    assert.equal(settingsJson.hasKey, true);
    assert.equal(settingsJson.reviewer?.provider, 'anthropic');

    // 4. Real provider calls transmit the UI-configured dummy keys to the configured endpoints
    const primaryProv = resolveProvider(app.db);
    await primaryProv.chat({ system: 'test', messages: [{ role: 'user', content: 'hi' }], tools: [] });
    assert.equal(seenOpenAiAuth, `Bearer ${dummyPrimaryKey}`, 'primary provider must transmit UI-configured dummy apiKey');

    const reviewProv = resolveReviewProvider(app.db);
    assert.ok(reviewProv, 'review provider should resolve');
    await reviewProv.chat({ system: 'test', messages: [{ role: 'user', content: 'hi' }], tools: [] });
    assert.equal(seenAnthropicKey, dummyReviewKey, 'review provider must transmit UI-configured dummy reviewApiKey');

    // 5. Default single-token MCP review explicitly marks roleSeparationEnforced: false (never pretends cryptographic separation)
    const slug = 'prov-ep';
    const projRoot = path.join(tmpDir, 'projects', slug);
    const epDir = path.join(projRoot, 'src', 'episodes', slug);
    const outDir = path.join(projRoot, 'out', slug);
    fs.mkdirSync(path.join(epDir, 'shots'), { recursive: true });
    fs.mkdirSync(path.join(outDir, 'sheets'), { recursive: true });
    fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify({ id: 'ProvEp', slug, aspect: '9:16', script: [{ text: 'Test.' }], shots: [{ id: 'S1' }] }));
    fs.writeFileSync(path.join(epDir, 'timeline.json'), JSON.stringify({ fps: 30, total: 60, segments: [{ shot: 'S1', a: 0, b: 60 }], shots: [{ id: 'S1', len: 60, key: 12 }] }));
    fs.writeFileSync(path.join(epDir, 'shots', 'S1.tsx'), 'export const S1 = () => null;\n');
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), "export { S1 } from './shots/S1';\n");
    fs.writeFileSync(path.join(outDir, 'storyboard.jpg'), Buffer.from('JPG'));
    fs.writeFileSync(path.join(outDir, 'sheets', 'sheet-01.jpg'), Buffer.from('JPG'));
    app.db.createProject(slug, slug, projRoot);

    const postMcp = async (name, args) => {
      const r = await fetch(`${base}/api/mcp-tool`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-whatif-mcp-token': cfg.mcpToken },
        body: JSON.stringify({ name, arguments: args }),
      });
      return r.json();
    };
    const pack = await postMcp('whatif_review_pack', { episode: slug });
    assert.equal(pack.ok, true, pack.summary);
    const save = await postMcp('whatif_save_review', {
      episode: slug,
      packToken: pack.data.packToken,
      pass: true,
      summary: 'Checked',
      issues: [],
    });
    assert.equal(save.ok, true, save.summary);
    assert.equal(save.data.roleSeparationEnforced, false, 'default single-token MCP must explicitly report roleSeparationEnforced=false');
    assert.equal(save.data.callerRole, 'shared-mcp');
    const revOnDisk = JSON.parse(fs.readFileSync(path.join(outDir, 'review.json'), 'utf8'));
    assert.equal(revOnDisk.roleSeparationEnforced, false);
  } finally {
    await app.close();
    mockLlm.closeAllConnections?.();
    mockLlm.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
