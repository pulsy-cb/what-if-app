import test from 'node:test';
import assert from 'node:assert/strict';
import { titleHits, sizeInReach, findMore } from '../studio-3d/dressing/find.mjs';
import { alternativesFor } from '../studio-3d/dressing/place.mjs';
import { loadIndex } from '../studio-3d/dressing/polyfork-index.mjs';

const box = { size: [0.6, 0.9, 0.55] };

test('a title must say what the scene calls the piece (no treasure chest for a commode)', () => {
  const alts = alternativesFor('commode');
  assert.equal(titleHits('Chest of Drawers', alts), true);
  assert.equal(titleHits('Bedside Locker', alts), true);
  assert.equal(titleHits('Treasure Chest', alts), false);
});

test('the catalogue size pre-filter keeps what knobs could absorb and drops what cannot fit', () => {
  assert.equal(sizeInReach({ x: 0.46, y: 0.85, z: 0.5 }, box), true);
  assert.equal(sizeInReach({ x: 1.5, y: 0.85, z: 0.5 }, box), false, 'a sideboard is 2.5 times too wide');
  assert.equal(sizeInReach(null, box), true, 'unknown size is measured after download, not guessed');
});

test('findMore downloads only what passed the filters, and nothing when nothing did', async () => {
  const idx = loadIndex({ extra: false });
  let ensured = null;
  const search = async () => ({ assets: [
    { id: 'treasure-chest-x', title: 'Treasure Chest', size_m: { x: 0.6, y: 0.9, z: 0.55 } },
    { id: 'sideboard-x', title: 'Sideboard', size_m: { x: 3, y: 0.85, z: 0.5 } },
  ] });
  const ensure = async (ids) => { ensured = ids; return { catalog: {} }; };
  const r = await findMore(idx, { id: 'commode', box }, { search, ensure });
  assert.deepEqual(r.added, []);
  assert.equal(ensured, null, 'no download');
  assert.deepEqual(r.skipped.map((s) => s.why).sort(), ['size', 'title']);
});

import * as THREE from '../studio-3d/node_modules/three/build/three.module.js';
import { glbUnit, frontOf, creditsFor, registerGlbScene } from '../studio-3d/dressing/glb.mjs';
import { placeGroup } from '../studio-3d/dressing/place.mjs';
import { readCozyClayScene } from '../studio-3d/dressing/read-scene.mjs';
import { orientSheet } from '../studio-3d/dressing/orient.mjs';

test('a model authored in inches or centimetres gets the unit that brings it to the size of the box', () => {
  assert.equal(glbUnit([22.8, 17.8, 14.6], [0.55, 0.44, 0.12]), 0.0254);
  assert.equal(glbUnit([32, 68, 86], [0.86, 0.68, 0.3]), 0.01);
  assert.equal(glbUnit([0.5, 0.4, 0.2], [0.55, 0.44, 0.12]), 1);
});

test('a flat model faces along its shorter horizontal axis; a square one keeps the glTF convention', () => {
  assert.deepEqual(frontOf([0.9, 0.7, 0.3]).local, [0, 1]);
  assert.deepEqual(frontOf([0.3, 0.7, 0.9]).local, [1, 0]);
  assert.deepEqual(frontOf([0.5, 1, 0.55]).local, [0, 1]);
});

test('a glb entry in a turned frame is placed with the right yaw and lands on the box (centre, size)', async () => {
  const sheet = orientSheet(readCozyClayScene(new URL('./fixtures/cozyclay-ado.cclayproject', import.meta.url).pathname));
  // a monitor authored in cm, its long axis along z (so it faces +x): 32 x 44 x 55
  const geo = new THREE.BoxGeometry(32, 44, 55).translate(0, 22, 0);
  registerGlbScene('fake', new THREE.Mesh(geo));
  const entry = { id: 'pp:fake', title: 'Monitor', class: 'prop', local: true, source: 'polypizza', glb: { id: 'fake', min: [-16, 0, -27.5], max: [16, 44, 27.5] }, sizeM: [32, 44, 55], knobs: {}, front: frontOf([32, 44, 55]) };
  assert.deepEqual(entry.front.local, [1, 0]);
  const g = sheet.groups.find((x) => x.id === 'ecran'); const o = sheet.orientation.groups.find((x) => x.id === 'ecran');
  const r = await placeGroup(g, o, entry, {});
  assert.equal(r.yawDeg, 90, 'the model faces +x, the piece faces 180°: a quarter turn');
  assert.deepEqual(r.params, { unit: 0.01 });
  assert.ok(Math.abs(r.sizeError[0]) < 0.02 && Math.abs(r.sizeError[2]) < 0.02, JSON.stringify(r.sizeError));
  assert.ok(Math.abs(r.centreError[0]) < 0.02 && Math.abs(r.centreError[1]) < 0.02);
});

test('credits: one attribution line per Poly Pizza model standing in the scene, none for Polyfork', () => {
  const idx = { models: { 'pp:a': { source: 'polypizza', attribution: 'Monitor by X [CC-BY] via Poly Pizza' }, 'desk-x': { title: 'Desk' } } };
  const ok = (id) => ({ chosen: { status: 'ok', model: { id } } });
  assert.deepEqual(creditsFor([ok('pp:a'), ok('desk-x'), ok('pp:a'), { chosen: { status: 'rejected', model: { id: 'pp:a' } } }], idx), ['Monitor by X [CC-BY] via Poly Pizza']);
});
