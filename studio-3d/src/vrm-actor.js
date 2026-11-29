import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import {
  InteractionSession,
  applyStudioPosture,
  applyStudioWalkingGait,
  enforceAnatomicalPostureNaturalness,
} from '../vendor/kimodo-interaction.js';

export async function loadVrmActor(url, id, label = id) {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));

  const gltf = await loader.loadAsync(url);
  const vrm = gltf.userData.vrm;
  if (!vrm) throw new Error(`No VRM found in ${url}`);

  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  VRMUtils.combineSkeletons(gltf.scene);
  if (vrm.meta?.metaVersion === '0') {
    VRMUtils.rotateVRM0(vrm);
  }

  vrm.scene.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    obj.frustumCulled = false;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m) continue;
      // Disable built-in MToon inverted-hull outline so our unified 2.5D medium post-outline draws cleanly
      if ('outlineWidthMode' in m) {
        m.outlineWidthMode = 'none';
      }
      // Slightly soften direct-light glare on MToon so skin/clothes blend naturally with stage.mjs Polyfork rooms
      if (m.isMToonMaterial && m.shadeToonyFactor !== undefined) {
        m.shadingShiftFactor = Math.min(m.shadingShiftFactor ?? 0, -0.05);
      }
      m.needsUpdate = true;
    }
  });

  vrm.scene.position.set(0, 0, 0);
  vrm.scene.rotation.set(0, 0, 0);
  vrm.update(0);
  vrm.scene.updateMatrixWorld(true);

  const session = new InteractionSession(vrm, id, label);
  const box = new THREE.Box3().setFromObject(vrm.scene);
  const heightM = +(box.max.y - box.min.y).toFixed(3);

  return {
    id,
    label,
    vrm,
    session,
    heightM,
    profile: session.profile,
  };
}

export function setRelaxedStandingPose(actor, tSec = 0) {
  actor.session.resetPose();
  const h = actor.vrm.humanoid;
  const lUA = h.getNormalizedBoneNode('leftUpperArm');
  const rUA = h.getNormalizedBoneNode('rightUpperArm');
  const lLA = h.getNormalizedBoneNode('leftLowerArm');
  const rLA = h.getNormalizedBoneNode('rightLowerArm');
  const spine = h.getNormalizedBoneNode('spine');
  const chest = h.getNormalizedBoneNode('chest');

  const breath = Math.sin(tSec * 2.2) * 0.018;
  if (lUA) { lUA.rotation.set(0.06, 0.04, -1.24); }
  if (rUA) { rUA.rotation.set(0.06, -0.04, 1.24); }
  if (lLA) { lLA.rotation.set(0.0, -0.18, -0.08); }
  if (rLA) { rLA.rotation.set(0.0, 0.18, 0.08); }
  if (spine) { spine.rotation.x = breath; }
  if (chest) { chest.rotation.x = breath * 0.8; }
}

export function applySeatedOnChair(actor, seatPos, yawRad, tSec = 0, { seatHeight = 0.44, forwardOffset = 0.06 } = {}) {
  actor.session.resetPose();
  const fx = Math.sin(yawRad);
  const fz = Math.cos(yawRad);
  actor.vrm.scene.position.set(seatPos[0] + fx * forwardOffset, 0, seatPos[2] + fz * forwardOffset);
  actor.vrm.scene.rotation.set(0, yawRad, 0);
  actor.vrm.scene.updateMatrixWorld(true);

  applyStudioPosture(actor.session, 'seated');

  // Set absolute hips Y to match seat height (normalized hips position is absolute height in meters, NOT delta!)
  const hipsNode = actor.vrm.humanoid.getNormalizedBoneNode('hips');
  if (hipsNode) {
    const targetHipsY = seatHeight + 0.14;
    hipsNode.position.y = targetHipsY;
  }

  // Natural relaxed arms & subtle breathing on top of seated posture
  const h = actor.vrm.humanoid;
  const lUA = h.getNormalizedBoneNode('leftUpperArm');
  const rUA = h.getNormalizedBoneNode('rightUpperArm');
  const lLA = h.getNormalizedBoneNode('leftLowerArm');
  const rLA = h.getNormalizedBoneNode('rightLowerArm');
  const spine = h.getNormalizedBoneNode('spine');
  const breath = Math.sin(tSec * 2.1) * 0.018;
  if (lUA) lUA.rotation.set(0.28, -0.12, -1.08);
  if (rUA) rUA.rotation.set(0.28, 0.12, 1.08);
  if (lLA) lLA.rotation.set(0.0, -0.68, -0.10);
  if (rLA) rLA.rotation.set(0.0, 0.68, 0.10);
  if (spine) spine.rotation.x += breath;

  actor.vrm.update(0);
  actor.vrm.scene.updateMatrixWorld(true);
}

