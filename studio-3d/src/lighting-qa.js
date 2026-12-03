// Pure Real-Pixel Lighting, Exposure & Subject-Contrast QA (browser-safe, no Node builtins)
import { isLowKeyLighting } from './cinema-lighting.js';

const round = (v, digits = 3) => Number(Number(v).toFixed(digits));
const luma255 = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function percentileFromHist(hist, count, fraction) {
  if (count <= 0) return 0;
  const target = fraction * count;
  let seen = 0;
  for (let bin = 0; bin < 256; bin++) {
    seen += hist[bin];
    if (seen >= target) return bin / 255;
  }
  return 1;
}

/**
 * Measure whole-frame luma/clipping/crushing and per-subject luma, contrast & background separation.
 * rgba: Uint8Array | Uint8ClampedArray (top-down RGBA pixels, 4 * width * height)
 * subjectBoxes: [{ id, x0, y0, x1, y1 }]
 */
/**
 * Horizontal bands (fractions of height) ignored by the scene-detail metrics because the
 * 2D layer draws there: top tag/notification band and the synced-subtitle band. Without
 * this mask a blank wall with subtitles on it looks "detailed".
 */
export const DETAIL_EXCLUDED_BANDS = Object.freeze([[0, 0.12], [0.62, 0.82]]);
/** Calibrated on real boards: empty frames measured std <= 9 / edges <= 0.31 %, valid shots std >= 38 / edges >= 2.17 %. */
export const EMPTY_FRAME_MAX_LUMA_STD = 14;
export const EMPTY_FRAME_MAX_EDGE_PCT = 1.0;

/** Scene-detail metrics (luma standard deviation, % of edge pixels) outside the 2D bands. */
export function measureSceneDetail(rgba, width, height, excludedBands = DETAIL_EXCLUDED_BANDS) {
  const excluded = (y) => excludedBands.some(([a, b]) => y >= a * height && y < b * height);
  const lumaAt = (x, y) => {
    const i = (y * width + x) * 4;
    return luma255(rgba[i], rgba[i + 1], rgba[i + 2]);
  };
  let n = 0, sum = 0, sumSq = 0, edges = 0;
  for (let y = 0; y < height - 1; y++) {
    if (excluded(y) || excluded(y + 1)) continue;
    for (let x = 0; x < width - 1; x++) {
      const l = lumaAt(x, y);
      sum += l;
      sumSq += l * l;
      if (Math.abs(l - lumaAt(x + 1, y)) > 12 || Math.abs(l - lumaAt(x, y + 1)) > 12) edges++;
      n++;
    }
  }
  if (!n) return { lumaStd: null, edgePct: null };
  const mean = sum / n;
  return {
    lumaStd: round(Math.sqrt(Math.max(0, sumSq / n - mean * mean)), 1),
    edgePct: round((100 * edges) / n, 2),
  };
}

export function measureFrameLighting(rgba, width, height, subjectBoxes = [], { stride = 1 } = {}) {
  const step = Math.max(1, Math.floor(stride));
  let totalPixels = 0;
  let lumaSum = 0;
  let clipped = 0;
  let crushed = 0;

  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const idx = (y * width + x) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      lumaSum += luma255(r, g, b);
      const hi = Math.max(r, g, b);
      if (hi >= 253) clipped++;
      if (hi <= 5) crushed++;
      totalPixels++;
    }
  }

  const meanLuma255 = totalPixels > 0 ? lumaSum / totalPixels : 0;
  const meanLuma = round(meanLuma255 / 255, 3);
  const clippedPct = totalPixels > 0 ? round((100 * clipped) / totalPixels, 1) : 0;
  const crushedPct = totalPixels > 0 ? round((100 * crushed) / totalPixels, 1) : 0;

  const subjects = subjectBoxes.map((box) => {
    if (!box || !Number.isFinite(box.x0) || !Number.isFinite(box.y0) || !Number.isFinite(box.x1) || !Number.isFinite(box.y1)) {
      return { id: box?.id || 'subject', inFrame: false };
    }
    const x0 = Math.max(0, Math.min(width - 1, Math.floor(box.x0)));
    const y0 = Math.max(0, Math.min(height - 1, Math.floor(box.y0)));
    const x1 = Math.max(0, Math.min(width - 1, Math.ceil(box.x1)));
    const y1 = Math.max(0, Math.min(height - 1, Math.ceil(box.y1)));
    if (x1 <= x0 || y1 <= y0) {
      return { id: box.id, inFrame: false };
    }

    const subjHist = new Uint32Array(256);
    let subjSum = 0;
    let subjCount = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const idx = (y * width + x) * 4;
        const lv = luma255(rgba[idx], rgba[idx + 1], rgba[idx + 2]);
        subjHist[Math.min(255, Math.max(0, Math.round(lv)))]++;
        subjSum += lv;
        subjCount++;
      }
    }
    if (subjCount === 0) return { id: box.id, inFrame: false };

    const subjMean = round(subjSum / subjCount / 255, 3);
    const subjContrast = round(
      percentileFromHist(subjHist, subjCount, 0.95) - percentileFromHist(subjHist, subjCount, 0.05),
      3
    );

    const pad = Math.max(8, Math.min(64, Math.round(0.22 * Math.max(x1 - x0 + 1, y1 - y0 + 1))));
    const sx0 = Math.max(0, x0 - pad);
    const sy0 = Math.max(0, y0 - pad);
    const sx1 = Math.min(width - 1, x1 + pad);
    const sy1 = Math.min(height - 1, y1 + pad);

    const surHist = new Uint32Array(256);
    let surCount = 0;
    for (let y = sy0; y <= sy1; y++) {
      for (let x = sx0; x <= sx1; x++) {
        if (x >= x0 && x <= x1 && y >= y0 && y <= y1) continue;
        const idx = (y * width + x) * 4;
        const lv = luma255(rgba[idx], rgba[idx + 1], rgba[idx + 2]);
        surHist[Math.min(255, Math.max(0, Math.round(lv)))]++;
        surCount++;
      }
    }

    const surroundMedianLuma = surCount > 0 ? round(percentileFromHist(surHist, surCount, 0.5), 3) : subjMean;
    const separation = round(Math.abs(subjMean - surroundMedianLuma), 3);

    return {
      id: box.id,
      inFrame: true,
      meanLuma: subjMean,
      contrast: subjContrast,
      surroundMedianLuma,
      separation,
    };
  });

  return {
    meanLuma,
    meanLuma255: round(meanLuma255, 1),
    clippedPct,
    crushedPct,
    ...measureSceneDetail(rgba, width, height),
    subjects,
  };
}

