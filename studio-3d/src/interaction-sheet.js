import * as THREE from 'three';
import { createOutlineComposer, addContactShadow } from './stylize-25d.js';
import {
  loadVrmActor,
  setRelaxedStandingPose,
  applySeatedOnChair,
  applyTalkingGestures,
  applyHeadLookAt,
  applyIdleMicroMotion,
  resolveArmTorsoSelfCollision,
} from './vrm-actor.js';
import { loadVrmaGestureLibrary, applyUpperBodyVrmaGesture } from './vrma-gestures.js';
import { solveCalibratedInteraction, solveCalibratedHandover } from './interactions-helper.js';
import {
  createSlopSmartphoneProp,
  createSlopKeyboardProp,
  createSlopControllerProp,
} from '../vendor/kimodo-interaction.js';

const RW = 560, RH = 440;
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
const camera = new THREE.PerspectiveCamera(36, RW / RH, 0.05, 40);

let MAMAN = null;
let LINA = null;
let GESTURES = {};
let STAGE = null;
let PROPS = null;

function buildCalibrationStage() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xedf2f7);

  const hemi = new THREE.HemisphereLight(0xffffff, 0xd4ccc0, 1.05);
  const key = new THREE.DirectionalLight(0xfff8ee, 1.45);
  key.position.set(2.8, 4.8, 3.2);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -2.8;
  key.shadow.camera.right = 2.8;
  key.shadow.camera.top = 2.8;
  key.shadow.camera.bottom = -2.8;
  key.shadow.bias = -0.00015;
  key.shadow.normalBias = 0.012;

  const rim = new THREE.DirectionalLight(0xdfeaff, 0.48);
  rim.position.set(-2.6, 2.5, -2.5);
  const fill = new THREE.DirectionalLight(0xf6f8ff, 0.44);
  fill.position.set(-2.0, 2.2, 2.6);
  scene.add(hemi, key, rim, fill);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 10),
    new THREE.MeshStandardMaterial({ color: 0xcab292, roughness: 0.92 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const backWall = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 4),
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.94 })
  );
  backWall.position.set(0, 2, -2.2);
  backWall.receiveShadow = true;
  scene.add(backWall);

  // Clean calibration desk (top surface strictly at y = 0.75m)
  const desk = new THREE.Group();
  const deskTop = new THREE.Mesh(
    new THREE.BoxGeometry(1.30, 0.04, 0.72),
    new THREE.MeshStandardMaterial({ color: 0x9c734b, roughness: 0.85 })
  );
  deskTop.position.set(0, 0.73, 0);
  deskTop.castShadow = true;
  deskTop.receiveShadow = true;
  desk.add(deskTop);
  for (const [lx, lz] of [[-0.58, -0.30], [0.58, -0.30], [-0.58, 0.30], [0.58, 0.30]]) {
    const leg = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, 0.71, 0.05),
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.75 })
    );
    leg.position.set(lx, 0.355, lz);
    leg.castShadow = true;
    desk.add(leg);
  }
  desk.position.set(0, 0, 0.45);
  desk.visible = false;
  scene.add(desk);

  // Simple calibration chair (seat top at y = 0.45m)
  const chair = new THREE.Group();
  const seat = new THREE.Mesh(
    new THREE.BoxGeometry(0.46, 0.05, 0.44),
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.85 })
  );
  seat.position.set(0, 0.425, 0);
  seat.castShadow = true;
  seat.receiveShadow = true;
  chair.add(seat);
  const back = new THREE.Mesh(
    new THREE.BoxGeometry(0.44, 0.42, 0.05),
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.85 })
  );
  back.position.set(0, 0.66, -0.20);
  back.castShadow = true;
  chair.add(back);
  for (const [lx, lz] of [[-0.19, -0.18], [0.19, -0.18], [-0.19, 0.18], [0.19, 0.18]]) {
    const leg = new THREE.Mesh(
      new THREE.BoxGeometry(0.035, 0.40, 0.035),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 })
    );
    leg.position.set(lx, 0.20, lz);
    chair.add(leg);
  }
  chair.visible = false;
  scene.add(chair);

  const cShadow = addContactShadow(0.65, 0.65, 0.14);
  scene.add(cShadow);

  return { scene, desk, chair };
}

