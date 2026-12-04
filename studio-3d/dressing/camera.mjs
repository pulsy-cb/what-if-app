// Phase C: the shot cameras, frame by frame, as CozyClay's saved shots describe them. Written from what the save stores and
// how a camera crew behaves (the ideas CozyClay documents), checked against CozyClay's own buildShotCameraTracks in a test:
//   keys    framings at frames; between two keys the move runs in subject-centred coordinates (distance, azimuth, height,
//           eased apart, the shortest way round) with the lens in focal millimetres, eased as the key leaving says
//   rail    a dolly on a drawn rail (a centripetal curve on the floor): where it is follows the rail's schedule (its speed
//           envelope), the crane's height follows the dolly's progress through a critically damped spring, the operator
//           pans to the aim (a cast's chest or a set height, or the shot's subject) through a faster spring, leading a little
//           and never past what the lens can hold; a hand-set head angle and crane marks' turns go on top
//   follow  a steadicam behind the subject's smoothed travel direction, at the set distance
// Conventions: Y up, metres, look angles YXZ with yaw = atan2(-dx, -dz).
import { readTiming, progressAt, monotoneAt } from './timing.mjs';

const DEG = Math.PI / 180, PITCH_LIMIT = 85 * DEG, HEAD_PITCH_LIMIT = 89, HIPS_TO_CHEST = 0.35, PIVOT_Y = 1.3;
const clamp = (v, a, b) => Math.max(a, Math.min(v, b)), num = (v, d = 0) => (Number.isFinite(v) ? v : d);
const FOLLOW = { distance: 3, height: 1.6, response: 0.7, aimResponse: 0.35, lead: 0.25, aimHeight: 1.35, pitchOffsetDeg: 0, orbitOffsetDeg: 0, railStartMode: 'head', dirBlend: 0.05 };
const SENSORS = { super16: [12.52, 7.41], super35: [24.89, 18.66], fullFrame: [36, 24], '65mm': [52.63, 23.01] };

// ── lens ──
const gateHeight = (sensor, aspect) => { const [w, h] = SENSORS[sensor] || SENSORS.fullFrame; return Math.min(h, w / (aspect > 0 ? aspect : 16 / 9)); };
export const focalToFovDeg = (mm, sensor, aspect) => (2 * Math.atan(gateHeight(sensor, aspect) / (2 * mm))) / DEG;
const fovToFocal = (fovDeg, sensor, aspect) => gateHeight(sensor, aspect) / (2 * Math.tan((fovDeg * DEG) / 2));

// ── angles ──
export const aimAngles = (p, t) => ({ yaw: Math.atan2(-(t.x - p.x), -(t.z - p.z)), pitch: Math.atan2(t.y - p.y, Math.max(Math.hypot(t.x - p.x, t.z - p.z), 1e-6)) });
const arc = (a, b) => { let d = (b - a) % (2 * Math.PI); if (d > Math.PI) d -= 2 * Math.PI; if (d <= -Math.PI) d += 2 * Math.PI; return d; };
const offsetPitch = (pitch, deg) => clamp(pitch + clamp(num(deg), -170, 170) * DEG, -PITCH_LIMIT, PITCH_LIMIT);

