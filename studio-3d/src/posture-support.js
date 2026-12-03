// Posture support: a seated, lying, kneeling or crouching body must rest on something real.
//
// The engine seats an actor at `seatHeight` (0.44 m by default) whether or not a seat is there, and
// lays one at `lieHeight` (0.52 m) whether or not a bed is there: without a seatItem the actor
// sits in the void; with the wrong one the buttocks sink into a sofa or hover above a stool.
// Nothing checked it (the foot check is even skipped for these postures).
//
// Generic: any room item or cut piece with a top surface can be the support, the floor always
// can. Pure math on plain arrays; the runtime passes bone world positions and surfaces.

/** Distance from the measured joint to the body surface that touches the support. */
export const CONTACT_OFFSET_M = Object.freeze({
  seated: 0.14, // hips joint above the buttocks (engine: hips.y = seatHeight + 0.14)
  floor: 0.14,
  lying: 0, // the engine lays the hips joint at lieHeight, the mattress top (applyLyingPose)
  kneel: 0.08, // knee joint above the floor
  crouch: 0.085, // ankle above the sole (same as the foot support check)
});

/** Floating above / sinking into the support beyond these is visible (error). */
export const SUPPORT_FLOAT_ERROR_M = 0.08;
export const SUPPORT_SINK_ERROR_M = 0.06;
/** Smaller gaps still read as slightly off (warning). */
export const SUPPORT_WARN_M = 0.04;

/** Which support rule applies to an action, or null for standing / walking poses. */
export function postureClass(action, { seated = false } = {}) {
  const a = String(action || '');
  if (a === 'seat' || a === 'sit_chair') return 'seated';
  // sit_down / stand_up move the hips through the air on purpose: not judged.
  if (a === 'sit_down' || a === 'stand_up') return null;
  if (a === 'floor' || a === 'sit_floor') return 'floor';
  if (a === 'lie' || a === 'lie_bed') return 'lying';
  if (a === 'kneel') return 'kneel';
  if (a === 'crouch') return 'crouch';
  // phone / bend_inspect with a seatItem are seated variants.
  return seated ? 'seated' : null;
}

/**
 * @typedef {{ id: string, top: number, bottom?: number, minX: number, maxX: number, minZ: number, maxZ: number }} Surface
 */

/**
 * Candidate support surfaces of a compiled room: the seat height of seat sockets (a chair's
 * worldMaxY is its backrest, not where one sits), the top of surface sockets, else the item's top.
 * @param {object} roomData compiled room (items with fp/worldMaxY, sockets.seats, sockets.surfaces)
 * @param {Surface[]} [extra] e.g. cut pieces (box top)
 */
export function surfacesFromRoom(roomData, extra = []) {
  const seats = new Map((roomData?.sockets?.seats || []).map((s) => [s.id, s]));
  const tops = new Map((roomData?.sockets?.surfaces || []).map((s) => [s.id, s]));
  const out = [];
  for (const it of roomData?.items || []) {
    if (!it?.fp || it.isWallFixture || !Number.isFinite(it.worldMaxY) || it.worldMaxY <= 0.02) continue;
    const seat = seats.get(it.id);
    const top = seat && Number.isFinite(seat.y) ? seat.y : (Number.isFinite(tops.get(it.id)?.topY) ? tops.get(it.id).topY : it.worldMaxY);
    out.push({ id: it.id, top, bottom: Number.isFinite(it.worldMinY) ? it.worldMinY : 0, minX: it.fp.minX, maxX: it.fp.maxX, minZ: it.fp.minZ, maxZ: it.fp.maxZ });
    seats.delete(it.id);
  }
  // Seat sockets without an item footprint (benches built from parts, etc.).
  for (const seat of seats.values()) {
    if (!Number.isFinite(seat.y)) continue;
    out.push({ id: seat.id, top: seat.y, bottom: 0, minX: seat.x - 0.35, maxX: seat.x + 0.35, minZ: seat.z - 0.35, maxZ: seat.z + 0.35 });
  }
  return [...out, ...extra];
}

/**
 * The support the contact point is meant to rest on, among the surfaces under it and the floor:
 * 1. a surface at the contact height: supported;
 * 2. else a surface whose volume contains the contact point: the body sinks into it;
 * 3. else the surface (or floor) whose top is nearest to the contact height.
 */
