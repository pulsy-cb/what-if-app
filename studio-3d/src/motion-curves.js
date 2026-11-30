/**
 * Dependency-free animation curves for beat anticipation, overshoot, recoil, and camera drift.
 */

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Back-out beat envelope: rises past 1.0 to (1 + overshoot) near 0.72 * blendInSec,
 * then settles smoothly back to 1.0 by 1.65 * blendInSec.
 */
export function computeBeatEnvelope(localTimeSec, blendInSec = 0.14, { overshoot = 0.14 } = {}) {
  if (localTimeSec < 0) return 0;
  if (blendInSec <= 0) return 1;
  if (localTimeSec === 0) return 0;

  const u = clamp(localTimeSec / blendInSec, 0, 1);
  const base = 1 - Math.pow(1 - u, 3);

  const humpStart = 0.35 * blendInSec;
  const humpSpan = 1.3 * blendInSec;
  let hump = 0;
  if (overshoot > 0 && localTimeSec >= humpStart && localTimeSec <= humpStart + humpSpan) {
    const hu = clamp((localTimeSec - humpStart) / humpSpan, 0, 1);
    const decay = Math.exp(-Math.max(0, localTimeSec - humpStart) * 4.5);
    hump = overshoot * Math.sin(hu * Math.PI) * decay;
  }
  return base + hump;
}

/**
 * Deterministic anticipation + overshoot + damped settle offsets for a beat transition.
 * Returns zero offsets outside [0, 0.36]s.
 */
export function evaluateBeatRecoilOffsets(beatAgeSec, { intensity = 1.0, isSeated = false, direction = 1 } = {}) {
  const k = clamp(intensity, 0, 2);
  if (k <= 0.001 || beatAgeSec < 0 || beatAgeSec > 0.36) {
    return { hipY: 0, spineX: 0, chestX: 0, chestY: 0, headX: 0 };
  }

  if (beatAgeSec <= 0.07) {
    const u = Math.sin((beatAgeSec / 0.07) * Math.PI * 0.5);
    return {
      hipY: isSeated ? 0 : -0.020 * k * u,
      spineX: 0.055 * k * u,
      chestX: 0.035 * k * u,
      chestY: 0,
      headX: 0.04 * k * u,
    };
  }

  const tau = (beatAgeSec - 0.07) / 0.29;
  const wave = Math.sin(tau * Math.PI * 1.5) * Math.exp(-tau * 3.8);
  return {
    hipY: isSeated ? 0 : 0.018 * k * wave,
    spineX: -0.065 * k * wave,
    chestX: -0.045 * k * wave,
    chestY: 0.045 * k * direction * wave,
    headX: -0.05 * k * wave,
  };
}

/**
 * Subtle organic handheld camera drift [dx, dy, rollDeg] for tense close-ups / OTS.
 */
export function getHandheldDriftOffset(tSec = 0, intensity = 1.0) {
  const k = Math.max(0, intensity);
  if (k <= 1e-5) return [0, 0, 0];
  const dx = (Math.sin(tSec * 1.15) * 0.65 + Math.sin(tSec * 2.35 + 1.1) * 0.35) * 0.012 * k;
  const dy = (Math.cos(tSec * 0.92 + 0.4) * 0.65 + Math.sin(tSec * 1.95) * 0.35) * 0.009 * k;
  const rollDeg = (Math.sin(tSec * 0.78 + 2.0) * 0.7 + Math.cos(tSec * 1.65) * 0.3) * 0.45 * k;
  return [dx, dy, rollDeg];
}
