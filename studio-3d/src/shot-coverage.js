// Shot coverage: an editing grammar for the DoP and an audit of repetitive coverage.
//
// zeqhrkq02lg3d: 10/14 cuts "still", 11/14 side "right", no face close-up, no reverse shot, C12
// and C13 identical (a jump cut), while the staging cards had asked for an OTS on C03 and a low
// close-up on C04 that the DoP wrote as "wide" and "medium". The existing checks only count one
// framing above 75 %, so none of this was visible.
//
// planCoverage() proposes a shot per cut (card intent first, then grammar). auditCoverage() reports
// what repeats, with the cuts at fault (cause) and the concrete change to make (hint).
// Pure functions over the episode JSON.

/** Shot scale ladder (tight = high). */
export const SCALE = Object.freeze({
  establishing: 0,
  wide: 1,
  deep: 1,
  medium: 2,
  ots: 3,
  pov: 3,
  close: 4,
  detail: 4,
  top: 4,
  phone: 4,
});

export const BROLL_CAMS = Object.freeze(['detail', 'top', 'phone']);
export const HOOK_MAX_SEC = 2.0;
export const LOW_ENERGY_MIN_SEC = 1.5;
export const MAX_SAME_MOVE_SHARE = 0.55;
export const MAX_SAME_MOVE_STREAK = 2;
export const BROLL_SHORT_MAX_SEC = 2.5;
const BROLL_MONTAGE_MAX_CUTS = 3;
const BROLL_MONTAGE_MAX_SEC = 4.5;

const STILL_RUN_MAX = 3; // 4 fixed cameras in a row is a slideshow
const SAME_SCALE_RUN_MAX = 2; // 3 identical scales in a row
const FACE_CUTS_MIN = 6; // from this many cuts with actors, at least one face must be close
const FACELESS_RUN_MAX = 2; // 3 shots in a row without a readable face lose the audience
const TEXT_SIMILARITY_MIN = 0.6; // token similarity from which two texts say the same thing
import { withoutActorAimFocus } from './camera-focus.js';

const TEXT_TOKENS_MIN = 2; // "OK", "Lol" are not worth flagging
const HOOK_OVERLAY_TYPES = new Set([
  'title_card', 'title', 'hook_title', 'headline', 'banner', 'stamp', 'tag',
  'notif', 'chat', 'story', 'phone_photo',
]);
const TIGHT_HOOK_CAMS = new Set(['close', 'detail', 'top', 'pov', 'phone']);
const TRANSITION_VFX_TYPES = new Set(['whip_blur', 'impact_flash', 'burst']);

const camOf = (cut) => cut?.camera?.cam || cut?.cam || 'medium';

export function normalizeCameraMove(raw) {
  const m = String(raw ?? '').trim().toLowerCase();
  if (!m || m === 'still' || m === 'static' || m === 'none' || m === 'hold' || m === 'locked') return 'still';
  if (m === 'push_in' || m === 'slow_push' || m === 'dolly_in' || m === 'zoom_in') return 'push';
  if (m === 'pull_out' || m === 'dolly_out' || m === 'zoom_out') return 'pull';
  return m;
}

const moveOf = (cut) => normalizeCameraMove(cut?.camera?.move ?? cut?.move);

export function cutDurationSec(cut) {
  if (!cut || typeof cut !== 'object') return null;
  if (Number.isFinite(Number(cut.startSec)) && Number.isFinite(Number(cut.endSec))) {
    const d = Number(cut.endSec) - Number(cut.startSec);
    if (d > 0) return Number(d.toFixed(3));
  }
  if (Number.isFinite(Number(cut.durSec)) && Number(cut.durSec) > 0) {
    return Number(Number(cut.durSec).toFixed(3));
  }
  return null;
}

function hasExplicitFromToMotion(cam) {
  if (!cam?.from || !cam?.to) return false;
  const fp = cam.from.pos;
  const tp = cam.to.pos;
  if (Array.isArray(fp) && Array.isArray(tp) && fp.length >= 3 && tp.length >= 3) {
    if (Math.hypot(tp[0] - fp[0], tp[1] - fp[1], tp[2] - fp[2]) > 0.04) return true;
  }
  const ft = cam.from.target;
  const tt = cam.to.target;
  if (Array.isArray(ft) && Array.isArray(tt) && ft.length >= 3 && tt.length >= 3) {
    if (Math.hypot(tt[0] - ft[0], tt[1] - ft[1], tt[2] - ft[2]) > 0.04) return true;
  }
  const ff = cam.from.fov ?? cam.from.lensMm;
  const tf = cam.to.fov ?? cam.to.lensMm;
  if (Number.isFinite(Number(ff)) && Number.isFinite(Number(tf)) && Math.abs(Number(tf) - Number(ff)) > 0.5) return true;
  return false;
}

export function effectiveMoveOf(cut) {
  const c = cut?.camera || {};
  if (Array.isArray(c.rail) && c.rail.length >= 2) return 'rail';
  if (c.followActor) return 'follow';
  if (hasExplicitFromToMotion(c)) return 'dolly';
  return moveOf(cut);
}

const hasCamBeats = (cut) => Array.isArray(cut?.camera?.beats) && cut.camera.beats.length > 0;
const focusKey = (cam) => {
  const f = cam?.focus;
  if (!f) return '';
  return `${f.type}:${f.id || (Array.isArray(f.point) ? f.point.join(',') : '')}`;
};
const isFaceShot = (cut) => {
  const cam = camOf(cut);
  return (cam === 'close' || cam === 'ots' || cam === 'pov') && !cut?.camera?.focus && Boolean(cut?.camera?.on);
};

