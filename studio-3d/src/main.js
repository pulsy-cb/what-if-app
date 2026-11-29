import * as THREE from 'three';
import { stylizePolyfork25D, buildRoomShell, createOutlineComposer, addContactShadow } from './stylize-25d.js';
import { FACTORIES } from './factories.js';
import {
  loadVrmActor,
  sampleNavMeshPath,
  setRelaxedStandingPose,
  applySeatedOnChair,
  applyWalkingStep,
  applyTalkingGestures,
  applyHeadLookAt,
} from './vrm-actor.js';
import { loadVrmaGestureLibrary, applyUpperBodyVrmaGesture } from './vrma-gestures.js';
import { createFacialTrack } from './facial-driver.js';
import { drawGroupNotifInsert, drawSmartphoneChatInsert, drawSyncedSubtitles } from './overlays-2d.js';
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
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const composer = createOutlineComposer(RW, RH, renderer);
const camera = new THREE.PerspectiveCamera(40, RW / RH, 0.08, 60);

let SCENES_DATA = null;
let WORDS = [];
const ROOMS = {};
let LINA = null;       // lyceenne_uniforme.vrm (native MToon outline)
let HARCELEUR = null;  // garcon_tshirt_blanc.vrm (native MToon outline)
let MAMAN = null;      // maman_natalie.vrm (generated via :8787, native MToon outline)
let HAND_PHONE = null;
let GESTURES = {};
let FACIAL_LINA = null;
let FACIAL_HARCELEUR = null;
let FACIAL_MAMAN = null;

// ONLY Lina speaks out loud in this 18s excerpt: « Maman, regarde, y a Lucas dans le groupe ! » (8.55s - 10.18s)
// Every other second is narrator voice-over -> ALL character mouths strictly closed!
const DIALOGUE_SPANS = [
  { speaker: 'lina', start: 8.55, end: 10.18, loudness: 0.90 },
];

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

  const rim = new THREE.DirectionalLight(0xdfeaff, 0.48);
  rim.position.set(-3.0, 2.8, -3.0);
  const fill = new THREE.DirectionalLight(0xf6f8ff, 0.42);
  fill.position.set(-2.4, 2.6, 2.8);
  scene.add(hemi, key, rim, fill);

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
    const p1 = new THREE.PointLight(0xffcf96, 0, 5.0, 1.35);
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
    const p2 = new THREE.PointLight(0xffd6a4, 0, 5.5, 1.35);
    const fl = refs.floor_lamp;
    if (fl) p2.position.set(fl.position.x - 0.32, fl.position.y + 1.48, fl.position.z - 0.14);
    const p3 = new THREE.PointLight(0x88dcff, 0, 3.2, 1.45);
    const lap = refs.laptop;
    if (lap) p3.position.set(lap.position.x + 0.14, lap.position.y + 0.18, lap.position.z);
    scene.add(p1, p2, p3);
    nightLights = [p1, p2, p3];
  }

  const byId = Object.fromEntries(roomData.items.map((it) => [it.id, it]));
  return { scene, hemi, key, rim, fill, shell, refs, byId, occluders, nightLights, lampGlowMeshes, data: roomData };
}

