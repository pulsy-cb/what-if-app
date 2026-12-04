// The built-in HDR environments a CozyClay stage can name (stage.lighting.hdr = "builtin:…"), drawn here by our own
// procedural recipes from what each one is described as (and where its brightest light is): equirectangular maps in linear
// RGB radiance. Rows run from straight down to straight up; columns go round the horizon with azimuth 0 = +x, +90 = +z.
// Pure arithmetic (no three.js), the same on every machine: the browser builds textures from it, node tests read it.
const RAD = Math.PI / 180;
const sat = (v) => Math.max(0, Math.min(1, v));
const ease = (v) => { const t = sat(v); return t * t * (3 - 2 * t); };
const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const plus = (o, c, w) => { if (w > 0) { o[0] += c[0] * w; o[1] += c[1] * w; o[2] += c[2] * w; } return o; };
const dirOf = (az, el) => [Math.cos(el * RAD) * Math.cos(az * RAD), Math.sin(el * RAD), Math.cos(el * RAD) * Math.sin(az * RAD)];
const azElOf = ([x, y, z]) => { const n = Math.hypot(x, y, z) || 1; return [Math.atan2(z, x) / RAD, Math.asin(y / n) / RAD]; };
/** a gaussian lobe of peak 1 around a direction, `width` degrees to 1/√e */
const lobe = (d, c, width) => { const cos = Math.min(1, d[0] * c[0] + d[1] * c[1] + d[2] * c[2]), a = Math.acos(cos) / RAD; return Math.exp(-(a * a) / (2 * width * width)); };
const wrap = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
/** a small deterministic generator (xorshift on 32 bits) */
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
/** a smooth closed curve round the horizon: a few sines with fixed random phases */
function ridge(seed, terms) { const r = rng(seed), w = terms.map(([k, a]) => [k, a, r() * 2 * Math.PI]); return (az) => w.reduce((t, [k, a, p]) => t + a * Math.sin(k * az * RAD + p), 0); }
const norm = (v) => { const n = Math.hypot(...v) || 1; return v.map((x) => x / n); };

// overcast field: a soft grey sky three times brighter overhead, a veiled sun back left, a tree line, a green field
const OVER = { sun: norm([-0.35, 0.66, -0.67]), trees: ridge(11, [[3, 0.35], [7, 0.3], [17, 0.25], [41, 0.18], [97, 0.12]]) };
function overcast(az, el, d) {
  if (el < 0) return lerp3([0.12, 0.15, 0.095], [0.08, 0.12, 0.05], ease(-el / 25)).map((v, i) => v * (1 + 0.04 * Math.sin(az * 7.3 + el * 3.1 + i)));
  const sky = [0.8, 0.83, 0.88].map((v) => (v * (1 + 2 * Math.sin(el * RAD))) / 3);
  plus(sky, [0.9, 0.85, 0.74], lobe(d, OVER.sun, 10));
  const top = 1.6 + OVER.trees(az);                                  // the tree line, ~0.5 to 3 degrees high
  return el < top ? lerp3(sky, [0.03, 0.045, 0.028], ease((top - el) / 0.3)) : sky;
}

// night street: a dark blue sky, a moon, a skyline of blocks with some windows lit, two sodium lamps (front right, back
// left) pooling warm light on wet asphalt
const LAMPS = [{ d: norm([0.72, 0.2, 0.66]), power: 1 }, { d: dirOf(-138, 13), power: 0.8 }], MOON = dirOf(-60, 48);
const BLOCKS = (() => { const r = rng(29), out = []; for (let a = -180; a < 180;) { const w = 5 + 9 * r(); out.push({ from: a, to: Math.min(180, a + w), roof: 3 + 12 * r() * (0.4 + 0.6 * r()), seed: Math.floor(r() * 1e6) }); a += w; } return out; })();
function night(az, el, d) {
  const out = el >= 0 ? lerp3([0.028, 0.03, 0.045], [0.004, 0.006, 0.017], Math.sqrt(el / 90)) : [0.006, 0.006, 0.008];
  if (el >= 0) {
    const b = BLOCKS.find((x) => az >= x.from && az < x.to) || BLOCKS[0];
    if (el < b.roof) {
      out.splice(0, 3, 0.007, 0.0072, 0.0105);
      const cx = (az - b.from) / 1.2, cy = el / 1.6, wx = cx - Math.floor(cx), wy = cy - Math.floor(cy);
      const lit = rng(b.seed + Math.floor(cx) * 131 + Math.floor(cy) * 7)();
      if (Math.abs(wx - 0.5) < 0.27 && Math.abs(wy - 0.5) < 0.25 && lit < 0.28) plus(out, lit < 0.18 ? [0.4, 0.29, 0.15] : [0.19, 0.21, 0.27], 1);
    }
    plus(out, [3.3, 3.5, 3.9], lobe(d, MOON, 0.35)); plus(out, [0.03, 0.035, 0.05], lobe(d, MOON, 7));
  } else {
    for (const l of LAMPS) {
      const [laz] = azElOf(l.d), off = wrap(az - laz);
      plus(out, [0.085, 0.048, 0.018], l.power * Math.exp(-(off * off) / (2 * 20 * 20)) * ease((-el - 2) / 10) * Math.exp(-Math.max(0, -el - 18) / 18));
      plus(out, [0.55, 0.3, 0.1], l.power * Math.exp(-(off * off) / 4) * ease(-el / 2) * Math.exp(el / 10));   // the streak on the wet road
    }
  }
  for (const l of LAMPS) { plus(out, [68, 37, 12].map((v) => v * l.power), lobe(d, l.d, 1)); plus(out, [0.9, 0.5, 0.17], l.power * lobe(d, l.d, 4)); }
  return out;
}

