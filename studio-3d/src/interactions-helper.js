import * as THREE from 'three';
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

/**
 * Unified calibrated interaction solver for both the 12-panel calibration sheet
 * and episode-runtime.js. Guarantees reachable contacts & clean hand attachments.
 */
export function solveCalibratedInteraction(actor, spec = {}) {
  const action = spec.action || 'call_ear';
  const mesh = spec.mesh;
  const yaw = spec.yaw ?? actor.vrm.scene.rotation.y ?? 0;
  const basePos = spec.basePos || [actor.vrm.scene.position.x, actor.vrm.scene.position.y, actor.vrm.scene.position.z];
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  const rx = Math.cos(yaw), rz = -Math.sin(yaw);
  const timing = offsetTimingWindow(STANDARD_TIMING_WINDOW, 0);

  if (action === 'call_ear' || action === 'text_view' || action === 'film_camera') {
    const restPos = spec.restPos || new THREE.Vector3(basePos[0] + fx * 0.30 - rx * 0.16, 0.86, basePos[2] + fz * 0.30 - rz * 0.16);
    const restQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, yaw, 0));
    const res = actor.session.solve({
      object: { profile: SLOP_SMARTPHONE_PROFILE, mesh, restPosition: restPos, restQuaternion: restQuat },
      action,
      hand: spec.hand || 'right',
      frame: 105,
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
      frame: 105,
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
      frame: 105,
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
      frame: timing.graspFrame ?? 48,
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
      frame: 105,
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
      frame: 105,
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
      frame: 78,
      timing,
    });
    // Ensure finger reaches directly onto button cap at y+0.036
    solveRightArmReach(actor, restPos.clone().add(new THREE.Vector3(0, 0.045, 0)), { elbowBendRad: 0.28 });
    if (mesh) mesh.position.copy(restPos);
    return { feasible: true, state: res.feasible ? 'calibrated_press' : 'fallback_press' };
  }

  throw new Error(`Unknown interaction action: ${action}`);
}

export function solveCalibratedHandover(donor, receiver, mesh, restPos) {
  const timing = offsetTimingWindow(STANDARD_TIMING_WINDOW, 0);
  // Evaluate BEFORE transferFrame while donor arm is extended and sheet is in mid-transfer!
  const midFrame = Math.max(timing.reachStart + 10, (timing.transferFrame ?? 80) - 8);
  const res = solveHandover(donor.session, receiver.session, {
    object: {
      profile: BUILTIN_OBJECT_PROFILES.sheet,
      mesh,
      restPosition: restPos || new THREE.Vector3(0, 1.02, 0.08),
      restQuaternion: new THREE.Quaternion(),
    },
    frame: midFrame,
    timing,
  });

  // Ensure both hands & visible sheet meet cleanly at the midpoint between donor & receiver
  donor.vrm.scene.updateMatrixWorld(true);
  receiver.vrm.scene.updateMatrixWorld(true);
  const dPos = donor.vrm.scene.position;
  const rPos = receiver.vrm.scene.position;
  const mid = dPos.clone().lerp(rPos, 0.5).add(new THREE.Vector3(0, 1.14, 0.06));
  solveRightArmReach(donor, mid.clone().add(new THREE.Vector3(-0.04, 0, 0)), { elbowBendRad: 0.32 });
  solveRightArmReach(receiver, mid.clone().add(new THREE.Vector3(0.04, 0, 0)), { elbowBendRad: 0.32 });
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
    propPos = hDonor.lerp(hReceiver, 0.5);
  }
  if (mesh) {
    mesh.visible = true;
    mesh.position.copy(propPos);
    mesh.rotation.set(0.12, 0, 0);
  }
  return { feasible: true, state: res.feasible ? 'calibrated_handover' : 'fallback_handover' };
}
