// Phase B: what moves in a CozyClay scene, frame by frame, so the pieces that replace it move the same way.
// A CozyClay object moves in one of three ways (and its pose at frame f is, in order of precedence):
//   track    the take compiled a pose per frame for it (raw.objects[id]: a held ticket, a hinged door, a carried group root)
//   path     it travels a route (a car): a centripetal Catmull-Rom curve through its points, walked at `speed` m/s
//            (0 = the route fills the timeline), shaped by a timing envelope, leaned by marks, facing travel or not
//   carried  something above it in the parent chain moves, and it goes along rigidly
// What a replacing piece needs is the rigid motion D(f) = pose(f) · authored⁻¹: the placed model, wherever and however
// the dressing put it, is then D(f) · placed. Scale never rides (both poses are at the object's own scale).
import * as THREE from 'three';
import { readTiming, progressAt, monotoneAt } from './timing.mjs';
import { bonesWorld } from './retarget.mjs';

const DEG = Math.PI / 180, num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const f32 = (b64) => { const u = Uint8Array.from(Buffer.from(b64, 'base64')); return new Float32Array(u.buffer); };
const u8 = (b64) => Uint8Array.from(Buffer.from(b64, 'base64'));

// ── routes ──────────────────────────────────────────────────────────────────────────────────────────────────────
const SPACING = 0.05, MAX_STEPS = 400, MARK_GAP = 0.03, MAX_MARKS = 6, MAX_LEAN = 90;
const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
const lerp3 = (a, b, w) => ({ x: a.x + (b.x - a.x) * w, y: a.y + (b.y - a.y) * w, z: a.z + (b.z - a.z) * w });

/** A route in usable form, or null when it cannot describe travel (fewer than two distinct points). */
export function readRoute(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const points = [];
  for (const p of Array.isArray(raw.points) ? raw.points : []) {
    const q = { x: num(p?.x), y: Math.max(0, num(p?.y)), z: num(p?.z) }, last = points[points.length - 1];
    if (!last || dist(last, q) >= 1e-4) points.push(q);
  }
  if (points.length < 2) return null;
  const marks = [];
  for (const m of (Array.isArray(raw.marks) ? raw.marks : []).map((m) => (m && typeof m === 'object' ? { t: num(m.t, -1), bank: clamp(num(m.bank), -MAX_LEAN, MAX_LEAN), pitch: clamp(num(m.pitch), -MAX_LEAN, MAX_LEAN) } : { t: num(m, -1), bank: 0, pitch: 0 }))
    .filter((m) => m.t > MARK_GAP && m.t < 1 - MARK_GAP).sort((a, b) => a.t - b.t)) {
    if (m.t - (marks.length ? marks[marks.length - 1].t : 0) < MARK_GAP || marks.length >= MAX_MARKS) continue;
    marks.push(m);
  }
  const speed = num(raw.speed);
  return { points, marks, timing: readTiming(raw.timing), speed: speed > 0 ? clamp(speed, 0.01, 50) : 0, faceTravel: raw.faceTravel !== false, loop: raw.loop === true, extend: raw.extend === true };
}

/** Centripetal Catmull-Rom between p1 and p2 (Barry–Goldman pyramid), so tight corners neither loop nor overshoot. */
function centripetal(p0, p1, p2, p3, t) {
  const k = (a, b) => Math.max(Math.sqrt(dist(a, b)), 1e-6);
  const t1 = k(p0, p1), t2 = t1 + k(p1, p2), t3 = t2 + k(p2, p3), at = t1 + (t2 - t1) * t;
  const L = (a, b, ta, tb) => lerp3(a, b, tb - ta < 1e-12 ? 0 : (at - ta) / (tb - ta));
  const a1 = L(p0, p1, 0, t1), a2 = L(p1, p2, t1, t2), a3 = L(p2, p3, t2, t3);
  return L(L(a1, a2, 0, t2), L(a2, a3, t1, t3), t1, t2);
}
const heading = (a, b) => (Math.abs(b.x - a.x) < 1e-9 && Math.abs(b.z - a.z) < 1e-9 ? null : Math.atan2(b.x - a.x, b.z - a.z) / DEG);

