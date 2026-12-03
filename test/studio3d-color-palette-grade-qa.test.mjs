import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  ROOM_PALETTES,
  ROOM_PALETTE_NAMES,
  listRoomPalettes,
  resolveRoomPalette,
  resolveRoomShell,
  validateRoomPalette,
  applyPaletteTintToObject,
  isTextileRoomItem,
} from '../studio-3d/src/room-palettes.js';
import { ROOM_PRESETS, loadRoomRecipe } from '../studio-3d/src/rooms-presets.mjs';
import { checkRoomRecipe } from '../studio-3d/src/room-recipe-check.mjs';
import {
  LOOK_GRADES,
  LOOK_GRADE_NAMES,
  LOOK_GRADE_MAP,
  resolveCutLook,
  auditEpisodeGradeVariety,
} from '../studio-3d/src/color-grade.js';
import { validateEpisodeTimeline } from '../studio-3d/validate-episode.mjs';
import { editEpisodeShot } from '../studio-3d/src/workflow-2d-parity.mjs';
import {
  measureFrameLighting,
  measureFrameColor,
  evaluateLightingDiagnostics,
  DETAIL_EXCLUDED_BANDS,
} from '../studio-3d/src/lighting-qa.js';
import { buildQaFixHint } from '../studio-3d/src/qa-hints.js';
import { suggestFix } from '../studio-3d/src/qa-fixes.js';
import { ROOM_RECIPE_SCHEMA } from '../studio-3d/src/recipe-schemas.mjs';
import { validateSchema } from '../dist/tools/types.js';
import { studio3dTools } from '../dist/tools/studio3d.js';
import { SPECIALISTS, classifyReviewSpecialists } from '../dist/orchestrator/studio3d-crew.js';

function makeRgbaFrame(width, height, r, g, b) {
  const buf = new Uint8Array(width * height * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = 255;
  }
  return buf;
}

function paintBox(buf, width, height, { x0, y0, x1, y1 }, r, g, b) {
  for (let y = Math.max(0, y0); y <= Math.min(height - 1, y1); y++) {
    for (let x = Math.max(0, x0); x <= Math.min(width - 1, x1); x++) {
      const idx = (y * width + x) * 4;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = 255;
    }
  }
}

// --- 1. Per-location colour palettes ---

