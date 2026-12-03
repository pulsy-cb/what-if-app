import * as THREE from 'three';
import { createOutlineComposer } from './stylize-25d.js';
import { buildRoomInstance, applyRoomLighting, applyCutPracticalLights, setRigPartAdditive } from './room-builder.js';
import { createSetPiece } from './episode-set-pieces.js';
import { glbPieceIds, loadGlbProps } from './glb-props.js';
import { handoverTrack } from './handover-track.js';
import { actionElapsed, actionEvidence } from './action-evidence.js';
import { auditLimbCollisions, readCollisionBones } from './limb-collision.js';
import { sampleNavRoute } from './nav-route.js';
import {
  loadVrmActor,
  sampleNavMeshPath,
  setRelaxedStandingPose,
  applySeatedOnChair,
  applySeatTransition,
  applyUpperBodyPosture,
  applyWalkingStep,
  applyPlantedWalk,
  applyPlantedRouteWalk,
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
import { createFacialTrack, normalizeDialogueSpans } from './facial-driver.js';
import { reactionDelaySec, easeRamp } from './motion-onset.js';
import { drawOverlays2D, drawSyncedSubtitles } from './overlays-2d.js';
import { applyCharacterFx, drawCharacterFx2D } from './char-fx.js';
import {
  applySceneVfx3D,
  drawPostVfx2D,
  drawCutTransition2D,
  getCameraShakeOffset,
  getHandheldDriftOffset,
  drawForegroundDepth2D,
} from './vfx-3d.js';
import {
  analyzeShot,
  createSlopSmartphoneProp,
  STANDARD_TIMING_WINDOW,
} from '../vendor/kimodo-interaction.js';
import { interactionFrameAt, continuesInteraction } from './interaction-timing.js';
import { graspSocketFor, pointBoxDistance, heldDriftSeverity, interactionHolds } from './grasp.js';
import { fallbackPhaseAt, holdAnchorSpec, needsInteractionFallback, probeFrames, STATIONARY_INTERACTIONS } from './interaction-fallback.js';
import { blockersFromRoomItems, measureForegroundCoverage, pickClearAzimuth, FOREGROUND_SHARE_WARN } from './foreground-blockers.js';
import { postureClass, auditPostureSupport, surfacesFromRoom } from './posture-support.js';

// Where a scene prop rests before anyone touches it. The interaction solver moves the very mesh it
// is given, so the rest pose is captured the first time the mesh is seen (pieces and room refs are
// placed from their specs at build time and are untouched until then).
const PROP_REST = new WeakMap();
const PROP_SIZE = new WeakMap();
/** Bounding-box extents [x, y, z] of a prop, measured unrotated (cached per mesh). */
function propSize(mesh) {
  if (!PROP_SIZE.has(mesh)) {
    const saved = mesh.rotation.clone();
    mesh.rotation.set(0, 0, 0);
    mesh.updateMatrixWorld(true);
    const size = new THREE.Box3().setFromObject(mesh).getSize(new THREE.Vector3());
    mesh.rotation.copy(saved);
    mesh.updateMatrixWorld(true);
    PROP_SIZE.set(mesh, [size.x, size.y, size.z]);
  }
  return PROP_SIZE.get(mesh);
}
/** Half of the longest horizontal extent of a prop. */
function propHalfLength(mesh) {
  const [x, , z] = propSize(mesh);
  return Math.max(0.02, Math.max(x, z) / 2);
}

/** Where the fingers actually close: thumb/index tips for a pinch, middle-finger base for a palm grip. */
function graspPoint(actor, side, preset) {
  const h = actor.vrm.humanoid;
  const bone = (name) => h.getRawBoneNode?.(`${side}${name}`) || h.getNormalizedBoneNode(`${side}${name}`);
  if (preset === 'pinch') {
    const index = bone('IndexDistal');
    const thumb = bone('ThumbDistal');
    if (index && thumb) return index.getWorldPosition(new THREE.Vector3()).lerp(thumb.getWorldPosition(new THREE.Vector3()), 0.5);
  }
  const palm = bone('MiddleProximal') || bone('Hand');
  return palm ? palm.getWorldPosition(new THREE.Vector3()) : null;
}

// ---- Interaction fallback (when kimodo's grasp misses the object) --------------------------------
/** cut|actor|action|prop|hand -> { use, gapM, feasible, reachable } (decided once per interaction). */
const INTERACTION_FALLBACK_CACHE = new Map();

function refreshActor(actor) {
  actor.vrm.update(0);
  actor.vrm.scene.updateMatrixWorld(true);
}

/**
 * Solve kimodo just after contact and at mid-hold and measure how far the palm is from the object
 * (the worst of both: kimodo can move the object into a hand that never reached it). The actor's
 * pose and the object are restored afterwards.
 */
function probeKimodoGrasp(actor, spec, hand, mesh, timing) {
  const humanoid = actor.vrm.humanoid;
  const pose = humanoid.getNormalizedPose?.();
  const meshPos = mesh.position.clone();
  const meshQuat = mesh.quaternion.clone();
  const meshVisible = mesh.visible;
  const restore = () => {
    if (pose) {
      humanoid.resetNormalizedPose?.();
      humanoid.setNormalizedPose(pose);
    }
    mesh.position.copy(meshPos);
    mesh.quaternion.copy(meshQuat);
    mesh.visible = meshVisible;
    mesh.updateMatrixWorld(true);
    refreshActor(actor);
  };
  let gapM = 0;
  let feasible = true;
  // Feasibility is checked over the whole reach and hold (a single infeasible frame at contact
  // would otherwise fail QA mid-gesture); the hand-to-object gap only while it should be held.
  for (const frame of probeFrames(timing)) {
    const res = solveCalibratedInteraction(actor, { ...spec, frame });
    feasible = feasible && res?.feasible !== false;
    if (interactionHolds(frame, timing)) {
      refreshActor(actor);
      mesh.updateMatrixWorld(true);
      const p = graspPoint(actor, hand, 'grip');
      const box = new THREE.Box3().setFromObject(mesh);
      if (p && !box.isEmpty()) gapM = Math.max(gapM, pointBoxDistance(p.toArray(), { min: box.min.toArray(), max: box.max.toArray() }));
    }
    restore();
  }
  return { gapM, feasible };
}

/** Forward lean of the trunk a standing person can add to an arm's reach. */
const MAX_REACH_LEAN_RAD = 0.45;

function trunkLength(actor, hand) {
  const h = actor.vrm.humanoid;
  const hips = h.getNormalizedBoneNode('hips');
  const shoulder = h.getNormalizedBoneNode(`${hand}UpperArm`);
  return hips && shoulder ? hips.getWorldPosition(new THREE.Vector3()).distanceTo(shoulder.getWorldPosition(new THREE.Vector3())) : 0.45;
}

/**
 * Lean the trunk (spine) toward target just enough for the arm to reach it, scaled by weight.
 * The bend axis sign is found by testing, so it works whatever the rig's local axes.
 */
function leanToReach(actor, hand, target, weight) {
  const h = actor.vrm.humanoid;
  const spine = h.getNormalizedBoneNode('spine');
  const shoulderNode = h.getNormalizedBoneNode(`${hand}UpperArm`);
  if (!spine || !shoulderNode || weight <= 0.001) return 0;
  const reach = armLength(actor, hand) * 0.95;
  const gap = () => shoulderNode.getWorldPosition(new THREE.Vector3()).distanceTo(target) - reach;
  if (gap() <= 0) return 0;
  const base = spine.quaternion.clone();
  const tryAngle = (a) => {
    spine.quaternion.copy(base).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), a));
    refreshActor(actor);
    return gap();
  };
  const sign = tryAngle(0.1) < tryAngle(-0.1) ? 1 : -1;
  let lo = 0;
  let hi = MAX_REACH_LEAN_RAD;
  if (tryAngle(sign * hi) > 0) lo = hi;
  else {
    for (let i = 0; i < 6; i++) {
      const mid = (lo + hi) / 2;
      if (tryAngle(sign * mid) > 0) lo = mid;
      else hi = mid;
    }
    lo = hi;
  }
  const angle = sign * lo * weight;
  tryAngle(angle);
  return angle;
}

function holdAnchorWorld(actor, action, hand) {
  const a = holdAnchorSpec(action);
  const h = actor.vrm.humanoid;
  const baseNode = a.base === 'head'
    ? h.getNormalizedBoneNode('head')
    : (h.getNormalizedBoneNode('upperChest') || h.getNormalizedBoneNode('chest'));
  const base = baseNode ? baseNode.getWorldPosition(new THREE.Vector3()) : actor.vrm.scene.position.clone().add(new THREE.Vector3(0, 1.2, 0));
  const fwd = getForwardWorld(actor);
  // Toward the holding hand, measured on the rig itself (VRM 0 / 1 rigs disagree on which world
  // axis is the actor's right).
  const other = hand === 'left' ? 'right' : 'left';
  const own = h.getNormalizedBoneNode(`${hand}UpperArm`);
  const opp = h.getNormalizedBoneNode(`${other}UpperArm`);
  const toHand = own && opp
    ? own.getWorldPosition(new THREE.Vector3()).sub(opp.getWorldPosition(new THREE.Vector3())).setY(0).normalize()
    : new THREE.Vector3(-fwd.z, 0, fwd.x).normalize();
  return base.add(new THREE.Vector3(0, a.up, 0)).addScaledVector(fwd, a.fwd).addScaledVector(toHand, a.side);
}

/** Two-bone IK so that the grasp point (not the wrist) lands on target. */
function reachGraspPoint(actor, hand, preset, target) {
  const limb = hand === 'left' ? 'leftArm' : 'rightArm';
  const wristNode = actor.vrm.humanoid.getNormalizedBoneNode(`${hand}Hand`);
  for (let i = 0; i < 2; i++) {
    const grip = graspPoint(actor, hand, preset);
    if (!grip || !wristNode) return;
    const wrist = wristNode.getWorldPosition(new THREE.Vector3());
    const wristTarget = target.clone().add(wrist.sub(grip));
    solveVrmLimbIk(THREE, actor, limb, wristTarget.toArray(), { weight: 1 });
    refreshActor(actor);
  }
}

function armLength(actor, hand) {
  const h = actor.vrm.humanoid;
  const pts = ['UpperArm', 'LowerArm', 'Hand', 'MiddleProximal']
    .map((b) => h.getNormalizedBoneNode(`${hand}${b}`))
    .filter(Boolean)
    .map((n) => n.getWorldPosition(new THREE.Vector3()));
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += pts[i].distanceTo(pts[i - 1]);
  return len || 0.62;
}

/** Pose the arm and the object for one frame of the fallback timeline. */
function poseInteractionFallback(actor, { action, mesh, hand, preset, frame, timing, restProp }) {
  applyHandPreset(actor, hand, preset);
  refreshActor(actor);
  const rest = graspPoint(actor, hand, preset);
  if (!rest) return { attached: false, offset: null, worldQuat: null, phase: 'none' };
  let grasp = null;
  let objectAtGrasp = null;
  let restQuat = null;
  if (restProp) {
    restoreProp(mesh);
    const box = new THREE.Box3().setFromObject(mesh);
    const shoulder = actor.vrm.humanoid.getNormalizedBoneNode(`${hand}UpperArm`)?.getWorldPosition(new THREE.Vector3()) || rest;
    grasp = box.clampPoint(shoulder, new THREE.Vector3());
    objectAtGrasp = mesh.getWorldPosition(new THREE.Vector3()).sub(grasp);
    restQuat = mesh.getWorldQuaternion(new THREE.Quaternion());
  }
  const hold = holdAnchorWorld(actor, action, hand);
  const ph = fallbackPhaseAt(frame, {
    window: timing,
    rest: rest.toArray(),
    grasp: grasp ? grasp.toArray() : null,
    hold: hold.toArray(),
    stationary: STATIONARY_INTERACTIONS.has(action),
    // Hands travel in front of the body, never through it.
    arcOut: getForwardWorld(actor).setY(0).normalize().multiplyScalar(0.2).toArray(),
  });
  const handTarget = new THREE.Vector3(...ph.hand);
  if (grasp) {
    // Lean in as the hand gets near the object, straighten up as it lifts it away.
    const travel = Math.max(0.05, rest.distanceTo(grasp));
    const nearObject = 1 - Math.min(1, handTarget.distanceTo(grasp) / travel);
    leanToReach(actor, hand, handTarget, nearObject);
  }
  reachGraspPoint(actor, hand, preset, handTarget);
  mesh.visible = ph.visible;
  if (!ph.attached) return { attached: false, offset: null, worldQuat: null, phase: ph.phase };
  // Generic props sit on the grasp point oriented with the hand; real props keep the offset and
  // orientation they had when picked up.
  return { attached: true, offset: objectAtGrasp || new THREE.Vector3(), worldQuat: restQuat, phase: ph.phase };
}

function syncGraspOffsetProp(sync) {
  const p = graspPoint(sync.actor, sync.hand, sync.preset);
  if (!p) return;
  setPropWorldPosition(sync.pm, p.add(sync.offset));
  const parentInv = sync.pm.parent ? sync.pm.parent.getWorldQuaternion(new THREE.Quaternion()).invert() : new THREE.Quaternion();
  if (sync.worldQuat) {
    sync.pm.quaternion.copy(parentInv.multiply(sync.worldQuat));
  } else {
    const handNode = sync.actor.vrm.humanoid.getNormalizedBoneNode(`${sync.hand}Hand`);
    if (handNode) sync.pm.quaternion.copy(parentInv.multiply(handNode.getWorldQuaternion(new THREE.Quaternion())));
  }
  sync.pm.updateMatrixWorld(true);
}

// --- Numeric QA: measures + cause on every issue, so qa-fixes can say which value to set. ---
const QA_ACTOR_POS_CODES = new Set(['IK_REACH_GAP', 'FOOT_FLOATING', 'ACTOR_PROP_PENETRATION', 'INTERACTION_INFEASIBLE', 'HELD_OBJECT_DRIFT']);
const QA_CAMERA_CODES = new Set(['SUBJECT_TOO_SMALL', 'SUBJECT_AT_EDGE', 'SUBJECT_NOT_IN_FRAME', 'HEAD_CROPPED', 'SUBJECT_OCCLUDED', 'HEAD_OCCLUDED', 'SEEN_FROM_BEHIND']);
const QA_LIGHT_CODES = new Set(['TOO_DARK', 'SUBJECT_DARK', 'CLIPPED_HIGHLIGHTS', 'LOW_SUBJECT_CONTRAST']);
const QA_COLOR_CODES = new Set(['MONOCHROME_FRAME', 'LOW_COLOR_SATURATION', 'SUBJECT_BG_BLEND']);
const r3 = (v) => Math.round(Number(v) * 1000) / 1000;
const QA_INTERACTION_ACTIONS = new Set(['phone_stand', 'film_camera', 'call_ear', 'text_view', 'drink_handle', 'carry_body', 'pick_thin_pinch', 'type_discrete_keys', 'play_two_hands', 'press_button']);
/** Seconds after an interaction starts at which the hand should hold the object (contact + settle). */
const QA_GRASP_CHECK_SEC = (STANDARD_TIMING_WINDOW.contactFrame + 6 - STANDARD_TIMING_WINDOW.prepStartFrame) / 30;

/** Where the subject sits on the current frame (NDC), its height share, lens and distance. */
function measureSubjectFraming(actor) {
  const pts = extractActorSamplePoints(THREE, actor).map((p) => new THREE.Vector3(...p.pos));
  const base = actor.vrm.scene.position;
  pts.push(base.clone(), getHeadWorld(actor).add(new THREE.Vector3(0, 0.18, 0)));
  const ndc = pts.map((p) => p.clone().project(camera));
  const xs = ndc.map((p) => p.x);
  const ys = ndc.map((p) => p.y);
  const edgeX = xs.reduce((m, x) => (Math.abs(x) > Math.abs(m) ? x : m), 0);
  const chest = pts[1] || base;
  const depth = chest.clone().sub(camera.position).dot(camera.getWorldDirection(new THREE.Vector3()));
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  return {
    heightFrac: r3((Math.max(...ys) - Math.min(...ys)) / 2),
    centerX: r3(xs.reduce((a, b) => a + b, 0) / xs.length),
    edgeX: r3(edgeX),
    headTopY: r3(ndc[ndc.length - 1].y),
    lensMm: Math.round(fovDegToFocalMm(camera.fov, camera.aspect)),
    camDistM: r3(camera.position.distanceTo(chest)),
    halfWidthAtSubjectM: r3(Math.max(0, depth) * tanV * camera.aspect),
    camPos: camera.position.toArray().map(r3),
    subjectPos: base.toArray().map(r3),
  };
}

