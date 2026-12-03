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
  if (lUA) lUA.rotation.set(0.05, 0.04, -1.38);
  if (rUA) rUA.rotation.set(0.07, -0.05, 1.38);
  if (lLA) lLA.rotation.set(0.06, -0.22, -0.10);
  if (rLA) rLA.rotation.set(0.08, 0.24, 0.10);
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

/**
 * Smooth stand <-> seat transition ('sit_down' or 'stand_up') so actors visibly sit down
 * or stand up over time instead of teleporting into/out of chairs.
 */
export function applySeatTransition(
  actor,
  seatPos,
  yawRad,
  progress = 0.5,
  tSec = 0,
  { direction = 'sit_down', seatHeight = 0.44, forwardOffset = 0.06, standOffsetM = 0.24 } = {}
) {
  const rawU = THREE.MathUtils.clamp(Number(progress) || 0, 0, 1);
  const sitU = direction === 'stand_up' ? 1 - rawU : rawU;
  const smooth = sitU * sitU * (3 - 2 * sitU);

  const fx = Math.sin(yawRad);
  const fz = Math.cos(yawRad);
  const standPos = [seatPos[0] + fx * (forwardOffset + standOffsetM), 0, seatPos[2] + fz * (forwardOffset + standOffsetM)];

  // Capture standing bone quaternions + hips height
  setRelaxedStandingPose(actor, standPos, yawRad, tSec);
  const h = actor.vrm.humanoid;
  const trackedBones = [
    'hips', 'spine', 'chest', 'upperChest', 'neck', 'head',
    'leftUpperLeg', 'leftLowerLeg', 'leftFoot',
    'rightUpperLeg', 'rightLowerLeg', 'rightFoot',
    'leftUpperArm', 'leftLowerArm', 'rightUpperArm', 'rightLowerArm',
  ];
  const standSnap = new Map();
  for (const b of trackedBones) {
    const n = h.getNormalizedBoneNode(b);
    if (n) standSnap.set(b, { q: n.quaternion.clone(), p: b === 'hips' ? n.position.clone() : null });
  }
  const standRoot = actor.vrm.scene.position.clone();

  // Capture seated bone quaternions + hips height
  applySeatedOnChair(actor, seatPos, yawRad, tSec, { seatHeight, forwardOffset });
  const seatRoot = actor.vrm.scene.position.clone();

  // Interpolate root & bones cleanly
  actor.vrm.scene.position.lerpVectors(standRoot, seatRoot, smooth);
  actor.vrm.scene.rotation.set(0, yawRad, 0);
  for (const b of trackedBones) {
    const n = h.getNormalizedBoneNode(b);
    const st = standSnap.get(b);
    if (!n || !st) continue;
    const seatQ = n.quaternion.clone();
    n.quaternion.copy(st.q).slerp(seatQ, smooth);
    if (b === 'hips' && st.p) {
      n.position.lerpVectors(st.p, n.position, smooth);
      // Slight dip during weight transfer
      n.position.y -= Math.sin(smooth * Math.PI) * 0.04;
    }
  }
  // Natural forward torso counter-balance while sitting down / standing up
  const midWeight = Math.sin(smooth * Math.PI);
  const spine = h.getNormalizedBoneNode('spine');
  const chest = h.getNormalizedBoneNode('chest');
  if (spine) spine.rotation.x += midWeight * 0.24;
  if (chest) chest.rotation.x += midWeight * 0.12;

  actor.vrm.update(0);
  actor.vrm.scene.updateMatrixWorld(true);
}

/**
 * Composable upper-body posture overlay usable BOTH while standing AND while seated.
 */
