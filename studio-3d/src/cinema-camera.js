// Pure Cinema Camera Optics, Springs, Catmull-Rom Rails, Multi-Subject Framing & HoldBody (browser/Node-safe)

const DEG = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round = (v, digits = 4) => Number(Number(v).toFixed(digits));

export const SENSOR_FORMATS = Object.freeze({
  fullFrame: { w: 36, h: 24 },
  super35: { w: 24.89, h: 18.66 },
});

export const PRIME_LENSES_MM = Object.freeze([14, 18, 24, 28, 35, 50, 85, 100, 135]);

export function usedSensorHeightMm(aspect = 9 / 16, sensor = 'fullFrame') {
  const s = SENSOR_FORMATS[sensor] || SENSOR_FORMATS.fullFrame;
  const a = Math.max(0.2, Number(aspect) || 9 / 16);
  return Math.min(s.h, s.w / a);
}

export function parseLensMm(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string') {
    const m = /^\s*(\d+(?:\.\d+)?)\s*(?:mm)?\s*$/i.exec(value);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  return null;
}

export function focalMmToFovDeg(lensMm, aspect = 9 / 16, sensor = 'fullFrame') {
  const mm = parseLensMm(lensMm);
  if (!mm) return 40;
  const hMm = usedSensorHeightMm(aspect, sensor);
  const fov = 2 * Math.atan(hMm / (2 * mm)) * RAD2DEG;
  return round(clamp(fov, 12, 95), 2);
}

export function fovDegToFocalMm(fovDeg, aspect = 9 / 16, sensor = 'fullFrame') {
  const fov = clamp(Number(fovDeg) || 40, 8, 120);
  const hMm = usedSensorHeightMm(aspect, sensor);
  return round(hMm / (2 * Math.tan((fov * DEG) / 2)), 2);
}

export function nearestPrimeMm(fovDeg, aspect = 9 / 16, sensor = 'fullFrame') {
  const exact = fovDegToFocalMm(fovDeg, aspect, sensor);
  return PRIME_LENSES_MM.reduce((best, mm) => (
    Math.abs(mm - exact) < Math.abs(best - exact) ? mm : best
  ));
}

/**
 * Critically damped spring step with automatic substepping so stiff omega never overshoots.
 */
export function stepCriticalSpring(pos, vel, target, omega = 6.5, dt = 1 / 30) {
  const safeDt = Math.max(0, Number(dt) || 0);
  if (safeDt === 0) return [pos, vel];
  const w = Math.max(0.1, Number(omega) || 6.5);
  const steps = Math.max(1, Math.ceil((w * safeDt) / 0.5));
  const h = safeDt / steps;
  let p = pos;
  let v = vel;
  for (let i = 0; i < steps; i++) {
    v += (w * w * (target - p) - 2 * w * v) * h;
    p += v * h;
  }
  return [p, v];
}

export function stepCriticalSpringVec3(pos3, vel3, target3, omega = 6.5, dt = 1 / 30) {
  const [px, vx] = stepCriticalSpring(pos3[0], vel3[0], target3[0], omega, dt);
  const [py, vy] = stepCriticalSpring(pos3[1], vel3[1], target3[1], omega, dt);
  const [pz, vz] = stepCriticalSpring(pos3[2], vel3[2], target3[2], omega, dt);
  return { pos: [px, py, pz], vel: [vx, vy, vz] };
}

function applyEase(u, ease = 'smooth') {
  const x = clamp(Number(u) || 0, 0, 1);
  if (ease === 'linear') return x;
  if (ease === 'easeIn') return x * x;
  if (ease === 'easeOut') return 1 - (1 - x) * (1 - x);
  if (ease === 'snap') {
    const raw = clamp(x / 0.25, 0, 1);
    const r = raw - 1;
    return 1 + 2.1 * r * r * r + 1.1 * r * r;
  }
  if (ease === 'whip') {
    const raw = clamp(x / 0.32, 0, 1);
    return 1 - Math.pow(1 - raw, 3);
  }
  return x * x * (3 - 2 * x);
}

