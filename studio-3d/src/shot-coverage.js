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
 * @param {{ cards?: object[] }} [o] staging cards (id, cam, angle, subject)
 * @returns {{ code: string, severity: 'error'|'warning', cutId: string, cause: object, detail: string, hint: string }[]}
 */
export function auditCoverage(cuts = [], { cards = [] } = {}) {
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
  for (let i = 0; i < shots.length; i++) {
    const s = shots[i];
    const card = s.card || {};
    const people = (card.people || []).map((p) => (typeof p === 'string' ? p : p?.who)).filter(Boolean);
    // card.subject can name an object ("telephone"): the camera subject is then the first person.
    const subject = people.includes(card.subject) ? card.subject : (people[0] || card.subject || null);
    const other = people.find((p) => p !== subject) || null;
    const newScene = !prev || prev.room !== s.room;
    sceneIdx = newScene ? 0 : sceneIdx + 1;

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
