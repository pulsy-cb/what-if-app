import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildSound, buildCues, checkSon, keywordsOf, report, measureLufs } from '../studio-3d/film/sound.mjs';

const tone = (file, freq, dur, vol = 0.3) => execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${dur}`, '-af', `volume=${vol}`, '-ac', '2', file]);
const LIB = { 'chair_scrape-aa3f9b98': 200, 'phone_notif-d3cfbaa5': 900, 'cash_beep-922d01aa': 1500, 'whoosh_fast-5d97d6ee': 400, 'whoosh_heavy-3cf8dfd8': 300, 'glitch-4bc7163d': 2500, 'amb_supermarket-fce263c7': 120, 'amb_street-5970acd7': 150, 'bed_tension-5906ea42': 80 };

const words = Array.from({ length: 8 }, (_, i) => ({ i, w: `m${i}`, start: i, end: i + 0.5 }));
const shots = [
  { id: 'S1', place: 'chambre', start: 0, end: 2, line: 'a', sfx: [{ atWord: 1, what: 'chaise de bureau qui grince quand il se penche' }], fx: [{ kind: 'punch' }] },
  { id: 'S2', place: 'chambre', start: 2, end: 4, line: 'b', sfx: [{ atWord: 3, what: 'petit bip d’interface' }], fx: [] },
  { id: 'S3', place: 'magasin', start: 4, end: 6, line: 'c', sfx: [{ atWord: 5, what: 'voix étouffée du patron dans le téléphone' }], fx: [{ kind: 'glitch' }] },
  { id: 'S4', place: 'chambre', start: 6, end: 8, line: 'd', sfx: [], fx: [] },
];
const tournage = { logline: 'Un streamer sans public découvre son unique spectateur.', places: [
  { id: 'chambre', name: 'chambre de Mathis', interior: true, time: 'night', mood: 'nuit bleutée' },
  { id: 'magasin', name: 'magasin discount', interior: true, time: 'day', mood: 'néons blancs' },
] };

/** a temp world: episodes dir, library, gen dir, fake Jev and fake ElevenLabs servers */
async function world({ jevChoose = null, eleven = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'film-sound-'));
  const lib = path.join(root, 'lib'), gen = path.join(root, 'sfx', 'gen'), eps = path.join(root, 'eps');
  fs.mkdirSync(lib); fs.mkdirSync(path.join(eps, 'ep'), { recursive: true });
  for (const [n, f] of Object.entries(LIB)) tone(path.join(lib, `${n}.mp3`), f, 1.5);
  tone(path.join(eps, 'ep', 'voice.mp3'), 330, 8, 0.4);
  const put = (n, v) => fs.writeFileSync(path.join(eps, 'ep', n), JSON.stringify(v));
  put('shots.json', { shots }); put('source.json', { words, voice: { duration: 8 } }); put('tournage.json', tournage);
  const small = path.join(root, 'tiny.mp3'); tone(small, 700, 1);
  const calls = { jev: [], eleven: [] };
  const jevSrv = http.createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
    const body = JSON.parse(b); calls.jev.push(body);
    const answers = {};
    for (const [id, q] of Object.entries(body.questions)) {
      if (q.type === 'noul') answers[id] = { noul: 0.9 };
      else {
        const labels = Object.keys(q.criteria), want = jevChoose ? jevChoose(body.state.besoin, labels) : labels[0];
        const probs = typeof want === 'object' ? want : { [want]: 0.9 };
        const choice = typeof want === 'object' ? Object.entries(want).sort((x, y) => y[1] - x[1])[0][0] : want;
        answers[id] = { choice, confidence: probs[choice], probabilities: probs };
      }
    }
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ answers, usage: { input_tokens: 7 } }));
  }); });
  const elSrv = http.createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
    calls.eleven.push({ url: req.url, key: req.headers['xi-api-key'], body: JSON.parse(b) });
    res.setHeader('content-type', 'audio/mpeg'); res.end(fs.readFileSync(small));
  }); });
  await Promise.all([jevSrv, elSrv].map((s) => new Promise((r) => s.listen(0, '127.0.0.1', r))));
  const saved = { ...process.env };
  Object.assign(process.env, { STUDIO_EPISODES_DIR: eps, FILM_SFX_LIBRARY: lib, FILM_SFX_GEN_DIR: gen, FILM_SFX_USAGE: path.join(root, 'usage.json'), TYPE_SAFE_API_KEY: 'k', TYPESAFE_URL: `http://127.0.0.1:${jevSrv.address().port}`, ELEVENLABS_URL: `http://127.0.0.1:${elSrv.address().port}` });
  if (eleven) process.env.ELEVENLABS_API_KEY = 'el-key'; else delete process.env.ELEVENLABS_API_KEY;
  delete process.env.FILM_SFX_MAX_GEN;
  return { root, eps, dir: path.join(eps, 'ep'), gen, calls, put, usageFile: process.env.FILM_SFX_USAGE,
    async close() { jevSrv.close(); elSrv.close(); for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved); fs.rmSync(root, { recursive: true, force: true }); } };
}
// the fake Jev: the sound whose name contains the first matching word, else "none fits"
const choose = (besoin, labels) => {
  const rules = [[/chaise/, 'chair_scrape'], [/bip/, 'cash_beep'], [/impact/, 'whoosh_fast'], [/glitch/, 'glitch'], [/magasin/, 'amb_supermarket'], [/musical/, 'bed_tension']];
  const hit = rules.find(([re]) => re.test(besoin));
  return hit && labels.includes(hit[1]) ? hit[1] : 'aucun_ne_convient';
};