// ── keys ──
const EASES = { easeInOut: (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2), linear: (t) => t, easeIn: (t) => t ** 3, easeOut: (t) => 1 - (1 - t) ** 3 };
function around(fr, anchor, film) {                         // a framing as seen from the subject: distance, azimuth, height, aimed point
  const dx = fr.pos.x - anchor.x, dz = fr.pos.z - anchor.z, r = Math.max(Math.hypot(dx, dz), 1e-6);
  const range = Math.max(Math.hypot(r, fr.pos.y - PIVOT_Y), 1e-6), cp = Math.cos(fr.pitch);
  const dir = { x: -Math.sin(fr.yaw) * cp, y: Math.sin(fr.pitch), z: -Math.cos(fr.yaw) * cp };
  return { r, az: Math.atan2(dx, dz), h: fr.pos.y, aim: { x: fr.pos.x + dir.x * range, y: fr.pos.y + dir.y * range, z: fr.pos.z + dir.z * range }, mm: fovToFocal(fr.fovDeg, film.sensor, film.aspect) };
}
export function keysAt(keys, subjectAt, f, film = {}) {
  if (!keys.length) return null;
  if (f <= keys[0].frame) return keys[0].framing;
  const last = keys[keys.length - 1]; if (f >= last.frame) return last.framing;
  const i = keys.findIndex((k, j) => j < keys.length - 1 && f <= keys[j + 1].frame), a = keys[i], b = keys[i + 1];
  const k = (EASES[a.ease] || EASES.easeInOut)(clamp((f - a.frame) / (b.frame - a.frame), 0, 1)), L = (x, y) => x + (y - x) * k;
  const from = subjectAt(a.frame), to = subjectAt(b.frame), A = around(a.framing, from, film), B = around(b.framing, to, film);
  const r = L(A.r, B.r), az = A.az + arc(A.az, B.az) * k;
  const pos = { x: L(from.x, to.x) + r * Math.sin(az), y: L(A.h, B.h), z: L(from.z, to.z) + r * Math.cos(az) };
  const pole = Math.abs(Math.cos(a.framing.pitch)) < 1e-10 || Math.abs(Math.cos(b.framing.pitch)) < 1e-10;
  const { yaw, pitch } = pole ? { yaw: a.framing.yaw + arc(a.framing.yaw, b.framing.yaw) * k, pitch: L(a.framing.pitch, b.framing.pitch) } : aimAngles(pos, { x: L(A.aim.x, B.aim.x), y: L(A.aim.y, B.aim.y), z: L(A.aim.z, B.aim.z) });
  const rollDeg = L(a.framing.rollDeg ?? 0, b.framing.rollDeg ?? 0);
  return { pos, yaw, pitch, fovDeg: focalToFovDeg(L(A.mm, B.mm), film.sensor, film.aspect), ...(rollDeg ? { rollDeg } : {}) };
}

// ── springs (critically damped; omega from the response time: ~98 % of a step in `response` seconds) ──
const omegaFor = (response) => 4.6 / Math.max(response, 0.05);
const spring = (x, v, target, w, dt) => { const nv = v + (w * w * (target - x) - 2 * w * v) * dt; return [x + nv * dt, nv]; };
function springSub(x, v, target, w, dt) { const n = Math.max(1, Math.ceil((w * dt) / 0.5)), h = dt / n; for (let i = 0; i < n; i++) { v += (w * w * (target - x) - 2 * w * v) * h; x += v * h; } return [x, v]; }

/** The operator's lead, kept within reach: pulled toward the subject past a share of the camera distance (a smooth knee). */
const knee = (x) => 1 / Math.sqrt(Math.sqrt(1 + x ** 4));
function framed(aim, subject, cam, lead, lensHalfTan) {
  const ex = aim.x - subject.x, ez = aim.z - subject.z, e = Math.hypot(ex, ez); if (e < 1e-9) return aim;
  const asked = Math.min(Math.max(0.25, num(lead)), 0.5), share = lensHalfTan > 0 ? Math.min(asked, 0.5 * lensHalfTan) : asked;
  const k = knee(e / (share * Math.max(Math.hypot(cam.x - subject.x, cam.z - subject.z), 1e-3)));
  return { ...aim, x: subject.x + ex * k, z: subject.z + ez * k };
}
function velocities(subject, fps) { let vx = 0, vz = 0; return subject.map((p, f) => { if (f > 0) { vx += ((p.x - subject[f - 1].x) * fps - vx) * 0.25; vz += ((p.z - subject[f - 1].z) * fps - vz) * 0.25; } return { x: vx, z: vz }; }); }

