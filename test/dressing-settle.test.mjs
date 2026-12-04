import test from 'node:test';
import assert from 'node:assert/strict';
import { readCozyClayScene } from '../studio-3d/dressing/read-scene.mjs';
import { orientSheet } from '../studio-3d/dressing/orient.mjs';
import { loadIndex } from '../studio-3d/dressing/polyfork-index.mjs';
import { placeScene } from '../studio-3d/dressing/place.mjs';
import { settleScene } from '../studio-3d/dressing/settle.mjs';

const sheet = orientSheet(readCozyClayScene(new URL('./fixtures/cozyclay-ado.cclayproject', import.meta.url).pathname));
const idx = loadIndex({ extra: false });
const run = await placeScene(sheet, idx);
const clone = (x) => JSON.parse(JSON.stringify(x));
const settled = await settleScene(sheet, clone(run));
const chosen = (s, id) => s.placements.find((r) => r.group === id).chosen;

test('the seat is brought to the height the character sits at, by a bounded y scale', () => {
  const seat = settled.contacts.find((c) => c.kind === 'sit');
  assert.equal(seat.target, 0.49);
  assert.ok(Math.abs(seat.after - 0.49) <= 0.01, `${seat.after}`);
  assert.equal(seat.ok, true);
  assert.match(seat.fix, /^y scale ×/);
  const before = run.find((r) => r.group === 'chaise').chosen.scale[1];
  assert.ok(chosen(settled, 'chaise').scale[1] / before <= 1.15 && chosen(settled, 'chaise').scale[1] / before >= 0.85, 'within the scale limit');
});

test('what stands on the desk is set on the real desk surface, which the desk height knob put at 0.74', () => {
  const kb = settled.supports.find((s) => s.group === 'clavier');
  assert.equal(kb.on, 'bureau');
  assert.equal(settled.supports.find((s) => s.group === 'ecran'), undefined, 'the refused screen keeps its CozyClay shape where CozyClay put it');
  assert.ok(Math.abs(kb.surfaceY - 0.74) <= 0.005);
  assert.ok(Math.abs(chosen(settled, 'clavier').settledWorld.min[1] - kb.surfaceY) <= 0.003, 'the keyboard rests on it');
});

test('the hands rest on a surface within 1.5 cm of the height the recipe used', () => {
  const hands = settled.contacts.filter((c) => c.kind === 'hand');
  assert.equal(hands.length, 2);
  for (const h of hands) { assert.equal(h.ok, true); assert.ok(Math.abs(h.delta) <= 0.015); }
});

test('a clean scene reports no issue: nothing floats, sinks, crosses or leaves the room', () => {
  assert.deepEqual(settled.issues.map((i) => i.code), []);
});

test('a chair that cannot reach the seat height within the scale limit says so instead of faking it', async () => {
  const bad = clone(run); bad.find((r) => r.group === 'chaise').chosen.scale[1] *= 0.6;
  const s = await settleScene(sheet, bad);
  const seat = s.contacts.find((c) => c.kind === 'sit');
  assert.equal(seat.ok, false);
  assert.match(seat.fix, /^FAILED/);
});

test('the checks catch a bed pushed into the desk, a keyboard left in the air, and a piece outside the room', async () => {
  const bad = clone(run);
  bad.find((r) => r.group === 'lit').chosen.pos[0] = -0.3;                // into the desk and the chair
  bad.find((r) => r.group === 'lit').chosen.pos[1] = 0.4;                 // a piece in the air
  bad.find((r) => r.group === 'chaise').chosen.pos[0] = 3;                // outside the room
  const codes = (await settleScene(sheet, bad)).issues.map((i) => i.code);
  assert.ok(codes.includes('OVERLAP'), codes.join());
  assert.ok(codes.includes('FLOATING'), codes.join());
  assert.ok(codes.includes('OUTSIDE_ROOM'), codes.join());
});