function applyRoomLighting(inst, lightingMode = 'day', nightMix = 0) {
  const glass = inst.shell.getObjectByName('windowGlass');
  if (lightingMode === 'day') {
    inst.scene.background.setHex(0xe6f4fc);
    inst.hemi.color.setHex(0xffffff);
    inst.hemi.groundColor.setHex(0xd4ccc0);
    inst.hemi.intensity = 1.05;
    inst.key.color.setHex(0xfff8ee);
    inst.key.intensity = 1.45;
    inst.rim.color.setHex(0xdfeaff);
    inst.rim.intensity = 0.48;
    if (inst.fill) { inst.fill.color.setHex(0xf6f8ff); inst.fill.intensity = 0.42; }
    if (glass) glass.material.color.setHex(0xccecff);
    inst.nightLights.forEach((l) => (l.intensity = 0));
    inst.lampGlowMeshes.forEach((m) => {
      if (m.material && !Array.isArray(m.material)) {
        m.material.emissive.setHex(0x000000);
        m.material.emissiveIntensity = 0;
      }
    });
  } else if (lightingMode === 'afternoon') {
    inst.scene.background.setHex(0xf8f0e2);
    inst.hemi.color.setHex(0xfffbf4);
    inst.hemi.groundColor.setHex(0xd4c7b8);
    inst.hemi.intensity = 1.02;
    inst.key.color.setHex(0xfff0d8);
    inst.key.intensity = 1.40;
    inst.rim.color.setHex(0xdce8ff);
    inst.rim.intensity = 0.46;
    if (inst.fill) { inst.fill.color.setHex(0xfff5e8); inst.fill.intensity = 0.40; }
    if (glass) glass.material.color.setHex(0xffebd0);
    inst.nightLights.forEach((l) => (l.intensity = 0));
    inst.lampGlowMeshes.forEach((m) => {
      if (m.material && !Array.isArray(m.material)) {
        m.material.emissive.setHex(0x000000);
        m.material.emissiveIntensity = 0;
      }
    });
  } else {
    const cBg = new THREE.Color(0xf8f0e2).lerp(new THREE.Color(0x1a2648), nightMix);
    const cHemi = new THREE.Color(0xfffbf4).lerp(new THREE.Color(0x92ace6), nightMix);
    const cHemiG = new THREE.Color(0xd4c7b8).lerp(new THREE.Color(0x455175), nightMix);
    const cKey = new THREE.Color(0xfff0d8).lerp(new THREE.Color(0xb6d0ff), nightMix);
    inst.scene.background.copy(cBg);
    inst.hemi.color.copy(cHemi);
    inst.hemi.groundColor.copy(cHemiG);
    inst.hemi.intensity = 1.02 - 0.34 * nightMix;
    inst.key.color.copy(cKey);
    inst.key.intensity = 1.40 - 0.78 * nightMix;
    inst.rim.intensity = 0.46 - 0.04 * nightMix;
    if (inst.fill) { inst.fill.color.setHex(0xd8e4ff); inst.fill.intensity = 0.40 - 0.10 * nightMix; }
    if (glass) glass.material.color.copy(new THREE.Color(0xffebd0).lerp(new THREE.Color(0x243a6b), nightMix));
    if (inst.nightLights.length >= 3) {
      inst.nightLights[0].intensity = nightMix * 1.85;
      inst.nightLights[1].intensity = nightMix * 2.15;
      inst.nightLights[2].intensity = nightMix * 1.05;
    }
    inst.lampGlowMeshes.forEach((m) => {
      if (m.material && !Array.isArray(m.material)) {
        m.material.emissive.setHex(0xffd296);
        m.material.emissiveIntensity = 0.45 * nightMix;
      }
    });
  }
}

