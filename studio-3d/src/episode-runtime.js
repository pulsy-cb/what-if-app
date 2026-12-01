import * as THREE from 'three';
import { createOutlineComposer } from './stylize-25d.js';
import { buildRoomInstance, applyRoomLighting, applyCutPracticalLights, setRigPartAdditive } from './room-builder.js';
import { createSetPiece } from './episode-set-pieces.js';
import { handoverTrack } from './handover-track.js';
import { sampleNavRoute } from './nav-route.js';
import {
  loadVrmActor,
  sampleNavMeshPath,
  setRelaxedStandingPose,
  applySeatedOnChair,
  applyWalkingStep,
  applyPlantedWalk,
  applyTalkingGestures,
  applyHeadLookAt,
  applyIdleMicroMotion,
  applyBeatRecoil,
  resolveArmTorsoSelfCollision,
  applyBodyMorphology,
  applyBoneOffsets,
  applyFloorSitPose,
  applyLyingPose,
  applyKneelPose,
  applyCrouchPose,
  applyHandPreset,
  applyEyeGaze,
} from './vrm-actor.js';
import { loadVrmaGestureLibrary, applyVrmaGesture } from './vrma-gestures.js';
import {
  solveCalibratedInteraction,
  solveCalibratedHandover,
  poseHeldReport,
  poseHeldPiece,
  solveDuoInteraction,
  attachHeldPropToHand,
  evaluatePropRelease,
} from './interactions-helper.js';
import { createFacialTrack } from './facial-driver.js';
import { drawOverlays2D, drawSyncedSubtitles } from './overlays-2d.js';
import { applyCharacterFx, drawCharacterFx2D } from './char-fx.js';
import {
  applySceneVfx3D,
  drawPostVfx2D,
  getCameraShakeOffset,
  getHandheldDriftOffset,
  drawForegroundDepth2D,
} from './vfx-3d.js';
import {
  analyzeShot,
  createSlopSmartphoneProp,
} from '../vendor/kimodo-interaction.js';
import {
  extractActorSamplePoints,
  measureOcclusionThree,
  auditAxisContinuity,
} from './sightline-qa.js';
import {
  measureFrameLighting,
  evaluateLightingDiagnostics,
} from './lighting-qa.js';
import {
  sampleCutBeatTimes,
  computeContactSheetGrid,
} from './contact-sheet.js';
import {
  solveVrmLimbIk,
  groundVrmFeet,
  lockPropToVrmHand,
} from './vrm-ik.js';
import {
  auditReachError,
  auditFootSupportGap,
  auditActorFurniturePenetration,
  auditActorOverlap,
} from './motion-qa.js';
import {
  parseLensMm,
  focalMmToFovDeg,
  stepCriticalSpringVec3,
  sampleCatmullRomRail,
  computeMultiSubjectFraming,
  clampCameraToRoom,
  solveHoldBodyAdjustment,
} from './cinema-camera.js';
import { collectCutFixHints, buildQaFixHint } from './qa-hints.js';
import { evalSpeedEnvelope } from './speed-envelope.js';
import { buildBlockingRoomLayouts, renderBlockingDiagramToCanvas } from './blocking-diagram.js';

const outCanvas = document.getElementById('out');
const octx = outCanvas.getContext('2d');
const glCanvas = document.createElement('canvas');

let MW = 1080, MH = 1920;
let RW = 1080, RH = 1920;
let renderer = null;
let composer = null;
let camera = null;

let EPISODE = null;
let SCENES_DATA = null;
let WORDS = [];
const ROOMS = {};
const ACTORS = {};
const FACIALS = {};
const DESK_REPORTS = new Map();
const HELD_REPORTS = new Map();
const CUT_PIECES = new Map();
const SAVED_PROP_TRANSFORMS = new WeakMap();

function ensurePropSavedAndReset(inst) {
  for (const obj of Object.values(inst.refs || {})) {
    if (!obj) continue;
    if (!SAVED_PROP_TRANSFORMS.has(obj)) {
      SAVED_PROP_TRANSFORMS.set(obj, {
        pos: obj.position.clone(),
        quat: obj.quaternion.clone(),
      });
    } else {
      const saved = SAVED_PROP_TRANSFORMS.get(obj);
      obj.position.copy(saved.pos);
      obj.quaternion.copy(saved.quat);
    }
  }
}

function resolveIkTargetPos(specTarget, inst) {
  if (Array.isArray(specTarget) && specTarget.length >= 3) {
    return specTarget.map(Number);
  }
  if (typeof specTarget === 'string') {
    const it = inst.byId?.[specTarget];
    if (it) return [it.centerX, it.worldMaxY ?? (it.y + 0.75), it.centerZ];
    const obj = inst.refs?.[specTarget];
    if (obj) return [obj.position.x, obj.position.y + 0.5, obj.position.z];
  }
  if (specTarget && typeof specTarget === 'object' && specTarget.actor && ACTORS[specTarget.actor]) {
    const targetActor = ACTORS[specTarget.actor];
    targetActor.vrm.scene.updateMatrixWorld(true);
    const boneName = specTarget.bone || 'rightHand';
    const node = targetActor.vrm.humanoid?.getNormalizedBoneNode?.(boneName);
    const off = specTarget.offset || [0, 0, 0];
    if (node) {
      const v = node.getWorldPosition(new THREE.Vector3());
      return [v.x + (off[0] || 0), v.y + (off[1] || 0), v.z + (off[2] || 0)];
    }
    const p = targetActor.vrm.scene.position;
    return [p.x + (off[0] || 0), p.y + 1.0 + (off[1] || 0), p.z + (off[2] || 0)];
  }
  return null;
}

function createPaperReport() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 180;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#faf6e9';
  ctx.fillRect(0, 0, 128, 180);
  ctx.fillStyle = '#9c3b39';
  ctx.fillRect(15, 23, 94, 10);
  ctx.fillStyle = '#57504a';
  for (const y of [52, 65, 78, 109, 122, 135]) ctx.fillRect(15, y, y === 78 ? 61 : 94, 3);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(
    new THREE.BoxGeometry(0.21, 0.002, 0.297),
    new THREE.MeshStandardMaterial({ map, roughness: 0.85 })
  );
}
let GESTURES = {};
let HAND_PHONE = null;
let HAND_MUG = null;
let LAST_CUT_ID = null;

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

function detachAllActors() {
  for (const r of Object.values(ROOMS)) {
    for (const a of Object.values(ACTORS)) {
      if (a.vrm.scene.parent === r.scene) r.scene.remove(a.vrm.scene);
    }
    if (HAND_PHONE && HAND_PHONE.parent === r.scene) r.scene.remove(HAND_PHONE);
    if (HAND_MUG && HAND_MUG.parent === r.scene) r.scene.remove(HAND_MUG);
  }
}

function findCutAtSec(tSec) {
  const cuts = EPISODE.cuts || [];
  for (const c of cuts) {
    if (tSec >= c.startSec && tSec < c.endSec) return c;
  }
  const last = cuts.at(-1);
  if (last && Math.abs(last.endSec - tSec) < 0.0001) return last;
  throw new Error(`No cut covers ${tSec.toFixed(3)} s`);
}

function resolveBeatTime(beat, cutStartSec) {
  if (!beat) return cutStartSec;
  if (beat.atWord !== undefined && WORDS[beat.atWord]) {
    return Number(WORDS[beat.atWord].s);
  }
  if (beat.atLocalSec !== undefined) {
    return cutStartSec + Number(beat.atLocalSec);
  }
  if (beat.atSec !== undefined) {
    return Number(beat.atSec);
  }
  return cutStartSec;
}

function resolveActorSpecAtTime(baseSp, cutStartSec, tSec) {
  const merged = { ...baseSp };
  let actionStart = cutStartSec;
  let gestureStart = cutStartSec;
  let emotionSinceSec = cutStartSec;
  let prevEmotion = baseSp.emotion;
  let lastBeatSec = null;
  let beatIndex = 0;

  const beats = Array.isArray(baseSp.beats) ? baseSp.beats : [];
  const sorted = beats
    .map((b) => ({ b, t: resolveBeatTime(b, cutStartSec) }))
    .sort((a, b) => a.t - b.t);

  for (const { b, t } of sorted) {
    if (tSec + 1e-4 < t) break;
    lastBeatSec = t;
    beatIndex++;
    if (['action', 'phoneAction', 'holdPropId', 'seatItem', 'walkTo'].some((key) => Object.hasOwn(b, key))) actionStart = t;
    if (Object.hasOwn(b, 'gesture')) gestureStart = t;
    if (b.emotion && b.emotion !== prevEmotion) {
      emotionSinceSec = t;
      prevEmotion = b.emotion;
    }
    for (const [k, v] of Object.entries(b)) {
      if (k === 'atWord' || k === 'atLocalSec' || k === 'atSec') continue;
      merged[k] = v;
    }
  }
  return {
    sp: merged,
    actionLocalT: Math.max(0, tSec - actionStart),
    gestureLocalT: Math.max(0, tSec - gestureStart),
    emotionSinceSec,
    lastBeatSec,
    beatIndex,
  };
}

function resolveCamFov(spec, fallbackFov) {
  const mm = parseLensMm(spec?.lensMm ?? spec?.lens);
  if (mm) return focalMmToFovDeg(mm, RW / RH);
  return Number.isFinite(Number(spec?.fov)) ? Number(spec.fov) : fallbackFov;
}

