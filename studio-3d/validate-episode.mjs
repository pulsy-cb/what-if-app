import { isValidModelId } from './src/polypizza-registry.mjs';
import { episodeActorLists, gestureAsset } from './episode-assets.mjs';
import { handoverTrack } from './src/handover-track.js';
import { findNavRoute } from './src/nav-route.js';
import { validateSpeedEnvelope } from './src/speed-envelope.js';
import { LIGHTING_PRESETS } from './src/cinema-lighting.js';
import { LOOK_GRADE_NAMES, isValidLookGrade } from './src/color-grade.js';
import { validatePropRecipe } from './src/prop-recipe.js';

/** Mirrors Object.keys(CARRY_GRIPS) in src/vrm-ik.js (kept literal to avoid loading the runtime here; tested). */
export const CARRY_GRIP_NAMES = ['pinch', 'palm'];

const VALID_LIGHTING = new Set(Object.keys(LIGHTING_PRESETS));
const VALID_CAMS = new Set(['establishing', 'wide', 'medium', 'close', 'deep', 'ots', 'pov', 'detail', 'top', 'phone']);
const VALID_ANGLES = new Set(['low', 'level', 'high']);
const VALID_VIEWS = new Set(['front', 'reverse', 'profile', 'back', 'three_quarter']);
const VALID_FOREGROUNDS = new Set(['doorframe', 'plant', 'shoulder', 'lamp', 'curtain', 'chair', 'auto', 'none']);
const VALID_TRANSITIONS = new Set(['cut', 'none', 'whip', 'whip-left', 'whip-right', 'flash', 'fade', 'glitch', 'blackout']);
const VALID_OVERLAY_TYPES = new Set(['notif', 'chat', 'story', 'phone_photo', 'title_card', 'stamp', 'tag']);
const VALID_PIECE_KINDS = new Set([
  'report', 'card', 'sign', 'counter', 'kettle', 'hospitalBed',
  'shelf', 'food', 'glass', 'river', 'tree', 'recipe', 'glb',
]);
const VALID_POSTURES = new Set(['upright', 'neutral', 'bend_inspect', 'look_under', 'lean_forward', 'slouch']);
const VALID_HOLD_POSES = new Set(['carry', 'present', 'offer', 'eat_bite', 'inspect', 'none']);

function routePoint(input, room, context) {
  if (Array.isArray(input) && input.length === 2 && input.every(Number.isFinite)) return input;
  if (Array.isArray(input) && input.length === 3 && input.every(Number.isFinite)) return [input[0], input[2]];
  if (typeof input === 'string') {
    const anchor = (room.items || []).find((item) => item.id === input);
    if (anchor) return [anchor.centerX, anchor.centerZ];
  }
  if (input && typeof input === 'object' && typeof input.anchor === 'string') {
    const anchor = (room.items || []).find((item) => item.id === input.anchor);
    const offset = input.offset || [0, 0];
    if (anchor && Array.isArray(offset) && offset.length === 2 && offset.every(Number.isFinite)) {
      return [anchor.centerX + offset[0], anchor.centerZ + offset[1]];
    }
  }
  throw new Error(`${context}: invalid navigation point ${JSON.stringify(input)}`);
}

