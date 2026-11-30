import test from 'node:test';
import assert from 'node:assert/strict';
import { computeBeatEnvelope, evaluateBeatRecoilOffsets, getHandheldDriftOffset } from './src/motion-curves.js';
import { EMOTION_RECIPES, createFacialTrack } from './src/facial-driver.js';
import { semanticSubtitleStyle, drawSyncedSubtitles } from './src/overlays-2d.js';

test('computeBeatEnvelope anticipates, overshoots > 1.0, and settles to 1.0', () => {
  assert.equal(computeBeatEnvelope(0, 0.14), 0);
  assert.equal(computeBeatEnvelope(0.05, 0), 1);

  const peak = computeBeatEnvelope(0.14 * 0.75, 0.14, { overshoot: 0.14 });
  assert.ok(peak > 1.02, `expected overshoot > 1.02, got ${peak}`);

  const settled = computeBeatEnvelope(0.30, 0.14, { overshoot: 0.14 });
  assert.ok(Math.abs(settled - 1.0) < 1e-4, `expected settled ~1.0, got ${settled}`);
});

test('evaluateBeatRecoilOffsets produces anticipation dip, rebound, and zero outside window', () => {
  const ant = evaluateBeatRecoilOffsets(0.05, { intensity: 1.0, isSeated: false });
  assert.ok(ant.hipY < 0 && ant.spineX > 0, 'expected downward hip anticipation and forward spine lean');

  const reb = evaluateBeatRecoilOffsets(0.14, { intensity: 1.0, isSeated: false, direction: -1 });
  assert.ok(reb.chestY < 0, 'expected directional chest twist on rebound');

  const seated = evaluateBeatRecoilOffsets(0.05, { intensity: 1.0, isSeated: true });
  assert.equal(seated.hipY, 0);

  const expired = evaluateBeatRecoilOffsets(0.40, { intensity: 1.0 });
  assert.deepEqual(expired, { hipY: 0, spineX: 0, chestX: 0, chestY: 0, headX: 0 });
});

test('getHandheldDriftOffset is deterministic and respects intensity', () => {
  assert.deepEqual(getHandheldDriftOffset(1.5, 0), [0, 0, 0]);
  const a = getHandheldDriftOffset(2.3, 1.0);
  const b = getHandheldDriftOffset(2.3, 1.0);
  assert.deepEqual(a, b);
  assert.ok(Math.abs(a[0]) > 0 || Math.abs(a[1]) > 0 || Math.abs(a[2]) > 0);
});

test('EMOTION_RECIPES are boosted and never leak mouth visemes when silent', () => {
  assert.ok(EMOTION_RECIPES.happy.happy >= 0.9);
  assert.ok(EMOTION_RECIPES.shock.surprised >= 0.95);
  assert.equal(EMOTION_RECIPES.laugh.aa, undefined);

  const values = {};
  const fakeVrm = {
    expressionManager: {
      setValue(k, v) { values[k] = v; },
    },
  };
  const track = createFacialTrack({
    actorId: 'alice',
    duration: 5,
    words: [{ w: 'bonjour', s: 1.0, e: 1.5 }],
    dialogueSpans: [{ speaker: 'alice', start: 0.9, end: 1.6 }],
  });

  // Outside dialogue span: strictly 0 mouth weights even with laugh override
  const silent = track.apply(fakeVrm, 0.2, { emotion: 'laugh', intensity: 1.0, sinceSec: 0.0 });
  assert.equal(silent.authorized, false);
  assert.equal(silent.mouthOpen, 0);
  assert.equal(values.aa || 0, 0);

  // Inside dialogue span: lip-sync active
  const speaking = track.apply(fakeVrm, 1.25, { emotion: 'happy', intensity: 1.0, sinceSec: 0.0 });
  assert.equal(speaking.authorized, true);
  assert.ok(speaking.mouthOpen > 0);

  // No recipe activates star_eyes
  for (const [name, recipe] of Object.entries(EMOTION_RECIPES)) {
    assert.equal(recipe.star_eyes, undefined, `recipe ${name} must not use star_eyes`);
  }

  // cat_smile & winks work, and winks suppress full blink
  track.apply(fakeVrm, 0.5, { emotion: 'cat_smile', intensity: 1.0, sinceSec: 0.0 });
  assert.ok(values.cat_smile > 0.9);

  track.apply(fakeVrm, 0.5, { emotion: 'wink_l', intensity: 1.0, sinceSec: 0.0 });
  assert.equal(values.blinkLeft, 1.0);
  assert.equal(values.blink || 0, 0);

  track.apply(fakeVrm, 0.5, { emotion: 'wink_r', intensity: 1.0, sinceSec: 0.0 });
  assert.equal(values.blinkRight, 1.0);
  assert.equal(values.blink || 0, 0);
});

test('drawSyncedSubtitles renders 2D-style karaoke without pill backdrop', () => {
  assert.equal(semanticSubtitleStyle('danger').color, '#FF5A4A');
  assert.equal(semanticSubtitleStyle('merci').color, '#5BE08A');
  assert.equal(semanticSubtitleStyle('1000€').color, '#FFE27A');

  const calls = [];
  const ctx = {
    save() { calls.push(['save']); },
    restore() { calls.push(['restore']); },
    translate(x, y) { calls.push(['translate', x, y]); },
    scale(x, y) { calls.push(['scale', x, y]); },
    fillRect() { calls.push(['fillRect']); },
    measureText(t) { return { width: t.length * 24 }; },
    strokeText(t) { calls.push(['strokeText', t]); },
    fillText(t) { calls.push(['fillText', t, this.fillStyle]); },
  };

  const words = [
    { w: 'Attention', s: 1.0, e: 1.4 },
    { w: 'danger', s: 1.4, e: 1.8 },
  ];
  drawSyncedSubtitles(ctx, words, 1.5, 1080, 1920, false);

  assert.equal(calls.filter((c) => c[0] === 'fillRect').length, 0, 'no pill backdrop fillRect');
  const filled = calls.filter((c) => c[0] === 'fillText');
  assert.equal(filled.length, 2);
  assert.equal(filled[0][1], 'Attention');
  assert.equal(filled[0][2], '#F6EFE3');
  assert.equal(filled[1][1], 'danger');
  assert.equal(filled[1][2], '#FF5A4A');

  const scales = calls.filter((c) => c[0] === 'scale');
  assert.ok(scales.some((s) => s[1] > 1.05), 'active word should scale up');
});