function attachActorsToScene(scene, actors) {
  for (const r of Object.values(ROOMS)) {
    for (const a of [LINA, HARCELEUR, MAMAN]) {
      if (a && a.vrm.scene.parent === r.scene) r.scene.remove(a.vrm.scene);
    }
    if (HAND_PHONE && HAND_PHONE.parent === r.scene) r.scene.remove(HAND_PHONE);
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

// 11 Fast-Paced Storytime Cuts synced to real bal-promo-natalie words.json (0.00s - 18.00s)
const CUTS = [
  { id: 'C01', scene: 'classroom', start: 0, end: 44, label: '1. Marche A* NavMesh exacte (Narrateur)', subject: 'lina',
    from: { pos: [1.55, 1.85, 1.45], target: [-0.35, 1.05, -0.55], fov: 44 },
    to:   { pos: [1.35, 1.68, 1.35], target: [-0.10, 1.02, -0.15], fov: 42 } },
  { id: 'C02', scene: 'classroom', start: 45, end: 73, label: '2. Insert 2D FR · Groupe Bal', subject: 'insert2d', overlay: 'notif',
    from: { pos: [1.35, 1.68, 1.35], target: [-0.10, 1.02, -0.15], fov: 42 },
    to:   { pos: [1.25, 1.64, 1.25], target: [-0.10, 1.02, -0.15], fov: 40 } },
  { id: 'C03', scene: 'classroom', start: 74, end: 119, label: '3. Harceleur · Geste VRMA bras croisés (Narrateur)', subject: 'harceleur',
    from: { pos: [0.25, 1.34, -0.95], target: [0.95, 1.08, 0.35], fov: 36 },
    to:   { pos: [0.38, 1.28, -0.78], target: [0.95, 1.12, 0.35], fov: 33 } },
  { id: 'C04', scene: 'bedroom', start: 120, end: 169, label: '4. Maman (:8787) · Geste VRMA doute (Narrateur)', subject: 'maman',
    from: { pos: [0.72, 1.36, 0.28], target: [-0.55, 1.12, 0.88], fov: 34 },
    to:   { pos: [0.58, 1.32, 0.38], target: [-0.55, 1.14, 0.88], fov: 31 } },
  { id: 'C05', scene: 'bedroom', start: 170, end: 215, label: '5. Lina déboule · VRMA enthousiaste (Narrateur)', subject: 'lina',
    from: { pos: [0.85, 1.48, -0.55], target: [-0.35, 1.08, 0.95], fov: 40 },
    to:   { pos: [0.65, 1.42, -0.35], target: [-0.25, 1.10, 0.72], fov: 38 } },
  { id: 'C06', scene: 'bedroom', start: 216, end: 256, label: '6. Duo Maman & Lina + Sac Rapier3D (Narrateur)', subject: 'lina',
    from: { pos: [-1.10, 1.52, -0.95], target: [0.14, 1.22, 0.30], fov: 48 },
    to:   { pos: [-0.96, 1.48, -0.78], target: [0.14, 1.22, 0.30], fov: 46 } },
  { id: 'C07', scene: 'bedroom', start: 257, end: 305, label: '7. DIALOGUE LINA · Lip-Sync ACTIF words.json', subject: 'lina',
    from: { pos: [-0.58, 1.38, 0.98], target: [0.18, 1.38, 0.25], fov: 28 },
    to:   { pos: [-0.46, 1.38, 0.86], target: [0.18, 1.39, 0.25], fov: 26 } },
  { id: 'C08', scene: 'bedroom', start: 306, end: 354, label: '8. Maman Smartphone call_ear -> text_view (Kimodo IK)', subject: 'maman',
    from: { pos: [0.68, 1.38, 0.32], target: [-0.52, 1.18, 0.88], fov: 34 },
    to:   { pos: [0.54, 1.32, 0.44], target: [-0.52, 1.18, 0.88], fov: 31 } },
  { id: 'C09', scene: 'bedroom', start: 355, end: 402, label: '9. Maman Choc · Geste VRMA recul (Narrateur)', subject: 'maman',
    from: { pos: [0.35, 1.32, 0.56], target: [-0.52, 1.20, 0.88], fov: 28 },
    to:   { pos: [0.22, 1.30, 0.64], target: [-0.52, 1.22, 0.88], fov: 26 } },
  { id: 'C10', scene: 'bedroom', start: 403, end: 496, label: '10. Insert 2D FR · Chat Slime (words.json)', subject: 'insert2d', overlay: 'chat',
    from: { pos: [0.35, 1.32, 0.56], target: [-0.52, 1.20, 0.88], fov: 28 },
    to:   { pos: [0.35, 1.32, 0.56], target: [-0.52, 1.20, 0.88], fov: 28 } },
  { id: 'C11', scene: 'bedroom', start: 497, end: 539, label: '11. Transition Nuit Douce · Maman déterminée', subject: 'maman',
    from: { pos: [-0.95, 1.50, 1.25], target: [0.55, 1.00, -0.22], fov: 38 },
    to:   { pos: [-0.80, 1.44, 1.05], target: [0.55, 1.02, -0.22], fov: 36 } },
];

let LAST_CUT_ID = null;
function resetSpringBonesIfCutChanged(f) {
  const cut = CUTS.find((c) => f >= c.start && f <= c.end);
  const cid = cut ? cut.id : null;
  if (cid !== LAST_CUT_ID) {
    LAST_CUT_ID = cid;
    LINA?.vrm?.springBoneManager?.reset();
    HARCELEUR?.vrm?.springBoneManager?.reset();
    MAMAN?.vrm?.springBoneManager?.reset();
  }
}

function evaluateSceneAtFrame(f) {
  const cut = CUTS.find((c) => f >= c.start && f <= c.end) || CUTS[CUTS.length - 1];
  const isClass = cut.scene === 'classroom';
  const inst = isClass ? ROOMS.classroom : ROOMS.bedroom;
  const tSec = f / 30;

  // Apply Rapier3D physics
  const physFrame = isClass
    ? Math.min(inst.data.physicsFrames.length - 1, f + 15)
    : (f < 216 ? 0 : Math.min(inst.data.physicsFrames.length - 1, 86 + Math.round((f - 216) * 2.2)));
  const pf = inst.data.physicsFrames[physFrame];
  for (const [id, tr] of Object.entries(pf)) {
    const obj = inst.refs[id];
    if (!obj) continue;
    obj.visible = tr.v !== 0;
    obj.position.set(tr.p[0], tr.p[1], tr.p[2]);
    obj.quaternion.set(tr.q[0], tr.q[1], tr.q[2], tr.q[3]);
  }

  let lipStats = { lina: null, harceleur: null, maman: null };

  if (isClass) {
    applyRoomLighting(inst, 'day', 0);
    attachActorsToScene(inst.scene, [LINA, HARCELEUR]);

    const doorAng = f < 5 ? 0 : Math.min(82, ((f - 5) / 25) * 82);
    setRigPartAdditive(inst.refs.door, 'door-leaf', 'y', THREE.MathUtils.degToRad(doorAng));

    const chairFL = inst.byId.chair_fl;
    const chairFR = inst.byId.chair_fr;

    // Harceleur sits at desk_fr facing board; in C03 plays binary .vrma crossed_arms_annoyed!
    applySeatedOnChair(HARCELEUR, [chairFR.centerX, 0, chairFR.centerZ], Math.PI, tSec, { seatHeight: 0.42, forwardOffset: 0.05 });
    if (f >= 74 && GESTURES.crossed_arms_annoyed) {
      applyUpperBodyVrmaGesture(HARCELEUR, 'crossed_arms_annoyed', GESTURES.crossed_arms_annoyed, (f - 74) / 30, { loop: true, weight: 1.0 });
    }

    // Lina walks strictly along A* NavMesh polyline (zero desk corner clipping!) in C01..C02, then sits
    if (f < 74) {
      const u = Math.min(1, f / 60);
      const wp = sampleNavMeshPath(inst.data.nav.path, u);
      applyWalkingStep(LINA, [wp.x, 0, wp.z], wp.yaw, u * Math.PI * 5.2, 0.78);
    } else {
      applySeatedOnChair(LINA, [chairFL.centerX, 0, chairFL.centerZ], Math.PI, tSec, { seatHeight: 0.42, forwardOffset: 0.05 });
    }

    lipStats.lina = FACIAL_LINA.apply(LINA.vrm, tSec);
    lipStats.harceleur = FACIAL_HARCELEUR.apply(HARCELEUR.vrm, tSec);

    const headL = getHeadWorld(LINA);
    const headH = getHeadWorld(HARCELEUR);
    applyHeadLookAt(LINA, [headH.x, headH.y, headH.z], 0.45);
    applyHeadLookAt(HARCELEUR, [headL.x, headL.y, headL.z], 0.78);

    LINA.vrm.update(1 / 30);
    HARCELEUR.vrm.update(1 / 30);
    resetSpringBonesIfCutChanged(f);
    LINA.vrm.scene.updateMatrixWorld(true);
    HARCELEUR.vrm.scene.updateMatrixWorld(true);
    return { inst, cut, lipStats };
  } else {
    // Bedroom (f = 120..539)
    const nightMix = f < 497 ? 0 : Math.min(1, (f - 497) / 30);
    applyRoomLighting(inst, f < 497 ? 'afternoon' : 'night', nightMix);

    const showLina = f >= 170 && f <= 305;
    attachActorsToScene(inst.scene, showLina ? [MAMAN, LINA] : [MAMAN]);

    const chair = inst.byId.office_chair;
    const bed = inst.byId.bed;
    const chairYaw = Math.PI / 2 + 0.30; // Swiveled into room facing camera/Lina
    if (inst.refs.office_chair) inst.refs.office_chair.rotation.y = f < 497 ? chairYaw : chair.rotY;

    // Laptop open
    setRigPartAdditive(inst.refs.laptop, 'lid', 'x', -1.8675, { absoluteRot: true });

    if (f < 497) {
      applySeatedOnChair(MAMAN, [chair.centerX, 0, chair.centerZ], chairYaw, tSec, { seatHeight: 0.45, forwardOffset: 0.04 });

      // C04: VRMA head_shake_no (doubtful mother, narrator voice-over -> mouth closed!)
      if (f >= 120 && f < 170 && GESTURES.head_shake_no) {
        applyUpperBodyVrmaGesture(MAMAN, 'head_shake_no', GESTURES.head_shake_no, (f - 120) / 30, { loop: true, weight: 1.0 });
      }
      // C09: VRMA shock_recoil (mother shocked, narrator voice-over -> mouth closed!)
      if (f >= 355 && f < 403 && GESTURES.shock_recoil) {
        applyUpperBodyVrmaGesture(MAMAN, 'shock_recoil', GESTURES.shock_recoil, (f - 355) / 30, { loop: false, weight: 1.0 });
      }

      // C08 (f = 306..354): Real Kimodo InteractionSession smartphone call_ear -> text_view!
      if (f >= 306 && f <= 354) {
        inst.scene.add(HAND_PHONE);
        HAND_PHONE.visible = true;
        const fx = Math.sin(chairYaw), fz = Math.cos(chairYaw);
        const restPos = new THREE.Vector3(chair.centerX + fx * 0.32, 0.78, chair.centerZ + fz * 0.32);
        const restQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, chairYaw, 0));
        // Exact Kimodo action IDs: "call_ear" (f 306..334) -> "text_view" (f 335..354)!
        const action = f < 335 ? 'call_ear' : 'text_view';
        const timing = offsetTimingWindow(STANDARD_TIMING_WINDOW, 0);
        const resPhone = MAMAN.session.solve({
          object: {
            profile: SLOP_SMARTPHONE_PROFILE,
            mesh: HAND_PHONE,
            restPosition: restPos,
            restQuaternion: restQuat,
          },
          action,
          hand: 'right',
          frame: 105, // hold_or_use steady phase so phone is cleanly at right ear / viewing height
          timing,
        });
        enforceAnatomicalPostureNaturalness(MAMAN.session.host);
        if (action === 'text_view') {
          applyHeadLookAt(MAMAN, [HAND_PHONE.position.x, HAND_PHONE.position.y, HAND_PHONE.position.z], 0.78);
        } else {
          applyHeadLookAt(MAMAN, [0.58, 1.32, 0.38], 0.35);
        }
        window.__LAST_PHONE_SOLVE__ = { action, feasible: resPhone.feasible, state: resPhone.state };
      }

      if (showLina) {
        // Lina enters bedroom enthusiastically (C05) then stands beside Maman (C06 & C07)
        if (f < 216) {
          const u = (f - 170) / 45;
          const lx = -0.35 + 0.53 * u;
          const lz = 1.15 - 0.90 * u;
          applyWalkingStep(LINA, [lx, 0, lz], Math.atan2(0.53, -0.90), u * Math.PI * 3.2, 0.85);
          if (GESTURES.excited_wave) {
            applyUpperBodyVrmaGesture(LINA, 'excited_wave', GESTURES.excited_wave, (f - 170) / 30, { loop: true, weight: 0.9 });
          }
        } else {
          // Standing facing Maman at (0.18, 0, 0.25)
          const yawToMaman = Math.atan2(chair.centerX - 0.18, chair.centerZ - 0.25);
          setRelaxedStandingPose(LINA, [0.18, 0, 0.25], yawToMaman, tSec);
        }
        lipStats.lina = FACIAL_LINA.apply(LINA.vrm, tSec);
        if (lipStats.lina.speakingEnergy > 0.05) {
          applyTalkingGestures(LINA, tSec, lipStats.lina.speakingEnergy * 0.75);
        }
        const headM = getHeadWorld(MAMAN);
        applyHeadLookAt(LINA, [headM.x, headM.y, headM.z], 0.78);
      }

      lipStats.maman = FACIAL_MAMAN.apply(MAMAN.vrm, tSec);
      if (showLina) {
        const headL = getHeadWorld(LINA);
        applyHeadLookAt(MAMAN, [headL.x, headL.y, headL.z], 0.70);
      }
    } else {
      // C11 (Night): Maman sits cleanly on edge of bed, determined expression, mouth closed (narrator)
      applySeatedOnChair(MAMAN, [bed.centerX - 0.74, 0, bed.centerZ + 0.55], -Math.PI / 2 - 0.25, tSec, { seatHeight: 0.50, forwardOffset: 0.04 });
      const lLeg = MAMAN.vrm.humanoid.getNormalizedBoneNode('leftUpperLeg');
      const rLeg = MAMAN.vrm.humanoid.getNormalizedBoneNode('rightUpperLeg');
      if (lLeg) lLeg.rotation.z = 0.04;
      if (rLeg) rLeg.rotation.z = -0.04;
      lipStats.maman = FACIAL_MAMAN.apply(MAMAN.vrm, tSec);
      applyHeadLookAt(MAMAN, [-0.85, 1.45, 1.12], 0.75);
    }

    MAMAN.vrm.update(1 / 30);
    if (showLina) LINA.vrm.update(1 / 30);
    resetSpringBonesIfCutChanged(f);
    MAMAN.vrm.scene.updateMatrixWorld(true);
    if (showLina) LINA.vrm.scene.updateMatrixWorld(true);
    return { inst, cut, lipStats };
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

function renderFrameToOutCanvas(f) {
  const { inst, cut, lipStats } = evaluateSceneAtFrame(f);
  applyCameraForFrame(f);
  composer.render(renderer, inst.scene, camera, 1.85, 0.12);
  octx.drawImage(glCanvas, 0, 0, MW, MH);

  const tSec = f / 30;
  if (cut.overlay === 'notif') drawGroupNotifInsert(octx, tSec, MW, MH);
  else if (cut.overlay === 'chat') drawSmartphoneChatInsert(octx, tSec, MW, MH);

  const isDiag = DIALOGUE_SPANS.some((sp) => tSec >= sp.start && tSec <= sp.end);
  drawSyncedSubtitles(octx, WORDS, tSec, MW, MH, isDiag);
  return { inst, cut, lipStats };
}

window.renderVideoFrame = function (f) {
  renderFrameToOutCanvas(f);
};

window.renderJalon2ChecksSheet = function () {
  // Run full 540-frame lip-sync audit + NavMesh desk clearance audit first!
  let unauthorizedMouthFrames = 0;
  let authorizedDialogueFrames = 0;
  let minDeskClearanceM = Infinity;
  const deskFP = ROOMS.classroom.byId.desk_fl.fp;

  for (let f = 0; f < 540; f += 2) {
    const { lipStats } = evaluateSceneAtFrame(f);
    for (const st of Object.values(lipStats)) {
      if (!st) continue;
      if (st.mouthOpen > 0.01) {
        if (st.authorized) authorizedDialogueFrames++;
        else unauthorizedMouthFrames++;
      }
    }
    if (f < 60) {
      const lx = LINA.vrm.scene.position.x;
      const lz = LINA.vrm.scene.position.z;
      const dx = Math.max(deskFP.minX - lx, 0, lx - deskFP.maxX);
      const dz = Math.max(deskFP.minZ - lz, 0, lz - deskFP.maxZ);
      const dist = Math.hypot(dx, dz);
      if (dist < minDeskClearanceM) minDeskClearanceM = dist;
    }
  }

  const cw = 640, ch = 1138;
  const pad = 28, gap = 24, hh = 96, lh = 46;
  const sheet = document.createElement('canvas');
  sheet.width = pad * 2 + 4 * cw + 3 * gap;
  sheet.height = hh + lh + ch + pad;
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#0D0F14';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  ctx.font = 'bold 32px sans-serif';
  ctx.fillStyle = '#FAF5EC';
  ctx.fillText(
    `JALON 2 · AUDITS CLÉS | LIP-SYNC FUITES NARRATEUR: ${unauthorizedMouthFrames} | MARGE BUREAU A*: ${minDeskClearanceM.toFixed(2)}m`,
    pad,
    56
  );

  const panels = [
    [26, '1. MARCHE A* NAVMESH (0 contact bureau)'],
    [96, '2. NARRATEUR = BOUCHE FERMÉE + VRMA bras croisés'],
    [278, '3. DIALOGUE LINA = LIP-SYNC ACTIF (words.json)'],
    [320, '4. MAMAN (:8787) SMARTPHONE call_ear (Kimodo IK)'],
  ];

  panels.forEach(([fIdx, title], idx) => {
    renderFrameToOutCanvas(fIdx);
    const x = pad + idx * (cw + gap);
    ctx.font = 'bold 19px sans-serif';
    ctx.fillStyle = '#4CE0D2';
    ctx.fillText(title, x, hh + 30);
    ctx.drawImage(outCanvas, x, hh + lh, cw, ch);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    ctx.strokeRect(x, hh + lh, cw, ch);
  });

  window.__AUDIT_J2__ = {
    unauthorizedMouthFrames,
    authorizedDialogueFrames,
    minDeskClearanceM: +minDeskClearanceM.toFixed(3),
    lastPhoneSolve: window.__LAST_PHONE_SOLVE__ || null,
  };
  return sheet.toDataURL('image/png');
};

window.renderJalon2MontageSheet = function () {
  const cols = 4, rows = 3;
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
    const { inst } = renderFrameToOutCanvas(mid);

    let qa = { ok: true, issues: [] };
    if (cut.subject !== 'insert2d') {
      const actor = cut.subject === 'lina' ? LINA : cut.subject === 'harceleur' ? HARCELEUR : MAMAN;
      qa = analyzeShot(camera, [buildQaSubjectForActor(actor, true)], {
        occluderRoots: inst.occluders,
        minCharacterHeightFrac: 0.14,
        minFacingDot: -0.35,
      });
    }
    qaResults.push({ id: cut.id, label: cut.label, ok: qa.ok, issues: qa.issues.map((i) => `${i.code}:${i.severity}`) });

    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = pad + col * (cw + gap);
    const y = hh + row * (lh + ch + gap);

    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = qa.ok ? '#4CE09A' : '#F59E0B';
    ctx.fillText(cut.label, x, y + 24);
    ctx.drawImage(outCanvas, x, y + lh, cw, ch);
    ctx.strokeStyle = qa.ok ? '#22C55E' : '#F59E0B';
    ctx.lineWidth = 3;
    ctx.strokeRect(x, y + lh, cw, ch);

    ctx.fillStyle = qa.ok ? 'rgba(22, 101, 52, 0.9)' : 'rgba(180, 83, 9, 0.9)';
    ctx.fillRect(x + 8, y + lh + 8, 122, 26);
    ctx.font = 'bold 13px monospace';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(qa.ok ? 'QA: PASS' : `QA: ${qa.issues.length} warn`, x + 16, y + lh + 26);
  });

  const passCount = qaResults.filter((r) => r.ok).length;
  window.__QA_SUMMARY__ = {
    passCount,
    total: qaResults.length,
    auditJ2: window.__AUDIT_J2__ || null,
    cuts: qaResults,
  };

  ctx.font = 'bold 32px sans-serif';
  ctx.fillStyle = '#FAF5EC';
  ctx.fillText(
    `JALON 2 · BAL DE PROMO (18s VOIX RÉELLE :8005) · DIRECTOR QA : ${passCount}/${qaResults.length} PASS`,
    pad,
    56
  );
  return sheet.toDataURL('image/png');
};

