// Minimal 3D full-body skeleton projected to 2D SVG with real per-limb depth (z) for automatic painter's z-sorting.
// Body space: origin (0,0,0) = pelvis center, +x = screen-right at yaw=0, +y = down (SVG), +z = forward toward camera.
// Yaw convention: 0 = front, +1 = profile facing screen-right, -1 = profile facing screen-left, ±2 = back.
//
// ONE SOURCE OF TRUTH FOR THE BODY SHAPE (2026-11-21). The torso is a stack of elliptical cross-sections (half-width w,
// half-depth d, forward offset cz) measured from the body's proportions. Its silhouette at any yaw is the projection of
// those ellipses, and the shoulder sockets, the neck base and the hip sockets are points of that same model. The torso
// drawing, every garment (wardrobe.tsx) and the limb roots all read `torsoFrameOf`, so a limb root is always inside the
// torso it hangs from, whatever the view (the old rig drew the torso with one width formula and placed the shoulders
// with another: arms detached from the body at three-quarter and in profile).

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
  /** Optional 3D depth foreshortening scale (0.6..1) for screen-space IK when reaching close to the body. */
  k?: number;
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
  belly?: number;
  /** Additional clothed upper torso depth, independent of shoulder width. */
  upperVolume?: number;
  /** limb thickness (radius scale) of the arms and of the legs */
  arm?: number;
  leg?: number;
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
/** Kept for older callers: the projected width of the torso relative to its front width. */
export const turnWidthOf = (yaw: number): number => 1 - 0.4 * Math.min(1, foldYaw(yaw));
/** Kept for older callers. */
export const limbSpreadOf = (yaw: number): number => Math.cos(Math.min(1, foldYaw(yaw)) * (Math.PI / 2));
/** Kept for older callers. */
export const shoulderShiftOf = (yaw: number): number => Math.sign(yaw) * foldYaw(yaw) * 6;

/** Radii of a limb at its root, middle joint and end, as multiples of the body's `arm` / `leg` thickness. */
export const ARM_RADII = [1.15, 0.98, 0.84] as const;
export const LEG_RADII = [1.25, 1.0, 0.84] as const;

/** The folded screen angle of a yaw: sx = x cos + z sin (back views are not mirrored, as everywhere in the rig). */
const angles = (yaw: number) => {
  const th = Math.sign(yaw) * foldYaw(yaw) * (Math.PI / 2);
  const full = yaw * (Math.PI / 2);
  return { cosT: Math.cos(th), sinT: Math.sin(th), cosF: Math.cos(full), sinF: Math.sin(full) };
};

/**
 * Project a 3D body-local vector (bx, by, bz) to 2D screen (x, y) + depth z.
 * Uses folded yaw for screen-x continuity with back-view shoulder slots, and full yaw for z-depth so:
 *   - front (yaw=0): +z is in front of torso
 *   - 3/4-R / profile-R (yaw>0): +x (armR/legR) and +z are in front; -x (armL/legL) is behind unless reaching forward
 *   - 3/4-L / profile-L (yaw<0): -x (armL/legL) and +z are in front; +x (armR/legR) is behind unless reaching forward
 *   - back (|yaw|=2): +z (forward) is behind the torso; -z (behind back) is in front
 */
export const project3D = (p: Vec3, yaw: number): Vec3 => {
  const { cosT, sinT, cosF, sinF } = angles(yaw);
  return { x: p.x * cosT + p.z * sinT, y: p.y, z: p.x * sinF + p.z * cosF };
};

// ------------------------------------------------------------------------------------------------ the torso model

/** One horizontal slice of the torso: height y, half-width w (left-right), half-depth d (front-back), forward offset cz. */
export type TorsoSection = { y: number; w: number; d: number; cz: number };

