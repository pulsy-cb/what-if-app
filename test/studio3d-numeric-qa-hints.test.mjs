import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { suggestFix, NUMERIC_FIX_CODES, GRASP_STAND_M, ACTOR_MIN_GAP_M, LENS_MAX_MM } from '../studio-3d/src/qa-fixes.js';
import { buildQaFixHint, collectCutFixHints } from '../studio-3d/src/qa-hints.js';
import { auditReachError, auditActorFurniturePenetration, auditActorOverlap, auditFootSupportGap } from '../studio-3d/src/motion-qa.js';
import { evaluateLightingDiagnostics } from '../studio-3d/src/lighting-qa.js';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const editOf = (fix, path) => fix.edits.find((e) => e.path === path);

test('numeric fix: a subject too small gets the focal length that makes it fill the target share', () => {
  const fix = suggestFix({
    code: 'SUBJECT_TOO_SMALL',
    measure: { heightFrac: 0.1, minFrac: 0.14, lensMm: 28, camDistM: 4 },
    cause: { actorId: 'mere', current: { cam: 'wide' } },
  });
  assert.deepEqual(editOf(fix, 'camera.lensMm'), { path: 'camera.lensMm', from: 28, to: 84 });
  assert.match(fix.text, /camera\.lensMm 28 → 84/);
  assert.match(fix.text, /267 cm closer/, 'or the dolly-in distance');
  const huge = suggestFix({ code: 'SUBJECT_TOO_SMALL', measure: { heightFrac: 0.02, lensMm: 50 } });
  assert.equal(editOf(huge, 'camera.lensMm').to, LENS_MAX_MM, 'clamped to a real lens');
});

test('numeric fix: subject at the edge, head cropped', () => {
  const edge = suggestFix({ code: 'SUBJECT_AT_EDGE', measure: { edgeX: 0.93, centerX: 0.7, lensMm: 50, halfWidthAtSubjectM: 0.6 } });
  assert.equal(editOf(edge, 'camera.lensMm').to, 33);
  assert.match(edge.text, /42 cm further right/);
  const crop = suggestFix({ code: 'HEAD_CROPPED', measure: { headTopY: 0.98, lensMm: 50 }, cause: { current: { angle: 'low' } } });
  assert.equal(editOf(crop, 'camera.lensMm').to, 44);
  assert.deepEqual(editOf(crop, 'camera.angle'), { path: 'camera.angle', from: 'low', to: 'level' });
  assert.equal(suggestFix({ code: 'SUBJECT_AT_EDGE', measure: { edgeX: 0.4, lensMm: 50 } }), null, 'inside the safe area: nothing to fix');
});

test('numeric fix: an actor too far from what they must grasp is placed in front of it, facing it', () => {
  const prop = [0, 0.98, 2.95];
  const fix = suggestFix({
    code: 'INTERACTION_INFEASIBLE',
    measure: { distM: 1.2, propPos: prop },
    cause: { actorId: 'mere', current: [1.2, 0, 2.95] },
  });
  const pos = editOf(fix, 'actors[mere].pos').to;
  assert.ok(Math.abs(dist2(pos, prop) - GRASP_STAND_M) < 0.01, 'stands at grasp distance');
  assert.ok(pos[0] > prop[0], 'approaches from the side it came from');
  const yaw = editOf(fix, 'actors[mere].yaw').to;
  assert.ok(Math.abs(yaw - -Math.PI / 2) < 0.01, `faces the object (yaw ${yaw})`);
  const missed = suggestFix({ code: 'HELD_OBJECT_DRIFT', measure: { driftM: 0.23, missedGrasp: true, propPos: prop }, cause: { actorId: 'mere', current: [0, 0, 2.4] } });
  assert.deepEqual(editOf(missed, 'actors[mere].pos').to, [0, 0, 2.55]);
});

test('numeric fix: IK reach, overlap, penetration and floating feet come from the QA modules themselves', () => {
  const ik = auditReachError([0.4, 1, 0.3], [0.6, 1, 0.3]).issue;
  assert.deepEqual(ik.measure.targetPos, [0.6, 1, 0.3]);
  const ikFix = suggestFix({ ...ik, cause: { actorId: 'mere', current: [0, 0, 0.3] } });
  assert.ok(editOf(ikFix, 'actors[mere].pos').to[0] > 0, 'moves toward the target');

  const [overlap] = auditActorOverlap([{ id: 'a', pos: [0, 0, 0] }, { id: 'b', pos: [0.2, 0, 0] }]).issues;
  const ovFix = suggestFix(overlap);
  assert.deepEqual(editOf(ovFix, 'actors[b].pos').to, [ACTOR_MIN_GAP_M, 0, 0]);

  const item = { id: 'table', fp: { minX: -0.5, maxX: 0.5, minZ: -0.5, maxZ: 0.5 }, worldMinY: 0, worldMaxY: 0.8 };
  const [pen] = auditActorFurniturePenetration([0.45, 0, 0], [item], { actorId: 'mere' }).issues;
  assert.equal(pen.measure.propId, 'table');
  const penFix = suggestFix({ ...pen, cause: { actorId: 'mere', current: [0.45, 0, 0] } });
  assert.ok(editOf(penFix, 'actors[mere].pos').to[0] > 0.45, 'pushed out of the table');

  const foot = auditFootSupportGap(0.3, 0.3, { floorY: 0, actorId: 'mere' }).issue;
  assert.ok(foot && foot.measure.gapM > 0);
});

