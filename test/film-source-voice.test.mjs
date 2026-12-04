import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { importSource, overlap, reusable, detectNarrator } from '../studio-3d/film/source.mjs';

// a fake :8005: one video, one proposal, a voice store, ElevenLabs and Deepgram that answer what the test says
const TEXT = "Mathis ouvre la porte du garage. Il découvre une vieille voiture couverte de poussière.";
const WORDS = TEXT.split(' ').map((w, i) => ({ word: w, start: i * 0.4, end: i * 0.4 + 0.35 }));

function fake8005({ check, heard = WORDS } = {}) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let body = Buffer.alloc(0);
    for await (const c of req) body = Buffer.concat([body, c]);
    const url = req.url.split('?')[0];
    calls.push({ method: req.method, url: req.url, body: body.toString('utf8') });
    const json = (code, v) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
    if (url === '/api/videos/VIDEO123') return json(200, { title: 'The garage', title_fr: 'Le garage' });
    if (url === '/api/videos/VIDEO123/translations') return json(200, { proposals: [{ id: 7, is_selected: 1, title: 'Le garage', translation: TEXT }] });
    if (url === '/api/videos/VIDEO123/tts/check') return typeof check === 'number' ? json(check, { detail: 'boom' }) : json(200, check ?? { exists: false });
    if (url === '/api/videos/VIDEO123/tts/elevenlabs') return json(200, { audioPath: '/downloads/tts/new.mp3' });
    if (url.startsWith('/downloads/tts/')) { res.writeHead(200, { 'content-type': 'audio/mpeg' }); return res.end(Buffer.from('ID3fake')); }
    if (url === '/api/videos/VIDEO123/tts/transcribe') return json(200, { transcript: [{ words: heard }] });
    json(404, { detail: 'not found' });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, calls, url: `http://127.0.0.1:${server.address().port}` })));
}

async function withFake(opts, fn) {
  const fake = await fake8005(opts);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-voice-'));
  const env = { ...process.env };
  process.env.WHATIF_NOUVEAU_URL = fake.url;
  process.env.STUDIO_EPISODES_DIR = dir;
  try {
    await fn(fake, dir);
  } finally {
    process.env = env;
    fake.server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('the narrator is picked from the text, as in the What If app', () => {
  assert.equal(detectNarrator(TEXT).voiceName, 'Hugo');
});

test('no voice on :8005: it is made there (Hugo, eleven_v4, 1.15), timed by Deepgram, and paid once', async () => {
  await withFake({}, async (fake, dir) => {
    const src = await importSource('ep', 'VIDEO123');
    const made = fake.calls.find((c) => c.url.endsWith('/tts/elevenlabs'));
    const sent = JSON.parse(made.body);
    assert.deepEqual([sent.voiceId, sent.modelId, sent.speed, sent.proposalId, sent.text], ['3Tp5mYhT9wrfnry9pzvV', 'eleven_v4', 1.15, 7, TEXT]);
    assert.ok(fake.calls.some((c) => c.url === '/api/videos/VIDEO123/tts/transcribe?lang=fr'));
    assert.equal(src.credits, TEXT.length);
    assert.equal(src.voice.how, 'generated');
    assert.equal(src.words.length, WORDS.length);
    assert.ok(src.words.every((w) => w.matched));
    assert.ok(fs.existsSync(path.join(dir, 'ep', 'voice.mp3')));
    assert.match(src.notes.join('\n'), /Hugo.*paid/);
  });
});

test('a voice on :8005 without timings is timed, not paid again', async () => {
  await withFake({ check: { exists: true, path: '/downloads/tts/old.mp3', voice: 'elevenlabs:3Tp5mYhT9wrfnry9pzvV', proposal_id: 7, file_exists: true } }, async (fake) => {
    const src = await importSource('ep', 'VIDEO123');
    assert.ok(!fake.calls.some((c) => c.url.endsWith('/tts/elevenlabs')));
    assert.equal(src.credits, 0);
    assert.equal(src.voice.how, 'transcribed');
  });
});

test('a voice with its timings is kept as it is', async () => {
  await withFake({ check: { exists: true, path: '/downloads/tts/old.mp3', voice: 'upload', proposal_id: 7, transcript: [{ words: WORDS }], duration_seconds: 6 } }, async (fake) => {
    const src = await importSource('ep', 'VIDEO123');
    assert.ok(!fake.calls.some((c) => c.method === 'POST'));
    assert.equal(src.credits, 0);
  });
});

test('a :8005 that does not answer is not a reason to pay: refused', async () => {
  await withFake({ check: 502 }, async (fake) => {
    await assert.rejects(importSource('ep', 'VIDEO123'), /refusing to pay/);
    assert.ok(!fake.calls.some((c) => c.method === 'POST'));
  });
});

test('audio that does not say the text is refused', async () => {
  const other = 'Bonjour à tous et bienvenue dans cette nouvelle vidéo'.split(' ').map((w, i) => ({ word: w, start: i, end: i + 0.5 }));
  await withFake({ heard: other }, async () => {
    await assert.rejects(importSource('ep', 'VIDEO123'), /does not say/);
  });
});

test('the reuse and match rules', () => {
  assert.equal(reusable({ exists: true, path: 'a.mp3', voice: 'elevenlabs:OTHER' }, 'X'), false);
  assert.equal(reusable({ exists: true, path: 'a.mp3', voice: 'upload' }, 'X'), true);
  assert.equal(reusable({ exists: true, path: 'a.mp3', voice: '' }, 'X'), true);
  assert.equal(reusable({ exists: true, path: 'a.mp3', voice: 'elevenlabs:X', file_exists: false }, 'X'), false);
  assert.equal(overlap(TEXT, WORDS), 1);
});
