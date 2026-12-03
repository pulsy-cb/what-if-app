// Numeric QA fixes: turn what the QA measured into the exact spec edit to make.
//
// The QA used to say "move the camera closer" or "move the actor closer to the IK target"; the
// agents guessed by how much, often in the wrong direction, and the same cut failed round after
// round. Each issue can now carry:
//   measure: what was measured (screen fractions, NDC, metres, luma...)
//   cause:   the spec element at fault { cutId, actorId?, field, current }
// and suggestFix(issue) returns { text, edits: [{ path, from, to }] } with the value to set.
// Generic: only geometry and spec fields, nothing episode-specific. Pure, browser & Node safe.

const r2 = (v) => Math.round(Number(v) * 100) / 100;
const pct = (v) => `${Math.round(Number(v) * 100)} %`;
const cm = (v) => `${Math.round(Number(v) * 100)} cm`;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const vec = (p) => `[${p.map(r2).join(', ')}]`;
const finite = (...xs) => xs.every((x) => Number.isFinite(Number(x)));

export const LENS_MIN_MM = 18;
export const LENS_MAX_MM = 135;
/** Subject height the fix aims for, as a fraction of the frame height. */
export const TARGET_SUBJECT_FRAC = 0.3;
/** Horizontal NDC the outermost subject point should stay within. */
export const SAFE_EDGE_X = 0.62;
/** Head-top NDC the top of the head should stay under. */
export const SAFE_HEAD_Y = 0.86;
/** Comfortable standing distance from an object to grasp it. */
export const GRASP_STAND_M = 0.4;
/** Minimum distance between two actors' feet. */
export const ACTOR_MIN_GAP_M = 0.5;
export const TARGET_MEAN_LUMA = 0.26;
export const TARGET_SUBJECT_LUMA = 0.2;
export const DEFAULT_LIGHT_INTENSITY = 1.6;

const actorPath = (id) => `actors[${id}]`;

/** New standing spot `standM` in front of `target` on the line actor→target, facing it. */
function standInFront(actorPos, target, standM) {
  const dx = target[0] - actorPos[0];
  const dz = target[2] - actorPos[2];
  const d = Math.hypot(dx, dz);
  if (d < 1e-6) return null;
  const ux = dx / d;
  const uz = dz / d;
  return {
    pos: [r2(target[0] - ux * standM), r2(actorPos[1] ?? 0), r2(target[2] - uz * standM)],
    yaw: r2(Math.atan2(ux, uz)),
    distM: d,
  };
}

function lensFix(currentMm, factor, why) {
  if (!finite(currentMm, factor) || factor <= 0) return null;
  const to = Math.round(clamp(currentMm * factor, LENS_MIN_MM, LENS_MAX_MM));
  if (Math.abs(to - currentMm) < 2) return null;
  return { edit: { path: 'camera.lensMm', from: Math.round(currentMm), to }, text: `camera.lensMm ${Math.round(currentMm)} → ${to} (${why})` };
}

