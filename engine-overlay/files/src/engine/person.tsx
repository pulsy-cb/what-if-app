import React from 'react';
import { C, LOOKS, basePose } from './rig';
import { foldYaw, viewOf, ViewHead } from './views';
import { HairLayer } from './hair';
import { FaceParts } from './face-parts';
import { OutfitTorso, Skirt, darken, mixHex, tintInk } from './wardrobe';
import {
  ARM_RADII,
  LEG_RADII,
  forwardOf,
  lapOf3D,
  normalizeLimb3D,
  shoulderSocketOf,
  solveSkeleton3D,
  torsoFrameOf,
  torsoMeasuresOf,
} from './skeleton3d';
import type { TorsoFrame } from './skeleton3d';
import type { BodyBuild, BodySilhouette, CastData, Character, HeadShape } from './cast';

// A person: the rig redrawn from measurements instead of constants, so a body is data and the views of the body are
// handled in one place. What differs from <Hero>:
//   - `body` chooses the proportions (BODIES, or your own with defineBody);
//   - arms reach forward in the direction the person faces when they are in profile, not out to their own side;
//   - a leg pointing toward or away from the camera (seated, from the front or from behind) is foreshortened.
// It takes the same pose as <Hero>, so poseAt, faceAt and actPose work unchanged. For hands and props use the versions
// that know the body: handOf, ikArmOf, reachOf, grabOf.
//
// Puppet v2 (2026-11-21, editorial 2.5D): a head about a fifth of the height on a visible neck, a shaped torso
// (shoulders, chest, waist, hips) built from one torso model (skeleton3d.ts) that also gives the shoulder and hip
// sockets, clothes with real silhouettes (wardrobe.tsx), continuous tapered sleeves and trouser legs, four-finger
// hands and real shoes. The head is still drawn in its own space (centre 0, -176, radius 62) and only placed and
// scaled on the neck, so hair, faces, worn things and head effects keep working.

// The shapes read from the rig, declared here (not imported) so this file compiles against every engine copy.
type Limb = {
  a: number;
  b: number;
  /** Optional 3D lateral plane: 0 = forward (+z), 0.38 = natural forward-outward (default), 1 = pure lateral (±x). */
  lat?: number;
  /** Screen-space flag set by exact 2-bone IK so the hand lands at 0 px error in all 360° directions. */
  screen?: boolean;
  /** Optional 3D depth foreshortening scale (0.6..1) for screen-space IK when reaching close to the body. */
  k?: number;
};
export type GripHandKind = 'open' | 'fist' | 'point' | 'palm' | 'grip' | 'thumb' | 'pinch' | 'cradle' | 'handle' | 'palm-under' | 'pocket';
type HandKind = GripHandKind;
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
/** How big the head is drawn on the neck, for a body with head: 1 (an adult): the skull is about a fifth of the height. */
export const HEAD_SCALE = 0.645;
const BUILD_SCALE: Record<BodyBuild, number> = { slim: 0.88, medium: 1.0, broad: 1.14 };
const SILHOUETTE_PRESETS: Record<BodySilhouette, { chest: number; shX: number; hip: number; arm?: number; leg?: number; belly?: number }> = {
  balanced: { chest: 1, shX: 33, hip: 17 },
  tapered: { chest: 0.9, shX: 28.5, hip: 21.5, arm: 9.2, leg: 14.2 },
  athletic: { chest: 1.18, shX: 38.5, hip: 16.5, arm: 11.4, leg: 14.8 },
  curved: { chest: 1.05, shX: 32, hip: 22.5, leg: 15.2 },
  solid: { chest: 1.1, shX: 35, hip: 20.5, belly: 8, leg: 15.4 },
};
const SQUARE_FRONT_SKULL = `M -58 ${HEAD.y - 12} Q -60 ${HEAD.y - 62} 0 ${HEAD.y - 62} Q 60 ${HEAD.y - 62} 58 ${HEAD.y - 12} L 53 ${HEAD.y + 24} Q 46 ${HEAD.y + 54} 0 ${HEAD.y + 60} Q -46 ${HEAD.y + 54} -53 ${HEAD.y + 24} Z`;
const CEL_HEAD_FRONT = `M 16 ${HEAD.y - 57.8} A 60 60 0 0 1 10 ${HEAD.y + 59.1} Q 44 ${HEAD.y + 4} 16 ${HEAD.y - 57.8} Z`;
const CEL_HEAD_SQUARE = `M 16 ${HEAD.y - 58} Q 56 ${HEAD.y - 56} 56 ${HEAD.y - 12} L 51 ${HEAD.y + 24} Q 44 ${HEAD.y + 52} 10 ${HEAD.y + 58} Q 40 ${HEAD.y + 12} 16 ${HEAD.y - 58} Z`;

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

/** Proportions in the rig's units (hips at 0,0). Height, head top to soles, follows from them: an adult is about 390. */
export type Body = {
  /** head size relative to an adult's */ head: number;
  /** torso width and height relative to an adult's */ chest: number; torso: number;
  /** extra depth of the belly in profile, in units */ belly: number;
  upperVolume?: number;
  /** shoulder socket (x: half the distance between the sockets, y: height above the hips) */ shoulder: P;
  /** half the distance between the hip sockets */ hip: number;
  upperArm: number; foreArm: number; thigh: number; shin: number;
  /** thickness of the arms and of the legs */ arm: number; leg: number;
  /** how it moves, relative to an adult */ amp?: number; tempo?: number;
};
export type BodyId = 'adult' | 'teen' | 'child' | 'elder';
export const BODIES: Record<BodyId, Body> = {
  adult: { head: 1, chest: 1, torso: 1, belly: 0, shoulder: { x: 33, y: -110 }, hip: 17, upperArm: 66, foreArm: 62, thigh: 86, shin: 82, arm: 10, leg: 14 },
  teen: { head: 0.93, chest: 0.9, torso: 0.92, belly: 0, shoulder: { x: 29.5, y: -101 }, hip: 15.5, upperArm: 61, foreArm: 57, thigh: 79, shin: 75, arm: 9.3, leg: 13, amp: 1.1, tempo: 1.08 },
  // a child of 6 to 10: a big head on a short body, quick. An elder: an adult a little heavier and slower
  child: { head: 0.92, chest: 0.76, torso: 0.75, belly: 0, shoulder: { x: 25, y: -82 }, hip: 13, upperArm: 47, foreArm: 44, thigh: 56, shin: 52, arm: 8, leg: 11, amp: 1.2, tempo: 1.16 },
  elder: { head: 1, chest: 1.03, torso: 0.97, belly: 9, shoulder: { x: 32.5, y: -106 }, hip: 17.5, upperArm: 64, foreArm: 60, thigh: 82, shin: 78, arm: 10, leg: 14, amp: 0.8, tempo: 0.84 },
};
/** Your own proportions from a base body: defineBody('adult', { chest: 1.25, belly: 16, arm: 14, leg: 15 }). */
export const defineBody = (base: BodyId, over: Partial<Body>): Body => ({ ...BODIES[base], ...over });
export const bodyOf = (b?: Body | BodyId): Body => (typeof b === 'string' ? BODIES[b] : b ?? BODIES.adult);
/** Resolve a character's final Body including cast silhouette, upperVolume, and build scaling (custom Body objects pass through untouched). */
export const resolveBodyOf = (body?: Body | BodyId, c?: Partial<CastData>, build?: BodyBuild): Body => {
  const raw = body ?? c?.body;
  // Explicit custom Body object (e.g. from defineBody) is already resolved — never double-apply cast presets
  if (raw && typeof raw === 'object') {
    const bk = build ? (BUILD_SCALE[build] ?? 1) : 1;
    if (bk === 1) return raw;
    return { ...raw, chest: raw.chest * bk, shoulder: { x: raw.shoulder.x * bk, y: raw.shoulder.y }, hip: raw.hip * (1 + (bk - 1) * 0.5) };
  }
  const base = bodyOf(raw);
  const sil = c?.silhouette ? SILHOUETTE_PRESETS[c.silhouette] : undefined;
  let res: Body = base;
  if (sil && c?.silhouette !== 'balanced') {
    res = {
      ...base,
      chest: base.chest * sil.chest,
      shoulder: { x: (sil.shX * base.shoulder.x) / 33, y: base.shoulder.y },
      hip: (sil.hip * base.hip) / 17,
      arm: sil.arm !== undefined ? (sil.arm * base.arm) / 10 : base.arm,
      leg: sil.leg !== undefined ? (sil.leg * base.leg) / 14 : base.leg,
      belly: Math.max(base.belly, sil.belly ?? 0),
    };
  }
  if (c?.upperVolume !== undefined && c.upperVolume > 0 && res.upperVolume === undefined) {
    res = { ...res, upperVolume: c.upperVolume };
  }
  const bk = BUILD_SCALE[build ?? c?.build ?? 'medium'] ?? 1;
  if (bk !== 1) {
    // Soften build scaling slightly when a silhouette preset already adjusted proportions
    const eff = sil && c?.silhouette !== 'balanced' ? 1 + (bk - 1) * 0.55 : bk;
    res = {
      ...res,
      chest: res.chest * eff,
      shoulder: { x: res.shoulder.x * eff, y: res.shoulder.y },
      hip: res.hip * (1 + (eff - 1) * 0.5),
    };
  }
  return res;
};
/** The adult's legs (hip to ankle): framing scales other bodies against it. */
export const ADULT_LEGS = BODIES.adult.thigh + BODIES.adult.shin;
/** How far below the hips the soles are, standing or seated with the thighs forward. */
export const legDrop = (b: Body, seated: boolean): number => (seated ? b.thigh * 0.21 + b.shin : b.thigh + b.shin);

/** Where the head sits on a body: its scale and the vertical shift that puts the chin on top of the neck. */
export const headPlacementOf = (b: Body): { k: number; dy: number; top: number; chin: number } => {
  const m = torsoMeasuresOf(b);
  const k = HEAD_SCALE * b.head;
  const dy = m.chinY - (HEAD.y + HEAD.r * k);
  return { k, dy, top: HEAD.y - HEAD.r * k + dy, chin: m.chinY };
};
/** Head (skull) height, standing height (head top to soles) and their ratio, for a body. */
export const bodyRatioOf = (body?: Body | BodyId): { head: number; height: number; ratio: number } => {
  const b = bodyOf(body);
  const hp = headPlacementOf(b);
  const head = 2 * HEAD.r * hp.k;
  const height = b.thigh + b.shin + SOLE - hp.top;
  return { head, height, ratio: head / height };
};
/** How far the sole of a shoe is below the ankle. */
const SOLE = 6;

const normalizeLimb = (limb: Limb | undefined | null, isLeg: boolean): Limb => normalizeLimb3D(limb, isLeg);

const rad = (d: number) => (d * Math.PI) / 180;
const rot = (p: P, deg: number, c: P = { x: 0, y: 0 }): P => {
  const r = rad(deg);
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: c.x + dx * Math.cos(r) - dy * Math.sin(r), y: c.y + dx * Math.sin(r) + dy * Math.cos(r) };
};

/** The direction the person faces: from yaw as soon as they are turned, so yaw alone is enough (facing only matters face-on). */
const forward = (pose: PersonPose): 1 | -1 => forwardOf(pose.yaw, pose.facing);

/** How much a thigh points at the camera: 1 seated face-on, 0 standing or seen from the side. */
export const lapOf = (pose: PersonPose, thighAngle: number): number => lapOf3D(pose.yaw, thighAngle);

/** Full-body 3D-projected joints (with per-bone depth zRoot/zMid/zEnd/zAvg) in hip-local space, for this body. */
export const jointsOf = (pose: PersonPose, b: Body = BODIES.adult) => solveSkeleton3D(pose, b);

