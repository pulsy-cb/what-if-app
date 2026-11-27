import React from 'react';
import type { Room } from './room';
import { basePose, LOOKS } from './rig';
import { Person, bodyOf, resolveBodyOf, jointsOf, handOf, ikArmOf } from './person';
import type { Body, BodyId, GripHandKind, PersonLook, PersonPose, TwoHandProp } from './person';
import { act as actOf, overlayCarryOnWalk, STANCES } from './actions';
import type { ActName, ActBits, Stance } from './actions';
import type { Pose } from './rig';

// A stage knows where the ground is. Things are placed by a ground position (u across, w toward the camera) and it
// works out where they land on screen, how big they are, what hides what, and how far away they feel.
// `<Stage>` sorts its direct children far to near, whatever order they are written in. Raw SVG still works inside it:
// a child with no depth written before the first placed element is background, one written after it is foreground.

const BODY_H = 378; // the rig's height at scale 1, head to soles

export type Ground = { project: (u: number, w: number) => { x: number; y: number; scale: number } };

/** The floor of a room, or of anything built with makeRoom (OUTDOOR too): a person is `k` of the back wall's height. */
export const roomGround = (r: Room, k = 0.62): Ground => ({
  project: (u, w) => {
    const p = r.P(u, 1, w);
    return { x: p.x, y: p.y, scale: (k * (r.back.y1 - r.back.y0) * r.s(w)) / BODY_H };
  },
});

/** A ground that is not a room (a rooftop deck, a stage seen side-on): from `far` (w = 0) to `near` (w = 1). */
export const planeGround = (g: { x0: number; x1: number; far: { y: number; scale: number }; near: { y: number; scale: number } }): Ground => ({
  project: (u, w) => ({
    x: g.x0 + (g.x1 - g.x0) * u,
    y: g.far.y + (g.near.y - g.far.y) * w,
    scale: g.far.scale + (g.near.scale - g.far.scale) * w,
  }),
});

/** Where something stands: on the ground (u, w), or at a literal floor point when the place fits no ground. */
export type Place = { u: number; w: number } | { x: number; y: number; scale?: number; w?: number };

export type StageParallax = {
  /** lateral multiplane shift in world units (applied proportionally to depth delta `w - refW`) */
  x: number;
  /** vertical multiplane shift in world units */
  y: number;
  /** relative camera zoom delta (`zoom / baseZoom - 1`) for differential 2.5D zoom across depth planes */
  zoomDelta: number;
  /** world-space pivot point around which differential multiplane scaling occurs */
  pivotX: number;
  pivotY: number;
  /** depth parallax strength (0 disables; ~0.22 on wide to keep feet locked, ~0.45-0.65 on medium/close) */
  strength: number;
};

type Ctx = {
  ground?: Ground;
  focus?: number;
  refW?: number;
  fade: number;
  t?: number;
  mood?: 'day' | 'dusk' | 'night';
  lightDir?: -1 | 0 | 1;
  parallax?: StageParallax;
  blurSoftId?: string;
};
const StageCtx = React.createContext<Ctx>({ fade: 0.34 });