function prepareWalkRoute(motion, target, room, context) {
  if (!motion.walkTo || (motion.action && motion.action !== 'walk_to')) return;
  if (!motion.action) target.action = 'walk_to';
  const from = routePoint(motion.from || [motion.pos?.[0] ?? 0, motion.pos?.[2] ?? 0], room, context);
  const to = routePoint(motion.walkTo, room, context);
  let route = findNavRoute(room, from, to);
  if (!route.length && typeof motion.walkTo === 'string') {
    const anchor = (room.items || []).find((item) => item.id === motion.walkTo);
    if (anchor) {
      const minX = anchor.worldMinX ?? anchor.fp?.minX ?? (anchor.centerX - 0.4);
      const maxX = anchor.worldMaxX ?? anchor.fp?.maxX ?? (anchor.centerX + 0.4);
      const minZ = anchor.worldMinZ ?? anchor.fp?.minZ ?? (anchor.centerZ - 0.4);
      const maxZ = anchor.worldMaxZ ?? anchor.fp?.maxZ ?? (anchor.centerZ + 0.4);
      const cx = anchor.centerX;
      const cz = anchor.centerZ;
      const pad = 0.35;
      const perimeter = [
        [cx, maxZ + pad],
        [cx, minZ - pad],
        [maxX + pad, cz],
        [minX - pad, cz],
        [maxX + pad, maxZ + pad],
        [minX - pad, maxZ + pad],
        [maxX + pad, minZ - pad],
        [minX - pad, minZ - pad],
      ];
      for (const cand of perimeter) {
        route = findNavRoute(room, from, cand);
        if (route.length) break;
      }
    }
  }
  target.route = route;
  if (!target.route.length) throw new Error(`${context}: no clear route to the destination`);
}

function validateBeat(beat, context, words, cut) {
  if (beat.atWord !== undefined) {
    const word = Number.isInteger(beat.atWord) ? words[beat.atWord] : null;
    if (!word || !Number.isFinite(word.s)) throw new Error(`${context}: invalid word index ${beat.atWord}`);
    if (cut && (word.s < cut.startSec - 0.0001 || word.s >= cut.endSec)) {
      throw new Error(`${context}: word ${beat.atWord} is outside this cut`);
    }
  }
  if (beat.atSec !== undefined && !Number.isFinite(beat.atSec)) throw new Error(`${context}: invalid atSec`);
  if (beat.atLocalSec !== undefined && (!Number.isFinite(beat.atLocalSec) || beat.atLocalSec < 0 ||
      (cut && beat.atLocalSec >= cut.endSec - cut.startSec + 0.0001))) {
    throw new Error(`${context}: invalid atLocalSec`);
  }
}

