// Pure Sightline Occlusion & 180°-Rule Continuity QA (browser-safe, no Node builtins)

const EPS = 1e-8;
const round = (v, digits = 3) => Number(Number(v).toFixed(digits));

/**
 * Ray-AABB slab intersection.
 * origin: [x,y,z], dir: normalized [dx,dy,dz], maxDist: distance to target, box: { min: [x,y,z], max: [x,y,z] }.
 * Returns nearest hit distance t if 0.02 < t < maxDist - 0.08, else null.
 */
export function rayIntersectsAabb(origin, dir, maxDist, box) {
  let tMin = 0.02;
  let tMax = maxDist - 0.08;
  if (tMax <= tMin) return null;

  for (let i = 0; i < 3; i++) {
    const o = origin[i];
    const d = dir[i];
    const bMin = box.min[i];
    const bMax = box.max[i];

    if (Math.abs(d) < EPS) {
      if (o < bMin || o > bMax) return null;
      continue;
    }
    let t1 = (bMin - o) / d;
    let t2 = (bMax - o) / d;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }
  return tMin;
}

/**
 * Walk up the Three.js parent chain to find the nearest tagged propId (or object name).
 */
export function findPropIdOnObject(obj) {
  let cur = obj;
  while (cur) {
    if (cur.userData && cur.userData.propId) return String(cur.userData.propId);
    if (cur.name) return String(cur.name);
    cur = cur.parent;
  }
  return 'unknown_prop';
}

/**
 * Aggregate per-point ray hits into blocking/warning sightline diagnostics.
 * points: [{ name, pos: [x,y,z], isHead?: boolean }]
 * pointHits: parallel array of null | { propId, distance }
 */
export function evaluateSightlineHits(points, pointHits, { ignorePropIds = [] } = {}) {
  const ignore = new Set(ignorePropIds);
  const totalPoints = points.length;
  let blockedCount = 0;
  let headBlocked = false;
  let headBlockerId = null;
  const blockerCounts = new Map();

  for (let i = 0; i < totalPoints; i++) {
    const pt = points[i];
    const hit = pointHits[i];
    if (!hit || ignore.has(hit.propId)) continue;
    blockedCount++;
    blockerCounts.set(hit.propId, (blockerCounts.get(hit.propId) || 0) + 1);
    if (pt.isHead && !headBlocked) {
      headBlocked = true;
      headBlockerId = hit.propId;
    }
  }

  const occludedShare = totalPoints > 0 ? round(blockedCount / totalPoints, 3) : 0;
  const blockers = [...blockerCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([propId, hits]) => ({
      propId,
      hits,
      share: totalPoints > 0 ? round(hits / totalPoints, 3) : 0,
    }));

  const issues = [];
  if (headBlocked) {
    issues.push({
      code: 'HEAD_OCCLUDED',
      severity: 'error',
      detail: `head blocked by ${headBlockerId}`,
      measure: { occludedShare, blockerId: headBlockerId },
    });
  } else if (occludedShare >= 0.5 && blockers.length > 0) {
    issues.push({
      code: 'SUBJECT_OCCLUDED',
      severity: 'error',
      detail: `${Math.round(occludedShare * 100)}% blocked by ${blockers[0].propId}`,
      measure: { occludedShare, blockerId: blockers[0].propId },
    });
  } else if (occludedShare >= 0.25 && blockers.length > 0) {
    issues.push({
      code: 'SUBJECT_OCCLUDED',
      severity: 'warning',
      detail: `${Math.round(occludedShare * 100)}% blocked by ${blockers[0].propId}`,
      measure: { occludedShare, blockerId: blockers[0].propId },
    });
  }

  return {
    ok: !issues.some((i) => i.severity === 'error'),
    totalPoints,
    blockedCount,
    occludedShare,
    headBlocked,
    blockers,
    issues,
  };
}

/**
 * Pure Node-testable occlusion check against AABBs: [{ id, min: [x,y,z], max: [x,y,z] }].
 */
