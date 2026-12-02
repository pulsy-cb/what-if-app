import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as THREE from 'three';

import { buildQaFixHint, collectCutFixHints } from './src/qa-hints.js';
import { evalSpeedEnvelope, validateSpeedEnvelope } from './src/speed-envelope.js';
import { buildBlockingRoomLayouts } from './src/blocking-diagram.js';
import { PROP_PRESETS, resolvePropPreset } from './src/prop-presets.js';
import { validatePropRecipe, createPropFromRecipe } from './src/prop-recipe.js';
import { listPropsLibrary, loadPropRecipe, savePropRecipe, inlineCustomPropsInCut } from './src/prop-library.mjs';
import { compileRoom } from './src/layout-solver.js';
import { validateEpisodeTimeline } from './validate-episode.mjs';
import { normalizeDialogueSpans, buildStrictDialogueLipSync } from './src/facial-driver.js';
import { assembleEpisodeFromShots } from './src/workflow-2d-parity.mjs';
import { auditActorOverlap } from './src/motion-qa.js';
import { createSetPiece } from './src/episode-set-pieces.js';
import { sampleCutBeatTimes } from './src/contact-sheet.js';
import { planEpisodeShots } from './src/workflow-2d-parity.mjs';

test('D1: buildQaFixHint and collectCutFixHints produce deduplicated actionable hints', () => {
  const h1 = buildQaFixHint({ code: 'HEAD_OCCLUDED', blockers: ['lamp_1'] }, { cutId: 'C02' });
  assert.equal(h1.code, 'HEAD_OCCLUDED');
  assert.equal(h1.cutId, 'C02');
  assert.match(h1.hint, /lamp_1/);

  const h2 = buildQaFixHint('AXIS_JUMP_180 (C02 -> C03): crossed');
  assert.equal(h2.code, 'AXIS_JUMP_180');
  assert.match(h2.hint, /camera\.side/i);

  const hints = collectCutFixHints([
    { code: 'TOO_DARK', severity: 'error' },
    { code: 'TOO_DARK', severity: 'warning' },
    { code: 'CLIPPED_HIGHLIGHTS', severity: 'warning' },
    { code: 'IK_REACH_GAP', actorId: 'hero', severity: 'error' },
    { code: 'FOOT_FLOATING', actorId: 'hero', severity: 'warning' },
    { code: 'ACTOR_PROP_PENETRATION', propId: 'desk_1', severity: 'error' },
  ], { cutId: 'C04' });

  assert.equal(hints.length, 5);
  assert.ok(hints.every((line) => line.startsWith('[C04] ')));
  assert.ok(hints.some((line) => line.includes('desk_1')));

  for (const code of [
    'SUBJECT_AT_EDGE',
    'SUBJECT_NOT_IN_FRAME',
    'SUBJECT_TOO_SMALL',
    'SEEN_FROM_BEHIND',
    'CAMERA_OUT_OF_BOUNDS',
    'CAMERA_IN_GEOMETRY',
    'CAMERA_BELOW_FLOOR',
    'CAMERA_ROLL',
  ]) {
    const res = buildQaFixHint({ code }, { cutId: 'C01' });
    assert.ok(res && res.hint.length > 10, `Expected fixHint for ${code}`);
  }
});