/** Measures of the torso that everything else is built from. */
export type TorsoMeasures = {
  /** socket height of the shoulders (negative, above the hips) */ S: number;
  /** half-width of the shoulders, at the shoulder point */ wsh: number;
  /** half-width of the hips over the thigh tops */ whip: number;
  /** neck base height, and the height where the neck meets the head (the chin) */ neckY: number; chinY: number;
  /** half-width of the neck */ neckW: number;
  /** waistband height (where trousers start) */ waistY: number;
  /** lowest point of the pelvis (crotch) */ crotchY: number;
  armR: number; legR: number;
};

export const torsoMeasuresOf = (b: SkeletonBody): TorsoMeasures => {
  const S = Math.abs(b.shoulder.y);
  const armR = (b.arm ?? 10) * ARM_RADII[0];
  const legR = (b.leg ?? 14) * LEG_RADII[0];
  const wsh = b.shoulder.x + armR * 0.85;
  const whip = b.hip + legR + 1;
  const neckY = -S * 1.1;
  return {
    S,
    wsh,
    whip,
    neckY,
    chinY: neckY - S * 0.13,
    neckW: Math.max(8, wsh * 0.3),
    waistY: -S * 0.13,
    crotchY: S * 0.13,
    armR,
    legR,
  };
};

/** The torso sections, from the neck base down to the bottom of the pelvis. */
export const torsoSectionsOf = (b: SkeletonBody): TorsoSection[] => {
  const m = torsoMeasuresOf(b);
  const { S, wsh, whip } = m;
  const belly = b.belly ?? 0;
  const upperVolume = b.upperVolume ?? 0;
  // [height as a fraction of the socket height, half-width, half-depth (both × wsh, or × whip for the pelvis), cz × wsh]
  const up: [number, number, number, number][] = [
    [-1.1, 0.33, 0.29, -0.03],
    [-1.06, 0.78, 0.37, -0.05],
    [-0.99, 0.99, 0.43, -0.04],
    [-0.87, 1.0, 0.48, 0.0],
    [-0.72, 0.92, 0.51, 0.06],
    [-0.54, 0.8, 0.46, 0.04],
  ];
  const out: TorsoSection[] = up.map(([f, w, d, cz]) => {
    const forward = upperVolume * Math.max(0, 1 - Math.abs(f + 0.72) / 0.22);
    return { y: f * S, w: w * wsh, d: d * wsh + forward / 2, cz: cz * wsh + forward / 2 };
  });
  const waistW = Math.max(0.72 * wsh, 0.86 * whip);
  out.push({ y: -0.34 * S, w: waistW, d: 0.41 * wsh + belly * 0.8, cz: 0.01 * wsh + belly * 0.7 });
  out.push({ y: -0.15 * S, w: whip * 0.95, d: 0.44 * wsh + belly * 0.5, cz: -0.03 * wsh + belly * 0.4 });
  out.push({ y: 0, w: whip, d: 0.47 * wsh, cz: -0.06 * wsh });
  out.push({ y: 0.1 * S, w: whip * 0.97, d: 0.43 * wsh, cz: -0.06 * wsh });
  return out;
};

const sectionAt = (secs: TorsoSection[], y: number): TorsoSection => {
  if (y <= secs[0]!.y) return secs[0]!;
  for (let i = 1; i < secs.length; i++) {
    const a = secs[i - 1]!;
    const c = secs[i]!;
    if (y <= c.y) {
      const k = (y - a.y) / Math.max(1e-6, c.y - a.y);
      return { y, w: a.w + (c.w - a.w) * k, d: a.d + (c.d - a.d) * k, cz: a.cz + (c.cz - a.cz) * k };
    }
  }
  const last = secs[secs.length - 1]!;
  return { ...last, y };
};

