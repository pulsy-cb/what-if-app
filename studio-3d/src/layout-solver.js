// Declarative 3D Constraint Solver + Raycast Surface Grounding + Vertical Audit + VRM Smart Sockets + A* NavMesh
import * as THREE from 'three';
import {
  clampGraspableLocalOffset,
  relocateConflictingDecor,
  evaluateInteractionContract,
} from './interaction-layout.js';

export function buildAssetMetrics(factories, items = []) {
  const metrics = {};
  const raycaster = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);

  const ensureAsset = (assetId, params = {}) => {
    const key = `${assetId}::${JSON.stringify(params)}`;
    if (metrics[key]) return metrics[key];
    const fn = factories[assetId];
    if (!fn) throw new Error(`Missing factory for asset: ${assetId}`);
    const grp = fn(params);
    grp.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(grp);
    const meshes = [];
    grp.traverse((o) => {
      if (o.isMesh) meshes.push(o);
    });

    const sampleSurfaceY = (lx = 0, lz = 0) => {
      raycaster.set(new THREE.Vector3(lx, box.max.y + 1.0, lz), down);
      const hits = raycaster.intersectObjects(meshes, false);
      if (hits.length > 0) return hits[0].point.y;
      return box.max.y;
    };

    const entry = {
      assetId,
      group: grp,
      minX: box.min.x,
      maxX: box.max.x,
      minY: box.min.y,
      maxY: box.max.y,
      minZ: box.min.z,
      maxZ: box.max.z,
      size: {
        x: box.max.x - box.min.x,
        y: box.max.y - box.min.y,
        z: box.max.z - box.min.z,
      },
      sampleSurfaceY,
    };
    metrics[key] = entry;
    if (!metrics[assetId]) metrics[assetId] = entry;
    return entry;
  };

  for (const it of items) {
    ensureAsset(it.asset, it.params || {});
  }
  return { metrics, ensureAsset };
}

function rotatedBounds(b, rotY) {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  const corners = [
    [b.minX, b.minZ],
    [b.maxX, b.minZ],
    [b.minX, b.maxZ],
    [b.maxX, b.maxZ],
  ];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [lx, lz] of corners) {
    const wx = lx * c + lz * s;
    const wz = -lx * s + lz * c;
    if (wx < minX) minX = wx;
    if (wx > maxX) maxX = wx;
    if (wz < minZ) minZ = wz;
    if (wz > maxZ) maxZ = wz;
  }
  return { minX, maxX, minZ, maxZ, fx: maxX - minX, fz: maxZ - minZ };
}

/**
 * Human/agent-readable collision report: names both items, where they ended up and how
 * to fix it. Replaces the raw JSON dump (which had no ids when items lacked one).
 */
export function formatLayoutCollisions(roomName, collisions = []) {
  const lines = collisions.slice(0, 12).map((c) =>
    `- ${c.a} (${c.assetA ?? '?'}) at x=${c.atA?.[0]}, z=${c.atA?.[1]} overlaps ${c.b} (${c.assetB ?? '?'}) at x=${c.atB?.[0]}, z=${c.atB?.[1]} by ${c.overlapX} m × ${c.overlapZ} m`);
  if (collisions.length > 12) lines.push(`- … and ${collisions.length - 12} more`);
  const sameSpot = collisions.some((c) => c.atA && c.atB && Math.hypot(c.atA[0] - c.atB[0], c.atA[1] - c.atB[1]) < 0.05);
  const hint = sameSpot
    ? 'Several items sit on the same spot: they have no placement (use againstWall / nextTo / inFrontOf / onSurfaceOf, or free x/z — there is no pos/center/position key).'
    : 'Move one item of each pair: put it on another wall or align, use nextTo with a gap, or set free x/z further apart. Small decor can go onSurfaceOf a table.';
  return `Layout collisions in ${roomName} (${collisions.length}):\n${lines.join('\n')}\nFix: ${hint}`;
}

