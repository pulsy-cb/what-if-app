// Stage 7 — the faces. The script gives each character in a shot a face (`face: { is, amount }`), a look (`look`: a person or
// a thing) and an action (`does`). This stage turns them into what the player (dressing/play.html) applies to each VRM, frame
// by frame, as a pure function of the frame (so the Modal renderer and the stills get the same picture as the live player):
//   expr   [frame, preset, weight]   VRM expression keys: happy · angry · sad · relaxed · surprised (fear and disgust are mixes)
//   mouth  [frame, open, oh]         only while the character speaks: the narration's own loudness (voice.mp3) frame by frame
//   blink  [frame…]                  a blink of 4 frames every 2–5 s, seeded, none while the eyes are wide
//   look   [frame, target]           a character id or a piece's name; the eyes follow it (null: straight ahead)
// Who speaks: a French keyword list on `does` (criant, dit, parle, murmure, « … »), and Jev's score when it is confident.
//
//   node film/face.mjs <slug>      → face.json, out/face-shots.png
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { episodeDir, readJson, writeJson, markStage, hashOf } from './episode.mjs';
import { makeStills } from './stills.mjs';
import { jev, screenShot, jevOn, jevSpent } from './jev.mjs';

export const RAMP = 6;                       // frames an expression takes to come in
export const BLINK_FRAMES = 4;
const r3 = (v) => Math.round(v * 1e3) / 1e3;
const clamp01 = (v) => Math.max(0, Math.min(1, Number.isFinite(+v) ? +v : 0));
const deaccent = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// ---------------------------------------------------------------- the script's words → numbers (pure, tested)

/** a preview frame of a shot → the episode's time (s): the shot's start plus the frames since the shot began */
export function frameToTime(scriptShot, previewShot, f, fps = 24) { return scriptShot.start + (f - previewShot.from) / fps; }
/** an episode time → the preview frame of that shot */
export function timeToFrame(scriptShot, previewShot, t, fps = 24) { return previewShot.from + Math.round((t - scriptShot.start) * fps); }

export const EMOTIONS = ['angry', 'happy', 'sad', 'surprised', 'fear', 'disgust', 'relaxed', 'neutral'];
const ALIASES = { joy: 'happy', joie: 'happy', content: 'happy', heureux: 'happy', angry: 'angry', anger: 'angry', colere: 'angry', fache: 'angry', triste: 'sad', sorrow: 'sad', surpris: 'surprised', surprise: 'surprised', shocked: 'surprised', peur: 'fear', scared: 'fear', afraid: 'fear', degout: 'disgust', calme: 'relaxed', serein: 'relaxed', fun: 'relaxed' };
/** the script's emotion word → one of EMOTIONS (null when it is not one we know) */
export function emotionOf(is) {
  const k = deaccent(is).trim();
  if (!k) return 'neutral';
  if (EMOTIONS.includes(k)) return k;
  return ALIASES[k] || null;
}

/** an emotion and its strength → the VRM preset weights { happy, angry, sad, relaxed, surprised } (fear and disgust are mixes) */
export function exprMix(is, amount = 0.5) {
  const a = clamp01(amount), e = emotionOf(is) || 'neutral';
  const m = { happy: { happy: a }, angry: { angry: a }, sad: { sad: a }, relaxed: { relaxed: a }, surprised: { surprised: a },
    fear: { surprised: 0.75 * a, sad: 0.5 * a }, disgust: { angry: 0.3 * a, sad: 0.45 * a }, neutral: {} }[e];
  return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, r3(clamp01(v))]));
}

/** the eyes are wide open: no blink (surprise or fear strong, or the script's own words) */
export function eyesWide(is, amount, note = '') {
  const e = emotionOf(is);
  if ((e === 'surprised' || e === 'fear') && clamp01(amount) > 0.8) return true;
  return /grands? ouverts|ecarquill|yeux ronds|fixe sans cligner|sans cligner/.test(deaccent(note));
}