// ── rail ──
/** The rail as travelled: a centripetal Catmull-Rom on the floor through the drawn points (ends held), sampled every 5 cm. */
export function railOf(points) {
  const cps = (points || []).filter((p, i, a) => i === 0 || Math.hypot(p.x - a[i - 1].x, p.z - a[i - 1].z) > 1e-6);
  if (cps.length < 2) return null;
  const pts = [cps[0]], d = (a, b) => Math.hypot(b.x - a.x, b.z - a.z);
  for (let i = 0; i < cps.length - 1; i++) {
    const p0 = cps[Math.max(i - 1, 0)], p1 = cps[i], p2 = cps[i + 1], p3 = cps[Math.min(i + 2, cps.length - 1)], seg = d(p1, p2);
    const t1 = Math.sqrt(d(p0, p1)) || 1e-6, t2 = t1 + Math.sqrt(seg), t3 = t2 + Math.sqrt(d(p2, p3)) || t2 + 1e-6;   // knots by the square root of the spans
    const steps = Math.max(2, Math.ceil(seg / 0.05));
    for (let s = 1; s <= steps; s++) {
      const t = t1 + ((t2 - t1) * s) / steps, L = (a, b, ta, tb) => { const w = tb - ta < 1e-9 ? 0 : (t - ta) / (tb - ta); return { x: a.x + (b.x - a.x) * w, z: a.z + (b.z - a.z) * w }; };
      const a1 = L(p0, p1, 0, t1), a2 = L(p1, p2, t1, t2), a3 = L(p2, p3, t2, t3);
      pts.push(L(L(a1, a2, 0, t2), L(a2, a3, t1, t3), t1, t2));
    }
  }
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + d(pts[i - 1], pts[i]));
  return { pts, cum, length: cum[cum.length - 1] };
}
function railAt(rail, s) {
  const t = clamp(s, 0, rail.length); let lo = 0, hi = rail.cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (rail.cum[m] <= t) lo = m; else hi = m; }
  const span = rail.cum[hi] - rail.cum[lo], w = span < 1e-9 ? 0 : (t - rail.cum[lo]) / span;
  return { x: rail.pts[lo].x + (rail.pts[hi].x - rail.pts[lo].x) * w, z: rail.pts[lo].z + (rail.pts[hi].z - rail.pts[lo].z) * w };
}
const cranePts = (c) => (Array.isArray(c?.points) && c.points.length >= 2 ? c.points : Number.isFinite(c?.start) && Number.isFinite(c?.end) ? [{ t: 0, height: c.start }, { t: 1, height: c.end }] : null);

/** Which frames of the shot (relative) the rail runs: the whole shot, an authored range (at least 10 frames), or none. */
export function railSchedule(railFollow, rail, frames) {
  if (!rail) return null;
  if (frames < 10) return null;
  if (!railFollow) return [0, frames - 1];
  if (railFollow.mode !== 'range' || !Number.isFinite(railFollow.startFrame) || !Number.isFinite(railFollow.endFrame)) return null;
  let a = clamp(Math.round(railFollow.startFrame), 0, frames - 1), b = clamp(Math.round(railFollow.endFrame), 0, frames - 1);
  if (a > b) return null;
  if (b - a < 9) { b = Math.min(frames - 1, a + 9); a = Math.max(0, b - 9); }
  return [a, b];
}

