import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.STUDIO_EPISODES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'film-'));
const { textTokens, alignWords, beatsOf, narratorPov, chooseProposal, buildSource } = await import('../studio-3d/film/source.mjs');
const { checkScript, timeline, rhythmLimits } = await import('../studio-3d/film/script.mjs');
const { markStage, status } = await import('../studio-3d/film/episode.mjs');

test('source: paragraphs and voice directions follow the spoken words, even where the ASR wrote a number', () => {
  const text = '[confident] « Je démissionne », lâche Mathis. Malgré deux boulots.\n\n[softly] C’était sa mère.';
  const spoken = ['Je', 'démissionne,', 'lâche', 'Mathis.', 'Malgré', '2', 'boulots.', "C'était", 'sa', 'mère.'].map((word, i) => ({ word, start: i * 0.5, end: i * 0.5 + 0.4 }));
  const words = alignWords(spoken, textTokens(text));
  assert.deepEqual(words.map((w) => w.para), [0, 0, 0, 0, 0, 0, 0, 1, 1, 1]);
  assert.equal(words[0].cue, 'confident');
  assert.equal(words[9].cue, 'softly');
  const beats = beatsOf(words);
  assert.deepEqual(beats.map((b) => [b.id, b.fromWord, b.toWord, b.cues[0]]), [['B1', 0, 6, 'confident'], ['B2', 7, 9, 'softly']]);
  assert.equal(narratorPov(text), 'third');
  assert.equal(narratorPov('Je suis rentré chez moi, mon père dormait, je me suis assis.'), 'first');
});

test('source: the proposal the voice was made from wins over the selected one', () => {
  const ps = [{ id: 1, is_selected: 1, created_at: 'b' }, { id: 2, is_selected: 0, created_at: 'a' }];
  assert.equal(chooseProposal(ps, { proposal_id: 2 }).id, 2);
  assert.equal(chooseProposal(ps, null).id, 1);
  const src = buildSource({ videoId: 'x', video: {}, proposal: { id: 1, translation: 'un deux trois' }, tts: { exists: true, proposal_id: 2, transcript: [{ words: [{ word: 'un', start: 0, end: 1 }] }], duration_seconds: 1 } });
  assert.match(src.notes[0], /proposal 2/);
});

// a 24-word source, 0.5 s per word: 12.5 s with the tail
const SRC = { voice: { duration: 11.9 }, words: 'Il ouvre la porte. Elle sursaute, renverse sa tasse, puis rit. Dehors il pleut fort. Ils sortent ensemble sous la pluie et courent vite.'.split(' ').map((w, i) => ({ i, w, start: i * 0.5, end: i * 0.5 + 0.45 })) };
const person = (id, is = 'happy') => ({ id, does: 'pousse la porte du plat de la main', hands: 'main droite à plat', face: { is, amount: 0.5 } });
const goodScript = () => ({
  aspect: '9:16',
  cast: [{ id: 'leo', name: 'Léo', age: 30, heightM: 1.8, build: 'slim', look: { hair: 'brun', outfit: 'veste' } }, { id: 'ana', name: 'Ana', age: 28, heightM: 1.65, build: 'average', look: { hair: 'roux', outfit: 'robe' } }],
  places: [{ id: 'salon', name: 'salon', interior: true, time: 'day', light: 'fenêtre', set: ['mur avec fenêtre', 'canapé', 'table basse', 'porte'] }, { id: 'rue', name: 'rue', interior: false, time: 'day', light: 'ciel gris', sky: 'builtin:overcast-field', set: ['trottoir', 'immeubles', 'lampadaire', 'voiture garée'] }],
  shots: [
    { fromWord: 0, place: 'salon', size: 'close', angle: 'low', view: 'front', move: 'snap', fx: [{ kind: 'punch' }], cast: [person('leo')], sfx: [{ what: 'porte' }] },
    { fromWord: 4, place: 'salon', size: 'medium', angle: 'eye', view: '3/4-left', move: 'still', cast: [person('ana', 'surprised')], sfx: [{ what: 'cri' }] },
    { fromWord: 6, place: 'salon', size: 'insert', angle: 'high', move: 'still', insert: { kind: 'object', show: 'la tasse renversée' }, sfx: [{ what: 'tasse' }] },
    { fromWord: 9, place: 'salon', size: 'wide', angle: 'eye', view: 'front', move: 'push', cast: [person('ana'), person('leo')] },
    { fromWord: 11, place: 'rue', size: 'establishing', angle: 'high', view: 'front', move: 'pan', transition: 'whip', cast: [person('leo')], sfx: [{ what: 'pluie' }] },
    { fromWord: 15, place: 'rue', size: 'medium', angle: 'eye', view: 'back', move: 'track', cast: [person('leo'), person('ana')] },
    { fromWord: 18, place: 'rue', size: 'close', angle: 'low', view: '3/4-right', move: 'push', cast: [person('ana')], sfx: [{ what: 'pas dans les flaques' }] },
    { fromWord: 21, place: 'rue', size: 'wide', angle: 'top', view: 'front', move: 'pull', cast: [person('leo'), person('ana')] },
  ].map((s, k) => ({ id: `S${k + 1}`, see: 'ce que montre clairement cette image du film', ...s })),
});

test('script: a well cut script passes, and every shot gets its time from the voice', () => {
  const r = checkScript(goodScript(), SRC);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.shots.map((s) => [s.start, s.end]).slice(0, 2), [[0, 2], [2, 3]]);
  assert.equal(r.shots.at(-1).end, 12.5);
  assert.equal(r.shots[0].line, 'Il ouvre la porte.');
  assert.deepEqual(rhythmLimits(12.5), { minCutsPerMin: 24, maxShotSec: 3.8, label: 'short clip' });
});

test('script: the What If rhythm rules reject a monotonous or badly cut script', () => {
  const at = (mut) => { const s = goodScript(); mut(s); return checkScript(s, SRC).errors.join('\n'); };
  assert.match(at((s) => { s.shots[1].fromWord = 3; }), /right after "la"/);                         // « la | porte »
  assert.match(at((s) => { s.shots.splice(1, 1); s.shots.forEach((x, k) => { x.id = `S${k + 1}`; }); }), /S1 lasts 3.00 s/);
  assert.match(at((s) => { for (const x of s.shots) x.move = x.size === 'insert' ? 'still' : 'push'; }), /camera move "push"|three "push"/);
  assert.match(at((s) => { for (const x of s.shots) x.size = x.size === 'insert' ? 'insert' : 'medium'; }), /framings are only/);
  assert.match(at((s) => { for (const x of s.shots) x.sfx = []; }), /sounds on 0\/8/);
  assert.match(at((s) => { s.shots[0].cast[0].does = 'est là'; }), /concrete action/);
  assert.match(at((s) => { s.cast[0].heightM = 180; }), /heightM 180/);
  assert.match(at((s) => { s.places[0].set = ['canapé']; }), /at least 4/);
  assert.match(at((s) => { s.shots[0].vfx = [{ preset: 'laser', where: 'main' }]; }), /"laser" is not one of/);
});

test('ledger: running a stage again makes the later ones stale', () => {
  markStage('demo', 'source'); markStage('demo', 'script'); markStage('demo', 'cozy');
  assert.deepEqual(status('demo'), { slug: 'demo', done: ['source', 'script', 'cozy'], stale: [], next: 'motion' });
  markStage('demo', 'script');
  assert.deepEqual(status('demo'), { slug: 'demo', done: ['source', 'script'], stale: ['cozy'], next: 'cozy' });
});