export function measureOcclusionAabbs(cameraPos, points, aabbs, opts = {}) {
  const ignore = new Set(opts.ignorePropIds || []);
  const pointHits = points.map((pt) => {
    const dx = pt.pos[0] - cameraPos[0];
    const dy = pt.pos[1] - cameraPos[1];
    const dz = pt.pos[2] - cameraPos[2];
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.1) return null;
    const dir = [dx / dist, dy / dist, dz / dist];

    let best = null;
    for (const box of aabbs) {
      if (ignore.has(box.id)) continue;
      const t = rayIntersectsAabb(cameraPos, dir, dist, box);
      if (t !== null && (!best || t < best.distance)) {
        best = { propId: box.id, distance: t };
      }
    }
    return best;
  });

  return evaluateSightlineHits(points, pointHits, opts);
}

/**
 * Build a world-space AABB for a non-target actor so sightline QA detects foreground-actor occlusion.
 */
export function buildActorOccluderAabb(actor, { radius = 0.21, heightM = null } = {}) {
  const pos = actor?.pos || [0, 0, 0];
  const h = Number.isFinite(Number(heightM ?? actor?.heightM)) ? Number(heightM ?? actor.heightM) : 1.65;
  const r = Math.max(0.12, Number(radius) || 0.21);
  return {
    id: `actor:${actor?.id || 'unknown'}`,
    actorId: actor?.id || 'unknown',
    min: [pos[0] - r, (pos[1] ?? 0) + 0.08, pos[2] - r],
    max: [pos[0] + r, (pos[1] ?? 0) + h, pos[2] + r],
  };
}

/**
 * Detect whether a camera position sits inside or underneath solid room furniture (e.g., under a desk).
 */
export function auditCameraFurnitureCollision(cameraPos, roomItems = [], { pad = 0.08 } = {}) {
  if (!Array.isArray(cameraPos) || cameraPos.length < 3) {
    return { ok: true, collisions: [], issues: [] };
  }
  const [cx, cy, cz] = cameraPos;
  const collisions = [];
  const issues = [];

  for (const it of roomItems || []) {
    if (!it || it.isFloorFlat || it.isWallFixture || it.dynamic || !it.fp) continue;
    const minY = Number.isFinite(it.worldMinY) ? it.worldMinY : 0;
    const maxY = Number.isFinite(it.worldMaxY) ? it.worldMaxY : 1.0;
    if (maxY - minY < 0.18) continue;

    const minX = it.fp.minX - pad;
    const maxX = it.fp.maxX + pad;
    const minZ = it.fp.minZ - pad;
    const maxZ = it.fp.maxZ + pad;
    const inXZ = cx >= minX && cx <= maxX && cz >= minZ && cz <= maxZ;
    const inY = cy >= Math.max(0, minY - 0.04) && cy <= maxY + pad;
    if (inXZ && inY) {
      const col = {
        propId: it.id,
        cameraPos: [round(cx), round(cy), round(cz)],
        aabb: { min: [round(minX), round(minY), round(minZ)], max: [round(maxX), round(maxY), round(maxZ)] },
      };
      collisions.push(col);
      issues.push({
        code: 'CAMERA_IN_GEOMETRY',
        severity: 'error',
        propId: it.id,
        detail: `camera inside/under ${it.id} at [${round(cx, 2)}, ${round(cy, 2)}, ${round(cz, 2)}]`,
        evidence: col,
      });
    }
  }
  return { ok: issues.length === 0, collisions, issues };
}

/**
 * Detect when the camera sits directly inside a non-target actor's body cylinder.
 */
export function auditCameraActorCollision(cameraPos, otherActors = [], { minDistM = 0.36 } = {}) {
  if (!Array.isArray(cameraPos) || cameraPos.length < 3) {
    return { ok: true, collisions: [], issues: [] };
  }
  const [cx, cy, cz] = cameraPos;
  const collisions = [];
  const issues = [];
  for (const a of otherActors || []) {
    if (!a?.pos || a.pos.length < 3) continue;
    const ay0 = a.pos[1] ?? 0;
    const ay1 = ay0 + (a.heightM || 1.65) + 0.12;
    if (cy < ay0 - 0.05 || cy > ay1) continue;
    const dist = round(Math.hypot(cx - a.pos[0], cz - a.pos[2]), 3);
    if (dist < minDistM) {
      const ev = { actorId: a.id, distM: dist, cameraPos: [round(cx), round(cy), round(cz)] };
      collisions.push(ev);
      issues.push({
        code: 'CAMERA_IN_GEOMETRY',
        severity: 'error',
        actorId: a.id,
        propId: `actor:${a.id}`,
        detail: `camera ${Math.round(dist * 100)}cm from actor ${a.id} (inside body clearance)`,
        evidence: ev,
      });
    }
  }
  return { ok: issues.length === 0, collisions, issues };
}

