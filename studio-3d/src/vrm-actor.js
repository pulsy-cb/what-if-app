import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  VRMLoaderPlugin,
  VRMUtils,
  VRMSpringBoneCollider,
  VRMSpringBoneColliderShapeSphere,
} from '@pixiv/three-vrm';
import {
  InteractionSession,
  applyStudioPosture,
  applyStudioWalkingGait,
  enforceAnatomicalPostureNaturalness,
} from '../vendor/kimodo-interaction.js';
import { evaluateBeatRecoilOffsets } from './motion-curves.js';

/**
 * Inject protective sphere colliders onto torso/head/arms so VRM hair & skirts
 * collide cleanly with the body instead of clipping through clothes.
 */
export function injectBodySpringColliders(vrm) {
  const sbm = vrm?.springBoneManager;
  const hum = vrm?.humanoid;
  if (!sbm || !hum) return 0;

  const specs = [
    { bone: 'upperChest', offset: [0, 0.04, 0.01], radius: 0.125 },
    { bone: 'chest', offset: [0, 0.03, 0.01], radius: 0.135 },
    { bone: 'spine', offset: [0, 0.03, 0.0], radius: 0.125 },
    { bone: 'leftUpperArm', offset: [0.08, 0, 0], radius: 0.062 },
    { bone: 'rightUpperArm', offset: [-0.08, 0, 0], radius: 0.062 },
  ];

  const added = [];
  for (const sp of specs) {
    const node = hum.getRawBoneNode(sp.bone) || hum.getNormalizedBoneNode(sp.bone);
    if (!node) continue;
    const shape = new VRMSpringBoneColliderShapeSphere({
      offset: new THREE.Vector3(...sp.offset),
      radius: sp.radius,
    });
    const col = new VRMSpringBoneCollider(shape);
    node.add(col);
    added.push(col);
  }

  if (added.length && sbm.joints) {
    for (const joint of sbm.joints) {
      if (joint.colliderGroups && joint.colliderGroups.length > 0) {
        joint.colliderGroups[0].colliders.push(...added);
      } else {
        joint.colliderGroups = [{ name: 'auto_body_colliders', colliders: [...added] }];
      }
    }
    sbm.setInitState?.();
  }
  return added.length;
}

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
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const objName = obj.name || '';
    const isHair =
      /(hair|bang|fringe|ponytail|braid|ahoge|cheveu)/i.test(objName) ||
      mats.some((m) => /(hair|bang|fringe)/i.test(m?.name || ''));
    const isFace =
      /(face|eye|brow|lash|mouth|iris|sclera|highlight|head_skin)/i.test(objName) ||
      mats.some((m) => /(face|eye|brow|mouth|iris)/i.test(m?.name || ''));

    obj.castShadow = !isHair;
    obj.receiveShadow = !isFace;
    obj.frustumCulled = false;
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
        m.shadingShiftFactor = Math.max(m.shadingShiftFactor ?? 0, isFace ? 0.14 : 0.04);
        if (m.parametricRimLiftFactor !== undefined) {
          m.parametricRimLiftFactor = Math.max(m.parametricRimLiftFactor ?? 0, 0.18);
          m.parametricRimFresnelPowerFactor = Math.min(m.parametricRimFresnelPowerFactor ?? 5.0, 3.2);
        }
      }
      m.needsUpdate = true;
    }
  });

  // Mask character from screen-space post-outline when using native MToon outlines
  vrm.scene.userData.__excludePostOutline = outlineMode === 'native' && hasNativeOutline;

  injectBodySpringColliders(vrm);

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

export function aimBoneAt(bone, child, target) {
  const origin = bone.getWorldPosition(new THREE.Vector3());
  const current = child.getWorldPosition(new THREE.Vector3()).sub(origin).normalize();
  const direction = target.clone().sub(origin).normalize();
  const rotation = new THREE.Quaternion().setFromUnitVectors(current, direction)
    .multiply(bone.getWorldQuaternion(new THREE.Quaternion()));
  bone.quaternion.copy(bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(rotation));
  bone.updateWorldMatrix(false, true);
}

