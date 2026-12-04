// Stage 1b — the shooting script (tournage.json): every shot of the film cut on the words of the voice, with its place,
// framing, camera move, who is in it and what they do with their body, hands and face, its sounds and its effects;
// plus the cast (height and build, so the VRMs are not off the ground) and the places (what each set must hold, so the
// CozyClay scene has no holes). An agent writes it; this file checks it, with the rhythm rules of the What If studio
// (src/tools/plan-shots.ts and staging.ts), and gives every shot its time.
//
//   node film/script.mjs <slug>          check episodes/<slug>/tournage.json against episodes/<slug>/source.json
import fs from 'node:fs';
import path from 'node:path';
import { episodeDir, readJson, writeJson, markStage, hashOf } from './episode.mjs';
import { bare } from './source.mjs';

export const VOCAB = {
  size: ['establishing', 'wide', 'full', 'medium', 'close', 'extreme-close', 'insert', 'ots', 'pov'],
  angle: ['eye', 'low', 'high', 'top', 'dutch'],
  view: ['front', 'back', 'left', 'right', '3/4-left', '3/4-right'],
  move: ['still', 'push', 'pull', 'pan', 'tilt', 'track', 'orbit', 'crane', 'handheld', 'whip', 'snap'],
  transition: ['cut', 'whip', 'flash', 'fade', 'match', 'smash'],
  build: ['slim', 'average', 'athletic', 'stocky', 'heavy'],
  // the faces a VRM has (stage 7 mixes them): the shot names the main one and how strong
  face: ['neutral', 'happy', 'sad', 'angry', 'surprised', 'relaxed', 'fear', 'disgust'],
  // effects inside the set: CozyClay's effect presets (object kind "effect")
  vfx: ['smoke', 'exhale', 'steam', 'fire', 'sparks', 'dust', 'rain', 'snow', 'trail'],
  // effects on the picture, in the edit (the What If fx)
  fx: ['punch', 'shake', 'flash', 'glitch', 'vignette_pulse', 'freeze', 'blackout', 'zoom_punch', 'chromatic'],
  insert: ['screen', 'phone', 'object', 'text'],
};

/** the What If pacing for a film of this length (plan-shots.ts rhythmLimits) */
export function rhythmLimits(durSec, aspect = '9:16') {
  if (durSec <= 30) return { minCutsPerMin: 24, maxShotSec: 3.8, label: 'short clip' };
  if (durSec <= 150 || aspect === '9:16') return { minCutsPerMin: 20, maxShotSec: 5.0, label: 'short' };
  return { minCutsPerMin: 10, maxShotSec: 9.0, label: 'long video' };
}
export const MIN_SHOT_SEC = 0.7, HOOK_MAX_SEC = 2.45, TAIL_SEC = 0.6;

// a cut never falls right after one of these (the next word belongs with it)
const STICKY = new Set(('le la les l un une des du de d au aux a ce cet cette ces son sa ses mon ma mes ton ta tes notre nos votre vos leur leurs '
  + 'qu que qui sur sous dans en par pour avec sans chez vers et ou ni the an to of my his her their its our your in on at for with from by and or').split(' '));

const sizeBucket = (s) => (s === 'insert' ? 'insert' : /close/.test(s) ? 'close' : /wide|establishing|full/.test(s) ? 'wide' : 'medium');

/** every shot with its time: from the start of its first word (0 for the first) to the start of the next shot */
export function timeline(script, src) {
  const words = src.words, dur = (src.voice?.duration ?? words[words.length - 1].end) + TAIL_SEC;
  return script.shots.map((s, k, all) => {
    const start = k === 0 ? 0 : words[s.fromWord]?.start ?? 0;
    const end = k + 1 < all.length ? words[all[k + 1].fromWord]?.start ?? dur : dur;
    const toWord = k + 1 < all.length ? all[k + 1].fromWord - 1 : words.length - 1;
    return { ...s, toWord, start: +start.toFixed(3), end: +end.toFixed(3), dur: +(end - start).toFixed(3), line: words.slice(s.fromWord, toWord + 1).map((w) => w.w).join(' ') };
  });
}

