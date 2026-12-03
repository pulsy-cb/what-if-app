import * as THREE from 'three';
import { aimBoneAt, applyHandPreset } from './vrm-actor.js';
import {
  BUILTIN_OBJECT_PROFILES,
  SLOP_SMARTPHONE_PROFILE,
  SLOP_KEYBOARD_PROFILE,
  SLOP_CONTROLLER_PROFILE,
  STANDARD_TIMING_WINDOW,
  offsetTimingWindow,
  enforceAnatomicalPostureNaturalness,
  solveHandover,
} from '../vendor/kimodo-interaction.js';

function getWorldPos(node) {
  const v = new THREE.Vector3();
  node.getWorldPosition(v);
  return v;
}

function paperGrip(actor) {
  const h = actor.vrm.humanoid;
  const index = h.getNormalizedBoneNode('rightIndexDistal');
  const thumb = h.getNormalizedBoneNode('rightThumbDistal');
  const hand = h.getNormalizedBoneNode('rightHand');
  return index && thumb ? getWorldPos(index).lerp(getWorldPos(thumb), 0.5) : getWorldPos(hand);
}

function reachPaperGrip(actor, target) {
  const h = actor.vrm.humanoid;
  const upper = h.getNormalizedBoneNode('rightUpperArm');
  const lower = h.getNormalizedBoneNode('rightLowerArm');
  const hand = h.getNormalizedBoneNode('rightHand');
  if (!upper || !lower || !hand) return;
  const shoulder = getWorldPos(upper);
  const elbow = getWorldPos(lower);
  const wrist = getWorldPos(hand);
  const a = shoulder.distanceTo(elbow);
  const b = elbow.distanceTo(wrist);
  for (let i = 0; i < 3; i++) {
    const wristTarget = target.clone().add(getWorldPos(hand)).sub(paperGrip(actor));
    const axis = wristTarget.sub(shoulder);
    const reach = THREE.MathUtils.clamp(axis.length(), Math.abs(a - b) + 0.001, a + b - 0.001);
    axis.normalize();
    const along = (a * a - b * b + reach * reach) / (2 * reach);
    const down = new THREE.Vector3(0, -1, 0).addScaledVector(axis, axis.y).normalize();
    const elbowTarget = shoulder.clone().addScaledVector(axis, along)
      .addScaledVector(down, Math.sqrt(Math.max(0, a * a - along * along)));
    aimBoneAt(upper, lower, elbowTarget);
    aimBoneAt(lower, hand, shoulder.clone().addScaledVector(axis, reach));
  }
}

export function poseHeldReport(actor, mesh, report) {
  const root = actor.vrm.scene;
  const reading = report.pose === 'read';
  const presenting = report.pose === 'present';
  const grip = reading ? [-0.14, 0.94, 0.34] : [-0.18, 1.02, presenting ? 0.42 : 0.26];
  reachPaperGrip(actor, root.localToWorld(new THREE.Vector3(...grip)));
  actor.vrm.update(0);
  root.updateMatrixWorld(true);
  mesh.rotation.set(reading ? -0.75 : -0.30, root.rotation.y, reading ? -0.16 : -0.55, 'YXZ');
  const toCenter = new THREE.Vector3(0.08, 0, 0.10).applyQuaternion(mesh.quaternion);
  mesh.position.copy(paperGrip(actor)).add(toCenter);
  mesh.visible = true;
}

export function poseHeldPiece(actor, mesh, grip, yaw = 0) {
  const root = actor.vrm.scene;
  reachPaperGrip(actor, root.localToWorld(new THREE.Vector3(...grip)));
  actor.vrm.update(0);
  root.updateMatrixWorld(true);
  mesh.position.copy(paperGrip(actor));
  mesh.rotation.set(0, yaw, 0);
}

/**
 * Exact quaternion 2-bone limb reach helper for rightUpperArm -> rightLowerArm -> rightHand.
 * Aligns VRM rightUpperArm (-X in T-pose) directly toward targetWorld with natural elbow bend.
 */
