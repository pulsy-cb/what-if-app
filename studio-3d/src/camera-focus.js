// camera.focus semantics shared by the runtime, the coverage audit and the MCP tools.
//
// A focus turns the cut camera into an object insert (a ~0.75 m high-angle shot on the target)
// that ignores cam / side / angle and skips the actor framing QA. Agents also write
// `focus: { type: "point", point: [actorX, 1.3, actorZ] }` on medium / close shots to "aim at"
// the character: f3e2vf9cr8m3b C03, C05, C07 and C13 rendered as headless torso crops or the back
// of the head, and the QA (exempt because of the focus) passed them all.
//
// Rule: a point focus without an explicit offset, sitting on the `camera.on` actor's staged
// position, is an aim at that actor, not an insert. The focus is dropped and the regular actor
// camera (scale, side, angle, facing, QA) applies. Explicit offsets, props and handovers stay inserts.

const AIM_RADIUS_M = 0.35;

/** True when camera.focus is a point that only re-states where the framed actor stands. */
export function isActorAimFocus(cut) {
  const cam = cut?.camera;
  const f = cam?.focus;
  if (!f || f.type !== 'point' || f.offset !== undefined || !Array.isArray(f.point)) return false;
  const on = cam.on || cut.subject || cut.on;
  const actor = (cut.actors || []).find((a) => a?.id === on);
  if (!Array.isArray(actor?.pos)) return false;
  return Math.hypot(f.point[0] - actor.pos[0], f.point[2] - actor.pos[2]) <= AIM_RADIUS_M;
}

/** The focus that actually drives the camera (null when there is none or it is an actor aim). */
export function effectiveFocus(cut) {
  const f = cut?.camera?.focus;
  if (!f || isActorAimFocus(cut)) return null;
  return f;
}

/**
 * Returns the cut with an actor-aim focus removed (same object when nothing changes).
 * The dropped focus is kept in camera.aimFocus so QA can tell the crew.
 */
export function withoutActorAimFocus(cut) {
  if (!isActorAimFocus(cut)) return cut;
  const { focus, ...camera } = cut.camera;
  return { ...cut, camera: { ...camera, aimFocus: focus } };
}
