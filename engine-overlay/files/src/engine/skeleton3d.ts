// Minimal 3D full-body skeleton projected to 2D SVG with real per-limb depth (z) for automatic painter's z-sorting.
// Body space: origin (0,0,0) = pelvis center, +x = screen-right at yaw=0, +y = down (SVG), +z = forward toward camera.
// Yaw convention: 0 = front, +1 = profile facing screen-right, -1 = profile facing screen-left, ±2 = back.

import { foldYaw } from './views';

export type Vec2 = { x: number; y: number };
export type Vec3 = { x: number; y: number; z: number };

export type Limb3D = {
  a: number;
  b: number;
  /** 3D swing-plane lateral factor: 0 = pure forward (+z), 0.42 = natural forward-outward, 1 = pure lateral (±x). */
  lat?: number;
  /** Screen-space flag set by exact 2-bone IK so the hand lands at 0 px error in all 360° directions. */
  screen?: boolean;
};

export type BoneChain = {
  root: Vec2;
  mid: Vec2;
  end: Vec2;
  /** Projected 3D depth of each joint (positive = closer to camera than torso plane z=0). */
  zRoot: number;
  zMid: number;
  zEnd: number;
  zAvg: number;
};

export type SkeletonBody = {
  chest: number;
  torso: number;
  shoulder: Vec2;
  hip: number;
  upperArm: number;
  foreArm: number;
  thigh: number;
  shin: number;
};

export type SkeletonPose = {
  yaw: number;
  facing: 1 | -1;
  tilt: number;
  armL: Limb3D;
  armR: Limb3D;
  legL: Limb3D;
  legR: Limb3D;
};

const rad = (d: number) => (d * Math.PI) / 180;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const rot2 = (p: Vec2, deg: number, c: Vec2 = { x: 0, y: 0 }): Vec2 => {
  const r = rad(deg);
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: c.x + dx * Math.cos(r) - dy * Math.sin(r), y: c.y + dx * Math.sin(r) + dy * Math.cos(r) };
};

export const forwardOf = (yaw: number, facing: 1 | -1): 1 | -1 => (yaw > 0 ? 1 : yaw < 0 ? -1 : facing);
export const turnWidthOf = (yaw: number): number => 1 - 0.4 * Math.min(1, foldYaw(yaw));
export const limbSpreadOf = (yaw: number): number => 1 - 0.85 * Math.min(1, foldYaw(yaw));
export const shoulderShiftOf = (yaw: number): number => Math.sign(yaw) * foldYaw(yaw) * 6;

/**
 * Project a 3D body-local vector (bx, by, bz) to 2D screen (x, y) + depth z.
 * Uses folded yaw for screen-x continuity with back-view shoulder slots, and full yaw for z-depth so:
 *   - front (yaw=0): +z is in front of torso
 *   - 3/4-R / profile-R (yaw>0): +x (armR/legR) and +z are in front; -x (armL/legL) is behind unless reaching forward
 *   - 3/4-L / profile-L (yaw<0): -x (armL/legL) and +z are in front; +x (armR/legR) is behind unless reaching forward
 *   - back (|yaw|=2): +z (forward) is behind the torso; -z (behind back) is in front
 */
export const project3D = (p: Vec3, yaw: number): Vec3 => {
  const thetaFull = yaw * (Math.PI / 2);
  const thetaFold = Math.sign(yaw) * foldYaw(yaw) * (Math.PI / 2);
  const sx = p.x * Math.cos(thetaFold) + p.z * Math.sin(thetaFold);
  const sz = p.x * Math.sin(thetaFull) + p.z * Math.cos(thetaFull);
  return { x: sx, y: p.y, z: sz };
};

