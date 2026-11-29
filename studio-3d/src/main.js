import * as THREE from 'three';
import { stylizePolyfork25D, buildRoomShell, createOutlineComposer, addContactShadow } from './stylize-25d.js';
import { FACTORIES } from './factories.js';
import {
  loadVrmActor,
  applySeatedOnChair,
  applyWalkingStep,
  applyTalkingGestures,
  applyHeadLookAt,
} from './vrm-actor.js';
import { createFacialTrack } from './facial-driver.js';
import {
  analyzeShot,
  createSlopSmartphoneProp,
  SLOP_SMARTPHONE_PROFILE,
  STANDARD_TIMING_WINDOW,
  offsetTimingWindow,
  enforceAnatomicalPostureNaturalness,
} from '../vendor/kimodo-interaction.js';

const MW = 1080, MH = 1920;
const RW = 720, RH = 1280;

const outCanvas = document.getElementById('out');
const octx = outCanvas.getContext('2d');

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
const camera = new THREE.PerspectiveCamera(40, RW / RH, 0.08, 60);

let SCENES_DATA = null;
const ROOMS = {};
let CHAR_A = null; // lyceenne_uniforme.vrm
let CHAR_B = null; // garcon_tshirt_blanc.vrm
let HAND_PHONE = null;
let FACIAL_A = null;
let FACIAL_B = null;

function captureRigRestTransforms(root) {
  root.traverse((o) => {
    if (o.name) {
      o.userData.basePos = o.position.clone();
      o.userData.baseRot = o.rotation.clone();
    }
  });
}

function setRigPartAdditive(obj, partName, axis, deltaOrValue, { isSlide = false, absoluteRot = false } = {}) {
  if (!obj) return;
  const part = obj.getObjectByName(partName);
  if (!part) return;
  const bp = part.userData.basePos || part.position;
  const br = part.userData.baseRot || part.rotation;
  if (isSlide) part.position[axis] = bp[axis] + deltaOrValue;
  else if (absoluteRot) part.rotation[axis] = deltaOrValue;
  else part.rotation[axis] = br[axis] + deltaOrValue;
}

function buildRoom(roomData) {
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

  const refs = {};
  const occluders = [shell];
  for (const it of roomData.items) {
    const fn = FACTORIES[it.asset];
    if (!fn) continue;
    const obj = fn(it.params || {});
    captureRigRestTransforms(obj);
    stylizePolyfork25D(obj, 'medium');
    obj.position.set(it.x, it.y, it.z);
    obj.rotation.set(0, it.rotY, 0);
    if (it.asset === 'area-rug-5c56e2') obj.scale.y = 0.12;
    scene.add(obj);
    refs[it.id] = obj;
    if (!it.isFloorFlat && !it.dynamic) occluders.push(obj);

    if (!it.isFloorFlat && !it.isWallFixture && !it.onSurfaceOf && !it.dynamic) {
      const cShadow = addContactShadow(it.fp.fx, it.fp.fz, 0.18);
      cShadow.position.set(it.centerX, 0.002, it.centerZ);
      scene.add(cShadow);
    }
  }

  let nightLights = [];
  let lampGlowMeshes = [];
  if (roomData.name === 'bedroom') {
    const p1 = new THREE.PointLight(0xffcf96, 0, 3.8, 1.6);
    const lamp = refs.table_lamp;
    if (lamp) {
      p1.position.set(lamp.position.x, lamp.position.y + 0.36, lamp.position.z + 0.16);
      lamp.traverse((o) => {
        if (o.isMesh && o.geometry) {
          const b = new THREE.Box3().setFromObject(o);
          if (b.min.y > 0.22) lampGlowMeshes.push(o);
        }
      });
    }
    const p2 = new THREE.PointLight(0xffd6a4, 0, 4.4, 1.5);
    const fl = refs.floor_lamp;
    if (fl) p2.position.set(fl.position.x - 0.32, fl.position.y + 1.48, fl.position.z - 0.14);
    const p3 = new THREE.PointLight(0x88dcff, 0, 2.2, 1.8);
    const lap = refs.laptop;
    if (lap) p3.position.set(lap.position.x + 0.14, lap.position.y + 0.18, lap.position.z);
    scene.add(p1, p2, p3);
    nightLights = [p1, p2, p3];
  }

  const byId = Object.fromEntries(roomData.items.map((it) => [it.id, it]));
  return { scene, hemi, key, rim, shell, refs, byId, occluders, nightLights, lampGlowMeshes, data: roomData };
}