function solveRightArmReach(actor, targetWorld, { elbowBendRad = 0.42 } = {}) {
  const h = actor.vrm.humanoid;
  const uArm = h.getNormalizedBoneNode('rightUpperArm');
  const lArm = h.getNormalizedBoneNode('rightLowerArm');
  const hand = h.getNormalizedBoneNode('rightHand');
  if (!uArm || !lArm || !hand) return;

  actor.vrm.scene.updateMatrixWorld(true);
  const shW = getWorldPos(uArm);
  const invRoot = actor.vrm.scene.quaternion.clone().invert();
  const dir = targetWorld.clone().sub(shW).applyQuaternion(invRoot).normalize();

  // In VRM normalized rest T-pose, rightUpperArm extends along (-1, 0, 0)
  const qArm = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(-1, 0, 0), dir);
  uArm.quaternion.copy(qArm);
  lArm.rotation.set(0, elbowBendRad, 0);
  hand.rotation.set(0, 0, 0);
  actor.vrm.scene.updateMatrixWorld(true);
}

function mapLocalTimeToTimingFrame(localT, durationSec = 2.0, timing = STANDARD_TIMING_WINDOW, fallbackFrame = 105) {
  if (localT === undefined || localT === null) return fallbackFrame;
  const dur = Math.max(0.4, Number(durationSec || 2.0));
  const u = Math.max(0, Math.min(1, Number(localT) / dur));
  // The kimodo window has no reachStart/releaseEnd: those fallbacks ran 18..160 on every cut.
  const startF = timing.reachStart ?? timing.prepStartFrame ?? 18;
  const endF = timing.releaseEnd ?? timing.useEndFrame ?? 160;
  return Math.round(startF + (endF - startF) * u);
}

/**
 * Unified calibrated interaction solver for both the 12-panel calibration sheet
 * and episode-runtime.js. Animates across reach -> grasp -> use when localT is provided.
 */