// who speaks: the script's verbs for saying words aloud, and the ones that say it does not
const SPEAK = /\b(cri(e|es|ent|er|ant)|hurl\w*|gueul\w*|beugl\w*|rugi\w*|dit|disent|disant|dire|parl(e|es|ent|er|ant)|murmur\w*|chuchot\w*|chant(e|es|ent|er|ant)|repon(d|dent|dre|dant)|appel(le|lent|er|ant)|exclam\w*|lance|lancent|annonc\w*|ordonn\w*|prononc\w*|marmonn\w*|supplie\w*|bredouill\w*|balbuti\w*|declar\w*|interpell\w*|demand(e|ent|er|ant)|explique\w*|raconte\w*|lit a voix haute|s.?ecrie)\b/;
const SILENT = /\b(ne (dit|parle|repond|crie)\w* (rien|pas|plus)|sans (un )?(mot|rien dire|parler)|muet\w*|en silence|silencieu\w*|sans voix)\b/;
const QUOTE = /[«»“”"]/;
/** does the shot's action say the character speaks? (true / false) */
export function speakingByKeyword(does = '') {
  const t = deaccent(does);
  if (SILENT.test(t)) return false;
  return QUOTE.test(String(does)) || SPEAK.test(t);
}

/** keyword and Jev together: Jev's score wins when confident (> 0.7 or < 0.3); { speaks, by } */
export function speakingOf(does, jevScore = null) {
  const kw = speakingByKeyword(does);
  if (jevScore != null && Number.isFinite(jevScore) && (jevScore > 0.7 || jevScore < 0.3)) return { speaks: jevScore > 0.5, by: 'jev', keyword: kw };
  return { speaks: kw, by: 'keywords', keyword: kw };
}

/** a seeded random generator (mulberry32) from a string or a number */
export function seeded(seed) {
  let a = typeof seed === 'number' ? seed >>> 0 : 0;
  if (typeof seed === 'string') { a = 2166136261; for (const ch of seed) { a ^= ch.charCodeAt(0); a = Math.imul(a, 16777619) >>> 0; } }
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** blink frames over [0, frameCount): every 2–5 s, seeded; none starting in a `quiet` interval [[from, to]…] (eyes wide) */
export function blinkTimes(seed, frameCount, fps = 24, quiet = []) {
  const rnd = seeded(seed), out = [];
  let f = Math.round((0.8 + rnd() * 2) * fps);
  while (f < frameCount - BLINK_FRAMES) {
    if (!quiet.some(([a, b]) => f + BLINK_FRAMES > a && f <= b)) out.push(f);
    f += Math.round((2 + rnd() * 3) * fps);
  }
  return out;
}

/** one expression track per preset from the shots, in order: [{ from, to, mix }] → [[frame, preset, weight]…] sorted by frame.
 *  A preset holds its weight until the shot changes, then eases to the next over RAMP frames (the first shot eases in from 0). */
export function exprTrack(spans) {
  const names = [...new Set(spans.flatMap((s) => Object.keys(s.mix)))], keys = [];
  for (const name of names) {
    let prev = 0, last = null;
    for (const s of spans) {
      const w = s.mix[name] ?? 0, ramp = Math.max(1, Math.min(RAMP, s.to - s.from));
      if (w === prev && (last !== null || w === 0)) continue;
      if (last === null || last[0] < s.from) keys.push((last = [s.from, name, prev]));   // hold the old weight up to the cut
      keys.push((last = [s.from + ramp, name, w]));
      prev = w;
    }
  }
  return keys.sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1));
}

// the voice's loudness, per frame
/** the narration's samples (mono, `rate` Hz, −1…1) → per frame { rms 0…1 (normalized to its loud parts), zcr 0…1 (high = hissing, low = round vowels) } */
export function envelopeOf(samples, rate, fps = 24) {
  const n = Math.ceil(samples.length / rate * fps), win = rate / fps, rms = new Float32Array(n), zcr = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const a = Math.floor(k * win), b = Math.min(samples.length, Math.floor((k + 1) * win));
    let s = 0, z = 0;
    for (let i = a; i < b; i++) { s += samples[i] * samples[i]; if (i > a && (samples[i] >= 0) !== (samples[i - 1] >= 0)) z++; }
    rms[k] = b > a ? Math.sqrt(s / (b - a)) : 0; zcr[k] = b > a ? Math.min(1, (z / (b - a)) / 0.25) : 0;
  }
  const sorted = [...rms].sort((x, y) => x - y), top = sorted[Math.floor(sorted.length * 0.95)] || 1;
  for (let k = 0; k < n; k++) rms[k] = Math.min(1, rms[k] / top);
  return { rms, zcr, fps };
}