/** Atmospheric perspective, mood lighting integration, and progressive front/back optical depth-of-field. */
const depthLook = (w: number, c: Ctx): { style?: React.CSSProperties; filter?: string; transform?: string } => {
  const refW = c.focus ?? c.refW ?? 0.5;
  const backDist = Math.max(0, refW - w);
  const k = backDist * c.fade * 1.45;
  const isDusk = c.mood === 'dusk';
  const isNight = c.mood === 'night';
  const baseB = isNight ? 0.87 : isDusk ? 0.94 : 1;
  const baseS = isNight ? 0.9 : isDusk ? 0.96 : 1;
  const br = baseB - (isDusk || isNight ? 0.22 : 0.04) * k;
  const sat = baseS - (isDusk || isNight ? 0.18 : 0.24) * k;
  const con = 1 - (isDusk || isNight ? 0.12 : 0.14) * k;
  const needsTone = Math.abs(br - 1) > 0.012 || Math.abs(sat - 1) > 0.012 || Math.abs(con - 1) > 0.012;
  const style = needsTone
    ? { filter: `brightness(${br.toFixed(3)}) saturate(${sat.toFixed(3)}) contrast(${con.toFixed(3)})` }
    : undefined;
  let filter: string | undefined;
  if (c.focus !== undefined) {
    const signed = w - c.focus;
    if (signed < 0) {
      const d = -signed;
      if (d > 0.42) filter = 'url(#blur6)';
      else if (d > 0.24) filter = 'url(#blur3)';
      else if (d > 0.13 && c.blurSoftId) filter = `url(#${c.blurSoftId})`;
    } else if (signed > 0) {
      // Foreground lens bokeh: keep nearby dialogue partners sharp in medium shots (signed <= 0.24);
      // soften only genuine near-lens foreground elements / OTS amorces clearly ahead of the focus plane.
      if (signed > 0.48) filter = 'url(#blur6)';
      else if (signed > 0.36) filter = 'url(#blur3)';
      else if (signed > 0.24 && c.blurSoftId) filter = `url(#${c.blurSoftId})`;
    }
  } else if (c.blurSoftId && w - refW > 0.24) {
    // Even in wide shots, near-lens foreground furniture (e.g. w=0.78 ahead of a w=0.4 subject) gets gentle optical foreground blur
    filter = w - refW > 0.42 ? 'url(#blur3)' : `url(#${c.blurSoftId})`;
  }
  let transform: string | undefined;
  if (c.parallax && c.parallax.strength > 0.001) {
    const dw = Math.max(-0.65, Math.min(0.65, w - refW));
    const dx = c.parallax.x * dw * c.parallax.strength;
    const dy = c.parallax.y * dw * c.parallax.strength * 0.45;
    const ds = 1 + c.parallax.zoomDelta * dw * (0.3 * c.parallax.strength);
    if (Math.abs(dx) > 0.15 || Math.abs(dy) > 0.15 || Math.abs(ds - 1) > 0.0008) {
      const px = c.parallax.pivotX;
      const py = c.parallax.pivotY;
      transform =
        Math.abs(ds - 1) > 0.0008
          ? `translate(${(px + dx).toFixed(2)} ${(py + dy).toFixed(2)}) scale(${ds.toFixed(4)}) translate(${(-px).toFixed(2)} ${(-py).toFixed(2)})`
          : `translate(${dx.toFixed(2)} ${dy.toFixed(2)})`;
    }
  }
  return { style, filter, transform };
};

/** Two groups on purpose: a CSS `filter` in style would override the filter attribute on the same element. */
const AtDepth: React.FC<{ w: number; children: React.ReactNode }> = ({ w, children }) => {
  const d = depthLook(w, React.useContext(StageCtx));
  return (
    <g transform={d.transform} style={d.style}>
      <g filter={d.filter}>{children}</g>
    </g>
  );
};

const flatten = (n: React.ReactNode): React.ReactNode[] =>
  React.Children.toArray(n).flatMap((c) =>
    React.isValidElement(c) && c.type === React.Fragment ? flatten((c.props as { children?: React.ReactNode }).children) : [c],
  );

const declaredDepth = (el: React.ReactNode): number | undefined => {
  if (!React.isValidElement(el)) return undefined;
  // only `at` and `depth`: `w` is a width on most of the engine's components (WallFrame, DiningTable…)
  const p = el.props as { at?: { w?: number }; depth?: unknown };
  if (p.at) return p.at.w ?? 0.5;
  const duo = el.props as { a?: { at?: { w?: number } }; b?: { at?: { w?: number } } };
  if (duo.a?.at && duo.b?.at) return ((duo.a.at.w ?? 0.5) + (duo.b.at.w ?? 0.5)) / 2;
  return typeof p.depth === 'number' ? p.depth : undefined;
};

/**
 * `ground`: how positions map to the screen. `focus`: the depth (w) that stays sharp; omit it to keep everything sharp.
 * `fade`: how much far things dim (0 for none). `t`: the shot's clock, needed by `act` and <Duo>.
 */
export const Stage: React.FC<{
  ground?: Ground;
  focus?: number;
  refW?: number;
  fade?: number;
  t?: number;
  mood?: 'day' | 'dusk' | 'night';
  lightDir?: -1 | 0 | 1;
  parallax?: StageParallax;
  blurSoftId?: string;
  children: React.ReactNode;
}> = ({ ground, focus, refW, fade = 0.34, t, mood, lightDir, parallax, blurSoftId, children }) => {
  let placed = false;
  const items = flatten(children).map((c, i) => {
    const d = declaredDepth(c);
    if (d !== undefined) placed = true;
    return { c, i, w: d ?? (placed ? Infinity : -Infinity) };
  });
  items.sort((a, b) => a.w - b.w || a.i - b.i);
  return (
    <StageCtx.Provider value={{ ground, focus, refW, fade, t, mood, lightDir, parallax, blurSoftId }}>
      {items.map((s, k) => (
        <React.Fragment key={k}>{s.c}</React.Fragment>
      ))}
    </StageCtx.Provider>
  );
};