test('cues are timed on their words, one ambience per contiguous run of a place', () => {
  const { cues, ambience, music } = buildCues({ shots, words, tournage, total: 8 });
  assert.equal(cues.find((c) => c.id === 'S1:0').at, 1);
  assert.equal(cues.find((c) => c.id === 'S2:0').at, 3);
  assert.equal(cues.find((c) => c.id === 'S1:fx0').at, 0);
  assert.equal(cues.find((c) => c.id === 'S3:fx0').fx, 'glitch');
  assert.deepEqual(ambience.map((a) => [a.place, a.from, a.to]), [['chambre', 0, 4], ['magasin', 4, 6], ['chambre', 6, 8]]);
  assert.equal(music.to, 8);
  // a word outside its shot is clamped inside it
  const c2 = buildCues({ shots: [{ ...shots[0], sfx: [{ atWord: 7, what: 'x' }] }], words, tournage, total: 8 }).cues.find((c) => c.kind === 'sfx');
  assert.ok(c2.at <= 2);
  assert.ok(keywordsOf('la porte grince').all.has('creak'));
});

test('son.json is refused with the valid shots, places and sounds', () => {
  const lib = [{ file: 'a-12345678.mp3', label: 'a' }];
  const { errors } = checkSon({ cues: { 'S9:0': {}, 'S1:5': {}, 'S1:0': { file: 'nope.mp3' } }, ambience: { cave: {} }, music: { gainDb: 99 } }, { shots, places: ['chambre', 'magasin'], lib });
  assert.ok(errors.some((e) => /cues\.S9:0: no such cue.*shots: S1, S2, S3, S4/.test(e)));
  assert.ok(errors.some((e) => /cues\.S1:5: S1 has 1 sfx/.test(e)));
  assert.ok(errors.some((e) => /cues\.S1:0\.file: no such sound "nope.mp3" \(library: a-12345678\.mp3\)/.test(e)));
  assert.ok(errors.some((e) => /ambience\.cave: no such place \(places: chambre, magasin\)/.test(e)));
  assert.ok(errors.some((e) => /music\.gainDb/.test(e)));
});