function railTrack(subject, fps, rail, p) {
  const dt = 1 / Math.max(fps, 1), vel = velocities(subject, fps), w = omegaFor(p.response), wa = omegaFor(p.aimResponse);
  const step = Math.max(rail.length / Math.max(rail.pts.length - 1, 1), 1e-3), n = subject.length, timing = readTiming(p.dollyTiming);
  const crane = cranePts(p.craneHeight), heightAt = (s) => (crane ? monotoneAt(crane, clamp(s / rail.length, 0, 1), (k) => k.height) : p.height);
  const err = (s, q) => { const r = railAt(rail, s); return Math.abs(Math.hypot(r.x - q.x, r.z - q.z) - p.distance); };
  const best = (s0, q, win, tax) => { let b = s0, be = err(s0, q); for (let ds = step; ds <= win; ds += step) for (const c of [s0 + ds, s0 - ds]) { if (c < 0 || c > rail.length) continue; const e = err(c, q) + tax * Math.max(0, s0 - c); if (e < be - 1e-9) { be = e; b = c; } } return b; };
  let s = 0;
  if (p.railStartMode === 'nearest') { let nb = 0, nd = Infinity; rail.pts.forEach((q, i) => { const dd = Math.hypot(q.x - subject[0].x, q.z - subject[0].z); if (dd < nd) { nd = dd; nb = rail.cum[i]; } }); s = best(nb, subject[0], rail.length, 0); }
  let c = 0, cv = 0, ahead = s, y = heightAt(s), vy = 0, ax = subject[0].x, az = subject[0].z, avx = 0, avz = 0;
  const out = [];
  for (let f = 0; f < n; f++) {
    if (f > 0) {
      const u = f / Math.max(n - 1, 1), asked = rail.length * progressAt(timing, u), near = best(asked, subject[f], 2.5, 0);
      // the dolly is where its schedule puts it; a distance correction (sprung, bounded by the schedule's own speed, faded
      // out at both ends, never backwards) only refines the middle of the move — none when the shot aims at a cast
      const speed = (asked - rail.length * progressAt(timing, (f - 1) / Math.max(n - 1, 1))) / dt, reach = Math.max(0, speed) / (w + Math.PI / ((n - 1) * dt));
      [c, cv] = springSub(c, cv, clamp((near - asked) * clamp(p.distanceInfluence, 0, 1), -reach, reach), w, dt);
      const want = Math.min(rail.length, Math.max(0, asked + c * Math.sin(Math.PI * u) ** 2)), gap = want - (s - ahead);
      const next = !(ahead > 0) ? Math.max(s, want) : gap > 0 ? Math.min(rail.length, Math.max(want, s + gap * Math.exp((-w * dt * ahead) / gap))) : s;
      ahead = next - want; s = next;
      [y, vy] = spring(y, vy, heightAt(s), w, dt);
      [ax, avx] = spring(ax, avx, subject[f].x + vel[f].x * p.lead, wa, dt);
      [az, avz] = spring(az, avz, subject[f].z + vel[f].z * p.lead, wa, dt);
    }
    const r = railAt(rail, s), pos = { x: r.x, y, z: r.z };
    const { yaw, pitch } = aimAngles(pos, framed({ x: ax, y: p.aimPerFrame ? subject[f].y ?? p.aimHeight : p.aimHeight, z: az }, subject[f], pos, p.lead, p.lensHalfTan));
    out.push({ pos, yaw, pitch: offsetPitch(pitch, p.pitchOffsetDeg), s });
  }
  return out;
}

function withHead(sample, head, crane, progress) {
  const pts = crane?.points, turns = Array.isArray(pts) && pts.some((q) => q.yawDeg || q.pitchDeg);
  const turn = turns ? { yawDeg: monotoneAt(pts, clamp(progress, 0, 1), (q) => q.yawDeg ?? 0), pitchDeg: monotoneAt(pts, clamp(progress, 0, 1), (q) => q.pitchDeg ?? 0) } : null;
  if (!head && !turn) return sample;
  const own = head?.follow === false;
  const yaw = (own ? 0 : sample.yaw) + ((head?.yawDeg ?? 0) + (turn?.yawDeg ?? 0)) * DEG;
  const pitch = (own ? 0 : sample.pitch) + ((head?.pitchDeg ?? 0) + (turn?.pitchDeg ?? 0)) * DEG;
  return { ...sample, yaw, pitch: clamp(pitch, -HEAD_PITCH_LIMIT * DEG, HEAD_PITCH_LIMIT * DEG) };
}