function resolvePresetCameraEndpoints(camSpec, inst, activeSpecs) {
  if (camSpec.from) {
    const baseFov = resolveCamFov(camSpec, 40);
    const fromFov = resolveCamFov(camSpec.from, baseFov);
    const toSpec = camSpec.to || camSpec.from;
    const toFov = resolveCamFov(toSpec, fromFov);
    return {
      from: { ...camSpec.from, fov: fromFov },
      to: { ...toSpec, fov: toFov },
      tilt: camSpec.tilt ?? 0,
      moveCurve: camSpec.move === 'snap' ? 'snap' : camSpec.move === 'whip' ? 'whip' : 'smooth',
      targetActorId: null,
    };
  }
  const preset = camSpec.cam || camSpec.preset || 'medium';
  const angle = camSpec.angle || 'level';
  const rawMove = camSpec.move || 'push';
  const move = rawMove === 'slow_push' || rawMove === 'dolly_in'
    ? 'push'
    : rawMove === 'dolly_out'
      ? 'pull'
      : rawMove === 'static'
        ? 'still'
        : rawMove;

  const onId = camSpec.on || activeSpecs[0]?.id;
  const targetActor = onId && ACTORS[onId] ? ACTORS[onId] : null;
  let anchor = new THREE.Vector3(0, 1.35, 0);
  let fwd = new THREE.Vector3(0, 0, 1);

  if (targetActor) {
    targetActor.vrm.scene.updateMatrixWorld(true);
    const head = getHeadWorld(targetActor);
    const feet = targetActor.vrm.scene.position.clone();
    anchor = preset === 'close' ? head.clone().add(new THREE.Vector3(0, -0.02, 0)) : feet.clone().lerp(head, 0.72);
    fwd = getForwardWorld(targetActor);
  }

  let dist = 1.75;
  let fov = 37;
  if (preset === 'establishing') { dist = 4.2; fov = 46; }
  else if (preset === 'wide') { dist = 2.95; fov = 43; }
  else if (preset === 'medium') { dist = 1.75; fov = 37; }
  else if (preset === 'close') { dist = 0.92; fov = 32; }
  else if (preset === 'deep') { dist = 2.25; fov = 44; }
  else if (preset === 'ots') { dist = 1.48; fov = 35; }
  else if (preset === 'pov' && targetActor) {
    const head = getHeadWorld(targetActor);
    const pFrom = head.clone().add(fwd.clone().multiplyScalar(0.16)).add(new THREE.Vector3(0, 0.04, 0));
    const pTgt = head.clone().add(fwd.clone().multiplyScalar(1.8));
    const clampedFrom = clampCameraToRoom([pFrom.x, pFrom.y, pFrom.z], inst?.data);
    return {
      from: { pos: clampedFrom, target: [pTgt.x, pTgt.y, pTgt.z], fov: 50 },
      to: { pos: clampedFrom, target: [pTgt.x, pTgt.y, pTgt.z], fov: 48 },
      tilt: camSpec.tilt ?? 0,
      moveCurve: 'smooth',
      targetActorId: targetActor.id,
    };
  }
  fov = resolveCamFov(camSpec, fov);

  let yOff = 0.04;
  if (angle === 'low') yOff = -0.58;
  else if (angle === 'high') yOff = 0.78;

  const sideSign = camSpec.side === 'left' ? -1 : 1;
  const right = new THREE.Vector3(-fwd.z, 0, fwd.x).normalize();

  // Rule-of-thirds / lead room offset so subject is off-center looking into the frame
  if (targetActor && (preset === 'medium' || preset === 'wide' || preset === 'close')) {
    anchor.add(right.clone().multiplyScalar(dist * 0.07 * -sideSign));
  }

  const baseDir = fwd.clone().multiplyScalar(dist).add(right.clone().multiplyScalar(dist * 0.24 * sideSign));
  let basePos = anchor.clone().add(baseDir).add(new THREE.Vector3(0, yOff, 0));

  // Multi-subject framing when camSpec.subjects names >= 2 actors/props
  if (Array.isArray(camSpec.subjects) && camSpec.subjects.length >= 2) {
    const subjEntries = [];
    for (const sid of camSpec.subjects) {
      if (ACTORS[sid]) {
        ACTORS[sid].vrm.scene.updateMatrixWorld(true);
        const h = getHeadWorld(ACTORS[sid]);
        const f = ACTORS[sid].vrm.scene.position;
        const fw = getForwardWorld(ACTORS[sid]);
        subjEntries.push({ id: sid, head: [h.x, h.y, h.z], feet: [f.x, f.y, f.z], forward: [fw.x, fw.y, fw.z] });
      } else if (inst?.byId?.[sid]) {
        const it = inst.byId[sid];
        subjEntries.push({
          id: sid,
          head: [it.centerX, it.worldMaxY, it.centerZ],
          feet: [it.centerX, it.worldMinY, it.centerZ],
          forward: [0, 0, 1],
        });
      }
    }
    if (subjEntries.length >= 2) {
      const framed = computeMultiSubjectFraming(subjEntries, {
        fovDeg: fov,
        aspect: RW / RH,
        angle,
        side: camSpec.side || 'right',
      });
      basePos.set(framed.pos[0], framed.pos[1], framed.pos[2]);
      anchor.set(framed.target[0], framed.target[1], framed.target[2]);
      dist = framed.dist;
      baseDir.copy(basePos).sub(anchor);
    }
  }

  // Real 3D OTS framing: place camera just behind the interlocutor's shoulder
  let isOtsBehindOver = false;
  if (preset === 'ots' && targetActor) {
    const overSpec = camSpec.over
      ? activeSpecs.find((s) => s.id === camSpec.over)
      : activeSpecs.find((s) => s.id !== onId);
    const overActor = overSpec && ACTORS[overSpec.id] ? ACTORS[overSpec.id] : null;
    if (overActor) {
      overActor.vrm.scene.updateMatrixWorld(true);
      const overHead = getHeadWorld(overActor);
      const overDir = overHead.clone().sub(anchor);
      overDir.y = 0;
      if (overDir.lengthSq() > 0.04) {
        overDir.normalize();
        const overRight = new THREE.Vector3(-overDir.z, 0, overDir.x).normalize();
        basePos = overHead
          .clone()
          .add(overDir.multiplyScalar(0.55))
          .add(overRight.multiplyScalar(0.28 * sideSign))
          .add(new THREE.Vector3(0, yOff * 0.45, 0));
        isOtsBehindOver = true;
      }
    }
  }

  const toPos = basePos.clone();
  let toFov = fov;
  let moveCurve = 'smooth';

  if (move === 'push') {
    if (isOtsBehindOver) {
      toPos.lerp(anchor, 0.14).add(right.clone().multiplyScalar(0.10 * sideSign));
      toFov = fov - 6;
    } else {
      toPos.lerp(anchor, 0.38);
      toFov = fov - 4;
    }
  } else if (move === 'pull') {
    toPos.add(baseDir.clone().multiplyScalar(0.42));
    toFov = fov + 4;
  } else if (move === 'pan') {
    toPos.add(right.clone().multiplyScalar(0.65 * sideSign));
  } else if (move === 'whip') {
    basePos.add(right.clone().multiplyScalar(1.25 * sideSign));
    moveCurve = 'whip';
  } else if (move === 'snap') {
    if (isOtsBehindOver) {
      toPos.lerp(anchor, 0.14).add(right.clone().multiplyScalar(0.10 * sideSign));
      toFov = fov - 6;
    } else {
      toPos.lerp(anchor, 0.32);
      toFov = fov - 5;
    }
    moveCurve = 'snap';
  }

  const clampedFrom = clampCameraToRoom([basePos.x, basePos.y, basePos.z], inst?.data);
  const clampedTo = clampCameraToRoom([toPos.x, toPos.y, toPos.z], inst?.data);
  return {
    from: { pos: clampedFrom, target: [anchor.x, anchor.y, anchor.z], fov },
    to: { pos: clampedTo, target: [anchor.x, anchor.y, anchor.z], fov: toFov },
    tilt: camSpec.tilt ?? 0,
    moveCurve,
    targetActorId: targetActor?.id || null,
  };
}

function evalMoveProgress(u, localT, moveCurve) {
  if (moveCurve === 'snap') {
    const raw = Math.max(0, Math.min(1, localT / 0.20));
    const r = raw - 1;
    return 1 + 2.1 * r * r * r + 1.1 * r * r;
  }
  if (moveCurve === 'whip') {
    const raw = Math.max(0, Math.min(1, localT / 0.28));
    return 1 - Math.pow(1 - raw, 3);
  }
  return u * u * (3 - 2 * u);
}

function resolveFollowActorCamera(camSpec, cut, tSec, inst, activeSpecs) {
  const followCfg = typeof camSpec.followActor === 'string'
    ? { actor: camSpec.followActor }
    : (camSpec.followActor || {});
  const actorId = followCfg.actor || camSpec.on || activeSpecs[0]?.id;
  const actor = actorId && ACTORS[actorId] ? ACTORS[actorId] : null;
  const baseSpec = activeSpecs.find((s) => s.id === actorId) || (cut.actors || []).find((a) => a.id === actorId);

  const offset = Array.isArray(followCfg.offset) && followCfg.offset.length >= 3
    ? followCfg.offset
    : [1.25, 0.32, 2.25];
  const omega = Number(followCfg.stiffness ?? 5.8);
  const lookHeight = Number(followCfg.lookHeight ?? 1.28);
  const fov = resolveCamFov(followCfg, resolveCamFov(camSpec, 38));

  const sampleTargetAt = (ts) => {
    const dur = Math.max(0.1, cut.endSec - cut.startSec);
    const frac = Math.max(0, Math.min(1, (ts - cut.startSec) / dur));
    if (baseSpec?.route?.length) {
      const p = sampleNavRoute(baseSpec.route, frac);
      return [p.x, 0, p.z];
    }
    if (baseSpec?.action === 'walk_navmesh' && inst?.data?.nav?.path?.length) {
      const p = sampleNavMeshPath(inst.data.nav.path, frac);
      return [p.x, 0, p.z];
    }
    if (
      (baseSpec?.action === 'walk_line' || baseSpec?.action === 'walk_to') &&
      Array.isArray(baseSpec.from) &&
      Array.isArray(baseSpec.to || baseSpec.walkTo)
    ) {
      const dest = baseSpec.to || baseSpec.walkTo;
      return [
        baseSpec.from[0] + (dest[0] - baseSpec.from[0]) * frac,
        0,
        baseSpec.from[1] + (dest[1] - baseSpec.from[1]) * frac,
      ];
    }
    if (actor) {
      const p = actor.vrm.scene.position;
      return [p.x, p.y, p.z];
    }
    return [0, 0, 0];
  };

  const dt = 1 / 30;
  const elapsed = Math.max(0, tSec - cut.startSec);
  const steps = Math.min(240, Math.max(1, Math.round(elapsed / dt)));
  const startBase = sampleTargetAt(cut.startSec);
  let camPos = [startBase[0] + offset[0], startBase[1] + lookHeight + offset[1], startBase[2] + offset[2]];
  let camVel = [0, 0, 0];
  let lookPos = [startBase[0], startBase[1] + lookHeight, startBase[2]];
  let lookVel = [0, 0, 0];

  for (let i = 1; i <= steps; i++) {
    const ts = cut.startSec + (i / steps) * elapsed;
    const b = sampleTargetAt(ts);
    const desiredCam = [b[0] + offset[0], b[1] + lookHeight + offset[1], b[2] + offset[2]];
    const desiredLook = [b[0], b[1] + lookHeight, b[2]];
    const cStep = stepCriticalSpringVec3(camPos, camVel, desiredCam, omega, elapsed / steps);
    const lStep = stepCriticalSpringVec3(lookPos, lookVel, desiredLook, omega * 1.25, elapsed / steps);
    camPos = cStep.pos;
    camVel = cStep.vel;
    lookPos = lStep.pos;
    lookVel = lStep.vel;
  }

  return {
    pos: clampCameraToRoom(camPos, inst?.data),
    target: lookPos,
    fov,
    tilt: camSpec.tilt ?? 0,
    targetActorId: actorId || null,
  };
}

function collectHoldBodyPoints(actor, isClose = false) {
  if (!actor?.vrm?.scene) return [];
  actor.vrm.scene.updateMatrixWorld(true);
  const head = getHeadWorld(actor);
  const feet = actor.vrm.scene.position;
  const pts = [
    [head.x, head.y + 0.16, head.z],
    [feet.x, feet.y + (head.y - feet.y) * 0.68, feet.z],
  ];
  if (!isClose) {
    pts.push([feet.x, feet.y + (head.y - feet.y) * 0.48, feet.z]);
  }
  for (const bName of ['leftShoulder', 'rightShoulder', 'leftHand', 'rightHand']) {
    const node = actor.vrm.humanoid?.getNormalizedBoneNode?.(bName);
    if (node) {
      const v = new THREE.Vector3();
      node.getWorldPosition(v);
      pts.push([v.x, v.y, v.z]);
    }
  }
  return pts;
}

const LAST_EPISODE_CAM = { pos: [0, 1.5, 3], target: [0, 1.2, 0], fov: 40 };
const ORBIT_OVERRIDE = {
  enabled: false,
  target: new THREE.Vector3(0, 1.2, 0),
  radius: 3.0,
  yaw: 0.35,
  pitch: 0.18,
  fov: 42,
};

function syncOrbitFromLastCam() {
  const dx = LAST_EPISODE_CAM.pos[0] - LAST_EPISODE_CAM.target[0];
  const dy = LAST_EPISODE_CAM.pos[1] - LAST_EPISODE_CAM.target[1];
  const dz = LAST_EPISODE_CAM.pos[2] - LAST_EPISODE_CAM.target[2];
  const radius = Math.max(0.6, Math.hypot(dx, dy, dz));
  ORBIT_OVERRIDE.target.set(LAST_EPISODE_CAM.target[0], LAST_EPISODE_CAM.target[1], LAST_EPISODE_CAM.target[2]);
  ORBIT_OVERRIDE.radius = radius;
  ORBIT_OVERRIDE.pitch = Math.max(-1.25, Math.min(1.25, Math.asin(Math.max(-0.98, Math.min(0.98, dy / radius)))));
  ORBIT_OVERRIDE.yaw = Math.atan2(dx, dz);
  ORBIT_OVERRIDE.fov = LAST_EPISODE_CAM.fov || 42;
}