function buildMugProp() {
  const g = new THREE.Group();
  g.name = 'mug';
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.042, 0.038, 0.105, 18),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35 })
  );
  body.castShadow = true;
  g.add(body);
  const coffee = new THREE.Mesh(
    new THREE.CylinderGeometry(0.038, 0.038, 0.006, 16),
    new THREE.MeshStandardMaterial({ color: 0x452212, roughness: 0.2 })
  );
  coffee.position.y = 0.048;
  g.add(coffee);
  const handle = new THREE.Mesh(
    new THREE.TorusGeometry(0.026, 0.007, 8, 18, Math.PI),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35 })
  );
  handle.rotation.z = -Math.PI / 2;
  handle.position.set(0.040, 0.0, 0);
  g.add(handle);
  return g;
}

function buildSheetProp() {
  const g = new THREE.Group();
  g.name = 'sheet';
  const paper = new THREE.Mesh(
    new THREE.BoxGeometry(0.21, 0.003, 0.297),
    new THREE.MeshStandardMaterial({ color: 0xfffef7, roughness: 0.88 })
  );
  paper.castShadow = true;
  g.add(paper);
  const lineMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.9 });
  for (let i = 0; i < 4; i++) {
    const ln = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.001, 0.008), lineMat);
    ln.position.set(0, 0.002, -0.07 + i * 0.04);
    g.add(ln);
  }
  return g;
}

function buildDeskButtonProp() {
  const g = new THREE.Group();
  g.name = 'desk_button';
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(0.048, 0.054, 0.022, 18),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 })
  );
  base.position.y = 0.011;
  g.add(base);
  const cap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.036, 0.036, 0.018, 18),
    new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.35 })
  );
  cap.position.y = 0.028;
  g.add(cap);
  return g;
}

function resetAllForPanel() {
  const { scene, desk, chair } = STAGE;
  desk.visible = false;
  chair.visible = false;
  for (const a of [MAMAN, LINA]) {
    if (a.vrm.scene.parent === scene) scene.remove(a.vrm.scene);
    a.session.resetPose();
    a.vrm.scene.position.set(0, 0, 0);
    a.vrm.scene.rotation.set(0, 0, 0);
  }
  for (const p of Object.values(PROPS)) {
    if (p.parent === scene) scene.remove(p);
    p.visible = false;
  }
}

function getHeadWorld(actor) {
  const h = actor.vrm.humanoid.getNormalizedBoneNode('head');
  const v = new THREE.Vector3();
  if (h) h.getWorldPosition(v);
  else v.copy(actor.vrm.scene.position).add(new THREE.Vector3(0, 1.45, 0));
  return v;
}