/** The torso frame of a pose (silhouette, sockets, garment surface map), the single source of the body's shape. */
export const torsoOf = (pose: PersonPose, b: Body = BODIES.adult): TorsoFrame => torsoFrameOf(pose.yaw, b);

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
export const ikArmOf = (
  pose: PersonPose,
  target: P,
  side: 'R' | 'L' = 'R',
  body?: Body | BodyId,
  bendHint?: 1 | -1,
): Limb => {
  const b = bodyOf(body);
  const s: 1 | -1 = side === 'L' ? -1 : 1;
  const sock = shoulderSocketOf(s, pose.yaw, b);
  const shLocal = { x: sock.x, y: sock.y };
  const tgtUntilt = rot(fromWorld(pose, target), -pose.tilt);
  const dx = tgtUntilt.x - shLocal.x;
  const dy = tgtUntilt.y - shLocal.y;
  const l1 = b.upperArm;
  const l2 = b.foreArm;
  const rawD = Math.hypot(dx, dy);
  // Subtle 3D depth foreshortening when reaching close to the torso so the elbow never folds wildly across the chest
  const k = Math.max(0.72, Math.min(1, rawD / ((l1 + l2) * 0.88)));
  const fl1 = l1 * k;
  const fl2 = l2 * k;
  const minD = Math.abs(fl1 - fl2) + 0.5;
  const maxD = fl1 + fl2 - 0.1;
  const d = Math.max(minD, Math.min(maxD, rawD < 0.001 ? minD : rawD));
  const cosElbow = Math.max(-1, Math.min(1, (fl1 * fl1 + fl2 * fl2 - d * d) / (2 * fl1 * fl2)));
  const elbowMag = 180 - (Math.acos(cosElbow) * 180) / Math.PI;
  const cosAlpha = Math.max(-1, Math.min(1, (fl1 * fl1 + d * d - fl2 * fl2) / (2 * fl1 * d)));
  const alpha = (Math.acos(cosAlpha) * 180) / Math.PI;
  const targetAng = (Math.atan2(dx, dy) * 180) / Math.PI;
  // Natural elbow-down bend: avoid snapping wildly across dx = 0 when bendHint is omitted
  const bendSign: 1 | -1 =
    bendHint !== undefined
      ? bendHint
      : Math.abs(dx) < 10
        ? ((s * (pose.yaw < 0 ? -1 : 1)) as 1 | -1)
        : dx >= 0
          ? 1
          : -1;
  return { a: targetAng - bendSign * alpha, b: bendSign * elbowMag, screen: true, ...(k < 0.999 ? { k } : {}) };
};