/** A smooth path through points (Catmull-Rom as cubic Béziers), continuing an existing path (no initial M). */
const smoothThrough = (pts: Vec2[], tension = 0.5): string => {
  let d = '';
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[Math.min(pts.length - 1, i + 2)]!;
    const k = tension / 3;
    const c1 = { x: p1.x + (p2.x - p0.x) * k, y: p1.y + (p2.y - p0.y) * k };
    const c2 = { x: p2.x - (p3.x - p1.x) * k, y: p2.y - (p3.y - p1.y) * k };
    d += ` C ${f1(c1.x)} ${f1(c1.y)} ${f1(c2.x)} ${f1(c2.y)} ${f1(p2.x)} ${f1(p2.y)}`;
  }
  return d;
};
const f1 = (v: number) => (Math.abs(v) < 1e-9 ? '0' : v.toFixed(1));

export type TorsoOutlineOpts = {
  /** top and bottom heights of the shape (defaults: neck base, pelvis bottom) */ top?: number; bottom?: number;
  /** extra width all round (loose cloth) and extra width growing toward the bottom (a coat's flare) */ loose?: number; flare?: number;
  /** how far the middle of the bottom edge hangs below its sides (front hem curve, crotch) */ sag?: number;
  /** leave the bottom edge open (no ink across the thighs): returns the side and top strokes only in `ink` */ openBottom?: boolean;
};

/** What a garment needs to sit on the body in any view: the silhouette, and a map from the body's surface to the screen. */
export type TorsoFrame = {
  yaw: number;
  cosT: number;
  sinT: number;
  /** 1 when the front of the body faces the camera, 0 from behind (and the reverse for `back`) */
  front: number;
  back: number;
  m: TorsoMeasures;
  sections: TorsoSection[];
  section: (y: number) => TorsoSection;
  /** screen centre and half-width of the silhouette at height y */
  span: (y: number, loose?: number) => { cx: number; e: number };
  /** a point of the body's surface: u from -w to w across, at height y, on the front (side 1) or the back (side -1) */
  at: (u: number, y: number, side?: 1 | -1, loose?: number) => Vec2;
  /** closed outline path (fill), and the ink path (closed unless openBottom) */
  outline: (o?: TorsoOutlineOpts) => { fill: string; ink: string };
  /** left / right silhouette edge points from top to bottom (for shading bands) */
  edges: (o?: TorsoOutlineOpts) => { left: Vec2[]; right: Vec2[] };
};