/** Smooth 3D shoulder X coordinate in body-local screen space, aligned with the torso contour across all yaws. */
export const shoulderLocalX3D = (s: 1 | -1, yaw: number, facing: 1 | -1, b: SkeletonBody): number => {
  const fy = foldYaw(yaw);
  const kw = turnWidthOf(yaw);
  const shift = shoulderShiftOf(yaw);
  const profK = clamp01((fy - 0.55) / 0.45);
  const fwd = forwardOf(yaw, facing);
  const frontX = s * b.shoulder.x * kw * 0.88 + shift;
  const profX = s < 0 ? (fwd > 0 ? 8 : -2) : (fwd > 0 ? -2 : 8);
  return frontX * (1 - profK) + profX * profK;
};

/** Continuous 3D projection factor onto screen-X for an arm swinging in a 3D plane of azimuth `az = s * lat * π/2`. */
export const armDir3D = (s: 1 | -1, yaw: number, lat = 0.42): number => {
  const theta = Math.sign(yaw) * foldYaw(yaw) * (Math.PI / 2);
  const az = s * lat * (Math.PI / 2);
  return Math.sin(theta + az);
};

/** How much a thigh points at the camera: 1 seated face-on, 0 standing or seen from the side. */
export const lapOf3D = (yaw: number, thighAngle: number): number =>
  clamp01((Math.abs(thighAngle) - 45) / 25) * clamp01(1 - foldYaw(yaw) / 0.72);

export const normalizeLimb3D = (limb: Limb3D | undefined | null, isLeg: boolean): Limb3D => {
  if (!limb || typeof limb.a !== 'number' || typeof limb.b !== 'number' || !Number.isFinite(limb.a) || !Number.isFinite(limb.b)) {
    return isLeg ? { a: 5, b: 0 } : { a: 10, b: 8 };
  }
  if (!isLeg && limb.screen) {
    return { a: limb.a, b: limb.b, screen: true };
  }
  let { a, b } = limb;
  if (!isLeg) {
    a = Math.max(-165, Math.min(185, a));
    b = Math.max(-155, Math.min(165, b));
    return limb.lat !== undefined ? { a, b, lat: limb.lat } : { a, b };
  }
  if (b > 12) b = -Math.abs(b);
  a = Math.max(-65, Math.min(95, a));
  b = Math.max(-110, Math.min(8, b));
  return { a, b };
};