export function solveCalibratedInteraction(actor, spec = {}) {
  const action = spec.action || 'call_ear';
  const mesh = spec.mesh;
  const yaw = spec.yaw ?? actor.vrm.scene.rotation.y ?? 0;
  const basePos = spec.basePos || [actor.vrm.scene.position.x, actor.vrm.scene.position.y, actor.vrm.scene.position.z];
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  const rx = Math.cos(yaw), rz = -Math.sin(yaw);
  const timing = offsetTimingWindow(STANDARD_TIMING_WINDOW, 0);
  const frame = spec.frame ?? mapLocalTimeToTimingFrame(spec.localT, spec.durationSec, timing, 105);

  if (action === 'call_ear' || action === 'text_view' || action === 'film_camera') {
    const restPos = spec.restPos || new THREE.Vector3(basePos[0] + fx * 0.30 - rx * 0.16, 0.86, basePos[2] + fz * 0.30 - rz * 0.16);
    const restQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, yaw, 0));
    const res = actor.session.solve({
      object: { profile: SLOP_SMARTPHONE_PROFILE, mesh, restPosition: restPos, restQuaternion: restQuat },
      action,
      hand: spec.hand || 'right',
      frame,
      timing,
    });
    enforceAnatomicalPostureNaturalness(actor.session.host);
    return res;
  }

  if (action === 'drink_handle') {
    const restPos = spec.restPos || new THREE.Vector3(basePos[0] + fx * 0.32 - rx * 0.16, 0.84, basePos[2] + fz * 0.32 - rz * 0.16);
    const res = actor.session.solve({
      object: { profile: BUILTIN_OBJECT_PROFILES.mug, mesh, restPosition: restPos, restQuaternion: new THREE.Quaternion() },
      action: 'drink_handle',
      hand: 'right',
      frame,
      timing,
    });
    enforceAnatomicalPostureNaturalness(actor.session.host);
    // Calibrated cheek-clearance offset: pull mug 4cm forward/down and reduce tilt so rim never clips cheek
    if (mesh) {
      mesh.position.x += fx * 0.045 - rx * 0.02;
      mesh.position.z += fz * 0.045 - rz * 0.02;
      mesh.position.y -= 0.035;
      mesh.rotation.z *= 0.45;
      mesh.rotation.x *= 0.45;
    }
    return res;
  }

  if (action === 'carry_body') {
    const restPos = spec.restPos || new THREE.Vector3(basePos[0] + fx * 0.24 - rx * 0.18, 0.92, basePos[2] + fz * 0.24 - rz * 0.18);
    const res = actor.session.solve({
      object: { profile: BUILTIN_OBJECT_PROFILES.mug, mesh, restPosition: restPos, restQuaternion: new THREE.Quaternion() },
      action: 'carry_body',
      hand: 'right',
      frame,
      timing,
    });
    if (!res.feasible) {
      // Calibrated natural waist-level carry reach when Kimodo envelope rejects
      const carryTarget = new THREE.Vector3(basePos[0] + fx * 0.28 - rx * 0.19, basePos[1] + 0.96, basePos[2] + fz * 0.28 - rz * 0.19);
      solveRightArmReach(actor, carryTarget, { elbowOut: 0.10 });
      const rHand = actor.vrm.humanoid.getNormalizedBoneNode('rightHand');
      if (rHand && mesh) {
        const hp = getWorldPos(rHand);
        mesh.position.copy(hp).add(new THREE.Vector3(fx * 0.03, 0.01, fz * 0.03));
        mesh.rotation.set(0, yaw, 0);
      }
      return { feasible: true, state: 'calibrated_carry' };
    }
    enforceAnatomicalPostureNaturalness(actor.session.host);
    return res;
  }

  if (action === 'pick_thin_pinch') {
    const restPos = spec.restPos || new THREE.Vector3(basePos[0] + fx * 0.30 - rx * 0.14, 0.754, basePos[2] + fz * 0.30 - rz * 0.14);
    const res = actor.session.solve({
      object: { profile: BUILTIN_OBJECT_PROFILES.sheet, mesh, restPosition: restPos, restQuaternion: new THREE.Quaternion() },
      action: 'pick_thin_pinch',
      hand: 'right',
      frame: spec.frame !== undefined || spec.localT !== undefined ? frame : (timing.graspFrame ?? 48),
      timing,
    });
    if (!res.feasible) {
      solveRightArmReach(actor, restPos.clone().add(new THREE.Vector3(0, 0.02, 0)), { elbowOut: 0.08 });
      if (mesh) {
        mesh.position.copy(restPos);
        mesh.rotation.set(0, yaw, 0);
      }
      return { feasible: true, state: 'calibrated_pinch' };
    }
    enforceAnatomicalPostureNaturalness(actor.session.host);
    return res;
  }

  if (action === 'type_discrete_keys') {
    const restPos = spec.restPos || new THREE.Vector3(basePos[0] + fx * 0.38, 0.76, basePos[2] + fz * 0.38);
    const res = actor.session.solve({
      object: { profile: SLOP_KEYBOARD_PROFILE, mesh, restPosition: restPos, restQuaternion: new THREE.Quaternion(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)) },
      action: 'type_discrete_keys',
      hand: 'right',
      frame,
      timing,
    });
    enforceAnatomicalPostureNaturalness(actor.session.host);
    // Raise shoulders/elbows slightly so forearms rest cleanly ABOVE the 0.75m desk top
    for (const side of ['left', 'right']) {
      const uArm = actor.vrm.humanoid.getNormalizedBoneNode(`${side}UpperArm`);
      if (uArm) uArm.rotation.x -= 0.14;
    }
    return res;
  }

  if (action === 'play_two_hands') {
    const restPos = spec.restPos || new THREE.Vector3(basePos[0] + fx * 0.30, 0.86, basePos[2] + fz * 0.30);
    const res = actor.session.solve({
      object: { profile: SLOP_CONTROLLER_PROFILE, mesh, restPosition: restPos, restQuaternion: new THREE.Quaternion() },
      action: 'play_two_hands',
      hand: 'right',
      frame,
      timing,
    });
    enforceAnatomicalPostureNaturalness(actor.session.host);
    return res;
  }

  if (action === 'press_button') {
    const restPos = spec.restPos || new THREE.Vector3(basePos[0] + fx * 0.30 - rx * 0.14, 0.752, basePos[2] + fz * 0.30 - rz * 0.14);
    const res = actor.session.solve({
      object: { profile: BUILTIN_OBJECT_PROFILES.desk_button, mesh, restPosition: restPos, restQuaternion: new THREE.Quaternion() },
      action: 'press_button',
      hand: 'right',
      frame: spec.frame !== undefined || spec.localT !== undefined ? frame : 78,
      timing,
    });
    // Ensure finger reaches directly onto button cap at y+0.036
    solveRightArmReach(actor, restPos.clone().add(new THREE.Vector3(0, 0.045, 0)), { elbowBendRad: 0.28 });
    if (mesh) mesh.position.copy(restPos);
    return { feasible: true, state: res.feasible ? 'calibrated_press' : 'fallback_press' };
  }

  throw new Error(`Unknown interaction action: ${action}`);
}

