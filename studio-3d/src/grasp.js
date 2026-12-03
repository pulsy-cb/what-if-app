// Grasp sockets: how a hand closes on an object, chosen from the object's real size, and the
// QA measure that says whether a "held" object is actually in the hand.
//
// Before, every busy hand used the same 'grip' fist whatever it held (a journal was held like a
// mug), the handover left both hands wide open, and nothing noticed an object floating 15 cm
// from the fingers. Pure math on plain arrays so it is testable without a renderer.

/** Thin & small (card, phone, journal, sheet): thumb/index pinch. Otherwise: closed palm. */
export const PINCH_MAX_THICKNESS_M = 0.035;
export const PINCH_MAX_LENGTH_M = 0.42;

/** Held object farther than this from the grasp point: visibly floating (blocking). */
export const HELD_DRIFT_ERROR_M = 0.08;
/** Farther than this: the fingers do not touch it any more (warning). */
export const HELD_DRIFT_WARN_M = 0.04;

/**
 * @param {number[]} size [x, y, z] bounding-box extents in metres, object unrotated
 * @returns {{ socket: 'pinch'|'palm', handPreset: 'pinch'|'grip' }}
 */
export function graspSocketFor(size) {
  const dims = (Array.isArray(size) ? size : []).map((v) => Math.abs(Number(v) || 0)).sort((a, b) => a - b);
  const [thickness = 0, , length = 0] = dims;
  if (thickness > 0 && thickness <= PINCH_MAX_THICKNESS_M && length <= PINCH_MAX_LENGTH_M) {
    return { socket: 'pinch', handPreset: 'pinch' };
  }
  return { socket: 'palm', handPreset: 'grip' };
}

/** Distance from a point to an axis-aligned box ({min:[x,y,z], max:[x,y,z]}); 0 inside. */
export function pointBoxDistance(p, box) {
  let s = 0;
  for (let i = 0; i < 3; i++) {
    const d = Math.max(box.min[i] - p[i], 0, p[i] - box.max[i]);
    s += d * d;
  }
  return Math.sqrt(s);
}

/**
 * @param {number} driftM distance between the grasp point and the held object's box
 * @returns {'error'|'warning'|null}
 */
export function heldDriftSeverity(driftM) {
  if (!Number.isFinite(driftM)) return null;
  if (driftM > HELD_DRIFT_ERROR_M) return 'error';
  if (driftM > HELD_DRIFT_WARN_M) return 'warning';
  return null;
}

/**
 * Is the object supposed to be in the hand at this interaction frame?
 * Between contact and the end of release; before contact the hand is still reaching for it.
 */
export function interactionHolds(frame, window) {
  return frame >= window.contactFrame + 2 && frame < window.releaseFrame;
}