export function checkScript(script, src) {
  const errors = [], warnings = [], E = (m) => errors.push(m), W = (m) => warnings.push(m);
  const oneOf = (where, key, v, list) => { if (v != null && !list.includes(v)) E(`${where}.${key} "${v}" is not one of ${list.join('|')}`); };
  if (!script || !Array.isArray(script.shots) || !script.shots.length) return { errors: ['tournage.json has no shots'], warnings, shots: [] };
  const words = src.words, nWords = words.length, aspect = script.aspect || '9:16';
  if (!['9:16', '16:9'].includes(aspect)) E(`aspect "${aspect}" must be 9:16 or 16:9`);

  // ---- the cast: who they are, and their body, so the VRM matches the CozyClay figure
  const cast = new Map();
  for (const [k, c] of (script.cast || []).entries()) {
    const at = `cast[${c?.id ?? k}]`;
    if (!c?.id || !/^[a-z][a-z0-9_]*$/.test(c.id)) { E(`${at}: id must be lower_snake_case`); continue; }
    if (cast.has(c.id)) E(`${at}: id used twice`);
    cast.set(c.id, c);
    if (!c.name) E(`${at}: no name`);
    if (!(c.heightM >= 0.5 && c.heightM <= 2.3)) E(`${at}: heightM ${c.heightM} (metres, 0.5 to 2.3) — it sets the CozyClay figure scale and the VRM height`);
    if (!(c.age >= 1 && c.age <= 110)) E(`${at}: age ${c.age}`);
    oneOf(at, 'build', c.build, VOCAB.build);
    if (!c.build) E(`${at}: no build (${VOCAB.build.join('|')})`);
    if (!c.look?.hair || !c.look?.outfit) E(`${at}: look needs hair and outfit (the casting builds the VRM from them)`);
    if (c.age < 13 && c.heightM > 1.65) W(`${at}: a ${c.age}-year-old of ${c.heightM} m?`);
  }

  // ---- the places: what the set must hold, so CozyClay has something everywhere the camera looks
  const places = new Map();
  for (const [k, p] of (script.places || []).entries()) {
    const at = `places[${p?.id ?? k}]`;
    if (!p?.id || !/^[a-z][a-z0-9_]*$/.test(p.id)) { E(`${at}: id must be lower_snake_case`); continue; }
    places.set(p.id, p);
    if (!p.name) E(`${at}: no name`);
    if (typeof p.interior !== 'boolean') E(`${at}: interior must be true or false`);
    if (!p.time) E(`${at}: no time of day (day, night, dusk...)`);
    if (!p.light) E(`${at}: no light (where it comes from, its colour: it becomes the CozyClay look)`);
    if (!Array.isArray(p.set) || p.set.length < 4) E(`${at}: set lists ${p.set?.length || 0} things; at least 4 (walls, furniture, props the story uses) so the scene is not empty`);
    if (p.interior && !(p.set || []).some((x) => /mur|wall|fen[eê]tre|window|porte|door/i.test(x))) W(`${at}: an interior with no wall, window or door in its set: what is behind the actors?`);
    if (!p.interior && !p.sky) W(`${at}: an exterior with no sky (a CozyClay HDR or sky colours): the backdrop would be empty`);
  }

  // ---- the shots
  const shots = script.shots, ids = new Set();
  shots.forEach((s, k) => {
    const at = s?.id || `shots[${k}]`;
    if (s.id !== `S${k + 1}`) E(`${at}: shots are numbered S1, S2... in order (expected S${k + 1})`);
    if (!Number.isInteger(s.fromWord) || s.fromWord < 0 || s.fromWord >= nWords) { E(`${at}: fromWord ${s.fromWord} is not a word index (0..${nWords - 1})`); return; }
    if (k === 0 && s.fromWord !== 0) E(`S1 must start at word 0`);
    if (k > 0 && !(s.fromWord > shots[k - 1].fromWord)) E(`${at}: fromWord ${s.fromWord} must be after ${shots[k - 1].id}'s (${shots[k - 1].fromWord})`);
    if (k > 0 && s.fromWord > 0) {
      const prev = words[s.fromWord - 1].w;
      if (!/[.,;:!?»…]$/.test(prev) && STICKY.has(bare(prev))) E(`${at}: cuts right after "${prev}" (word ${s.fromWord - 1}): move the cut so "${prev} ${words[s.fromWord].w}" stay together`);
    }
    ids.add(s.id);
    if (!places.has(s.place)) E(`${at}: place "${s.place}" is not in places`);
    oneOf(at, 'size', s.size, VOCAB.size); oneOf(at, 'angle', s.angle, VOCAB.angle); oneOf(at, 'view', s.view, VOCAB.view);
    oneOf(at, 'move', s.move, VOCAB.move); oneOf(at, 'transition', s.transition, VOCAB.transition);
    for (const key of ['size', 'angle', 'move']) if (!s[key]) E(`${at}: no ${key}`);
    if (!s.see || s.see.split(/\s+/).length < 5) E(`${at}: "see" must say in a sentence what the picture shows`);
    if (s.size === 'insert') {
      if (!s.insert?.kind) E(`${at}: an insert needs insert.kind (${VOCAB.insert.join('|')}) and insert.show`);
      else oneOf(`${at}.insert`, 'kind', s.insert.kind, VOCAB.insert);
    }
    const who = Array.isArray(s.cast) ? s.cast : [];
    if (s.size !== 'insert' && !who.length && !s.empty) W(`${at}: nobody in the shot (set "empty": true if that is meant)`);
    if (s.subject && !who.some((c) => c.id === s.subject) && !s.insert) E(`${at}: subject "${s.subject}" is not in the shot's cast`);
    for (const c of who) {
      const ca = `${at}.cast[${c.id}]`;
      if (!cast.has(c.id)) { E(`${ca}: not in the cast`); continue; }
      if (!c.does || c.does.trim().split(/\s+/).length < 3) E(`${ca}: "does" must be a concrete action (what the body does: "pose la carte sur le terminal", not "est là")`);
      if (/\b(est là|is there|reste là|stands there)\b/i.test(c.does || '')) E(`${ca}: "${c.does}" is not an action`);
      if (!c.face?.is) E(`${ca}: no face ({ is: ${VOCAB.face.join('|')}, amount 0..1 })`);
      else { oneOf(ca + '.face', 'is', c.face.is, VOCAB.face); if (!(c.face.amount >= 0 && c.face.amount <= 1)) E(`${ca}.face.amount ${c.face.amount} must be 0..1`); }
      if (c.speaks && !script.dialogue) W(`${ca}: speaks, but the voice is a single narrator: the mouth will move on the narrator's words`);
    }
    for (const x of s.sfx || []) {
      if (!x?.what) E(`${at}.sfx: each sound needs "what"`);
      if (x?.atWord != null && !(x.atWord >= s.fromWord && x.atWord < nWords)) E(`${at}.sfx "${x.what}": atWord ${x.atWord} is outside the shot`);
    }
    for (const v of s.vfx || []) { oneOf(`${at}.vfx`, 'preset', v?.preset, VOCAB.vfx); if (!v?.where) E(`${at}.vfx: say where the effect is (an object or a body part)`); }
    for (const f of s.fx || []) oneOf(`${at}.fx`, 'kind', f?.kind, VOCAB.fx);
  });
  if (errors.length) return { errors, warnings, shots: [] };

  // ---- the rhythm, on the timed shots
  const timed = timeline(script, src), total = timed[timed.length - 1].end, lim = rhythmLimits(total, aspect);
  for (const s of timed) {
    if (s.dur < MIN_SHOT_SEC) E(`${s.id}: ${s.dur.toFixed(2)} s is shorter than ${MIN_SHOT_SEC} s`);
    if (s.dur > lim.maxShotSec && !s.hold) E(`${s.id}: ${s.dur.toFixed(2)} s is longer than ${lim.maxShotSec} s for a ${lim.label}: cut it (or "hold": true with a reason)`);
  }
  const perMin = (timed.length / total) * 60;
  if (perMin < lim.minCutsPerMin) E(`${timed.length} shots in ${total.toFixed(1)} s is ${perMin.toFixed(1)} cuts/min; a ${lim.label} needs ${lim.minCutsPerMin}`);
  if ((aspect === '9:16' || total <= 90) && timed.length >= 2 && timed[0].dur > HOOK_MAX_SEC) E(`S1 lasts ${timed[0].dur.toFixed(2)} s: the hook must cut before ${HOOK_MAX_SEC} s`);
  if (timed.length >= 6) {
    const real = timed.filter((s) => s.size !== 'insert'), counts = new Map();
    for (const s of real) counts.set(s.move, (counts.get(s.move) || 0) + 1);
    const [topMove, n] = [...counts].sort((a, b) => b[1] - a[1])[0] || [];
    if (n > Math.ceil(real.length * 0.55)) E(`camera move "${topMove}" on ${n}/${real.length} shots: vary the moves`);
    for (let i = 2; i < real.length; i++) if (real[i].move === real[i - 1].move && real[i].move === real[i - 2].move) { E(`${real[i - 2].id}..${real[i].id}: three "${real[i].move}" moves in a row`); break; }
    const fx = timed.flatMap((s) => [...(s.fx || []), ...(s.transition && s.transition !== 'cut' ? [{ kind: s.transition }] : [])]);
    if (fx.length < (timed.length >= 12 ? 3 : 2)) E(`only ${fx.length} edit effects / transitions: add punches, whips, flashes where the story turns`);
    if (!timed.slice(0, 3).some((s) => (s.fx || []).length || ['snap', 'whip'].includes(s.move) || (s.transition && s.transition !== 'cut'))) E(`the hook (S1..S3) has no punch: an fx, a snap or whip move, or a transition`);
    const withSfx = timed.filter((s) => (s.sfx || []).length).length, need = Math.max(3, Math.ceil(timed.length * 0.4));
    if (withSfx < need) E(`sounds on ${withSfx}/${timed.length} shots; at least ${need}`);
  }
  if (timed.length >= 8) {
    const buckets = new Set(timed.map((s) => sizeBucket(s.size)));
    if (buckets.size < 3) E(`framings are only ${[...buckets].join(', ')}: mix wide, medium, close and inserts`);
    const pov = (s) => [s.place, s.size, s.view || '', s.angle].join('|');
    for (let i = 2; i < timed.length; i++) if (pov(timed[i]) === pov(timed[i - 1]) && pov(timed[i]) === pov(timed[i - 2])) { E(`${timed[i - 2].id}..${timed[i].id}: the same point of view three times`); break; }
  }
  for (const p of places.keys()) if (!timed.some((s) => s.place === p)) W(`place "${p}" is never used`);
  for (const c of cast.keys()) if (!timed.some((s) => (s.cast || []).some((x) => x.id === c))) W(`cast "${c}" never appears`);
  return { errors, warnings, shots: errors.length ? [] : timed, total, limits: lim };
}