export function solveCalibratedHandover(donor, receiver, mesh, opts = {}) {
  const restPos = opts instanceof THREE.Vector3 ? opts : opts?.restPos;
  const localT = typeof opts === 'object' && !(opts instanceof THREE.Vector3) ? opts.localT : undefined;
  const durationSec = typeof opts === 'object' && !(opts instanceof THREE.Vector3) ? opts.durationSec : 2.5;
  const timing = offsetTimingWindow(STANDARD_TIMING_WINDOW, 0);
  const transferF = timing.transferFrame ?? timing.handoverAuthoritySwitchFrame ?? 80;
  const midFrame = localT !== undefined
    ? mapLocalTimeToTimingFrame(localT, durationSec, timing, transferF - 8)
    : Math.max((timing.reachStart ?? timing.prepStartFrame ?? 18) + 10, transferF - 8);

  const res = opts.staged ? null : solveHandover(donor.session, receiver.session, {
    object: {
      profile: BUILTIN_OBJECT_PROFILES.sheet,
      mesh,
      restPosition: restPos || new THREE.Vector3(0, 1.02, 0.08),
      restQuaternion: new THREE.Quaternion(),
    },
    frame: midFrame,
    timing,
  });

  // Animate donor -> midpoint -> receiver smoothly across localT
  donor.vrm.scene.updateMatrixWorld(true);
  receiver.vrm.scene.updateMatrixWorld(true);
  const dPos = donor.vrm.scene.position;
  const rPos = receiver.vrm.scene.position;
  const u = localT !== undefined ? Math.max(0, Math.min(1, localT / Math.max(0.4, durationSec))) : 0.5;
  const mid = dPos.clone().lerp(rPos, 0.38 + 0.24 * u).add(new THREE.Vector3(0, 1.12, 0.06));
  const donorReach = u < 0.75 ? mid.clone().add(new THREE.Vector3(-0.04, 0, 0)) : dPos.clone().add(new THREE.Vector3(0, 0.92, 0.22));
  const recvReach = u > 0.25 ? mid.clone().add(new THREE.Vector3(0.04, 0, 0)) : rPos.clone().add(new THREE.Vector3(0, 0.92, 0.22));
  const paperDirection = rPos.clone().sub(dPos).setY(0).normalize();
  const yaw = Math.atan2(paperDirection.x, paperDirection.z);
  const paperRotation = opts.gripHalfLength
    ? new THREE.Euler(0, yaw, 0, 'YXZ')
    : new THREE.Euler(-0.22, yaw, -0.68, 'YXZ');
  const paperHalfLength = new THREE.Vector3(0, 0, opts.gripHalfLength ?? 0.14).applyEuler(paperRotation);
  // Close the fingers on the object before reaching: the grip point (thumb/index tips) moves when
  // the hand closes, so it must be shaped first. The hand that holds it closes with the object's
  // socket; the other one opens into a pinch, ready to take it.
  const holdPreset = opts.handPreset || 'pinch';
  if (opts.handPreset) {
    applyHandPreset(donor, 'right', u < 0.55 ? holdPreset : 'palm');
    applyHandPreset(receiver, 'right', u > 0.45 ? holdPreset : (u > 0.2 ? 'pinch' : 'relaxed'));
  }
  if (opts.staged) {
    const donorCarry = donor.vrm.scene.localToWorld(new THREE.Vector3(-0.21, 0.94, 0.24));
    const receiverRest = receiver.vrm.scene.localToWorld(new THREE.Vector3(-0.19, 0.74, 0.12));
    const contact = dPos.clone().lerp(rPos, 0.5).add(new THREE.Vector3(0, 1.02, 0));
    const reach = THREE.MathUtils.smoothstep(u, 0, 0.5);
    donorReach.copy(donorCarry).lerp(contact.clone().sub(paperHalfLength),
      reach * (1 - THREE.MathUtils.smoothstep(u, 0.5, 1)));
    if (opts.releaseDonor) {
      donorReach.lerp(paperGrip(donor), THREE.MathUtils.smoothstep(u, 0.55, 1));
    }
    const receiverHold = opts.receiverHold
      ? receiver.vrm.scene.localToWorld(new THREE.Vector3(...opts.receiverHold))
      : contact.clone().add(paperHalfLength);
    recvReach.copy(receiverRest).lerp(contact.clone().add(paperHalfLength), reach)
      .lerp(receiverHold, THREE.MathUtils.smoothstep(u, 0.58, 1));
    if (!opts.releaseDonor || u < 1) reachPaperGrip(donor, donorReach);
    reachPaperGrip(receiver, recvReach);
  } else {
    solveRightArmReach(donor, donorReach, { elbowBendRad: u < 0.75 ? 0.30 : 0.55 });
    solveRightArmReach(receiver, recvReach, { elbowBendRad: u > 0.25 ? 0.30 : 0.55 });
  }
  donor.vrm.update(0);
  receiver.vrm.update(0);
  donor.vrm.scene.updateMatrixWorld(true);
  receiver.vrm.scene.updateMatrixWorld(true);
  const dHand = donor.vrm.humanoid?.getNormalizedBoneNode('rightHand');
  const rHand = receiver.vrm.humanoid?.getNormalizedBoneNode('rightHand');
  let propPos = mid;
  if (dHand && rHand) {
    const hDonor = new THREE.Vector3();
    const hReceiver = new THREE.Vector3();
    dHand.getWorldPosition(hDonor);
    rHand.getWorldPosition(hReceiver);
    const blend = opts.staged ? Number(u >= 0.5) : Math.max(0, Math.min(1, (u - 0.3) / 0.4));
    propPos = hDonor.lerp(hReceiver, blend);
  }
  if (mesh) {
    mesh.visible = true;
    if (opts.staged) {
      const owner = u < 0.5 ? donor : receiver;
      mesh.rotation.copy(paperRotation);
      mesh.position.copy(paperGrip(owner)).addScaledVector(paperHalfLength, u < 0.5 ? 1 : -1);
      if (opts.gripHalfLength) mesh.position.y += 0.015;
    } else {
      mesh.position.copy(propPos);
      mesh.rotation.set(0.12, 0, 0);
    }
  }
  const owner = u < 0.5 ? donor : receiver;
  return { feasible: true, state: opts.staged || res?.feasible ? 'calibrated_handover' : 'fallback_handover', owner: owner.id };
}