export function hasKineticTransition(cut) {
  if (!cut || typeof cut !== 'object') return false;
  const tr = cut.transition;
  if (typeof tr === 'string') {
    const t = tr.trim().toLowerCase();
    if (t && t !== 'cut' && t !== 'none') return true;
  } else if (tr && typeof tr === 'object') {
    const t = String(tr.type || '').trim().toLowerCase();
    if (t && t !== 'cut' && t !== 'none') return true;
  }
  if (cut.fx && (typeof cut.fx === 'string' ? cut.fx.trim() && cut.fx !== 'none' : Object.keys(cut.fx).length > 0)) {
    return true;
  }
  const m = moveOf(cut);
  if (m === 'whip' || m === 'snap') return true;
  if (Array.isArray(cut.vfx) && cut.vfx.some((v) => v && TRANSITION_VFX_TYPES.has(String(v.type || '').toLowerCase()))) {
    return true;
  }
  return false;
}

export function isIntentionalBroll(cut) {
  if (!cut || typeof cut !== 'object') return false;
  const cam = camOf(cut);
  return BROLL_CAMS.includes(cam) || Boolean(cut.phoneShot) || cut.subject === 'insert2d';
}

export function hasHookElement(cut) {
  if (!cut || typeof cut !== 'object') return false;
  const cam = camOf(cut);
  const c = cut.camera || {};
  // 1. Tight framing or intentional B-roll / phone / object focus
  if (TIGHT_HOOK_CAMS.has(cam)) return true;
  if (c.focus || cut.phoneShot || cut.subject === 'insert2d') return true;
  // 2. Kinetic VFX, character FX, speed ramp, or transition / whip / snap
  if (Array.isArray(cut.vfx) && cut.vfx.length > 0) return true;
  if ((cut.actors || []).some((a) => Array.isArray(a?.charFx) && a.charFx.length > 0)) return true;
  if (cut.speedEnvelope) return true;
  if (hasKineticTransition(cut)) return true;
  if (Array.isArray(c.beats) && c.beats.some((b) => b && (b.shake || b.cut || b.move === 'whip' || b.move === 'snap' || TIGHT_HOOK_CAMS.has(b.cam)))) {
    return true;
  }
  // 3. Hook title / graphic overlay
  if (cut.title || cut.hookTitle) return true;
  const overlays = [cut.overlay, ...(Array.isArray(cut.overlays) ? cut.overlays : [])].filter((o) => o && typeof o === 'object');
  if (overlays.some((o) => HOOK_OVERLAY_TYPES.has(String(o.type || '').toLowerCase()) || Boolean(o.title || o.headline || o.banner))) {
    return true;
  }
  return false;
}

export function hasShotEnergyEvent(cut, episodeSfx = []) {
  if (!cut || typeof cut !== 'object') return false;
  if (effectiveMoveOf(cut) !== 'still') return true;
  if (hasCamBeats(cut)) return true;
  if (Array.isArray(cut.vfx) && cut.vfx.length > 0) return true;
  if ((cut.actors || []).some((a) => Array.isArray(a?.charFx) && a.charFx.length > 0)) return true;
  if (cut.speedEnvelope) return true;
  if (hasKineticTransition(cut)) return true;
  if (Array.isArray(cut.sfx) && cut.sfx.length > 0) return true;
  if (cut.audio) return true;
  if (cut.overlay || (Array.isArray(cut.overlays) && cut.overlays.length > 0) || cut.phoneShot) return true;
  if (Array.isArray(episodeSfx) && episodeSfx.length > 0 && Number.isFinite(Number(cut.startSec)) && Number.isFinite(Number(cut.endSec))) {
    const s = Number(cut.startSec);
    const e = Number(cut.endSec);
    if (episodeSfx.some((ev) => Number.isFinite(Number(ev?.atSec)) && Number(ev.atSec) >= s - 0.05 && Number(ev.atSec) <= e + 0.05)) {
      return true;
    }
  }
  return false;
}

/** Floor direction an actor faces, from faceActor or yaw (null when unknown). */
function actorForward(actor, actors) {
  if (actor?.faceActor) {
    const t = (actors || []).find((a) => a.id === actor.faceActor);
    if (Array.isArray(t?.pos) && Array.isArray(actor.pos)) {
      const dx = t.pos[0] - actor.pos[0];
      const dz = t.pos[2] - actor.pos[2];
      const n = Math.hypot(dx, dz);
      if (n > 1e-3) return [dx / n, dz / n];
    }
  }
  if (Number.isFinite(actor?.yaw)) return [Math.sin(actor.yaw), Math.cos(actor.yaw)];
  return null;
}

/**
 * Why no face reads in this cut ('broll' | 'phone' | 'insert' | 'pov' | 'back' | 'empty'), or null when one can.
 * Distinguishes intentional B-roll (`cam: "detail" | "top"`) and full-frame phone shots (`cam: "phone"` / `phoneShot`)
 * from accidental faceless gaps (empty stage with no B-roll/overlay, solo POV, or camera placed behind every actor).
 */