/** the words' own timing as an envelope (no voice file: the mouth opens on each word) */
export function wordsEnvelope(words, total, fps = 24) {
  const n = Math.ceil(total * fps), rms = new Float32Array(n), zcr = new Float32Array(n).fill(0.4);
  for (const w of words || []) {
    const a = Math.round(w.start * fps), b = Math.max(a + 1, Math.round(w.end * fps));
    for (let k = a; k < b && k < n; k++) rms[k] = 0.55 + 0.4 * Math.abs(Math.sin(((k - a) / Math.max(1, b - a)) * Math.PI * 2 * Math.max(1, Math.round((w.w || '').length / 3))));
  }
  return { rms, zcr, fps };
}

/** the mouth over a speaking shot: [[frame, open 0…1, oh 0…1]…], one entry per frame. `env` indexed by episode frame (fps of the envelope). */
export function mouthTrack(env, scriptShot, previewShot, fps = 24) {
  const raw = [];
  for (let f = previewShot.from; f <= previewShot.to; f++) {
    const k = Math.round(frameToTime(scriptShot, previewShot, f, fps) * env.fps);
    raw.push([f, env.rms[k] ?? 0, env.zcr[k] ?? 0.4]);
  }
  const out = [];
  raw.forEach(([f, v, z], i) => {
    const win = raw.slice(Math.max(0, i - 1), i + 2), m = win.reduce((t, x) => t + x[1], 0) / win.length;
    const open = m < 0.12 ? 0 : Math.min(0.9, Math.pow(m, 0.8));
    out.push([f, r3(open), r3(open ? clamp01(1 - z * 1.6) : 0)]);
  });
  return out;
}

// the visage.json overrides
/** checks visage.json (the agent's overrides): { errors } naming the valid shots and roles */
export function checkVisage(vis, shotIds, roles = []) {
  const errors = [];
  for (const [id, per] of Object.entries(vis?.shots || {})) {
    if (!shotIds.includes(id)) { errors.push(`shots.${id}: no such shot (shots: ${shotIds.join(', ')})`); continue; }
    for (const [role, o] of Object.entries(per || {})) {
      if (roles.length && !roles.includes(role)) errors.push(`shots.${id}.${role}: no such role (roles: ${roles.join(', ')})`);
      for (const [k, v] of Object.entries(o || {})) {
        if (!['is', 'amount', 'speaks', 'look', 'why'].includes(k)) errors.push(`shots.${id}.${role}.${k}: unknown (is, amount, speaks, look)`);
        else if (k === 'is' && !emotionOf(v)) errors.push(`shots.${id}.${role}.is: « ${v} » is not an emotion (${EMOTIONS.join(', ')})`);
        else if (k === 'amount' && !(typeof v === 'number' && v >= 0 && v <= 1)) errors.push(`shots.${id}.${role}.amount: a number from 0 to 1`);
        else if (k === 'speaks' && typeof v !== 'boolean') errors.push(`shots.${id}.${role}.speaks: true or false`);
        else if (k === 'look' && v !== null && typeof v !== 'string') errors.push(`shots.${id}.${role}.look: a role, a piece's name, or null`);
      }
    }
  }
  return { errors };
}

/** a look target (a role, a character id or a piece's name) → { target } as the player knows it (a character id or the piece's group),
 *  or { target: null, why } when this place holds nothing of that name */
