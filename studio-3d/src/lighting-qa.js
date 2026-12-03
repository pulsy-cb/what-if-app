// Pure Real-Pixel Lighting, Exposure, Color & Subject-Contrast QA (browser-safe, no Node builtins)
import { isLowKeyLighting } from './cinema-lighting.js';
import { isLowSaturationLook } from './color-grade.js';

const round = (v, digits = 3) => Number(Number(v).toFixed(digits));
const luma255 = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Convert sRGB [0..255] to HSV (h in [0,360), s/v/chroma in [0,1]). */
export function rgbToHsv(r, g, b) {
  const rf = r / 255;
  const gf = g / 255;
  const bf = b / 255;
  const max = Math.max(rf, gf, bf);
  const min = Math.min(rf, gf, bf);
  const d = max - min;
  const s = max > 1e-6 ? d / max : 0;
  let h = 0;
  if (d > 1e-6) {
    if (max === rf) h = 60 * (((gf - bf) / d) % 6);
    else if (max === gf) h = 60 * ((bf - rf) / d + 2);
    else h = 60 * ((rf - gf) / d + 4);
    if (h < 0) h += 360;
  }
  return { h, s, v: max, chroma: d };
}

function srgbToLinear(c) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function labF(t) {
  return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
}

/** Convert sRGB [0..255] to CIE L*a*b* (D65 reference white). */
export function rgbToLab(r, g, b) {
  const rl = srgbToLinear(r);
  const gl = srgbToLinear(g);
  const bl = srgbToLinear(b);
  const x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047;
  const y = (rl * 0.2126729 + gl * 0.7151522 + bl * 0.0721750) / 1.00000;
  const z = (rl * 0.0193339 + gl * 0.1191920 + bl * 0.9503041) / 1.08883;
  const fx = labF(x);
  const fy = labF(y);
  const fz = labF(z);
  return {
    L: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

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

/**
 * Measure whole-frame saturation and hue diversity outside the 2D overlay/subtitle bands.
 */
export function measureFrameColor(rgba, width, height, { stride = 1, excludedBands = DETAIL_EXCLUDED_BANDS } = {}) {
  const step = Math.max(1, Math.floor(stride));
  const isExcluded = (y) => excludedBands.some(([a, b]) => y >= a * height && y < b * height);

  const sample = (useBands) => {
    const satHist = new Uint32Array(256);
    const hueBins = new Uint32Array(12);
    let total = 0;
    let satSum = 0;
    let chromaSum = 0;
    let chromatic = 0;
    for (let y = 0; y < height; y += step) {
      if (useBands && isExcluded(y)) continue;
      for (let x = 0; x < width; x += step) {
        const idx = (y * width + x) * 4;
        const { h, s, v, chroma } = rgbToHsv(rgba[idx], rgba[idx + 1], rgba[idx + 2]);
        satHist[Math.min(255, Math.max(0, Math.round(s * 255)))]++;
        satSum += s;
        chromaSum += chroma;
        if (chroma >= 0.08 && s >= 0.12 && v >= 0.10) {
          hueBins[Math.floor(h / 30) % 12]++;
          chromatic++;
        }
        total++;
      }
    }
    return { satHist, hueBins, total, satSum, chromaSum, chromatic };
  };

  let res = sample(true);
  if (res.total === 0) res = sample(false);
  if (res.total === 0) {
    return { satMean: 0, satP90: 0, chromaMean: 0, chromaticPct: 0, hueDiversity: 0, activeHueBins: 0 };
  }

  const satMean = round(res.satSum / res.total, 3);
  const satP90 = round(percentileFromHist(res.satHist, res.total, 0.90), 3);
  const chromaMean = round(res.chromaSum / res.total, 3);
  const chromaticPct = round((100 * res.chromatic) / res.total, 1);

  let activeHueBins = 0;
  let entropy = 0;
  if (res.chromatic > 0) {
    const minBinCount = Math.max(1, Math.min(res.chromatic * 0.04, res.total * 0.01));
    for (let b = 0; b < 12; b++) {
      const cnt = res.hueBins[b];
      if (cnt >= minBinCount) activeHueBins++;
      if (cnt > 0) {
        const p = cnt / res.chromatic;
        entropy -= p * Math.log(p);
      }
    }
  }
  const hueDiversity = chromaticPct < 4 || activeHueBins <= 1
    ? 0
    : round(Math.min(1, entropy / Math.log(12)), 3);

  return { satMean, satP90, chromaMean, chromaticPct, hueDiversity, activeHueBins };
}

export function measureFrameLighting(rgba, width, height, subjectBoxes = [], { stride = 1, excludedBands = DETAIL_EXCLUDED_BANDS } = {}) {
  const step = Math.max(1, Math.floor(stride));
  const isExcluded = (y) => excludedBands.some(([a, b]) => y >= a * height && y < b * height);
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
    let subjRAll = 0, subjGAll = 0, subjBAll = 0, subjSatAll = 0;
    let subjRClean = 0, subjGClean = 0, subjBClean = 0, subjSatClean = 0, subjCleanCount = 0;
    for (let y = y0; y <= y1; y++) {
      const bandSkip = isExcluded(y);
      for (let x = x0; x <= x1; x++) {
        const idx = (y * width + x) * 4;
        const r = rgba[idx];
        const g = rgba[idx + 1];
        const b = rgba[idx + 2];
        const lv = luma255(r, g, b);
        subjHist[Math.min(255, Math.max(0, Math.round(lv)))]++;
        subjSum += lv;
        subjCount++;
        const s = rgbToHsv(r, g, b).s;
        subjRAll += r; subjGAll += g; subjBAll += b; subjSatAll += s;
        if (!bandSkip) {
          subjRClean += r; subjGClean += g; subjBClean += b; subjSatClean += s; subjCleanCount++;
        }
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
    let bgRAll = 0, bgGAll = 0, bgBAll = 0;
    let bgRClean = 0, bgGClean = 0, bgBClean = 0, bgCleanCount = 0;
    for (let y = sy0; y <= sy1; y++) {
      const bandSkip = isExcluded(y);
      for (let x = sx0; x <= sx1; x++) {
        if (x >= x0 && x <= x1 && y >= y0 && y <= y1) continue;
        const idx = (y * width + x) * 4;
        const r = rgba[idx];
        const g = rgba[idx + 1];
        const b = rgba[idx + 2];
        const lv = luma255(r, g, b);
        surHist[Math.min(255, Math.max(0, Math.round(lv)))]++;
        surCount++;
        bgRAll += r; bgGAll += g; bgBAll += b;
        if (!bandSkip) {
          bgRClean += r; bgGClean += g; bgBClean += b; bgCleanCount++;
        }
      }
    }

    const surroundMedianLuma = surCount > 0 ? round(percentileFromHist(surHist, surCount, 0.5), 3) : subjMean;
    const separation = round(Math.abs(subjMean - surroundMedianLuma), 3);

    const useSubjClean = subjCleanCount >= subjCount * 0.2;
    const sDen = useSubjClean ? subjCleanCount : subjCount;
    const subjLab = rgbToLab(
      (useSubjClean ? subjRClean : subjRAll) / sDen,
      (useSubjClean ? subjGClean : subjGAll) / sDen,
      (useSubjClean ? subjBClean : subjBAll) / sDen
    );
    const subjSatMean = round((useSubjClean ? subjSatClean : subjSatAll) / sDen, 3);

    let subjectBgChromaDelta = 0;
    let subjectBgColorDelta = 0;
    if (surCount > 0) {
      const useBgClean = bgCleanCount >= surCount * 0.2;
      const bDen = useBgClean ? bgCleanCount : surCount;
      const bgLab = rgbToLab(
        (useBgClean ? bgRClean : bgRAll) / bDen,
        (useBgClean ? bgGClean : bgGAll) / bDen,
        (useBgClean ? bgBClean : bgBAll) / bDen
      );
      subjectBgChromaDelta = round(Math.hypot(subjLab.a - bgLab.a, subjLab.b - bgLab.b), 2);
      subjectBgColorDelta = round(Math.hypot(subjLab.L - bgLab.L, subjLab.a - bgLab.a, subjLab.b - bgLab.b), 2);
    }

    return {
      id: box.id,
      inFrame: true,
      meanLuma: subjMean,
      contrast: subjContrast,
      surroundMedianLuma,
      separation,
      subjectBgLumaDelta: separation,
      subjectBgChromaDelta,
      subjectBgColorDelta,
      satMean: subjSatMean,
    };
  });

  return {
    meanLuma,
    meanLuma255: round(meanLuma255, 1),
    clippedPct,
    crushedPct,
    ...measureSceneDetail(rgba, width, height, excludedBands),
    color: measureFrameColor(rgba, width, height, { stride, excludedBands }),
    subjects,
  };
}

/**
 * Evaluate lighting, exposure, subject contrast, and colour separation thresholds.
 */
export function evaluateLightingDiagnostics(stats, { lighting = 'day', look = 'vibrant', isInsert2d = false, hasOverlay = false, detectEmptyFrame = false } = {}) {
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

  const isCrushedDark = stats.meanLuma < 0.14 || stats.crushedPct > 55;
  const isBlownOut = stats.clippedPct > 35;

  if (isCrushedDark) {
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

  if (isBlownOut) {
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

  const lowKey = isLowKeyLighting(lighting);
  const lowSatLook = isLowSaturationLook(look);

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
      if (
        !isCrushedDark &&
        !isBlownOut &&
        Number.isFinite(s.subjectBgLumaDelta) &&
        Number.isFinite(s.subjectBgChromaDelta)
      ) {
        const lumaLim = lowKey ? 0.06 : 0.08;
        const chromaLim = (lowKey || lowSatLook) ? 8 : 10;
        const colorLim = (lowKey || lowSatLook) ? 10 : 12;
        const colorDelta = Number.isFinite(s.subjectBgColorDelta) ? s.subjectBgColorDelta : 99;
        if (s.subjectBgLumaDelta < lumaLim && s.subjectBgChromaDelta < chromaLim && colorDelta < colorLim) {
          issues.push({
            code: 'SUBJECT_BG_BLEND',
            severity: 'warning',
            actorId: s.id,
            detail: `${s.id} blends into background (lumaDelta=${s.subjectBgLumaDelta}, chromaDelta=${s.subjectBgChromaDelta}, colorDelta=${colorDelta})`,
            measure: {
              subjectBgLumaDelta: s.subjectBgLumaDelta,
              subjectBgChromaDelta: s.subjectBgChromaDelta,
              subjectBgColorDelta: colorDelta,
            },
          });
        }
      }
    }

    if (!isCrushedDark && !isBlownOut && stats.color && Number.isFinite(stats.color.satMean) && Number.isFinite(stats.color.satP90)) {
      const { satMean, satP90, hueDiversity, activeHueBins, chromaticPct } = stats.color;
      if (lowKey) {
        if (stats.meanLuma >= 0.25 && satMean < 0.04 && satP90 < 0.08) {
          issues.push({
            code: 'MONOCHROME_FRAME',
            severity: 'warning',
            detail: `flat monochrome frame under ${lighting} (satMean=${satMean}, satP90=${satP90}, hueDiversity=${hueDiversity})`,
            measure: { satMean, satP90, hueDiversity, activeHueBins, chromaticPct },
          });
        }
      } else {
        const isAchromatic = lowSatLook
          ? (satMean < 0.05 && satP90 < 0.09)
          : (satMean < 0.08 && satP90 < 0.14);
        const isSingleHueFlat =
          !lowSatLook &&
          satMean < 0.14 &&
          satP90 < 0.22 &&
          Number.isFinite(hueDiversity) &&
          hueDiversity < 0.12 &&
          (activeHueBins ?? 0) <= 1;

        if (isAchromatic || isSingleHueFlat) {
          issues.push({
            code: 'MONOCHROME_FRAME',
            severity: 'warning',
            detail: `monochrome/washed-out frame (satMean=${satMean}, satP90=${satP90}, hueDiversity=${hueDiversity}, activeHueBins=${activeHueBins})`,
            measure: { satMean, satP90, hueDiversity, activeHueBins, chromaticPct },
          });
        } else if (!lowSatLook && satMean < 0.11 && satP90 < 0.20) {
          issues.push({
            code: 'LOW_COLOR_SATURATION',
            severity: 'warning',
            detail: `desaturated frame (satMean=${satMean}, satP90=${satP90}, chromaticPct=${chromaticPct}%)`,
            measure: { satMean, satP90, hueDiversity, activeHueBins, chromaticPct },
          });
        }
      }
    }
  }

  return {
    ok: !issues.some((i) => i.severity === 'error'),
    issues,
  };
}
