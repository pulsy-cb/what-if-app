// Pure Interaction-First Layout & Action-Anchor Engine (browser/Node-safe, no Node builtins)

const EPS = 1e-8;
const round = (v, digits = 3) => Number(Number(v).toFixed(digits));

/**
 * Exact 2D Euclidean distance from point (px, pz) to segment (ax, az) -> (bx, bz),
 * plus normalized tangent [tx, tz] and perpendicular normal [nx, nz].
 */
export function distPointToSegment2D(px, pz, ax, az, bx, bz) {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq < EPS) {
    return {
      dist: Math.hypot(px - ax, pz - az),
      t: 0,
      cx: ax,
      cz: az,
      tx: 1,
      tz: 0,
      nx: 0,
      nz: 1,
    };
  }
  const len = Math.sqrt(lenSq);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / lenSq));
  const cx = ax + t * vx;
  const cz = az + t * vz;
  const tx = vx / len;
  const tz = vz / len;
  return {
    dist: Math.hypot(px - cx, pz - cz),
    t,
    cx,
    cz,
    tx,
    tz,
    nx: -tz,
    nz: tx,
  };
}

/**
 * Resolve `[x, z]` OR `{ anchor: itemId, offset?: [dx, dz] }` against placed items.
 */
export function resolvePointSpec(spec, placed) {
  if (Array.isArray(spec) && spec.length >= 2) {
    const x = Number(spec[0]);
    const z = Number(spec[1]);
    return Number.isFinite(x) && Number.isFinite(z) ? [x, z] : null;
  }
  if (spec && typeof spec === 'object' && spec.anchor) {
    const ref = placed?.[spec.anchor];
    if (!ref) return null;
    const dx = Number(spec.offset?.[0] || 0);
    const dz = Number(spec.offset?.[1] || 0);
    return [ref.centerX + dx, ref.centerZ + dz];
  }
  return null;
}

function segmentIntersectsAabb2D(ax, az, bx, bz, minX, maxX, minZ, maxZ) {
  let t0 = 0;
  let t1 = 1;
  const checks = [
    [bx - ax, ax, minX, maxX],
    [bz - az, az, minZ, maxZ],
  ];
  for (const [d, o, bMin, bMax] of checks) {
    if (Math.abs(d) < EPS) {
      if (o < bMin || o > bMax) return false;
      continue;
    }
    let n = (bMin - o) / d;
    let f = (bMax - o) / d;
    if (n > f) {
      const tmp = n;
      n = f;
      f = tmp;
    }
    t0 = Math.max(t0, n);
    t1 = Math.min(t1, f);
    if (t0 > t1) return false;
  }
  return true;
}

function aabbTouchesCorridor(fp, ax, az, bx, bz, halfWidth) {
  const minX = fp.minX - halfWidth;
  const maxX = fp.maxX + halfWidth;
  const minZ = fp.minZ - halfWidth;
  const maxZ = fp.maxZ + halfWidth;
  if (segmentIntersectsAabb2D(ax, az, bx, bz, minX, maxX, minZ, maxZ)) return true;

  const corners = [
    [(fp.minX + fp.maxX) * 0.5, (fp.minZ + fp.maxZ) * 0.5],
    [fp.minX, fp.minZ],
    [fp.maxX, fp.minZ],
    [fp.minX, fp.maxZ],
    [fp.maxX, fp.maxZ],
  ];
  for (const [cx, cz] of corners) {
    if (distPointToSegment2D(cx, cz, ax, az, bx, bz).dist < halfWidth) return true;
  }
  return false;
}

/**
 * Find floor items that encroach on a walkCorridor segment.
 */
export function findCorridorBlockingItems(corridor, floorItems, placed, { ignoreIds = new Set() } = {}) {
  const from = resolvePointSpec(corridor.from, placed);
  const to = resolvePointSpec(corridor.to, placed);
  if (!from || !to) return [];
  const halfWidth = Math.max(0.25, (Number(corridor.width) || 0.85) * 0.5);

  const blockers = [];
  for (const it of floorItems) {
    if (ignoreIds.has(it.id)) continue;
    if (aabbTouchesCorridor(it.fp, from[0], from[1], to[0], to[1], halfWidth)) {
      blockers.push(it);
    }
  }
  return blockers;
}

