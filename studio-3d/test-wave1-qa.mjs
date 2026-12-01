import test from 'node:test';
import assert from 'node:assert/strict';

import {
  measureOcclusionAabbs,
  sideOfActionLine,
  auditAxisContinuity,
} from './src/sightline-qa.js';
import {
  measureFrameLighting,
  evaluateLightingDiagnostics,
} from './src/lighting-qa.js';
import {
  sampleCutBeatTimes,
  computeContactSheetGrid,
} from './src/contact-sheet.js';

function makeRgbaFrame(width, height, r, g, b) {
  const buf = new Uint8Array(width * height * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = 255;
  }
  return buf;
}

function paintBox(buf, width, height, { x0, y0, x1, y1 }, r, g, b) {
  for (let y = Math.max(0, y0); y <= Math.min(height - 1, y1); y++) {
    for (let x = Math.max(0, x0); x <= Math.min(width - 1, x1); x++) {
      const idx = (y * width + x) * 4;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = 255;
    }
  }
}

test('Sightline QA: clear line of sight passes', () => {
  const cam = [0, 1.5, 3];
  const pts = [
    { name: 'head', pos: [0, 1.5, 0], isHead: true },
    { name: 'torso', pos: [0, 1.1, 0], isHead: false },
    { name: 'hips', pos: [0, 0.85, 0], isHead: false },
    { name: 'leftHand', pos: [-0.3, 0.9, 0], isHead: false },
  ];
  const aabbs = [{ id: 'side_table', min: [1.2, 0, -0.5], max: [2.0, 0.8, 0.5] }];
  const res = measureOcclusionAabbs(cam, pts, aabbs);
  assert.equal(res.ok, true);
  assert.equal(res.occludedShare, 0);
  assert.equal(res.headBlocked, false);
  assert.equal(res.issues.length, 0);
});

test('Sightline QA: prop blocking head triggers HEAD_OCCLUDED:error with exact propId', () => {
  const cam = [0, 1.5, 3];
  const pts = [
    { name: 'head', pos: [0, 1.5, 0], isHead: true },
    { name: 'torso', pos: [0, 1.1, 0], isHead: false },
    { name: 'hips', pos: [0, 0.85, 0], isHead: false },
    { name: 'leftHand', pos: [-0.3, 0.9, 0], isHead: false },
  ];
  const aabbs = [{ id: 'tall_bookshelf', min: [-0.4, 1.35, 1.0], max: [0.4, 2.2, 1.5] }];
  const res = measureOcclusionAabbs(cam, pts, aabbs);
  assert.equal(res.ok, false);
  assert.equal(res.headBlocked, true);
  assert.equal(res.blockers[0].propId, 'tall_bookshelf');
  assert.equal(res.issues[0].code, 'HEAD_OCCLUDED');
  assert.equal(res.issues[0].severity, 'error');
});

test('Sightline QA: >=50% body blocked (head clear) is error; 25-49% is warning', () => {
  const cam = [0, 1.5, 3];
  const pts = [
    { name: 'head', pos: [0, 1.6, 0], isHead: true },
    { name: 'torso', pos: [0, 1.1, 0], isHead: false },
    { name: 'hips', pos: [0, 0.85, 0], isHead: false },
    { name: 'leftHand', pos: [-0.2, 0.95, 0], isHead: false },
  ];
  // Desk blocks torso, hips, leftHand (3/4 = 75%)
  const heavyDesk = [{ id: 'counter_desk', min: [-0.5, 0, 1.0], max: [0.5, 1.25, 1.4] }];
  const errRes = measureOcclusionAabbs(cam, pts, heavyDesk);
  assert.equal(errRes.ok, false);
  assert.equal(errRes.issues[0].code, 'SUBJECT_OCCLUDED');
  assert.equal(errRes.issues[0].severity, 'error');

  // Low divider blocks only hips (ray at z=1.2 is y=1.11, torso is y=1.26, leftHand at x=-0.6) -> 1/4 = 25%
  const pts25 = [
    { name: 'head', pos: [0, 1.6, 0], isHead: true },
    { name: 'torso', pos: [0, 1.1, 0], isHead: false },
    { name: 'hips', pos: [0, 0.85, 0], isHead: false },
    { name: 'leftHand', pos: [-0.6, 0.95, 0], isHead: false },
  ];
  const lowTable = [{ id: 'coffee_table', min: [-0.15, 0, 1.0], max: [0.15, 1.18, 1.4] }];
  const warnRes = measureOcclusionAabbs(cam, pts25, lowTable);
  assert.equal(warnRes.ok, true);
  assert.equal(warnRes.issues[0].code, 'SUBJECT_OCCLUDED');
  assert.equal(warnRes.issues[0].severity, 'warning');
});

