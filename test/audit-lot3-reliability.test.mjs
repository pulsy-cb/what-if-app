import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const NEEDS_NUMPY = (() => {
  try {
    execFileSync('python3', ['-c', 'import numpy'], { stdio: 'ignore' });
    return {};
  } catch {
    return { skip: 'numpy not installed' };
  }
})();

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
    const sample = Math.max(-1, Math.min(1, amp * Math.sin((2 * Math.PI * freqHz * i) / sr)));
    buf.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  fs.writeFileSync(filePath, buf);
}

function makeMp3(filePath, freqHz, durSec, amp = 0.25) {
  const wav = filePath + '.tmp.wav';
  makeWav(wav, freqHz, durSec, amp);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', wav, '-c:a', 'libmp3lame', '-b:a', '96k', filePath]);
  fs.unlinkSync(wav);
}

test('Lot 3 (BUG-05): transient :8005 HTTP 503 errors NEVER trigger paid TTS or paid transcription/translation', async () => {
  let paidTtsCalls = 0;
  let paidTranscribeCalls = 0;
  let paidTranslateCalls = 0;

  const srv = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    res.setHeader('Content-Type', 'application/json');
    if (/\/videos\/[^/]+$/.test(url.pathname)) {
      res.end(JSON.stringify({ id: 'vid503', title: 'Test 503', duration_seconds: 30 }));
      return;
    }
    if (/\/tts\/check/.test(url.pathname)) {
      res.statusCode = 503;
      res.end(JSON.stringify({ detail: 'temporary upstream error' }));
      return;
    }
    if (/\/translations$/.test(url.pathname)) {
      res.statusCode = 503;
      res.end(JSON.stringify({ detail: 'temporary db lock' }));
      return;
    }
    if (/\/tts\/(elevenlabs|fish)/.test(url.pathname)) {
      paidTtsCalls++;
      res.end(JSON.stringify({ id: 1, audioPath: '/audio/fake.mp3' }));
      return;
    }
    if (/\/transcribe/.test(url.pathname)) {
      paidTranscribeCalls++;
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (/\/translate\/generate/.test(url.pathname)) {
      paidTranslateCalls++;
      res.end(JSON.stringify({ proposals: [] }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'not found' }));
  });

  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot3-503-'));
  try {
    const slug = 'transient-err';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    fs.mkdirSync(epDir, { recursive: true });
    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify({
        id: slug,
        source: { videoId: 'vid503' },
        script: [{ text: 'Un texte français de test pour vérifier les erreurs réseau.' }],
      }),
    );
    const env = { ...process.env, WHATIF_NOUVEAU_URL: `http://127.0.0.1:${port}` };

    // 1. source_import.py must fail on HTTP 503 from /translations WITHOUT calling /transcribe or /translate/generate
    const srcErr = await execFileAsync('python3', [path.resolve('pipeline/source_import.py'), slug, '--video', 'vid503'], {
      cwd: dir,
      env,
      encoding: 'utf8',
    }).catch((e) => e);
    assert.ok(srcErr instanceof Error && srcErr.code !== 0, 'source_import.py must fail on HTTP 503');
    assert.equal(paidTranscribeCalls, 0, 'must NEVER call transcribe on transient 503');
    assert.equal(paidTranslateCalls, 0, 'must NEVER call translate/generate on transient 503');

    // 2. voice_fish.py must fail on HTTP 503 from /tts/check WITHOUT calling /tts/elevenlabs
    const vErr = await execFileAsync('python3', [path.resolve('pipeline/voice_fish.py'), slug], {
      cwd: dir,
      env,
      encoding: 'utf8',
    }).catch((e) => e);
    assert.ok(vErr instanceof Error && vErr.code !== 0, 'voice_fish.py must fail on HTTP 503 from tts_check');
    assert.equal(paidTtsCalls, 0, 'must NEVER call paid ElevenLabs TTS after transient 503 on tts_check');
  } finally {
    srv.closeAllConnections?.();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