export function applyPlantedWalk(actor, from, to, yaw, progress, settled = 0) {
  const root = actor.vrm.scene;
  const humanoid = actor.vrm.humanoid;
  const distance = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const stepCount = Math.max(2, Math.ceil(distance / 0.36));
  const stepLength = distance / stepCount;
  const phase = progress * stepCount;
  const step = Math.min(stepCount - 1, Math.floor(phase));
  const swing = Math.min(1, phase - step);
  const forward = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  actor.session.resetPose();
  root.position.set(from[0], 0, from[1]);
  root.rotation.set(0, yaw, 0);
  root.updateMatrixWorld(true);
  const legs = ['left', 'right'].map((side) => {
    const upper = humanoid.getNormalizedBoneNode(`${side}UpperLeg`);
    const lower = humanoid.getNormalizedBoneNode(`${side}LowerLeg`);
    const foot = humanoid.getNormalizedBoneNode(`${side}Foot`);
    return { upper, lower, foot, rest: foot?.getWorldPosition(new THREE.Vector3()),
      rotation: foot?.getWorldQuaternion(new THREE.Quaternion()) };
  });
  applyWalkingStep(actor, [
    THREE.MathUtils.lerp(from[0], to[0], progress), 0,
    THREE.MathUtils.lerp(from[1], to[1], progress),
  ], yaw, phase * Math.PI, 0.78);

  const hips = humanoid.getNormalizedBoneNode('hips');
  if (hips) hips.position.y -= THREE.MathUtils.lerp(0.085, 0.025, settled);
  root.updateMatrixWorld(true);
  for (const [index, { upper, lower, foot, rest, rotation }] of legs.entries()) {
    if (!upper || !lower || !foot) continue;
    const moving = step % 2 === index;
    const previous = index === 0 ? -0.5 : 0.5;
    const footStep = moving ? step - 0.5 + 2 * THREE.MathUtils.smoothstep(swing, 0, 1)
      : step + 0.5;
    const anchor = step === 0 && !moving ? previous : footStep;
    const target = rest.addScaledVector(forward, anchor * stepLength);
    if (moving) target.y += Math.sin(swing * Math.PI) ** 2 * 0.085;
    const hip = upper.getWorldPosition(new THREE.Vector3());
    const knee = lower.getWorldPosition(new THREE.Vector3());
    const ankle = foot.getWorldPosition(new THREE.Vector3());
    const a = hip.distanceTo(knee);
    const b = knee.distanceTo(ankle);
    const axis = target.clone().sub(hip);
    const reach = THREE.MathUtils.clamp(axis.length(), Math.abs(a - b) + 0.001, a + b - 0.001);
    axis.normalize();
    const along = (a * a - b * b + reach * reach) / (2 * reach);
    const bend = forward.clone().addScaledVector(axis, -forward.dot(axis)).normalize();
    const kneeTarget = hip.clone().addScaledVector(axis, along)
      .addScaledVector(bend, Math.sqrt(Math.max(0, a * a - along * along)));
    aimBoneAt(upper, lower, kneeTarget);
    aimBoneAt(lower, foot, hip.addScaledVector(axis, reach));
    foot.quaternion.copy(foot.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(rotation));
  }
  actor.vrm.update(0);
  root.updateMatrixWorld(true);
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

/**
 * Permanent natural micro-movements (breathing, subtle weight shift, listening nods,
 * and relaxed finger curl so hands never look stiff/robotic).
 */
export function applyIdleMicroMotion(
  actor,
  tSec = 0,
  { intensity = 1.0, listening = false, seed = 0, isSeated = false, skipHands = false } = {}
) {
  const h = actor.vrm.humanoid;
  const t = tSec + seed * 1.73;
  const k = Math.max(0, Math.min(1.5, intensity));

  const spine = h.getNormalizedBoneNode('spine');
  const chest = h.getNormalizedBoneNode('chest');
  const head = h.getNormalizedBoneNode('head');
  const hips = h.getNormalizedBoneNode('hips');
  const lS = h.getNormalizedBoneNode('leftShoulder');
  const rS = h.getNormalizedBoneNode('rightShoulder');

  const breath = Math.sin(t * 2.1) * 0.020 * k;
  if (spine) spine.rotation.x += breath;
  if (chest) {
    chest.rotation.x += breath * 0.85;
    chest.rotation.y += Math.sin(t * 0.85) * 0.024 * k;
  }
  if (lS) lS.rotation.z -= breath * 0.65;
  if (rS) rS.rotation.z += breath * 0.65;

  if (!isSeated && hips) {
    hips.rotation.z += Math.sin(t * 0.72) * 0.024 * k;
    hips.rotation.y += Math.sin(t * 0.48) * 0.030 * k;
  }
  if (head) {
    head.rotation.z += Math.sin(t * 1.05 + 0.6) * 0.027 * k;
    if (listening) {
      const nod = Math.max(0, Math.sin(t * 2.4)) * 0.042 * k;
      head.rotation.x += nod;
    }
  }

  if (!skipHands) {
    const lLA = h.getNormalizedBoneNode('leftLowerArm');
    const rLA = h.getNormalizedBoneNode('rightLowerArm');
    const sway = Math.sin(t * 1.45) * 0.032 * k;
    if (lLA) lLA.rotation.y -= sway;
    if (rLA) rLA.rotation.y += sway;

    const fingers = ['Index', 'Middle', 'Ring', 'Little'];
    for (const side of ['left', 'right']) {
      const sgn = side === 'left' ? -1 : 1;
      for (let fi = 0; fi < fingers.length; fi++) {
        const curl = (0.14 + fi * 0.035) * k;
        const p = h.getNormalizedBoneNode(`${side}${fingers[fi]}Proximal`);
        const m = h.getNormalizedBoneNode(`${side}${fingers[fi]}Intermediate`);
        if (p) p.rotation.z += sgn * curl;
        if (m) m.rotation.z += sgn * curl * 1.15;
      }
    }
  }
}

/**
 * Deterministic anticipation + overshoot + damped settle recoil on beat transitions.
 */
export function applyBeatRecoil(actor, beatAgeSec, { intensity = 1.0, isSeated = false, direction = 1 } = {}) {
  const off = evaluateBeatRecoilOffsets(beatAgeSec, { intensity, isSeated, direction });
  if (
    off.hipY === 0 &&
    off.spineX === 0 &&
    off.chestX === 0 &&
    off.chestY === 0 &&
    off.headX === 0
  ) {
    return;
  }
  const h = actor.vrm.humanoid;
  const hips = h.getNormalizedBoneNode('hips');
  const spine = h.getNormalizedBoneNode('spine');
  const chest = h.getNormalizedBoneNode('chest');
  const head = h.getNormalizedBoneNode('head');

  if (hips && off.hipY !== 0) hips.position.y += off.hipY;
  if (spine) spine.rotation.x += off.spineX;
  if (chest) {
    chest.rotation.x += off.chestX;
    chest.rotation.y += off.chestY;
  }
  if (head) head.rotation.x += off.headX;
}

/**
 * Self-collision guard: prevents wrists/hands from clipping inside the torso/clothes
 * during gestures or custom poses (skipped only when allowCrossed=true).
 */
export function resolveArmTorsoSelfCollision(actor, { allowCrossed = false } = {}) {
  if (allowCrossed) return 0;
  const h = actor.vrm.humanoid;
  actor.vrm.scene.updateMatrixWorld(true);

  const spine = h.getNormalizedBoneNode('spine');
  const chest = h.getNormalizedBoneNode('upperChest') || h.getNormalizedBoneNode('chest');
  if (!spine || !chest) return 0;

  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  spine.getWorldPosition(p0);
  chest.getWorldPosition(p1);
  const torsoCenter = p0.lerp(p1, 0.55);
  const minR = 0.155;

  let fixes = 0;
  for (const side of ['left', 'right']) {
    const hand = h.getNormalizedBoneNode(`${side}Hand`);
    const uArm = h.getNormalizedBoneNode(`${side}UpperArm`);
    if (!hand || !uArm) continue;
    const hw = new THREE.Vector3();
    hand.getWorldPosition(hw);
    const dx = hw.x - torsoCenter.x;
    const dz = hw.z - torsoCenter.z;
    const dy = Math.abs(hw.y - torsoCenter.y);
    const distXZ = Math.hypot(dx, dz);
    if (dy < 0.22 && distXZ < minR) {
      const sgn = side === 'left' ? 1 : -1;
      uArm.rotation.z += sgn * 0.22;
      uArm.rotation.x -= 0.10;
      fixes++;
    }
  }
  if (fixes > 0) actor.vrm.scene.updateMatrixWorld(true);
  return fixes;
}

/**
 * Dynamic morphology / growth / weight variation per cut or scene.
 */
export function applyBodyMorphology(actor, { heightScale = 1.0, bodyWidthScale = 1.0 } = {}) {
  const hs = Math.max(0.72, Math.min(1.22, Number(heightScale || 1.0)));
  const ws = Math.max(0.82, Math.min(1.32, Number(bodyWidthScale || 1.0)));
  actor.vrm.scene.scale.setScalar(hs);

  const h = actor.vrm.humanoid;
  for (const bName of ['hips', 'spine', 'chest', 'upperChest', 'leftUpperLeg', 'rightUpperLeg']) {
    const node = h.getNormalizedBoneNode(bName);
    if (node) node.scale.set(ws, 1.0, ws);
  }
  const neck = h.getNormalizedBoneNode('neck');
  if (neck) neck.scale.set(1 / Math.sqrt(ws), 1.0, 1 / Math.sqrt(ws));
}

/**
 * Fine per-cut Euler bone tweaks (degrees) so an agent can adjust any pose.
 */
export function applyBoneOffsets(actor, boneOffsets = {}) {
  if (!boneOffsets || typeof boneOffsets !== 'object') return;
  const h = actor.vrm.humanoid;
  for (const [bName, degArr] of Object.entries(boneOffsets)) {
    const node = h.getNormalizedBoneNode(bName);
    if (!node || !Array.isArray(degArr) || degArr.length < 3) continue;
    node.rotation.x += THREE.MathUtils.degToRad(degArr[0]);
    node.rotation.y += THREE.MathUtils.degToRad(degArr[1]);
    node.rotation.z += THREE.MathUtils.degToRad(degArr[2]);
  }
}

export function applyFloorSitPose(actor, worldPos, yawRad, tSec = 0) {
  actor.session.resetPose();
  actor.vrm.scene.position.set(worldPos[0], worldPos[1] ?? 0, worldPos[2]);
  actor.vrm.scene.rotation.set(0, yawRad, 0);
  const h = actor.vrm.humanoid;
  const hips = h.getNormalizedBoneNode('hips');
  const lUL = h.getNormalizedBoneNode('leftUpperLeg');
  const rUL = h.getNormalizedBoneNode('rightUpperLeg');
  const lLL = h.getNormalizedBoneNode('leftLowerLeg');
  const rLL = h.getNormalizedBoneNode('rightLowerLeg');
  const lF = h.getNormalizedBoneNode('leftFoot');
  const rF = h.getNormalizedBoneNode('rightFoot');
  const lUA = h.getNormalizedBoneNode('leftUpperArm');
  const rUA = h.getNormalizedBoneNode('rightUpperArm');
  const spine = h.getNormalizedBoneNode('spine');

  if (hips) hips.position.y = 0.14;
  if (lUL) lUL.rotation.set(-1.42, 0.14, 0.06);
  if (rUL) rUL.rotation.set(-1.42, -0.14, -0.06);
  if (lLL) lLL.rotation.set(0.18, 0, 0);
  if (rLL) rLL.rotation.set(0.18, 0, 0);
  if (lF) lF.rotation.set(-0.35, 0, 0);
  if (rF) rF.rotation.set(-0.35, 0, 0);
  if (lUA) lUA.rotation.set(0.18, 0.10, -1.16);
  if (rUA) rUA.rotation.set(0.18, -0.10, 1.16);
  if (spine) spine.rotation.x = 0.08 + Math.sin(tSec * 2.1) * 0.015;
  actor.vrm.scene.updateMatrixWorld(true);
}

export function applyLyingPose(actor, worldPos, yawRad, tSec = 0, { height = 0.52 } = {}) {
  actor.session.resetPose();
  actor.vrm.scene.position.set(worldPos[0], (worldPos[1] ?? 0) + height, worldPos[2]);
  actor.vrm.scene.rotation.set(-Math.PI / 2, yawRad, 0);
  const h = actor.vrm.humanoid;
  const lUA = h.getNormalizedBoneNode('leftUpperArm');
  const rUA = h.getNormalizedBoneNode('rightUpperArm');
  const spine = h.getNormalizedBoneNode('spine');
  if (lUA) lUA.rotation.set(0.08, 0.05, -1.28);
  if (rUA) rUA.rotation.set(0.08, -0.05, 1.28);
  if (spine) spine.rotation.x = Math.sin(tSec * 1.8) * 0.014;
  actor.vrm.scene.updateMatrixWorld(true);
}

export function applyKneelPose(actor, worldPos, yawRad, tSec = 0) {
  actor.session.resetPose();
  actor.vrm.scene.position.set(worldPos[0], worldPos[1] ?? 0, worldPos[2]);
  actor.vrm.scene.rotation.set(0, yawRad, 0);
  const h = actor.vrm.humanoid;
  const hips = h.getNormalizedBoneNode('hips');
  const lUL = h.getNormalizedBoneNode('leftUpperLeg');
  const rUL = h.getNormalizedBoneNode('rightUpperLeg');
  const lLL = h.getNormalizedBoneNode('leftLowerLeg');
  const rLL = h.getNormalizedBoneNode('rightLowerLeg');
  const lF = h.getNormalizedBoneNode('leftFoot');
  const rF = h.getNormalizedBoneNode('rightFoot');
  const lUA = h.getNormalizedBoneNode('leftUpperArm');
  const rUA = h.getNormalizedBoneNode('rightUpperArm');
  const spine = h.getNormalizedBoneNode('spine');

  if (hips) hips.position.y = 0.54;
  if (lUL) lUL.rotation.set(-0.08, 0, 0);
  if (rUL) rUL.rotation.set(-0.08, 0, 0);
  if (lLL) lLL.rotation.set(1.58, 0, 0);
  if (rLL) rLL.rotation.set(1.58, 0, 0);
  if (lF) lF.rotation.set(0.65, 0, 0);
  if (rF) rF.rotation.set(0.65, 0, 0);
  if (lUA) lUA.rotation.set(0.08, 0.04, -1.22);
  if (rUA) rUA.rotation.set(0.08, -0.04, 1.22);
  if (spine) spine.rotation.x = 0.06 + Math.sin(tSec * 2.2) * 0.015;
  actor.vrm.scene.updateMatrixWorld(true);
}

export function applyCrouchPose(actor, worldPos, yawRad, tSec = 0) {
  actor.session.resetPose();
  actor.vrm.scene.position.set(worldPos[0], worldPos[1] ?? 0, worldPos[2]);
  actor.vrm.scene.rotation.set(0, yawRad, 0);
  const h = actor.vrm.humanoid;
  const hips = h.getNormalizedBoneNode('hips');
  const lUL = h.getNormalizedBoneNode('leftUpperLeg');
  const rUL = h.getNormalizedBoneNode('rightUpperLeg');
  const lLL = h.getNormalizedBoneNode('leftLowerLeg');
  const rLL = h.getNormalizedBoneNode('rightLowerLeg');
  const spine = h.getNormalizedBoneNode('spine');
  const lUA = h.getNormalizedBoneNode('leftUpperArm');
  const rUA = h.getNormalizedBoneNode('rightUpperArm');

  if (hips) hips.position.y = 0.58;
  if (lUL) lUL.rotation.set(-0.98, 0, 0);
  if (rUL) rUL.rotation.set(-0.98, 0, 0);
  if (lLL) lLL.rotation.set(1.75, 0, 0);
  if (rLL) rLL.rotation.set(1.75, 0, 0);
  if (spine) spine.rotation.x = 0.36 + Math.sin(tSec * 2.3) * 0.016;
  if (lUA) lUA.rotation.set(0.24, 0.12, -1.10);
  if (rUA) rUA.rotation.set(0.24, -0.12, 1.10);
  actor.vrm.scene.updateMatrixWorld(true);
}

/**
 * Apply discrete hand shapes: 'relaxed' | 'fist' | 'palm' | 'point' | 'thumb'
 */
export function applyHandPreset(actor, side = 'right', preset = 'relaxed') {
  if (!preset || preset === 'relaxed') return;
  const h = actor.vrm.humanoid;
  const sgn = side === 'left' ? -1 : 1;
  const fingers = ['Index', 'Middle', 'Ring', 'Little'];

  const setFinger = (fName, curlRad) => {
    for (const seg of ['Proximal', 'Intermediate', 'Distal']) {
      const node = h.getNormalizedBoneNode(`${side}${fName}${seg}`);
      if (node) node.rotation.z = sgn * curlRad;
    }
  };

  if (preset === 'fist') {
    for (const f of fingers) setFinger(f, 1.15);
    const th = h.getNormalizedBoneNode(`${side}ThumbProximal`);
    if (th) th.rotation.y = sgn * 0.55;
  } else if (preset === 'palm') {
    for (const f of fingers) setFinger(f, 0.02);
  } else if (preset === 'point') {
    setFinger('Index', 0.04);
    setFinger('Middle', 1.15);
    setFinger('Ring', 1.15);
    setFinger('Little', 1.15);
  } else if (preset === 'thumb') {
    for (const f of fingers) setFinger(f, 1.15);
    const th = h.getNormalizedBoneNode(`${side}ThumbProximal`);
    if (th) th.rotation.set(0, 0, -sgn * 0.35);
  }
}

/**
 * Drive VRM 1.0 eye gaze expressions ('left' | 'right' | 'up' | 'down' | 'center').
 */
export function applyEyeGaze(actor, gaze = 'center') {
  const em = actor?.vrm?.expressionManager;
  if (!em || !gaze || gaze === 'center') return;
  const map = {
    left: ['lookLeft', 0.75],
    right: ['lookRight', 0.75],
    up: ['lookUp', 0.65],
    down: ['lookDown', 0.65],
  };
  const entry = map[gaze];
  if (entry) {
    try { em.setValue(entry[0], entry[1]); } catch {}
  }
}