export function validateEpisodeTimeline(ep, scenes, words, castIds) {
  if (!Number.isFinite(ep.durationSec) || ep.durationSec <= 0) throw new Error('durationSec must be positive');
  if (ep.fps !== undefined && (!Number.isInteger(ep.fps) || ep.fps <= 0)) throw new Error('fps must be a positive integer');
  for (const field of ['look', 'grade']) {
    if (ep[field] !== undefined && ep[field] !== null && ep[field] !== '' && !isValidLookGrade(String(ep[field]))) {
      throw new Error(`Episode ${field} "${ep[field]}" is invalid (valid: ${LOOK_GRADE_NAMES.join(', ')})`);
    }
  }
  if (!Array.isArray(ep.cuts) || !ep.cuts.length) throw new Error('cuts must be a non-empty array');
  for (const sp of (ep.dialogueSpans || [])) {
    if (sp && typeof sp === 'object') {
      if (sp.actor && !sp.speaker) throw new Error('Episode dialogueSpans must use "speaker": "<actorId>" (not "actor")');
      if (sp.speaker && !castIds.has(sp.speaker)) throw new Error(`Episode dialogueSpans unknown speaker "${sp.speaker}"`);
    }
  }
  const ids = new Set();
  let end = 0;
  for (const cut of ep.cuts) {
    if (!cut.id || ids.has(cut.id)) throw new Error(`Missing or duplicate cut id: ${cut.id}`);
    ids.add(cut.id);
    const context = `Cut ${cut.id}`;
    if (!Number.isFinite(cut.startSec) || !Number.isFinite(cut.endSec) ||
        Math.abs(cut.startSec - end) > 0.0001 || cut.endSec <= cut.startSec) {
      throw new Error(`${context}: cuts must be consecutive and have a positive duration (expected start ${end})`);
    }
    end = cut.endSec;
    if (!Object.hasOwn(scenes, cut.room)) throw new Error(`${context}: unknown room "${cut.room}"`);
    if (cut.lighting !== undefined && !VALID_LIGHTING.has(String(cut.lighting))) {
      throw new Error(`${context}: unknown lighting "${cut.lighting}" (valid: ${[...VALID_LIGHTING].join(', ')})`);
    }
    for (const field of ['look', 'grade']) {
      const val = cut[field];
      if (val !== undefined && val !== null && val !== '' && val !== 'default' && val !== 'none' && !isValidLookGrade(String(val))) {
        throw new Error(`${context}: unknown ${field} "${val}" (valid: ${LOOK_GRADE_NAMES.join(', ')})`);
      }
    }
    if (Array.isArray(cut.beats) && cut.beats.length > 0) {
      throw new Error(`${context}: top-level cut.beats is ignored by runtime — move actor beats into cut.actors[i].beats and camera beats into cut.camera.beats`);
    }
    const pieces = new Set();
    for (const p of (cut.pieces || [])) {
      if (!p || typeof p !== 'object' || !p.id) {
        throw new Error(`${context}: every cut.pieces entry must have a valid id`);
      }
      if (p.position !== undefined) {
        throw new Error(`${context}: piece "${p.id}" uses "position" which is ignored — use pos: [x, y, z]`);
      }
      if (p.pos !== undefined && (!Array.isArray(p.pos) || p.pos.length !== 3 || !p.pos.every(Number.isFinite))) {
        throw new Error(`${context}: piece "${p.id}" pos must be a 3-number [x, y, z] array`);
      }
      if (p.kind === 'glb') {
        if (!isValidModelId(p.model)) throw new Error(`${context}: glb piece "${p.id}" needs model: "<Poly Pizza id>" (studio3d_search_polypizza, then studio3d_get_polypizza)`);
        const sized = [p.height, p.length].filter((v) => v !== undefined);
        if (sized.length !== 1 || !(Number(sized[0]) > 0 && Number(sized[0]) <= 30)) {
          throw new Error(`${context}: glb piece "${p.id}" needs exactly one of height | length, in metres (0 < m <= 30): a downloaded model has arbitrary units`);
        }
        pieces.add(p.id);
        continue;
      }
      const isRecipePiece = p.kind === 'recipe' || p.asset === 'prop_recipe' || Boolean(p.recipe) || Boolean(p.preset);
      if (isRecipePiece) {
        const targetRec = p.recipe || p.params || (p.preset ? p : null);
        if (!targetRec) throw new Error(`${context}: piece "${p.id}" requires recipe or preset`);
        validatePropRecipe(targetRec);
      } else if (!VALID_PIECE_KINDS.has(p.kind)) {
        throw new Error(`${context}: piece "${p.id}" has invalid kind "${p.kind}" (valid: ${[...VALID_PIECE_KINDS].join(', ')} or preset/recipe)`);
      }
      pieces.add(p.id);
    }
    const roomProps = new Set((scenes[cut.room].items || []).map((p) => p.id));
    if (Array.isArray(cut.requiredProps)) {
      for (const pid of cut.requiredProps) {
        if (!roomProps.has(pid) && !pieces.has(pid)) {
          throw new Error(`${context}: requiredProp "${pid}" not found in room "${cut.room}" items or cut.pieces`);
        }
      }
    }
    const checkMotion = (motion) => {
      validateBeat(motion, context, words, cut);
      if (motion.pos !== undefined) {
        if (!Array.isArray(motion.pos) || motion.pos.length !== 3 || !motion.pos.every(Number.isFinite)) {
          throw new Error(`${context}: actor pos must be a 3-number [x, y, z] array`);
        }
      }
      if (motion.yaw !== undefined && !Number.isFinite(Number(motion.yaw))) {
        throw new Error(`${context}: actor yaw must be a number in radians (e.g. 0, 0.6, -0.6, 3.14), or use faceActor (got ${JSON.stringify(motion.yaw)})`);
      }
      if (motion.posture !== undefined && !VALID_POSTURES.has(motion.posture)) {
        throw new Error(`${context}: unknown posture "${motion.posture}" (valid: ${[...VALID_POSTURES].join(', ')})`);
      }
      if (motion.holdPose !== undefined && !VALID_HOLD_POSES.has(motion.holdPose)) {
        throw new Error(`${context}: unknown holdPose "${motion.holdPose}" (valid: ${[...VALID_HOLD_POSES].join(', ')})`);
      }
      if (motion.gesture && !gestureAsset(motion.gesture)) throw new Error(`${context}: unknown gesture "${motion.gesture}"`);
      if (motion.heldPiece && !pieces.has(motion.heldPiece.id)) throw new Error(`${context}: unknown piece "${motion.heldPiece.id}"`);
      if (motion.holdPropId && !roomProps.has(motion.holdPropId) && !pieces.has(motion.holdPropId)) {
        throw new Error(`${context}: unknown holdPropId "${motion.holdPropId}" (not in room items or cut.pieces)`);
      }
      if (motion.action === 'phone' && motion.holdPropId) {
        throw new Error(`${context}: uses action "phone" (which already provides a calibrated handheld phone); remove holdPropId`);
      }
      if (motion.releaseAt !== undefined) {
        if (!motion.releaseAt || typeof motion.releaseAt !== 'object') throw new Error(`${context}: releaseAt must be { atWord } | { atSec } | { atLocalSec }`);
        if (!motion.holdPropId) throw new Error(`${context}: releaseAt needs holdPropId (the object to let go)`);
        validateBeat(motion.releaseAt, `${context} releaseAt`, words, cut);
      }
      if (motion.seatItem && !roomProps.has(motion.seatItem)) {
        throw new Error(`${context}: unknown room item "${motion.seatItem}"`);
      }
      if (motion.ik !== undefined) {
        if (!motion.ik || typeof motion.ik !== 'object') throw new Error(`${context}: ik must be an object`);
        const allowedIk = new Set(['leftArm', 'rightArm', 'leftLeg', 'rightLeg', 'groundFeet', 'reachInSec']);
        for (const k of Object.keys(motion.ik)) {
          if (!allowedIk.has(k)) throw new Error(`${context}: unknown ik key "${k}"`);
        }
        for (const limb of ['leftArm', 'rightArm', 'leftLeg', 'rightLeg']) {
          const ls = motion.ik[limb];
          if (!ls) continue;
          const tgt = ls.target ?? ls;
          const validVec = Array.isArray(tgt) && tgt.length === 3 && tgt.every(Number.isFinite);
          const validProp = typeof tgt === 'string' && (roomProps.has(tgt) || pieces.has(tgt));
          const validActor = tgt && typeof tgt === 'object' && !Array.isArray(tgt) && castIds.has(tgt.actor);
          if (!validVec && !validProp && !validActor) {
            throw new Error(`${context}: invalid ik.${limb} target`);
          }
          if (ls.carryProp && !roomProps.has(ls.carryProp) && !pieces.has(ls.carryProp)) {
            throw new Error(`${context}: unknown ik.${limb}.carryProp "${ls.carryProp}"`);
          }
          if (ls.carryGrip !== undefined) {
            if (!CARRY_GRIP_NAMES.includes(ls.carryGrip)) {
              throw new Error(`${context}: ik.${limb}.carryGrip must be one of ${CARRY_GRIP_NAMES.join(', ')} (pinch: card/ticket/key/banknote; palm: phone/mug/bottle)`);
            }
            if (!ls.carryProp) throw new Error(`${context}: ik.${limb}.carryGrip needs carryProp (the held object id)`);
          }
        }
      }
    };
    const overlays = [cut.overlay, ...(cut.overlays || [])];
    for (const overlay of overlays) {
      if (!overlay) continue;
      if (typeof overlay !== 'object' || !VALID_OVERLAY_TYPES.has(overlay.type)) {
        throw new Error(`${context}: overlay requires a valid "type" (${[...VALID_OVERLAY_TYPES].join('|')}); bare { text } is never drawn`);
      }
      if (overlay.type === 'chat' && (!Array.isArray(overlay.messages) || overlay.messages.length === 0)) {
        throw new Error(`${context}: chat overlay requires a non-empty messages[] array`);
      }
      const insetRoom = overlay?.phoneScene?.room;
      if (insetRoom && !Object.hasOwn(scenes, insetRoom)) throw new Error(`${context}: unknown PiP room "${insetRoom}"`);
    }
    if (cut.phoneShot !== undefined) {
      if (!cut.phoneShot || typeof cut.phoneShot !== 'object' || Array.isArray(cut.phoneShot)) {
        throw new Error(`${context}: cut.phoneShot must be an object ({ groupTitle|name, messages?, notify?, typing?, time?, battery?, phoneScene? })`);
      }
      const psRoom = cut.phoneShot?.phoneScene?.room;
      if (psRoom && !Object.hasOwn(scenes, psRoom)) throw new Error(`${context}: unknown phoneShot PiP room "${psRoom}"`);
    }
    const fgVal = cut.foreground ?? cut.fg ?? cut.camera?.foreground ?? cut.camera?.fg;
    if (fgVal !== undefined && !VALID_FOREGROUNDS.has(String(fgVal))) {
      throw new Error(`${context}: invalid foreground "${fgVal}" (valid: ${[...VALID_FOREGROUNDS].join('|')})`);
    }
    if (cut.transition !== undefined) {
      const trType = typeof cut.transition === 'string' ? cut.transition : cut.transition?.type;
      if (!trType || !VALID_TRANSITIONS.has(String(trType).toLowerCase())) {
        throw new Error(`${context}: invalid transition "${trType}" (valid: ${[...VALID_TRANSITIONS].join('|')})`);
      }
    }
    for (const sp of [...(cut.dialogueSpans || []), ...(cut.dialogue || [])]) {
      if (!sp || typeof sp !== 'object') continue;
      if (sp.actor && !sp.speaker) {
        throw new Error(`${context}: dialogueSpans must use "speaker": "<actorId>" (not "actor")`);
      }
      if (sp.speaker && !castIds.has(sp.speaker)) {
        throw new Error(`${context}: dialogueSpans unknown speaker "${sp.speaker}"`);
      }
    }
    for (const [index, actors] of episodeActorLists(cut).entries()) {
      const active = new Set();
      for (const actor of actors) {
        if (!castIds.has(actor.id) || active.has(actor.id)) throw new Error(`${context}: unknown or duplicate actor "${actor.id}"`);
        active.add(actor.id);
        const validateMotion = index === 0 ? checkMotion : (motion) => {
          validateBeat(motion, context, words, cut);
          if (motion.gesture && !gestureAsset(motion.gesture)) throw new Error(`${context}: unknown gesture "${motion.gesture}"`);
        };
        validateMotion(actor);
        if (index === 0) {
          prepareWalkRoute(actor, actor, scenes[cut.room], context);
          const hasAnyWalkDest = Boolean(actor.walkTo || actor.route?.length) ||
            (actor.beats || []).some((b) => Boolean(b.walkTo || b.route?.length));
          if (actor.action === 'walk_to' && !hasAnyWalkDest) {
            throw new Error(`${context}: actor "${actor.id}" has action "walk_to" without any walkTo destination or route`);
          }
        }
        let motion = actor;
        for (const beat of actor.beats || []) {
          validateMotion(beat);
          motion = { ...motion, ...beat };
          if (index === 0 && ['action', 'walkTo', 'from', 'pos'].some((key) => Object.hasOwn(beat, key))) {
            prepareWalkRoute(motion, beat, scenes[cut.room], context);
          }
        }
      }
      if (index === 0 && actors.length >= 2) {
        const staticPlaced = actors.filter((a) => !a.seatItem && !['walk_to', 'walk_line', 'walk_navmesh'].includes(a.action || ''));
        for (let i = 0; i < staticPlaced.length; i++) {
          for (let j = i + 1; j < staticPlaced.length; j++) {
            const pa = staticPlaced[i].pos || [0, 0, 0];
            const pb = staticPlaced[j].pos || [0, 0, 0];
            if (Math.hypot(pa[0] - pb[0], pa[2] - pb[2]) < 0.15) {
              throw new Error(`${context}: actors "${staticPlaced[i].id}" and "${staticPlaced[j].id}" share the same static pos (${JSON.stringify(pa)}) — set distinct [x, 0, z] positions >= 0.45m apart`);
            }
          }
        }
      }
    }
    for (const beat of cut.camera?.beats || []) validateBeat(beat, context, words, cut);
    if (cut.contact !== undefined) {
      const contact = cut.contact;
      if (!contact || typeof contact.intention !== 'string' || !contact.intention.trim() ||
          ['atWord', 'atSec', 'atLocalSec'].filter((key) => contact[key] !== undefined).length !== 1) {
        throw new Error(`${context}: contact requires an intention and one time anchor`);
      }
      validateBeat(contact, context, words, cut);
      const sec = contact.atSec ?? (contact.atLocalSec !== undefined ? cut.startSec + contact.atLocalSec : words[contact.atWord].s);
      if (sec <= cut.startSec || sec >= cut.endSec) throw new Error(`${context}: contact must be inside the cut`);
    }
    if (cut.camera?.focus !== undefined) {
      const focus = cut.camera.focus;
      const vec3 = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
      const valid = focus?.type === 'point' && vec3(focus.point) ||
        focus?.type === 'prop' && (roomProps.has(focus.id) || pieces.has(focus.id)) ||
        focus?.type === 'handover' && Boolean(cut.handover);
      if (!valid) throw new Error(`${context}: camera.focus requires a known prop, a point, or a handover in this cut`);
      if (focus.offset !== undefined && (!vec3(focus.offset) || Math.hypot(...focus.offset) < 0.1)) {
        throw new Error(`${context}: camera.focus.offset must be a camera offset at least 0.1 m long`);
      }
    }
    if (cut.camera?.beats?.some((beat) => beat.focus !== undefined)) {
      throw new Error(`${context}: camera.focus must be set on the cut camera`);
    }
    if (cut.speedEnvelope !== undefined) {
      validateSpeedEnvelope(cut.speedEnvelope, cut.endSec - cut.startSec, context);
    }
    const active = new Set((cut.actors || []).map((actor) => actor.id));
    if (cut.camera) {
      if (cut.camera.shot !== undefined) {
        throw new Error(`${context}: use camera.cam (not camera.shot). Valid: ${[...VALID_CAMS].join('|')}`);
      }
      if (cut.camera.target !== undefined) {
        throw new Error(`${context}: use camera.on (actorId) or camera.focus (prop/point) instead of camera.target`);
      }
      if (cut.camera.cam !== undefined && !VALID_CAMS.has(cut.camera.cam)) {
        throw new Error(`${context}: invalid camera.cam "${cut.camera.cam}" (valid: ${[...VALID_CAMS].join('|')}; for B-roll use detail|top|phone or camera.focus)`);
      }
      if (cut.camera.angle !== undefined && !VALID_ANGLES.has(cut.camera.angle)) {
        throw new Error(`${context}: invalid camera.angle "${cut.camera.angle}" (valid: ${[...VALID_ANGLES].join('|')})`);
      }
      if (cut.camera.view !== undefined && !VALID_VIEWS.has(cut.camera.view)) {
        throw new Error(`${context}: invalid camera.view "${cut.camera.view}" (valid: ${[...VALID_VIEWS].join('|')})`);
      }
      if (cut.camera.zone !== undefined && (typeof cut.camera.zone !== 'string' || !cut.camera.zone.trim())) {
        throw new Error(`${context}: camera.zone must be a non-empty room sub-zone or item id (e.g. "window", "door", "sofa", "table", "bed", "desk", "kitchen")`);
      }
      if (cut.camera.on !== undefined && !active.has(cut.camera.on)) {
        throw new Error(`${context}: camera.on "${cut.camera.on}" is not in cut.actors`);
      }
      if (cut.camera.over !== undefined && !active.has(cut.camera.over)) {
        throw new Error(`${context}: camera.over "${cut.camera.over}" is not in cut.actors`);
      }
    }
    if (cut.camera?.lensMm !== undefined) {
      const mm = Number(cut.camera.lensMm);
      if (!Number.isFinite(mm) || mm < 10 || mm > 300) {
        throw new Error(`${context}: camera.lensMm must be between 10 and 300`);
      }
    }
    if (cut.camera?.rail !== undefined) {
      if (!Array.isArray(cut.camera.rail) || cut.camera.rail.length < 2) {
        throw new Error(`${context}: camera.rail must have at least 2 waypoints`);
      }
      for (const wp of cut.camera.rail) {
        if (!Array.isArray(wp?.pos) || wp.pos.length !== 3 || !wp.pos.every(Number.isFinite)) {
          throw new Error(`${context}: invalid camera.rail waypoint pos`);
        }
      }
    }
    if (cut.camera?.followActor !== undefined) {
      const fid = typeof cut.camera.followActor === 'string'
        ? cut.camera.followActor
        : cut.camera.followActor?.actor;
      if (!fid || !active.has(fid)) {
        throw new Error(`${context}: camera.followActor "${fid}" is not active in this cut`);
      }
    }
    if (Array.isArray(cut.camera?.subjects)) {
      for (const sid of cut.camera.subjects) {
        if (!active.has(sid) && !roomProps.has(sid)) {
          throw new Error(`${context}: camera.subjects "${sid}" is not an active actor or room prop`);
        }
      }
    }
    if (cut.lights !== undefined) {
      if (!Array.isArray(cut.lights) || cut.lights.length > 6) {
        throw new Error(`${context}: cut.lights must be an array of at most 6 lights`);
      }
      for (const lt of cut.lights) {
        if (lt.type !== undefined && lt.type !== 'point' && lt.type !== 'spot') {
          throw new Error(`${context}: cut.lights type must be "point" or "spot"`);
        }
        const validVec3 = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
        const validPos = validVec3(lt.pos) || (lt.pos && typeof lt.pos === 'object' && active.has(lt.pos.actor));
        if (!validPos) {
          throw new Error(`${context}: invalid cut.lights pos`);
        }
        if (lt.aimAt !== undefined) {
          const validAim = validVec3(lt.aimAt) || (typeof lt.aimAt === 'string' && (active.has(lt.aimAt) || roomProps.has(lt.aimAt)));
          if (!validAim) {
            throw new Error(`${context}: invalid cut.lights aimAt "${lt.aimAt}"`);
          }
        }
      }
    }
    if (cut.handover) {
      const { transfer } = handoverTrack(ep.cuts, cut);
      validateBeat(transfer, context, words);
      if (transfer.propId !== undefined && !pieces.has(transfer.propId)) {
        throw new Error(`${context}: handover.propId must identify a cut piece`);
      }
      if (transfer.donor === transfer.receiver || !active.has(transfer.donor) || !active.has(transfer.receiver)) {
        throw new Error(`${context}: handover requires two active actors`);
      }
    }
  }
  if (Math.abs(ep.durationSec - end) > 0.0001) throw new Error(`Last cut ends at ${end}, expected ${ep.durationSec}`);
}
