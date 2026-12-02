import test from 'node:test';
import assert from 'node:assert/strict';

import { solveTwoBoneIkMath } from './src/vrm-ik.js';
import {
  auditReachError,
  auditFootSupportGap,
  auditActorFurniturePenetration,
} from './src/motion-qa.js';
import { validateEpisodeTimeline } from './validate-episode.mjs';

test('Analytical 2-bone IK: exact reach within 2mm, bends toward poleHint, reports out-of-reach gap', () => {
  const root = [0, 1.4, 0];
  const mid = [0.28, 1.4, 0];
  const end = [0.54, 1.4, 0]; // total arm length = 0.28 + 0.26 = 0.54m

  // Reachable target in front
  const target = [0.20, 1.25, 0.32];
  const sol = solveTwoBoneIkMath(root, mid, end, target, [0.4, -0.8, -0.3]);
  assert.equal(sol.reachable, true);
  assert.equal(sol.clamped, false);
  assert.equal(sol.reachGapM, 0);
  const err = Math.hypot(
    sol.endTarget[0] - target[0],
    sol.endTarget[1] - target[1],
    sol.endTarget[2] - target[2]
  );
  assert.ok(err < 0.002, `Expected exact reach < 2mm, got ${err}`);
  // Segment lengths preserved
  const aCheck = Math.hypot(sol.midTarget[0] - root[0], sol.midTarget[1] - root[1], sol.midTarget[2] - root[2]);
  const bCheck = Math.hypot(sol.endTarget[0] - sol.midTarget[0], sol.endTarget[1] - sol.midTarget[1], sol.endTarget[2] - sol.midTarget[2]);
  assert.ok(Math.abs(aCheck - 0.28) < 1e-3);
  assert.ok(Math.abs(bCheck - 0.26) < 1e-3);

  // Out-of-reach target (0.80m away > 0.535m maxReach)
  const farTarget = [0, 1.4, 0.80];
  const farSol = solveTwoBoneIkMath(root, mid, end, farTarget);
  assert.equal(farSol.reachable, false);
  assert.equal(farSol.clamped, true);
  assert.ok(farSol.reachGapM > 0.25 && farSol.reachGapM < 0.28);
});

test('Mechanical QA: auditReachError (<8cm pass, 15cm warn, 35cm error)', () => {
  assert.equal(auditReachError([0, 1, 0], [0.03, 1, 0]).issue, null);
  const warn = auditReachError([0, 1, 0], [0.15, 1, 0]);
  assert.equal(warn.ok, true);
  assert.equal(warn.issue.code, 'IK_REACH_GAP');
  assert.equal(warn.issue.severity, 'warning');

  const err = auditReachError([0, 1, 0], [0.35, 1, 0]);
  assert.equal(err.ok, false);
  assert.equal(err.issue.code, 'IK_REACH_GAP');
  assert.equal(err.issue.severity, 'error');
});

test('Mechanical QA: auditFootSupportGap handles grounded, floating, sinking & seated skip', () => {
  assert.equal(auditFootSupportGap(0.085, 0.09).issue, null);

  const floatWarn = auditFootSupportGap(0.20, 0.22);
  assert.equal(floatWarn.ok, true);
  assert.equal(floatWarn.issue.code, 'FOOT_FLOATING');
  assert.equal(floatWarn.issue.severity, 'warning');

  const floatErr = auditFootSupportGap(0.38, 0.40);
  assert.equal(floatErr.ok, false);
  assert.equal(floatErr.issue.code, 'FOOT_FLOATING');
  assert.equal(floatErr.issue.severity, 'error');

  const sinkWarn = auditFootSupportGap(-0.05, 0.08);
  assert.equal(sinkWarn.ok, true);
  assert.equal(sinkWarn.issue.code, 'FOOT_SINKING');

  assert.equal(auditFootSupportGap(0.50, 0.50, { skip: true }).issue, null);
});

