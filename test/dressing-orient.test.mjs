import test from 'node:test';
import assert from 'node:assert/strict';
import { readCozyClayScene } from '../studio-3d/dressing/read-scene.mjs';
import { orientSheet } from '../studio-3d/dressing/orient.mjs';

const sheet = orientSheet(readCozyClayScene(new URL('./fixtures/cozyclay-ado.cclayproject', import.meta.url).pathname));
const g = (id) => sheet.orientation.groups.find((x) => x.id === id);

test('a chair faces away from its back slab, toward the desk, and its user agrees', () => {
  assert.deepEqual(g('chaise').front, [0, 1]);
  assert.equal(g('chaise').yawDeg, 0);
  assert.ok(g('chaise').confidence >= 0.95);
});

test('a desk has its back to the wall behind it', () => {
  assert.deepEqual(g('bureau').front, [0, -1]);
  assert.ok(g('bureau').confidence >= 0.8);
});

test('a bed has its head to the nearest wall along its long axis and its foot is the front', () => {
  assert.deepEqual(g('lit').front, [0, -1]);
  assert.match(g('lit').evidence.join(), /bed head toward mur_fond/);
});

test('a screen and a keyboard face the character who looks at / types on them', () => {
  assert.deepEqual(g('ecran').front, [0, -1]);
  assert.deepEqual(g('clavier').front, [0, -1]);
});

test('a squarish piece in a corner is flagged uncertain, with the other reading listed', () => {
  const c = g('commode');
  assert.ok(c.confidence < 0.6);
  assert.equal(c.alternatives.length, 1);
  assert.notEqual(c.yawDeg, c.alternatives[0].yawDeg);
  assert.ok(sheet.orientation.warnings.some((w) => w.code === 'FRONT_UNCERTAIN' && w.group === 'commode'));
});

test('the door faces into the room and the take is flagged for opening it outward', () => {
  assert.deepEqual(sheet.orientation.openings[0].front, [-1, 0]);
  const w = sheet.orientation.warnings.find((x) => x.code === 'DOOR_OPENS_OUTWARD');
  assert.ok(w);
  assert.equal(w.opening, 'porte');
});

test('the input sheet is not mutated', () => {
  const plain = readCozyClayScene(new URL('./fixtures/cozyclay-ado.cclayproject', import.meta.url).pathname);
  orientSheet(plain);
  assert.equal(plain.orientation, undefined);
});