export function resolveLook(name, { selfId, charsByRole = {}, charIds = [], pieces = [], hands = '' }) {
  if (name == null || name === '') return { target: null };
  const k = deaccent(name).replace(/[^a-z0-9]/g, '');
  const role = Object.keys(charsByRole).find((r) => deaccent(r).replace(/[^a-z0-9]/g, '') === k);
  const id = role ? charsByRole[role] : charIds.find((c) => c === name);
  if (id) return id === selfId ? { target: null, why: 'itself' } : { target: id };
  const ascii = String(name).toLowerCase().replace(/[^a-z0-9]/g, '');     // « téléphone » ↔ the piece t_l_phone (accents became dashes)
  const sq = (g) => String(g).toLowerCase().replace(/[^a-z0-9]/g, '');
  const hit = pieces.find((g) => sq(g) === k || sq(g) === ascii) || pieces.find((g) => k.length > 2 && (sq(g).includes(k) || k.includes(sq(g)))) || pieces.find((g) => ascii.length > 2 && (sq(g).includes(ascii) || (sq(g).length > 3 && ascii.includes(sq(g)))))
    || pieces.find((g) => deaccent(name).split(/[^a-z0-9]+/).some((w) => w.length > 3 && sq(g).includes(w)));
  // a short name (« PC ») is one word of a piece's name: the one that is a screen first
  const toks = (g) => String(g).toLowerCase().split(/[_\-\s]+/), tok = pieces.filter((g) => k.length > 1 && toks(g).includes(k));
  const byTok = tok.find((g) => /ecran|screen|moniteur|monitor/.test(deaccent(g))) || tok[0];
  if (byTok) return { target: byTok };
  if (hit) return { target: hit };
  // held, not placed: « téléphone » that the character's hands hold is looked at in the hand (the player knows <id>#rightHand)
  const h = deaccent(hands), w = deaccent(name).split(/[^a-z0-9]+/).filter((x) => x.length > 3);
  if (selfId && w.some((x) => h.includes(x))) return { target: `${selfId}#${/main gauche/.test(h) && !/main droite/.test(h) ? 'left' : 'right'}Hand` };
  return { target: null, why: 'not in this place' };
}

// ---------------------------------------------------------------- the stage

const run = (cmd, args) => new Promise((done, fail) => {
  const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }), chunks = []; let err = '';
  p.stdout.on('data', (d) => chunks.push(d)); p.stderr.on('data', (d) => { err += d; });
  p.on('error', fail); p.on('close', (c) => (c === 0 ? done(Buffer.concat(chunks)) : fail(new Error(`${cmd} exited ${c}: ${err.slice(-300)}`))));
});

/** voice.mp3 → mono 8 kHz samples → the per-frame envelope */
export async function voiceEnvelope(file, fps = 24) {
  const raw = await run('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', '8000', '-f', 's16le', '-']);
  const n = Math.floor(raw.length / 2), s = new Float32Array(n);
  for (let i = 0; i < n; i++) s[i] = raw.readInt16LE(i * 2) / 32768;
  return envelopeOf(s, 8000, fps);
}

