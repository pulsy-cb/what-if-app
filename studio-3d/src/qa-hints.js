// Pure deterministic QA fix-hint generator (browser & Node safe, zero external deps)
import { suggestFix } from './qa-fixes.js';

const CODE_RE = /^([A-Z][A-Z0-9_]+)/;
const CUT_RE = /\(([A-Za-z0-9_-]+(?:\s*->\s*[A-Za-z0-9_-]+)?)\)/;
const BLOCKER_RE = /(?:blocked by|collid(?:ing|es) with|prop[=: ]+)\s*([a-zA-Z0-9_.:-]+)/i;

function extractCode(issue) {
  if (issue && typeof issue === 'object' && issue.code) {
    return String(issue.code).trim().toUpperCase();
  }
  const s = String(issue || '').trim();
  const m = s.match(CODE_RE);
  return m ? m[1] : null;
}

function extractCutId(issue, context = {}) {
  if (context.cutId) return String(context.cutId);
  if (issue && typeof issue === 'object' && issue.cutId) return String(issue.cutId);
  const s = String(issue || '');
  const m = s.match(CUT_RE);
  return m ? m[1] : null;
}

function extractPropId(issue, context = {}) {
  if (context.propId) return String(context.propId);
  if (issue && typeof issue === 'object') {
    if (issue.propId) return String(issue.propId);
    if (Array.isArray(issue.blockers) && issue.blockers.length) return String(issue.blockers[0]);
  }
  const detail = issue && typeof issue === 'object' ? String(issue.detail || '') : String(issue || '');
  const m = detail.match(BLOCKER_RE);
  return m ? m[1] : null;
}

function extractActorId(issue, context = {}) {
  if (context.actorId) return String(context.actorId);
  if (issue && typeof issue === 'object' && issue.actorId) return String(issue.actorId);
  return null;
}

/**
 * Build a concise, actionable 1-sentence fix instruction for a QA finding.
 * @param {object|string} issue
 * @param {object} [context]
 * @returns {{ code: string, cutId: string|null, hint: string, edits?: object[] } | null}
 */
