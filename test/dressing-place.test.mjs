import test from 'node:test';
import assert from 'node:assert/strict';
import { readCozyClayScene } from '../studio-3d/dressing/read-scene.mjs';
import { orientSheet } from '../studio-3d/dressing/orient.mjs';
import { loadIndex } from '../studio-3d/dressing/polyfork-index.mjs';
import { placeScene, candidatesFor, queryFor, MAX_DEFORMATION } from '../studio-3d/dressing/place.mjs';

const sheet = orientSheet(readCozyClayScene(new URL('./fixtures/cozyclay-ado.cclayproject', import.meta.url).pathname));
const idx = loadIndex({ extra: false });
const run = await placeScene(sheet, idx);
const at = (id) => run.find((r) => r.group === id);

test('what the scene calls things is searched in English, by title first (no mug for a desk)', () => {
  assert.equal(queryFor('lit'), 'bed');
  assert.equal(queryFor('commode').split(' ').includes('sideboard'), true);
  assert.equal(queryFor('écran'), 'monitor');
  for (const m of candidatesFor(idx, 'bureau')) assert.match(m.title.toLowerCase(), /desk/);
  for (const m of candidatesFor(idx, 'chaise')) assert.match(m.title.toLowerCase(), /chair/);
});

test('the bed is placed: single size absorbs the width, the footprint matches to 2 cm, it faces its foot', () => {
  const p = at('lit').chosen;
  assert.equal(p.status, 'ok');
  assert.equal(p.model.title, 'Bed');
  assert.equal(p.params.size, 'single');
  assert.equal(p.yawDeg, 180);
  assert.ok(Math.abs(p.achieved[0] - 0.9) <= 0.02 && Math.abs(p.achieved[2] - 2.0) <= 0.02, `${p.achieved}`);
  assert.equal(p.heightFree, true, 'the box height is the mattress, not the headboard');
});

test('the chair is placed facing the desk, within 5 % on its footprint', () => {
  const p = at('chaise').chosen;
  assert.equal(p.status, 'ok');
  assert.equal(p.yawDeg, 0);
  assert.ok(Math.abs(p.sizeError[0]) <= 0.05 && Math.abs(p.sizeError[2]) <= 0.05, `${p.sizeError}`);
});

test('the keyboard stands on the desk top (y = 0.74) and a 7 mm thickness gap is not a deformation', () => {
  const p = at('clavier').chosen;
  assert.equal(p.status, 'ok');
  assert.equal(p.deformation, 0);
  assert.ok(Math.abs(p.pos[1] - 0.74) < 0.005);
  assert.ok(Math.abs(p.centreError[0]) < 0.01 && Math.abs(p.centreError[1]) < 0.01);
});

test('the desk is a near miss at 12 %: refused with the reason, accepted at the default 15 %', async () => {
  const strict = (await placeScene(sheet, idx, { maxDeformation: 0.12 })).find((r) => r.group === 'bureau').chosen;
  assert.equal(strict.status, 'rejected');
  assert.match(strict.reasons[0], /deformation 12\.\d % over the 12 % limit/);
  const loose = at('bureau').chosen;
  assert.equal(loose.status, 'ok');
  assert.equal(loose.model.title, 'Sit-Stand Desk');
  assert.equal(loose.params.height, 0.74, 'the height knob is solved against the real build');
});

test('a piece with no model that fits says it needs a search beyond the local models', () => {
  const c = at('commode');
  assert.equal(c.needsSearch, true);
  assert.equal(c.chosen.status, 'rejected');
  assert.ok(c.chosen.tried.length >= 2, 'a doubtful front tries its other reading too');
});

test('every accepted placement stands where the box stood (centre within 2 cm, base on the box base)', () => {
  for (const r of run.filter((x) => x.chosen?.status === 'ok')) {
    const p = r.chosen, g = sheet.groups.find((x) => x.id === r.group);
    assert.ok(Math.abs(p.centreError[0]) <= 0.02 && Math.abs(p.centreError[1]) <= 0.02, `${r.group} ${p.centreError}`);
    assert.ok(Math.abs(p.pos[1] - g.box.min[1]) <= 0.1, r.group);
  }
  assert.equal(MAX_DEFORMATION, 0.15);
});