/** The travelled curve, sampled every few centimetres, with arc lengths and the tangent heading at each sample. */
export function routeCurve(route) {
  const P = route.points, pts = [{ ...P[0] }];
  const mirror = (p, q) => ({ x: 2 * p.x - q.x, y: 2 * p.y - q.y, z: 2 * p.z - q.z });
  for (let i = 0; i + 1 < P.length; i++) {
    const c = [i > 0 ? P[i - 1] : mirror(P[i], P[i + 1]), P[i], P[i + 1], i + 2 < P.length ? P[i + 2] : mirror(P[i + 1], P[i])];
    const steps = clamp(Math.ceil(dist(P[i], P[i + 1]) / SPACING), 2, MAX_STEPS);
    for (let s = 1; s <= steps; s++) { const q = s === steps ? { ...P[i + 1] } : centripetal(...c, s / steps); pts.push({ x: q.x, y: Math.max(0, q.y), z: q.z }); }
  }
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  const headings = pts.map((_, i) => heading(pts[Math.max(0, i - 1)], pts[Math.min(pts.length - 1, i + 1)]));
  return { pts, cum, length: cum[cum.length - 1], headings };
}

const turnToward = (a, b, w) => (a === null ? b : b === null ? a : a + (((((b - a) % 360) + 540) % 360) - 180) * w);

function pointAt(route, curve, d) {
  const { pts, cum, length, headings } = curve, n = pts.length - 1;
  if (d <= 0) return { ...pts[0], heading: headings[0] };
  if (d >= length) {
    if (!route.extend) return { ...pts[n], heading: headings[n] };
    const prev = pts[n - 1], last = pts[n], step = dist(prev, last) || 1, over = d - length;           // past the end: same way, same speed
    return { x: last.x + ((last.x - prev.x) / step) * over, y: Math.max(0, last.y + ((last.y - prev.y) / step) * over), z: last.z + ((last.z - prev.z) / step) * over, heading: headings[n] };
  }
  let lo = 0, hi = n; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m; }
  const seg = cum[hi] - cum[lo], w = seg > 1e-9 ? (d - cum[lo]) / seg : 0;
  return { ...lerp3(pts[lo], pts[hi], w), heading: turnToward(headings[lo], headings[hi], w) };
}

/** Metres travelled at `frame` (absolute timeline frame) over a timeline of frameCount frames at fps. */
function travelled(route, curve, frame, { frameCount, fps }) {
  const F = Math.max(1, Math.round(num(frameCount, 1))), rate = Math.max(1, num(fps, 24));
  const sec = clamp(num(frame), 0, F - 1) / rate, speed = route.speed > 0 ? route.speed : curve.length / Math.max(1e-6, (F - 1) / rate);
  const window = curve.length / speed, u = sec / Math.max(1e-6, window);                  // the stretch of time the route is walked in
  if (route.loop && curve.length > 1e-9) return curve.length * progressAt(route.timing, u - Math.floor(u));
  if (u >= 1) return curve.length + (route.extend ? speed * (sec - window) : 0);
  return curve.length * progressAt(route.timing, u);
}

/** Where a route puts its object at `frame`: { x, y, z, rot (deg, null = keep its own), bank, pitch }, or null. */
export function routeAt(rawRoute, frame, timeline) {
  const route = readRoute(rawRoute); if (!route) return null;
  const curve = routeCurve(route); if (curve.length <= 1e-9) return null;
  const d = travelled(route, curve, frame, timeline), at = pointAt(route, curve, d);
  let bank = 0, pitch = 0;
  if (route.marks.some((m) => m.bank || m.pitch)) {
    const knots = [{ t: 0, bank: 0, pitch: 0 }, ...route.marks, { t: 1, bank: 0, pitch: 0 }], t = clamp(d / curve.length, 0, 1);
    bank = monotoneAt(knots, t, (k) => k.bank); pitch = monotoneAt(knots, t, (k) => k.pitch);
  }
  return { x: at.x, y: at.y, z: at.z, rot: route.faceTravel && at.heading !== null ? at.heading : null, bank, pitch };
}

// ── poses ───────────────────────────────────────────────────────────────────────────────────────────────────────
function compose(x, y, z, rx, ry, rz, o, order) {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx * DEG, ry * DEG, rz * DEG, order)), new THREE.Vector3(o.scaleX ?? 1, o.scaleY ?? 1, o.scaleZ ?? 1));
}
const authored = (o) => compose(num(o.x), num(o.y), num(o.z), num(o.rotX), num(o.rot), num(o.rotZ), o, 'XYZ');

/** The tracks the scene's takes compiled for its objects: id → { frames, pos, quat, vis?, hold? } (the take of whoever draws it). */
export function takeTracks(sceneDoc) {
  const out = new Map();
  for (const c of sceneDoc?.stage?.characters || []) {
    const raw = c.motionTake?.spec?.raw; if (!raw?.objects) continue;
    for (const [id, t] of Object.entries(raw.objects)) {
      const track = { frames: raw.frames, by: c.id };
      if (t.pos && t.quat) { track.pos = f32(t.pos); track.quat = f32(t.quat); }
      for (const k of ['vis', 'hold', 'world']) if (typeof t[k] === 'string') track[k] = u8(t[k]);
      if (!out.has(id) || (track.pos && !out.get(id).pos)) out.set(id, track);
    }
  }
  return out;
}