/** Anything at a depth: furniture, a prop, your own SVG. It dims and softens like a character at that depth. */
export const StageItem: React.FC<{ depth: number; children: React.ReactNode }> = ({ depth, children }) => <AtDepth w={depth}>{children}</AtDepth>;

const spotOf = (at: Place, ground?: Ground): { x: number; y: number; scale: number } => {
  if ('u' in at) {
    if (!ground) throw new Error('at={{ u, w }} needs <Stage ground={...}>; pass at={{ x, y, scale }} when there is no ground');
    return ground.project(at.u, at.w);
  }
  return { x: at.x, y: at.y, scale: at.scale ?? 1 };
};

/** The lowest foot (or kneeling knee) below the hips for this pose: whatever the legs do, the body rests on the ground. */
const feetBelowHips = (pose: PersonPose, b: Body): number => {
  const j = jointsOf(pose, b);
  return Math.max(j.legL.end.y, j.legR.end.y, j.legL.mid.y + b.leg * 0.9, j.legR.mid.y + b.leg * 0.9);
};

const Shadow: React.FC<{ x: number; y: number; scale: number; lift?: number; dir?: number; mood?: 'day' | 'dusk' | 'night' }> = ({ x, y, scale, lift = 0, dir = 1, mood }) => {
  const air = Math.max(0.25, 1 - lift / 120);
  const shrink = Math.max(0.55, 1 - lift / 220);
  const castOp = mood === 'night' ? 0.24 : mood === 'dusk' ? 0.2 : 0.16;
  const coreOp = mood === 'night' ? 0.44 : mood === 'dusk' ? 0.4 : 0.36;
  return (
    <g>
      <ellipse cx={x + dir * 28 * scale} cy={y + 8 * scale} rx={96 * scale * shrink} ry={18 * scale * shrink} fill="#090C16" opacity={castOp * air} />
      <ellipse cx={x} cy={y + 3 * scale} rx={54 * scale * shrink} ry={10 * scale * shrink} fill="#05070D" opacity={coreOp * air} />
    </g>
  );
};

/**
 * A character on the stage. `body` sets the proportions and so the height ('adult', 'teen', or your own defineBody);
 * a cast() character brings its own. `stance` is the lower body ('sit', 'kneel', 'crouch'; `seated` is the same as 'sit').
 * `act` names a gesture or a clip (with `from` and `dur` for a clip) and needs <Stage t={t}>. `pose` overrides anything.
 * The feet stay on the ground by themselves. The position comes from `at`, not from the pose.
 */
type Pt = { x: number; y: number };
/** A change at frame `at`: what the person does from then on. Unset fields keep their value. */
export type StageBeat = { at: number; act?: ActName; yaw?: number; reach?: { to: Pt; side?: 'L' | 'R' } | null };
/** Something carried in a hand (or both hands). `release` makes it leave the hand at a frame and land on a world point. */
export type Carry = {
  node: React.ReactNode;
  side?: 'L' | 'R';
  /** stays level whatever the forearm does (a tray, a plate, a bottle) */ level?: boolean;
  /** orientation policy: 'level' (gravity upright), 'hang' (vertical below handle), 'upright-tilt' (upright + gaze tilt), 'along' (follows forearm) */
  orient?: 'level' | 'hang' | 'upright-tilt' | 'along';
  /** extra tilt in degrees applied on top of upright counter-rotation for 'upright-tilt' props (signed by facing) */
  tiltDeg?: number;
  /** hand grip silhouette to apply while carrying ('grip' | 'pinch' | 'cradle' | 'handle' | 'palm-under' | ...) */
  handKind?: string;
  /** carry bulky props with both hands anchored across `width` */
  twoHand?: boolean;
  /** width in body units for two-hand anchor placement */
  width?: number;
  /** holding action used to compose carrying arm(s) over locomotion ('walk' | 'run' | 'sneak') */
  holdAct?: ActName;
  /** how far below the palm line the drawing ends, so it rests on what it lands on */ bottom?: number;
  release?: { at: number; to: Pt; how?: 'put' | 'throw' | 'drop' | 'slide'; dur?: number; /** it goes into what it lands on and is seen no more */ into?: boolean; /** where the person stood at that frame */ spot?: { x: number; y: number; scale: number } };
  /** tipped over while held, its content falls to the ground: a bucket emptied, a glass poured out */
  pour?: { at: number; dur?: number; color?: string };
};
const WALK_ACTS = new Set<string>(['walk', 'run', 'sneak']);
type Moment = { at: number; act?: ActName; from?: number; yaw: number; reach?: { to: Pt; side?: 'L' | 'R' } | null; reachAt: number };

 /** half the thickness of a body lying down, in body units */