function rayIntersectsBox3D(origin, target, box, padXZ = 0.25) {
  const dx = target[0] - origin[0];
  const dy = target[1] - origin[1];
  const dz = target[2] - origin[2];
  let t0 = 0.02;
  let t1 = 0.98;
  const axes = [
    [origin[0], dx, box.minX - padXZ, box.maxX + padXZ],
    [origin[1], dy, box.minY, box.maxY],
    [origin[2], dz, box.minZ - padXZ, box.maxZ + padXZ],
  ];
  for (const [o, d, bMin, bMax] of axes) {
    if (Math.abs(d) < EPS) {
      if (o < bMin || o > bMax) return false;
      continue;
    }
    let n = (bMin - o) / d;
    let f = (bMax - o) / d;
    if (n > f) {
      const tmp = n;
      n = f;
      f = tmp;
    }
    t0 = Math.max(t0, n);
    t1 = Math.min(t1, f);
    if (t0 > t1) return false;
  }
  return true;
}

/**
 * Find standing items that block the 3D sightline ray of a reserved cameraZone.
 * Respects vertical height: low floor items under an eye-level ray are NOT flagged.
 */
export function findCameraZoneBlockingItems(zone, items, { ignoreIds = new Set() } = {}) {
  const pos = zone?.pos;
  const lookAt = zone?.lookAt;
  if (!Array.isArray(pos) || pos.length < 3 || !Array.isArray(lookAt) || lookAt.length < 3) return [];
  const padXZ = Number.isFinite(Number(zone.clearanceRadius)) ? Number(zone.clearanceRadius) : 0.25;

  const blockers = [];
  for (const it of items) {
    if (ignoreIds.has(it.id) || it.isFloorFlat || it.dynamic) continue;
    const hit = rayIntersectsBox3D(
      pos,
      lookAt,
      {
        minX: it.fp.minX,
        maxX: it.fp.maxX,
        minY: it.worldMinY,
        maxY: it.worldMaxY,
        minZ: it.fp.minZ,
        maxZ: it.fp.maxZ,
      },
      padXZ
    );
    if (hit) blockers.push(it);
  }
  return blockers;
}

/**
 * Clamp a prop's local surface offset (dx, dz) so it sits within `maxEdgeDist` (default 0.30m)
 * of a reachable surface edge while staying inside the surface with `edgePad = 0.02m`.
 */
export function clampGraspableLocalOffset(refM, itemM, dx, dz, { edge = 'nearest', maxEdgeDist = 0.30 } = {}) {
  const edgePad = 0.02;
  const halfItemX = Math.min(itemM.size.x * 0.5, refM.size.x / 3);
  const halfItemZ = Math.min(itemM.size.z * 0.5, refM.size.z / 3);

  const minAllowX = refM.minX + halfItemX + edgePad;
  const maxAllowX = refM.maxX - halfItemX - edgePad;
  const minAllowZ = refM.minZ + halfItemZ + edgePad;
  const maxAllowZ = refM.maxZ - halfItemZ - edgePad;

  let cx = Math.max(minAllowX, Math.min(maxAllowX, Number(dx) || 0));
  let cz = Math.max(minAllowZ, Math.min(maxAllowZ, Number(dz) || 0));

  const dists = {
    front: refM.maxZ - cz,
    back: cz - refM.minZ,
    right: refM.maxX - cx,
    left: cx - refM.minX,
  };

  let edgeUsed = edge;
  if (!edgeUsed || edgeUsed === 'nearest' || !(edgeUsed in dists)) {
    edgeUsed = Object.entries(dists).sort((a, b) => a[1] - b[1])[0][0];
  }

  const limit = Math.max(0.05, Number(maxEdgeDist) || 0.30);
  let clamped = false;

  if (edgeUsed === 'front' && dists.front > limit) {
    cz = Math.max(minAllowZ, Math.min(maxAllowZ, refM.maxZ - Math.max(halfItemZ + edgePad, limit * 0.72)));
    clamped = true;
  } else if (edgeUsed === 'back' && dists.back > limit) {
    cz = Math.max(minAllowZ, Math.min(maxAllowZ, refM.minZ + Math.max(halfItemZ + edgePad, limit * 0.72)));
    clamped = true;
  } else if (edgeUsed === 'right' && dists.right > limit) {
    cx = Math.max(minAllowX, Math.min(maxAllowX, refM.maxX - Math.max(halfItemX + edgePad, limit * 0.72)));
    clamped = true;
  } else if (edgeUsed === 'left' && dists.left > limit) {
    cx = Math.max(minAllowX, Math.min(maxAllowX, refM.minX + Math.max(halfItemX + edgePad, limit * 0.72)));
    clamped = true;
  }

  const finalDists = {
    front: refM.maxZ - cz,
    back: cz - refM.minZ,
    right: refM.maxX - cx,
    left: cx - refM.minX,
  };

  return {
    dx: round(cx, 4),
    dz: round(cz, 4),
    clamped,
    edgeUsed,
    edgeDist: round(finalDists[edgeUsed], 3),
  };
}