export async function buildFace(slug, { log = () => {}, pictures = true } = {}) {
  const dir = episodeDir(slug);
  const shotsDoc = readJson(path.join(dir, 'shots.json')), dress = readJson(path.join(dir, 'dress.json'));
  if (!shotsDoc?.shots || !dress?.places) return { ok: false, errors: ['nothing dressed yet: film_dress first'], warnings: [] };
  const script = Object.fromEntries(shotsDoc.shots.map((s) => [s.id, s]));
  const vis = readJson(path.join(dir, 'visage.json'), { shots: {} });
  const previews = Object.fromEntries(Object.entries(dress.places).map(([place, p]) => [place, readJson(path.join(dir, p.preview))]));
  if (Object.values(previews).some((p) => !p)) return { ok: false, errors: ['a dressed preview is missing: film_dress again'], warnings: [] };
  const roles = [...new Set([...shotsDoc.shots.flatMap((s) => (s.cast || []).map((c) => c.id)), ...Object.values(previews).flatMap((p) => p.characters.map((c) => c.role).filter(Boolean))])];
  const { errors } = checkVisage(vis, Object.keys(script), roles);
  if (errors.length) return { ok: false, errors, warnings: [] };

  const warnings = [], notes = [], summary = [];
  // the voice, once
  const fps = Object.values(previews)[0]?.fps || 24;
  let env = null;
  const voice = path.join(dir, 'voice.mp3');
  if (fs.existsSync(voice)) { try { env = await voiceEnvelope(voice, fps); } catch (e) { warnings.push(`voice.mp3 unreadable (${e.message.slice(0, 120)}) — the mouth follows the words' timing`); } }
  if (!env) { const src = readJson(path.join(dir, 'source.json'), {}), total = shotsDoc.total || Math.max(...shotsDoc.shots.map((s) => s.end)); env = wordsEnvelope(src.words, total, fps); if (!fs.existsSync(voice)) notes.push('no voice.mp3: the mouth follows the words\' timing'); }

  // who speaks, in every shot: the keywords, and Jev for a second opinion
  const asks = [];
  for (const s of shotsDoc.shots) for (const c of s.cast || []) asks.push({ shot: s.id, role: c.id, does: c.does || '', line: s.line || '' });
  const jevScores = new Map();
  if (jevOn()) {
    await Promise.all(asks.map(async (a) => {
      const r = await jev({ action: a.does, narration_in_this_shot: a.line }, { say: { type: 'score', instructions: 'A character in an animated short film, in one shot. Does this character say words aloud (speak, shout, whisper, sing) in this shot? The narration is a narrator in the third person, not the character.', criteria: ['silent', 'says words aloud'] } });
      if (r?.say?.score != null) jevScores.set(`${a.shot}/${a.role}`, r.say.score);
    }));
  }

  const out = { schema: 'whatif.face.v1', places: {} };
  for (const [place, pv] of Object.entries(previews)) {
    const chars = {}, charsByRole = Object.fromEntries(pv.characters.filter((c) => c.role).map((c) => [c.role, c.id]));
    const roleOf = Object.fromEntries(pv.characters.map((c) => [c.id, c.role || c.id]));
    const pieces = [...new Set((pv.dressed?.placements || []).map((p) => p.group).filter(Boolean))];
    const perChar = Object.fromEntries(pv.characters.map((c) => [c.id, { spans: [], mouth: [], look: [], quiet: [] }]));
    for (const ps of [...pv.shots].sort((a, b) => a.from - b.from)) {
      const sc = script[ps.name] || {};
      for (const c of pv.characters) {
        const cast = (sc.cast || []).find((x) => x.id === c.role), ov = vis.shots?.[ps.name]?.[c.role] || {};
        if (!cast && !Object.keys(ov).length) { perChar[c.id].spans.push({ from: ps.from, to: ps.to, mix: {} }); continue; }   // in the picture but not in the action: a neutral face
        const is = ov.is ?? cast?.face?.is ?? 'neutral', amount = ov.amount ?? cast?.face?.amount ?? 0.4;
        if (!emotionOf(is)) warnings.push(`${ps.name} ${c.role}: « ${is} » is not an emotion we know — a neutral face`);
        const mix = exprMix(is, amount);
        perChar[c.id].spans.push({ from: ps.from, to: ps.to, mix });
        if (eyesWide(is, amount, cast?.face?.note)) perChar[c.id].quiet.push([ps.from, ps.to]);
        // the mouth
        let sp = speakingOf(cast?.does || '', jevScores.get(`${ps.name}/${c.role}`) ?? null);
        if (typeof ov.speaks === 'boolean') sp = { speaks: ov.speaks, by: 'visage.json', keyword: sp.keyword };
        if (sp.speaks && sc.start != null) perChar[c.id].mouth.push(...mouthTrack(env, sc, ps, fps));
        // the eyes
        const lk = ov.look !== undefined ? ov.look : cast?.look ?? null, res = resolveLook(lk, { selfId: c.id, charsByRole, charIds: pv.characters.map((x) => x.id), pieces, hands: cast?.hands || '' });
        if (lk && !res.target && res.why !== 'itself') warnings.push(`${ps.name} ${c.role}: looks at « ${lk} », which is not in ${place} — eyes straight ahead`);
        perChar[c.id].look.push([ps.from, res.target]);
        summary.push({ shot: ps.name, place, role: c.role, is, amount: r3(clamp01(amount)), speaks: sp.speaks, by: sp.by, look: roleOf[res.target] || res.target, ...(sp.by === 'jev' && sp.keyword !== sp.speaks ? { keywordDisagrees: true } : {}) });
      }
    }
    for (const c of pv.characters) {
      const pc = perChar[c.id];
      const look = pc.look.filter((k, i) => i === 0 || k[1] !== pc.look[i - 1][1]);
      chars[c.id] = { expr: exprTrack(pc.spans), mouth: pc.mouth, blink: blinkTimes(`${slug}/${place}/${c.id}`, pv.frameCount, fps, pc.quiet), look };
    }
    out.places[place] = { fps, chars };
  }
  writeJson(path.join(dir, 'face.json'), out);

  // the pictures, then Jev: does a close face show what the script asks?
  let images = [];
  if (pictures) {
    try {
      const stills = await makeStills(slug, { log, layers: ['camera', 'face'], outName: 'face' });
      images = stills.sheet ? [stills.sheet] : [];
      if (jevOn()) {
        const EN = { angry: 'angry', happy: 'happy, smiling', sad: 'sad', surprised: 'surprised', fear: 'afraid', disgust: 'disgusted', relaxed: 'calm' };
        await Promise.all(stills.files.map(async (st) => {
          const sc = script[st.shot], who = (sc?.cast || [])[0];
          if (!who || (sc.cast || []).length !== 1 || !/close|serre|gros|medium|moyen/i.test(sc.size || '')) return;
          const e = emotionOf(who.face?.is);
          if (!e || e === 'neutral') return;
          const r = await screenShot(st.file, { what: 'A shot of an animated short film.', checks: { shows: `The character's face shows a ${EN[e]} expression.` } });
          if (r && r.shows != null && r.shows < 0.3) warnings.push(`${st.shot} ${who.id}: Jev does not see « ${who.face.is} » on the face (${r.shows.toFixed(2)}) — look at it`);
        }));
      }
    } catch (e) { warnings.push(`no pictures: ${e.message.slice(0, 300)}`); }
  }
  notes.push(`Jev: ${jevSpent()} input tokens`);
  markStage(slug, 'face', { files: ['face.json', ...images], inputs: hashOf(vis, dress, path.join(dir, 'camera.json'), shotsDoc.shots.map((s) => [s.id, s.cast])), notes: [...warnings, ...notes] });
  return { ok: true, errors: [], warnings, notes, summary, images };
}