function catmullRom1D(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (
    (2 * p1) +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

function catmullRomVec3(pts, idx, localT) {
  const n = pts.length;
  const p0 = pts[Math.max(0, idx - 1)];
  const p1 = pts[idx];
  const p2 = pts[Math.min(n - 1, idx + 1)];
  const p3 = pts[Math.min(n - 1, idx + 2)];
  return [
    catmullRom1D(p0[0], p1[0], p2[0], p3[0], localT),
    catmullRom1D(p0[1], p1[1], p2[1], p3[1], localT),
    catmullRom1D(p0[2], p1[2], p2[2], p3[2], localT),
  ];
}

/**
 * Sample a curved Catmull-Rom camera rail at normalized progress `u` (0..1).
 */
export function sampleCatmullRomRail(rail, u, { aspect = 9 / 16, defaultFov = 38, ease = 'smooth', sensor = 'fullFrame' } = {}) {
  if (!Array.isArray(rail) || rail.length < 2) {
    throw new Error('sampleCatmullRomRail requires >= 2 waypoints');
  }

  const s = applyEase(u, ease);
  const n = rail.length;
  const hasExplicitT = rail.every((wp) => Number.isFinite(Number(wp.t)));

  let ts;
  if (hasExplicitT) {
    ts = rail.map((wp) => clamp(Number(wp.t), 0, 1));
  } else {
    const cum = [0];
    for (let i = 1; i < n; i++) {
      const a = rail[i - 1].pos;
      const b = rail[i].pos;
      const d = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      cum.push(cum[i - 1] + Math.max(1e-4, d));
    }
    const total = cum[n - 1] || 1;
    ts = cum.map((c) => c / total);
  }

  let seg = 0;
  while (seg < n - 2 && s > ts[seg + 1]) seg++;
  const span = Math.max(1e-6, ts[seg + 1] - ts[seg]);
  const localT = clamp((s - ts[seg]) / span, 0, 1);

  const posList = rail.map((wp) => wp.pos);
  const pos = catmullRomVec3(posList, seg, localT);

  const hasTargets = rail.every((wp) => Array.isArray(wp.target) && wp.target.length >= 3);
  const target = hasTargets ? catmullRomVec3(rail.map((wp) => wp.target), seg, localT) : null;

  const wpFov = (wp) => {
    const mm = parseLensMm(wp.lensMm ?? wp.lens);
    if (mm) return focalMmToFovDeg(mm, aspect, sensor);
    return Number.isFinite(Number(wp.fov)) ? Number(wp.fov) : defaultFov;
  };
  const fA = wpFov(rail[seg]);
  const fB = wpFov(rail[seg + 1]);
  const fov = fA + (fB - fA) * localT;

  const tA = Number(rail[seg].tilt ?? 0);
  const tB = Number(rail[seg + 1].tilt ?? 0);
  const tilt = tA + (tB - tA) * localT;

  return { pos, target, fov, tilt };
}

function norm3(v) {
  const len = Math.hypot(v[0], v[1], v[2]);
  return len > 1e-8 ? [v[0] / len, v[1] / len, v[2] / len] : [0, 0, 1];
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** Presets that frame the whole group by default: a wide shot that cuts people off reads as a mistake. */
export const GROUP_FRAMING_PRESETS = Object.freeze(['wide', 'establishing', 'deep']);

/** Supported explicit camera viewpoints relative to actor facing / scene axis. */
export const VALID_CAMERA_VIEWS = Object.freeze(['front', 'reverse', 'profile', 'back', 'three_quarter']);

/**
 * An automatic group framing is only used when it holds the group at this share of the throw it
 * needs. Below that, squeezing three people into 9:16 gives tiny or cut-off bodies: keep the
 * single framing on camera.on and cover the others with their own shots (camera.beats cuts).
 */
export const GROUP_AUTO_MIN_RATIO = 0.9;

/** The agent asked for this group itself (subjects, group: true or a list): always honour it. */
export function isExplicitGroup(camSpec = {}) {
  return (Array.isArray(camSpec.subjects) && camSpec.subjects.length >= 2) || camSpec.group === true || Array.isArray(camSpec.group);
}

/**
 * Which subjects a preset camera must hold together, or null for a single-subject framing.
 * Explicit camera.subjects wins; camera.group: false opts out, an array picks the people, true
 * forces it on any preset (e.g. a medium two-shot). Wide/establishing/deep frame every active
 * actor by default. Focus inserts and pov never group. (zeqhrkq02lg3d C01/C06/C11: wide shots
 * centred on one actor cut the others off; camera.subjects existed but no agent ever used it.)
 */
export function pickGroupSubjectIds(camSpec = {}, preset = 'medium', activeIds = []) {
  if (Array.isArray(camSpec.subjects) && camSpec.subjects.length >= 2) return camSpec.subjects;
  if (
    camSpec.group === false ||
    camSpec.focus ||
    preset === 'pov' ||
    preset === 'ots' ||
    preset === 'detail' ||
    preset === 'top' ||
    preset === 'phone' ||
    camSpec.from ||
    camSpec.rail
  ) return null;
  if (Array.isArray(camSpec.group)) {
    const ids = camSpec.group.filter((id) => activeIds.includes(id));
    return ids.length >= 2 ? ids : null;
  }
  if (camSpec.group === true || GROUP_FRAMING_PRESETS.includes(preset)) {
    return activeIds.length >= 2 ? [...activeIds] : null;
  }
  return null;
}

/**
 * Compute camera position & target that cleanly frames 2+ subjects inside the frustum.
 */
export function computeMultiSubjectFraming(
  subjects = [],
  { fovDeg = 40, aspect = 9 / 16, angle = 'level', side = 'right', margin = 0.78, roomData = null } = {}
) {
  if (!subjects.length) {
    return { pos: [0, 1.45, 2.8], target: [0, 1.3, 0], dist: 2.8 };
  }

  let cx = 0, cy = 0, cz = 0;
  let fx = 0, fz = 0;
  const pts = [];

  for (const s of subjects) {
    const head = s.head || [0, 1.6, 0];
    const feet = s.feet || [head[0], 0, head[2]];
    const focusY = feet[1] + (head[1] - feet[1]) * 0.72;
    cx += head[0];
    cy += focusY;
    cz += head[2];
    const fwd = s.forward || [0, 0, 1];
    fx += fwd[0];
    fz += fwd[2];

    pts.push([head[0], head[1] + 0.18, head[2]]);
    pts.push([feet[0], feet[1] + 0.15, feet[2]]);
  }

  const n = subjects.length;
  const target = [cx / n, cy / n, cz / n];
  const fwdLen = Math.hypot(fx, fz);
  const sideSign = side === 'left' ? -1 : 1;

  // Two people facing each other cancel their forwards, and the old fallback (+z) could put the
  // camera ON their line of action, one body hiding the other. When the subjects are spread out,
  // look across the line through the two farthest of them (a real two-shot); their mean forward
  // only picks which side of that line, and `side` breaks the tie.
  let far = null;
  for (let i = 0; i < subjects.length; i++) {
    for (let j = i + 1; j < subjects.length; j++) {
      const a = subjects[i].feet || subjects[i].head || [0, 0, 0];
      const b = subjects[j].feet || subjects[j].head || [0, 0, 0];
      const d = Math.hypot(b[0] - a[0], b[2] - a[2]);
      if (!far || d > far.d) far = { d, dir: [(b[0] - a[0]) / (d || 1), 0, (b[2] - a[2]) / (d || 1)] };
    }
  }
  let forward;
  let lateral;
  if (far && far.d > 0.35) {
    const perp = [-far.dir[2], 0, far.dir[0]];
    const towardFaces = fwdLen > 0.3 * n ? Math.sign(perp[0] * fx + perp[2] * fz) || sideSign : sideSign;
    forward = [perp[0] * towardFaces, 0, perp[2] * towardFaces];
    lateral = 0.3;
  } else {
    forward = fwdLen > 1e-4 ? [fx / fwdLen, 0, fz / fwdLen] : [0, 0, 1];
    lateral = 0.22;
  }
  const right = [-forward[2], 0, forward[0]];

  // Camera sits in front of the group with a slight three-quarter offset
  const preferred = norm3([forward[0] + right[0] * lateral * sideSign, 0, forward[2] + right[2] * lateral * sideSign]);
  const tanV = Math.tan((clamp(fovDeg, 12, 95) * DEG) / 2);
  const tanH = tanV * Math.max(0.25, aspect);
  const centers = subjects.map((s) => s.feet || s.head || [0, 0, 0]);

  // One candidate direction: the distance that holds every point, the room left behind the
  // target in that direction, and whether one body hides another (too close across the frame).
  const evaluate = (camDir) => {
    const camRight = norm3(cross3([0, 1, 0], camDir));
    const camUp = norm3(cross3(camDir, camRight));
    let reqDist = 1.45;
    for (const p of pts) {
      const rel = [p[0] - target[0], p[1] - target[1], p[2] - target[2]];
      const rx = Math.abs(dot3(rel, camRight)) + 0.28;
      const ry = Math.abs(dot3(rel, camUp)) + 0.12;
      const rz = dot3(rel, camDir);
      reqDist = Math.max(reqDist, rz + Math.max(rx / (tanH * margin), ry / (tanV * margin)));
    }
    let occluded = false;
    for (let i = 0; i < centers.length && !occluded; i++) {
      for (let j = i + 1; j < centers.length; j++) {
        const d = [centers[j][0] - centers[i][0], 0, centers[j][2] - centers[i][2]];
        if (Math.abs(dot3(d, camRight)) < MIN_SCREEN_SEPARATION_M && Math.abs(dot3(d, camDir)) > 0.2) { occluded = true; break; }
      }
    }
    const avail = roomRayExit(target, camDir, roomData);
    if (!occluded && furniture.length) {
      // A wardrobe between the camera and someone's chest hides them (zeqhrkq02lg3d C11).
      const d = Math.min(Math.max(reqDist, 1.2), avail);
      const eye = [target[0] + camDir[0] * d, Math.max(0.25, target[1] + 0.04), target[2] + camDir[2] * d];
      occluded = subjects.some((sub) => {
        const h = sub.head || [0, 1.6, 0];
        const f = sub.feet || [h[0], 0, h[2]];
        const chest = [h[0], f[1] + (h[1] - f[1]) * 0.7, h[2]];
        return furniture.some((b) => segmentHitsBox(eye, chest, b));
      });
    }
    return { camDir, reqDist, avail, occluded };
  };
  const furniture = getSolidFurnitureBoxes(roomData, 0.02).filter((b) => b.rawMaxY > 1.0);

  // In 9:16 two people side by side need ~5 m of throw, more than most rooms have: a wall then
  // cut the framing (zeqhrkq02lg3d C06/C11 pressed the camera against it). Turn around the group,
  // like an operator would, so the bodies stagger in depth: first the nearest angle that fits
  // without one body hiding another, else the one that comes closest.
  // Among the angles that fit, prefer faces over backs (zeqhrkq02lg3d C11 showed two backs),
  // then the angle nearest the asked one; past the profile costs extra (180° rule).
  const backs = (camDir) => subjects.filter((sub) => {
    const f = sub.forward;
    return f && Math.hypot(f[0], f[2]) > 1e-3 && (f[0] * camDir[0] + f[2] * camDir[2]) / Math.hypot(f[0], f[2]) < -0.25;
  }).length;
  let best = null;
  let bestFallback = null;
  for (const offDeg of AZIMUTH_SEARCH_DEG) {
    const a = offDeg * DEG;
    const c = Math.cos(a), sn = Math.sin(a);
    const cand = evaluate(norm3([preferred[0] * c - preferred[2] * sn, 0, preferred[0] * sn + preferred[2] * c]));
    cand.offDeg = offDeg;
    cand.fits = cand.reqDist <= cand.avail && !cand.occluded;
    cand.ratio = cand.occluded ? 0 : Math.min(1, cand.avail / cand.reqDist);
    cand.cost = backs(cand.camDir) + Math.abs(offDeg) / 60 + (Math.abs(offDeg) > 90 ? 3 : 0);
    if (cand.fits && (!best || cand.cost < best.cost - 1e-6)) best = cand;
    // No angle fits: the one that comes closest, a little against backs and the far side.
    cand.fallbackScore = cand.ratio - 0.03 * cand.cost;
    if (!bestFallback || cand.fallbackScore > bestFallback.fallbackScore + 1e-6) bestFallback = cand;
  }
  best = best || bestFallback;

  const dist = clamp(Math.min(best.reqDist, best.avail), 1.2, 6.5);
  const yOff = angle === 'low' ? -0.45 : angle === 'high' ? 0.72 : 0.04;
  const pos = [
    target[0] + best.camDir[0] * dist,
    Math.max(0.25, target[1] + yOff),
    target[2] + best.camDir[2] * dist,
  ];

  return { pos, target, dist: round(dist, 3), fits: best.fits, ratio: round(best.ratio, 3), azimuthOffsetDeg: best.offDeg };
}

/** Subjects closer than this across the frame overlap: the nearer one hides the other. */
const MIN_SCREEN_SEPARATION_M = 0.42;
/** Tried in order: the preferred side first, alternating, never past the profile (180° rule stays on the same side). */
const AZIMUTH_SEARCH_DEG = [0, 15, -15, 30, -30, 45, -45, 60, -60, 75, -75,
  // Last resort, past the profile: breaks the 180° rule, still better than an empty frame.
  105, -105, 135, -135, 165, -165];

/** Slab test: does the segment a→b cross the axis-aligned box? */
function segmentHitsBox(a, b, box) {
  let t0 = 0, t1 = 1;
  for (const [k, lo, hi] of [[0, box.minX, box.maxX], [1, box.minY, box.maxY], [2, box.minZ, box.maxZ]]) {
    const d = b[k] - a[k];
    if (Math.abs(d) < 1e-9) {
      if (a[k] < lo || a[k] > hi) return false;
      continue;
    }
    let ta = (lo - a[k]) / d, tb = (hi - a[k]) / d;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return false;
  }
  return true;
}

/** How far a camera can back away from `from` along `dir` before the room's wall (padding included). */
export function roomRayExit(from, dir, roomData, pad = 0.22) {
  if (!roomData || roomData.shell?.type === 'exterior') return Infinity;
  const [W = 6, D = 5] = roomData.size || [6, 5];
  const half = [Math.max(0.4, W * 0.5 - pad), Math.max(0.4, D * 0.5 - pad)];
  let t = Infinity;
  for (const [k, h] of [[0, half[0]], [2, half[1]]]) {
    if (Math.abs(dir[k]) < 1e-6) continue;
    const bound = dir[k] > 0 ? h : -h;
    t = Math.min(t, (bound - from[k]) / dir[k]);
  }
  return Math.max(0, t);
}

/**
 * Keep camera inside interior room walls/ceiling (or above floor for exteriors).
 */
export function clampCameraToRoom(pos, roomData, pad = 0.22) {
  if (!roomData || roomData.shell?.type === 'exterior') {
    return [pos[0], Math.max(0.20, pos[1]), pos[2]];
  }
  const [W = 6, D = 5] = roomData.size || [6, 5];
  const H = roomData.height || 2.85;
  const hw = Math.max(0.4, W * 0.5 - pad);
  const hd = Math.max(0.4, D * 0.5 - pad);
  return [
    clamp(pos[0], -hw, hw),
    clamp(pos[1], 0.22, Math.max(0.5, H - 0.18)),
    clamp(pos[2], -hd, hd),
  ];
}

function getSolidFurnitureBoxes(roomData, pad = 0.14) {
  const items = roomData?.items || [];
  const boxes = [];
  for (const it of items) {
    if (!it || it.isFloorFlat || it.isWallFixture || it.dynamic || !it.fp) continue;
    const minY = Number.isFinite(it.worldMinY) ? it.worldMinY : 0;
    const maxY = Number.isFinite(it.worldMaxY) ? it.worldMaxY : 1.0;
    if (maxY - minY < 0.18) continue;
    boxes.push({
      id: it.id,
      role: it.role || '',
      minX: it.fp.minX - pad,
      maxX: it.fp.maxX + pad,
      minY: Math.max(0, minY - 0.04),
      maxY: maxY + pad,
      rawMaxY: maxY,
      minZ: it.fp.minZ - pad,
      maxZ: it.fp.maxZ + pad,
    });
  }
  return boxes;
}

function pointInsideBox(p, b) {
  return (
    p[0] >= b.minX && p[0] <= b.maxX &&
    p[1] >= b.minY && p[1] <= b.maxY &&
    p[2] >= b.minZ && p[2] <= b.maxZ
  );
}

/**
 * Push a camera position outside solid furniture AABBs (and prevent dipping under desks/tables)
 * while staying within room bounds.
 */
export function avoidCameraFurnitureCollision(pos, target, roomData, { pad = 0.14 } = {}) {
  const cur = roomData ? clampCameraToRoom(pos, roomData) : [...pos];
  const boxes = getSolidFurnitureBoxes(roomData, pad);
  if (!boxes.length) return { pos: cur, adjusted: false, clearedProps: [] };

  const clearedProps = [];
  let adjusted = false;
  for (let pass = 0; pass < 3; pass++) {
    let hitAny = false;
    for (const b of boxes) {
      const underTabletop =
        b.rawMaxY >= 0.45 &&
        cur[0] >= b.minX && cur[0] <= b.maxX &&
        cur[2] >= b.minZ && cur[2] <= b.maxZ &&
        cur[1] <= b.maxY &&
        (!target || target[1] >= b.rawMaxY - 0.12);
      if (!pointInsideBox(cur, b) && !underTabletop) continue;

      hitAny = true;
      adjusted = true;
      if (!clearedProps.includes(b.id)) clearedProps.push(b.id);

      const candidates = [
        { axis: 'y+', pos: [cur[0], b.maxY + 0.06, cur[2]], cost: Math.abs((b.maxY + 0.06) - cur[1]) * 0.75 },
        { axis: 'x-', pos: [b.minX - 0.04, cur[1], cur[2]], cost: Math.abs(cur[0] - (b.minX - 0.04)) },
        { axis: 'x+', pos: [b.maxX + 0.04, cur[1], cur[2]], cost: Math.abs((b.maxX + 0.04) - cur[0]) },
        { axis: 'z-', pos: [cur[0], cur[1], b.minZ - 0.04], cost: Math.abs(cur[2] - (b.minZ - 0.04)) },
        { axis: 'z+', pos: [cur[0], cur[1], b.maxZ + 0.04], cost: Math.abs((b.maxZ + 0.04) - cur[2]) },
      ];
      // Prefer candidates that stay inside room bounds and don't land inside another furniture box
      const valid = candidates
        .map((c) => {
          const clamped = roomData ? clampCameraToRoom(c.pos, roomData) : c.pos;
          const stillInSame = pointInsideBox(clamped, b);
          const inOther = boxes.some((o) => o !== b && pointInsideBox(clamped, o));
          const moveDist = Math.hypot(clamped[0] - cur[0], clamped[1] - cur[1], clamped[2] - cur[2]);
          const penalty = (stillInSame ? 100 : 0) + (inOther ? 20 : 0) + (moveDist < 0.02 ? 50 : 0);
          return { ...c, clamped, score: c.cost + penalty };
        })
        .sort((a, b2) => a.score - b2.score);
      cur[0] = valid[0].clamped[0];
      cur[1] = valid[0].clamped[1];
      cur[2] = valid[0].clamped[2];
    }
    if (!hitAny) break;
  }

  return { pos: cur, adjusted, clearedProps };
}

/**
 * Horizontal side of action line (posA -> posB) matching sightline-qa.sideOfActionLine.
 */
function horizontalActionSide(posA, posB, camPos, eps = 0.06) {
  const ax = posB[0] - posA[0];
  const az = posB[2] - posA[2];
  const len = Math.hypot(ax, az);
  if (len < 1e-4) return null;
  const signed = (az * (camPos[0] - posA[0]) - ax * (camPos[2] - posA[2])) / len;
  if (Math.abs(signed) < eps) return 'on-axis';
  return signed > 0 ? 'left' : 'right';
}

/**
 * Choose local sideSign (+1 or -1 relative to targetActor's right vector) so that a preset
 * camera looking at targetActor stays on `preferredWorldSide` ('left' | 'right') of the
 * 180-degree action line between the actor pair.
 */
export function resolveAxisSafeSide({
  targetActor,
  otherActors = [],
  preferredWorldSide = null,
  pairOrder = null,
  fallbackSideSign = 1,
  dist = 2.0,
} = {}) {
  if (!targetActor || !preferredWorldSide || (preferredWorldSide !== 'left' && preferredWorldSide !== 'right')) {
    return { sideSign: fallbackSideSign, matched: false };
  }
  const partner = otherActors.find((a) => a && a.id !== targetActor.id && Array.isArray(a.pos));
  if (!partner) return { sideSign: fallbackSideSign, matched: false };

  const pair = Array.isArray(pairOrder) && pairOrder.length === 2
    ? pairOrder
    : [targetActor.id, partner.id].sort((a, b) => a.localeCompare(b));
  const posA = pair[0] === targetActor.id ? targetActor.pos : partner.pos;
  const posB = pair[1] === targetActor.id ? targetActor.pos : partner.pos;

  const fwd = norm3(targetActor.forward || [0, 0, 1]);
  const right = norm3([-fwd[2], 0, fwd[0]]);
  const testCandidate = (sgn) => {
    const cam = [
      targetActor.pos[0] + fwd[0] * dist + right[0] * (dist * 0.45 * sgn),
      (targetActor.pos[1] ?? 0) + 1.4,
      targetActor.pos[2] + fwd[2] * dist + right[2] * (dist * 0.45 * sgn),
    ];
    return horizontalActionSide(posA, posB, cam);
  };

  const sFallback = testCandidate(fallbackSideSign);
  if (sFallback === preferredWorldSide) return { sideSign: fallbackSideSign, matched: true };
  const sFlipped = testCandidate(-fallbackSideSign);
  if (sFlipped === preferredWorldSide) return { sideSign: -fallbackSideSign, matched: true };
  return { sideSign: fallbackSideSign, matched: false };
}

function actorBlockingRay(camPos, targetPos, actor, minClearanceM = 0.44) {
  if (!actor?.pos) return false;
  const ax = actor.pos[0];
  const az = actor.pos[2];
  const ay0 = actor.pos[1] ?? 0;
  const ay1 = ay0 + (actor.heightM || 1.65);

  const dx = targetPos[0] - camPos[0];
  const dy = targetPos[1] - camPos[1];
  const dz = targetPos[2] - camPos[2];
  const horizLenSq = dx * dx + dz * dz;
  if (horizLenSq < 1e-4) return false;

  const t = ((ax - camPos[0]) * dx + (az - camPos[2]) * dz) / horizLenSq;
  if (t <= 0.06 || t >= 0.94) return false;
  const px = camPos[0] + dx * t;
  const py = camPos[1] + dy * t;
  const pz = camPos[2] + dz * t;
  if (py < ay0 - 0.1 || py > ay1 + 0.12) return false;
  const perpDist = Math.hypot(ax - px, az - pz);
  return perpDist < minClearanceM;
}

function rayIntersectsBox(origin, target, box) {
  const dx = target[0] - origin[0];
  const dy = target[1] - origin[1];
  const dz = target[2] - origin[2];
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 0.12) return false;
  const dir = [dx / dist, dy / dist, dz / dist];
  let tMin = 0.04;
  let tMax = dist - 0.10;
  const bMin = [box.minX, box.minY, box.minZ];
  const bMax = [box.maxX, box.maxY, box.maxZ];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(dir[i]) < 1e-8) {
      if (origin[i] < bMin[i] || origin[i] > bMax[i]) return false;
      continue;
    }
    let t1 = (bMin[i] - origin[i]) / dir[i];
    let t2 = (bMax[i] - origin[i]) / dir[i];
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }
  return tMin <= tMax;
}