function applyCameraForCut(cut, u, tSec, inst, activeSpecs, { motionTSec = tSec } = {}) {
  const rawCam = cut.camera || {};
  const camRoot = {
    ...rawCam,
    cam: rawCam.cam || rawCam.preset || cut.cam || cut.preset,
    angle: rawCam.angle || cut.angle,
    side: rawCam.side || cut.side,
    on: rawCam.on || cut.on,
    over: rawCam.over || cut.over,
    move: rawCam.move || cut.move,
    lensMm: rawCam.lensMm ?? cut.lensMm,
    fov: rawCam.fov ?? cut.fov,
  };
  const beats = Array.isArray(camRoot.beats)
    ? camRoot.beats.map((b) => ({ b, t: resolveBeatTime(b, cut.startSec) })).sort((a, b) => a.t - b.t)
    : [];

  let activeCamSpec = camRoot;
  let prevCamSpec = camRoot;
  let beatBlendU = 1;
  let beatShake = null;
  let activeStartSec = cut.startSec;
  let prevStartSec = cut.startSec;

  for (const { b, t } of beats) {
    if (tSec + 1e-4 < t) break;
    prevCamSpec = activeCamSpec;
    prevStartSec = activeStartSec;
    activeCamSpec = { ...camRoot, ...b };
    activeStartSec = t;
    if (b.cut) {
      beatBlendU = 1;
    } else {
      const dur = Math.max(0.05, b.durSec ?? 0.22);
      const rawU = Math.max(0, Math.min(1, (tSec - t) / dur));
      beatBlendU = 1 - Math.pow(1 - rawU, 3);
    }
    if (b.shake) {
      beatShake = { intensity: Number(b.shake), startSec: t, durSec: b.shakeDurSec ?? 0.45 };
    }
  }

  const [sx, sy, sz] = getCameraShakeOffset(cut.vfx, motionTSec, beatShake);
  const useHandheld =
    activeCamSpec.handheld !== false &&
    (activeCamSpec.handheld === true || activeCamSpec.cam === 'close' || activeCamSpec.cam === 'ots');
  const [hx, hy, hRoll] = useHandheld
    ? getHandheldDriftOffset(motionTSec, typeof activeCamSpec.handheld === 'number' ? activeCamSpec.handheld : 1.0)
    : [0, 0, 0];

  let basePosArr;
  let baseTargetArr;
  let baseFov;
  let baseTilt;
  let targetActorId = null;

  if (Array.isArray(activeCamSpec.rail) && activeCamSpec.rail.length >= 2) {
    const sampled = sampleCatmullRomRail(activeCamSpec.rail, u, {
      aspect: RW / RH,
      defaultFov: resolveCamFov(activeCamSpec, 38),
      ease: activeCamSpec.move || 'smooth',
    });
    basePosArr = clampCameraToRoom(sampled.pos, inst?.data);
    baseFov = sampled.fov;
    baseTilt = sampled.tilt;
    targetActorId = activeCamSpec.on || (cut.subject && cut.subject !== 'insert2d' ? cut.subject : null);
    if (sampled.target) {
      baseTargetArr = sampled.target;
    } else if (targetActorId && ACTORS[targetActorId]) {
      ACTORS[targetActorId].vrm.scene.updateMatrixWorld(true);
      const h = getHeadWorld(ACTORS[targetActorId]);
      const f = ACTORS[targetActorId].vrm.scene.position;
      baseTargetArr = [h.x, f.y + (h.y - f.y) * 0.72, h.z];
    } else {
      baseTargetArr = [0, 1.3, 0];
    }
  } else if (activeCamSpec.followActor) {
    const fol = resolveFollowActorCamera(activeCamSpec, cut, motionTSec, inst, activeSpecs);
    basePosArr = fol.pos;
    baseTargetArr = fol.target;
    baseFov = fol.fov;
    baseTilt = fol.tilt;
    targetActorId = fol.targetActorId;
  } else {
    const epCur = resolvePresetCameraEndpoints(activeCamSpec, inst, activeSpecs);
    const epPrev = resolvePresetCameraEndpoints(prevCamSpec, inst, activeSpecs);
    const interpEp = (ep, localT) => {
      const s = evalMoveProgress(u, localT, ep.moveCurve);
      return {
        fov: ep.from.fov + (ep.to.fov - ep.from.fov) * s,
        pos: [
          ep.from.pos[0] + (ep.to.pos[0] - ep.from.pos[0]) * s,
          ep.from.pos[1] + (ep.to.pos[1] - ep.from.pos[1]) * s,
          ep.from.pos[2] + (ep.to.pos[2] - ep.from.pos[2]) * s,
        ],
        target: [
          ep.from.target[0] + (ep.to.target[0] - ep.from.target[0]) * s,
          ep.from.target[1] + (ep.to.target[1] - ep.from.target[1]) * s,
          ep.from.target[2] + (ep.to.target[2] - ep.from.target[2]) * s,
        ],
        tilt: ep.tilt ?? 0,
      };
    };
    const cA = interpEp(epPrev, Math.max(0, tSec - prevStartSec));
    const cB = interpEp(epCur, Math.max(0, tSec - activeStartSec));
    const b = beatBlendU;
    baseFov = cA.fov + (cB.fov - cA.fov) * b;
    basePosArr = [
      cA.pos[0] + (cB.pos[0] - cA.pos[0]) * b,
      cA.pos[1] + (cB.pos[1] - cA.pos[1]) * b,
      cA.pos[2] + (cB.pos[2] - cA.pos[2]) * b,
    ];
    baseTargetArr = [
      cA.target[0] + (cB.target[0] - cA.target[0]) * b,
      cA.target[1] + (cB.target[1] - cA.target[1]) * b,
      cA.target[2] + (cB.target[2] - cA.target[2]) * b,
    ];
    baseTilt = cA.tilt + (cB.tilt - cA.tilt) * b;
    targetActorId = epCur.targetActorId;
  }

  // Optional holdBody auto-reframing (auto-enabled for rail/followActor with targetActor unless disabled)
  const useHoldBody = activeCamSpec.holdBody === true || (
    activeCamSpec.holdBody !== false &&
    Boolean(activeCamSpec.rail || activeCamSpec.followActor) &&
    Boolean(targetActorId && ACTORS[targetActorId])
  );
  if (useHoldBody && targetActorId && ACTORS[targetActorId]) {
    const pts = collectHoldBodyPoints(ACTORS[targetActorId], activeCamSpec.cam === 'close');
    const hb = solveHoldBodyAdjustment({
      pos: basePosArr,
      target: baseTargetArr,
      fovDeg: baseFov,
      aspect: RW / RH,
      points: pts,
      roomData: inst?.data,
      allowDollyBack: !activeCamSpec.from,
    });
    basePosArr = hb.pos;
    baseTargetArr = hb.target;
  }

  camera.fov = baseFov;
  camera.aspect = RW / RH;
  camera.updateProjectionMatrix();
  camera.position.set(basePosArr[0] + sx + hx, basePosArr[1] + sy + hy, basePosArr[2] + sz);
  const lookTarget = new THREE.Vector3(baseTargetArr[0], baseTargetArr[1], baseTargetArr[2]);
  camera.lookAt(lookTarget);

  const tiltDeg = (baseTilt ?? 0) + hRoll;
  if (Math.abs(tiltDeg) > 0.01) {
    camera.rotateZ(THREE.MathUtils.degToRad(tiltDeg));
  }
  camera.updateMatrixWorld(true);

  // Headroom safety guard for preset cameras: keep top of head inside frame
  if (!activeCamSpec.from && !useHoldBody && targetActorId && ACTORS[targetActorId]) {
    const headTop = getHeadWorld(ACTORS[targetActorId]).add(new THREE.Vector3(0, 0.20, 0));
    const ndc = headTop.project(camera);
    if (ndc.y > 0.84) {
      lookTarget.y += (ndc.y - 0.80) * 0.35;
      camera.lookAt(lookTarget);
      if (Math.abs(tiltDeg) > 0.01) {
        camera.rotateZ(THREE.MathUtils.degToRad(tiltDeg));
      }
      camera.updateMatrixWorld(true);
    }
  }

  LAST_EPISODE_CAM.pos = [camera.position.x, camera.position.y, camera.position.z];
  LAST_EPISODE_CAM.target = [lookTarget.x, lookTarget.y, lookTarget.z];
  LAST_EPISODE_CAM.fov = camera.fov;

  return activeCamSpec;
}

