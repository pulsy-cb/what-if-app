// Foreground blockers: how much of the frame is eaten by an object standing between the camera and
// the people we are filming, and which camera azimuth gets rid of it.
//
// zeqhrkq02lg3d C01: a door carried by the parents (a cut piece, not a room item) filled half of the
// 9:16 frame in front of them. The sightline QA only tests whether the subject's own body points
// are hidden, by room occluders only, so a big object beside the subject passed unnoticed.
//
// Generic: room items (axis-aligned footprints) and cut pieces (yaw-rotated boxes), any camera,
// any number of subjects. Pure math on plain arrays.

import { roomRayExit } from './cinema-camera.js';

/** Share of the story area (frame above the subjects' hips) an object may cover before it is a blocker. */
export const FOREGROUND_SHARE_WARN = 0.35;
/** Hit must be at least this much closer than the subject to count as foreground. */
const FOREGROUND_MARGIN_M = 0.3;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * @typedef {{ id: string, center: number[], half: number[], yaw?: number, kind?: string }} Blocker
 *   box rotated by `yaw` around Y (radians), half extents in its own frame.
 */

/** Room items (fp footprint + world heights) → blockers. Floor-flat, wall fixtures and tiny items are skipped. */
export function blockersFromRoomItems(items = [], { ignore = [] } = {}) {
  const skip = new Set(ignore);
  const out = [];
  for (const it of items) {
    if (!it?.fp || it.isFloorFlat || it.isWallFixture || skip.has(it.id)) continue;
    const minY = Number.isFinite(it.worldMinY) ? it.worldMinY : 0;
    const maxY = Number.isFinite(it.worldMaxY) ? it.worldMaxY : 1;
    if (maxY - minY < 0.18) continue;
    out.push({
      id: it.id,
      kind: 'item',
      center: [(it.fp.minX + it.fp.maxX) / 2, (minY + maxY) / 2, (it.fp.minZ + it.fp.maxZ) / 2],
      half: [(it.fp.maxX - it.fp.minX) / 2, (maxY - minY) / 2, (it.fp.maxZ - it.fp.minZ) / 2],
      yaw: 0,
    });
  }
  return out;
}

/** Ray (origin, unit dir) against a yaw-rotated box: entry distance or null. */
export function rayHitsBlocker(origin, dir, b) {
  const c = Math.cos(-(b.yaw || 0));
  const s = Math.sin(-(b.yaw || 0));
  const rel = sub(origin, b.center);
  // Rotate into the box frame (rotation around Y by -yaw).
  const o = [rel[0] * c + rel[2] * s, rel[1], -rel[0] * s + rel[2] * c];
  const d = [dir[0] * c + dir[2] * s, dir[1], -dir[0] * s + dir[2] * c];
  let t0 = -Infinity;
  let t1 = Infinity;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(d[k]) < 1e-9) {
      if (Math.abs(o[k]) > b.half[k]) return null;
      continue;
    }
    let ta = (-b.half[k] - o[k]) / d[k];
    let tb = (b.half[k] - o[k]) / d[k];
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return null;
  }
  if (t1 < 0) return null;
  return Math.max(0, t0);
}

/**
 * Is the box what somebody sits / lies on? Their hips are over its footprint and above its bottom
 * (a bed's headboard or a chair's backrest may rise above the chest: the footprint decides).
 */
function supportsSomeone(b, people) {
  const c = Math.cos(-(b.yaw || 0));
  const s = Math.sin(-(b.yaw || 0));
  const bottom = b.center[1] - b.half[1];
  return people.some((p) => {
    const rx = p.hips[0] - b.center[0];
    const rz = p.hips[2] - b.center[2];
    const lx = rx * c + rz * s;
    const lz = -rx * s + rz * c;
    return Math.abs(lx) <= b.half[0] + 0.05 && Math.abs(lz) <= b.half[2] + 0.05 && p.hips[1] > bottom + 0.1;
  });
}

