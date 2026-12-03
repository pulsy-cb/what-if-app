// Our own reach -> grasp -> lift -> hold -> put back timeline, used when the kimodo solver says an
// interaction is feasible but the hand never gets to the object (or says infeasible while the
// object is within arm's reach). Works for any action and any object: it only needs where the
// hand rests, where the object is grasped, and where the action holds it (ear, mouth, chest...).
//
// Pure function of the interaction frame (same kimodo timing window), so every frame renders the
// same whatever the render order.

import { easeRamp } from './motion-onset.js';

/** Actions done in place: the hand goes to the object and comes back, the object never moves. */
export const STATIONARY_INTERACTIONS = new Set(['type_discrete_keys', 'press_button', 'play_two_hands']);

/** Kimodo grasp farther than this from the object at mid-hold: it missed, use the fallback. */
export const FALLBACK_GAP_M = 0.08;

/**
 * Where the action holds the object, relative to the actor (metres; side > 0 = toward the hand).
 * base: which body point the offsets start from.
 */
export function holdAnchorSpec(action) {
  switch (action) {
    case 'call_ear':
      return { base: 'head', up: -0.03, fwd: 0.03, side: 0.1 };
    case 'drink_handle':
      return { base: 'head', up: -0.13, fwd: 0.15, side: 0.03 };
    case 'film_camera':
      return { base: 'head', up: -0.1, fwd: 0.36, side: 0.08 };
    case 'carry_body':
      return { base: 'chest', up: -0.28, fwd: 0.24, side: 0.18 };
    default: // text_view, phone_stand, pick_thin_pinch, anything held up to look at
      return { base: 'chest', up: -0.05, fwd: 0.34, side: 0.12 };
  }
}

const lerp3 = (a, b, u) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
const span = (f, from, to) => easeRamp((f - from) / Math.max(1, to - from));

/**
 * @param {number} frame interaction frame (kimodo window units)
 * @param {object} o
 * @param {{ prepStartFrame:number, contactFrame:number, useStartFrame:number, useEndFrame:number, releaseFrame:number, retractEndFrame:number }} o.window
 * @param {number[]} o.rest hand grasp point at rest [x,y,z]
 * @param {number[]|null} o.grasp grasp point on the object at rest; null = object already in hand (generic prop)
 * @param {number[]} o.hold where the action holds the object
 * @param {boolean} [o.stationary] the object stays where it is
 * @param {number[]} [o.arcOut] offset added at the middle of every transition so the hand travels
 *   in front of the body instead of straight through it (e.g. forward * 0.2)
 * @returns {{ phase: string, hand: number[], attached: boolean, visible: boolean }}
 */
export function fallbackPhaseAt(frame, { window: w, rest, grasp, hold, stationary = false, arcOut = [0, 0, 0] }) {
  const f = Number(frame) || 0;
  const path = (a, b, u) => {
    const bulge = Math.sin(Math.PI * Math.max(0, Math.min(1, u)));
    const p = lerp3(a, b, u);
    return [p[0] + arcOut[0] * bulge, p[1] + arcOut[1] * bulge, p[2] + arcOut[2] * bulge];
  };
  if (!grasp) {
    // Generic prop: it is in the hand from the start, brought up, held, lowered and put away.
    if (f < w.useStartFrame) return { phase: 'raise', hand: path(rest, hold, span(f, w.prepStartFrame, w.useStartFrame)), attached: true, visible: true };
    if (f <= w.useEndFrame) return { phase: 'hold', hand: hold, attached: true, visible: true };
    const u = span(f, w.useEndFrame, w.retractEndFrame);
    return { phase: f < w.releaseFrame ? 'lower' : 'retract', hand: path(hold, rest, u), attached: f < w.releaseFrame, visible: f < w.releaseFrame };
  }
  if (f < w.contactFrame) {
    return { phase: 'approach', hand: path(rest, grasp, span(f, w.prepStartFrame, w.contactFrame)), attached: false, visible: true };
  }
  if (stationary) {
    if (f <= w.useEndFrame) return { phase: 'use', hand: grasp, attached: false, visible: true };
    return { phase: 'retract', hand: path(grasp, rest, span(f, w.useEndFrame, w.retractEndFrame)), attached: false, visible: true };
  }
  if (f < w.useStartFrame) return { phase: 'lift', hand: path(grasp, hold, span(f, w.contactFrame, w.useStartFrame)), attached: true, visible: true };
  if (f <= w.useEndFrame) return { phase: 'hold', hand: hold, attached: true, visible: true };
  if (f < w.releaseFrame) return { phase: 'put_back', hand: path(hold, grasp, span(f, w.useEndFrame, w.releaseFrame)), attached: true, visible: true };
  return { phase: 'retract', hand: path(grasp, rest, span(f, w.releaseFrame, w.retractEndFrame)), attached: false, visible: true };
}

/** Frames at which the kimodo solve is probed: from just before contact to the end of use. */
export function probeFrames(w, step = 8) {
  const frames = [];
  for (let f = w.contactFrame - step; f < w.useEndFrame; f += step) frames.push(f);
  frames.push(w.contactFrame, w.contactFrame + 4, w.useEndFrame);
  return [...new Set(frames)].sort((a, b) => a - b);
}

/**
 * Should the fallback replace kimodo for this interaction?
 * @param {{ gapM: number, feasible: boolean, reachable: boolean }} probe
 */
export function needsInteractionFallback({ gapM, feasible, reachable }) {
  if (!reachable) return false; // nobody can reach it: INTERACTION_INFEASIBLE stays the answer
  return !feasible || !(Number(gapM) <= FALLBACK_GAP_M);
}