function evaluateEpisodeAtFrame(frameIdx) {
  const fps = EPISODE.fps || 30;
  const tSec = frameIdx / fps;
  const cut = findCutAtSec(tSec);
  const cutDur = Math.max(1e-4, cut.endSec - cut.startSec);
  const localT = Math.max(0, tSec - cut.startSec);
  const u = Math.max(0, Math.min(1, localT / cutDur));

  // Dramatic slow-motion warp: only visual motion/physics/camera/VFX use animLocalT/animU/animTSec.
  // Audio, FACIALS lip-sync, beat triggers, and subtitles remain strictly on real wall-clock tSec.
  const speedEnv = evalSpeedEnvelope(cut.speedEnvelope, localT, cutDur);
  const animLocalT = speedEnv.warpedLocalT;
  const animDur = Math.max(1e-4, speedEnv.warpedDur);
  const animU = speedEnv.warpedU;
  const animTSec = cut.startSec + animLocalT;
  const warpedElapsedSince = (startSec) => {
    if (!speedEnv.active) return Math.max(0, tSec - startSec);
    const startLocal = Math.max(0, startSec - cut.startSec);
    const startWarped = evalSpeedEnvelope(cut.speedEnvelope, startLocal, cutDur).warpedLocalT;
    return Math.max(0, animLocalT - startWarped);
  };

  const inst = ROOMS[cut.room] || Object.values(ROOMS)[0];
  for (const group of CUT_PIECES.values()) group.visible = false;
  if (!CUT_PIECES.has(cut.id)) {
    const group = new THREE.Group();
    for (const spec of cut.pieces || []) {
      const piece = createSetPiece(spec);
      if (!piece) continue;
      piece.name = spec.id;
      group.add(piece);
    }
    inst.scene.add(group);
    CUT_PIECES.set(cut.id, group);
  }
  const pieces = CUT_PIECES.get(cut.id);
  pieces.visible = true;
  for (const spec of cut.pieces || []) {
    const piece = pieces.getObjectByName(spec.id);
    if (piece) piece.visible = localT >= (spec.atLocalSec ?? 0);
  }

  ensurePropSavedAndReset(inst);

  // 1. Rapier3D pre-baked physics frame
  if (inst.data.physicsFrames && inst.data.physicsFrames.length) {
    let pIdx = 0;
    if (cut.physicsRange) {
      const [p0, p1] = cut.physicsRange;
      pIdx = Math.round(p0 + (p1 - p0) * animU);
    } else if (typeof cut.physicsFrame === 'number') {
      pIdx = cut.physicsFrame;
    }
    pIdx = Math.max(0, Math.min(inst.data.physicsFrames.length - 1, pIdx));
    const pf = inst.data.physicsFrames[pIdx];
    for (const [id, tr] of Object.entries(pf)) {
      const obj = inst.refs[id];
      if (!obj) continue;
      obj.visible = tr.v !== 0;
      obj.position.set(tr.p[0], tr.p[1], tr.p[2]);
      obj.quaternion.set(tr.q[0], tr.q[1], tr.q[2], tr.q[3]);
    }
  }

  // 2. Room lighting
  let nightMix = 1.0;
  if (cut.lighting === 'night') {
    nightMix = cut.nightRampSec ? Math.min(1, localT / cut.nightRampSec) : (cut.nightMix ?? 1.0);
  }
  applyRoomLighting(inst, cut.lighting || 'day', nightMix, {
    renderer,
    baseExposure: EPISODE.exposure ?? 1.05,
    override: cut.lightingOverride || null,
    tSec,
  });

  // 3. Rigged props (e.g. doors, laptop lids)
  for (const report of DESK_REPORTS.values()) report.visible = false;
  for (const report of HELD_REPORTS.values()) report.visible = false;
  for (const id of cut.deskReports || []) {
    const item = inst.byId[id];
    if (!item) continue;
    const key = `${cut.room}/${id}`;
    if (!DESK_REPORTS.has(key)) {
      const report = createPaperReport();
      report.position.set(item.centerX, item.worldMaxY + 0.004, item.centerZ);
      report.rotation.y = item.rotY;
      inst.scene.add(report);
      DESK_REPORTS.set(key, report);
    }
    DESK_REPORTS.get(key).visible = true;
  }
  for (const p of (cut.props || [])) {
    const obj = inst.refs[p.id];
    if (!obj) continue;
    if (p.fromDeg !== undefined && p.toDeg !== undefined) {
      const deg = p.fromDeg + (p.toDeg - p.fromDeg) * animU;
      setRigPartAdditive(obj, p.part, p.axis || 'y', THREE.MathUtils.degToRad(deg), { absoluteRot: !!p.absoluteRot });
    } else if (p.deg !== undefined) {
      setRigPartAdditive(obj, p.part, p.axis || 'y', THREE.MathUtils.degToRad(p.deg), { absoluteRot: !!p.absoluteRot });
    } else if (p.rad !== undefined) {
      setRigPartAdditive(obj, p.part, p.axis || 'y', p.rad, { absoluteRot: !!p.absoluteRot });
    }
  }

  window.__LAST_IK_REPORTS__ = [];

  // 4. Attach active actors & resolve per-actor beat state
  detachAllActors();
  const baseSpecs = cut.actors || [];
  const activeActors = [];
  for (const baseSp of baseSpecs) {
    const actor = ACTORS[baseSp.id];
    if (!actor) continue;
    inst.scene.add(actor.vrm.scene);
    const resolved = resolveActorSpecAtTime(baseSp, cut.startSec, tSec);
    activeActors.push({ actor, ...resolved });
  }

  // 5. Pose each active actor + morphology + calibrated interaction + beats + micro-motions
  const lipStats = {};
  const INTERACTION_ACTIONS = new Set([
    'phone', 'phone_stand', 'film_camera', 'call_ear', 'text_view',
    'drink_handle', 'carry_body', 'pick_thin_pinch', 'type_discrete_keys',
    'play_two_hands', 'press_button',
  ]);

  for (let ai = 0; ai < activeActors.length; ai++) {
    const { actor, sp, actionLocalT, gestureLocalT, emotionSinceSec, lastBeatSec, beatIndex } = activeActors[ai];
    const warpedActionLocalT = warpedElapsedSince(tSec - actionLocalT);
    const warpedGestureLocalT = warpedElapsedSince(tSec - gestureLocalT);
    const action = sp.action || (sp.walkTo ? 'walk_to' : 'stand');
    let rightArmBusy = !!(sp.report || sp.heldPiece);
    let isSeated = false;

    if (sp.bodyBuild || actor.defaultBodyBuild) {
      applyBodyMorphology(actor, sp.bodyBuild || actor.defaultBodyBuild);
    }

    if (action === 'walk_navmesh') {
      const fromU = sp.fromU ?? 0;
      const toU = sp.toU ?? 1;
      const navU = fromU + (toU - fromU) * animU;
      const wp = sampleNavMeshPath(inst.data.nav?.path, navU);
      applyWalkingStep(actor, [wp.x, 0, wp.z], wp.yaw, navU * Math.PI * (sp.cycles ?? 5.0), sp.speed ?? 0.78);
    } else if (action === 'walk_to' && sp.route?.length) {
      const walkStart = sp.fromSec ?? tSec - actionLocalT;
      const duration = Math.max(0.25, sp.durSec ?? animDur);
      const progress = THREE.MathUtils.clamp(warpedElapsedSince(walkStart) / duration, 0, 1);
      const wp = sampleNavRoute(sp.route, progress);
      const yaw = sp.yaw ?? wp.yaw;
      if (progress === 1 || sp.route.length === 1) {
        setRelaxedStandingPose(actor, [wp.x, 0, wp.z], yaw, animTSec);
      } else {
        applyWalkingStep(actor, [wp.x, 0, wp.z], yaw, progress * Math.PI * (sp.cycles ?? 3.2), sp.speed ?? 0.82);
      }
    } else if (action === 'walk_line' || (action === 'walk_to' && sp.walkTo)) {
      const p0 = sp.from || [sp.pos?.[0] ?? 0, sp.pos?.[2] ?? 0];
      const rawDest = sp.walkTo || sp.to || [0, 0.5];
      let p1 = [0, 0.5];
      if (Array.isArray(rawDest) && rawDest.length >= 2) {
        p1 = rawDest;
      } else if (typeof rawDest === 'string' && inst.byId?.[rawDest]) {
        p1 = [inst.byId[rawDest].centerX, inst.byId[rawDest].centerZ];
      } else if (rawDest && typeof rawDest === 'object' && typeof rawDest.anchor === 'string' && inst.byId?.[rawDest.anchor]) {
        const off = rawDest.offset || [0, 0];
        p1 = [inst.byId[rawDest.anchor].centerX + (off[0] || 0), inst.byId[rawDest.anchor].centerZ + (off[1] || 0)];
      }
      const walkStart = sp.fromSec ?? tSec - actionLocalT;
      const walkDur = Math.max(0.25, sp.durSec ?? animDur);
      const wu = Math.max(0, Math.min(1, warpedElapsedSince(walkStart) / walkDur));
      const x = p0[0] + (p1[0] - p0[0]) * wu;
      const z = p0[1] + (p1[1] - p0[1]) * wu;
      const yaw = sp.yaw ?? Math.atan2(p1[0] - p0[0], p1[1] - p0[1]);
      if (sp.plantFeet) {
        const braking = Math.max(0, (wu - 0.72) / 0.28);
        const progress = wu + 0.28 * braking * braking * (1 - braking);
        const settle = THREE.MathUtils.smoothstep(warpedElapsedSince(walkStart) - walkDur, 0, sp.settleSec ?? 0.20);
        applyPlantedWalk(actor, p0, p1, yaw, progress, settle);
      } else if (wu >= 0.999 && sp.stopAction !== 'walk') {
        setRelaxedStandingPose(actor, [x, 0, z], yaw, animTSec);
      } else {
        applyWalkingStep(actor, [x, 0, z], yaw, wu * Math.PI * (sp.cycles ?? 3.2), sp.speed ?? 0.82);
      }
    } else if (action === 'seat' || action === 'phone') {
      isSeated = true;
      const item = sp.seatItem ? inst.byId[sp.seatItem] : null;
      const seat = inst.data.sockets?.seats?.find((socket) => socket.id === sp.seatItem);
      const pos = sp.pos || (seat ? [seat.x, 0, seat.z] : item ? [item.centerX, 0, item.centerZ] : [0, 0, 0]);
      const yaw = sp.yaw ?? seat?.rotY ?? item?.rotY ?? 0;
      if (sp.seatItem && sp.chairYaw !== undefined && inst.refs[sp.seatItem]) {
        inst.refs[sp.seatItem].rotation.y = sp.chairYaw;
      }
      applySeatedOnChair(actor, pos, yaw, animTSec, {
        seatHeight: sp.seatHeight ?? seat?.y ?? 0.44,
        forwardOffset: sp.forwardOffset ?? 0.05,
      });

      if (action === 'phone') {
        rightArmBusy = true;
        inst.scene.add(HAND_PHONE);
        HAND_PHONE.visible = true;
        const phoneAction = (sp.switchAtFrac !== undefined && u >= sp.switchAtFrac)
          ? (sp.secondPhoneAction || 'text_view')
          : (sp.phoneAction || 'call_ear');
        const resPhone = solveCalibratedInteraction(actor, {
          action: phoneAction,
          mesh: HAND_PHONE,
          yaw,
          basePos: [pos[0], 0, pos[2]],
          hand: sp.hand || 'right',
          localT: warpedActionLocalT,
          durationSec: Math.max(1.2, animDur),
        });
        window.__LAST_PHONE_SOLVE__ = { action: phoneAction, feasible: resPhone.feasible, state: resPhone.state };
      }
    } else {
      const pos = sp.pos || [0, 0, 0];
      let yaw = sp.yaw ?? 0;
      if (sp.faceActor && ACTORS[sp.faceActor]) {
        const otherSpec = baseSpecs.find((s) => s.id === sp.faceActor);
        const otherItem = otherSpec?.seatItem ? inst.byId[otherSpec.seatItem] : null;
        const ox = otherSpec?.pos?.[0] ?? otherItem?.centerX ?? 0;
        const oz = otherSpec?.pos?.[2] ?? otherItem?.centerZ ?? 0;
        yaw = Math.atan2(ox - pos[0], oz - pos[2]);
      }

      if (action === 'floor') {
        isSeated = true;
        applyFloorSitPose(actor, pos, yaw, animTSec);
      } else if (action === 'lie') {
        isSeated = true;
        applyLyingPose(actor, pos, yaw, animTSec, { height: sp.lieHeight ?? 0.52 });
      } else if (action === 'kneel') {
        isSeated = true;
        applyKneelPose(actor, pos, yaw, animTSec);
      } else if (action === 'crouch') {
        applyCrouchPose(actor, pos, yaw, animTSec);
      } else {
        setRelaxedStandingPose(actor, pos, yaw, animTSec);
      }

      if (INTERACTION_ACTIONS.has(action)) {
        rightArmBusy = true;
        const intAction = sp.phoneAction || (action === 'phone_stand' ? 'text_view' : action);
        const isPhone = intAction === 'call_ear' || intAction === 'text_view' || intAction === 'film_camera';
        const propMesh = sp.holdPropId && inst.refs[sp.holdPropId]
          ? inst.refs[sp.holdPropId]
          : isPhone
            ? HAND_PHONE
            : HAND_MUG;
        if (propMesh) {
          inst.scene.add(propMesh);
          propMesh.visible = true;
        }
        const resInt = solveCalibratedInteraction(actor, {
          action: intAction,
          mesh: propMesh,
          yaw,
          basePos: [pos[0], 0, pos[2]],
          hand: sp.hand || 'right',
          localT: warpedActionLocalT,
          durationSec: Math.max(1.2, animDur),
        });
        if (isPhone) {
          window.__LAST_PHONE_SOLVE__ = { action: intAction, feasible: resInt.feasible, state: resInt.state };
        }
      } else if (action === 'bend_inspect') {
        const spn = actor.vrm.humanoid.getNormalizedBoneNode('spine');
        const chs = actor.vrm.humanoid.getNormalizedBoneNode('chest');
        if (spn) spn.rotation.x += 0.42;
        if (chs) chs.rotation.x += 0.25;
      }
    }

    // Optional binary .vrma / Mixamo gesture (supports fullBody + crossfade)
    if (sp.gesture && GESTURES[sp.gesture] && (!rightArmBusy || sp.report)) {
      applyVrmaGesture(actor, sp.gesture, GESTURES[sp.gesture], warpedGestureLocalT, {
        loop: sp.gestureLoop !== false,
        weight: sp.gestureWeight ?? 1.0,
        fullBody: !!sp.gestureFullBody,
        skipRightArm: rightArmBusy,
        blendInSec: sp.gestureBlendSec ?? 0.14,
      });
    }

    // Permanent natural micro-movements + relaxed finger curl
    applyIdleMicroMotion(actor, animTSec, {
      intensity: sp.microIntensity ?? 1.0,
      listening: !!sp.listening,
      seed: ai + 1,
      isSeated,
      skipHands: rightArmBusy || !!sp.handL || !!sp.handR,
    });

    if (lastBeatSec !== null && tSec - lastBeatSec <= 0.38) {
      applyBeatRecoil(actor, warpedElapsedSince(lastBeatSec), {
        intensity: sp.beatRecoil ?? 1.0,
        isSeated,
        direction: beatIndex % 2 === 0 ? 1 : -1,
      });
    }

    if (sp.handL) applyHandPreset(actor, 'left', sp.handL);
    if (sp.handR) applyHandPreset(actor, 'right', sp.handR);

    // Facial acting + STRICT dialogue-only lip-sync + beat emotion overrides
    const ft = FACIALS[actor.id];
    if (ft) {
      const ovEmo = sp.emotion
        ? { emotion: sp.emotion, intensity: sp.emotionIntensity ?? 1.0, sinceSec: emotionSinceSec }
        : null;
      lipStats[actor.id] = ft.apply(actor.vrm, tSec, ovEmo);
      if (lipStats[actor.id].speakingEnergy > 0.05 && !sp.gesture) {
        applyTalkingGestures(actor, tSec, lipStats[actor.id].speakingEnergy * 0.72, { rightArmBusy });
      }
    }

    if (sp.eyes) applyEyeGaze(actor, sp.eyes);

    // Generic held prop (from room refs) + optional release trajectory
    if (sp.holdPropId && inst.refs[sp.holdPropId] && !INTERACTION_ACTIONS.has(action)) {
      const pm = inst.refs[sp.holdPropId];
      attachHeldPropToHand(actor, pm, sp.hand || 'right', sp.holdOffset || [0, 0.02, 0.03]);
      if (sp.release) {
        evaluatePropRelease(pm, pm.position.clone(), sp.release, tSec);
      }
    }

    if (sp.boneOffsets) applyBoneOffsets(actor, sp.boneOffsets);
    resolveArmTorsoSelfCollision(actor, { allowCrossed: sp.gesture === 'crossed_arms_annoyed' || !!sp.allowCrossed });

    // Wave-3 analytical 2-bone IK + prop hand-lock + foot grounding
    if (sp.ik && typeof sp.ik === 'object') {
      const ramp = sp.ik.reachInSec
        ? Math.max(0, Math.min(1, localT / Math.max(0.05, Number(sp.ik.reachInSec))))
        : 1.0;
      for (const limb of ['leftArm', 'rightArm', 'leftLeg', 'rightLeg']) {
        const limbSpec = sp.ik[limb];
        if (!limbSpec) continue;
        const targetPos = resolveIkTargetPos(limbSpec.target ?? limbSpec, inst);
        if (!targetPos) continue;
        const off = Array.isArray(limbSpec.offset) ? limbSpec.offset : [0, 0, 0];
        const finalTarget = [
          targetPos[0] + (Number(off[0]) || 0),
          targetPos[1] + (Number(off[1]) || 0),
          targetPos[2] + (Number(off[2]) || 0),
        ];
        const res = solveVrmLimbIk(THREE, actor, limb, finalTarget, {
          poleHint: limbSpec.poleHint || null,
          weight: (limbSpec.weight ?? 1.0) * ramp,
          keepEndRot: limb.includes('Leg'),
        });
        if (res) {
          window.__LAST_IK_REPORTS__ = window.__LAST_IK_REPORTS__ || [];
          window.__LAST_IK_REPORTS__.push({
            actorId: actor.id,
            limb,
            targetPos: finalTarget,
            endWorld: res.endWorld,
            reachGapM: res.reachGapM,
          });
        }
        if (limbSpec.carryProp && inst.refs[limbSpec.carryProp]) {
          const propObj = inst.refs[limbSpec.carryProp];
          lockPropToVrmHand(THREE, actor, limb === 'leftArm' ? 'left' : 'right', propObj, {
            offset: limbSpec.carryOffset || [0, 0.02, 0.04],
            rotOffset: limbSpec.carryRot || [0, 0, 0],
          });
        }
      }
      if (sp.ik.groundFeet === true && !['seat', 'phone', 'floor', 'lie', 'kneel', 'sit_chair', 'sit_floor', 'lie_bed'].includes(action)) {
        groundVrmFeet(THREE, actor, { floorY: sp.pos?.[1] ?? 0 });
      }
    }
    if (sp.report) {
      if (!HELD_REPORTS.has(sp.id)) HELD_REPORTS.set(sp.id, createPaperReport());
      const heldReport = HELD_REPORTS.get(sp.id);
      inst.scene.add(heldReport);
      poseHeldReport(actor, heldReport, sp.report);
    }
    if (sp.heldPiece) {
      const piece = pieces.getObjectByName(sp.heldPiece.id);
      if (piece) poseHeldPiece(actor, piece, sp.heldPiece.grip, sp.heldPiece.yaw);
    }
    applyCharacterFx(actor, sp.charFx || [], animTSec);
  }

  // 5b. Optional 2-character animated handover or duo interaction
  if (window.__HAND_ENVELOPE__) window.__HAND_ENVELOPE__.visible = false;
  const { cut: sourceCut, transfer } = handoverTrack(EPISODE.cuts, cut);
  if (transfer && ACTORS[transfer.donor] && ACTORS[transfer.receiver]) {
    if (!window.__HAND_ENVELOPE__) {
      window.__HAND_ENVELOPE__ = createPaperReport();
    }
    inst.scene.add(window.__HAND_ENVELOPE__);
    const startSec = resolveBeatTime(transfer, sourceCut.startSec);
    solveCalibratedHandover(ACTORS[transfer.donor], ACTORS[transfer.receiver], window.__HAND_ENVELOPE__, {
      localT: warpedElapsedSince(startSec),
      durationSec: transfer.durSec ?? sourceCut.endSec - startSec,
      receiverHold: transfer.receiverHold,
      releaseDonor: transfer.releaseDonor,
      staged: transfer.atWord !== undefined || transfer.atLocalSec !== undefined || transfer.atSec !== undefined ||
        EPISODE.cuts.some((candidate) => candidate.handover?.continueFrom === sourceCut.id),
    });
  }
  if (cut.duo && ACTORS[cut.duo.a] && ACTORS[cut.duo.b]) {
    const duoStart = resolveBeatTime(cut.duo, cut.startSec);
    if (tSec >= duoStart) {
      solveDuoInteraction(ACTORS[cut.duo.a], ACTORS[cut.duo.b], cut.duo.action || 'handshake', warpedElapsedSince(duoStart), cut.duo.durSec ?? Math.max(0.8, cut.endSec - duoStart));
    }
  }

  // 5b2. Practical cut lights (spot / point with actor/prop tracking & deterministic flicker)
  const resolveLightPos = (p) => {
    if (Array.isArray(p) && p.length >= 3) return p;
    if (p && typeof p === 'object' && p.actor && ACTORS[p.actor]) {
      const actor = ACTORS[p.actor];
      actor.vrm.scene.updateMatrixWorld(true);
      const head = getHeadWorld(actor);
      const fwd = getForwardWorld(actor);
      const right = new THREE.Vector3(-fwd.z, 0, fwd.x).normalize();
      const off = p.offset || [0, -0.1, 0.32];
      const world = head.clone()
        .add(right.multiplyScalar(Number(off[0]) || 0))
        .add(new THREE.Vector3(0, Number(off[1]) || 0, 0))
        .add(fwd.multiplyScalar(Number(off[2]) || 0));
      return [world.x, world.y, world.z];
    }
    return [0, 1.6, 0];
  };
  const resolveLightAim = (a) => {
    if (Array.isArray(a) && a.length >= 3) return a;
    if (typeof a === 'string') {
      if (ACTORS[a]) {
        const h = getHeadWorld(ACTORS[a]);
        return [h.x, h.y, h.z];
      }
      if (inst.byId?.[a]) {
        const it = inst.byId[a];
        return [it.centerX, (it.worldMinY + it.worldMaxY) * 0.5, it.centerZ];
      }
    }
    return [0, 1.2, 0];
  };
  applyCutPracticalLights(inst, cut.lights || [], tSec, {
    resolvePos: resolveLightPos,
    resolveAim: resolveLightAim,
  });

  // Apply camera after actors are posed so preset framing ("close", "ots", etc.) tracks real head/body pos
  const activeCamSpec = applyCameraForCut(cut, animU, tSec, inst, baseSpecs, { motionTSec: animTSec });

  // 5c. 3D scene VFX particles
  applySceneVfx3D(inst.scene, cut.vfx || [], animTSec);

  // 6. Second pass: head lookAt + VRM update
  for (const { actor } of activeActors) actor.vrm.scene.updateMatrixWorld(true);
  for (const { actor, sp } of activeActors) {
    if (!sp.lookAt) continue;
    let tgt = null;
    if (sp.lookAt === 'camera') {
      tgt = [camera.position.x, camera.position.y, camera.position.z];
    } else if (sp.lookAt === 'phone' && HAND_PHONE?.visible) {
      tgt = [HAND_PHONE.position.x, HAND_PHONE.position.y, HAND_PHONE.position.z];
    } else if (Array.isArray(sp.lookAt)) {
      tgt = sp.lookAt;
    } else if (ACTORS[sp.lookAt]) {
      const h = getHeadWorld(ACTORS[sp.lookAt]);
      tgt = [h.x, h.y, h.z];
    } else if (typeof sp.lookAt === 'string' && inst.byId?.[sp.lookAt]) {
      const it = inst.byId[sp.lookAt];
      tgt = [it.centerX, (it.worldMinY + it.worldMaxY) * 0.5, it.centerZ];
    }
    if (tgt) applyHeadLookAt(actor, tgt, sp.lookWeight ?? 0.72);
  }

  const cutChanged = cut.id !== LAST_CUT_ID;
  LAST_CUT_ID = cut.id;
  for (const { actor } of activeActors) {
    actor.vrm.update((1 / fps) * speedEnv.speedScale);
    if (cutChanged) actor.vrm.springBoneManager?.reset();
    actor.vrm.scene.updateMatrixWorld(true);
  }

  return { inst, cut, tSec, lipStats, activeActors, activeCamSpec };
}