test('with Jev: library picks, one generation for a missing sound, mixed at -14 LUFS, then reused without a second call', async () => {
  const w = await world({ jevChoose: choose });
  try {
    const r = await buildSound('ep');
    assert.ok(r.ok, report(r));
    const s = r.sound, cue = (id) => s.cues.find((c) => c.id === id);
    assert.match(cue('S1:0').file, /^chair_scrape-/); assert.equal(cue('S1:0').chosenBy, 'jev'); assert.equal(cue('S1:0').source, 'library');
    assert.match(cue('S2:0').file, /^cash_beep-/);
    assert.match(cue('S1:fx0').file, /^whoosh_fast-/); assert.equal(cue('S1:fx0').gainDb, -8);
    assert.match(cue('S3:fx0').file, /^glitch-/);
    assert.equal(cue('S3:0').source, 'generated');                  // the muffled voice is nowhere in the library
    assert.equal(s.ambience.length, 3);
    assert.match(s.ambience[1].file, /^amb_supermarket-/);
    assert.equal(s.ambience[0].source, 'generated'); assert.equal(s.ambience[0].file, s.ambience[2].file);
    assert.match(s.music.file, /^bed_tension-/);
    // exactly the two missing sounds were generated: the voice cue and the bedroom ambience
    assert.equal(w.calls.eleven.length, 2);
    assert.equal(w.calls.eleven[0].key, 'el-key'); assert.equal(w.calls.eleven[0].url, '/v1/sound-generation');
    assert.equal(w.calls.eleven[0].body.prompt_influence, 0.4);
    assert.ok(w.calls.eleven.some((c) => /voice/i.test(c.body.text)));        // the muffled voice
    assert.ok(w.calls.eleven.some((c) => /ambience/i.test(c.body.text)));   // and the bedroom
    assert.ok(w.calls.eleven.every((c) => c.body.duration_seconds >= 0.5 && c.body.duration_seconds <= 22));
    const cat = JSON.parse(fs.readFileSync(path.join(w.gen, 'catalog.json')));
    assert.equal(cat.length, 2);
    assert.ok(cat.every((c) => c.source === 'elevenlabs' && c.file && c.description.includes('|') && ['oneshot', 'ambience'].includes(c.kind) && fs.existsSync(path.join(w.gen, c.file))));
    assert.equal(s.generations.length, 2);
    // the mix: right length, right loudness; every file is in the usage ledger
    const wav = path.join(w.dir, 'out', 'mix.wav');
    assert.ok(fs.existsSync(wav) && fs.existsSync(path.join(w.dir, 'out', 'mix.mp3')));
    assert.ok(Math.abs(s.durationS - 8) <= 0.1, `duration ${s.durationS}`);
    assert.ok(Math.abs((await measureLufs(wav)) + 14) <= 1.5, `lufs ${s.lufs}`);
    assert.ok(Math.abs(s.lufs + 14) <= 1.5);
    assert.ok(s.jev.inputTokens > 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(w.usageFile))[cue('S1:0').file], ['ep']);
    const stage = JSON.parse(fs.readFileSync(path.join(w.dir, 'studio.json'))).stages.sound;
    assert.deepEqual(stage.files, ['sound.json', 'out/mix.wav', 'out/mix.mp3']);
    assert.match(report(r), /S1:0 .*chair_scrape/);

    // unchanged inputs: nothing is remixed and nothing is asked again
    const jevBefore = w.calls.jev.length;
    const again = await buildSound('ep');
    assert.equal(again.remixed, false); assert.equal(w.calls.jev.length, jevBefore); assert.equal(w.calls.eleven.length, 2);
    // a forced second run asks again, but the prompts are known: no second generation
    const forced = await buildSound('ep', { force: true });
    assert.ok(forced.ok); assert.equal(w.calls.eleven.length, 2);
    assert.equal(JSON.parse(fs.readFileSync(path.join(w.gen, 'catalog.json'))).length, 2);
  } finally { await w.close(); }
});

test('son.json wins over Jev: a chosen file, gain, offset, an ambience and the music turned off', async () => {
  const w = await world({ jevChoose: choose });
  try {
    w.put('son.json', { cues: { 'S1:0': { file: 'whoosh_heavy', gainDb: 3, offsetS: 0.25 }, 'S2:0': { off: true } }, ambience: { magasin: { off: true }, chambre: { file: 'amb_street-5970acd7.mp3' } }, music: { off: true } });
    const r = await buildSound('ep');
    assert.ok(r.ok, report(r));
    const c = r.sound.cues.find((x) => x.id === 'S1:0');
    assert.match(c.file, /^whoosh_heavy-/); assert.equal(c.chosenBy, 'agent'); assert.equal(c.gainDb, -3); assert.equal(c.at, 1.25);
    assert.ok(!r.sound.cues.some((x) => x.id === 'S2:0'));
    assert.deepEqual(r.sound.ambience.map((a) => a.place), ['chambre', 'chambre']);
    assert.ok(r.sound.ambience.every((a) => /^amb_street/.test(a.file) && a.chosenBy === 'agent'));
    assert.equal(r.sound.music, null);
    assert.equal(w.calls.eleven.length, 1);
    // a prompt override generates, and is not remade
    w.put('son.json', { cues: { 'S2:0': { prompt: 'a soft interface beep, clean' } }, music: { off: true } });
    const r2 = await buildSound('ep');
    assert.equal(r2.sound.cues.find((x) => x.id === 'S2:0').source, 'generated');
    const n = w.calls.eleven.length;
    await buildSound('ep', { force: true });                         // asks again: the bedroom ambience is now made...
    const m = w.calls.eleven.length;
    await buildSound('ep', { force: true });                         // ...and no prompt is ever made twice
    assert.equal(w.calls.eleven.length, m); assert.equal(m, n + 1);
    // an unknown cue is refused
    w.put('son.json', { cues: { 'S1:3': {} } });
    const bad = await buildSound('ep');
    assert.equal(bad.ok, false); assert.match(bad.errors[0], /son\.json cues\.S1:3/);
  } finally { await w.close(); }
});