/** Compute full 3D-projected skeleton (arms + legs + per-joint depth) in torso-hip local space. */
export const solveSkeleton3D = (pose: SkeletonPose, b: SkeletonBody): { armL: BoneChain; armR: BoneChain; legL: BoneChain; legR: BoneChain } => {
  const fy = foldYaw(pose.yaw);
  const thetaFull = pose.yaw * (Math.PI / 2);
  const sinFull = Math.sin(thetaFull);
  const cosFull = Math.cos(thetaFull);
  const fwd = forwardOf(pose.yaw, pose.facing);

  const solveArm = (s: 1 | -1, raw: Limb3D): BoneChain => {
    const limb = normalizeLimb3D(raw, false);
    const rootX = shoulderLocalX3D(s, pose.yaw, pose.facing, b);
    const root: Vec2 = { x: rootX, y: b.shoulder.y };
    const zRoot = s * b.shoulder.x * sinFull;
    if (limb.screen) {
      const d1 = { x: Math.sin(rad(limb.a)), y: Math.cos(rad(limb.a)) };
      const mid = { x: root.x + d1.x * b.upperArm, y: root.y + d1.y * b.upperArm };
      const a2 = limb.a + limb.b;
      const d2 = { x: Math.sin(rad(a2)), y: Math.cos(rad(a2)) };
      const end = { x: mid.x + d2.x * b.foreArm, y: mid.y + d2.y * b.foreArm };
      // Screen-space IK reaches intentionally in front of the body plane
      const zBias = Math.max(zRoot, 8);
      return {
        root: rot2(root, pose.tilt),
        mid: rot2(mid, pose.tilt),
        end: rot2(end, pose.tilt),
        zRoot,
        zMid: zBias,
        zEnd: zBias + 4,
        zAvg: (zRoot + zBias + zBias + 4) / 3,
      };
    }
    const lat = limb.lat ?? 0.42;
    const az = s * lat * (Math.PI / 2);
    const dirX = armDir3D(s, pose.yaw, lat);
    // 3D body-local forward/lateral vectors for true z-depth calculation
    const sinAz = Math.sin(az);
    const cosAz = Math.cos(az);
    const s1 = Math.sin(rad(limb.a));
    const c1 = Math.cos(rad(limb.a));
    const a2 = limb.a + limb.b;
    const s2 = Math.sin(rad(a2));
    const c2 = Math.cos(rad(a2));

    const mid: Vec2 = { x: root.x + dirX * s1 * b.upperArm, y: root.y + c1 * b.upperArm };
    const end: Vec2 = { x: mid.x + dirX * s2 * b.foreArm, y: mid.y + c2 * b.foreArm };

    // Depth z from true 3D body-space joint positions
    const dz1 = (s1 * sinAz * sinFull + s1 * cosAz * cosFull) * b.upperArm;
    const dz2 = (s2 * sinAz * sinFull + s2 * cosAz * cosFull) * b.foreArm;
    const zMid = zRoot + dz1;
    const zEnd = zMid + dz2;
    const zAvg = (zRoot + zMid + zEnd) / 3;
    return {
      root: rot2(root, pose.tilt),
      mid: rot2(mid, pose.tilt),
      end: rot2(end, pose.tilt),
      zRoot,
      zMid,
      zEnd,
      zAvg,
    };
  };

  // Subtle contra-posto leg separation when standing identically in profile / 3-4 so legs never fuse into one pillar
  const nL = normalizeLimb3D(pose.legL, true);
  const nR = normalizeLimb3D(pose.legR, true);
  const splitLegs = fy > 0.35 && Math.abs(nL.a - nR.a) < 8 && Math.abs(nL.a) < 18 && Math.abs(nR.a) < 18;
  const nearIsR = pose.yaw >= 0;
  const legLPose = splitLegs ? { a: nL.a + (nearIsR ? -6 : 5), b: nL.b } : nL;
  const legRPose = splitLegs ? { a: nR.a + (nearIsR ? 5 : -6), b: nR.b } : nR;

  const solveLeg = (s: 1 | -1, limb: Limb3D): BoneChain => {
    const sp = limbSpreadOf(pose.yaw);
    const root: Vec2 = { x: s * b.hip * sp, y: 0 };
    const zRoot = s * b.hip * sinFull;
    // True 3D sagittal leg swing (+z forward, +y down), projected smoothly at every yaw:
    // At yaw=0 (front), subtle stance angles stay readable; large forward angles (sitting/kneeling) project naturally via sin(thetaFold)
    const big1 = clamp01((Math.abs(limb.a) - 25) / 35);
    const k1 = 1 + (fy - 1) * big1;
    const s1 = Math.sin(rad(limb.a));
    const c1 = Math.cos(rad(limb.a));
    const open = lapOf3D(pose.yaw, limb.a) * b.hip * 0.7 * s;
    const mid: Vec2 = { x: root.x + fwd * s1 * k1 * b.thigh + open, y: root.y + c1 * b.thigh };

    const a2 = limb.a + limb.b;
    const big2 = clamp01((Math.abs(a2) - 25) / 35);
    const k2 = 1 + (fy - 1) * big2;
    const s2 = Math.sin(rad(a2));
    const c2 = Math.cos(rad(a2));
    const end: Vec2 = { x: mid.x + fwd * s2 * k2 * b.shin, y: mid.y + c2 * b.shin };

    // True 3D sagittal z-depth (positive when thighs/knees come toward the camera!)
    const zMid = zRoot + s1 * b.thigh * cosFull;
    const zEnd = zMid + s2 * b.shin * cosFull;
    const zAvg = (zRoot + zMid + zEnd) / 3;
    return { root, mid, end, zRoot, zMid, zEnd, zAvg };
  };

  return {
    armL: solveArm(-1, pose.armL),
    armR: solveArm(1, pose.armR),
    legL: solveLeg(-1, legLPose),
    legR: solveLeg(1, legRPose),
  };
};