function sightlineBlockedByTallFurniture(camPos, targetPos, roomData) {
  const boxes = getSolidFurnitureBoxes(roomData, 0.10).filter((b) => b.rawMaxY >= 0.85);
  if (!boxes.length) return false;
  const sampleTargets = [
    targetPos,
    [targetPos[0], targetPos[1] + 0.25, targetPos[2]],
    [targetPos[0], targetPos[1] + 0.42, targetPos[2]],
  ];
  return boxes.some((b) => sampleTargets.some((tp) => rayIntersectsBox(camPos, tp, b)));
}

function cameraTooCloseToActor(camPos, actor, minDistM = 0.56) {
  if (!actor?.pos) return false;
  const ay0 = actor.pos[1] ?? 0;
  const ay1 = ay0 + (actor.heightM || 1.65) + 0.18;
  if (camPos[1] < ay0 - 0.12 || camPos[1] > ay1) return false;
  return Math.hypot(camPos[0] - actor.pos[0], camPos[2] - actor.pos[2]) < minDistM;
}

/**
 * Orbit a preset camera around targetPos when another active actor or tall furniture blocks
 * the sightline or sits directly on top of the camera position, preferring the current sideSign
 * and preserving preferredWorldSide (180-degree axis) without swinging behind targetForward.
 */