test('the generation cap and a missing key keep the best library match with a warning', async () => {
  const w = await world({ jevChoose: (b) => (/chaise/.test(b) ? { chair_scrape: 0.2 } : /bip/.test(b) ? { cash_beep: 0.2, phone_notif: 0.1 } : 'aucun_ne_convient') });
  try {
    process.env.FILM_SFX_MAX_GEN = '1';
    const r = await buildSound('ep');
    assert.ok(r.ok, report(r));
    assert.equal(w.calls.eleven.length, 1);
    assert.ok(r.warnings.some((x) => /generation cap reached/.test(x)), r.warnings.join('\n'));
    assert.equal(r.sound.ambience[0].source, 'generated');           // the ambience spent the budget (it is heard longest)
    assert.match(r.sound.cues.find((c) => c.id === 'S1:0').file, /^chair_scrape-/);
    const weak = r.sound.cues.find((c) => c.id === 'S2:0');
    assert.match(weak.file, /^cash_beep-/);                          // the best library match, kept
    assert.ok(r.warnings.some((x) => /weak match "cash_beep"/.test(x)));
    assert.match(report(r), /generation cap reached/);
    delete process.env.ELEVENLABS_API_KEY; delete process.env.FILM_SFX_MAX_GEN;
    fs.rmSync(path.join(w.dir, 'sound.json'));
    const r2 = await buildSound('ep');
    assert.ok(r2.ok); assert.ok(r2.warnings.some((x) => /no ELEVENLABS_API_KEY/.test(x)));
  } finally { await w.close(); }
});

test('without Jev the keyword match chooses (French words → English sound names)', async () => {
  const w = await world({ eleven: false });
  try {
    delete process.env.TYPE_SAFE_API_KEY; delete process.env.TYPESAFE_API_KEY;
    const r = await buildSound('ep');
    assert.ok(r.ok, report(r));
    const cue = (id) => r.sound.cues.find((c) => c.id === id);
    assert.match(cue('S1:0').file, /^chair_scrape-/); assert.equal(cue('S1:0').chosenBy, 'keywords');
    assert.match(cue('S2:0').file, /^(cash_beep|phone_notif)-/);
    assert.match(cue('S3:fx0').file, /^glitch-/);
    assert.match(r.sound.ambience.find((a) => a.place === 'magasin').file, /^amb_supermarket-/);
    assert.equal(w.calls.jev.length, 0); assert.equal(w.calls.eleven.length, 0);
    assert.equal(r.sound.jev.on, false);
    assert.ok(Math.abs(r.sound.durationS - 8) <= 0.1);
  } finally { await w.close(); }
});

test('variety: a sound heard in three other episodes gives way to a close, less used alternative', async () => {
  const w = await world({ jevChoose: (b) => (/impact/.test(b) ? { whoosh_fast: 0.6, whoosh_heavy: 0.5, glitch: 0.1 } : 'aucun_ne_convient'), eleven: false });
  try {
    fs.writeFileSync(w.usageFile, JSON.stringify({ 'whoosh_fast-5d97d6ee.mp3': ['x', 'y', 'z'] }));
    const r = await buildSound('ep');
    assert.match(r.sound.cues.find((c) => c.id === 'S1:fx0').file, /^whoosh_heavy-/);
  } finally { await w.close(); }
});