export function compileRoom(recipe, catalog, factories) {
  const [W, D] = recipe.size; // X in [-W/2, +W/2], Z in [-D/2, +D/2]
  const isExterior = recipe.shell?.type === 'exterior';
  const roomH = recipe.height ?? (isExterior ? 14.0 : 2.85);
  const halfW = W / 2;
  const halfD = D / 2;
  const { ensureAsset } = buildAssetMetrics(factories, recipe.items);
  const placed = {};
  const list = [];

  const graspableByProp = new Map();
  for (const gr of recipe.interactions?.graspables || []) {
    if (gr?.propId) graspableByProp.set(gr.propId, gr);
  }
  const protectedIds = new Set();
  for (const it of recipe.items || []) {
    if (['seat', 'bed', 'surface', 'door'].includes(it.role) || it.interactive === true || it.graspable === true) {
      protectedIds.add(it.id);
    }
    if (it.nextTo) protectedIds.add(it.nextTo);
    if (it.inFrontOf) protectedIds.add(it.inFrontOf);
    if (it.onSurfaceOf) protectedIds.add(it.onSurfaceOf);
  }
  for (const cor of recipe.interactions?.walkCorridors || []) {
    if (cor?.from?.anchor) protectedIds.add(cor.from.anchor);
    if (cor?.to?.anchor) protectedIds.add(cor.to.anchor);
  }
  for (const ho of recipe.interactions?.handovers || []) {
    if (ho?.tableId) protectedIds.add(ho.tableId);
  }
  for (const gr of recipe.interactions?.graspables || []) {
    if (gr?.propId) protectedIds.add(gr.propId);
    if (gr?.surfaceId) protectedIds.add(gr.surfaceId);
  }
  for (const se of recipe.interactions?.seating || []) {
    if (se?.seatId) protectedIds.add(se.seatId);
  }

  const wallRot = (wall) => {
    if (wall === 'north') return 0; // +Z faces into room
    if (wall === 'south') return Math.PI; // -Z faces into room
    if (wall === 'west') return Math.PI / 2; // +X faces into room
    if (wall === 'east') return -Math.PI / 2; // -X faces into room
    return 0;
  };

  for (const item of recipe.items) {
    const m = ensureAsset(item.asset, item.params || {});
    const meta = catalog[item.asset] || {};
    let x = 0, y = 0, z = 0, rotY = item.rotY ?? 0;
    const margin = item.margin ?? 0.04;

    if (item.againstWall) {
      rotY = item.rotY ?? wallRot(item.againstWall);
      const rb = rotatedBounds(m, rotY);
      const along = item.offset ?? 0;
      if (item.againstWall === 'north') {
        z = -halfD - rb.minZ + margin;
        if (item.align === 'left') x = -halfW - rb.minX + 0.14 + along;
        else if (item.align === 'right') x = halfW - rb.maxX - 0.14 + along;
        else x = -(rb.minX + rb.maxX) / 2 + along;
      } else if (item.againstWall === 'south') {
        z = halfD - rb.maxZ - margin;
        if (item.align === 'left') x = -halfW - rb.minX + 0.14 + along;
        else if (item.align === 'right') x = halfW - rb.maxX - 0.14 + along;
        else x = -(rb.minX + rb.maxX) / 2 + along;
      } else if (item.againstWall === 'west') {
        x = -halfW - rb.minX + margin;
        if (item.align === 'north') z = -halfD - rb.minZ + 0.14 + along;
        else if (item.align === 'south') z = halfD - rb.maxZ - 0.14 + along;
        else z = -(rb.minZ + rb.maxZ) / 2 + along;
      } else if (item.againstWall === 'east') {
        x = halfW - rb.maxX - margin;
        if (item.align === 'north') z = -halfD - rb.minZ + 0.14 + along;
        else if (item.align === 'south') z = halfD - rb.maxZ - 0.14 + along;
        else z = -(rb.minZ + rb.maxZ) / 2 + along;
      }
      y = item.mountY != null ? item.mountY - m.minY : (m.minY > 0.2 ? 0 : -m.minY);
    } else if (item.nextTo) {
      const ref = placed[item.nextTo];
      if (!ref) throw new Error(`Unknown nextTo target: ${item.nextTo}`);
      rotY = item.rotY ?? ref.rotY;
      const gap = item.gap ?? 0.10;
      const tx = Math.cos(ref.rotY);
      const tz = -Math.sin(ref.rotY);
      const nx = Math.sin(ref.rotY);
      const nz = Math.cos(ref.rotY);
      const localDX = item.side === 'left'
        ? (ref.localBounds.minX - m.maxX - gap)
        : (ref.localBounds.maxX - m.minX + gap);
      const localDZ = ref.localBounds.minZ - m.minZ;
      x = ref.x + tx * localDX + nx * localDZ;
      z = ref.z + tz * localDX + nz * localDZ;
      y = -m.minY;
    } else if (item.inFrontOf) {
      const ref = placed[item.inFrontOf];
      if (!ref) throw new Error(`Unknown inFrontOf target: ${item.inFrontOf}`);
      const gap = item.gap ?? 0.16;
      const nx = Math.sin(ref.rotY);
      const nz = Math.cos(ref.rotY);
      const tx = Math.cos(ref.rotY);
      const tz = -Math.sin(ref.rotY);
      rotY = item.facing === 'away' ? ref.rotY : ref.rotY + Math.PI;
      const itFrontExtent = item.facing === 'away' ? -m.minZ : m.maxZ;
      const dist = ref.localBounds.maxZ + itFrontExtent + gap;
      const lat = item.latOffset ?? 0;
      x = ref.x + nx * dist + tx * lat;
      z = ref.z + nz * dist + tz * lat;
      y = -m.minY;
    } else if (item.onSurfaceOf) {
      const ref = placed[item.onSurfaceOf];
      if (!ref) throw new Error(`Unknown onSurfaceOf target: ${item.onSurfaceOf}`);
      const refM = ref.metrics;
      const edgePad = 0.02;
      let clampedDX = Math.max(
        refM.minX + Math.min(m.size.x / 2, refM.size.x / 3) + edgePad,
        Math.min(refM.maxX - Math.min(m.size.x / 2, refM.size.x / 3) - edgePad, item.dx ?? 0)
      );
      let clampedDZ = Math.max(
        refM.minZ + Math.min(m.size.z / 2, refM.size.z / 3) + edgePad,
        Math.min(refM.maxZ - Math.min(m.size.z / 2, refM.size.z / 3) - edgePad, item.dz ?? 0)
      );
      const graspSpec = graspableByProp.get(item.id) || (item.graspable ? {} : null);
      if (graspSpec) {
        const reach = clampGraspableLocalOffset(refM, m, clampedDX, clampedDZ, {
          edge: graspSpec.edge || 'nearest',
          maxEdgeDist: graspSpec.maxEdgeDist ?? 0.30,
        });
        clampedDX = reach.dx;
        clampedDZ = reach.dz;
      }
      const cx = Math.cos(ref.rotY);
      const sx = Math.sin(ref.rotY);
      x = ref.x + clampedDX * cx + clampedDZ * sx;
      z = ref.z - clampedDX * sx + clampedDZ * cx;
      const surfaceLocalY = refM.sampleSurfaceY(clampedDX, clampedDZ);
      y = ref.y + surfaceLocalY - m.minY;
      rotY = ref.rotY + (item.rotY ?? 0);
    } else {
      x = item.x ?? 0;
      z = item.z ?? 0;
      y = item.y != null ? item.y : -m.minY;
    }

    const rb = rotatedBounds(m, rotY);
    const centerX = x + (rb.minX + rb.maxX) / 2;
    const centerZ = z + (rb.minZ + rb.maxZ) / 2;
    const worldMinY = y + m.minY;
    const worldMaxY = y + m.maxY;

    const entry = {
      id: item.id,
      asset: item.asset,
      role: item.role || 'prop',
      params: item.params || {},
      x, y, z, rotY,
      centerX, centerZ,
      worldMinY, worldMaxY,
      size: m.size,
      localBounds: { minX: m.minX, maxX: m.maxX, minY: m.minY, maxY: m.maxY, minZ: m.minZ, maxZ: m.maxZ },
      fp: { fx: rb.fx, fz: rb.fz, minX: x + rb.minX, maxX: x + rb.maxX, minZ: z + rb.minZ, maxZ: z + rb.maxZ },
      originY: meta.origin_y ?? 0,
      massKg: meta.mass_kg ?? 10,
      riggedParts: meta.rigged_parts || null,
      dynamic: !!item.dynamic,
      spawnFrame: item.spawnFrame ?? 0,
      linvel: item.linvel || [0, 0, 0],
      angvel: item.angvel || [0, 0, 0],
      onSurfaceOf: item.onSurfaceOf || null,
      isFloorFlat: !!item.isFloorFlat,
      isWallFixture: (meta.origin_y ?? 0) > 0.1 || !!item.isWallFixture || item.mountY != null,
      againstWall: item.againstWall || null,
      metrics: m,
    };
    placed[item.id] = entry;
    list.push(entry);
  }

  // Relocate conflicting decorative props out of reserved walkCorridors & cameraZones before collision/nav checks
  const relocated = recipe.interactions
    ? relocateConflictingDecor({
        interactions: recipe.interactions,
        list,
        placed,
        roomSize: recipe.size,
        isProtectedId: (id) => protectedIds.has(id),
      })
    : [];

  // Exact world-AABB collision check on floor-standing items
  const collisions = [];
  const floorItems = list.filter((it) => !it.onSurfaceOf && !it.isFloorFlat && !it.isWallFixture && !it.dynamic);
  for (let i = 0; i < floorItems.length; i++) {
    for (let j = i + 1; j < floorItems.length; j++) {
      const a = floorItems[i], b = floorItems[j];
      const ox = Math.min(a.fp.maxX, b.fp.maxX) - Math.max(a.fp.minX, b.fp.minX);
      const oz = Math.min(a.fp.maxZ, b.fp.maxZ) - Math.max(a.fp.minZ, b.fp.minZ);
      if (ox > 0.025 && oz > 0.025) {
        collisions.push({
          a: a.id ?? `items[${list.indexOf(a)}]`,
          b: b.id ?? `items[${list.indexOf(b)}]`,
          assetA: a.asset,
          assetB: b.asset,
          atA: [+a.centerX.toFixed(2), +a.centerZ.toFixed(2)],
          atB: [+b.centerX.toFixed(2), +b.centerZ.toFixed(2)],
          overlapX: +ox.toFixed(3),
          overlapZ: +oz.toFixed(3),
        });
      }
    }
  }

  // Strict vertical & bounds audit (zero floating or out-of-room elements!)
  const auditIssues = [];
  for (const it of list) {
    if (it.dynamic) continue;
    if (it.fp.minX < -halfW - 0.02 || it.fp.maxX > halfW + 0.02 || it.fp.minZ < -halfD - 0.02 || it.fp.maxZ > halfD + 0.02) {
      auditIssues.push({ id: it.id, issue: 'out_of_room_xz', fp: it.fp });
    }
    if (it.worldMaxY > roomH - 0.05) {
      auditIssues.push({ id: it.id, issue: 'exceeds_ceiling', worldMaxY: +it.worldMaxY.toFixed(3) });
    }
    if (it.onSurfaceOf) {
      const ref = placed[it.onSurfaceOf];
      if (it.worldMinY < ref.worldMinY + 0.2 || it.worldMinY > ref.worldMaxY + 0.05) {
        auditIssues.push({ id: it.id, issue: 'surface_height_mismatch', worldMinY: +it.worldMinY.toFixed(3), refMaxY: +ref.worldMaxY.toFixed(3) });
      }
    } else if (it.isWallFixture) {
      if (it.worldMinY < 0.70 || it.worldMaxY > roomH - 0.05) {
        auditIssues.push({ id: it.id, issue: 'wall_height_out_of_range', worldMinY: +it.worldMinY.toFixed(3), worldMaxY: +it.worldMaxY.toFixed(3) });
      }
    } else if (Math.abs(it.worldMinY) > 0.015) {
      auditIssues.push({ id: it.id, issue: 'floating_floor_item', worldMinY: +it.worldMinY.toFixed(3) });
    }
  }

  // Build VRM Smart Sockets
  const sockets = { seats: [], surfaces: [], hinges: [] };
  for (const it of list) {
    if (it.role === 'seat' || it.role === 'bed') {
      sockets.seats.push({
        id: it.id,
        x: it.centerX,
        y: it.role === 'bed' ? 0.54 : 0.45,
        z: it.centerZ,
        rotY: it.rotY,
      });
    }
    if (it.role === 'surface') {
      sockets.surfaces.push({
        id: it.id,
        x: it.centerX,
        topY: +(it.y + it.metrics.sampleSurfaceY(0, 0)).toFixed(3),
        z: it.centerZ,
        fx: it.fp.fx,
        fz: it.fp.fz,
      });
    }
    if (it.riggedParts && (it.role === 'door' || it.asset.includes('door') || it.asset.includes('locker'))) {
      sockets.hinges.push({
        id: it.id,
        x: it.centerX,
        z: it.centerZ,
        rotY: it.rotY,
        radius: Math.max(0.7, it.fp.fx),
      });
    }
  }

  // Build 16cm NavMesh grid & A* path
  const cell = 0.16;
  const cols = Math.floor(W / cell);
  const rows = Math.floor(D / cell);
  const grid = Array.from({ length: rows }, () => new Uint8Array(cols));
  const agentR = 0.24;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const wx = -halfW + (c + 0.5) * cell;
      const wz = -halfD + (r + 0.5) * cell;
      if (Math.abs(wx) > halfW - agentR || Math.abs(wz) > halfD - agentR) {
        grid[r][c] = 1;
        continue;
      }
      for (const it of floorItems) {
        if (
          wx > it.fp.minX - agentR && wx < it.fp.maxX + agentR &&
          wz > it.fp.minZ - agentR && wz < it.fp.maxZ + agentR
        ) {
          grid[r][c] = 1;
          break;
        }
      }
    }
  }

  function findPath(startWorld, goalWorld) {
    const toCell = (wx, wz) => [
      Math.max(0, Math.min(cols - 1, Math.floor((wx + halfW) / cell))),
      Math.max(0, Math.min(rows - 1, Math.floor((wz + halfD) / cell))),
    ];
    const [sc, sr] = toCell(startWorld[0], startWorld[1]);
    const [gc, gr] = toCell(goalWorld[0], goalWorld[1]);
    const nearestFree = (c0, r0) => {
      if (grid[r0][c0] === 0) return [c0, r0];
      for (let rad = 1; rad < 10; rad++) {
        for (let dr = -rad; dr <= rad; dr++) {
          for (let dc = -rad; dc <= rad; dc++) {
            const rr = r0 + dr, cc = c0 + dc;
            if (rr >= 0 && rr < rows && cc >= 0 && cc < cols && grid[rr][cc] === 0) return [cc, rr];
          }
        }
      }
      return [c0, r0];
    };
    const [cStart, rStart] = nearestFree(sc, sr);
    const [cGoal, rGoal] = nearestFree(gc, gr);

    const open = [[cStart, rStart, 0]];
    const came = new Map();
    const gScore = new Map();
    const key = (c, r) => `${c},${r}`;
    gScore.set(key(cStart, rStart), 0);

    while (open.length) {
      open.sort((a, b) => a[2] - b[2]);
      const [c, r] = open.shift();
      if (c === cGoal && r === rGoal) {
        const path = [];
        let cur = key(c, r);
        while (cur) {
          const [pc, pr] = cur.split(',').map(Number);
          path.unshift([-halfW + (pc + 0.5) * cell, -halfD + (pr + 0.5) * cell]);
          cur = came.get(cur);
        }
        return path;
      }
      for (const [dc, dr] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]]) {
        const nc = c + dc, nr = r + dr;
        if (nc < 0 || nc >= cols || nr < 0 || nr >= rows || grid[nr][nc] === 1) continue;
        const step = dc && dr ? 1.414 : 1.0;
        const nk = key(nc, nr);
        const ng = gScore.get(key(c, r)) + step;
        if (!gScore.has(nk) || ng < gScore.get(nk)) {
          gScore.set(nk, ng);
          came.set(nk, key(c, r));
          const h = Math.hypot(cGoal - nc, rGoal - nr);
          open.push([nc, nr, ng + h]);
        }
      }
    }
    return [];
  }

  const interactionEval = evaluateInteractionContract({
    interactions: recipe.interactions,
    list,
    placed,
    nav: { cell, cols, rows, grid, findPath },
    relocated,
  });

  // Strip live Three.js objects before JSON serialization
  const serializableItems = list.map(({ metrics, ...rest }) => rest);

  return {
    name: recipe.name,
    size: recipe.size,
    items: serializableItems,
    byId: placed,
    collisions,
    audit: { ok: auditIssues.length === 0, issues: auditIssues, checked: list.filter((it) => !it.dynamic).length },
    sockets,
    interactions: interactionEval.report,
    actionAnchors: interactionEval.actionAnchors,
    nav: { cell, cols, rows, grid, findPath },
  };
}