export function avoidForegroundActorOcclusion(
  camPos,
  targetPos,
  otherActors = [],
  {
    sideSign = 1,
    roomData = null,
    minClearanceM = 0.48,
    preferredWorldSide = null,
    pairPositions = null,
    targetForward = null,
    allowBehindTarget = false,
  } = {}
) {
  const others = (otherActors || []).filter((a) => a && Array.isArray(a.pos));

  const isAxisViolation = (p) => {
    if (!preferredWorldSide || !pairPositions) return false;
    const s = horizontalActionSide(pairPositions[0], pairPositions[1], p);
    return Boolean(s && s !== 'on-axis' && s !== preferredWorldSide);
  };
  const isBehindTarget = (p, minDot = 0.12) => {
    if (allowBehindTarget) return false;
    if (!Array.isArray(targetForward) || targetForward.length < 3) return false;
    const vx = p[0] - targetPos[0];
    const vz = p[2] - targetPos[2];
    const len = Math.hypot(vx, vz);
    const flen = Math.hypot(targetForward[0], targetForward[2]);
    if (len < 1e-4 || flen < 1e-4) return false;
    const dot = (vx * targetForward[0] + vz * targetForward[2]) / (len * flen);
    return dot < minDot;
  };
  const isBlocked = (p) =>
    others.some((a) => actorBlockingRay(p, targetPos, a, minClearanceM) || cameraTooCloseToActor(p, a, minClearanceM + 0.10)) ||
    sightlineBlockedByTallFurniture(p, targetPos, roomData);

  if (!isBlocked(camPos) && !isAxisViolation(camPos) && !isBehindTarget(camPos, 0.12)) {
    return { pos: [...camPos], adjusted: false, swungDeg: 0 };
  }

  const rx = camPos[0] - targetPos[0];
  const rz = camPos[2] - targetPos[2];
  const baseRadius = Math.max(0.85, Math.hypot(rx, rz));
  const baseYaw = Math.atan2(rx, rz);
  const sgn = sideSign >= 0 ? 1 : -1;

  // Test increasing azimuth swings around targetPos while avoiding swinging behind the subject's back
  const angleOffsetsDeg = [
    0,
    24 * sgn, 38 * sgn, 52 * sgn, 66 * sgn, 82 * sgn, 98 * sgn, 114 * sgn,
    -24 * sgn, -38 * sgn, -52 * sgn, -66 * sgn, -82 * sgn, -98 * sgn, -114 * sgn,
  ];
  const radii = baseRadius > 1.8 ? [baseRadius, baseRadius * 0.74] : [baseRadius];

  let bestProfileAxisSafe = null;
  let bestFrontFallback = null;
  let bestAnyFallback = null;
  for (const radius of radii) {
    for (const deg of angleOffsetsDeg) {
      const yaw = baseYaw + deg * DEG;
      const raw = [
        targetPos[0] + Math.sin(yaw) * radius,
        camPos[1],
        targetPos[2] + Math.cos(yaw) * radius,
      ];
      const furnSafe = avoidCameraFurnitureCollision(raw, targetPos, roomData).pos;
      if (isBlocked(furnSafe)) continue;

      const behindFront = isBehindTarget(furnSafe, 0.12);
      const behindProfile = isBehindTarget(furnSafe, -0.18);
      const axisBad = isAxisViolation(furnSafe);
      if (!behindFront && !axisBad) {
        return { pos: furnSafe, adjusted: deg !== 0 || radius !== baseRadius, swungDeg: deg };
      }
      if (!behindProfile && !axisBad && !bestProfileAxisSafe) {
        bestProfileAxisSafe = { pos: furnSafe, adjusted: deg !== 0 || radius !== baseRadius, swungDeg: deg };
      }
      if (!behindFront && !bestFrontFallback) {
        bestFrontFallback = { pos: furnSafe, adjusted: deg !== 0 || radius !== baseRadius, swungDeg: deg };
      }
      if (!bestAnyFallback) {
        bestAnyFallback = { pos: furnSafe, adjusted: deg !== 0 || radius !== baseRadius, swungDeg: deg };
      }
    }
  }

  if (bestProfileAxisSafe) return bestProfileAxisSafe;
  if (bestFrontFallback) return bestFrontFallback;
  if (bestAnyFallback) return bestAnyFallback;
  return { pos: [...camPos], adjusted: false, swungDeg: 0 };
}