export const torsoFrameOf = (yaw: number, b: SkeletonBody): TorsoFrame => {
  const { cosT, sinT, cosF } = angles(yaw);
  const m = torsoMeasuresOf(b);
  const sections = torsoSectionsOf(b);
  const section = (y: number) => sectionAt(sections, y);
  const span = (y: number, loose = 0) => {
    const s = section(y);
    const w = s.w + loose;
    const d = s.d + loose * 0.6;
    return { cx: s.cz * sinT, e: Math.hypot(w * cosT, d * sinT) };
  };
  const at = (u: number, y: number, side: 1 | -1 = 1, loose = 0): Vec2 => {
    const s = section(y);
    const w = s.w + loose;
    const d = s.d + loose * 0.6;
    const uu = Math.max(-w, Math.min(w, u));
    const z = s.cz + side * d * Math.sqrt(Math.max(0, 1 - (uu / w) ** 2));
    return { x: uu * cosT + z * sinT, y };
  };
  const edges = (o: TorsoOutlineOpts = {}) => {
    const top = o.top ?? sections[0]!.y;
    const bottom = o.bottom ?? sections[sections.length - 1]!.y;
    const ys = [top, ...sections.map((s) => s.y).filter((y) => y > top + 0.5 && y < bottom - 0.5), bottom];
    // below the pelvis (a coat, a dress) the cloth goes on straight down, flaring
    const extra = (y: number) => (o.loose ?? 0) + (o.flare ?? 0) * clamp01((y - m.waistY) / Math.max(1, bottom - m.waistY));
    if (bottom > sections[sections.length - 1]!.y + 20) {
      ys.splice(ys.length - 1, 0, ...[0.35, 0.7].map((k) => sections[sections.length - 1]!.y + (bottom - sections[sections.length - 1]!.y) * k));
    }
    const left: Vec2[] = [];
    const right: Vec2[] = [];
    for (const y of ys) {
      const { cx, e } = span(y, extra(y));
      left.push({ x: cx - e, y });
      right.push({ x: cx + e, y });
    }
    return { left, right };
  };
  const outline = (o: TorsoOutlineOpts = {}) => {
    const { left, right } = edges(o);
    const lt = left[0]!;
    const rt = right[0]!;
    const lb = left[left.length - 1]!;
    const rb = right[right.length - 1]!;
    const sag = o.sag ?? 4;
    const midB = { x: (lb.x + rb.x) / 2, y: Math.max(lb.y, rb.y) + sag };
    const topMid = { x: (lt.x + rt.x) / 2, y: Math.min(lt.y, rt.y) - 2 };
    const leftDown = `M ${f1(lt.x)} ${f1(lt.y)}${smoothThrough(left)}`;
    const bottomEdge = ` Q ${f1(lb.x + (midB.x - lb.x) * 0.15)} ${f1(midB.y)} ${f1(midB.x)} ${f1(midB.y)} Q ${f1(rb.x - (rb.x - midB.x) * 0.15)} ${f1(midB.y)} ${f1(rb.x)} ${f1(rb.y)}`;
    const rightUp = smoothThrough([...right].reverse());
    const topEdge = ` Q ${f1(topMid.x)} ${f1(topMid.y)} ${f1(lt.x)} ${f1(lt.y)}`;
    const fill = `${leftDown}${bottomEdge}${rightUp}${topEdge} Z`;
    const ink = o.openBottom
      ? `${leftDown} M ${f1(rb.x)} ${f1(rb.y)}${rightUp}${topEdge}`
      : fill;
    return { fill, ink };
  };
  const front = clamp01(cosF * 4 + 0.6);
  const back = clamp01(-cosF * 4 + 0.6);
  return { yaw, cosT, sinT, front, back, m, sections, section, span, at, outline, edges };
};

/**
 * The silhouette of the torso as a polygon in hip-local screen space (tilt applied), sampled densely, with the pelvis.
 * The geometric test checks that every limb root lies inside it.
 */
export const torsoPolygonOf = (pose: { yaw: number; tilt: number }, b: SkeletonBody): Vec2[] => {
  const fr = torsoFrameOf(pose.yaw, b);
  const ys: number[] = [];
  const top = fr.sections[0]!.y;
  const bottom = fr.sections[fr.sections.length - 1]!.y;
  for (let i = 0; i <= 40; i++) ys.push(top + ((bottom - top) * i) / 40);
  const left = ys.map((y) => {
    const s = fr.span(y);
    return { x: s.cx - s.e, y };
  });
  const right = ys.map((y) => {
    const s = fr.span(y);
    return { x: s.cx + s.e, y };
  });
  return [...left, ...right.reverse()].map((p) => rot2(p, pose.tilt));
};

/** The 3D shoulder socket of side s (+1 = armR), from the torso model: just inside the shoulder point. */
export const shoulderSocketOf = (s: 1 | -1, yaw: number, b: SkeletonBody): Vec3 => {
  const { cosT, sinT, sinF, cosF } = angles(yaw);
  const m = torsoMeasuresOf(b);
  const xs = s * b.shoulder.x;
  const zs = -0.03 * m.wsh;
  return { x: xs * cosT + zs * sinT, y: b.shoulder.y, z: xs * sinF + zs * cosF };
};

/** The 3D hip socket of side s (+1 = legR), from the torso model. */
export const hipSocketOf = (s: 1 | -1, yaw: number, b: SkeletonBody): Vec3 => {
  const { cosT, sinF } = angles(yaw);
  const xs = s * b.hip;
  return { x: xs * cosT, y: 0, z: xs * sinF };
};

