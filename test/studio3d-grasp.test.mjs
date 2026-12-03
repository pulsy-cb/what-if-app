import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  graspSocketFor,
  pointBoxDistance,
  heldDriftSeverity,
  interactionHolds,
  HELD_DRIFT_ERROR_M,
  HELD_DRIFT_WARN_M,
} from '../studio-3d/src/grasp.js';
import { buildQaFixHint } from '../studio-3d/src/qa-hints.js';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const W = { contactFrame: 50, releaseFrame: 180 };

test('grasp socket: thin small objects are pinched, the rest is held in the palm', () => {
  assert.deepEqual(graspSocketFor([0.075, 0.009, 0.155]), { socket: 'pinch', handPreset: 'pinch' }, 'phone');
  assert.equal(graspSocketFor([0.21, 0.002, 0.297]).socket, 'pinch', 'A4 sheet');
  assert.equal(graspSocketFor([0.085, 0.001, 0.054]).socket, 'pinch', 'bank card');
  assert.deepEqual(graspSocketFor([0.09, 0.1, 0.09]), { socket: 'palm', handPreset: 'grip' }, 'mug');
  assert.equal(graspSocketFor([0.07, 0.25, 0.07]).socket, 'palm', 'bottle');
  assert.equal(graspSocketFor([0.6, 0.02, 0.8]).socket, 'palm', 'a board is too long for a pinch');
  assert.equal(graspSocketFor(undefined).socket, 'palm', 'unknown size: safe default');
});

test('held drift: distance from the grasp point to the object box, 0 inside', () => {
  const box = { min: [0, 0, 0], max: [0.1, 0.02, 0.15] };
  assert.equal(pointBoxDistance([0.05, 0.01, 0.05], box), 0);
  assert.ok(Math.abs(pointBoxDistance([0.05, 0.12, 0.05], box) - 0.1) < 1e-12);
  assert.ok(Math.abs(pointBoxDistance([0.13, 0.06, 0.05], box) - 0.05) < 1e-12);
});

test('held drift: severity thresholds', () => {
  assert.ok(HELD_DRIFT_WARN_M < HELD_DRIFT_ERROR_M);
  assert.equal(heldDriftSeverity(0.015), null, 'C07 handover after the fix: 1.5 cm');
  assert.equal(heldDriftSeverity(0.05), 'warning');
  assert.equal(heldDriftSeverity(0.23), 'error', 'zeqhrkq02lg3d C12: the hand stayed 23 cm from the journal');
  assert.equal(heldDriftSeverity(NaN), null);
});

test('held drift: only judged while the object should be in the hand', () => {
  assert.equal(interactionHolds(25, W), false, 'still preparing');
  assert.equal(interactionHolds(50, W), false, 'contact frame itself is still settling');
  assert.equal(interactionHolds(60, W), true);
  assert.equal(interactionHolds(150, W), true, 'holding at the end of use');
  assert.equal(interactionHolds(180, W), false, 'released');
});

test('runtime wiring: sockets shape the hand, every holding path is audited after the final sync', () => {
  const runtime = read('../studio-3d/src/episode-runtime.js');
  assert.match(runtime, /busyHandPreset = graspSocketFor\(propSize\(/);
  assert.match(runtime, /applyHandPreset\(actor, 'right', busyHandPreset\)/);
  for (const source of ['source: intAction', 'source: `hold ${holdPose}`', 'source: `ik.${limb}.carryProp`', "source: 'handover'"]) {
    assert.ok(runtime.includes(source), `audited: ${source}`);
  }
  assert.match(runtime, /code: 'HELD_OBJECT_DRIFT'/);
  assert.match(runtime, /missedGrasp: missed/);
  // The audit runs after the last held-prop sync, on the pose that is actually rendered.
  const syncAt = runtime.indexOf('Final post-update held-prop lock');
  assert.ok(syncAt > 0 && runtime.indexOf('auditHeldObjects(heldChecks)', syncAt) > syncAt);
  const helper = read('../studio-3d/src/interactions-helper.js');
  assert.match(helper, /applyHandPreset\(receiver, 'right'/, 'the receiving hand closes on the object');
  assert.match(helper, /owner: owner\.id/);
});

test('QA hint and DoP brief explain how to fix a missed or floating grasp', () => {
  const hint = buildQaFixHint({ code: 'HELD_OBJECT_DRIFT', propId: 'journal', actorId: 'mere' }).hint;
  assert.match(hint, /arm's reach/);
  assert.match(hint, /holdPropId/);
  assert.match(buildQaFixHint({ code: 'INTERACTION_INFEASIBLE' }).hint, /arm's reach/);
  assert.match(read('../src/orchestrator/studio3d-crew.ts'), /HELD_OBJECT_DRIFT/);
});
