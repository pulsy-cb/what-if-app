#!/usr/bin/env node
/**
 * Dynamic Polyfork Room & Rapier3D Physics Compiler for any Episode Directory.
 *
 * Automatically:
 *   1. Seeds the shared room library under the configured data root
 *   2. Resolves room names from data/rooms-3d/ (or built-in presets) OR custom inline recipes
 *   3. Downloads any missing free Polyfork .mjs assets from https://polyfork.dev/cdn/{id}.mjs
 *   4. Runs layout-solver.js + mesh-exact Rapier3D physics + A* NavMesh + Smart Sockets
 *   5. Writes <episodeDir>/scenes_compiled.json for the episode bundler
 */
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { compileRoom, formatLayoutCollisions } from './layout-solver.js';
import { loadNodeFactories } from './polyfork-registry.mjs';
import { seedRoomsLibrary, loadRoomRecipe, resolveRoomShell } from './rooms-presets.mjs';
import { createPropFromRecipe } from './prop-recipe.js';
import { loadPropRecipe } from './prop-library.mjs';
import { roomsDir as ROOMS_LIB_DIR, propsDir as PROPS_LIB_DIR } from '../paths.mjs';

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--episode-dir' && argv[i + 1]) out.episodeDir = argv[++i];
    else if (argv[i] === '--frames' && argv[i + 1]) out.frames = Number(argv[++i]);
    else if (argv[i] === '--reseed') out.reseed = true;
  }
  return out;
}

function quatFromY(rotY, tiltX = 0, tiltZ = 0) {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(tiltX, rotY, tiltZ, 'YXZ'));
  return { x: q.x, y: q.y, z: q.z, w: q.w };
}

function extractTrimesh(group) {
  group.updateMatrixWorld(true);
  const verts = [];
  const indices = [];
  const v = new THREE.Vector3();
  let offset = 0;
  group.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    const pos = obj.geometry.attributes.position;
    if (!pos) return;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
      verts.push(v.x, v.y, v.z);
    }
    const idx = obj.geometry.index;
    if (idx) {
      for (let i = 0; i < idx.count; i++) indices.push(offset + idx.getX(i));
    } else {
      for (let i = 0; i < pos.count; i++) indices.push(offset + i);
    }
    offset += pos.count;
  });
  return { vertices: new Float32Array(verts), indices: new Uint32Array(indices) };
}

function extractConvexHullCollider(group) {
  group.updateMatrixWorld(true);
  const verts = [];
  const v = new THREE.Vector3();
  group.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    const pos = obj.geometry.attributes.position;
    if (!pos) return;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
      verts.push(v.x, v.y, v.z);
    }
  });
  const col = RAPIER.ColliderDesc.convexHull(new Float32Array(verts));
  if (col) return col;
  const box = new THREE.Box3().setFromObject(group);
  const sz = box.getSize(new THREE.Vector3());
  const ct = box.getCenter(new THREE.Vector3());
  return RAPIER.ColliderDesc.cuboid(
    Math.max(0.02, sz.x / 2),
    Math.max(0.008, sz.y / 2),
    Math.max(0.02, sz.z / 2)
  ).setTranslation(ct.x, ct.y, ct.z);
}

function mergeRoomInteractions(base, extra) {
  if (!base && !extra) return null;
  const out = {};
  for (const key of ['walkCorridors', 'handovers', 'graspables', 'seating', 'cameraZones']) {
    const arr = [...(base?.[key] || []), ...(extra?.[key] || [])];
    if (arr.length) out[key] = arr;
  }
  return Object.keys(out).length ? out : null;
}

