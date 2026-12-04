// Phase D: the scene's light, as CozyClay's stage describes it (stage.lighting, stage.keyLight) and its light objects. Our
// own reading of the look those numbers make (checked against CozyClay's stageLook in a test):
//   the key        a sun where keyLight says, its colour or warmth, the only light that casts (softness widens its penumbra)
//   fill and rim   two fixed soft lights, scaled with the key and the look's fill
//   sky light      a hemisphere and an ambient, scaled by the look's ambient and lifted with the key; as envLight rises an
//                  environment map (a sky gradient, horizon to zenith, ground below, a glow toward the sun) takes over
//   air            linear fog from the haze, the sky colour behind, exposure on the tone mapping
//   practicals     the scene's lamps (point, spot, directional), at the object, physically fading (1/d²)
const HEX = /^#[0-9a-fA-F]{6}$/;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v, d, [a, b]) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, a, b) : d);
const col = (v, d) => (typeof v === 'string' && HEX.test(v) ? v : d);
const STAGE_GREY = '#232428', PRACTICAL_SCALE = 0.35;

/** stage.lighting with every field, in range; a missing one is the studio look's. */
export function readLighting(l = {}) {
  return {
    preset: l.preset ?? 'studio', sky: col(l.sky, null), skyTop: col(l.skyTop, null),
    ambient: num(l.ambient, 1, [0, 3]), hemiSky: col(l.hemiSky, '#ffffff'), hemiGround: col(l.hemiGround, '#5a5d64'),
    fill: num(l.fill, 1, [0, 3]), fog: num(l.fog, 0, [0, 1]), exposure: num(l.exposure, 1, [0.2, 3]),
    shadowSoftness: num(l.shadowSoftness, 0, [0, 1]), envLight: num(l.envLight, 0, [0, 2]), ao: num(l.ao, 0, [0, 1]),
    // an HDR map (a built-in, or a file the project carries as hdr-<hex>): its rotation about +y, its strength, and whether it is the backdrop
    hdr: typeof l.hdr === 'string' && /^(builtin:[a-z-]+|hdr-[0-9a-f]{32})$/.test(l.hdr) ? l.hdr : null,
    hdrRotation: typeof l.hdrRotation === 'number' && Number.isFinite(l.hdrRotation) ? Number((((((l.hdrRotation + 180) % 360) + 360) % 360) - 180).toFixed(3)) : 0,
    hdrIntensity: num(l.hdrIntensity, 1, [0, 4]), hdrBackground: typeof l.hdrBackground === 'boolean' ? l.hdrBackground : true,
  };
}
export function readKey(k = {}) {
  return { x: num(k.x, 6, [-30, 30]), y: num(k.y, 9, [0.5, 30]), z: num(k.z, 4, [-30, 30]), intensity: num(k.intensity, 0.9, [0, 4]), warmth: num(k.warmth, 0, [0, 1]), color: col(k.color, null) };
}

/** the sun's colour from its warmth: cool blue at 0, white at 0.5, warm orange at 1 */
export function warmthColor(w = 0.5) {
  const mix = (a, b, t) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) + (parseInt(b.slice(i, i + 2), 16) - parseInt(a.slice(i, i + 2), 16)) * t).toString(16).padStart(2, '0')).join('');
  const x = clamp(w ?? 0.5, 0, 1);
  return x < 0.5 ? mix('#ffffff', '#e8f0ff', (0.5 - x) * 2) : x > 0.5 ? mix('#ffffff', '#ffc27a', (x - 0.5) * 2) : '#ffffff';
}

/** where haze starts and ends (m): the far horizon at no haze, a few metres at full haze */
export const hazeRange = (fog) => ({ near: 2 + 53 * (1 - fog), far: 14 + 81 * (1 - fog) });

