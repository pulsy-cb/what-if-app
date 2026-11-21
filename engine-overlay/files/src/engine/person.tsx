import React from 'react';
import { C, LOOKS, basePose } from './rig';
import { foldYaw, viewOf, ViewHead } from './views';
import { HairLayer } from './hair';
import { FaceParts } from './face-parts';
import { OutfitTorso, Skirt } from './wardrobe';
import type { BodyBuild, Character, HeadShape } from './cast';

// A person: the rig redrawn from measurements instead of constants, so a body is data and the views of the body are
// handled in one place. An adult seen from the front is the same drawing as <Hero>. What differs from <Hero>:
//   - `body` chooses the proportions (BODIES, or your own with defineBody);
//   - arms reach forward in the direction the person faces when they are in profile, not out to their own side;
//   - a leg pointing toward or away from the camera (seated, from the front or from behind) is foreshortened.
// It takes the same pose as <Hero>, so poseAt, faceAt and actPose work unchanged. For hands and props use the versions
// that know the body: handOf, ikArmOf, reachOf, grabOf.

// The shapes read from the rig, declared here (not imported) so this file compiles against every engine copy.
type Limb = {
  a: number;
  b: number;
  /** Optional 3D lateral plane: 0 = forward (+z), 0.38 = natural forward-outward (default), 1 = pure lateral (±x). */
  lat?: number;
  /** Screen-space flag set by exact 2-bone IK so the hand lands at 0 px error in all 360° directions. */
  screen?: boolean;
};
type HandKind = 'open' | 'point' | 'fist' | 'palm' | 'thumb';
type Expr = 'neutral' | 'happy' | 'smug' | 'shock' | 'worried' | 'oops' | 'cool' | 'dizzy' | 'tired';
export type PersonLook = {
  skin: string; skinShade: string; hand: string; jacket: string; jacketShade: string; accent: string; limb: string; line: string;
  shoe: string; face: string; hair: string; extra?: string; accessory?: string;
};
type Look = PersonLook;
export type PersonPose = {
  x: number; y: number; scale: number; facing: 1 | -1; tilt: number; spin: number; headTilt: number; armL: Limb; armR: Limb; legL: Limb; legR: Limb;
  expr: string; blink: number; look: number; glasses: number; yaw: number; squash: number; handL: string; handR: string; sway: number;
  talk?: number; glint?: number; glintColor?: string;
  /** both arms over the torso */ armsFront?: boolean;
  /** the arms are drawn over the head too (a hand on the face, on the mouth, on the hair) */ armsOver?: boolean;
  /** the brows of another face than `expr` */ brow?: string;
};
type P = { x: number; y: number };
const HEAD = { x: 0, y: -176, r: 62 };
const BUILD_SCALE: Record<BodyBuild, number> = { slim: 0.88, medium: 1.0, broad: 1.14 };
const SQUARE_FRONT_SKULL = `M -60 ${HEAD.y - 10} Q -62 ${HEAD.y - 62} 0 ${HEAD.y - 62} Q 62 ${HEAD.y - 62} 60 ${HEAD.y - 10} L 57 ${HEAD.y + 32} Q 54 ${HEAD.y + 60} 0 ${HEAD.y + 61} Q -54 ${HEAD.y + 60} -57 ${HEAD.y + 32} Z`;
const CEL_HEAD_FRONT = `M 16 ${HEAD.y - 57.8} A 60 60 0 0 1 10 ${HEAD.y + 59.1} Q 44 ${HEAD.y + 4} 16 ${HEAD.y - 57.8} Z`;
const CEL_HEAD_SQUARE = `M 16 ${HEAD.y - 58} Q 58 ${HEAD.y - 56} 58 ${HEAD.y - 10} L 55 ${HEAD.y + 30} Q 52 ${HEAD.y + 57} 10 ${HEAD.y + 59} Q 42 ${HEAD.y + 12} 16 ${HEAD.y - 58} Z`;
const CEL_TORSO_FRONT = 'M 18 -116 Q 32 -114 44 -111 L 38 1 Q 28 6 16 7 Q 22 -52 18 -116 Z';
const CEL_TORSO_SIDE = 'M -26 -111 Q -30 -54 -24 1 Q -16 6 -8 7 Q -14 -50 -10 -116 Z';

const CLOSED_EYE_EXPRS = new Set([
  'sleep', 'asleep', 'sleeping',
  'happy', 'laugh', 'laughing',
  'wince', 'oops', 'cry', 'crying',
  'dizzy', 'dead', 'fainted', 'closed',
]);
const hashStr = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};
/** Natural 4-frame automatic blink every 95-130 frames, staggered per character, never overriding closed-eye expressions. */
const autoBlinkOf = (frame: number | undefined, expr: string, seedKey: string): number => {
  if (typeof frame !== 'number' || !Number.isFinite(frame) || CLOSED_EYE_EXPRS.has(expr)) return 0;
  const h = hashStr(seedKey);
  const period = 95 + (h % 36);
  const phase = 12 + ((h >>> 6) % (period - 16));
  const pos = (((Math.floor(frame) + phase) % period) + period) % period;
  return pos === 0 ? 0.55 : pos === 1 || pos === 2 ? 1 : pos === 3 ? 0.45 : 0;
};

/** Proportions in the rig's units (hips at 0,0). Height, head to soles, follows from them: an adult is 378. */
export type Body = {
  /** head radius relative to an adult's */ head: number;
  /** torso width and height relative to an adult's */ chest: number; torso: number;
  /** extra depth of the belly in profile, in units */ belly: number;
  shoulder: P; hip: number; upperArm: number; foreArm: number; thigh: number; shin: number;
  /** width of the arms and of the legs */ arm: number; leg: number;
  /** how it moves, relative to an adult */ amp?: number; tempo?: number;
};
export type BodyId = 'adult' | 'teen' | 'child' | 'elder';
export const BODIES: Record<BodyId, Body> = {
  adult: { head: 1, chest: 1, torso: 1, belly: 0, shoulder: { x: 42, y: -108 }, hip: 17, upperArm: 62, foreArm: 58, thigh: 72, shin: 68, arm: 11, leg: 12 },
  teen: { head: 0.98, chest: 0.88, torso: 0.93, belly: 0, shoulder: { x: 37, y: -100 }, hip: 15, upperArm: 58, foreArm: 54, thigh: 66, shin: 62, arm: 10, leg: 11, amp: 1.1, tempo: 1.08 },
  // a child of 6 to 10: a big head on a short body, quick. An elder: an adult a little heavier and slower
  child: { head: 0.94, chest: 0.74, torso: 0.76, belly: 0, shoulder: { x: 31, y: -82 }, hip: 13, upperArm: 44, foreArm: 41, thigh: 46, shin: 44, arm: 9, leg: 10, amp: 1.2, tempo: 1.16 },
  elder: { head: 1, chest: 1.03, torso: 0.97, belly: 9, shoulder: { x: 41, y: -104 }, hip: 17, upperArm: 60, foreArm: 56, thigh: 68, shin: 64, arm: 11, leg: 12, amp: 0.8, tempo: 0.84 },
};
/** Your own proportions from a base body: defineBody('adult', { chest: 1.25, belly: 16, arm: 14, leg: 15 }). */
export const defineBody = (base: BodyId, over: Partial<Body>): Body => ({ ...BODIES[base], ...over });
export const bodyOf = (b?: Body | BodyId): Body => (typeof b === 'string' ? BODIES[b] : b ?? BODIES.adult);
/** How far below the hips the soles are, standing or seated with the thighs forward. */
export const legDrop = (b: Body, seated: boolean): number => (seated ? b.thigh * 0.21 + b.shin : b.thigh + b.shin);

const normalizeLimb = (limb: Limb | undefined | null, isLeg: boolean): Limb => {
  if (!limb || typeof limb.a !== 'number' || typeof limb.b !== 'number' || !Number.isFinite(limb.a) || !Number.isFinite(limb.b)) {
    return isLeg ? { a: 5, b: 0 } : { a: 10, b: 8 };
  }
  if (!isLeg && limb.screen) {
    return { a: limb.a, b: limb.b, screen: true };
  }
  let { a, b } = limb;
  if (!isLeg) {
    // Only clamp extreme physical bounds — never silently mirror negative angles or flip elbows at arbitrary thresholds.
    a = Math.max(-165, Math.min(185, a));
    b = Math.max(-155, Math.min(165, b));
    return limb.lat !== undefined ? { a, b, lat: limb.lat } : { a, b };
  }
  if (b > 12) b = -Math.abs(b);
  a = Math.max(-65, Math.min(95, a));
  b = Math.max(-110, Math.min(8, b));
  return { a, b };
};

const rad = (d: number) => (d * Math.PI) / 180;
const rot = (p: P, deg: number, c: P = { x: 0, y: 0 }): P => {
  const r = rad(deg);
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: c.x + dx * Math.cos(r) - dy * Math.sin(r), y: c.y + dx * Math.sin(r) + dy * Math.cos(r) };
};
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const limbSpread = (yaw: number) => 1 - 0.85 * Math.min(1, foldYaw(yaw));
const turnWidth = (yaw: number) => 1 - 0.4 * Math.min(1, foldYaw(yaw));
const shoulderShift = (yaw: number) => Math.sign(yaw) * foldYaw(yaw) * 6;

/** The direction the person faces: from yaw as soon as they are turned, so yaw alone is enough (facing only matters face-on). */
const forward = (pose: PersonPose): 1 | -1 => (pose.yaw > 0 ? 1 : pose.yaw < 0 ? -1 : pose.facing);

/** Smooth 3D shoulder X coordinate in body-local space, aligned with the torso contour across all yaw angles. */
const shoulderLocalX = (s: 1 | -1, pose: PersonPose, b: Body): number => {
  const fy = foldYaw(pose.yaw);
  const kw = turnWidth(pose.yaw);
  const shift = shoulderShift(pose.yaw);
  const profK = clamp01((fy - 0.55) / 0.45);
  const fwd = forward(pose);
  const frontX = s * b.shoulder.x * kw * 0.88 + shift;
  const profX = s < 0 ? (fwd > 0 ? 8 : -2) : (fwd > 0 ? -2 : 8);
  return frontX * (1 - profK) + profX * profK;
};

/** Continuous 3D projection factor onto screen-X for an arm swinging in a 3D plane of azimuth `az = s * lat * π/2`. */
const armDir = (s: 1 | -1, pose: PersonPose, lat = 0.42): number => {
  const theta = Math.sign(pose.yaw) * foldYaw(pose.yaw) * (Math.PI / 2);
  const az = s * lat * (Math.PI / 2);
  return Math.sin(theta + az);
};
/** A leg that swings toward or away from the camera shortens on screen; a natural stance (small angles) is left alone. */
const legSwing = (a: number, pose: PersonPose): number => {
  const big = clamp01((Math.abs(a) - 25) / 35);
  return 1 + (foldYaw(pose.yaw) - 1) * big;
};