/** Attach cause (spec element + current value), measures and the numeric fix to a QA issue. */
function enrichQaIssue(iss, ctx) {
  if (!iss || typeof iss !== 'object' || !ctx?.cut) return iss;
  const cut = ctx.cut;
  const out = { ...iss };
  const specPos = (id) => {
    const p = (cut.actors || []).find((a) => a.id === id)?.pos;
    if (Array.isArray(p)) return p.map(r3);
    const w = ACTORS[id]?.vrm?.scene?.position;
    return w ? [r3(w.x), r3(w.y), r3(w.z)] : null;
  };
  const cam = cut.camera || {};
  if (QA_ACTOR_POS_CODES.has(out.code)) {
    const id = out.actorId;
    if (id && !out.cause) out.cause = { cutId: cut.id, actorId: id, field: `actors[${id}].pos`, current: specPos(id) };
  } else if (QA_CAMERA_CODES.has(out.code)) {
    const id = out.subject || ctx.subjectId || null;
    if (!out.cause) {
      out.cause = { cutId: cut.id, actorId: id, field: 'camera', current: { cam: cam.cam || 'medium', side: cam.side || 'right', angle: cam.angle || 'level', lensMm: cam.lensMm ?? null } };
    }
    if (ctx.camMeasure && !['SUBJECT_OCCLUDED', 'HEAD_OCCLUDED'].includes(out.code)) out.measure = { ...ctx.camMeasure, ...(out.measure || {}) };
  } else if (QA_LIGHT_CODES.has(out.code)) {
    if (!out.cause) out.cause = { cutId: cut.id, actorId: out.actorId || ctx.subjectId || null, field: 'lights', current: { lighting: cut.lighting || 'day' } };
  } else if (QA_COLOR_CODES.has(out.code)) {
    if (!out.cause) out.cause = { cutId: cut.id, actorId: out.actorId || ctx.subjectId || null, field: 'look', current: { room: cut.room || null, look: resolveCutLook(cut, EPISODE), lighting: cut.lighting || 'day' } };
  }
  if (out.measure) {
    const fix = suggestFix(out);
    if (fix) out.fix = fix;
  }
  return out;
}

/** HELD_OBJECT_DRIFT: an object said to be in a hand must touch that hand on the final pose. */
function auditHeldObjects(checks) {
  window.__HELD_DRIFT__ = [];
  for (const c of checks) {
    if (!c.pm?.visible) continue;
    const p = graspPoint(c.actor, c.hand, c.preset);
    if (!p) continue;
    c.pm.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(c.pm);
    if (box.isEmpty()) continue;
    const drift = pointBoxDistance([p.x, p.y, p.z], { min: box.min.toArray(), max: box.max.toArray() });
    window.__HELD_DRIFT__.push({ actorId: c.actor.id, propId: c.propId, source: c.source, driftM: drift, grasp: p.toArray(), propCenter: box.getCenter(new THREE.Vector3()).toArray() });
    const severity = heldDriftSeverity(drift);
    if (!severity) continue;
    // Still where it was set down: the hand never reached it. Elsewhere: it floats beside the hand.
    const rest = PROP_REST.get(c.pm);
    const missed = Boolean(rest && rest.distanceTo(c.pm.getWorldPosition(new THREE.Vector3())) < 0.03);
    window.__RUNTIME_DIAGNOSTICS__.push({
      code: 'HELD_OBJECT_DRIFT',
      severity,
      actorId: c.actor.id,
      propId: c.propId || null,
      driftM: Number(drift.toFixed(3)),
      missedGrasp: missed,
      measure: { driftM: Number(drift.toFixed(3)), missedGrasp: missed, propPos: (rest || c.pm.getWorldPosition(new THREE.Vector3())).toArray().map(r3) },
      detail: missed
        ? `${c.actor.id}'s ${c.hand} hand never reaches "${c.propId}" (${c.source}): ${(drift * 100).toFixed(0)} cm short, the object stays where it was`
        : `"${c.propId || 'held object'}" floats ${(drift * 100).toFixed(0)} cm from ${c.actor.id}'s ${c.hand} hand (${c.source}) instead of being held`,
    });
  }
}
/** Local transform of a prop where the set dresser put it (to put it back on any frame). */
const PROP_REST_LOCAL = new WeakMap();
function propRestPosition(mesh) {
  if (!PROP_REST.has(mesh)) {
    mesh.updateMatrixWorld(true);
    PROP_REST.set(mesh, mesh.getWorldPosition(new THREE.Vector3()));
    PROP_REST_LOCAL.set(mesh, { pos: mesh.position.clone(), quat: mesh.quaternion.clone() });
  }
  return PROP_REST.get(mesh).clone();
}
function restoreProp(mesh) {
  const rest = PROP_REST_LOCAL.get(mesh);
  if (!rest) return;
  mesh.position.copy(rest.pos);
  mesh.quaternion.copy(rest.quat);
  mesh.updateMatrixWorld(true);
}
function setPropWorldPosition(mesh, world) {
  mesh.position.copy(mesh.parent ? mesh.parent.worldToLocal(world.clone()) : world);
  mesh.updateMatrixWorld(true);
}
import {
  extractActorSamplePoints,
  measureOcclusionThree,
  auditAxisContinuity,
  buildActorOccluderAabb,
  auditCameraFurnitureCollision,
  auditCameraActorCollision,
  auditCameraTeleportJump,
  sideOfActionLine,
} from './sightline-qa.js';
import {
  measureFrameLighting,
  evaluateLightingDiagnostics,
} from './lighting-qa.js';
import { resolveCutLook } from './color-grade.js';
import {
  sampleCutBeatTimes,
  computeContactSheetGrid,
} from './contact-sheet.js';
import {
  solveVrmLimbIk,
  groundVrmFeet,
  lockPropToVrmHand,
  resolveCarryGrip,
} from './vrm-ik.js';
import {
  auditReachError,
  auditFootSupportGap,
  auditActorFurniturePenetration,
  auditActorOverlap,
  auditFootSliding,
} from './motion-qa.js';
import {
  parseLensMm,
  fovDegToFocalMm,
  focalMmToFovDeg,
  stepCriticalSpringVec3,
  sampleCatmullRomRail,
  computeMultiSubjectFraming,
  pickGroupSubjectIds,
  isExplicitGroup,
  GROUP_AUTO_MIN_RATIO,
  clampCameraToRoom,
  avoidCameraFurnitureCollision,
  resolveAxisSafeSide,
  avoidForegroundActorOcclusion,
  computeSafePushTarget,
  solveHoldBodyAdjustment,
  resolveRoomZoneTarget,
  computeViewCameraDirection,
  computeDetailCamera,
  computeTopDownCamera,
  computePhoneCamera,
} from './cinema-camera.js';
import { collectCutFixHints, buildQaFixHint } from './qa-hints.js';
import { suggestFix } from './qa-fixes.js';
import { evalSpeedEnvelope } from './speed-envelope.js';
import { withoutActorAimFocus } from './camera-focus.js';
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
    obj.updateMatrixWorld(true);
  }
  inst.scene?.updateMatrixWorld(true);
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
/** Normalized dialogue spans { speaker, start, end }: who leads a movement started on a word. */
let SPEAKER_SPANS = [];
let HAND_PHONE = null;
let HAND_MUG = null;
let LAST_CUT_ID = null;
let LAST_EVAL_FRAME_IDX = null;
const CUT_AXIS_LOCK = new Map(); // cutId -> { pairKey, pairOrder, preferredWorldSide }

function estimateActorStaticPos(aSpec, roomData) {
  if (Array.isArray(aSpec?.pos) && aSpec.pos.length >= 3) return aSpec.pos;
  if (aSpec?.seatItem && roomData?.sockets?.seats) {
    const s = roomData.sockets.seats.find((x) => x.id === aSpec.seatItem);
    if (s) return [s.x, 0, s.z];
  }
  if (aSpec?.seatItem && roomData?.items) {
    const it = roomData.items.find((x) => x.id === aSpec.seatItem);
    if (it) return [it.centerX, 0, it.centerZ];
  }
  if (Array.isArray(aSpec?.from) && aSpec.from.length >= 2) return [aSpec.from[0], 0, aSpec.from[1]];
  return [0, 0, 0];
}

function estimateActorYawForAxis(aSpec, actors, roomData) {
  const pos = estimateActorStaticPos(aSpec, roomData);
  if (aSpec.faceActor) {
    const faced = actors.find((a) => a.id === aSpec.faceActor);
    if (faced) {
      const fp = estimateActorStaticPos(faced, roomData);
      if (Math.hypot(fp[0] - pos[0], fp[2] - pos[2]) > 0.05) {
        return Math.atan2(fp[0] - pos[0], fp[2] - pos[2]);
      }
    }
  }
  if (aSpec.seatItem && roomData?.sockets?.seats) {
    const s = roomData.sockets.seats.find((x) => x.id === aSpec.seatItem);
    if (s && Number.isFinite(Number(s.yaw))) return Number(s.yaw);
  }
  if (aSpec.seatItem && roomData?.items) {
    const it = roomData.items.find((x) => x.id === aSpec.seatItem);
    if (it && Number.isFinite(Number(it.rotY))) return Number(it.rotY);
  }
  if (aSpec.route?.length >= 2) {
    return Math.atan2(aSpec.route[1][0] - aSpec.route[0][0], aSpec.route[1][1] - aSpec.route[0][1]);
  }
  const dest = aSpec.walkTo || (aSpec.beats || []).find((b) => b.walkTo)?.walkTo;
  if (Array.isArray(dest) && dest.length >= 2) {
    const dx = dest[0] - pos[0];
    const dz = dest[1] - pos[2];
    if (Math.hypot(dx, dz) > 0.05) return Math.atan2(dx, dz);
  }
  if (Number.isFinite(Number(aSpec.yaw))) return Number(aSpec.yaw);
  return 0;
}

function isActionSideFrontFacing(posA, posB, onPos, fwd, side) {
  const ax = posB[0] - posA[0];
  const az = posB[2] - posA[2];
  const len = Math.hypot(ax, az);
  if (len < 1e-4) return true;
  // Normal pointing to the 'left' side of action line (matching sideOfActionLine: signed > 0)
  const nx = az / len;
  const nz = -ax / len;
  const dirX = side === 'left' ? nx : -nx;
  const dirZ = side === 'left' ? nz : -nz;
  // Strictly check front hemisphere so unilateral cuts don't tie with behind-the-back sides
  const dot = dirX * fwd[0] + dirZ * fwd[2];
  return dot > -0.10;
}