test('Room palettes: curated diverse presets expose complete wall/floor/accent/fabric/trim colours', () => {
  assert.ok(ROOM_PALETTE_NAMES.length >= 8, `expected >= 8 palettes, got ${ROOM_PALETTE_NAMES.length}`);
  const listed = listRoomPalettes();
  assert.equal(listed.length, ROOM_PALETTE_NAMES.length);
  const wallColors = new Set();
  for (const p of listed) {
    for (const key of ['wallColor', 'accentColor', 'floorColor', 'fabricColor', 'trimColor']) {
      assert.match(p[key], /^#[0-9A-Fa-f]{6}$/, `${p.name}.${key} must be valid hex`);
    }
    wallColors.add(p.wallColor.toLowerCase());
  }
  assert.equal(wallColors.size, listed.length, 'every curated palette should have a distinct wallColor');
});

test('Room palettes: resolveRoomShell applies named preset, custom object, and preserves explicit shell overrides', () => {
  // Named preset on recipe.palette
  const r1 = resolveRoomShell({
    name: 'salon_nordic',
    palette: 'nordic_slate',
    shell: { type: 'interior', wallPattern: 'panels' },
    items: [],
  });
  assert.equal(r1.wallColor, ROOM_PALETTES.nordic_slate.wallColor);
  assert.equal(r1.floorColor, ROOM_PALETTES.nordic_slate.floorColor);
  assert.equal(r1.accentColor, ROOM_PALETTES.nordic_slate.accentColor);
  assert.equal(r1.fabricColor, ROOM_PALETTES.nordic_slate.fabricColor);
  assert.equal(r1.trimColor, ROOM_PALETTES.nordic_slate.trimColor);
  assert.equal(r1.paletteName, 'nordic_slate');

  // Backward compatibility: explicit wallColor/floorColor on shell win over palette defaults
  const r2 = resolveRoomShell({
    name: 'salon_custom_wall',
    palette: 'petrol_ochre',
    shell: { type: 'interior', wallColor: '#112233', floorColor: '#445566' },
    items: [],
  });
  assert.equal(r2.wallColor, '#112233');
  assert.equal(r2.floorColor, '#445566');
  assert.equal(r2.fabricColor, ROOM_PALETTES.petrol_ochre.fabricColor);
  assert.equal(r2.accentColor, ROOM_PALETTES.petrol_ochre.accentColor);

  // Explicit palette object (extending a base preset or standalone)
  const r3 = resolveRoomShell({
    name: 'atelier_custom',
    palette: { wallColor: '#D0DCE8', floorColor: '#8B6D50', accentColor: '#2A5B72', fabricColor: '#D98E32', trimColor: '#35495C' },
    shell: { type: 'interior' },
    items: [],
  });
  assert.equal(r3.wallColor, '#D0DCE8');
  assert.equal(r3.fabricColor, '#D98E32');
  assert.equal(r3.trimColor, '#35495C');

  // No palette at all -> 100% untouched
  const legacyShell = { type: 'interior', wallColor: '#ECE5DC', floorColor: '#CCB18F' };
  const r4 = resolveRoomShell({ name: 'legacy', shell: legacyShell, items: [] });
  assert.deepEqual(r4, legacyShell);
});

test('Room palettes: loadRoomRecipe supports preset + palette override shorthand', () => {
  const overridden = loadRoomRecipe({ preset: 'living_room', palette: 'petrol_ochre' });
  assert.equal(overridden.name, 'living_room');
  assert.equal(overridden.items.length, ROOM_PRESETS.living_room.items.length);
  assert.equal(overridden.shell.wallColor, ROOM_PALETTES.petrol_ochre.wallColor);
  assert.equal(overridden.shell.fabricColor, ROOM_PALETTES.petrol_ochre.fabricColor);
  assert.notEqual(overridden.shell.wallColor, ROOM_PRESETS.living_room.shell.wallColor);
});

test('Room palettes: applyPaletteTintToObject tints soft furniture & rugs, skips legs/glass/desks/opt-out', () => {
  const makeMesh = (name, r, g, b, extraMat = {}) => ({
    isMesh: true,
    name,
    material: { color: { r, g, b }, metalness: 0, transparent: false, opacity: 1, emissiveIntensity: 0, ...extraMat },
    children: [],
  });

  const sofa = {
    children: [
      makeMesh('sofa_cushion', 0.85, 0.82, 0.78),
      makeMesh('sofa_wood_leg', 0.35, 0.22, 0.14),
      makeMesh('chrome_base', 0.7, 0.7, 0.7, { metalness: 0.8 }),
      makeMesh('glass_panel', 0.9, 0.95, 1.0, { transparent: true, opacity: 0.35 }),
    ],
  };
  const shell = resolveRoomShell({ palette: 'petrol_ochre', shell: { type: 'interior' } });
  const count = applyPaletteTintToObject(sofa, { id: 'sofa', asset: 'sofa-9c0e7e', role: 'seat' }, shell);
  assert.equal(count, 1, 'only upholstery mesh should be tinted');
  // Cushion shifted toward ochre (#D49A3A -> b drops noticeably)
  assert.ok(sofa.children[0].material.color.b < 0.60, 'cushion color should shift toward ochre fabricColor');
  // Leg, metallic base, and glass untouched
  assert.equal(sofa.children[1].material.color.r, 0.35);
  assert.equal(sofa.children[2].material.color.r, 0.7);
  assert.equal(sofa.children[3].material.color.b, 1.0);

  // Non-textile desk is untouched
  const desk = { children: [makeMesh('desk_top', 0.8, 0.7, 0.6)] };
  assert.equal(isTextileRoomItem({ id: 'desk', asset: 'office-desk-021eb3', role: 'surface' }), false);
  assert.equal(applyPaletteTintToObject(desk, { id: 'desk', asset: 'office-desk-021eb3', role: 'surface' }, shell), 0);

  // Opt-out keepOriginalColor
  const optOutSofa = { children: [makeMesh('cushion', 0.85, 0.82, 0.78)] };
  assert.equal(applyPaletteTintToObject(optOutSofa, { id: 'sofa', asset: 'sofa-9c0e7e', role: 'seat', keepOriginalColor: true }, shell), 0);
});

test('Room palettes: validateRoomPalette and checkRoomRecipe catch invalid palette names and hex codes', () => {
  assert.deepEqual(validateRoomPalette('nordic_slate'), []);
  assert.deepEqual(validateRoomPalette({ wallColor: '#AABBCC', fabricColor: '#112233' }), []);
  assert.ok(validateRoomPalette('neon_banana').some((e) => /unknown palette/.test(e)));
  assert.ok(validateRoomPalette({ wallColor: 'beige' }).some((e) => /#rrggbb/.test(e)));

  const badRecipe = {
    name: 'bad_room',
    size: [5, 4],
    palette: 'does_not_exist',
    shell: { type: 'interior' },
    items: [
      { id: 'a', asset: 'sofa-9c0e7e', x: 0, z: 0 },
      { id: 'b', asset: 'coffee-table-acc698', x: 1, z: 0 },
      { id: 'c', asset: 'arc-floor-lamp-fa0b5f', x: -1, z: 0 },
    ],
  };
  assert.ok(checkRoomRecipe(badRecipe).some((i) => /unknown palette/.test(i)));
});

// --- 2. Per-cut color grading / look ---

test('Per-cut look/grade: all 7 grades defined, cut overrides isolated with zero stale leakage', () => {
  assert.deepEqual(LOOK_GRADE_NAMES, ['vibrant', 'drama', 'memory', 'tension', 'revelation', 'nightmare', 'rewind']);
  for (const name of LOOK_GRADE_NAMES) {
    assert.equal(typeof LOOK_GRADE_MAP[name], 'number');
    assert.ok(LOOK_GRADES[name].description.length > 10);
  }

  const ep = { look: 'vibrant', cuts: [] };
  // Cut A explicitly uses 'tension', Cut B has no look -> falls back cleanly to episode default 'vibrant'
  assert.equal(resolveCutLook({ id: 'C01', look: 'tension' }, ep), 'tension');
  assert.equal(resolveCutLook({ id: 'C02' }, ep), 'vibrant');
  // Cut C uses alias 'grade'
  assert.equal(resolveCutLook({ id: 'C03', grade: 'memory' }, ep), 'memory');
  // Cut D resets to episode default via 'default' or 'none'
  assert.equal(resolveCutLook({ id: 'C04', look: 'default' }, { look: 'drama' }), 'drama');
  assert.equal(resolveCutLook({ id: 'C05', grade: 'none' }, { grade: 'revelation' }), 'revelation');
  // Unknown look falls back safely to episode default
  assert.equal(resolveCutLook({ id: 'C06', look: 'invalid_grade' }, ep), 'vibrant');
});

test('Per-cut look/grade: validateEpisodeTimeline validates ep/cut look & grade', () => {
  const scenes = { living_room: { items: [{ id: 'sofa' }] } };
  const castIds = new Set(['alice']);
  const ep = {
    durationSec: 4,
    fps: 30,
    look: 'vibrant',
    cuts: [
      { id: 'C01', startSec: 0, endSec: 2, room: 'living_room', look: 'tension', actors: [{ id: 'alice', action: 'stand' }] },
      { id: 'C02', startSec: 2, endSec: 4, room: 'living_room', grade: 'revelation', actors: [{ id: 'alice', action: 'stand' }] },
    ],
  };
  validateEpisodeTimeline(ep, scenes, [], castIds);

  const badCutLook = structuredClone(ep);
  badCutLook.cuts[0].look = 'sepia_magic';
  assert.throws(() => validateEpisodeTimeline(badCutLook, scenes, [], castIds), /unknown look "sepia_magic"/);

  const badCutGrade = structuredClone(ep);
  badCutGrade.cuts[1].grade = 'teal_orange';
  assert.throws(() => validateEpisodeTimeline(badCutGrade, scenes, [], castIds), /unknown grade "teal_orange"/);

  const badEpLook = structuredClone(ep);
  badEpLook.look = 'bogus';
  assert.throws(() => validateEpisodeTimeline(badEpLook, scenes, [], castIds), /Episode look "bogus" is invalid/);
});

test('Per-cut look/grade: editEpisodeShot normalizes grade -> look and clears on null', (t) => {
  const epDir = fs.mkdtempSync(path.join(os.tmpdir(), 'grade-edit-'));
  t.after(() => fs.rmSync(epDir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(epDir, 'DIRECTOR.md'), 'A'.repeat(220));
  fs.writeFileSync(path.join(epDir, 'episode_meta.json'), JSON.stringify({
    slug: 'test',
    durationSec: 4,
    fps: 30,
    look: 'vibrant',
    cast: [{ id: 'alice', vrmFile: 'alice.vrm' }],
  }));
  fs.mkdirSync(path.join(epDir, 'shots'), { recursive: true });
  fs.writeFileSync(path.join(epDir, 'shots', 'C01.json'), JSON.stringify({
    id: 'C01', startSec: 0, endSec: 2, room: 'living_room', actors: [{ id: 'alice', action: 'stand' }],
  }));
  fs.writeFileSync(path.join(epDir, 'shots', 'C02.json'), JSON.stringify({
    id: 'C02', startSec: 2, endSec: 4, room: 'living_room', actors: [{ id: 'alice', action: 'stand' }],
  }));
  const scenes = { living_room: { items: [] } };
  const castIds = new Set(['alice']);

  editEpisodeShot(epDir, {
    id: 'C01',
    cut: { grade: 'tension' },
    scenes,
    castIds,
  });
  let saved = JSON.parse(fs.readFileSync(path.join(epDir, 'episode_3d.json'), 'utf8'));
  assert.equal(saved.cuts[0].look, 'tension');
  assert.equal(saved.cuts[0].grade, undefined);
  assert.equal(saved.cuts[1].look, undefined);
  assert.equal(resolveCutLook(saved.cuts[0], saved), 'tension');
  assert.equal(resolveCutLook(saved.cuts[1], saved), 'vibrant');

  // Clearing look with null restores episode default
  editEpisodeShot(epDir, { id: 'C01', cut: { look: null }, scenes, castIds });
  saved = JSON.parse(fs.readFileSync(path.join(epDir, 'episode_3d.json'), 'utf8'));
  assert.equal(saved.cuts[0].look, undefined);
  assert.equal(resolveCutLook(saved.cuts[0], saved), 'vibrant');
});

test('Episode-level grade variety: warns when contrast beats stay in 1 flat look, passes when varied', () => {
  const flatEp = {
    look: 'vibrant',
    cuts: [
      { id: 'C01', label: 'Intro salon', actors: [{ id: 'a', emotion: 'happy' }] },
      { id: 'C02', label: 'À éviter : la grosse erreur', overlay: { type: 'stamp', text: 'À ÉVITER', tone: 'danger' }, actors: [{ id: 'a', emotion: 'angry' }] },
      { id: 'C03', label: 'Flashback souvenir', actors: [{ id: 'a', emotion: 'sad' }] },
      { id: 'C04', label: 'Révélation et solution', overlay: { type: 'stamp', text: 'VALIDÉ', tone: 'success' }, actors: [{ id: 'a', emotion: 'happy' }] },
    ],
  };
  const issues = auditEpisodeGradeVariety(flatEp);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].code, 'FLAT_COLOR_GRADING');
  assert.equal(issues[0].severity, 'warning');

  const gradedEp = structuredClone(flatEp);
  gradedEp.cuts[1].look = 'tension';
  gradedEp.cuts[2].look = 'memory';
  gradedEp.cuts[3].look = 'revelation';
  assert.deepEqual(auditEpisodeGradeVariety(gradedEp), []);
});

// --- 3. Rendered-frame Color QA ---

test('Color QA: beige-on-beige frame triggers MONOCHROME_FRAME and SUBJECT_BG_BLEND even with bright subtitles', () => {
  const w = 120;
  const h = 160;
  // Warm pale beige wall (#E8DFD3 -> 232, 223, 211) + slightly darker beige shirt (#D8CAB8 -> 216, 202, 184)
  const buf = makeRgbaFrame(w, h, 232, 223, 211);
  const subj = { id: 'hero', x0: 38, y0: 36, x1: 82, y1: 112 };
  paintBox(buf, w, h, subj, 216, 202, 184);
  // Paint vivid yellow subtitle bar inside the excluded subtitle band [0.62..0.82] -> must NOT fool Color QA!
  const subY0 = Math.floor(h * DETAIL_EXCLUDED_BANDS[1][0]) + 4;
  const subY1 = Math.floor(h * DETAIL_EXCLUDED_BANDS[1][1]) - 4;
  paintBox(buf, w, h, { x0: 10, y0: subY0, x1: w - 10, y1: subY1 }, 255, 220, 20);

  const stats = measureFrameLighting(buf, w, h, [subj]);
  assert.ok(stats.color.satMean < 0.14, `expected muted beige satMean < 0.14, got ${stats.color.satMean}`);
  assert.ok(stats.color.activeHueBins <= 1, `expected single hue bin, got ${stats.color.activeHueBins}`);
  assert.ok(stats.subjects[0].subjectBgLumaDelta < 0.08);
  assert.ok(stats.subjects[0].subjectBgChromaDelta < 10);

  const diag = evaluateLightingDiagnostics(stats, { lighting: 'day', look: 'vibrant' });
  assert.equal(diag.ok, true, 'color warnings should not crash frame pass status');
  assert.ok(diag.issues.some((i) => i.code === 'MONOCHROME_FRAME'), `expected MONOCHROME_FRAME in ${JSON.stringify(diag.issues)}`);
  assert.ok(diag.issues.some((i) => i.code === 'SUBJECT_BG_BLEND' && i.actorId === 'hero'), `expected SUBJECT_BG_BLEND in ${JSON.stringify(diag.issues)}`);
});

test('Color QA: desaturated multi-hue frame triggers LOW_COLOR_SATURATION', () => {
  const w = 100;
  const h = 100;
  // Two very washed-out hues (faint warm grey left, faint cool grey right)
  const buf = makeRgbaFrame(w, h, 184, 174, 170);
  paintBox(buf, w, h, { x0: 50, y0: 0, x1: 99, y1: 99 }, 168, 178, 184);
  const color = measureFrameColor(buf, w, h);
  assert.ok(color.satMean < 0.11 && color.satP90 < 0.20, JSON.stringify(color));
  const stats = measureFrameLighting(buf, w, h, []);
  const diag = evaluateLightingDiagnostics(stats, { lighting: 'day', look: 'vibrant' });
  assert.ok(
    diag.issues.some((i) => i.code === 'LOW_COLOR_SATURATION' || i.code === 'MONOCHROME_FRAME'),
    `expected saturation warning, got ${JSON.stringify(diag.issues)}`
  );
});

test('Color QA: high-contrast colourful subject on distinct wall passes cleanly', () => {
  const w = 120;
  const h = 160;
  // Nordic slate blue wall (#7F9AB3 -> 127, 154, 179) + warm terracotta jacket (#C45B3E -> 196, 91, 62)
  // Notice luminance is very close (~0.58 vs ~0.46) while chromatic separation is huge!
  const buf = makeRgbaFrame(w, h, 127, 154, 179);
  const subj = { id: 'hero', x0: 36, y0: 32, x1: 84, y1: 118 };
  paintBox(buf, w, h, subj, 196, 91, 62);
  // Add a sage green plant patch on the side
  paintBox(buf, w, h, { x0: 6, y0: 40, x1: 26, y1: 100 }, 86, 138, 92);

  const stats = measureFrameLighting(buf, w, h, [subj]);
  assert.ok(stats.color.satMean >= 0.25, `expected healthy satMean, got ${stats.color.satMean}`);
  assert.ok(stats.color.satP90 >= 0.55, `expected healthy satP90, got ${stats.color.satP90}`);
  assert.ok(stats.color.hueDiversity >= 0.30, `expected healthy hueDiversity, got ${stats.color.hueDiversity}`);
  assert.ok(stats.subjects[0].subjectBgChromaDelta >= 40, `expected high chroma delta, got ${stats.subjects[0].subjectBgChromaDelta}`);

  const diag = evaluateLightingDiagnostics(stats, { lighting: 'day', look: 'vibrant' });
  assert.equal(diag.ok, true);
  assert.deepEqual(diag.issues, []);
});

test('Color QA: intentional night/low-key and memory/tension grades do not false-positive', () => {
  const w = 100;
  const h = 100;
  // Dark night frame at meanLuma ~0.17
  const nightBuf = makeRgbaFrame(w, h, 40, 44, 54);
  const nightDiag = evaluateLightingDiagnostics(measureFrameLighting(nightBuf, w, h), { lighting: 'night', look: 'vibrant' });
  assert.equal(nightDiag.ok, true);
  assert.deepEqual(nightDiag.issues, []);

  // Intentional nostalgic sepia 'memory' frame (single warm hue, moderate saturation)
  const memBuf = makeRgbaFrame(w, h, 205, 190, 168);
  paintBox(memBuf, w, h, { x0: 35, y0: 20, x1: 65, y1: 80 }, 118, 96, 76);
  const memDiag = evaluateLightingDiagnostics(
    measureFrameLighting(memBuf, w, h, [{ id: 'hero', x0: 35, y0: 20, x1: 65, y1: 80 }]),
    { lighting: 'day', look: 'memory' }
  );
  assert.equal(memDiag.ok, true);
  assert.deepEqual(memDiag.issues, []);

  // 2D insert skips 3D colour warnings
  const greyBuf = makeRgbaFrame(w, h, 140, 140, 140);
  const insDiag = evaluateLightingDiagnostics(measureFrameLighting(greyBuf, w, h), { isInsert2d: true });
  assert.deepEqual(insDiag.issues, []);
});

test('Color QA hints & numeric fixes produce actionable instructions', () => {
  const monoHint = buildQaFixHint({
    code: 'MONOCHROME_FRAME',
    measure: { satMean: 0.06, satP90: 0.10, hueDiversity: 0 },
    cause: { cutId: 'C02', current: { room: 'salon_beige', look: 'tension' } },
  }, { cutId: 'C02' });
  assert.ok(monoHint);
  assert.match(monoHint.hint, /salon_beige/);
  assert.match(monoHint.hint, /palette/);
  assert.equal(monoHint.edits?.[0]?.path, 'look');
  assert.equal(monoHint.edits?.[0]?.to, 'vibrant');

  const blendFix = suggestFix({
    code: 'SUBJECT_BG_BLEND',
    measure: { subjectBgLumaDelta: 0.03, subjectBgChromaDelta: 3.1, subjectBgColorDelta: 5.2 },
    cause: { actorId: 'maya', current: { room: 'salon_beige' } },
  });
  assert.ok(blendFix);
  assert.match(blendFix.text, /maya/);
  assert.match(blendFix.text, /salon_beige/);

  const flatHint = buildQaFixHint({ code: 'FLAT_COLOR_GRADING' }, { cutId: 'C03' });
  assert.ok(flatHint);
  assert.match(flatHint.hint, /tension/);
  assert.match(flatHint.hint, /memory/);
});

// --- 4. Schema validation & crew briefs ---

test('Schemas: ROOM_RECIPE_SCHEMA accepts palette (preset & object) and studio3d_edit_shot exposes look & grade', () => {
  const roomWithPreset = {
    name: 'salon_petrol',
    size: [5.4, 4.6],
    palette: 'petrol_ochre',
    shell: { type: 'interior' },
    items: [
      { id: 'sofa', asset: 'sofa-9c0e7e', role: 'seat', againstWall: 'north', align: 'center' },
      { id: 'lamp', asset: 'arc-floor-lamp-fa0b5f', x: 1.8, z: 1.2 },
      { id: 'rug', asset: 'area-rug-5c56e2', isFloorFlat: true, x: 0, z: 0.3 },
    ],
  };
  assert.deepEqual(validateSchema(ROOM_RECIPE_SCHEMA, roomWithPreset), []);

  const roomWithObjPalette = {
    ...roomWithPreset,
    palette: { wallColor: '#C9D6E2', floorColor: '#D8C8B2', accentColor: '#7F9AB3', fabricColor: '#C47D4E', trimColor: '#4A5868' },
  };
  assert.deepEqual(validateSchema(ROOM_RECIPE_SCHEMA, roomWithObjPalette), []);

  const editShotTool = studio3dTools.find((t) => t.name === 'studio3d_edit_shot');
  assert.ok(editShotTool);
  assert.deepEqual(editShotTool.schema.properties.cut.properties.look.enum, LOOK_GRADE_NAMES);
  assert.deepEqual(editShotTool.schema.properties.cut.properties.grade.enum, LOOK_GRADE_NAMES);
});

test('Crew briefs: art_dept covers location palettes and director_of_photography covers per-cut look/grade', () => {
  const artPrompt = SPECIALISTS.art_dept.systemPrompt;
  assert.match(artPrompt, /palette/i);
  assert.match(artPrompt, /petrol_ochre|nordic_slate|mediterranean_terracotta/);
  assert.match(artPrompt, /SUBJECT_BG_BLEND/);

  const dopPrompt = SPECIALISTS.director_of_photography.systemPrompt;
  assert.match(dopPrompt, /cut\.look/);
  for (const grade of LOOK_GRADE_NAMES) {
    assert.ok(dopPrompt.includes(grade), `DoP brief should mention grade "${grade}"`);
  }

  assert.ok(classifyReviewSpecialists({ blocking: ['MONOCHROME_FRAME (C02): flat palette'] }).includes('art_dept'));
  assert.ok(classifyReviewSpecialists({ blocking: ['COLOR_WARN (C04): low_color_saturation'] }).includes('director_of_photography'));
});