/** Pose partial that brings the near or named hand to a world point. */
export const reachOf = (pose: PersonPose, target: P, side?: 'R' | 'L', body?: Body | BodyId): Partial<PersonPose> => {
  const effSide: 'R' | 'L' = side ?? (target.x < pose.x - 18 ? 'L' : target.x > pose.x + 18 ? 'R' : pose.facing < 0 ? 'L' : 'R');
  const limb = ikArmOf(pose, target, effSide, body);
  return effSide === 'L' ? { armL: limb } : { armR: limb };
};

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export type GrabWeight = 'light' | 'medium' | 'heavy';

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
  weightIn: GrabWeight | { weight?: GrabWeight } = 'light',
): { arm: Limb; pose: Partial<PersonPose>; propPos: P; handPos: P; side: 'R' | 'L' } => {
  const midX = (from.x + to.x) * 0.5;
  const effSide: 'R' | 'L' =
    side ?? (midX < pose.x - 18 ? 'L' : midX > pose.x + 18 ? 'R' : (pose.facing < 0 ? 'L' : 'R'));
  const weight: GrabWeight = typeof weightIn === 'string' ? weightIn : weightIn?.weight ?? 'light';
  const liftArc = weight === 'heavy' ? 12 : weight === 'medium' ? 22 : 32;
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
    const lift = Math.sin(u * Math.PI) * liftArc * pose.scale;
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
  eyeKind?: 'round' | 'almond' | 'sleepy' | 'wide';
  browW?: number;
  /** iris colours, screen-left eye then screen-right eye */
  iris?: [string, string];
}> = ({ expr, brow, blink, look, glasses, yaw = 0, ink = C.ink, glint = 0, glintColor = '#8FF0FF', talk = 0, eyeR, eyeKind, browW = 5, iris }) => {
  const ex = look * 7;
  const ay = Math.min(1, Math.abs(yaw));
  const farHidden = ay > 0.72;
  const farSide = yaw > 0 ? 1 : -1; // the eye towards the tip of the nose is on the far plane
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
          <path d={`M ${cx - 11} ${eyeY - 3} Q ${cx} ${eyeY + 7.5} ${cx + 11} ${eyeY - 3}`} stroke={ink} strokeWidth={4.2} fill="none" strokeLinecap="round" />
          <path d={`M ${cx - 5} ${eyeY + 9} L ${cx - 6} ${eyeY + 34} Q ${cx} ${eyeY + 44} ${cx + 6} ${eyeY + 34} L ${cx + 5} ${eyeY + 9} Z`} fill={TEAR} opacity={0.92} />
        </g>
      );
    if ((expr === 'scared' || expr === 'terrified') && blink < 0.95) {
      const big2 = expr === 'terrified' ? 1.12 : 1;
      return (
        <g>
          <ellipse cx={cx} cy={eyeY - 1} rx={11 * big2} ry={13 * big2} fill="#FBF8F3" stroke={ink} strokeWidth={2.4} />
          <circle cx={cx + ex * 0.6} cy={eyeY} r={expr === 'terrified' ? 3.2 : 4.4} fill={ink} />
          <circle cx={cx + ex * 0.6 + 1.4} cy={eyeY - 1.5} r={1.3} fill="#FFFFFF" />
        </g>
      );
    }
    if (expr === 'happy' || expr === 'laugh') return <path d={`M ${cx - 10} ${eyeY + 3} Q ${cx} ${eyeY - 8.5} ${cx + 10} ${eyeY + 3}`} stroke={ink} strokeWidth={4.2} fill="none" strokeLinecap="round" />;
    if (expr === 'oops') return <path d={`M ${cx - 9} ${eyeY - 6} L ${cx + 4} ${eyeY} L ${cx - 9} ${eyeY + 6}`} transform={cx > 0 ? `translate(${2 * cx},0) scale(-1,1)` : undefined} stroke={ink} strokeWidth={4.2} fill="none" strokeLinecap="round" strokeLinejoin="round" />;
    if (expr === 'dizzy') return <g stroke={ink} strokeWidth={3.8} strokeLinecap="round"><path d={`M ${cx - 7} ${eyeY - 7} L ${cx + 7} ${eyeY + 7} M ${cx + 7} ${eyeY - 7} L ${cx - 7} ${eyeY + 7}`} /></g>;
    // shut (a blink's middle frame, or asleep): the closed lid's curve, with the tired rings kept
    if (blink >= 0.95)
      return (
        <g>
          <path d={`M ${cx - 12} ${eyeY + 1} Q ${cx} ${eyeY + 7.5} ${cx + 12} ${eyeY + 1}`} stroke={ink} strokeWidth={3.8} fill="none" strokeLinecap="round" />
          {expr === 'tired' ? <path d={`M ${cx - 12} ${eyeY + 15} Q ${cx} ${eyeY + 22} ${cx + 12} ${eyeY + 15}`} stroke="#8C7AA6" strokeWidth={3.4} fill="none" strokeLinecap="round" opacity={0.85} /> : null}
        </g>
      );
    const big = expr === 'shock';
    const isAlmond = !big && eyeKind === 'almond';
    const isWide = !big && eyeKind === 'wide';
    const isSleepy = !big && eyeKind === 'sleepy';
    const rx = big ? 11.5 : isAlmond ? 10.6 : isWide ? 10.4 : isSleepy ? 9.6 : Math.max(8, (eyeR?.[0] ?? 7) + 1.5);
    const ry = (big ? 13.5 : isAlmond ? 8.3 : isWide ? 12.2 : isSleepy ? 7.6 : Math.max(8.5, (eyeR?.[1] ?? 10) + 1)) * open;
    const cy = eyeY + (lid ? 2.5 : isSleepy ? 1.5 : 0);
    const px = cx + ex * 0.85;
    const pr = Math.max(2.6, Math.min(rx, ry) * (big ? 0.54 : lid ? 0.58 : isWide ? 0.65 : 0.62));
    const outer = cx < 0 ? -1 : 1;
    // When a heavy/slanted lid is active (sad, angry, smug, tired...), cut the sclera's top edge cleanly along the lid line
    // so white sclera never pokes out above the slanted upper eyelid.
    const xOut = cx - rx * inner;
    const xIn = cx + rx * inner;
    const yLidBase = cy - ry * 0.68;
    const yOut = yLidBase - slant * 0.5;
    const yIn = yLidBase + slant * 0.5;
    const yBot = cy + ry * 1.04;
    const py = lid ? Math.max((yOut + yIn) / 2 + pr * 0.78, cy + 1.4) : cy + 0.5;
    return (
      <g>
        {lid ? (
          <path
            d={
              expr === 'tired'
                ? `M ${xOut} ${yOut} Q ${cx} ${yLidBase - 3.2} ${xIn} ${yIn} C ${xIn + rx * 0.1 * inner} ${yBot} ${xOut - rx * 0.1 * inner} ${yBot} ${xOut} ${yOut} Z`
                : `M ${xOut} ${yOut} L ${xIn} ${yIn} C ${xIn + rx * 0.1 * inner} ${yBot} ${xOut - rx * 0.1 * inner} ${yBot} ${xOut} ${yOut} Z`
            }
            fill="#FBF8F3"
            stroke={ink}
            strokeWidth={1.75}
            strokeLinejoin="round"
          />
        ) : isAlmond ? (
          <path
            d={`M ${cx - outer * rx} ${cy + 0.5} Q ${cx} ${cy - ry * 1.45} ${cx + outer * rx} ${cy - 0.5} Q ${cx} ${cy + ry * 1.3} ${cx - outer * rx} ${cy + 0.5} Z`}
            fill="#FBF8F3"
            stroke={ink}
            strokeWidth={1.75}
            strokeLinejoin="round"
          />
        ) : (
          <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill="#FBF8F3" stroke={ink} strokeWidth={1.75} />
        )}
        <circle cx={px} cy={py} r={pr} fill={iris ? iris[cx < 0 ? 0 : 1] : ink} />
        {iris && open > 0.35 ? <circle cx={px} cy={py} r={pr * 0.52} fill={ink} /> : null}
        {/* Double cinema catchlight sparkles */}
        {open > 0.35 ? <circle cx={px + pr * 0.34} cy={py - pr * 0.32} r={big || isWide ? 2.4 : 1.85} fill="#FFFFFF" /> : null}
        {open > 0.42 && !lid ? <circle cx={px - pr * 0.34} cy={py + pr * 0.36} r={1.1} fill="#FFFFFF" opacity={0.82} /> : null}
        {/* Crisp upper lash/eyelid arc + delicate eyelid crease */}
        {!lid && open > 0.35 ? (
          <path
            d={isAlmond ? `M ${cx - outer * rx * 0.88} ${cy + 0.3} Q ${cx} ${cy - ry * 1.42} ${cx + outer * (rx + 2.2)} ${cy - 2.0}` : `M ${cx - outer * (rx + 1)} ${cy - ry * 0.25} Q ${cx} ${cy - ry * 1.28} ${cx + outer * (rx + 1.8)} ${cy - ry * 0.18}`}
            stroke={ink}
            strokeWidth={2.9}
            strokeLinecap="round"
            fill="none"
          />
        ) : null}
        {!lid && open > 0.55 ? (
          <path d={`M ${cx - rx * 0.72} ${cy - ry - 3.6} Q ${cx} ${cy - ry - 5.4} ${cx + rx * 0.72} ${cy - ry - 3.4}`} stroke={ink} strokeWidth={1.2} strokeLinecap="round" fill="none" opacity={0.3} />
        ) : null}
        {isSleepy && !lid && open > 0.35 ? (
          <path d={`M ${cx - rx - 1.5} ${cy - ry * 0.55} Q ${cx} ${cy - ry * 0.72} ${cx + rx + 1.5} ${cy - ry * 0.55}`} stroke={ink} strokeWidth={3.1} strokeLinecap="round" fill="none" />
        ) : null}
        {lid ? (
          <path
            d={
              expr === 'tired'
                ? `M ${xOut - 2.2 * inner} ${yOut} Q ${cx} ${yLidBase - 3.6} ${xIn + 2.2 * inner} ${yIn}`
                : `M ${xOut - 2.4 * inner} ${yOut - slant * 0.1} L ${xIn + 2.4 * inner} ${yIn + slant * 0.1}`
            }
            stroke={ink}
            strokeWidth={3.0}
            strokeLinecap="round"
            fill="none"
          />
        ) : null}
        {expr === 'tired' ? <path d={`M ${cx - 12} ${eyeY + 14} Q ${cx} ${eyeY + 21} ${cx + 12} ${eyeY + 14}`} stroke="#8C7AA6" strokeWidth={3.2} fill="none" strokeLinecap="round" opacity={0.85} /> : null}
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
    neutral: <path d={`M -10 ${mY} Q 0 ${mY + 4} 10 ${mY}`} stroke={ink} strokeWidth={3.6} fill="none" strokeLinecap="round" />,
    happy: <g><path d={`M -18 ${mY - 4} Q 0 ${mY + 19} 18 ${mY - 4} Z`} fill="#6A232B" stroke={ink} strokeWidth={1.7} strokeLinejoin="round" /><path d={`M -14 ${mY - 2.5} L 14 ${mY - 2.5} Q 0 ${mY + 3} -14 ${mY - 2.5} Z`} fill="#FFFDF8" /></g>,
    smug: <path d={`M -12 ${mY + 2} Q 4 ${mY + 8} 16 ${mY - 6}`} stroke={ink} strokeWidth={3.6} fill="none" strokeLinecap="round" />,
    shock: <ellipse cx={0} cy={mY + 4} rx={10} ry={14} fill="#5C2029" stroke={ink} strokeWidth={1.8} />,
    worried: <path d={`M -16 ${mY + 4} Q -8 ${mY - 4} 0 ${mY + 4} Q 8 ${mY + 12} 16 ${mY + 4}`} stroke={ink} strokeWidth={3.6} fill="none" strokeLinecap="round" />,
    oops: <g><rect x={-18} y={mY - 6} width={36} height={16} rx={6} fill="#5C2029" stroke={ink} strokeWidth={1.8} /><path d={`M -14 ${mY + 2} L 14 ${mY + 2}`} stroke="#FFFDF8" strokeWidth={2.6} /></g>,
    cool: <path d={`M -12 ${mY + 2} Q 4 ${mY + 8} 16 ${mY - 6}`} stroke={ink} strokeWidth={3.6} fill="none" strokeLinecap="round" />,
    dizzy: <path d={`M -14 ${mY + 4} Q -7 ${mY - 4} 0 ${mY + 4} Q 7 ${mY + 12} 14 ${mY + 4}`} stroke={ink} strokeWidth={3.6} fill="none" strokeLinecap="round" />,
    tired: <path d={`M -11 ${mY + 4} Q 0 ${mY} 11 ${mY + 4}`} stroke={ink} strokeWidth={3.6} fill="none" strokeLinecap="round" />,
    sad: <path d={`M -15 ${mY + 9} Q 0 ${mY - 5} 15 ${mY + 9}`} stroke={ink} strokeWidth={3.6} fill="none" strokeLinecap="round" />,
    cry: <g><path d={`M -17 ${mY + 13} Q -14 ${mY - 8} 0 ${mY - 8} Q 14 ${mY - 8} 17 ${mY + 13} Q 0 ${mY + 6} -17 ${mY + 13} Z`} fill="#5C2029" stroke={ink} strokeWidth={1.8} /><path d={`M -9 ${mY + 8} Q 0 ${mY + 2} 9 ${mY + 8}`} stroke="#E06A72" strokeWidth={3.5} fill="none" strokeLinecap="round" /></g>,
    angry: <path d={`M -15 ${mY + 8} Q 0 ${mY - 3} 15 ${mY + 8}`} stroke={ink} strokeWidth={4.2} fill="none" strokeLinecap="round" />,
    furious: <g><path d={`M -19 ${mY - 5} L 19 ${mY - 5} L 15 ${mY + 13} L -15 ${mY + 13} Z`} fill="#5C2029" strokeLinejoin="round" stroke={ink} strokeWidth={2.4} /><path d={`M -15 ${mY - 2} L 15 ${mY - 2} L 13 ${mY + 4} L -13 ${mY + 4} Z`} fill="#FFFDF8" /><path d={`M -5 ${mY - 2} L -5 ${mY + 4} M 5 ${mY - 2} L 5 ${mY + 4}`} stroke={ink} strokeWidth={1.6} /></g>,
    determined: <path d={`M -13 ${mY + 4} L 6 ${mY + 4} Q 12 ${mY + 4} 14 ${mY}`} stroke={ink} strokeWidth={4.0} fill="none" strokeLinecap="round" />,
    scared: <path d={`M -15 ${mY + 5} l 5 -6 l 5 6 l 5 -6 l 5 6 l 5 -6`} stroke={ink} strokeWidth={3.6} fill="none" strokeLinecap="round" strokeLinejoin="round" />,
    terrified: <g><path d={`M -13 ${mY - 6} Q 0 ${mY - 12} 13 ${mY - 6} L 15 ${mY + 16} Q 0 ${mY + 24} -15 ${mY + 16} Z`} fill="#5C2029" stroke={ink} strokeWidth={1.8} /><path d={`M -8 ${mY + 13} Q 0 ${mY + 6} 8 ${mY + 13}`} stroke="#E06A72" strokeWidth={3.5} fill="none" strokeLinecap="round" /></g>,
    disgust: <g><path d={`M -15 ${mY + 7} Q -8 ${mY - 4} -1 ${mY + 4} Q 6 ${mY + 11} 15 ${mY + 1}`} stroke={ink} strokeWidth={3.6} fill="none" strokeLinecap="round" /><path d={`M 1 ${mY + 7} q 2 11 8 9 q 5 -2 3 -11 Z`} fill="#E06A72" stroke={ink} strokeWidth={2} strokeLinejoin="round" /></g>,
    shy: <path d={`M -9 ${mY + 3} Q -3 ${mY + 8} 2 ${mY + 3} Q 6 ${mY - 1} 10 ${mY + 4}`} stroke={ink} strokeWidth={3.6} fill="none" strokeLinecap="round" />,
    laugh: <g><path d={`M -23 ${mY - 8} Q 0 ${mY + 33} 23 ${mY - 8} Z`} fill="#6A232B" stroke={ink} strokeWidth={1.8} strokeLinejoin="round" /><path d={`M -17 ${mY - 5.5} L 17 ${mY - 5.5} Q 0 ${mY + 2.5} -17 ${mY - 5.5} Z`} fill="#FFFDF8" /><path d={`M -9 ${mY + 13} Q 0 ${mY + 5} 9 ${mY + 13} Q 0 ${mY + 21} -9 ${mY + 13} Z`} fill="#E46D74" /></g>,
  };
  const talkingMouth =
    mouthOpen > 0.16 && expr !== 'oops' ? (
      <g>
        <ellipse cx={0} cy={mY + 2} rx={9 + mouthOpen * 6} ry={3 + mouthOpen * 10} fill="#5C2029" stroke={ink} strokeWidth={1.6} />
        {mouthOpen > 0.42 ? <ellipse cx={0} cy={mY + 5 + mouthOpen * 3} rx={5 + mouthOpen * 3} ry={2.5 + mouthOpen * 2.5} fill="#E06A72" /> : null}
      </g>
    ) : (
      mouth[expr] ?? mouth.neutral
    );
  return (
    <g transform={`translate(${yaw * 30} 0) scale(${1 - 0.28 * ay} 1)`}>
      {[-21, 21].map((x) => {
        const width = Math.sign(x) === farSide ? 1 - ay * 0.68 : 1 - ay * 0.09;
        return <g key={x} transform={`translate(${x} 0) scale(${width} 1) translate(${-x} 0)`}>{eye(x)}</g>;
      })}
      {brows[brow ?? expr] ? <path d={brows[brow ?? expr]} stroke={ink} strokeWidth={Math.min(4.4, browW)} fill="none" strokeLinecap="round" /> : null}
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
  const skinLine = tintInk(L.line, L.skin);
  const hairLine = tintInk(L.line, L.hair);
  const head = (
    <g transform={`rotate(${pose.tilt}) rotate(${pose.headTilt} 0 ${HEAD.y + 40})`}>
      {L.extra === 'ponytail' ? (
        <g transform={`rotate(${pose.sway * 0.6} ${-f * 52} ${HEAD.y - 18})`}>
          <path
            d={`M ${-f * 48} ${HEAD.y - 24} Q ${-f * 92} ${HEAD.y - 42} ${-f * 88} ${HEAD.y + 14} Q ${-f * 64} ${HEAD.y + 8} ${-f * 48} ${HEAD.y - 10} Z`}
            fill={L.hair}
            stroke={hairLine}
            strokeWidth={2.3}
          />
          <circle cx={-f * 52} cy={HEAD.y - 18} r={8} fill={L.accent} />
        </g>
      ) : null}
      {L.extra === 'afro' ? (
        <circle cx={HEAD.x - pose.yaw * 8} cy={HEAD.y - 14} r={HEAD.r + 22} fill={L.hair} stroke={hairLine} strokeWidth={2.3} />
      ) : null}
      {shape === 'square' ? (
        <path d={SQUARE_FRONT_SKULL} fill={L.skin} stroke={skinLine} strokeWidth={2.4} strokeLinejoin="round" />
      ) : (
        <circle cx={HEAD.x} cy={HEAD.y} r={HEAD.r} fill={L.skin} stroke={skinLine} strokeWidth={2.4} />
      )}
      <path d={`M ${HEAD.x + 14} ${HEAD.y + 58} A ${HEAD.r} ${HEAD.r} 0 0 0 ${HEAD.x + 60} ${HEAD.y + 14} A 70 70 0 0 1 ${HEAD.x + 14} ${HEAD.y + 58} Z`} fill={L.skinShade} />
      <path d={shape === 'square' ? CEL_HEAD_SQUARE : CEL_HEAD_FRONT} fill="rgba(26, 18, 44, 0.16)" />
      {/* sunlit rim highlight along the lit left cheek/forehead and warm editorial cheek blush */}
      <path d={`M -55 ${HEAD.y + 10} A 57 57 0 0 1 -10 ${HEAD.y - 56}`} stroke="#FFF5DC" strokeWidth={4} strokeLinecap="round" fill="none" opacity={0.44} />
      <g transform={`translate(${pose.yaw * 26} 0) scale(${1 - 0.28 * Math.min(1, Math.abs(pose.yaw))} 1)`} fill="#E87B74" opacity={0.26}>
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
          stroke={hairLine}
          strokeWidth={2.3}
          strokeLinejoin="round"
        />
      ) : null}
      {L.extra === 'bunches' ? (
        // a fringe cap and two bunches tied with coral bands; the bunches swing a little with sway
        <g>
          {[-1, 1].map((sd) => (
            <g key={sd} transform={`rotate(${pose.sway * 0.5} ${sd * 58} ${HEAD.y - 30})`}>
              <circle cx={sd * 72 - pose.yaw * 10} cy={HEAD.y - 24} r={24} fill={L.hair} stroke={hairLine} strokeWidth={2.3} />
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
          stroke={hairLine}
          strokeWidth={2.3}
          strokeLinejoin="round"
        />
      ) : null}
      {L.extra === 'suit' ? (
        // short combed-back hair with a hard side parting
        <path transform={`translate(${-pose.yaw * 14} 0)`} d={`M -60 ${HEAD.y - 18} Q -64 ${HEAD.y - 70} 4 ${HEAD.y - 68} Q 64 ${HEAD.y - 64} 60 ${HEAD.y - 18} Q 52 ${HEAD.y - 44} 18 ${HEAD.y - 46} L 12 ${HEAD.y - 54} L 6 ${HEAD.y - 46} Q -44 ${HEAD.y - 46} -60 ${HEAD.y - 18} Z`} fill={L.hair} />
      ) : null}
      {L.extra === 'cap' ? (
        <g transform={`translate(${-pose.yaw * 8} 0)`}>
          <path d={`M -62 ${HEAD.y - 22} A 62 56 0 0 1 62 ${HEAD.y - 22} Z`} fill={L.accent} stroke={tintInk(L.line, L.accent)} strokeWidth={2.3} />
          <path d={`M ${f > 0 ? -10 : -82} ${HEAD.y - 22} L ${f > 0 ? 82 : 10} ${HEAD.y - 22} Q ${f * 92} ${HEAD.y - 12} ${f * 50} ${HEAD.y - 10} L ${f > 0 ? -10 : -50} ${HEAD.y - 14} Z`} fill={L.jacket} stroke={tintInk(L.line, L.jacket)} strokeWidth={2.3} />
        </g>
      ) : null}
      {L.extra === 'beanie' ? (
        <g transform={`translate(${-pose.yaw * 8} 0)`}>
          <path d={`M -62 ${HEAD.y - 20} Q -64 ${HEAD.y - 76} 0 ${HEAD.y - 76} Q 64 ${HEAD.y - 76} 62 ${HEAD.y - 20} Z`} fill={L.accent} stroke={tintInk(L.line, L.accent)} strokeWidth={2.3} />
          <rect x={-65} y={HEAD.y - 32} width={130} height={18} rx={7} fill={L.jacket} stroke={tintInk(L.line, L.jacket)} strokeWidth={2.3} />
          <circle cx={0} cy={HEAD.y - 82} r={12} fill={L.accent} stroke={tintInk(L.line, L.accent)} strokeWidth={2.2} />
        </g>
      ) : null}
      {L.extra === 'helmet' ? (
        <g>
          <path d={`M -68 ${HEAD.y + 8} A 68 68 0 1 1 68 ${HEAD.y + 8} L 54 ${HEAD.y + 28} L -54 ${HEAD.y + 28} Z`} fill={L.accent} stroke={tintInk(L.line, L.accent)} strokeWidth={2.4} />
          <rect x={-52} y={HEAD.y - 24} width={104} height={36} rx={12} fill="#1A2639" opacity={0.75} stroke={L.line} strokeWidth={2.2} />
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
        eyeKind={(L as Partial<Character>).cast?.face?.eyes}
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

// ------------------------------------------------------------------------------------------------ limbs, hands, shoes

type Seg = { root: P; mid: P; end: P };
const sub = (a: P, b: P): P => ({ x: a.x - b.x, y: a.y - b.y });
const addS = (a: P, b: P, k: number): P => ({ x: a.x + b.x * k, y: a.y + b.y * k });
const lerpP = (a: P, b: P, t: number): P => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) });
const nrm = (v: P, fb: P): P => {
  const l = Math.hypot(v.x, v.y);
  return l < 0.5 ? fb : { x: v.x / l, y: v.y / l };
};
const f1 = (v: number) => (Math.abs(v) < 1e-9 ? '0' : v.toFixed(1));
const pathOf = (pts: P[], close: boolean) => pts.map((p, i) => `${i ? 'L' : 'M'} ${f1(p.x)} ${f1(p.y)}`).join(' ') + (close ? ' Z' : '');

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
  return `M ${ax1.toFixed(1)} ${ay1.toFixed(1)} L ${bx1.toFixed(1)} ${by1.toFixed(1)} A ${rb.toFixed(1)} ${rb.toFixed(1)} 0 0 0 ${bx2.toFixed(1)} ${by2.toFixed(1)} L ${ax2.toFixed(1)} ${ay2.toFixed(1)} A ${ra.toFixed(1)} ${ra.toFixed(1)} 0 0 0 ${ax1.toFixed(1)} ${ay1.toFixed(1)} Z`;
};

/**
 * The outline of a limb as ONE continuous tapered shape from its root through the joint to its end: no seam at the
 * elbow or the knee (the outer side turns round the joint, the inner side folds into a crease). `plus` and `minus` are
 * the two sides from root to end, with the same number of points, so a shade band can be cut between them.
 */
const limbShape = (o: Seg, r: [number, number, number], opt: { from?: number; cut?: number; endFlat?: number; rootFlat?: number } = {}) => {
  let root = o.root;
  let r0 = r[0];
  const r1 = r[1];
  let r2 = r[2];
  let end = o.end;
  if (opt.from) {
    root = lerpP(o.root, o.mid, opt.from);
    r0 = lerp(r0, r1, opt.from);
  }
  if (opt.cut) {
    const L = Math.hypot(end.x - o.mid.x, end.y - o.mid.y);
    const t = Math.max(0, 1 - opt.cut / Math.max(1e-3, L));
    end = lerpP(o.mid, end, t);
    r2 = lerp(r1, r2, t);
  }
  const mid = o.mid;
  const d1 = nrm(sub(mid, root), nrm(sub(end, mid), { x: 0, y: 1 }));
  const d2 = nrm(sub(end, mid), d1);
  const n1 = { x: -d1.y, y: d1.x };
  const n2 = { x: -d2.y, y: d2.x };
  const cross = d1.x * d2.y - d1.y * d2.x;
  const dot = d1.x * d2.x + d1.y * d2.y;
  const innerSide: 1 | -1 = cross > 0 ? 1 : -1;
  const bent = Math.abs(cross) > 0.04 || dot < 0;
  const side = (s: 1 | -1): P[] => {
    const A = addS(root, n1, s * r0);
    const B = addS(mid, n1, s * r1);
    const Cc = addS(mid, n2, s * r1);
    const D = addS(end, n2, s * r2);
    // the upper part swells a little (a muscle, cloth over it)
    const ctrl = addS(lerpP(A, B, 0.45), n1, s * r0 * 0.07);
    const up = [0, 0.25, 0.5, 0.75, 1].map((t) => ({ x: (1 - t) * (1 - t) * A.x + 2 * (1 - t) * t * ctrl.x + t * t * B.x, y: (1 - t) * (1 - t) * A.y + 2 * (1 - t) * t * ctrl.y + t * t * B.y }));
    let join: P[];
    if (!bent) join = [lerpP(B, Cc, 0.25), lerpP(B, Cc, 0.5), lerpP(B, Cc, 0.75)];
    else if (s === innerSide) {
      // the crease: where the two offset lines cross, softened
      const den = (B.x - A.x) * (D.y - Cc.y) - (B.y - A.y) * (D.x - Cc.x);
      let X = lerpP(B, Cc, 0.5);
      if (Math.abs(den) > 1e-6) {
        const t = ((Cc.x - A.x) * (D.y - Cc.y) - (Cc.y - A.y) * (D.x - Cc.x)) / den;
        const cand = { x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t };
        if (Math.hypot(cand.x - mid.x, cand.y - mid.y) < r1 * 2.6 && t > 0.2) X = cand;
      }
      const P1 = lerpP(X, up[3]!, 0.35);
      const P2 = lerpP(X, D, Math.min(0.35, (r1 * 0.9) / Math.max(1, Math.hypot(D.x - X.x, D.y - X.y))));
      up[4] = P1;
      join = [lerpP(P1, X, 0.6), lerpP(X, X, 0), lerpP(X, P2, 0.6)];
      return [...up, ...join, P2, lerpP(P2, D, 0.5), D];
    } else {
      // the outer side turns round the joint
      const a0 = Math.atan2(s * n1.y, s * n1.x);
      let da = Math.atan2(s * n2.y, s * n2.x) - a0;
      while (da > Math.PI) da -= 2 * Math.PI;
      while (da < -Math.PI) da += 2 * Math.PI;
      join = [0.25, 0.5, 0.75].map((t) => ({ x: mid.x + Math.cos(a0 + da * t) * r1, y: mid.y + Math.sin(a0 + da * t) * r1 }));
    }
    return [...up, ...join, Cc, lerpP(Cc, D, 0.5), D];
  };
  const plus = side(1);
  const minus = side(-1);
  const ef = opt.endFlat ?? 1;
  const rf = opt.rootFlat ?? 1;
  const capEnd = (from: 1 | -1): P[] =>
    [1, 2, 3, 4, 5, 6, 7].map((i) => {
      const ph = (i / 8) * Math.PI;
      return { x: end.x + from * n2.x * r2 * Math.cos(ph) + d2.x * r2 * ef * Math.sin(ph), y: end.y + from * n2.y * r2 * Math.cos(ph) + d2.y * r2 * ef * Math.sin(ph) };
    });
  const capRoot = (from: 1 | -1): P[] =>
    [1, 2, 3, 4, 5, 6, 7].map((i) => {
      const ph = (i / 8) * Math.PI;
      return { x: root.x + from * n1.x * r0 * Math.cos(ph) - d1.x * r0 * rf * Math.sin(ph), y: root.y + from * n1.y * r0 * Math.cos(ph) - d1.y * r0 * rf * Math.sin(ph) };
    });
  const closed = [...plus, ...capEnd(1), ...[...minus].reverse(), ...capRoot(-1)];
  return { plus, minus, capEnd, capRoot, closed, root, mid, end, d1, d2, n1, n2, r0, r1, r2 };
};
type LimbGeo = ReturnType<typeof limbShape>;

/** The ink of a limb whose root is inside the torso: the outer side from the root, the inner side from the armpit. */
const openInk = (g: LimbGeo, center: P, skip = 2): string => {
  const dPlus = Math.hypot(g.plus[0]!.x - center.x, g.plus[0]!.y - center.y);
  const dMinus = Math.hypot(g.minus[0]!.x - center.x, g.minus[0]!.y - center.y);
  const plusInner = dPlus < dMinus;
  const outer = plusInner ? g.minus : g.plus;
  const inner = plusInner ? g.plus : g.minus;
  const pts = [...outer, ...g.capEnd(plusInner ? -1 : 1), ...[...inner].reverse().slice(0, inner.length - skip)];
  return pathOf(pts, false);
};

type Paint = {
  fill: string;
  shade: string;
  line: string;
  /** a band at the end of the limb: a rib cuff, a shirt cuff, a rolled trouser hem */
  cuff?: { color: string; len: number; rib?: boolean; wide?: number };
  /** a stripe down the side */
  stripe?: string;
  /** a pressed crease down the front of a trouser leg */
  crease?: boolean;
};

/** The paint of the light: the shade side of a limb (away from the upper-left light) and a thin rim on the lit side. */
const shadeSideOf = (g: LimbGeo): 1 | -1 => (g.n1.x + g.n1.y * 0.6 >= 0 ? 1 : -1);

const LimbDraw: React.FC<{ g: LimbGeo; p: Paint; open?: P | null; ink?: boolean }> = ({ g, p, open, ink = true }) => {
  const ss = shadeSideOf(g);
  const sh = ss > 0 ? g.plus : g.minus;
  const lit = ss > 0 ? g.minus : g.plus;
  const band = [...sh, ...[...sh].reverse().map((q, i, arr) => lerpP(q, lit[arr.length - 1 - i]!, 0.38))];
  const rim = lit.slice(1, -1).map((q, i) => lerpP(q, sh[i + 1]!, 0.14));
  return (
    <g>
      <path d={pathOf(g.closed, true)} fill={p.fill} />
      <path d={pathOf(band, true)} fill={p.shade} opacity={0.68} />
      <path d={pathOf(rim, false)} stroke="#FFF5DC" strokeWidth={2.4} strokeLinecap="round" fill="none" opacity={0.42} />
      {p.crease ? <path d={pathOf([lerpP(g.root, g.mid, 0.3), g.mid, lerpP(g.mid, g.end, 0.8)], false)} stroke={p.line} strokeWidth={1.3} fill="none" opacity={0.22} strokeLinecap="round" /> : null}
      {p.stripe ? <path d={pathOf(lit.map((q, i) => lerpP(q, sh[i]!, 0.2)), false)} stroke={p.stripe} strokeWidth={Math.max(2.5, g.r1 * 0.32)} fill="none" strokeLinecap="round" strokeLinejoin="round" /> : null}
      {ink ? <path d={open ? openInk(g, open) : pathOf(g.closed, true)} fill="none" stroke={p.line} strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" /> : null}
    </g>
  );
};

/** A band (cuff, hem, short sleeve) from fraction t0 to t1 of one segment, slightly wider than the limb. */
const bandShape = (a: P, b: P, ra: number, rb: number, flat = 0.35): LimbGeo => {
  const m = lerpP(a, b, 0.5);
  return limbShape({ root: a, mid: m, end: b }, [ra, (ra + rb) / 2, rb], { endFlat: flat, rootFlat: flat });
};

export type TwoHandProp = {
  node: React.ReactNode;
  width?: number;
  y?: number;
  dist?: number;
  handKind?: HandKind;
  level?: boolean;
};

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
  twoHandProp?: TwoHandProp;
  children?: React.ReactNode;
};

/** Same pose and slots as <Hero>, plus `body`, `headShape`, `build`, `f`/`t` auto-blink, `blanket`, and `twoHandProp`. */
export const Person: React.FC<PersonProps> = ({ pose, body, headShape, build, f, t, blanket, look = LOOKS.pipHood as Look, shadow = 1, rimId = '', headGear, torsoGear, handLProp, handRProp, twoHandProp, children }) => {
  const c = (look as Partial<Character>).cast;
  const b: Body = resolveBodyOf(body, c, build);
  const fr = torsoFrameOf(pose.yaw, b);
  const m = fr.m;
  const view = viewOf(pose.yaw);
  let effPose: PersonPose = pose;
  let twoHandObj: { center: P; rot: number; over: boolean } | null = null;
  if (twoHandProp) {
    const isPalmUnder = twoHandProp.handKind === 'palm-under';
    const objDist = twoHandProp.dist ?? (isPalmUnder ? 52 : 46);
    const objW = twoHandProp.width ?? 68;
    const isSeated =
      lapOf(pose, normalizeLimb(pose.legL, true).a) > 0.25 ||
      Math.abs(normalizeLimb(pose.legL, true).a) > 55;
    const objY = twoHandProp.y ?? (isSeated ? -42 : isPalmUnder ? -54 : -58);
    const objX = fr.span(objY).cx + objDist * fr.sinT;
    const spanFactor = isPalmUnder ? 0.34 : 0.44;
    const spanX = objW * spanFactor * Math.max(0.34, Math.abs(fr.cosT));
    const gripY = isPalmUnder ? objY + 9 : objY + 4;
    const anchorL = rot({ x: objX - spanX, y: gripY }, pose.tilt);
    const anchorR = rot({ x: objX + spanX, y: gripY }, pose.tilt);
    const turned = foldYaw(pose.yaw) > 0.25;
    const bendL: 1 | -1 = turned ? (pose.yaw >= 0 ? 1 : -1) : 1;
    const bendR: 1 | -1 = turned ? (pose.yaw >= 0 ? 1 : -1) : -1;
    const solvedL = ikArmOf(pose, toWorld(pose, anchorL), 'L', b, bendL);
    const solvedR = ikArmOf(pose, toWorld(pose, anchorR), 'R', b, bendR);
    const thKind: HandKind = twoHandProp.handKind ?? 'grip';
    effPose = {
      ...pose,
      armL: solvedL,
      armR: solvedR,
      handL: thKind,
      handR: thKind,
    };
    twoHandObj = {
      center: rot({ x: objX, y: objY }, pose.tilt),
      rot: twoHandProp.level === false ? pose.tilt : 0,
      over: view !== 'back' && (Boolean(pose.armsOver) || objY < m.chinY + 15),
    };
  }
  const j = jointsOf(effPose, b);
  const L = look;
  const legLen = b.thigh + b.shin;
  const headShapeKind: HeadShape = headShape ?? c?.headShape ?? 'round';
  const autoBlink = autoBlinkOf(f ?? t, pose.expr, `${L.hair}|${L.jacket}|${L.skin}|${c?.hairStyle ?? L.extra ?? ''}`);
  // the head is drawn untilted in its own space: the body's tilt is applied once, round the hips, by the head group
  const headPose = { ...(autoBlink > pose.blink ? { ...pose, blink: autoBlink } : pose), tilt: 0 };
  // what the clothes are: a cast character's garments, or a rig look (a jacket and trousers of the limb colour)
  const cl: CastData =
    c ??
    ({
      hairStyle: L.extra ?? 'tuft',
      newHair: false,
      face: { eyes: 'round', brows: 'none', nose: 'none', marks: 'none', facial: 'none' },
      top: { id: 'jacket', color: L.jacket, shade: L.jacketShade },
      legs: { id: 'pants', color: L.limb === L.skin ? darken(L.jacket, 0.7) : L.limb, shade: darken(L.limb === L.skin ? darken(L.jacket, 0.7) : L.limb, 0.8) },
      feet: { id: 'sneakers', color: L.shoe, shade: darken(L.shoe, 0.8) },
    } as CastData);
  const ink = L.line;
  const skinInk = tintInk(ink, L.skin);
  // ---- paints of the sleeves and the trouser legs
  const sleeveG = cl.over && cl.over.id !== 'apron' ? cl.over : cl.top;
  const bareArms = !(cl.over && cl.over.id !== 'apron') && (cl.top.id === 'tshirt' || cl.top.id === 'dress');
  const armR3 = (w: number, bare: boolean): [number, number, number] => (bare ? [w * 0.92, w * 0.8, w * 0.66] : [w * ARM_RADII[0], w * ARM_RADII[1], w * ARM_RADII[2]]);
  const legBare = cl.legs.id === 'shorts' || cl.legs.id === 'skirt' || cl.legs.id === 'dress';
  const legR3 = (w: number, bare: boolean): [number, number, number] => (bare ? [w * 1.0, w * 0.76, w * 0.56] : [w * LEG_RADII[0], w * LEG_RADII[1], w * LEG_RADII[2]]);
  const torsoCenter: P = { x: fr.span(-0.6 * m.S).cx, y: -0.55 * m.S };
  const farK = 0.86;
  const paintOf = (color: string, shade: string, far: boolean): Paint => ({
    fill: far ? darken(color, farK) : color,
    shade: far ? darken(shade, farK) : shade,
    line: tintInk(ink, color),
  });
  const armPaint = sleeveG;
  const limb = (o: Seg, w: number, sleeve = false, _paint?: unknown, far = false) => {
    if (sleeve) {
      const g = limbShape(o, armR3(w, bareArms), {});
      const open = !far && foldYaw(pose.yaw) < 0.18 ? rot(torsoCenter, pose.tilt) : null;
      if (bareArms) {
        const skinP = paintOf(L.skin, L.skinShade, far);
        skinP.line = skinInk;
        const top = cl.over && cl.over.id !== 'apron' ? cl.over : cl.top;
        const sp = paintOf(top.color, top.shade, far);
        const r = armR3(w, false);
        const sl = bandShape(o.root, lerpP(o.root, o.mid, 0.5), r[0] + 1, lerp(r[0], r[1], 0.5) + 1.2, 0.3);
        return (
          <g>
            <LimbDraw g={g} p={skinP} open={open} />
            <LimbDraw g={sl} p={sp} open={open} />
          </g>
        );
      }
      const p = paintOf(sleeveG.color, sleeveG.shade, far);
      const r = armR3(w, false);
      const cuffLen = Math.min(12, Math.hypot(o.end.x - o.mid.x, o.end.y - o.mid.y) * 0.22);
      const cuffA = addS(o.end, g.d2, -cuffLen);
      const ribbed = sleeveG.id === 'sweater' || sleeveG.id === 'hoodie' || sleeveG.id === 'blazer';
      const cuff = bandShape(cuffA, o.end, r[2] + 0.6, r[2] + 0.2, 0.3);
      const cp = paintOf(ribbed ? sleeveG.shade : sleeveG.color, darken(sleeveG.shade, 0.92), far);
      return (
        <g>
          <LimbDraw g={g} p={p} open={open} />
          <LimbDraw g={cuff} p={cp} />
          {ribbed
            ? [0.2, 0.4, 0.6, 0.8].map((k) => {
                const q = lerpP(cuffA, o.end, k);
                return <path key={k} d={pathOf([addS(q, g.n2, r[2] * 0.8), addS(q, g.n2, -r[2] * 0.8)], false)} stroke={cp.line} strokeWidth={1.1} opacity={0.4} />;
              })
            : null}
        </g>
      );
    }
    // a leg: trousers end above the shoe, bare legs go down into it
    const bare = legBare;
    const g = limbShape(o, legR3(w, bare), { cut: bare ? 3 : 7, endFlat: bare ? 0.6 : 0.3 });
    const lp = bare ? { ...paintOf(L.skin, L.skinShade, far), line: skinInk } : { ...paintOf(cl.legs.color, cl.legs.shade, far), stripe: cl.legs.accent ? (far ? darken(cl.legs.accent, farK) : cl.legs.accent) : undefined, crease: cl.legs.id === 'pants' };
    const nodes: React.ReactNode[] = [<LimbDraw key="l" g={g} p={lp} />];
    if (!bare && (cl.legs.id === 'jeans' || cl.legs.id === 'joggers')) {
      const L2 = Math.hypot(g.end.x - o.mid.x, g.end.y - o.mid.y);
      const hl = Math.min(8, L2 * 0.25);
      const a = addS(g.end, g.d2, -hl);
      const roll = cl.legs.id === 'jeans';
      const hp = paintOf(roll ? mixHex(cl.legs.color, '#FFFFFF', 0.22) : cl.legs.shade, cl.legs.shade, far);
      nodes.push(<LimbDraw key="h" g={bandShape(a, g.end, g.r2 + (roll ? 1.6 : 0.2), g.r2 + (roll ? 1.6 : -0.8), 0.3)} p={hp} />);
    }
    if (cl.legs.id === 'shorts') {
      const r = legR3(w, false);
      const sp = paintOf(cl.legs.color, cl.legs.shade, far);
      nodes.push(<LimbDraw key="s" g={bandShape(o.root, lerpP(o.root, o.mid, 0.62), r[0], lerp(r[0], r[1], 0.62) + 1, 0.3)} p={sp} />);
    }
    return <g>{nodes}</g>;
  };
  // Split-at-elbow helpers for far arms reaching forward: upper arm draws behind torso/neck, forearm+hand+prop draw in front.
  const upperHalf = (o: Seg, w: number, far: boolean) => {
    const r = armR3(w, bareArms);
    const g = bandShape(o.root, o.mid, r[0], r[1], 1);
    const open = !far && foldYaw(pose.yaw) < 0.18 ? rot(torsoCenter, pose.tilt) : null;
    if (bareArms) {
      const skinP = paintOf(L.skin, L.skinShade, far);
      skinP.line = skinInk;
      const top = cl.over && cl.over.id !== 'apron' ? cl.over : cl.top;
      const sp = paintOf(top.color, top.shade, far);
      const rc = armR3(w, false);
      const sl = bandShape(o.root, lerpP(o.root, o.mid, 0.5), rc[0] + 1, lerp(rc[0], rc[1], 0.5) + 1.2, 0.3);
      return (
        <g>
          <LimbDraw g={g} p={skinP} open={open} />
          <LimbDraw g={sl} p={sp} open={open} />
        </g>
      );
    }
    const p = paintOf(sleeveG.color, sleeveG.shade, far);
    return <LimbDraw g={g} p={p} open={open} />;
  };
  const forearmHalf = (o: Seg, w: number, far: boolean) => {
    const r = armR3(w, bareArms);
    const g = bandShape(o.mid, o.end, r[1], r[2], 1);
    const d1 = nrm(sub(o.mid, o.root), g.d1);
    const d2 = nrm(sub(o.end, o.mid), d1);
    const straight = d1.x * d2.x + d1.y * d2.y > 0.82;
    const midU = rot(o.mid, -pose.tilt);
    const mSpan = fr.span(midU.y);
    const elbowOutside = Math.abs(midU.x - mSpan.cx) > mSpan.e - r[1] * 0.4;
    const openElbow = straight && elbowOutside;
    const openElbowStroke = (line: string) => (
      <path
        d={pathOf([...g.plus, ...g.capEnd(1), ...[...g.minus].reverse()], false)}
        fill="none"
        stroke={line}
        strokeWidth={2.2}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    );
    if (bareArms) {
      const skinP = paintOf(L.skin, L.skinShade, far);
      skinP.line = skinInk;
      return (
        <g>
          <LimbDraw g={g} p={skinP} ink={!openElbow} />
          {openElbow ? openElbowStroke(skinP.line) : null}
        </g>
      );
    }
    const p = paintOf(sleeveG.color, sleeveG.shade, far);
    const rc = armR3(w, false);
    const cuffLen = Math.min(12, Math.hypot(o.end.x - o.mid.x, o.end.y - o.mid.y) * 0.22);
    const cuffA = addS(o.end, g.d2, -cuffLen);
    const ribbed = sleeveG.id === 'sweater' || sleeveG.id === 'hoodie' || sleeveG.id === 'blazer';
    const cuff = bandShape(cuffA, o.end, rc[2] + 0.6, rc[2] + 0.2, 0.3);
    const cp = paintOf(ribbed ? sleeveG.shade : sleeveG.color, darken(sleeveG.shade, 0.92), far);
    return (
      <g>
        <LimbDraw g={g} p={p} ink={!openElbow} />
        {openElbow ? openElbowStroke(p.line) : null}
        <LimbDraw g={cuff} p={cp} />
        {ribbed
          ? [0.2, 0.4, 0.6, 0.8].map((k) => {
              const q = lerpP(cuffA, o.end, k);
              return <path key={k} d={pathOf([addS(q, g.n2, rc[2] * 0.8), addS(q, g.n2, -rc[2] * 0.8)], false)} stroke={cp.line} strokeWidth={1.1} opacity={0.4} />;
            })
          : null}
      </g>
    );
  };
  // A foot follows its shin: toes up when the leg lies out in front (sitting on the ground), the foot laid back behind
  // a folded knee (kneeling), a little heel-and-toe in a walk. Facing the viewer, the feet open outward a little.
  const shoe = (o: { root: P; mid: P; end: P }, side: 1 | -1 = 1) => {
    const f = forward(pose);
    const fy = foldYaw(pose.yaw);
    const turned = Math.min(1, fy / 0.82);
    const shin = (Math.atan2(o.end.x - o.mid.x, o.end.y - o.mid.y) * 180) / Math.PI;
    const rawBack = Math.max(0, Math.min(1, (-f * shin) / 90));
    // Keep crouched feet flatter on the ground plane while still folding feet back when kneeling (|shin| > 60°)
    const back = Math.abs(shin) < 60 ? rawBack * 0.55 : rawBack;
    const turn = (-shin + f * 90 * back) * turned + side * 9 * (1 - turned);
    const dir = fy > 0.2 ? f : side;
    const shoeLength = 0.48 + 0.52 * Math.max(0, Math.min(1, (fy - 0.28) / 0.62));
    const kind = cl.feet.id;
    const col = L.shoe;
    const sline = tintInk(ink, col);
    const S = SOLE;
    const sideView = fy >= 0.34;
    const d = dir;
    const shape = sideView
      ? kind === 'formal'
        ? `M ${-6 * d} -6 C ${-10 * d} -4 ${-10.5 * d} 1 ${-10 * d} 3 L ${-9 * d} ${S} L ${-4 * d} ${S} L ${-3 * d} ${S - 2} L ${24 * d} ${S - 1} Q ${31 * d} ${S - 1} ${30 * d} 2 C ${27 * d} -2 ${18 * d} -3 ${10 * d} -4 Q ${4 * d} -6 ${3 * d} -7 Z`
        : `M ${-7 * d} ${kind === 'boots' ? -24 : -9} C ${-11 * d} -6 ${-11 * d} 1 ${-10 * d} 4 L ${-9 * d} ${S} L ${23 * d} ${S} Q ${29.5 * d} ${S} ${28.5 * d} 1 C ${27.5 * d} -3 ${19 * d} -5 ${11 * d} -6 Q ${5 * d} -8 ${4 * d} ${kind === 'boots' ? -24 : -10} Z`
      : `M -7 ${kind === 'boots' ? -24 : kind === 'formal' ? -6 : -9} L 7 ${kind === 'boots' ? -24 : kind === 'formal' ? -6 : -9} C 9 -5 ${kind === 'formal' ? 10.5 : 11.5} -2 ${kind === 'formal' ? 10.5 : 11.5} 2 Q ${kind === 'formal' ? 10.5 : 11.5} ${S} 7 ${S} L -7 ${S} Q ${kind === 'formal' ? -10.5 : -11.5} ${S} ${kind === 'formal' ? -10.5 : -11.5} 2 C ${kind === 'formal' ? -10.5 : -11.5} -2 -9 -5 -7 -9 Z`;
    const sneaker = kind === 'sneakers';
    return (
      <g transform={`translate(${f1(o.end.x)} ${f1(o.end.y)}) rotate(${f1(turn)})${sideView ? ` scale(${shoeLength.toFixed(3)} 1)` : ` translate(${side * 2} 0)`}`}>
        <path d={shape} fill={col} />
        {/* cel shade on the lower back of the shoe, a soft highlight on the toe */}
        {sideView ? <path d={`M ${-10 * d} 0 L ${24 * d} 0 L ${24 * d} ${S - 1} L ${-9 * d} ${S - 1} Z`} fill="#000" opacity={0.1} /> : <path d={`M 2 -6 C 8 -4 11 -1 11 3 L 11 ${S - 1} L 2 ${S - 1} Z`} fill="#000" opacity={0.1} />}
        {sneaker ? (
          sideView ? (
            <g>
              <path d={`M ${-9.5 * d} ${S - 2.2} L ${26 * d} ${S - 2.2}`} stroke="#F7F4EC" strokeWidth={4.4} />
              <path d={`M ${6 * d} -7.5 L ${9 * d} -3 M ${10 * d} -6.5 L ${13 * d} -2.5 M ${14 * d} -5.5 L ${17 * d} -2`} stroke="#F7F4EC" strokeWidth={1.8} strokeLinecap="round" />
              <path d={`M ${20 * d} -2 Q ${25 * d} -1 ${27 * d} 2`} stroke={sline} strokeWidth={1.4} fill="none" opacity={0.6} />
            </g>
          ) : (
            <g>
              <path d={`M -11 ${S - 2.2} L 11 ${S - 2.2}`} stroke="#F7F4EC" strokeWidth={4.4} />
              <path d={`M -4 -6 L 4 -6 M -4.5 -3 L 4.5 -3`} stroke="#F7F4EC" strokeWidth={1.8} strokeLinecap="round" />
            </g>
          )
        ) : null}
        {kind === 'formal' && sideView ? <path d={`M ${2 * d} -5 Q ${12 * d} -2 ${26 * d} 0`} stroke="#FFFFFF" strokeWidth={1.6} fill="none" opacity={0.25} strokeLinecap="round" /> : null}
        <path d={shape} fill="none" stroke={sline} strokeWidth={2.2} strokeLinejoin="round" />
      </g>
    );
  };
  // A cartoon hand with four fingers. Drawn along the forearm, wrist at (0, 0), palm round (0, 10) where held things go.
  // The thumb is on the side that faces forward (toward the viewer from the front, toward where the person faces when
  // turned), worked out in screen space so it stays right whichever way the forearm points.
  const hand = (o: { mid: P; end: P }, side: 1 | -1, kindIn: HandKind, prop?: React.ReactNode) => {
    const ang = (Math.atan2(o.end.x - o.mid.x, o.end.y - o.mid.y) * 180) / Math.PI;
    const sx = foldYaw(pose.yaw) >= 0.22 ? forward(pose) : side;
    const ar = rad(ang);
    const tS: 1 | -1 = sx * Math.cos(ar) + 0.6 * Math.sin(ar) >= 0 ? 1 : -1;
    const kind: HandKind = prop && (kindIn === 'open' || kindIn === 'fist' || !kindIn) ? 'grip' : kindIn ?? 'open';
    const hc = L.hand;
    const hl = skinInk;
    const st = { stroke: hl, strokeWidth: 2.0, strokeLinejoin: 'round' as const };
    const cap = (a: P, bb: P, r: number) => taperedSeg(a, bb, r, r * 0.92);
    // up on the screen, in the hand's own space (for a thumb up)
    const upL = { x: Math.sin(ar), y: -Math.cos(ar) };
    const fingerLens = [27, 28.5, 27, 23.5];
    const fingers = (spread: number, y0 = 12) =>
      fingerLens.map((len, i) => {
        const x = tS * (7.2 - i * 4.8);
        return cap({ x: x * 0.92, y: y0 }, { x: x * (1 + spread), y: len + spread * 4 }, 2.75);
      });
    const PALM = 'M -8.5 0 C -10.5 4 -11 9 -10.5 14 Q 0 16.5 10.5 14 C 11 9 10.5 4 8.5 0 Z';
    const BLOCK = 'M -10 0 Q -11.2 10 -9.6 19 Q 0 22.5 9.6 19 Q 11.2 10 10 0 Z';
    const sep = (spread: number) =>
      [0, 1, 2].map((i) => {
        const x = tS * (7.2 - (i + 0.5) * 4.8);
        const yEnd = Math.min(fingerLens[i]!, fingerLens[i + 1]!) - 2 + spread * 4;
        return <path key={i} d={`M ${f1(x * 0.95)} 15 L ${f1(x * (1 + spread))} ${f1(yEnd)}`} stroke={hl} strokeWidth={1.3} strokeLinecap="round" opacity={0.75} />;
      });
    const knuckles = [-5, 0, 5].map((x) => <path key={x} d={`M ${x} 13.5 L ${x} 20`} stroke={hl} strokeWidth={1.4} strokeLinecap="round" opacity={0.6} />);
    let drawn: React.ReactNode;
    if (kind === 'open' || kind === 'palm') {
      const spread = kind === 'palm' ? 0.14 : 0.02;
      const thumb = kind === 'palm' ? cap({ x: tS * 8, y: 5 }, { x: tS * 17, y: 11 }, 3.4) : cap({ x: tS * 8, y: 4 }, { x: tS * 12.5, y: 15 }, 3.3);
      const fs = fingers(spread);
      drawn = (
        <g>
          <g fill={hl} stroke={hl} strokeWidth={2.2} strokeLinejoin="round">
            <path d={PALM} />
            {fs.map((d, i) => <path key={i} d={d} />)}
          </g>
          <g fill={hc}>
            <path d={PALM} />
            {fs.map((d, i) => <path key={i} d={d} />)}
          </g>
          {sep(spread)}
          <path d={`M ${-tS * 2} 2 Q ${-tS * 9} 6 ${-tS * 9} 13 L ${-tS * 4} 13 Z`} fill={L.skinShade} opacity={0.55} />
          {kind === 'palm' ? <path d={`M ${-tS * 5} 7 Q 0 11 ${tS * 6} 5`} stroke={hl} strokeWidth={1.3} fill="none" opacity={0.5} strokeLinecap="round" /> : null}
          <path d={thumb} fill={hc} {...st} />
        </g>
      );
    } else if (kind === 'point') {
      drawn = (
        <g>
          <path d={cap({ x: tS * 5.5, y: 12 }, { x: tS * 5.8, y: 34 }, 3)} fill={hc} {...st} />
          <path d="M -9 0 Q -10.4 9 -8.8 17.5 Q 0 20.5 8.8 17.5 Q 10.4 9 9 0 Z" fill={hc} {...st} />
          {[-tS * 3.5, -tS * 0.5].map((x) => <path key={x} d={`M ${x} 12.5 L ${x} 18.5`} stroke={hl} strokeWidth={1.4} strokeLinecap="round" opacity={0.6} />)}
          <path d={cap({ x: tS * 9.5, y: 4 }, { x: tS * 1, y: 9.5 }, 3.3)} fill={hc} {...st} />
        </g>
      );
    } else if (kind === 'grip') {
      drawn = (
        <g>
          <path d="M -9 0 Q -11 7 -10.4 13 L 10.4 13 Q 11 7 9 0 Z" fill={hc} {...st} />
          {prop}
          <path d="M -10.6 5.5 Q -11.4 13 -9.4 19 Q 0 22 9.4 19 Q 11.4 13 10.6 5.5 Q 0 8.5 -10.6 5.5 Z" fill={hc} {...st} />
          {[-5, 0, 5].map((x) => <path key={x} d={`M ${x} 9 L ${x} 20`} stroke={hl} strokeWidth={1.3} strokeLinecap="round" opacity={0.65} />)}
          <path d={cap({ x: tS * 10, y: 3 }, { x: tS * 3, y: 9 }, 3.2)} fill={hc} {...st} />
        </g>
      );
    } else if (kind === 'pinch') {
      // Palm & tucked lower fingers behind the object; clean thumb + curled index pinching from the near side
      drawn = (
        <g>
          <path d="M -8.5 0 C -10.2 5 -10.2 10.5 -8.8 14.5 Q 0 17 8.8 14.5 C 10.2 10.5 10.2 5 8.5 0 Z" fill={hc} {...st} />
          <path d={`M ${-tS * 9.2} 11 Q ${-tS * 9.8} 17.5 ${-tS * 6.5} 20.5 Q ${-tS * 1.5} 21.8 ${tS * 1.5} 18.5 L ${tS * 1.5} 12 Z`} fill={hc} {...st} />
          <path d={`M ${-tS * 6.2} 13.5 L ${-tS * 5.8} 19.5 M ${-tS * 2.5} 13.5 L ${-tS * 2.2} 19.8`} stroke={hl} strokeWidth={1.25} strokeLinecap="round" opacity={0.6} />
          <path d={`M ${-tS * 3} 3 Q ${-tS * 9} 7 ${-tS * 8.8} 15 L ${-tS * 4.5} 15 Z`} fill={L.skinShade} opacity={0.45} />
          {prop}
          <path d={cap({ x: tS * 7.2, y: 9.2 }, { x: tS * 1.4, y: 16.4 }, 2.55)} fill={hc} {...st} />
          <path d={cap({ x: tS * 9.6, y: 3.4 }, { x: tS * 2.6, y: 11.4 }, 2.9)} fill={hc} {...st} />
        </g>
      );
    } else if (kind === 'cradle') {
      // Open supporting palm & 4 soft fingers BEHIND the object (phones/books stay 100% legible), neat thumb on near edge
      const cLens = [23.5, 25, 23.5, 20.5];
      const cfs = cLens.map((len, i) => {
        const x = tS * (7.0 - i * 4.7);
        return cap({ x: x * 0.92, y: 11.5 }, { x: x * 1.06, y: len }, 2.65);
      });
      drawn = (
        <g>
          <g fill={hl} stroke={hl} strokeWidth={2.2} strokeLinejoin="round">
            <path d={PALM} />
            {cfs.map((d, i) => <path key={i} d={d} />)}
          </g>
          <g fill={hc}>
            <path d={PALM} />
            {cfs.map((d, i) => <path key={i} d={d} />)}
          </g>
          {[0, 1, 2].map((i) => {
            const x = tS * (7.0 - (i + 0.5) * 4.7);
            const yEnd = Math.min(cLens[i]!, cLens[i + 1]!) - 2;
            return <path key={i} d={`M ${f1(x * 0.94)} 14.5 L ${f1(x * 1.04)} ${f1(yEnd)}`} stroke={hl} strokeWidth={1.25} strokeLinecap="round" opacity={0.7} />;
          })}
          <path d={`M ${-tS * 2} 2 Q ${-tS * 9} 6 ${-tS * 9} 13 L ${-tS * 4} 13 Z`} fill={L.skinShade} opacity={0.5} />
          {prop}
          <path d={cap({ x: tS * 10.4, y: 4.2 }, { x: tS * 4.8, y: 12.2 }, 3.0)} fill={hc} {...st} />
        </g>
      );
    } else if (kind === 'handle') {
      // Back of hand behind handle bar at (0, 10); compact curled fingers + hooking thumb wrapping ONLY the handle
      drawn = (
        <g>
          <path d="M -8.6 0 C -10.2 5 -10 9.5 -9 13 L 9 13 C 10 9.5 10.2 5 8.6 0 Z" fill={hc} {...st} />
          {prop}
          <path d="M -9.2 6.5 Q -10.2 11.2 -8.2 15.6 Q 0 17.6 8.2 15.6 Q 10.2 11.2 9.2 6.5 Q 0 8.5 -9.2 6.5 Z" fill={hc} {...st} />
          <path d="M -7.5 12 Q 0 14.5 7.5 12 Q 7 15 0 16.4 Q -7 15 -7.5 12 Z" fill={L.skinShade} opacity={0.45} />
          {[-4.2, 0, 4.2].map((x) => <path key={x} d={`M ${x} 8.6 L ${x} 16`} stroke={hl} strokeWidth={1.25} strokeLinecap="round" opacity={0.65} />)}
          <path d={cap({ x: tS * 9.5, y: 2.5 }, { x: tS * 2.4, y: 7.4 }, 2.9)} fill={hc} {...st} />
        </g>
      );
    } else if (kind === 'palm-under') {
      // Flattened open palm & extended fingers drawn UNDERNEATH the prop (tray/plate rests cleanly on top)
      const ox = -upL.x * 4.2;
      const oy = Math.max(0, -upL.y * 2.8);
      const uPalm = `M -7.6 0 C ${f1(-9 + ox * 0.5)} 5 ${f1(-9.4 + ox)} 10 ${f1(-7.6 + ox)} 15.2 Q ${f1(ox)} 18 ${f1(7.8 + ox)} 15.2 C ${f1(9.4 + ox)} 10 ${f1(8.6 + ox * 0.5)} 5 7.6 0 Z`;
      const uLens = [21.5, 24, 23, 19.5];
      const ufs = uLens.map((len, i) => {
        const fx = tS * (6.0 - i * 4.1);
        return cap({ x: fx * 0.86 + ox, y: 12 + oy }, { x: fx * 1.12 + ox * 1.15, y: len + oy }, 2.4);
      });
      const uThumb = cap({ x: tS * 7.6 + ox * 0.4, y: 5 }, { x: tS * 12.6 + ox * 0.9, y: 14 + oy }, 2.75);
      drawn = (
        <g>
          <g fill={hl} stroke={hl} strokeWidth={3.1} strokeLinejoin="round">
            <path d={uPalm} />
            {ufs.map((d, i) => <path key={i} d={d} />)}
          </g>
          <g fill={hc}>
            <path d={uPalm} />
            {ufs.map((d, i) => <path key={i} d={d} />)}
          </g>
          {[0, 1, 2].map((i) => {
            const fx = tS * (6.0 - (i + 0.5) * 4.1);
            const yEnd = Math.min(uLens[i]!, uLens[i + 1]!) - 2 + oy;
            return <path key={i} d={`M ${f1(fx * 0.9 + ox)} ${f1(14 + oy)} L ${f1(fx * 1.08 + ox * 1.12)} ${f1(yEnd)}`} stroke={hl} strokeWidth={1.2} strokeLinecap="round" opacity={0.65} />;
          })}
          <path d={`M ${f1(-tS * 2 + ox * 0.5)} 3 Q ${f1(-tS * 8 + ox)} 8 ${f1(-tS * 7.2 + ox)} 15 L ${f1(-tS * 3 + ox)} 15 Z`} fill={L.skinShade} opacity={0.5} />
          <path d={uThumb} fill={hc} {...st} />
          {prop}
        </g>
      );
    } else if (kind === 'pocket') {
      // Clean tucked wrist disappearing into a crisp curved pocket opening (no dangling fingers)
      drawn = (
        <g>
          <path d="M -7.4 0 L -5.8 7.5 Q 0 9.4 5.8 7.5 L 7.4 0 Z" fill={hc} {...st} />
          <path d="M -12.5 7.2 Q 0 11.4 12.5 7.2 Q 0 9.2 -12.5 7.2 Z" fill={ink} opacity={0.34} />
          <path d="M -13.5 6.6 Q 0 11.2 13.5 6.6" fill="none" stroke={ink} strokeWidth={3} strokeLinecap="round" />
        </g>
      );
    } else {
      // a closed fist; 'thumb' lifts the thumb out of it, pointing up on the screen
      drawn = (
        <g>
          {kind === 'thumb' ? <path d={cap({ x: tS * 6, y: 6 }, { x: tS * 6 + upL.x * 15, y: 6 + upL.y * 15 }, 3.6)} fill={hc} {...st} /> : null}
          <path d={BLOCK} fill={hc} {...st} />
          {knuckles}
          <path d={`M ${-tS * 2} 2 Q ${-tS * 9.5} 6 ${-tS * 9.5} 16 L ${-tS * 5} 17 Z`} fill={L.skinShade} opacity={0.5} />
          {kind === 'thumb' ? null : <path d={cap({ x: tS * 10, y: 4 }, { x: -tS * 1, y: 10.5 }, 3.4)} fill={hc} {...st} />}
        </g>
      );
    }
    const embedsProp = kind === 'grip' || kind === 'pinch' || kind === 'cradle' || kind === 'handle' || kind === 'palm-under';
    return (
      <g transform={`translate(${f1(o.end.x)} ${f1(o.end.y)}) rotate(${f1(-ang)}) scale(0.9)`}>
        {drawn}
        {embedsProp ? null : prop}
      </g>
    );
  };
  // ---- the torso: one frame for the body, the clothes, and (old torso space, -118..0) the torso gear
  const chestSec = fr.section(-0.72 * m.S);
  const wk = Math.hypot(fr.cosT, (chestSec.d / chestSec.w) * fr.sinT);
  const gearT = `translate(${f1((chestSec.cz + chestSec.d * 0.55) * fr.sinT)} 0) scale(${(wk * m.wsh) / 43} ${(m.S / 110) * 1.03})`;
  const legacyGear = !c ? (
    <g>
      {L.extra === 'suit' || L.accessory === 'tie' ? (
        <g>
          <path d="M -20 -118 L 0 -64 L 20 -118 Z" fill="#EDE8DE" />
          <path d="M -6 -114 L 6 -114 L 8 -102 L 4 -70 L 0 -62 L -4 -70 L -8 -102 Z" fill={L.accent} />
          <path d="M -22 -118 L 0 -64 M 22 -118 L 0 -64" stroke={L.line} strokeWidth={3.4} />
        </g>
      ) : null}
      {L.accessory === 'scarf' ? (
        <g>
          <path d="M -36 -116 Q 0 -100 36 -116 L 34 -100 Q 0 -86 -34 -100 Z" fill={L.accent} stroke={L.line} strokeWidth={3.2} />
          <path d="M 12 -102 L 20 -58 L 6 -56 L 2 -100 Z" fill={L.accent} stroke={L.line} strokeWidth={3.2} />
        </g>
      ) : null}
      {L.accessory === 'badge' ? (
        <g transform="translate(20 -84)">
          <rect x={-9} y={-11} width={18} height={22} rx={3} fill="#F4F6F8" stroke={L.line} strokeWidth={2.6} />
          <rect x={-6} y={-7} width={12} height={5} fill={L.accent} />
        </g>
      ) : null}
    </g>
  ) : null;
  const gearNode = fr.front >= 0.5 && (torsoGear || legacyGear) ? <g transform={gearT}>{legacyGear}{torsoGear}</g> : null;
  const torso = (
    <g transform={`rotate(${pose.tilt})`}>
      <OutfitTorso fr={fr} c={cl} line={ink} accent={L.accent} skin={L.skin} gear={gearNode} />
    </g>
  );
  // ---- the neck, a little forward of the shoulders in profile, with the shadow of the chin
  const neckX = fr.span(m.neckY).cx;
  const neck = (
    <g transform={`rotate(${pose.tilt})`}>
      <path d={`M ${f1(neckX - m.neckW)} ${f1(m.neckY + 8)} L ${f1(neckX - m.neckW * 0.9)} ${f1(m.chinY - 10)} L ${f1(neckX + m.neckW * 0.9)} ${f1(m.chinY - 10)} L ${f1(neckX + m.neckW)} ${f1(m.neckY + 8)} Z`} fill={L.skin} />
      <path d={`M ${f1(neckX + m.neckW * 0.15)} ${f1(m.chinY - 6)} L ${f1(neckX + m.neckW * 0.9)} ${f1(m.chinY - 6)} L ${f1(neckX + m.neckW)} ${f1(m.neckY + 8)} L ${f1(neckX + m.neckW * 0.3)} ${f1(m.neckY + 8)} Z`} fill={L.skinShade} opacity={0.7} />
      <ellipse cx={neckX} cy={m.chinY + 1} rx={m.neckW * 1.05} ry={5 * (m.S / 110)} fill={darken(L.skinShade, 0.88)} opacity={0.75} />
      <path d={`M ${f1(neckX - m.neckW)} ${f1(m.neckY + 8)} L ${f1(neckX - m.neckW * 0.9)} ${f1(m.chinY - 4)} M ${f1(neckX + m.neckW * 0.9)} ${f1(m.chinY - 4)} L ${f1(neckX + m.neckW)} ${f1(m.neckY + 8)}`} stroke={skinInk} strokeWidth={2.1} strokeLinecap="round" fill="none" />
    </g>
  );
  // hair and face parts turn with the head: mirrored in a left profile, slid a little at three-quarter
  const hairView: 'front' | 'profile' | 'back' = view === 'profile' ? 'profile' : view === 'back' ? 'back' : 'front';
  const headT = `rotate(${pose.headTilt} 0 ${HEAD.y + 40})${view === 'profile' && pose.yaw < 0 ? ' scale(-1 1)' : ''}`;
  // the head sits on the neck, about a fifth of the height: placed and scaled round its own centre, tilted with the body
  const hp = headPlacementOf(b);
  const headScale = hp.k;
  const headPlace = `rotate(${pose.tilt}) translate(${f1(neckX)} ${f1(hp.dy)}) translate(0 ${HEAD.y}) scale(${headScale.toFixed(4)}) translate(0 ${-HEAD.y})`;
  const headShapeT =
    headShapeKind === 'oval'
      ? ` translate(0 ${HEAD.y}) scale(0.95 1.05) translate(0 ${-HEAD.y})`
      : headShapeKind === 'narrow'
        ? ` translate(0 ${HEAD.y}) scale(0.91 1.03) translate(0 ${-HEAD.y})`
        : '';
  // The far arm of a turned body hangs behind the torso: its hand used to stick out under the jacket, a pale blob between
  // the legs (seen on every three-quarter adult, 2026-11-12). Behind the body and empty, it is not drawn; never hide props.
  const farHandHidden = (o: typeof j.armL, prop?: React.ReactNode): boolean => {
    if (prop || twoHandProp) return false;
    if (o.zEnd >= 14) return false;
    const wrist = rot(o.end, -pose.tilt);
    const tipY = wrist.y + 18;
    const spanW = fr.span(Math.min(m.crotchY, Math.max(m.neckY, wrist.y)));
    const spanT = fr.span(Math.min(m.crotchY, Math.max(m.neckY, tipY)));
    const inY = (wrist.y > m.neckY && wrist.y < m.crotchY + 26) || (tipY > m.neckY && tipY < m.crotchY + 26);
    const inX = Math.abs(wrist.x - spanW.cx) < spanW.e + 3 || Math.abs(wrist.x - spanT.cx) < spanT.e + 3;
    return inY && inX;
  };
  // ---- legs: behind the torso, except thighs coming at the camera (seated, crouching, seen from the front or 3/4)
  const maxLap = Math.max(lapOf(pose, normalizeLimb(pose.legL, true).a), lapOf(pose, normalizeLimb(pose.legR, true).a));
  const legFront = (k: 'legL' | 'legR') => maxLap >= 0.3 && lapOf(pose, normalizeLimb(pose[k], true).a) >= 0.22 && j[k].zMid > 8;
  const legNode = (k: 'legL' | 'legR', front: boolean) => {
    const o = j[k];
    const other = k === 'legL' ? j.legR : j.legL;
    const far = o.zAvg < other.zAvg - 1;
    if (!front) return <>{shoe(o, k === 'legL' ? -1 : 1)}{limb(o, b.leg, false, undefined, far)}</>;
    // seen coming at us, the thigh starts at the knee side: its root is behind the lap, under the clothes
    const bare = legBare;
    const g = limbShape(o, legR3(b.leg, bare), { from: 0.45, cut: bare ? 3 : 7, endFlat: bare ? 0.6 : 0.3 });
    const lp = bare ? { ...paintOf(L.skin, L.skinShade, far), line: skinInk } : paintOf(cl.legs.color, cl.legs.shade, far);
    return (
      <>
        {shoe(o, k === 'legL' ? -1 : 1)}
        <LimbDraw g={g} p={lp} open={{ x: g.root.x - g.d1.x * 30, y: g.root.y - g.d1.y * 30 }} />
        {cl.legs.id === 'shorts' ? <LimbDraw g={bandShape(g.root, lerpP(g.root, o.mid, 0.5), g.r0 + 1, g.r1 + 1, 0.3)} p={paintOf(cl.legs.color, cl.legs.shade, far)} open={{ x: g.root.x - g.d1.x * 30, y: g.root.y - g.d1.y * 30 }} /> : null}
      </>
    );
  };
  const frontL = legFront('legL');
  const frontR = legFront('legR');
  const legsBehind = j.legL.zAvg < j.legR.zAvg ? <>{frontL ? null : legNode('legL', false)}{frontR ? null : legNode('legR', false)}</> : <>{frontR ? null : legNode('legR', false)}{frontL ? null : legNode('legL', false)}</>;
  const legsFront = frontL || frontR ? (j.legL.zMid < j.legR.zMid ? <>{frontL ? legNode('legL', true) : null}{frontR ? legNode('legR', true) : null}</> : <>{frontR ? legNode('legR', true) : null}{frontL ? legNode('legL', true) : null}</>) : null;
  const skirtNode =
    cl.legs.id === 'skirt' ? (
      <Skirt fr={fr} knees={[j.legL.mid, j.legR.mid]} color={cl.legs.color} shade={cl.legs.shade} line={ink} />
    ) : cl.legs.id === 'dress' ? (
      // a long dress falls to just above the ankles, and still follows the legs when the person sits
      <Skirt fr={fr} knees={[{ x: lerp(j.legL.mid.x, j.legL.end.x, 0.82) - 8, y: lerp(j.legL.mid.y, j.legL.end.y, 0.82) }, { x: lerp(j.legR.mid.x, j.legR.end.x, 0.82) + 8, y: lerp(j.legR.mid.y, j.legR.end.y, 0.82) }]} color={cl.legs.color} shade={cl.legs.shade} line={ink} />
    ) : null;
  const armBehind = (k: 'armL' | 'armR'): boolean => {
    const o = j[k];
    if (view === 'back') return twoHandProp ? true : o.zAvg < -2;
    if (effPose.armsFront) return false;
    const thresh = effPose[k]?.screen && !twoHandProp ? -18 : -10;
    return o.zRoot < thresh;
  };
  const armSplit = (k: 'armL' | 'armR', behind: boolean): boolean => {
    if (view === 'back' || !behind) return false;
    const o = j[k];
    const hasProp = Boolean(k === 'armL' ? handLProp : handRProp) || Boolean(twoHandProp);
    if (hasProp && o.zEnd > -8) return true;
    // Only split an empty far arm when genuinely lifted/reaching forward (sit lap, type, phone, screen IK) — never idle hanging arms
    const nl = normalizeLimb(effPose[k], false);
    if (nl.screen) return o.zEnd > 4;
    return nl.a + nl.b >= 42 && o.zEnd > 14;
  };
  const armOver = (k: 'armL' | 'armR'): boolean => {
    if (view === 'back') return false;
    if (effPose.armsOver) return true;
    const endU = rot(j[k].end, -pose.tilt);
    return endU.y < m.chinY + 10 && Math.abs(endU.x - neckX) < 62;
  };
  const armLBehind = armBehind('armL');
  const armRBehind = armBehind('armR');
  const armLSplit = armSplit('armL', armLBehind);
  const armRSplit = armSplit('armR', armRBehind);
  const drawArm = (k: 'armL' | 'armR', behind: boolean) => {
    const o = j[k];
    const handSide: 1 | -1 = k === 'armL' ? 1 : -1;
    const hKind = (k === 'armL' ? effPose.handL : effPose.handR) as HandKind;
    const prop = k === 'armL' ? handLProp : handRProp;
    const hideHand = behind && farHandHidden(o, prop);
    return <>{limb(o, b.arm, true, armPaint, behind)}{hideHand ? null : hand(o, handSide, hKind, prop)}</>;
  };
  const drawForearm = (k: 'armL' | 'armR', far: boolean) => {
    const o = j[k];
    const handSide: 1 | -1 = k === 'armL' ? 1 : -1;
    const hKind = (k === 'armL' ? effPose.handL : effPose.handR) as HandKind;
    const prop = k === 'armL' ? handLProp : handRProp;
    return <>{forearmHalf(o, b.arm, far)}{hand(o, handSide, hKind, prop)}</>;
  };
  const isBehindK = (k: 'armL' | 'armR') => (k === 'armL' ? armLBehind : armRBehind);
  const isSplitK = (k: 'armL' | 'armR') => (k === 'armL' ? armLSplit : armRSplit);
  const twoHandObjNode =
    twoHandProp && twoHandObj ? (
      <g transform={`translate(${f1(twoHandObj.center.x)} ${f1(twoHandObj.center.y)})${twoHandObj.rot ? ` rotate(${f1(twoHandObj.rot)})` : ''}`}>
        {twoHandProp.node}
      </g>
    ) : null;
  const behindArmKeys = (['armL', 'armR'] as const).filter(isBehindK).sort((a, bk2) => j[a].zAvg - j[bk2].zAvg);
  const armsBehindNode = (
    <>
      {view === 'back' ? twoHandObjNode : null}
      {behindArmKeys.map((k) => (
        <React.Fragment key={k}>
          {isSplitK(k) ? upperHalf(j[k], b.arm, true) : drawArm(k, true)}
        </React.Fragment>
      ))}
    </>
  );
  const renderFrontArm = (k: 'armL' | 'armR') => (isSplitK(k) ? drawForearm(k, true) : drawArm(k, false));
  let armsFrontNode: React.ReactNode = null;
  let armsOverNode: React.ReactNode = null;
  if (twoHandProp && twoHandObj && view !== 'back') {
    const farK: 'armL' | 'armR' = pose.yaw < 0 ? 'armR' : 'armL';
    const nearK: 'armL' | 'armR' = farK === 'armL' ? 'armR' : 'armL';
    const twoHandAssembly =
      twoHandProp.handKind === 'palm-under' ? (
        <>
          {renderFrontArm(farK)}
          {renderFrontArm(nearK)}
          {twoHandObjNode}
        </>
      ) : Math.abs(pose.yaw) < 0.12 ? (
        <>
          {twoHandObjNode}
          {renderFrontArm('armL')}
          {renderFrontArm('armR')}
        </>
      ) : (
        <>
          {renderFrontArm(farK)}
          {twoHandObjNode}
          {renderFrontArm(nearK)}
        </>
      );
    if (twoHandObj.over) armsOverNode = twoHandAssembly;
    else armsFrontNode = twoHandAssembly;
  } else {
    const visibleFrontKeys = (['armL', 'armR'] as const)
      .filter((k) => !isBehindK(k) || isSplitK(k))
      .sort((a, bk2) => j[a].zAvg - j[bk2].zAvg);
    const bodyFrontKeys = visibleFrontKeys.filter((k) => !armOver(k));
    const headOverKeys = visibleFrontKeys.filter((k) => armOver(k));
    armsFrontNode = bodyFrontKeys.length ? (
      <>{bodyFrontKeys.map((k) => <React.Fragment key={k}>{renderFrontArm(k)}</React.Fragment>)}</>
    ) : null;
    armsOverNode = headOverKeys.length ? (
      <>{headOverKeys.map((k) => <React.Fragment key={k}>{renderFrontArm(k)}</React.Fragment>)}</>
    ) : null;
  }
  const hasLap = !!legsFront;
  return (
    <g>
      {shadow > 0 ? <ellipse cx={pose.x} cy={pose.y + (legLen + SOLE) * pose.scale + 4} rx={62 * pose.scale} ry={11 * pose.scale} fill="#000" opacity={0.25 * shadow} /> : null}
      <g transform={`translate(${pose.x} ${pose.y}) scale(${pose.scale}) rotate(${pose.spin} 0 -90)`} filter={rimId ? `url(#${rimId})` : undefined}>
        <g transform={`translate(0 ${legLen}) scale(${1 + 0.6 * pose.squash} ${1 - pose.squash}) translate(0 ${-legLen})`}>
          {/* 3D z-sorted legs: the deeper leg draws first and is a little darker; trousers fall over the shoes */}
          {legsBehind}
          {hasLap ? null : skirtNode}
          {armsBehindNode}
          {/* Back hair (long curtains, bob back volume, high-bun behind skull) sits behind neck & torso in front/3-4/profile */}
          {c?.newHair ? (
            <g transform={`${headPlace}${headShapeT}`}>
              <g transform={headT}>
                <HairLayer style={c.hairStyle} yaw={pose.yaw} view={hairView} part="behind" color={L.hair} line={L.line} />
              </g>
            </g>
          ) : null}
          {neck}
          {torso}
          {/* thighs that come at the camera are in front of the lap: the knees read the sitting, no patch needed */}
          {legsFront}
          {hasLap ? skirtNode : null}
          {/* optional folded bed blanket covering lower torso and legs for reclined/lying scenes */}
          {blanket ? (() => {
            const bw = m.wsh * 1.26;
            const bwBot = m.wsh * 1.36;
            const topY = -0.53 * m.S;
            const cuffH = 0.18 * m.S;
            const botY = legLen + 20;
            return (
              <g transform={`rotate(${pose.tilt})`}>
                {/* main blanket body */}
                <path
                  d={`M ${-bw} ${topY} Q 0 ${topY - 8} ${bw} ${topY} L ${bwBot} ${botY - 12} Q ${bwBot} ${botY + 6} 0 ${botY + 8} Q ${-bwBot} ${botY + 6} ${-bwBot} ${botY - 12} Z`}
                  fill={blanket}
                  stroke={tintInk(L.line, blanket)}
                  strokeWidth={2.4}
                  strokeLinejoin="round"
                />
                {/* subtle cel-shading strip on the shaded side */}
                <path d={`M ${bw * 0.42} ${topY} L ${bw} ${topY} L ${bwBot} ${botY - 12} Q ${bwBot} ${botY + 4} ${bwBot * 0.45} ${botY + 6} Z`} fill="rgba(18, 12, 34, 0.14)" />
                {/* subtle fabric fold creases */}
                <path
                  d={`M ${-bw * 0.55} ${topY + cuffH + 26} Q ${-bw * 0.1} ${topY + cuffH + 34} ${bw * 0.35} ${topY + cuffH + 22} M ${-bw * 0.35} ${topY + cuffH + 78} Q ${bw * 0.08} ${topY + cuffH + 86} ${bw * 0.52} ${topY + cuffH + 74}`}
                  stroke={tintInk(L.line, blanket)}
                  strokeWidth={1.8}
                  strokeLinecap="round"
                  fill="none"
                  opacity={0.28}
                />
                {/* folded top cuff */}
                <path d={`M ${-bw - 4} ${topY - 6} Q 0 ${topY - 14} ${bw + 4} ${topY - 6} L ${bw + 2} ${topY + cuffH} Q 0 ${topY + cuffH - 6} ${-bw - 2} ${topY + cuffH} Z`} fill={blanket} stroke={tintInk(L.line, blanket)} strokeWidth={2.4} strokeLinejoin="round" />
                <path d={`M ${-bw - 2} ${topY - 4} Q 0 ${topY - 12} ${bw + 2} ${topY - 4} L ${bw} ${topY + cuffH - 2} Q 0 ${topY + cuffH - 8} ${-bw} ${topY + cuffH - 2} Z`} fill="#FFFFFF" opacity={0.22} />
              </g>
            );
          })() : null}
          {/* Smooth 3D z-sorted front arms (both arms in front at yaw≈0, near arm + split far forearm in front when turned) */}
          {armsFrontNode}
          <g transform={`${headPlace}${headShapeT}`}>
          {L.extra === 'hood' ? (
            <g transform={`rotate(${pose.headTilt * 0.5} 0 ${HEAD.y + 40})`}>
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
            <ViewHead
              pose={headPose}
              L={L}
              headShape={headShapeKind === 'square' ? 'square' : 'round'}
              head={<FrontHead pose={headPose} L={L} headGear={headGear} headShape={headShapeKind} />}
              headGear={headGear}
            />
            {c ? (
              <g transform={headT}>
                {c.newHair ? <HairLayer style={c.hairStyle} yaw={pose.yaw} view={hairView} part="over" color={L.hair} line={L.line} /> : null}
                <FaceParts view={view} yaw={pose.yaw} expr={pose.expr} c={c} ink={L.face} hair={L.hair} />
              </g>
            ) : null}
          </g>
          {/* hands on/near the face (armsOver, call, think, eat) always draw cleanly over the head */}
          {armsOverNode}
          {children}
        </g>
      </g>
    </g>
  );
};