function applyRoomLighting(inst, lightingMode = 'day', nightMix = 0) {
  const glass = inst.shell.getObjectByName('windowGlass');
  if (lightingMode === 'day') {
    inst.scene.background.setHex(0xdff0fa);
    inst.hemi.color.setHex(0xffffff);
    inst.hemi.groundColor.setHex(0xb8b0a4);
    inst.hemi.intensity = 1.05;
    inst.key.color.setHex(0xfff6ea);
    inst.key.intensity = 1.95;
    inst.rim.color.setHex(0xdfe8ff);
    inst.rim.intensity = 0.65;
    if (glass) glass.material.color.setHex(0xbfe6ff);
    inst.nightLights.forEach((l) => (l.intensity = 0));
    inst.lampGlowMeshes.forEach((m) => {
      if (m.material && !Array.isArray(m.material)) {
        m.material.emissive.setHex(0x000000);
        m.material.emissiveIntensity = 0;
      }
    });
  } else if (lightingMode === 'afternoon') {
    inst.scene.background.setHex(0xf4eadc);
    inst.hemi.color.setHex(0xfff9f0);
    inst.hemi.groundColor.setHex(0xb8ada0);
    inst.hemi.intensity = 1.02;
    inst.key.color.setHex(0xffeed6);
    inst.key.intensity = 1.88;
    inst.rim.color.setHex(0xdce6ff);
    inst.rim.intensity = 0.65;
    if (glass) glass.material.color.setHex(0xffe7c4);
    inst.nightLights.forEach((l) => (l.intensity = 0));
    inst.lampGlowMeshes.forEach((m) => {
      if (m.material && !Array.isArray(m.material)) {
        m.material.emissive.setHex(0x000000);
        m.material.emissiveIntensity = 0;
      }
    });
  } else {
    const cBg = new THREE.Color(0xf4eadc).lerp(new THREE.Color(0x0d152b), nightMix);
    const cHemi = new THREE.Color(0xfff9f0).lerp(new THREE.Color(0x6478b0), nightMix);
    const cHemiG = new THREE.Color(0xb8ada0).lerp(new THREE.Color(0x252b3d), nightMix);
    const cKey = new THREE.Color(0xffeed6).lerp(new THREE.Color(0x9db6ea), nightMix);
    inst.scene.background.copy(cBg);
    inst.hemi.color.copy(cHemi);
    inst.hemi.groundColor.copy(cHemiG);
    inst.hemi.intensity = 1.02 - 0.30 * nightMix;
    inst.key.color.copy(cKey);
    inst.key.intensity = 1.88 - 1.36 * nightMix;
    inst.rim.intensity = 0.65 - 0.30 * nightMix;
    if (glass) glass.material.color.copy(new THREE.Color(0xffe7c4).lerp(new THREE.Color(0x162447), nightMix));
    if (inst.nightLights.length >= 3) {
      inst.nightLights[0].intensity = nightMix * 0.90;
      inst.nightLights[1].intensity = nightMix * 1.10;
      inst.nightLights[2].intensity = nightMix * 0.65;
    }
    inst.lampGlowMeshes.forEach((m) => {
      if (m.material && !Array.isArray(m.material)) {
        m.material.emissive.setHex(0xffd296);
        m.material.emissiveIntensity = 0.28 * nightMix;
      }
    });
  }
}

function attachActorsToScene(scene, actors) {
  for (const r of Object.values(ROOMS)) {
    if (CHAR_A.vrm.scene.parent === r.scene) r.scene.remove(CHAR_A.vrm.scene);
    if (CHAR_B.vrm.scene.parent === r.scene) r.scene.remove(CHAR_B.vrm.scene);
    if (HAND_PHONE.parent === r.scene) r.scene.remove(HAND_PHONE);
  }
  for (const a of actors) scene.add(a.vrm.scene);
}

