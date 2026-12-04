import assert from 'node:assert/strict';
import test from 'node:test';
import { timeOf, lookOf, practicals, fixturesOf, missingLights, shellOf, aroundOf } from '../studio-3d/film/atmosphere.mjs';
import { categoryOf } from '../studio-3d/dressing/read-scene.mjs';

const ROOM = { room: { w: 4, d: 3.5, h: 2.5 }, objects: [{ name: 'fenêtre', at: [1, -1.73], y: 1, size: [1.2, 1.1, 0.05] }, { name: 'bureau', at: [-1, -1.4], size: [1.4, 0.75, 0.7] }] };

test('the time of day is read in French and English, night first', () => {
  assert.equal(timeOf('nuit, tard'), 'night');
  assert.equal(timeOf('en fin de journée'), 'golden');
  assert.equal(timeOf('soir'), 'dusk');
  assert.equal(timeOf('ciel gris, pluie'), 'overcast');
  assert.equal(timeOf('day'), 'day');
});

test('a room at night: the moon through its window, low ambient, never the HDR as a backdrop', () => {
  const l = lookOf({ id: 'chambre', interior: true, time: 'nuit' }, ROOM);
  assert.equal(l.time, 'night');
  assert.equal(l.preset, 'night');
  assert.ok(l.stage.keyLight.z < -1.73, 'the key is outside, behind the window wall');
  assert.ok(l.stage.lighting.ambient < 0.2);
  assert.equal(l.stage.lighting.hdrBackground, false);
  // the director has the last word
  assert.equal(lookOf({ id: 'chambre', interior: true, time: 'nuit' }, { ...ROOM, look: { preset: 'stage', exposure: 1.4 } }).stage.lighting.exposure, 1.4);
});

test('objects that give light become lights, strongest first, four shadows at most', () => {
  const objs = ['lampadaire', 'lampe de chevet', 'lampe 2', 'lampe 3', 'lampe 4', 'écran PC', 'pied de lampe', 'frigo'].map((name, i) => ({ name, at: [i, 0], size: [0.3, 0.5, 0.3] }));
  const L = practicals(objs);
  assert.equal(L[0].for, 'lampadaire');
  assert.ok(!L.some((l) => /pied|frigo/.test(l.for)), 'a lamp stand or a fridge gives no light');
  assert.ok(L.filter((l) => l.light.shadow).length <= 4);
  const screen = L.find((l) => l.for === 'écran PC');
  assert.ok(screen.at[1] > 0.15, 'a screen lights in front of it, outside its box');
});

test('a light the script names: ceiling neons are added, a lamp is asked of the director', () => {
  const shop = { id: 'magasin', interior: true, light: 'néons blancs' };
  const f = fixturesOf(shop, { room: { w: 10, d: 8, h: 3 }, objects: [] });
  assert.ok(f.length >= 4 && f.every((o) => /^néon \d/.test(o.name) && o.y > 2.8));
  assert.deepEqual(fixturesOf(shop, { room: { w: 10, d: 8, h: 3 }, objects: [{ name: 'néon caisse', at: [0, 0], size: [1, 0.05, 0.1] }] }), []);
  assert.deepEqual(missingLights({ light: 'une lampe de bureau' }, ROOM), ['lampe']);
});

test('nothing opens on the void: a ceiling indoors, an outside behind windows, a horizon and surroundings outdoors', () => {
  const room = shellOf({ id: 'chambre', interior: true }, ROOM);
  assert.equal(room.objects[0].name, 'plafond');
  assert.equal(room.objects[0].y, 2.5);
  assert.ok(room.objects.length > 8, 'a window looks out on something');
  const blind = shellOf({ id: 'cave', interior: true }, { room: { w: 3, d: 3, h: 2.2 }, objects: [] });
  assert.deepEqual(blind.objects.map((o) => o.name), ['plafond']);

  const street = { id: 'rue', interior: false, name: 'rue', set: ['trottoir'] };
  const plan = { ground: { w: 20, d: 14 }, objects: [] };
  const out = shellOf(street, plan);
  assert.equal(out.around, 'ville');
  assert.ok(!out.objects.some((o) => o.name === 'plafond'));
  assert.equal(out.objects.filter((o) => / lointain \d$/.test(o.name)).length, 4);
  // nothing stands on the set itself
  for (const o of out.objects.filter((x) => x.shape !== 'plane')) assert.ok(Math.abs(o.at[0]) > 10 || Math.abs(o.at[1]) > 7, `${o.name} at ${o.at}`);
  assert.deepEqual(shellOf(street, { ...plan, fill: false }).objects, []);
  assert.equal(aroundOf({ id: 'p', name: 'parc municipal' }, {}), 'parc');
  assert.equal(aroundOf(street, { ground: { around: 'forêt' } }), 'foret');
});

test('the dressing reads a ceiling as the room\'s, not as furniture', () => {
  const high = { min: [-2, 2.5, -2], size: [4, 0.08, 4] };
  assert.equal(categoryOf({ name: 'plafond' }, high), 'ceiling');
  assert.equal(categoryOf({ name: 'faux plafond' }, high), 'ceiling');
});