export function applyWalkingStep(actor, worldPos, yawRad, phaseRad, speedNorm = 0.75) {
  actor.session.resetPose();
  actor.vrm.scene.position.set(worldPos[0], 0, worldPos[2]);
  actor.vrm.scene.rotation.set(0, yawRad, 0);
  actor.vrm.scene.updateMatrixWorld(true);
  applyStudioWalkingGait(actor.session, phaseRad, { strideScale: speedNorm, armSwingScale: 0.75 });
  enforceAnatomicalPostureNaturalness(actor.session.host);
  actor.vrm.update(0);
  actor.vrm.scene.updateMatrixWorld(true);
}

export function applyTalkingGestures(actor, tSec, energy = 0.5, { rightArmBusy = false, leftArmBusy = false } = {}) {
  if (energy <= 0.01) return;
  const h = actor.vrm.humanoid;
  const s1 = Math.sin(tSec * 4.4);
  const s2 = Math.sin(tSec * 2.9 + 1.1);
  if (!leftArmBusy) {
    const lUA = h.getNormalizedBoneNode('leftUpperArm');
    const lLA = h.getNormalizedBoneNode('leftLowerArm');
    if (lUA) {
      lUA.rotation.x += 0.20 * energy + s1 * 0.10 * energy;
      lUA.rotation.z += 0.18 * energy;
    }
    if (lLA) {
      lLA.rotation.y -= 0.45 * energy + s2 * 0.18 * energy;
    }
  }
  if (!rightArmBusy) {
    const rUA = h.getNormalizedBoneNode('rightUpperArm');
    const rLA = h.getNormalizedBoneNode('rightLowerArm');
    if (rUA) {
      rUA.rotation.x += 0.22 * energy - s1 * 0.11 * energy;
      rUA.rotation.z -= 0.18 * energy;
    }
    if (rLA) {
      rLA.rotation.y += 0.45 * energy - s2 * 0.18 * energy;
    }
  }
  const chest = h.getNormalizedBoneNode('chest');
  if (chest) {
    chest.rotation.y += s2 * 0.045 * energy;
    chest.rotation.x += Math.abs(s1) * 0.03 * energy;
  }
}

export function applyHeadLookAt(actor, targetWorldPos, weight = 0.75) {
  if (!targetWorldPos) return;
  const h = actor.vrm.humanoid;
  const head = h.getNormalizedBoneNode('head');
  const neck = h.getNormalizedBoneNode('neck');
  if (!head) return;

  actor.vrm.scene.updateMatrixWorld(true);
  const headWorld = new THREE.Vector3();
  head.getWorldPosition(headWorld);
  const toTarget = new THREE.Vector3(targetWorldPos[0], targetWorldPos[1], targetWorldPos[2]).sub(headWorld);
  if (toTarget.lengthSq() < 1e-4) return;

  // Convert direction into actor root local space (+Z forward, +X left, +Y up)
  const invRoot = actor.vrm.scene.quaternion.clone().invert();
  const localDir = toTarget.normalize().applyQuaternion(invRoot);

  const yaw = THREE.MathUtils.clamp(Math.atan2(localDir.x, Math.max(0.15, localDir.z)), -0.68, 0.68) * weight;
  const pitch = THREE.MathUtils.clamp(-Math.asin(THREE.MathUtils.clamp(localDir.y, -0.7, 0.7)), -0.36, 0.36) * weight;

  if (neck) {
    neck.rotation.y += yaw * 0.42;
    neck.rotation.x += pitch * 0.38;
  }
  head.rotation.y += yaw * 0.58;
  head.rotation.x += pitch * 0.62;
}
