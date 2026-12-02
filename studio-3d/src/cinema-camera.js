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

/**
 * Compute camera position & target that cleanly frames 2+ subjects inside the frustum.
 */
export function computeMultiSubjectFraming(
  subjects = [],
  { fovDeg = 40, aspect = 9 / 16, angle = 'level', side = 'right', margin = 0.78 } = {}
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
  const forward = fwdLen > 1e-4 ? [fx / fwdLen, 0, fz / fwdLen] : [0, 0, 1];
  const right = [-forward[2], 0, forward[0]];
  const sideSign = side === 'left' ? -1 : 1;

  // Camera sits roughly in front of the group (+forward) with slight side offset
  const camDir = norm3([forward[0] + right[0] * 0.22 * sideSign, 0, forward[2] + right[2] * 0.22 * sideSign]);
  const camRight = norm3(cross3([0, 1, 0], camDir));
  const camUp = norm3(cross3(camDir, camRight));

  const tanV = Math.tan((clamp(fovDeg, 12, 95) * DEG) / 2);
  const tanH = tanV * Math.max(0.25, aspect);

  let reqDist = 1.45;
  for (const p of pts) {
    const rel = [p[0] - target[0], p[1] - target[1], p[2] - target[2]];
    const rx = Math.abs(dot3(rel, camRight)) + 0.28;
    const ry = Math.abs(dot3(rel, camUp)) + 0.12;
    const rz = dot3(rel, camDir);
    const dH = rx / (tanH * margin);
    const dV = ry / (tanV * margin);
    reqDist = Math.max(reqDist, rz + Math.max(dH, dV));
  }

  const dist = clamp(reqDist, 1.2, 6.5);
  const yOff = angle === 'low' ? -0.45 : angle === 'high' ? 0.72 : 0.04;
  const pos = [
    target[0] + camDir[0] * dist,
    Math.max(0.25, target[1] + yOff),
    target[2] + camDir[2] * dist,
  ];

  return { pos, target, dist: round(dist, 3) };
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
  } = {}
) {
  const others = (otherActors || []).filter((a) => a && Array.isArray(a.pos));

  const isAxisViolation = (p) => {
    if (!preferredWorldSide || !pairPositions) return false;
    const s = horizontalActionSide(pairPositions[0], pairPositions[1], p);
    return Boolean(s && s !== 'on-axis' && s !== preferredWorldSide);
  };
  const isBehindTarget = (p, minDot = 0.12) => {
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