/** check an episode's tournage.json; when it passes, write shots.json and mark the stage. { ok, errors, warnings, shots, total, limits } */
export function checkEpisode(slug) {
  const dir = episodeDir(slug), src = readJson(path.join(dir, 'source.json'));
  if (!src) return { ok: false, errors: [`no source.json yet: import the source first`], warnings: [] };
  const file = path.join(dir, 'tournage.json');
  if (!fs.existsSync(file)) return { ok: false, errors: ['no tournage.json yet'], warnings: [] };
  let script; try { script = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return { ok: false, errors: [`tournage.json is not valid JSON: ${e.message}`], warnings: [] }; }
  const r = checkScript(script, src);
  if (r.errors.length) return { ok: false, ...r };
  writeJson(path.join(dir, 'shots.json'), { slug, total: r.total, limits: r.limits, shots: r.shots });
  markStage(slug, 'script', { files: ['tournage.json', 'shots.json'], inputs: hashOf(file, path.join(dir, 'source.json')), notes: r.warnings });
  return { ok: true, ...r };
}

/** the report a person or an agent reads */
export function report(r) {
  const out = r.warnings.map((w) => `warning: ${w}`);
  if (!r.ok) return [...r.errors.map((e) => `ERROR: ${e}`), ...out].join('\n');
  return [`OK — ${r.shots.length} shots, ${r.total.toFixed(1)} s (${((r.shots.length / r.total) * 60).toFixed(1)} cuts/min, ${r.limits.label})`, ...out,
    ...r.shots.map((s) => `${s.id.padEnd(4)} ${s.start.toFixed(2).padStart(6)}  ${s.dur.toFixed(2)}s  ${s.place.padEnd(10)} ${(s.size + '/' + s.angle).padEnd(17)} ${s.move.padEnd(8)} ${(s.cast || []).map((c) => c.id).join('+') || '-'}  « ${s.line} »`)].join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const slug = process.argv[2]; if (!slug) { console.error('usage: node film/script.mjs <slug>'); process.exit(2); }
  const r = checkEpisode(slug);
  console.log(report(r));
  process.exit(r.ok ? 0 : 1);
}