test('D2: evalSpeedEnvelope is monotonic, deterministic, and validateSpeedEnvelope enforces bounds', () => {
  const id = evalSpeedEnvelope(null, 1.5, 3.0);
  assert.equal(id.active, false);
  assert.equal(id.speedScale, 1.0);
  assert.equal(id.warpedLocalT, 1.5);
  assert.equal(id.warpedU, 0.5);

  const env = { fromSec: 0.8, toSec: 2.0, scale: 0.25, rampSec: 0.1 };
  const s0 = evalSpeedEnvelope(env, 0.0, 3.0);
  const sMid = evalSpeedEnvelope(env, 1.4, 3.0);
  const sEnd = evalSpeedEnvelope(env, 3.0, 3.0);

  assert.equal(s0.active, true);
  assert.equal(s0.warpedU, 0);
  assert.ok(sMid.speedScale < 0.35, `Expected slow-mo scale near 0.25, got ${sMid.speedScale}`);
  assert.ok(sMid.warpedLocalT > s0.warpedLocalT && sMid.warpedLocalT < sEnd.warpedLocalT);
  assert.ok(sEnd.warpedDur < 3.0, `Expected warpedDur < 3.0, got ${sEnd.warpedDur}`);
  assert.equal(sEnd.warpedU, 1);

  // Random-order determinism
  assert.deepEqual(evalSpeedEnvelope(env, 1.4, 3.0), sMid);

  assert.throws(() => validateSpeedEnvelope({ fromSec: 0, toSec: 1, scale: 0.01 }, 3.0), /scale/);
  assert.throws(() => validateSpeedEnvelope({ fromSec: 2, toSec: 1, scale: 0.5 }, 3.0), /toSec > fromSec/);

  const ep = {
    durationSec: 2.0,
    fps: 30,
    cuts: [
      {
        id: 'C01',
        startSec: 0,
        endSec: 2.0,
        room: 'studio',
        speedEnvelope: { fromFrac: 0.25, toFrac: 0.75, scale: 0.3, rampSec: 0.1 },
        actors: [{ id: 'hero', pos: [0, 0, 0] }],
      },
    ],
  };
  const scenes = { studio: { items: [] } };
  validateEpisodeTimeline(ep, scenes, [], new Set(['hero']));
});

test('D3: buildBlockingRoomLayouts groups cuts, furniture bounds, camera frustum & actor yaw', () => {
  const episode = {
    cuts: [
      { id: 'C01', room: 'office', actors: [{ id: 'hero', pos: [0, 0, 0.5], yaw: 0.4 }] },
      { id: 'C02', room: 'office', actors: [{ id: 'mom', pos: [-1, 0, -0.5], yaw: -0.5 }] },
    ],
  };
  const scenesData = {
    office: {
      size: [6, 5],
      shell: { type: 'interior' },
      items: [
        { id: 'floor', isFloorFlat: true },
        { id: 'desk_1', role: 'desk', centerX: 0, centerZ: -1, worldMinX: -0.7, worldMaxX: 0.7, worldMinZ: -1.4, worldMaxZ: -0.6 },
      ],
    },
  };
  const snapshots = [
    { cutId: 'C01', room: 'office', cameraPos: [1.2, 1.5, 2.2], cameraTarget: [0, 1.2, 0.5], fovDeg: 42, actors: [{ id: 'hero', pos: [0, 0, 0.5], yaw: 0.4 }] },
  ];

  const diagram = buildBlockingRoomLayouts(episode, scenesData, snapshots);
  assert.equal(diagram.rooms.length, 1);
  assert.equal(diagram.rooms[0].furniture.length, 1);
  assert.equal(diagram.rooms[0].furniture[0].id, 'desk_1');
  assert.equal(diagram.rooms[0].cuts.length, 2);
  assert.equal(diagram.rooms[0].cuts[0].camera.fovDeg, 42);
  assert.equal(diagram.rooms[0].cuts[1].actors[0].id, 'mom');
});