function getHeadWorld(actor) {
  const h = actor.vrm.humanoid.getNormalizedBoneNode('head');
  const v = new THREE.Vector3();
  if (h) h.getWorldPosition(v);
  else v.copy(actor.vrm.scene.position).add(new THREE.Vector3(0, actor.heightM * 0.88, 0));
  return v;
}

function getForwardWorld(actor) {
  const q = actor.vrm.scene.getWorldQuaternion(new THREE.Quaternion());
  return new THREE.Vector3(0, 0, 1).applyQuaternion(q).normalize();
}

function buildQaSubjectForActor(actor, primary = true) {
  actor.vrm.scene.updateMatrixWorld(true);
  const head = getHeadWorld(actor);
  const feet = actor.vrm.scene.position.clone();
  const torso = feet.clone().lerp(head, 0.58);
  return {
    id: actor.id,
    kind: 'character',
    points: { head, torso, feet },
    forward: getForwardWorld(actor),
    root: actor.vrm.scene,
    primary,
  };
}

// 10 Fast-Paced Storytime Cuts (540 frames @ 30fps = 18.0s)
const CUTS = [
  { id: 'C01', scene: 'classroom', start: 0, end: 54, label: '1. Entrée classe + Marche NavMesh', subject: 'charA',
    from: { pos: [1.85, 1.85, 2.05], target: [-1.15, 1.05, -0.55], fov: 42 },
    to:   { pos: [1.45, 1.72, 1.65], target: [-0.95, 1.02, -0.25], fov: 40 } },
  { id: 'C02', scene: 'classroom', start: 55, end: 109, label: '2. Assise + Cahiers Rapier3D', subject: 'charA',
    from: { pos: [0.35, 1.48, -1.65], target: [-0.85, 1.02, 0.25], fov: 38 },
    to:   { pos: [0.15, 1.42, -1.45], target: [-0.85, 1.00, 0.28], fov: 36 } },
  { id: 'C03', scene: 'classroom', start: 110, end: 159, label: '3. Gros plan Colère + Lip-Sync (Garçon)', subject: 'charB',
    from: { pos: [0.55, 1.28, -0.68], target: [0.95, 1.18, 0.34], fov: 30 },
    to:   { pos: [0.60, 1.26, -0.52], target: [0.95, 1.19, 0.34], fov: 28 } },
  { id: 'C04', scene: 'classroom', start: 160, end: 214, label: '4. Contre-champ Choc (Lycéenne)', subject: 'charA',
    from: { pos: [-0.45, 1.24, -0.62], target: [-0.85, 1.12, 0.34], fov: 30 },
    to:   { pos: [-0.52, 1.22, -0.48], target: [-0.85, 1.13, 0.34], fov: 28 } },
  { id: 'C05', scene: 'classroom', start: 215, end: 269, label: '5. Plan duo tension + Sac au sol', subject: 'charB',
    from: { pos: [-2.05, 1.52, -1.45], target: [0.25, 1.02, 0.32], fov: 46 },
    to:   { pos: [-1.88, 1.46, -1.28], target: [0.25, 1.04, 0.32], fov: 44 } },

  { id: 'C06', scene: 'bedroom', start: 270, end: 329, label: '6. Chambre bureau + Laptop', subject: 'charA',
    from: { pos: [0.75, 1.56, -0.45], target: [-0.95, 1.04, 0.95], fov: 40 },
    to:   { pos: [0.55, 1.48, -0.25], target: [-0.95, 1.04, 0.95], fov: 38 } },
  { id: 'C07', scene: 'bedroom', start: 330, end: 394, label: '7. Appel Smartphone (Kimodo IK 15 phalanges)', subject: 'charA',
    from: { pos: [0.55, 1.32, 0.45], target: [-0.52, 1.12, 0.92], fov: 34 },
    to:   { pos: [0.42, 1.28, 0.55], target: [-0.52, 1.14, 0.92], fov: 31 } },
  { id: 'C08', scene: 'bedroom', start: 395, end: 444, label: '8. Gros plan Choc écran téléphone', subject: 'charA',
    from: { pos: [0.22, 1.24, 0.72], target: [-0.52, 1.15, 0.92], fov: 28 },
    to:   { pos: [0.12, 1.22, 0.78], target: [-0.52, 1.16, 0.92], fov: 26 } },
  { id: 'C09', scene: 'bedroom', start: 445, end: 489, label: '9. Insert Sac + Phone sur Couette (Rapier3D)', subject: 'bed_backpack',
    from: { pos: [0.15, 1.28, 0.92], target: [1.35, 0.65, -0.42], fov: 36 },
    to:   { pos: [0.32, 1.14, 0.68], target: [1.38, 0.62, -0.42], fov: 33 } },
  { id: 'C10', scene: 'bedroom', start: 490, end: 539, label: '10. Transition Nuit Douce + Regard caméra', subject: 'charA',
    from: { pos: [-0.95, 1.48, 1.25], target: [0.55, 0.98, -0.22], fov: 38 },
    to:   { pos: [-0.80, 1.42, 1.05], target: [0.55, 1.00, -0.22], fov: 36 } },
];

