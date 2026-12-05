import assert from 'node:assert/strict';
import test from 'node:test';
import { sizeOf, viewOf, angleOf, moveOf, follows, aimOf, cameraAt, candidatesOf, shotCams, subjectChoices, scoreOf, checkCadrage, report } from '../studio-3d/film/camera.mjs';

const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('the script\'s words become sizes, sides and pitches, in French or English', () => {
  assert.equal(sizeOf('insert').kind, 'insert');
  assert.equal(sizeOf('gros plan').kind, 'close');
  assert.equal(sizeOf('plan large').kind, 'wide');
  assert.equal(sizeOf('establishing').kind, 'wide');
  assert.equal(sizeOf('??').kind, 'medium');
  assert.deepEqual(viewOf('front'), { azDeg: 0, over: false });
  assert.equal(viewOf('3/4 right').azDeg, -38);
  assert.equal(viewOf('profil gauche').azDeg, 88);
  assert.equal(viewOf('over-shoulder').over, true);
  assert.equal(viewOf('dos').azDeg, 180);
  assert.ok(angleOf('plongée') > 0 && angleOf('low') < 0 && angleOf('overhead') > angleOf('high'));
});

test('moves play over the shot: a push comes nearer, a pull goes back, a still stays', () => {
  const push = moveOf('push'), pull = moveOf('dolly out'), still = moveOf('static');
  assert.ok(push(1).dist < push(0).dist);
  assert.ok(pull(1).dist > pull(0).dist);
  assert.deepEqual(still(0.5), { dist: 1, az: 0, fov: 1, up: 0, roll: 0 });
  assert.ok(moveOf('snap')(0).fov > moveOf('snap')(1).fov);
  const hh = moveOf('handheld', 3);
  assert.notEqual(hh(0.2).az, hh(0.6).az);
  assert.ok(follows('track') && follows('steadicam') && !follows('push'));
});

test('a camera looks at its aim from the asked side, at the distance that holds the asked height', () => {
  const at = [0, 1.5, 0];
  const c = cameraAt(at, { facingDeg: 0, azDeg: 0, pitchDeg: 0, heightM: 1, fovDeg: 40 });
  const d = 0.5 / Math.tan(20 * Math.PI / 180);
  near(c[0], 0); near(c[1], 1.5); near(c[2], d);       // in front (+z), level
  near(c[3], 0);                                       // yaw 0 looks down -z, toward the aim
  const side = cameraAt(at, { facingDeg: 0, azDeg: 90, pitchDeg: 0, heightM: 1, fovDeg: 40 });
  near(side[0], d); near(side[2], 0); near(side[3], Math.PI / 2);
  const high = cameraAt(at, { pitchDeg: 30, heightM: 1, fovDeg: 40 });
  assert.ok(high[1] > 1.5 && high[4] < 0);             // above, looking down
});

test('aims: a close shot sits on the face, a wide one takes in every body', () => {
  const a = { kind: 'character', head: [0, 1.6, 0], chest: [0, 1.3, 0], hips: [0, 1, 0], feet: [0, 0, 0], yawDeg: 30, box: [[-0.3, 0, -0.2], [0.3, 1.7, 0.2]] };
  const b = { ...a, head: [2, 1.6, 0], chest: [2, 1.3, 0], hips: [2, 1, 0], feet: [2, 0, 0], box: [[1.7, 0, -0.2], [2.3, 1.7, 0.2]] };
  const close = aimOf({ a }, 'close');
  near(close.at[1], 1.54); assert.equal(close.facing, 30);
  const wide = aimOf({ a, b }, 'wide');
  near(wide.at[0], 1); assert.ok(wide.heightM > 2.5);
  const prop = aimOf({ p: { kind: 'prop', center: [1, 0.8, 1], box: [[0.9, 0.7, 0.9], [1.1, 0.9, 1.1]] } }, 'insert');
  assert.deepEqual(prop.at, [1, 0.8, 1]); assert.equal(prop.facing, null);
  assert.equal(aimOf({ x: null }, 'medium'), null);
});