/** How much a thigh points at the camera: 1 seated face-on, 0 standing or seen from the side. */
export const lapOf = (pose: PersonPose, thighAngle: number): number => clamp01((Math.abs(thighAngle) - 45) / 25) * clamp01(1 - foldYaw(pose.yaw) / 0.72);

/** Joint positions in local space (before the hip translate and scale), for this body. */
export const jointsOf = (pose: PersonPose, b: Body = BODIES.adult) => {
  const arm = (s: 1 | -1, raw: Limb, root: P) => {
    const limb = normalizeLimb(raw, false);
    if (limb.screen) {
      const d1 = { x: Math.sin(rad(limb.a)), y: Math.cos(rad(limb.a)) };
      const mid = { x: root.x + d1.x * b.upperArm, y: root.y + d1.y * b.upperArm };
      const a2 = limb.a + limb.b;
      const d2 = { x: Math.sin(rad(a2)), y: Math.cos(rad(a2)) };
      return { root, mid, end: { x: mid.x + d2.x * b.foreArm, y: mid.y + d2.y * b.foreArm } };
    }
    const dir = armDir(s, pose, limb.lat ?? 0.42);
    const d1 = { x: dir * Math.sin(rad(limb.a)), y: Math.cos(rad(limb.a)) };
    const mid = { x: root.x + d1.x * b.upperArm, y: root.y + d1.y * b.upperArm };
    const a2 = limb.a + limb.b;
    const d2 = { x: dir * Math.sin(rad(a2)), y: Math.cos(rad(a2)) };
    return { root, mid, end: { x: mid.x + d2.x * b.foreArm, y: mid.y + d2.y * b.foreArm } };
  };
  const leg = (raw: Limb, root: P) => {
    const limb = normalizeLimb(raw, true);
    const k1 = legSwing(limb.a, pose);
    const d1 = { x: forward(pose) * Math.sin(rad(limb.a)) * k1, y: Math.cos(rad(limb.a)) };
    // seated and seen from the front, the knees open a little: the lap then reads as a lap, not as short standing legs
    const open = lapOf(pose, limb.a) * b.hip * 0.7 * Math.sign(root.x || 1);
    const mid = { x: root.x + d1.x * b.thigh + open, y: root.y + d1.y * b.thigh };
    const a2 = limb.a + limb.b;
    const k2 = legSwing(a2, pose);
    const d2 = { x: forward(pose) * Math.sin(rad(a2)) * k2, y: Math.cos(rad(a2)) };
    return { root, mid, end: { x: mid.x + d2.x * b.shin, y: mid.y + d2.y * b.shin } };
  };
  const torsoRot = (p: P) => rot(p, pose.tilt);
  const fy = foldYaw(pose.yaw);
  const sp = limbSpread(pose.yaw);
  const shLX = shoulderLocalX(-1, pose, b);
  const shRX = shoulderLocalX(1, pose, b);
  // In profile / 3/4, give standing legs a subtle contra-posto split when both angles are identical so they never fuse into one pillar.
  const nL = normalizeLimb(pose.legL, true);
  const nR = normalizeLimb(pose.legR, true);
  const splitLegs = fy > 0.35 && Math.abs(nL.a - nR.a) < 8 && Math.abs(nL.a) < 18 && Math.abs(nR.a) < 18;
  const nearIsR = pose.yaw >= 0;
  const legLPose = splitLegs ? { a: nL.a + (nearIsR ? -6 : 5), b: nL.b } : pose.legL;
  const legRPose = splitLegs ? { a: nR.a + (nearIsR ? 5 : -6), b: nR.b } : pose.legR;
  const armL = arm(-1, pose.armL, { x: shLX, y: b.shoulder.y });
  const armR = arm(1, pose.armR, { x: shRX, y: b.shoulder.y });
  const legL = leg(legLPose, { x: -b.hip * sp, y: 0 });
  const legR = leg(legRPose, { x: b.hip * sp, y: 0 });
  const r = (o: { root: P; mid: P; end: P }) => ({ root: torsoRot(o.root), mid: torsoRot(o.mid), end: torsoRot(o.end) });
  return { armL: r(armL), armR: r(armR), legL, legR };
};

const toWorld = (pose: PersonPose, p: P): P => {
  const spun = rot(p, pose.spin, { x: 0, y: -90 });
  return { x: pose.x + spun.x * pose.scale, y: pose.y + spun.y * pose.scale };
};

const fromWorld = (pose: PersonPose, w: P): P => {
  const sc = Math.max(0.05, pose.scale);
  const unscaled = { x: (w.x - pose.x) / sc, y: (w.y - pose.y) / sc };
  return rot(unscaled, -pose.spin, { x: 0, y: -90 });
};

/** World position of a hand, for this body: attach props here. */
export const handOf = (pose: PersonPose, side: 'R' | 'L' = 'R', body?: Body | BodyId): P => {
  const j = jointsOf(pose, bodyOf(body));
  return toWorld(pose, side === 'L' ? j.armL.end : j.armR.end);
};

/** Exact 360° 2-bone analytical IK that brings a hand to any reachable world point (including across chest or behind). */
export const ikArmOf = (pose: PersonPose, target: P, side: 'R' | 'L' = 'R', body?: Body | BodyId): Limb => {
  const b = bodyOf(body);
  const s: 1 | -1 = side === 'L' ? -1 : 1;
  const shLocal = { x: shoulderLocalX(s, pose, b), y: b.shoulder.y };
  const tgtUntilt = rot(fromWorld(pose, target), -pose.tilt);
  const dx = tgtUntilt.x - shLocal.x;
  const dy = tgtUntilt.y - shLocal.y;
  const l1 = b.upperArm;
  const l2 = b.foreArm;
  const minD = Math.abs(l1 - l2) + 0.5;
  const maxD = l1 + l2 - 0.1;
  const rawD = Math.hypot(dx, dy);
  const d = Math.max(minD, Math.min(maxD, rawD < 0.001 ? minD : rawD));
  const cosElbow = Math.max(-1, Math.min(1, (l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2)));
  const elbowMag = 180 - (Math.acos(cosElbow) * 180) / Math.PI;
  const cosAlpha = Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)));
  const alpha = (Math.acos(cosAlpha) * 180) / Math.PI;
  const targetAng = (Math.atan2(dx, dy) * 180) / Math.PI;
  // Natural elbow-down bend: positive when reaching right (+dx), negative when reaching left (-dx)
  const bendSign: 1 | -1 = dx >= 0 ? 1 : -1;
  return { a: targetAng - bendSign * alpha, b: bendSign * elbowMag, screen: true };
};

/** Pose partial that brings the near or named hand to a world point. */
export const reachOf = (pose: PersonPose, target: P, side?: 'R' | 'L', body?: Body | BodyId): Partial<PersonPose> => {
  const effSide: 'R' | 'L' = side ?? (target.x < pose.x - 18 ? 'L' : target.x > pose.x + 18 ? 'R' : pose.facing < 0 ? 'L' : 'R');
  const limb = ikArmOf(pose, target, effSide, body);
  return effSide === 'L' ? { armL: limb } : { armR: limb };
};

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Pick an object up and move it: same as grabAt, for this body. */
export const grabOf = (
  t: number,
  pose: PersonPose,
  from: P,
  to: P,
  fPick = 10,
  fPlace = 28,
  side?: 'R' | 'L',
  bodyIn?: Body | BodyId,
): { arm: Limb; pose: Partial<PersonPose>; propPos: P; handPos: P; side: 'R' | 'L' } => {
  const midX = (from.x + to.x) * 0.5;
  const effSide: 'R' | 'L' =
    side ?? (midX < pose.x - 18 ? 'L' : midX > pose.x + 18 ? 'R' : (pose.facing < 0 ? 'L' : 'R'));
  const restTarget: P = {
    x: pose.x + (effSide === 'L' ? -65 : 65) * pose.scale,
    y: pose.y - 38 * pose.scale,
  };
  let handTarget: P;
  if (t < fPick) {
    const u = easeInOut(Math.max(0, Math.min(1, t / Math.max(1, fPick))));
    handTarget = { x: lerp(restTarget.x, from.x, u), y: lerp(restTarget.y, from.y, u) };
  } else if (t <= fPlace) {
    const u = easeInOut(Math.max(0, Math.min(1, (t - fPick) / Math.max(1, fPlace - fPick))));
    const lift = Math.sin(u * Math.PI) * 34 * pose.scale;
    handTarget = { x: lerp(from.x, to.x, u), y: lerp(from.y, to.y, u) - lift };
  } else {
    const u = easeInOut(Math.max(0, Math.min(1, (t - fPlace) / 14)));
    const settle = { x: to.x + (effSide === 'L' ? -28 : 28) * pose.scale, y: to.y - 14 * pose.scale };
    handTarget = { x: lerp(to.x, settle.x, u), y: lerp(to.y, settle.y, u) };
  }
  const arm = ikArmOf(pose, handTarget, effSide, bodyIn);
  const armPose = effSide === 'L' ? { armL: arm } : { armR: arm };
  const posed = { ...pose, ...armPose } as PersonPose;
  const handPos = handOf(posed, effSide, bodyIn);
  const propPos = t < fPick ? from : t <= fPlace ? handPos : to;
  return { arm, pose: armPose, propPos, handPos, side: effSide };
};

const TEAR = '#7CC4F2';
// how far the upper lid comes down, and how it leans, for the expressions added on 2026-11-16
const LIDS: Record<string, number> = { sad: 0.32, angry: 0.24, furious: 0.16, determined: 0.14, disgust: 0.42, shy: 0.18 };
const LID_SLANT: Record<string, number> = { sad: -4, angry: 5, furious: 6, determined: 3 };

