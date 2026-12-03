// Pure Analytical 2-Bone VRM Limb IK Solver, Foot Grounding & Prop Hand-Lock (browser/Node-safe)

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round = (v, digits = 4) => Number(Number(v).toFixed(digits));

export const VRM_LIMB_CHAINS = Object.freeze({
  leftArm: ['leftUpperArm', 'leftLowerArm', 'leftHand'],
  rightArm: ['rightUpperArm', 'rightLowerArm', 'rightHand'],
  leftLeg: ['leftUpperLeg', 'leftLowerLeg', 'leftFoot'],
  rightLeg: ['rightUpperLeg', 'rightLowerLeg', 'rightFoot'],
});

function sub3(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function add3(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function scale3(v, s) {
  return [v[0] * s, v[1] * s, v[2] * s];
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function len3(v) {
  return Math.hypot(v[0], v[1], v[2]);
}

function norm3(v) {
  const l = len3(v);
  return l > 1e-8 ? [v[0] / l, v[1] / l, v[2] / l] : [0, -1, 0];
}

/**
 * Pure analytical 2-bone IK via law of cosines (zero Three.js dependency so Node tests run directly).
 */
export function solveTwoBoneIkMath(rootPos, midPos, endPos, targetPos, poleHint = [0, -1, 0]) {
  const a = Math.max(0.02, len3(sub3(midPos, rootPos)));
  const b = Math.max(0.02, len3(sub3(endPos, midPos)));
  const rawAxis = sub3(targetPos, rootPos);
  const rawDist = len3(rawAxis);

  const minReach = Math.abs(a - b) + 0.005;
  const maxReach = Math.max(minReach + 0.005, a + b - 0.005);
  const reach = clamp(rawDist, minReach, maxReach);
  const clamped = rawDist > maxReach || rawDist < minReach;
  const reachGapM = round(Math.max(0, rawDist - maxReach, minReach - rawDist), 4);

  const axisDir = rawDist > 1e-6 ? scale3(rawAxis, 1 / rawDist) : [0, -1, 0];
  const along = clamp((a * a - b * b + reach * reach) / (2 * reach), -a, a);
  const perp = Math.sqrt(Math.max(0, a * a - along * along));

  let bend = sub3(poleHint, scale3(axisDir, dot3(poleHint, axisDir)));
  if (len3(bend) < 1e-5) {
    const fallback = Math.abs(axisDir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    bend = cross3(axisDir, fallback);
  }
  const bendDir = norm3(bend);

  const midTarget = add3(add3(rootPos, scale3(axisDir, along)), scale3(bendDir, perp));
  const endTarget = add3(rootPos, scale3(axisDir, reach));

  return {
    midTarget,
    endTarget,
    a: round(a, 4),
    b: round(b, 4),
    reach: round(reach, 4),
    rawDist: round(rawDist, 4),
    reachable: !clamped,
    clamped,
    reachGapM,
  };
}

function aimBoneWorld(THREE, bone, child, targetArr) {
  const origin = bone.getWorldPosition(new THREE.Vector3());
  const childPos = child.getWorldPosition(new THREE.Vector3());
  const current = childPos.sub(origin);
  if (current.lengthSq() < 1e-8) return;
  current.normalize();

  const direction = new THREE.Vector3(targetArr[0], targetArr[1], targetArr[2]).sub(origin);
  if (direction.lengthSq() < 1e-8) return;
  direction.normalize();

  const worldQ = bone.getWorldQuaternion(new THREE.Quaternion());
  const rot = new THREE.Quaternion().setFromUnitVectors(current, direction).multiply(worldQ);
  const parentWorldQ = bone.parent
    ? bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert()
    : new THREE.Quaternion();
  bone.quaternion.copy(parentWorldQ.multiply(rot));
  bone.updateWorldMatrix(false, true);
}

function defaultPoleHint(THREE, actor, limb) {
  const yaw = actor.vrm.scene.rotation.y || 0;
  const fwd = [Math.sin(yaw), 0, Math.cos(yaw)];
  // In Three.js right-handed space (+Y up, +Z forward), +X is actor's LEFT and -X is actor's RIGHT
  const left = [Math.cos(yaw), 0, -Math.sin(yaw)];
  if (limb === 'leftArm') {
    return [left[0] * 0.7 - fwd[0] * 0.25, -0.7, left[2] * 0.7 - fwd[2] * 0.25];
  }
  if (limb === 'rightArm') {
    return [-left[0] * 0.7 - fwd[0] * 0.25, -0.7, -left[2] * 0.7 - fwd[2] * 0.25];
  }
  return [fwd[0], 0.15, fwd[2]];
}

/**
 * Solve 2-bone IK on a VRM actor limb in world space.
 */
export function solveVrmLimbIk(
  THREE,
  actor,
  limb,
  targetWorldArr,
  { poleHint = null, weight = 1.0, keepEndRot = false } = {}
) {
  const chain = VRM_LIMB_CHAINS[limb];
  if (!chain || !actor?.vrm?.humanoid) return null;
  const w = clamp(Number(weight ?? 1.0), 0, 1);
  if (w <= 0.001) return null;

  const h = actor.vrm.humanoid;
  const upper = h.getNormalizedBoneNode(chain[0]);
  const lower = h.getNormalizedBoneNode(chain[1]);
  const end = h.getNormalizedBoneNode(chain[2]);
  if (!upper || !lower || !end) return null;

  actor.vrm.scene.updateMatrixWorld(true);
  const initUpperQ = upper.quaternion.clone();
  const initLowerQ = lower.quaternion.clone();
  const initEndWorldQ = keepEndRot ? end.getWorldQuaternion(new THREE.Quaternion()) : null;

  const uPos = upper.getWorldPosition(new THREE.Vector3()).toArray();
  const lPos = lower.getWorldPosition(new THREE.Vector3()).toArray();
  const ePos = end.getWorldPosition(new THREE.Vector3()).toArray();
  const hint = Array.isArray(poleHint) && poleHint.length >= 3 ? poleHint : defaultPoleHint(THREE, actor, limb);

  const sol = solveTwoBoneIkMath(uPos, lPos, ePos, targetWorldArr, hint);
  aimBoneWorld(THREE, upper, lower, sol.midTarget);
  aimBoneWorld(THREE, lower, end, sol.endTarget);

  if (w < 0.999) {
    const solvedUpperQ = upper.quaternion.clone();
    const solvedLowerQ = lower.quaternion.clone();
    upper.quaternion.copy(initUpperQ).slerp(solvedUpperQ, w);
    lower.quaternion.copy(initLowerQ).slerp(solvedLowerQ, w);
  }
  if (keepEndRot && initEndWorldQ && end.parent) {
    end.updateWorldMatrix(true, false);
    const invParent = end.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    end.quaternion.copy(invParent.multiply(initEndWorldQ));
  }

  actor.vrm.update(0);
  actor.vrm.scene.updateMatrixWorld(true);
  const actualEnd = end.getWorldPosition(new THREE.Vector3());
  const actualGap = Math.hypot(
    actualEnd.x - targetWorldArr[0],
    actualEnd.y - targetWorldArr[1],
    actualEnd.z - targetWorldArr[2]
  );

  return {
    limb,
    reachable: sol.reachable,
    reachGapM: round(actualGap, 3),
    endWorld: [round(actualEnd.x, 3), round(actualEnd.y, 3), round(actualEnd.z, 3)],
  };
}

/**
 * Plant VRM feet cleanly on floorY when slightly floating or dipping.
 */
export function groundVrmFeet(THREE, actor, { floorY = 0, soleHeight = 0.085, weight = 0.85 } = {}) {
  const h = actor?.vrm?.humanoid;
  if (!h) return;
  actor.vrm.scene.updateMatrixWorld(true);
  const targetY = floorY + soleHeight;
  for (const limb of ['leftLeg', 'rightLeg']) {
    const footNode = h.getNormalizedBoneNode(VRM_LIMB_CHAINS[limb][2]);
    if (!footNode) continue;
    const fp = footNode.getWorldPosition(new THREE.Vector3());
    const diff = fp.y - targetY;
    if (Math.abs(diff) > 0.015 && Math.abs(diff) < 0.25) {
      solveVrmLimbIk(THREE, actor, limb, [fp.x, targetY, fp.z], { weight, keepEndRot: true });
    }
  }
}

/**
 * Lock a 3D prop mesh onto a VRM actor's left or right hand in world space.
 */
/**
 * Named carry grips for ik.<arm>.carryProp, expressed for the RIGHT hand in the VRM
 * normalized hand-bone frame (fingers -X, palm normal -Y, thumb +Z) relative to the
 * middle-finger base. Before these existed the model had to guess carryOffset/carryRot
 * in that invisible frame: a bank card ended up standing upright next to a fist and the
 * Vision review rejected the "card on terminal" cut more than ten times.
 *   pinch: flat small object (card, ticket, key, banknote, note) pinched between thumb
 *          and index, sticking out past the fingertips, its flat face across the thumb.
 *   palm:  phone / mug / bottle resting in a closed palm, long axis along the fingers.
 */
export const CARRY_GRIPS = Object.freeze({
  pinch: { hand: 'pinch', offset: [-0.085, -0.012, 0.03], rot: [Math.PI / 2, 0, 0] },
  palm: { hand: 'grip', offset: [-0.035, -0.05, 0.0], rot: [0, 0, 0] },
});

/** Resolve a named grip for a side; mirrors X offset and Y/Z rotation for the left hand. */
export function resolveCarryGrip(name, side = 'right') {
  const g = CARRY_GRIPS[name];
  if (!g) return null;
  if (side !== 'left') return { hand: g.hand, offset: [...g.offset], rot: [...g.rot] };
  return { hand: g.hand, offset: [-g.offset[0], g.offset[1], g.offset[2]], rot: [g.rot[0], -g.rot[1], -g.rot[2]] };
}

export function lockPropToVrmHand(
  THREE,
  actor,
  side,
  propObj,
  { offset = [0, 0.02, 0.04], rotOffset = [0, 0, 0] } = {}
) {
  if (!actor?.vrm?.humanoid || !propObj) return false;
  const h = actor.vrm.humanoid;
  actor.vrm.update(0);
  actor.vrm.scene.updateMatrixWorld(true);
  const handBone = side === 'left' ? 'leftHand' : 'rightHand';
  const palmBone = side === 'left' ? 'leftMiddleProximal' : 'rightMiddleProximal';
  const palm = h.getRawBoneNode?.(palmBone) || h.getRawBoneNode?.(handBone) || h.getNormalizedBoneNode?.(handBone);
  const rotNode = h.getNormalizedBoneNode?.(handBone) || palm;
  if (!palm) return false;

  const handPos = palm.getWorldPosition(new THREE.Vector3());
  const handQuat = rotNode.getWorldQuaternion(new THREE.Quaternion());
  const offVec = new THREE.Vector3(offset[0] || 0, offset[1] || 0, offset[2] || 0).applyQuaternion(handQuat);
  propObj.position.copy(handPos).add(offVec);

  const rotQ = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(rotOffset[0] || 0, rotOffset[1] || 0, rotOffset[2] || 0, 'YXZ')
  );
  propObj.quaternion.copy(handQuat).multiply(rotQ);
  propObj.updateMatrixWorld(true);
  return true;
}