let pipCanvas = null;
let pipCtx = null;

function renderPipSceneCanvas(pipSpec, parentCut, u, tSec) {
  if (!pipSpec || !pipSpec.room || !ROOMS[pipSpec.room]) return null;
  const inst = ROOMS[pipSpec.room];
  const fps = EPISODE.fps || 30;
  const cutDur = Math.max(1e-4, parentCut.endSec - parentCut.startSec);

  applyRoomLighting(inst, pipSpec.lighting || 'day', pipSpec.nightMix ?? 1.0, {
    renderer,
    baseExposure: EPISODE.exposure ?? 1.05,
    override: pipSpec.lightingOverride || null,
    tSec,
  });

  detachAllActors();
  const baseSpecs = pipSpec.actors || [];
  const activeActors = [];
  for (const baseSp of baseSpecs) {
    const actor = ACTORS[baseSp.id];
    if (!actor) continue;
    inst.scene.add(actor.vrm.scene);
    const resolved = resolveActorSpecAtTime(baseSp, parentCut.startSec, tSec);
    activeActors.push({ actor, ...resolved });
  }

  for (let ai = 0; ai < activeActors.length; ai++) {
    const { actor, sp, actionLocalT, gestureLocalT, emotionSinceSec, lastBeatSec, beatIndex } = activeActors[ai];
    const action = sp.action || 'stand';
    const pos = sp.pos || [0, 0, 0];
    const yaw = sp.yaw ?? 0;
    let rightArmBusy = false;

    if (sp.bodyBuild || actor.defaultBodyBuild) {
      applyBodyMorphology(actor, sp.bodyBuild || actor.defaultBodyBuild);
    }

    setRelaxedStandingPose(actor, pos, yaw, tSec);
    if (action === 'film_camera' || action === 'call_ear' || action === 'text_view') {
      rightArmBusy = true;
      inst.scene.add(HAND_PHONE);
      HAND_PHONE.visible = true;
      solveCalibratedInteraction(actor, {
        action,
        mesh: HAND_PHONE,
        yaw,
        basePos: [pos[0], 0, pos[2]],
        hand: sp.hand || 'right',
        localT: actionLocalT,
        durationSec: Math.max(1.2, cutDur),
      });
    }

    if (sp.gesture && GESTURES[sp.gesture] && !rightArmBusy) {
      applyVrmaGesture(actor, sp.gesture, GESTURES[sp.gesture], gestureLocalT, {
        loop: sp.gestureLoop !== false,
        weight: sp.gestureWeight ?? 1.0,
        fullBody: !!sp.gestureFullBody,
      });
    }

    applyIdleMicroMotion(actor, tSec, { intensity: sp.microIntensity ?? 1.0, seed: ai + 7 });
    const ft = FACIALS[actor.id];
    if (ft) {
      const ovEmo = sp.emotion
        ? { emotion: sp.emotion, intensity: sp.emotionIntensity ?? 1.0, sinceSec: emotionSinceSec }
        : null;
      ft.apply(actor.vrm, tSec, ovEmo);
    }
    if (sp.boneOffsets) applyBoneOffsets(actor, sp.boneOffsets);
    resolveArmTorsoSelfCollision(actor);
    applyCharacterFx(actor, sp.charFx || [], tSec);
  }

  const fakeCut = { startSec: parentCut.startSec, endSec: parentCut.endSec, camera: pipSpec.camera || {} };
  applyCameraForCut(fakeCut, u, tSec, inst, baseSpecs);
  applySceneVfx3D(inst.scene, pipSpec.vfx || [], tSec);

  for (const { actor } of activeActors) actor.vrm.scene.updateMatrixWorld(true);
  for (const { actor, sp } of activeActors) {
    if (sp.lookAt === 'camera') {
      applyHeadLookAt(actor, [camera.position.x, camera.position.y, camera.position.z], sp.lookWeight ?? 0.72);
    }
    actor.vrm.update(1 / fps);
    actor.vrm.springBoneManager?.reset();
    actor.vrm.scene.updateMatrixWorld(true);
  }

  composer.render(renderer, inst.scene, camera, 1.85, 0.12, {
    dofStrength: pipSpec.dof ?? 0.0,
    focusDepth: 0.92,
    look: pipSpec.look || 'vibrant',
  });

  if (!pipCanvas) {
    pipCanvas = document.createElement('canvas');
    pipCanvas.width = RW;
    pipCanvas.height = RH;
    pipCtx = pipCanvas.getContext('2d');
  }
  pipCtx.clearRect(0, 0, RW, RH);
  pipCtx.drawImage(glCanvas, 0, 0, RW, RH);
  drawCharacterFx2D(pipCtx, activeActors, camera, tSec, RW, RH);
  if (pipSpec.vfx && pipSpec.vfx.length) {
    drawPostVfx2D(pipCtx, pipSpec.vfx, tSec, parentCut.startSec, RW, RH);
  }
  return pipCanvas;
}