let LAST_CUT_ID = null;
function resetSpringBonesIfCutChanged(f) {
  const cut = CUTS.find((c) => f >= c.start && f <= c.end);
  const cid = cut ? cut.id : null;
  if (cid !== LAST_CUT_ID) {
    LAST_CUT_ID = cid;
    CHAR_A?.vrm?.springBoneManager?.reset();
    CHAR_B?.vrm?.springBoneManager?.reset();
  }
}

function evaluateSceneAtFrame(f) {
  const isClass = f < 270;
  const inst = isClass ? ROOMS.classroom : ROOMS.bedroom;
  const lf = isClass ? f : f - 270;
  const tSec = f / 30;

  // Apply Rapier3D physics frames
  const pf = inst.data.physicsFrames[Math.min(lf, inst.data.physicsFrames.length - 1)];
  for (const [id, tr] of Object.entries(pf)) {
    const obj = inst.refs[id];
    if (!obj) continue;
    obj.visible = tr.v !== 0;
    obj.position.set(tr.p[0], tr.p[1], tr.p[2]);
    obj.quaternion.set(tr.q[0], tr.q[1], tr.q[2], tr.q[3]);
  }

  if (isClass) {
    applyRoomLighting(inst, 'day', 0);
    attachActorsToScene(inst.scene, [CHAR_A, CHAR_B]);

    // Rigs: door opens at entry, lockers & drawer
    const doorAng = lf < 8 ? 0 : Math.min(82, ((lf - 8) / 30) * 82);
    setRigPartAdditive(inst.refs.door, 'door-leaf', 'y', THREE.MathUtils.degToRad(doorAng));
    const lockAng = lf < 140 ? 0 : Math.min(75, ((lf - 140) / 35) * 75);
    setRigPartAdditive(inst.refs.lockers, 'door', 'y', THREE.MathUtils.degToRad(lockAng));

    const chairFL = inst.byId.chair_fl;
    const chairFR = inst.byId.chair_fr;

    // CharB sits at desk_fr facing board (North = Math.PI), looks toward CharA
    applySeatedOnChair(CHAR_B, [chairFR.centerX, 0, chairFR.centerZ], Math.PI, tSec, { seatHeight: 0.42, forwardOffset: 0.05 });

    // CharA walks from door along NavMesh during Cut 1 (lf 0..54), then sits on chair_fl (lf >= 55)
    if (lf < 55) {
      const u = lf / 54;
      const startX = -1.95, startZ = -1.55;
      const endX = chairFL.centerX, endZ = chairFL.centerZ + 0.15;
      const wx = startX + (endX - startX) * u;
      const wz = startZ + (endZ - startZ) * u;
      const yaw = Math.atan2(endX - startX, endZ - startZ);
      applyWalkingStep(CHAR_A, [wx, 0, wz], yaw, u * Math.PI * 4.5, 0.78);
    } else {
      applySeatedOnChair(CHAR_A, [chairFL.centerX, 0, chairFL.centerZ], Math.PI, tSec, { seatHeight: 0.42, forwardOffset: 0.05 });
    }

    // Facial acting, lip-sync & talking gestures
    const resA = FACIAL_A.apply(CHAR_A.vrm, tSec);
    const resB = FACIAL_B.apply(CHAR_B.vrm, tSec);

    if (lf >= 55) {
      applyTalkingGestures(CHAR_A, tSec, resA.speakingEnergy * 0.7);
      // Shock recoil on Cut 4
      if (lf >= 160 && lf < 215) {
        const chest = CHAR_A.vrm.humanoid.getNormalizedBoneNode('chest');
        if (chest) chest.rotation.x -= 0.12;
      }
    }
    applyTalkingGestures(CHAR_B, tSec, resB.speakingEnergy * 0.85);

    // Eye/Head LookAt between characters
    const headA = getHeadWorld(CHAR_A);
    const headB = getHeadWorld(CHAR_B);
    applyHeadLookAt(CHAR_A, [headB.x, headB.y, headB.z], lf < 55 ? 0.35 : 0.72);
    applyHeadLookAt(CHAR_B, [headA.x, headA.y, headA.z], 0.80);

    CHAR_A.vrm.update(1 / 30);
    CHAR_B.vrm.update(1 / 30);
    resetSpringBonesIfCutChanged(f);
    CHAR_A.vrm.scene.updateMatrixWorld(true);
    CHAR_B.vrm.scene.updateMatrixWorld(true);
    return { inst, actors: [CHAR_A, CHAR_B] };
  } else {
    // Bedroom (f = 270..539, lf = 0..269)
    const nightMix = lf < 220 ? 0 : Math.min(1, (lf - 220) / 38);
    applyRoomLighting(inst, lf < 220 ? 'afternoon' : 'night', nightMix);
    attachActorsToScene(inst.scene, [CHAR_A]);

    // Laptop lid opens smoothly
    const lidRest = -1.8675;
    const tOpen = lf < 12 ? 0 : Math.min(1, (lf - 12) / 32);
    const smoothOpen = tOpen * tOpen * (3 - 2 * tOpen);
    setRigPartAdditive(inst.refs.laptop, 'lid', 'x', smoothOpen * lidRest, { absoluteRot: true });

    const chair = inst.byId.office_chair;
    const bed = inst.byId.bed;

    // For Cut 9 (lf 175..219), map physics frames so bed_backpack & phone_drop drop visibly during Cut 9!
    if (lf >= 175 && lf < 220) {
      const physIdx = Math.min(inst.data.physicsFrames.length - 1, 86 + Math.round((lf - 175) * 1.45));
      const pfCut9 = inst.data.physicsFrames[physIdx];
      for (const [id, tr] of Object.entries(pfCut9)) {
        const obj = inst.refs[id];
        if (!obj) continue;
        obj.visible = tr.v !== 0;
        obj.position.set(tr.p[0], tr.p[1], tr.p[2]);
        obj.quaternion.set(tr.q[0], tr.q[1], tr.q[2], tr.q[3]);
      }
    } else if (lf >= 220) {
      const pfEnd = inst.data.physicsFrames[inst.data.physicsFrames.length - 1];
      for (const [id, tr] of Object.entries(pfEnd)) {
        const obj = inst.refs[id];
        if (!obj) continue;
        obj.visible = tr.v !== 0;
        obj.position.set(tr.p[0], tr.p[1], tr.p[2]);
        obj.quaternion.set(tr.q[0], tr.q[1], tr.q[2], tr.q[3]);
      }
    }

    if (lf < 220) {
      // Cut 6: facing West desk; Cut 7 & 8: swiveled on office chair toward East-North (+Math.PI/2 + 0.32)
      const chairYaw = lf >= 60 ? Math.PI / 2 + 0.32 : -Math.PI / 2;
      if (inst.refs.office_chair) inst.refs.office_chair.rotation.y = chairYaw;
      applySeatedOnChair(CHAR_A, [chair.centerX, 0, chair.centerZ], chairYaw, tSec, { seatHeight: 0.45, forwardOffset: 0.04 });

      const resA = FACIAL_A.apply(CHAR_A.vrm, tSec);

      // Cut 7 & 8 (lf = 60..174): Kimodo InteractionSession smartphone use_at_ear -> view_screen!
      if (lf >= 60 && lf < 175) {
        inst.scene.add(HAND_PHONE);
        HAND_PHONE.visible = true;
        const fx = Math.sin(chairYaw), fz = Math.cos(chairYaw);
        const restPos = new THREE.Vector3(chair.centerX + fx * 0.34, 0.76, chair.centerZ + fz * 0.34);
        const restQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, chairYaw, 0));
        const action = lf < 118 ? 'use_at_ear' : 'view_screen';
        const timing = offsetTimingWindow(STANDARD_TIMING_WINDOW, 0);
        const solveFrame = lf < 74 ? 36 + (lf - 60) * 3 : 105;
        CHAR_A.session.solve({
          object: {
            profile: 'smartphone',
            mesh: HAND_PHONE,
            restPosition: restPos,
            restQuaternion: restQuat,
          },
          action,
          hand: 'right',
          frame: solveFrame,
          timing,
        });
        enforceAnatomicalPostureNaturalness(CHAR_A.session.host);
        if (action === 'view_screen') {
          applyHeadLookAt(CHAR_A, [HAND_PHONE.position.x, HAND_PHONE.position.y, HAND_PHONE.position.z], 0.78);
        } else {
          applyHeadLookAt(CHAR_A, [0.48, 1.25, 0.50], 0.42);
        }
      } else {
        applyTalkingGestures(CHAR_A, tSec, resA.speakingEnergy * 0.55);
      }
    } else {
      if (inst.refs.office_chair) inst.refs.office_chair.rotation.y = chair.rotY;
      // Cut 10 (Night): CharA sits cleanly on left edge of bed facing West-South-West (both legs outside mattress, knees together!)
      applySeatedOnChair(CHAR_A, [bed.centerX - 0.74, 0, bed.centerZ + 0.55], -Math.PI / 2 - 0.25, tSec, { seatHeight: 0.50, forwardOffset: 0.04 });
      const lLeg = CHAR_A.vrm.humanoid.getNormalizedBoneNode('leftUpperLeg');
      const rLeg = CHAR_A.vrm.humanoid.getNormalizedBoneNode('rightUpperLeg');
      if (lLeg) lLeg.rotation.z = 0.04;
      if (rLeg) rLeg.rotation.z = -0.04;
      FACIAL_A.apply(CHAR_A.vrm, tSec);
      applyHeadLookAt(CHAR_A, [-0.88, 1.44, 1.15], 0.75);
    }

    CHAR_A.vrm.update(1 / 30);
    resetSpringBonesIfCutChanged(f);
    CHAR_A.vrm.scene.updateMatrixWorld(true);
    return { inst, actors: [CHAR_A] };
  }
}

