// Phase E: any CozyClay file reads — a scene list or a project, every primitive drawn where CozyClay draws it, a thing
// built under an empty is one piece, a set with no floor or walls still has an extent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readCozyClayScene, scenesOf } from '../studio-3d/dressing/read-scene.mjs';

const obj = (id, renderer, extra = {}) => ({ id, name: id, renderer, x: 0, y: 0, z: 0, rot: 0, scaleX: 1, scaleY: 1, scaleZ: 1, ...extra });

test('both file shapes give their scenes, and the scene index picks one', () => {
  const a = { name: 'a', objects: [obj('lampadaire', 'cylinder', { scaleY: 3 })] }, b = { name: 'b', objects: [obj('banc', 'cube', { scaleX: 1.5 })] };
  assert.equal(scenesOf({ scenes: [a, b] }).length, 2);
  assert.equal(scenesOf({ scenes: { scenes: [a] } }).length, 1);
  assert.equal(readCozyClayScene({ scenes: [a, b] }, { sceneIndex: 1 }).source.scene, 'b');
});

test('each primitive has its base on the floor and its size from the scale; a tilted one has its turned box', () => {
  const s = readCozyClayScene({ scenes: [{ name: 's', objects: [
    obj('boule', 'sphere', { x: 2, scaleX: 0.5, scaleY: 0.5, scaleZ: 0.5 }), obj('pilier', 'cylinder', { scaleY: 3 }), obj('gelule', 'capsule', { z: 3 }),
    obj('panneau', 'plane', { x: -3, rotX: 90, y: 1 }), obj('rien', 'empty'),
  ] }] });
  const box = (id) => s.groups.find((g) => g.id === id).box;
  assert.deepEqual(box('boule').min, [1.75, 0, -0.25]); assert.deepEqual(box('boule').max, [2.25, 0.5, 0.25]);
  assert.deepEqual(box('pilier').size, [1, 3, 1]);
  assert.deepEqual(box('gelule').size, [0.7, 1.4, 0.7]);
  const p = box('panneau'); assert.ok(Math.abs(p.size[1] - 2) < 1e-3 && p.size[2] < 0.02, `a plane stood up is 2 m tall and thin: ${p.size}`);
  assert.ok(!s.groups.some((g) => g.id === 'rien'), 'an empty draws nothing');
  assert.ok(!s.room.bounds.empty, 'no floor or walls: the extent is what is in the set');
});

test('the parts under one empty are one piece named after it; a part of it is never the set floor; ids stay unique', () => {
  const objects = [obj('car', 'empty', { name: 'Old Car' }), obj('chassis', 'cube', { parent: 'car', scaleX: 4, scaleY: 0.1, scaleZ: 2 }), obj('roue', 'cylinder', { parent: 'chassis', rotZ: 90 }),
    obj('car2', 'empty', { name: 'Old Car' }), obj('c2', 'cube', { parent: 'car2', x: 10 }), obj('ground', 'plane', { scaleX: 50, scaleZ: 50 }), obj('arbre', 'cone', { parent: 'ground', x: 5 })];
  const s = readCozyClayScene({ scenes: [{ name: 's', objects }] });
  const car = s.groups.find((g) => g.members.includes('chassis'));
  assert.equal(car.id, 'old_car'); assert.deepEqual(car.members.sort(), ['chassis', 'roue']);
  assert.equal(s.groups.find((g) => g.members.includes('c2')).id, 'old_car_2');
  assert.ok(s.room.floor.some((f) => f.id === 'ground'), 'a big ground plane is the floor');
  assert.ok(!s.groups.find((g) => g.members.includes('arbre')).members.includes('ground'), 'a plain parent does not group');
});

test('a screen glows and its frame does not; a ground the name leaves open takes its kind from its CozyClay colour, which wins when it disagrees', async () => {
  const { materialFor } = await import('../studio-3d/dressing/materials.mjs');
  assert.equal(materialFor('Ecran dalle', { fallbackColor: '#58b0ff' }).kind, 'screen');
  assert.equal(materialFor('Ecran cadre', { fallbackColor: '#16161a' }).kind, 'plain');
  assert.equal(materialFor('Terrain continu', { fallbackColor: '#87977a', floor: true }).kind, 'grass');
  assert.equal(materialFor('Sol', { fallbackColor: '#596066', floor: true }).color, '#596066', 'a floor painted dark grey stays dark grey');
  assert.equal(materialFor('Trottoir', { fallbackColor: '#c4c0b7' }).color, '#a9a49b', 'a colour that agrees leaves the material its own');
});

test('a pose set by hand in CozyClay (ikEdits) plays as a take: keys held, slerped between, hips where the key puts them', { skip: !(await import('node:fs')).existsSync(`${process.env.COZYCLAY_DIR || '/home/azy/Musique/2d/CozyClay'}/src/motion3/rigs/x-bot-tpose.json`) && 'no CozyClay checkout' }, async () => {
  const { ikEditsTake, retargetTake } = await import('../studio-3d/dressing/retarget.mjs');
  const q = (deg) => ({ x: Math.sin((deg * Math.PI) / 360), y: 0, z: 0, w: Math.cos((deg * Math.PI) / 360) });
  const edits = { keys: [{ frame: 10, tracks: { hips: { q: [q(0)], p: { x: 0, y: 56, z: 0 } }, head: { q: [q(0)] } } }, { frame: 30, tracks: { head: { q: [q(40)] } } }] };
  const { take } = ikEditsTake(edits, { frames: 40, at: [1, 0.5, 2], figureBody: 1 });
  const t = retargetTake(take, { charScale: 1 });
  assert.ok(Math.abs(t.hipsY[0] - (0.5 + 0.56)) < 1e-3 && Math.abs(t.hipsY[39] - 1.06) < 1e-3, `seated hips ${t.hipsY[0]}`);
  assert.ok(Math.abs(t.root[5][0] - 1) < 1e-3 && Math.abs(t.root[5][1] - 2) < 1e-3, 'placed where the character stands');
  const turn = (f) => 2 * Math.acos(Math.min(1, Math.abs(t.bones.head[f][3]))) * 180 / Math.PI;
  assert.ok(turn(5) < 1 && Math.abs(turn(20) - 20) < 2 && Math.abs(turn(39) - 40) < 2, `head ${turn(5)} ${turn(20)} ${turn(39)}`);
});
