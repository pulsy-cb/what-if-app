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
export const SCALE = Object.freeze({ establishing: 0, wide: 1, deep: 1, medium: 2, ots: 3, pov: 3, close: 4 });

const STILL_RUN_MAX = 3; // 4 fixed cameras in a row is a slideshow
const SAME_SCALE_RUN_MAX = 2; // 3 identical scales in a row
const FACE_CUTS_MIN = 6; // from this many cuts with actors, at least one face must be close
const FACELESS_RUN_MAX = 2; // 3 shots in a row without a readable face lose the audience
const TEXT_SIMILARITY_MIN = 0.6; // token similarity from which two texts say the same thing
import { withoutActorAimFocus } from './camera-focus.js';

const TEXT_TOKENS_MIN = 2; // "OK", "Lol" are not worth flagging

const camOf = (cut) => cut?.camera?.cam || cut?.cam || 'medium';
const moveOf = (cut) => cut?.camera?.move || 'still';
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
 * Why no face reads in this cut ('insert' | 'pov' | 'back'), or null when one can.
 * Only what the JSON proves: an object/handover insert, a POV with nobody else in the cut, or an
 * explicit camera.from placed behind every actor whose facing is known.
 */
export function facelessReason(cut) {
  const c = cut?.camera || {};
  const actors = (cut?.actors || []).filter((a) => a?.id);
  if (c.focus) return 'insert';
  if (camOf(cut) === 'pov' && actors.filter((a) => a.id !== c.on).length === 0) return 'pov';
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
  return null;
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
  return [cut?.room, camOf(cut), c.on || '', c.over || '', focusKey(c), c.angle || 'level', c.side || 'right', moveOf(cut), JSON.stringify(c.group ?? null)].join('|');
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
 * @param {object[]} cuts episode_3d cuts
 * @param {{ cards?: object[], words?: { w: string, s: number, e: number }[] }} [o] staging cards (id, cam, angle, subject) and the subtitled words
 * @returns {{ code: string, severity: 'error'|'warning', cutId: string, cause: object, detail: string, hint: string }[]}
 */
export function auditCoverage(rawCuts = [], { cards = [], words = [] } = {}) {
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
  // 6. A run of shots where no face reads (object inserts, solo POV, backs to the camera).
  const tagged = cuts.map((c) => ({ c, why: facelessReason(c) }));
  for (const run of runs(tagged, (x) => Boolean(x.why), FACELESS_RUN_MAX + 1)) {
    const middle = run[Math.floor(run.length / 2)].c;
    const inCut = (middle.actors || []).map((a) => a.id);
    const person = (middle.camera?.on && inCut.includes(middle.camera.on) ? middle.camera.on : inCut[0])
      || run.flatMap((x) => (x.c.actors || []).map((a) => a.id))[0]
      || null;
    issues.push({
      code: 'FACELESS_RUN',
      severity: 'warning',
      cutId: run[0].c.id,
      cause: { cuts: run.map((x) => `${x.c.id}:${x.why}`), length: run.length },
      detail: `${run.length} consecutive shots without a readable face (${run.map((x) => `${x.c.id} ${x.why}`).join(', ')})`,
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
    if (focusProp) move = prev?.move === 'push' ? 'still' : 'push';
    else if (newScene && (cam === 'wide' || cam === 'establishing')) move = 'pull';
    else if (cam === 'close') move = 'push';
    if (move === 'still' && stillRun >= 2) {
      move = cam === 'wide' || cam === 'establishing' ? 'pan' : 'push';
    }
    stillRun = move === 'still' ? stillRun + 1 : 0;

    const shot = {
      id: s.id,
      room: s.room,
      cam,
      on,
      ...(over ? { over } : {}),
      ...(focusProp ? { focus: { type: 'prop', id: focusProp } } : {}),
      angle: card.angle || (cam === 'establishing' ? 'high' : 'level'),
      side: sideByPerson.get(on) || sceneSide,
      move,
      why,
      ...(Number(s.durSec) > 2.2 && people.length >= 2 && !focusProp
        ? { beatsTip: `long cut: add camera.beats [{ atWord: <middle word>, cut: true, cam: "close", on: "${other}" }] for the reaction` }
        : {}),
    };
    out.push(shot);
    prev = shot;
  }
  return out;
}