function buildEpisodeAxisLockMap(episode, scenesData) {
  CUT_AXIS_LOCK.clear();
  const cuts = episode?.cuts || [];

  // Group consecutive cuts sharing the same room and primary actor pair
  const chains = [];
  let curChain = null;
  for (const cut of cuts) {
    const actors = (cut.actors || []).filter((a) => a && a.id);
    if (actors.length < 2) {
      curChain = null;
      continue;
    }
    const sorted = [...actors].sort((a, b) => a.id.localeCompare(b.id));
    const pairOrder = [sorted[0].id, sorted[1].id];
    const pairKey = pairOrder.join('|');
    if (curChain && curChain.room === cut.room && curChain.pairKey === pairKey) {
      curChain.cuts.push({ cut, actors, sorted });
    } else {
      curChain = { room: cut.room, pairKey, pairOrder, cuts: [{ cut, actors, sorted }] };
      chains.push(curChain);
    }
  }

  for (const chain of chains) {
    const roomData = scenesData?.[chain.room] || null;
    let leftScore = 0;
    let rightScore = 0;
    let firstAuthoredSide = null;

    for (let ci = 0; ci < chain.cuts.length; ci++) {
      const { cut, actors, sorted } = chain.cuts[ci];
      const posA = estimateActorStaticPos(sorted[0], roomData);
      const posB = estimateActorStaticPos(sorted[1], roomData);
      const rawCam = cut.camera || {};

      if (rawCam.from?.pos) {
        const s = sideOfActionLine(posA, posB, rawCam.from.pos);
        if (s === 'left') leftScore += 2.5;
        else if (s === 'right') rightScore += 2.5;
        if (ci === 0 && (s === 'left' || s === 'right')) firstAuthoredSide = s;
        continue;
      }

      const onId = rawCam.on || cut.on || actors[0].id;
      const onSpec = actors.find((a) => a.id === onId) || actors[0];
      const onPos = estimateActorStaticPos(onSpec, roomData);
      const yaw = estimateActorYawForAxis(onSpec, actors, roomData);
      const fwd = [Math.sin(yaw), 0, Math.cos(yaw)];

      if (isActionSideFrontFacing(posA, posB, onPos, fwd, 'left')) leftScore += 1.0;
      if (isActionSideFrontFacing(posA, posB, onPos, fwd, 'right')) rightScore += 1.0;

      // Also prefer the unobstructed side of the room (e.g. avoid parking camera behind tall wardrobes/walls)
      const ax = posB[0] - posA[0];
      const az = posB[2] - posA[2];
      const aLen = Math.hypot(ax, az);
      if (aLen > 1e-4 && roomData?.items?.length) {
        const nx = az / aLen;
        const nz = -ax / aLen;
        const tallBoxes = roomData.items.filter((it) => it?.fp && !it.isFloorFlat && !it.isWallFixture && (it.worldMaxY ?? 0) >= 1.2);
        const sideClear = (sgn) => {
          const cx = onPos[0] + fwd[0] * 1.6 + nx * sgn * 1.1;
          const cz = onPos[2] + fwd[2] * 1.6 + nz * sgn * 1.1;
          const rw = (roomData.size?.[0] || 6) * 0.5 - 0.25;
          const rd = (roomData.size?.[1] || 6) * 0.5 - 0.25;
          if (Math.abs(cx) > rw || Math.abs(cz) > rd) return false;
          return !tallBoxes.some((b) => cx >= b.fp.minX - 0.25 && cx <= b.fp.maxX + 0.25 && cz >= b.fp.minZ - 0.25 && cz <= b.fp.maxZ + 0.25);
        };
        if (sideClear(1)) leftScore += 0.35;
        if (sideClear(-1)) rightScore += 0.35;
      }

      if (ci === 0) {
        const right = [-fwd[2], 0, fwd[0]];
        const sideSign = (rawCam.side || cut.side) === 'left' ? -1 : 1;
        const probeCam = [
          onPos[0] + fwd[0] * 2.0 + right[0] * (0.9 * sideSign),
          1.4,
          onPos[2] + fwd[2] * 2.0 + right[2] * (0.9 * sideSign),
        ];
        const s = sideOfActionLine(posA, posB, probeCam);
        if (s === 'left' || s === 'right') firstAuthoredSide = s;
      }
    }

    let chosenSide;
    if (Math.abs(leftScore - rightScore) > 0.25) {
      chosenSide = leftScore > rightScore ? 'left' : 'right';
    } else {
      chosenSide = firstAuthoredSide || 'right';
    }

    for (const { cut } of chain.cuts) {
      CUT_AXIS_LOCK.set(cut.id, {
        pairKey: chain.pairKey,
        pairOrder: chain.pairOrder,
        preferredWorldSide: chosenSide,
      });
    }
  }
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
  let prevGesture = null;
  let prevGestureStart = cutStartSec;
  let gestureTransitionT = Infinity;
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
    if (['action', 'phoneAction', 'holdPropId', 'seatItem', 'walkTo', 'posture'].some((key) => Object.hasOwn(b, key))) {
      actionStart = t;
    }
    if (Object.hasOwn(b, 'gesture') && b.gesture !== merged.gesture) {
      if (merged.gesture) {
        prevGesture = merged.gesture;
        prevGestureStart = gestureStart;
      }
      gestureStart = t;
      gestureTransitionT = Math.max(0, tSec - t);
    }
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
    prevGesture,
    prevGestureLocalT: Math.max(0, tSec - prevGestureStart),
    gestureTransitionT,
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

/** Props that belong to the action (held, carried, aimed at, focused, handed over): never "blockers". */
function actionPropIds(cut, specs = cut?.actors || []) {
  const ids = new Set();
  for (const a of specs) {
    if (!a) continue;
    if (a.holdPropId) ids.add(a.holdPropId);
    if (a.seatItem) ids.add(a.seatItem);
    for (const limb of ['leftArm', 'rightArm', 'leftLeg', 'rightLeg']) {
      const l = a.ik?.[limb];
      if (l?.carryProp) ids.add(l.carryProp);
      if (typeof l?.target === 'string') ids.add(l.target);
    }
    for (const b of a.beats || []) if (b.holdPropId) ids.add(b.holdPropId);
  }
  if (cut?.handover?.propId) ids.add(cut.handover.propId);
  if (cut?.camera?.focus?.id) ids.add(cut.camera.focus.id);
  return ids;
}

/** Cut pieces as yaw-rotated boxes (measured unrotated, cached per mesh). */
const PIECE_BOX = new WeakMap();
function cutPieceBlockers(cut, ignore) {
  const group = CUT_PIECES.get(cut?.id);
  if (!group) return [];
  const out = [];
  for (const child of group.children) {
    if (!child.name || ignore.has(child.name) || child.visible === false) continue;
    if (!PIECE_BOX.has(child)) {
      const saved = child.rotation.clone();
      child.rotation.set(0, 0, 0);
      child.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(child);
      child.rotation.copy(saved);
      child.updateMatrixWorld(true);
      if (box.isEmpty()) { PIECE_BOX.set(child, null); continue; }
      PIECE_BOX.set(child, { center: box.getCenter(new THREE.Vector3()).toArray(), half: box.getSize(new THREE.Vector3()).multiplyScalar(0.5).toArray() });
    }
    const b = PIECE_BOX.get(child);
    if (!b || Math.max(...b.half) < 0.05) continue;
    out.push({ id: child.name, kind: 'piece', center: b.center, half: b.half, yaw: child.rotation.y });
  }
  return out;
}

/** Everything that may stand in front of the people of a cut. */
function cutForegroundBlockers(cut, inst, specs) {
  const ignore = actionPropIds(cut, specs);
  return [...blockersFromRoomItems(inst?.data?.items || [], { ignore: [...ignore] }), ...cutPieceBlockers(cut, ignore)];
}

/** Head / chest / hips points of an actor from its live bones. */
function actorBodyPoints(actor) {
  const h = actor.vrm.humanoid;
  const at = (name) => (h.getRawBoneNode?.(name) || h.getNormalizedBoneNode(name))?.getWorldPosition(new THREE.Vector3());
  const head = getHeadWorld(actor);
  const hips = at('hips') || actor.vrm.scene.position.clone().add(new THREE.Vector3(0, 0.9, 0));
  const chest = at('upperChest') || at('chest') || hips.clone().lerp(head, 0.55);
  return { id: actor.id, head: head.toArray(), chest: chest.toArray(), hips: hips.toArray() };
}

/**
 * Same body points, quantised (10 cm) so the camera decision does not flip from frame to frame
 * with breathing or gestures: the QA'd camera is the rendered one, whatever the render order.
 */
function stableBodyPoints(actor) {
  const p = actorBodyPoints(actor);
  const feet = actor.vrm.scene.position;
  const q = (v) => Math.round(v * 10) / 10;
  const keep = (pt) => [feet.x, q(pt[1]), feet.z];
  return { id: p.id, head: keep(p.head), chest: keep(p.chest), hips: keep(p.hips) };
}

const FOREGROUND_DECISIONS = new Map();

function resolvePresetCameraEndpoints(camSpec, inst, activeSpecs, cut = null) {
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
  const targetBaseSpec = activeSpecs.find((s) => s.id === onId) || null;
  let anchor = new THREE.Vector3(0, 1.35, 0);
  let fwd = new THREE.Vector3(0, 0, 1);

  let walkMidPos = null;
  if (targetActor) {
    targetActor.vrm.scene.updateMatrixWorld(true);
    const head = getHeadWorld(targetActor);
    const feet = targetActor.vrm.scene.position.clone();
    anchor = preset === 'close' ? head.clone().add(new THREE.Vector3(0, -0.02, 0)) : feet.clone().lerp(head, 0.72);
    fwd = getForwardWorld(targetActor);

    // Stabilize camera heading & orbit reference for walking actors so delayed walkTo/route beats never teleport the camera
    const walkBeat = (targetBaseSpec?.beats || []).find((b) => b.route?.length >= 2 || b.walkTo);
    const refRoute = targetBaseSpec?.route?.length >= 2
      ? targetBaseSpec.route
      : walkBeat?.route?.length >= 2
        ? walkBeat.route
        : null;
    const rawWalkDest = targetBaseSpec?.walkTo || targetBaseSpec?.to || walkBeat?.walkTo || null;
    let walkStartPt = null;
    let walkEndPt = null;
    if (refRoute) {
      walkStartPt = refRoute[0];
      walkEndPt = refRoute.at(-1);
    } else if (
      (['walk_to', 'walk_line'].includes(targetBaseSpec?.action || '') || Boolean(rawWalkDest)) &&
      Array.isArray(rawWalkDest) && rawWalkDest.length >= 2
    ) {
      walkStartPt = targetBaseSpec?.from || [targetBaseSpec?.pos?.[0] ?? feet.x, targetBaseSpec?.pos?.[2] ?? feet.z];
      walkEndPt = rawWalkDest.length >= 3 ? [rawWalkDest[0], rawWalkDest[2]] : rawWalkDest;
    }
    if (walkStartPt && walkEndPt && targetBaseSpec?.yaw === undefined) {
      const dx = walkEndPt[0] - walkStartPt[0];
      const dz = walkEndPt[1] - walkStartPt[1];
      if (Math.hypot(dx, dz) > 0.08) {
        const wYaw = Math.atan2(dx, dz);
        fwd.set(Math.sin(wYaw), 0, Math.cos(wYaw)).normalize();
      }
      walkMidPos = [(walkStartPt[0] + walkEndPt[0]) * 0.5, feet.y, (walkStartPt[1] + walkEndPt[1]) * 0.5];
    }
  }

  let dist = 1.75;
  let defaultFov = 37;
  if (preset === 'establishing') { dist = 4.2; defaultFov = 46; }
  else if (preset === 'wide') { dist = 2.95; defaultFov = 43; }
  else if (preset === 'medium') { dist = 1.75; defaultFov = 37; }
  else if (preset === 'close') { dist = 1.02; defaultFov = 32; }
  else if (preset === 'deep') { dist = 2.25; defaultFov = 44; }
  else if (preset === 'ots') { dist = 1.48; defaultFov = 35; }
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
  } else if (preset === 'detail') {
    const zoneHit = camSpec.zone ? resolveRoomZoneTarget(camSpec.zone, inst?.data, cut?.pieces || []) : null;
    const firstPiece = (cut?.pieces || []).find((p) => Array.isArray(p?.pos));
    const fallbackItem = (inst?.data?.items || []).find((it) => !it.isFloorFlat && it.role !== 'wall');
    let dTarget = zoneHit?.pos || null;
    let dRadius = zoneHit?.radius ?? 0.28;
    let dNormal = zoneHit?.normal || null;
    if (!dTarget && firstPiece) {
      dTarget = [...firstPiece.pos];
      dRadius = 0.24;
    } else if (!dTarget && targetActor) {
      dTarget = [anchor.x, anchor.y, anchor.z];
      dNormal = [fwd.x, 0, fwd.z];
      dRadius = 0.32;
    } else if (!dTarget && fallbackItem) {
      const hit = resolveRoomZoneTarget(fallbackItem.id, inst?.data, cut?.pieces || []);
      dTarget = hit?.pos || [0, 1.0, 0];
      dRadius = hit?.radius ?? 0.35;
      dNormal = hit?.normal || null;
    }
    const dCam = computeDetailCamera({
      target: dTarget || [0, 1.05, 0],
      boundsRadius: dRadius,
      normal: dNormal,
      side: camSpec.side === 'left' ? 'left' : 'right',
      angle,
      move,
      fovDeg: resolveCamFov(camSpec, 32),
      aspect: RW / RH,
      roomData: inst?.data,
    });
    return {
      ...dCam,
      tilt: camSpec.tilt ?? 0,
      targetActorId: null,
    };
  } else if (preset === 'top') {
    const zoneHit = camSpec.zone ? resolveRoomZoneTarget(camSpec.zone, inst?.data, cut?.pieces || []) : null;
    const firstPiece = (cut?.pieces || []).find((p) => Array.isArray(p?.pos));
    const surfaceItem = (inst?.data?.items || []).find((it) => it.role === 'surface' || it.role === 'bed');
    let tTarget = zoneHit ? [zoneHit.pos[0], zoneHit.topY ?? zoneHit.pos[1], zoneHit.pos[2]] : null;
    let tExtent = zoneHit?.extent ?? 0.85;
    if (!tTarget && firstPiece) {
      tTarget = [...firstPiece.pos];
      tExtent = 0.65;
    } else if (!tTarget && surfaceItem) {
      const hit = resolveRoomZoneTarget(surfaceItem.id, inst?.data, cut?.pieces || []);
      tTarget = hit ? [hit.pos[0], hit.topY ?? hit.pos[1], hit.pos[2]] : [0, 0.78, 0];
      tExtent = hit?.extent ?? 0.95;
    } else if (!tTarget && targetActor) {
      const p = targetActor.vrm.scene.position;
      tTarget = [p.x, p.y + 0.78, p.z];
      tExtent = 0.95;
    }
    const tCam = computeTopDownCamera({
      target: tTarget || [0, 0.78, 0],
      surfaceExtent: tExtent,
      height: camSpec.height ?? null,
      side: camSpec.side === 'left' ? 'left' : 'right',
      move,
      fovDeg: resolveCamFov(camSpec, 42),
      aspect: RW / RH,
      roomData: inst?.data,
    });
    return {
      ...tCam,
      tilt: camSpec.tilt ?? 0,
      targetActorId: null,
    };
  } else if (preset === 'phone') {
    const zoneHit = camSpec.zone ? resolveRoomZoneTarget(camSpec.zone, inst?.data, cut?.pieces || []) : null;
    const actorInfo = targetActor
      ? { pos: targetActor.vrm.scene.position.toArray(), forward: [fwd.x, 0, fwd.z] }
      : null;
    const pCam = computePhoneCamera({
      target: zoneHit?.pos || null,
      actor: actorInfo,
      roomData: inst?.data,
      side: camSpec.side === 'left' ? 'left' : 'right',
      move,
      fovDeg: resolveCamFov(camSpec, 38),
    });
    return {
      ...pCam,
      tilt: camSpec.tilt ?? 0,
      targetActorId: null,
    };
  }
  let fov = resolveCamFov(camSpec, defaultFov);
  // Step camera back for telephoto lenses so close-ups/mediums stay naturally framed (never shrink wide dist)
  if (camSpec.lensMm != null || camSpec.lens != null || camSpec.fov != null) {
    const tanDefault = Math.tan(THREE.MathUtils.degToRad(defaultFov) * 0.5);
    const tanActual = Math.tan(THREE.MathUtils.degToRad(Math.max(14, Math.min(82, fov))) * 0.5);
    const opticalScale = THREE.MathUtils.clamp(tanDefault / Math.max(0.1, tanActual), 1.0, 1.75);
    dist *= opticalScale;
  }

  let yOff = 0.04;
  if (angle === 'low') yOff = preset === 'close' ? -0.22 : -0.42;
  else if (angle === 'high') yOff = preset === 'close' ? 0.34 : 0.72;

  // Collect other active actors for 180° axis locking & foreground occlusion avoidance
  const otherActors = activeSpecs
    .filter((s) => s.id !== onId && ACTORS[s.id]?.vrm?.scene)
    .map((s) => {
      const a = ACTORS[s.id];
      a.vrm.scene.updateMatrixWorld(true);
      const p = a.vrm.scene.position;
      return { id: s.id, pos: [p.x, p.y, p.z], heightM: a.heightM || 1.65 };
    });

  let sideSign = camSpec.side === 'left' ? -1 : 1;
  const axisLock = cut?.id && camSpec.lockAxis !== false ? CUT_AXIS_LOCK.get(cut.id) : null;
  let preferredWorldSide = camSpec.axisSide === 'left' || camSpec.axisSide === 'right'
    ? camSpec.axisSide
    : (axisLock?.preferredWorldSide || null);
  let pairPositions = null;

  const camRefAnchor = walkMidPos
    ? new THREE.Vector3(walkMidPos[0], anchor.y, walkMidPos[2])
    : anchor.clone();

  if (targetActor && otherActors.length >= 1 && preferredWorldSide && camSpec.lockAxis !== false) {
    const tPos = walkMidPos
      ? { x: walkMidPos[0], y: walkMidPos[1], z: walkMidPos[2] }
      : targetActor.vrm.scene.position;
    const axisChoice = resolveAxisSafeSide({
      targetActor: { id: targetActor.id, pos: [tPos.x, tPos.y, tPos.z], forward: [fwd.x, fwd.y, fwd.z] },
      otherActors,
      preferredWorldSide,
      pairOrder: axisLock?.pairOrder || null,
      fallbackSideSign: sideSign,
      dist,
    });
    if (axisChoice.matched) {
      sideSign = axisChoice.sideSign;
    }
    const partner = otherActors.find((o) => !axisLock?.pairOrder || axisLock.pairOrder.includes(o.id)) || otherActors[0];
    if (partner) {
      const pair = axisLock?.pairOrder || [targetActor.id, partner.id].sort((a, b) => a.localeCompare(b));
      pairPositions = pair[0] === targetActor.id ? [[tPos.x, tPos.y, tPos.z], partner.pos] : [partner.pos, [tPos.x, tPos.y, tPos.z]];
    }
  }

  // Optional named room sub-zone / feature framing (window, door, sofa, table, bed, desk, kitchen, or item id)
  const zoneTarget = camSpec.zone ? resolveRoomZoneTarget(camSpec.zone, inst?.data, cut?.pieces || []) : null;
  if (zoneTarget) {
    if (!targetActor) {
      anchor.set(zoneTarget.pos[0], zoneTarget.pos[1], zoneTarget.pos[2]);
      camRefAnchor.copy(anchor);
      if (Array.isArray(zoneTarget.normal)) {
        fwd.set(zoneTarget.normal[0], 0, zoneTarget.normal[2]).normalize();
      }
    } else {
      const zVec = new THREE.Vector3(zoneTarget.pos[0], zoneTarget.pos[1], zoneTarget.pos[2]);
      if (zVec.distanceTo(anchor) <= 2.6) {
        anchor.lerp(zVec, 0.25);
      }
    }
  }

  const right = new THREE.Vector3(-fwd.z, 0, fwd.x).normalize();

  // Rule-of-thirds / lead room offset so subject is off-center looking into the frame
  if (targetActor && (preset === 'medium' || preset === 'wide' || preset === 'close') && !camSpec.view) {
    anchor.add(right.clone().multiplyScalar(dist * 0.06 * -sideSign));
  }

  const lateralFrac = otherActors.length > 0 && preset !== 'establishing' ? 0.38 : 0.26;
  const requestedView = camSpec.view || null;
  let allowBehindTarget = false;
  let baseDir;
  if (requestedView) {
    const partner = otherActors[0] || null;
    const subjPos = targetActor
      ? (walkMidPos || targetActor.vrm.scene.position.toArray())
      : [anchor.x, anchor.y, anchor.z];
    const viewRes = computeViewCameraDirection({
      forward: [fwd.x, 0, fwd.z],
      side: sideSign < 0 ? 'left' : 'right',
      view: requestedView,
      lateralFrac,
      partnerPos: partner?.pos || null,
      subjectPos: subjPos,
    });
    allowBehindTarget = viewRes.allowBehind;
    baseDir = new THREE.Vector3(viewRes.dir[0], 0, viewRes.dir[2]).multiplyScalar(dist);
  } else {
    baseDir = fwd.clone().multiplyScalar(dist).add(right.clone().multiplyScalar(dist * lateralFrac * sideSign));
  }
  let basePos = camRefAnchor.clone().add(baseDir).add(new THREE.Vector3(0, yOff, 0));

  let isGroupShot = false;
  let groupDecision = null;
  // Multi-subject framing: explicit camera.subjects, camera.group, or automatic on wide presets
  const activeVisibleIds = activeSpecs
    .map((s) => s.id)
    .filter((id) => ACTORS[id]?.vrm?.scene && ACTORS[id].vrm.scene.visible !== false);
  const groupIds = pickGroupSubjectIds(camSpec, preset, activeVisibleIds);
  if (groupIds) {
    const subjEntries = [];
    for (const sid of groupIds) {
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
        side: sideSign < 0 ? 'left' : 'right',
        roomData: inst?.data,
      });
      const explicit = isExplicitGroup(camSpec);
      if (explicit || framed.fits || framed.ratio >= GROUP_AUTO_MIN_RATIO) {
        basePos.set(framed.pos[0], framed.pos[1], framed.pos[2]);
        anchor.set(framed.target[0], framed.target[1], framed.target[2]);
        camRefAnchor.copy(anchor);
        isGroupShot = true;
        dist = framed.dist;
        baseDir.copy(basePos).sub(anchor);
        groupDecision = { applied: true, ids: groupIds, explicit };
      } else {
        // The room cannot hold them all in 9:16: keep the single on camera.on, the QA suggests
        // covering the others with their own shots instead of squeezing everyone in.
        groupDecision = { applied: false, ids: groupIds, explicit, ratio: framed.ratio };
      }
    }
  }

  // Real 3D OTS framing: place camera behind the interlocutor's shoulder with clean lateral clearance
  let isOtsBehindOver = false;
  let otsOverId = null;
  if (preset === 'ots' && targetActor) {
    const overSpec = camSpec.over
      ? activeSpecs.find((s) => s.id === camSpec.over)
      : activeSpecs.find((s) => s.id !== onId);
    const overActor = overSpec && ACTORS[overSpec.id] ? ACTORS[overSpec.id] : null;
    if (overActor) {
      otsOverId = overActor.id;
      overActor.vrm.scene.updateMatrixWorld(true);
      const overHead = getHeadWorld(overActor);
      const overDir = overHead.clone().sub(anchor);
      overDir.y = 0;
      if (overDir.lengthSq() > 0.04) {
        overDir.normalize();
        const overRight = new THREE.Vector3(-overDir.z, 0, overDir.x).normalize();
        // Choose shoulder side matching preferredWorldSide if axis lock is active
        let otsSign = sideSign;
        if (preferredWorldSide && pairPositions) {
          const probe = (s) => overHead.clone().add(overDir.clone().multiplyScalar(0.68)).add(overRight.clone().multiplyScalar(0.42 * s));
          if (sideOfActionLine(pairPositions[0], pairPositions[1], probe(otsSign).toArray()) !== preferredWorldSide &&
              sideOfActionLine(pairPositions[0], pairPositions[1], probe(-otsSign).toArray()) === preferredWorldSide) {
            otsSign = -otsSign;
          }
        }
        basePos = overHead
          .clone()
          .add(overDir.multiplyScalar(0.76))
          .add(overRight.multiplyScalar(0.54 * otsSign))
          .add(new THREE.Vector3(0, yOff * 0.40 + 0.08, 0));
        isOtsBehindOver = true;
      }
    }
  }

  // Avoid furniture clipping, tall furniture sightline occlusion & foreground actor occlusion on preset cameras
  const anchorArr = [anchor.x, anchor.y, anchor.z];
  const camRefArr = [camRefAnchor.x, camRefAnchor.y, camRefAnchor.z];
  let safeBase = avoidCameraFurnitureCollision([basePos.x, basePos.y, basePos.z], camRefArr, inst?.data).pos;
  const occActors = isOtsBehindOver ? otherActors.filter((a) => a.id !== otsOverId) : otherActors;
  // A group shot already chose its angle against walls, tall furniture and bodies hiding each
  // other (computeMultiSubjectFraming). This single-subject pass treated the other subjects as
  // obstacles and refused any view behind camera.on, swinging zeqhrkq02lg3d C11 into the wall.
  if (preset !== 'establishing' && !isGroupShot) {
    safeBase = avoidForegroundActorOcclusion(safeBase, camRefArr, occActors, {
      sideSign,
      roomData: inst?.data,
      minClearanceM: walkMidPos ? 0.65 : (preset === 'close' ? 0.56 : 0.48),
      preferredWorldSide,
      pairPositions,
      targetForward: targetActor ? [fwd.x, 0, fwd.z] : null,
      allowBehindTarget,
    }).pos;
    safeBase = avoidCameraFurnitureCollision(safeBase, camRefArr, inst?.data).pos;
  }
  // A door, a wardrobe, a carried board between the camera and the people: turn around them to the
  // nearest azimuth that clears the frame (same side of the action line), before the QA has to.
  const subjectIdsForBlockers = isGroupShot ? (groupDecision?.ids || []) : (targetActor ? [targetActor.id] : []);
  if (cut && !isOtsBehindOver && !walkMidPos && subjectIdsForBlockers.length && preset !== 'pov') {
    const blockers = cutForegroundBlockers(cut, inst, activeSpecs);
    if (blockers.length) {
      const subjectsStatic = subjectIdsForBlockers.filter((id) => ACTORS[id]).map((id) => stableBodyPoints(ACTORS[id]));
      const othersStatic = activeSpecs
        .map((s) => s.id)
        .filter((id) => !subjectIdsForBlockers.includes(id) && ACTORS[id]?.vrm?.scene?.visible !== false && ACTORS[id])
        .map((id) => stableBodyPoints(ACTORS[id]));
      const q = (v) => Math.round(v * 20) / 20;
      const anchorQ = [q(camRefAnchor.x), q(camRefAnchor.y), q(camRefAnchor.z)];
      const posQ = [q(safeBase[0]), q(safeBase[1]), q(safeBase[2])];
      const key = `${cut.id}|${JSON.stringify(camSpec)}|${posQ}|${anchorQ}`;
      if (!FOREGROUND_DECISIONS.has(key)) {
        FOREGROUND_DECISIONS.set(key, pickClearAzimuth(
          { pos: posQ, target: anchorQ, fovDeg: fov, aspect: RW / RH },
          blockers,
          subjectsStatic,
          {
            others: othersStatic,
            roomData: inst?.data,
            sideOk: preferredWorldSide && pairPositions
              ? (p) => sideOfActionLine(pairPositions[0], pairPositions[1], p) === preferredWorldSide
              : null,
          },
        ));
      }
      const decision = FOREGROUND_DECISIONS.get(key);
      if (decision.offsetDeg) {
        const horiz = Math.hypot(safeBase[0] - camRefAnchor.x, safeBase[2] - camRefAnchor.z);
        const rel = new THREE.Vector3(decision.pos[0] - anchorQ[0], 0, decision.pos[2] - anchorQ[2]);
        rel.setLength(Math.min(horiz, rel.length()));
        safeBase = avoidCameraFurnitureCollision([camRefAnchor.x + rel.x, safeBase[1], camRefAnchor.z + rel.z], camRefArr, inst?.data).pos;
      }
    }
  }
  basePos.set(safeBase[0], safeBase[1], safeBase[2]);
  baseDir.copy(basePos).sub(camRefAnchor);

  const toPos = basePos.clone();
  let toFov = fov;
  let moveCurve = 'smooth';

  if (move === 'push') {
    if (isOtsBehindOver) {
      const safeTo = computeSafePushTarget(safeBase, anchorArr, 0.12, { otherActors, roomData: inst?.data, minDist: 0.95 });
      toPos.set(safeTo[0], safeTo[1], safeTo[2]);
      toFov = fov - 5;
    } else {
      const safeTo = computeSafePushTarget(safeBase, anchorArr, isGroupShot ? 0.08 : 0.24, { otherActors, roomData: inst?.data, minDist: preset === 'close' ? 0.80 : 1.15 });
      toPos.set(safeTo[0], safeTo[1], safeTo[2]);
      toFov = isGroupShot ? fov - 1 : fov - 4;
    }
  } else if (move === 'pull') {
    toPos.add(baseDir.clone().multiplyScalar(0.38));
    toFov = fov + 4;
  } else if (move === 'pan') {
    toPos.add(right.clone().multiplyScalar(0.55 * sideSign));
  } else if (move === 'whip' && !isGroupShot) {
    basePos.add(right.clone().multiplyScalar(1.10 * sideSign));
    moveCurve = 'whip';
  } else if (move === 'snap') {
    if (isOtsBehindOver) {
      const safeTo = computeSafePushTarget(safeBase, anchorArr, 0.12, { otherActors, roomData: inst?.data, minDist: 0.95 });
      toPos.set(safeTo[0], safeTo[1], safeTo[2]);
      toFov = fov - 5;
    } else {
      const safeTo = computeSafePushTarget(safeBase, anchorArr, 0.24, { otherActors, roomData: inst?.data, minDist: preset === 'close' ? 0.80 : 1.15 });
      toPos.set(safeTo[0], safeTo[1], safeTo[2]);
      toFov = fov - 5;
    }
    moveCurve = 'snap';
  }

  const clampedFrom = avoidCameraFurnitureCollision([basePos.x, basePos.y, basePos.z], anchorArr, inst?.data).pos;
  const clampedTo = avoidCameraFurnitureCollision([toPos.x, toPos.y, toPos.z], anchorArr, inst?.data).pos;
  return {
    from: { pos: clampedFrom, target: anchorArr, fov },
    to: { pos: clampedTo, target: anchorArr, fov: toFov },
    tilt: camSpec.tilt ?? 0,
    moveCurve,
    targetActorId: targetActor?.id || null,
    groupDecision,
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
// Read by render-frames-local.mjs to report the camera actually used for each frame.
if (typeof window !== 'undefined') window.__LAST_CAM__ = LAST_EPISODE_CAM;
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

/** The group framing decision of the frame just evaluated (read by the QA probe). */
let LAST_GROUP_DECISION = null;

function applyCameraForCut(cut, u, tSec, inst, activeSpecs, { motionTSec = tSec } = {}) {
  LAST_GROUP_DECISION = null;
  const rawCam = cut.camera || {};
  const camRoot = {
    ...rawCam,
    cam: rawCam.cam || rawCam.preset || cut.cam || cut.preset,
    angle: rawCam.angle || cut.angle,
    side: rawCam.side || cut.side,
    view: rawCam.view || cut.view,
    zone: rawCam.zone || cut.zone,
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
    const epCur = resolvePresetCameraEndpoints(activeCamSpec, inst, activeSpecs, cut);
    const epPrev = resolvePresetCameraEndpoints(prevCamSpec, inst, activeSpecs, cut);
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
    LAST_GROUP_DECISION = epCur.groupDecision ? { cutId: cut.id, ...epCur.groupDecision } : null;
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

  // Headroom safety guard for preset cameras: keep top of head inside frame without overshooting into the ceiling
  if (!activeCamSpec.from && !useHoldBody && targetActorId && ACTORS[targetActorId]) {
    const headTop = getHeadWorld(ACTORS[targetActorId]).add(new THREE.Vector3(0, 0.17, 0));
    const ndc = headTop.project(camera);
    if (ndc.y > 0.84 && ndc.z >= -1 && ndc.z <= 1) {
      const camDist = Math.max(0.5, camera.position.distanceTo(lookTarget));
      const halfH = camDist * Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5);
      const liftY = THREE.MathUtils.clamp((ndc.y - 0.78) * halfH * 0.85, 0, Math.min(0.42, halfH * 0.90));
      lookTarget.y += liftY;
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

function applyFocusedCamera(cameraSpec, resolveProp, handover, { u = 0, roomData = null } = {}) {
  const focus = cameraSpec.focus;
  const target = new THREE.Vector3();
  let focusBoundsRadius = 0;
  if (focus.type === 'point') {
    target.fromArray(focus.point);
  } else {
    const object = focus.type === 'handover' ? handover : resolveProp(focus.id);
    if (!object?.visible) throw new Error(`Camera focus is unavailable: ${focus.id || focus.type}`);
    const bounds = new THREE.Box3().setFromObject(object);
    if (bounds.isEmpty()) object.getWorldPosition(target);
    else {
      bounds.getCenter(target);
      focusBoundsRadius = bounds.getSize(new THREE.Vector3()).length() / 2;
    }
  }

  const preset = cameraSpec.cam || cameraSpec.preset || 'close';
  const move = cameraSpec.move || (preset === 'detail' || preset === 'top' ? 'push' : 'still');
  const s = u * u * (3 - 2 * u);

  if (preset === 'top' && !focus.offset) {
    const topCam = computeTopDownCamera({
      target: target.toArray(),
      surfaceExtent: Math.max(0.55, focusBoundsRadius * 1.8),
      height: cameraSpec.height ?? null,
      side: cameraSpec.side === 'left' ? 'left' : 'right',
      move,
      fovDeg: resolveCamFov(cameraSpec, 42),
      aspect: RW / RH,
      roomData,
    });
    const pos = topCam.from.pos.map((v, i) => v + (topCam.to.pos[i] - v) * s);
    const tgt = topCam.from.target.map((v, i) => v + (topCam.to.target[i] - v) * s);
    camera.fov = topCam.from.fov + (topCam.to.fov - topCam.from.fov) * s;
    camera.position.set(pos[0], pos[1], pos[2]);
    camera.aspect = RW / RH;
    camera.lookAt(tgt[0], tgt[1], tgt[2]);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    LAST_EPISODE_CAM.pos = camera.position.toArray();
    LAST_EPISODE_CAM.target = tgt;
    LAST_EPISODE_CAM.fov = camera.fov;
    return;
  }

  const offset = focus.offset || (focus.type === 'handover' ? [0.35, 0.28, 1.1] : [0.18, 0.48, 0.55]);
  const offsetVec = new THREE.Vector3(...offset);
  let baseFov = resolveCamFov(cameraSpec, preset === 'detail' ? 32 : 38);
  // The default offset (~0.75 m) suits hand props, but on a large focus object (a house, a
  // car, a wardrobe) it put the camera against its wall: f3e2vf9cr8m C01 rendered as a flat
  // dark frame. Back off along the same direction until the object fits the frame.
  if (!focus.offset && focusBoundsRadius > 0.6) {
    const vHalf = THREE.MathUtils.degToRad(baseFov) / 2;
    const hHalf = Math.atan(Math.tan(vHalf) * (RW / RH));
    const fitDist = Math.min(8, (focusBoundsRadius / Math.tan(Math.min(vHalf, hHalf))) * 1.1);
    if (fitDist > offsetVec.length()) {
      // The hand-prop offset looks down ~40°; on a building that only shows the roof.
      // Keep the horizontal heading but drop to a gentle ~12° elevation.
      const flat = Math.hypot(offsetVec.x, offsetVec.z) || 1;
      offsetVec.set(offsetVec.x / flat, Math.tan(THREE.MathUtils.degToRad(12)), offsetVec.z / flat).setLength(fitDist);
    }
  }
  // Subtle camera motion for detail B-roll / animated focus shots
  if (move === 'push' || move === 'snap') {
    offsetVec.multiplyScalar(1 - 0.14 * s);
    baseFov = Math.max(16, baseFov - 2.2 * s);
  } else if (move === 'pull') {
    offsetVec.multiplyScalar(1 + 0.16 * s);
    baseFov = Math.min(72, baseFov + 2.2 * s);
  } else if (move === 'pan') {
    const sideSign = cameraSpec.side === 'left' ? -1 : 1;
    const right = new THREE.Vector3(-offsetVec.z, 0, offsetVec.x).normalize();
    offsetVec.add(right.multiplyScalar(0.22 * sideSign * s));
  }
  camera.fov = baseFov;
  camera.position.copy(target).add(offsetVec);
  camera.aspect = RW / RH;
  camera.lookAt(target);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  LAST_EPISODE_CAM.pos = camera.position.toArray();
  LAST_EPISODE_CAM.target = target.toArray();
  LAST_EPISODE_CAM.fov = camera.fov;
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
  const warpedElapsedSince = (startSec) => actionElapsed(cut, tSec, startSec);

  const inst = ROOMS[cut.room] || Object.values(ROOMS)[0];
  for (const group of CUT_PIECES.values()) group.visible = false;
  if (!CUT_PIECES.has(cut.id)) {
    const group = new THREE.Group();
    for (const spec of cut.pieces || []) {
      const piece = createSetPiece(spec);
      if (!piece) {
        if (spec.kind === 'glb') {
          window.__RUNTIME_DIAGNOSTICS__.push({
            code: 'MISSING_PROP_ASSET',
            severity: 'error',
            propId: spec.id,
            detail: `GLB piece "${spec.id}" (model "${spec.model}") could not be built: model not loaded or no height/length given`,
          });
        }
        continue;
      }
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
  window.__RUNTIME_DIAGNOSTICS__ = [];

  // 4. Attach active actors & resolve per-actor beat state
  detachAllActors();
  const baseSpecs = cut.actors || [];
  const activeActors = [];
  for (const baseSp of baseSpecs) {
    const actor = ACTORS[baseSp.id];
    if (!actor) continue;
    inst.scene.add(actor.vrm.scene);
    const resolved = resolveActorSpecAtTime(baseSp, cut.startSec, tSec);
    activeActors.push({ actor, baseSp, ...resolved });
  }

  // People starting a gesture on the same word: the speaker leads, the others react a few frames later.
  const gestureStarts = activeActors
    .filter(({ sp }) => sp.gesture)
    .map(({ actor, gestureLocalT }) => ({ id: actor.id, startSec: tSec - gestureLocalT }));
  const speakerAt = (sec) => SPEAKER_SPANS.find((span) => sec >= span.start - 0.05 && sec <= span.end)?.speaker ?? null;

  // 5. Pose each active actor + morphology + calibrated interaction + beats + micro-motions
  const lipStats = {};
  const pendingHeldPropSyncs = [];
  const heldChecks = [];
  const INTERACTION_ACTIONS = new Set([
    'phone', 'phone_stand', 'film_camera', 'call_ear', 'text_view',
    'drink_handle', 'carry_body', 'pick_thin_pinch', 'type_discrete_keys',
    'play_two_hands', 'press_button',
  ]);

  const resolveHoldPropMesh = (propId) => {
    if (!propId) return null;
    if (inst.refs?.[propId]) return inst.refs[propId];
    if (pieces) {
      const p = pieces.getObjectByName(propId);
      if (p) return p;
    }
    return null;
  };

  for (let ai = 0; ai < activeActors.length; ai++) {
    const {
      actor,
      baseSp,
      sp,
      actionLocalT,
      gestureLocalT,
      prevGesture,
      prevGestureLocalT,
      gestureTransitionT,
      emotionSinceSec,
      lastBeatSec,
      beatIndex,
    } = activeActors[ai];
    const warpedActionLocalT = warpedElapsedSince(tSec - actionLocalT);
    const gestureStartSec = tSec - gestureLocalT;
    const reactionLag = sp.gesture && sp.gestureSync !== true
      ? reactionDelaySec(actor.id, gestureStartSec, gestureStarts, { speakerId: speakerAt(gestureStartSec) })
      : 0;
    const warpedGestureLocalT = Math.max(0, warpedElapsedSince(gestureStartSec) - reactionLag);
    const action = sp.action || (sp.walkTo ? 'walk_to' : 'stand');
    const holdHand = sp.hand === 'left' ? 'left' : 'right';
    const hasHeldProp = Boolean(sp.holdPropId && !INTERACTION_ACTIONS.has(action));
    let rightArmBusy = !!(sp.report || sp.heldPiece || (hasHeldProp && holdHand === 'right'));
    let leftArmBusy = !!(hasHeldProp && holdHand === 'left');
    // Hand shape for a busy hand, from the held object's size (grasp socket); default fist grip.
    let busyHandPreset = 'grip';
    let isSeated = false;
    let isWalking = false;

    if (sp.bodyBuild || actor.defaultBodyBuild) {
      applyBodyMorphology(actor, sp.bodyBuild || actor.defaultBodyBuild);
    }

    if (action === 'walk_navmesh') {
      isWalking = true;
      const fromU = sp.fromU ?? 0;
      const toU = sp.toU ?? 1;
      const navU = fromU + (toU - fromU) * animU;
      const rawNav = inst.data.nav?.path || [];
      if (sp.plantFeet !== false && rawNav.length >= 2) {
        const sliced = [];
        const steps = 16;
        for (let k = 0; k <= steps; k++) {
          const uSample = fromU + (toU - fromU) * (k / steps);
          const wp = sampleNavMeshPath(rawNav, uSample);
          sliced.push([wp.x, wp.z]);
        }
        applyPlantedRouteWalk(actor, sliced, animU, { yawOverride: sp.yaw ?? null, stepLenM: sp.stepLenM ?? 0.42 });
      } else {
        const wp = sampleNavMeshPath(rawNav, navU);
        applyWalkingStep(actor, [wp.x, 0, wp.z], wp.yaw, navU * Math.PI * (sp.cycles ?? 5.0), sp.speed ?? 0.78);
      }
    } else if (action === 'walk_to' && sp.route?.length) {
      isWalking = true;
      const walkStart = sp.fromSec ?? tSec - actionLocalT;
      const duration = Math.max(0.25, sp.durSec ?? Math.max(0.4, cut.endSec - walkStart));
      const elapsedWalk = warpedElapsedSince(walkStart);
      const progress = THREE.MathUtils.clamp(elapsedWalk / duration, 0, 1);
      const wp = sampleNavRoute(sp.route, progress);
      const yaw = sp.yaw ?? wp.yaw;
      if (progress >= 0.999 || sp.route.length === 1) {
        isWalking = false;
        setRelaxedStandingPose(actor, [wp.x, 0, wp.z], yaw, animTSec);
      } else if (sp.plantFeet !== false) {
        const settle = THREE.MathUtils.smoothstep(elapsedWalk - duration, 0, sp.settleSec ?? 0.20);
        applyPlantedRouteWalk(actor, sp.route, progress, { yawOverride: sp.yaw ?? null, settled: settle, stepLenM: sp.stepLenM ?? 0.42 });
      } else {
        applyWalkingStep(actor, [wp.x, 0, wp.z], yaw, progress * Math.PI * (sp.cycles ?? 3.2), sp.speed ?? 0.82);
      }
    } else if (action === 'walk_line' || (action === 'walk_to' && sp.walkTo)) {
      isWalking = true;
      const p0 = sp.from || [sp.pos?.[0] ?? 0, sp.pos?.[2] ?? 0];
      const rawDest = sp.walkTo || sp.to || [0, 0.5];
      let p1 = [0, 0.5];
      if (Array.isArray(rawDest) && rawDest.length >= 2) {
        p1 = rawDest.length >= 3 ? [rawDest[0], rawDest[2]] : rawDest;
      } else if (typeof rawDest === 'string' && inst.byId?.[rawDest]) {
        p1 = [inst.byId[rawDest].centerX, inst.byId[rawDest].centerZ];
      } else if (rawDest && typeof rawDest === 'object' && typeof rawDest.anchor === 'string' && inst.byId?.[rawDest.anchor]) {
        const off = rawDest.offset || [0, 0];
        p1 = [inst.byId[rawDest.anchor].centerX + (off[0] || 0), inst.byId[rawDest.anchor].centerZ + (off[1] || 0)];
      }
      const walkStart = sp.fromSec ?? tSec - actionLocalT;
      const walkDur = Math.max(0.25, sp.durSec ?? Math.max(0.4, cut.endSec - walkStart));
      const elapsedWalk = warpedElapsedSince(walkStart);
      const wu = Math.max(0, Math.min(1, elapsedWalk / walkDur));
      const x = p0[0] + (p1[0] - p0[0]) * wu;
      const z = p0[1] + (p1[1] - p0[1]) * wu;
      const yaw = sp.yaw ?? Math.atan2(p1[0] - p0[0], p1[1] - p0[1]);
      if (wu >= 0.999 && sp.stopAction !== 'walk') {
        isWalking = false;
        setRelaxedStandingPose(actor, [x, 0, z], yaw, animTSec);
      } else if (sp.plantFeet !== false) {
        const braking = Math.max(0, (wu - 0.72) / 0.28);
        const progress = wu + 0.28 * braking * braking * (1 - braking);
        const settle = THREE.MathUtils.smoothstep(elapsedWalk - walkDur, 0, sp.settleSec ?? 0.20);
        applyPlantedWalk(actor, p0, p1, yaw, progress, settle);
      } else {
        const dist = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
        const autoCycles = Math.max(1.5, dist / 0.42);
        applyWalkingStep(actor, [x, 0, z], yaw, wu * Math.PI * (sp.cycles ?? autoCycles), sp.speed ?? 0.82);
      }
    } else if (action === 'sit_down' || action === 'stand_up') {
      const item = sp.seatItem ? inst.byId[sp.seatItem] : null;
      const seat = inst.data.sockets?.seats?.find((socket) => socket.id === sp.seatItem);
      const pos = sp.pos || (seat ? [seat.x, 0, seat.z] : item ? [item.centerX, 0, item.centerZ] : [0, 0, 0]);
      const yaw = sp.yaw ?? seat?.rotY ?? item?.rotY ?? 0;
      if (sp.seatItem && sp.chairYaw !== undefined && inst.refs[sp.seatItem]) {
        inst.refs[sp.seatItem].rotation.y = sp.chairYaw;
      }
      const transDur = Math.max(0.35, sp.durSec ?? Math.min(1.2, Math.max(0.65, animDur * 0.75)));
      const transU = THREE.MathUtils.clamp(warpedActionLocalT / transDur, 0, 1);
      isSeated = action === 'sit_down' ? transU >= 0.5 : transU < 0.5;
      applySeatTransition(actor, pos, yaw, transU, animTSec, {
        direction: action,
        seatHeight: sp.seatHeight ?? seat?.y ?? 0.44,
        forwardOffset: sp.forwardOffset ?? 0.05,
      });
    } else if (action === 'seat' || (action === 'bend_inspect' && sp.seatItem) || (action === 'phone' && sp.seatItem)) {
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
      } else if (action === 'bend_inspect') {
        applyUpperBodyPosture(actor, 'bend_inspect', { isSeated: true, intensity: sp.postureIntensity ?? 1.0 });
      }
    } else if (action === 'phone') {
      const pos = sp.pos || [0, 0, 0];
      const yaw = sp.yaw ?? 0;
      setRelaxedStandingPose(actor, pos, yaw, animTSec);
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
    } else {
      const pos = sp.pos || [0, 0, 0];
      let yaw = sp.yaw ?? 0;
      if (sp.faceActor && ACTORS[sp.faceActor]) {
        const otherSpec = baseSpecs.find((s) => s.id === sp.faceActor);
        const otherItem = otherSpec?.seatItem ? inst.byId[otherSpec.seatItem] : null;
        const ox = otherSpec?.pos?.[0] ?? otherItem?.centerX ?? 0;
        const oz = otherSpec?.pos?.[2] ?? otherItem?.centerZ ?? 0;
        yaw = Math.atan2(ox - pos[0], oz - pos[2]);
      } else if (action === 'walk_to' && sp.yaw === undefined) {
        // Pre-orient standing actor toward upcoming beat walkTo/route so there is no 180° flip when walking starts
        const nextWalkBeat = (baseSp?.beats || []).find((b) => b.route?.length >= 2 || b.walkTo);
        if (nextWalkBeat?.route?.length >= 2) {
          const pA = nextWalkBeat.route[0];
          const pB = nextWalkBeat.route.at(-1);
          if (Math.hypot(pB[0] - pA[0], pB[1] - pA[1]) > 0.05) {
            yaw = Math.atan2(pB[0] - pA[0], pB[1] - pA[1]);
          }
        } else if (Array.isArray(nextWalkBeat?.walkTo) && nextWalkBeat.walkTo.length >= 2) {
          const wx = nextWalkBeat.walkTo[0];
          const wz = nextWalkBeat.walkTo.length >= 3 ? nextWalkBeat.walkTo[2] : nextWalkBeat.walkTo[1];
          if (Math.hypot(wx - pos[0], wz - pos[2]) > 0.05) {
            yaw = Math.atan2(wx - pos[0], wz - pos[2]);
          }
        }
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
        const resolvedProp = sp.holdPropId ? resolveHoldPropMesh(sp.holdPropId) : null;
        if (sp.holdPropId && !resolvedProp) {
          window.__RUNTIME_DIAGNOSTICS__.push({
            code: 'MISSING_PROP_ASSET',
            severity: 'error',
            actorId: actor.id,
            propId: sp.holdPropId,
            detail: `Requested holdPropId "${sp.holdPropId}" not found in room refs or cut.pieces`,
          });
        }
        const propMesh = resolvedProp
          ? resolvedProp
          : isPhone
            ? HAND_PHONE
            : (!sp.holdPropId ? HAND_MUG : null);
        if (propMesh) {
          if (!propMesh.parent) inst.scene.add(propMesh);
          propMesh.visible = true;
          // The real prop is the target: the hand reaches where the phone/journal/mug actually is,
          // not an imaginary one 30 cm in front of the actor.
          const restPos = resolvedProp ? propRestPosition(resolvedProp) : undefined;
          const cutIdx = EPISODE.cuts.indexOf(cut);
          const releaseAtSec = sp.releaseAt ? resolveBeatTime(sp.releaseAt, cut.startSec) : null;
          const frame = interactionFrameAt(warpedActionLocalT, {
            window: STANDARD_TIMING_WINDOW,
            continuing: continuesInteraction(EPISODE.cuts[cutIdx - 1], actor.id, intAction, sp.holdPropId),
            releaseAtLocalSec: releaseAtSec === null ? null : Math.max(0, releaseAtSec - cut.startSec),
          });
          const intHand = sp.hand === 'left' ? 'left' : 'right';
          if (intHand === 'left') leftArmBusy = true;
          busyHandPreset = graspSocketFor(propSize(propMesh)).handPreset;
          const propLabel = sp.holdPropId || (isPhone ? 'phone' : 'mug');
          const solveSpec = {
            action: intAction,
            mesh: propMesh,
            yaw,
            basePos: [pos[0], 0, pos[2]],
            hand: sp.hand || 'right',
            ...(restPos ? { restPos } : {}),
          };
          // Does kimodo actually bring the hand to the object? Probed once per interaction at
          // mid-hold; when it misses (or gives up on an object within reach), our own
          // reach -> grasp -> hold timeline takes over for the whole interaction.
          const fallbackKey = `${cut.id}|${actor.id}|${intAction}|${propLabel}|${intHand}`;
          if (!INTERACTION_FALLBACK_CACHE.has(fallbackKey)) {
            const probe = probeKimodoGrasp(actor, solveSpec, intHand, propMesh, STANDARD_TIMING_WINDOW);
            const shoulder = actor.vrm.humanoid.getNormalizedBoneNode(`${intHand}UpperArm`)?.getWorldPosition(new THREE.Vector3());
            if (resolvedProp) restoreProp(propMesh);
            const reachable = !resolvedProp || !shoulder ||
              new THREE.Box3().setFromObject(propMesh).distanceToPoint(shoulder) <=
                armLength(actor, intHand) * 0.97 + trunkLength(actor, intHand) * Math.sin(MAX_REACH_LEAN_RAD);
            INTERACTION_FALLBACK_CACHE.set(fallbackKey, { ...probe, reachable, use: needsInteractionFallback({ ...probe, reachable }) });
          }
          const fallback = INTERACTION_FALLBACK_CACHE.get(fallbackKey);
          let resInt;
          if (fallback.use) {
            const fb = poseInteractionFallback(actor, {
              action: intAction,
              mesh: propMesh,
              hand: intHand,
              preset: busyHandPreset,
              frame,
              timing: STANDARD_TIMING_WINDOW,
              restProp: Boolean(resolvedProp),
            });
            resInt = { feasible: true, state: `fallback_${fb.phase}` };
            if (fb.attached) {
              const sync = { kind: 'graspOffset', actor, pm: propMesh, hand: intHand, preset: busyHandPreset, offset: fb.offset, worldQuat: fb.worldQuat };
              syncGraspOffsetProp(sync);
              pendingHeldPropSyncs.push(sync);
              heldChecks.push({ actor, pm: propMesh, hand: intHand, preset: busyHandPreset, propId: propLabel, source: `${intAction} (fallback)` });
            }
            window.__RUNTIME_DIAGNOSTICS__.push({
              code: 'INTERACTION_FALLBACK',
              severity: 'warning',
              actorId: actor.id,
              propId: sp.holdPropId || null,
              detail: `kimodo ${intAction} ${fallback.feasible ? 'missed' : 'gave up on'} "${propLabel}" (palm up to ${(fallback.gapM * 100).toFixed(0)} cm from it while it should be held): built-in reach/grasp used instead`,
            });
          } else {
            resInt = solveCalibratedInteraction(actor, { ...solveSpec, frame });
            if (resInt?.feasible !== false && interactionHolds(frame, STANDARD_TIMING_WINDOW)) {
              heldChecks.push({ actor, pm: propMesh, hand: intHand, preset: busyHandPreset, propId: propLabel, source: intAction });
            }
          }
          if (resInt && resInt.feasible === false) {
            const reach = restPos ? Math.hypot(restPos.x - pos[0], restPos.z - pos[2]) : null;
            window.__RUNTIME_DIAGNOSTICS__.push({
              code: 'INTERACTION_INFEASIBLE',
              severity: 'error',
              actorId: actor.id,
              propId: sp.holdPropId || null,
              detail: `${actor.id} cannot ${intAction}${sp.holdPropId ? ` "${sp.holdPropId}"` : ''}: ${resInt.failureCode || 'infeasible'}${reach !== null ? ` (prop ${reach.toFixed(2)} m from the actor's feet)` : ''}`,
              ...(restPos ? { measure: { distM: Number(reach.toFixed(3)), propPos: restPos.toArray().map((v) => Number(v.toFixed(3))) } } : {}),
            });
          }
          if (isPhone) {
            window.__LAST_PHONE_SOLVE__ = { action: intAction, feasible: resInt.feasible, state: resInt.state, frame };
          }
        }
      } else if (action === 'bend_inspect') {
        applyUpperBodyPosture(actor, 'bend_inspect', { isSeated: false, intensity: sp.postureIntensity ?? 1.0 });
      }
    }

    // Composable posture overlay (works both seated & standing!)
    if (sp.posture) {
      applyUpperBodyPosture(actor, sp.posture, { isSeated, intensity: sp.postureIntensity ?? 1.0 });
    }

    // Optional binary .vrma / Mixamo gesture (policy-aware one-shot vs loop + smooth beat crossfade)
    let gestureState = { activeWeight: 0, phase: 'done', duration: 0, loop: false };
    const blendSec = Math.max(0.06, sp.gestureBlendSec ?? 0.18);
    if (prevGesture && GESTURES[prevGesture] && gestureTransitionT < blendSec && (!rightArmBusy || sp.report)) {
      const fadeOut = 1 - (gestureTransitionT / blendSec);
      const warpedPrevT = warpedElapsedSince(tSec - prevGestureLocalT);
      applyVrmaGesture(actor, prevGesture, GESTURES[prevGesture], warpedPrevT, {
        weight: (sp.gestureWeight ?? 1.0) * fadeOut,
        fullBody: !!sp.gestureFullBody && !isSeated,
        skipRightArm: rightArmBusy,
        blendInSec: 0.04,
        overshoot: 0,
      });
    }
    if (sp.gesture && GESTURES[sp.gesture] && (!rightArmBusy || sp.report || sp.holdPropId)) {
      gestureState = applyVrmaGesture(actor, sp.gesture, GESTURES[sp.gesture], warpedGestureLocalT, {
        loop: sp.gestureLoop, // undefined -> policy-driven one-shot vs loop!
        weight: sp.gestureWeight ?? 1.0,
        fullBody: !!sp.gestureFullBody && !isSeated,
        skipRightArm: rightArmBusy,
        blendInSec: blendSec,
        holdSec: sp.gestureHoldSec,
        blendOutSec: sp.gestureBlendOutSec,
        returnToIdle: sp.gestureReturnToIdle,
      });
    } else if (sp.gesture && !GESTURES[sp.gesture]) {
      window.__RUNTIME_DIAGNOSTICS__.push({
        code: 'MISSING_GESTURE_ASSET',
        severity: 'error',
        actorId: actor.id,
        detail: `Requested gesture "${sp.gesture}" failed to load`,
      });
    }

    // Permanent natural micro-movements + relaxed finger curl
    applyIdleMicroMotion(actor, animTSec, {
      intensity: sp.microIntensity ?? 1.0,
      listening: !!sp.listening,
      seed: ai + 1,
      isSeated,
      skipHands: rightArmBusy || leftArmBusy || !!sp.handL || !!sp.handR,
    });

    if (lastBeatSec !== null && tSec - lastBeatSec <= 0.38) {
      applyBeatRecoil(actor, warpedElapsedSince(lastBeatSec), {
        intensity: sp.beatRecoil ?? 1.0,
        isSeated,
        direction: beatIndex % 2 === 0 ? 1 : -1,
      });
    }

    if (hasHeldProp) {
      const heldMesh = resolveHoldPropMesh(sp.holdPropId);
      if (heldMesh) busyHandPreset = graspSocketFor(propSize(heldMesh)).handPreset;
    }
    if (sp.handL) applyHandPreset(actor, 'left', sp.handL);
    else if (leftArmBusy) applyHandPreset(actor, 'left', busyHandPreset);
    if (sp.handR) applyHandPreset(actor, 'right', sp.handR);
    else if (rightArmBusy) applyHandPreset(actor, 'right', busyHandPreset);

    // Facial acting + STRICT dialogue-only lip-sync + controlled talking gestures composition
    const ft = FACIALS[actor.id];
    if (ft) {
      const ovEmo = sp.emotion
        ? { emotion: sp.emotion, intensity: sp.emotionIntensity ?? 1.0, sinceSec: emotionSinceSec }
        : null;
      lipStats[actor.id] = ft.apply(actor.vrm, tSec, ovEmo);
      const allowTalkGest = sp.talkingGestures !== false && (
        !sp.gesture ||
        sp.gesture === 'idle_relaxed' ||
        gestureState.activeWeight < 0.35
      );
      if (lipStats[actor.id].speakingEnergy > 0.05 && allowTalkGest) {
        const atten = sp.gesture && sp.gesture !== 'idle_relaxed'
          ? Math.max(0.25, 1 - gestureState.activeWeight * 0.65)
          : 1.0;
        applyTalkingGestures(actor, tSec, lipStats[actor.id].speakingEnergy * 0.72 * atten, {
          rightArmBusy,
          leftArmBusy,
        });
      }
    }

    if (sp.eyes) applyEyeGaze(actor, sp.eyes);

    // Generic held prop (from room refs OR cut.pieces) with IK arm presentation + optional release
    if (sp.holdPropId && !INTERACTION_ACTIONS.has(action) && action !== 'phone') {
      const pm = resolveHoldPropMesh(sp.holdPropId);
      if (!pm) {
        window.__RUNTIME_DIAGNOSTICS__.push({
          code: 'MISSING_PROP_ASSET',
          severity: 'error',
          actorId: actor.id,
          propId: sp.holdPropId,
          detail: `Requested holdPropId "${sp.holdPropId}" not found in room refs or cut.pieces`,
        });
      } else {
        const holdPose = sp.holdPose || 'carry';
        const limbName = holdHand === 'left' ? 'leftArm' : 'rightArm';
        const hasManualArmIk = Boolean(sp.ik?.[limbName]);
        if (!hasManualArmIk && holdPose !== 'none') {
          actor.vrm.update(0);
          actor.vrm.scene.updateMatrixWorld(true);
          const headW = getHeadWorld(actor);
          const chestNode = actor.vrm.humanoid.getNormalizedBoneNode('upperChest') || actor.vrm.humanoid.getNormalizedBoneNode('chest');
          const chestPos = chestNode
            ? chestNode.getWorldPosition(new THREE.Vector3())
            : new THREE.Vector3(actor.vrm.scene.position.x, actor.vrm.scene.position.y + 1.18, actor.vrm.scene.position.z);
          const fwdW = getForwardWorld(actor);
          // In Three.js (+Y up, +Z forward), +X is actor's LEFT and -X is actor's RIGHT
          const leftW = new THREE.Vector3(fwdW.z, 0, -fwdW.x).normalize();
          const sideSign = holdHand === 'left' ? 1 : -1;

          let targetV;
          if (holdPose === 'eat_bite') {
            const biteCycle = 0.5 - 0.5 * Math.cos(Math.min(Math.PI * 2, warpedActionLocalT * 2.6));
            // Keep palm at chin/lower-mouth level so held food reaches mouth without obscuring eyes/nose
            const biteY = THREE.MathUtils.lerp(chestPos.y - 0.02, headW.y - 0.17, biteCycle);
            const biteFwd = THREE.MathUtils.lerp(0.30, 0.25, biteCycle);
            const biteLat = THREE.MathUtils.lerp(0.16, 0.08, biteCycle) * sideSign;
            targetV = new THREE.Vector3(chestPos.x, biteY, chestPos.z)
              .addScaledVector(fwdW, biteFwd)
              .addScaledVector(leftW, biteLat);
          } else if (holdPose === 'inspect') {
            targetV = new THREE.Vector3(chestPos.x, chestPos.y - 0.02, chestPos.z)
              .addScaledVector(fwdW, 0.38)
              .addScaledVector(leftW, 0.15 * sideSign);
          } else if (holdPose === 'present' || holdPose === 'offer') {
            targetV = new THREE.Vector3(chestPos.x, chestPos.y + 0.04, chestPos.z)
              .addScaledVector(fwdW, 0.40)
              .addScaledVector(leftW, 0.14 * sideSign);
          } else {
            // 'carry': clearly visible at waist/lower-chest height in front of torso
            targetV = new THREE.Vector3(chestPos.x, chestPos.y - 0.06, chestPos.z)
              .addScaledVector(fwdW, 0.28)
              .addScaledVector(leftW, 0.18 * sideSign);
          }
          solveVrmLimbIk(THREE, actor, limbName, [targetV.x, targetV.y, targetV.z], { weight: 0.94 });
        }
        const holdOff = sp.holdOffset || [0, -0.028, 0.015];
        attachHeldPropToHand(actor, pm, holdHand, holdOff);
        pendingHeldPropSyncs.push({ kind: 'attach', actor, pm, hand: holdHand, offset: holdOff, release: sp.release || null });
        if (!sp.release || tSec < resolveBeatTime(sp.release, cut.startSec)) {
          heldChecks.push({ actor, pm, hand: holdHand, preset: 'grip', propId: sp.holdPropId, source: `hold ${holdPose}` });
        }
        if (sp.release) {
          evaluatePropRelease(pm, pm.position.clone(), sp.release, tSec);
        }
      }
    }

    if (sp.boneOffsets) applyBoneOffsets(actor, sp.boneOffsets);

    // Wave-3 analytical 2-bone IK + prop hand-lock + automatic foot grounding
    if (sp.ik && typeof sp.ik === 'object') {
      const ramp = sp.ik.reachInSec
        ? easeRamp(localT / Math.max(0.05, Number(sp.ik.reachInSec)))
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
        if (limbSpec.carryProp) {
          const propObj = resolveHoldPropMesh(limbSpec.carryProp);
          if (propObj) {
            const cSide = limb === 'leftArm' ? 'left' : 'right';
            const grip = limbSpec.carryGrip ? resolveCarryGrip(limbSpec.carryGrip, cSide) : null;
            if (grip) applyHandPreset(actor, cSide, grip.hand);
            const cOff = limbSpec.carryOffset || grip?.offset || [0, 0.02, 0.04];
            const cRot = limbSpec.carryRot || grip?.rot || [0, 0, 0];
            lockPropToVrmHand(THREE, actor, cSide, propObj, { offset: cOff, rotOffset: cRot });
            pendingHeldPropSyncs.push({ kind: 'lock', actor, pm: propObj, hand: cSide, offset: cOff, rotOffset: cRot });
            heldChecks.push({ actor, pm: propObj, hand: cSide, preset: grip?.hand === 'pinch' ? 'pinch' : 'grip', propId: limbSpec.carryProp, source: `ik.${limb}.carryProp` });
          }
        }
      }
    }
    const nonGroundedActions = new Set(['seat', 'phone', 'floor', 'lie', 'kneel', 'sit_chair', 'sit_floor', 'lie_bed', 'sit_down', 'stand_up']);
    const shouldGroundFeet = sp.ik?.groundFeet !== false && !isSeated && !isWalking && !nonGroundedActions.has(action);
    if (shouldGroundFeet) {
      groundVrmFeet(THREE, actor, { floorY: sp.pos?.[1] ?? 0 });
    }
    resolveArmTorsoSelfCollision(actor, {
      allowCrossed: sp.gesture === 'crossed_arms_annoyed' || Boolean(sp.allowCrossed),
      skipLeft: Boolean(sp.ik?.leftArm || leftArmBusy || cut.duo),
      skipRight: Boolean(sp.ik?.rightArm || rightArmBusy || cut.handover || cut.duo),
    });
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
  let handoverObject;
  if (transfer && ACTORS[transfer.donor] && ACTORS[transfer.receiver]) {
    if (!window.__HAND_ENVELOPE__) {
      window.__HAND_ENVELOPE__ = createPaperReport();
    }
    handoverObject = transfer.propId ? resolveHoldPropMesh(transfer.propId) : window.__HAND_ENVELOPE__;
    if (!handoverObject) throw new Error(`Missing handover prop: ${transfer.propId}`);
    if (!transfer.propId) inst.scene.add(handoverObject);
    // Hands hold the ends of the object: without a declared size the old 0.14 m (half an A4 sheet)
    // default left a 15 cm phone floating in mid-air between the two hands.
    const gripHalfLength = transfer.propId
      ? ((cut.pieces || []).find((piece) => piece.id === transfer.propId)?.size?.[1] / 2 || propHalfLength(handoverObject))
      : undefined;
    const startSec = resolveBeatTime(transfer, sourceCut.startSec);
    const handoverPreset = graspSocketFor(propSize(handoverObject)).handPreset;
    const handoverRes = solveCalibratedHandover(ACTORS[transfer.donor], ACTORS[transfer.receiver], handoverObject, {
      handPreset: handoverPreset,
      gripHalfLength: gripHalfLength || undefined,
      localT: warpedElapsedSince(startSec),
      durationSec: transfer.durSec ?? sourceCut.endSec - startSec,
      receiverHold: transfer.receiverHold,
      releaseDonor: transfer.releaseDonor,
      staged: transfer.atWord !== undefined || transfer.atLocalSec !== undefined || transfer.atSec !== undefined ||
        EPISODE.cuts.some((candidate) => candidate.handover?.continueFrom === sourceCut.id),
    });
    if (handoverRes?.owner) {
      heldChecks.push({ actor: ACTORS[handoverRes.owner], pm: handoverObject, hand: 'right', preset: handoverPreset, propId: transfer.propId || 'envelope', source: 'handover' });
    }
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
  const activeCamSpec = cut.camera?.focus
    ? cut.camera
    : applyCameraForCut(cut, animU, tSec, inst, baseSpecs, { motionTSec: animTSec });
  if (activeCamSpec.focus && activeActors.some(({ sp }) => sp.lookAt === 'camera')) {
    applyFocusedCamera(activeCamSpec, resolveHoldPropMesh, handoverObject, { u: animU, roomData: inst?.data });
  }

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
  const nonSequential = LAST_EVAL_FRAME_IDX === null || frameIdx !== LAST_EVAL_FRAME_IDX + 1;
  LAST_CUT_ID = cut.id;
  LAST_EVAL_FRAME_IDX = frameIdx;
  for (const { actor } of activeActors) {
    if (cutChanged || nonSequential) {
      actor.vrm.springBoneManager?.reset();
      actor.vrm.update(1 / 60);
      actor.vrm.update(1 / 60);
    } else {
      actor.vrm.update((1 / fps) * speedEnv.speedScale);
    }
    actor.vrm.scene.updateMatrixWorld(true);
  }

  // Final post-update held-prop lock so props stay glued to the finalized skinned palm mesh
  for (const sync of pendingHeldPropSyncs) {
    if (sync.kind === 'lock') {
      lockPropToVrmHand(THREE, sync.actor, sync.hand, sync.pm, { offset: sync.offset, rotOffset: sync.rotOffset });
    } else if (sync.kind === 'graspOffset') {
      syncGraspOffsetProp(sync);
    } else {
      attachHeldPropToHand(sync.actor, sync.pm, sync.hand, sync.offset);
      if (sync.release) evaluatePropRelease(sync.pm, sync.pm.position.clone(), sync.release, tSec);
    }
  }
  inst.scene.updateMatrixWorld(true);
  auditHeldObjects(heldChecks);

  if (activeCamSpec.focus) applyFocusedCamera(activeCamSpec, resolveHoldPropMesh, handoverObject, { u: animU, roomData: inst?.data });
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
        loop: typeof sp.gestureLoop === 'boolean' ? sp.gestureLoop : undefined,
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
    look: resolveCutLook(pipSpec, { look: 'vibrant' }),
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
  const dofStrength = cut.dof ?? (
    camType === 'phone' || cut.phoneShot
      ? 0.72
      : (camType === 'close' || camType === 'ots' || camType === 'deep' || camType === 'detail' ? 0.55 : 0.0)
  );
  const lookMode = resolveCutLook(cut, EPISODE);
  window.__LAST_LOOK__ = lookMode;

  composer.render(renderer, inst.scene, camera, 1.85, 0.12, { dofStrength, focusDepth: 0.92, look: lookMode });

  octx.clearRect(0, 0, MW, MH);
  octx.drawImage(glCanvas, 0, 0, MW, MH);

  const fgKind = cut.foreground ?? cut.fg ?? cut.camera?.foreground ?? cut.camera?.fg ?? (camType === 'deep' ? 'doorframe' : 'none');
  const cutIdxSeed = Math.max(0, (EPISODE.cuts || []).findIndex((c) => c.id === cut.id));
  drawForegroundDepth2D(octx, fgKind, preU, MW, MH, cutIdxSeed);

  // Screen-space 2D character accents (eliminates hair clipping)
  drawCharacterFx2D(octx, activeActors, camera, tSec, MW, MH);

  if (cut.vfx && cut.vfx.length) {
    drawPostVfx2D(octx, cut.vfx, tSec, cut.startSec, MW, MH);
  }
  if (cut.transition) {
    drawCutTransition2D(octx, cut.transition, tSec, cut.startSec, MW, MH);
  }
  if (cut.overlay || (cut.overlays && cut.overlays.length) || cut.phoneShot) {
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
    look: resolveCutLook(cut, EPISODE),
    isInsert2d: cut?.subject === 'insert2d',
    hasOverlay: Boolean(cut?.overlay || cut?.overlays?.length),
    detectEmptyFrame: true,
  });
  // The framed actor must actually be on screen (f3e2vf9cr8m C08: a "deep" shot on the friend
  // showed only the wifi box). POV cameras look from the actor's eyes; close inserts with a
  // focus prop legitimately frame the object instead.
  const camSpec = cut?.camera || {};
  const onId = camSpec.on;
  const camName = camSpec.cam || cut?.cam || 'medium';
  const exempt =
    camName === 'pov' ||
    camName === 'detail' ||
    camName === 'top' ||
    camName === 'phone' ||
    Boolean(cut?.phoneShot) ||
    (camName === 'close' && camSpec.focus);
  if (onId && !exempt && (cut?.actors || []).some((a) => a.id === onId)) {
    const subj = stats.subjects.find((x) => x.id === onId && x.inFrame);
    const box = boxes.find((b) => b.id === onId);
    const areaPct = box ? (100 * (box.x1 - box.x0) * (box.y1 - box.y0)) / (pw * ph) : 0;
    if (!subj || areaPct < 0.5) {
      diag.issues.push({
        code: 'FRAMED_ACTOR_MISSING',
        severity: 'error',
        detail: `camera.on "${onId}" is ${subj ? `only ${areaPct.toFixed(2)}% of the frame` : 'not in frame'}`,
      });
      diag.ok = false;
    }
  }
  // A group shot must show every member's head. A box clipped to the frame edge still had area,
  // so zeqhrkq02lg3d C06 (the mother reduced to one arm) passed: test the head itself.
  const decision = LAST_GROUP_DECISION?.cutId === cut?.id ? LAST_GROUP_DECISION : null;
  const preset = camSpec.cam || camSpec.preset || cut?.cam || 'medium';
  if (decision?.applied) {
    const cutOff = decision.ids.filter((id) => ACTORS[id] && !isHeadInFrame(ACTORS[id], cam));
    if (cutOff.length) {
      diag.issues.push({
        code: 'ACTOR_CUT_OFF',
        severity: 'error',
        detail: `group shot (${preset}) leaves ${cutOff.map((id) => `"${id}"`).join(', ')} with the head out of frame`,
      });
      diag.ok = false;
    }
  } else if (decision && !decision.applied) {
    const others = decision.ids.filter((id) => id !== camSpec.on);
    diag.issues.push({
      code: 'GROUP_SPLIT_SUGGESTED',
      severity: 'warning',
      detail: `"${preset}" cannot hold ${decision.ids.map((id) => `"${id}"`).join(', ')} in this room (${Math.round((decision.ratio ?? 0) * 100)}% of the throw it needs): framed "${camSpec.on || decision.ids[0]}" alone; cover ${others.map((id) => `"${id}"`).join(', ')} with their own shots`,
    });
  }
  return { stats, diag };
}

function isHeadInFrame(actor, cam, margin = 0.97) {
  actor.vrm.scene.updateMatrixWorld(true);
  const head = getHeadWorld(actor);
  for (const p of [head.clone().add(new THREE.Vector3(0, 0.1, 0)), head]) {
    const ndc = p.clone().project(cam);
    if (ndc.z < -1 || ndc.z > 1 || Math.abs(ndc.x) > margin || Math.abs(ndc.y) > margin) return false;
  }
  return true;
}

window.renderEpisodeBoard = function () {
  window.__FOREGROUND_DEBUG__ = [];
  window.__POSTURE_SUPPORT__ = [];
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

  // Check the final pose at every frame so brief lip-sync leaks and intersections are included.
  const totalFrames = Math.max(1, Math.round((EPISODE.durationSec || 18) * fps));
  let unauthorizedMouthFrames = 0;
  let authorizedDialogueFrames = 0;
  const collisionsByCut = new Map(cuts.map(({ id }) => [id, new Map()]));
  const collisionScratch = new THREE.Vector3();
  for (let f = 0; f < totalFrames; f++) {
    const { lipStats, activeActors, cut, inst, tSec } = evaluateEpisodeAtFrame(f);
    const collisions = collisionsByCut.get(cut.id);
    for (const { actor, sp } of activeActors) {
      const ignorePropIds = [
        sp.seatItem, sp.holdPropId,
        ...Object.values(sp.ik || {}).flatMap((spec) =>
          [spec?.carryProp, typeof spec?.target === 'string' ? spec.target : null]),
      ];
      const issues = auditLimbCollisions(readCollisionBones(actor, collisionScratch), inst.data?.items || [], {
        actorId: actor.id, heightM: actor.heightM, ignorePropIds,
      });
      for (const issue of issues) {
        const key = JSON.stringify([issue.actorId, issue.limb, issue.obstacle]);
        if (!collisions.has(key) || collisions.get(key).issue.depthM < issue.depthM) {
          collisions.set(key, { issue, tSec });
        }
      }
    }
    for (const st of Object.values(lipStats)) {
      if (!st) continue;
      if (!st.authorized && st.mouthOpen > 0.001) unauthorizedMouthFrames++;
      if (st.authorized && st.mouthOpen > 0.02) authorizedDialogueFrames++;
    }
  }

  const qaResults = [];
  const tileMeta = [];
  const axisSnapshots = [];
  const blockingSnapshots = [];
  const structuredDiagnostics = [];

  const pushUniqueIssue = (qaObj, rawIss, cutId, tSec) => {
    if (!rawIss) return;
    const iss = enrichQaIssue(rawIss, qaObj._ctx);
    const key = `${iss.code}|${iss.severity}|${iss.detail || ''}`;
    if (!qaObj._seen) qaObj._seen = new Set();
    if (qaObj._seen.has(key)) return;
    qaObj._seen.add(key);
    qaObj.issues.push(iss);
    if (iss.severity === 'error') qaObj.ok = false;
    structuredDiagnostics.push({
      code: iss.code,
      severity: iss.severity || 'warning',
      cutId,
      tSec: Number((tSec ?? 0).toFixed(3)),
      detail: iss.detail || iss.message || '',
      ...(iss.evidence ? { evidence: iss.evidence } : {}),
      ...(iss.measure ? { measure: iss.measure } : {}),
      ...(iss.cause ? { cause: iss.cause } : {}),
      ...(iss.fix?.edits?.length ? { edits: iss.fix.edits } : {}),
    });
  };

  cuts.forEach((cut, idx) => {
    const cutDur = Math.max(1e-3, cut.endSec - cut.startSec);
    const midSec = (cut.startSec + cut.endSec) * 0.5;
    const midFrame = Math.min(totalFrames - 1, Math.round(midSec * fps));

    let qa = { ok: true, issues: [], _seen: new Set(), _ctx: { cut } };
    for (const { issue, tSec } of collisionsByCut.get(cut.id).values()) {
      pushUniqueIssue(qa, {
        ...issue,
        evidence: { actorId: issue.actorId, limb: issue.limb, propId: issue.propId, depthM: issue.depthM },
      }, cut.id, tSec);
    }
    let sightlineSummary = null;
    if ((cut.actors || []).length === 0 && cut.subject !== 'insert2d' && !cut.overlay && !cut.camera?.focus) {
      pushUniqueIssue(qa, { code: 'NO_ACTORS_STAGED', severity: 'error', detail: 'Cut has no staged actors, camera focus, or insert' }, cut.id, midSec);
    }

    const subjectId = cut.camera?.focus || cut.subject === 'insert2d'
      ? null
      : (cut.subject || cut.camera?.on || cut.on || (cut.actors || [])[0]?.id || null);
    qa._ctx.subjectId = subjectId;
    if (cut.camera?.aimFocus) {
      pushUniqueIssue(qa, {
        code: 'FOCUS_POINT_ON_ACTOR',
        severity: 'warning',
        detail: `camera.focus point ${JSON.stringify(cut.camera.aimFocus.point)} sits on "${subjectId}": ignored, the ${cut.camera.cam || 'medium'} actor camera frames the shot`,
      }, cut.id, midSec);
    }

    // Multi-frame geometric QA across [10%, 50%, 90%] + beat times (catches start jumps, progressive occlusion, desk clipping)
    const beatOffsets = [];
    for (const a of (cut.actors || [])) {
      for (const b of (a.beats || [])) {
        const bt = resolveBeatTime(b, cut.startSec);
        if (bt > cut.startSec && bt < cut.endSec) beatOffsets.push(Math.min(cut.endSec - 0.04, bt + 0.12));
        // A grasp started on a beat must be checked once the hand should hold the object.
        const gt = bt + QA_GRASP_CHECK_SEC;
        if (QA_INTERACTION_ACTIONS.has(b.action || b.phoneAction) && gt < cut.endSec) beatOffsets.push(gt);
      }
      // Same for a grasp that starts with the cut: the fixed 8/25/50 % samples can miss the window
      // between contact and the next beat entirely.
      const gs = cut.startSec + QA_GRASP_CHECK_SEC;
      if (QA_INTERACTION_ACTIONS.has(a.action || a.phoneAction) && gs < cut.endSec) beatOffsets.push(gs);
    }
    const sampleTimes = [...new Set([
      cut.startSec + cutDur * 0.08,
      cut.startSec + cutDur * 0.25,
      midSec,
      cut.startSec + cutDur * 0.78,
      cut.startSec + cutDur * 0.92,
      ...beatOffsets,
    ])].sort((a, b) => a - b);

    const allowedCutTimes = (cut.camera?.beats || [])
      .filter((b) => b.cut === true)
      .map((b) => resolveBeatTime(b, cut.startSec));
    const camTrack = [];
    let worstSightline = null;
    const worstForeground = new Map(); // object id -> worst { share, headBlocked, chestBlocked, kind, tSec, subjects }
    const worstSupport = new Map(); // actor id -> worst posture support result
    const mechanics = { ikGaps: [], footGaps: [], footSlides: [], penetrations: [], overlaps: [] };

    for (const sSec of sampleTimes) {
      const fIdx = Math.min(totalFrames - 1, Math.max(0, Math.round(sSec * fps)));
      const evalRes = evaluateEpisodeAtFrame(fIdx);
      const { inst: evInst, activeActors: evActors, activeCamSpec: evCam } = evalRes;
      const camPosArr = camera.position.toArray();
      camTrack.push({ tSec: sSec, frame: fIdx, pos: camPosArr });

      // Runtime diagnostics (missing props/gestures)
      for (const rd of (window.__RUNTIME_DIAGNOSTICS__ || [])) {
        pushUniqueIssue(qa, rd, cut.id, sSec);
      }

      // Camera-furniture collision check
      const camFurn = auditCameraFurnitureCollision(camPosArr, evInst.data?.items || []);
      for (const iss of camFurn.issues) pushUniqueIssue(qa, iss, cut.id, sSec);

      // Camera-actor collision check (non-POV)
      const isPov = (evCam?.cam || cut.camera?.cam) === 'pov';
      if (!isPov) {
        const otherActorInfos = evActors
          .filter(({ actor }) => actor.id !== subjectId)
          .map(({ actor }) => ({ id: actor.id, pos: actor.vrm.scene.position.toArray(), heightM: actor.heightM || 1.65 }));
        const camActorCol = auditCameraActorCollision(camPosArr, otherActorInfos);
        for (const iss of camActorCol.issues) pushUniqueIssue(qa, iss, cut.id, sSec);
      }

      // Sightline occlusion including foreground actors
      if (subjectId && ACTORS[subjectId]) {
        const isOts = (evCam?.cam || cut.camera?.cam) === 'ots';
        const otsOverId = isOts
          ? (evCam?.over || cut.camera?.over || evActors.find(({ actor }) => actor.id !== subjectId)?.actor?.id || null)
          : null;
        const otherAabbs = evActors
          .filter(({ actor }) => actor.id !== subjectId)
          .map(({ actor }) => buildActorOccluderAabb({
            id: actor.id,
            pos: actor.vrm.scene.position.toArray(),
            heightM: actor.heightM || 1.65,
          }));
        const heldPropIds = new Set(
          evActors.map(({ sp }) => sp?.holdPropId).filter(Boolean)
        );
        const filteredOccluders = (evInst.occluders || []).filter(
          (o) => !heldPropIds.has(o?.userData?.propId)
        );
        const pts = extractActorSamplePoints(THREE, ACTORS[subjectId]);
        const sightline = measureOcclusionThree(THREE, camera, pts, filteredOccluders, { extraAabbs: otherAabbs });
        if (!worstSightline || sightline.occludedShare > worstSightline.occludedShare || (sightline.headBlocked && !worstSightline.headBlocked)) {
          worstSightline = sightline;
        }
        for (const iss of sightline.issues) {
          // For intentional OTS over-shoulder framing, allow non-head warning-level (25%-49%) shoulder overlap from the over-actor
          if (isOts && otsOverId && iss.code === 'SUBJECT_OCCLUDED' && iss.severity === 'warning' && iss.detail?.includes(`actor:${otsOverId}`)) {
            continue;
          }
          pushUniqueIssue(qa, { ...iss, evidence: { tSec: Number(sSec.toFixed(2)), occludedShare: sightline.occludedShare, blockers: sightline.blockers } }, cut.id, sSec);
        }
      }

      // Foreground blockers: room items AND cut pieces between the camera and the framed people.
      if (!cut.camera?.focus && !isPov) {
        const groupIds = LAST_GROUP_DECISION?.cutId === cut.id && LAST_GROUP_DECISION.applied ? LAST_GROUP_DECISION.ids : null;
        const framedIds = (groupIds || (subjectId ? [subjectId] : [])).filter((id) => ACTORS[id]);
        if (framedIds.length) {
          const blockers = cutForegroundBlockers(cut, evInst, evActors.map(({ sp }) => sp));
          const lookDir = camera.getWorldDirection(new THREE.Vector3());
          const fg = measureForegroundCoverage(
            { pos: camPosArr, target: camera.position.clone().add(lookDir).toArray(), fovDeg: camera.fov, aspect: camera.aspect },
            blockers,
            framedIds.map((id) => actorBodyPoints(ACTORS[id])),
            { others: evActors.filter(({ actor }) => !framedIds.includes(actor.id)).map(({ actor }) => actorBodyPoints(actor)) },
          );
          (window.__FOREGROUND_DEBUG__ ||= []).push({ cutId: cut.id, tSec: sSec, cam: camPosArr, blockers: blockers.filter((b) => fg.objects.some((o) => o.id === b.id)), framedIds, fg });
          for (const o of fg.objects) {
            const prev = worstForeground.get(o.id);
            const score = o.share + (o.headBlocked ? 2 : 0) + (o.chestBlocked ? 0.7 : 0);
            if (!prev || score > prev.score) {
              worstForeground.set(o.id, { ...o, score, kind: blockers.find((b) => b.id === o.id)?.kind || 'item', tSec: sSec, subjects: framedIds });
            }
          }
        }
      }

      // Body support: seated / lying / kneeling / crouching actors rest on something real.
      const pieceSupports = cutPieceBlockers(cut, new Set()).map((b) => {
        const c = Math.abs(Math.cos(b.yaw || 0));
        const sn = Math.abs(Math.sin(b.yaw || 0));
        const ex = c * b.half[0] + sn * b.half[2];
        const ez = sn * b.half[0] + c * b.half[2];
        return { id: b.id, top: b.center[1] + b.half[1], bottom: b.center[1] - b.half[1], minX: b.center[0] - ex, maxX: b.center[0] + ex, minZ: b.center[2] - ez, maxZ: b.center[2] + ez };
      });
      const supportSurfaces = surfacesFromRoom(evInst.data, pieceSupports);
      for (const { actor, sp } of evActors) {
        const act = sp?.action || 'stand';
        const cls = postureClass(act, { seated: Boolean(sp?.seatItem) && (act === 'phone' || act === 'bend_inspect') });
        if (!cls || !actor?.vrm?.humanoid) continue;
        const hum = actor.vrm.humanoid;
        const at = (name) => (hum.getRawBoneNode?.(name) || hum.getNormalizedBoneNode(name))?.getWorldPosition(new THREE.Vector3()).toArray();
        const res = auditPostureSupport({
          actorId: actor.id,
          posture: cls,
          hips: at('hips'),
          knees: [at('leftLowerLeg'), at('rightLowerLeg')],
          feet: [at('leftFoot'), at('rightFoot')],
          surfaces: supportSurfaces.filter((sf) => sf.id !== sp?.holdPropId),
          floorY: (cls === 'lying' ? 0 : sp?.pos?.[1]) ?? 0,
          seatItem: sp?.seatItem || null,
        });
        (window.__POSTURE_SUPPORT__ ||= []).push({ cutId: cut.id, actorId: actor.id, posture: cls, gapM: res.gapM, support: res.support, hips: at('hips') });
        const prev = worstSupport.get(actor.id);
        if (res.issue && (!prev || Math.abs(res.gapM) > Math.abs(prev.gapM))) worstSupport.set(actor.id, { ...res, tSec: sSec });
      }
    }

    for (const [oid, w] of worstForeground) {
      const headErr = w.headBlocked && w.kind === 'piece'; // room items: HEAD_OCCLUDED already reports it
      const hidesOther = w.hides.some((id) => !w.subjects.includes(id));
      if (!(w.share > FOREGROUND_SHARE_WARN || headErr || (w.chestBlocked && w.kind === 'piece'))) continue;
      pushUniqueIssue(qa, {
        code: 'FOREGROUND_BLOCKER',
        severity: headErr ? 'error' : 'warning',
        propId: oid,
        foregroundShare: Number(w.share.toFixed(2)),
        detail: `"${oid}" (${w.kind === 'piece' ? 'cut piece' : 'room item'}) fills ${Math.round(w.share * 100)}% of the frame above the hips in front of ${w.subjects.join(', ')}${w.headBlocked ? ', hiding a face' : w.chestBlocked ? ', hiding a chest' : ''}${hidesOther ? ` and hides ${w.hides.filter((id) => !w.subjects.includes(id)).join(', ')}` : ''}`,
        evidence: { tSec: Number(w.tSec.toFixed(2)), share: Number(w.share.toFixed(3)), headBlocked: w.headBlocked, chestBlocked: w.chestBlocked },
      }, cut.id, w.tSec);
    }
    for (const w of worstSupport.values()) pushUniqueIssue(qa, w.issue, cut.id, w.tSec);

    // Check intra-cut camera teleport jumps
    const jumpCheck = auditCameraTeleportJump(camTrack, { allowedCutTimes });
    for (const iss of jumpCheck.issues) pushUniqueIssue(qa, iss, cut.id, midSec);

    // Check foot sliding on cuts with walking actions
    const walkingActorIds = (cut.actors || [])
      .filter((a) =>
        ['walk_to', 'walk_line', 'walk_navmesh'].includes(a.action || '') ||
        Boolean(a.walkTo) ||
        (a.beats || []).some((b) => ['walk_to', 'walk_line', 'walk_navmesh'].includes(b.action || '') || Boolean(b.walkTo))
      )
      .map((a) => a.id);
    if (walkingActorIds.length) {
      // Sample strictly inside [cut.startSec + 0.02, cut.endSec - 0.04] at ~15 Hz so we never step into the next cut
      const slideStart = cut.startSec + Math.min(0.02, cutDur * 0.05);
      const slideEnd = Math.max(slideStart + 0.02, cut.endSec - Math.min(0.04, cutDur * 0.05));
      const slideSpan = Math.max(0.02, slideEnd - slideStart);
      const slideSteps = Math.max(12, Math.min(48, Math.ceil(slideSpan * 15)));
      const samplesByActor = new Map(walkingActorIds.map((id) => [id, []]));
      for (let si = 0; si < slideSteps; si++) {
        const sSec = slideStart + slideSpan * (si / Math.max(1, slideSteps - 1));
        const fIdx = Math.min(totalFrames - 1, Math.max(0, Math.round(sSec * fps)));
        evaluateEpisodeAtFrame(fIdx);
        for (const aid of walkingActorIds) {
          const actor = ACTORS[aid];
          const hum = actor?.vrm?.humanoid;
          if (!hum) continue;
          const lf = hum.getRawBoneNode?.('leftFoot') || hum.getNormalizedBoneNode('leftFoot');
          const rf = hum.getRawBoneNode?.('rightFoot') || hum.getNormalizedBoneNode('rightFoot');
          if (!lf || !rf) continue;
          samplesByActor.get(aid).push({
            tSec: sSec,
            left: lf.getWorldPosition(new THREE.Vector3()).toArray(),
            right: rf.getWorldPosition(new THREE.Vector3()).toArray(),
          });
        }
      }
      for (const [aid, samples] of samplesByActor.entries()) {
        const slideRes = auditFootSliding(samples, { actorId: aid, floorY: 0 });
        mechanics.footSlides.push({ actorId: aid, maxSlideM: slideRes.maxSlideM, worstFoot: slideRes.worstFoot });
        for (const iss of slideRes.issues) pushUniqueIssue(qa, iss, cut.id, midSec);
      }
    }

    // Render visual board thumbnail at midpoint and run framing/lighting/mechanics checks
    const { inst } = renderFrameToOutCanvas(midFrame);
    if (subjectId && ACTORS[subjectId] && !['detail', 'top', 'phone'].includes(cut.camera?.cam || '') && !cut.phoneShot) {
      // Screen measures of the subject on the rendered frame: the numbers the framing fixes need.
      qa._ctx.camMeasure = measureSubjectFraming(ACTORS[subjectId]);
      const kimodoQa = analyzeShot(camera, [buildQaSubjectForActor(ACTORS[subjectId], true)], {
        occluderRoots: inst.occluders,
        minCharacterHeightFrac: 0.14,
        minFacingDot: -0.35,
      });
      const allowBackView =
        cut.camera?.view === 'back' ||
        (cut.camera?.view === 'reverse' && (cut.actors || []).length < 2);
      for (const iss of (kimodoQa.issues || [])) {
        if (allowBackView && iss.code === 'SEEN_FROM_BEHIND') continue;
        pushUniqueIssue(qa, iss, cut.id, midSec);
      }
      const headTop = getHeadWorld(ACTORS[subjectId]).add(new THREE.Vector3(0, 0.18, 0));
      const ndc = headTop.project(camera);
      if (ndc.y > 0.94 || ndc.y < -0.95) {
        pushUniqueIssue(qa, { code: 'HEAD_CROPPED', severity: 'error', detail: `head ndc.y=${ndc.y.toFixed(2)}`, measure: { headTopY: Number(ndc.y.toFixed(3)) } }, cut.id, midSec);
      }
      sightlineSummary = worstSightline
        ? {
            occludedShare: worstSightline.occludedShare,
            headBlocked: worstSightline.headBlocked,
            blockers: worstSightline.blockers,
          }
        : null;
    }

    const { stats: lightingStats, diag: lightingDiag } = probeOutCanvasLighting(cut, camera);
    for (const iss of lightingDiag.issues) pushUniqueIssue(qa, iss, cut.id, midSec);

    // Wave-3 Mechanical QA (IK reach, foot support gap, actor-furniture penetration, actor-actor overlap)
    for (const ikRep of (window.__LAST_IK_REPORTS__ || [])) {
      const rCheck = auditReachError(ikRep.endWorld, ikRep.targetPos, { label: `${ikRep.actorId}.${ikRep.limb}` });
      mechanics.ikGaps.push({ actorId: ikRep.actorId, limb: ikRep.limb, gapM: rCheck.gapM });
      if (rCheck.issue) pushUniqueIssue(qa, { ...rCheck.issue, actorId: ikRep.actorId, limb: ikRep.limb }, cut.id, midSec);
    }
    for (const aSpec of (cut.actors || [])) {
      const actor = ACTORS[aSpec.id];
      if (!actor?.vrm?.scene) continue;
      actor.vrm.scene.updateMatrixWorld(true);
      const act = aSpec.action || 'stand';
      const skipFeet = ['seat', 'phone', 'floor', 'lie', 'kneel', 'sit_chair', 'sit_floor', 'lie_bed', 'sit_down', 'stand_up'].includes(act);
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
        if (fCheck.issue) pushUniqueIssue(qa, fCheck.issue, cut.id, midSec);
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
      for (const iss of pCheck.issues) pushUniqueIssue(qa, iss, cut.id, midSec);
    }
    const overlapCheck = auditActorOverlap(
      (cut.actors || [])
        .filter((a) => ACTORS[a.id]?.vrm?.scene)
        .map((a) => ({ id: a.id, pos: ACTORS[a.id].vrm.scene.position.toArray() }))
    );
    mechanics.overlaps.push(...overlapCheck.overlaps);
    for (const iss of overlapCheck.issues) pushUniqueIssue(qa, iss, cut.id, midSec);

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
      issues: qa.issues.map((i) => (i.detail || i.message) ? `${i.code}:${i.severity} (${i.detail || i.message})` : `${i.code}:${i.severity}`),
      fixHints: cutFixHints,
      sightline: sightlineSummary,
      lighting: lightingStats,
      mechanics,
    });

    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = pad + col * (cw + gap);
    const y = hh + row * (lh + ch + gap);
    ctx.drawImage(outCanvas, x, y + lh, cw, ch);
    tileMeta.push({ cut, idx, x, y });
  });

  const axisReport = auditAxisContinuity(axisSnapshots);
  // Propagate blocking AXIS_JUMP_180 errors onto affected cut verdicts, fixHints & structured diagnostics
  for (const j of (axisReport.jumps || [])) {
    const cutQa = qaResults.find((r) => r.id === j.cutId);
    const detail = `${j.prevCutId}->${j.cutId} crossed 180° axis (${j.fromSide}->${j.toSide})`;
    const axisCutSide = EPISODE.cuts.find((c) => c.id === j.cutId)?.camera?.side || 'right';
    const axisIssue = { code: 'AXIS_JUMP_180', cutId: j.cutId, measure: { prevCutId: j.prevCutId, fromSide: j.fromSide, toSide: j.toSide, pair: j.pair }, cause: { cutId: j.cutId, field: 'camera.side', current: { side: axisCutSide } } };
    const builtHint = buildQaFixHint(axisIssue);
    const hintLine = builtHint ? `[${j.cutId}] ${builtHint.code}: ${builtHint.hint}` : null;
    if (cutQa) {
      cutQa.issues.push(`AXIS_JUMP_180:error (${detail})`);
      cutQa.ok = false;
      if (hintLine && !cutQa.fixHints.includes(hintLine)) cutQa.fixHints.push(hintLine);
    }
    structuredDiagnostics.push({
      code: 'AXIS_JUMP_180',
      severity: 'error',
      cutId: j.cutId,
      detail,
      evidence: j,
      ...(builtHint?.edits?.length ? { edits: builtHint.edits } : {}),
    });
  }

  // Paint cut labels, borders, and QA badges AFTER axis propagation so board.png always matches qa_summary.json
  for (const { cut, idx, x, y } of tileMeta) {
    const cutQa = qaResults[idx];
    const errorsCount = (cutQa.issues || []).filter((s) => !/:warning\b/.test(s)).length;
    const warningsCount = cutQa.warningsCount || 0;

    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = !cutQa.ok ? '#F59E0B' : (warningsCount ? '#FACC15' : '#4CE09A');
    ctx.fillText(String(cut.label || cut.id).slice(0, 52), x, y + 24);
    ctx.strokeStyle = !cutQa.ok ? '#F59E0B' : (warningsCount ? '#EAB308' : '#22C55E');
    ctx.lineWidth = 3;
    ctx.strokeRect(x, y + lh, cw, ch);

    ctx.fillStyle = !cutQa.ok
      ? 'rgba(180, 83, 9, 0.9)'
      : (warningsCount ? 'rgba(161, 98, 7, 0.9)' : 'rgba(22, 101, 52, 0.9)');
    ctx.fillRect(x + 8, y + lh + 8, 142, 26);
    ctx.font = 'bold 13px monospace';
    ctx.fillStyle = '#FFFFFF';
    const badgeTxt = !cutQa.ok
      ? `QA: ${Math.max(1, errorsCount)} err`
      : (warningsCount ? `QA: ${warningsCount} warn` : 'QA: PASS');
    ctx.fillText(badgeTxt, x + 16, y + lh + 26);
  }
  const axisHints = (axisReport.jumps || []).map((j) => {
    const built = buildQaFixHint({ code: 'AXIS_JUMP_180', cutId: j.cutId, measure: { prevCutId: j.prevCutId, fromSide: j.fromSide, toSide: j.toSide, pair: j.pair }, cause: { current: { side: EPISODE.cuts.find((c) => c.id === j.cutId)?.camera?.side || 'right' } } });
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
    diagnostics: structuredDiagnostics,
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

window.renderEpisodeActionEvidence = function () {
  const fps = EPISODE.fps || 30;
  const evidence = actionEvidence(EPISODE.cuts, fps, resolveBeatTime);
  window.__ACTION_EVIDENCE__ = evidence;
  const renderable = evidence.filter(({ complete }) => complete);
  if (!renderable.length) return null;

  const tw = 300;
  const th = Math.round(tw * MH / MW);
  const gap = 12;
  const labelH = 26;
  const sheet = document.createElement('canvas');
  sheet.width = 3 * tw + 4 * gap;
  sheet.height = gap + renderable.length * (th + labelH + gap);
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#0D0F14';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.font = 'bold 16px monospace';
  renderable.forEach(({ samples }, row) => {
    const y = gap + row * (th + labelH + gap);
    samples.forEach(({ phase, frame, time, cutId }, col) => {
      const x = gap + col * (tw + gap);
      renderFrameToOutCanvas(frame);
      ctx.drawImage(outCanvas, x, y + labelH, tw, th);
      ctx.fillStyle = '#E2E8F0';
      ctx.fillText(`${cutId} ${phase} ${time.toFixed(2)}s`, x, y + 18);
    });
  });
  return sheet.toDataURL('image/png');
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
  // A point focus that only re-states the framed actor's spot is an aim, not an insert.
  EPISODE.cuts = (EPISODE.cuts || []).map(withoutActorAimFocus);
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
  buildEpisodeAxisLockMap(EPISODE, SCENES_DATA);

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
    loadGlbProps(glbPieceIds(EPISODE.cuts || [])),
  ]);
  GESTURES = loadedGestures;

  const dialogueSpans = [
    ...(EPISODE.dialogueSpans || []),
    ...(EPISODE.cuts || []).flatMap((c) => [
      ...(Array.isArray(c.dialogueSpans) ? c.dialogueSpans : []),
      ...(Array.isArray(c.dialogue) ? c.dialogue : []),
    ]),
  ];
  SPEAKER_SPANS = normalizeDialogueSpans(dialogueSpans, WORDS);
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