function cameraBasis({ pos, target, fovDeg, aspect }) {
  const fwd = norm(sub(target, pos));
  let right = cross(fwd, [0, 1, 0]);
  if (len(right) < 1e-6) right = [1, 0, 0];
  right = norm(right);
  const up = cross(right, fwd);
  const tanV = Math.tan(((fovDeg || 40) * Math.PI) / 360);
  return { fwd, right, up, tanV, tanH: tanV * (aspect || 9 / 16) };
}

/** Screen v (-1 bottom .. 1 top) of a world point; null behind the camera. */
function screenV(cam, basis, p) {
  const rel = sub(p, cam.pos);
  const depth = dot(rel, basis.fwd);
  if (depth <= 1e-3) return null;
  return dot(rel, basis.up) / (depth * basis.tanV);
}

function nearestHit(origin, dir, blockers, maxDist) {
  let best = null;
  for (const b of blockers) {
    const t = rayHitsBlocker(origin, dir, b);
    if (t !== null && t < maxDist && (!best || t < best.t)) best = { id: b.id, t };
  }
  return best;
}

/**
 * An object is a foreground blocker when it hides part of somebody in the cut (framed subject or
 * not), or stands in front of / level with the framed subjects. Furniture behind the subject is
 * background and never counted.
 * @param {{ pos: number[], target: number[], fovDeg: number, aspect: number }} cam
 * @param {Blocker[]} blockers objects that may stand in front (never the props the action uses)
 * @param {{ id?: string, head: number[], chest: number[], hips: number[] }[]} subjects framed people
 * @param {{ others?: { id?: string, head: number[], chest: number[], hips: number[] }[], cols?: number, rows?: number }} [o]
 *   others: the other people of the cut (an object hiding them is a blocker too)
 * @returns {{ share: number, objects: { id: string, share: number, headBlocked: boolean, chestBlocked: boolean, hides: string[] }[] }}
 */
export function measureForegroundCoverage(cam, allBlockers, subjects, { others = [], cols = 12, rows = 21 } = {}) {
  const people = [...subjects, ...others];
  // The bed someone lies on, the sofa someone sits on: support, not an obstacle.
  const blockers = allBlockers.filter((b) => !supportsSomeone(b, people));
  if (!blockers.length || !subjects.length) return { share: 0, objects: [] };
  const basis = cameraBasis(cam);
  const chestDist = (s) => len(sub(s.chest, cam.pos));
  const nearestSubject = Math.min(...subjects.map(chestDist));
  const farthestPerson = Math.max(...people.map(chestDist));
  // Story area: from the lowest hips line up. A table in front of a seated person is staging, a
  // door in front of their face is not.
  const hipsV = subjects.map((s) => screenV(cam, basis, s.hips)).filter((v) => v !== null);
  const bottomV = hipsV.length ? Math.max(-1, Math.min(1, Math.min(...hipsV))) : -1;

  const blockedBy = (p) => {
    const d = sub(p, cam.pos);
    const dist = len(d);
    return dist > 0.1 ? nearestHit(cam.pos, norm(d), blockers, dist - 0.05)?.id || null : null;
  };
  const hides = new Map(); // object id -> Set of people ids it hides (any body point)
  const heads = new Set();
  const chests = new Set();
  people.forEach((p, i) => {
    const framed = i < subjects.length;
    for (const part of ['head', 'chest', 'hips']) {
      const id = blockedBy(p[part]);
      if (!id) continue;
      if (!hides.has(id)) hides.set(id, new Set());
      hides.get(id).add(p.id || `#${i}`);
      if (framed && part === 'head') heads.add(id);
      if (framed && part === 'chest') chests.add(id);
    }
  });

  const per = new Map();
  const nearestT = new Map();
  let area = 0;
  for (let r = 0; r < rows; r++) {
    const v = -1 + (2 * (r + 0.5)) / rows;
    if (v < bottomV) continue;
    for (let c = 0; c < cols; c++) {
      const u = -1 + (2 * (c + 0.5)) / cols;
      const dir = norm([
        basis.fwd[0] + basis.right[0] * u * basis.tanH + basis.up[0] * v * basis.tanV,
        basis.fwd[1] + basis.right[1] * u * basis.tanH + basis.up[1] * v * basis.tanV,
        basis.fwd[2] + basis.right[2] * u * basis.tanH + basis.up[2] * v * basis.tanV,
      ]);
      area++;
      // Anything past the farthest person is background.
      const hit = nearestHit(cam.pos, dir, blockers, farthestPerson);
      if (!hit) continue;
      per.set(hit.id, (per.get(hit.id) || 0) + 1);
      nearestT.set(hit.id, Math.min(nearestT.get(hit.id) ?? Infinity, hit.t));
    }
  }
  // In front of / level with the framed subject, or hiding somebody. Behind the subject = background.
  const foreground = (id) => hides.has(id) || (nearestT.get(id) ?? Infinity) < nearestSubject + FOREGROUND_MARGIN_M;
  const ids = new Set([...per.keys(), ...hides.keys()].filter(foreground));
  const objects = [...ids]
    .map((id) => ({
      id,
      share: area ? (per.get(id) || 0) / area : 0,
      headBlocked: heads.has(id),
      chestBlocked: chests.has(id),
      hides: [...(hides.get(id) || [])],
    }))
    .sort((a, b) => b.share - a.share);
  const covered = objects.reduce((n, o) => n + (per.get(o.id) || 0), 0);
  return { share: area ? covered / area : 0, objects };
}