export function facelessReason(cut) {
  const c = cut?.camera || {};
  const cam = camOf(cut);
  const actors = (cut?.actors || []).filter((a) => a?.id);
  if (cam === 'detail' || cam === 'top') return 'broll';
  if (cam === 'phone' || Boolean(cut?.phoneShot)) return 'phone';
  if (c.focus) return 'insert';
  if (cam === 'pov' && actors.filter((a) => a.id !== c.on).length === 0) return 'pov';
  if (c.view === 'back') return 'back';
  const camPos = c.from?.pos;
  if (Array.isArray(camPos) && actors.length) {
    const behind = actors.map((a) => {
      const fwd = actorForward(a, actors);
      if (!fwd || !Array.isArray(a.pos)) return null;
      const dx = camPos[0] - a.pos[0];
      const dz = camPos[2] - a.pos[2];
      const n = Math.hypot(dx, dz) || 1;
      return (fwd[0] * dx + fwd[1] * dz) / n < -0.3; // camera more than ~107° off the face
    });
    if (behind.every((b) => b === true)) return 'back';
  }
  if (actors.length === 0 && !cut?.overlay && !(Array.isArray(cut?.overlays) && cut.overlays.length) && cut?.subject !== 'insert2d') {
    return 'empty';
  }
  return null;
}

/**
 * Classify a cut's faceless status, separating short intentional B-roll / phone inserts
 * (<= 2.5 s) from accidental faceless staging holes or overlong faceless stretches.
 */
export function classifyFacelessCut(cut) {
  const reason = facelessReason(cut);
  const durSec = cutDurationSec(cut);
  const intentionalBroll = (reason === 'broll' || reason === 'phone') && (durSec === null || durSec <= BROLL_SHORT_MAX_SEC + 1e-6);
  return { reason, intentionalBroll, durSec };
}

/** Lowercase, no accents, no punctuation, no short or function words. */
const STOP = new Set(['les', 'des', 'une', 'est', 'pas', 'que', 'qui', 'dans', 'pour', 'sur', 'avec', 'son', 'ses', 'mon', 'mes', 'ton', 'tes', 'leur', 'and', 'the', 'you', 'are', 'for', 'was', 'his', 'her', 'its', 'with', 'this', 'that']);
export function textTokens(text) {
  return String(text || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w.length >= 3 && !STOP.has(w));
}

/** Token Jaccard, or full inclusion of the shorter text (>= 2 tokens) in the longer one. */
export function textSimilarity(a, b) {
  const A = new Set(textTokens(a));
  const B = new Set(textTokens(b));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  const jaccard = inter / (A.size + B.size - inter);
  const inclusion = Math.min(A.size, B.size) >= TEXT_TOKENS_MIN ? inter / Math.min(A.size, B.size) : 0;
  return Math.max(jaccard, inclusion);
}

const OVERLAY_TEXT_FIELDS = ['header', 'title', 'subtitle', 'text', 'sub', 'banner', 'badge', 'groupTitle'];
/** Visible texts of a cut: 2D overlays (from when they appear) and pieces with lines (signs, cards). */
function cutTexts(cut) {
  const out = [];
  const list = [
    ...(cut?.overlay && typeof cut.overlay === 'object' ? [['overlay', cut.overlay]] : []),
    ...(cut?.phoneShot && typeof cut.phoneShot === 'object' ? [['phoneShot', { type: 'chat', ...cut.phoneShot }]] : []),
    ...(Array.isArray(cut?.overlays) ? cut.overlays.map((o, i) => [`overlays[${i}]`, o]) : []),
  ].filter(([, o]) => o && typeof o === 'object');
  for (const [where, ov] of list) {
    const fromSec = Number.isFinite(ov.atSec) ? ov.atSec : cut.startSec;
    const own = OVERLAY_TEXT_FIELDS.map((k) => (typeof ov[k] === 'string' ? ov[k] : '')).filter(Boolean).join(' ');
    if (own) out.push({ where, type: ov.type || 'overlay', text: own, fromSec });
    (Array.isArray(ov.messages) ? ov.messages : []).forEach((m, mi) => {
      if (typeof m?.text === 'string' && m.text) {
        out.push({ where: `${where}.messages[${mi}]`, type: ov.type || 'chat', text: m.text, fromSec: Number.isFinite(m.at) ? m.at : fromSec });
      }
    });
  }
  for (const p of cut?.pieces || []) {
    if (Array.isArray(p?.lines) && p.lines.length) out.push({ where: `piece "${p.id}"`, type: p.kind || 'sign', text: p.lines.join(' '), fromSec: cut.startSec });
  }
  return out;
}

/** Words subtitled between two times (every narration and dialogue word is subtitled). */
function spokenBetween(words, fromSec, toSec) {
  return (words || [])
    .filter((w) => {
      const mid = (Number(w.s) + Number(w.e)) / 2;
      return mid >= fromSec - 0.25 && mid <= toSec + 0.25;
    })
    .map((w) => w.w)
    .join(' ');
}

const clip = (t, n = 70) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** Everything that makes two consecutive shots look the same. */
export function framingSignature(cut) {
  const c = cut?.camera || {};
  return [
    cut?.room,
    camOf(cut),
    c.on || '',
    c.over || '',
    focusKey(c),
    c.angle || 'level',
    c.side || 'right',
    c.view || '',
    c.zone || '',
    moveOf(cut),
    JSON.stringify(c.group ?? null),
  ].join('|');
}

/** Consecutive runs (length >= min) of cuts satisfying pred. */
function runs(cuts, pred, min) {
  const out = [];
  let cur = [];
  for (const c of cuts) {
    if (pred(c)) cur.push(c);
    else {
      if (cur.length >= min) out.push(cur);
      cur = [];
    }
  }
  if (cur.length >= min) out.push(cur);
  return out;
}