const FIXES = {
  SUBJECT_TOO_SMALL(m, c) {
    if (!finite(m.heightFrac) || m.heightFrac <= 0) return null;
    const target = Math.max(TARGET_SUBJECT_FRAC, (m.minFrac ?? 0) * 1.5);
    const lens = lensFix(m.lensMm, target / m.heightFrac, `${c?.actorId || 'subject'} fills ${pct(m.heightFrac)} of the frame height, aim for ${pct(target)}`);
    const closer = finite(m.camDistM) ? m.camDistM * (1 - m.heightFrac / target) : null;
    const parts = [lens?.text, closer > 0.05 ? `or bring the camera ${cm(closer)} closer` : null].filter(Boolean);
    return parts.length ? { text: parts.join(', '), edits: lens ? [lens.edit] : [] } : null;
  },
  SUBJECT_AT_EDGE(m, c) {
    const edge = Math.abs(Number(m.edgeX));
    if (!finite(edge) || edge <= SAFE_EDGE_X) return null;
    const lens = lensFix(m.lensMm, SAFE_EDGE_X / edge, `${c?.actorId || 'subject'} reaches x=${r2(m.edgeX)} of the frame, keep within ±${SAFE_EDGE_X}`);
    const shift = finite(m.centerX, m.halfWidthAtSubjectM) ? m.centerX * m.halfWidthAtSubjectM : null;
    const parts = [lens?.text, shift && Math.abs(shift) > 0.05 ? `or aim ${cm(Math.abs(shift))} further ${shift > 0 ? 'right' : 'left'} (camera.from.target)` : null].filter(Boolean);
    return parts.length ? { text: parts.join(', '), edits: lens ? [lens.edit] : [] } : null;
  },
  HEAD_CROPPED(m, c) {
    if (!finite(m.headTopY)) return null;
    if (m.headTopY > 0) {
      const lens = lensFix(m.lensMm, SAFE_HEAD_Y / m.headTopY, `top of the head at y=${r2(m.headTopY)}, keep under ${SAFE_HEAD_Y}`);
      const edits = lens ? [lens.edit] : [];
      const angle = c?.current?.angle === 'low' ? { path: 'camera.angle', from: 'low', to: 'level' } : null;
      if (angle) edits.push(angle);
      const parts = [lens?.text, angle ? 'camera.angle low → level' : null, 'or camera.holdBody: true'].filter(Boolean);
      return { text: parts.join(', '), edits };
    }
    const angle = c?.current?.angle === 'high' ? { path: 'camera.angle', from: 'high', to: 'level' } : null;
    return { text: `head below the frame (y=${r2(m.headTopY)}): ${angle ? 'camera.angle high → level' : 'lower the camera'} or camera.holdBody: true`, edits: angle ? [angle] : [] };
  },
  IK_REACH_GAP(m, c) {
    const pos = c?.current;
    if (!Array.isArray(pos) || !Array.isArray(m.targetPos) || !finite(m.gapM)) return null;
    const stand = standInFront(pos, m.targetPos, Math.max(0.3, Math.hypot(m.targetPos[0] - pos[0], m.targetPos[2] - pos[2]) - m.gapM - 0.03));
    if (!stand) return null;
    return {
      text: `${actorPath(c.actorId)}.pos ${vec(pos)} → ${vec(stand.pos)} (hand ${cm(m.gapM)} short of the target)`,
      edits: [{ path: `${actorPath(c.actorId)}.pos`, from: pos.map(r2), to: stand.pos }],
    };
  },
  INTERACTION_INFEASIBLE(m, c) {
    return FIXES._standAt(m, c, `the object is ${finite(m.distM) ? cm(m.distM) : 'too far'} from the feet`);
  },
  HELD_OBJECT_DRIFT(m, c) {
    if (m.missedGrasp) return FIXES._standAt(m, c, `the hand stops ${cm(m.driftM)} short of the object`);
    if (!finite(m.driftM)) return null;
    return { text: `the object floats ${cm(m.driftM)} from the hand: remove the manual ik/holdOffset on ${actorPath(c?.actorId)} and let holdPropId attach it`, edits: [] };
  },
  _standAt(m, c, why) {
    const pos = c?.current;
    if (!Array.isArray(pos) || !Array.isArray(m.propPos)) return null;
    const stand = standInFront(pos, m.propPos, GRASP_STAND_M);
    if (!stand) return null;
    return {
      text: `${actorPath(c.actorId)}.pos ${vec(pos)} → ${vec(stand.pos)}, yaw ${stand.yaw} (facing the object; ${why}, grasp from ${cm(GRASP_STAND_M)})`,
      edits: [
        { path: `${actorPath(c.actorId)}.pos`, from: pos.map(r2), to: stand.pos },
        { path: `${actorPath(c.actorId)}.yaw`, from: null, to: stand.yaw },
      ],
    };
  },
  ACTOR_ACTOR_OVERLAP(m) {
    if (!Array.isArray(m.posA) || !Array.isArray(m.posB) || !finite(m.distM)) return null;
    const dx = m.posB[0] - m.posA[0];
    const dz = m.posB[2] - m.posA[2];
    const d = Math.hypot(dx, dz) || 1;
    const ux = d > 1e-6 ? dx / d : 1;
    const uz = d > 1e-6 ? dz / d : 0;
    const to = [r2(m.posA[0] + ux * ACTOR_MIN_GAP_M), r2(m.posB[1] ?? 0), r2(m.posA[2] + uz * ACTOR_MIN_GAP_M)];
    return {
      text: `${actorPath(m.b)}.pos ${vec(m.posB)} → ${vec(to)} (${m.a} and ${m.b} ${cm(m.distM)} apart, keep ${cm(ACTOR_MIN_GAP_M)})`,
      edits: [{ path: `${actorPath(m.b)}.pos`, from: m.posB.map(r2), to }],
    };
  },
  ACTOR_PROP_PENETRATION(m, c) {
    const pos = c?.current;
    if (!Array.isArray(pos) || !Array.isArray(m.itemCenter) || !finite(m.penM)) return null;
    const dx = pos[0] - m.itemCenter[0];
    const dz = pos[2] - m.itemCenter[2];
    const d = Math.hypot(dx, dz);
    const [ux, uz] = d > 1e-6 ? [dx / d, dz / d] : [0, 1];
    const step = m.penM + 0.06;
    const to = [r2(pos[0] + ux * step), r2(pos[1] ?? 0), r2(pos[2] + uz * step)];
    return {
      text: `${actorPath(c.actorId)}.pos ${vec(pos)} → ${vec(to)} (inside "${m.propId}" by ${cm(m.penM)})`,
      edits: [{ path: `${actorPath(c.actorId)}.pos`, from: pos.map(r2), to }],
    };
  },
  SUBJECT_OCCLUDED(m, c) {
    if (!finite(m.occludedShare)) return null;
    const side = c?.current?.side || 'right';
    const other = side === 'right' ? 'left' : 'right';
    const blocker = String(m.blockerId || '');
    const byActor = blocker.startsWith('actor:') ? blocker.slice('actor:'.length) : null;
    const who = byActor ? `actor "${byActor}"` : `"${blocker || 'an object'}"`;
    const move = byActor ? `move ${actorPath(byActor)}.pos at least 0.5 m sideways` : `move "${blocker || 'the blocker'}" out of the sightline`;
    return {
      text: `${pct(m.occludedShare)} of ${c?.actorId || 'the subject'} hidden by ${who}: camera.side ${side} → ${other}, or ${move}`,
      edits: [{ path: 'camera.side', from: side, to: other }],
    };
  },
  HEAD_OCCLUDED(m, c) {
    return FIXES.SUBJECT_OCCLUDED({ occludedShare: m.occludedShare ?? 1, blockerId: m.blockerId }, c);
  },
  SEEN_FROM_BEHIND(m, c) {
    if (!Array.isArray(m.camPos) || !Array.isArray(m.subjectPos) || !c?.actorId) return null;
    const face = Math.atan2(m.camPos[0] - m.subjectPos[0], m.camPos[2] - m.subjectPos[2]);
    const threeQuarter = r2(face + (c.current?.side === 'left' ? 0.55 : -0.55));
    return {
      text: `${actorPath(c.actorId)}.yaw → ${threeQuarter} (three-quarter toward the camera; ${r2(face)} faces it fully), or put the camera on the other side (camera.side)`,
      edits: [{ path: `${actorPath(c.actorId)}.yaw`, from: null, to: threeQuarter }],
    };
  },
  AXIS_JUMP_180(m, c) {
    const side = c?.current?.side;
    if (!m.prevCutId || !side) return null;
    const other = side === 'right' ? 'left' : 'right';
    return {
      text: `camera.side ${side} → ${other} to stay on the ${m.fromSide} of the ${Array.isArray(m.pair) ? m.pair.join('–') : 'actors'} line like ${m.prevCutId}, or insert a neutral shot between`,
      edits: [{ path: 'camera.side', from: side, to: other }],
    };
  },
  TOO_DARK(m, c) {
    return FIXES._keyLight(m.meanLuma, TARGET_MEAN_LUMA, 'the frame', c);
  },
  SUBJECT_DARK(m, c) {
    return FIXES._keyLight(m.meanLuma, TARGET_SUBJECT_LUMA, c?.actorId || 'the subject', c);
  },
  _keyLight(luma, target, what, c) {
    if (!finite(luma) || luma >= target) return null;
    const intensity = r2(DEFAULT_LIGHT_INTENSITY * clamp(target / Math.max(0.03, luma), 1.2, 4));
    const light = { type: 'point', pos: c?.actorId ? { actor: c.actorId, offset: [0.35, 0.25, 0.6] } : [0, 2.2, 0], intensity };
    return {
      text: `${what} at luma ${r2(luma)} (aim ${target}): add cut.lights ${JSON.stringify(light)}${c?.current?.lighting ? ` or a brighter cut.lighting than "${c.current.lighting}"` : ''}`,
      edits: [{ path: 'lights[+]', from: null, to: light }],
    };
  },
  CLIPPED_HIGHLIGHTS(m) {
    if (!finite(m.clippedPct)) return null;
    const factor = r2(clamp(15 / Math.max(1, m.clippedPct), 0.3, 0.9));
    return { text: `${Math.round(m.clippedPct)} % of pixels clipped: scale cut.lights intensities by ×${factor} or pick a softer cut.lighting`, edits: [] };
  },
  MONOCHROME_FRAME(m, c) {
    if (!finite(m.satMean)) return null;
    const roomRef = c?.current?.room ? ` on room "${c.current.room}"` : '';
    const lookCur = c?.current?.look;
    const lookEdit = lookCur && lookCur !== 'vibrant' && lookCur !== 'drama'
      ? [{ path: 'look', from: lookCur, to: 'vibrant' }]
      : [];
    return {
      text: `frame saturation is flat (satMean=${r2(m.satMean)}, satP90=${r2(m.satP90 ?? 0)}, hueDiversity=${r2(m.hueDiversity ?? 0)}): assign a distinct room.palette${roomRef} (e.g. "petrol_ochre", "nordic_slate", "mediterranean_terracotta")${lookEdit.length ? ` or switch cut.look "${lookCur}" → "vibrant"` : ''}`,
      edits: lookEdit,
    };
  },
  LOW_COLOR_SATURATION(m, c) {
    return FIXES.MONOCHROME_FRAME(m, c);
  },
  SUBJECT_BG_BLEND(m, c) {
    if (!finite(m.subjectBgLumaDelta, m.subjectBgChromaDelta)) return null;
    const who = c?.actorId || 'the subject';
    const roomRef = c?.current?.room ? ` of "${c.current.room}"` : '';
    return {
      text: `${who} blends into the background (lumaDelta=${r2(m.subjectBgLumaDelta)}, chromaDelta=${r2(m.subjectBgChromaDelta)}): switch the room palette/wallColor${roomRef} to contrast with ${who}'s outfit, or add a contrasting rim light in cut.lights`,
      edits: [],
    };
  },
  FOOT_FLOATING(m, c) {
    const pos = c?.current;
    if (!Array.isArray(pos) || !finite(m.gapM)) return null;
    const to = [r2(pos[0]), r2((pos[1] ?? 0) - m.gapM), r2(pos[2])];
    return { text: `${actorPath(c.actorId)}.pos ${vec(pos)} → ${vec(to)} (feet ${cm(m.gapM)} above the floor)`, edits: [{ path: `${actorPath(c.actorId)}.pos`, from: pos.map(r2), to }] };
  },
};

/**
 * @param {{ code: string, measure?: object, cause?: object }} issue
 * @returns {{ text: string, edits: { path: string, from: unknown, to: unknown }[] } | null}
 */
export function suggestFix(issue) {
  if (!issue || typeof issue !== 'object' || !issue.measure) return null;
  const fn = FIXES[String(issue.code || '').toUpperCase()];
  if (!fn || String(issue.code).startsWith('_')) return null;
  try {
    return fn(issue.measure, issue.cause || {}) || null;
  } catch {
    return null;
  }
}

export const NUMERIC_FIX_CODES = Object.freeze(Object.keys(FIXES).filter((k) => !k.startsWith('_')));
