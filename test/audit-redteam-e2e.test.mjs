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

