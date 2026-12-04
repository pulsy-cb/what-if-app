// Speed over time along a route (an object's path now, the camera dolly in phase C), as CozyClay saves it:
// timing = { cuts: [{ t, d }], envelopes: [[v…] per segment] } or null. A cut pins "at normalized time t, be at normalized
// distance d"; between two pins the envelope is the speed profile (any scale: only its shape counts), and the distance
// covered by a segment is fixed by its pins, so a segment's progress is the running area under its envelope.
// Written from the save format and the behaviour it describes, then checked against CozyClay's own functions in a test.

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** The timing in a usable form: valid cuts strictly increasing in t and d, one envelope per segment; null = constant speed. */
export function readTiming(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const cuts = [];
  for (const c of Array.isArray(raw.cuts) ? raw.cuts : []) {
    const t = num(c?.t, NaN), d = num(c?.d, NaN), last = cuts[cuts.length - 1];
    if (t > 0 && t < 1 && d > 0 && d < 1 && (!last || (t > last.t + 1e-6 && d > last.d + 1e-6))) cuts.push({ t, d });
  }
  const envelopes = cuts.concat([null]).map((_, i) => {
    const e = Array.isArray(raw.envelopes?.[i]) ? raw.envelopes[i].map((v) => Math.max(0, num(v, 1))) : [];
    return e.length >= 2 && e.some((v) => v > 1e-9) ? e : [1, 1];
  });
  const flat = !cuts.length && envelopes.every((e) => e.every((v) => Math.abs(v - e[0]) < 1e-6));
  return flat ? null : { cuts, envelopes };
}

/** Fraction of an envelope's area covered from 0 to x (0..1), the envelope read as a polyline over [0, 1]. */
function areaUpTo(env, x) {
  const n = env.length - 1, p = clamp(x, 0, 1) * n, i = Math.min(n - 1, Math.floor(p)), f = p - i;
  let total = 0, upTo = 0;
  for (let k = 0; k < n; k++) total += (env[k] + env[k + 1]) / 2;
  if (total <= 1e-9) return clamp(x, 0, 1);
  for (let k = 0; k < i; k++) upTo += (env[k] + env[k + 1]) / 2;
  upTo += ((env[i] + (env[i] + (env[i + 1] - env[i]) * f)) / 2) * f;
  return upTo / total;
}

/** Normalized time u (0..1) → normalized distance (0..1). */
export function progressAt(timing, u) {
  const x = clamp(num(u), 0, 1);
  if (!timing) return x;
  const pins = [{ t: 0, d: 0 }, ...timing.cuts, { t: 1, d: 1 }];
  let s = 0; while (s < pins.length - 2 && x > pins[s + 1].t) s++;
  const a = pins[s], b = pins[s + 1], span = b.t - a.t;
  return a.d + (b.d - a.d) * areaUpTo(timing.envelopes[s], span > 1e-9 ? (x - a.t) / span : 1);
}

/** A monotone cubic through knots [{ t, v }] (harmonic tangents: no overshoot, flat at a local extremum). */
export function monotoneAt(knots, x, read = (k) => k.v) {
  const n = knots.length - 1, t = clamp(x, knots[0].t, knots[n].t);
  if (t <= knots[0].t) return read(knots[0]);
  if (t >= knots[n].t) return read(knots[n]);
  let i = 0; while (i < n - 1 && t > knots[i + 1].t) i++;
  const a = knots[i], b = knots[i + 1], h = b.t - a.t; if (h < 1e-9) return read(b);
  const sec = (p, q) => (read(q) - read(p)) / Math.max(q.t - p.t, 1e-9), d = sec(a, b);
  const harm = (p, q) => (p * q <= 0 ? 0 : (2 * p * q) / (p + q));
  const m0 = i > 0 ? harm(sec(knots[i - 1], a), d) : d, m1 = i < n - 1 ? harm(d, sec(b, knots[i + 2])) : d;
  const u = (t - a.t) / h, u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * read(a) + (u3 - 2 * u2 + u) * h * m0 + (-2 * u3 + 3 * u2) * read(b) + (u3 - u2) * h * m1;
}