const Face: React.FC<{
  brow?: string;
  expr: string;
  blink: number;
  look: number;
  glasses: number;
  yaw?: number;
  ink?: string;
  glint?: number;
  glintColor?: string;
  talk?: number;
  eyeR?: [number, number];
  browW?: number;
  /** iris colours, screen-left eye then screen-right eye */
  iris?: [string, string];
}> = ({ expr, brow, blink, look, glasses, yaw = 0, ink = C.ink, glint = 0, glintColor = '#8FF0FF', talk = 0, eyeR, browW = 5, iris }) => {
  const ex = look * 7;
  const ay = Math.min(1, Math.abs(yaw));
  const farHidden = ay > 0.72;
  const farSide = yaw > 0 ? -1 : 1; // facing screen-right hides the screen-left eye
  const eyeY = HEAD.y - 4;
  // heavy lids: half shut when smug or cool, more than half when tired (with dark rings under the eyes)
  const lid = expr === 'smug' || expr === 'cool' ? 0.45 : expr === 'tired' ? 0.58 : LIDS[expr] ?? 0;
  // the lid follows the brow: inner end low when angry, high when sad
  const slant = LID_SLANT[expr] ?? 0;
  const open = Math.max(0.08, 1 - Math.max(blink, lid));
  const eye = (cx: number) => {
    if (farHidden && Math.sign(cx) === farSide) return null;
    const inner = cx < 0 ? 1 : -1;
    if (expr === 'cry')
      return (
        <g>
          <path d={`M ${cx - 11} ${eyeY - 3} Q ${cx} ${eyeY + 8} ${cx + 11} ${eyeY - 3}`} stroke={ink} strokeWidth={6} fill="none" strokeLinecap="round" />
          <path d={`M ${cx - 5} ${eyeY + 9} L ${cx - 6} ${eyeY + 34} Q ${cx} ${eyeY + 44} ${cx + 6} ${eyeY + 34} L ${cx + 5} ${eyeY + 9} Z`} fill={TEAR} opacity={0.92} />
        </g>
      );
    if ((expr === 'scared' || expr === 'terrified') && blink < 0.95) {
      const big2 = expr === 'terrified' ? 1.12 : 1;
      return (
        <g>
          <ellipse cx={cx} cy={eyeY - 1} rx={11 * big2} ry={13 * big2} fill="#FFFFFF" stroke={ink} strokeWidth={4} />
          <circle cx={cx + ex * 0.6} cy={eyeY} r={expr === 'terrified' ? 3.2 : 4.4} fill={ink} />
        </g>
      );
    }
    if (expr === 'happy' || expr === 'laugh') return <path d={`M ${cx - 10} ${eyeY + 3} Q ${cx} ${eyeY - 9} ${cx + 10} ${eyeY + 3}`} stroke={ink} strokeWidth={6} fill="none" strokeLinecap="round" />;
    if (expr === 'oops') return <path d={`M ${cx - 9} ${eyeY - 6} L ${cx + 4} ${eyeY} L ${cx - 9} ${eyeY + 6}`} transform={cx > 0 ? `translate(${2 * cx},0) scale(-1,1)` : undefined} stroke={ink} strokeWidth={6} fill="none" strokeLinecap="round" strokeLinejoin="round" />;
    if (expr === 'dizzy') return <g stroke={ink} strokeWidth={5} strokeLinecap="round"><path d={`M ${cx - 7} ${eyeY - 7} L ${cx + 7} ${eyeY + 7} M ${cx + 7} ${eyeY - 7} L ${cx - 7} ${eyeY + 7}`} /></g>;
    // shut (a blink's middle frame, or asleep): the closed lid's curve, with the tired rings kept
    if (blink >= 0.95)
      return (
        <g>
          <path d={`M ${cx - 12} ${eyeY + 1} Q ${cx} ${eyeY + 8} ${cx + 12} ${eyeY + 1}`} stroke={ink} strokeWidth={5} fill="none" strokeLinecap="round" />
          {expr === 'tired' ? <path d={`M ${cx - 12} ${eyeY + 15} Q ${cx} ${eyeY + 22} ${cx + 12} ${eyeY + 15}`} stroke="#8C7AA6" strokeWidth={4.5} fill="none" strokeLinecap="round" opacity={0.85} /> : null}
        </g>
      );
    const big = expr === 'shock';
    const rx = big ? 11.5 : Math.max(8, (eyeR?.[0] ?? 7) + 1.5);
    const ry = (big ? 13.5 : Math.max(10.5, (eyeR?.[1] ?? 10) + 1)) * open;
    const cy = eyeY + (lid ? 2.5 : 0);
    const px = cx + ex * 0.85;
    const pr = Math.max(2.6, Math.min(rx, ry) * (big ? 0.54 : 0.62));
    return (
      <g>
        <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill="#FAF8F4" stroke={ink} strokeWidth={2.5} />
        <circle cx={px} cy={cy + 0.5} r={pr} fill={iris ? iris[cx < 0 ? 0 : 1] : ink} />
        {iris && open > 0.35 ? <circle cx={px} cy={cy + 0.5} r={pr * 0.52} fill={ink} /> : null}
        {open > 0.35 ? <circle cx={px + pr * 0.36} cy={cy - pr * 0.34} r={big ? 2.8 : 2.1} fill="#FFFFFF" /> : null}
        {lid ? <path d={expr === 'tired' ? `M ${cx - 13} ${eyeY - 1} Q ${cx} ${eyeY - 5} ${cx + 13} ${eyeY - 1}` : slant ? `M ${cx - 13 * inner} ${eyeY - 4 - slant} L ${cx + 13 * inner} ${eyeY - 3 + slant}` : `M ${cx - 12} ${eyeY - 4} L ${cx + 12} ${eyeY - 2}`} stroke={ink} strokeWidth={3.6} strokeLinecap="round" fill="none" /> : null}
        {expr === 'tired' ? <path d={`M ${cx - 12} ${eyeY + 14} Q ${cx} ${eyeY + 21} ${cx + 12} ${eyeY + 14}`} stroke="#8C7AA6" strokeWidth={4} fill="none" strokeLinecap="round" opacity={0.85} /> : null}
      </g>
    );
  };
  const brows: Record<string, string> = {
    neutral: '',
    happy: '',
    smug: `M -34 ${eyeY - 22} L -12 ${eyeY - 20} M 12 ${eyeY - 26} L 34 ${eyeY - 30}`,
    shock: `M -32 ${eyeY - 28} Q -21 ${eyeY - 36} -10 ${eyeY - 29} M 10 ${eyeY - 29} Q 21 ${eyeY - 36} 32 ${eyeY - 28}`,
    worried: `M -32 ${eyeY - 18} L -12 ${eyeY - 26} M 12 ${eyeY - 26} L 32 ${eyeY - 18}`,
    oops: `M -32 ${eyeY - 20} L -12 ${eyeY - 16} M 12 ${eyeY - 16} L 32 ${eyeY - 20}`,
    cool: '',
    dizzy: '',
    tired: `M -33 ${eyeY - 17} Q -22 ${eyeY - 21} -11 ${eyeY - 19} M 11 ${eyeY - 19} Q 22 ${eyeY - 21} 33 ${eyeY - 17}`,
    // inner ends up: sorrow, fear. Inner ends down: anger, resolve
    sad: `M -34 ${eyeY - 15} L -12 ${eyeY - 27} M 12 ${eyeY - 27} L 34 ${eyeY - 15}`,
    cry: `M -34 ${eyeY - 16} Q -22 ${eyeY - 30} -11 ${eyeY - 27} M 11 ${eyeY - 27} Q 22 ${eyeY - 30} 34 ${eyeY - 16}`,
    angry: `M -35 ${eyeY - 27} L -10 ${eyeY - 15} M 10 ${eyeY - 15} L 35 ${eyeY - 27}`,
    furious: `M -36 ${eyeY - 29} L -9 ${eyeY - 12} M 9 ${eyeY - 12} L 36 ${eyeY - 29}`,
    determined: `M -34 ${eyeY - 23} L -11 ${eyeY - 17} M 11 ${eyeY - 17} L 34 ${eyeY - 23}`,
    scared: `M -33 ${eyeY - 24} L -13 ${eyeY - 33} M 13 ${eyeY - 33} L 33 ${eyeY - 24}`,
    terrified: `M -34 ${eyeY - 26} L -13 ${eyeY - 38} M 13 ${eyeY - 38} L 34 ${eyeY - 26}`,
    disgust: `M -34 ${eyeY - 24} L -11 ${eyeY - 15} M 12 ${eyeY - 24} Q 22 ${eyeY - 29} 33 ${eyeY - 22}`,
    shy: `M -32 ${eyeY - 19} L -13 ${eyeY - 24} M 13 ${eyeY - 24} L 32 ${eyeY - 19}`,
    laugh: `M -33 ${eyeY - 22} Q -21 ${eyeY - 30} -10 ${eyeY - 23} M 10 ${eyeY - 23} Q 21 ${eyeY - 30} 33 ${eyeY - 22}`,
  };
  const mY = HEAD.y + 28;
  const mouthOpen = Math.max(0, Math.min(1, talk));
  const mouth: Record<string, React.ReactNode> = {
    neutral: <path d={`M -10 ${mY} Q 0 ${mY + 4} 10 ${mY}`} stroke={ink} strokeWidth={5} fill="none" strokeLinecap="round" />,
    happy: <path d={`M -18 ${mY - 4} Q 0 ${mY + 20} 18 ${mY - 4} Z`} fill={ink} />,
    smug: <path d={`M -12 ${mY + 2} Q 4 ${mY + 8} 16 ${mY - 6}`} stroke={ink} strokeWidth={5} fill="none" strokeLinecap="round" />,
    shock: <ellipse cx={0} cy={mY + 4} rx={10} ry={14} fill={ink} />,
    worried: <path d={`M -16 ${mY + 4} Q -8 ${mY - 4} 0 ${mY + 4} Q 8 ${mY + 12} 16 ${mY + 4}`} stroke={ink} strokeWidth={5} fill="none" strokeLinecap="round" />,
    oops: <g><rect x={-18} y={mY - 6} width={36} height={16} rx={6} fill={ink} /><path d={`M -14 ${mY + 2} L 14 ${mY + 2}`} stroke="#fff" strokeWidth={3} /></g>,
    cool: <path d={`M -12 ${mY + 2} Q 4 ${mY + 8} 16 ${mY - 6}`} stroke={ink} strokeWidth={5} fill="none" strokeLinecap="round" />,
    dizzy: <path d={`M -14 ${mY + 4} Q -7 ${mY - 4} 0 ${mY + 4} Q 7 ${mY + 12} 14 ${mY + 4}`} stroke={ink} strokeWidth={5} fill="none" strokeLinecap="round" />,
    tired: <path d={`M -11 ${mY + 4} Q 0 ${mY} 11 ${mY + 4}`} stroke={ink} strokeWidth={5} fill="none" strokeLinecap="round" />,
    sad: <path d={`M -15 ${mY + 9} Q 0 ${mY - 5} 15 ${mY + 9}`} stroke={ink} strokeWidth={5} fill="none" strokeLinecap="round" />,
    cry: <g><path d={`M -17 ${mY + 13} Q -14 ${mY - 8} 0 ${mY - 8} Q 14 ${mY - 8} 17 ${mY + 13} Q 0 ${mY + 6} -17 ${mY + 13} Z`} fill={ink} /><path d={`M -9 ${mY + 8} Q 0 ${mY + 2} 9 ${mY + 8}`} stroke="#E06A6A" strokeWidth={4} fill="none" strokeLinecap="round" /></g>,
    angry: <path d={`M -15 ${mY + 8} Q 0 ${mY - 3} 15 ${mY + 8}`} stroke={ink} strokeWidth={6} fill="none" strokeLinecap="round" />,
    furious: <g><path d={`M -19 ${mY - 5} L 19 ${mY - 5} L 15 ${mY + 13} L -15 ${mY + 13} Z`} fill={ink} strokeLinejoin="round" stroke={ink} strokeWidth={4} /><path d={`M -15 ${mY - 2} L 15 ${mY - 2} L 13 ${mY + 4} L -13 ${mY + 4} Z`} fill="#FFFFFF" /><path d={`M -5 ${mY - 2} L -5 ${mY + 4} M 5 ${mY - 2} L 5 ${mY + 4}`} stroke={ink} strokeWidth={2} /></g>,
    determined: <path d={`M -13 ${mY + 4} L 6 ${mY + 4} Q 12 ${mY + 4} 14 ${mY}`} stroke={ink} strokeWidth={5.5} fill="none" strokeLinecap="round" />,
    scared: <path d={`M -15 ${mY + 5} l 5 -6 l 5 6 l 5 -6 l 5 6 l 5 -6`} stroke={ink} strokeWidth={5} fill="none" strokeLinecap="round" strokeLinejoin="round" />,
    terrified: <g><path d={`M -13 ${mY - 6} Q 0 ${mY - 12} 13 ${mY - 6} L 15 ${mY + 16} Q 0 ${mY + 24} -15 ${mY + 16} Z`} fill={ink} /><path d={`M -8 ${mY + 13} Q 0 ${mY + 6} 8 ${mY + 13}`} stroke="#E06A6A" strokeWidth={4} fill="none" strokeLinecap="round" /></g>,
    disgust: <g><path d={`M -15 ${mY + 7} Q -8 ${mY - 4} -1 ${mY + 4} Q 6 ${mY + 11} 15 ${mY + 1}`} stroke={ink} strokeWidth={5} fill="none" strokeLinecap="round" /><path d={`M 1 ${mY + 7} q 2 11 8 9 q 5 -2 3 -11 Z`} fill="#E06A6A" stroke={ink} strokeWidth={3} strokeLinejoin="round" /></g>,
    shy: <path d={`M -9 ${mY + 3} Q -3 ${mY + 8} 2 ${mY + 3} Q 6 ${mY - 1} 10 ${mY + 4}`} stroke={ink} strokeWidth={5} fill="none" strokeLinecap="round" />,
    laugh: <g><path d={`M -23 ${mY - 8} Q 0 ${mY + 34} 23 ${mY - 8} Z`} fill={ink} /><path d={`M -17 ${mY - 5} L 17 ${mY - 5} Q 0 ${mY + 3} -17 ${mY - 5} Z`} fill="#FFFFFF" /><path d={`M -9 ${mY + 13} Q 0 ${mY + 5} 9 ${mY + 13} Q 0 ${mY + 21} -9 ${mY + 13} Z`} fill="#E06A6A" /></g>,
  };
  const talkingMouth =
    mouthOpen > 0.16 && expr !== 'oops' ? (
      <g>
        <ellipse cx={0} cy={mY + 2} rx={9 + mouthOpen * 6} ry={3 + mouthOpen * 10} fill={ink} />
        {mouthOpen > 0.42 ? <ellipse cx={0} cy={mY + 5 + mouthOpen * 3} rx={5 + mouthOpen * 3} ry={2.5 + mouthOpen * 2.5} fill="#E06A6A" /> : null}
      </g>
    ) : (
      mouth[expr] ?? mouth.neutral
    );
  return (
    <g transform={`translate(${yaw * 30} 0) scale(${1 - 0.28 * ay} 1)`}>
      {eye(-21)}
      {eye(21)}
      {brows[brow ?? expr] ? <path d={brows[brow ?? expr]} stroke={ink} strokeWidth={browW} fill="none" strokeLinecap="round" /> : null}
      {talkingMouth}
      {expr === 'shock' || expr === 'oops' || expr === 'scared' || expr === 'terrified' ? <path d={`M 52 ${HEAD.y - 30} q 6 10 0 16 q -6 -6 0 -16 Z`} fill="#8FD3FF" /> : null}
      {/* what a mouth and two eyes cannot say alone: red cheeks, a vein of anger, the cold lines of dread, a tear of laughter */}
      {expr === 'shy' ? <g fill="#F08A8A" opacity={0.6}><ellipse cx={-33} cy={eyeY + 20} rx={11} ry={6.5} /><ellipse cx={33} cy={eyeY + 20} rx={11} ry={6.5} /></g> : null}
      {expr === 'furious' ? <path d={`M 40 ${HEAD.y - 50} l 9 5 l -5 9 M 52 ${HEAD.y - 47} l -9 5 l 5 9`} stroke="#E5484D" strokeWidth={5} fill="none" strokeLinecap="round" strokeLinejoin="round" /> : null}
      {expr === 'terrified' ? <path d={`M -14 ${HEAD.y - 52} l 0 16 M -3 ${HEAD.y - 55} l 0 20 M 8 ${HEAD.y - 52} l 0 16`} stroke="#6E8FC9" strokeWidth={4} strokeLinecap="round" opacity={0.8} /> : null}
      {expr === 'laugh' ? <path d={`M 34 ${eyeY + 4} q 7 9 1 14 q -6 -4 -1 -14 Z`} fill={TEAR} /> : null}
      {/* a power lighting the eyes: a soft halo, a bright iris, a white catchlight (none while the lids are shut) */}
      {glint > 0.01 && blink < 0.95
        ? [-21, 21].map((cx) =>
            farHidden && Math.sign(cx) === farSide ? null : (
              <g key={`gl${cx}`} opacity={Math.min(1, glint)}>
                <circle cx={cx + ex} cy={eyeY} r={17} fill={glintColor} opacity={0.2} />
                <circle cx={cx + ex} cy={eyeY} r={12} fill={glintColor} opacity={0.28} />
                <ellipse cx={cx + ex} cy={eyeY + (lid ? 3 : 0)} rx={8} ry={Math.max(2, 11 * open)} fill={glintColor} />
                <circle cx={cx + ex + 2.5} cy={eyeY - 3} r={2.6} fill="#FFFFFF" />
              </g>
            ),
          )
        : null}
      {glasses > 0.01 ? (
        <g opacity={glasses} transform={`translate(0 ${(1 - glasses) * -60})`}>
          {/* classic shades: a full bar across, two big lenses, one bright glint so it reads at feed size */}
          <path d={`M -58 ${eyeY - 12} L 58 ${eyeY - 12}`} stroke={ink} strokeWidth={6} strokeLinecap="round" />
          <path d={`M -50 ${eyeY - 14} L -6 ${eyeY - 14} L -10 ${eyeY + 8} Q -28 ${eyeY + 18} -46 ${eyeY + 8} Z`} fill="#0D0F1C" stroke={ink} strokeWidth={3} />
          <path d={`M 6 ${eyeY - 14} L 50 ${eyeY - 14} L 46 ${eyeY + 8} Q 28 ${eyeY + 18} 10 ${eyeY + 8} Z`} fill="#0D0F1C" stroke={ink} strokeWidth={3} />
          <path d={`M -40 ${eyeY + 2} L -26 ${eyeY - 10} M 16 ${eyeY + 2} L 30 ${eyeY - 10}`} stroke="#ffffff" strokeWidth={4} strokeLinecap="round" opacity={0.85} />
        </g>
      ) : null}
    </g>
  );
};