/** One number to minimise: frame eaten, a lot for a hidden face, some for a hidden chest or person. */
export function blockerCost(m) {
  const head = m.objects.some((o) => o.headBlocked) ? 2 : 0;
  const chest = m.objects.some((o) => o.chestBlocked) ? 0.7 : 0;
  const hidden = m.objects.reduce((n, o) => n + o.hides.length, 0) * 0.3;
  return Math.max(0, m.share - FOREGROUND_SHARE_WARN * 0.5) + head + chest + hidden;
}

export function isBlocked(m) {
  return m.objects.some((o) => o.share > FOREGROUND_SHARE_WARN || o.headBlocked || o.chestBlocked);
}

const AZIMUTHS_DEG = [15, -15, 30, -30, 45, -45, 60, -60, 75, -75];

/**
 * If an object blocks the shot, turn the camera around the target (same height, same distance when
 * the room allows) to the nearest azimuth that clears it.
 * @param {{ pos, target, fovDeg, aspect }} cam
 * @param {{ roomData?: object, sideOk?: (pos: number[]) => boolean, insideFurniture?: (pos: number[]) => boolean }} [o]
 * @returns {{ offsetDeg: number, pos: number[], before: object, after: object }}
 */
export function pickClearAzimuth(cam, blockers, subjects, { others = [], roomData = null, sideOk = null, insideFurniture = null } = {}) {
  const before = measureForegroundCoverage(cam, blockers, subjects, { others });
  const none = { offsetDeg: 0, pos: cam.pos, before, after: before };
  if (!isBlocked(before)) return none;
  const baseCost = blockerCost(before);
  const rel = sub(cam.pos, cam.target);
  const horiz = Math.hypot(rel[0], rel[2]);
  if (horiz < 0.2) return none;
  let best = null;
  for (const deg of AZIMUTHS_DEG) {
    const a = (deg * Math.PI) / 180;
    const dir = [(rel[0] * Math.cos(a) - rel[2] * Math.sin(a)) / horiz, 0, (rel[0] * Math.sin(a) + rel[2] * Math.cos(a)) / horiz];
    const d = Math.min(horiz, roomRayExit(cam.target, dir, roomData));
    if (d < horiz * 0.7) continue; // would need to push in too close: a different shot, not a fix
    const pos = [cam.target[0] + dir[0] * d, cam.pos[1], cam.target[2] + dir[2] * d];
    if (sideOk && !sideOk(pos)) continue;
    if (insideFurniture && insideFurniture(pos)) continue;
    const m = measureForegroundCoverage({ ...cam, pos }, blockers, subjects, { others });
    const cost = blockerCost(m) + Math.abs(deg) / 150;
    if (!best || cost < best.cost) best = { offsetDeg: deg, pos, after: m, cost };
    if (!isBlocked(m)) break; // nearest clear azimuth wins
  }
  if (!best || best.cost >= baseCost - 0.1) return none;
  return { offsetDeg: best.offsetDeg, pos: best.pos, before, after: best.after };
}