/**
 * Every object's rigid motion over the timeline. Returns { moving: [ids], delta(id, f) → Matrix4 | null, shown(id, f) → bool | null,
 * how(id) → 'track' | 'path' | 'carried' | null, notes }. delta is world-space: pose(f) · authored⁻¹.
 */
export function sceneMotions(sceneDoc, { frameCount, fps = 24 } = {}) {
  const objects = sceneDoc?.objects || [], byId = new Map(objects.map((o) => [o.id, o])), tracks = takeTracks(sceneDoc);
  const timeline = { frameCount: frameCount ?? sceneDoc?.shotDocument?.frameCount ?? 1, fps };
  const notes = [];
  const own = (o, f) => {                                                               // the object's own pose at f, or null
    const t = tracks.get(o.id);
    if (t?.pos) {
      const k = clamp(Math.round(f), 0, t.frames - 1);
      return new THREE.Matrix4().compose(new THREE.Vector3(t.pos[k * 3], t.pos[k * 3 + 1], t.pos[k * 3 + 2]), new THREE.Quaternion(t.quat[k * 4], t.quat[k * 4 + 1], t.quat[k * 4 + 2], t.quat[k * 4 + 3]), new THREE.Vector3(o.scaleX ?? 1, o.scaleY ?? 1, o.scaleZ ?? 1));
    }
    if (!o.path) return null;
    const at = routeAt(o.path, f, timeline); if (!at) return null;
    return compose(at.x, at.y, at.z, num(o.rotX) - at.pitch, at.rot ?? num(o.rot), num(o.rotZ) + at.bank, o, 'YXZ');
  };
  // a group (an empty) without a route of its own rides its nearest routed descendant — the car's empty goes where its
  // chassis drives, and so does everything else under the empty (breadth-first, first in record order, not on a character)
  const kids = new Map();
  for (const o of objects) if (typeof o.parent === 'string') (kids.get(o.parent) || kids.set(o.parent, []).get(o.parent)).push(o);
  const rides = new Map();
  const riddenBy = (o) => {
    if (o.renderer !== 'empty' || o.path || o.attach) return null;
    if (rides.has(o.id)) return rides.get(o.id);
    let level = [o], found = null; const seen = new Set([o.id]);
    while (level.length && !found) {
      const next = [];
      for (const n of level) for (const c of kids.get(n.id) || []) { if (seen.has(c.id)) continue; seen.add(c.id); next.push(c); if (!found && !c.attach && readRoute(c.path)) found = c; }
      level = next;
    }
    rides.set(o.id, found); return found;
  };
  const how = (o, seen = new Set()) => {
    if (!o || seen.has(o.id)) return null; seen.add(o.id);
    if (tracks.get(o.id)?.pos) return 'track';
    if (readRoute(o.path)) return 'path';
    if (riddenBy(o)) return 'path';
    if (o.attach) return null;                                                          // rides a character: its take track places it
    return how(byId.get(o.parent), seen) ? 'carried' : null;
  };
  const cache = new Map();
  const delta = (id, f, seen = new Set()) => {
    const o = byId.get(id); if (!o || seen.has(id)) return null; seen.add(id);
    const key = `${id}@${f}`; if (cache.has(key)) return cache.get(key);
    const mine = own(o, f), owner = !mine && riddenBy(o);
    const d = mine ? mine.multiply(authored(o).invert()) : owner ? delta(owner.id, f, new Set()) : (!o.attach && o.parent ? delta(o.parent, f, seen) : null);
    cache.set(key, d); return d;
  };
  const shown = (id, f) => { const t = tracks.get(id); return t?.vis ? t.vis[clamp(Math.round(f), 0, t.frames - 1)] === 1 : null; };
  for (const o of objects) if (o.attach && !tracks.get(o.id)?.pos) notes.push(`${o.name || o.id}: attached to a character without a compiled track — stays where it was authored`);
  const moving = objects.filter((o) => how(o)).map((o) => o.id);
  return { moving, delta, shown, how: (id) => how(byId.get(id)), object: (id) => byId.get(id), notes, timeline };
}

const r4 = (v) => Math.round(v * 1e4) / 1e4;

// ── holds ───────────────────────────────────────────────────────────────────────────────────────────────────────
// The recipe says who holds what, in which hand, from when to when (hold/carry … release/place, or until someone else takes
// it). The compiled track follows the CozyClay hand, which may not have reached the prop (then the prop rides wherever it
// was at the grab, sometimes half a metre away); another body's hand is elsewhere anyway. So a held prop is placed in the
// hand that plays it, at the recipe's offset under the palm, turned as the track turns it against the CozyClay hand.
const HAND = { R: 'right', L: 'left' };

