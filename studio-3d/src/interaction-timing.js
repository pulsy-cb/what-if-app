// Maps a cut's local time onto the kimodo interaction state machine (prepare -> approach ->
// contact -> hold/use -> release -> retract), which is a pure function of a frame number.
//
// The old mapping read `timing.reachStart` / `timing.releaseEnd`, fields the kimodo window does
// not have, so it fell back to 18..160 stretched over the cut: a 1.2 s cut squeezed the whole
// reach and grasp into a few frames (the "unclean starts"), every cut ended mid-release, and an
// actor already holding the phone in the previous cut put it down and grabbed it again.
//
// Now the state machine runs in real time (it was authored at 30 fps), holds at the end of
// "use" for as long as the cut lasts, releases only when asked, and a cut that continues the
// same interaction starts directly in "use".

/** @typedef {{ prepStartFrame: number, contactFrame: number, useStartFrame: number, useEndFrame: number, releaseFrame: number, retractEndFrame: number }} TimingWindow */

export const INTERACTION_FSM_FPS = 30;

/**
 * @param {number} localT seconds since the interaction started in this cut
 * @param {object} o
 * @param {TimingWindow} o.window kimodo timing window
 * @param {boolean} [o.continuing] the same actor holds the same prop with the same action in the previous cut
 * @param {number|null} [o.releaseAtLocalSec] when to let go (seconds since the interaction started); null = keep holding
 */
export function interactionFrameAt(localT, { window: w, continuing = false, releaseAtLocalSec = null, fps = INTERACTION_FSM_FPS }) {
  const t = Math.max(0, Number(localT) || 0);
  if (Number.isFinite(releaseAtLocalSec) && t >= releaseAtLocalSec) {
    return Math.min(w.retractEndFrame, w.useEndFrame + (t - releaseAtLocalSec) * fps);
  }
  const start = continuing ? w.useStartFrame : w.prepStartFrame;
  return Math.min(w.useEndFrame, start + t * fps);
}

/**
 * Does `actorId` continue the same interaction from the previous cut (same action, same prop)?
 * Then the new cut must not replay the reach: the hand already holds the object.
 */
export function continuesInteraction(prevCut, actorId, action, holdPropId) {
  const prev = (prevCut?.actors || []).find((a) => a.id === actorId);
  if (!prev) return false;
  const prevAction = prev.phoneAction || prev.action;
  return prevAction === action && (prev.holdPropId || null) === (holdPropId || null);
}