/**
 * Compute a safe camera push-in endpoint that never enters a foreground actor or furniture box.
 */
export function computeSafePushTarget(fromPos, targetPos, pushFrac = 0.28, { otherActors = [], roomData = null, minDist = 0.85 } = {}) {
  const dx = targetPos[0] - fromPos[0];
  const dy = targetPos[1] - fromPos[1];
  const dz = targetPos[2] - fromPos[2];
  const dist = Math.hypot(dx, dy, dz);
  if (dist <= minDist) return [...fromPos];

  const maxAllowedFrac = Math.max(0, Math.min(pushFrac, (dist - minDist) / dist));
  const steps = [maxAllowedFrac, maxAllowedFrac * 0.65, maxAllowedFrac * 0.35, 0];
  for (const f of steps) {
    const cand = [
      fromPos[0] + dx * f,
      fromPos[1] + dy * f,
      fromPos[2] + dz * f,
    ];
    const clamped = roomData ? clampCameraToRoom(cand, roomData) : cand;
    const furn = avoidCameraFurnitureCollision(clamped, targetPos, roomData);
    const blockedActor = (otherActors || []).some(
      (a) => actorBlockingRay(furn.pos, targetPos, a, 0.44) || cameraTooCloseToActor(furn.pos, a, 0.52)
    );
    if (!blockedActor && !furn.adjusted) return furn.pos;
  }
  return [...fromPos];
}

function projectPointsNdc(pos, target, fovDeg, aspect, points) {
  const fwd = norm3([target[0] - pos[0], target[1] - pos[1], target[2] - pos[2]]);
  const right = norm3(cross3(fwd, [0, 1, 0]));
  const up = norm3(cross3(right, fwd));
  const tanV = Math.tan((clamp(fovDeg, 12, 95) * DEG) / 2);
  const tanH = tanV * Math.max(0.25, aspect);

  let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
  for (const p of points) {
    const rel = [p[0] - pos[0], p[1] - pos[1], p[2] - pos[2]];
    const depth = dot3(rel, fwd);
    if (depth <= 0.08) return null;
    const nx = dot3(rel, right) / (depth * tanH);
    const ny = dot3(rel, up) / (depth * tanV);
    if (nx < xMin) xMin = nx;
    if (nx > xMax) xMax = nx;
    if (ny < yMin) yMin = ny;
    if (ny > yMax) yMax = ny;
  }
  return { xMin, xMax, yMin, yMax, fwd, right, up, tanV, tanH };
}

/**
 * Gently re-aim (and optionally dolly back) so all subject points stay inside [-margin, +margin] NDC.
 */
export function solveHoldBodyAdjustment({
  pos,
  target,
  fovDeg = 40,
  aspect = 9 / 16,
  points = [],
  roomData = null,
  margin = 0.88,
  allowDollyBack = true,
  maxPullBackM = 0.65,
}) {
  if (!points.length) return { pos: [...pos], target: [...target], adjusted: false };
  let curPos = [...pos];
  let curTarget = [...target];
  let adjusted = false;

  for (let iter = 0; iter < 6; iter++) {
    const box = projectPointsNdc(curPos, curTarget, fovDeg, aspect, points);
    if (!box) break;
    const dx = box.xMax - box.xMin > 2 * margin
      ? (box.xMin + box.xMax) * 0.5
      : (box.xMax > margin ? box.xMax - margin : box.xMin < -margin ? box.xMin + margin : 0);
    const dy = box.yMax - box.yMin > 2 * margin
      ? (box.yMin + box.yMax) * 0.5
      : (box.yMax > margin ? box.yMax - margin : box.yMin < -margin ? box.yMin + margin : 0);

    if (Math.abs(dx) < 0.005 && Math.abs(dy) < 0.005) break;
    const dist = Math.max(0.4, Math.hypot(curTarget[0] - curPos[0], curTarget[1] - curPos[1], curTarget[2] - curPos[2]));
    const shiftX = dx * box.tanH * dist * 0.75;
    const shiftY = dy * box.tanV * dist * 0.75;
    curTarget = [
      curTarget[0] + box.right[0] * shiftX + box.up[0] * shiftY,
      curTarget[1] + box.right[1] * shiftX + box.up[1] * shiftY,
      curTarget[2] + box.right[2] * shiftX + box.up[2] * shiftY,
    ];
    adjusted = true;
  }

  if (allowDollyBack) {
    const box = projectPointsNdc(curPos, curTarget, fovDeg, aspect, points);
    if (box) {
      const overX = (box.xMax - box.xMin) / (2 * margin);
      const overY = (box.yMax - box.yMin) / (2 * margin);
      const over = Math.max(overX, overY);
      if (over > 1.02) {
        const dist = Math.hypot(curTarget[0] - curPos[0], curTarget[1] - curPos[1], curTarget[2] - curPos[2]);
        const pull = clamp(dist * (over - 1.0), 0, maxPullBackM);
        const rawPos = [
          curPos[0] - box.fwd[0] * pull,
          curPos[1] - box.fwd[1] * pull,
          curPos[2] - box.fwd[2] * pull,
        ];
        curPos = roomData ? clampCameraToRoom(rawPos, roomData) : rawPos;
        adjusted = true;
      }
    }
  }

  return { pos: curPos, target: curTarget, adjusted };
}