const PANELS = [
  {
    id: '01',
    title: '01. SMARTPHONE · call_ear',
    cam: { pos: [0.58, 1.42, 0.84], target: [0.02, 1.30, 0.02], fov: 32 },
    run: () => {
      STAGE.scene.add(MAMAN.vrm.scene, PROPS.phone);
      PROPS.phone.visible = true;
      setRelaxedStandingPose(MAMAN, [0, 0, 0], 0, 0);
      return solveCalibratedInteraction(MAMAN, { action: 'call_ear', mesh: PROPS.phone });
    },
  },
  {
    id: '02',
    title: '02. SMARTPHONE · text_view',
    cam: { pos: [0.56, 1.42, 0.94], target: [0.0, 1.24, 0.14], fov: 34 },
    run: () => {
      STAGE.scene.add(MAMAN.vrm.scene, PROPS.phone);
      PROPS.phone.visible = true;
      setRelaxedStandingPose(MAMAN, [0, 0, 0], 0, 0);
      const res = solveCalibratedInteraction(MAMAN, { action: 'text_view', mesh: PROPS.phone });
      applyHeadLookAt(MAMAN, [PROPS.phone.position.x, PROPS.phone.position.y, PROPS.phone.position.z], 0.72);
      return res;
    },
  },
  {
    id: '03',
    title: '03. SMARTPHONE · film_camera',
    cam: { pos: [0.76, 1.42, 0.88], target: [0.04, 1.26, 0.18], fov: 34 },
    run: () => {
      STAGE.scene.add(MAMAN.vrm.scene, PROPS.phone);
      PROPS.phone.visible = true;
      setRelaxedStandingPose(MAMAN, [0, 0, 0], 0, 0);
      return solveCalibratedInteraction(MAMAN, { action: 'film_camera', mesh: PROPS.phone });
    },
  },
  {
    id: '04',
    title: '04. MUG · drink_handle',
    cam: { pos: [0.50, 1.42, 0.78], target: [0.02, 1.30, 0.08], fov: 30 },
    run: () => {
      STAGE.scene.add(MAMAN.vrm.scene, PROPS.mug);
      PROPS.mug.visible = true;
      setRelaxedStandingPose(MAMAN, [0, 0, 0], 0, 0);
      return solveCalibratedInteraction(MAMAN, { action: 'drink_handle', mesh: PROPS.mug });
    },
  },
  {
    id: '05',
    title: '05. MUG · carry_body',
    cam: { pos: [0.64, 1.34, 0.96], target: [-0.04, 1.12, 0.16], fov: 34 },
    run: () => {
      STAGE.scene.add(MAMAN.vrm.scene, PROPS.mug);
      PROPS.mug.visible = true;
      setRelaxedStandingPose(MAMAN, [0, 0, 0], 0, 0);
      return solveCalibratedInteraction(MAMAN, { action: 'carry_body', mesh: PROPS.mug });
    },
  },
  {
    id: '06',
    title: '06. FEUILLE · pick_thin_pinch',
    cam: { pos: [0.88, 1.42, 1.12], target: [0.0, 0.98, 0.30], fov: 36 },
    run: () => {
      STAGE.desk.visible = true;
      STAGE.desk.position.set(0, 0, 0.50);
      STAGE.scene.add(MAMAN.vrm.scene, PROPS.sheet);
      PROPS.sheet.visible = true;
      setRelaxedStandingPose(MAMAN, [0, 0, -0.02], 0, 0);
      const res = solveCalibratedInteraction(MAMAN, {
        action: 'pick_thin_pinch',
        mesh: PROPS.sheet,
        restPos: new THREE.Vector3(-0.14, 0.754, 0.28),
      });
      applyHeadLookAt(MAMAN, [PROPS.sheet.position.x, PROPS.sheet.position.y, PROPS.sheet.position.z], 0.65);
      return res;
    },
  },
  {
    id: '07',
    title: '07. ÉCHANGE 2 PERSOS · solveHandover',
    cam: { pos: [0.05, 1.46, 1.72], target: [0.0, 1.16, 0.0], fov: 38 },
    run: () => {
      STAGE.scene.add(MAMAN.vrm.scene, LINA.vrm.scene, PROPS.sheet);
      PROPS.sheet.visible = true;
      setRelaxedStandingPose(MAMAN, [-0.46, 0, 0], Math.PI / 2, 0);
      setRelaxedStandingPose(LINA, [0.46, 0, 0], -Math.PI / 2, 0);
      const res = solveCalibratedHandover(MAMAN, LINA, PROPS.sheet);
      applyHeadLookAt(MAMAN, [0.46, 1.40, 0], 0.7);
      applyHeadLookAt(LINA, [-0.46, 1.40, 0], 0.7);
      return res;
    },
  },
  {
    id: '08',
    title: '08. CLAVIER · type_discrete_keys',
    cam: { pos: [0.95, 1.42, 1.10], target: [0.0, 0.96, 0.28], fov: 36 },
    run: () => {
      STAGE.desk.visible = true;
      STAGE.desk.position.set(0, 0, 0.62);
      STAGE.chair.visible = true;
      STAGE.chair.position.set(0, 0, -0.10);
      STAGE.scene.add(MAMAN.vrm.scene, PROPS.keyboard);
      PROPS.keyboard.visible = true;
      applySeatedOnChair(MAMAN, [0, 0, -0.10], 0, 0, { seatHeight: 0.45, forwardOffset: 0.04 });
      const res = solveCalibratedInteraction(MAMAN, {
        action: 'type_discrete_keys',
        mesh: PROPS.keyboard,
        restPos: new THREE.Vector3(0.0, 0.76, 0.36),
      });
      applyHeadLookAt(MAMAN, [0.0, 0.95, 0.55], 0.55);
      return res;
    },
  },
  {
    id: '09',
    title: '09. MANETTE 2 MAINS · play_two_hands',
    cam: { pos: [0.56, 1.24, 0.96], target: [0.0, 1.02, 0.16], fov: 34 },
    run: () => {
      STAGE.scene.add(MAMAN.vrm.scene, PROPS.controller);
      PROPS.controller.visible = true;
      setRelaxedStandingPose(MAMAN, [0, 0, 0], 0, 0);
      const res = solveCalibratedInteraction(MAMAN, { action: 'play_two_hands', mesh: PROPS.controller });
      applyHeadLookAt(MAMAN, [PROPS.controller.position.x, PROPS.controller.position.y, PROPS.controller.position.z], 0.55);
      return res;
    },
  },
  {
    id: '10',
    title: '10. BOUTON · press_button',
    cam: { pos: [0.85, 1.38, 1.06], target: [-0.02, 0.96, 0.28], fov: 36 },
    run: () => {
      STAGE.desk.visible = true;
      STAGE.desk.position.set(0, 0, 0.50);
      STAGE.scene.add(MAMAN.vrm.scene, PROPS.button);
      PROPS.button.visible = true;
      setRelaxedStandingPose(MAMAN, [0, 0, -0.02], 0, 0);
      const res = solveCalibratedInteraction(MAMAN, {
        action: 'press_button',
        mesh: PROPS.button,
        restPos: new THREE.Vector3(-0.14, 0.752, 0.28),
      });
      applyHeadLookAt(MAMAN, [PROPS.button.position.x, PROPS.button.position.y, PROPS.button.position.z], 0.65);
      return res;
    },
  },
  {
    id: '11',
    title: '11. DUO CONVERSATION + MICRO-GESTES',
    cam: { pos: [0.0, 1.48, 1.65], target: [0.0, 1.24, 0.0], fov: 36 },
    run: () => {
      STAGE.scene.add(MAMAN.vrm.scene, LINA.vrm.scene);
      setRelaxedStandingPose(MAMAN, [-0.45, 0, 0], Math.PI / 2 - 0.22, 1.2);
      setRelaxedStandingPose(LINA, [0.45, 0, 0], -Math.PI / 2 + 0.22, 1.2);
      applyIdleMicroMotion(MAMAN, 1.2, { listening: true, seed: 1 });
      applyIdleMicroMotion(LINA, 1.2, { listening: false, seed: 2 });
      applyTalkingGestures(LINA, 1.4, 0.72);
      resolveArmTorsoSelfCollision(LINA);
      const hM = getHeadWorld(MAMAN);
      const hL = getHeadWorld(LINA);
      applyHeadLookAt(LINA, [hM.x, hM.y, hM.z], 0.78);
      applyHeadLookAt(MAMAN, [hL.x, hL.y, hL.z], 0.78);
      return { feasible: true, state: 'dialogue_duo' };
    },
  },
  {
    id: '12',
    title: '12. ASSIS + VRMA BRAS CROISÉS',
    cam: { pos: [0.78, 1.34, 1.10], target: [0.0, 0.96, 0.0], fov: 36 },
    run: () => {
      STAGE.chair.visible = true;
      STAGE.chair.position.set(0, 0, 0);
      STAGE.scene.add(LINA.vrm.scene);
      applySeatedOnChair(LINA, [0, 0, 0], 0, 0.8, { seatHeight: 0.45, forwardOffset: 0.04 });
      if (GESTURES.crossed_arms_annoyed) {
        applyUpperBodyVrmaGesture(LINA, 'crossed_arms_annoyed', GESTURES.crossed_arms_annoyed, 0.8, { loop: true, weight: 1.0 });
      }
      applyHeadLookAt(LINA, [0.78, 1.34, 1.10], 0.65);
      return { feasible: true, state: 'seated_vrma' };
    },
  },
];