/**
 * Episode-wide coverage telemetry: VFX count, transition count, B-roll share, move distribution, hook status.
 */
export function summarizeCoverage(rawCuts = [], { sfx = [] } = {}) {
  const cuts = (rawCuts || []).map(withoutActorAimFocus);
  const moveCounts = {};
  let brollCuts = 0;
  let faceCuts = 0;
  let vfxCount = 0;
  let cutsWithVfx = 0;
  let transitionCount = 0;

  for (const c of cuts) {
    const m = effectiveMoveOf(c);
    moveCounts[m] = (moveCounts[m] || 0) + 1;
    if (isIntentionalBroll(c)) brollCuts++;
    if (isFaceShot(c)) faceCuts++;
    const cutVfx = (Array.isArray(c.vfx) ? c.vfx.length : 0)
      + (c.actors || []).reduce((acc, a) => acc + (Array.isArray(a?.charFx) ? a.charFx.length : 0), 0);
    vfxCount += cutVfx;
    if (cutVfx > 0) cutsWithVfx++;
    if (hasKineticTransition(c)) transitionCount++;
  }

  const totalCuts = cuts.length;
  const moveShares = Object.fromEntries(
    Object.entries(moveCounts).map(([k, v]) => [k, totalCuts ? Number((v / totalCuts).toFixed(3)) : 0])
  );
  const sortedMoves = Object.entries(moveCounts).sort((a, b) => b[1] - a[1]);
  const topMove = sortedMoves.length
    ? { move: sortedMoves[0][0], count: sortedMoves[0][1], share: totalCuts ? Number((sortedMoves[0][1] / totalCuts).toFixed(3)) : 0 }
    : null;

  const first = cuts[0] || null;
  const hookDurSec = first ? cutDurationSec(first) : null;
  const hookStrong = first ? (hookDurSec === null || hookDurSec <= HOOK_MAX_SEC + 1e-6) && hasHookElement(first) : false;
  const lowEnergyCuts = cuts
    .filter((c) => {
      const d = cutDurationSec(c);
      return d !== null && d > LOW_ENERGY_MIN_SEC + 1e-6 && !hasShotEnergyEvent(c, sfx);
    })
    .map((c) => c.id);

  return {
    totalCuts,
    brollCuts,
    faceCuts,
    vfxCount,
    cutsWithVfx,
    transitionCount,
    moveCounts,
    moveShares,
    topMove,
    hookDurSec,
    hookStrong,
    lowEnergyCuts,
  };
}

/**
 * @param {object[]} cuts episode_3d cuts
 * @param {{ cards?: object[], words?: { w: string, s: number, e: number }[], sfx?: object[] }} [o] staging cards (id, cam, angle, subject), subtitled words, and optional episode sfx[]
 * @returns {{ code: string, severity: 'error'|'warning', cutId: string, cause: object, detail: string, hint: string }[]}
 */
