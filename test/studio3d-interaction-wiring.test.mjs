import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { interactionFrameAt, continuesInteraction, INTERACTION_FSM_FPS } from '../studio-3d/src/interaction-timing.js';
import { validateEpisodeTimeline } from '../studio-3d/validate-episode.mjs';

// Same numbers as the vendored kimodo STANDARD_TIMING_WINDOW.
const W = { prepStartFrame: 25, approachStartFrame: 34, preContactFrame: 44, contactFrame: 50, useStartFrame: 78, useEndFrame: 150, releaseFrame: 180, retractEndFrame: 198 };
const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

test('interaction timing: the reach runs in real time, whatever the cut length', () => {
  assert.equal(INTERACTION_FSM_FPS, 30);
  assert.equal(interactionFrameAt(0, { window: W }), W.prepStartFrame);
  // Contact 25 frames after prep start = 0.83 s, no longer squeezed into a short cut.
  assert.ok(Math.abs(interactionFrameAt((W.contactFrame - W.prepStartFrame) / 30, { window: W }) - W.contactFrame) < 1e-9);
  assert.equal(interactionFrameAt(1, { window: W }), W.prepStartFrame + 30);
});

test('interaction timing: holds at the end of "use" instead of releasing at the end of every cut', () => {
  assert.equal(interactionFrameAt(60, { window: W }), W.useEndFrame);
  assert.ok(interactionFrameAt(60, { window: W }) < W.releaseFrame);
});

test('interaction timing: a cut that continues the same interaction starts with the object already in hand', () => {
  assert.equal(interactionFrameAt(0, { window: W, continuing: true }), W.useStartFrame);
  assert.ok(interactionFrameAt(0, { window: W, continuing: true }) > W.contactFrame);
});

test('interaction timing: release only when asked, then retract and stop', () => {
  assert.equal(interactionFrameAt(2, { window: W, releaseAtLocalSec: 2 }), W.useEndFrame);
  assert.equal(interactionFrameAt(2.5, { window: W, releaseAtLocalSec: 2 }), W.useEndFrame + 15);
  assert.equal(interactionFrameAt(30, { window: W, releaseAtLocalSec: 2 }), W.retractEndFrame);
  assert.equal(interactionFrameAt(-3, { window: W }), W.prepStartFrame, 'negative time clamps');
});

test('continuesInteraction: same actor, same action, same prop', () => {
  const prev = { actors: [{ id: 'mere', phoneAction: 'text_view', holdPropId: 'tel' }, { id: 'pere', action: 'pick_thin_pinch', holdPropId: 'journal' }] };
  assert.equal(continuesInteraction(prev, 'mere', 'text_view', 'tel'), true);
  assert.equal(continuesInteraction(prev, 'mere', 'call_ear', 'tel'), false);
  assert.equal(continuesInteraction(prev, 'pere', 'pick_thin_pinch', 'journal'), true);
  assert.equal(continuesInteraction(prev, 'pere', 'pick_thin_pinch', 'autre'), false);
  assert.equal(continuesInteraction(prev, 'enfant', 'text_view', 'tel'), false);
  assert.equal(continuesInteraction(undefined, 'mere', 'text_view', 'tel'), false, 'first cut');
});

test('validate: releaseAt needs a holdPropId and a valid beat', () => {
  const ep = (motion) => ({ durationSec: 3, cuts: [{ id: 'C01', room: 'salon', startSec: 0, endSec: 3, pieces: [{ id: 'journal', kind: 'recipe', preset: 'dossier', pos: [0, 0.98, 0.5] }], actors: [{ id: 'mere', pos: [0, 0, 0], ...motion }], camera: { cam: 'medium', on: 'mere' } }] });
  const run = (motion) => validateEpisodeTimeline(ep(motion), { salon: {} }, [], new Set(['mere']));
  assert.doesNotThrow(() => run({ action: 'pick_thin_pinch', holdPropId: 'journal', releaseAt: { atLocalSec: 1 } }));
  assert.throws(() => run({ action: 'pick_thin_pinch', releaseAt: { atLocalSec: 1 } }), /releaseAt needs holdPropId/);
  assert.throws(() => run({ action: 'pick_thin_pinch', holdPropId: 'journal', releaseAt: 'soon' }), /releaseAt must be/);
});

test('runtime wiring: real prop position, real-time frame, infeasible grasps reported, measured handover grip', () => {
  const runtime = read('../studio-3d/src/episode-runtime.js');
  assert.match(runtime, /propRestPosition\(/, 'the grasp aims at the prop where it really is');
  assert.match(runtime, /interactionFrameAt\(/);
  assert.match(runtime, /continuesInteraction\(EPISODE\.cuts\[cutIdx - 1\]/);
  assert.match(runtime, /code: 'INTERACTION_INFEASIBLE'/);
  assert.match(runtime, /propHalfLength\(handoverObject\)/, 'no A4-sheet default for a phone');
  const helper = read('../studio-3d/src/interactions-helper.js');
  assert.doesNotMatch(helper, /timing\.reachStart \|\| 18/, 'the kimodo window has no reachStart');
  assert.match(helper, /timing\.prepStartFrame/);
});

test('agent documentation: interaction actions, releaseAt and handover reach the DoP', () => {
  const tool = read('../src/tools/studio3d.ts');
  for (const a of ['pick_thin_pinch', 'press_button', 'drink_handle', 'call_ear']) assert.match(tool, new RegExp(`'${a}'`));
  assert.match(tool, /releaseAt: \{/);
  assert.match(tool, /handover: \{/);
  const crew = read('../src/orchestrator/studio3d-crew.ts');
  assert.match(crew, /cut\.handover = \{/);
  assert.match(crew, /n'imite JAMAIS un passage/);
});