/** The front head: the rig's own drawing, hair and gear included. */
const FrontHead: React.FC<{ pose: PersonPose; L: Look; headGear?: React.ReactNode; headShape?: HeadShape }> = ({ pose, L, headGear, headShape }) => {
  const f = forward(pose);
  const shape = headShape ?? (L as Partial<Character>).cast?.headShape ?? 'round';
  const noTuft =
    L.extra === 'bunches' ||
    L.extra === 'bob' ||
    L.extra === 'suit' ||
    L.extra === 'bald' ||
    L.extra === 'cap' ||
    L.extra === 'beanie' ||
    L.extra === 'spiky' ||
    L.extra === 'afro' ||
    L.extra === 'helmet';
  const head = (
    <g transform={`rotate(${pose.tilt}) rotate(${pose.headTilt} 0 ${HEAD.y + 40})`}>
      {L.extra === 'ponytail' ? (
        <g transform={`rotate(${pose.sway * 0.6} ${-f * 52} ${HEAD.y - 18})`}>
          <path
            d={`M ${-f * 48} ${HEAD.y - 24} Q ${-f * 92} ${HEAD.y - 42} ${-f * 88} ${HEAD.y + 14} Q ${-f * 64} ${HEAD.y + 8} ${-f * 48} ${HEAD.y - 10} Z`}
            fill={L.hair}
            stroke={L.line}
            strokeWidth={4}
          />
          <circle cx={-f * 52} cy={HEAD.y - 18} r={8} fill={L.accent} />
        </g>
      ) : null}
      {L.extra === 'afro' ? (
        <circle cx={HEAD.x - pose.yaw * 8} cy={HEAD.y - 14} r={HEAD.r + 22} fill={L.hair} stroke={L.line} strokeWidth={4} />
      ) : null}
      {shape === 'square' ? (
        <path d={SQUARE_FRONT_SKULL} fill={L.skin} stroke={L.line} strokeWidth={4} strokeLinejoin="round" />
      ) : (
        <circle cx={HEAD.x} cy={HEAD.y} r={HEAD.r} fill={L.skin} stroke={L.line} strokeWidth={4} />
      )}
      <path d={`M ${HEAD.x + 14} ${HEAD.y + 58} A ${HEAD.r} ${HEAD.r} 0 0 0 ${HEAD.x + 60} ${HEAD.y + 14} A 70 70 0 0 1 ${HEAD.x + 14} ${HEAD.y + 58} Z`} fill={L.skinShade} />
      <path d={shape === 'square' ? CEL_HEAD_SQUARE : CEL_HEAD_FRONT} fill="rgba(26, 14, 38, 0.14)" />
      {/* subtle sunlit rim highlight along the lit left cheek/forehead and soft warm editorial cheek blush */}
      <path d={`M -55 ${HEAD.y + 10} A 57 57 0 0 1 -10 ${HEAD.y - 56}`} stroke="#FFF6E2" strokeWidth={4.5} strokeLinecap="round" fill="none" opacity={0.34} />
      <g transform={`translate(${pose.yaw * 26} 0) scale(${1 - 0.28 * Math.min(1, Math.abs(pose.yaw))} 1)`} fill="#E87B74" opacity={0.2}>
        <ellipse cx={-30} cy={HEAD.y + 16} rx={11.5} ry={6} />
        <ellipse cx={30} cy={HEAD.y + 16} rx={11.5} ry={6} />
      </g>
      {noTuft ? null : (
        <path transform={`translate(${-pose.yaw * 16} 0)`} d={`M -6 ${HEAD.y - 60} q 10 -26 30 -18 q -16 2 -14 16 q -8 -10 -16 2 Z`} fill={L.hair} />
      )}
      {L.extra === 'spiky' ? (
        <path
          transform={`translate(${-pose.yaw * 12} 0)`}
          d={`M -56 ${HEAD.y - 26} L -66 ${HEAD.y - 58} L -36 ${HEAD.y - 52} L -32 ${HEAD.y - 84} L -4 ${HEAD.y - 58} L 16 ${HEAD.y - 88} L 28 ${HEAD.y - 54} L 58 ${HEAD.y - 72} L 54 ${HEAD.y - 28} Q 0 ${HEAD.y - 48} -56 ${HEAD.y - 26} Z`}
          fill={L.hair}
          stroke={L.line}
          strokeWidth={3.5}
          strokeLinejoin="round"
        />
      ) : null}
      {L.extra === 'bunches' ? (
        // a fringe cap and two bunches tied with coral bands; the bunches swing a little with sway
        <g>
          {[-1, 1].map((sd) => (
            <g key={sd} transform={`rotate(${pose.sway * 0.5} ${sd * 58} ${HEAD.y - 30})`}>
              <circle cx={sd * 72 - pose.yaw * 10} cy={HEAD.y - 24} r={24} fill={L.hair} stroke={L.line} strokeWidth={4} />
              <circle cx={sd * 55 - pose.yaw * 10} cy={HEAD.y - 30} r={8} fill={L.accent} />
            </g>
          ))}
          <path transform={`translate(${-pose.yaw * 14} 0)`} d={`M -60 ${HEAD.y - 22} Q -62 ${HEAD.y - 66} 0 ${HEAD.y - 66} Q 62 ${HEAD.y - 66} 60 ${HEAD.y - 22} Q 40 ${HEAD.y - 46} 14 ${HEAD.y - 40} Q 0 ${HEAD.y - 50} -14 ${HEAD.y - 40} Q -40 ${HEAD.y - 46} -60 ${HEAD.y - 22} Z`} fill={L.hair} />
        </g>
      ) : null}
      {L.extra === 'bob' ? (
        // a chin-length bob framing the face, a side parting
        <path
          transform={`translate(${-pose.yaw * 12} 0)`}
          d={`M -74 ${HEAD.y + 34} Q -84 ${HEAD.y - 70} 0 ${HEAD.y - 72} Q 84 ${HEAD.y - 70} 74 ${HEAD.y + 34} L 56 ${HEAD.y + 34} Q 60 ${HEAD.y - 20} 40 ${HEAD.y - 40} Q 10 ${HEAD.y - 34} -16 ${HEAD.y - 48} Q -52 ${HEAD.y - 30} -56 ${HEAD.y + 34} Z`}
          fill={L.hair}
          stroke={L.line}
          strokeWidth={4}
          strokeLinejoin="round"
        />
      ) : null}
      {L.extra === 'suit' ? (
        // short combed-back hair with a hard side parting
        <path transform={`translate(${-pose.yaw * 14} 0)`} d={`M -60 ${HEAD.y - 18} Q -64 ${HEAD.y - 70} 4 ${HEAD.y - 68} Q 64 ${HEAD.y - 64} 60 ${HEAD.y - 18} Q 52 ${HEAD.y - 44} 18 ${HEAD.y - 46} L 12 ${HEAD.y - 54} L 6 ${HEAD.y - 46} Q -44 ${HEAD.y - 46} -60 ${HEAD.y - 18} Z`} fill={L.hair} />
      ) : null}
      {L.extra === 'cap' ? (
        <g transform={`translate(${-pose.yaw * 8} 0)`}>
          <path d={`M -62 ${HEAD.y - 22} A 62 56 0 0 1 62 ${HEAD.y - 22} Z`} fill={L.accent} stroke={L.line} strokeWidth={4} />
          <path d={`M ${f > 0 ? -10 : -82} ${HEAD.y - 22} L ${f > 0 ? 82 : 10} ${HEAD.y - 22} Q ${f * 92} ${HEAD.y - 12} ${f * 50} ${HEAD.y - 10} L ${f > 0 ? -10 : -50} ${HEAD.y - 14} Z`} fill={L.jacket} stroke={L.line} strokeWidth={4} />
        </g>
      ) : null}
      {L.extra === 'beanie' ? (
        <g transform={`translate(${-pose.yaw * 8} 0)`}>
          <path d={`M -62 ${HEAD.y - 20} Q -64 ${HEAD.y - 76} 0 ${HEAD.y - 76} Q 64 ${HEAD.y - 76} 62 ${HEAD.y - 20} Z`} fill={L.accent} stroke={L.line} strokeWidth={4} />
          <rect x={-65} y={HEAD.y - 32} width={130} height={18} rx={7} fill={L.jacket} stroke={L.line} strokeWidth={4} />
          <circle cx={0} cy={HEAD.y - 82} r={12} fill={L.accent} stroke={L.line} strokeWidth={3.5} />
        </g>
      ) : null}
      {L.extra === 'helmet' ? (
        <g>
          <path d={`M -68 ${HEAD.y + 8} A 68 68 0 1 1 68 ${HEAD.y + 8} L 54 ${HEAD.y + 28} L -54 ${HEAD.y + 28} Z`} fill={L.accent} stroke={L.line} strokeWidth={4} />
          <rect x={-52} y={HEAD.y - 24} width={104} height={36} rx={12} fill="#1A2639" opacity={0.75} stroke={L.line} strokeWidth={3.5} />
        </g>
      ) : null}
      <Face
        brow={pose.brow}
        expr={pose.expr}
        blink={pose.blink}
        look={pose.look}
        glasses={L.accessory === 'glasses' ? Math.max(1, pose.glasses) : pose.glasses}
        yaw={pose.yaw}
        ink={L.face}
        glint={pose.glint}
        glintColor={pose.glintColor}
        talk={pose.talk}
        eyeR={(L as Partial<Character>).cast?.eyeR}
        browW={(L as Partial<Character>).cast?.browW}
        iris={(L as Partial<Character>).cast?.iris}
      />
      {L.accessory === 'beard' ? (
        <path
          transform={`translate(${pose.yaw * 22} 0)`}
          d={`M -44 ${HEAD.y + 14} Q -42 ${HEAD.y + 62} 0 ${HEAD.y + 64} Q 42 ${HEAD.y + 62} 44 ${HEAD.y + 14} Q 22 ${HEAD.y + 30} 0 ${HEAD.y + 28} Q -22 ${HEAD.y + 30} -44 ${HEAD.y + 14} Z`}
          fill={L.hair}
          opacity={0.9}
        />
      ) : null}
      {L.accessory === 'mustache' ? (
        <path
          transform={`translate(${pose.yaw * 26} 0)`}
          d={`M -22 ${HEAD.y + 22} Q -10 ${HEAD.y + 12} 0 ${HEAD.y + 19} Q 10 ${HEAD.y + 12} 22 ${HEAD.y + 22} Q 10 ${HEAD.y + 26} 0 ${HEAD.y + 22} Q -10 ${HEAD.y + 26} -22 ${HEAD.y + 22} Z`}
          fill={L.hair}
        />
      ) : null}
      {L.extra === 'curls'
        ? [-150, -125, -100, -78, -55, -30].map((deg0, k) => {
            // at three-quarter the face slides towards the side it turns to, and the lowest curl of that side sat on
            // the eye (custom-1794854548, most shots). That curl climbs towards the crown as the head turns.
            const side = deg0 === -30 ? 1 : deg0 === -150 ? -1 : 0;
            const deg = side && side * pose.yaw > 0 ? deg0 - side * Math.min(1, Math.abs(pose.yaw)) * 34 : deg0;
            const a = (deg * Math.PI) / 180;
            return <circle key={k} cx={Math.cos(a) * 54} cy={HEAD.y + Math.sin(a) * 54} r={24} fill={L.hair} />;
          })
        : null}
      {L.accessory === 'headset' || L.accessory === 'headphones' ? (
        <g>
          <path d={`M -62 ${HEAD.y - 4} A 64 64 0 0 1 62 ${HEAD.y - 4}`} stroke={L.accent} strokeWidth={9} fill="none" strokeLinecap="round" />
          <rect x={-74} y={HEAD.y - 20} width={20} height={38} rx={9} fill={L.accent} stroke={L.line} strokeWidth={4} />
          <rect x={54} y={HEAD.y - 20} width={20} height={38} rx={9} fill={L.accent} stroke={L.line} strokeWidth={4} />
          {L.accessory === 'headset' ? (
            <g>
              <path d={`M -62 ${HEAD.y + 12} Q -42 ${HEAD.y + 36} -12 ${HEAD.y + 34}`} stroke={L.line} strokeWidth={5} fill="none" strokeLinecap="round" />
              <circle cx={-10} cy={HEAD.y + 34} r={6} fill={L.accent} stroke={L.line} strokeWidth={3} />
            </g>
          ) : null}
        </g>
      ) : null}
      {headGear}
    </g>
  );
  return head;
};