/**
 * Animated 2-character duo interactions ('handshake' | 'hug' | 'push' | 'whisper').
 */
export function solveDuoInteraction(actorA, actorB, action = 'handshake', localT = 0.5, durationSec = 2.0) {
  if (!actorA || !actorB) return;
  const u = Math.max(0, Math.min(1, localT / Math.max(0.3, durationSec)));
  const pA = actorA.vrm.scene.position;
  const pB = actorB.vrm.scene.position;
  const mid = pA.clone().lerp(pB, 0.5);

  if (action === 'handshake') {
    const shakeY = Math.sin(localT * 10) * 0.045 * Math.sin(u * Math.PI);
    const target = mid.clone().add(new THREE.Vector3(0, 1.02 + shakeY, 0));
    solveRightArmReach(actorA, target, { elbowBendRad: 0.35 });
    solveRightArmReach(actorB, target, { elbowBendRad: 0.35 });
  } else if (action === 'hug') {
    const closeAmt = Math.sin(Math.min(1, u * 1.5) * Math.PI * 0.5);
    const targetA = pB.clone().add(new THREE.Vector3(0, 1.18, 0));
    const targetB = pA.clone().add(new THREE.Vector3(0, 1.18, 0));
    if (closeAmt > 0.1) {
      solveRightArmReach(actorA, targetA, { elbowBendRad: 0.65 });
      solveRightArmReach(actorB, targetB, { elbowBendRad: 0.65 });
    }
  } else if (action === 'push') {
    const thrust = Math.sin(Math.min(1, u * 2.2) * Math.PI);
    const target = pB.clone().add(new THREE.Vector3(0, 1.15, 0));
    solveRightArmReach(actorA, target, { elbowBendRad: 0.15 + (1 - thrust) * 0.5 });
    const spnB = actorB.vrm.humanoid.getNormalizedBoneNode('spine');
    if (spnB) spnB.rotation.x -= thrust * 0.28;
  } else if (action === 'whisper') {
    const headB = actorB.vrm.humanoid.getNormalizedBoneNode('head');
    const spnA = actorA.vrm.humanoid.getNormalizedBoneNode('spine');
    if (spnA) spnA.rotation.x += 0.22;
    if (headB) headB.rotation.z += 0.16;
  }
}