export const LIE_THICK = 24;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const ease = (v: number) => v * v * (3 - 2 * v);
const LIMBS = ['armL', 'armR', 'legL', 'legR'] as const;
/** Blend two sets of action bits, so a change of action at a beat is a quick move, not a jump. */
const blendBits = (a: ActBits, b: ActBits, k: number, stanceRest: ActBits = {}): ActBits => {
  if (k >= 1) return b;
  const out: Record<string, unknown> = { ...b };
  for (const key of LIMBS) {
    const x = a[key];
    const y = b[key];
    // Never inject standing basePose legs when neither action touches legs (prevents seated beat stand-up glitches!)
    if (x === undefined && y === undefined) continue;
    const rest =
      (stanceRest as Record<string, { a: number; b: number; lat?: number } | undefined>)[key] ??
      (basePose as unknown as Record<string, { a: number; b: number; lat?: number }>)[key];
    const from = x ?? rest;
    const to = y ?? rest;
    if (from && to) {
      const fromLat = (from as { lat?: number }).lat;
      const toLat = (to as { lat?: number }).lat;
      const lat = fromLat !== undefined || toLat !== undefined
        ? (fromLat ?? 0.42) + ((toLat ?? 0.42) - (fromLat ?? 0.42)) * k
        : undefined;
      out[key] = lat !== undefined
        ? { a: from.a + (to.a - from.a) * k, b: from.b + (to.b - from.b) * k, lat }
        : { a: from.a + (to.a - from.a) * k, b: from.b + (to.b - from.b) * k };
    }
  }
  for (const key of ['tilt', 'headTilt', 'squash', 'look', 'talk', 'sway', 'lift'] as const) {
    const x = (a[key] as number | undefined) ?? 0;
    const y = (b[key] as number | undefined) ?? 0;
    if (x !== y) out[key] = x + (y - x) * k;
  }
  return out as ActBits;
};