export function buildQaFixHint(issue, context = {}) {
  const code = extractCode(issue);
  if (!code) return null;

  const cutId = extractCutId(issue, context);
  const propId = extractPropId(issue, context);
  const actorId = extractActorId(issue, context);
  const propRef = propId ? ` "${propId}"` : '';
  const actorRef = actorId ? ` for "${actorId}"` : '';

  let hint = null;
  switch (code) {
    case 'HEAD_OCCLUDED':
    case 'SUBJECT_OCCLUDED':
    case 'SIGHTLINE_BLOCKED':
    case 'SIGHTLINE_PARTIAL':
      hint = propId?.startsWith('actor:')
        ? `Adjust camera.side/camera.angle or move actor "${propId.slice('actor:'.length)}" out of the sightline (cut.actors pos) so the subject stays unobstructed.`
        : propId
        ? `Adjust camera.angle/camera.side/camera.from or move blocking prop${propRef} in the room recipe so the subject stays unobstructed.`
        : 'Adjust camera.angle, camera.side, or camera.from (or move the blocking furniture) so the subject head and torso stay unobstructed.';
      break;
    case 'FOREGROUND_BLOCKER':
      hint = `An object${propRef} between the camera and the people fills the frame or hides a face, and no nearby angle clears it: move the piece (cut.pieces pos) or the actors so it is beside or behind them, change camera.side/camera.angle/cam, or drop the piece from this cut.`;
      break;
    case 'UNSUPPORTED_POSTURE':
      hint = `The body${actorRef} does not rest on anything real: give a seated/lying actor a seatItem naming a real seat, bed or sofa${propRef ? ` (nearest:${propRef})` : ''}, or put pos on it (for "lie", pos is the feet and the body extends ~1.6 m along yaw); match seatHeight/lieHeight to the surface top, or switch the action to "stand"/"floor".`;
      break;
    case 'FOCUS_POINT_ON_ACTOR':
      hint = 'camera.focus is for object inserts (a ~0.75 m high-angle shot that ignores cam/side/angle). To frame a character, remove camera.focus and use camera { cam, on, side, angle }; for a hand or object near the actor, use focus { type: "prop", id } or a point with an explicit offset.';
      break;
    case 'EMPTY_FRAME':
      hint = 'The frame is a featureless surface: the camera is against a wall, inside a large prop, or looking at nothing. For a big focus prop (house, car) use cam "wide"/"establishing" without focus or set camera.focus.offset further back; for pov, turn the actor toward the scene; otherwise frame an actor with camera.on.';
      break;
    case 'FRAMED_ACTOR_MISSING':
      hint = 'camera.on names an actor who is not visible: move the actor into the shot (pos), drop camera.focus or switch to cam "medium"/"wide" so both the actor and the object read; use cam "close" + focus only for a true object insert.';
      break;
    case 'GROUP_SPLIT_SUGGESTED':
      hint = 'Too many people for one 9:16 frame in this room: cover the scene instead of squeezing it. Keep this framing on the speaker and add camera.beats cuts to the others, e.g. beats: [{ atWord: 4, cut: true, cam: "medium", on: "<other>", group: false }, { atWord: 9, cut: true, cam: "close", on: "<listener>" }], or split the cut into separate shots. Alternatively bring the actors closer together (pos).';
      break;
    case 'INTERACTION_INFEASIBLE':
    case 'HELD_OBJECT_DRIFT':
      hint = `The object${propRef} is not in the hand${actorRef}. If the hand never reached it, stand the actor within arm's reach (feet 0.3-0.45 m from the object, facing it) or start the cut with the object already held: action "stand" + holdPropId + holdPose "carry"/"inspect". If it floats, drop the manual ik/holdOffset and let holdPropId attach it to the palm (or ik.rightArm.carryProp with carryGrip "pinch" for thin objects, "palm" for phones and mugs).`;
      break;
    case 'ACTOR_CUT_OFF':
      hint = 'A wide/establishing/deep shot frames every actor of the cut: move the cut-off actor closer to the others (pos), set camera.group to the people who must read (e.g. ["mere","pere"]), or use camera.group: false with cam "medium" for a deliberate single.';
      break;
    case 'HEAD_CROPPED':
      hint = 'Lower camera.lensMm (wider angle), step camera.from back, or set camera.holdBody: true to keep full headroom inside frame.';
      break;
    case 'SUBJECT_AT_EDGE':
      hint = 'Recenter camera.target on the subject or set camera.holdBody: true (or widen camera.lensMm) so the subject is not near the frame edge.';
      break;
    case 'SUBJECT_NOT_IN_FRAME':
      hint = 'Aim camera.from.target or camera.on at the subject, or use camera.subjects / camera.holdBody: true to keep them inside frame.';
      break;
    case 'SUBJECT_TOO_SMALL':
      hint = 'Move the camera closer or switch to a tighter lens (camera.lensMm: 50-85mm / lower fov) so the subject fills more of the frame.';
      break;
    case 'SEEN_FROM_BEHIND':
      hint = 'Rotate the actor yaw toward the camera (or use faceActor) or move the camera to the front 3/4 side.';
      break;
    case 'CAMERA_OUT_OF_BOUNDS':
      hint = 'Move camera.from.pos inside the room bounds or use a preset camera (medium/wide/close) that clamps inside walls.';
      break;
    case 'CAMERA_IN_GEOMETRY':
      hint = 'Offset camera.from.pos clear of walls and furniture, or switch to a preset camera.';
      break;
    case 'CAMERA_BELOW_FLOOR':
      hint = 'Raise camera.from.pos[1] above 0.35m so the camera stays cleanly above the floor.';
      break;
    case 'CAMERA_ROLL':
      hint = 'Keep camera.tilt within ±10 degrees unless an intentional Dutch angle is required.';
      break;
    case 'AXIS_JUMP_180':
      hint = 'Keep camera.side on the same side of the actor-to-actor axis as the previous cut, or insert a neutral establishing/insert cut.';
      break;
    case 'TOO_DARK':
    case 'SUBJECT_DARK':
    case 'EXPOSURE_FAIL':
      hint = 'Switch to a brighter lighting preset ("day", "golden", "afternoon"), raise lightingOverride.exposure, or add a warm key/fill light in cut.lights aimed at the subject.';
      break;
    case 'CLIPPED_HIGHLIGHTS':
      hint = 'Lower lightingOverride.exposure (around 0.85-0.95) or reduce intensity on bright cut.lights to recover blown highlights.';
      break;
    case 'LOW_SUBJECT_CONTRAST':
    case 'LIGHTING_WARN':
      hint = 'Add a contrasting rim or key light in cut.lights aimed at the subject, or shift the camera angle against a darker/lighter background wall.';
      break;
    case 'MONOCHROME_FRAME':
    case 'LOW_COLOR_SATURATION':
      hint = 'Give the room a richer location palette (room.palette: e.g. "nordic_slate", "petrol_ochre", "mediterranean_terracotta", "bistro_forest") or wallColor/accentColor, or switch cut.look ("vibrant" | "drama" | "revelation") to eliminate flat washed-out beige/grey frames.';
      break;
    case 'SUBJECT_BG_BLEND':
      hint = `Subject${actorRef} blends into the wall/background: change the room palette/wallColor (or frame against the accentWall), adjust the character's outfit contrast, or add a warm/cool rim light in cut.lights.`;
      break;
    case 'FLAT_COLOR_GRADING':
      hint = 'Vary cut.look across narrative beats ("tension" on counter-examples/conflict, "memory" on flashbacks, "drama" on emotional peaks, "revelation" on payoffs) instead of keeping every cut in one flat look.';
      break;
    case 'IK_REACH_GAP':
      hint = `Move the actor${actorRef} closer to the IK target (<= 0.65m) or place the graspable prop nearer the table edge in interactions.graspables.`;
      break;
    case 'FOOT_FLOATING':
    case 'FOOT_SINKING':
      hint = `Enable ik: { groundFeet: true }${actorRef} or align actor pos[1] with the floor elevation.`;
      break;
    case 'LIMB_SELF_INTERSECTION':
      hint = `At the reported time, change the arm gesture, elbow IK pole or stance${actorRef} to clear the named body part.`;
      break;
    case 'LIMB_PROP_INTERSECTION':
      hint = `At the reported time, move the limb trajectory or actor${actorRef} clear of prop${propRef} while preserving intended contact.`;
      break;
    case 'ACTOR_PROP_PENETRATION':
    case 'MECHANICS_FAIL':
    case 'MECHANICS_WARN':
      hint = propId
        ? `Shift actor${actorRef} pos away from colliding prop${propRef} using actionAnchors/sockets, or bind seatItem/holdPropId if interacting with it.`
        : `Shift actor${actorRef} pos away from colliding furniture using actionAnchors/sockets, or bind seatItem/holdPropId.`;
      break;
    case 'ACTOR_ACTOR_OVERLAP':
      hint = 'Set distinct pos: [x, 0, z] at least 0.55m apart for each actor in cut.actors (using actionAnchors/sockets) so characters do not clip through each other.';
      break;
    case 'STATIC_LONG_CUT':
      hint = 'Add actor.beats, camera.beats, walk_to/walk_line, or handover/duo so the long cut has visible progression.';
      break;
    case 'MONOTONOUS_ACTING':
      hint = `Replace static "stand"${actorRef} with a concrete gesture, action ("seat", "phone", "walk_to", "bend_inspect"), or beats.`;
      break;
    case 'LIP_SYNC_LEAK':
      hint = 'Restrict dialogueSpans strictly to on-screen spoken lines and never include voiceover narration.';
      break;
    case 'DUPLICATE_FRAMING':
      hint = 'Vary camera.cam, camera.angle (low/level/high), camera.side, or camera.lensMm between consecutive cuts in the same room.';
      break;
    case 'FLAT_CAMERA_HEIGHT':
      hint = 'Vary explicit camera.from.pos[1] or camera.angle across cuts (low ~0.9m, eye ~1.45m, high ~2.0m).';
      break;
    case 'CAMERA_STARE_OVERUSE':
      hint = 'Replace excessive lookAt: "camera" with lookAt aimed at the conversation partner, a prop, or off-axis focal points.';
      break;
    case 'FLAT_FRONT_YAW':
      hint = 'Turn standing actors to a 3/4 angle (yaw ~ ±0.4 to ±0.8 rad) or use faceActor instead of facing straight front (yaw = 0).';
      break;
    case 'MONOTONY_RISK':
      hint = 'Introduce a second room or vary lighting presets/cut.lights across cuts to break visual monotony.';
      break;
    case 'EMPTY_CAST':
      hint = 'Add cast characters ({ id, label, vrmFile }) via studio3d_write_episode or actor.vrm in studio3d_edit_shot before rendering.';
      break;
    case 'EMPTY_EPISODE_ACTORS':
      hint = 'Stage actors with pos, action, gesture, and beats in cut.actors via studio3d_edit_shot on each story cut.';
      break;
    case 'NO_ACTORS_STAGED':
      hint = 'Add at least one actor with pos, action, and beats in cut.actors (or mark cut.subject: "insert2d" with overlay/pieces).';
      break;
    case 'MISSING_STAGING_CARDS':
      hint = 'Call studio3d_stage_shots with concrete physical actions for every cut before editing shots and requesting review.';
      break;
    case 'MISSING_DIRECTOR':
      hint = 'Call studio3d_write_director with >= 200 characters of direction notes before requesting review.';
      break;
    case 'CAMERA_TELEPORT_JUMP':
      hint = 'Initialize walkTo/route at cut start (or align actor yaw / use camera.followActor or camera.beats with explicit cut:true) to eliminate abrupt mid-shot camera jumps.';
      break;
    case 'FOOT_SLIDING':
      hint = `Use grounded walking (plantFeet: true / calibrated walk_to route duration matching distance)${actorRef || ' for the walking actor'} so stance feet do not slip across the floor.`;
      break;
    case 'MISSING_PROP_ASSET':
    case 'MISSING_REQUIRED_PROP':
      hint = propId
        ? `Add missing story prop${propRef} to the room items (Polyfork or prop_recipe) or cut.pieces instead of omitting it.`
        : 'Add every required narrative prop to room items or cut.pieces so actions reference real visible geometry.';
      break;
    case 'MISSING_GESTURE_ASSET':
      hint = 'Reference an existing .vrma gesture from studio3d_list_gestures or create one via studio3d_create_gesture.';
      break;
    case 'FRAMING_MONOTONY':
    case 'ESTABLISHING_OVERUSE':
      hint = 'Diversify camera.cam across establishing, wide, medium, close, ots, detail, top, and phone with varied lensMm (28/35/50/85mm) instead of repeating establishing shots.';
      break;
    case 'WEAK_HOOK':
      hint = 'Opening cut C01 must be <= 2.0 s AND include a hook punch: tight framing (cam "close"|"detail"|"top"|"pov"|"phone"), kinetic move ("snap"|"whip"), cut.vfx ("impact_flash"|"burst"|"speed_lines"|"camera_shake"), B-roll focus, or a hook title/stamp overlay.';
      break;
    case 'LOW_ENERGY_CUT':
      hint = 'Every cut > 1.5 s needs at least 1 event: set a non-static camera.move ("push"|"pull"|"pan"|"snap"|"whip"), add camera.beats / cut.vfx / cut.sfx / cut.overlay / cut.transition, or shorten the cut to <= 1.5 s.';
      break;
    case 'STATIC_OVERUSE':
    case 'CAMERA_MOVE_MONOTONY':
      hint = 'No single camera.move (including "still") may exceed 55% of cuts: actively mix "push", "pull", "pan", "snap", "whip", and "still" across the episode.';
      break;
    case 'CAMERA_MOVE_STREAK':
      hint = 'Never repeat the same camera.move 3 cuts in a row: switch the middle cut to a contrasting move ("push", "pull", "pan", "snap", "whip") or add camera.beats.';
      break;
    case 'FACELESS_STAGING_GAP':
      hint = 'Stage at least one actor in cut.actors, or turn this cut into an intentional B-roll shot (cam "detail"|"top" with zone/focus, or cam "phone" with overlay/phoneShot).';
      break;
    case 'NO_VFX_USED':
      hint = 'Add 2-4 expressive 3D/2D VFX across emotional beats: cut.vfx ("burst", "speed_lines", "impact_flash", "dramatic_vignette", "camera_shake", "dust_motes", "rain", "sparkles") or actors[].charFx ("shock_excl", "sweat_drop", "anger_vein", "focus").';
      break;
    case 'NO_TRANSITIONS_USED':
      hint = 'Mark scene or beat shifts with cut.transition ("whip"|"flash"|"fade"|"glitch"), camera.move ("whip"|"snap"), or cut.vfx [{ type: "whip_blur"|"impact_flash" }].';
      break;
    case 'DIALOGUE_SPEAKER_MISSING':
      hint = 'Stage the dialogueSpan speaker inside the cut covering their spoken line, or adjust dialogueSpans timestamps to match on-screen speech.';
      break;
    case 'WARDROBE_CONTRAST':
      hint = 'Vary cast top colour families across characters and against room wallColor using studio3d_wardrobe_brief + studio3d_create_character_variant (patch.outfit.tops), or adjust wallColor in the room recipe.';
      break;
    case 'LOW_AUDIO_DENSITY':
      hint = 'Moins de 50 % des coupes disposent d’un bruitage audible : ajoute des SFX narratifs/transitions (whoosh_fast, clink, paper_land, chair_scrape, boom_impact, phone_notif) sur les coupes silencieuses via studio3d_set_sfx ou via des interactions 3D concrètes.';
      break;
    case 'NO_HOOK_SOUND':
      hint = 'Aucun son d’accroche dans la première seconde (0.0–1.0 s) : ajoute un SFX marquant dès l’ouverture (atSec <= 0.8 s, ex. whoosh_fast, boom_impact, phone_notif, clink ou door_creak) via studio3d_set_sfx.';
      break;
    case 'MISSING_REVERSAL_RISER':
      hint = 'Aucune montée sonore avant le retournement ou temps fort : ajoute un riser ou build-up (riser_tension, whoosh_heavy, power_hum ou heartbeat_loop) 1 à 2 s avant la coupe de bascule via studio3d_set_sfx.';
      break;
    default:
      hint = null;
  }

  // Measured issues (issue.measure + issue.cause) get the exact value to set first; the generic
  // advice stays as the fallback and as the "why".
  const fix = issue && typeof issue === 'object' ? suggestFix({ ...issue, code }) : null;
  if (fix) return { code, cutId, hint: hint ? `${fix.text}. ${hint}` : fix.text, edits: fix.edits };
  if (!hint) return null;
  return { code, cutId, hint };
}

/**
 * Collect deduplicated, formatted fix hints for a list of QA issues.
 * @param {Array<object|string>} issues
 * @param {object} [context]
 * @returns {string[]}
 */
export function collectCutFixHints(issues, context = {}) {
  const seen = new Set();
  const out = [];
  for (const issue of issues || []) {
    const built = buildQaFixHint(issue, context);
    if (!built) continue;
    const prefix = built.cutId ? `[${built.cutId}] ` : '';
    const line = `${prefix}${built.code}: ${built.hint}`;
    const key = `${built.cutId || ''}|${built.code}|${built.hint}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line);
  }
  return out;
}