export function applyUpperBodyPosture(actor, posture, { isSeated = false, intensity = 1.0 } = {}) {
  if (!posture || posture === 'upright' || posture === 'neutral') return;
  const h = actor.vrm.humanoid;
  const k = THREE.MathUtils.clamp(Number(intensity ?? 1.0), 0, 1.5);
  const spine = h.getNormalizedBoneNode('spine');
  const chest = h.getNormalizedBoneNode('chest');
  const neck = h.getNormalizedBoneNode('neck');
  const head = h.getNormalizedBoneNode('head');
  const lUA = h.getNormalizedBoneNode('leftUpperArm');
  const rUA = h.getNormalizedBoneNode('rightUpperArm');

  if (posture === 'bend_inspect' || posture === 'look_under') {
    const deep = posture === 'look_under' ? 1.2 : 1.0;
    if (spine) spine.rotation.x += (isSeated ? 0.36 : 0.42) * deep * k;
    if (chest) chest.rotation.x += (isSeated ? 0.24 : 0.26) * deep * k;
    if (neck) neck.rotation.x += 0.16 * deep * k;
    if (head) head.rotation.x += 0.22 * deep * k;
    if (lUA) lUA.rotation.x += 0.16 * k;
    if (rUA) rUA.rotation.x += 0.16 * k;
  } else if (posture === 'lean_forward') {
    if (spine) spine.rotation.x += 0.22 * k;
    if (chest) chest.rotation.x += 0.12 * k;
    if (head) head.rotation.x -= 0.08 * k;
  } else if (posture === 'slouch') {
    if (spine) spine.rotation.x += 0.18 * k;
    if (chest) chest.rotation.x += 0.16 * k;
    if (head) head.rotation.x += 0.12 * k;
  }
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
  applyPlantedRouteWalk(actor, [from, to], progress, {
    yawOverride: Number.isFinite(yaw) ? yaw : null,
    settled,
    stepLenM: 0.34,
  });
}

/**
 * Polyline arc-length planted walk so `walk_to` / `walk_navmesh` feet anchor on the floor
 * with distance-calibrated step counts and minimal foot sliding.
 */
