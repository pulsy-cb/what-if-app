// Staggered motion onsets: a real body never starts a movement with every joint on the same frame.
//
// 1. Inside one body the motion travels from the core to the extremities: the trunk starts, the
//    shoulder follows, then the arm, the forearm, and the hand arrives last (and settles last at
//    the end: follow-through). Before, a VRMA gesture drove every bone from the same clip time
//    with one linear blend, which reads as a robot switching pose.
// 2. Between people: when several actors start a gesture on the same word, only the speaker
//    starts on it; the others react a few frames later, each with their own deterministic delay.
//
// Pure functions of time and ids, so frame N renders the same whatever was rendered before.

export const ONSET_FRAME_SEC = 1 / 30;

/** Lag, in frames, of each humanoid bone behind the core of the body. */
const LAG_BY_PART = [
  [/^(hips|spine)$/, 0],
  [/^(chest|upperChest)$/, 1],
  [/^(neck|leftShoulder|rightShoulder)$/, 2],
  [/^(head|leftEye|rightEye|jaw|leftUpperArm|rightUpperArm)$/, 2],
  [/^(leftLowerArm|rightLowerArm)$/, 3],
  [/^(leftHand|rightHand)$|Thumb|Index|Middle|Ring|Little/, 4],
];

/** Legs and feet carry the weight: they never lag. */
export function boneLagFrames(boneName) {
  for (const [re, frames] of LAG_BY_PART) if (re.test(String(boneName))) return frames;
  return 0;
}

export function boneLagSec(boneName, frameSec = ONSET_FRAME_SEC) {
  return boneLagFrames(boneName) * frameSec;
}

/** Small stable hash of a string → [0, 1). */
function unitHash(s) {
  let h = 2166136261;
  for (const ch of String(s)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

export const REACTION_WINDOW_SEC = 0.1;
export const REACTION_MIN_SEC = 0.1;
export const REACTION_MAX_SEC = 0.28;

/**
 * Delay to add to `actorId`'s gesture start so people do not all move on the same frame.
 * @param {string} actorId
 * @param {number} startSec when this actor's gesture starts
 * @param {{ id: string, startSec: number }[]} peers gesture starts of the other actors in the cut
 * @param {{ speakerId?: string|null }} [o] the speaker leads and is never delayed
 */
export function reactionDelaySec(actorId, startSec, peers, { speakerId = null } = {}) {
  if (!Number.isFinite(startSec) || actorId === speakerId) return 0;
  const together = (peers || []).filter((p) => p.id !== actorId && Number.isFinite(p.startSec) && Math.abs(p.startSec - startSec) <= REACTION_WINDOW_SEC);
  if (!together.length) return 0;
  // Without a speaker among them, the first id (stable order) leads.
  const group = [actorId, ...together.map((p) => p.id)];
  const leader = group.includes(speakerId) ? speakerId : [...group].sort()[0];
  if (actorId === leader) return 0;
  return REACTION_MIN_SEC + unitHash(`${actorId}:${startSec.toFixed(2)}`) * (REACTION_MAX_SEC - REACTION_MIN_SEC);
}

/** Smooth 0→1 ramp (zero velocity at both ends) instead of a linear one. */
export function easeRamp(u) {
  const x = Math.max(0, Math.min(1, u));
  return x * x * (3 - 2 * x);
}