export function auditCoverage(rawCuts = [], { cards = [], words = [], sfx = [] } = {}) {
  // Same camera semantics as the runtime: a point focus on the framed actor is not an insert.
  const cuts = (rawCuts || []).map(withoutActorAimFocus);
  const issues = [];
  const cardById = new Map((cards || []).map((c) => [c.id, c]));

  // 1. Jump cut: the next cut shows exactly the same framing (only the time changes).
  for (let i = 1; i < cuts.length; i++) {
    const a = cuts[i - 1];
    const b = cuts[i];
    if (a.overlay || b.overlay || hasCamBeats(a) || hasCamBeats(b)) continue;
    if (framingSignature(a) !== framingSignature(b)) continue;
    const scale = SCALE[camOf(b)] ?? 2;
    const alt = scale >= 3 ? 'medium' : 'close';
    issues.push({
      code: 'JUMP_CUT',
      severity: 'error',
      cutId: b.id,
      cause: { cuts: [a.id, b.id], cam: camOf(b), on: b.camera?.on || null, focus: focusKey(b.camera) || null },
      detail: `${a.id} -> ${b.id}: same room, same ${camOf(b)} framing, same subject, angle, side and move — the cut reads as a jump in the same shot`,
      hint: `Change ${b.id} by at least two scale steps (camera.cam "${alt}"), or reframe another person (camera.on), or switch side ("${(b.camera?.side || 'right') === 'right' ? 'left' : 'right'}") and angle; if it is the same action continuing, merge ${b.id} into ${a.id} with camera.beats instead of a new cut.`,
    });
  }

  // 2. The staging card asked for a tighter / subjective framing that the cut dropped.
  for (const cut of cuts) {
    const card = cardById.get(cut.id);
    if (!card?.cam || cut.overlay) continue;
    const want = card.cam;
    const got = camOf(cut);
    // An over-the-shoulder needs a second person in the cut.
    if (want === 'ots' && (cut.actors || []).length < 2) continue;
    const lostPov = (want === 'ots' || want === 'pov') && got !== want;
    const looser = (SCALE[want] ?? 2) - (SCALE[got] ?? 2) >= 2;
    if (!lostPov && !looser) continue;
    issues.push({
      code: 'CARD_FRAMING_IGNORED',
      severity: 'warning',
      cutId: cut.id,
      cause: { card: { cam: want, angle: card.angle || null, subject: card.subject || null }, cut: { cam: got, angle: cut.camera?.angle || 'level' } },
      detail: `${cut.id}: the staging card asks for "${want}"${card.angle ? ` ${card.angle}` : ''} on ${card.subject || 'the subject'}, the cut uses "${got}"`,
      hint: `Set ${cut.id} camera.cam "${want}"${want === 'ots' ? ` with over: "<the other person>"` : ''}${card.angle ? `, angle "${card.angle}"` : ''}, on: "${card.subject || cut.camera?.on || ''}". If that framing failed QA, keep the scale and change side/angle or move the actors, do not fall back to a wide.`,
    });
  }

  // 3. A run of fixed cameras with no camera beats.
  for (const run of runs(cuts, (c) => moveOf(c) === 'still' && !hasCamBeats(c) && !c.overlay, STILL_RUN_MAX + 1)) {
    const pick = run.filter((_, i) => i % 2 === 1).map((c) => c.id);
    issues.push({
      code: 'STATIC_CAMERA_RUN',
      severity: 'warning',
      cutId: run[0].id,
      cause: { cuts: run.map((c) => c.id), length: run.length },
      detail: `${run.length} consecutive fixed cameras (${run[0].id}..${run[run.length - 1].id}) with no camera beats`,
      hint: `Give ${pick.join(', ')} a camera move (move "push" on an emotional beat, "pull" on a reveal, "pan" to follow a gesture) or a camera.beats cut to the listener; keep "still" for the others.`,
    });
  }

  // 4. The same shot scale over and over.
  let start = 0;
  for (let i = 1; i <= cuts.length; i++) {
    const breaks = i === cuts.length || camOf(cuts[i]) !== camOf(cuts[start]) || hasCamBeats(cuts[i]) || cuts[i].overlay;
    if (!breaks) continue;
    const seq = cuts.slice(start, i);
    if (seq.length > SAME_SCALE_RUN_MAX && !hasCamBeats(seq[0]) && !seq[0].overlay) {
      const middle = seq[Math.floor(seq.length / 2)];
      const cam = camOf(middle);
      issues.push({
        code: 'SAME_SCALE_RUN',
        severity: 'warning',
        cutId: seq[0].id,
        cause: { cuts: seq.map((c) => c.id), cam },
        detail: `${seq.length} consecutive "${cam}" shots (${seq[0].id}..${seq[seq.length - 1].id})`,
        hint: `Break the run: ${middle.id} as "${(SCALE[cam] ?? 2) >= 3 ? 'wide' : 'close'}" on ${middle.camera?.on || 'the subject'}${(middle.actors || []).length > 1 ? ' or "ots" over the other person' : ''}.`,
      });
    }
    start = i;
  }

  // 5. Nobody's face is ever seen up close.
  const withActors = cuts.filter((c) => (c.actors || []).length > 0);
  if (withActors.length >= FACE_CUTS_MIN && !withActors.some(isFaceShot)) {
    const candidate = withActors.find((c) => (c.actors || []).length >= 2) || withActors[0];
    issues.push({
      code: 'NO_FACE_CLOSEUP',
      severity: 'warning',
      cutId: candidate.id,
      cause: { cutsWithActors: withActors.length, faceShots: 0 },
      detail: `${withActors.length} cuts with actors and not one close-up or over-the-shoulder on a face (close shots are all object inserts)`,
      hint: `Frame the key reactions on faces: e.g. ${candidate.id} camera { cam: "${(candidate.actors || []).length >= 2 ? 'ots' : 'close'}", on: "${candidate.camera?.on || candidate.actors[0].id}"${(candidate.actors || []).length >= 2 ? `, over: "${candidate.actors.find((a) => a.id !== (candidate.camera?.on || candidate.actors[0].id))?.id}"` : ''} } without focus.`,
    });
  }
  // 6. Faceless staging gaps vs intentional B-roll runs.
  const tagged = cuts.map((c) => ({ c, ...classifyFacelessCut(c) }));
  for (const x of tagged) {
    if (x.reason !== 'empty') continue;
    issues.push({
      code: 'FACELESS_STAGING_GAP',
      severity: 'warning',
      cutId: x.c.id,
      cause: { cam: camOf(x.c), actors: 0 },
      detail: `${x.c.id}: no actors staged and not an intentional B-roll/phone/focus cut (cam "${camOf(x.c)}")`,
      hint: `Either stage an actor in ${x.c.id}.actors, or turn it into an intentional B-roll shot (camera.cam "detail" | "top" with zone/focus, or "phone" with overlay/phoneShot).`,
    });
  }
  for (const run of runs(tagged, (x) => Boolean(x.reason), FACELESS_RUN_MAX + 1)) {
    const allShortBroll = run.every((x) => x.intentionalBroll);
    const totalDurSec = Number(run.reduce((acc, x) => acc + (x.durSec ?? 1.5), 0).toFixed(2));
    // A crisp short B-roll montage (up to 3 short detail/top/phone cuts totaling <= 4.5 s) is intentional.
    if (allShortBroll && run.length <= BROLL_MONTAGE_MAX_CUTS && totalDurSec <= BROLL_MONTAGE_MAX_SEC) continue;
    const middle = run[Math.floor(run.length / 2)].c;
    const inCut = (middle.actors || []).map((a) => a.id);
    const person = (middle.camera?.on && inCut.includes(middle.camera.on) ? middle.camera.on : inCut[0])
      || run.flatMap((x) => (x.c.actors || []).map((a) => a.id))[0]
      || null;
    issues.push({
      code: 'FACELESS_RUN',
      severity: 'warning',
      cutId: run[0].c.id,
      cause: {
        cuts: run.map((x) => `${x.c.id}:${x.reason}`),
        length: run.length,
        intentionalBrollCount: run.filter((x) => x.intentionalBroll).length,
        totalDurSec,
      },
      detail: `${run.length} consecutive shots without a readable face (${run.map((x) => `${x.c.id} ${x.reason}`).join(', ')})`,
      hint: person
        ? `Turn ${middle.id} into a reaction on a face: camera { cam: "close", on: "${person}" } without focus${middle.camera?.from ? ' and without camera.from' : ''}${inCut.includes(person) ? '' : ` (add "${person}" to ${middle.id}.actors)`}; keep the shots around it.`
        : `Put a reaction shot on a face between ${run[0].c.id} and ${run[run.length - 1].c.id}, or keep at most ${FACELESS_RUN_MAX} shots without a face in a row.`,
    });
  }

  // 7. Text on screen that repeats the subtitles at that moment, or the text of the cut before.
  let prevTexts = [];
  for (const cut of cuts) {
    const texts = cutTexts(cut);
    const seen = [...prevTexts];
    for (const t of texts) {
      const earlier = [...seen];
      seen.push({ ...t, cutId: cut.id });
      if (textTokens(t.text).length < TEXT_TOKENS_MIN) continue;
      const spoken = spokenBetween(words, t.fromSec, cut.endSec);
      const sim = spoken ? textSimilarity(t.text, spoken) : 0;
      if (sim >= TEXT_SIMILARITY_MIN) {
        const isPiece = t.where.startsWith('piece');
        // The voice reading a written page/sign in the set is fine: the 2D overlay on top of it is
        // the redundant one, so a piece is only reported when no overlay already is.
        const writtenTwin = isPiece ? null : texts.find((o) => o.where.startsWith('piece') && textSimilarity(o.text, t.text) >= TEXT_SIMILARITY_MIN);
        const overlayFlagged = isPiece && issues.some((i) => i.code === 'DUPLICATED_TEXT' && i.cutId === cut.id && !i.cause.where.startsWith('piece') && i.cause.subtitles);
        if (!overlayFlagged) {
          issues.push({
            code: 'DUPLICATED_TEXT',
            severity: 'warning',
            cutId: cut.id,
            cause: { where: t.where, onScreen: clip(t.text), subtitles: clip(spoken), similarity: Number(sim.toFixed(2)) },
            detail: `${cut.id} ${t.where} shows "${clip(t.text)}" while the subtitles say "${clip(spoken)}" (${Math.round(sim * 100)} % the same words)`,
            hint: writtenTwin
              ? `Drop the ${t.where} text: ${writtenTwin.where} already shows these words in the set and the subtitles say them; the overlay is a third copy.`
              : isPiece
                ? `The voice reads ${t.where} word for word: keep it only if seeing the writing matters (then frame it close), otherwise write something the voice does not say on it.`
                : `Keep only one: drop the ${t.where} text, or make it carry what the voice does not say (a name, a time, a number, the sender, a reaction) — the subtitles already show every spoken word.`,
          });
        }
        continue;
      }
      // A chat that continues across cuts legitimately shows its earlier messages again.
      const twin = earlier.find((p) => !(p.type === 'chat' && t.type === 'chat') && textSimilarity(p.text, t.text) >= TEXT_SIMILARITY_MIN);
      if (twin) {
        issues.push({
          code: 'DUPLICATED_TEXT',
          severity: 'warning',
          cutId: cut.id,
          cause: { where: t.where, onScreen: clip(t.text), repeats: `${twin.cutId} ${twin.where}`, previous: clip(twin.text) },
          detail: `${cut.id} ${t.where} repeats "${clip(twin.text)}" already shown in ${twin.cutId === cut.id ? 'the same cut,' : twin.cutId} ${twin.where}`,
          hint: `Show it once: remove the ${t.where} text in ${cut.id}, or make it say something ${twin.cutId === cut.id ? `${twin.where} does not` : `that changed since ${twin.cutId}`}.`,
        });
      }
    }
    prevTexts = texts.map((t) => ({ ...t, cutId: cut.id }));
  }

  // 8. Mandatory opening hook (blocking): C01 must be <= 2.0 s AND carry at least one hook element.
  if (cuts.length > 0) {
    const first = cuts[0];
    const dur = cutDurationSec(first);
    if (dur !== null) {
      const tooLong = dur > HOOK_MAX_SEC + 1e-6;
      const hasHook = hasHookElement(first);
      if (tooLong || !hasHook) {
        const reasons = [];
        if (tooLong) reasons.push(`duration ${dur.toFixed(2)}s exceeds ${HOOK_MAX_SEC.toFixed(1)}s max`);
        if (!hasHook) reasons.push(`cam "${camOf(first)}" / move "${effectiveMoveOf(first)}" has no hook element (no tight/detail/top/pov framing, no kinetic VFX/whip/snap, no B-roll focus, no hook title/overlay)`);
        issues.push({
          code: 'WEAK_HOOK',
          severity: 'error',
          cutId: first.id,
          cause: { durSec: dur, maxSec: HOOK_MAX_SEC, tooLong, hasHook, cam: camOf(first), move: effectiveMoveOf(first) },
          detail: `${first.id} opening hook is weak: ${reasons.join('; ')}`,
          hint: `${tooLong ? `Trim ${first.id} to <= ${HOOK_MAX_SEC.toFixed(1)}s (split the opening clause into two cuts)` : `Keep ${first.id} <= ${HOOK_MAX_SEC.toFixed(1)}s`}${!hasHook ? ` and add a hook punch: cam "close"|"detail"|"top"|"pov", or move "snap"|"whip", or cut.vfx [{ type: "impact_flash"|"burst"|"speed_lines"|"camera_shake" }], or a hook title/stamp overlay` : ''}.`,
        });
      }
    }
  }

  // 9. Minimum shot energy: every cut > 1.5 s needs at least 1 camera/VFX/SFX/overlay/transition event.
  for (const cut of cuts) {
    const dur = cutDurationSec(cut);
    if (dur === null || dur <= LOW_ENERGY_MIN_SEC + 1e-6) continue;
    if (hasShotEnergyEvent(cut, sfx)) continue;
    issues.push({
      code: 'LOW_ENERGY_CUT',
      severity: 'warning',
      cutId: cut.id,
      cause: { durSec: dur, minSec: LOW_ENERGY_MIN_SEC, move: effectiveMoveOf(cut) },
      detail: `${cut.id} lasts ${dur.toFixed(2)}s (> ${LOW_ENERGY_MIN_SEC}s) with a static camera and no camera beats, VFX, SFX, overlay, or transition`,
      hint: `Give ${cut.id} at least one event: set camera.move ("push"|"pull"|"pan"|"snap"|"whip"), add camera.beats / cut.vfx / cut.sfx / cut.overlay / cut.transition, or shorten it to <= ${LOW_ENERGY_MIN_SEC}s.`,
    });
  }

  // 10. Camera movement variety: max 55% on any single move (for >= 4 cuts), never 3 identical moves in a row.
  const metrics = summarizeCoverage(cuts, { sfx });
  if (cuts.length >= 4 && metrics.topMove && metrics.topMove.share > MAX_SAME_MOVE_SHARE + 1e-6) {
    const { move, count, share } = metrics.topMove;
    const isStatic = move === 'still';
    const pct = Math.round(share * 100);
    issues.push({
      code: isStatic ? 'STATIC_OVERUSE' : 'CAMERA_MOVE_MONOTONY',
      severity: 'warning',
      cutId: cuts[0].id,
      cause: { move, count, total: cuts.length, share, limit: MAX_SAME_MOVE_SHARE },
      detail: `${count}/${cuts.length} cuts (${pct}%, max 55%) use camera move "${move}"`,
      hint: `Diversify camera.move across the episode (mix "push", "pull", "pan", "snap", "whip", and "still" — keep "${move}" at <= 55% of cuts).`,
    });
  }

  let mStart = 0;
  for (let i = 1; i <= cuts.length; i++) {
    const curMove = i < cuts.length ? effectiveMoveOf(cuts[i]) : null;
    const startMove = effectiveMoveOf(cuts[mStart]);
    const breaks = i === cuts.length || curMove !== startMove || hasCamBeats(cuts[i]) || Boolean(cuts[i].overlay || cuts[i].phoneShot);
    if (!breaks) continue;
    const seq = cuts.slice(mStart, i);
    if (seq.length > MAX_SAME_MOVE_STREAK && !hasCamBeats(seq[0]) && !seq[0].overlay && !seq[0].phoneShot) {
      const middle = seq[Math.floor(seq.length / 2)];
      const alt = startMove === 'still' ? 'push' : startMove === 'push' ? 'pull' : 'pan';
      issues.push({
        code: 'CAMERA_MOVE_STREAK',
        severity: 'warning',
        cutId: seq[0].id,
        cause: { cuts: seq.map((c) => c.id), move: startMove, length: seq.length },
        detail: `${seq.length} consecutive cuts (${seq[0].id}..${seq[seq.length - 1].id}) repeat camera move "${startMove}" (max ${MAX_SAME_MOVE_STREAK} in a row)`,
        hint: `Break the streak on ${middle.id}: switch camera.move from "${startMove}" to "${alt}" (or "snap"/"whip"/camera.beats).`,
      });
    }
    mStart = i;
  }

  // 11. VFX & transition coverage encouragement on full episodes (>= 6 cuts).
  if (cuts.length >= 6) {
    if (metrics.vfxCount === 0) {
      issues.push({
        code: 'NO_VFX_USED',
        severity: 'warning',
        cutId: cuts[0].id,
        cause: { totalCuts: cuts.length, vfxCount: 0 },
        detail: `0 VFX across ${cuts.length} cuts — the episode uses none of the available 3D/2D visual effects`,
        hint: 'Add 2-4 purposeful effects on emotional beats: cut.vfx ("burst", "speed_lines", "impact_flash", "dramatic_vignette", "camera_shake", "dust_motes", "rain", "sparkles") or actors[].charFx ("shock_excl", "sweat_drop", "anger_vein", "focus").',
      });
    }
    if (metrics.transitionCount === 0) {
      issues.push({
        code: 'NO_TRANSITIONS_USED',
        severity: 'warning',
        cutId: cuts[0].id,
        cause: { totalCuts: cuts.length, transitionCount: 0 },
        detail: `0 marked kinetic transitions across ${cuts.length} cuts`,
        hint: 'Mark key scene/beat shifts with cut.transition ("whip"|"flash"|"fade"|"glitch"), camera.move ("whip"|"snap"), or cut.vfx [{ type: "whip_blur"|"impact_flash" }].',
      });
    }
  }

  return issues;
}

