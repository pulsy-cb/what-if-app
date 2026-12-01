// Pure deterministic slow-motion / speed-ramp time-warping (browser & Node safe)

const MIN_SCALE = 0.05;
const MAX_SCALE = 3.0;
const DEFAULT_RAMP_SEC = 0.12;

function resolveTimeBound(secVal, fracVal, cutDur) {
  if (secVal !== undefined && secVal !== null) return Number(secVal);
  if (fracVal !== undefined && fracVal !== null) return Number(fracVal) * cutDur;
  return NaN;
}

/**
 * Normalize cut.speedEnvelope (object or array) into clamped segment descriptors.
 * @param {object|Array<object>|null|undefined} envelope
 * @param {number} cutDur
 * @returns {Array<{fromSec: number, toSec: number, scale: number, rampSec: number}>}
 */
export function normalizeSpeedEnvelope(envelope, cutDur) {
  if (!envelope) return [];
  const rawList = Array.isArray(envelope) ? envelope : [envelope];
  const safeDur = Math.max(1e-4, Number(cutDur) || 1e-4);
  const out = [];
  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object') continue;
    const scale = Number(raw.scale ?? 1);
    const rampSec = Math.max(0, Number(raw.rampSec ?? DEFAULT_RAMP_SEC) || 0);
    let fromSec = resolveTimeBound(raw.fromSec ?? raw.atLocalSec, raw.fromFrac ?? raw.atFrac, safeDur);
    if (!Number.isFinite(fromSec)) fromSec = 0;
    let toSec = resolveTimeBound(raw.toSec, raw.toFrac, safeDur);
    if (!Number.isFinite(toSec) && raw.durSec !== undefined && raw.durSec !== null) {
      toSec = fromSec + Number(raw.durSec);
    }
    if (!Number.isFinite(toSec)) toSec = safeDur;
    fromSec = Math.max(0, Math.min(safeDur, fromSec));
    toSec = Math.max(0, Math.min(safeDur, toSec));
    if (toSec <= fromSec + 1e-6) continue;
    out.push({
      fromSec,
      toSec,
      scale: Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale)),
      rampSec,
    });
  }
  return out;
}

/**
 * Validate cut.speedEnvelope strictly for timeline validation.
 * @param {object|Array<object>} envelope
 * @param {number} cutDur
 * @param {string} [context]
 */
export function validateSpeedEnvelope(envelope, cutDur, context = 'Cut') {
  if (envelope === undefined || envelope === null) return;
  if (typeof envelope !== 'object') {
    throw new Error(`${context}: speedEnvelope must be an object or array of segment objects`);
  }
  const list = Array.isArray(envelope) ? envelope : [envelope];
  const safeDur = Math.max(1e-4, Number(cutDur) || 1e-4);
  for (let i = 0; i < list.length; i++) {
    const seg = list[i];
    const at = `${context}: speedEnvelope[${i}]`;
    if (!seg || typeof seg !== 'object' || Array.isArray(seg)) {
      throw new Error(`${at} must be an object`);
    }
    const scale = Number(seg.scale);
    if (!Number.isFinite(scale) || scale < MIN_SCALE || scale > MAX_SCALE) {
      throw new Error(`${at}.scale must be in [${MIN_SCALE}, ${MAX_SCALE}]`);
    }
    if (seg.rampSec !== undefined && (!Number.isFinite(Number(seg.rampSec)) || Number(seg.rampSec) < 0)) {
      throw new Error(`${at}.rampSec must be >= 0`);
    }
    let fromSec = resolveTimeBound(seg.fromSec ?? seg.atLocalSec, seg.fromFrac ?? seg.atFrac, safeDur);
    if (!Number.isFinite(fromSec)) fromSec = 0;
    let toSec = resolveTimeBound(seg.toSec, seg.toFrac, safeDur);
    if (!Number.isFinite(toSec) && seg.durSec !== undefined && seg.durSec !== null) {
      toSec = fromSec + Number(seg.durSec);
    }
    if (!Number.isFinite(toSec)) toSec = safeDur;
    if (toSec <= fromSec) {
      throw new Error(`${at} must have toSec > fromSec (got ${fromSec}..${toSec})`);
    }
  }
}

function segmentFactorAt(seg, t) {
  if (t <= seg.fromSec || t >= seg.toSec) return 1.0;
  const maxRamp = Math.min(seg.rampSec, (seg.toSec - seg.fromSec) * 0.5);
  if (maxRamp <= 1e-6) return seg.scale;
  let w = 1.0;
  if (t < seg.fromSec + maxRamp) {
    const p = (t - seg.fromSec) / maxRamp;
    w = 0.5 - 0.5 * Math.cos(Math.PI * p);
  } else if (t > seg.toSec - maxRamp) {
    const p = (seg.toSec - t) / maxRamp;
    w = 0.5 - 0.5 * Math.cos(Math.PI * p);
  }
  return 1.0 + (seg.scale - 1.0) * w;
}

function instantaneousSpeed(segments, t) {
  let s = 1.0;
  for (let i = 0; i < segments.length; i++) {
    s *= segmentFactorAt(segments[i], t);
  }
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, s));
}

function integrateSpeed(segments, tEnd, steps) {
  if (tEnd <= 0) return 0;
  const n = Math.max(8, steps);
  const dt = tEnd / n;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += instantaneousSpeed(segments, (i + 0.5) * dt) * dt;
  }
  return sum;
}

/**
 * Evaluate deterministic warped visual time for a cut's speedEnvelope.
 * Audio/lip-sync/subtitles MUST remain on real wall-clock tSec; only visual motion uses warpedLocalT/warpedU.
 */
export function evalSpeedEnvelope(envelope, localT, cutDur, { steps = 64 } = {}) {
  const safeDur = Math.max(1e-4, Number(cutDur) || 1e-4);
  const clampedT = Math.max(0, Math.min(safeDur, Number(localT) || 0));
  const segments = normalizeSpeedEnvelope(envelope, safeDur);
  if (!segments.length) {
    return {
      speedScale: 1.0,
      warpedLocalT: clampedT,
      warpedDur: safeDur,
      warpedU: clampedT / safeDur,
      active: false,
    };
  }
  const warpedDur = Math.max(1e-4, integrateSpeed(segments, safeDur, steps));
  const warpedLocalT = Math.max(0, Math.min(warpedDur, integrateSpeed(segments, clampedT, steps)));
  return {
    speedScale: instantaneousSpeed(segments, clampedT),
    warpedLocalT,
    warpedDur,
    warpedU: Math.max(0, Math.min(1, warpedLocalT / warpedDur)),
    active: true,
  };
}
