import test from 'node:test';
import assert from 'node:assert/strict';
import { readCozyClayScene } from '../studio-3d/dressing/read-scene.mjs';

const sheet = readCozyClayScene(new URL('./fixtures/cozyclay-ado.cclayproject', import.meta.url).pathname);
const group = (id) => sheet.groups.find((g) => g.id === id);

test('the room is read from its wall and floor boxes', () => {
  assert.deepEqual(sheet.room.walls.map((w) => w.id).sort(), ['mur_droit_arrière', 'mur_droit_avant', 'mur_fond', 'mur_gauche']);
  assert.equal(sheet.room.floor.length, 1);
  assert.deepEqual(sheet.room.bounds.size.map((v) => Math.round(v * 10) / 10), [4.2, 2.5, 3.6]);
});

test('the boxes are the drawn geometry, not the stored footprint (a keyboard is a scaled 1x1 cube)', () => {
  const kb = sheet.objects.find((o) => o.name === 'clavier');
  assert.deepEqual(kb.box.size, [0.42, 0.025, 0.15]);
  assert.equal(kb.box.min[1], 0.74);
});

test('parts form one piece of furniture: chair = seat + back + foot, bed = frame + mattress, screen = screen + stand', () => {
  assert.deepEqual(group('chaise').memberNames.sort(), ['chaise_assise', 'chaise_dossier', 'chaise_pied']);
  assert.deepEqual(group('lit').memberNames.sort(), ['lit', 'matelas']);
  assert.deepEqual(group('ecran').memberNames.sort(), ['pied_écran', 'écran']);
  assert.equal(group('chaise').box.size[1], 1.13);
  assert.equal(sheet.groups.length, 6);
});

test('categories: lights are lights, openings are not walls, the desk is furniture', () => {
  const cat = (n) => sheet.objects.find((o) => o.name === n)?.category;
  assert.equal(cat('Lumière douce de plafond'), 'light');
  assert.equal(cat('bureau'), 'furniture');
  assert.equal(cat('clavier'), 'small');
  assert.equal(sheet.objects.some((o) => o.name === 'porte'), false, 'the door is an opening of the room');
});

test('the door is an opening with its lintel, the walls it cuts and the hinge the take turns', () => {
  const [door] = sheet.room.openings;
  assert.equal(door.id, 'porte');
  assert.equal(door.wallAxis, 'z');
  assert.equal(door.width, 0.9);
  assert.equal(door.height, 2.1);
  assert.equal(door.lintel, 'linteau');
  assert.deepEqual(door.walls.sort(), ['mur_droit_arrière', 'mur_droit_avant']);
  assert.deepEqual({ ...door.hinge, swing: undefined }, { pivot: [2.05, 1.05, 0.175], axis: [0, 1, 0], deg: -95, atSec: 1.5, swing: undefined });
  assert.deepEqual(door.interiorDir, [-1, 0]);
  assert.equal(door.hinge.swing.side, 'outside', 'the take opens the door away from the room');
});

test('the recipe contacts carry the heights the motion relies on', () => {
  assert.equal(sheet.contacts.sit[0].seatTopY, 0.49);
  const hands = sheet.contacts.hands.map((h) => `${h.side}:${h.prop}:${h.surfaceTopY}`).sort();
  assert.deepEqual(hands, ['L:clavier:0.765', 'R:clavier:0.765']);
  assert.equal(sheet.contacts.walks.length, 2);
});

test('a project without that scene is refused', () => {
  assert.throws(() => readCozyClayScene({ scenes: { scenes: [] } }), /no scene #0/);
});
