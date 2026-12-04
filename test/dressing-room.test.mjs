import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../studio-3d/node_modules/three/build/three.module.js';
import { dressRoomFromProject, DEFAULT_STYLE } from '../studio-3d/dressing/room.mjs';

const dressed = dressRoomFromProject(new URL('./fixtures/cozyclay-ado.cclayproject', import.meta.url).pathname);
const [door] = dressed.openings;

test('floor and walls keep CozyClay\'s exact boxes and get materials and baseboards on the inner face', () => {
  assert.equal(dressed.floor[0].material.kind, 'parquet');
  assert.equal(dressed.floor[0].box.max[1], 0, 'the walking level is y = 0: the slab sits below it');
  assert.equal(dressed.walls.length, 4);
  const left = dressed.walls.find((w) => w.id === 'mur_gauche');
  assert.deepEqual(left.innerDir, [1, 0]);
  assert.equal(left.baseboard.faceCoord, -2);                                  // inner face of a 0.1 m wall centred at -2.05
  const back = dressed.walls.find((w) => w.id === 'mur_fond');
  assert.deepEqual(back.innerDir, [0, -1]);
  assert.equal(back.baseboard.faceCoord, 1.75);
  assert.equal(dressed.lintels[0].id, 'linteau');
});

test('the opening gets a real door sized to it, turned to open into the room', () => {
  assert.equal(door.asset.id, 'interior-door-leaf-a02f28');
  assert.equal(door.asset.params.width, 0.9);
  assert.deepEqual(door.pos, [2.05, 0, -0.275]);
  assert.equal(door.yawDeg, 270);
  assert.equal(door.swing, 'inward');
  assert.equal(door.hingeSide, '-z');
  assert.deepEqual(door.hingePivot, [2.05, 1.05, -0.725]);
  assert.equal(door.hinge.openDeg, -92);
  assert.equal(door.hinge.atSec, 1.5);
});

test('the take\'s outward door is flipped inward and says so', () => {
  const codes = dressed.warnings.map((w) => w.code).sort();
  assert.deepEqual(codes, ['DOOR_ANGLE_CLAMPED', 'DOOR_FLIPPED_INWARD']);
});

test('with the real Polyfork model: hinge lands on the pivot, closed leaf fills the opening, open leaf stays in the room', async () => {
  const { createAsset } = await import('../studio-3d/polyfork/interior-door-leaf-a02f28.mjs');
  const g = createAsset(door.asset.params);
  g.position.set(...door.pos); g.rotation.y = (door.yawDeg * Math.PI) / 180;
  const leaf = g.getObjectByName(door.hinge.part);
  g.updateMatrixWorld(true);
  const pivot = leaf.getWorldPosition(new THREE.Vector3());
  assert.ok(Math.abs(pivot.x - door.hingePivot[0]) < 0.01 && Math.abs(pivot.z - door.hingePivot[2]) < 0.01, `pivot ${pivot.toArray()}`);
  const closed = new THREE.Box3().setFromObject(leaf);
  assert.ok(Math.abs(closed.min.z - (door.pos[2] - 0.45)) < 0.02 && Math.abs(closed.max.z - (door.pos[2] + 0.45)) < 0.02, 'closed: spans the opening');
  leaf.rotation[door.hinge.axis] = (door.hinge.openDeg * Math.PI) / 180; g.updateMatrixWorld(true);
  const open = new THREE.Box3().setFromObject(leaf);
  assert.ok(open.max.x <= door.pos[0] + 0.08, `open leaf must not cross to the outside, max x ${open.max.x}`);
  assert.ok(open.min.x < door.pos[0] - 0.6, 'and it swings well into the room');
});

test('a door wider than the model allows is clamped and flagged', async () => {
  const { dressRoom } = await import('../studio-3d/dressing/room.mjs');
  const { readCozyClayScene } = await import('../studio-3d/dressing/read-scene.mjs');
  const { orientSheet } = await import('../studio-3d/dressing/orient.mjs');
  const sheet = orientSheet(readCozyClayScene(new URL('./fixtures/cozyclay-ado.cclayproject', import.meta.url).pathname));
  sheet.room.openings[0].width = 1.2;
  const d = dressRoom(sheet);
  assert.equal(d.openings[0].asset.params.width, 0.95);
  assert.ok(d.warnings.some((w) => w.code === 'DOOR_WIDTH_CLAMPED'));
  assert.ok(DEFAULT_STYLE.door.asset);
});