/**
 * Detect abrupt unintended intra-cut camera teleports across sampled frames.
 * frameCamSnapshots: [{ tSec, frame, pos: [x,y,z] }]
 */
export function auditCameraTeleportJump(frameCamSnapshots = [], { maxJumpM = 0.85, allowedCutTimes = [] } = {}) {
  const jumps = [];
  const issues = [];
  for (let i = 1; i < frameCamSnapshots.length; i++) {
    const prev = frameCamSnapshots[i - 1];
    const cur = frameCamSnapshots[i];
    if (!prev?.pos || !cur?.pos) continue;
    const dt = Math.max(1e-3, (cur.tSec ?? 0) - (prev.tSec ?? 0));
    const dist = Math.hypot(cur.pos[0] - prev.pos[0], cur.pos[1] - prev.pos[1], cur.pos[2] - prev.pos[2]);
    const isAllowedCut = allowedCutTimes.some((ct) => ct >= (prev.tSec ?? 0) - 0.02 && ct <= (cur.tSec ?? 0) + 0.02);
    if (isAllowedCut) continue;
    // Allow smooth pans/dollies up to ~2.8 m/s plus a base tolerance; flag discontinuous snaps
    const allowedDist = Math.max(maxJumpM, dt * 3.2 + 0.45);
    if (dist > allowedDist) {
      const ev = {
        fromSec: round(prev.tSec ?? 0, 3),
        toSec: round(cur.tSec ?? 0, 3),
        jumpM: round(dist, 3),
        fromPos: prev.pos.map((v) => round(v, 2)),
        toPos: cur.pos.map((v) => round(v, 2)),
      };
      jumps.push(ev);
      issues.push({
        code: 'CAMERA_TELEPORT_JUMP',
        severity: 'error',
        detail: `abrupt ${round(dist, 2)}m camera jump between ${ev.fromSec}s and ${ev.toSec}s`,
        evidence: ev,
      });
    }
  }
  return { ok: issues.length === 0, jumps, issues };
}

/**
 * Three.js raycast occlusion check against inst.occluders plus optional extraAabbs (e.g. foreground actors).
 */
export function measureOcclusionThree(THREE, camera, points, occluderRoots = [], opts = {}) {
  const extraAabbs = Array.isArray(opts.extraAabbs) ? opts.extraAabbs : [];
  if (!points.length || (!occluderRoots.length && !extraAabbs.length)) {
    return evaluateSightlineHits(points, points.map(() => null), opts);
  }
  const ignore = new Set(opts.ignorePropIds || []);
  const raycaster = new THREE.Raycaster();
  const camPos = new THREE.Vector3();
  camera.getWorldPosition(camPos);
  const camArr = [camPos.x, camPos.y, camPos.z];

  const targetVec = new THREE.Vector3();
  const dirVec = new THREE.Vector3();

  const pointHits = points.map((pt) => {
    targetVec.set(pt.pos[0], pt.pos[1], pt.pos[2]);
    dirVec.subVectors(targetVec, camPos);
    const dist = dirVec.length();
    if (dist <= 0.12) return null;
    dirVec.divideScalar(dist);

    let best = null;
    if (occluderRoots.length) {
      raycaster.set(camPos, dirVec);
      raycaster.near = 0.02;
      raycaster.far = Math.max(0.05, dist - 0.08);

      const hits = raycaster.intersectObjects(occluderRoots, true);
      for (const h of hits) {
        const mat = h.object?.material;
        if (mat && mat.transparent && mat.opacity === 0) continue;
        if (h.object && h.object.visible === false) continue;
        const propId = findPropIdOnObject(h.object);
        if (ignore.has(propId)) continue;
        best = { propId, distance: h.distance };
        break;
      }
    }

    if (extraAabbs.length) {
      const dirArr = [dirVec.x, dirVec.y, dirVec.z];
      for (const box of extraAabbs) {
        if (!box || ignore.has(box.id)) continue;
        const t = rayIntersectsAabb(camArr, dirArr, dist, box);
        if (t !== null && (!best || t < best.distance)) {
          best = { propId: box.id, distance: t };
        }
      }
    }
    return best;
  });

  return evaluateSightlineHits(points, pointHits, opts);
}

