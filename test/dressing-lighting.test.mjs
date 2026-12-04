// Phase D: the stage look. Our own reading; CozyClay's stageLook is the oracle here only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { stageLook, practicalLights } from '../studio-3d/dressing/lighting.mjs';

const CC = process.env.COZYCLAY_DIR || '/home/azy/Musique/2d/CozyClay';
const has = existsSync(`${CC}/src/stage-lighting.js`);
const cc = has ? await import(`${CC}/src/stage-lighting.js`) : null;

const close = (a, b, where) => {
  if (Array.isArray(b)) return b.forEach((v, i) => close(a[i], v, `${where}[${i}]`));
  if (b && typeof b === 'object') return Object.keys(b).forEach((k) => close(a?.[k], b[k], `${where}.${k}`));
  if (typeof b === 'number') return assert.ok(Math.abs(a - b) < 1e-9, `${where}: ${a} vs ${b}`);
  assert.equal(a, b, where);
};

test('every lighting preset gives the look CozyClay gives (sky, fog, hemisphere, environment, ambient, fill, rim, exposure, shadow)', { skip: !has && 'no CozyClay checkout' }, () => {
  const keys = [{ x: 2, y: 14, z: 3, intensity: 0.55, warmth: 0, color: '#e8ecf2' }, { x: -4, y: 6, z: 1, intensity: 2.2, warmth: 0.8 }, {}];
  let n = 0;
  for (const [preset, recipe] of Object.entries(cc.LIGHTING_RECIPES)) for (const keyLight of [recipe.keyLight, ...keys]) {
    const lighting = { preset, ...recipe.lighting };
    const theirs = cc.stageLook({ lighting, keyLight, theme: 'dark' }), ours = stageLook({ lighting, keyLight });
    for (const k of ['sky', 'skyTop', 'fog', 'hemi', 'env', 'envIntensity', 'ambient', 'exposure']) close(ours[k], theirs[k], `${preset} ${k}`);
    close(ours.fill.intensity, theirs.fill, `${preset} fill`); close(ours.rim.intensity, theirs.rim, `${preset} rim`);
    close(ours.key.shadowRadius, theirs.shadowRadius, `${preset} shadowRadius`); close(ours.key.shadowNormalBias, theirs.shadowNormalBias, `${preset} bias`);
    n++;
  }
  close(stageLook({}).ambient, cc.stageLook({ lighting: null, keyLight: null, theme: 'dark' }).ambient, 'empty stage');
  assert.ok(n >= 24, `${n} looks compared`);
});

test('a scene lamp becomes a light at the object, scaled as CozyClay scales practicals, fading with distance', () => {
  const [l] = practicalLights([{ id: 'l', name: 'plafond', x: 0, y: 2.38, z: 0, light: { type: 'point', color: '#ffc787', intensity: 5, range: 0 } }, { id: 'c', name: 'chaise' }]);
  assert.equal(l.type, 'point'); assert.deepEqual(l.pos, [0, 2.38, 0]); assert.ok(Math.abs(l.intensity - 1.75) < 1e-9); assert.equal(l.decay, 2);
  const [s] = practicalLights([{ id: 's', x: 1, y: 3, z: 1, light: { type: 'spot', angle: 40, softness: 0.5, aim: { x: 1, y: 0, z: 2 } } }]);
  assert.deepEqual(s.target, [1, 0, 2]); assert.ok(Math.abs(s.angle - (40 * Math.PI) / 180) < 1e-12);
});

test('the furniture tells the kind of room, and the room gets that kind of floor and walls', async () => {
  const { roomTypeOf } = await import('../studio-3d/dressing/room.mjs');
  const sheet = (ids, size = [4, 2.5, 4]) => ({ kind: 'interior', groups: ids.map((id) => ({ id })), room: { bounds: { size } } });
  assert.equal(roomTypeOf(sheet(['lit', 'bureau', 'chaise'])).type, 'bedroom');
  assert.equal(roomTypeOf(sheet(['evier', 'frigo', 'table', 'chaise_1', 'chaise_2'])).type, 'kitchen');
  assert.equal(roomTypeOf(sheet(['pupitre_1', 'pupitre_2', 'tableau'])).type, 'classroom');
  assert.equal(roomTypeOf(sheet(['douche', 'lavabo'])).type, 'bathroom');
  assert.equal(roomTypeOf(sheet([], [2, 2.5, 9])).type, 'corridor');
  assert.equal(roomTypeOf({ kind: 'exterior', groups: [], room: { bounds: {} } }), null);
});