const ZONE_SYNONYMS = Object.freeze({
  window: ['window', 'fenetre', 'vitre', 'balcon', 'balcony'],
  door: ['door', 'porte', 'entry', 'entree', 'exit', 'sortie'],
  sofa: ['sofa', 'couch', 'canape', 'divan', 'settee'],
  table: ['table', 'coffee_table', 'dining_table', 'side_table', 'desk', 'bureau'],
  bed: ['bed', 'lit', 'mattress', 'hospital_bed', 'hospitalbed'],
  desk: ['desk', 'bureau', 'workstation', 'table'],
  kitchen: ['kitchen', 'cuisine', 'counter', 'comptoir', 'stove', 'sink', 'fridge', 'island'],
  counter: ['counter', 'comptoir', 'bar', 'checkout', 'caisse', 'reception'],
  clock: ['clock', 'horloge', 'wall_clock', 'pendule'],
  lamp: ['lamp', 'lampe', 'floor_lamp', 'table_lamp'],
  chair: ['chair', 'chaise', 'armchair', 'fauteuil', 'stool', 'seat'],
  tv: ['tv', 'television', 'screen', 'ecran', 'monitor'],
  shelf: ['shelf', 'bookshelf', 'bookcase', 'etagere', 'rayonnage', 'wardrobe', 'placard'],
  mirror: ['mirror', 'miroir', 'vanity'],
  plant: ['plant', 'plante', 'potted'],
});