async function init() {
  const [scResp, wResp] = await Promise.all([
    fetch('/polyfork/scenes_compiled.json'),
    fetch('/data/bal_promo_words_18s.json'),
  ]);
  SCENES_DATA = await scResp.json();
  WORDS = await wResp.json();

  ROOMS.classroom = buildRoom(SCENES_DATA.classroom);
  ROOMS.bedroom = buildRoom(SCENES_DATA.bedroom);

  // Load 3 VRM actors using Choice #1 (Native MToon outline ONLY, excluded from post-outline)
  [LINA, HARCELEUR, MAMAN, GESTURES] = await Promise.all([
    loadVrmActor('/characters/lyceenne_uniforme.vrm', 'lina', 'Lina', { outlineMode: 'native' }),
    loadVrmActor('/characters/garcon_tshirt_blanc.vrm', 'harceleur', 'Harceleur', { outlineMode: 'native' }),
    loadVrmActor('/characters/maman_natalie.vrm', 'maman', 'Maman', { outlineMode: 'native' }),
    loadVrmaGestureLibrary(['crossed_arms_annoyed', 'head_shake_no', 'excited_wave', 'shock_recoil']),
  ]);

  HAND_PHONE = createSlopSmartphoneProp();
  HAND_PHONE.visible = false;

  FACIAL_LINA = createFacialTrack({
    actorId: 'lina',
    duration: 18.0,
    seed: 'lina_bal_promo',
    words: WORDS,
    dialogueSpans: DIALOGUE_SPANS,
    emotionBeats: [
      { start: 0.0, end: 2.5, emotion: 'worried', intensity: 0.75 },
      { start: 5.5, end: 10.4, emotion: 'happy_star', intensity: 0.95 },
    ],
  });

  FACIAL_HARCELEUR = createFacialTrack({
    actorId: 'harceleur',
    duration: 18.0,
    seed: 'harceleur_bal_promo',
    words: WORDS,
    dialogueSpans: DIALOGUE_SPANS,
    emotionBeats: [
      { start: 0.0, end: 4.5, emotion: 'angry', intensity: 0.92 },
    ],
  });

  FACIAL_MAMAN = createFacialTrack({
    actorId: 'maman',
    duration: 18.0,
    seed: 'maman_bal_promo',
    words: WORDS,
    dialogueSpans: DIALOGUE_SPANS,
    emotionBeats: [
      { start: 3.8, end: 11.80, emotion: 'worried', intensity: 0.85 },
      { start: 11.80, end: 13.6, emotion: 'shock', intensity: 0.96 },
      { start: 13.6, end: 18.0, emotion: 'determined', intensity: 0.90 },
    ],
  });

  window.__READY__ = true;
}

init().catch((err) => {
  window.__INIT_ERR__ = String(err?.stack || err);
  console.error(err);
});