export function applyPlantedRouteWalk(actor, route, progress, { yawOverride = null, settled = 0, stepLenM = 0.34 } = {}) {
  if (!Array.isArray(route) || route.length < 2) {
    const p = route?.[0] || [0, 0];
    setRelaxedStandingPose(actor, [p[0], 0, p[1]], yawOverride ?? 0, 0);
    return;
  }
  const u = THREE.MathUtils.clamp(Number(progress) || 0, 0, 1);
  const segs = [];
  let totalLen = 0;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1];
    const b = route[i];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    segs.push({ a, b, len, startDist: totalLen, endDist: totalLen + len });
    totalLen += len;
  }
  if (totalLen < 0.04) {
    const p = route.at(-1);
    setRelaxedStandingPose(actor, [p[0], 0, p[1]], yawOverride ?? 0, 0);
    return;
  }

  const sampleAtDist = (d) => {
    const clamped = THREE.MathUtils.clamp(d, 0, totalLen);
    for (const seg of segs) {
      if (clamped <= seg.endDist || seg === segs.at(-1)) {
        const f = seg.len > 1e-5 ? (clamped - seg.startDist) / seg.len : 0;
        const dx = seg.b[0] - seg.a[0];
        const dz = seg.b[1] - seg.a[1];
        return {
          x: seg.a[0] + dx * f,
          z: seg.a[1] + dz * f,
          yaw: seg.len > 1e-5 ? Math.atan2(dx, dz) : 0,
        };
      }
    }
    const last = route.at(-1);
    return { x: last[0], z: last[1], yaw: 0 };
  };

  // Add one closing half-step so the trailing foot steps smoothly alongside the lead foot at totalLen
  const strideCount = Math.max(2, Math.ceil(totalLen / Math.max(0.24, stepLenM)));
  const stepLen = totalLen / strideCount;
  const totalSteps = strideCount + 1;
  const phase = u * totalSteps;
  const step = Math.min(totalSteps - 1, Math.floor(phase));
  const swing = Math.min(1, phase - step);

  // Center hips cleanly between planted stance foot and landing target so stance leg stays well within reach
  const hipDist = step >= strideCount
    ? totalLen
    : THREE.MathUtils.clamp((step + swing * 0.92 - 0.12) * stepLen, 0, totalLen);
  const cur = sampleAtDist(hipDist);
  const yaw = yawOverride ?? cur.yaw;

  const root = actor.vrm.scene;
  const humanoid = actor.vrm.humanoid;

  // Read rest foot offsets in actor local frame
  actor.session.resetPose();
  root.position.set(0, 0, 0);
  root.rotation.set(0, 0, 0);
  root.updateMatrixWorld(true);
  const legs = ['left', 'right'].map((side) => {
    const upper = humanoid.getNormalizedBoneNode(`${side}UpperLeg`);
    const lower = humanoid.getNormalizedBoneNode(`${side}LowerLeg`);
    const foot = humanoid.getNormalizedBoneNode(`${side}Foot`);
    const localRest = foot ? foot.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(side === 'left' ? 0.09 : -0.09, 0.085, 0);
    return {
      upper,
      lower,
      foot,
      lateralX: localRest.x,
      restY: localRest.y,
    };
  });

  const walkEnergy = step >= strideCount ? (1 - swing) * 0.45 : 0.72;
  applyWalkingStep(actor, [cur.x, 0, cur.z], yaw, phase * Math.PI, walkEnergy);
  const hips = humanoid.getNormalizedBoneNode('hips');
  if (hips) hips.position.y -= THREE.MathUtils.lerp(0.08, 0.02, settled);
  root.updateMatrixWorld(true);

  const footTargetAtDist = (distAlong, lateralX, restY) => {
    const sp = sampleAtDist(distAlong);
    const rightX = Math.cos(sp.yaw);
    const rightZ = -Math.sin(sp.yaw);
    return new THREE.Vector3(sp.x + rightX * lateralX, restY, sp.z + rightZ * lateralX);
  };

  const forward = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  const footWorldQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0));

  for (const [index, { upper, lower, foot, lateralX, restY }] of legs.entries()) {
    if (!upper || !lower || !foot) continue;
    const moving = step % 2 === index;
    const prevAnchor = Math.min(totalLen, Math.max(0, (step - 1) * stepLen));
    const nextAnchor = Math.min(totalLen, (step + 1) * stepLen);
    const stanceAnchor = Math.min(totalLen, step * stepLen);
    const plantedDist = moving
      ? THREE.MathUtils.lerp(prevAnchor, nextAnchor, THREE.MathUtils.smoothstep(swing, 0.16, 0.84))
      : stanceAnchor;
    const target = footTargetAtDist(plantedDist, lateralX, restY);
    if (moving) target.y += Math.sin(swing * Math.PI) * 0.135;

    const hip = upper.getWorldPosition(new THREE.Vector3());
    const knee = lower.getWorldPosition(new THREE.Vector3());
    const ankle = foot.getWorldPosition(new THREE.Vector3());
    const a = hip.distanceTo(knee);
    const b = knee.distanceTo(ankle);
    const axis = target.clone().sub(hip);
    const reach = THREE.MathUtils.clamp(axis.length(), Math.abs(a - b) + 0.002, a + b - 0.002);
    axis.normalize();
    const along = THREE.MathUtils.clamp((a * a - b * b + reach * reach) / (2 * reach), -a, a);
    const bend = forward.clone().addScaledVector(axis, -forward.dot(axis));
    if (bend.lengthSq() < 1e-6) bend.set(0, 0, 1);
    bend.normalize();
    const kneeTarget = hip.clone().addScaledVector(axis, along)
      .addScaledVector(bend, Math.sqrt(Math.max(0, a * a - along * along)));
    aimBoneAt(upper, lower, kneeTarget);
    aimBoneAt(lower, foot, hip.clone().addScaledVector(axis, reach));
    foot.quaternion.copy(foot.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(footWorldQ));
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
  // Clamp downward pitch at -0.26 rad (~-15 deg) so bangs don't bury eyes on lookAt desk/laptop
  const pitch = THREE.MathUtils.clamp(-Math.asin(THREE.MathUtils.clamp(localDir.y, -0.7, 0.7)), -0.26, 0.36) * weight;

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
 * Self-collision guard: nudge unconstrained wrists and forearms away from the torso.
 */
export function resolveArmTorsoSelfCollision(actor, { allowCrossed = false, skipLeft = false, skipRight = false } = {}) {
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
  const minR = 0.145;

  let fixes = 0;
  for (let pass = 0; pass < 2; pass++) {
    let passFixes = 0;
    for (const side of ['left', 'right']) {
      if (side === 'left' ? skipLeft : skipRight) continue;
      const hand = h.getNormalizedBoneNode(`${side}Hand`);
      const forearm = h.getNormalizedBoneNode(`${side}LowerArm`);
      const uArm = h.getNormalizedBoneNode(`${side}UpperArm`);
      if (!hand || !uArm) continue;
      const clearance = () => {
        const wrist = hand.getWorldPosition(new THREE.Vector3());
        const midpoint = forearm?.getWorldPosition(new THREE.Vector3()).lerp(wrist, 0.5);
        const points = midpoint ? [wrist, midpoint] : [wrist];
        return Math.min(...points
          .filter((point) => Math.abs(point.y - torsoCenter.y) < 0.21)
          .map((point) => Math.hypot(point.x - torsoCenter.x, point.z - torsoCenter.z)));
      };
      const distXZ = clearance();
      if (distXZ >= minR) continue;
      const direction = side === 'left' ? 1 : -1;
      const depthFrac = Math.min(1, (minR - distXZ) / minR);
      const oldX = uArm.rotation.x;
      const oldZ = uArm.rotation.z;
      let bestClearance = distXZ;
      let bestX = oldX;
      let bestZ = oldZ;
      for (const sign of [direction, -direction]) {
        uArm.rotation.x = oldX - 0.05 * depthFrac;
        uArm.rotation.z = oldZ + sign * (0.09 + 0.12 * depthFrac);
        const candidate = clearance();
        if (candidate > bestClearance + 0.001) {
          bestClearance = candidate;
          bestX = uArm.rotation.x;
          bestZ = uArm.rotation.z;
        }
      }
      uArm.rotation.x = bestX;
      uArm.rotation.z = bestZ;
      if (bestClearance > distXZ) {
        passFixes++;
        fixes++;
      }
    }
    if (!passFixes) break;
    actor.vrm.scene.updateMatrixWorld(true);
  }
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
  // 'YXZ': yaw is the heading of the lying body. In the default XYZ order the yaw rolled the body
  // around its own spine, so an actor could never be laid along a bed oriented on X.
  actor.vrm.scene.rotation.set(-Math.PI / 2, yawRad, 0, 'YXZ');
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
 * Apply discrete hand shapes: 'relaxed' | 'fist' | 'grip' | 'pinch' | 'palm' | 'point' | 'thumb'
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
  } else if (preset === 'grip') {
    setFinger('Index', 0.82);
    setFinger('Middle', 0.92);
    setFinger('Ring', 0.98);
    setFinger('Little', 1.02);
    const thP = h.getNormalizedBoneNode(`${side}ThumbProximal`);
    const thD = h.getNormalizedBoneNode(`${side}ThumbDistal`);
    if (thP) {
      thP.rotation.y = sgn * 0.48;
      thP.rotation.z = -sgn * 0.28;
    }
    if (thD) thD.rotation.z = -sgn * 0.25;
  } else if (preset === 'pinch') {
    setFinger('Index', 0.55);
    setFinger('Middle', 0.45);
    setFinger('Ring', 0.48);
    setFinger('Little', 0.52);
    const thP = h.getNormalizedBoneNode(`${side}ThumbProximal`);
    if (thP) {
      thP.rotation.y = sgn * 0.42;
      thP.rotation.z = -sgn * 0.22;
    }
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