function renderFrameToOutCanvas(frameIdx, { allowOrbit = false } = {}) {
  const fps = EPISODE.fps || 30;
  const tSecPre = frameIdx / fps;
  const preCut = findCutAtSec(tSecPre);
  const preDur = Math.max(1e-4, preCut.endSec - preCut.startSec);
  const preU = Math.max(0, Math.min(1, (tSecPre - preCut.startSec) / preDur));

  const pipSpec = preCut.overlay?.phoneScene || (preCut.overlays || []).find((o) => o?.phoneScene)?.phoneScene || null;
  const renderedPip = pipSpec ? renderPipSceneCanvas(pipSpec, preCut, preU, tSecPre) : null;

  const { inst, cut, tSec, lipStats, activeActors, activeCamSpec } = evaluateEpisodeAtFrame(frameIdx);
  if (allowOrbit && ORBIT_OVERRIDE.enabled) {
    const cp = Math.cos(ORBIT_OVERRIDE.pitch);
    camera.fov = ORBIT_OVERRIDE.fov;
    camera.aspect = RW / RH;
    camera.updateProjectionMatrix();
    camera.position.set(
      ORBIT_OVERRIDE.target.x + ORBIT_OVERRIDE.radius * cp * Math.sin(ORBIT_OVERRIDE.yaw),
      ORBIT_OVERRIDE.target.y + ORBIT_OVERRIDE.radius * Math.sin(ORBIT_OVERRIDE.pitch),
      ORBIT_OVERRIDE.target.z + ORBIT_OVERRIDE.radius * cp * Math.cos(ORBIT_OVERRIDE.yaw)
    );
    camera.lookAt(ORBIT_OVERRIDE.target);
    camera.updateMatrixWorld(true);
  }
  const camType = activeCamSpec?.cam || cut.camera?.cam || '';
  const dofStrength = cut.dof ?? (camType === 'close' || camType === 'ots' || camType === 'deep' ? 0.55 : 0.0);
  const lookMode = cut.look || EPISODE.look || 'vibrant';

  composer.render(renderer, inst.scene, camera, 1.85, 0.12, { dofStrength, focusDepth: 0.92, look: lookMode });

  octx.clearRect(0, 0, MW, MH);
  octx.drawImage(glCanvas, 0, 0, MW, MH);

  const fgKind = cut.foreground ?? (camType === 'deep' ? 'doorframe' : 'none');
  drawForegroundDepth2D(octx, fgKind, preU, MW, MH);

  // Screen-space 2D character accents (eliminates hair clipping)
  drawCharacterFx2D(octx, activeActors, camera, tSec, MW, MH);

  if (cut.vfx && cut.vfx.length) {
    drawPostVfx2D(octx, cut.vfx, tSec, cut.startSec, MW, MH);
  }
  if (cut.overlay || (cut.overlays && cut.overlays.length)) {
    drawOverlays2D(octx, cut, tSec, MW, MH, { pipCanvas: renderedPip });
  }

  const isDialogue = Object.values(lipStats).some((st) => st && st.authorized);
  if (EPISODE.subtitles !== false && WORDS.length) {
    drawSyncedSubtitles(octx, WORDS, tSec, MW, MH, isDialogue);
  }
  return { inst, cut, tSec, lipStats };
}

window.renderEpisodeFrame = function (frameIdx) {
  renderFrameToOutCanvas(frameIdx);
  return outCanvas.toDataURL('image/jpeg', 0.92);
};

const lightingProbeCanvas = document.createElement('canvas');
const lightingProbeCtx = lightingProbeCanvas.getContext('2d', { willReadFrequently: true });

function projectActorPixelBox(actor, cam, width, height) {
  if (!actor?.vrm?.scene) return null;
  actor.vrm.scene.updateMatrixWorld(true);
  const head = getHeadWorld(actor);
  const feet = actor.vrm.scene.position.clone();
  const torso = feet.clone().lerp(head, 0.55);
  const h = actor.heightM || 1.65;
  const sideOffset = h * 0.22;
  const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion).multiplyScalar(sideOffset);

  const pts = [
    head.clone().add(new THREE.Vector3(0, 0.16, 0)),
    feet.clone(),
    torso.clone().add(camRight),
    torso.clone().sub(camRight),
  ];

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let inFront = false;
  for (const p of pts) {
    const ndc = p.clone().project(cam);
    if (ndc.z >= -1 && ndc.z <= 1) inFront = true;
    const px = (ndc.x * 0.5 + 0.5) * width;
    const py = (-ndc.y * 0.5 + 0.5) * height;
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }
  if (!inFront || maxX < 0 || maxY < 0 || minX >= width || minY >= height) return null;
  return {
    id: actor.id,
    x0: Math.max(0, minX),
    y0: Math.max(0, minY),
    x1: Math.min(width - 1, maxX),
    y1: Math.min(height - 1, maxY),
  };
}

function probeOutCanvasLighting(cut, cam) {
  const pw = Math.min(270, MW);
  const ph = Math.max(16, Math.round(pw * (MH / MW)));
  if (lightingProbeCanvas.width !== pw || lightingProbeCanvas.height !== ph) {
    lightingProbeCanvas.width = pw;
    lightingProbeCanvas.height = ph;
  }
  lightingProbeCtx.drawImage(outCanvas, 0, 0, pw, ph);
  const imgData = lightingProbeCtx.getImageData(0, 0, pw, ph);
  const boxes = [];
  for (const a of cut?.actors || []) {
    if (!ACTORS[a.id]) continue;
    const box = projectActorPixelBox(ACTORS[a.id], cam, pw, ph);
    if (box) boxes.push(box);
  }
  const stats = measureFrameLighting(imgData.data, pw, ph, boxes);
  const diag = evaluateLightingDiagnostics(stats, {
    lighting: cut?.lighting || 'day',
    isInsert2d: cut?.subject === 'insert2d',
  });
  return { stats, diag };
}