export function attachHeldPropToHand(actor, propMesh, hand = 'right', offset = [0, 0.02, 0.03]) {
  if (!actor || !propMesh) return;
  const h = actor.vrm?.humanoid;
  if (!h) return;
  actor.vrm.update(0);
  actor.vrm.scene.updateMatrixWorld(true);
  const handBone = hand === 'left' ? 'leftHand' : 'rightHand';
  const palmBone = hand === 'left' ? 'leftMiddleProximal' : 'rightMiddleProximal';
  // Prefer raw skinned bones so the prop tracks the rendered mesh even when seated/scaled
  const palmNode = h.getRawBoneNode?.(palmBone) || h.getRawBoneNode?.(handBone) || h.getNormalizedBoneNode?.(handBone);
  const rotNode = h.getNormalizedBoneNode?.(handBone) || palmNode;
  if (!palmNode) return;
  const wp = getWorldPos(palmNode);
  const wq = new THREE.Quaternion();
  rotNode.getWorldQuaternion(wq);
  const off = new THREE.Vector3(...offset).applyQuaternion(wq);
  propMesh.position.copy(wp).add(off);
  propMesh.quaternion.copy(wq);
  propMesh.updateMatrixWorld(true);
  propMesh.visible = true;
}

export function evaluatePropRelease(propMesh, startPos, releaseSpec = {}, tSec = 0) {
  if (!propMesh || !releaseSpec) return false;
  const atSec = releaseSpec.atSec ?? 0;
  if (tSec < atSec) return false;
  const dur = Math.max(0.15, releaseSpec.durSec ?? 0.55);
  const u = Math.max(0, Math.min(1, (tSec - atSec) / dur));
  const to = releaseSpec.to || [startPos.x + 0.5, 0.04, startPos.z + 0.4];
  const target = new THREE.Vector3(to[0], to[1] ?? 0.04, to[2]);
  propMesh.position.lerpVectors(startPos, target, u);
  if (releaseSpec.how === 'throw') {
    propMesh.position.y += Math.sin(u * Math.PI) * (releaseSpec.arcHeight ?? 0.65);
    propMesh.rotation.x += u * 6.0;
  } else if (releaseSpec.how === 'drop') {
    propMesh.position.y = THREE.MathUtils.lerp(startPos.y, target.y, u * u);
  }
  propMesh.visible = !(releaseSpec.into && u >= 0.98);
  return true;
}
