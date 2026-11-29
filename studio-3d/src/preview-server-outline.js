import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { stylizePolyfork25D, buildRoomShell, createOutlineComposer, addContactShadow } from './stylize-25d.js';
import { FACTORIES } from './factories.js';

const RW = 720, RH = 1280;
const glCanvas = document.createElement('canvas');
glCanvas.width = RW;
glCanvas.height = RH;

const renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true, preserveDrawingBuffer: true });
renderer.setSize(RW, RH, false);
renderer.setPixelRatio(1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const composer = createOutlineComposer(RW, RH);
const camera = new THREE.PerspectiveCamera(38, RW / RH, 0.06, 60);

let SCENE = null;
let VRM_CHAR = null;
const SAVED_OUTLINES = [];

function buildClassroomScene(roomData) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xdff0fa);

  const hemi = new THREE.HemisphereLight(0xffffff, 0xb8b0a4, 1.05);
  const key = new THREE.DirectionalLight(0xfff6ea, 1.95);
  key.position.set(3.4, 5.6, 3.2);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -3.6;
  key.shadow.camera.right = 3.6;
  key.shadow.camera.top = 3.6;
  key.shadow.camera.bottom = -3.6;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 18.0;
  key.shadow.bias = -0.00015;
  key.shadow.normalBias = 0.012;
  key.shadow.radius = 2.6;
  const rim = new THREE.DirectionalLight(0xdfe8ff, 0.65);
  rim.position.set(-3.0, 2.8, -3.0);
  scene.add(hemi, key, rim);

  const shell = buildRoomShell(roomData.size[0], roomData.size[1], 2.85, roomData.shell);
  scene.add(shell);

  for (const it of roomData.items) {
    if (it.dynamic) continue;
    const fn = FACTORIES[it.asset];
    if (!fn) continue;
    const obj = fn(it.params || {});
    stylizePolyfork25D(obj, 'medium');
    obj.position.set(it.x, it.y, it.z);
    obj.rotation.set(0, it.rotY, 0);
    scene.add(obj);
    if (!it.isFloorFlat && !it.isWallFixture && !it.onSurfaceOf) {
      const cShadow = addContactShadow(it.fp.fx, it.fp.fz, 0.18);
      cShadow.position.set(it.centerX, 0.002, it.centerZ);
      scene.add(cShadow);
    }
  }
  return scene;
}

function setCharacterOutlineMode(mode) {
  if (mode === 'native') {
    VRM_CHAR.scene.userData.__excludePostOutline = true;
    for (const { mat, origMode, origFactor } of SAVED_OUTLINES) {
      mat.outlineWidthMode = origMode;
      mat.outlineWidthFactor = origFactor;
      mat.needsUpdate = true;
    }
  } else {
    VRM_CHAR.scene.userData.__excludePostOutline = false;
    for (const { mat } of SAVED_OUTLINES) {
      mat.outlineWidthMode = 'none';
      mat.needsUpdate = true;
    }
  }
}

