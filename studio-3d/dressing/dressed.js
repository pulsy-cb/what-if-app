// Browser side of step 4: builds the dressed room (parquet, paint, baseboards, casing, real door) from dressed-room.v1.
import * as THREE from 'three';
import { builtinHdr, gradientSky, horizonOf } from '/hdr-maps.js';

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
// Procedural surfaces for every material kind (materials.mjs): drawn once per kind+colour, tiled in metres.
const TILE_M = { asphalt: 2, paving: 1.2, grass: 1.5, sand: 2, dirt: 2, tiles: 0.6, carpet: 1, foliage: 1.5, bark: 0.8, roof: 1.2, render: 2, wood: 1, concrete: 2 };
const texCache = new Map();
function surfaceTexture(m) {
  const key = `${m.kind}|${m.color}`; if (texCache.has(key)) return texCache.get(key).clone();
  const N = 512, c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d');
  let seed = 3 + m.kind.length * 97; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const base = new THREE.Color(m.color), shade = (k) => '#' + base.clone().multiplyScalar(k).getHexString();
  g.fillStyle = m.color; g.fillRect(0, 0, N, N);
  const speckle = (n, size, spread) => { for (let i = 0; i < n; i++) { g.fillStyle = shade(1 - spread + rnd() * 2 * spread); g.fillRect(rnd() * N, rnd() * N, size * (0.5 + rnd()), size * (0.5 + rnd())); } };
  if (m.kind === 'asphalt' || m.kind === 'concrete' || m.kind === 'render' || m.kind === 'sand' || m.kind === 'dirt') speckle(14000, 2.5, m.kind === 'asphalt' ? 0.25 : 0.12);
  else if (m.kind === 'grass' || m.kind === 'foliage') { speckle(9000, 3, 0.3); g.lineWidth = 1.5; for (let i = 0; i < 3500; i++) { const x = rnd() * N, y = rnd() * N; g.strokeStyle = shade(0.7 + rnd() * 0.6); g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 4, y - 6 - rnd() * 6); g.stroke(); } }
  else if (m.kind === 'paving' || m.kind === 'tiles') { const n = m.kind === 'tiles' ? 4 : 3, w = N / n; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { g.fillStyle = shade(0.9 + rnd() * 0.2); g.fillRect(i * w + 2, j * w + 2, w - 4, w - 4); } speckle(4000, 2, 0.08); }
  else if (m.kind === 'roof') { const rows = 8, h = N / rows; for (let r = 0; r < rows; r++) for (let x = (r % 2) * 32 - 32; x < N; x += 64) { g.fillStyle = shade(0.85 + rnd() * 0.25); g.fillRect(x + 2, r * h + 2, 60, h - 3); } }
  else if (m.kind === 'wood' || m.kind === 'bark') { for (let y = 0; y < N; y += 3) { g.fillStyle = shade(0.85 + rnd() * 0.3); g.fillRect(0, y, N, 2 + rnd() * 2); } }
  else if (m.kind === 'carpet' || m.kind === 'fabric') speckle(20000, 1.5, 0.1);
  else speckle(3000, 2, 0.05);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  texCache.set(key, t); return t.clone();
}
/** A standard material for a materials.mjs entry, its texture tiled to `span` metres (two face extents). */
function surfaceMaterial(m, span = [1, 1]) {
  if (m.kind === 'parquet') { const tex = parquetTexture(m); tex.repeat.set(span[0] / (m.plankM?.[1] ?? 0.9), span[1] / ((m.plankM?.[0] ?? 0.12) * 8)); return std('#ffffff', { map: tex, roughness: m.roughness ?? 0.6 }); }
  const extra = { roughness: m.roughness ?? 0.85, metalness: m.metalness ?? 0, ...(m.opacity != null && m.opacity < 1 ? { transparent: true, opacity: m.opacity } : {}), ...(m.emissive ? { emissive: m.emissive, emissiveIntensity: m.glow ?? 0.8 } : {}) };
  if (!TILE_M[m.kind]) return std(m.color, extra);
  const tex = surfaceTexture(m); tex.repeat.set(Math.max(1, span[0] / TILE_M[m.kind]), Math.max(1, span[1] / TILE_M[m.kind]));
  return std('#ffffff', { map: tex, ...extra });
}
/** A piece that keeps its CozyClay shape: each part a box, turned as drawn, with its material. */
export function buildShape(fallback) {
  const g = new THREE.Group();
  for (const p of fallback.parts) {
    // the primitive CozyClay drew (a unit shape scaled to the part's size), turned as it was turned
    const unit = { sphere: () => new THREE.SphereGeometry(0.5, 24, 16), cylinder: () => new THREE.CylinderGeometry(0.5, 0.5, 1, 24), cone: () => new THREE.ConeGeometry(0.5, 1, 24),
      capsule: () => new THREE.CapsuleGeometry(0.35, 0.7, 8, 16).scale(1 / 0.7, 1 / 1.4, 1 / 0.7) }[p.shape];
    const geo = unit ? unit() : new THREE.BoxGeometry(1, 1, 1);
    const m = new THREE.Mesh(geo, surfaceMaterial(p.material, [Math.max(p.size[0], p.size[2]), Math.max(p.size[1], Math.min(p.size[0], p.size[2]))]));
    m.scale.set(...p.size); m.position.set(...p.center);
    if (p.quat) m.quaternion.set(...p.quat); else m.rotation.y = (p.yawDeg || 0) * Math.PI / 180;
    g.add(m);
  }
  return g;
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
    const top = surfaceMaterial(f.material, [f.box.size[0], f.box.size[2]]), side = f.material.kind === 'parquet' ? std('#6b4f33') : std(f.material.color, { roughness: 0.95 });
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
    doors.push({ g, id: o.id, leaf: g.getObjectByName(o.hinge.part), hinge: o.hinge });
  }
  const setTime = (t) => { for (const { leaf, hinge } of doors) { if (!leaf) continue; const k = hinge.atSec == null ? 0 : Math.min(1, Math.max(0, (t - hinge.atSec) / hinge.overSec)); leaf.rotation[hinge.axis] = THREE.MathUtils.degToRad(hinge.restDeg + (hinge.openDeg - hinge.restDeg) * (1 - Math.pow(1 - k, 3))); } };
  // a hinge the take compiled: its swing in degrees per frame, turned the way this door opens
  const setFrame = (f, tracks = {}) => { for (const { leaf, hinge, id } of doors) { const a = tracks[id]; if (!leaf || !a) continue; const dir = Math.sign(hinge.openDeg - hinge.restDeg) || 1; leaf.rotation[hinge.axis] = THREE.MathUtils.degToRad(hinge.restDeg + dir * a[Math.max(0, Math.min(f, a.length - 1))]); } };
  setTime(0);
  return { root, setTime, setFrame };
}