/** Smooth 3D shoulder X coordinate in body-local screen space (the socket of the torso model). */
export const shoulderLocalX3D = (s: 1 | -1, yaw: number, _facing: 1 | -1, b: SkeletonBody): number => shoulderSocketOf(s, yaw, b).x;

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
    return limb.k !== undefined ? { a: limb.a, b: limb.b, screen: true, k: limb.k } : { a: limb.a, b: limb.b, screen: true };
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
  const { cosT, sinT, sinF: sinFull, cosF: cosFull } = angles(pose.yaw);

  const solveArm = (s: 1 | -1, raw: Limb3D): BoneChain => {
    const limb = normalizeLimb3D(raw, false);
    const sock = shoulderSocketOf(s, pose.yaw, b);
    const root: Vec2 = { x: sock.x, y: sock.y };
    const zRoot = sock.z;
    if (limb.screen) {
      const ks = limb.k ?? 1;
      const d1 = { x: Math.sin(rad(limb.a)), y: Math.cos(rad(limb.a)) };
      const mid = { x: root.x + d1.x * b.upperArm * ks, y: root.y + d1.y * b.upperArm * ks };
      const a2 = limb.a + limb.b;
      const d2 = { x: Math.sin(rad(a2)), y: Math.cos(rad(a2)) };
      const end = { x: mid.x + d2.x * b.foreArm * ks, y: mid.y + d2.y * b.foreArm * ks };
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

    // Depth z from true 3D body-space joint positions:
    // In front/3-4/profile views (|yaw| <= 1), reaching forward (+z in body space) brings elbow & wrist closer to camera (+z).
    // In back views (|yaw| > 1), use cosFull directly so forward-from-chest goes behind the back (-z).
    const fwdZ = Math.abs(pose.yaw) <= 1 ? Math.max(0.28, cosFull) : cosFull;
    const dz1 = (s1 * cosAz * fwdZ + s1 * sinAz * sinFull * 0.35) * b.upperArm;
    const dz2 = (s2 * cosAz * fwdZ + s2 * sinAz * sinFull * 0.35) * b.foreArm;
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

  // Smooth symmetric standing contra-posto: front view is balanced (no pinched V), turning smoothly separates the near/far legs
  const nL = normalizeLimb3D(pose.legL, true);
  const nR = normalizeLimb3D(pose.legR, true);
  const idleStand = Math.abs(nL.a) <= 8 && Math.abs(nR.a) <= 8 && Math.abs(nL.b) <= 5 && Math.abs(nR.b) <= 5;
  const splitK = clamp01((fy - 0.14) / 0.42);
  const splitSign = pose.yaw >= 0 ? 1 : -1;
  const legLPose = idleStand ? { a: -5.5 * splitSign * splitK, b: nL.b } : nL;
  const legRPose = idleStand ? { a: 5.5 * splitSign * splitK, b: nR.b } : nR;

  const solveLeg = (s: 1 | -1, limb: Limb3D): BoneChain => {
    const sock = hipSocketOf(s, pose.yaw, b);
    const root: Vec2 = { x: sock.x, y: 0 };
    const zRoot = sock.z;
    // Continuous 3D sagittal leg projection (+z forward -> sinT on screen-x): zero flip at yaw=0 and symmetric front crouch/sit
    const s1 = Math.sin(rad(limb.a));
    const c1 = Math.cos(rad(limb.a));
    const lap = lapOf3D(pose.yaw, limb.a);
    const walkSpread = !idleStand && lap < 0.2 && Math.abs(limb.a) > 8 ? s * 4.5 * cosT : 0;
    const stanceOut = idleStand ? s * 2.2 * cosT : walkSpread;
    const open = lap * b.hip * 0.65 * s;
    const mid: Vec2 = { x: root.x + sinT * s1 * b.thigh + open + stanceOut * 0.5, y: root.y + c1 * b.thigh };

    const a2 = limb.a + limb.b;
    const s2 = Math.sin(rad(a2));
    const c2 = Math.cos(rad(a2));
    const end: Vec2 = { x: mid.x + sinT * s2 * b.shin - open * 0.3 + stanceOut * 0.5, y: mid.y + c2 * b.shin };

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
