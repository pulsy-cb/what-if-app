import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { applyVrmaGesture } from './src/vrma-gestures.js';

function fixture() {
  const scene = new THREE.Group();
  const bone = new THREE.Bone(); bone.name = 'leftArm'; scene.add(bone);
  const vrm = { scene, humanoid: { getNormalizedBoneNode: name => name === 'leftUpperArm' ? bone : null } };
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1), Math.PI / 2);
  const clip = new THREE.AnimationClip('test', 2, [new THREE.QuaternionKeyframeTrack('mixamorigLeftArm.quaternion', [0,2], [0,0,0,1,q.x,q.y,q.z,q.w])]);
  return { actor: { vrm }, bone, asset: {kind:'mixamo', clip} };
}
function sample(f, t, opts = {}) {
  f.bone.quaternion.identity();
  const result = applyVrmaGesture(f.actor, 'point', f.asset, t, {blendInSec:0.02, overshoot:0, returnToIdle:false, stagger:false, ...opts});
  return { angle: 2 * Math.atan2(f.bone.quaternion.z, f.bone.quaternion.w), result };
}
test('PiP forwards optional loop policy without changing facial wall-clock sampling', () => {
  const source = readFileSync(new URL('./src/episode-runtime.js', import.meta.url), 'utf8');
  const start = source.indexOf('if (sp.gesture && GESTURES[sp.gesture] && !rightArmBusy)');
  assert.ok(start >= 0);
  const pip = source.slice(start, source.indexOf('const fakeCut =', start));
  assert.match(pip, /loop:\s*typeof sp\.gestureLoop === 'boolean' \? sp\.gestureLoop : undefined/);
  assert.match(pip, /ft\.apply\(actor\.vrm, tSec, ovEmo\)/);
});
test('default one-shot return holds then fades, and default loop repeats', () => {
  const f = fixture();
  const run = (name, t, opts = {}) => { f.bone.quaternion.identity(); return applyVrmaGesture(f.actor, name, f.asset, t, {blendInSec:0.02, overshoot:0, stagger:false, ...opts}); };
  assert.equal(run('shrug', 2.2).phase, 'hold'); near(2 * Math.atan2(f.bone.quaternion.z,f.bone.quaternion.w), Math.PI/2);
  assert.equal(run('shrug', 2.6).phase, 'blend_out');
  assert.equal(run('shrug', 3).phase, 'done');
  assert.equal(run('idle_relaxed', 3).loop, true); near(2 * Math.atan2(f.bone.quaternion.z,f.bone.quaternion.w), Math.PI/4);
});
const near = (a,b) => assert.ok(Math.abs(a-b) < 1e-5, `expected ${b}, got ${a}`);
test('real mixer one-shot holds endpoint and supports arbitrary reverse sampling', () => {
  const f = fixture();
  for (const [t, angle] of [[0,0],[1,Math.PI/4],[2,Math.PI/2],[3,Math.PI/2],[1,Math.PI/4],[2,Math.PI/2],[0,0],[1,Math.PI/4]]) near(sample(f,t,{loop:false}).angle, angle);
});
test('real mixer explicit loop wraps while switching from one-shot and back', () => {
  const f = fixture();
  for (const [t, loop, angle] of [[2,false,Math.PI/2],[2,true,0],[3,true,Math.PI/4],[2,false,Math.PI/2],[1,true,Math.PI/4]]) near(sample(f,t,{loop}).angle, angle);
});

test('proximal-to-distal onset: the upper arm reads the clip 2 frames behind the trunk', () => {
  const f = fixture();
  const lag = 2 / 30;
  // Same clip, same time: with the stagger the arm is where it was 2 frames earlier.
  near(sample(f, 1, { loop: false, stagger: true }).angle, (Math.PI / 4) * (1 - lag));
  // Before its lag has elapsed the arm has not started at all (rest pose), even though the gesture began.
  near(sample(f, lag / 2, { loop: false, stagger: true }).angle, 0);
});
