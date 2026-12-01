import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  focalMmToFovDeg,
  fovDegToFocalMm,
  nearestPrimeMm,
  stepCriticalSpring,
  sampleCatmullRomRail,
  computeMultiSubjectFraming,
  clampCameraToRoom,
  solveHoldBodyAdjustment,
} from './src/cinema-camera.js';
import { editEpisodeShot, undoEpisodeEdit } from './src/workflow-2d-parity.mjs';
import { validateEpisodeTimeline } from './validate-episode.mjs';

test('Cinema optics: focalMm <-> fovDeg round-trip and prime snapping on 9:16 & 16:9', () => {
  for (const aspect of [9 / 16, 16 / 9]) {
    const f24 = focalMmToFovDeg(24, aspect);
    const f50 = focalMmToFovDeg(50, aspect);
    const f85 = focalMmToFovDeg(85, aspect);
    assert.ok(f85 < f50 && f50 < f24, `Expected f85 < f50 < f24, got ${f85}, ${f50}, ${f24}`);
    const back50 = fovDegToFocalMm(f50, aspect);
    assert.ok(Math.abs(back50 - 50) < 0.25, `Expected round-trip ~50, got ${back50}`);
    assert.equal(nearestPrimeMm(f85, aspect), 85);
  }
});

test('Critically damped spring: converges smoothly without overshoot even at omega=20', () => {
  let pos = 0;
  let vel = 0;
  for (let i = 0; i < 60; i++) {
    [pos, vel] = stepCriticalSpring(pos, vel, 1.0, 20, 1 / 30);
    assert.ok(pos <= 1.005, `Spring overshot target: ${pos}`);
  }
  assert.ok(Math.abs(pos - 1.0) < 0.001);
});

test('Catmull-Rom rail: hits endpoints, curves smoothly, and resolves lensMm', () => {
  const rail = [
    { pos: [0, 1.4, 3], target: [0, 1.3, 0], lensMm: 35 },
    { pos: [1.5, 1.6, 2], target: [0, 1.3, 0], lensMm: 50 },
    { pos: [2.2, 1.8, 0], target: [0, 1.3, 0], lensMm: 85 },
  ];
  const s0 = sampleCatmullRomRail(rail, 0, { aspect: 9 / 16, ease: 'linear' });
  const sMid = sampleCatmullRomRail(rail, 0.5, { aspect: 9 / 16, ease: 'linear' });
  const s1 = sampleCatmullRomRail(rail, 1, { aspect: 9 / 16, ease: 'linear' });

  assert.ok(Math.hypot(s0.pos[0] - 0, s0.pos[2] - 3) < 1e-4);
  assert.ok(Math.hypot(s1.pos[0] - 2.2, s1.pos[2] - 0) < 1e-4);
  assert.ok(sMid.pos[0] > 0.5 && sMid.pos[0] < 2.0);
  assert.ok(s1.fov < s0.fov);
});

test('Multi-subject framing: pulls back further in narrow 9:16 than wide 16:9', () => {
  const subjects = [
    { id: 'alice', head: [-0.7, 1.6, 0], feet: [-0.7, 0, 0], forward: [0, 0, 1] },
    { id: 'bob', head: [0.7, 1.65, 0], feet: [0.7, 0, 0], forward: [0, 0, 1] },
  ];
  const f916 = computeMultiSubjectFraming(subjects, { fovDeg: 40, aspect: 9 / 16 });
  const f169 = computeMultiSubjectFraming(subjects, { fovDeg: 40, aspect: 16 / 9 });
  assert.ok(f916.dist > f169.dist, `Expected 9:16 dist (${f916.dist}) > 16:9 dist (${f169.dist})`);
});

test('HoldBody & room clamp: re-aims off-frame joints and respects room walls', () => {
  const roomData = { size: [5, 4], height: 2.85, shell: { type: 'interior' } };
  const clamped = clampCameraToRoom([4.0, 5.0, -3.5], roomData);
  assert.ok(clamped[0] <= 2.3 && clamped[1] <= 2.7 && clamped[2] >= -1.8);

  const adj = solveHoldBodyAdjustment({
    pos: [0, 1.4, 2.0],
    target: [0, 1.4, 0],
    fovDeg: 35,
    aspect: 9 / 16,
    points: [
      [0, 2.25, 0], // high raised hand/head above center
      [0, 1.4, 0],
    ],
    roomData,
  });
  assert.equal(adj.adjusted, true);
  assert.ok(adj.target[1] > 1.4, `Expected target.y to rise above 1.4, got ${adj.target[1]}`);
});

test('Transactional undoEpisodeEdit restores previous cut state', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wave2-undo-'));
  try {
    fs.writeFileSync(path.join(tmp, 'DIRECTOR.md'), 'D'.repeat(240));
    fs.mkdirSync(path.join(tmp, 'shots'), { recursive: true });
    const orig = { id: 'C01', startSec: 0, endSec: 2, room: 'cafe', camera: { cam: 'wide' }, actors: [] };
    fs.writeFileSync(path.join(tmp, 'shots', 'C01.json'), JSON.stringify(orig, null, 2));
    fs.writeFileSync(path.join(tmp, 'episode_meta.json'), JSON.stringify({ slug: 'test', durationSec: 2, cast: [] }));

    const ed = editEpisodeShot(tmp, {
      id: 'C01',
      cut: { camera: { cam: 'close', lensMm: 85 } },
      requireDirector: true,
    });
    assert.ok(ed.editId);
    assert.deepEqual(ed.diffKeys, ['camera']);

    const afterEdit = JSON.parse(fs.readFileSync(path.join(tmp, 'shots', 'C01.json'), 'utf8'));
    assert.equal(afterEdit.camera.lensMm, 85);

    const undone = undoEpisodeEdit(tmp, { editId: ed.editId });
    assert.equal(undone.undoneEditId, ed.editId);
    assert.equal(undone.remainingHistory, 0);

    const restored = JSON.parse(fs.readFileSync(path.join(tmp, 'shots', 'C01.json'), 'utf8'));
    assert.equal(restored.camera.cam, 'wide');
    assert.equal(restored.camera.lensMm, undefined);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('validateEpisodeTimeline validates lensMm, rail, followActor, and subjects', () => {
  const scenes = { cafe: { items: [{ id: 'table1' }] } };
  const castIds = new Set(['alice', 'bob']);
  const baseEp = {
    durationSec: 3,
    fps: 30,
    cuts: [{
      id: 'C01',
      startSec: 0,
      endSec: 3,
      room: 'cafe',
      actors: [{ id: 'alice', action: 'stand' }],
      camera: {
        lensMm: 50,
        followActor: 'alice',
        subjects: ['alice', 'table1'],
        rail: [{ pos: [0, 1.5, 2] }, { pos: [1, 1.6, 2] }],
      },
    }],
  };
  validateEpisodeTimeline(baseEp, scenes, [], castIds);

  const badFollow = structuredClone(baseEp);
  badFollow.cuts[0].camera.followActor = 'bob';
  assert.throws(() => validateEpisodeTimeline(badFollow, scenes, [], castIds), /not active in this cut/);

  const badRail = structuredClone(baseEp);
  badRail.cuts[0].camera.rail = [{ pos: [0, 1.5, 2] }];
  assert.throws(() => validateEpisodeTimeline(badRail, scenes, [], castIds), /at least 2 waypoints/);
});
