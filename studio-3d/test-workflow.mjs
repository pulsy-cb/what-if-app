import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  planEpisodeShots,
  buildEpisodePin,
  writeDirectorDoc,
  editEpisodeShot,
} from './src/workflow-2d-parity.mjs';

function makeTempEpisode() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf3d-test-'));
  const words = [
    { w: 'Je', s: 0.0, e: 0.2 },
    { w: 'marche', s: 0.25, e: 0.7 },
    { w: 'sous', s: 0.75, e: 1.0 },
    { w: 'la', s: 1.05, e: 1.2 },
    { w: 'pluie', s: 1.25, e: 1.7, p: ',' },
    { w: 'et', s: 1.8, e: 2.0 },
    { w: 'mon', s: 2.05, e: 2.3 },
    { w: 'sac', s: 2.35, e: 2.8, p: '.' },
  ];
  fs.writeFileSync(path.join(dir, 'words.json'), JSON.stringify(words));
  fs.writeFileSync(
    path.join(dir, 'meta.json'),
    JSON.stringify({ slug: 'test-ep', lang: 'fr', aspect: '9:16', durationSec: 3.1 })
  );
  return { dir, words };
}

test('planEpisodeShots creates plan.json, modular shots/*.json, and supports append', () => {
  const { dir } = makeTempEpisode();
  try {
    const res1 = planEpisodeShots(dir, {
      mood: 'tension',
      time: 'night',
      defaultRoom: 'street',
      cast: [{ id: 'nora', label: 'Nora', vrmFile: 'nora.vrm' }],
      shots: [{ fromWord: 0, cam: 'wide', angle: 'low' }],
      finalize: false,
    });
    assert.equal(res1.ok, true);
    assert.equal(res1.cutsCount, 1);
    assert.equal(res1.finalized, false);

    const res2 = planEpisodeShots(dir, {
      append: true,
      finalize: true,
      shots: [{ fromWord: 5, cam: 'close', angle: 'high' }],
    });
    assert.equal(res2.cutsCount, 2);
    assert.equal(res2.finalized, true);

    const ep = JSON.parse(fs.readFileSync(path.join(dir, 'episode_3d.json'), 'utf8'));
    assert.equal(ep.cuts.length, 2);
    assert.equal(ep.cuts[0].startSec, 0);
    assert.equal(ep.cuts[0].endSec, 1.8);
    assert.equal(ep.cuts[1].startSec, 1.8);
    assert.equal(ep.cuts[1].endSec, 3.1);
    assert.equal(ep.cuts[1].lighting, 'night');
    assert.ok(fs.existsSync(path.join(dir, 'shots', 'C01.json')));
    assert.ok(fs.existsSync(path.join(dir, 'shots', 'C02.json')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('buildEpisodePin infers POV, readiness flags, and per-cut word windows', () => {
  const { dir } = makeTempEpisode();
  try {
    planEpisodeShots(dir, {
      mood: 'mystery',
      defaultRoom: 'street',
      shots: [
        { fromWord: 0, cam: 'wide' },
        { fromWord: 5, cam: 'close' },
      ],
    });
    const pinBefore = buildEpisodePin(dir);
    assert.equal(pinBefore.pov, 'first');
    assert.equal(pinBefore.lang, 'fr');
    assert.equal(pinBefore.directorReady, false);
    assert.equal(pinBefore.shots.length, 2);
    assert.ok(pinBefore.shots[0].words.includes('[0@0.00s] Je'));
    assert.ok(pinBefore.shots[1].words.includes('[7@2.35s] sac.'));

    assert.throws(() => writeDirectorDoc(dir, 'too short'), /200 characters/);
    writeDirectorDoc(dir, 'A'.repeat(220));
    const pinAfter = buildEpisodePin(dir);
    assert.equal(pinAfter.directorReady, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('editEpisodeShot enforces DIRECTOR.md, merges single cut, and rolls back on error', () => {
  const { dir, words } = makeTempEpisode();
  try {
    planEpisodeShots(dir, {
      defaultRoom: 'street',
      cast: [{ id: 'nora', label: 'Nora', vrmFile: 'nora.vrm' }],
      shots: [
        { fromWord: 0, cam: 'wide' },
        { fromWord: 5, cam: 'close' },
      ],
    });

    assert.throws(
      () => editEpisodeShot(dir, { id: 'C02', cut: { actors: [{ id: 'nora', pos: [0, 0, 0] }] } }),
      /DIRECTOR\.md/
    );

    writeDirectorDoc(dir, 'Direction artistique 3D : rue sous la pluie, eclairage dramatique, Nora en manteau. '.repeat(4));

    const scenes = { street: { items: [] } };
    const castIds = new Set(['nora']);

    const okRes = editEpisodeShot(dir, {
      id: 'C02',
      cut: {
        actors: [{ id: 'nora', pos: [0, 0, 0], emotion: 'determined' }],
        camera: { cam: 'close', angle: 'low', move: 'snap' },
      },
      scenes,
      words,
      castIds,
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.cutsCount, 2);

    // Invalid actor should throw and roll back C02.json
    assert.throws(
      () =>
        editEpisodeShot(dir, {
          id: 'C02',
          cut: { actors: [{ id: 'ghost_actor', pos: [0, 0, 0] }] },
          scenes,
          words,
          castIds,
        }),
      /unknown or duplicate actor/
    );

    const c02After = JSON.parse(fs.readFileSync(path.join(dir, 'shots', 'C02.json'), 'utf8'));
    assert.equal(c02After.actors[0].id, 'nora');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