/** id → [{ who (character id), side, from, to, at: [x,y,z] in the hand's frame, rel: [x,y,z,w] prop turn against the hand }] */
export function holdsOf(sceneDoc, tracks = takeTracks(sceneDoc)) {
  const chars = (sceneDoc?.stage?.characters || []).filter((c) => c.motionTake?.spec?.lowvis);
  const F = sceneDoc?.shotDocument?.frameCount ?? Infinity, keyToId = {}, events = [];
  for (const c of chars) keyToId[c.motionTake.spec.lowvis.as] = c.id;
  const seen = new Set();
  for (const c of chars) {
    const lv = c.motionTake.spec.lowvis, ties = lv.ties || {};
    for (const [key, list] of Object.entries(lv.spec || {})) for (const [f, verb, a] of list) {
      const id = ties[a?.prop] ?? a?.prop, tag = `${key}|${f}|${verb}|${a?.prop}`;
      if (!a?.prop || seen.has(tag) || !/^(hold|carry|release|place)$/.test(verb)) continue;
      seen.add(tag); events.push({ f, verb, id, who: keyToId[key], hand: a.hand, at: a.at });
    }
  }
  events.sort((x, y) => x.f - y.f);
  const out = {}, hands = {};
  for (const e of events.filter((x) => x.verb === 'hold' || x.verb === 'carry')) {
    const after = events.filter((x) => x.f > e.f && x.id === e.id && ((x.who === e.who && /release|place/.test(x.verb)) || (x.who !== e.who && /hold|carry/.test(x.verb))));
    const to = Math.min(F - 1, after.length ? (after[0].verb === 'release' || after[0].verb === 'place' ? after[0].f : after[0].f - 1) : F - 1);
    const side = HAND[e.hand] || 'right', bone = `${side[0].toUpperCase()}${side.slice(1)}Hand`;
    const c = chars.find((x) => x.id === e.who); if (!c || to <= e.f) continue;
    const t = tracks.get(e.id);
    let rel = [0, 0, 0, 1];
    if (t?.pos && c.motionTake.spec.raw?.rot) { const hw = (hands[`${c.id}|${bone}`] ??= bonesWorld(c.motionTake, [bone])[bone]), k = Math.min(e.f + 1, hw.length - 1), q = new THREE.Quaternion(...t.quat.slice(k * 4, k * 4 + 4)); rel = new THREE.Quaternion(...hw[k].q).invert().multiply(q).toArray().map(r4); }
    (out[e.id] ??= []).push({ who: c.id, side, from: e.f, to, at: (e.at || [0, 0, 0]).map(Number), rel });
  }
  return out;
}

/**
 * The motion of a dressed group (its members' ids, its main member): the driver is the main member if it moves, else the
 * moving member that moves most. → { driver, how, pos: [x,y,z per frame], quat: [x,y,z,w per frame], shown?: [0/1 per frame] } or null.
 */
export function groupMotion(group, motions, holds = {}) {
  const F = motions.timeline.frameCount, members = group.members || [];
  const movers = members.filter((id) => motions.how(id));
  if (!movers.length) return null;
  const travel = (id) => { const a = motions.delta(id, 0), b = motions.delta(id, F - 1); return a && b ? new THREE.Vector3().setFromMatrixPosition(b).distanceTo(new THREE.Vector3().setFromMatrixPosition(a)) + 1e-3 * movers.indexOf(id) : 0; };
  const driver = movers.includes(group.main) ? group.main : movers.sort((a, b) => travel(b) - travel(a))[0];
  const pos = [], quat = [], vis = [], p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  let anyVis = false;
  for (let f = 0; f < F; f++) {
    const d = motions.delta(driver, f) || new THREE.Matrix4(); d.decompose(p, q, s);
    pos.push(r4(p.x), r4(p.y), r4(p.z)); quat.push(r4(q.x), r4(q.y), r4(q.z), r4(q.w));
    const v = motions.shown(driver, f); if (v !== null) anyVis = true; vis.push(v === false ? 0 : 1);
  }
  const o = motions.object(driver), a = new THREE.Quaternion().setFromEuler(new THREE.Euler(num(o.rotX) * DEG, num(o.rot) * DEG, num(o.rotZ) * DEG, 'XYZ'));
  return { driver, how: motions.how(driver), pos, quat, ...(anyVis ? { shown: vis } : {}), authored: { pos: [num(o.x), num(o.y), num(o.z)], quat: a.toArray().map(r4) }, ...(holds[driver]?.length ? { held: holds[driver] } : {}) };
}