/** Step 6: the placed models. A refused placement is drawn translucent red so its fit can still be judged. */
export async function buildPlacements(placements, polyforkBase = '/polyfork', { showRejected = false } = {}) {
  const root = new THREE.Group(); const info = [];
  for (const r of placements) {
    if (r.fallback && !showRejected) { const shape = buildShape(r.fallback); shape.userData.group = r.group; root.add(shape); info.push({ group: r.group, status: 'cozyclay-shape', text: `${r.group} → forme CozyClay`, pos: [...r.fallback.parts[0].center], reasons: r.chosen?.reasons || [], needsSearch: r.needsSearch }); continue; }
    const p = r.chosen; if (!p) continue;
    const holder = new THREE.Group(); holder.userData.group = r.group;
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

/**
 * Phase D: the stage look (lighting.mjs stageLook) and the scene's lamps on a three.js scene and renderer. `bounds` (min/max)
 * fits the key's shadow box to the set. Returns the lights it added.
 */
const equirect = ({ width, height, data }) => { const t = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType); t.mapping = THREE.EquirectangularReflectionMapping; t.colorSpace = THREE.LinearSRGBColorSpace; t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };
/** An HDR map's pixels: a built-in drawn here, or the file the project carries (data URL; .hdr, .exr or a picture). */
async function hdrMapOf(look) {
  const b = builtinHdr(look.hdr.id); if (b) return { texture: equirect(b), horizon: b.horizon };
  if (!look.hdrFile) return null;
  const { type, url } = look.hdrFile;
  const Loader = type === 'image/vnd.radiance' ? (await import('three/addons/loaders/RGBELoader.js')).RGBELoader : type === 'image/x-exr' ? (await import('three/addons/loaders/EXRLoader.js')).EXRLoader : THREE.TextureLoader;
  const loader = new Loader(); if (loader.setDataType) loader.setDataType(THREE.FloatType);
  const t = await loader.loadAsync(url); t.mapping = THREE.EquirectangularReflectionMapping;
  if (Loader === THREE.TextureLoader) { t.colorSpace = THREE.SRGBColorSpace; return { texture: t, horizon: [0.5, 0.5, 0.5] }; }
  const img = t.image, f32 = img.data instanceof Float32Array ? img.data : Float32Array.from(img.data, (h) => THREE.DataUtils.fromHalfFloat(h));
  return { texture: t, horizon: horizonOf({ width: img.width, height: img.height, data: f32 }) };
}

/**
 * The stage look on a three.js scene: behind the set, the sky (a gradient from the horizon colour up to skyTop) or the HDR
 * map; the haze fades the ground into the horizon's colour, so the set never ends on a void; the map, or the look's sky
 * gradient, lights the set from all around; the key, fill, rim, hemisphere, ambient and the scene's lamps.
 */
export async function applyStageLook(scene, renderer, look, lamps = [], bounds = null) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = look.exposure;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  const hdr = look.hdr ? await hdrMapOf(look).catch((e) => { console.warn('hdr', look.hdr.id, e); return null; }) : null;
  const turn = hdr ? (look.hdr.rotation * Math.PI) / 180 : 0;
  const horizon = hdr && look.hdr.background ? new THREE.Color().setRGB(...hdr.horizon.map((v) => v * look.hdr.intensity), THREE.LinearSRGBColorSpace) : new THREE.Color(look.sky);
  scene.background = hdr && look.hdr.background ? hdr.texture : look.skyTop ? equirect(gradientSky(look.sky, look.skyTop)) : horizon;
  scene.backgroundIntensity = hdr && look.hdr.background ? look.hdr.intensity : 1;
  scene.backgroundRotation?.set(0, turn, 0); scene.environmentRotation?.set(0, turn, 0);
  scene.fog = new THREE.Fog(horizon, look.fog.near, look.fog.far);
  const added = [];
  const add = (l) => { scene.add(l); added.push(l); if (l.target) { scene.add(l.target); } return l; };
  add(new THREE.HemisphereLight(look.hemi.sky, look.hemi.ground, look.hemi.intensity));
  add(new THREE.AmbientLight(0xffffff, look.ambient));
  const c = bounds ? new THREE.Vector3((bounds.min[0] + bounds.max[0]) / 2, 0, (bounds.min[2] + bounds.max[2]) / 2) : new THREE.Vector3();
  const half = bounds ? Math.max(bounds.max[0] - bounds.min[0], bounds.max[2] - bounds.min[2]) / 2 + 2 : 14;
  const key = add(new THREE.DirectionalLight(look.key.color, look.key.intensity));
  key.position.copy(c).add(new THREE.Vector3(...look.key.pos)); key.target.position.copy(c);
  key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.radius = look.key.shadowRadius; key.shadow.normalBias = look.key.shadowNormalBias;
  Object.assign(key.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 0.1, far: new THREE.Vector3(...look.key.pos).length() + 2 * half }); key.shadow.camera.updateProjectionMatrix();
  for (const f of [look.fill, look.rim]) { const d = add(new THREE.DirectionalLight(f.color, f.intensity)); d.position.set(...f.pos); }
  if (hdr && look.hdr.envIntensity > 0) {                                     // the map is the light from all around
    const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromEquirectangular(hdr.texture).texture; scene.environmentIntensity = look.hdr.envIntensity; pm.dispose();
  } else if (look.env && look.envIntensity > 0) {                                   // the sky as light: gradient, ground, a glow toward the sun
    const W = 128, H = 64, data = new Float32Array(W * H * 4), e = look.env, mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
    for (let row = 0; row < H; row++) for (let col = 0; col < W; col++) {
      const v = (row + 0.5) / H, u = (col + 0.5) / W, el = (v - 0.5) * Math.PI, az = (u - 0.5) * 2 * Math.PI;
      const dir = [Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)], deg = (el * 180) / Math.PI;
      const blend = deg <= 0 ? 0 : 1 - (1 - Math.min(1, deg / 60)) ** 2;
      const base = deg >= 0 ? mix(e.horizon, e.zenith, blend) : mix(e.horizon, e.ground, Math.min(1, -deg / 8));
      const glow = Math.exp((dir[0] * e.sun.direction[0] + dir[1] * e.sun.direction[1] + dir[2] * e.sun.direction[2] - 1) / 0.085);
      base.forEach((b, i) => { data[(row * W + col) * 4 + i] = b + e.sun.color[i] * glow; }); data[(row * W + col) * 4 + 3] = 1;
    }
    const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType); tex.mapping = THREE.EquirectangularReflectionMapping; tex.colorSpace = THREE.LinearSRGBColorSpace; tex.needsUpdate = true;
    const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromEquirectangular(tex).texture; scene.environmentIntensity = look.envIntensity; pm.dispose();
  }
  for (const p of lamps) {
    const l = p.type === 'spot' ? new THREE.SpotLight(p.color, p.intensity, p.distance, p.angle, p.penumbra, p.decay) : p.type === 'directional' ? new THREE.DirectionalLight(p.color, p.intensity) : new THREE.PointLight(p.color, p.intensity, p.distance, p.decay);
    l.position.set(...p.pos); if (l.target) l.target.position.set(...p.target);
    if (p.shadow) { l.castShadow = true; l.shadow.mapSize.set(1024, 1024); }
    l.userData.lamp = p.id; add(l);
  }
  return added;
}