// studio softbox: a dark grey room, a big white softbox front left, a tall strip on the right, a soft panel overhead, a rim
// panel behind
const BOX = azElOf([-0.6, 0.4, 0.7]);
const PANELS = [{ az: BOX[0], el: BOX[1], w: 16, h: 12, c: [5, 4.9, 4.7] }, { az: 13, el: 15, w: 4, h: 22, c: [2.2, 2.3, 2.5] }, { az: -84, el: 19, w: 10, h: 14, c: [2, 2, 2] }];
function studio(az, el, d) {
  const out = el >= 0 ? [0.018, 0.018, 0.02] : lerp3([0.032, 0.032, 0.034], [0.022, 0.022, 0.024], ease(-el / 60));
  for (const p of PANELS) {
    const inside = ease((p.w - Math.abs(wrap(az - p.az)) * Math.cos(p.el * RAD)) / 1.5) * ease((p.h - Math.abs(el - p.el)) / 1.5);
    plus(out, p.c, inside * (p === PANELS[0] ? 0.93 + 0.07 * lobe(d, dirOf(p.az, p.el), 6) : 1));
  }
  return plus(out, [0.5, 0.5, 0.5], ease((el - 66) / 6));
}

const DRAW = { 'builtin:overcast-field': overcast, 'builtin:night-street': night, 'builtin:studio-softbox': studio };
export const BUILTIN_HDRS = Object.keys(DRAW);

/** a built-in map: { width, height, data: Float32Array RGBA linear, horizon: [r,g,b] (the ±3° band) } or null */
export function builtinHdr(id, width = 512, height = 256) {
  const draw = DRAW[id]; if (!draw) return null;
  const data = new Float32Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const el = ((row + 0.5) / height - 0.5) * 180;
    for (let col = 0; col < width; col++) {
      const az = ((col + 0.5) / width - 0.5) * 360, c = draw(az, el, dirOf(az, el)), i = (row * width + col) * 4;
      data[i] = Math.max(0, c[0]); data[i + 1] = Math.max(0, c[1]); data[i + 2] = Math.max(0, c[2]); data[i + 3] = 1;
    }
  }
  return { width, height, data, horizon: horizonOf({ width, height, data }) };
}

/** the mean colour of the band ±3° about the horizon: the colour the haze fades the ground into */
export function horizonOf({ width, height, data }) {
  const band = Math.max(1, Math.round((3 / 180) * height)), a = Math.max(0, Math.floor(height / 2) - band), b = Math.min(height, Math.ceil(height / 2) + band), s = [0, 0, 0];
  for (let row = a; row < b; row++) for (let i = row * width * 4; i < (row + 1) * width * 4; i += 4) { s[0] += data[i]; s[1] += data[i + 1]; s[2] += data[i + 2]; }
  return s.map((v) => v / ((b - a) * width));
}

/** the sky behind the set when the look has a top colour: horizon colour at and below the horizon, blending to the top */
export function gradientSky(sky, skyTop, width = 64, height = 128) {
  const lin = (h) => [1, 3, 5].map((i) => { const c = parseInt(h.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  const lo = lin(sky), hi = lin(skyTop), data = new Float32Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const el = ((row + 0.5) / height - 0.5) * 180, t = el <= 0 ? 0 : 1 - (1 - Math.min(1, el / 60)) ** 2, c = lerp3(lo, hi, t);
    for (let col = 0; col < width; col++) data.set([c[0], c[1], c[2], 1], (row * width + col) * 4);
  }
  return { width, height, data };
}