// ── follow ──
function followTrack(subject, fps, p) {
  const dt = 1 / Math.max(fps, 1), vel = velocities(subject, fps), w = omegaFor(p.response), wa = omegaFor(p.aimResponse);
  let dir = p.initialDir && Math.hypot(p.initialDir.x, p.initialDir.z) > 1e-6 ? norm(p.initialDir) : null, vx = 0, vz = 0;
  const dirs = subject.map((q, f) => {
    if (f > 0) { vx += ((q.x - subject[f - 1].x) * fps - vx) * p.dirBlend; vz += ((q.z - subject[f - 1].z) * fps - vz) * p.dirBlend; }
    if (Math.hypot(vx, vz) > 0.15) dir = norm({ x: vx, z: vz });
    if (!dir) { for (let k = f + 1; k < subject.length; k++) { const dx = subject[k].x - q.x, dz = subject[k].z - q.z; if (Math.hypot(dx, dz) > 0.05) { dir = norm({ x: dx, z: dz }); break; } } dir ||= { x: 0, z: 1 }; }
    return dir;
  });
  const o = p.orbitOffsetDeg * DEG, offs = dirs.map((d) => ({ x: -d.x * Math.cos(o) + d.z * Math.sin(o), z: -d.x * Math.sin(o) - d.z * Math.cos(o) }));
  let px = subject[0].x + offs[0].x * p.distance, pz = subject[0].z + offs[0].z * p.distance, py = p.height, cvx = 0, cvz = 0, vy = 0, ax = subject[0].x, az = subject[0].z, avx = 0, avz = 0;
  const pace = (f) => { const st = (i) => { const k = Math.min(Math.max(1, i), subject.length - 1); return k > 0 ? Math.hypot(subject[k].x - subject[k - 1].x, subject[k].z - subject[k - 1].z) / dt : 0; }; const a = st(f - 1), b = st(f), c = st(f + 1); return Math.max(Math.min(a, b), Math.min(Math.max(a, b), c)); };
  return subject.map((q, f) => {
    if (f > 0) {
      const ox = px, oz = pz, ahead = Math.hypot(vel[f].x, vel[f].z) * dt, lag = 2 / w - dt * (1 - knee(ahead / (0.25 * Math.max(p.distance, 1e-3))));
      const tx = q.x + offs[f].x * p.distance + vel[f].x * lag, tz = q.z + offs[f].z * p.distance + vel[f].z * lag;
      cvx += (w * w * (tx - px) - 2 * w * cvx) * dt; cvz += (w * w * (tz - pz) - 2 * w * cvz) * dt;
      const cap = Math.max(2.8, 2 * Math.min(Math.hypot(vel[f].x, vel[f].z), pace(f))), sp = Math.hypot(cvx, cvz);
      if (sp > cap) { cvx *= cap / sp; cvz *= cap / sp; }
      px += cvx * dt; pz += cvz * dt;
      let dx = px - q.x, dz = pz - q.z; const r = Math.hypot(dx, dz);
      if (r < 1e-6) { dx = offs[f].x; dz = offs[f].z; } else { dx /= r; dz /= r; }
      px = q.x + dx * p.distance; pz = q.z + dz * p.distance; cvx = (px - ox) / dt; cvz = (pz - oz) / dt;
      [py, vy] = spring(py, vy, p.height, w, dt);
      [ax, avx] = spring(ax, avx, q.x + vel[f].x * p.lead, wa, dt);
      [az, avz] = spring(az, avz, q.z + vel[f].z * p.lead, wa, dt);
    }
    const pos = { x: px, y: py, z: pz }, { yaw, pitch } = aimAngles(pos, framed({ x: ax, y: p.aimHeight, z: az }, q, pos, p.lead, p.lensHalfTan));
    return { pos, yaw, pitch: offsetPitch(pitch, p.pitchOffsetDeg) };
  });
}
const norm = (v) => { const l = Math.hypot(v.x, v.z) || 1; return { x: v.x / l, z: v.z / l }; };

/**
 * Every frame of a shot's camera: [{ pos: {x,y,z}, yaw, pitch, fovDeg?, rollDeg? }] for frames startFrame..endFrame, plus notes.
 * aimAt(id, f) → a cast member's aim point {x,y,z} (chest); subjectAt(f) → the shot subjects' centre {x,y,z} or null;
 * yawDeg → the heading of the shot's first subject (where a follow camera starts behind).
 */