function rotatedFootprintAt(item, newX, newZ) {
  const dx = newX - item.x;
  const dz = newZ - item.z;
  return {
    fx: item.fp.fx,
    fz: item.fp.fz,
    minX: item.fp.minX + dx,
    maxX: item.fp.maxX + dx,
    minZ: item.fp.minZ + dz,
    maxZ: item.fp.maxZ + dz,
  };
}

function collidesWithAnyFloorItem(candidateFp, selfId, floorItems) {
  for (const other of floorItems) {
    if (other.id === selfId) continue;
    const ox = Math.min(candidateFp.maxX, other.fp.maxX) - Math.max(candidateFp.minX, other.fp.minX);
    const oz = Math.min(candidateFp.maxZ, other.fp.maxZ) - Math.max(candidateFp.minZ, other.fp.minZ);
    if (ox > 0.02 && oz > 0.02) return true;
  }
  return false;
}

function clearsAllReservedZones(candidateFp, item, interactions, placed) {
  for (const cor of interactions?.walkCorridors || []) {
    const from = resolvePointSpec(cor.from, placed);
    const to = resolvePointSpec(cor.to, placed);
    if (!from || !to) continue;
    const halfW = Math.max(0.25, (Number(cor.width) || 0.85) * 0.5);
    if (aabbTouchesCorridor(candidateFp, from[0], from[1], to[0], to[1], halfW)) return false;
  }
  for (const zone of interactions?.cameraZones || []) {
    if (!Array.isArray(zone.pos) || !Array.isArray(zone.lookAt)) continue;
    const padXZ = Number.isFinite(Number(zone.clearanceRadius)) ? Number(zone.clearanceRadius) : 0.25;
    if (
      rayIntersectsBox3D(
        zone.pos,
        zone.lookAt,
        {
          minX: candidateFp.minX,
          maxX: candidateFp.maxX,
          minY: item.worldMinY,
          maxY: item.worldMaxY,
          minZ: candidateFp.minZ,
          maxZ: candidateFp.maxZ,
        },
        padXZ
      )
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Relocate unprotected decorative floor items that block reserved walkCorridors or cameraZones.
 */
export function relocateConflictingDecor({ interactions, list, placed, roomSize, isProtectedId }) {
  if (!interactions) return [];
  const [W, D] = roomSize;
  const halfW = W * 0.5;
  const halfD = D * 0.5;

  const floorItems = list.filter((it) => !it.onSurfaceOf && !it.isFloorFlat && !it.isWallFixture && !it.dynamic);
  const conflictReasons = new Map();

  for (const cor of interactions.walkCorridors || []) {
    const blockers = findCorridorBlockingItems(cor, floorItems, placed);
    for (const b of blockers) {
      if (!conflictReasons.has(b.id)) {
        const from = resolvePointSpec(cor.from, placed);
        const to = resolvePointSpec(cor.to, placed);
        const seg = from && to ? distPointToSegment2D(b.centerX, b.centerZ, from[0], from[1], to[0], to[1]) : null;
        conflictReasons.set(b.id, {
          reason: `walkCorridor:${cor.id || 'corridor'}`,
          nx: seg ? seg.nx : 1,
          nz: seg ? seg.nz : 0,
        });
      }
    }
  }

  for (const zone of interactions.cameraZones || []) {
    const blockers = findCameraZoneBlockingItems(zone, floorItems);
    for (const b of blockers) {
      if (!conflictReasons.has(b.id)) {
        const seg = distPointToSegment2D(
          b.centerX,
          b.centerZ,
          zone.pos[0],
          zone.pos[2],
          zone.lookAt[0],
          zone.lookAt[2]
        );
        conflictReasons.set(b.id, {
          reason: `cameraZone:${zone.id || 'cam'}`,
          nx: seg.nx,
          nz: seg.nz,
        });
      }
    }
  }

  const relocated = [];
  for (const [id, info] of conflictReasons.entries()) {
    if (isProtectedId && isProtectedId(id)) continue;
    const item = placed[id];
    if (!item || item.onSurfaceOf || item.isFloorFlat || item.isWallFixture || item.dynamic || item.againstWall) {
      continue;
    }

    const candidates = [];
    for (const dist of [0.45, 0.75, 1.1, 1.5, 2.0]) {
      candidates.push([item.x + info.nx * dist, item.z + info.nz * dist]);
      candidates.push([item.x - info.nx * dist, item.z - info.nz * dist]);
      candidates.push([item.x + info.nz * dist, item.z - info.nx * dist]);
      candidates.push([item.x - info.nz * dist, item.z + info.nx * dist]);
    }
    const margin = 0.15;
    candidates.push(
      [-halfW + item.fp.fx * 0.5 + margin, -halfD + item.fp.fz * 0.5 + margin],
      [halfW - item.fp.fx * 0.5 - margin, -halfD + item.fp.fz * 0.5 + margin],
      [-halfW + item.fp.fx * 0.5 + margin, halfD - item.fp.fz * 0.5 - margin],
      [halfW - item.fp.fx * 0.5 - margin, halfD - item.fp.fz * 0.5 - margin]
    );

    let chosen = null;
    for (const [cx, cz] of candidates) {
      const fp = rotatedFootprintAt(item, cx, cz);
      if (fp.minX < -halfW + 0.05 || fp.maxX > halfW - 0.05 || fp.minZ < -halfD + 0.05 || fp.maxZ > halfD - 0.05) {
        continue;
      }
      if (collidesWithAnyFloorItem(fp, item.id, floorItems)) continue;
      if (!clearsAllReservedZones(fp, item, interactions, placed)) continue;
      chosen = { x: cx, z: cz, fp };
      break;
    }

    if (chosen) {
      const oldX = round(item.x, 3);
      const oldZ = round(item.z, 3);
      const dx = chosen.x - item.x;
      const dz = chosen.z - item.z;
      item.x = round(chosen.x, 3);
      item.z = round(chosen.z, 3);
      item.centerX = round(item.centerX + dx, 3);
      item.centerZ = round(item.centerZ + dz, 3);
      item.fp = chosen.fp;
      relocated.push({
        propId: item.id,
        from: [oldX, oldZ],
        to: [item.x, item.z],
        reason: info.reason,
      });
    }
  }

  return relocated;
}

/**
 * Evaluate the full room interaction contract and produce ready-to-use `actionAnchors`.
 */
export function evaluateInteractionContract({ interactions, list, placed, nav, relocated = [] }) {
  const actionAnchors = {
    corridors: {},
    handovers: {},
    graspables: {},
    seats: {},
    cameraZones: {},
  };

  if (!interactions || typeof interactions !== 'object') {
    return {
      report: { ok: true, checkedCount: 0, issues: [], relocated: [] },
      actionAnchors,
    };
  }

  const issues = [];
  let checkedCount = 0;
  const floorItems = list.filter((it) => !it.onSurfaceOf && !it.isFloorFlat && !it.isWallFixture && !it.dynamic);

  // 1. Walk corridors
  for (let i = 0; i < (interactions.walkCorridors || []).length; i++) {
    const cor = interactions.walkCorridors[i];
    const cid = cor.id || `corridor_${i + 1}`;
    checkedCount++;
    const from = resolvePointSpec(cor.from, placed);
    const to = resolvePointSpec(cor.to, placed);
    if (!from || !to) {
      issues.push({ code: 'CORRIDOR_ANCHOR_MISSING', severity: 'error', id: cid, detail: 'missing from/to anchor' });
      continue;
    }
    const blockers = findCorridorBlockingItems(cor, floorItems, placed);
    const path = nav.findPath(from, to);
    if (!path.length) {
      issues.push({
        code: 'CORRIDOR_BLOCKED',
        severity: 'error',
        id: cid,
        detail: `no navigable path from [${from.map((v) => round(v, 2))}] to [${to.map((v) => round(v, 2))}]`,
      });
    } else if (blockers.length) {
      issues.push({
        code: 'CORRIDOR_ENCROACHED',
        severity: 'warning',
        id: cid,
        blockers: blockers.map((b) => b.id),
      });
    }
    actionAnchors.corridors[cid] = {
      from: from.map((v) => round(v, 3)),
      to: to.map((v) => round(v, 3)),
      path: path.map(([px, pz]) => [round(px, 3), round(pz, 3)]),
      clear: blockers.length === 0 && path.length > 0,
    };
  }

  // 2. Handover surfaces
  for (let i = 0; i < (interactions.handovers || []).length; i++) {
    const ho = interactions.handovers[i];
    const hid = ho.id || `handover_${i + 1}`;
    checkedCount++;
    const table = ho.tableId
      ? placed[ho.tableId]
      : list.find((it) => it.role === 'surface');
    if (!table) {
      issues.push({ code: 'HANDOVER_SURFACE_MISSING', severity: 'error', id: hid, detail: `missing ${ho.tableId || 'surface'}` });
      continue;
    }
    const narrowAxis = table.fp.fx <= table.fp.fz ? 'x' : 'z';
    const tableDepth = round(Math.min(table.fp.fx, table.fp.fz), 3);
    const maxDepth = Number(ho.maxTableDepth) || 0.65;
    if (tableDepth > maxDepth) {
      issues.push({
        code: 'HANDOVER_TABLE_TOO_DEEP',
        severity: 'warning',
        id: hid,
        tableId: table.id,
        depth: tableDepth,
        maxTableDepth: maxDepth,
      });
    }
    const standGap = Number(ho.standGap) || 0.35;
    const offset = tableDepth * 0.5 + standGap;
    const actorAPos = narrowAxis === 'x'
      ? [round(table.centerX - offset, 3), round(table.centerZ, 3)]
      : [round(table.centerX, 3), round(table.centerZ - offset, 3)];
    const actorBPos = narrowAxis === 'x'
      ? [round(table.centerX + offset, 3), round(table.centerZ, 3)]
      : [round(table.centerX, 3), round(table.centerZ + offset, 3)];
    const actorAYaw = round(Math.atan2(table.centerX - actorAPos[0], table.centerZ - actorAPos[1]), 3);
    const actorBYaw = round(Math.atan2(table.centerX - actorBPos[0], table.centerZ - actorBPos[1]), 3);

    actionAnchors.handovers[hid] = {
      tableId: table.id,
      tableDepth,
      surfaceY: round(table.worldMaxY, 3),
      actorAPos,
      actorAYaw,
      actorBPos,
      actorBYaw,
    };
  }

  // 3. Graspable props
  for (let i = 0; i < (interactions.graspables || []).length; i++) {
    const gr = interactions.graspables[i];
    const gid = gr.id || gr.propId || `graspable_${i + 1}`;
    checkedCount++;
    const prop = placed[gr.propId];
    if (!prop) {
      issues.push({ code: 'GRASPABLE_MISSING', severity: 'error', id: gid, detail: `missing prop ${gr.propId}` });
      continue;
    }
    const surf = gr.surfaceId ? placed[gr.surfaceId] : (prop.onSurfaceOf ? placed[prop.onSurfaceOf] : null);
    let edgeDist = 0;
    let standPos = [round(prop.centerX, 3), round(prop.centerZ + 0.45, 3)];
    let standYaw = round(Math.PI, 3);

    if (surf) {
      const dists = [
        { edge: 'east', d: surf.fp.maxX - prop.centerX, sx: surf.fp.maxX + 0.38, sz: prop.centerZ },
        { edge: 'west', d: prop.centerX - surf.fp.minX, sx: surf.fp.minX - 0.38, sz: prop.centerZ },
        { edge: 'south', d: surf.fp.maxZ - prop.centerZ, sx: prop.centerX, sz: surf.fp.maxZ + 0.38 },
        { edge: 'north', d: prop.centerZ - surf.fp.minZ, sx: prop.centerX, sz: surf.fp.minZ - 0.38 },
      ].sort((a, b) => a.d - b.d);

      const best = dists[0];
      edgeDist = round(Math.max(0, best.d), 3);
      standPos = [round(best.sx, 3), round(best.sz, 3)];
      standYaw = round(Math.atan2(prop.centerX - best.sx, prop.centerZ - best.sz), 3);

      const maxEdge = Number(gr.maxEdgeDist) || 0.30;
      if (edgeDist > maxEdge + 0.02) {
        issues.push({
          code: 'PROP_OUT_OF_REACH',
          severity: 'warning',
          id: gid,
          propId: prop.id,
          edgeDist,
          maxEdgeDist: maxEdge,
        });
      }
    }

    actionAnchors.graspables[gid] = {
      propId: prop.id,
      surfaceId: surf?.id || null,
      propPos: [round(prop.centerX, 3), round(prop.worldMinY, 3), round(prop.centerZ, 3)],
      edgeDist,
      standPos,
      standYaw,
    };
  }

  // 4. Seating
  for (let i = 0; i < (interactions.seating || []).length; i++) {
    const se = interactions.seating[i];
    const sid = se.id || se.seatId || `seat_${i + 1}`;
    checkedCount++;
    const seat = se.seatId
      ? placed[se.seatId]
      : list.find((it) => it.role === 'seat' || it.role === 'bed');
    if (!seat) {
      issues.push({ code: 'SEAT_MISSING', severity: 'error', id: sid, detail: `missing ${se.seatId || 'seat'}` });
      continue;
    }
    const nx = Math.sin(seat.rotY);
    const nz = Math.cos(seat.rotY);
    const approachDist = Math.max(0.45, Math.max(seat.fp.fx, seat.fp.fz) * 0.5 + 0.32);
    const approachPos = [round(seat.centerX + nx * approachDist, 3), round(seat.centerZ + nz * approachDist, 3)];
    const blockedBy = floorItems.filter((it) => (
      it.id !== seat.id &&
      approachPos[0] >= it.fp.minX - 0.22 && approachPos[0] <= it.fp.maxX + 0.22 &&
      approachPos[1] >= it.fp.minZ - 0.22 && approachPos[1] <= it.fp.maxZ + 0.22
    ));
    if (blockedBy.length) {
      issues.push({
        code: 'SEAT_APPROACH_BLOCKED',
        severity: 'warning',
        id: sid,
        seatId: seat.id,
        blockers: blockedBy.map((b) => b.id),
      });
    }
    actionAnchors.seats[sid] = {
      seatId: seat.id,
      seatPos: [round(seat.centerX, 3), seat.role === 'bed' ? 0.54 : 0.45, round(seat.centerZ, 3)],
      rotY: round(seat.rotY, 3),
      approachPos,
      clear: blockedBy.length === 0,
    };
  }

  // 5. Camera zones
  for (let i = 0; i < (interactions.cameraZones || []).length; i++) {
    const zone = interactions.cameraZones[i];
    const zid = zone.id || `cam_${i + 1}`;
    checkedCount++;
    const blockers = findCameraZoneBlockingItems(zone, list);
    if (blockers.length) {
      issues.push({
        code: 'CAMERA_ZONE_BLOCKED',
        severity: 'warning',
        id: zid,
        blockers: blockers.map((b) => b.id),
      });
    }
    actionAnchors.cameraZones[zid] = {
      pos: zone.pos,
      lookAt: zone.lookAt,
      clear: blockers.length === 0,
    };
  }

  return {
    report: {
      ok: !issues.some((i) => i.severity === 'error'),
      checkedCount,
      issues,
      relocated,
    },
    actionAnchors,
  };
}