function simulateRoom(recipe, catalog, factories, totalVideoFrames = 270) {
  const layout = compileRoom(recipe, catalog, factories);
  if (layout.collisions.length) {
    throw new Error(formatLayoutCollisions(layout.name, layout.collisions));
  }
  if (!layout.audit.ok) {
    throw new Error(`Layout audit failed in ${layout.name}: ${JSON.stringify(layout.audit.issues)}`);
  }
  if (layout.interactions && !layout.interactions.ok) {
    throw new Error(`Interaction contract failed in ${layout.name}: ${JSON.stringify(layout.interactions.issues)}`);
  }

  const dynItems = layout.items.filter((it) => it.dynamic);
  const frames = [];

  if (dynItems.length > 0) {
    const world = new RAPIER.World({ x: 0.0, y: -9.81, z: 0.0 });
    world.timestep = 1 / 120;
    const [W, D] = layout.size;

    const floorBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.2, 0));
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(W / 2 + 0.5, 0.2, D / 2 + 0.5).setRestitution(0.22).setFriction(0.72),
      floorBody
    );

    for (const [wx, wy, wz, hx, hy, hz] of [
      [0, 1.5, -D / 2 - 0.1, W / 2 + 0.2, 1.5, 0.1],
      [0, 1.5, D / 2 + 0.1, W / 2 + 0.2, 1.5, 0.1],
      [-W / 2 - 0.1, 1.5, 0, 0.1, 1.5, D / 2 + 0.2],
      [W / 2 + 0.1, 1.5, 0, 0.1, 1.5, D / 2 + 0.2],
    ]) {
      const wb = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(wx, wy, wz));
      world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setFriction(0.5), wb);
    }

    for (const it of layout.items) {
      if (it.dynamic || it.isFloorFlat || it.isWallFixture) continue;
      const fn = factories[it.asset];
      if (!fn) continue;
      const grp = fn(it.params || {});
      const { vertices, indices } = extractTrimesh(grp);
      if (!vertices.length || !indices.length) continue;
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(it.x, it.y, it.z).setRotation(quatFromY(it.rotY))
      );
      world.createCollider(
        RAPIER.ColliderDesc.trimesh(vertices, indices)
          .setRestitution(it.role === 'bed' ? 0.22 : 0.16)
          .setFriction(it.role === 'bed' ? 0.90 : 0.74),
        body
      );
    }

    const dynState = {};
    for (const it of dynItems) {
      const fn = factories[it.asset];
      if (!fn) continue;
      dynState[it.id] = { item: it, group: fn(it.params || {}), body: null };
    }

    for (let f = 0; f < totalVideoFrames; f++) {
      for (const st of Object.values(dynState)) {
        if (!st.body && f >= (st.item.spawnFrame ?? 0)) {
          const it = st.item;
          const lv = it.linvel || [0, -1, 0];
          const av = it.angvel || [0, 0, 0];
          const bd = RAPIER.RigidBodyDesc.dynamic()
            .setTranslation(it.x, it.y, it.z)
            .setRotation(quatFromY(it.rotY, 0.06, -0.05))
            .setLinvel(lv[0], lv[1], lv[2])
            .setAngvel({ x: av[0], y: av[1], z: av[2] })
            .setCcdEnabled(true)
            .setLinearDamping(0.45)
            .setAngularDamping(0.65);
          const body = world.createRigidBody(bd);
          const col = extractConvexHullCollider(st.group)
            .setMass(Math.max(0.25, it.massKg || 1.0))
            .setRestitution(it.asset.includes('smartphone') ? 0.16 : 0.20)
            .setFriction(0.78);
          world.createCollider(col, body);
          st.body = body;
        }
      }
      world.step(); world.step(); world.step(); world.step();

      const snap = {};
      for (const [id, st] of Object.entries(dynState)) {
        if (!st.body) {
          snap[id] = { v: 0, p: [+st.item.x.toFixed(4), +st.item.y.toFixed(4), +st.item.z.toFixed(4)], q: [0, 0, 0, 1] };
        } else {
          const t = st.body.translation();
          const r = st.body.rotation();
          snap[id] = {
            v: 1,
            p: [+t.x.toFixed(4), +t.y.toFixed(4), +t.z.toFixed(4)],
            q: [+r.x.toFixed(4), +r.y.toFixed(4), +r.z.toFixed(4), +r.w.toFixed(4)],
          };
        }
      }
      frames.push(snap);
    }
  }

  const door = layout.byId.door;
  const target = layout.byId.desk_fl || layout.byId.desk || layout.byId.coffee_table || layout.byId.table_1 || layout.byId.bench;
  let navPath = [];
  if (door && target) {
    navPath = layout.nav.findPath([door.centerX + 0.45, door.centerZ], [target.centerX, target.centerZ + 0.55]);
  } else if (recipe.shell?.type === 'exterior') {
    const [W] = layout.size;
    navPath = layout.nav.findPath([-W * 0.36, 0.2], [W * 0.36, 0.2]);
  }

  const resolvedShell = resolveRoomShell(recipe);

  return {
    name: layout.name,
    description: recipe.description || '',
    size: layout.size,
    ...(recipe.palette !== undefined ? { palette: recipe.palette } : {}),
    shell: resolvedShell,
    items: layout.items,
    collisions: layout.collisions,
    audit: layout.audit,
    sockets: layout.sockets,
    interactions: layout.interactions || { ok: true, checkedCount: 0, issues: [], relocated: [] },
    actionAnchors: layout.actionAnchors || { corridors: {}, handovers: {}, graspables: {}, seats: {}, cameraZones: {} },
    nav: {
      cell: layout.nav.cell,
      cols: layout.nav.cols,
      rows: layout.nav.rows,
      grid: layout.nav.grid.map((row) => Array.from(row)),
      path: navPath,
    },
    physicsFrames: frames,
  };
}