const lin = (h) => [1, 3, 5].map((i) => { const c = parseInt(h.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const skyBlend = (deg) => (deg <= 0 ? 0 : 1 - (1 - Math.min(1, deg / 60)) ** 2);
const r5 = (a) => a.map((v) => Number(v.toFixed(5)));

/** The environment map's recipe (linear RGB): sky scaled to carry the hemisphere's light, ground, a sun glow; null without envLight. */
export function envSpec(l, key, sky) {
  if (!(l.envLight > 0)) return null;
  const hz = lin(sky), zn = lin(l.skyTop ?? sky), target = luma(lin(l.hemiSky));
  let w = 0, ws = 0;
  for (let e = 0.5; e < 90; e++) { const c = Math.cos((e * Math.PI) / 180), t = skyBlend(e); w += luma(hz.map((v, i) => v + (zn[i] - v) * t)) * c; ws += c; }
  const mean = w / ws, [lo, hi] = mean > 1e-6 ? [hz.map((v) => (v * target) / mean), zn.map((v) => (v * target) / mean)] : [lin(l.hemiSky), lin(l.hemiSky)];
  const len = Math.hypot(key.x, key.y, key.z) || 1, kc = lin(key.color ?? '#ffffff'), share = 0.8 * (1 - 0.6 * l.shadowSoftness);
  return { horizon: r5(lo), zenith: r5(hi), ground: r5(lin(l.hemiGround)), sun: { direction: r5([key.x / len, key.y / len, key.z / len]), color: r5(kc.map((v) => (v * share * target) / (2 * 0.085) / (luma(kc) || 1))) } };
}

/** The look of a CozyClay stage: everything the player sets on its renderer, scene and lights. */
export function stageLook(stage = {}) {
  const l = readLighting(stage.lighting || {}), key = readKey(stage.keyLight || {});
  const sky = l.sky ?? STAGE_GREY, haze = hazeRange(l.fog), base = l.sky === null ? { near: 18, far: 54 } : hazeRange(0);
  const dim = key.intensity / 1.12, lift = Math.min(1, 0.35 + 0.65 * dim), skyLight = 0.9 * lift * l.ambient;
  return {
    sky, skyTop: l.skyTop, fog: { color: sky, near: Math.min(base.near, haze.near), far: Math.min(base.far, haze.far) },
    hemi: { sky: l.hemiSky, ground: l.hemiGround, intensity: skyLight * Math.max(0, 1 - l.envLight) },
    env: envSpec(l, key, sky), envIntensity: (skyLight * l.envLight) / Math.PI,
    ambient: 0.18 * lift * l.ambient,
    key: { pos: [key.x, key.y, key.z], color: key.color ?? warmthColor(key.warmth), intensity: key.intensity, shadowRadius: 1 + l.shadowSoftness * 7, shadowNormalBias: 0.02 + l.shadowSoftness * 0.08 },
    fill: { pos: [-6, 4, -4], color: '#eef2f4', intensity: 0.36 * dim * l.fill },
    rim: { pos: [2, 3, 9], color: '#ffffff', intensity: 0.22 * dim * l.fill },
    exposure: l.exposure, ao: l.ao,
    // the map lights the set as radiance × hdrIntensity × envLight, and shows behind it as radiance × hdrIntensity
    hdr: l.hdr ? { id: l.hdr, rotation: l.hdrRotation, intensity: l.hdrIntensity, background: l.hdrBackground, envIntensity: l.envLight * l.hdrIntensity } : null,
  };
}

/** The scene's own lamps: [{ id, type, pos, color, intensity, distance, decay, angle, penumbra, target, shadow, flicker }]. */
export function practicalLights(objects = []) {
  return objects.filter((o) => o.light && typeof o.light === 'object').map((o) => {
    const L = o.light, type = ['point', 'spot', 'directional'].includes(L.type) ? L.type : 'point', pos = [o.x ?? 0, o.y ?? 0, o.z ?? 0];
    const aim = L.aim && L.aim.id === undefined && Number.isFinite(L.aim.x) ? [L.aim.x, L.aim.y, L.aim.z] : null;
    return {
      id: o.id, name: o.name, type, pos, color: col(L.color, '#ffffff'), intensity: (Number(L.intensity) || 0) * (type === 'directional' ? 1 : PRACTICAL_SCALE),
      distance: Math.max(0, Number(L.range) || 0), decay: 2, angle: ((Number(L.angle) || 30) * Math.PI) / 180, penumbra: clamp(Number(L.softness) || 0, 0, 1),
      target: aim ?? [pos[0], pos[1] - 1, pos[2]], aimsAt: L.aim?.id ?? null, shadow: !!L.shadow, flicker: Number(L.flicker) || 0,
    };
  });
}
