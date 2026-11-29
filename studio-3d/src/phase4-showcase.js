import * as THREE from 'three';
import { createOutlineComposer } from './stylize-25d.js';
import { buildRoomInstance, applyRoomLighting } from './room-builder.js';
import {
  loadVrmActor,
  setRelaxedStandingPose,
  applyHeadLookAt,
  applyIdleMicroMotion,
  applyBodyMorphology,
} from './vrm-actor.js';
import { createFacialTrack } from './facial-driver.js';
import { applyCharacterFx } from './char-fx.js';
import { applySceneVfx3D, drawPostVfx2D } from './vfx-3d.js';

const RW = 680, RH = 480;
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
const camera = new THREE.PerspectiveCamera(42, RW / RH, 0.05, 80);

let SCENES = null;
const ROOMS = {};
let MAMAN = null;
let LINA = null;

function detachActors() {
  for (const r of Object.values(ROOMS)) {
    for (const a of [MAMAN, LINA]) {
      if (a && a.vrm.scene.parent === r.scene) r.scene.remove(a.vrm.scene);
    }
  }
}

window.renderPhase4Showcase = function () {
  const cols = 3, rows = 2;
  const pad = 24, gap = 18, hh = 78, lh = 34;
  const sheet = document.createElement('canvas');
  sheet.width = pad * 2 + cols * RW + (cols - 1) * gap;
  sheet.height = hh + rows * (lh + RH + gap) + pad;
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#0D0F14';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  const fShock = createFacialTrack({ actorId: 'lina', duration: 5, emotionBeats: [{ start: 0, end: 5, emotion: 'fear', intensity: 0.9 }] });
  const fHappy = createFacialTrack({ actorId: 'maman', duration: 5, emotionBeats: [{ start: 0, end: 5, emotion: 'happy_star', intensity: 0.9 }] });
  const fNeu = createFacialTrack({ actorId: 'maman', duration: 5, emotionBeats: [{ start: 0, end: 5, emotion: 'smile', intensity: 0.7 }] });

  const panels = [
    {
      label: '1. DÉCOR RICHE + PLAFOND CUTAWAY + LUMINAIRE',
      renderToCtx: (x, y) => {
        detachActors();
        const inst = ROOMS.living_room;
        applyRoomLighting(inst, 'afternoon', 0);
        applySceneVfx3D(inst.scene, [], 0);
        camera.fov = 48; camera.aspect = RW / RH; camera.updateProjectionMatrix();
        camera.position.set(1.95, 1.32, 1.95);
        camera.lookAt(-0.4, 1.75, -0.8);
        camera.updateMatrixWorld(true);
        composer.render(renderer, inst.scene, camera, 1.85, 0.12);
        ctx.drawImage(glCanvas, x, y, RW, RH);
      },
    },
    {
      label: '2. EXTÉRIEUR : CIEL DÉGRADÉ + NUAGES + HORIZON',
      renderToCtx: (x, y) => {
        detachActors();
        const inst = ROOMS.street;
        applyRoomLighting(inst, 'day', 0);
        inst.scene.add(LINA.vrm.scene);
        applyBodyMorphology(LINA, { heightScale: 1.0, bodyWidthScale: 1.0 });
        setRelaxedStandingPose(LINA, [0, 0, -0.4], 0.25, 1.0);
        applyIdleMicroMotion(LINA, 1.0, { seed: 2 });
        fNeu.apply(LINA.vrm, 1.0);
        applyCharacterFx(LINA, [], 1.0);
        LINA.vrm.update(1 / 30);
        LINA.vrm.springBoneManager?.reset();
        camera.fov = 44; camera.aspect = RW / RH; camera.updateProjectionMatrix();
        camera.position.set(2.45, 1.42, 2.95);
        camera.lookAt(0.0, 1.55, -1.2);
        camera.updateMatrixWorld(true);
        composer.render(renderer, inst.scene, camera, 1.85, 0.12);
        ctx.drawImage(glCanvas, x, y, RW, RH);
      },
    },
    {
      label: '3. INDICE VISAGE/CORPS : CHOCOLAT + PANSEMENT',
      renderToCtx: (x, y) => {
        detachActors();
        const inst = ROOMS.cafe;
        applyRoomLighting(inst, 'day', 0);
        inst.scene.add(MAMAN.vrm.scene);
        applyBodyMorphology(MAMAN, { heightScale: 1.0, bodyWidthScale: 1.0 });
        setRelaxedStandingPose(MAMAN, [0, 0, 0.2], 0, 0.5);
        fNeu.apply(MAMAN.vrm, 0.5);
        applyCharacterFx(MAMAN, [
          { type: 'smudge', bone: 'head', offset: [0.026, 0.024, 0.118], scale: 0.042, color: '#4A2511' },
          { type: 'bandage', bone: 'head', offset: [-0.046, 0.052, 0.116], scale: 0.044, rotZ: -0.25 },
        ], 0.5);
        MAMAN.vrm.update(1 / 30);
        MAMAN.vrm.springBoneManager?.reset();
        camera.fov = 26; camera.aspect = RW / RH; camera.updateProjectionMatrix();
        camera.position.set(0.18, 1.46, 0.92);
        camera.lookAt(0, 1.42, 0.2);
        camera.updateMatrixWorld(true);
        composer.render(renderer, inst.scene, camera, 1.85, 0.12);
        ctx.drawImage(glCanvas, x, y, RW, RH);
      },
    },
    {
      label: '4. FX ÉMOTION : LARMES + ROUGISSEMENT + SUEUR + OMBRE',
      renderToCtx: (x, y) => {
        detachActors();
        const inst = ROOMS.bedroom;
        applyRoomLighting(inst, 'afternoon', 0);
        inst.scene.add(LINA.vrm.scene);
        applyBodyMorphology(LINA, { heightScale: 1.0, bodyWidthScale: 1.0 });
        setRelaxedStandingPose(LINA, [0, 0, 0.2], 0, 0.5);
        fShock.apply(LINA.vrm, 0.5);
        applyCharacterFx(LINA, [
          { type: 'gloom_shadow' },
          { type: 'blush' },
          { type: 'tears' },
          { type: 'sweat_drop' },
        ], 0.5);
        LINA.vrm.update(1 / 30);
        LINA.vrm.springBoneManager?.reset();
        camera.fov = 26; camera.aspect = RW / RH; camera.updateProjectionMatrix();
        camera.position.set(-0.15, 1.46, 0.94);
        camera.lookAt(0, 1.40, 0.2);
        camera.updateMatrixWorld(true);
        composer.render(renderer, inst.scene, camera, 1.85, 0.12);
        ctx.drawImage(glCanvas, x, y, RW, RH);
      },
    },
    {
      label: '5. VFX 3D/2.5D : SLIME SUR PULL + CONFETTIS + SPEED LINES',
      renderToCtx: (x, y) => {
        detachActors();
        const inst = ROOMS.classroom;
        applyRoomLighting(inst, 'day', 0);
        inst.scene.add(MAMAN.vrm.scene);
        applyBodyMorphology(MAMAN, { heightScale: 1.0, bodyWidthScale: 1.0 });
        setRelaxedStandingPose(MAMAN, [0, 0, 0.2], 0, 1.1);
        fShock.apply(MAMAN.vrm, 1.1);
        applyCharacterFx(MAMAN, [
          { type: 'splatter', bone: 'chest', offset: [0.02, 0.06, 0.145], scale: 0.18, color: '#22C55E' },
          { type: 'shock_excl' },
        ], 1.1);
        const vfxList = [{ type: 'confetti', count: 95 }, { type: 'speed_lines', count: 38 }];
        applySceneVfx3D(inst.scene, vfxList, 1.1);
        MAMAN.vrm.update(1 / 30);
        MAMAN.vrm.springBoneManager?.reset();
        camera.fov = 34; camera.aspect = RW / RH; camera.updateProjectionMatrix();
        camera.position.set(0.25, 1.32, 1.55);
        camera.lookAt(0, 1.16, 0.2);
        camera.updateMatrixWorld(true);
        composer.render(renderer, inst.scene, camera, 1.85, 0.12);

        const tmp = document.createElement('canvas');
        tmp.width = RW; tmp.height = RH;
        const tctx = tmp.getContext('2d');
        tctx.drawImage(glCanvas, 0, 0);
        drawPostVfx2D(tctx, vfxList, 1.1, 0, RW, RH);
        ctx.drawImage(tmp, x, y, RW, RH);
      },
    },
    {
      label: '6. MORPHOLOGIE / CROISSANCE (mince 0.84x vs forte 1.24x)',
      renderToCtx: (x, y) => {
        detachActors();
        const inst = ROOMS.office;
        applyRoomLighting(inst, 'day', 0);
        applySceneVfx3D(inst.scene, [], 0);
        inst.scene.add(LINA.vrm.scene, MAMAN.vrm.scene);
        applyBodyMorphology(LINA, { heightScale: 0.84, bodyWidthScale: 0.86 });
        applyBodyMorphology(MAMAN, { heightScale: 1.08, bodyWidthScale: 1.24 });
        setRelaxedStandingPose(LINA, [-0.52, 0, 0.3], 0.15, 0.4);
        setRelaxedStandingPose(MAMAN, [0.52, 0, 0.3], -0.15, 0.4);
        fHappy.apply(LINA.vrm, 0.4);
        fHappy.apply(MAMAN.vrm, 0.4);
        applyCharacterFx(LINA, [], 0.4);
        applyCharacterFx(MAMAN, [], 0.4);
        LINA.vrm.update(1 / 30);
        MAMAN.vrm.update(1 / 30);
        LINA.vrm.springBoneManager?.reset();
        MAMAN.vrm.springBoneManager?.reset();
        camera.fov = 40; camera.aspect = RW / RH; camera.updateProjectionMatrix();
        camera.position.set(0.0, 1.25, 2.55);
        camera.lookAt(0, 0.96, 0.3);
        camera.updateMatrixWorld(true);
        composer.render(renderer, inst.scene, camera, 1.85, 0.12);
        ctx.drawImage(glCanvas, x, y, RW, RH);
      },
    },
  ];

  panels.forEach((p, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = pad + col * (RW + gap);
    const y = hh + row * (lh + RH + gap);
    ctx.font = 'bold 17px sans-serif';
    ctx.fillStyle = '#4CE09A';
    ctx.textAlign = 'left';
    ctx.fillText(p.label, x, y + 23);
    p.renderToCtx(x, y + lh);
    ctx.strokeStyle = '#22C55E';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(x, y + lh, RW, RH);
  });

  ctx.font = 'bold 30px sans-serif';
  ctx.fillStyle = '#FAF5EC';
  ctx.fillText(
    'PHASE 4 · PLAFONDS + CIEL EXTÉRIEUR + INDICES VISAGE/CORPS + VFX 3D + MORPHOLOGIE',
    pad,
    50
  );
  return sheet.toDataURL('image/png');
};

async function init() {
  const scResp = await fetch('/inspect/scenes_compiled.json');
  SCENES = await scResp.json();
  for (const [k, rd] of Object.entries(SCENES)) ROOMS[k] = buildRoomInstance(rd);

  [MAMAN, LINA] = await Promise.all([
    loadVrmActor('/characters/maman_natalie.vrm', 'maman', 'Maman', { outlineMode: 'native' }),
    loadVrmActor('/characters/lyceenne_uniforme.vrm', 'lina', 'Lina', { outlineMode: 'native' }),
  ]);
  window.__READY__ = true;
}

init().catch((err) => {
  window.__INIT_ERR__ = String(err?.stack || err);
  console.error(err);
});
