import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import {
  InteractionSession,
  applyStudioPosture,
  applyStudioWalkingGait,
  enforceAnatomicalPostureNaturalness,
} from '../vendor/kimodo-interaction.js';

/**
 * Load a VRM 1.0 actor using Choice #1 (Native MToon outline ONLY on character,
 * excluded from screen-space post-outline so the Polyfork room keeps 2.5D Medium 1.85px
 * while characters retain crisp anti-aliased 3D MToon outlines).
 */
export async function loadVrmActor(url, id, label = id, { outlineMode = 'native' } = {}) {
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

  let hasNativeOutline = false;
  vrm.scene.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    obj.frustumCulled = false;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m) continue;
      if ('outlineWidthMode' in m) {
        if (outlineMode === 'native') {
          if (m.outlineWidthMode && m.outlineWidthMode !== 'none') {
            hasNativeOutline = true;
            // Harmonize older thin VRMs (< 0.001) to match :8787 server outline crispness
            if (m.outlineWidthFactor > 0 && m.outlineWidthFactor < 0.001) {
              m.outlineWidthFactor = 0.00125;
            }
          }
        } else {
          m.outlineWidthMode = 'none';
        }
      }
      if (m.isMToonMaterial && m.shadeToonyFactor !== undefined) {
        m.shadingShiftFactor = Math.min(m.shadingShiftFactor ?? 0, -0.05);
      }
      m.needsUpdate = true;
    }
  });

  // Mask character from screen-space post-outline when using native MToon outlines
  vrm.scene.userData.__excludePostOutline = outlineMode === 'native' && hasNativeOutline;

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
    hasNativeOutline,
  };
}

/**
 * Sample a smooth arc-length-parameterized position and forward yaw along an A* NavMesh polyline.
 */
export function sampleNavMeshPath(rawPath, u) {
  if (!rawPath || rawPath.length < 2) {
    const p = rawPath?.[0] || [0, 0];
    return { x: p[0], z: p[1], yaw: 0 };
  }
  const t = Math.max(0, Math.min(1, u));
  // Smooth polyline with CatmullRomCurve3 in XZ
  const pts = rawPath.map(([x, z]) => new THREE.Vector3(x, 0, z));
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.4);
  const pos = curve.getPointAt(t);
  const tan = curve.getTangentAt(t);
  const yaw = Math.atan2(tan.x, tan.z);
  return { x: pos.x, z: pos.z, yaw };
}

export function setRelaxedStandingPose(actor, worldPos, yawRad, tSec = 0) {
  actor.session.resetPose();
  actor.vrm.scene.position.set(worldPos[0], worldPos[1] ?? 0, worldPos[2]);
  actor.vrm.scene.rotation.set(0, yawRad, 0);
  actor.vrm.scene.updateMatrixWorld(true);

  const h = actor.vrm.humanoid;
  const lUA = h.getNormalizedBoneNode('leftUpperArm');
  const rUA = h.getNormalizedBoneNode('rightUpperArm');
  const lLA = h.getNormalizedBoneNode('leftLowerArm');
  const rLA = h.getNormalizedBoneNode('rightLowerArm');
  const spine = h.getNormalizedBoneNode('spine');
  const chest = h.getNormalizedBoneNode('chest');

  const breath = Math.sin(tSec * 2.2) * 0.016;
  if (lUA) lUA.rotation.set(0.06, 0.04, -1.24);
  if (rUA) rUA.rotation.set(0.06, -0.04, 1.24);
  if (lLA) lLA.rotation.set(0.0, -0.18, -0.08);
  if (rLA) rLA.rotation.set(0.0, 0.18, 0.08);
  if (spine) spine.rotation.x = breath;
  if (chest) chest.rotation.x = breath * 0.8;
}

export function applySeatedOnChair(actor, seatPos, yawRad, tSec = 0, { seatHeight = 0.44, forwardOffset = 0.06 } = {}) {
  actor.session.resetPose();
  const fx = Math.sin(yawRad);
  const fz = Math.cos(yawRad);
  actor.vrm.scene.position.set(seatPos[0] + fx * forwardOffset, 0, seatPos[2] + fz * forwardOffset);
  actor.vrm.scene.rotation.set(0, yawRad, 0);
  actor.vrm.scene.updateMatrixWorld(true);

  applyStudioPosture(actor.session, 'seated');

  const hipsNode = actor.vrm.humanoid.getNormalizedBoneNode('hips');
  if (hipsNode) {
    hipsNode.position.y = seatHeight + 0.14;
  }

  const h = actor.vrm.humanoid;
  const lUA = h.getNormalizedBoneNode('leftUpperArm');
  const rUA = h.getNormalizedBoneNode('rightUpperArm');
  const lLA = h.getNormalizedBoneNode('leftLowerArm');
  const rLA = h.getNormalizedBoneNode('rightLowerArm');
  const spine = h.getNormalizedBoneNode('spine');
  const breath = Math.sin(tSec * 2.1) * 0.016;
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
  applyStudioWalkingGait(actor.session, phaseRad, { strideScale: speedNorm, armSwingScale: 0.72 });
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
      lUA.rotation.x += 0.18 * energy + s1 * 0.09 * energy;
      lUA.rotation.z += 0.15 * energy;
    }
    if (lLA) lLA.rotation.y -= 0.42 * energy + s2 * 0.16 * energy;
  }
  if (!rightArmBusy) {
    const rUA = h.getNormalizedBoneNode('rightUpperArm');
    const rLA = h.getNormalizedBoneNode('rightLowerArm');
    if (rUA) {
      rUA.rotation.x += 0.20 * energy - s1 * 0.10 * energy;
      rUA.rotation.z -= 0.15 * energy;
    }
    if (rLA) rLA.rotation.y += 0.42 * energy - s2 * 0.16 * energy;
  }
  const chest = h.getNormalizedBoneNode('chest');
  if (chest) {
    chest.rotation.y += s2 * 0.04 * energy;
    chest.rotation.x += Math.abs(s1) * 0.025 * energy;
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
