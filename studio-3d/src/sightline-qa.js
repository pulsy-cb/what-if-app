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
    });
  } else if (occludedShare >= 0.5 && blockers.length > 0) {
    issues.push({
      code: 'SUBJECT_OCCLUDED',
      severity: 'error',
      detail: `${Math.round(occludedShare * 100)}% blocked by ${blockers[0].propId}`,
    });
  } else if (occludedShare >= 0.25 && blockers.length > 0) {
    issues.push({
      code: 'SUBJECT_OCCLUDED',
      severity: 'warning',
      detail: `${Math.round(occludedShare * 100)}% blocked by ${blockers[0].propId}`,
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
 * Three.js raycast occlusion check against inst.occluders.
 */
export function measureOcclusionThree(THREE, camera, points, occluderRoots = [], opts = {}) {
  if (!points.length || !occluderRoots.length) {
    return evaluateSightlineHits(points, points.map(() => null), opts);
  }
  const ignore = new Set(opts.ignorePropIds || []);
  const raycaster = new THREE.Raycaster();
  const camPos = new THREE.Vector3();
  camera.getWorldPosition(camPos);

  const targetVec = new THREE.Vector3();
  const dirVec = new THREE.Vector3();

  const pointHits = points.map((pt) => {
    targetVec.set(pt.pos[0], pt.pos[1], pt.pos[2]);
    dirVec.subVectors(targetVec, camPos);
    const dist = dirVec.length();
    if (dist <= 0.12) return null;
    dirVec.divideScalar(dist);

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
      return { propId, distance: h.distance };
    }
    return null;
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
        severity: 'warning',
        prevCutId: prev.cutId,
        cutId: snap.cutId,
        room: snap.room,
        pair,
        fromSide: prev.side,
        toSide: side,
      });
    }
    prev = { cutId: snap.cutId, room: snap.room, pairKey, side };
  }

  return { jumps, perCutSide };
}
