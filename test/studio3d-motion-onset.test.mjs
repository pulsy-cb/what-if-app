import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  boneLagFrames,
  boneLagSec,
  reactionDelaySec,
  easeRamp,
  ONSET_FRAME_SEC,
  REACTION_MIN_SEC,
  REACTION_MAX_SEC,
} from '../studio-3d/src/motion-onset.js';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

test('onset: the movement travels from the trunk to the hand', () => {
  const chain = ['spine', 'chest', 'rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand', 'rightIndexDistal'];
  const lags = chain.map(boneLagFrames);
  for (let i = 1; i < lags.length; i++) assert.ok(lags[i] >= lags[i - 1], `${chain[i]} does not lead ${chain[i - 1]}`);
  assert.equal(boneLagFrames('hips'), 0);
  assert.equal(boneLagFrames('rightHand'), 4, 'hand 4 frames behind the trunk');
  assert.equal(boneLagFrames('leftUpperLeg'), 0, 'legs carry the weight: no lag');
  assert.equal(boneLagFrames('head'), boneLagFrames('leftUpperArm'));
  assert.ok(Math.abs(boneLagSec('rightHand') - 4 * ONSET_FRAME_SEC) < 1e-12);
  assert.ok(boneLagSec('rightHand') < 0.15, 'short enough to stay on the word');
});

test('reaction: the speaker leads, the others react a few frames later, deterministically', () => {
  const peers = [{ id: 'pere', startSec: 0 }, { id: 'mere', startSec: 0 }, { id: 'enfant', startSec: 0.02 }];
  assert.equal(reactionDelaySec('pere', 0, peers, { speakerId: 'pere' }), 0);
  for (const id of ['mere', 'enfant']) {
    const d = reactionDelaySec(id, 0, peers, { speakerId: 'pere' });
    assert.ok(d >= REACTION_MIN_SEC && d <= REACTION_MAX_SEC, `${id}: ${d}`);
    assert.equal(reactionDelaySec(id, 0, peers, { speakerId: 'pere' }), d, 'same input, same delay');
  }
  assert.notEqual(reactionDelaySec('mere', 0, peers, { speakerId: 'pere' }), reactionDelaySec('enfant', 0, peers, { speakerId: 'pere' }));
});

test('reaction: no speaker → one stable leader; alone or far apart → no delay', () => {
  const peers = [{ id: 'pere', startSec: 1 }, { id: 'mere', startSec: 1 }];
  const leaders = ['pere', 'mere'].filter((id) => reactionDelaySec(id, 1, peers) === 0);
  assert.deepEqual(leaders, ['mere'], 'first id in stable order leads');
  assert.equal(reactionDelaySec('pere', 1, [{ id: 'pere', startSec: 1 }]), 0, 'alone');
  assert.equal(reactionDelaySec('pere', 1, [{ id: 'mere', startSec: 1.5 }]), 0, 'different beats');
  assert.equal(reactionDelaySec('pere', NaN, peers), 0);
});

test('easeRamp: smooth start and stop, clamped', () => {
  assert.equal(easeRamp(-1), 0);
  assert.equal(easeRamp(0), 0);
  assert.equal(easeRamp(0.5), 0.5);
  assert.equal(easeRamp(1), 1);
  assert.equal(easeRamp(3), 1);
  assert.ok(easeRamp(0.05) < 0.05, 'slower than linear at the start');
});

test('wiring: VRMA gestures sample each chain with its lag, runtime staggers people, IK ramps are eased', () => {
  const vrma = read('../studio-3d/src/vrma-gestures.js');
  assert.match(vrma, /stagger \? boneLagSec\(n\.bName\) : 0/);
  assert.match(vrma, /playbackAt\(localTimeSec - lag\)/);
  const runtime = read('../studio-3d/src/episode-runtime.js');
  assert.match(runtime, /reactionDelaySec\(actor\.id, gestureStartSec, gestureStarts/);
  assert.match(runtime, /sp\.gestureSync !== true/);
  assert.match(runtime, /easeRamp\(localT \/ Math\.max\(0\.05, Number\(sp\.ik\.reachInSec\)\)\)/);
  assert.match(read('../src/tools/studio3d.ts'), /gestureSync: \{/);
});
