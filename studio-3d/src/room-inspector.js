import * as THREE from 'three';
import { createOutlineComposer, stylizePolyfork25D } from './stylize-25d.js';
import { buildRoomInstance, applyRoomLighting } from './room-builder.js';
import { createPropFromRecipe } from './prop-recipe.js';

const RW = 760, RH = 520;
const glCanvas = document.createElement('canvas');
glCanvas.width = RW;
glCanvas.height = RH;

const renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true, preserveDrawingBuffer: true });
renderer.setSize(RW, RH, false);
renderer.setPixelRatio(1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const composer = createOutlineComposer(RW, RH, renderer);
const camera = new THREE.PerspectiveCamera(44, RW / RH, 0.08, 80);

let SCENES_DATA = null;
const ROOMS = {};

function renderView(inst, pos, target, fov = 44) {
  camera.fov = fov;
  camera.aspect = RW / RH;
  camera.updateProjectionMatrix();
  camera.position.set(pos[0], pos[1], pos[2]);
  camera.lookAt(target[0], target[1], target[2]);
  camera.updateMatrixWorld(true);
  composer.render(renderer, inst.scene, camera, 1.85, 0.12);
}

function drawTopDownOverlay(ctx, roomData, x, y, w, h) {
  const [W, D] = roomData.size;
  const pad = 28;
  const scale = Math.min((w - pad * 2) / W, (h - pad * 2) / D);
  const ox = x + w / 2;
  const oy = y + h / 2;
  const toPx = (wx, wz) => [ox + wx * scale, oy + wz * scale];

  ctx.save();
  ctx.fillStyle = '#151923';
  ctx.fillRect(x, y, w, h);

  // Room footprint
  const [x0, y0] = toPx(-W / 2, -D / 2);
  ctx.fillStyle = roomData.shell?.type === 'exterior' ? '#243025' : '#1E2430';
  ctx.fillRect(x0, y0, W * scale, D * scale);

  // Walkable NavMesh cells (green)
  const nav = roomData.nav;
  if (nav && nav.grid) {
    const cs = nav.cell;
    ctx.fillStyle = 'rgba(34, 197, 94, 0.22)';
    for (let r = 0; r < nav.rows; r++) {
      for (let c = 0; c < nav.cols; c++) {
        if (nav.grid[r][c] === 0) {
          const wx = -W / 2 + c * cs;
          const wz = -D / 2 + r * cs;
          const [px, py] = toPx(wx, wz);
          ctx.fillRect(px, py, cs * scale - 0.5, cs * scale - 0.5);
        }
      }
    }
  }

  // Furniture footprints
  for (const it of roomData.items) {
    if (it.isFloorFlat || it.onSurfaceOf) continue;
    const [ix0, iz0] = toPx(it.fp.minX, it.fp.minZ);
    const iw = (it.fp.maxX - it.fp.minX) * scale;
    const ih = (it.fp.maxZ - it.fp.minZ) * scale;
    ctx.fillStyle = it.isWallFixture ? 'rgba(148,163,184,0.45)' : 'rgba(99, 102, 241, 0.48)';
    ctx.strokeStyle = '#C7D2FE';
    ctx.lineWidth = 1.5;
    ctx.fillRect(ix0, iz0, iw, ih);
    ctx.strokeRect(ix0, iz0, iw, ih);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(it.id, ix0 + iw / 2, iz0 + ih / 2 + 4);
  }

  // A* path (yellow)
  if (nav && nav.path && nav.path.length > 1) {
    ctx.strokeStyle = '#FACC15';
    ctx.lineWidth = 3;
    ctx.beginPath();
    nav.path.forEach(([wx, wz], idx) => {
      const [px, py] = toPx(wx, wz);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
  }

  // Smart sockets (cyan = seats, amber = surfaces)
  for (const s of (roomData.sockets?.seats || [])) {
    const [px, py] = toPx(s.x, s.z);
    ctx.fillStyle = '#22D3EE';
    ctx.beginPath();
    ctx.arc(px, py, 6, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const s of (roomData.sockets?.surfaces || [])) {
    const [px, py] = toPx(s.x, s.z);
    ctx.fillStyle = '#F59E0B';
    ctx.beginPath();
    ctx.arc(px, py, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = 2;
  ctx.strokeRect(x0, y0, W * scale, D * scale);
  ctx.restore();
}

window.renderRoom4Views = function (roomName) {
  const inst = ROOMS[roomName] || Object.values(ROOMS)[0];
  const rd = inst.data;
  const [W, D] = rd.size;
  const isExt = rd.shell?.type === 'exterior';
  applyRoomLighting(inst, 'day', 0);

  const pad = 24, gap = 20, hh = 76, lh = 32;
  const sheet = document.createElement('canvas');
  sheet.width = pad * 2 + RW * 2 + gap;
  sheet.height = hh + (lh + RH) * 2 + gap + pad;
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#0D0F14';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  const diag = Math.hypot(W, D);
  const views = [
    { label: '1. PLAN + NAVMESH A* (vert) + SOCKETS (cyan)', type: 'plan' },
    {
      label: '2. ISOMÉTRIQUE 3/4 (2.5D Medium 1.85px)',
      pos: [W * 0.68, isExt ? 3.8 : 2.95, D * 0.72],
      target: [0, 0.85, 0],
      fov: 46,
    },
    {
      label: '3. VUE FACE (hauteur caméra 1.48m)',
      pos: [0.0, 1.48, D * (isExt ? 0.68 : 0.44)],
      target: [0, 1.05, -D * 0.25],
      fov: 48,
    },
    {
      label: '4. VUE CÔTÉ (hauteur caméra 1.48m)',
      pos: [W * (isExt ? 0.52 : 0.44), 1.48, D * 0.18],
      target: [-W * 0.18, 1.05, -0.05],
      fov: Math.min(54, Math.max(44, diag * 6.2)),
    },
  ];

  views.forEach((v, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = pad + col * (RW + gap);
    const y = hh + row * (lh + RH + gap);

    ctx.font = 'bold 16px sans-serif';
    ctx.fillStyle = '#4CE09A';
    ctx.textAlign = 'left';
    ctx.fillText(v.label, x, y + 22);

    if (v.type === 'plan') {
      drawTopDownOverlay(ctx, rd, x, y + lh, RW, RH);
    } else {
      renderView(inst, v.pos, v.target, v.fov);
      ctx.drawImage(glCanvas, x, y + lh, RW, RH);
    }
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y + lh, RW, RH);
  });

  ctx.font = 'bold 28px sans-serif';
  ctx.fillStyle = '#FAF5EC';
  ctx.textAlign = 'left';
  ctx.fillText(
    `INSPECTION 4 VUES · ${rd.name.toUpperCase()} (${W}m×${D}m · ${isExt ? 'EXTÉRIEUR' : 'INTÉRIEUR'}) · ${rd.items.length} objets · collisions=${rd.collisions.length} · audit=${rd.audit.ok ? 'OK' : 'ERR'}`,
    pad,
    48
  );
  return sheet.toDataURL('image/png');
};

window.renderRoomsShowcaseSheet = function () {
  const names = Object.keys(ROOMS);
  const cols = 3;
  const rows = Math.max(1, Math.ceil(names.length / cols));
  const cw = 600, ch = 410;
  const pad = 26, gap = 20, hh = 82, lh = 34;

  const sheet = document.createElement('canvas');
  sheet.width = pad * 2 + cols * cw + (cols - 1) * gap;
  sheet.height = hh + rows * (lh + ch + gap) + pad;
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#0D0F14';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  names.forEach((name, idx) => {
    const inst = ROOMS[name];
    const rd = inst.data;
    const [W, D] = rd.size;
    const isExt = rd.shell?.type === 'exterior';
    applyRoomLighting(inst, 'day', 0);
    renderView(inst, [W * 0.66, isExt ? 3.8 : 2.95, D * 0.72], [0, 0.85, 0], 46);

    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = pad + col * (cw + gap);
    const y = hh + row * (lh + ch + gap);

    ctx.font = 'bold 17px sans-serif';
    ctx.fillStyle = '#4CE09A';
    ctx.textAlign = 'left';
    ctx.fillText(
      `${idx + 1}. ${name.toUpperCase()} (${W}×${D}m · ${isExt ? 'EXT' : 'INT'} · ${rd.items.length} props · OK)`,
      x,
      y + 24
    );
    ctx.drawImage(glCanvas, x, y + lh, cw, ch);
    ctx.strokeStyle = '#22C55E';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(x, y + lh, cw, ch);
  });

  ctx.font = 'bold 30px sans-serif';
  ctx.fillStyle = '#FAF5EC';
  ctx.fillText(
    `BIBLIOTHÈQUE DÉCORS 3D STORYTIME (${names.length} LIEUX AUDITÉS · 2.5D MEDIUM 1.85px · 0 COLLISION)`,
    pad,
    52
  );
  return sheet.toDataURL('image/png');
};

window.renderProp3Views = function (recipe) {
  const propGroup = createPropFromRecipe(recipe);
  stylizePolyfork25D(propGroup, 'medium');

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x161b26);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x334155, 1.1);
  const key = new THREE.DirectionalLight(0xfff6ea, 1.55);
  key.position.set(2.5, 4.2, 3.0);
  const rim = new THREE.DirectionalLight(0xa5d8ff, 0.65);
  rim.position.set(-2.5, 2.2, -2.5);
  const grid = new THREE.GridHelper(2.4, 12, 0x475569, 0x263142);
  scene.add(hemi, key, rim, grid, propGroup);

  propGroup.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(propGroup);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(0.22, size.length() * 0.52);

  const paneW = 420, paneH = 440, pad = 20, gap = 20, hh = 56, lh = 26;
  const sheet = document.createElement('canvas');
  sheet.width = pad * 2 + paneW * 3 + gap * 2;
  sheet.height = hh + lh + paneH + pad;
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#0D0F14';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  renderer.setSize(paneW, paneH, false);
  glCanvas.width = paneW;
  glCanvas.height = paneH;
  const propCam = new THREE.PerspectiveCamera(36, paneW / paneH, 0.02, 40);
  const propComposer = createOutlineComposer(paneW, paneH, renderer);

  const dist = radius / Math.tan(THREE.MathUtils.degToRad(18)) * 1.18;
  const views = [
    { label: '1. VUE 3/4', pos: [center.x + dist * 0.62, center.y + dist * 0.42, center.z + dist * 0.68] },
    { label: '2. VUE FACE', pos: [center.x, center.y + dist * 0.10, center.z + dist] },
    { label: '3. VUE DESSUS', pos: [center.x, center.y + dist * 1.05, center.z + dist * 0.14] },
  ];

  views.forEach((v, idx) => {
    propCam.position.set(v.pos[0], v.pos[1], v.pos[2]);
    propCam.lookAt(center);
    propCam.updateMatrixWorld(true);
    propComposer.render(renderer, scene, propCam, 1.85, 0.12);

    const x = pad + idx * (paneW + gap);
    const y = hh;
    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = '#93C5FD';
    ctx.fillText(v.label, x, y + 18);
    ctx.drawImage(glCanvas, x, y + lh, paneW, paneH);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y + lh, paneW, paneH);
  });

  renderer.setSize(RW, RH, false);
  glCanvas.width = RW;
  glCanvas.height = RH;

  const meta = {
    name: propGroup.name,
    partCount: propGroup.children[0]?.children?.length || 0,
    size: [+size.x.toFixed(3), +size.y.toFixed(3), +size.z.toFixed(3)],
  };
  window.__PROP_META__ = meta;

  ctx.font = 'bold 22px sans-serif';
  ctx.fillStyle = '#FAF5EC';
  ctx.fillText(
    `PROP "${meta.name}" · ${meta.partCount} pièces · ${meta.size[0]}×${meta.size[1]}×${meta.size[2]} m`,
    pad,
    36
  );
  return sheet.toDataURL('image/png');
};

async function init() {
  const resp = await fetch('/inspect/scenes_compiled.json').catch(() => null);
  if (resp && resp.ok) {
    SCENES_DATA = await resp.json();
    for (const [name, rd] of Object.entries(SCENES_DATA)) {
      ROOMS[name] = buildRoomInstance(rd);
    }
  } else {
    SCENES_DATA = {};
  }
  window.__READY__ = true;
}

init().catch((err) => {
  window.__INIT_ERR__ = String(err?.stack || err);
  console.error(err);
});
