// Browser side of step 4: builds the dressed room (parquet, paint, baseboards, casing, real door) from dressed-room.v1.
import * as THREE from 'three';

function parquetTexture(m) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 1024; const g = c.getContext('2d');
  const base = new THREE.Color(m.color), rows = 8, rh = c.height / rows;
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let r = 0; r < rows; r++) {
    let x = -rnd() * 300;
    while (x < c.width) {
      const len = 260 + rnd() * 200, k = 0.88 + rnd() * 0.24;
      g.fillStyle = '#' + base.clone().multiplyScalar(k).getHexString(); g.fillRect(x, r * rh, len, rh);
      g.strokeStyle = '#0006'; g.lineWidth = 2; g.strokeRect(x, r * rh, len, rh);
      x += len;
    }
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function wallTexture(m) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 512; const g = c.getContext('2d');
  g.fillStyle = m.color; g.fillRect(0, 0, 512, 512);
  if (m.pattern === 'stripes') {                                           // a stripe every 0.2 m on a 1 m tile: 5 pairs
    const w = 512 / 10; g.fillStyle = m.stripe || '#0001';
    for (let i = 0; i < 10; i += 2) g.fillRect(i * w, 0, w, 512);
  }
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 9000; i++) { g.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)'; g.fillRect(rnd() * 512, rnd() * 512, 2 + rnd() * 3, 2 + rnd() * 3); }   // plaster grain
  for (let i = 0; i < 14; i++) { const x = rnd() * 512, y = rnd() * 512, r = 60 + rnd() * 120, gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(0,0,0,0.035)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r); }  // soft blotches
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...extra });
const box = (size, center, mat) => { const m = new THREE.Mesh(new THREE.BoxGeometry(...size), mat); m.position.set(...center); return m; };

function texturedWall(w) {
  const plain = std(w.material.color), [sx, sy, sz] = w.box.size, thin = sx <= sz ? 0 : 2, face = (thin === 0 ? (w.innerDir[0] > 0 ? 0 : 1) : (w.innerDir[1] > 0 ? 4 : 5));
  const mats = [plain, plain, plain, plain, plain, plain];
  if (w.material.kind === 'wallpaper' || w.material.kind === 'plaster') {
    const tex = wallTexture(w.material); tex.repeat.set((thin === 0 ? sz : sx) / 1, sy / 1);                    // the tile is 1 m
    mats[face] = std('#ffffff', { map: tex });
  }
  const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mats); m.position.set(...w.box.center); return m;
}
export async function buildDressedRoom(d, polyforkBase = '/polyfork') {
  const root = new THREE.Group(); const doors = [];
  for (const f of d.floor) {
    const tex = parquetTexture(f.material); tex.repeat.set(f.box.size[0] / f.material.plankM[1], f.box.size[2] / (f.material.plankM[0] * 8));
    const side = std('#6b4f33'); const top = std('#ffffff', { map: tex, roughness: 0.6 });
    const m = new THREE.Mesh(new THREE.BoxGeometry(...f.box.size), [side, side, top, side, side, side]); m.position.set(...f.box.center); root.add(m);
  }
  for (const w of d.walls) {
    root.add(texturedWall(w));
    const b = w.baseboard, [ix, iz] = w.innerDir, len = b.range[1] - b.range[0], mid = (b.range[0] + b.range[1]) / 2;
    const size = b.along === 'z' ? [b.thicknessM, b.heightM, len] : [len, b.heightM, b.thicknessM];
    const pos = b.along === 'z' ? [b.faceCoord + ix * b.thicknessM / 2, b.heightM / 2 + w.box.min[1], mid] : [mid, b.heightM / 2 + w.box.min[1], b.faceCoord + iz * b.thicknessM / 2];
    root.add(box(size, pos, std(b.color)));
  }
  for (const l of d.lintels) root.add(texturedWall({ box: l.box, material: l.material, innerDir: d.walls.find((w) => l.box.center[0] === w.box.center[0] || Math.abs(l.box.center[0] - w.box.center[0]) < 0.2)?.innerDir || [-1, 0] }));
  for (const o of d.openings) {
    const [px, py, pz] = o.pos, c = o.casing, wallAlongZ = Math.abs(Math.sin(o.yawDeg * Math.PI / 180)) > 0.5;
    const inner = [-Math.sin(o.yawDeg * Math.PI / 180) * -1, 0];       // unused: casing is centred on the wall line, wider than the wall
    const cw = c.widthM, th = 0.14, half = c.openingWidth / 2 + cw / 2;
    const mat = std(c.color);
    if (wallAlongZ) { root.add(box([th, c.openingHeight, cw], [px, py + c.openingHeight / 2, pz - half], mat)); root.add(box([th, c.openingHeight, cw], [px, py + c.openingHeight / 2, pz + half], mat)); root.add(box([th, cw, c.openingWidth + 2 * cw], [px, py + c.openingHeight + cw / 2, pz], mat)); }
    else { root.add(box([cw, c.openingHeight, th], [px - half, py + c.openingHeight / 2, pz], mat)); root.add(box([cw, c.openingHeight, th], [px + half, py + c.openingHeight / 2, pz], mat)); root.add(box([c.openingWidth + 2 * cw, cw, th], [px, py + c.openingHeight + cw / 2, pz], mat)); }
    const mod = await import(`${polyforkBase}/${o.asset.id}.mjs`);
    const g = mod.createAsset(o.asset.params); g.position.set(px, py, pz); g.rotation.y = o.yawDeg * Math.PI / 180; root.add(g);
    doors.push({ g, leaf: g.getObjectByName(o.hinge.part), hinge: o.hinge });
  }
  const setTime = (t) => { for (const { leaf, hinge } of doors) { if (!leaf) continue; const k = hinge.atSec == null ? 0 : Math.min(1, Math.max(0, (t - hinge.atSec) / hinge.overSec)); leaf.rotation[hinge.axis] = THREE.MathUtils.degToRad(hinge.restDeg + (hinge.openDeg - hinge.restDeg) * (1 - Math.pow(1 - k, 3))); } };
  setTime(0);
  return { root, setTime };
}

/** Step 6: the placed models. A refused placement is drawn translucent red so its fit can still be judged. */
export async function buildPlacements(placements, polyforkBase = '/polyfork') {
  const root = new THREE.Group(); const info = [];
  for (const r of placements) {
    const p = r.chosen; if (!p) continue;
    const holder = new THREE.Group();
    if (p.model.id.startsWith('pp:')) {                                   // a Poly Pizza model: the file, scaled to metres by the unit placement chose
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      const gltf = await new GLTFLoader().loadAsync(`/polypizza/${p.model.id.slice(3)}.glb`);
      gltf.scene.scale.setScalar(p.params?.unit ?? 1); holder.add(gltf.scene);
    } else holder.add((await import(`${polyforkBase}/${p.model.id}.mjs`)).createAsset(p.params));
    holder.scale.set(...p.scale); holder.rotation.y = p.yawDeg * Math.PI / 180; holder.position.set(...p.pos);
    if (p.status !== 'ok') holder.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.55; if (o.material.emissive) o.material.emissive.set(0x661111); } });
    root.add(holder);
    info.push({ group: r.group, status: p.status, text: `${r.group} → ${p.model.title}${p.status === 'ok' ? '' : ' ✗'} ${(p.deformation * 100).toFixed(0)} %`, pos: [p.pos[0], p.pos[1] + p.achieved[1] + 0.15, p.pos[2]], reasons: p.reasons, needsSearch: r.needsSearch });
  }
  return { root, info };
}