await RAPIER.init();
const args = parseArgs(process.argv);
if (!args.episodeDir) {
  console.error('Usage: node src/compile-episode-rooms.mjs --episode-dir <dir>');
  process.exit(1);
}

seedRoomsLibrary(ROOMS_LIB_DIR);

const epDir = path.resolve(args.episodeDir);
fs.mkdirSync(epDir, { recursive: true });
const roomsCfgPath = path.join(epDir, 'rooms.json');
let roomSpecs = ['classroom', 'bedroom'];
if (fs.existsSync(roomsCfgPath)) {
  roomSpecs = JSON.parse(fs.readFileSync(roomsCfgPath, 'utf8'));
}

const readJsonOpt = (p) => {
  try {
    return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
  } catch {
    return null;
  }
};
const planInteractions = readJsonOpt(path.join(epDir, 'plan.json'))?.roomInteractions || {};
const fileInteractions = readJsonOpt(path.join(epDir, 'interactions.json')) || {};

const resolvedRecipes = roomSpecs.map((entry) => {
  const recipe = loadRoomRecipe(entry, ROOMS_LIB_DIR);
  const items = (recipe.items || []).map((it) => {
    if (it.asset === 'prop_recipe' && (typeof it.params === 'string' || it.params?.preset)) {
      return { ...it, params: loadPropRecipe(it.params, PROPS_LIB_DIR) };
    }
    return it;
  });
  const merged = mergeRoomInteractions(
    mergeRoomInteractions(recipe.interactions, planInteractions[recipe.name]),
    fileInteractions[recipe.name]
  );
  return merged ? { ...recipe, items, interactions: merged } : { ...recipe, items };
});
const allAssetIds = [];
for (const r of resolvedRecipes) {
  for (const it of (r.items || [])) {
    if (it.asset && it.asset !== 'prop_recipe') allAssetIds.push(it.asset);
  }
}

// Auto-download any missing Polyfork .mjs assets & load factories in Node
const { factories, downloaded, cached, catalog } = await loadNodeFactories(allAssetIds);
factories.prop_recipe = createPropFromRecipe;

const compiled = {};
const summary = {};
for (const recipe of resolvedRecipes) {
  const sim = simulateRoom(recipe, catalog, factories, args.frames || 270);
  compiled[sim.name] = sim;
  summary[sim.name] = {
    type: sim.shell?.type || 'interior',
    ...(sim.shell?.paletteName ? { palette: sim.shell.paletteName } : {}),
    ...(sim.shell?.wallColor ? { wallColor: sim.shell.wallColor } : {}),
    ...(sim.shell?.floorColor ? { floorColor: sim.shell.floorColor } : {}),
    ...(sim.shell?.fabricColor ? { fabricColor: sim.shell.fabricColor } : {}),
    size: sim.size,
    collisions: sim.collisions.length,
    auditOk: sim.audit.ok,
    navPathPoints: sim.nav.path.length,
    navStart: sim.nav.path[0] || null,
    navEnd: sim.nav.path[sim.nav.path.length - 1] || null,
    items: sim.items.map((it) => ({
      id: it.id,
      asset: it.asset,
      role: it.role || null,
      center: [+it.centerX.toFixed(3), +it.y.toFixed(3), +it.centerZ.toFixed(3)],
      rotY: +it.rotY.toFixed(3),
      dynamic: !!it.dynamic,
    })),
    sockets: sim.sockets,
    interactions: sim.interactions,
    actionAnchors: sim.actionAnchors,
  };
}

const outPath = path.join(epDir, 'scenes_compiled.json');
fs.writeFileSync(outPath, JSON.stringify(compiled));
console.log(
  JSON.stringify(
    {
      ok: true,
      scenesCompiledPath: outPath,
      polyforkDownloaded: downloaded,
      polyforkCachedCount: cached.length,
      rooms: summary,
    },
    null,
    2
  )
);