window.renderEpisodeBoard = function () {
  const cuts = EPISODE.cuts || [];
  const fps = EPISODE.fps || 30;
  const isLandscape = MW > MH;
  const cols = isLandscape ? 3 : 4;
  const rows = Math.max(1, Math.ceil(cuts.length / cols));
  const cw = isLandscape ? 540 : 400;
  const ch = Math.round(cw * (MH / MW));
  const pad = 26, gap = 20, hh = 92, lh = 38;

  const sheet = document.createElement('canvas');
  sheet.width = pad * 2 + cols * cw + (cols - 1) * gap;
  sheet.height = hh + rows * (lh + ch + gap) + pad;
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#0D0F14';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  // Check every frame so brief mouth movements are included in the QA verdict.
  const totalFrames = Math.max(1, Math.round((EPISODE.durationSec || 18) * fps));
  let unauthorizedMouthFrames = 0;
  let authorizedDialogueFrames = 0;
  for (let f = 0; f < totalFrames; f++) {
    const { lipStats } = evaluateEpisodeAtFrame(f);
    for (const st of Object.values(lipStats)) {
      if (!st) continue;
      if (!st.authorized && st.mouthOpen > 0.001) unauthorizedMouthFrames++;
      if (st.authorized && st.mouthOpen > 0.02) authorizedDialogueFrames++;
    }
  }

  const qaResults = [];
  const axisSnapshots = [];
  const blockingSnapshots = [];
  cuts.forEach((cut, idx) => {
    const midSec = (cut.startSec + cut.endSec) * 0.5;
    const midFrame = Math.min(totalFrames - 1, Math.round(midSec * fps));
    const { inst } = renderFrameToOutCanvas(midFrame);

    let qa = { ok: true, issues: [] };
    let sightlineSummary = null;
    if ((cut.actors || []).length === 0 && cut.subject !== 'insert2d' && !cut.overlay) {
      qa.issues.push({ code: 'NO_ACTORS_STAGED', severity: 'error', detail: 'Cut has no staged actors and is not an insert2d/overlay' });
      qa.ok = false;
    }
    const subjectId = cut.subject === 'insert2d'
      ? null
      : (cut.subject || cut.camera?.on || cut.on || (cut.actors || [])[0]?.id || null);
    if (subjectId && ACTORS[subjectId]) {
      qa = analyzeShot(camera, [buildQaSubjectForActor(ACTORS[subjectId], true)], {
        occluderRoots: inst.occluders,
        minCharacterHeightFrac: 0.14,
        minFacingDot: -0.35,
      });
      const headTop = getHeadWorld(ACTORS[subjectId]).add(new THREE.Vector3(0, 0.18, 0));
      const ndc = headTop.project(camera);
      if (ndc.y > 0.94 || ndc.y < -0.95) {
        qa.issues.push({ code: 'HEAD_CROPPED', severity: 'error' });
        qa.ok = false;
      }
      const pts = extractActorSamplePoints(THREE, ACTORS[subjectId]);
      const sightline = measureOcclusionThree(THREE, camera, pts, inst.occluders || []);
      sightlineSummary = {
        occludedShare: sightline.occludedShare,
        headBlocked: sightline.headBlocked,
        blockers: sightline.blockers,
      };
      for (const iss of sightline.issues) {
        qa.issues.push(iss);
        if (iss.severity === 'error') qa.ok = false;
      }
    }

    const { stats: lightingStats, diag: lightingDiag } = probeOutCanvasLighting(cut, camera);
    for (const iss of lightingDiag.issues) {
      qa.issues.push(iss);
      if (iss.severity === 'error') qa.ok = false;
    }

    // Wave-3 Mechanical QA (IK reach, foot support gap, actor-furniture penetration, actor-actor overlap)
    const mechanics = { ikGaps: [], footGaps: [], penetrations: [], overlaps: [] };
    for (const ikRep of (window.__LAST_IK_REPORTS__ || [])) {
      const rCheck = auditReachError(ikRep.endWorld, ikRep.targetPos, { label: `${ikRep.actorId}.${ikRep.limb}` });
      mechanics.ikGaps.push({ actorId: ikRep.actorId, limb: ikRep.limb, gapM: rCheck.gapM });
      if (rCheck.issue) {
        qa.issues.push(rCheck.issue);
        if (rCheck.issue.severity === 'error') qa.ok = false;
      }
    }
    for (const aSpec of (cut.actors || [])) {
      const actor = ACTORS[aSpec.id];
      if (!actor?.vrm?.scene) continue;
      actor.vrm.scene.updateMatrixWorld(true);
      const act = aSpec.action || 'stand';
      const skipFeet = ['seat', 'phone', 'floor', 'lie', 'kneel', 'sit_chair', 'sit_floor', 'lie_bed'].includes(act);
      const lFoot = actor.vrm.humanoid?.getNormalizedBoneNode?.('leftFoot');
      const rFoot = actor.vrm.humanoid?.getNormalizedBoneNode?.('rightFoot');
      if (lFoot && rFoot) {
        const ly = lFoot.getWorldPosition(new THREE.Vector3()).y;
        const ry = rFoot.getWorldPosition(new THREE.Vector3()).y;
        const fCheck = auditFootSupportGap(ly, ry, {
          floorY: actor.vrm.scene.position.y,
          skip: skipFeet,
          actorId: aSpec.id,
        });
        mechanics.footGaps.push({ actorId: aSpec.id, minGapM: fCheck.minGapM });
        if (fCheck.issue) {
          qa.issues.push(fCheck.issue);
          if (fCheck.issue.severity === 'error') qa.ok = false;
        }
      }
      const ignoreIds = [];
      if (aSpec.seatItem) ignoreIds.push(aSpec.seatItem);
      if (aSpec.holdPropId) ignoreIds.push(aSpec.holdPropId);
      if (aSpec.ik) {
        for (const l of ['leftArm', 'rightArm', 'leftLeg', 'rightLeg']) {
          if (aSpec.ik[l]?.carryProp) ignoreIds.push(aSpec.ik[l].carryProp);
          if (typeof aSpec.ik[l]?.target === 'string') ignoreIds.push(aSpec.ik[l].target);
        }
      }
      if (skipFeet) {
        for (const it of (inst.data?.items || [])) {
          if (it.role === 'seat' || it.role === 'bed') ignoreIds.push(it.id);
        }
      }
      const pPos = actor.vrm.scene.position;
      const pCheck = auditActorFurniturePenetration([pPos.x, pPos.y, pPos.z], inst.data?.items || [], {
        ignorePropIds: ignoreIds,
        actorId: aSpec.id,
      });
      for (const pen of pCheck.penetrations) mechanics.penetrations.push({ actorId: aSpec.id, ...pen });
      for (const iss of pCheck.issues) {
        qa.issues.push(iss);
        if (iss.severity === 'error') qa.ok = false;
      }
    }
    const overlapCheck = auditActorOverlap(
      (cut.actors || [])
        .filter((a) => ACTORS[a.id]?.vrm?.scene)
        .map((a) => ({ id: a.id, pos: ACTORS[a.id].vrm.scene.position.toArray() }))
    );
    mechanics.overlaps.push(...overlapCheck.overlaps);
    for (const iss of overlapCheck.issues) {
      qa.issues.push(iss);
      if (iss.severity === 'error') qa.ok = false;
    }

    axisSnapshots.push({
      cutId: cut.id,
      room: cut.room,
      cameraPos: camera.position.toArray(),
      actors: (cut.actors || [])
        .filter((a) => ACTORS[a.id])
        .map((a) => ({ id: a.id, pos: ACTORS[a.id].vrm.scene.position.toArray() })),
    });
    blockingSnapshots.push({
      cutId: cut.id,
      room: cut.room,
      cameraPos: camera.position.toArray(),
      cameraTarget: [...LAST_EPISODE_CAM.target],
      fovDeg: camera.fov,
      actors: (cut.actors || [])
        .filter((a) => ACTORS[a.id])
        .map((a) => {
          const fwd = getForwardWorld(ACTORS[a.id]);
          return {
            id: a.id,
            pos: ACTORS[a.id].vrm.scene.position.toArray(),
            yaw: Math.atan2(fwd.x, fwd.z),
          };
        }),
    });

    const warningsCount = qa.issues.filter((i) => i.severity === 'warning').length;
    const errorsCount = qa.issues.filter((i) => i.severity !== 'warning').length;
    const cutFixHints = collectCutFixHints(qa.issues, { cutId: cut.id });
    qaResults.push({
      id: cut.id,
      label: cut.label || cut.id,
      ok: qa.ok,
      warningsCount,
      issues: qa.issues.map((i) => i.detail ? `${i.code}:${i.severity} (${i.detail})` : `${i.code}:${i.severity}`),
      fixHints: cutFixHints,
      sightline: sightlineSummary,
      lighting: lightingStats,
      mechanics,
    });

    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = pad + col * (cw + gap);
    const y = hh + row * (lh + ch + gap);

    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = !qa.ok ? '#F59E0B' : (warningsCount ? '#FACC15' : '#4CE09A');
    ctx.fillText(String(cut.label || cut.id).slice(0, 52), x, y + 24);
    ctx.drawImage(outCanvas, x, y + lh, cw, ch);
    ctx.strokeStyle = !qa.ok ? '#F59E0B' : (warningsCount ? '#EAB308' : '#22C55E');
    ctx.lineWidth = 3;
    ctx.strokeRect(x, y + lh, cw, ch);

    ctx.fillStyle = !qa.ok
      ? 'rgba(180, 83, 9, 0.9)'
      : (warningsCount ? 'rgba(161, 98, 7, 0.9)' : 'rgba(22, 101, 52, 0.9)');
    ctx.fillRect(x + 8, y + lh + 8, 142, 26);
    ctx.font = 'bold 13px monospace';
    ctx.fillStyle = '#FFFFFF';
    const badgeTxt = !qa.ok
      ? `QA: ${errorsCount} err`
      : (warningsCount ? `QA: ${warningsCount} warn` : 'QA: PASS');
    ctx.fillText(badgeTxt, x + 16, y + lh + 26);
  });

  const axisReport = auditAxisContinuity(axisSnapshots);
  const axisHints = (axisReport.jumps || []).map((j) => {
    const built = buildQaFixHint({ code: 'AXIS_JUMP_180', cutId: j.cutId });
    return built ? `[${j.cutId}] ${built.code}: ${built.hint}` : null;
  }).filter(Boolean);
  const allFixHints = [...new Set([
    ...qaResults.flatMap((r) => r.fixHints || []),
    ...axisHints,
  ])];
  const passCount = qaResults.filter((r) => r.ok).length;
  window.__BLOCKING_SNAPSHOTS__ = blockingSnapshots;
  window.__QA_SUMMARY__ = {
    slug: EPISODE.slug,
    passCount,
    total: qaResults.length,
    unauthorizedMouthFrames,
    authorizedDialogueFrames,
    lastPhoneSolve: window.__LAST_PHONE_SOLVE__ || null,
    axisJumps: axisReport.jumps,
    fixHints: allFixHints,
    cuts: qaResults,
  };

  ctx.font = 'bold 28px sans-serif';
  ctx.fillStyle = '#FAF5EC';
  ctx.fillText(
    `${String(EPISODE.title || EPISODE.slug).toUpperCase()} · QA: ${passCount}/${qaResults.length} PASS · FUITES LIP-SYNC: ${unauthorizedMouthFrames}`,
    pad,
    54
  );
  return sheet.toDataURL('image/png');
};

/**
 * Render a 2D top-down blocking diagram per room showing furniture, actor positions/gaze, and cut camera frustums.
 */
window.renderEpisodeBlockingMap = function () {
  const cuts = EPISODE.cuts || [];
  const fps = EPISODE.fps || 30;
  const totalFrames = Math.max(1, Math.round((EPISODE.durationSec || 18) * fps));
  let snapshots = Array.isArray(window.__BLOCKING_SNAPSHOTS__) && window.__BLOCKING_SNAPSHOTS__.length
    ? window.__BLOCKING_SNAPSHOTS__
    : null;

  if (!snapshots) {
    snapshots = cuts.map((cut) => {
      const midSec = (cut.startSec + cut.endSec) * 0.5;
      const midFrame = Math.min(totalFrames - 1, Math.round(midSec * fps));
      evaluateEpisodeAtFrame(midFrame);
      return {
        cutId: cut.id,
        room: cut.room,
        cameraPos: camera.position.toArray(),
        cameraTarget: [...LAST_EPISODE_CAM.target],
        fovDeg: camera.fov,
        actors: (cut.actors || [])
          .filter((a) => ACTORS[a.id])
          .map((a) => {
            const fwd = getForwardWorld(ACTORS[a.id]);
            return {
              id: a.id,
              pos: ACTORS[a.id].vrm.scene.position.toArray(),
              yaw: Math.atan2(fwd.x, fwd.z),
            };
          }),
      };
    });
  }

  const diagram = buildBlockingRoomLayouts(EPISODE, SCENES_DATA || {}, snapshots);
  const cols = diagram.rooms.length <= 1 ? 1 : 2;
  const rows = Math.max(1, Math.ceil(diagram.rooms.length / cols));
  const cardW = 740;
  const cardH = 560;
  const pad = 26;
  const gap = 20;
  const headerH = 64;

  const mapCanvas = document.createElement('canvas');
  mapCanvas.width = pad * 2 + cols * cardW + (cols - 1) * gap;
  mapCanvas.height = headerH + pad + rows * cardH + (rows - 1) * gap;
  const mctx = mapCanvas.getContext('2d');
  renderBlockingDiagramToCanvas(mctx, mapCanvas.width, mapCanvas.height, diagram, {
    title: `${String(EPISODE.title || EPISODE.slug).toUpperCase()} · 2D BLOCKING MAP (${cuts.length} CUTS)`,
  });
  return mapCanvas.toDataURL('image/png');
};

/**
 * Render 3x2 (6-frame) beat-aware motion contact strips for long cuts (>= 1.8s, top 6 longest)
 * so the Independent Reviewer can inspect movement, timing, and beats across time.
 */
