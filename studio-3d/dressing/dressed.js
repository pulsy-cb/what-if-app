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
const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...extra });
const box = (size, center, mat) => { const m = new THREE.Mesh(new THREE.BoxGeometry(...size), mat); m.position.set(...center); return m; };

export async function buildDressedRoom(d, polyforkBase = '/polyfork') {
  const root = new THREE.Group(); const doors = [];
  for (const f of d.floor) {
    const tex = parquetTexture(f.material); tex.repeat.set(f.box.size[0] / f.material.plankM[1], f.box.size[2] / (f.material.plankM[0] * 8));
    const side = std('#6b4f33'); const top = std('#ffffff', { map: tex, roughness: 0.6 });
    const m = new THREE.Mesh(new THREE.BoxGeometry(...f.box.size), [side, side, top, side, side, side]); m.position.set(...f.box.center); root.add(m);
  }
  for (const w of d.walls) {
    root.add(box(w.box.size, w.box.center, std(w.material.color)));
    const b = w.baseboard, [ix, iz] = w.innerDir, len = b.range[1] - b.range[0], mid = (b.range[0] + b.range[1]) / 2;
    const size = b.along === 'z' ? [b.thicknessM, b.heightM, len] : [len, b.heightM, b.thicknessM];
    const pos = b.along === 'z' ? [b.faceCoord + ix * b.thicknessM / 2, b.heightM / 2 + w.box.min[1], mid] : [mid, b.heightM / 2 + w.box.min[1], b.faceCoord + iz * b.thicknessM / 2];
    root.add(box(size, pos, std(b.color)));
  }
  for (const l of d.lintels) root.add(box(l.box.size, l.box.center, std(l.material.color)));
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
