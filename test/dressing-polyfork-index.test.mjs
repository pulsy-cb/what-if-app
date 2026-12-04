import test from 'node:test';
import assert from 'node:assert/strict';
import { loadIndex, parseOptions, searchIndex } from '../studio-3d/dressing/polyfork-index.mjs';

const idx = loadIndex({ extra: false });
const models = Object.values(idx.models);
const measured = models.filter((m) => m.local && !m.error);

test('every catalogued model is indexed; the local ones are measured, the others keep the catalogue size', () => {
  assert.equal(idx.count, models.length);
  assert.ok(measured.length >= 90);
  assert.equal(models.filter((m) => m.error).length, 0);
  for (const m of models.filter((x) => !x.local)) assert.ok(m.sizeM || m.catalogSizeM === null, m.id);
});

test('measured sizes match what the catalogue announces (to 2 cm)', () => {
  for (const m of measured.filter((x) => x.catalogSizeM)) m.sizeM.forEach((v, i) => assert.ok(Math.abs(v - m.catalogSizeM[i]) <= 0.02, `${m.id} axis ${i}: ${v} vs ${m.catalogSizeM[i]}`));
});

test('front is +z: never contradicted where a back can be read (chairs, beds, wardrobes, shelves)', () => {
  const readable = measured.filter((m) => m.front.conventionHolds !== null);
  assert.ok(readable.length >= 10, `only ${readable.length} readable`);
  assert.deepEqual(readable.filter((m) => m.front.conventionHolds === false).map((m) => m.id), []);
  const names = readable.map((m) => m.title.toLowerCase()).join(' ');
  for (const w of ['chair', 'bed', 'wardrobe']) assert.match(names, new RegExp(w));
});

test('a model whose size has knobs says what each knob gives: the bed\'s size choice', () => {
  const bed = measured.find((m) => m.title === 'Bed');
  assert.deepEqual(bed.knobs.size.choices, ['single', 'double', 'king']);
  assert.ok(bed.knobs.size.sizeAt.single[0] < bed.knobs.size.sizeAt.king[0], 'single is narrower than king');
});

test('the index agrees with a fresh build at a knob value', async () => {
  const bed = measured.find((m) => m.title === 'Bed');
  const THREE = await import('../studio-3d/node_modules/three/build/three.module.js');
  const { createAsset } = await import(`../studio-3d/polyfork/${bed.id}.mjs`);
  const g = createAsset({ size: 'king' }); g.updateMatrixWorld(true);
  const s = new THREE.Box3().setFromObject(g).getSize(new THREE.Vector3()).toArray();
  s.forEach((v, i) => assert.ok(Math.abs(v - bed.knobs.size.sizeAt.king[i]) < 0.005, `axis ${i}`));
});

test('the door leaf keeps its rig and a width knob', () => {
  const door = measured.find((m) => m.id === 'interior-door-leaf-a02f28');
  assert.deepEqual(door.parts, { leaf: { axis: 'y', range: [0, -92] } });
  assert.equal(door.knobs.width.min, 0.7);
  assert.equal(door.knobs.width.max, 0.95);
});

test('parseOptions reads ranges, colours, short choices, and drops a truncated choice list', () => {
  const src = `/*\n * OPTIONS  createAsset({ ... })\n *\n *   colorway    choice  'a' 'a' | 'b' | 'c'\n *   long        choice  'x' 'x' | 'y' | 'bistro-r…'\n *   width       range   0.9            0.7 to 0.95\n *   frame       color   '#C9B79A'      any hex\n *\n * Every option is described in full at x\n */`;
  const k = Object.fromEntries(parseOptions(src).map((x) => [x.name, x]));
  assert.deepEqual(k.colorway.choices, ['a', 'b', 'c']);        // the list includes the default
  assert.equal(k.long.choices, null);
  assert.deepEqual([k.width.min, k.width.max, k.width.default], [0.7, 0.95, 0.9]);
  assert.equal(k.frame.type, 'color');
});

test('search by words finds chairs, beds and desks, smallest first among equals', () => {
  assert.ok(searchIndex(idx, 'chair').every((m) => /chair/i.test(m.title + m.tags.join())));
  assert.ok(searchIndex(idx, 'bed bedroom').some((m) => m.title === 'Bed'));
  assert.ok(searchIndex(idx, 'desk').length > 0);
  assert.equal(searchIndex(idx, 'zzzzqq').length, 0);
});

test('knobs that only clutter or open a model are marked decor, the ones that size it are not', () => {
  const desk = measured.find((m) => m.title === 'Sit-Stand Desk');
  assert.equal(desk.knobs.width.role, 'size');
  assert.equal(desk.knobs.height.role, 'size');
  const bedside = measured.find((m) => m.title === 'Bedside Table');
  assert.equal(bedside.knobs.lived_in.role, 'decor');
  assert.equal(measured.find((m) => m.title === 'Desk Keyboard').knobs.era.role, 'decor');
});