function normZoneToken(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function inwardNormalForPoint(x, z, roomData) {
  const [W = 6, D = 5] = roomData?.size || [6, 5];
  const hw = W * 0.5;
  const hd = D * 0.5;
  const distN = Math.abs(z - (-hd));
  const distS = Math.abs(z - hd);
  const distW = Math.abs(x - (-hw));
  const distE = Math.abs(x - hw);
  const minD = Math.min(distN, distS, distW, distE);
  if (minD > 0.75) {
    // Interior object: default normal pointing toward room center (or +Z if near origin)
    const len = Math.hypot(-x, -z);
    return len > 0.25 ? [-x / len, 0, -z / len] : [0, 0, 1];
  }
  if (minD === distN) return [0, 0, 1];
  if (minD === distS) return [0, 0, -1];
  if (minD === distW) return [1, 0, 0];
  return [-1, 0, 0];
}

function wallTarget(wall, roomData, heightY = 1.35) {
  const [W = 6, D = 5] = roomData?.size || [6, 5];
  const hw = W * 0.5;
  const hd = D * 0.5;
  switch (wall) {
    case 'north': return { pos: [0, heightY, -hd + 0.14], normal: [0, 0, 1] };
    case 'south': return { pos: [0, heightY, hd - 0.14], normal: [0, 0, -1] };
    case 'west': return { pos: [-hw + 0.14, heightY, 0], normal: [1, 0, 0] };
    case 'east': return { pos: [hw - 0.14, heightY, 0], normal: [-1, 0, 0] };
    default: return { pos: [0, heightY, 0], normal: [0, 0, 1] };
  }
}

/**
 * Resolve a named room sub-zone or furniture/piece id (e.g. "window", "door", "sofa", "table",
 * "bed", "desk", "kitchen", "clock", "north", "corner_nw", or any exact room item / cut piece id)
 * to a world target position, inward viewing normal, and approximate radius.
 */
export function resolveRoomZoneTarget(zone, roomData = null, pieces = []) {
  const raw = String(zone || '').trim();
  if (!raw) return null;
  const key = normZoneToken(raw);
  const items = Array.isArray(roomData?.items) ? roomData.items : [];
  const pieceList = Array.isArray(pieces) ? pieces : [];

  const fromPiece = (p) => {
    const pos = Array.isArray(p.pos) && p.pos.length >= 3 ? [Number(p.pos[0]), Number(p.pos[1]), Number(p.pos[2])] : [0, 0.9, 0];
    const size = Array.isArray(p.size) && p.size.length >= 2 ? p.size : [0.35, 0.35, 0.35];
    const radius = Math.max(0.14, Math.hypot(size[0] || 0.3, size[1] || 0.3, size[2] || size[0] || 0.3) * 0.5);
    const yaw = Number(p.yaw);
    const normal = Number.isFinite(yaw)
      ? [Math.sin(yaw), 0, Math.cos(yaw)]
      : inwardNormalForPoint(pos[0], pos[2], roomData);
    return { id: p.id, kind: 'piece', pos, radius: round(radius, 3), extent: round(Math.max(size[0] || 0.4, size[2] || size[0] || 0.4), 3), normal };
  };

  const fromItem = (it) => {
    const cx = Number(it.centerX ?? it.x ?? 0);
    const cz = Number(it.centerZ ?? it.z ?? 0);
    const minY = Number.isFinite(it.worldMinY) ? Number(it.worldMinY) : 0;
    const maxY = Number.isFinite(it.worldMaxY) ? Number(it.worldMaxY) : 1.0;
    const isSurface = it.role === 'surface' || it.role === 'bed' || /table|desk|counter|bed|bureau|comptoir/.test(normZoneToken(it.id));
    const cy = isSurface ? maxY : minY + (maxY - minY) * 0.6;
    const w = it.fp ? Math.max(0.2, it.fp.maxX - it.fp.minX) : 0.7;
    const d = it.fp ? Math.max(0.2, it.fp.maxZ - it.fp.minZ) : 0.7;
    const h = Math.max(0.15, maxY - minY);
    const radius = Math.max(0.2, Math.hypot(w, h, d) * 0.35);
    const normal = Number.isFinite(it.rotY) && (it.againstWall || it.isWallFixture || it.role === 'door')
      ? [Math.sin(it.rotY), 0, Math.cos(it.rotY)]
      : inwardNormalForPoint(cx, cz, roomData);
    return {
      id: it.id,
      kind: 'item',
      pos: [round(cx, 3), round(cy, 3), round(cz, 3)],
      topY: round(maxY, 3),
      radius: round(radius, 3),
      extent: round(Math.max(w, d), 3),
      normal,
    };
  };

  // 1. Exact id match in cut pieces, then room items
  const exactPiece = pieceList.find((p) => p?.id && normZoneToken(p.id) === key);
  if (exactPiece) return fromPiece(exactPiece);
  const exactItem = items.find((it) => it?.id && normZoneToken(it.id) === key);
  if (exactItem) return fromItem(exactItem);

  // 2. Semantic / synonym match against cut pieces and room items
  const synonyms = new Set([key, ...(ZONE_SYNONYMS[key] || [])]);
  for (const [canon, list] of Object.entries(ZONE_SYNONYMS)) {
    if (list.includes(key)) {
      synonyms.add(canon);
      for (const s of list) synonyms.add(s);
    }
  }
  const matchesAny = (haystack) => {
    const tok = normZoneToken(haystack);
    if (!tok) return false;
    for (const syn of synonyms) {
      if (tok === syn || tok.includes(syn)) return true;
    }
    return false;
  };

  const fuzzyPiece = pieceList.find((p) => matchesAny(`${p?.id || ''} ${p?.kind || ''} ${p?.preset || ''}`));
  if (fuzzyPiece) return fromPiece(fuzzyPiece);
  const fuzzyItem = items.find((it) => matchesAny(`${it?.id || ''} ${it?.role || ''} ${it?.asset || ''}`));
  if (fuzzyItem) return fromItem(fuzzyItem);

  // 3. Room architectural features (windowWall, walls, corners, center, left/right)
  const [W = 6, D = 5] = roomData?.size || [6, 5];
  const hw = W * 0.5;
  const hd = D * 0.5;
  if (synonyms.has('window')) {
    const ww = roomData?.shell?.windowWall || 'north';
    const wt = wallTarget(ww, roomData, 1.45);
    return { id: 'window', kind: 'wall', pos: wt.pos, radius: 0.75, extent: 1.4, normal: wt.normal };
  }
  if (synonyms.has('door')) {
    const dt = wallTarget('east', roomData, 1.15);
    return { id: 'door', kind: 'wall', pos: dt.pos, radius: 0.7, extent: 1.1, normal: dt.normal };
  }
  if (['north', 'south', 'east', 'west'].includes(key)) {
    const wt = wallTarget(key, roomData, 1.35);
    return { id: key, kind: 'wall', pos: wt.pos, radius: 0.85, extent: 1.6, normal: wt.normal };
  }
  if (key === 'center') {
    return { id: 'center', kind: 'zone', pos: [0, 1.15, 0], radius: 0.9, extent: 1.4, normal: [0, 0, 1] };
  }
  if (key === 'left') {
    return { id: 'left', kind: 'zone', pos: [round(-hw * 0.45, 3), 1.2, 0], radius: 0.8, extent: 1.2, normal: [0.55, 0, 0.83] };
  }
  if (key === 'right') {
    return { id: 'right', kind: 'zone', pos: [round(hw * 0.45, 3), 1.2, 0], radius: 0.8, extent: 1.2, normal: [-0.55, 0, 0.83] };
  }
  const corners = {
    corner_nw: { pos: [-hw * 0.62, 1.25, -hd * 0.62], normal: [0.707, 0, 0.707] },
    corner_ne: { pos: [hw * 0.62, 1.25, -hd * 0.62], normal: [-0.707, 0, 0.707] },
    corner_sw: { pos: [-hw * 0.62, 1.25, hd * 0.62], normal: [0.707, 0, -0.707] },
    corner_se: { pos: [hw * 0.62, 1.25, hd * 0.62], normal: [-0.707, 0, -0.707] },
  };
  if (corners[key]) {
    return { id: key, kind: 'corner', pos: corners[key].pos.map((v) => round(v, 3)), radius: 0.85, extent: 1.4, normal: corners[key].normal };
  }
  return null;
}

/**
 * Compute horizontal unit direction from subject toward camera for an explicit viewpoint:
 * - "front": straight frontal face framing
 * - "three_quarter": classic 3/4 framing (default)
 * - "profile": 90° side profile (left or right via `side`)
 * - "reverse": counter-shot from partner's side looking back at subject, or 180°/opposite-side over-shoulder when solo
 * - "back": behind actor looking over their back into the scene
 */
export function computeViewCameraDirection({
  forward = [0, 0, 1],
  side = 'right',
  view = 'three_quarter',
  lateralFrac = 0.26,
  partnerPos = null,
  subjectPos = null,
} = {}) {
  const fwd = norm3([forward[0] || 0, 0, forward[2] || 0]);
  const right = norm3([-fwd[2], 0, fwd[0]]);
  const sideSign = side === 'left' ? -1 : 1;
  const v = VALID_CAMERA_VIEWS.includes(view) ? view : 'three_quarter';

  if (v === 'front') {
    return {
      dir: norm3([fwd[0] + right[0] * 0.06 * sideSign, 0, fwd[2] + right[2] * 0.06 * sideSign]),
      view: 'front',
      allowBehind: false,
    };
  }
  if (v === 'profile') {
    return {
      dir: norm3([right[0] * sideSign + fwd[0] * 0.06, 0, right[2] * sideSign + fwd[2] * 0.06]),
      view: 'profile',
      allowBehind: true,
    };
  }
  if (v === 'back') {
    return {
      dir: norm3([-fwd[0] + right[0] * 0.18 * sideSign, 0, -fwd[2] + right[2] * 0.18 * sideSign]),
      view: 'back',
      allowBehind: true,
    };
  }
  if (v === 'reverse') {
    if (Array.isArray(partnerPos) && Array.isArray(subjectPos)) {
      const dx = partnerPos[0] - subjectPos[0];
      const dz = partnerPos[2] - subjectPos[2];
      if (Math.hypot(dx, dz) > 0.15) {
        const toPartner = norm3([dx, 0, dz]);
        const partnerRight = norm3([-toPartner[2], 0, toPartner[0]]);
        // Look back at subject from partner's side (counter-shot onto subject's face)
        return {
          dir: norm3([toPartner[0] + partnerRight[0] * 0.42 * sideSign, 0, toPartner[2] + partnerRight[2] * 0.42 * sideSign]),
          view: 'reverse',
          allowBehind: true,
        };
      }
    }
    // Solo reverse: opposite-side over-shoulder perspective looking past actor into the scene
    return {
      dir: norm3([-fwd[0] * 0.65 + right[0] * 0.76 * sideSign, 0, -fwd[2] * 0.65 + right[2] * 0.76 * sideSign]),
      view: 'reverse',
      allowBehind: true,
    };
  }
  return {
    dir: norm3([fwd[0] + right[0] * lateralFrac * sideSign, 0, fwd[2] + right[2] * lateralFrac * sideSign]),
    view: 'three_quarter',
    allowBehind: false,
  };
}

/**
 * Compute B-roll macro/detail camera endpoints (`cam: "detail"`) aimed at a prop, room feature,
 * or 3D point with short subtle camera motion. Works with zero actors.
 */
export function computeDetailCamera({
  target = [0, 1.0, 0],
  boundsRadius = 0.25,
  normal = null,
  side = 'right',
  angle = 'level',
  move = 'push',
  fovDeg = 32,
  aspect = 9 / 16,
  roomData = null,
  offset = null,
} = {}) {
  const tgt = [Number(target[0]) || 0, Number(target[1]) || 0, Number(target[2]) || 0];
  const sideSign = side === 'left' ? -1 : 1;
  const baseNormal = Array.isArray(normal) && Math.hypot(normal[0], normal[2]) > 1e-4
    ? norm3([normal[0], 0, normal[2]])
    : inwardNormalForPoint(tgt[0], tgt[2], roomData);
  const right = norm3([-baseNormal[2], 0, baseNormal[0]]);

  let fromPos;
  if (Array.isArray(offset) && offset.length >= 3) {
    fromPos = [tgt[0] + offset[0], tgt[1] + offset[1], tgt[2] + offset[2]];
  } else {
    const vHalf = (clamp(fovDeg, 16, 75) * DEG) / 2;
    const hHalf = Math.atan(Math.tan(vHalf) * Math.max(0.35, aspect));
    const fit = boundsRadius > 0.05 ? (boundsRadius / Math.tan(Math.min(vHalf, hHalf))) * 1.45 : 0.72;
    const dist = clamp(Math.max(0.58, fit), 0.55, 2.35);
    const yOff = angle === 'high' ? dist * 0.42 : angle === 'low' ? -dist * 0.20 : dist * 0.14;
    const dir = norm3([baseNormal[0] + right[0] * 0.24 * sideSign, 0, baseNormal[2] + right[2] * 0.24 * sideSign]);
    fromPos = [
      tgt[0] + dir[0] * dist,
      Math.max(0.24, tgt[1] + yOff),
      tgt[2] + dir[2] * dist,
    ];
  }
  fromPos = roomData ? clampCameraToRoom(fromPos, roomData) : fromPos;

  const toTgt = [tgt[0] - fromPos[0], tgt[1] - fromPos[1], tgt[2] - fromPos[2]];
  let toPos = [...fromPos];
  let toFov = fovDeg;
  let moveCurve = 'smooth';

  if (move === 'push' || move === 'slow_push' || move === 'dolly_in') {
    toPos = [fromPos[0] + toTgt[0] * 0.14, fromPos[1] + toTgt[1] * 0.10, fromPos[2] + toTgt[2] * 0.14];
    toFov = Math.max(16, fovDeg - 2.5);
  } else if (move === 'pull' || move === 'dolly_out') {
    toPos = [fromPos[0] - toTgt[0] * 0.18, fromPos[1] - toTgt[1] * 0.10, fromPos[2] - toTgt[2] * 0.18];
    toFov = Math.min(72, fovDeg + 2.5);
  } else if (move === 'pan') {
    toPos = [fromPos[0] + right[0] * 0.24 * sideSign, fromPos[1], fromPos[2] + right[2] * 0.24 * sideSign];
  } else if (move === 'snap') {
    toPos = [fromPos[0] + toTgt[0] * 0.18, fromPos[1] + toTgt[1] * 0.12, fromPos[2] + toTgt[2] * 0.18];
    toFov = Math.max(16, fovDeg - 3.5);
    moveCurve = 'snap';
  } else if (move === 'whip') {
    fromPos = [fromPos[0] + right[0] * 0.55 * sideSign, fromPos[1], fromPos[2] + right[2] * 0.55 * sideSign];
    moveCurve = 'whip';
  }

  fromPos = roomData ? clampCameraToRoom(fromPos, roomData) : fromPos;
  toPos = roomData ? clampCameraToRoom(toPos, roomData) : toPos;

  return {
    from: { pos: fromPos.map((v) => round(v, 3)), target: tgt.map((v) => round(v, 3)), fov: round(fovDeg, 2) },
    to: { pos: toPos.map((v) => round(v, 3)), target: tgt.map((v) => round(v, 3)), fov: round(toFov, 2) },
    moveCurve,
  };
}

/**
 * Compute vertical overhead / top-down camera endpoints (`cam: "top"`), 3D equivalent of tabletopShot.
 * Uses a tiny horizontal epsilon so `lookAt` stays gimbal-free.
 */
export function computeTopDownCamera({
  target = [0, 0.78, 0],
  surfaceExtent = 0.85,
  height = null,
  side = 'right',
  move = 'push',
  fovDeg = 42,
  aspect = 9 / 16,
  roomData = null,
} = {}) {
  const tgt = [Number(target[0]) || 0, Number(target[1]) || 0, Number(target[2]) || 0];
  const sideSign = side === 'left' ? -1 : 1;
  const maxCeilY = roomData && roomData.shell?.type !== 'exterior'
    ? Math.max(tgt[1] + 0.65, (roomData.height || 2.85) - 0.18)
    : tgt[1] + 3.2;

  const vHalf = (clamp(fovDeg, 18, 78) * DEG) / 2;
  const hHalf = Math.atan(Math.tan(vHalf) * Math.max(0.35, aspect));
  const fitH = (Math.max(0.45, surfaceExtent) * 0.65) / Math.tan(Math.min(vHalf, hHalf));
  const desiredH = height != null && Number.isFinite(Number(height))
    ? Number(height)
    : clamp(Math.max(1.0, fitH), 0.85, 2.1);

  const camY = clamp(tgt[1] + desiredH, tgt[1] + 0.65, maxCeilY);
  const epsZ = 0.035; // tiny Z offset prevents lookAt up-vector gimbal flip
  let fromPos = [tgt[0], camY, tgt[2] + epsZ];
  let toPos = [...fromPos];
  let toTarget = [...tgt];
  let toFov = fovDeg;
  let moveCurve = 'smooth';

  if (move === 'push' || move === 'slow_push' || move === 'dolly_in') {
    toPos[1] = Math.max(tgt[1] + 0.58, camY - (camY - tgt[1]) * 0.15);
    toFov = Math.max(20, fovDeg - 3);
  } else if (move === 'pull' || move === 'dolly_out') {
    toPos[1] = Math.min(maxCeilY, camY + (camY - tgt[1]) * 0.16);
    toFov = Math.min(72, fovDeg + 3);
  } else if (move === 'pan') {
    const drift = 0.24 * sideSign;
    toPos[0] = fromPos[0] + drift;
    toTarget[0] = tgt[0] + drift;
  } else if (move === 'snap') {
    toPos[1] = Math.max(tgt[1] + 0.58, camY - (camY - tgt[1]) * 0.18);
    toFov = Math.max(20, fovDeg - 4);
    moveCurve = 'snap';
  } else if (move === 'whip') {
    fromPos[0] = tgt[0] + 0.45 * sideSign;
    moveCurve = 'whip';
  }

  fromPos = roomData ? clampCameraToRoom(fromPos, roomData) : fromPos;
  toPos = roomData ? clampCameraToRoom(toPos, roomData) : toPos;

  return {
    from: { pos: fromPos.map((v) => round(v, 3)), target: tgt.map((v) => round(v, 3)), fov: round(fovDeg, 2) },
    to: { pos: toPos.map((v) => round(v, 3)), target: toTarget.map((v) => round(v, 3)), fov: round(toFov, 2) },
    moveCurve,
  };
}

/**
 * Compute shallow-DOF 3D backdrop camera for a full-frame smartphone shot (`cam: "phone"`).
 * Frames the actor/room softly behind the 2D full-frame phone screen (or tight onto a 3D phone prop).
 */
export function computePhoneCamera({
  target = null,
  actor = null,
  roomData = null,
  side = 'right',
  move = 'push',
  fovDeg = 38,
} = {}) {
  const sideSign = side === 'left' ? -1 : 1;
  let tgt = target ? [...target] : [0, 1.25, 0];
  let dir = [0.22 * sideSign, 0, 1];
  let dist = 1.65;

  if (actor?.pos) {
    const fwd = norm3(actor.forward || [0, 0, 1]);
    const right = norm3([-fwd[2], 0, fwd[0]]);
    // Over-hand / intimate room bokeh behind the full-frame phone
    tgt = [actor.pos[0] + fwd[0] * 0.35, (actor.pos[1] ?? 0) + 1.18, actor.pos[2] + fwd[2] * 0.35];
    dir = norm3([fwd[0] * 0.72 + right[0] * 0.45 * sideSign, 0, fwd[2] * 0.72 + right[2] * 0.45 * sideSign]);
    dist = 1.15;
  } else if (target) {
    const n = inwardNormalForPoint(tgt[0], tgt[2], roomData);
    const r = norm3([-n[2], 0, n[0]]);
    dir = norm3([n[0] + r[0] * 0.18 * sideSign, 0, n[2] + r[2] * 0.18 * sideSign]);
    dist = 1.35;
  }

  let fromPos = [tgt[0] + dir[0] * dist, Math.max(0.4, tgt[1] + 0.08), tgt[2] + dir[2] * dist];
  fromPos = roomData ? clampCameraToRoom(fromPos, roomData) : fromPos;
  let toPos = [...fromPos];
  let toFov = fovDeg;
  let moveCurve = 'smooth';
  if (move === 'push' || move === 'snap') {
    toPos = [fromPos[0] - dir[0] * 0.16, fromPos[1], fromPos[2] - dir[2] * 0.16];
    toFov = fovDeg - 2;
    if (move === 'snap') moveCurve = 'snap';
  } else if (move === 'pull') {
    toPos = [fromPos[0] + dir[0] * 0.18, fromPos[1], fromPos[2] + dir[2] * 0.18];
    toFov = fovDeg + 2;
  } else if (move === 'pan') {
    const right = norm3([-dir[2], 0, dir[0]]);
    toPos = [fromPos[0] + right[0] * 0.22 * sideSign, fromPos[1], fromPos[2] + right[2] * 0.22 * sideSign];
  }
  toPos = roomData ? clampCameraToRoom(toPos, roomData) : toPos;

  return {
    from: { pos: fromPos.map((v) => round(v, 3)), target: tgt.map((v) => round(v, 3)), fov: round(fovDeg, 2) },
    to: { pos: toPos.map((v) => round(v, 3)), target: tgt.map((v) => round(v, 3)), fov: round(toFov, 2) },
    moveCurve,
  };
}