function applyCameraForFrame(f) {
  const cut = CUTS.find((c) => f >= c.start && f <= c.end) || CUTS[CUTS.length - 1];
  const u = (f - cut.start) / Math.max(1, cut.end - cut.start);
  const s = u * u * (3 - 2 * u);
  camera.fov = cut.from.fov + (cut.to.fov - cut.from.fov) * s;
  camera.updateProjectionMatrix();
  camera.position.set(
    cut.from.pos[0] + (cut.to.pos[0] - cut.from.pos[0]) * s,
    cut.from.pos[1] + (cut.to.pos[1] - cut.from.pos[1]) * s,
    cut.from.pos[2] + (cut.to.pos[2] - cut.from.pos[2]) * s
  );
  camera.lookAt(
    cut.from.target[0] + (cut.to.target[0] - cut.from.target[0]) * s,
    cut.from.target[1] + (cut.to.target[1] - cut.from.target[1]) * s,
    cut.from.target[2] + (cut.to.target[2] - cut.from.target[2]) * s
  );
  return cut;
}

window.renderVideoFrame = function (f) {
  const { inst } = evaluateSceneAtFrame(f);
  applyCameraForFrame(f);
  composer.render(renderer, inst.scene, camera, 1.85, 0.12);
  octx.drawImage(glCanvas, 0, 0, MW, MH);
};