test('numeric fix: dark frames get a key light on the subject with a computed intensity', () => {
  const { issues } = evaluateLightingDiagnostics({ meanLuma: 0.1, crushedPct: 20, clippedPct: 0, subjects: [{ id: 'mere', inFrame: true, meanLuma: 0.08, separation: 0.2, contrast: 0.3 }] });
  const dark = issues.find((i) => i.code === 'TOO_DARK');
  const fix = suggestFix({ ...dark, cause: { actorId: 'mere', current: { lighting: 'night' } } });
  const light = editOf(fix, 'lights[+]').to;
  assert.deepEqual(light.pos, { actor: 'mere', offset: [0.35, 0.25, 0.6] });
  assert.ok(light.intensity > 1.6 && light.intensity <= 6.4);
  assert.match(fix.text, /brighter cut\.lighting than "night"/);
  assert.ok(suggestFix({ ...issues.find((i) => i.code === 'SUBJECT_DARK') }));
});

test('numeric fix: seen from behind turns the actor three-quarter to the camera; axis jump flips the side', () => {
  const back = suggestFix({ code: 'SEEN_FROM_BEHIND', measure: { camPos: [0, 1.5, 3], subjectPos: [0, 0, 0] }, cause: { actorId: 'b', current: { side: 'right' } } });
  assert.deepEqual(editOf(back, 'actors[b].yaw'), { path: 'actors[b].yaw', from: null, to: -0.55 });
  const axis = suggestFix({ code: 'AXIS_JUMP_180', measure: { prevCutId: 'C07', fromSide: 'left', toSide: 'right', pair: ['a', 'b'] }, cause: { current: { side: 'right' } } });
  assert.deepEqual(editOf(axis, 'camera.side'), { path: 'camera.side', from: 'right', to: 'left' });
  assert.match(axis.text, /like C07/);
});

test('occlusion by another actor names that actor and its position, not a prop called "actor"', () => {
  const built = buildQaFixHint({ code: 'HEAD_OCCLUDED', detail: 'head blocked by actor:mere', measure: { occludedShare: 0.86, blockerId: 'actor:mere' }, cause: { actorId: 'pere', current: { side: 'left' } } });
  assert.match(built.hint, /hidden by actor "mere": camera\.side left → right, or move actors\[mere\]\.pos/);
  assert.doesNotMatch(built.hint, /prop "actor"/);
  assert.match(buildQaFixHint('SUBJECT_OCCLUDED (C02): 60% blocked by armoire_1').hint, /prop "armoire_1"/);
});

test('QA samples a grasp right after contact, even between two beats', () => {
  const runtime = read('../studio-3d/src/episode-runtime.js');
  assert.match(runtime, /QA_GRASP_CHECK_SEC = \(STANDARD_TIMING_WINDOW\.contactFrame \+ 6 - STANDARD_TIMING_WINDOW\.prepStartFrame\) \/ 30/);
  assert.match(runtime, /if \(QA_INTERACTION_ACTIONS\.has\(a\.action \|\| a\.phoneAction\) && gs < cut\.endSec\) beatOffsets\.push\(gs\)/);
});

test('buildQaFixHint: numeric value first, generic advice kept; old string issues unchanged', () => {
  const issue = { code: 'SUBJECT_TOO_SMALL', cutId: 'C05', measure: { heightFrac: 0.1, lensMm: 28 }, cause: { actorId: 'enfant' } };
  const built = buildQaFixHint(issue);
  assert.match(built.hint, /^camera\.lensMm 28 → 84 /);
  assert.ok(built.hint.length > 60 && /lensMm/.test(built.hint));
  assert.deepEqual(built.edits[0], { path: 'camera.lensMm', from: 28, to: 84 });
  const [line] = collectCutFixHints([issue], { cutId: 'C05' });
  assert.match(line, /^\[C05\] SUBJECT_TOO_SMALL: camera\.lensMm 28 → 84/);
  // Without measures: exactly the previous behaviour.
  assert.equal(buildQaFixHint('SUBJECT_AT_EDGE (C01)').edits, undefined);
  assert.match(buildQaFixHint('SUBJECT_AT_EDGE (C01)').hint, /holdBody/);
  // A code without generic text still gets its numeric fix.
  assert.ok(buildQaFixHint({ code: 'FOOT_FLOATING', measure: { gapM: 0.1 }, cause: { actorId: 'a', current: [0, 0.1, 0] } }));
});

test('every numeric code is generic (no episode ids) and the runtime attaches measures and causes', () => {
  assert.ok(NUMERIC_FIX_CODES.length >= 14);
  const src = read('../studio-3d/src/qa-fixes.js');
  assert.doesNotMatch(src, /\b(mere|pere|enfant|journal|zeq)/i);
  const runtime = read('../studio-3d/src/episode-runtime.js');
  assert.match(runtime, /const iss = enrichQaIssue\(rawIss, qaObj\._ctx\)/);
  assert.match(runtime, /qa\._ctx\.camMeasure = measureSubjectFraming\(/);
  assert.match(runtime, /\.\.\.\(iss\.fix\?\.edits\?\.length \? \{ edits: iss\.fix\.edits \} : \{\}\)/);
  assert.match(runtime, /measure: \{ distM: Number\(reach\.toFixed\(3\)\), propPos/);
});