export const Staged: React.FC<{
  at: Place;
  look?: PersonLook;
  pose?: Partial<Pose>;
  yaw?: number;
  body?: Body | BodyId;
  height?: number;
  seated?: boolean;
  stance?: Stance;
  act?: ActName;
  from?: number;
  dur?: number;
  rimId?: string;
  blanket?: string;
  headGear?: React.ReactNode;
  torsoGear?: React.ReactNode;
  handLProp?: React.ReactNode;
  handRProp?: React.ReactNode;
  /** a hand goes to this world point (another person, a piece of furniture) */
  reach?: { to: Pt; side?: 'L' | 'R' };
  /** changes of action, turn or reach at given frames, in order: the shot plays several moments */
  beats?: StageBeat[];
  /** a thing carried in a hand that may stay level and leave the hand at a frame (put down, thrown, dropped) */
  carry?: Carry;
  children?: React.ReactNode;
}> = ({ at, look = LOOKS.pipHood as PersonLook, pose = {}, yaw, body, height = 1, seated = false, stance, act, from, dur, reach, beats, carry, children, ...rest }) => {
  const { ground, t, lightDir, mood } = React.useContext(StageCtx);
  const spot = spotOf(at, ground);
  const b = resolveBodyOf(body, (look as { cast?: Record<string, unknown> }).cast as never);
  const yawStart = yaw ?? (pose as { yaw?: number }).yaw ?? 0;
  if ((act || beats?.length) && t === undefined) throw new Error(`act and beats need the clock: write <Stage t={t} ...>`);
  // the moments of the shot: the start, then each beat (later beats win), each one keeping what it does not change
  const moments: Moment[] = [{ at: 0, act, from, yaw: yawStart, reach: reach ?? null, reachAt: -1e9 }];
  for (const beat of [...(beats ?? [])].sort((x, y) => x.at - y.at)) {
    const prev = moments[moments.length - 1]!;
    moments.push({
      at: beat.at,
      act: beat.act ?? prev.act,
      from: beat.act ? beat.at : prev.from,
      yaw: beat.yaw ?? prev.yaw,
      reach: beat.reach !== undefined ? beat.reach : prev.reach,
      reachAt: beat.reach !== undefined ? beat.at : prev.reachAt,
    });
  }
  const effStance: Stance = seated ? 'sit' : stance ?? 'stand';
  // the whole pose at a frame, standing on a spot: now, and the frame a carried thing leaves the hand
  const poseAtFrame = (now: number, spot: { x: number; y: number; scale: number }): { full: PersonPose; lift: number; scale: number } => {
  let idx = 0;
  while (idx + 1 < moments.length && moments[idx + 1]!.at <= now) idx++;
  const cur = moments[idx]!;
  const prev = idx > 0 ? moments[idx - 1]! : null;
  const k = prev ? ease(clamp01((now - cur.at) / 6)) : 1;
  const carryActive = Boolean(carry && (!carry.release || now <= carry.release.at));
  const bitsOf = (m: Moment, y: number): ActBits => {
    if (!m.act) return {};
    const base = actOf(m.act, now, { from: m.from, dur: m === moments[0] ? dur : undefined, yaw: y, amp: b.amp, tempo: b.tempo, stance: effStance });
    if (carryActive && carry && WALK_ACTS.has(m.act)) {
      const defaultSide: 'L' | 'R' = y < 0 ? 'L' : 'R';
      const activeSide: 'L' | 'R' = carry.side ?? defaultSide;
      const holdActName: ActName = carry.holdAct ?? (carry.twoHand ? 'carry-box' : 'hold');
      const carryBits = actOf(holdActName, now, { yaw: y, amp: b.amp, tempo: b.tempo, stance: effStance });
      return overlayCarryOnWalk(base, carryBits, activeSide, Boolean(carry.twoHand), defaultSide);
    }
    return base;
  };
  const y0 = prev ? prev.yaw + (cur.yaw - prev.yaw) * k : cur.yaw;
  const bits = prev && prev.act !== cur.act ? blendBits(bitsOf(prev, y0), bitsOf(cur, y0), k, STANCES[effStance]) : bitsOf(cur, y0);
  // a turn goes through a blink, so the swap of drawings is not seen
  const turning = prev && prev.yaw !== cur.yaw && now >= cur.at - 1 && now <= cur.at + 6;
  const { lift = 0, ...limbs } = bits;
  const scale = spot.scale * height;
  const full = { ...basePose, ...STANCES[effStance], ...limbs, ...pose, ...(turning ? { blink: 1 } : {}), yaw: y0, x: spot.x, y: 0, scale } as unknown as PersonPose;
  full.y = spot.y - (feetBelowHips(full, b) + lift) * scale;
  if (stance === 'lie' && !seated) {
    // the rig turns a body about the middle of its torso (0, -90): bring that point down to half a body's thickness
    // above what the person lies on, the head toward the side they look at
    (full as { spin: number }).spin = y0 < 0 ? -90 : 90;
    full.y = spot.y + (90 - LIE_THICK) * scale;
  }
  // reaching: the hand travels from where it is to the target, and back when the reach ends
  const target = cur.reach ?? (prev?.reach && cur.reach === null ? prev.reach : null);
  if (target) {
    const going = cur.reach ? ease(clamp01((now - cur.reachAt) / 8)) : 1 - k;
    const side = target.side ?? (target.to.x < spot.x ? 'L' : 'R');
    const restHand = handOf(full, side, b);
    const limb = ikArmOf(full, { x: restHand.x + (target.to.x - restHand.x) * going, y: restHand.y + (target.to.y - restHand.y) * going }, side, b);
    if (side === 'L') full.armL = limb as never;
    else full.armR = limb as never;
  }
  return { full, lift, scale };
  };
  const now = t ?? 0;
  const { full, lift, scale } = poseAtFrame(now, spot);
  const y0Sign = (full as { yaw: number }).yaw;
  // the carried thing: in the hand(s) until it is released, then on its way to where it lands, then resting there
  const handProps: { handLProp?: React.ReactNode; handRProp?: React.ReactNode } = {};
  let twoHandProp: TwoHandProp | undefined;
  let released: React.ReactNode = null;
  if (carry) {
    const side: 'L' | 'R' = carry.side ?? (y0Sign < 0 ? 'L' : 'R');
    const orient = carry.orient ?? (carry.level ? 'level' : 'along');
    const isLevel = orient === 'level' || orient === 'hang' || Boolean(carry.level);
    const isUprightTilt = orient === 'upright-tilt';
    const armAngle = (p: PersonPose): number => {
      const j = jointsOf(p, b);
      const o = side === 'L' ? j.armL : j.armR;
      return (Math.atan2(o.end.x - o.mid.x, o.end.y - o.mid.y) * 180) / Math.PI;
    };
    const rel = carry.release;
    if (!rel || now < rel.at) {
      const explicitPose = pose as { handL?: string; handR?: string };
      if (carry.handKind) {
        if (carry.twoHand) {
          if (!explicitPose.handL) full.handL = carry.handKind;
          if (!explicitPose.handR) full.handR = carry.handKind;
        } else if (side === 'L') {
          if (!explicitPose.handL) full.handL = carry.handKind;
        } else {
          if (!explicitPose.handR) full.handR = carry.handKind;
        }
      }
      if (carry.twoHand) {
        twoHandProp = {
          node: carry.node,
          width: carry.width,
          handKind: carry.handKind as GripHandKind | undefined,
          level: orient !== 'along',
        };
      } else {
        // pouring: the thing tips toward the side the person faces, holds, comes back
        const pr = carry.pour;
        const pk = pr && now >= pr.at ? Math.min(clamp01((now - pr.at) / 5), clamp01((pr.at + (pr.dur ?? 24) - now) / 5)) : 0;
        const tip = pk * 112 * (y0Sign < 0 ? -1 : 1);
        let curActNow: ActName | undefined = act;
        for (const m of moments) {
          if (m.at <= now) curActNow = m.act;
        }
        // the hand's drawing turns with the forearm; level/hang/upright-tilt things counter-rotate about the palm (0, 10)
        const effTiltDeg =
          curActNow === 'call'
            ? 14
            : curActNow === 'drink' && isLevel
              ? -16
              : isUprightTilt
                ? (carry.tiltDeg ?? -16)
                : 0;
        const extraTilt = effTiltDeg !== 0 ? effTiltDeg * (y0Sign < 0 ? -1 : 1) : 0;
        const baseRot = (isLevel || isUprightTilt ? armAngle(full) : 0) + extraTilt;
        const node = isLevel || isUprightTilt || extraTilt !== 0 || pk > 0 ? <g transform={`rotate(${(baseRot + tip).toFixed(2)} 0 10)`}>{carry.node}</g> : carry.node;
        if (side === 'L') handProps.handLProp = node;
        else handProps.handRProp = node;
        if (pr && pk > 0.35) {
          const h = handOf(full, side, b);
          const x = h.x + (y0Sign < 0 ? -1 : 1) * 30 * scale;
          const y = h.y + 12 * scale;
          const fall = clamp01((now - pr.at - 3) / 6);
          const yEnd = y + (spot.y - y) * fall;
          released = (
            <g>
              <path d={`M ${x - 7 * scale} ${y} Q ${x + (y0Sign < 0 ? -1 : 1) * 10 * scale} ${(y + yEnd) / 2} ${x - 5 * scale} ${yEnd} L ${x + 9 * scale} ${yEnd} Q ${x + (y0Sign < 0 ? -1 : 1) * 22 * scale} ${(y + yEnd) / 2} ${x + 7 * scale} ${y} Z`} fill={pr.color ?? '#7CC4F2'} opacity={0.85} />
              {fall >= 1 ? <ellipse cx={x} cy={spot.y + 3 * scale} rx={(26 + 34 * clamp01((now - pr.at - 9) / 12)) * scale} ry={(6 + 5 * clamp01((now - pr.at - 9) / 12)) * scale} fill={pr.color ?? '#7CC4F2'} opacity={0.75} /> : null}
            </g>
          );
        }
      }
    } else {
      const then = poseAtFrame(rel.at, rel.spot ?? spot);
      const start = carry.twoHand
        ? (() => {
            const hL = handOf(then.full, 'L', b);
            const hR = handOf(then.full, 'R', b);
            return { x: (hL.x + hR.x) / 2, y: (hL.y + hR.y) / 2 };
          })()
        : handOf(then.full, side, b);
      const ang = carry.twoHand ? 0 : armAngle(then.full);
      const staysLevel = isLevel || Boolean(carry.twoHand);
      const how = rel.how ?? 'put';
      const k = clamp01((now - rel.at) / Math.max(1, rel.dur ?? (how === 'throw' ? 14 : how === 'drop' ? 9 : how === 'slide' ? 14 : 8)));
      // sliding: fast at first, then it runs out of speed
      const e = how === 'drop' ? k * k : how === 'throw' ? k : how === 'slide' ? 1 - (1 - k) * (1 - k) : ease(k);
      const end = { x: rel.to.x, y: rel.to.y - (carry.bottom ?? 24) * then.scale };
      const arc = how === 'throw' ? 130 * then.scale : how === 'put' ? 12 * then.scale : 0;
      const x = start.x + (end.x - start.x) * e;
      const y = start.y + (end.y - start.y) * e - Math.sin(Math.PI * k) * arc;
      // thrown, it spins and ends lying; put down or dropped, a level thing stays level and the others straighten
      const turn = how === 'throw' ? (k < 1 ? (staysLevel ? 0 : -ang) + 540 * k * (end.x < start.x ? -1 : 1) : 90) : staysLevel ? 0 : -ang * (1 - e);
      // put into a box, a bag, a bin: it shrinks into the opening and is gone
      const gone = rel.into ? clamp01((k - 0.7) / 0.3) : 0;
      released = gone >= 1 ? null : <g transform={`translate(${x} ${y}) scale(${then.scale * (1 - 0.75 * gone)}) rotate(${turn})`} opacity={1 - gone}>{carry.node}</g>;
    }
  }
  return (
    <AtDepth w={at.w ?? 0.5}>
      <Shadow x={spot.x} y={spot.y} scale={scale} lift={lift} dir={-(lightDir ?? 1) || 1} mood={mood} />
      <Person look={look} body={b} shadow={0} t={t} {...rest} {...handProps} twoHandProp={twoHandProp} pose={full}>
        {children}
      </Person>
      {released}
    </AtDepth>
  );
};