export function report(r) {
  if (!r.ok) return [`NOT DONE — ${r.errors.length} error(s):`, ...r.errors.map((e) => `- ${e}`)].join('\n');
  const lines = [`OK — ${r.summary.length} face(s) in ${new Set(r.summary.map((s) => s.shot)).size} shot(s)`];
  for (const s of r.summary) lines.push(`  ${s.shot} ${s.role} (${s.place}): ${s.is} ${s.amount}${s.speaks ? `, speaks [${s.by}${s.keywordDisagrees ? ', keywords disagree' : ''}]` : ''}${s.look ? `, looks at ${s.look}` : ''}`);
  if (r.images?.length) lines.push(`picture: ${r.images.join(', ')} (every shot, faces on — look at it)`);
  lines.push(...(r.notes || []).map((n) => `note: ${n}`));
  if (r.warnings?.length) lines.push('', 'warnings:', ...r.warnings.map((w) => `- ${w}`));
  return lines.join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const [slug] = process.argv.slice(2);
  if (!slug) { console.error('usage: node film/face.mjs <slug>'); process.exit(2); }
  buildFace(slug, { log: (m) => console.error(m) }).then((r) => { console.log(report(r)); process.exit(r.ok ? 0 : 1); }).catch((e) => { console.error(e.stack || e.message); process.exit(1); });
}