window.renderIntegrationSheet = function () {
  const cw = 640, ch = 1138;
  const pad = 28, gap = 24, hh = 96, lh = 46;
  const sheet = document.createElement('canvas');
  sheet.width = pad * 2 + 4 * cw + 3 * gap;
  sheet.height = hh + lh + ch + pad;
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#0D0F14';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  ctx.font = 'bold 34px sans-serif';
  ctx.fillStyle = '#FAF5EC';
  ctx.fillText('PHASE 2 · INTÉGRATION VRM + POLYFORK 2.5D MEDIUM + KIMODO IK + VISAGE', pad, 56);

  const views = [
    [240, '1. CLASSE · 2 VRM + Rapier3D (2.5D Medium)'],
    [135, '2. GROS PLAN VISAGE · Colère + Lip-Sync'],
    [358, '3. SMARTPHONE OREILLE · Kimodo IK 15 phalanges'],
    [525, '4. CHAMBRE NUIT DOUCE · VRM + Lampes'],
  ];

  views.forEach(([frameIdx, title], idx) => {
    const { inst } = evaluateSceneAtFrame(frameIdx);
    applyCameraForFrame(frameIdx);
    composer.render(renderer, inst.scene, camera, 1.85, 0.12);

    const x = pad + idx * (cw + gap);
    ctx.font = 'bold 20px sans-serif';
    ctx.fillStyle = '#4CE0D2';
    ctx.fillText(title, x, hh + 30);
    ctx.drawImage(glCanvas, x, hh + lh, cw, ch);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    ctx.strokeRect(x, hh + lh, cw, ch);
  });

  return sheet.toDataURL('image/png');
};