/**
 * Proposed coverage, one shot per cut: the staging card intent first, then a simple grammar —
 * establish each new place, cover two people with reverse shots, tighten toward the peak, insert
 * the objects, never two identical framings in a row, never more than two fixed cameras in a row.
 * @param {{ id: string, room?: string, durSec?: number, card?: { cam?: string, angle?: string, subject?: string, people?: ({who:string}|string)[], focusProp?: string } }[]} shots
 */
export function planCoverage(shots = []) {
  const out = [];
  let prev = null;
  let prevPrev = null;
  let stillRun = 0;
  let sceneIdx = 0;
  let sceneCount = -1;
  let facelessRun = 0;
  let sideByPerson = new Map();
  let sceneSide = 'right';
  for (let i = 0; i < shots.length; i++) {
    const s = shots[i];
    const card = s.card || {};
    const people = (card.people || []).map((p) => (typeof p === 'string' ? p : p?.who)).filter(Boolean);
    // card.subject can name an object ("telephone"): the camera subject is then the first person.
    const subject = people.includes(card.subject) ? card.subject : (people[0] || card.subject || null);
    const other = people.find((p) => p !== subject) || null;
    const newScene = !prev || prev.room !== s.room;
    sceneIdx = newScene ? 0 : sceneIdx + 1;
    if (newScene) {
      // A new place is a new action line: the side may change from one scene to the next.
      sceneCount++;
      sceneSide = sceneCount % 2 === 0 ? 'right' : 'left';
      sideByPerson = new Map();
    }

    let cam;
    let why;
    if (card.focusProp) {
      cam = 'close';
      why = 'insert on the object';
    } else if (card.cam) {
      cam = card.cam;
      why = 'staging card';
    } else if (newScene) {
      cam = people.length >= 2 ? 'wide' : 'medium';
      why = 'establish the place';
    } else if (people.length >= 2) {
      cam = sceneIdx % 2 === 1 ? 'ots' : 'medium';
      why = cam === 'ots' ? 'reverse shot over the other person' : 'two-shot between reverse shots';
    } else {
      cam = sceneIdx >= 2 ? 'close' : 'medium';
      why = 'tighten toward the peak';
    }

    let on = subject;
    let over = cam === 'ots' ? other : null;
    let focusProp = card.focusProp || null;
    // Two inserts on the same object in a row: show who holds it instead.
    if (focusProp && prev?.focus?.id === focusProp && prev.room === s.room) {
      focusProp = null;
      cam = people.length ? 'medium' : 'wide';
      why = 'show who holds the object (avoid a jump cut)';
    }
    // Reverse shots alternate who we look at.
    if (cam === 'ots' && prev?.cam === 'ots' && prev.on === on && other) {
      [on, over] = [other, subject];
      why = 'reverse shot';
    }
    // Never the same framing twice in a row.
    if (prev && prev.room === s.room && prev.cam === cam && prev.on === on && !focusProp && !prev.focus) {
      cam = (SCALE[cam] ?? 2) >= 3 ? 'medium' : 'close';
      over = null;
      why = 'avoid a jump cut';
    }

    // Never more than two shots in a row without a readable face.
    if ((focusProp || (cam === 'pov' && people.length < 2)) && facelessRun >= FACELESS_RUN_MAX && people.length) {
      focusProp = null;
      cam = 'close';
      over = null;
      on = subject;
      why = 'a face between object inserts';
    }
    facelessRun = focusProp || (cam === 'pov' && people.length < 2) ? facelessRun + 1 : 0;

    // 180° rule within a scene: each person keeps the side given the first time the camera is on
    // them, and the next person filmed gets the opposite one, so a shot and its reverse shot look
    // at each other. With 2+ actors in a cut the engine's axis lock (CUT_AXIS_LOCK) still has the
    // last word on the world side; this mainly stops singles of one person flipping around.
    if (on && people.includes(on) && !sideByPerson.has(on)) {
      sideByPerson.set(on, sideByPerson.size % 2 === 0 ? sceneSide : (sceneSide === 'right' ? 'left' : 'right'));
    }

    let move = 'still';
    if (focusProp || cam === 'detail' || cam === 'top' || cam === 'phone') move = prev?.move === 'push' ? 'still' : 'push';
    else if (newScene && (cam === 'wide' || cam === 'establishing')) move = 'pull';
    else if (cam === 'close') move = 'push';
    if (move === 'still' && stillRun >= 2) {
      move = cam === 'wide' || cam === 'establishing' ? 'pan' : 'push';
    }
    if (prev && prevPrev && move === prev.move && prev.move === prevPrev.move) {
      move = move === 'push' ? 'pull' : move === 'pull' ? 'pan' : 'push';
    }
    stillRun = move === 'still' ? stillRun + 1 : 0;

    const shot = {
      id: s.id,
      room: s.room,
      cam,
      on,
      ...(over ? { over } : {}),
      ...(focusProp ? { focus: { type: 'prop', id: focusProp } } : {}),
      ...(card.view ? { view: card.view } : {}),
      ...(card.zone ? { zone: card.zone } : {}),
      angle: card.angle || (cam === 'establishing' ? 'high' : 'level'),
      side: sideByPerson.get(on) || sceneSide,
      move,
      why,
      ...(Number(s.durSec) > 2.2 && people.length >= 2 && !focusProp
        ? { beatsTip: `long cut: add camera.beats [{ atWord: <middle word>, cut: true, cam: "close", on: "${other}" }] for the reaction` }
        : {}),
    };
    out.push(shot);
    prevPrev = prev;
    prev = shot;
  }
  return out;
}