/** Build a smooth tapered capsule polygon from point `a` (radius `ra`) to point `b` (radius `rb`). */
const taperedSeg = (a: P, b: P, ra: number, rb: number): string => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 0.5) return `M ${a.x - ra} ${a.y} A ${ra} ${ra} 0 1 0 ${a.x + ra} ${a.y} A ${ra} ${ra} 0 1 0 ${a.x - ra} ${a.y} Z`;
  const nx = -dy / len;
  const ny = dx / len;
  const ax1 = a.x + nx * ra, ay1 = a.y + ny * ra;
  const bx1 = b.x + nx * rb, by1 = b.y + ny * rb;
  const bx2 = b.x - nx * rb, by2 = b.y - ny * rb;
  const ax2 = a.x - nx * ra, ay2 = a.y - ny * ra;
  return `M ${ax1.toFixed(1)} ${ay1.toFixed(1)} L ${bx1.toFixed(1)} ${by1.toFixed(1)} A ${rb.toFixed(1)} ${rb.toFixed(1)} 0 0 1 ${bx2.toFixed(1)} ${by2.toFixed(1)} L ${ax2.toFixed(1)} ${ay2.toFixed(1)} A ${ra.toFixed(1)} ${ra.toFixed(1)} 0 0 1 ${ax1.toFixed(1)} ${ay1.toFixed(1)} Z`;
};