/**
 * Extract world-space sample points from a VRM actor for sightline testing.
 */
export function extractActorSamplePoints(THREE, actor) {
  actor.vrm.scene.updateMatrixWorld(true);
  const base = actor.vrm.scene.position;
  const h = actor.heightM || 1.65;
  const v = new THREE.Vector3();

  const readBone = (boneName) => {
    const node = actor.vrm.humanoid?.getNormalizedBoneNode?.(boneName);
    if (!node) return null;
    node.getWorldPosition(v);
    return [v.x, v.y, v.z];
  };

  const headPos = readBone('head') || [base.x, base.y + h * 0.88, base.z];
  const chestPos = readBone('upperChest') || readBone('chest') || [base.x, base.y + h * 0.68, base.z];
  const hipsPos = readBone('hips') || [base.x, base.y + h * 0.52, base.z];

  const points = [
    { name: 'head', pos: headPos, isHead: true },
    { name: 'torso', pos: chestPos, isHead: false },
    { name: 'hips', pos: hipsPos, isHead: false },
  ];

  for (const boneName of ['leftShoulder', 'rightShoulder', 'leftHand', 'rightHand']) {
    const pos = readBone(boneName);
    if (pos) points.push({ name: boneName, pos, isHead: false });
  }
  return points;
}

/**
 * Determine which side of the horizontal action line (posA -> posB) the camera sits on.
 * Returns 'left', 'right', 'on-axis', or null if A and B coincide.
 */
export function sideOfActionLine(posA, posB, cameraPos, onAxisThreshold = 0.08) {
  const ax = posB[0] - posA[0];
  const az = posB[2] - posA[2];
  const len = Math.hypot(ax, az);
  if (len < 1e-4) return null;
  const signed = (az * (cameraPos[0] - posA[0]) - ax * (cameraPos[2] - posA[2])) / len;
  if (Math.abs(signed) < onAxisThreshold) return 'on-axis';
  return signed > 0 ? 'left' : 'right';
}

/**
 * Check 180°-rule continuity across consecutive cuts in the same room sharing the same actor pair.
 * cutSnapshots: [{ cutId, room, cameraPos: [x,y,z], actors: [{ id, pos: [x,y,z] }] }]
 */
export function auditAxisContinuity(cutSnapshots = []) {
  const perCutSide = [];
  const jumps = [];

  let prev = null;
  for (const snap of cutSnapshots) {
    const actors = (snap.actors || []).filter((a) => a && a.id && Array.isArray(a.pos));
    if (actors.length < 2) {
      prev = { cutId: snap.cutId, room: snap.room, pairKey: null, side: null };
      perCutSide.push({ cutId: snap.cutId, pair: null, side: null });
      continue;
    }
    const sorted = [...actors].sort((a, b) => a.id.localeCompare(b.id));
    const a = sorted[0];
    const b = sorted[1];
    const pair = [a.id, b.id];
    const pairKey = pair.join('|');
    const side = sideOfActionLine(a.pos, b.pos, snap.cameraPos);

    perCutSide.push({ cutId: snap.cutId, pair, side });

    if (
      prev &&
      prev.room === snap.room &&
      prev.pairKey === pairKey &&
      ((prev.side === 'left' && side === 'right') || (prev.side === 'right' && side === 'left'))
    ) {
      jumps.push({
        code: 'AXIS_JUMP_180',
        severity: 'error',
        prevCutId: prev.cutId,
        cutId: snap.cutId,
        room: snap.room,
        pair,
        fromSide: prev.side,
        toSide: side,
        evidence: {
          prevCameraPos: prev.cameraPos ? prev.cameraPos.map((v) => round(v, 2)) : null,
          cameraPos: snap.cameraPos ? snap.cameraPos.map((v) => round(v, 2)) : null,
        },
      });
    }
    prev = { cutId: snap.cutId, room: snap.room, pairKey, side, cameraPos: snap.cameraPos || null };
  }

  return { ok: jumps.length === 0, jumps, perCutSide };
}