window.renderInteractionCalibrationSheet = function () {
  const cols = 4, rows = 3;
  const pad = 24, gap = 18, hh = 80, lh = 34;
  const sheet = document.createElement('canvas');
  sheet.width = pad * 2 + cols * RW + (cols - 1) * gap;
  sheet.height = hh + rows * (lh + RH + gap) + pad;
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#0D0F14';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  const report = [];
  PANELS.forEach((p, idx) => {
    resetAllForPanel();
    let res = { feasible: false, state: 'error', error: null };
    try {
      res = p.run() || { feasible: true, state: 'ok' };
    } catch (err) {
      res = { feasible: false, state: 'exception', error: String(err?.message || err) };
    }

    MAMAN.vrm.update(1 / 30);
    LINA.vrm.update(1 / 30);
    MAMAN.vrm.springBoneManager?.reset();
    LINA.vrm.springBoneManager?.reset();
    MAMAN.vrm.scene.updateMatrixWorld(true);
    LINA.vrm.scene.updateMatrixWorld(true);

    camera.fov = p.cam.fov;
    camera.aspect = RW / RH;
    camera.updateProjectionMatrix();
    camera.position.set(...p.cam.pos);
    camera.lookAt(...p.cam.target);
    camera.updateMatrixWorld(true);

    composer.render(renderer, STAGE.scene, camera, 1.85, 0.12);

    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = pad + col * (RW + gap);
    const y = hh + row * (lh + RH + gap);

    ctx.font = 'bold 16px sans-serif';
    ctx.fillStyle = res.feasible ? '#4CE09A' : '#F87171';
    ctx.textAlign = 'left';
    ctx.fillText(p.title, x, y + 23);

    ctx.drawImage(glCanvas, x, y + lh, RW, RH);
    ctx.strokeStyle = res.feasible ? '#22C55E' : '#EF4444';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(x, y + lh, RW, RH);

    const badge = res.error ? `ERR: ${res.error.slice(0, 28)}` : `feasible=${!!res.feasible} · ${res.state || 'ok'}`;
    ctx.fillStyle = res.feasible ? 'rgba(22, 101, 52, 0.90)' : 'rgba(153, 27, 27, 0.90)';
    ctx.fillRect(x + 8, y + lh + 8, 250, 26);
    ctx.font = 'bold 13px monospace';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(badge, x + 16, y + lh + 26);

    report.push({ id: p.id, title: p.title, feasible: !!res.feasible, state: res.state, error: res.error || null });
  });

  window.__QA_SUMMARY__ = { report };
  ctx.font = 'bold 30px sans-serif';
  ctx.fillStyle = '#FAF5EC';
  const okCount = report.filter((r) => r.feasible).length;
  ctx.fillText(
    `PLANCHE DE CALIBRATION INTERACTIONS VRM (KIMODO + VRMA) · ${okCount}/${report.length} SOLVÉS`,
    pad,
    50
  );
  return sheet.toDataURL('image/png');
};

async function init() {
  STAGE = buildCalibrationStage();
  PROPS = {
    phone: createSlopSmartphoneProp(),
    mug: buildMugProp(),
    sheet: buildSheetProp(),
    keyboard: createSlopKeyboardProp(),
    controller: createSlopControllerProp(),
    button: buildDeskButtonProp(),
  };

  [MAMAN, LINA, GESTURES] = await Promise.all([
    loadVrmActor('/characters/maman_natalie.vrm', 'maman', 'Maman', { outlineMode: 'native' }),
    loadVrmActor('/characters/lyceenne_uniforme.vrm', 'lina', 'Lina', { outlineMode: 'native' }),
    loadVrmaGestureLibrary(['crossed_arms_annoyed', 'shock_recoil']),
  ]);

  window.__READY__ = true;
}

init().catch((err) => {
  window.__INIT_ERR__ = String(err?.stack || err);
  console.error(err);
});