/** The jacket from the side: a rounded chest, the belly from the body, the collar and tie on the front edge. */
const SideTorso: React.FC<{ L: Look; belly: number }> = ({ L, belly }) => (
  <g>
    <path d={`M -24 -114 Q 4 -124 27 -112 C ${36 + belly * 0.5} -94 ${36 + belly * 0.6} -58 ${28 + belly} -18 Q ${28 + belly} 0 22 4 Q -2 12 -26 2 C -33 -34 -33 -74 -24 -114 Z`} fill={L.jacket} stroke={L.line} strokeWidth={3.6} strokeLinejoin="round" />
    <path d="M -26 -112 C -32 -70 -31 -32 -26 2 Q -18 8 -8 9 Q -14 -50 -10 -117 Z" fill={L.jacketShade} opacity={0.55} />
    <path d={CEL_TORSO_SIDE} fill="rgba(18, 12, 34, 0.11)" />
    <path d="M 22 -106 Q 30 -60 25 -16" stroke="#FFF6E0" strokeWidth={4} strokeLinecap="round" fill="none" opacity={0.26} />
    <path d="M 6 -117 Q 18 -110 26 -112" stroke={L.accent} strokeWidth={6} fill="none" strokeLinecap="round" />
    {L.extra === 'suit' || L.accessory === 'tie' ? <path d="M 20 -112 L 30 -108 L 33 -66 L 26 -56 L 20 -66 Z" fill={L.accent} stroke={L.line} strokeWidth={3} strokeLinejoin="round" /> : null}
  </g>
);

/** The jacket from behind: no collar, zip or tie. */
const BackTorso: React.FC<{ L: Look }> = ({ L }) => (
  <g>
    <path d="M -38 -115 C -48 -112 -51 -94 -46 -58 C -44 -30 -42 -10 -39 2 Q 0 13 39 2 C 42 -10 44 -30 46 -58 C 51 -94 48 -112 38 -115 Q 0 -124 -38 -115 Z" fill={L.jacket} stroke={L.line} strokeWidth={3.6} strokeLinejoin="round" />
    <path d="M 10 -116 Q 30 -114 44 -111 L 39 2 Q 26 8 12 9 Z" fill={L.jacketShade} opacity={0.55} />
    <path d={CEL_TORSO_FRONT} fill="rgba(18, 12, 34, 0.11)" />
    <path d="M -41 -104 L -36 -4" stroke="#FFF6E0" strokeWidth={4} strokeLinecap="round" fill="none" opacity={0.24} />
    <path d="M 0 -108 L 0 4" stroke={L.jacketShade} strokeWidth={3} opacity={0.7} />
  </g>
);

export type PersonProps = {
  pose: PersonPose;
  body?: Body | BodyId;
  headShape?: HeadShape;
  build?: BodyBuild;
  /** frame number (or shot clock `t`) to drive natural staggered auto-blinking */
  f?: number;
  t?: number;
  /** when set, drapes a folded bed blanket of this colour over the lower torso and legs */
  blanket?: string;
  look?: Look;
  shadow?: number;
  rimId?: string;
  headGear?: React.ReactNode;
  torsoGear?: React.ReactNode;
  handLProp?: React.ReactNode;
  handRProp?: React.ReactNode;
  children?: React.ReactNode;
};

