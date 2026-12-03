import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  fallbackPhaseAt,
  holdAnchorSpec,
  needsInteractionFallback,
  probeFrames,
  STATIONARY_INTERACTIONS,
  FALLBACK_GAP_M,
} from '../studio-3d/src/interaction-fallback.js';

const W = { prepStartFrame: 25, approachStartFrame: 34, preContactFrame: 44, contactFrame: 50, useStartFrame: 78, useEndFrame: 150, releaseFrame: 180, retractEndFrame: 198 };
const rest = [0, 0.9, 0.2];
const grasp = [0, 0.98, 0.55];
const hold = [0, 1.25, 0.35];
const near = (a, b, eps = 1e-9) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) < eps), `${a} ≉ ${b}`);

test('fallback timeline: reach the real object, pick it up, hold, put it back, retract', () => {
  const at = (f) => fallbackPhaseAt(f, { window: W, rest, grasp, hold });
  assert.equal(at(25).phase, 'approach');
  near(at(25).hand, rest);
  assert.equal(at(40).attached, false, 'not in hand before contact');
  near(at(50).hand, grasp);
  assert.equal(at(50).attached, true);
  assert.equal(at(60).phase, 'lift');
  near(at(100).hand, hold);
  assert.equal(at(100).phase, 'hold');
  assert.equal(at(170).phase, 'put_back');
  assert.equal(at(170).attached, true);
  assert.equal(at(185).attached, false, 'released after the release frame');
  near(at(198).hand, rest);
});

test('fallback timeline: in-place actions never carry the object; generic props start in hand', () => {
  for (const a of ['type_discrete_keys', 'press_button', 'play_two_hands']) assert.ok(STATIONARY_INTERACTIONS.has(a));
  const pressed = (f) => fallbackPhaseAt(f, { window: W, rest, grasp, hold, stationary: true });
  assert.ok([30, 60, 120, 190].every((f) => pressed(f).attached === false));
  near(pressed(100).hand, grasp);
  const generic = (f) => fallbackPhaseAt(f, { window: W, rest, grasp: null, hold });
  assert.equal(generic(25).attached, true);
  assert.equal(generic(25).phase, 'raise');
  near(generic(100).hand, hold);
  assert.equal(generic(190).visible, false, 'put away after release');
});

test('fallback timeline: transitions arc in front of the body, never through it', () => {
  const arcOut = [0, 0, 0.2];
  const mid = fallbackPhaseAt(51.5, { window: W, rest, grasp: null, hold, arcOut }).hand;
  const straight = fallbackPhaseAt(51.5, { window: W, rest, grasp: null, hold }).hand;
  assert.ok(mid[2] - straight[2] > 0.1, 'bulges forward mid-way');
  near(fallbackPhaseAt(100, { window: W, rest, grasp: null, hold, arcOut }).hand, hold, 1e-9);
  near(fallbackPhaseAt(25, { window: W, rest, grasp, hold, arcOut }).hand, rest, 1e-9);
});

test('fallback decision: missed or abandoned grasps within reach; unreachable stays infeasible', () => {
  assert.equal(needsInteractionFallback({ gapM: 0.02, feasible: true, reachable: true }), false, 'kimodo did it');
  assert.equal(needsInteractionFallback({ gapM: 0.23, feasible: true, reachable: true }), true, 'zeqhrkq02lg3d C12: said feasible, hand 23 cm away');
  assert.equal(needsInteractionFallback({ gapM: 0, feasible: false, reachable: true }), true, 'gave up on a reachable object');
  assert.equal(needsInteractionFallback({ gapM: 0.4, feasible: false, reachable: false }), false, 'nobody can reach it');
  assert.equal(needsInteractionFallback({ gapM: NaN, feasible: true, reachable: true }), true, 'unmeasurable is not proof of a grasp');
  assert.ok(FALLBACK_GAP_M >= 0.05 && FALLBACK_GAP_M <= 0.1);
});

test('fallback probe frames cover contact and the whole hold, hold anchors per action', () => {
  const frames = probeFrames(W);
  for (const f of [W.contactFrame, W.contactFrame + 4, W.useEndFrame]) assert.ok(frames.includes(f));
  assert.ok(frames[0] < W.contactFrame && frames.at(-1) === W.useEndFrame);
  assert.deepEqual(frames, [...frames].sort((a, b) => a - b));
  assert.equal(holdAnchorSpec('call_ear').base, 'head');
  assert.ok(holdAnchorSpec('drink_handle').up < 0 && holdAnchorSpec('drink_handle').base === 'head');
  assert.equal(holdAnchorSpec('anything_new').base, 'chest', 'unknown actions get a sensible default');
});

test('runtime wiring: probe once, fall back, glue the object, audit generic props too', () => {
  const rt = fs.readFileSync(new URL('../studio-3d/src/episode-runtime.js', import.meta.url), 'utf8');
  assert.match(rt, /INTERACTION_FALLBACK_CACHE\.has\(fallbackKey\)/);
  assert.match(rt, /probeKimodoGrasp\(actor, solveSpec, intHand, propMesh, STANDARD_TIMING_WINDOW\)/);
  assert.match(rt, /code: 'INTERACTION_FALLBACK',\s*severity: 'warning'/);
  assert.match(rt, /kind: 'graspOffset'/);
  assert.match(rt, /sync\.kind === 'graspOffset'/);
  assert.match(rt, /leanToReach\(actor, hand, handTarget, nearObject\)/);
  // Generic HAND_PHONE / HAND_MUG are audited as well (propLabel instead of resolvedProp only).
  assert.match(rt, /heldChecks\.push\(\{ actor, pm: propMesh, hand: intHand, preset: busyHandPreset, propId: propLabel, source: intAction \}\)/);
  assert.doesNotMatch(rt, /DBG phase/);
});