export function findSupport(point, surfaces = [], { floorY = 0, margin = 0.05 } = {}) {
  const contactY = point[1];
  const under = surfaces.filter((s) => point[0] >= s.minX - margin && point[0] <= s.maxX + margin && point[2] >= s.minZ - margin && point[2] <= s.maxZ + margin);
  const floor = { id: 'floor', top: floorY };
  const all = [floor, ...under];
  const flush = all.filter((s) => Math.abs(contactY - s.top) <= SUPPORT_WARN_M);
  if (flush.length) return flush.reduce((a, b) => (Math.abs(contactY - b.top) < Math.abs(contactY - a.top) ? b : a));
  const inside = under.filter((s) => contactY < s.top && contactY > (s.bottom ?? 0) + 0.02);
  if (inside.length) {
    const s = inside.reduce((a, b) => (b.top - contactY > a.top - contactY ? b : a));
    return { id: s.id, top: s.top };
  }
  let best = floor;
  for (const s of under) if (Math.abs(contactY - s.top) < Math.abs(contactY - best.top)) best = { id: s.id, top: s.top };
  return best;
}

/**
 * @param {object} o
 * @param {string} o.actorId
 * @param {'seated'|'floor'|'lying'|'kneel'|'crouch'} o.posture
 * @param {number[]} [o.hips] world position of the hips joint
 * @param {number[][]} [o.knees] world positions of both knees
 * @param {number[][]} [o.feet] world positions of both feet
 * @param {Surface[]} [o.surfaces]
 * @param {number} [o.floorY]
 * @param {string|null} [o.seatItem] the seat the spec named, for the hint
 * @returns {{ gapM: number, support: { id: string, top: number }, issue: object|null }}
 */
export function auditPostureSupport({ actorId, posture, hips, knees = [], feet = [], surfaces = [], floorY = 0, seatItem = null }) {
  const offset = CONTACT_OFFSET_M[posture];
  if (offset === undefined) return { gapM: 0, support: null, issue: null };
  let contact;
  let joint;
  let candidates = surfaces;
  if (posture === 'kneel' || posture === 'crouch') {
    const pts = (posture === 'kneel' ? knees : feet).filter((p) => Array.isArray(p));
    if (!pts.length) return { gapM: 0, support: null, issue: null };
    const low = pts.reduce((a, b) => (b[1] < a[1] ? b : a));
    contact = [low[0], low[1] - offset, low[2]];
    joint = posture === 'kneel' ? 'knee' : 'foot';
    candidates = []; // knees and feet go on the floor
  } else {
    if (!Array.isArray(hips)) return { gapM: 0, support: null, issue: null };
    contact = [hips[0], hips[1] - offset, hips[2]];
    joint = 'hips';
    if (posture === 'floor') candidates = [];
  }
  const support = findSupport(contact, candidates, { floorY });
  const gapM = contact[1] - support.top;
  const abs = Math.abs(gapM);
  const floats = gapM > 0;
  const error = floats ? gapM > SUPPORT_FLOAT_ERROR_M : -gapM > SUPPORT_SINK_ERROR_M;
  if (!error && abs <= SUPPORT_WARN_M) return { gapM, support, issue: null };
  const cm = Math.round(abs * 100);
  const where = support.id === 'floor' ? `the floor (y ${support.top.toFixed(2)} m)` : `"${support.id}" (top ${support.top.toFixed(2)} m)`;
  const what = {
    seated: floats ? 'sits in the void' : 'sinks into the seat',
    floor: floats ? 'sits above the floor' : 'sinks into the floor',
    lying: floats ? 'lies in the void' : 'sinks into the surface',
    kneel: floats ? 'kneels in the air' : 'knees go through the floor',
    crouch: floats ? 'crouches in the air' : 'feet go through the floor',
  }[posture];
  return {
    gapM,
    support,
    issue: {
      code: 'UNSUPPORTED_POSTURE',
      severity: error ? 'error' : 'warning',
      actorId,
      propId: support.id === 'floor' ? (seatItem || null) : support.id,
      gapM: Number(gapM.toFixed(3)),
      detail: `${actorId} ${what}: ${joint} contact ${cm} cm ${floats ? 'above' : 'below'} ${where} (${posture}${seatItem ? `, seatItem "${seatItem}"` : ', no seatItem'})`,
    },
  };
}