type DuoSide = { at: { u: number; w: number }; look?: PersonLook; body?: Body | BodyId; pose?: Partial<Pose>; rimId?: string };
export type DuoAction = 'handshake' | 'give' | 'hug' | 'push' | 'whisper';
const DUO_DUR: Record<DuoAction, number> = { handshake: 44, give: 42, hug: 54, push: 32, whisper: 48 };
const ramp = (p: number, a: number, b: number) => {
  const v = Math.max(0, Math.min(1, (p - a) / Math.max(1e-6, b - a)));
  return v * v * (3 - 2 * v);
};
const mix = (a: { x: number; y: number }, b: { x: number; y: number }, k: number) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });

/**
 * Two people doing something together: their hands find each other, whatever their bodies and positions. `a` and `b`
 * stand on the ground, facing each other unless their pose says otherwise. `prop` is the object passed by 'give'.
 * Needs <Stage t={t}>. The action starts at frame `from`.
 */
export const Duo: React.FC<{ a: DuoSide; b: DuoSide; action: DuoAction; from?: number; dur?: number; prop?: React.ReactNode }> = ({ a, b, action, from = 0, dur, prop }) => {
  const { ground, t, lightDir, mood } = React.useContext(StageCtx);
  if (t === undefined) throw new Error('<Duo> needs the clock: write <Stage t={t} ...>');
  const f = Math.max(0, t - from);
  const p = Math.min(1, f / Math.max(1, dur ?? DUO_DUR[action]));
  const setup = (s: DuoSide, other: DuoSide) => {
    const spot = spotOf(s.at, ground);
    const there = spotOf(other.at, ground);
    const dir: 1 | -1 = there.x >= spot.x ? 1 : -1;
    const bd = resolveBodyOf(s.body, (s.look as { cast?: Record<string, unknown> } | undefined)?.cast as never);
    const pose = { ...basePose, yaw: dir * 0.7, ...s.pose, x: spot.x, y: 0, scale: spot.scale } as unknown as PersonPose;
    pose.y = spot.y - feetBelowHips(pose, bd) * spot.scale;
    const near: 'L' | 'R' = pose.yaw < 0 ? 'L' : 'R';
    return { s, spot, dir, bd, pose, near };
  };
  const A = setup(a, b);
  const B = setup(b, a);
  // too far apart to touch: each takes a step toward the other at the start of the action
  const reach = ({ handshake: 220, give: 240, hug: 86, push: 170, whisper: 155 } as const)[action] * ((A.spot.scale + B.spot.scale) / 2);
  const closer = (Math.max(0, Math.abs(B.pose.x - A.pose.x) - reach) / 2) * ramp(p, 0, 0.2);
  A.pose.x += A.dir * closer;
  B.pose.x += B.dir * closer;
  const chest = (X: typeof A) => ({ x: X.pose.x, y: X.pose.y + X.bd.shoulder.y * 0.72 * X.pose.scale });
  const meet = mix(chest(A), chest(B), 0.5);
  const armTo = (X: typeof A, target: { x: number; y: number }, k: number, side = X.near) => {
    const rest = handOf(X.pose, side, X.bd);
    const limb = ikArmOf(X.pose, mix(rest, target, k), side, X.bd);
    X.pose = { ...X.pose, ...(side === 'L' ? { armL: limb } : { armR: limb }) };
  };
  let propAt: { x: number; y: number } | null = null;
  if (action === 'handshake') {
    const k = ramp(p, 0, 0.25) * (1 - ramp(p, 0.85, 1));
    const shake = Math.sin(f * 0.9) * 8 * A.spot.scale * ramp(p, 0.2, 0.3) * (1 - ramp(p, 0.75, 0.85));
    const m = { x: meet.x, y: meet.y + shake };
    armTo(A, m, k);
    armTo(B, m, k);
    A.pose.expr = B.pose.expr = 'happy';
  } else if (action === 'give') {
    armTo(A, meet, ramp(p, 0, 0.4) * (1 - ramp(p, 0.65, 0.95)));
    armTo(B, meet, ramp(p, 0.28, 0.55) * (1 - ramp(p, 0.72, 1) * 0.55));
    propAt = handOf(p < 0.5 ? A.pose : B.pose, p < 0.5 ? A.near : B.near, p < 0.5 ? A.bd : B.bd);
  } else if (action === 'hug') {
    const k = ramp(p, 0, 0.3) * (1 - ramp(p, 0.85, 1));
    for (const [X, Y] of [[A, B], [B, A]] as const) {
      // past the other person's chest: the arms go round, the body drawn after covers them
      const shoulder = { x: Y.pose.x + X.dir * 34 * Y.pose.scale, y: Y.pose.y + Y.bd.shoulder.y * Y.pose.scale };
      armTo(X, shoulder, k, 'L');
      armTo(X, shoulder, k, 'R');
      X.pose = { ...X.pose, tilt: 7 * k * X.dir, expr: 'happy' };
    }
  } else if (action === 'push') {
    const strike = ramp(p, 0.22, 0.42) * (1 - ramp(p, 0.65, 1));
    armTo(A, chest(B), strike);
    A.pose = { ...A.pose, tilt: (-8 * ramp(p, 0, 0.22) * (1 - ramp(p, 0.22, 0.3)) + 12 * strike) * A.dir };
    const hit = ramp(p, 0.36, 0.8);
    B.pose = { ...B.pose, x: B.pose.x + A.dir * 90 * B.pose.scale * hit, tilt: -14 * B.dir * hit * (1 - ramp(p, 0.8, 1) * 0.6), expr: p > 0.34 ? 'shock' : B.pose.expr, armL: { a: 10 + 60 * hit, b: 12 + 28 * hit }, armR: { a: 10 + 60 * hit, b: 12 + 28 * hit } };
  } else {
    const k = ramp(p, 0, 0.25) * (1 - ramp(p, 0.85, 1));
    const headA = { x: A.pose.x + A.dir * 66 * A.pose.scale, y: A.pose.y + (A.bd.shoulder.y - 44) * A.pose.scale };
    A.pose = { ...A.pose, tilt: 11 * k * A.dir, talk: k * (Math.sin(f * 0.62) * 0.5 + 0.5) };
    armTo(A, headA, k);
    B.pose = { ...B.pose, tilt: 4 * k * B.dir, headTilt: 7 * k * B.dir, look: B.dir * 0.8 * k };
  }
  const order = [A, B].sort((x, y) => x.s.at.w - y.s.at.w);
  return (
    <g>
      {order.map((X, i) => (
        <AtDepth key={i} w={X.s.at.w}>
          <Shadow x={X.pose.x} y={X.spot.y} scale={X.pose.scale} dir={-(lightDir ?? 1) || 1} mood={mood} />
          <Person look={X.s.look ?? (LOOKS.pipHood as PersonLook)} body={X.bd} shadow={0} t={t} rimId={X.s.rimId} pose={X.pose} />
        </AtDepth>
      ))}
      {propAt && prop ? (
        <g transform={`translate(${propAt.x.toFixed(1)} ${propAt.y.toFixed(1)}) scale(${(p < 0.5 ? A.pose.scale : B.pose.scale).toFixed(3)})`}>
          {prop}
        </g>
      ) : null}
    </g>
  );
};
