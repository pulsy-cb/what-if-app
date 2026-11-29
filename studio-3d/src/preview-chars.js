import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { createOutlineComposer } from './stylize-25d.js';

const FILES = [
  'lyceenne_uniforme.vrm',
  'fille_couettes_gilet.vrm',
  'garcon_tshirt_blanc.vrm',
];

const RW = 640, RH = 960;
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
const camera = new THREE.PerspectiveCamera(34, RW / RH, 0.05, 30);

const LOADED = [];

async function loadAll() {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));

  for (const fname of FILES) {
    const url = `/characters/${encodeURIComponent(fname)}`;
    const gltf = await loader.loadAsync(url);
    const vrm = gltf.userData.vrm;
    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    VRMUtils.combineSkeletons(gltf.scene);
    if (vrm.meta?.metaVersion === '0') VRMUtils.rotateVRM0(vrm);

    vrm.scene.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = false;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m && 'outlineWidthMode' in m) {
          m.outlineWidthMode = 'none';
          m.needsUpdate = true;
        }
      }
    });

    // Natural relaxed arms down from T-pose
    const lArm = vrm.humanoid.getNormalizedBoneNode('leftUpperArm');
    const rArm = vrm.humanoid.getNormalizedBoneNode('rightUpperArm');
    if (lArm) lArm.rotation.z = -1.18;
    if (rArm) rArm.rotation.z = 1.18;
    if (vrm.expressionManager) {
      vrm.expressionManager.setValue('happy', 0.25);
    }
    vrm.update(0.016);
    vrm.scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(vrm.scene);
    const heightM = +(box.max.y - box.min.y).toFixed(3);
    const exprs = vrm.expressionManager ? vrm.expressionManager.expressions.map((e) => e.expressionName) : [];
    LOADED.push({ fname, vrm, heightM, exprs });
  }

  window.__CHAR_META__ = LOADED.map(({ fname, heightM, exprs }) => ({ fname, heightM, exprs }));
  window.__READY__ = true;
}

window.renderCharactersCatalog = function () {
  const pad = 28, gap = 24, hh = 96, lh = 46;
  const sheet = document.createElement('canvas');
  sheet.width = pad * 2 + 3 * RW + 2 * gap;
  sheet.height = hh + lh + RH + pad;
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#0D0F14';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  ctx.font = 'bold 34px sans-serif';
  ctx.fillStyle = '#FAF5EC';
  ctx.fillText('CATALOGUE PERSONNAGES VRM (data/characters/) — 2.5D MEDIUM (1.85px)', pad, 58);

  LOADED.forEach((item, idx) => {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xeae3d9);

    const hemi = new THREE.HemisphereLight(0xffffff, 0xb8b0a4, 1.05);
    const key = new THREE.DirectionalLight(0xfff6ea, 1.85);
    key.position.set(2.2, 3.8, 3.0);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    const rim = new THREE.DirectionalLight(0xdfe8ff, 0.65);
    rim.position.set(-2.5, 2.2, -2.5);
    scene.add(hemi, key, rim);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(6, 6),
      new THREE.MeshStandardMaterial({ color: 0xcab292, roughness: 0.92 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    item.vrm.scene.position.set(0, 0, 0);
    item.vrm.scene.rotation.set(0, 0.18, 0);
    scene.add(item.vrm.scene);

    camera.position.set(0.0, item.heightM * 0.56, 2.65);
    camera.lookAt(0, item.heightM * 0.52, 0);
    composer.render(renderer, scene, camera, 1.85, 0.08);

    const x = pad + idx * (RW + gap);
    ctx.font = 'bold 22px sans-serif';
    ctx.fillStyle = '#4CE0D2';
    ctx.fillText(`${idx + 1}. ${item.fname}  (${item.heightM}m)`, x, hh + 30);
    ctx.drawImage(glCanvas, x, hh + lh, RW, RH);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    ctx.strokeRect(x, hh + lh, RW, RH);

    scene.remove(item.vrm.scene);
  });

  return sheet.toDataURL('image/png');
};

loadAll().catch((err) => {
  window.__INIT_ERR__ = String(err?.stack || err);
  console.error(err);
});