/**
 * Evaluate lighting & subject contrast thresholds.
 */
export function evaluateLightingDiagnostics(stats, { lighting = 'day', isInsert2d = false, hasOverlay = false, detectEmptyFrame = false } = {}) {
  const issues = [];
  if (!stats) return { ok: true, issues };

  // A near-uniform frame (camera against a wall, inside a prop, POV into nothing) passed QA
  // before: f3e2vf9cr8m C01/C13 shipped as flat brown frames with "QA: PASS".
  // Opt-in: only the rendered-frame probe enables it (synthetic test frames are flat).
  if (
    detectEmptyFrame &&
    !isInsert2d &&
    !hasOverlay &&
    Number.isFinite(stats.lumaStd) &&
    Number.isFinite(stats.edgePct) &&
    stats.lumaStd < EMPTY_FRAME_MAX_LUMA_STD &&
    stats.edgePct < EMPTY_FRAME_MAX_EDGE_PCT
  ) {
    issues.push({
      code: 'EMPTY_FRAME',
      severity: 'error',
      detail: `featureless frame (luma std=${stats.lumaStd}, edges=${stats.edgePct}%): the camera sees a wall, the inside of an object or empty space`,
    });
  }

  if (stats.meanLuma < 0.14 || stats.crushedPct > 55) {
    issues.push({
      code: 'TOO_DARK',
      severity: 'error',
      detail: `meanLuma=${stats.meanLuma} crushed=${stats.crushedPct}%`,
      measure: { meanLuma: stats.meanLuma, crushedPct: stats.crushedPct },
    });
  } else if (!isLowKeyLighting(lighting) && stats.meanLuma < 0.20) {
    issues.push({
      code: 'TOO_DARK',
      severity: 'warning',
      detail: `meanLuma=${stats.meanLuma} under ${lighting} lighting`,
      measure: { meanLuma: stats.meanLuma },
    });
  }

  if (stats.clippedPct > 35) {
    issues.push({
      code: 'CLIPPED_HIGHLIGHTS',
      severity: 'error',
      detail: `${stats.clippedPct}% pixels clipped`,
      measure: { clippedPct: stats.clippedPct },
    });
  } else if (stats.clippedPct > 18) {
    issues.push({
      code: 'CLIPPED_HIGHLIGHTS',
      severity: 'warning',
      detail: `${stats.clippedPct}% pixels clipped`,
      measure: { clippedPct: stats.clippedPct },
    });
  }

  if (!isInsert2d) {
    for (const s of stats.subjects || []) {
      if (!s.inFrame) continue;
      if (s.meanLuma < 0.12) {
        issues.push({
          code: 'SUBJECT_DARK',
          severity: 'warning',
          detail: `${s.id} meanLuma=${s.meanLuma}`,
          actorId: s.id,
          measure: { meanLuma: s.meanLuma },
        });
      }
      if (s.separation < 0.06 && s.contrast < 0.14) {
        issues.push({
          code: 'LOW_SUBJECT_CONTRAST',
          severity: 'warning',
          detail: `${s.id} separation=${s.separation} contrast=${s.contrast}`,
        });
      }
    }
  }

  return {
    ok: !issues.some((i) => i.severity === 'error'),
    issues,
  };
}
