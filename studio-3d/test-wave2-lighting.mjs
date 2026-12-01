import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LIGHTING_PRESET_NAMES,
  resolveLightingRecipe,
  evalLightFlicker,
} from './src/cinema-lighting.js';
import { evaluateLightingDiagnostics } from './src/lighting-qa.js';
import { validateEpisodeTimeline } from './validate-episode.mjs';

test('Cinema lighting: all 9 presets resolve with distinct moods and valid sun positions', () => {
  assert.equal(LIGHTING_PRESET_NAMES.length, 9);
  for (const name of LIGHTING_PRESET_NAMES) {
    const r = resolveLightingRecipe(name, { isExterior: false });
    assert.equal(r.key.pos.length, 3);
    assert.ok(Number.isFinite(r.exposure) && r.exposure > 0.5);
    assert.ok(r.fog.far > r.fog.near);
  }
  const day = resolveLightingRecipe('day');
  const golden = resolveLightingRecipe('golden');
  const dusk = resolveLightingRecipe('dusk');
  const stage = resolveLightingRecipe('stage');
  assert.ok(golden.key.pos[1] < day.key.pos[1], 'Golden hour sun should sit lower than noon');
  assert.ok(dusk.key.pos[0] < 0 && dusk.key.pos[2] < 0, 'Dusk key should backlight from negative X/Z');
  assert.equal(stage.fog.enabled, true);
  assert.equal(day.fog.enabled, false);
  assert.equal(resolveLightingRecipe('day', { isExterior: true }).fog.enabled, true);
});

test('Cinema lighting: nightMix ramp smoothly interpolates afternoon -> night', () => {
  const r0 = resolveLightingRecipe('night', { nightMix: 0 });
  const rMid = resolveLightingRecipe('night', { nightMix: 0.5 });
  const r1 = resolveLightingRecipe('night', { nightMix: 1.0 });
  assert.ok(r0.key.intensity > rMid.key.intensity && rMid.key.intensity > r1.key.intensity);
  assert.equal(r0.nightLightsStrength, 0);
  assert.equal(rMid.nightLightsStrength, 0.5);
  assert.equal(r1.nightLightsStrength, 1.0);
});

test('Practical light flicker: deterministic, distinct modes & onAtSec/offAtSec gating', () => {
  assert.deepEqual(evalLightFlicker('candle', 1.25), evalLightFlicker('candle', 1.25));
  assert.equal(evalLightFlicker('phone', 0.5, { onAtSec: 1.0 }).mul, 0);
  assert.equal(evalLightFlicker('phone', 2.5, { offAtSec: 2.0 }).mul, 0);
  assert.ok(evalLightFlicker('phone', 1.5, { onAtSec: 1.0, offAtSec: 2.0 }).mul > 0.7);

  const neonDip = evalLightFlicker('neon', 2.42, { seed: 0 });
  assert.ok(neonDip.mul < 0.4, `Expected neon dip < 0.4, got ${neonDip.mul}`);

  const flash = evalLightFlicker('lightning', 0.25, { seed: 0 });
  assert.ok(flash.mul > 2.0, `Expected lightning flash > 2.0, got ${flash.mul}`);

  const pA = evalLightFlicker('police', 0.05, { seed: 0 });
  const pB = evalLightFlicker('police', 0.30, { seed: 0 });
  assert.notEqual(pA.useAltColor, pB.useAltColor);
});

test('Lighting QA: allows moody stage/dusk/storm at meanLuma=0.17, rejects crushed dark', () => {
  for (const mode of ['stage', 'dusk', 'storm', 'night']) {
    const diag = evaluateLightingDiagnostics(
      { meanLuma: 0.17, clippedPct: 0, crushedPct: 10, subjects: [] },
      { lighting: mode }
    );
    assert.equal(diag.ok, true);
    assert.equal(diag.issues.length, 0);
  }
  const crushed = evaluateLightingDiagnostics(
    { meanLuma: 0.05, clippedPct: 0, crushedPct: 80, subjects: [] },
    { lighting: 'stage' }
  );
  assert.equal(crushed.ok, false);
  assert.equal(crushed.issues[0].code, 'TOO_DARK');
});

test('validateEpisodeTimeline validates cut.lights', () => {
  const scenes = { cafe: { items: [{ id: 'table1' }] } };
  const castIds = new Set(['alice']);
  const ep = {
    durationSec: 2,
    fps: 30,
    cuts: [{
      id: 'C01',
      startSec: 0,
      endSec: 2,
      room: 'cafe',
      lighting: 'stage',
      actors: [{ id: 'alice', action: 'stand' }],
      lights: [
        { type: 'point', pos: { actor: 'alice', offset: [0, -0.1, 0.3] }, color: '#60a5fa', flicker: 'phone' },
        { type: 'spot', pos: [1, 2.4, 2], aimAt: 'alice', color: '#ffd296' },
      ],
    }],
  };
  validateEpisodeTimeline(ep, scenes, [], castIds);

  const badAim = structuredClone(ep);
  badAim.cuts[0].lights[1].aimAt = 'ghost_actor';
  assert.throws(() => validateEpisodeTimeline(badAim, scenes, [], castIds), /invalid cut\.lights aimAt/);

  const tooMany = structuredClone(ep);
  tooMany.cuts[0].lights = Array.from({ length: 7 }, () => ({ type: 'point', pos: [0, 2, 0] }));
  assert.throws(() => validateEpisodeTimeline(tooMany, scenes, [], castIds), /at most 6 lights/);
});