test('D4: All 12 built-in prop presets build grounded Three.js meshes and custom props save/load/compile', () => {
  const names = Object.keys(PROP_PRESETS);
  assert.equal(names.length, 12);

  for (const name of names) {
    const validated = validatePropRecipe({ preset: name });
    assert.ok(validated.ok && validated.partCount >= 2, `${name} should validate`);
    const group = createPropFromRecipe({ preset: name, color: '#22c55e', accentColor: '#ef4444', scale: 1.25 });
    const box = new THREE.Box3().setFromObject(group);
    assert.ok(!box.isEmpty(), `${name} mesh box should be non-empty`);
    assert.ok(Math.abs(box.min.y) < 0.02, `${name} should be grounded near y=0 (got ${box.min.y})`);
  }

  const resolved = resolvePropPreset({ preset: 'banknote', color: '#16a34a' });
  assert.equal(resolved.parts[0].color, '#16a34a');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'props3d-'));
  try {
    const saved = savePropRecipe('gold_coin', {
      parts: [{ shape: 'cylinder', size: [0.04, 0.006, 0.04], color: '#facc15', metalness: 0.9 }],
    }, tmpDir, { description: 'Shiny coin' });
    assert.equal(saved.ok, true);

    const list = listPropsLibrary(tmpDir);
    assert.equal(list.builtinCount, 12);
    assert.equal(list.customCount, 1);

    const loaded = loadPropRecipe({ preset: 'gold_coin', scale: 2 }, tmpDir);
    assert.equal(loaded.parts[0].size[0], 0.08);

    const inlined = inlineCustomPropsInCut({
      id: 'C01',
      pieces: [{ id: 'p1', kind: 'recipe', preset: 'gold_coin' }],
    }, tmpDir);
    assert.ok(Array.isArray(inlined.pieces[0].recipe.parts));

    // Integration with layout-solver compileRoom
    const room = compileRoom(
      {
        name: 'prop_test_room',
        size: [5, 5],
        shell: { type: 'interior' },
        items: [
          { id: 'desk_1', asset: 'desk', x: 0, z: -1 },
          { id: 'case_1', asset: 'prop_recipe', params: { preset: 'briefcase', color: '#1e293b' }, onSurfaceOf: 'desk_1' },
        ],
      },
      { desk: { role: 'desk', size: [1.4, 0.75, 0.7] } },
      {
        desk: () => new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.75, 0.7)),
        prop_recipe: createPropFromRecipe,
      }
    );
    assert.equal(room.collisions.length, 0);
    assert.ok(room.items.some((it) => it.id === 'case_1'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Dialogue lip-sync: supports start/end, startSec/endSec, startWord/endWord & hoists per-cut spans', () => {
  const words = [
    { w: 'Il', s: 0.0, e: 0.2 },
    { w: 'dit', s: 0.25, e: 0.45 },
    { w: 'Ça', s: 1.0, e: 1.2 },
    { w: 'va', s: 1.25, e: 1.5 },
    { w: 'Oui', s: 2.0, e: 2.3 },
  ];
  const spans = [
    { speaker: 'papa', startWord: 2, endWord: 3 },
    { speaker: 'ado', startSec: 1.95, endSec: 2.35 },
  ];
  const norm = normalizeDialogueSpans(spans, words);
  assert.equal(norm.length, 2);
  assert.equal(norm[0].start, 1.0);
  assert.equal(norm[0].end, 1.5);
  assert.equal(norm[1].start, 1.95);

  const papaLip = buildStrictDialogueLipSync(words, spans, 'papa');
  assert.equal(papaLip.mySpans.length, 1);
  assert.ok(Object.keys(papaLip.mouthTracks).length > 0);

  const tmpEp = fs.mkdtempSync(path.join(os.tmpdir(), 'ep-lip-'));
  try {
    fs.mkdirSync(path.join(tmpEp, 'shots'), { recursive: true });
    fs.writeFileSync(path.join(tmpEp, 'episode_meta.json'), JSON.stringify({ slug: 'lip', durationSec: 3.0, cast: [] }));
    fs.writeFileSync(path.join(tmpEp, 'shots', 'C01.json'), JSON.stringify({
      id: 'C01',
      startSec: 0,
      endSec: 3.0,
      dialogueSpans: [{ speaker: 'papa', startWord: 2, endWord: 3 }],
      dialogue: [{ speaker: 'ado', startSec: 1.95, endSec: 2.35 }],
    }));
    const assembled = assembleEpisodeFromShots(tmpEp);
    assert.equal(assembled.dialogueSpans.length, 2);
  } finally {
    fs.rmSync(tmpEp, { recursive: true, force: true });
  }
});