export function shotCamera(shot, { fps = 24, film = {}, aimAt, subjectAt, fovDeg = 45, yawDeg = 0, bodyAt = null }) {
  const cam = shot.camera || {}, mode = ['keys', 'follow', 'rail'].includes(cam.mode) ? cam.mode : 'keys', notes = [];
  const from = shot.startFrame, to = shot.endFrame, n = to - from + 1, keys = [...(shot.cameraKeys || [])].sort((a, b) => a.frame - b.frame);
  const ground = (f) => subjectAt(f) || { x: 0, z: 0 };
  const keyed = (f) => keysAt(keys, ground, f, film);
  const p = { ...FOLLOW, ...(cam.followCam || {}) };
  p.initialDir = { x: Math.sin(yawDeg * DEG), z: Math.cos(yawDeg * DEG) };           // the way the first subject faces
  const rail = mode === 'rail' && Array.isArray(cam.cameraRail) && cam.cameraRail.length >= 2 ? railOf(cam.cameraRail) : null;
  const lensDeg = rail && cam.focalMm > 0 ? focalToFovDeg(cam.focalMm, film.sensor, film.aspect) : null;
  p.lensHalfTan = Math.tan(((lensDeg ?? fovDeg) * DEG) / 2) * (film.aspect > 0 ? film.aspect : 16 / 9);
  p.craneHeight = cam.craneHeight ?? (rail ? { points: [{ t: 0, height: p.height }, { t: 1, height: p.height }] } : null);
  p.dollyTiming = cam.dollyTiming;
  const frames = Array.from({ length: n }, (_, i) => keyed(from + i));
  const subject = Array.from({ length: n }, (_, i) => subjectAt(from + i));
  if (mode === 'follow') {
    if (subject.some((q) => !q)) { notes.push('follow camera without a subject: its keys hold'); return { frames, notes }; }
    // the body held in the picture (its joints, posed): the camera turns and, if it must, backs away
    const held = bodyAt ? holdBody(followTrack(subject, fps, p), frames.map((_, i) => bodyAt(from + i)), { fovDeg, aspect: film.aspect, dolly: true, fps }) : followTrack(subject, fps, p);
    if (!bodyAt) notes.push('follow camera: no posed body to hold in the picture');
    held.forEach((smp, i) => { frames[i] = { ...smp, fovDeg: frames[i]?.fovDeg ?? fovDeg }; });
    return { frames, notes };
  }
  if (mode !== 'rail') return { frames, notes };
  const sched = railSchedule(cam.railFollow, rail, n);
  if (!rail || rail.length < 1e-6 || !sched) { notes.push('rail camera without a usable rail or schedule: its keys hold'); return { frames, notes }; }
  if (cam.aimTake) notes.push('rail camera with a recorded aim (aimTake): not played, the aim is computed');
  const [a, b] = sched, len = b - a + 1;
  const aimed = cam.aim ? Array.from({ length: len }, (_, i) => {
    if (cam.aim.point) return cam.aim.point;
    const pts = (cam.aim.ids || []).map((id) => aimAt(id, from + a + i)); if (!pts.length || pts.some((q) => !q)) return null;
    const m = (k) => pts.reduce((t, q) => t + q[k], 0) / pts.length; return { x: m('x'), y: cam.aim.height ?? m('y'), z: m('z') };
  }) : null;
  const aim = aimed?.every(Boolean) ? aimed : null, follows = cam.head?.follow !== false, part = subject.slice(a, b + 1);
  if (follows && ((cam.aim?.picked && !aim) || (!aim && part.some((q) => !q)))) { notes.push('rail camera aimed at nobody: its keys hold'); return { frames, notes }; }
  const lone = !aim && part.some((q) => !q);
  const track = aim ? railTrack(aim, fps, rail, { ...p, aimPerFrame: true, distanceInfluence: 0, pitchOffsetDeg: 0 })
    : railTrack(lone ? part.map(() => ({ ...rail.pts[0] })) : part, fps, rail, { ...p, distanceInfluence: lone ? 0 : 0.35 });
  // the lens and roll, then (a rail that follows its subject without an aim) the body held in the picture by turning only, then the hand angle
  let framed = track.map((smp) => ({ ...smp, ...(lensDeg ? { fovDeg: lensDeg } : {}), ...(cam.rollDeg ? { rollDeg: cam.rollDeg } : {}) }));
  if (!aim && follows && bodyAt) framed = holdBody(framed, framed.map((_, i) => bodyAt(from + a + i)), { fovDeg, aspect: film.aspect, dolly: false, fps });
  framed.forEach((smp, i) => { frames[a + i] = { ...withHead(smp, cam.head, cam.craneHeight, smp.s / rail.length), fovDeg: lensDeg ?? frames[a + i]?.fovDeg ?? fovDeg, ...(cam.rollDeg ? { rollDeg: cam.rollDeg } : {}) }; });
  return { frames, notes };
}

/** A cast member's aim point from its retargeted take (world): its chest, the hips plus a share of its body. */
export function chestOf(take, f) {
  const i = clamp(Math.round(f), 0, take.frames - 1);
  return { x: take.root[i][0], y: take.hipsY[i] + HIPS_TO_CHEST * (take.bodyScale ?? 1), z: take.root[i][1] };
}