/**
 * A lamp inside something makes it glow (a bulb in its shade, a light in a sign): the mesh whose box holds the lamp, the
 * smallest one, takes the lamp's colour as its own light. A model's screen (a mesh or material named so) glows too.
 */
export function lightSources(roots, lamps = []) {
  const meshes = []; for (const r of roots) r.traverse((o) => { if (o.isMesh && !o.isSkinnedMesh) meshes.push(o); });
  const glow = (mesh, color, k) => { mesh.material = mesh.material.clone(); mesh.material.emissive = new THREE.Color(color); mesh.material.emissiveIntensity = k; };
  for (const l of lamps) {
    if (l.type === 'directional') continue;
    const p = new THREE.Vector3(...l.pos), holders = meshes.map((m) => ({ m, b: new THREE.Box3().setFromObject(m).expandByScalar(0.03) })).filter((x) => x.b.containsPoint(p));
    const vol = (b) => { const s = b.getSize(new THREE.Vector3()); return s.x * s.y * s.z; };
    const best = holders.sort((x, y) => vol(x.b) - vol(y.b))[0];
    if (best && vol(best.b) < 1) glow(best.m, l.color, 1.2);
  }
  const SCREEN = /screen|display|monitor|ecran|lcd/i;
  for (const m of meshes) if (!m.material.emissive?.getHex() && (SCREEN.test(m.name) || SCREEN.test(m.material.name || ''))) glow(m, '#9fd0ff', 1.2);
}

/** Everything drawn casts and takes shadows (only the key and the lamps that ask for it cast). */
export function shadowsOn(root) { root.traverse((o) => { if (o.isMesh || o.isSkinnedMesh) { o.castShadow = true; o.receiveShadow = true; } }); }
