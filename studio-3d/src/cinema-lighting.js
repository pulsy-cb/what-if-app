// Pure Cinema Lighting Presets, Moving Sun/Moon, Atmospheric Fog & Deterministic Practical Flicker (browser/Node-safe)
export {
  LOOK_GRADES,
  LOOK_GRADE_NAMES,
  LOOK_GRADE_MAP,
  isValidLookGrade,
  isLowSaturationLook,
  resolveLookGrade,
  resolveCutLook,
} from './color-grade.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;

export const LIGHTING_PRESET_NAMES = Object.freeze([
  'day',
  'afternoon',
  'overcast',
  'golden',
  'dusk',
  'night',
  'interior',
  'stage',
  'storm',
]);

const LOW_KEY_MODES = new Set(['night', 'dusk', 'stage', 'storm']);
const MOODY_FOG_MODES = new Set(['overcast', 'golden', 'dusk', 'night', 'stage', 'storm']);

export function isLowKeyLighting(mode) {
  return LOW_KEY_MODES.has(String(mode || '').toLowerCase());
}

function hexToRgb(hex) {
  const n = typeof hex === 'number' ? hex : parseInt(String(hex).replace(/^#/, ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function lerpHex(hexA, hexB, t) {
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  const r = Math.round(lerp(r1, r2, t));
  const g = Math.round(lerp(g1, g2, t));
  const b = Math.round(lerp(b1, b2, t));
  return (r << 16) | (g << 8) | b;
}

export const LIGHTING_PRESETS = Object.freeze({
  day: {
    bg: 0xe6f4fc,
    extBg: 0x9fd4f8,
    sky: { horizon: 0xd7ecfc, mid: 0x9fd4f8, zenith: 0x5ea5e6 },
    glass: 0xccecff,
    hemi: { sky: 0xffffff, ground: 0xd4ccc0, intensity: 1.05 },
    key: { pos: [3.4, 5.6, 3.2], color: 0xfff8ee, intensity: 1.45 },
    rim: { color: 0xdfeaff, intensity: 0.48 },
    fill: { color: 0xf6f8ff, intensity: 0.42 },
    fog: { color: 0xd7ecfc, near: 14, far: 48 },
    exposure: 1.05,
    nightLightsStrength: 0,
  },
  afternoon: {
    bg: 0xf8f0e2,
    extBg: 0xf8f0e2,
    sky: { horizon: 0xfde3bd, mid: 0xf4b686, zenith: 0x7c97cf },
    glass: 0xffebd0,
    hemi: { sky: 0xfffbf4, ground: 0xd4c7b8, intensity: 1.02 },
    key: { pos: [4.2, 4.4, 3.0], color: 0xfff0d8, intensity: 1.40 },
    rim: { color: 0xdce8ff, intensity: 0.46 },
    fill: { color: 0xfff5e8, intensity: 0.40 },
    fog: { color: 0xf6dfc2, near: 12, far: 42 },
    exposure: 1.05,
    nightLightsStrength: 0,
  },
  overcast: {
    bg: 0xd2dae4,
    extBg: 0xc7d0dc,
    sky: { horizon: 0xdbe2ec, mid: 0xb8c3d1, zenith: 0x8795a8 },
    glass: 0xd4deea,
    hemi: { sky: 0xe6edf5, ground: 0x8c929c, intensity: 1.35 },
    key: { pos: [1.8, 7.2, 2.2], color: 0xe8eef5, intensity: 0.78 },
    rim: { color: 0xd5e0f0, intensity: 0.38 },
    fill: { color: 0xdde5f0, intensity: 0.68 },
    fog: { color: 0xc7d0dc, near: 8, far: 30 },
    exposure: 1.06,
    nightLightsStrength: 0.15,
  },
  golden: {
    bg: 0xf5d6b0,
    extBg: 0xf0be8a,
    sky: { horizon: 0xffc685, mid: 0xf29f6b, zenith: 0x6783b8 },
    glass: 0xffd7a6,
    hemi: { sky: 0x9fb8e0, ground: 0x78563c, intensity: 0.85 },
    key: { pos: [7.5, 2.4, 3.2], color: 0xffb469, intensity: 1.75 },
    rim: { color: 0xffd296, intensity: 0.72 },
    fill: { color: 0xe6c2a0, intensity: 0.38 },
    fog: { color: 0xe8b282, near: 9, far: 34 },
    exposure: 1.08,
    nightLightsStrength: 0.25,
  },
  dusk: {
    bg: 0x3b4166,
    extBg: 0x32395e,
    sky: { horizon: 0xa87c96, mid: 0x454f7a, zenith: 0x161d38 },
    glass: 0x5c6996,
    hemi: { sky: 0x5d6fa6, ground: 0x342c3e, intensity: 0.78 },
    key: { pos: [-7.5, 1.9, -2.8], color: 0xff8e66, intensity: 1.05 },
    rim: { color: 0xff9e78, intensity: 0.65 },
    fill: { color: 0x6f7fa8, intensity: 0.32 },
    fog: { color: 0x3a4168, near: 7, far: 26 },
    exposure: 1.02,
    nightLightsStrength: 0.65,
  },
  night: {
    bg: 0x1a2648,
    extBg: 0x141e3a,
    sky: { horizon: 0x283868, mid: 0x162248, zenith: 0x090f24 },
    glass: 0x243a6b,
    hemi: { sky: 0x92ace6, ground: 0x455175, intensity: 0.68 },
    key: { pos: [-4.8, 5.2, 1.2], color: 0xb6d0ff, intensity: 0.68 },
    rim: { color: 0xb6d0ff, intensity: 0.42 },
    fill: { color: 0x9cb4e6, intensity: 0.30 },
    fog: { color: 0x1a2648, near: 6.5, far: 24 },
    exposure: 1.04,
    nightLightsStrength: 1.0,
  },
  interior: {
    bg: 0x3a322c,
    extBg: 0x3a322c,
    sky: { horizon: 0x4a4038, mid: 0x332c26, zenith: 0x1f1a17 },
    glass: 0x5e6d8c,
    hemi: { sky: 0xffe6c8, ground: 0x6b5849, intensity: 1.12 },
    key: { pos: [2.0, 3.6, 2.2], color: 0xffd6a3, intensity: 1.55 },
    rim: { color: 0xcfe2ff, intensity: 0.45 },
    fill: { color: 0xffe8cc, intensity: 0.65 },
    fog: { color: 0x2c2621, near: 8, far: 28 },
    exposure: 1.12,
    nightLightsStrength: 0.45,
  },
  stage: {
    bg: 0x0c0f18,
    extBg: 0x0a0d14,
    sky: { horizon: 0x161b2a, mid: 0x0e121d, zenith: 0x05070c },
    glass: 0x182033,
    hemi: { sky: 0x30384c, ground: 0x12141c, intensity: 0.34 },
    key: { pos: [1.2, 6.4, 2.0], color: 0xfff0d8, intensity: 2.15 },
    rim: { color: 0x9ec5ff, intensity: 0.85 },
    fill: { color: 0x485470, intensity: 0.18 },
    fog: { color: 0x0b0e16, near: 5.5, far: 18 },
    exposure: 1.06,
    nightLightsStrength: 0.85,
  },
  storm: {
    bg: 0x33415c,
    extBg: 0x2c3852,
    sky: { horizon: 0x485a7d, mid: 0x29354d, zenith: 0x121929 },
    glass: 0x3c4e70,
    hemi: { sky: 0x7b90b5, ground: 0x363e4f, intensity: 0.78 },
    key: { pos: [-5.0, 5.8, 2.0], color: 0xb8d0f2, intensity: 0.85 },
    rim: { color: 0xa8c8f5, intensity: 0.62 },
    fill: { color: 0x667896, intensity: 0.32 },
    fog: { color: 0x33415c, near: 6, far: 22 },
    exposure: 1.02,
    nightLightsStrength: 0.75,
    lightning: true,
  },
});

/**
 * Resolve full lighting recipe for a mode, supporting smooth nightMix ramp and per-cut overrides.
 */
export function resolveLightingRecipe(mode = 'day', { nightMix = 1, isExterior = false, override = null } = {}) {
  const keyName = LIGHTING_PRESETS[mode] ? mode : 'day';
  let base = LIGHTING_PRESETS[keyName];

  let resolved;
  if (keyName === 'night' && nightMix < 1) {
    const nm = clamp(Number(nightMix), 0, 1);
    const a = LIGHTING_PRESETS.afternoon;
    const b = LIGHTING_PRESETS.night;
    resolved = {
      bg: lerpHex(a.bg, b.bg, nm),
      extBg: lerpHex(a.extBg, b.extBg, nm),
      sky: {
        horizon: lerpHex(a.sky.horizon, b.sky.horizon, nm),
        mid: lerpHex(a.sky.mid, b.sky.mid, nm),
        zenith: lerpHex(a.sky.zenith, b.sky.zenith, nm),
      },
      glass: lerpHex(a.glass, b.glass, nm),
      hemi: {
        sky: lerpHex(a.hemi.sky, b.hemi.sky, nm),
        ground: lerpHex(a.hemi.ground, b.hemi.ground, nm),
        intensity: lerp(a.hemi.intensity, b.hemi.intensity, nm),
      },
      key: {
        pos: [
          lerp(a.key.pos[0], b.key.pos[0], nm),
          lerp(a.key.pos[1], b.key.pos[1], nm),
          lerp(a.key.pos[2], b.key.pos[2], nm),
        ],
        color: lerpHex(a.key.color, b.key.color, nm),
        intensity: lerp(a.key.intensity, b.key.intensity, nm),
      },
      rim: {
        color: lerpHex(a.rim.color, b.rim.color, nm),
        intensity: lerp(a.rim.intensity, b.rim.intensity, nm),
      },
      fill: {
        color: lerpHex(a.fill.color, b.fill.color, nm),
        intensity: lerp(a.fill.intensity, b.fill.intensity, nm),
      },
      fog: {
        color: lerpHex(a.fog.color, b.fog.color, nm),
        near: lerp(a.fog.near, b.fog.near, nm),
        far: lerp(a.fog.far, b.fog.far, nm),
        enabled: nm > 0.15 || isExterior,
      },
      exposure: lerp(a.exposure, b.exposure, nm),
      nightLightsStrength: lerp(a.nightLightsStrength, b.nightLightsStrength, nm),
      lightning: false,
    };
  } else {
    resolved = {
      bg: isExterior ? base.extBg : base.bg,
      extBg: base.extBg,
      sky: { ...base.sky },
      glass: base.glass,
      hemi: { ...base.hemi },
      key: { ...base.key, pos: [...base.key.pos] },
      rim: { ...base.rim },
      fill: { ...base.fill },
      fog: {
        ...base.fog,
        enabled: isExterior || MOODY_FOG_MODES.has(keyName),
      },
      exposure: base.exposure,
      nightLightsStrength: base.nightLightsStrength,
      lightning: !!base.lightning,
    };
  }

  if (override && typeof override === 'object') {
    if (Number.isFinite(Number(override.exposure))) resolved.exposure = Number(override.exposure);
    if (Array.isArray(override.keyPos) && override.keyPos.length === 3) {
      resolved.key.pos = override.keyPos.map(Number);
    }
    if (Number.isFinite(Number(override.keyIntensity))) resolved.key.intensity = Number(override.keyIntensity);
    if (override.keyColor !== undefined) resolved.key.color = hexToRgbNum(override.keyColor, resolved.key.color);
    if (override.fogEnabled !== undefined) resolved.fog.enabled = !!override.fogEnabled;
    if (Number.isFinite(Number(override.fogNear))) resolved.fog.near = Number(override.fogNear);
    if (Number.isFinite(Number(override.fogFar))) resolved.fog.far = Number(override.fogFar);
    if (override.fogColor !== undefined) resolved.fog.color = hexToRgbNum(override.fogColor, resolved.fog.color);
  }

  return resolved;
}

function hexToRgbNum(val, fallback) {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.trim())) {
    return parseInt(val.trim().slice(1), 16);
  }
  return fallback;
}