window.renderOutlineComparison = function () {
  const pad = 28, gap = 24, hh = 104, lh = 46;
  const cw = 640, ch = 1138;
  const sheet = document.createElement('canvas');
  sheet.width = pad * 2 + 3 * cw + 2 * gap;
  sheet.height = hh + lh + ch + pad;
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#0D0F14';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  ctx.font = 'bold 34px sans-serif';
  ctx.fillStyle = '#FAF5EC';
  ctx.fillText('TEST SERVEUR :8787 · OUTLINE NATIF VRM vs OUTLINE 2.5D MEDIUM (1.85px)', pad, 60);

  const head = VRM_CHAR.humanoid.getNormalizedBoneNode('head');
  const headPos = new THREE.Vector3();
  head.getWorldPosition(headPos);

  // Col 1: Native server outline ONLY on VRM (room stays 2.5D Medium)
  setCharacterOutlineMode('native');
  camera.fov = 38;
  camera.updateProjectionMatrix();
  camera.position.set(0.32, 1.38, 1.85);
  camera.lookAt(-0.18, 1.08, -0.05);
  composer.render(renderer, SCENE, camera, 1.85, 0.12);

  let x = pad;
  ctx.font = 'bold 21px sans-serif';
  ctx.fillStyle = '#4CE09A';
  ctx.fillText('1. OUTLINE NATIF SERVEUR SEUL (Décor 2.5D)', x, hh + 30);
  ctx.drawImage(glCanvas, x, hh + lh, cw, ch);
  ctx.strokeStyle = '#4CE09A';
  ctx.lineWidth = 3;
  ctx.strokeRect(x, hh + lh, cw, ch);

  // Col 2: Post-process 2.5D Medium ONLY on VRM (native outline disabled)
  setCharacterOutlineMode('post');
  composer.render(renderer, SCENE, camera, 1.85, 0.12);

  x = pad + cw + gap;
  ctx.font = 'bold 21px sans-serif';
  ctx.fillStyle = '#4CE0D2';
  ctx.fillText('2. OUTLINE 2.5D MEDIUM POST-PROCESS SEUL', x, hh + 30);
  ctx.drawImage(glCanvas, x, hh + lh, cw, ch);
  ctx.strokeStyle = '#4CE0D2';
  ctx.lineWidth = 3;
  ctx.strokeRect(x, hh + lh, cw, ch);

  // Col 3: Split close-up portraits (Top = Native, Bottom = Post-process 2.5D Medium)
  x = pad + 2 * (cw + gap);
  ctx.font = 'bold 21px sans-serif';
  ctx.fillStyle = '#FBBF24';
  ctx.fillText('3. ZOOM PORTRAIT (Haut: Natif · Bas: 2.5D Medium)', x, hh + 30);

  const halfH = Math.floor((ch - 14) / 2);
  camera.fov = 26;
  camera.updateProjectionMatrix();
  camera.position.set(headPos.x + 0.16, headPos.y + 0.02, headPos.z + 0.85);
  camera.lookAt(headPos.x, headPos.y - 0.02, headPos.z);

  // Top half: Native
  setCharacterOutlineMode('native');
  composer.render(renderer, SCENE, camera, 1.85, 0.12);
  ctx.drawImage(glCanvas, 0, Math.floor(RH * 0.22), RW, Math.floor(RH * 0.50), x, hh + lh, cw, halfH);
  ctx.fillStyle = 'rgba(22, 101, 52, 0.88)';
  ctx.fillRect(x + 10, hh + lh + 10, 210, 30);
  ctx.font = 'bold 15px sans-serif';
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText('NATIF SERVEUR (:8787)', x + 20, hh + lh + 30);

  // Bottom half: Post-process
  setCharacterOutlineMode('post');
  composer.render(renderer, SCENE, camera, 1.85, 0.12);
  ctx.drawImage(glCanvas, 0, Math.floor(RH * 0.22), RW, Math.floor(RH * 0.50), x, hh + lh + halfH + 14, cw, halfH);
  ctx.fillStyle = 'rgba(14, 116, 144, 0.88)';
  ctx.fillRect(x + 10, hh + lh + halfH + 24, 240, 30);
  ctx.font = 'bold 15px sans-serif';
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText('2.5D MEDIUM POST-PROCESS', x + 20, hh + lh + halfH + 44);

  ctx.strokeStyle = '#FBBF24';
  ctx.lineWidth = 3;
  ctx.strokeRect(x, hh + lh, cw, ch);

  return sheet.toDataURL('image/png');
};

async function init() {
  const resp = await fetch('/polyfork/scenes_compiled.json');
  const data = await resp.json();
  SCENE = buildClassroomScene(data.classroom);

  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const gltf = await loader.loadAsync('/characters/serveur_test_etudiante.vrm');
  VRM_CHAR = gltf.userData.vrm;
  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  VRMUtils.combineSkeletons(gltf.scene);
  if (VRM_CHAR.meta?.metaVersion === '0') VRMUtils.rotateVRM0(VRM_CHAR);

  VRM_CHAR.scene.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    o.frustumCulled = false;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (m && 'outlineWidthMode' in m) {
        SAVED_OUTLINES.push({
          mat: m,
          origMode: m.outlineWidthMode,
          origFactor: m.outlineWidthFactor,
        });
      }
    }
  });

  // Natural relaxed standing pose in the classroom aisle
  const h = VRM_CHAR.humanoid;
  const lUA = h.getNormalizedBoneNode('leftUpperArm');
  const rUA = h.getNormalizedBoneNode('rightUpperArm');
  const lLA = h.getNormalizedBoneNode('leftLowerArm');
  const rLA = h.getNormalizedBoneNode('rightLowerArm');
  if (lUA) lUA.rotation.set(0.06, 0.04, -1.24);
  if (rUA) rUA.rotation.set(0.06, -0.04, 1.24);
  if (lLA) lLA.rotation.set(0, -0.18, -0.08);
  if (rLA) rLA.rotation.set(0, 0.18, 0.08);
  if (VRM_CHAR.expressionManager) {
    VRM_CHAR.expressionManager.setValue('happy', 0.35);
  }

  VRM_CHAR.scene.position.set(-0.12, 0, -0.10);
  VRM_CHAR.scene.rotation.set(0, 0.22, 0);
  VRM_CHAR.update(0.016);
  VRM_CHAR.springBoneManager?.reset();
  VRM_CHAR.scene.updateMatrixWorld(true);
  SCENE.add(VRM_CHAR.scene);

  window.__CHAR_META__ = {
    nativeOutlineMaterials: SAVED_OUTLINES.length,
    sampleOutline: SAVED_OUTLINES.slice(0, 4).map((s) => ({ mode: s.origMode, factor: s.origFactor })),
  };
  window.__READY__ = true;
}

init().catch((err) => {
  window.__INIT_ERR__ = String(err?.stack || err);
  console.error(err);
});