window.renderEpisodeMotionStrips = function () {
  const candidates = (EPISODE.cuts || []).filter((c) => (c.endSec - c.startSec) >= 1.8);
  if (!candidates.length) return null;
  const cuts = [...candidates]
    .sort((a, b) => (b.endSec - b.startSec) - (a.endSec - a.startSec))
    .slice(0, 6)
    .sort((a, b) => a.startSec - b.startSec);

  const fps = EPISODE.fps || 30;
  const totalFrames = Math.max(1, Math.round((EPISODE.durationSec || 18) * fps));
  const cols = 3;
  const rowsPerCut = 2;
  const tw = MW > MH ? 340 : 250;
  const th = Math.round(tw * (MH / MW));
  const pad = 20, gap = 10, lh = 34, cutGap = 18;
  const blockH = lh + rowsPerCut * th + gap;

  const sheet = document.createElement('canvas');
  sheet.width = pad * 2 + cols * tw + (cols - 1) * gap;
  sheet.height = pad * 2 + cuts.length * blockH + Math.max(0, cuts.length - 1) * cutGap;
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#0D0F14';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  cuts.forEach((cut, cutIdx) => {
    const blockY = pad + cutIdx * (blockH + cutGap);
    ctx.font = 'bold 16px sans-serif';
    ctx.fillStyle = '#E2E8F0';
    ctx.fillText(`${cut.id} (${(cut.endSec - cut.startSec).toFixed(2)}s) · ${cut.label || ''}`, pad, blockY + 22);

    const samples = sampleCutBeatTimes(cut, { count: 6, words: WORDS, beatOffsetSec: 0.22 });
    samples.forEach((s, idx) => {
      const fIdx = Math.min(totalFrames - 1, Math.max(0, Math.round(s.sec * fps)));
      renderFrameToOutCanvas(fIdx);
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = pad + col * (tw + gap);
      const y = blockY + lh + row * (th + gap);
      ctx.drawImage(outCanvas, x, y, tw, th);

      const isBeat = s.kind === 'beat';
      ctx.fillStyle = isBeat ? 'rgba(120, 53, 15, 0.85)' : 'rgba(0,0,0,0.68)';
      ctx.fillRect(x + 6, y + 6, isBeat ? 148 : 112, 22);
      ctx.font = 'bold 12px monospace';
      ctx.fillStyle = isBeat ? '#FDE047' : '#E2E8F0';
      const tag = isBeat ? ` BEAT` : '';
      ctx.fillText(`${s.sec.toFixed(2)}s ${Math.round(s.frac * 100)}%${tag}`, x + 11, y + 21);
    });
  });

  return sheet.toDataURL('image/png');
};

/**
 * Render an on-demand 3x2 (or 4x2) beat-aware contact sheet for a single cut,
 * storing deterministic sightline & lighting metadata on window.__CONTACT_SHEETS_META__.
 */
window.renderCutContactSheet = function (cutId, count = 6) {
  const cut = (EPISODE.cuts || []).find((c) => c.id === cutId);
  if (!cut) throw new Error(`Unknown cutId: ${cutId}`);
  const fps = EPISODE.fps || 30;
  const totalFrames = Math.max(1, Math.round((EPISODE.durationSec || 18) * fps));
  const samples = sampleCutBeatTimes(cut, { count, words: WORDS, beatOffsetSec: 0.22 });
  const grid = computeContactSheetGrid({
    count: samples.length,
    tileAspect: MW / MH,
    maxWidth: 1600,
    maxHeight: 1200,
  });

  const sheet = document.createElement('canvas');
  sheet.width = grid.width;
  sheet.height = grid.height;
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#0D0F14';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  let midSightline = null;
  let midLighting = null;
  const midIdx = Math.floor(samples.length / 2);

  samples.forEach((s, idx) => {
    const fIdx = Math.min(totalFrames - 1, Math.max(0, Math.round(s.sec * fps)));
    const { inst } = renderFrameToOutCanvas(fIdx);
    const cell = grid.cells[idx];

    if (idx === midIdx) {
      const sheetSubjId = cut.subject === 'insert2d'
        ? null
        : (cut.subject || cut.camera?.on || cut.on || (cut.actors || [])[0]?.id || null);
      if (sheetSubjId && ACTORS[sheetSubjId]) {
        const pts = extractActorSamplePoints(THREE, ACTORS[sheetSubjId]);
        midSightline = measureOcclusionThree(THREE, camera, pts, inst.occluders || []);
      }
      midLighting = probeOutCanvasLighting(cut, camera);
    }

    ctx.font = 'bold 12px monospace';
    ctx.fillStyle = s.kind === 'beat' ? '#FDE047' : '#CBD5E1';
    const beatTxt = s.kind === 'beat' ? ` · BEAT (${s.label})` : '';
    ctx.fillText(`${s.sec.toFixed(2)}s (${Math.round(s.frac * 100)}%)${beatTxt}`, cell.x, cell.y + 16);

    ctx.drawImage(outCanvas, cell.x, cell.y + grid.labelH, grid.tileW, grid.tileH);
    ctx.strokeStyle = s.kind === 'beat' ? '#FACC15' : '#334155';
    ctx.lineWidth = s.kind === 'beat' ? 2 : 1;
    ctx.strokeRect(cell.x, cell.y + grid.labelH, grid.tileW, grid.tileH);
  });

  const lumaStr = midLighting ? `luma=${midLighting.stats.meanLuma}` : 'luma=n/a';
  const sightStr = midSightline
    ? (midSightline.headBlocked ? 'HEAD_OCCLUDED' : `occ=${Math.round(midSightline.occludedShare * 100)}%`)
    : 'sight=n/a';
  ctx.font = 'bold 18px sans-serif';
  ctx.fillStyle = '#FAF5EC';
  ctx.fillText(
    `${cut.id} (${(cut.endSec - cut.startSec).toFixed(2)}s) · ${cut.room} · ${lumaStr} · ${sightStr}`,
    20,
    32
  );

  window.__CONTACT_SHEETS_META__ = window.__CONTACT_SHEETS_META__ || {};
  window.__CONTACT_SHEETS_META__[cutId] = {
    cutId,
    room: cut.room,
    durationSec: Number((cut.endSec - cut.startSec).toFixed(2)),
    samples,
    sightline: midSightline,
    lighting: midLighting ? { ...midLighting.stats, issues: midLighting.diag.issues } : null,
  };

  return sheet.toDataURL('image/png');
};

async function init() {
  const previewBase = /^\/preview\/[a-z0-9_-]+\/?$/.test(location.pathname)
    ? location.pathname.replace(/\/$/, '')
    : '/episode';
  const [epResp, scResp, wResp] = await Promise.all([
    fetch(`${previewBase}/episode_3d.json`),
    fetch(`${previewBase}/scenes_compiled.json`),
    fetch(`${previewBase}/words.json`).catch(() => null),
  ]);
  if (!epResp.ok || !scResp.ok) throw new Error('Episode JSON or compiled rooms not found');
  EPISODE = await epResp.json();
  SCENES_DATA = await scResp.json();
  WORDS = (wResp && wResp.ok) ? await wResp.json() : [];

  const isLandscape = EPISODE.aspect === '16:9';
  const rScale = Number(EPISODE.renderScale || 1.0);
  MW = isLandscape ? 1920 : 1080;
  MH = isLandscape ? 1080 : 1920;
  RW = Math.round(MW * rScale);
  RH = Math.round(MH * rScale);
  outCanvas.width = MW;
  outCanvas.height = MH;
  glCanvas.width = RW;
  glCanvas.height = RH;

  renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(RW, RH, false);
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = EPISODE.exposure ?? 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  composer = createOutlineComposer(RW, RH, renderer);
  camera = new THREE.PerspectiveCamera(40, RW / RH, 0.08, 60);

  for (const [roomName, roomData] of Object.entries(SCENES_DATA)) {
    ROOMS[roomName] = buildRoomInstance(roomData);
  }

  // Collect unique gestures referenced in cuts, actor beats, and phoneScene PiP overlays
  const gestureSet = new Set();
  const collectActorGestures = (list = []) => {
    for (const a of list) {
      if (a.gesture) gestureSet.add(a.gesture);
      for (const b of (a.beats || [])) {
        if (b.gesture) gestureSet.add(b.gesture);
      }
    }
  };
  for (const c of (EPISODE.cuts || [])) {
    collectActorGestures(c.actors || []);
    if (c.overlay?.phoneScene?.actors) collectActorGestures(c.overlay.phoneScene.actors);
    for (const ov of (c.overlays || [])) {
      if (ov?.phoneScene?.actors) collectActorGestures(ov.phoneScene.actors);
    }
  }

  const castList = EPISODE.cast || [];
  const [loadedActors, loadedGestures] = await Promise.all([
    Promise.all(
      castList.map((c) =>
        loadVrmActor(`/characters/${c.vrmFile}`, c.id, c.label || c.id, {
          outlineMode: c.outlineMode || EPISODE.outlineMode || 'native',
        })
      )
    ),
    gestureSet.size ? loadVrmaGestureLibrary([...gestureSet]) : Promise.resolve({}),
  ]);
  GESTURES = loadedGestures;

  const dialogueSpans = [
    ...(EPISODE.dialogueSpans || []),
    ...(EPISODE.cuts || []).flatMap((c) => [
      ...(Array.isArray(c.dialogueSpans) ? c.dialogueSpans : []),
      ...(Array.isArray(c.dialogue) ? c.dialogue : []),
    ]),
  ];
  const duration = EPISODE.durationSec || 18.0;
  loadedActors.forEach((actor, idx) => {
    ACTORS[actor.id] = actor;
    const spec = castList[idx];
    FACIALS[actor.id] = createFacialTrack({
      actorId: actor.id,
      duration,
      seed: `${EPISODE.slug}_${actor.id}`,
      words: WORDS,
      dialogueSpans,
      emotionBeats: spec.emotionBeats || [],
    });
  });

  HAND_PHONE = createSlopSmartphoneProp();
  HAND_PHONE.visible = false;
  HAND_MUG = new THREE.Mesh(
    new THREE.CylinderGeometry(0.042, 0.038, 0.095, 14),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35 })
  );
  HAND_MUG.visible = false;

  window.previewEpisode = {
    fps: EPISODE.fps || 30,
    duration: EPISODE.durationSec,
    draw: (frameIdx) => renderFrameToOutCanvas(frameIdx, { allowOrbit: true }),
    setOrbitMode(enabled) {
      const next = !!enabled;
      if (next && !ORBIT_OVERRIDE.enabled) syncOrbitFromLastCam();
      ORBIT_OVERRIDE.enabled = next;
      return ORBIT_OVERRIDE.enabled;
    },
    isOrbitMode: () => ORBIT_OVERRIDE.enabled,
    orbitDrag(dx, dy) {
      ORBIT_OVERRIDE.yaw -= dx * 0.008;
      ORBIT_OVERRIDE.pitch = Math.max(-1.35, Math.min(1.35, ORBIT_OVERRIDE.pitch + dy * 0.008));
    },
    orbitPan(dx, dy) {
      const scale = ORBIT_OVERRIDE.radius * 0.002;
      const rightX = Math.cos(ORBIT_OVERRIDE.yaw);
      const rightZ = -Math.sin(ORBIT_OVERRIDE.yaw);
      ORBIT_OVERRIDE.target.x -= rightX * dx * scale;
      ORBIT_OVERRIDE.target.z -= rightZ * dx * scale;
      ORBIT_OVERRIDE.target.y += dy * scale;
    },
    orbitZoom(delta) {
      ORBIT_OVERRIDE.radius = Math.max(0.5, Math.min(16.0, ORBIT_OVERRIDE.radius * (1 + delta * 0.0012)));
    },
    resetOrbit() {
      syncOrbitFromLastCam();
    },
  };
  window.__READY__ = true;
}

init().catch((err) => {
  window.__INIT_ERR__ = String(err?.stack || err);
  console.error(err);
});