/**
 * Deterministic practical light flicker + on/off envelope (zero Math.random).
 */
export function evalLightFlicker(
  flickerSpec,
  tSec = 0,
  { seed = 0, onAtSec = null, offAtSec = null, fadeSec = 0.08 } = {}
) {
  let gate = 1.0;
  const fSec = Math.max(0.01, Number(fadeSec) || 0.08);
  if (onAtSec !== null && onAtSec !== undefined && Number.isFinite(Number(onAtSec))) {
    const dtOn = tSec - Number(onAtSec);
    if (dtOn < 0) return { mul: 0, useAltColor: false };
    gate *= clamp(dtOn / fSec, 0, 1);
  }
  if (offAtSec !== null && offAtSec !== undefined && Number.isFinite(Number(offAtSec))) {
    const dtOff = Number(offAtSec) - tSec;
    if (dtOff < 0) return { mul: 0, useAltColor: false };
    gate *= clamp(dtOff / fSec, 0, 1);
  }

  const t = Number(tSec) || 0;
  let mul = 1.0;
  let useAltColor = false;

  if (flickerSpec === 'candle') {
    mul = 1.0 + 0.08 * Math.sin(t * 7.3 + seed) + 0.06 * Math.sin(t * 13.7 + seed * 1.9) + 0.03 * Math.cos(t * 23.1);
  } else if (flickerSpec === 'neon') {
    const cycle = (t + seed) % 2.9;
    const dip = cycle > 2.35 && cycle < 2.52 ? 0.25 : 1.0;
    mul = dip * (0.94 + 0.06 * Math.sin(t * 48 + seed));
  } else if (flickerSpec === 'phone') {
    mul = 0.96 + 0.10 * Math.sin(t * 4.5 + seed) + 0.04 * Math.sin(t * 11.2);
  } else if (flickerSpec === 'police') {
    const phase = Math.floor((t + seed) * 4.2) % 2;
    useAltColor = phase === 1;
    mul = 0.85 + 0.35 * Math.abs(Math.sin((t + seed) * Math.PI * 4.2));
  } else if (flickerSpec === 'lightning') {
    const cyc = (t + seed * 0.3) % 3.4;
    if ((cyc >= 0.20 && cyc <= 0.30) || (cyc >= 0.42 && cyc <= 0.56)) {
      mul = 2.4;
    } else {
      mul = 1.0;
    }
  } else if (typeof flickerSpec === 'number' && Number.isFinite(flickerSpec) && flickerSpec > 0) {
    const amp = clamp(flickerSpec, 0, 1);
    mul = 1.0 + amp * 0.45 * Math.sin(t * 17 + seed);
  }

  return { mul: Number((mul * gate).toFixed(4)), useAltColor };
}
