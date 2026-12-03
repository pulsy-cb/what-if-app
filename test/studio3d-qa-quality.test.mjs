import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  measureSceneDetail,
  measureFrameLighting,
  evaluateLightingDiagnostics,
  EMPTY_FRAME_MAX_LUMA_STD,
  EMPTY_FRAME_MAX_EDGE_PCT,
} from '../studio-3d/src/lighting-qa.js';
import { buildQaFixHint } from '../studio-3d/src/qa-hints.js';
import { classifyReviewSpecialists } from '../dist/orchestrator/studio3d-crew.js';

const W = 120;
const H = 200;
function frame(fill) {
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const [r, g, b] = fill(x, y);
      const i = (y * W + x) * 4;
      rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255;
    }
  }
  return rgba;
}
// Flat brown wall, a few pixels of gradient: what f3e2vf9cr8m C01 looked like.
const wall = () => frame((x, y) => [92 + (y % 3), 64, 50]);
// A scene: floor/wall split, furniture blocks, a figure.
const scene = () => frame((x, y) => {
  if (y > 130) return [150, 120, 90];
  if (x > 20 && x < 50 && y > 60 && y < 130) return [40, 50, 120];
  if (x > 70 && x < 90 && y > 40 && y < 130) return [220, 200, 180];
  return [110, 130, 150];
});
// Uniform wall with a big bright subtitle stripe in the excluded band (62–82 % of height).
const wallWithSubtitle = () => frame((x, y) => (y > H * 0.66 && y < H * 0.74 && x % 6 < 3 ? [255, 230, 120] : [92, 64, 50]));

test('EMPTY_FRAME: a near-uniform frame is an error, a real scene is not', () => {
  const flat = measureSceneDetail(wall(), W, H);
  assert.ok(flat.lumaStd < EMPTY_FRAME_MAX_LUMA_STD && flat.edgePct < EMPTY_FRAME_MAX_EDGE_PCT, JSON.stringify(flat));
  const rich = measureSceneDetail(scene(), W, H);
  assert.ok(rich.lumaStd >= EMPTY_FRAME_MAX_LUMA_STD || rich.edgePct >= EMPTY_FRAME_MAX_EDGE_PCT, JSON.stringify(rich));

  const codes = (rgba, opts) => evaluateLightingDiagnostics(measureFrameLighting(rgba, W, H), { detectEmptyFrame: true, ...opts }).issues.map((i) => i.code);
  const issue = evaluateLightingDiagnostics(measureFrameLighting(wall(), W, H), { detectEmptyFrame: true }).issues.find((i) => i.code === 'EMPTY_FRAME');
  assert.equal(issue?.severity, 'error');
  assert.ok(!codes(scene()).includes('EMPTY_FRAME'));
});

test('EMPTY_FRAME: subtitles do not hide an empty frame, inserts and overlays are exempt', () => {
  const codes = (rgba, opts) => evaluateLightingDiagnostics(measureFrameLighting(rgba, W, H), { detectEmptyFrame: true, ...opts }).issues.map((i) => i.code);
  assert.ok(codes(wallWithSubtitle()).includes('EMPTY_FRAME'), 'the subtitle band is excluded from the detail measure');
  assert.ok(!codes(wall(), { isInsert2d: true }).includes('EMPTY_FRAME'), '2D inserts are flat on purpose');
  assert.ok(!codes(wall(), { hasOverlay: true }).includes('EMPTY_FRAME'), 'phone/UI overlays are flat on purpose');
  // Opt-in: existing callers (and their flat synthetic fixtures) are unchanged.
  assert.ok(!evaluateLightingDiagnostics(measureFrameLighting(wall(), W, H)).issues.some((i) => i.code === 'EMPTY_FRAME'));
  assert.ok(!evaluateLightingDiagnostics({ meanLuma: 0.5, crushedPct: 0, blownPct: 0 }, { detectEmptyFrame: true }).issues.some((i) => i.code === 'EMPTY_FRAME'));
});

test('QA quality: new codes get actionable hints and are routed to the DoP', () => {
  assert.match(buildQaFixHint({ code: 'EMPTY_FRAME' }).hint, /featureless surface/);
  assert.match(buildQaFixHint({ code: 'FRAMED_ACTOR_MISSING' }).hint, /camera\.on names an actor who is not visible/);
  const roles = classifyReviewSpecialists({ blocking: ['QA (C01): EMPTY_FRAME featureless frame (luma std=9, edges=0.31%)', 'QA (C13): FRAMED_ACTOR_MISSING camera.on "mere" not visible'] });
  assert.ok(roles.includes('director_of_photography'), JSON.stringify(roles));
  assert.ok(!roles.includes('casting'));
});

test('QA quality: cloned faces/outfits block the review, the runtime checks the framed actor and fits big focus props', () => {
  const server = fs.readFileSync(new URL('../studio-3d/mcp/server.mjs', import.meta.url), 'utf8');
  assert.match(server, /blocking\.push\(`CLONED_FACES:/);
  assert.match(server, /blocking\.push\(`CLONED_OUTFIT:/);
  assert.doesNotMatch(server, /warnings\.push\(`CLONED_(FACES|OUTFIT):/);
  assert.deepEqual(classifyReviewSpecialists({ blocking: ['CLONED_FACES: "a" and "b" share identical faceSet'] }), ['casting']);

  const runtime = fs.readFileSync(new URL('../studio-3d/src/episode-runtime.js', import.meta.url), 'utf8');
  assert.match(runtime, /FRAMED_ACTOR_MISSING/);
  assert.match(runtime, /detectEmptyFrame: true/);
  assert.match(runtime, /focusBoundsRadius > 0\.6/);
});