test('candidates: the asked framing first, then other sides, nearer on a wider lens for small rooms', () => {
  const base = { facingDeg: 0, azDeg: 0, pitchDeg: 2, heightM: 1, fovDeg: 38, distK: 1 };
  const c = candidatesOf(base);
  assert.equal(c[0].azDeg, 0); assert.equal(c[0].distK, 1); assert.equal(c[0].cost, 0);
  const wide = c.filter((x) => x.wideK === 0.5);
  assert.ok(wide.length >= 7 && wide.every((x) => x.fovDeg > 38 && x.fovDeg <= 84));
  // the wider lens nearer holds the same height: its camera stands at wideK of the distance
  const d0 = cameraAt([0, 0, 0], { heightM: 1, fovDeg: 38 })[2], d1 = cameraAt([0, 0, 0], { heightM: 1, fovDeg: c.find((x) => x.wideK === 0.7).fovDeg })[2];
  near(d1 / d0, 0.7, 0.02);
});

test('a still camera keeps its feet and turns its head after the subject; a following one walks with it', () => {
  const aims = Array.from({ length: 20 }, (_, i) => ({ at: [i * 0.1, 1.5, 0], heightM: 1, facing: 0 }));
  const cand = { facingDeg: 0, azDeg: 0, pitchDeg: 0, heightM: 1, fovDeg: 40, distK: 1 };
  const still = shotCams(cand, aims, moveOf('static'), false), track = shotCams(cand, aims, moveOf('track'), true);
  assert.equal(still[0][0], still[19][0]);
  assert.notEqual(still[0][3], still[19][3]);           // it pans
  assert.ok(track[19][0] > track[0][0] + 0.8);         // it travels
});

test('who a shot is about: an insert tries its props, then what its kind names, then the hands that hold it', () => {
  const castIds = { mathis: 'c-1', pere: 'c-2' };
  const ins = subjectChoices({ size: 'insert', insert: { kind: 'phone' }, props: ['téléphone'], cast: [{ id: 'mathis', does: 'tient son téléphone' }] }, {}, castIds);
  assert.deepEqual(ins[0], ['téléphone']);
  assert.ok(ins.some((l) => l[0] === 'portable'));
  assert.ok(ins.findIndex((l) => l[0] === 'c-1#hands') < ins.findIndex((l) => l[0] === 'c-2#hands'));
  const med = subjectChoices({ size: 'medium', subject: 'pere' }, {}, castIds);
  assert.deepEqual(med[0], ['c-2']);
  assert.deepEqual(subjectChoices({ size: 'medium' }, { subject: 'mathis' }, castIds)[0], ['c-1']);
  assert.deepEqual(subjectChoices({}, {}, castIds), [['c-1']]);
});

test('scores: never from inside a thing, seen beats framed, a lens against a sleeve loses', () => {
  assert.equal(scoreOf([{ inside: true, visible: 1, inFrame: 1 }]).score, -10);
  const seen = scoreOf([{ visible: 0.9, inFrame: 1, nearest: null }]), hidden = scoreOf([{ visible: 0.1, inFrame: 1, nearest: 1, hiddenBy: 'étagère' }]);
  assert.ok(seen.score > hidden.score);
  assert.equal(hidden.hiddenBy, 'étagère');
  const sleeve = scoreOf([{ visible: 0.9, inFrame: 1, nearest: 0.1 }]);
  assert.ok(sleeve.score < seen.score - 1);
  assert.equal(scoreOf([{ visible: 0.5, inFrame: 1 }, { visible: 0.2, inFrame: 1 }]).visible, 0.2);   // the worst frame counts
});

test('cadrage.json is refused with the shot or the key that is wrong', () => {
  const { errors } = checkCadrage({ shots: { S1: { size: 'close', zoom: 2 }, S99: { keep: true } } }, ['S1', 'S2']);
  assert.ok(errors.some((e) => e.includes('S1.zoom')));
  assert.ok(errors.some((e) => e.includes('S99')));
  assert.deepEqual(checkCadrage({ shots: { S2: { view: 'profile', why: 'il parle à son père' } } }, ['S1', 'S2']).errors, []);
});

test('the report says what each shot became and what still hides', () => {
  const text = report({ ok: true, shots: { S1: { place: 'chambre', subject: ['c-1'], size: 'close', view: 'front', angle: 'eye', move: 'push', from: 'studio', visible: 0.8, inFrame: 1, nearest: null, azOffsetDeg: 18, distK: 1 } }, warnings: ['S4: the subject stays hidden'], images: [] });
  assert.match(text, /S1 \(chambre\): close front eye, push/);
  assert.match(text, /S4: the subject stays hidden/);
});