test('180-degree rule: detects AXIS_JUMP_180 in same room & pair, ignores room change', () => {
  const a = [0, 0, 0];
  const b = [2, 0, 0];
  assert.equal(sideOfActionLine(a, b, [1, 1.5, 2]), 'right');
  assert.equal(sideOfActionLine(a, b, [1, 1.5, -2]), 'left');
  assert.equal(sideOfActionLine(a, b, [3, 1.5, 0.01]), 'on-axis');

  const report = auditAxisContinuity([
    { cutId: 'C01', room: 'cafe', cameraPos: [1, 1.5, 2], actors: [{ id: 'alice', pos: a }, { id: 'bob', pos: b }] },
    { cutId: 'C02', room: 'cafe', cameraPos: [1, 1.5, -2], actors: [{ id: 'bob', pos: b }, { id: 'alice', pos: a }] },
    { cutId: 'C03', room: 'street', cameraPos: [1, 1.5, 2], actors: [{ id: 'alice', pos: a }, { id: 'bob', pos: b }] },
  ]);
  assert.equal(report.jumps.length, 1);
  assert.equal(report.jumps[0].code, 'AXIS_JUMP_180');
  assert.equal(report.jumps[0].prevCutId, 'C01');
  assert.equal(report.jumps[0].cutId, 'C02');
});

test('Pixel Lighting QA: dark, clipped, well-exposed, low-contrast, and night scenes', () => {
  const w = 100, h = 100;

  // 1. Crushed dark frame
  const dark = makeRgbaFrame(w, h, 4, 4, 4);
  const darkDiag = evaluateLightingDiagnostics(measureFrameLighting(dark, w, h));
  assert.equal(darkDiag.ok, false);
  assert.equal(darkDiag.issues[0].code, 'TOO_DARK');
  assert.equal(darkDiag.issues[0].severity, 'error');

  // 2. Overexposed clipped frame
  const bright = makeRgbaFrame(w, h, 255, 255, 255);
  const brightDiag = evaluateLightingDiagnostics(measureFrameLighting(bright, w, h));
  assert.equal(brightDiag.ok, false);
  assert.equal(brightDiag.issues[0].code, 'CLIPPED_HIGHLIGHTS');
  assert.equal(brightDiag.issues[0].severity, 'error');

  // 3. Well-exposed frame with contrasting subject
  const good = makeRgbaFrame(w, h, 180, 190, 200);
  paintBox(good, w, h, { x0: 35, y0: 20, x1: 65, y1: 85 }, 60, 75, 110);
  const goodStats = measureFrameLighting(good, w, h, [{ id: 'hero', x0: 35, y0: 20, x1: 65, y1: 85 }]);
  const goodDiag = evaluateLightingDiagnostics(goodStats);
  assert.equal(goodDiag.ok, true);
  assert.equal(goodDiag.issues.length, 0);

  // 4. Low subject contrast (subject matches background)
  const flat = makeRgbaFrame(w, h, 130, 130, 130);
  paintBox(flat, w, h, { x0: 35, y0: 20, x1: 65, y1: 85 }, 126, 126, 126);
  const flatStats = measureFrameLighting(flat, w, h, [{ id: 'hero', x0: 35, y0: 20, x1: 65, y1: 85 }]);
  const flatDiag = evaluateLightingDiagnostics(flatStats);
  assert.equal(flatDiag.ok, true);
  assert.ok(flatDiag.issues.some((i) => i.code === 'LOW_SUBJECT_CONTRAST' && i.severity === 'warning'));

  // 5. Night lighting allows meanLuma=0.17 without TOO_DARK warning
  const night = makeRgbaFrame(w, h, 43, 43, 44);
  const nightDiag = evaluateLightingDiagnostics(measureFrameLighting(night, w, h), { lighting: 'night' });
  assert.equal(nightDiag.ok, true);
  assert.equal(nightDiag.issues.length, 0);
});

test('Contact Sheet: beat sampling & 3x2 / 4x2 grid layout', () => {
  const words = [
    { w: 'hello', s: 1.0, e: 1.3 },
    { w: 'world', s: 2.5, e: 2.8 },
  ];
  const cut = {
    id: 'C01',
    startSec: 0,
    endSec: 4,
    camera: { beats: [{ atLocalSec: 1.8, cam: 'push' }] },
    actors: [{ id: 'a1', beats: [{ atWord: 0, gesture: 'wave' }, { atWord: 1, emotion: 'happy' }] }],
  };
  const samples = sampleCutBeatTimes(cut, { count: 6, words });
  assert.equal(samples.length, 6);
  for (let i = 1; i < samples.length; i++) {
    assert.ok(samples[i].sec >= samples[i - 1].sec);
  }
  assert.ok(samples.some((s) => s.kind === 'beat' && Math.abs(s.sec - 1.0) < 0.01));
  assert.ok(samples.some((s) => s.kind === 'beat' && Math.abs(s.sec - 1.8) < 0.01));
  assert.ok(samples.some((s) => s.kind === 'beat' && Math.abs(s.sec - 2.5) < 0.01));

  const g6 = computeContactSheetGrid({ count: 6, tileAspect: 9 / 16, maxWidth: 1600, maxHeight: 1200 });
  assert.equal(g6.cols, 3);
  assert.equal(g6.rows, 2);
  assert.ok(g6.width <= 1600 && g6.height <= 1200);

  const g8 = computeContactSheetGrid({ count: 8, tileAspect: 16 / 9, maxWidth: 1600, maxHeight: 1200 });
  assert.equal(g8.cols, 4);
  assert.equal(g8.rows, 2);
  assert.ok(g8.width <= 1600 && g8.height <= 1200);
});
