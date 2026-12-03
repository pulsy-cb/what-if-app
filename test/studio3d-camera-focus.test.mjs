import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { effectiveFocus, isActorAimFocus, withoutActorAimFocus } from '../studio-3d/src/camera-focus.js';
import { auditCoverage, facelessReason } from '../studio-3d/src/shot-coverage.js';

const cut = (focus, extra = {}) => ({
  id: 'C03',
  room: 'salon',
  actors: [{ id: 'invite', pos: [-0.65, 0, 1.49] }, { id: 'mere', pos: [0.6, 0, -0.4] }],
  camera: { cam: 'medium', on: 'invite', side: 'left', ...(focus ? { focus } : {}) },
  ...extra,
});

test('a point focus on the framed actor is an aim, not an insert', () => {
  const c = cut({ type: 'point', point: [-0.65, 1.3, 1.49] });
  assert.equal(isActorAimFocus(c), true);
  assert.equal(effectiveFocus(c), null);
  const n = withoutActorAimFocus(c);
  assert.equal(n.camera.focus, undefined);
  assert.deepEqual(n.camera.aimFocus.point, [-0.65, 1.3, 1.49]);
  assert.equal(n.camera.cam, 'medium');
  assert.equal(c.camera.focus.type, 'point', 'input not mutated');
});

test('real inserts stay inserts', () => {
  const inserts = [
    cut({ type: 'point', point: [-0.65, 1.1, 1.49], offset: [0.2, 0.3, 0.5] }), // explicit offset: deliberate
    cut({ type: 'point', point: [0.6, 1.2, -0.4] }), // on another actor / object spot
    cut({ type: 'point', point: [1.4, 0.8, 1.49] }), // away from the actor
    cut({ type: 'prop', id: 'telephone' }),
    cut({ type: 'handover' }),
    { ...cut({ type: 'point', point: [-0.65, 1.3, 1.49] }), camera: { cam: 'close', focus: { type: 'point', point: [-0.65, 1.3, 1.49] } } }, // no camera.on
  ];
  for (const c of inserts) {
    assert.equal(isActorAimFocus(c), false, JSON.stringify(c.camera));
    assert.equal(withoutActorAimFocus(c), c);
    assert.ok(effectiveFocus(c));
  }
  const plain = cut(null);
  assert.equal(withoutActorAimFocus(plain), plain);
});

test('coverage audit reads an actor aim as a face shot, not a faceless insert', () => {
  const closeAim = { ...cut({ type: 'point', point: [-0.65, 1.5, 1.49] }), camera: { cam: 'close', on: 'invite', focus: { type: 'point', point: [-0.65, 1.5, 1.49] } } };
  assert.equal(facelessReason(closeAim), 'insert', 'raw cut still looks like an insert');
  const cuts = ['C01', 'C02', 'C03', 'C04', 'C05', 'C06'].map((id, i) => ({ ...closeAim, id, camera: { ...closeAim.camera, side: i % 2 ? 'left' : 'right', angle: ['level', 'high', 'low'][i % 3] } }));
  const codes = auditCoverage(cuts).map((x) => x.code);
  assert.ok(!codes.includes('FACELESS_RUN'), codes.join(','));
  assert.ok(!codes.includes('NO_FACE_CLOSEUP'), codes.join(','));
});

test('wiring: runtime normalises cuts at load and warns; agents are told focus = insert', () => {
  const runtime = fs.readFileSync(new URL('../studio-3d/src/episode-runtime.js', import.meta.url), 'utf8');
  assert.match(runtime, /EPISODE\.cuts = \(EPISODE\.cuts \|\| \[\]\)\.map\(withoutActorAimFocus\)/);
  assert.match(runtime, /code: 'FOCUS_POINT_ON_ACTOR'/);
  assert.match(fs.readFileSync(new URL('../studio-3d/src/qa-hints.js', import.meta.url), 'utf8'), /case 'FOCUS_POINT_ON_ACTOR'/);
  assert.match(fs.readFileSync(new URL('../src/orchestrator/studio3d-crew.ts', import.meta.url), 'utf8'), /focus = INSERT objet uniquement/);
});