window.renderMontageQaSheet = function () {
  const cols = 5, rows = 2;
  const cw = 420, ch = 746;
  const pad = 26, gap = 20, hh = 92, lh = 38;
  const sheet = document.createElement('canvas');
  sheet.width = pad * 2 + cols * cw + (cols - 1) * gap;
  sheet.height = hh + rows * (lh + ch + gap) + pad;
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#0D0F14';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  const qaResults = [];
  CUTS.forEach((cut, idx) => {
    const mid = Math.round((cut.start + cut.end) / 2);
    const { inst } = evaluateSceneAtFrame(mid);
    applyCameraForFrame(mid);

    let subjects = [];
    if (cut.subject === 'charA') subjects = [buildQaSubjectForActor(CHAR_A, true)];
    else if (cut.subject === 'charB') subjects = [buildQaSubjectForActor(CHAR_B, true)];
    else if (cut.subject === 'bed_backpack') {
      const bObj = inst.refs.bed_backpack;
      const box = new THREE.Box3().setFromObject(bObj);
      subjects = [{ id: 'bed_backpack', kind: 'prop', points: { center: box.getCenter(new THREE.Vector3()) }, bounds: box, root: bObj, primary: true }];
    }

    const qa = analyzeShot(camera, subjects, {
      occluderRoots: inst.occluders,
      minCharacterHeightFrac: 0.14,
      minFacingDot: -0.35,
    });
    qaResults.push({ id: cut.id, label: cut.label, ok: qa.ok, issues: qa.issues.map((i) => `${i.code}:${i.severity}`) });

    composer.render(renderer, inst.scene, camera, 1.85, 0.12);

    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = pad + col * (cw + gap);
    const y = hh + row * (lh + ch + gap);

    ctx.font = 'bold 16px sans-serif';
    ctx.fillStyle = qa.ok ? '#4CE09A' : '#F59E0B';
    ctx.fillText(`${cut.label}`, x, y + 24);
    ctx.drawImage(glCanvas, x, y + lh, cw, ch);
    ctx.strokeStyle = qa.ok ? '#22C55E' : '#F59E0B';
    ctx.lineWidth = 3;
    ctx.strokeRect(x, y + lh, cw, ch);

    // QA badge
    ctx.fillStyle = qa.ok ? 'rgba(22, 101, 52, 0.9)' : 'rgba(180, 83, 9, 0.9)';
    ctx.fillRect(x + 8, y + lh + 8, 120, 26);
    ctx.font = 'bold 13px monospace';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(qa.ok ? 'QA: PASS' : `QA: ${qa.issues.length} warn`, x + 16, y + lh + 26);
  });

  const passCount = qaResults.filter((r) => r.ok).length;
  window.__QA_SUMMARY__ = { passCount, total: qaResults.length, cuts: qaResults };

  ctx.font = 'bold 34px sans-serif';
  ctx.fillStyle = '#FAF5EC';
  ctx.fillText(`PLANCHE MONTAGE 10 PLANS (18s) · DIRECTOR QA : ${passCount}/${qaResults.length} PASS`, pad, 56);

  return sheet.toDataURL('image/png');
};