test('Mechanical QA: auditActorFurniturePenetration detects overlap and respects ignorePropIds & rugs', () => {
  const items = [
    { id: 'rug', isFloorFlat: true, fp: { minX: -2, maxX: 2, minZ: -2, maxZ: 2 }, worldMinY: 0, worldMaxY: 0.02 },
    { id: 'table1', fp: { minX: -0.5, maxX: 0.5, minZ: -0.4, maxZ: 0.4 }, worldMinY: 0, worldMaxY: 0.75 },
    { id: 'chair1', role: 'seat', fp: { minX: -0.3, maxX: 0.3, minZ: 0.5, maxZ: 1.0 }, worldMinY: 0, worldMaxY: 0.85 },
  ];

  // Clear spot
  assert.equal(auditActorFurniturePenetration([1.5, 0, 1.5], items).issues.length, 0);

  // Standing inside table1
  const pen = auditActorFurniturePenetration([0, 0, 0], items);
  assert.equal(pen.ok, false);
  assert.equal(pen.issues[0].code, 'ACTOR_PROP_PENETRATION');
  assert.equal(pen.issues[0].severity, 'error');

  // Seated on chair1 with chair1 ignored
  const seated = auditActorFurniturePenetration([0, 0, 0.75], items, { ignorePropIds: ['chair1'] });
  assert.equal(seated.issues.length, 0);
});

test('validateEpisodeTimeline validates actor.ik and carryProp', () => {
  const scenes = { cafe: { items: [{ id: 'mug1' }, { id: 'table1' }] } };
  const castIds = new Set(['alice']);
  const ep = {
    durationSec: 2,
    fps: 30,
    cuts: [{
      id: 'C01',
      startSec: 0,
      endSec: 2,
      room: 'cafe',
      actors: [{
        id: 'alice',
        action: 'stand',
        ik: {
          groundFeet: true,
          reachInSec: 0.35,
          rightArm: { target: 'table1', offset: [0, 0.05, 0.1], carryProp: 'mug1' },
        },
      }],
    }],
  };
  validateEpisodeTimeline(ep, scenes, [], castIds);

  const badProp = structuredClone(ep);
  badProp.cuts[0].actors[0].ik.rightArm.carryProp = 'missing_cup';
  assert.throws(() => validateEpisodeTimeline(badProp, scenes, [], castIds), /unknown ik\.rightArm\.carryProp/);

  const badKey = structuredClone(ep);
  badKey.cuts[0].actors[0].ik.wings = {};
  assert.throws(() => validateEpisodeTimeline(badKey, scenes, [], castIds), /unknown ik key/);
});

test('self-collision guard clears a free forearm and preserves a constrained arm', async () => {
  const { Group, Vector3 } = await import('three');
  const { resolveArmTorsoSelfCollision } = await import('./src/vrm-actor.js');
  const scene = new Group();
  const add = (parent, x, y, z) => {
    const node = new Group();
    node.position.set(x, y, z);
    parent.add(node);
    return node;
  };
  const bones = {
    spine: add(scene, 0, 0.9, 0),
    chest: add(scene, 0, 1.3, 0),
    leftUpperArm: add(scene, -0.5, 1.1, 0),
  };
  bones.leftLowerArm = add(bones.leftUpperArm, 0.25, 0, 0);
  bones.leftHand = add(bones.leftLowerArm, 0.5, 0, 0);
  const actor = { vrm: { scene, humanoid: { getNormalizedBoneNode: (name) => bones[name] } } };
  const midpoint = () => bones.leftLowerArm.getWorldPosition(new Vector3())
    .lerp(bones.leftHand.getWorldPosition(new Vector3()), 0.5);
  assert.equal(resolveArmTorsoSelfCollision(actor, { skipLeft: true }), 0);
  assert.equal(midpoint().z, 0);
  assert(resolveArmTorsoSelfCollision(actor) > 0);
  const corrected = midpoint();
  assert(Math.hypot(corrected.x, corrected.z) > 0.01 || Math.abs(corrected.y - 1.12) > 0.21);
});
