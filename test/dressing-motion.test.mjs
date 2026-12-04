// Phase B: routes and take tracks. The route sampling is our own; CozyClay's objectTransformAt is used here only as the
// oracle it is (the same answer from the same save), when a CozyClay checkout is present.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { routeAt, sceneMotions, groupMotion } from '../studio-3d/dressing/motion.mjs';

const CC = process.env.COZYCLAY_DIR || '/home/azy/Musique/2d/CozyClay';
const oracle = existsSync(`${CC}/src/object-path.js`) ? await import(`${CC}/src/object-path.js`) : null;

const env = (shape) => Array.from({ length: 24 }, (_, i) => shape(i / 23));
const ROUTES = {
  straight: { points: [{ x: 1.5, y: 0.1, z: -10 }, { x: 1.5, y: 0.1, z: 240 }], speed: 20, faceTravel: true },
  corner: { points: [{ x: 0, y: 0, z: 0 }, { x: 4, y: 0, z: 0 }, { x: 4, y: 0.5, z: 5 }, { x: -2, y: 0, z: 7 }], speed: 1.5 },
  fill: { points: [{ x: 0, y: 0, z: 0 }, { x: 3, y: 0, z: 3 }, { x: 6, y: 0, z: 0 }], speed: 0 },
  loop: { points: [{ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, { x: 2, y: 0, z: 2 }, { x: 0, y: 0, z: 2 }, { x: 0, y: 0, z: 0.1 }], speed: 2, loop: true },
  extend: { points: [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 1 }], speed: 1, extend: true },
  fixed: { points: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 5 }, { x: 3, y: 0, z: 6 }], speed: 1, faceTravel: false },
  timed: { points: [{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }], speed: 1, timing: { cuts: [{ t: 0.4, d: 0.2 }], envelopes: [env((x) => 0.2 + x), env((x) => 1 + Math.sin(x * 3))] } },
  leaning: { points: [{ x: 0, y: 0, z: 0 }, { x: 5, y: 0, z: 5 }, { x: 10, y: 0, z: 0 }], speed: 1, marks: [0.2, { t: 0.5, bank: 30, pitch: -10 }, { t: 0.52, bank: 5 }, { t: 0.8, bank: -15, pitch: 20 }] },
};

test('routes land where CozyClay puts them, frame by frame (x, y, z, heading, bank, pitch)', { skip: !oracle && 'no CozyClay checkout' }, () => {
  const timeline = { frameCount: 480, fps: 24 };
  for (const [name, path] of Object.entries(ROUTES)) for (let f = 0; f < 480; f += 7) {
    const ours = routeAt(path, f, timeline), theirs = oracle.objectTransformAt({ path }, f, timeline);
    for (const k of ['x', 'y', 'z', 'bank', 'pitch']) assert.ok(Math.abs(ours[k] - theirs[k]) < 1e-6, `${name} f${f} ${k}: ${ours[k]} vs ${theirs[k]}`);
    if (theirs.rot === null) assert.equal(ours.rot, null, `${name} f${f} rot`);
    else assert.ok(Math.abs(((ours.rot - theirs.rot + 540) % 360) - 180) < 1e-6, `${name} f${f} rot: ${ours.rot} vs ${theirs.rot}`);
  }
});

const b64 = (arr) => Buffer.from(new Float32Array(arr).buffer).toString('base64');
const scene = () => {
  const F = 10, pos = [], quat = [];
  for (let f = 0; f < F; f++) { pos.push(-1 + f * 0.1, 0.5 + f * 0.05, 2); const a = (f * 9 * Math.PI) / 180; quat.push(0, Math.sin(a / 2), 0, Math.cos(a / 2)); }
  return {
    shotDocument: { frameCount: F },
    objects: [
      { id: 'car', name: 'voiture', x: 0, y: 0.1, z: 0, rot: 0, path: { points: [{ x: 0, y: 0.1, z: 0 }, { x: 0, y: 0.1, z: 9 }], speed: 24 } },
      { id: 'wheel', name: 'roue', x: 0.8, y: 0.3, z: 1, parent: 'car' },
      { id: 'ticket', name: 'billet', x: -1, y: 0.5, z: 2 },
      { id: 'desk', name: 'bureau', x: 3, y: 0, z: 3 },
    ],
    stage: { characters: [{ id: 'c', motionTake: { spec: { raw: { frames: F, objects: { ticket: { pos: b64(pos), quat: b64(quat) } } } } } }] },
  };
};