// ── keeping the body in the picture (CozyClay's holdBody, our own implementation) ──────────────────────────────────
// A follow or a following rail aims at one point of the subject (its chest), so a stride, a crouch, a seat or a raised
// arm can leave the frame. Each frame is looked at with the body as posed (its joints): the camera turns (pan, tilt) only
// as far as the joints need to be inside 92 % of the half frame, and — where it may move (a follow) and the body is too big
// for the lens at that distance — backs away from the body along the floor. The corrections are eased over ±0.4 s (the
// largest nearby need, then averaged, so the camera glides out and back), each frame that can hold its joints is then
// made to, and a frame that cannot takes the mean turn of the frames around it.
const HOLD = { margin: 0.92, step: 0.04, maxSteps: 80, aimIter: 12, restIter: 60, near: 0.05, pitchLimit: 1.5 };
const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** the joints' box in normalised picture coordinates for a camera { pos, yaw, pitch }, or null when one is behind it */
export function pictureBox(cam, pts, lens) {
  const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  const fw = [-sy * cp, sp, -cy * cp], rt = [cy, 0, -sy], up = [rt[1] * fw[2] - rt[2] * fw[1], rt[2] * fw[0] - rt[0] * fw[2], rt[0] * fw[1] - rt[1] * fw[0]];
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y, z] of pts) {
    const d = [x - cam.pos.x, y - cam.pos.y, z - cam.pos.z], depth = d[0] * fw[0] + d[1] * fw[1] + d[2] * fw[2];
    if (depth <= HOLD.near) return null;
    const u = (d[0] * rt[0] + d[1] * rt[1] + d[2] * rt[2]) / (depth * lens.tanV * lens.aspect), v = (d[0] * up[0] + d[1] * up[1] + d[2] * up[2]) / (depth * lens.tanV);
    x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v);
  }
  return { x0, x1, y0, y1 };
}
const inside = (b, m) => !!b && b.x0 >= -m && b.x1 <= m && b.y0 >= -m && b.y1 <= m;
/** how far [lo, hi] must slide to fit in [-m, m] (its middle when it is wider than that) */
const slide = (lo, hi, m) => (hi - lo > 2 * m ? (lo + hi) / 2 : hi > m ? hi - m : lo < -m ? lo + m : 0);
function turnToFit(cam, pts, lens, m, iters) {
  let c = cam;
  for (let i = 0; i < iters; i++) {
    const b = pictureBox(c, pts, lens); if (!b) return c;
    const dx = slide(b.x0, b.x1, m), dy = slide(b.y0, b.y1, m);
    if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) return c;
    c = { ...c, yaw: c.yaw - Math.atan(dx * lens.tanV * lens.aspect), pitch: clamp(c.pitch + Math.atan(dy * lens.tanV), -HOLD.pitchLimit, HOLD.pitchLimit) };
  }
  return c;
}
function restingAim(cam, pts, lens, m) {
  const c = turnToFit(cam, pts, lens, m, HOLD.restIter), b = pictureBox(c, pts, lens);
  return b && Math.abs(slide(b.x0, b.x1, m)) < 1e-4 && Math.abs(slide(b.y0, b.y1, m)) < 1e-4 ? c : null;
}
const floorMiddle = (pts) => ({ x: pts.reduce((t, p) => t + p[0], 0) / pts.length, z: pts.reduce((t, p) => t + p[2], 0) / pts.length });
function backAway(cam, mid, extra) {
  if (!(extra > 0)) return cam;
  const dx = cam.pos.x - mid.x, dz = cam.pos.z - mid.z, l = Math.hypot(dx, dz), ux = l > 1e-6 ? dx / l : 1, uz = l > 1e-6 ? dz / l : 0;
  return { ...cam, pos: { ...cam.pos, x: cam.pos.x + ux * extra, z: cam.pos.z + uz * extra } };
}
function fit(cam, pts, lens, dolly, m) {
  const mid = floorMiddle(pts), d0 = Math.hypot(cam.pos.x - mid.x, cam.pos.z - mid.z);
  let extra = 0, c = turnToFit(cam, pts, lens, m, HOLD.aimIter);
  for (let k = 0; dolly && k < HOLD.maxSteps && !inside(pictureBox(c, pts, lens), m); k++) { extra += HOLD.step * Math.max(d0 + extra, 0.5); c = turnToFit(backAway(cam, mid, extra), pts, lens, m, HOLD.aimIter); }
  return { cam: c, extra };
}
const at = (a, i) => a[clamp(i, 0, a.length - 1)];
/** the largest value within ±w, then averaged over ±w: smooth and never under the input */
function swell(v, w) {
  const peak = v.map((_, i) => { let m = 0; for (let k = -w; k <= w; k++) m = Math.max(m, at(v, i + k)); return m; });
  return peak.map((_, i) => { let s = 0; for (let k = -w; k <= w; k++) s += at(peak, i + k); return s / (2 * w + 1); });
}
const swellSigned = (v, w) => { const a = swell(v.map((x) => Math.max(x, 0)), w), b = swell(v.map((x) => Math.max(-x, 0)), w); return a.map((x, i) => x - b[i]); };
const meanNear = (v, f, h) => { let s = 0; for (let k = -h; k <= h; k++) s += at(v, f + k); return s / (2 * h + 1); };

