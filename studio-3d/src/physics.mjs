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

await RAPIER.init();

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

  return {
    vertices: new Float32Array(verts),
    indices: new Uint32Array(indices),
  };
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

  // Fallback: exact local-offset cuboid matching minY=0 origin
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
  console.log(
    `Room [${layout.name}]: ${layout.items.length} items, collisions=${layout.collisions.length}, audit.ok=${layout.audit.ok}`
  );
  if (layout.collisions.length) {
    console.error('  COLLISIONS:', layout.collisions);
    throw new Error(`Layout collisions detected in ${layout.name}`);
  }
  if (!layout.audit.ok) {
    console.error('  AUDIT ISSUES:', layout.audit.issues);
    throw new Error(`Layout vertical/bounds audit failed in ${layout.name}`);
  }

  const world = new RAPIER.World({ x: 0.0, y: -9.81, z: 0.0 });
  world.timestep = 1 / 120; // 4 substeps per 30fps video frame

  const [W, D] = layout.size;

  // Floor collider (top surface strictly at y = 0.000)
  const floorBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.2, 0));
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(W / 2 + 0.5, 0.2, D / 2 + 0.5).setRestitution(0.22).setFriction(0.72),
    floorBody
  );

  // Room boundary wall colliders so dynamic objects stay inside
  const wallConfigs = [
    [0, 1.5, -D / 2 - 0.1, W / 2 + 0.2, 1.5, 0.1],
    [0, 1.5, D / 2 + 0.1, W / 2 + 0.2, 1.5, 0.1],
    [-W / 2 - 0.1, 1.5, 0, 0.1, 1.5, D / 2 + 0.2],
    [W / 2 + 0.1, 1.5, 0, 0.1, 1.5, D / 2 + 0.2],
  ];
  for (const [wx, wy, wz, hx, hy, hz] of wallConfigs) {
    const wb = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(wx, wy, wz));
    world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setFriction(0.5), wb);
  }

  // Static mesh-exact trimesh colliders for all furniture & surface props
  const staticGroups = [];
  const staticMeshesForAudit = [];
  for (const it of layout.items) {
    if (it.dynamic || it.isFloorFlat || it.isWallFixture) continue;
    const grp = FACTORIES[it.asset](it.params || {});
    const { vertices, indices } = extractTrimesh(grp);
    if (vertices.length === 0 || indices.length === 0) continue;

    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed()
        .setTranslation(it.x, it.y, it.z)
        .setRotation(quatFromY(it.rotY))
    );
    const tri = RAPIER.ColliderDesc.trimesh(vertices, indices)
      .setRestitution(it.role === 'bed' ? 0.22 : 0.16)
      .setFriction(it.role === 'bed' ? 0.90 : 0.74);
    world.createCollider(tri, body);

    const worldGrp = grp.clone();
    worldGrp.position.set(it.x, it.y, it.z);
    worldGrp.rotation.set(0, it.rotY, 0);
    worldGrp.updateMatrixWorld(true);
    staticGroups.push({ id: it.id, role: it.role, group: worldGrp });
    worldGrp.traverse((o) => {
      if (o.isMesh) staticMeshesForAudit.push(o);
    });
  }

  // Dynamic rigid bodies spawned ONLY at their spawnFrame (zero mid-air freeze!)
  const dynItems = layout.items.filter((it) => it.dynamic);
  const dynState = {};
  for (const it of dynItems) {
    const grp = FACTORIES[it.asset](it.params || {});
    dynState[it.id] = { item: it, group: grp, body: null };
  }

  const frames = [];
  for (let f = 0; f < totalVideoFrames; f++) {
    // Spawn any dynamic items whose spawnFrame is reached
    for (const [id, st] of Object.entries(dynState)) {
      if (!st.body && f >= st.item.spawnFrame) {
        const it = st.item;
        const initQ = quatFromY(it.rotY, 0.06, -0.05);
        const bd = RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(it.x, it.y, it.z)
          .setRotation(initQ)
          .setLinvel(it.linvel[0], it.linvel[1], it.linvel[2])
          .setAngvel({ x: it.angvel[0], y: it.angvel[1], z: it.angvel[2] })
          .setCcdEnabled(true)
          .setLinearDamping(0.45)
          .setAngularDamping(0.65);
        const body = world.createRigidBody(bd);
        const col = extractConvexHullCollider(st.group)
          .setMass(Math.max(0.25, it.massKg))
          .setRestitution(it.asset.includes('smartphone') ? 0.16 : 0.20)
          .setFriction(0.78);
        world.createCollider(col, body);
        st.body = body;
      }
    }

    // 4 substeps per 30fps video frame (120Hz)
    world.step();
    world.step();
    world.step();
    world.step();

    const snap = {};
    for (const [id, st] of Object.entries(dynState)) {
      if (!st.body) {
        snap[id] = {
          v: 0,
          p: [+st.item.x.toFixed(4), +st.item.y.toFixed(4), +st.item.z.toFixed(4)],
          q: [0, 0, 0, 1],
        };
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

  // Physics audit at final frame: check world Box3 minY vs surface below
  const raycaster = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const last = frames[frames.length - 1];
  for (const [id, st] of Object.entries(dynState)) {
    const tr = last[id];
    const grp = st.group.clone();
    grp.position.set(tr.p[0], tr.p[1], tr.p[2]);
    grp.quaternion.set(tr.q[0], tr.q[1], tr.q[2], tr.q[3]);
    grp.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(grp);
    // Find the actual lowest mesh vertex in world space (not an empty Box3 corner)
    let lowX = 0, lowY = Infinity, lowZ = 0;
    const vTmp = new THREE.Vector3();
    grp.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      const pos = o.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        vTmp.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        if (vTmp.y < lowY) { lowY = vTmp.y; lowX = vTmp.x; lowZ = vTmp.z; }
      }
    });
    raycaster.set(new THREE.Vector3(lowX, box.max.y + 0.5, lowZ), down);
    const hits = raycaster.intersectObjects(staticMeshesForAudit, false);
    const supportY = hits.length > 0 ? hits[0].point.y : 0.0;
    const delta = lowY - supportY;
    const linvel = st.body ? st.body.linvel() : { x: 0, y: 0, z: 0 };
    const speed = Math.hypot(linvel.x, linvel.y, linvel.z);
    console.log(
      `  Dynamic [${id}] origin=(${tr.p[0]}, ${tr.p[1]}, ${tr.p[2]}) lowY=${lowY.toFixed(3)} supportY=${supportY.toFixed(3)} delta=${delta.toFixed(3)} speed=${speed.toFixed(3)}`
    );
    if (delta < -0.025) {
      throw new Error(`Dynamic object ${id} penetrated support surface by ${delta.toFixed(3)}m`);
    }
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

const out = {
  classroom: simulateRoom(CLASSROOM_RECIPE, 270),
  bedroom: simulateRoom(BEDROOM_RECIPE, 270),
};

fs.writeFileSync(path.join(DIR, 'polyfork/scenes_compiled.json'), JSON.stringify(out));
console.log('Saved polyfork/scenes_compiled.json');