test('a route moves its object, a child rides along rigidly, a held prop follows its track, the rest stays', () => {
  const m = sceneMotions(scene());
  assert.deepEqual(m.moving.sort(), ['car', 'ticket', 'wheel']);
  assert.equal(m.how('wheel'), 'carried');
  assert.equal(m.how('ticket'), 'track');
  const car = groupMotion({ members: ['car', 'wheel'], main: 'car' }, m);
  assert.equal(car.driver, 'car');
  assert.ok(Math.abs(car.pos[3 * 5 + 2] - 5) < 1e-3, 'one metre per frame at 24 m/s');
  assert.equal(car.pos[0], 0); assert.equal(car.quat[3], 1, 'frame 0 is the authored pose');
  assert.equal(groupMotion({ members: ['desk'], main: 'desk' }, m), null);
});

// v rotated by the unit quaternion q, then moved by p: what D(f) does to a point
const apply = ([px, py, pz], [x, y, z, w], [vx, vy, vz]) => {
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  return [vx + w * tx + (y * tz - z * ty) + px, vy + w * ty + (z * tx - x * tz) + py, vz + w * tz + (x * ty - y * tx) + pz];
};

test('the delta carries the CozyClay object onto its track, turning about the object (so a placed model keeps its offset)', () => {
  const m = sceneMotions(scene()), t = groupMotion({ members: ['ticket'], main: 'ticket' }, m), f = 9;
  const at = apply(t.pos.slice(f * 3, f * 3 + 3), t.quat.slice(f * 4, f * 4 + 4), [-1, 0.5, 2]);   // the object's authored origin
  assert.ok(Math.hypot(at[0] + 0.1, at[1] - 0.95, at[2] - 2) < 1e-3, at.join());
  const side = apply(t.pos.slice(f * 3, f * 3 + 3), t.quat.slice(f * 4, f * 4 + 4), [-1, 0.5, 3]);  // 1 m in front of it turns with it (81°)
  assert.ok(Math.abs(Math.hypot(side[0] - at[0], side[2] - at[2]) - 1) < 1e-3 && side[0] - at[0] > 0.98, side.join());
});

test('who holds what, when: hold … release, a hand-over cuts the first hold, the last hold runs to the end', async () => {
  const { holdsOf } = await import('../studio-3d/dressing/motion.mjs');
  const spec = {
    a: [[10, 'hold', { prop: 'billet', hand: 'R', at: [0, -0.02, 0] }], [40, 'release', { prop: 'billet' }], [50, 'carry', { prop: 'sac', hand: 'L' }], [70, 'place', { prop: 'sac' }]],
    b: [[60, 'hold', { prop: 'billet', hand: 'L' }]],
  };
  const lowvis = (as) => ({ as, ties: { billet: 'cube-4', sac: 'cube-9' }, spec });
  const doc = { shotDocument: { frameCount: 100 }, stage: { characters: [{ id: 'A', motionTake: { spec: { lowvis: lowvis('a') } } }, { id: 'B', motionTake: { spec: { lowvis: lowvis('b') } } }] } };
  const h = holdsOf(doc, new Map());
  assert.deepEqual(h['cube-4'].map(({ who, side, from, to }) => [who, side, from, to]), [['A', 'right', 10, 40], ['B', 'left', 60, 99]]);
  assert.deepEqual(h['cube-4'][0].at, [0, -0.02, 0]);
  assert.deepEqual(h['cube-9'].map(({ who, from, to }) => [who, from, to]), [['A', 50, 70]], 'the spec is shared by both takes: each event counts once');
});

test('a vehicle built under an empty rides its chassis route, and every part follows (CozyClay carry, frame by frame)', { skip: !oracle && 'no CozyClay checkout' }, async () => {
  const fs = await import('node:fs');
  const file = `${CC}/test/fixtures/vintage-car-scene.json`;
  if (!fs.existsSync(file)) return;
  const travel = await import(`${CC}/src/object-travel.js`);
  const scene = JSON.parse(fs.readFileSync(file, 'utf8')).scenes[0], objects = scene.objects;
  const F = scene.shotDocument?.frameCount ?? 240, timeline = { frameCount: F, fps: 24 };
  const m = sceneMotions(scene, { frameCount: F, fps: 24 });
  const car = objects.find((o) => o.renderer === 'empty' && /car/i.test(o.name));
  assert.equal(m.how(car.id), 'path', 'the empty rides its routed descendant');
  const parts = objects.filter((o) => o.parent === car.id || objects.find((p) => p.id === o.parent)?.parent === car.id).slice(0, 12);
  let n = 0;
  for (const id of [car.id, ...parts.map((p) => p.id)]) for (let f = 0; f < F; f += 17) {
    const theirs = travel.sceneObjectCarryMatrixAt(objects, id, f, timeline), ours = m.delta(id, f);
    if (!theirs) { assert.equal(ours, null, `${id} f${f}`); continue; }
    theirs.elements.forEach((v, i) => assert.ok(Math.abs(ours.elements[i] - v) < 1e-6, `${id} f${f} [${i}] ${ours.elements[i]} vs ${v}`)); n++;
  }
  assert.ok(n > 50, `${n} carries compared`);
});