/** Same pose and slots as <Hero>, plus `body`, `headShape`, `build`, `f`/`t` auto-blink, and `blanket`. */
export const Person: React.FC<PersonProps> = ({ pose, body, headShape, build, f, t, blanket, look = LOOKS.pipHood as Look, shadow = 1, rimId = '', headGear, torsoGear, handLProp, handRProp, children }) => {
  const c = (look as Partial<Character>).cast;
  const rawB = bodyOf(body ?? c?.body);
  const buildKind: BodyBuild = build ?? c?.build ?? 'medium';
  const bk = BUILD_SCALE[buildKind] ?? 1;
  const b: Body =
    bk === 1
      ? rawB
      : {
          ...rawB,
          chest: rawB.chest * bk,
          shoulder: { x: rawB.shoulder.x * bk, y: rawB.shoulder.y },
          hip: rawB.hip * (1 + (bk - 1) * 0.5),
        };
  const j = jointsOf(pose, b);
  const L = look;
  const view = viewOf(pose.yaw);
  const legLen = b.thigh + b.shin;
  const headShapeKind: HeadShape = headShape ?? c?.headShape ?? 'round';
  const autoBlink = autoBlinkOf(f ?? t, pose.expr, `${L.hair}|${L.jacket}|${L.skin}|${c?.hairStyle ?? L.extra ?? ''}`);
  const headPose = autoBlink > pose.blink ? { ...pose, blink: autoBlink } : pose;
  // Volumetric tapered cartoon limbs: cohesive arm/leg ratio, wider at shoulder/thigh, tapering smoothly to wrist/ankle,
  // drawn with an outline pass then fill pass (zero internal joint seams), crisp hem stitch, and 2.5D rear-limb darkening.
  const torsoMainColor = c ? (c.over && c.over.id !== 'apron' ? c.over.color : c.top.color) : L.jacket;
  const limb = (o: { root: P; mid: P; end: P }, w: number, sleeve = false, paint?: { limb: string; cap?: string; capTo?: number; stripe?: string }, far = false) => {
    const limbC = paint?.limb ?? L.limb;
    const capC = paint ? paint.cap : sleeve && L.limb !== L.jacket ? L.jacket : undefined;
    const isLeg = !sleeve;
    const r0 = w * (isLeg ? 1.28 : 1.18);
    const r1 = w * (isLeg ? 1.02 : 0.96);
    const r2 = w * (isLeg ? 0.84 : 0.78);
    const pad = 3.3;
    const upOut = taperedSeg(o.root, o.mid, r0 + pad, r1 + pad);
    const loOut = taperedSeg(o.mid, o.end, r1 + pad, r2 + pad);
    const upIn = taperedSeg(o.root, o.mid, r0, r1);
    const loIn = taperedSeg(o.mid, o.end, r1, r2);
    const slEnd = { x: lerp(o.root.x, o.mid.x, paint?.capTo ?? 0.52), y: lerp(o.root.y, o.mid.y, paint?.capTo ?? 0.52) };
    const slR1 = lerp(r0, r1, paint?.capTo ?? 0.52) + 1.2;
    const clothed = limbC !== L.skin && !capC;
    // crisp perpendicular stitch line near wrist/ankle hem
    const ldx = o.end.x - o.mid.x;
    const ldy = o.end.y - o.mid.y;
    const llen = Math.hypot(ldx, ldy) || 1;
    const lnx = -ldy / llen;
    const lny = ldx / llen;
    const hemC = { x: lerp(o.mid.x, o.end.x, 0.87), y: lerp(o.mid.y, o.end.y, 0.87) };
    const sameAsTorso = sleeve && !far && limbC === torsoMainColor;
    // subtle shoulder-blend circle shifted slightly toward torso center so sleeve merges smoothly into jacket
    const shBlendX = o.root.x - Math.sign(o.root.x || 1) * 3.5;
    return (
      <g filter={far ? 'brightness(0.86)' : undefined}>
        {/* continuous outer ink silhouette */}
        <path d={upOut} fill={L.line} />
        <path d={loOut} fill={L.line} />
        <circle cx={o.mid.x} cy={o.mid.y} r={r1 + pad} fill={L.line} />
        {/* inner tapered fill */}
        <path d={upIn} fill={limbC} />
        <path d={loIn} fill={limbC} />
        <circle cx={o.mid.x} cy={o.mid.y} r={r1} fill={limbC} />
        {sameAsTorso ? <circle cx={shBlendX} cy={o.root.y + 2} r={r0 + 2.2} fill={limbC} /> : null}
        {paint?.stripe ? (
          <path d={`M ${o.root.x} ${o.root.y} L ${o.mid.x} ${o.mid.y} L ${o.end.x} ${o.end.y}`} stroke={paint.stripe} strokeWidth={Math.max(3, w * 0.24)} fill="none" strokeLinecap="round" strokeLinejoin="round" />
        ) : null}
        {/* clean hem stitch near wrist/ankle */}
        {clothed ? (
          <path
            d={`M ${(hemC.x - lnx * (r2 - 1)).toFixed(1)} ${(hemC.y - lny * (r2 - 1)).toFixed(1)} L ${(hemC.x + lnx * (r2 - 1)).toFixed(1)} ${(hemC.y + lny * (r2 - 1)).toFixed(1)}`}
            stroke={L.line}
            strokeWidth={1.8}
            strokeLinecap="round"
            opacity={0.38}
          />
        ) : null}
        {capC ? (
          <>
            <path d={taperedSeg(o.root, slEnd, r0 + 1.2 + pad, slR1 + pad)} fill={L.line} />
            <path d={taperedSeg(o.root, slEnd, r0 + 1.2, slR1)} fill={capC} />
          </>
        ) : null}
      </g>
    );
  };
  // A foot follows its shin: toes up when the leg lies out in front (sitting on the ground), the foot laid back behind
  // a folded knee (kneeling), a little heel-and-toe in a walk. It used to be one flat shape whatever the leg did, and
  // seen from the front both feet slid to the same side. Facing the viewer, the feet open outward a little instead.
  const shoe = (o: { root: P; mid: P; end: P }, side: 1 | -1 = 1) => {
    const f = forward(pose);
    const turned = Math.min(1, Math.abs(pose.yaw) / 0.45);
    const shin = (Math.atan2(o.end.x - o.mid.x, o.end.y - o.mid.y) * 180) / Math.PI;
    const back = Math.max(0, Math.min(1, (-f * shin) / 90));
    const turn = (-shin + f * 90 * back) * turned + side * 9 * (1 - turned);
    const dir = turned > 0.2 ? f : side;
    const w = 23 - 3 * (1 - turned);
    const xBack = -dir * (w * 0.62);
    const xFront = dir * (w * 1.15);
    const xMid = dir * (w * 0.25);
    return (
      <g transform={`translate(${o.end.x} ${o.end.y}) rotate(${turn})`}>
        {c?.feet.id === 'boots' ? <rect x={-13} y={-26} width={26} height={30} rx={7} fill={L.shoe} stroke={L.line} strokeWidth={3.5} /> : null}
        {/* sculpted modern sneaker/loafer silhouette with flat rubber midsole */}
        <path
          d={`M ${xBack} -4 Q ${xBack - dir * 4} 11 ${xBack + dir * 2} 13 L ${xFront - dir * 3} 13 Q ${xFront + dir * 4} 12 ${xFront} 4 Q ${xFront - dir * 6} -6 ${xMid} -7 Q ${xBack + dir * 4} -8 ${xBack} -4 Z`}
          fill={L.shoe}
          stroke={L.line}
          strokeWidth={3.5}
          strokeLinejoin="round"
        />
        <path d={`M ${xBack + dir * 2} 10.5 L ${xFront - dir * 2} 10.5`} stroke="#FAF8F4" strokeWidth={3.4} strokeLinecap="round" opacity={0.9} />
        <path d={`M ${xMid} -3 Q ${xFront - dir * 6} -1 ${xFront - dir * 4} 3`} stroke="#FFFFFF" strokeWidth={2.5} fill="none" strokeLinecap="round" opacity={0.24} />
      </g>
    );
  };
  // a mitten along the forearm: thumb points forward when hanging down and up when raised forward in profile/3-4
  const hand = (o: { mid: P; end: P }, side: 1 | -1, kind: HandKind, prop?: React.ReactNode) => {
    const ang = (Math.atan2(o.end.x - o.mid.x, o.end.y - o.mid.y) * 180) / Math.PI;
    const tSide: 1 | -1 = foldYaw(pose.yaw) >= 0.22 ? forward(pose) : side;
    return (
      <g transform={`translate(${o.end.x} ${o.end.y}) rotate(${-ang}) scale(0.9)`}>
        {kind === 'fist' || kind === 'thumb' ? (
          <g>
            {/* a closed fist; 'thumb' lifts the thumb out of it, away from the forearm's axis */}
            {kind === 'thumb' ? <rect x={tSide * -15} y={-12} width={9} height={22} rx={4.5} fill={L.hand} stroke={L.line} strokeWidth={3.5} transform={`rotate(${tSide * 18} ${tSide * -10} 6)`} /> : null}
            <rect x={-12} y={-3} width={24} height={24} rx={9} fill={L.hand} stroke={L.line} strokeWidth={3.8} />
            <path d="M -6 13 L -6 19 M 0 14 L 0 20 M 6 13 L 6 19" stroke={L.line} strokeWidth={2} opacity={0.5} strokeLinecap="round" />
          </g>
        ) : kind === 'palm' ? (
          <g>
            {/* an open palm shown flat: four fingers and the thumb apart */}
            {[-9, -3, 3, 9].map((x) => <rect key={x} x={x - 2.8} y={14} width={5.6} height={15 - Math.abs(x) * 0.35} rx={2.8} fill={L.hand} stroke={L.line} strokeWidth={3} />)}
            <ellipse cx={tSide * 13} cy={7} rx={4.5} ry={9} transform={`rotate(${tSide * -40} ${tSide * 13} 7)`} fill={L.hand} stroke={L.line} strokeWidth={3.4} />
            <rect x={-12} y={-3} width={24} height={22} rx={8} fill={L.hand} stroke={L.line} strokeWidth={3.8} />
          </g>
        ) : kind === 'point' ? (
          <g>
            <rect x={-4} y={10} width={8} height={24} rx={4} fill={L.hand} stroke={L.line} strokeWidth={3.4} />
            <path d="M -11 -2 Q -14 14 -6 18 L 7 18 Q 14 14 11 -2 Z" fill={L.hand} stroke={L.line} strokeWidth={3.8} strokeLinejoin="round" />
            <ellipse cx={tSide * 10} cy={6} rx={4.5} ry={7} fill={L.hand} stroke={L.line} strokeWidth={3.4} />
          </g>
        ) : (
          <g>
            <ellipse cx={tSide * 10} cy={3} rx={5.5} ry={9} transform={`rotate(${tSide * -28} ${tSide * 10} 3)`} fill={L.hand} stroke={L.line} strokeWidth={3.8} />
            <ellipse cx={0} cy={10} rx={11} ry={15} fill={L.hand} stroke={L.line} strokeWidth={3.8} />
            <path d="M -4 17 L -4 23 M 3 18 L 3 24" stroke={L.line} strokeWidth={2} opacity={0.45} strokeLinecap="round" />
          </g>
        )}
        {prop}
      </g>
    );
  };
  const kw = turnWidth(pose.yaw);
  const sized = `scale(${b.chest} ${b.torso})`;
  const facingFlip = forward(pose) < 0 ? ' scale(-1 1)' : '';
  const torsoFront = (
    <g transform={`rotate(${pose.tilt}) translate(${shoulderShift(pose.yaw)} 0) scale(${kw} 1) ${sized}`}>
      <path d="M -38 -115 C -48 -112 -51 -94 -46 -58 C -44 -30 -42 -10 -39 2 Q 0 13 39 2 C 42 -10 44 -30 46 -58 C 51 -94 48 -112 38 -115 Q 0 -124 -38 -115 Z" fill={L.jacket} stroke={L.line} strokeWidth={3.6} strokeLinejoin="round" />
      <path d="M 10 -116 Q 30 -114 44 -111 L 39 2 Q 26 8 12 9 Z" fill={L.jacketShade} opacity={0.55} />
      <path d={CEL_TORSO_FRONT} fill="rgba(18, 12, 34, 0.11)" />
      <path d="M -41 -104 L -36 -4" stroke="#FFF6E0" strokeWidth={4} strokeLinecap="round" fill="none" opacity={0.24} />
      <path d="M 0 -112 L 0 4" stroke={L.jacketShade} strokeWidth={3.5} />
      {L.extra === 'suit' || L.accessory === 'tie' ? (
        // a white shirt in the V of the jacket and a tie in the accent colour
        <g>
          <path d="M -24 -116 L 0 -54 L 24 -116 Z" fill="#EDE8DE" />
          <path d="M -7 -112 L 7 -112 L 9 -100 L 5 -64 L 0 -56 L -5 -64 L -9 -100 Z" fill={L.accent} />
          <path d="M -26 -116 L 0 -54 M 26 -116 L 0 -54" stroke={L.line} strokeWidth={4} />
        </g>
      ) : (
        <path d="M -22 -118 Q 0 -100 22 -118" stroke={L.accent} strokeWidth={6} fill="none" strokeLinecap="round" />
      )}
      {L.accessory === 'scarf' ? (
        <g>
          <path d="M -40 -114 Q 0 -98 40 -114 L 38 -96 Q 0 -82 -38 -96 Z" fill={L.accent} stroke={L.line} strokeWidth={3.5} />
          <path d="M 12 -100 L 22 -52 L 6 -50 L 2 -98 Z" fill={L.accent} stroke={L.line} strokeWidth={3.5} />
        </g>
      ) : null}
      {L.accessory === 'badge' ? (
        <g transform="translate(20 -82)">
          <rect x={-10} y={-12} width={20} height={24} rx={3} fill="#F4F6F8" stroke={L.line} strokeWidth={3} />
          <rect x={-7} y={-8} width={14} height={6} fill={L.accent} />
        </g>
      ) : null}
      {torsoGear}
    </g>
  );
  const castView = view === 'profile' ? 'profile' : view === 'back' ? 'back' : 'front';
  const armPaint = !c ? undefined : c.over && c.over.id !== 'apron' ? { limb: c.over.color } : c.top.id === 'tshirt' ? { limb: L.skin, cap: c.top.color } : { limb: c.top.color };
  const legPaint = !c ? undefined : c.legs.id === 'shorts' ? { limb: L.skin, cap: c.legs.color, capTo: 0.78 } : c.legs.id === 'skirt' || c.legs.id === 'dress' ? { limb: L.skin } : c.legs.accent ? { limb: c.legs.color, stripe: c.legs.accent } : { limb: c.legs.color };
  const torso = c ? (
    <g transform={view === 'profile' ? `rotate(${pose.tilt}) ${sized}${facingFlip}` : view === 'back' ? `rotate(${pose.tilt}) ${sized}` : `rotate(${pose.tilt}) translate(${shoulderShift(pose.yaw)} 0) scale(${kw} 1) ${sized}`}>
      <OutfitTorso view={castView} c={c} line={L.line} accent={L.accent} skin={L.skin} torsoGear={torsoGear} />
      <path d={view === 'profile' ? CEL_TORSO_SIDE : CEL_TORSO_FRONT} fill="rgba(18, 12, 34, 0.11)" />
    </g>
  ) :
    view === 'profile' ? (
      <g transform={`rotate(${pose.tilt}) ${sized}${facingFlip}`}>
        <SideTorso L={L} belly={b.belly} />
        {torsoGear}
      </g>
    ) : view === 'back' ? (
      <g transform={`rotate(${pose.tilt}) ${sized}`}>
        <BackTorso L={L} />
      </g>
    ) : (
      torsoFront
    );
  // hair and face parts turn with the head: mirrored in a left profile, slid a little at three-quarter
  const hairView: 'front' | 'profile' | 'back' = view === 'profile' ? 'profile' : view === 'back' ? 'back' : 'front';
  const headT = `rotate(${pose.tilt}) rotate(${pose.headTilt} 0 ${HEAD.y + 40})${view === 'profile' && pose.yaw < 0 ? ' scale(-1 1)' : ''}${view === 'three-quarter' ? ` translate(${-pose.yaw * 12} 0)` : ''}`;
  // the head and what hangs round it sit on a visible anatomical neck above the shoulders (modern editorial 2.5D ratio)
  const headY = HEAD.y + (b.shoulder.y + 108) - 8;
  const headShift = `translate(0 ${headY - HEAD.y})`;
  const headScale = b.head * 0.93;
  const headSize = ` translate(0 ${HEAD.y}) scale(${headScale}) translate(0 ${-HEAD.y})`;
  const headShapeT =
    headShapeKind === 'oval'
      ? ` translate(0 ${HEAD.y}) scale(0.95 1.05) translate(0 ${-HEAD.y})`
      : headShapeKind === 'narrow'
        ? ` translate(0 ${HEAD.y}) scale(0.91 1.03) translate(0 ${-HEAD.y})`
        : '';
  // The far arm of a turned body hangs behind the torso: its hand used to stick out under the jacket, a pale blob between
  // the legs (seen on every three-quarter adult, 2026-11-12). Behind the body and empty, it is not drawn.
  const farHandHidden = (o: { end: P }, prop?: React.ReactNode): boolean => !prop && Math.abs(pose.yaw) > 0.2 && Math.abs(o.end.x) < b.shoulder.x * 0.8;
  const farArmFront = pose.yaw < 0 ? <>{limb(j.armR, b.arm, true, armPaint)}{hand(j.armR, -1, pose.handR as HandKind, handRProp)}</> : <>{limb(j.armL, b.arm, true, armPaint)}{hand(j.armL, 1, pose.handL as HandKind, handLProp)}</>;
  const nearArm = pose.yaw < 0 ? <>{limb(j.armL, b.arm, true, armPaint)}{hand(j.armL, 1, pose.handL as HandKind, handLProp)}</> : <>{limb(j.armR, b.arm, true, armPaint)}{hand(j.armR, -1, pose.handR as HandKind, handRProp)}</>;
  return (
    <g>
      {shadow > 0 ? <ellipse cx={pose.x} cy={pose.y + legLen * pose.scale + 10} rx={70 * pose.scale} ry={12 * pose.scale} fill="#000" opacity={0.25 * shadow} /> : null}
      <g transform={`translate(${pose.x} ${pose.y}) scale(${pose.scale}) rotate(${pose.spin} 0 -90)`} filter={rimId ? `url(#${rimId})` : undefined}>
        <g transform={`translate(0 ${legLen}) scale(${1 + 0.6 * pose.squash} ${1 - pose.squash}) translate(0 ${-legLen})`}>
          {/* the far side is drawn first and subtly darkened for 2.5D front-to-back depth */}
          {pose.yaw < 0 ? <>{limb(j.legR, b.leg, false, legPaint, true)}{shoe(j.legR, 1)}{limb(j.legL, b.leg, false, legPaint)}{shoe(j.legL, -1)}</> : <>{limb(j.legL, b.leg, false, legPaint, true)}{shoe(j.legL, -1)}{limb(j.legR, b.leg, false, legPaint)}{shoe(j.legR, 1)}</>}
          {/* seamless pelvis/hip bridge (no horizontal bottom seam cutting across thighs) */}
          {(!c || (c.legs.id !== 'skirt' && c.legs.id !== 'dress')) ? (() => {
            const pw = (b.hip + b.leg * 1.26) * Math.max(0.62, kw);
            const pantsC = legPaint?.cap ?? legPaint?.limb ?? L.limb;
            return (
              <g transform={`rotate(${pose.tilt * 0.4})`}>
                <path d={`M ${-pw} -8 L ${pw} -8 L ${pw * 0.94} 13 Q 0 18 ${-pw * 0.94} 13 Z`} fill={pantsC} />
                <path d={`M ${-pw} -8 L ${-pw * 0.94} 12 M ${pw} -8 L ${pw * 0.94} 12`} stroke={L.line} strokeWidth={3.3} strokeLinecap="round" fill="none" />
                {view !== 'profile' ? <path d="M 0 -2 L 0 11" stroke={L.line} strokeWidth={1.9} strokeLinecap="round" opacity={0.28} /> : null}
              </g>
            );
          })() : null}
          {c?.legs.id === 'skirt' ? <Skirt knees={[j.legL.mid, j.legR.mid]} color={c.legs.color} shade={c.legs.shade} line={L.line} hip={b.hip} /> : null}
          {/* a long dress falls to just above the ankles, and still follows the legs when the person sits */}
          {c?.legs.id === 'dress' ? <Skirt knees={[{ x: lerp(j.legL.mid.x, j.legL.end.x, 0.82) - 8, y: lerp(j.legL.mid.y, j.legL.end.y, 0.82) }, { x: lerp(j.legR.mid.x, j.legR.end.x, 0.82) + 8, y: lerp(j.legR.mid.y, j.legR.end.y, 0.82) }]} color={c.legs.color} shade={c.legs.shade} line={L.line} hip={b.hip} /> : null}
          {pose.armsFront ? null : pose.yaw < 0 ? <>{limb(j.armR, b.arm, true, armPaint, true)}{farHandHidden(j.armR, handRProp) ? null : hand(j.armR, -1, pose.handR as HandKind, handRProp)}</> : <>{limb(j.armL, b.arm, true, armPaint, true)}{farHandHidden(j.armL, handLProp) ? null : hand(j.armL, 1, pose.handL as HandKind, handLProp)}</>}
          {torso}
          {(() => {
            // thighs pointing at the camera are seen end-on: a short lap from knee to knee, over the top of the shins
            const lap = Math.max(lapOf(pose, normalizeLimb(pose.legL, true).a), lapOf(pose, normalizeLimb(pose.legR, true).a));
            if (lap < 0.25) return null;
            const w = b.leg;
            const x0 = Math.min(j.legL.mid.x, j.legR.mid.x) - w / 2;
            const x1 = Math.max(j.legL.mid.x, j.legR.mid.x) + w / 2;
            const y0 = -w * 0.6;
            const y1 = Math.max(j.legL.mid.y, j.legR.mid.y) + w * 0.9;
            // a skirt or a dress covers the lap: same cloth
            const fill = c && (c.legs.id === 'skirt' || c.legs.id === 'dress') ? c.legs.color : legPaint?.cap ?? legPaint?.limb ?? L.limb;
            return <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} rx={w * 0.5} fill={fill} stroke={L.line} strokeWidth={4} opacity={Math.min(1, lap * 1.4)} />;
          })()}
          {/* optional folded bed blanket covering lower torso and legs for reclined/lying scenes */}
          {blanket ? (() => {
            const bw = 54 * b.chest;
            const bwBot = 58 * b.chest;
            const topY = -58 * b.torso;
            const cuffH = 20 * b.torso;
            const botY = legLen + 20;
            return (
              <g transform={`rotate(${pose.tilt})`}>
                {/* main blanket body */}
                <path
                  d={`M ${-bw} ${topY} Q 0 ${topY - 8} ${bw} ${topY} L ${bwBot} ${botY - 12} Q ${bwBot} ${botY + 6} 0 ${botY + 8} Q ${-bwBot} ${botY + 6} ${-bwBot} ${botY - 12} Z`}
                  fill={blanket}
                  stroke={L.line}
                  strokeWidth={4}
                  strokeLinejoin="round"
                />
                {/* subtle cel-shading strip on the shaded side */}
                <path
                  d={`M ${bw * 0.42} ${topY} L ${bw} ${topY} L ${bwBot} ${botY - 12} Q ${bwBot} ${botY + 4} ${bwBot * 0.45} ${botY + 6} Z`}
                  fill="rgba(18, 12, 34, 0.12)"
                />
                {/* subtle fabric fold creases */}
                <path
                  d={`M ${-bw * 0.55} ${topY + cuffH + 26} Q ${-bw * 0.1} ${topY + cuffH + 34} ${bw * 0.35} ${topY + cuffH + 22} M ${-bw * 0.35} ${topY + cuffH + 78} Q ${bw * 0.08} ${topY + cuffH + 86} ${bw * 0.52} ${topY + cuffH + 74}`}
                  stroke={L.line}
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  fill="none"
                  opacity={0.28}
                />
                {/* folded top cuff */}
                <path
                  d={`M ${-bw - 4} ${topY - 6} Q 0 ${topY - 14} ${bw + 4} ${topY - 6} L ${bw + 2} ${topY + cuffH} Q 0 ${topY + cuffH - 6} ${-bw - 2} ${topY + cuffH} Z`}
                  fill={blanket}
                  stroke={L.line}
                  strokeWidth={4}
                  strokeLinejoin="round"
                />
                <path
                  d={`M ${-bw - 2} ${topY - 4} Q 0 ${topY - 12} ${bw + 2} ${topY - 4} L ${bw} ${topY + cuffH - 2} Q 0 ${topY + cuffH - 8} ${-bw} ${topY + cuffH - 2} Z`}
                  fill="#FFFFFF"
                  opacity={0.22}
                />
              </g>
            );
          })() : null}
          {/* crossed arms, hands on hips: the far arm too is in front of the body (it was hidden: the gesture read as idle) */}
          {pose.armsFront && !pose.armsOver ? farArmFront : null}
          {pose.armsOver ? null : nearArm}
          {/* visible anatomical neck with chin cast shadow connecting head and torso */}
          <g transform={`rotate(${pose.tilt})`}>
            <rect x={-11.5 * headScale} y={headY + 46 * headScale} width={23 * headScale} height={32} rx={9} fill={L.skin} stroke={L.line} strokeWidth={3.4} />
            <ellipse cx={0} cy={headY + 57 * headScale} rx={11.5 * headScale} ry={7.5} fill="rgba(34, 16, 28, 0.28)" />
          </g>
          <g transform={`${headShift}${headSize}${headShapeT}`}>
          {L.extra === 'hood' ? (
            <g transform={`rotate(${pose.tilt}) rotate(${pose.headTilt * 0.5} 0 ${HEAD.y + 40})`}>
              <path d={`M -70 ${HEAD.y + 14} Q -80 ${HEAD.y - 74} 0 ${HEAD.y - 80} Q 80 ${HEAD.y - 74} 70 ${HEAD.y + 14} Q 52 -100 0 -106 Q -52 -100 -70 ${HEAD.y + 14} Z`} fill={L.jacket} stroke={L.line} strokeWidth={4} />
              {(() => {
                const sw = pose.sway * 0.7 - pose.tilt * 0.6;
                return (
                  <g>
                    <path d={`M -12 -108 Q ${-14 + sw * 0.3} -88 ${-16 + sw} -66 M 12 -108 Q ${14 + sw * 0.3} -88 ${16 + sw} -66`} stroke={L.accent} strokeWidth={5} strokeLinecap="round" fill="none" />
                    <circle cx={-16 + sw} cy={-64} r={5} fill={L.accent} />
                    <circle cx={16 + sw} cy={-64} r={5} fill={L.accent} />
                  </g>
                );
              })()}
            </g>
          ) : null}
          {L.extra === 'curls' && !c ? (
            <g transform={`rotate(${pose.tilt})`}>
              <path d="M -46 -110 Q 0 -86 46 -110" stroke="#E06A5A" strokeWidth={8} fill="none" strokeLinecap="round" />
              <rect x={-60} y={-126} width={20} height={32} rx={8} fill="#E06A5A" stroke={L.line} strokeWidth={4} />
              <rect x={40} y={-126} width={20} height={32} rx={8} fill="#E06A5A" stroke={L.line} strokeWidth={4} />
            </g>
          ) : null}
            {c?.newHair ? <g transform={headT}><HairLayer style={c.hairStyle} view={hairView} part="behind" color={L.hair} line={L.line} /></g> : null}
            <ViewHead
              pose={headPose}
              L={L}
              headShape={headShapeKind === 'square' ? 'square' : 'round'}
              head={<FrontHead pose={headPose} L={L} headGear={headGear} headShape={headShapeKind} />}
              headGear={headGear}
            />
            {c ? (
              <g transform={headT}>
                {c.newHair ? <HairLayer style={c.hairStyle} view={hairView} part="over" color={L.hair} line={L.line} /> : null}
                <FaceParts view={view} yaw={pose.yaw} expr={pose.expr} c={c} ink={L.face} hair={L.hair} />
              </g>
            ) : null}
          </g>
          {/* a hand on the face is in front of the face: facepalm used to slide behind the head */}
          {pose.armsOver ? <>{pose.armsFront ? farArmFront : null}{nearArm}</> : null}
          {children}
        </g>
      </g>
    </g>
  );
};