test('Hardening: overlap QA, fromWord/fromSec, prop_recipe pieces, missing size error & walkTo string anchor', () => {
  // 1. auditActorOverlap
  const ovErr = auditActorOverlap([
    { id: 'pere', pos: [0, 0, 0] },
    { id: 'lucas', pos: [0, 0, 0] },
  ]);
  assert.equal(ovErr.ok, false);
  assert.equal(ovErr.issues[0].code, 'ACTOR_ACTOR_OVERLAP');
  assert.equal(ovErr.issues[0].severity, 'error');
  assert.ok(buildQaFixHint({ code: 'ACTOR_ACTOR_OVERLAP' }).hint.includes('0.55m'));

  const ovOk = auditActorOverlap([
    { id: 'pere', pos: [-0.4, 0, 0] },
    { id: 'lucas', pos: [0.4, 0, 0] },
  ]);
  assert.equal(ovOk.ok, true);
  assert.equal(ovOk.issues.length, 0);

  // 2. fromWord/toWord & fromSec/toSec
  const words = [
    { w: 'Un', s: 0.0, e: 0.2 },
    { w: 'test', s: 0.3, e: 0.6 },
  ];
  const norm = normalizeDialogueSpans([
    { speaker: 'pere', fromWord: 0, toWord: 1 },
    { speaker: 'lucas', fromSec: 1.0, toSec: 1.8 },
  ], words);
  assert.equal(norm.length, 2);
  assert.equal(norm[0].start, 0.0);
  assert.equal(norm[0].end, 0.6);
  assert.equal(norm[1].start, 1.0);

  // 3. validatePropRecipe missing size gives clear error (not "fallback is not iterable")
  assert.throws(
    () => validatePropRecipe({ parts: [{ shape: 'box' }] }),
    /parts\[0\]\.size is required/
  );

  // 4. createSetPiece accepts asset:"prop_recipe" without kind:"recipe"
  const piece = createSetPiece({ id: 'bill_1', asset: 'prop_recipe', preset: 'banknote' });
  assert.ok(piece && piece.children.length > 0);

  // 5. inlineCustomPropsInCut expands asset:"prop_recipe" custom preset
  const tmpProps = fs.mkdtempSync(path.join(os.tmpdir(), 'props-inline-'));
  try {
    savePropRecipe('custom_melon', {
      parts: [{ shape: 'box', size: [0.2, 0.05, 0.12], color: '#ef4444' }],
    }, tmpProps);
    const inlined = inlineCustomPropsInCut({
      id: 'C01',
      pieces: [{ id: 'm1', asset: 'prop_recipe', preset: 'custom_melon' }],
    }, tmpProps);
    assert.equal(inlined.pieces[0].kind, 'recipe');
    assert.ok(Array.isArray(inlined.pieces[0].recipe.parts));
  } finally {
    fs.rmSync(tmpProps, { recursive: true, force: true });
  }

  // 6. validateEpisodeTimeline resolves walkTo: "bed" string anchor even when action is omitted
  const room = compileRoom(
    {
      name: 'bedroom',
      size: [5, 5],
      shell: { type: 'interior' },
      items: [{ id: 'bed', asset: 'bed', x: 1.2, z: -1.0 }],
    },
    { bed: { role: 'bed', size: [1.8, 0.6, 1.0] } },
    { bed: () => new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.6, 1.0)) }
  );
  const ep = {
    durationSec: 2.0,
    fps: 30,
    cuts: [
      {
        id: 'C01',
        startSec: 0,
        endSec: 2.0,
        room: 'bedroom',
        actors: [{ id: 'pere', pos: [-1.2, 0, 1.0], beats: [{ atWord: 0, walkTo: 'bed' }] }],
      },
    ],
  };
  validateEpisodeTimeline(ep, { bedroom: room }, [{ w: 'Go', s: 0.1, e: 0.3 }], new Set(['pere']));
  assert.equal(ep.cuts[0].actors[0].beats[0].action, 'walk_to');
  assert.ok(ep.cuts[0].actors[0].beats[0].route.length >= 2);

  for (const code of ['EMPTY_CAST', 'EMPTY_EPISODE_ACTORS', 'MISSING_STAGING_CARDS', 'MISSING_DIRECTOR', 'NO_ACTORS_STAGED']) {
    const h = buildQaFixHint({ code });
    assert.ok(h && h.hint.length > 10, `Expected fixHint for ${code}`);
  }

  // 7. Strict validation: reject string yaw, unknown lighting, and stacked static actors
  assert.throws(
    () => validateEpisodeTimeline({
      durationSec: 2,
      cuts: [{ id: 'C01', startSec: 0, endSec: 2, room: 'bedroom', actors: [{ id: 'pere', yaw: 'back' }] }],
    }, { bedroom: room }, [], new Set(['pere'])),
    /yaw must be a number/
  );
  assert.throws(
    () => validateEpisodeTimeline({
      durationSec: 2,
      cuts: [{ id: 'C01', startSec: 0, endSec: 2, room: 'bedroom', lighting: 'dusk_sodium', actors: [{ id: 'pere', pos: [0, 0, 0] }] }],
    }, { bedroom: room }, [], new Set(['pere'])),
    /unknown lighting/
  );
  assert.throws(
    () => validateEpisodeTimeline({
      durationSec: 2,
      cuts: [{ id: 'C01', startSec: 0, endSec: 2, room: 'bedroom', actors: [{ id: 'pere' }, { id: 'lucas' }] }],
    }, { bedroom: room }, [], new Set(['pere', 'lucas'])),
    /share the same static pos/
  );

  // 8. planEpisodeShots preserves time: 'dusk' and sampleCutBeatTimes supports beatOffsetSec
  const tmpPlan = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-dusk-'));
  try {
    fs.writeFileSync(path.join(tmpPlan, 'words.json'), JSON.stringify([
      { w: 'Un', s: 0.0, e: 0.3 },
      { w: 'deux', s: 0.5, e: 0.9 },
      { w: 'trois', s: 1.2, e: 1.8 },
    ]));
    fs.writeFileSync(path.join(tmpPlan, 'meta.json'), JSON.stringify({ slug: 'dusk', durationSec: 2.0 }));
    const resPlan = planEpisodeShots(tmpPlan, { time: 'dusk', shots: [{ fromWord: 0 }] });
    const c01 = JSON.parse(fs.readFileSync(path.join(tmpPlan, 'shots', 'C01.json'), 'utf8'));
    assert.equal(resPlan.ok, true);
    assert.equal(c01.lighting, 'dusk');
  } finally {
    fs.rmSync(tmpPlan, { recursive: true, force: true });
  }

  const shifted = sampleCutBeatTimes(
    { id: 'C01', startSec: 0, endSec: 4, actors: [{ id: 'p', beats: [{ atLocalSec: 1.0, gesture: 'wave' }] }] },
    { count: 6, beatOffsetSec: 0.22 }
  );
  assert.ok(shifted.some((s) => s.kind === 'beat' && Math.abs(s.sec - 1.22) < 0.01));

  // 9. routePoint accepts 3-element [x, y, z] coordinates (e.g. walkTo: [0, 0, 0.5])
  const epWalk3d = {
    durationSec: 2,
    cuts: [{
      id: 'C01',
      startSec: 0,
      endSec: 2,
      room: 'bedroom',
      actors: [{ id: 'pere', pos: [-1.2, 0, 1.0], beats: [{ atWord: 0, walkTo: [0, 0, 0.5] }] }],
    }],
  };
  validateEpisodeTimeline(epWalk3d, { bedroom: room }, [{ w: 'Go', s: 0.1, e: 0.3 }], new Set(['pere']));
  assert.equal(epWalk3d.cuts[0].actors[0].beats[0].action, 'walk_to');
  assert.ok(epWalk3d.cuts[0].actors[0].beats[0].route.length >= 2);

  // 10. Reject action: "phone" combined with holdPropId
  assert.throws(
    () => validateEpisodeTimeline({
      durationSec: 2,
      cuts: [{
        id: 'C01',
        startSec: 0,
        endSec: 2,
        room: 'bedroom',
        pieces: [{ id: 'phone', asset: 'prop_recipe', preset: 'smartphone_glow', pos: [0, 1, 0] }],
        actors: [{ id: 'pere', action: 'phone', holdPropId: 'phone' }],
      }],
    }, { bedroom: room }, [], new Set(['pere'])),
    /remove holdPropId/
  );
});
