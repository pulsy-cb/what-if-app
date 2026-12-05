import assert from 'node:assert/strict';
import test from 'node:test';
import { cutList, transitionOf, jobsOf, fadesOf, report } from '../studio-3d/film/render.mjs';

const previews = [
  { place: 'chambre', file: '/c.json', shots: [{ name: 'S1', from: 0, to: 23 }, { name: 'S3', from: 24, to: 71 }] },
  { place: 'cuisine', file: '/k.json', shots: [{ name: 'S2', from: 0, to: 47 }] },
];

test('the cut follows the script\'s order across places, with each shot\'s frames in its own place', () => {
  const cuts = cutList(previews, [{ id: 'S1' }, { id: 'S2', transition: 'fondu au noir' }, { id: 'S3' }, { id: 'S9' }]);
  assert.deepEqual(cuts.map((c) => `${c.shot}@${c.place}:${c.from}-${c.to}`), ['S1@chambre:0-23', 'S2@cuisine:0-47', 'S3@chambre:24-71']);
  assert.equal(cuts[1].transition, 'fade');
  assert.deepEqual(cutList(previews, []).map((c) => c.shot), ['S1', 'S3', 'S2']);
});

test('transitions: French or English words, a cut by default', () => {
  assert.equal(transitionOf('cut'), 'cut');
  assert.equal(transitionOf(undefined), 'cut');
  assert.equal(transitionOf('fade to black'), 'fade');
  assert.equal(transitionOf('fondu enchaîné'), 'dissolve');
  assert.equal(transitionOf('cross-dissolve'), 'dissolve');
});

test('Modal jobs: a place\'s shots in chunks, never mixing places', () => {
  const cuts = cutList(previews, [{ id: 'S1' }, { id: 'S2' }, { id: 'S3' }]);
  const jobs = jobsOf(cuts, 50);
  assert.deepEqual(jobs.map((j) => `${j.place}:${j.cuts.map((c) => c.shot).join('+')}`), ['chambre:S1', 'chambre:S3', 'cuisine:S2']);
  assert.equal(jobsOf(cuts, 1000).length, 2);
  assert.ok(jobsOf(cuts, 1000).every((j) => new Set(j.cuts.map((c) => c.preview)).size === 1));
});

test('fades: a fade closes its shot and opens the next, the film ends on a short fade out', () => {
  const cuts = cutList(previews, [{ id: 'S1', transition: 'fade' }, { id: 'S2' }, { id: 'S3' }]);
  const f = fadesOf(cuts, 24);
  assert.equal(f[0].in, 0); assert.equal(f[0].out, 0.333);   // a 1 s shot: at most a third of it
  assert.equal(f[1].in, 0.35); assert.equal(f[1].out, 0);
  assert.ok(f[2].out > 0 && f[2].out <= 0.4);
  assert.equal(f[0].dur, 1);
});

test('the report names the file, its size and length, and the transitions', () => {
  const text = report({ ok: true, file: 'out/ep.mp4', width: 1080, height: 1920, duration: 40.2, frames: 965, fps: 24, audio: 'out/mix.wav', shots: [{ shot: 'S1', transition: 'fade' }, { shot: 'S2', transition: 'cut' }], notes: ['Modal T4 × 6, 90 s'], warnings: [] });
  assert.match(text, /out\/ep\.mp4: 1080×1920, 40\.2 s/);
  assert.match(text, /S1 → fade/);
  assert.match(report({ ok: false, errors: ['nothing dressed yet'], warnings: [] }), /NOT RENDERED/);
});