/** frames: camera samples; bodies[i]: the subjects' joints [[x,y,z]…] at that frame (or null); dolly: may the camera move */
export function holdBody(frames, bodies, { fovDeg = 45, aspect = 16 / 9, dolly = true, fps = 24, margin = HOLD.margin, easeSeconds = 0.4 } = {}) {
  const lensOf = (c) => ({ tanV: Math.tan(((Number.isFinite(c.fovDeg) ? c.fovDeg : fovDeg) * Math.PI) / 360), aspect });
  const ok = (f) => frames[f] && !frames[f].rollDeg && bodies[f]?.length > 0;
  if (!(aspect > 0) || !frames.some((_, f) => ok(f))) return frames;
  const w = Math.max(1, Math.round(easeSeconds * fps));
  const extras = swell(frames.map((c, f) => (dolly && ok(f) ? fit(c, bodies[f], lensOf(c), true, margin).extra : 0)), w);
  const moved = frames.map((c, f) => (ok(f) ? backAway(c, floorMiddle(bodies[f]), extras[f]) : c));
  const holds = (c, f) => inside(pictureBox(c, bodies[f], lensOf(c)), margin);
  const aims = moved.map((c, f) => (ok(f) && restingAim(c, bodies[f], lensOf(c), margin)) || c);
  const tilt = swellSigned(aims.map((a, f) => a.pitch - moved[f].pitch), w), pan = swellSigned(aims.map((a, f) => wrapA(a.yaw - moved[f].yaw)), w);
  const out = moved.map((c, f) => {
    if (!ok(f)) return c;
    const e = { ...c, yaw: c.yaw + pan[f], pitch: c.pitch + tilt[f] };
    if (holds(e, f)) return e;
    const g = fit(e, bodies[f], lensOf(c), dolly, margin).cam;
    return holds(g, f) ? g : restingAim(g, bodies[f], lensOf(c), margin) ?? e;
  });
  const loose = out.map((c, f) => ok(f) && !holds(c, f));
  if (!loose.some(Boolean)) return out;
  const reach = new Array(out.length).fill(w);
  for (let f = 0, d = w; f < out.length; f++) { d = loose[f] ? d + 1 : 0; reach[f] = Math.min(reach[f], d); }
  for (let f = out.length - 1, d = w; f >= 0; f--) { d = loose[f] ? d + 1 : 0; reach[f] = Math.min(reach[f], d); }
  const panOf = out.map((c, f) => wrapA(c.yaw - moved[f].yaw)), tiltOf = out.map((c, f) => c.pitch - moved[f].pitch);
  return out.map((c, f) => {
    if (!loose[f]) return c;
    const own = moved[f].pitch, pitch = own + meanNear(tiltOf, f, reach[f]);
    return { ...c, yaw: moved[f].yaw + meanNear(panOf, f, reach[f]), pitch: clamp(pitch, Math.min(-HOLD.pitchLimit, own), Math.max(HOLD.pitchLimit, own)) };
  });
}
