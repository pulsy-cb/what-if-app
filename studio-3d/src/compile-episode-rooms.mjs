#!/usr/bin/env node
/**
 * Dynamic Polyfork Room & Rapier3D Physics Compiler for any Episode Directory.
 *
 * Usage:
 *   node src/compile-episode-rooms.mjs --episode-dir /path/to/data/episodes-3d/<slug>
 *
 * Reads <episodeDir>/rooms.json if present (array of preset names "classroom"|"bedroom"
 * or custom declarative Polyfork room recipe objects). Defaults to ["classroom", "bedroom"].
 * Writes <episodeDir>/scenes_compiled.json and prints a clean JSON summary of coordinates,
 * smart sockets, NavMesh paths, and audit status for agent camera/character placement.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { compileRoom } from './layout-solver.js';
import { CLASSROOM_RECIPE, BEDROOM_RECIPE } from './rooms.js';
import { FACTORIES } from './factories.js';

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalog = JSON.parse(fs.readFileSync(path.join(DIR, 'polyfork/catalog.json'), 'utf8'));

const PRESETS = {
  classroom: CLASSROOM_RECIPE,
  bedroom: BEDROOM_RECIPE,
};

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--episode-dir' && argv[i + 1]) out.episodeDir = argv[++i];
    else if (argv[i] === '--frames' && argv[i + 1]) out.frames = Number(argv[++i]);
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

function simulateRoom(recipe, totalVideoFrames = 270) {
  const layout = compileRoom(recipe, catalog, FACTORIES);
  if (layout.collisions.length) {
    throw new Error(`Layout collisions in ${layout.name}: ${JSON.stringify(layout.collisions)}`);
  }
  if (!layout.audit.ok) {
    throw new Error(`Layout audit failed in ${layout.name}: ${JSON.stringify(layout.audit.issues)}`);
  }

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
    const fn = FACTORIES[it.asset];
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

  const dynItems = layout.items.filter((it) => it.dynamic);
  const dynState = {};
  for (const it of dynItems) {
    const fn = FACTORIES[it.asset];
    if (!fn) continue;
    dynState[it.id] = { item: it, group: fn(it.params || {}), body: null };
  }

  const frames = [];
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

  const door = layout.byId.door;
  const target = layout.byId.desk_fl || layout.byId.desk;
  const navPath = door && target
    ? layout.nav.findPath([door.centerX + 0.45, door.centerZ], [target.centerX, target.centerZ + 0.55])
    : [];

  return {
    name: layout.name,
    size: layout.size,
    shell: recipe.shell,
    items: layout.items,
    collisions: layout.collisions,
    audit: layout.audit,
    sockets: layout.sockets,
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

const epDir = path.resolve(args.episodeDir);
fs.mkdirSync(epDir, { recursive: true });
const roomsCfgPath = path.join(epDir, 'rooms.json');
let roomSpecs = ['classroom', 'bedroom'];
if (fs.existsSync(roomsCfgPath)) {
  roomSpecs = JSON.parse(fs.readFileSync(roomsCfgPath, 'utf8'));
}

const compiled = {};
const summary = {};
for (const entry of roomSpecs) {
  const recipe = typeof entry === 'string' ? PRESETS[entry] : entry;
  if (!recipe || !recipe.name) {
    throw new Error(`Unknown room preset or invalid recipe: ${JSON.stringify(entry)}`);
  }
  const sim = simulateRoom(recipe, args.frames || 270);
  compiled[sim.name] = sim;
  summary[sim.name] = {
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
  };
}

const outPath = path.join(epDir, 'scenes_compiled.json');
fs.writeFileSync(outPath, JSON.stringify(compiled));
console.log(JSON.stringify({ ok: true, scenesCompiledPath: outPath, rooms: summary }, null, 2));