async function init() {
  const resp = await fetch('/polyfork/scenes_compiled.json');
  SCENES_DATA = await resp.json();

  ROOMS.classroom = buildRoom(SCENES_DATA.classroom);
  ROOMS.bedroom = buildRoom(SCENES_DATA.bedroom);

  CHAR_A = await loadVrmActor('/characters/lyceenne_uniforme.vrm', 'lyceenne_uniforme', 'Lycéenne');
  CHAR_B = await loadVrmActor('/characters/garcon_tshirt_blanc.vrm', 'garcon_tshirt_blanc', 'Garçon');

  HAND_PHONE = createSlopSmartphoneProp();
  HAND_PHONE.visible = false;

  FACIAL_A = createFacialTrack({
    duration: 18.0,
    seed: 'lyceenne_phase2',
    emotionBeats: [
      { start: 0.0, end: 3.6, emotion: 'happy', intensity: 0.85 },
      { start: 3.6, end: 5.3, emotion: 'neutral', intensity: 0.3 },
      { start: 5.3, end: 6.7, emotion: 'shock', intensity: 0.95 },
      { start: 6.7, end: 9.0, emotion: 'worried', intensity: 0.90 },
      { start: 9.0, end: 11.2, emotion: 'annoyed', intensity: 0.70 },
      { start: 11.2, end: 12.9, emotion: 'worried', intensity: 0.85 },
      { start: 12.9, end: 15.0, emotion: 'shock', intensity: 0.95 },
      { start: 15.0, end: 18.0, emotion: 'sad', intensity: 0.78 },
    ],
    speechSegments: [
      { start: 2.0, end: 3.6, text: 'Salut ! Tu as vu le message de ce matin ?', loudness: 0.82 },
      { start: 5.7, end: 7.0, text: 'Attends, quoi ? Mais je n ai rien fait !', loudness: 0.90 },
      { start: 11.2, end: 12.8, text: 'Allo ? Dis-moi que c est une blague...', loudness: 0.80 },
      { start: 13.4, end: 14.6, text: 'Oh non... c est impossible !', loudness: 0.85 },
    ],
  });

  FACIAL_B = createFacialTrack({
    duration: 18.0,
    seed: 'garcon_phase2',
    emotionBeats: [
      { start: 0.0, end: 3.4, emotion: 'neutral', intensity: 0.2 },
      { start: 3.4, end: 6.0, emotion: 'angry', intensity: 0.95 },
      { start: 6.0, end: 9.0, emotion: 'annoyed', intensity: 0.88 },
    ],
    speechSegments: [
      { start: 3.7, end: 5.4, text: 'Ne fais pas l innocente ! Tout le monde a vu la photo !', loudness: 0.95 },
      { start: 7.4, end: 8.8, text: 'Regarde ton telephone ce soir.', loudness: 0.82 },
    ],
  });

  window.__READY__ = true;
}

init().catch((err) => {
  window.__INIT_ERR__ = String(err?.stack || err);
  console.error(err);
});
