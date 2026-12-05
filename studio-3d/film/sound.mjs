// Stage "sound" — the sound designer. The script already says what is heard (shots[].sfx, in French, pinned to a word), the
// editing effects (shots[].fx) want a hit, every place has an ambience and the episode a quiet music bed. This stage turns
// that into cues, finds each sound in the libraries (the user's shared one, read-only, and the studio's own generated dir),
// asks Jev which sound fits when it can (a keyword match when it cannot), makes the missing ones with ElevenLabs (capped,
// cached by prompt, catalogued so the next episode reuses them), and mixes everything with the voice: one-shots at their
// word, ambiences under the voice (ducked), a music bed, mastered to -14 LUFS.
//
//   node film/sound.mjs <slug> [--force]   → sound.json, out/mix.wav, out/mix.mp3   (son.json: the agent's overrides)
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { episodeDir, readJson, writeJson, markStage, hashOf } from './episode.mjs';
import { jev, jevOn, jevSpent } from './jev.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_LIB = '/home/azy/Musique/2d/what-if-animation/studio/library/sfx';
const NONE = 'aucun_ne_convient';                         // the option Jev takes when no sound fits
export const JEV_MIN = 0.55, NOUL_MIN = 0.5, RESCUE_P = 0.25, RESCUE_FIT = 0.7, VARIETY_USES = 3, VARIETY_GAP = 0.15;
const GAIN = { sfx: -6, fx: -8, ambience: -20, bed: -24 };   // dB by kind of cue

export const libraryDirs = () => { const v = process.env.FILM_SFX_LIBRARY || process.env.WHATIF_SFX_LIB_DIR; return v ? v.split(':').filter(Boolean) : [DEFAULT_LIB]; };
export const genDir = () => path.resolve(process.env.FILM_SFX_GEN_DIR || path.join(here, '..', 'sfx', 'gen'));
const usageFile = () => path.resolve(process.env.FILM_SFX_USAGE || path.join(genDir(), '..', 'usage.json'));
const maxGen = () => { const n = Number(process.env.FILM_SFX_MAX_GEN); return Number.isFinite(n) && process.env.FILM_SFX_MAX_GEN !== '' && process.env.FILM_SFX_MAX_GEN !== undefined ? Math.max(0, n) : 8; };

const run = (cmd, args) => new Promise((res, rej) => execFile(cmd, args, { maxBuffer: 64 << 20 }, (e, stdout, stderr) => (e ? rej(Object.assign(e, { stderr })) : res({ stdout, stderr }))));
const probeDuration = async (file) => { try { return Number((await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file])).stdout) || null; } catch { return null; } };
const r3 = (x) => Math.round(x * 1000) / 1000;

// ---- words: French cue text → English keywords (how a French description finds an English-named sound) ----------------

const FR_EN = {
  grince: 'creak squeak scrape', grincement: 'creak squeak scrape', craque: 'creak crack', chaise: 'chair', fauteuil: 'chair', bureau: 'desk office', porte: 'door', claque: 'slam', claquement: 'slam slap',
  bip: 'beep', biper: 'beep', bipe: 'beep', beep: 'beep', sonnerie: 'ring bell alarm', sonne: 'ring bell', alarme: 'alarm', buzzer: 'buzzer', erreur: 'error buzzer wrong', caisse: 'cash register beep', ticket: 'cash',
  pas: 'step footstep', pietine: 'step', marche: 'step walk', court: 'run step', soupir: 'sigh', soupire: 'sigh', souffle: 'breath sigh', respire: 'breath', ronronnement: 'hum', bourdonnement: 'hum buzz', bourdonne: 'hum',
  ronfle: 'hum', telephone: 'phone', portable: 'phone', appel: 'call phone', raccroche: 'hang up phone', vibre: 'vibrate', vibration: 'vibrate', notification: 'notification notif notify', notif: 'notif notification',
  message: 'message msg', envoye: 'sent msg', clavier: 'keyboard type click', clic: 'click', cliquetis: 'click', clique: 'click', souris: 'mouse click', tape: 'type tap hit', interrupteur: 'switch click', lumiere: 'light switch',
  foule: 'crowd', murmure: 'murmur crowd', murmures: 'murmur crowd', file: 'queue crowd murmur', voix: 'voice', patron: 'voice boss', rue: 'street', ville: 'street city', voiture: 'car vehicle', frein: 'brake', klaxon: 'horn car',
  pluie: 'rain', vent: 'wind', orage: 'thunder', tonnerre: 'thunder', nuit: 'night', jour: 'day', magasin: 'shop store supermarket', supermarche: 'supermarket store shop', restaurant: 'restaurant', hopital: 'hospital',
  cuisine: 'kitchen', chambre: 'bedroom room', salon: 'living room', salle: 'room', classe: 'class school', ecole: 'school class', bar: 'bar restaurant', cafe: 'cafe restaurant', tapis: 'conveyor belt', coupe: 'cut off stop',
  arrete: 'stop', arret: 'stop', silence: 'silence quiet', ambiance: 'ambience atmosphere', musique: 'music', piano: 'piano music', note: 'note ding', carillon: 'chime ding bell', cloche: 'bell ding', ding: 'ding',
  confetti: 'confetti sparkle celebration', celebration: 'celebration sparkle', fete: 'celebration sparkle', applaudissement: 'applause', rire: 'laugh', rit: 'laugh', cri: 'scream shout', crie: 'scream shout', hurle: 'scream shout',
  coup: 'hit punch thud', frappe: 'hit slap thud', choc: 'impact hit', impact: 'impact hit', explosion: 'boom explosion', boom: 'boom', tonne: 'boom', chute: 'fall thud', tombe: 'fall thud', casse: 'shatter break crack',
  verre: 'glass shatter clink', brise: 'shatter', papier: 'paper', feuille: 'paper', rafale: 'burst rapid', rapide: 'fast', long: 'long', petit: 'small soft', doux: 'soft gentle', douce: 'soft gentle', sec: 'dry sharp short',
  coeur: 'heartbeat heart', battement: 'heartbeat', tension: 'tension', suspense: 'tension mystery', mystere: 'mystery', joyeux: 'quirky warm', chaleureux: 'warm', triste: 'sad', drole: 'quirky', tendu: 'tension',
  glisse: 'whoosh slide', whoosh: 'whoosh', vite: 'fast whoosh', appareil: 'camera', photo: 'camera shutter', flash: 'camera flash shutter sparkle', eclair: 'flash sparkle', lampe: 'light bulb', ampoule: 'bulb light',
  neon: 'light hum buzz', neons: 'light hum buzz', ordinateur: 'computer power hum', pc: 'computer power hum', ecran: 'screen power hum', eteint: 'power down off', allume: 'power on', electrique: 'power hum electric',
  glitch: 'glitch', bug: 'glitch', disque: 'vinyl record', vinyle: 'vinyl stop record', rembobine: 'rewind', chat: 'cat', chien: 'dog', oiseau: 'bird', avale: 'gulp swallow', gorgee: 'gulp', halete: 'gasp', stupeur: 'gasp',
  sirene: 'siren', sirenes: 'siren', helicoptere: 'helicopter', train: 'train', avion: 'plane', moteur: 'engine vehicle', camion: 'truck vehicle', vestiaire: 'room', couloir: 'room hall', pop: 'pop', pouf: 'pop', clink: 'clink',
  gifle: 'slap', marteau: 'gavel hit', tampon: 'stamp copy', imprime: 'print paper', coule: 'water', eau: 'water', robinet: 'water', feu: 'fire', porte_: 'door',
};
const STOP = new Set(('le la les un une des de du d l a au aux et ou en dans sur sous avec sans par pour qui que quand il elle se sa son ses ce cet cette est the of in on to for and with from at by its into no or an as be ' +
  'sound effect close mic dry clean single seamless looping loop quiet background instrumental subtle minimal vocals speech scene shot short very').split(' '));
const deaccent = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const stem = (w) => (w.length > 3 && /[sx]$/.test(w) ? w.slice(0, -1) : w);
/** the meaningful words of a text, accents and plurals folded */
export const wordsOf = (text) => deaccent(text).split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w)).map(stem);
/** a text's words plus their English keywords (what a French cue is matched by) */
export function keywordsOf(text) {
  const out = new Set(), eng = new Set();
  for (const w of wordsOf(text)) {
    out.add(w);
    const m = FR_EN[w] || FR_EN[w + 's'] || FR_EN[w + 'x'];
    if (m) for (const e of m.split(' ')) { out.add(stem(e)); eng.add(e); }
  }
  return { all: out, english: [...eng] };
}
const slugOf = (s) => deaccent(s).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'sound';

// ---- the editing effects → a stylised hit ---------------------------------------------------------------------------

export const FX = {
  punch: { fr: 'impact sec et sourd, coup de poing sonore', en: 'impact punch hit whoosh thud', prompt: 'a sharp punchy impact hit with a short whoosh, cinematic' },
  zoom_punch: { fr: 'whoosh rapide de zoom suivi d’un impact', en: 'whoosh fast impact hit', prompt: 'a fast whoosh into a punchy impact, camera zoom hit' },
  shake: { fr: 'grondement sourd, secousse, boom', en: 'boom rumble impact thud', prompt: 'a deep boom with a short low rumble, camera shake' },
  flash: { fr: 'flash d’appareil photo, éclat brillant', en: 'camera flash shutter sparkle', prompt: 'a camera flash pop with a bright sparkle' },
  glitch: { fr: 'glitch numérique, parasite électronique', en: 'glitch digital static', prompt: 'a short digital glitch, electronic stutter' },
  chromatic: { fr: 'glitch numérique, parasite électronique', en: 'glitch digital static', prompt: 'a short digital glitch, electronic stutter' },
  freeze: { fr: 'arrêt de disque vinyle, rayure de disque', en: 'vinyl stop record scratch', prompt: 'a vinyl record stopping abruptly, record scratch' },
  blackout: { fr: 'chute de basse, extinction de courant', en: 'sub drop power down', prompt: 'a low sub drop with a power-down, everything shutting off' },
  vignette_pulse: { fr: 'battement de coeur sourd', en: 'heartbeat heart', prompt: 'a single deep heartbeat thump' },
  vignette: { fr: 'battement de coeur sourd', en: 'heartbeat heart', prompt: 'a single deep heartbeat thump' },
};

// ---- the libraries ---------------------------------------------------------------------------------------------------

const kindOfName = (stemName) => (/^amb_/.test(stemName) ? 'ambience' : /^(bed_|music)/.test(stemName) ? 'bed' : 'oneshot');
const stemOfFile = (file) => path.basename(file).replace(/\.(mp3|wav|ogg|m4a)$/i, '').replace(/-[0-9a-f]{8}$/, '');

/** every sound the libraries hold: { file, path, label, kind, description, source, words } (labels are unique) */
export function loadLibrary() {
  const entries = [], seen = new Set();
  const add = (dir, file, source, extra = {}) => {
    const label0 = stemOfFile(file); let label = label0, n = 2;
    while (seen.has(label)) label = `${label0}~${n++}`;
    seen.add(label);
    const description = extra.description || '';
    entries.push({ file, path: path.join(dir, file), label, kind: extra.kind || kindOfName(label0), description, source, durationS: extra.durationS || null, words: keywordsOf(`${label0.replace(/_/g, ' ')} ${label0.replace(/_/g, ' ')} ${description}`).all, labelWords: new Set(wordsOf(label0.replace(/_/g, ' '))) });
  };
  for (const dir of libraryDirs()) {
    if (!fs.existsSync(dir)) continue;
    const cat = readJson(path.join(dir, 'catalog.json'), null);
    const descOf = (f) => (Array.isArray(cat) ? cat.find((e) => e.file === f) : cat?.[f]) || {};
    for (const f of fs.readdirSync(dir).filter((x) => /\.(mp3|wav)$/i.test(x)).sort()) { const c = descOf(f); add(dir, f, 'library', { description: typeof c === 'string' ? c : c.description }); }
  }
  const gdir = genDir();
  for (const c of readJson(path.join(gdir, 'catalog.json'), [])) if (c?.file && fs.existsSync(path.join(gdir, c.file))) add(gdir, c.file, 'generated', c);
  return entries;
}
const poolOf = (lib, kind) => lib.filter((e) => e.kind === kind);

// ---- son.json --------------------------------------------------------------------------------------------------------

/** son.json against the episode: { errors, warnings } (errors name the valid shots, places, sounds) */
export function checkSon(son, { shots, places, lib }) {
  const errors = [], warnings = [];
  if (!son) return { errors, warnings };
  if (typeof son !== 'object') return { errors: ['son.json must be an object { cues, ambience, music }'], warnings };
  const fileOk = (v) => lib.some((e) => e.file === v || e.label === v || e.label === stemOfFile(v));
  const names = () => lib.map((e) => e.file).slice(0, 80).join(', ');
  const common = (where, v) => {
    if (!v || typeof v !== 'object') { errors.push(`${where}: an object { file?, prompt?, gainDb?, offsetS?, off? }`); return; }
    if (v.file !== undefined && !fileOk(v.file)) errors.push(`${where}.file: no such sound "${v.file}" (library: ${names()})`);
    if (v.prompt !== undefined && (typeof v.prompt !== 'string' || v.prompt.trim().length < 5)) errors.push(`${where}.prompt: an English description of the sound to generate`);
    if (v.gainDb !== undefined && !(Number(v.gainDb) >= -60 && Number(v.gainDb) <= 20)) errors.push(`${where}.gainDb: -60…20`);
    if (v.offsetS !== undefined && !(Math.abs(Number(v.offsetS)) <= 30)) errors.push(`${where}.offsetS: seconds, -30…30`);
  };
  const byShot = Object.fromEntries(shots.map((s) => [s.id, s]));
  for (const [key, v] of Object.entries(son.cues || {})) {
    const m = /^(.+):(fx)?(\d+)$/.exec(key), shot = m && byShot[m[1]];
    if (!shot) { errors.push(`cues.${key}: no such cue — "<shotId>:<index>" for a script sfx, "<shotId>:fx<index>" for an editing effect (shots: ${shots.map((s) => s.id).join(', ')})`); continue; }
    const list = m[2] ? shot.fx : shot.sfx;
    if (!(Number(m[3]) < (list || []).length)) { errors.push(`cues.${key}: ${shot.id} has ${(list || []).length} ${m[2] ? 'fx' : 'sfx'} (indexes 0…${Math.max(0, (list || []).length - 1)})`); continue; }
    common(`cues.${key}`, v);
  }
  for (const [place, v] of Object.entries(son.ambience || {})) {
    if (!places.includes(place)) { errors.push(`ambience.${place}: no such place (places: ${places.join(', ')})`); continue; }
    common(`ambience.${place}`, v);
  }
  if (son.music !== undefined) common('music', son.music);
  for (const k of Object.keys(son)) if (!['cues', 'ambience', 'music'].includes(k)) warnings.push(`son.json: unknown key "${k}" ignored`);
  return { errors, warnings };
}

// ---- cues ------------------------------------------------------------------------------------------------------------

/** every sound the script asks for, timed: script sfx at their word, one hit per editing effect, ambience runs, the bed */
export function buildCues({ shots, words, tournage, total }) {
  const cues = [], warnings = [];
  const wordAt = new Map((words || []).map((w) => [w.i, w]));
  const placeOf = Object.fromEntries((tournage?.places || []).map((p) => [p.id, p]));
  for (const s of shots) {
    (s.sfx || []).forEach((x, i) => {
      const w = wordAt.get(x.atWord);
      if (!w) warnings.push(`${s.id}:${i}: word ${x.atWord} not in source.json — placed at the shot start`);
      const at = Math.min(Math.max(w ? w.start : s.start, s.start), Math.max(s.start, s.end - 0.05));
      cues.push({ id: `${s.id}:${i}`, shot: s.id, place: s.place, at: r3(at), kind: 'sfx', what: x.what, line: s.line });
    });
    (s.fx || []).forEach((x, i) => {
      const f = FX[x.kind];
      if (!f) { warnings.push(`${s.id}:fx${i}: no sound for the effect "${x.kind}"`); return; }
      cues.push({ id: `${s.id}:fx${i}`, shot: s.id, place: s.place, at: r3(s.start), kind: 'fx', fx: x.kind, what: f.fr, line: s.line });
    });
  }
  const ambience = [];
  for (const s of shots) {
    const last = ambience[ambience.length - 1];
    if (last && last.place === s.place) last.to = s.end; else ambience.push({ place: s.place, from: s.start, to: s.end });
  }
  for (const a of ambience) {
    const p = placeOf[a.place] || {};
    a.what = `Ambiance sonore continue du lieu « ${p.name || a.place} » (${p.interior === false ? 'extérieur' : 'intérieur'}, ${p.time === 'night' ? 'nuit' : p.time === 'day' ? 'jour' : p.time || ''}) : ${p.mood || ''}`.replace(/\s+/g, ' ').trim();
    a.to = Math.min(a.to, total);
  }
  const music = { what: `Fond musical discret sous tout le film : ${tournage?.logline || ''}`.trim(), from: 0, to: total };
  return { cues, ambience, music, warnings };
}

// ---- choosing a sound ------------------------------------------------------------------------------------------------

const describe = (e) => `${e.label.replace(/[_~]/g, ' ')}${e.description ? ` — ${e.description}` : ''}`.slice(0, 220);

/** keyword score of a sound for a cue: a name word is worth 2, a description word 1 */
export function keywordScore(entry, kw) {
  let s = 0, d = 0;
  for (const w of entry.labelWords) if (kw.has(w)) s += 2;
  for (const w of entry.words) if (kw.has(w) && !entry.labelWords.has(w)) d++;
  return s + Math.min(d, 2);
}

async function askJev(cue, pool, state) {
  const criteria = {}, byLabel = new Map();
  for (const e of pool) { criteria[e.label] = describe(e); byLabel.set(e.label, e); }
  criteria[NONE] = 'aucun de ces sons ne convient vraiment à ce besoin';
  const ctx = { besoin: cue.what, lieu: state.placeName(cue.place), plan: cue.line || undefined, film: state.logline || undefined };
  const a = await jev(ctx, { pick: { type: 'choice', instructions: `Tu es le bruiteur d’un court film d’animation. Choisis, dans la bibliothèque, le son qui convient le mieux à ce besoin : « ${cue.what} ». Réponds ${NONE} si aucun ne convient vraiment.`, criteria } });
  const p = a?.pick;
  if (process.env.FILM_SOUND_DEBUG) console.error(`jev ${cue.id || cue.place || 'music'}: ${JSON.stringify(p && { choice: p.choice, confidence: p.confidence, top: Object.entries(p.probabilities || {}).sort((x, y) => y[1] - x[1]).slice(0, 4) })}`);
  if (!p || !p.choice) return null;
  let probs = p.probabilities || {};
  if (Array.isArray(probs)) probs = Object.fromEntries(probs.map((x) => [x.choice || x.label || x.option, x.probability ?? x.p ?? 0]));
  if (!Object.keys(probs).length) probs = { [p.choice]: p.confidence ?? 1 };
  const ranked = Object.entries(probs).map(([label, pr]) => ({ label, p: Number(pr) || 0, e: byLabel.get(label) })).filter((x) => x.e || x.label === NONE).sort((x, y) => y.p - x.p);
  return { choice: p.choice, confidence: Number(p.confidence ?? probs[p.choice] ?? 0), ranked, ctx };
}

async function noulFit(ctx, e, what) {
  const a = await jev(ctx, { fit: { type: 'noul', instructions: `Le son nommé « ${e.label.replace(/[_~]/g, ' ')} »${e.description ? ` (${e.description})` : ''} est un bon choix pour : ${what}` } });
  const v = a?.fit?.noul;
  return typeof v === 'number' ? v : null;
}

// ---- generation (ElevenLabs) -----------------------------------------------------------------------------------------

export const elevenUrl = () => (process.env.ELEVENLABS_URL || 'https://api.elevenlabs.io').replace(/\/$/, '') + '/v1/sound-generation';

/** the English prompt, the label and the length of a sound to make for a cue */
export function promptFor(cue, state) {
  const kw = keywordsOf(cue.what);
  const en = kw.english.filter((w) => !/^(ambience|atmosphere)$/.test(w)).slice(0, 8).join(', ');
  if (cue.kind === 'ambience') {
    const p = state.place(cue.place) || {};
    const seg = Math.max(0, (cue.to || 0) - (cue.from || 0));
    return { prompt: `Seamless looping ambience of ${en ? `${en}, ` : ''}${p.interior === false ? 'outdoors' : 'indoors'}, ${p.time === 'night' ? 'at night' : 'in daytime'}, ${cue.what.split(':').pop().trim()}. Room tone, no music, no speech.`, label: `amb_${slugOf(cue.place)}`, durationS: Math.min(20, Math.max(10, Math.ceil(seg))) };
  }
  if (cue.kind === 'bed') return { prompt: `Quiet instrumental background music bed, ${cue.what.split(':').slice(1).join(':').trim() || 'subtle and minimal'}. Subtle, minimal, loopable, no vocals.`, label: 'bed_music', durationS: 20 };
  if (cue.kind === 'fx') return { prompt: `${FX[cue.fx]?.prompt || cue.what}, close mic, dry, no music.`, label: slugOf(`fx_${cue.fx}`), durationS: 1.5 };
  const label = slugOf(kw.english.slice(0, 3).join('_') || cue.what.split(' ').slice(0, 3).join('_'));
  return { prompt: `Sound effect: ${cue.what}${en ? ` (${en})` : ''}. Close mic, dry, clean, no music.`, label, durationS: /long|ronron|rafale|musique|tapis/.test(deaccent(cue.what)) ? 3 : 2 };
}

/** make a sound with ElevenLabs (or find it again by its prompt): { entry, cached } or { error } */
async function generate(state, cue, { prompt, label, durationS, seed = '' }) {
  const gdir = genDir(), catFile = path.join(gdir, 'catalog.json');
  durationS = Math.min(22, Math.max(0.5, durationS));
  const key = hashOf(prompt, cue.kind === 'sfx' || cue.kind === 'fx' ? 'oneshot' : cue.kind, durationS, seed), h8 = key.slice(0, 8);
  const cat = readJson(catFile, []);
  const known = cat.find((c) => c.promptHash === key && fs.existsSync(path.join(gdir, c.file)));
  if (known) { const e = state.lib.find((x) => x.file === known.file) || state.addEntry(known); return { entry: e, cached: true }; }
  if (!process.env.ELEVENLABS_API_KEY) return { error: 'no ELEVENLABS_API_KEY' };
  if (state.generations.length >= maxGen()) return { error: `generation cap reached (FILM_SFX_MAX_GEN=${maxGen()})` };
  let bytes;
  try {
    const res = await fetch(elevenUrl(), { method: 'POST', headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY, 'Content-Type': 'application/json', Accept: 'audio/mpeg' }, body: JSON.stringify({ text: prompt, duration_seconds: durationS, prompt_influence: 0.4 }), signal: AbortSignal.timeout(120_000) });
    if (!res.ok) return { error: `ElevenLabs HTTP ${res.status}: ${(await res.text()).slice(0, 160)}` };
    bytes = Buffer.from(await res.arrayBuffer());
  } catch (e) { return { error: `ElevenLabs: ${e.message}` }; }
  const kind = cue.kind === 'ambience' ? 'ambience' : cue.kind === 'bed' ? 'bed' : 'oneshot';
  const file = `${slugOf(label)}-${h8}.mp3`, full = path.join(gdir, file);
  fs.mkdirSync(gdir, { recursive: true });
  fs.writeFileSync(full, bytes);
  const real = await probeDuration(full);
  if (!real) { fs.rmSync(full, { force: true }); return { error: 'ElevenLabs returned audio ffprobe cannot read' }; }
  const c = { file, label: stemOfFile(file), description: `${cue.what} | ${prompt}`, kind, source: 'elevenlabs', durationS: r3(real), createdAt: new Date().toISOString(), promptHash: key };
  fs.writeFileSync(catFile, JSON.stringify([...cat, c], null, 2) + '\n');
  state.generations.push({ file, kind, prompt, requestedS: durationS, durationS: c.durationS, chars: prompt.length, cue: cue.id || cue.place || 'music' });
  return { entry: state.addEntry(c), cached: false };
}

/** decide one cue: { entry, source, by, confidence } — or entry null when the cue stays silent */
async function decide(state, cue, ov = {}, { variety = false } = {}) {
  const pool = poolOf(state.lib, cue.kind === 'sfx' || cue.kind === 'fx' ? 'oneshot' : cue.kind);
  const warn = (m) => state.warnings.push(`${cue.id || cue.place || 'music'}: ${m}`);
  const fromGen = (g, by, conf = null) => ({ entry: g.entry, by, confidence: conf, generated: !g.cached });
  if (ov.file) {
    const e = state.lib.find((x) => x.file === ov.file || x.label === ov.file || x.label === stemOfFile(ov.file));
    if (e) return { entry: e, by: 'agent', confidence: 1 };
  }
  if (ov.prompt) {
    const g = await generate(state, cue, { ...promptFor(cue, state), prompt: ov.prompt });
    if (g.entry) return fromGen(g, 'agent');
    warn(`prompt override not generated (${g.error}) — automatic choice instead`);
  }
  const kw = keywordsOf(cue.fx ? `${cue.what} ${FX[cue.fx]?.en || ''}` : cue.what).all;
  if (cue.kind === 'ambience' || cue.kind === 'bed') for (const w of keywordsOf(cue.extra || '').all) kw.add(w);
  const usage = (e) => (state.usage[e.file] || []).filter((s) => s !== state.slug).length;
  const tryGenerate = async (seed = '') => { const g = await generate(state, cue, { ...promptFor(cue, state), seed }); if (!g.entry) warn(`not generated: ${g.error}`); return g; };
  const scored = pool.map((e) => ({ e, s: keywordScore(e, kw) })).sort((a, b) => b.s - a.s || usage(a.e) - usage(b.e));

  const jv = pool.length ? await askJev(cue, scored.slice(0, 80).map((x) => x.e), state) : null;
  if (jv) {
    const best = jv.ranked.find((x) => x.e);
    let top = null, fit = null, fitOf = null;
    const fitFor = async (x) => { if (fitOf !== x.e) { fit = await noulFit(jv.ctx, x.e, cue.what); fitOf = x.e; } return fit; };
    if (jv.choice !== NONE && jv.confidence >= JEV_MIN && jv.ranked[0]?.e) top = jv.ranked[0];
    else if (best && best.p >= RESCUE_P && (await fitFor(best)) >= RESCUE_FIT) top = best;     // "none" is only a vote: a sound Jev rates well is kept
    if (top) {
      if (usage(top.e) >= VARIETY_USES) {
        const alt = jv.ranked.filter((x) => x.e && x.p >= top.p - VARIETY_GAP && usage(x.e) < usage(top.e)).sort((a, b) => usage(a.e) - usage(b.e) || b.p - a.p)[0];
        if (alt) top = alt;
        else if (variety && state.budgetLeft()) {            // a fresh variant rather than the same sound once again
          const g = await tryGenerate(state.slug);
          if (g.entry) return fromGen(g, 'jev', null);
        }
      }
      const f = await fitFor(top);
      if (f === null || f >= NOUL_MIN) return { entry: top.e, by: 'jev', confidence: r3(top.p) };
    }
    const g = await tryGenerate();
    if (g.entry) return fromGen(g, 'jev');
    if (best && best.p >= 0.15) { warn(`weak match "${best.label}" (${Math.round(best.p * 100)} %) kept — ${g.error}`); return { entry: best.e, by: 'jev', confidence: r3(best.p), weak: true }; }
  } else {
    const top = scored[0], tie = top && top.s >= 2 ? scored.filter((x) => x.s === top.s).sort((a, b) => usage(a.e) - usage(b.e) || (hashOf(cue.id || cue.place || 'm', a.e.file) < hashOf(cue.id || cue.place || 'm', b.e.file) ? -1 : 1))[0] : null;
    if (tie) return { entry: tie.e, by: 'keywords', confidence: Math.min(1, r3(tie.s / 4)) };
    const g = await tryGenerate();
    if (g.entry) return fromGen(g, 'keywords');
    if (top && top.s > 0) { warn(`weak keyword match "${top.e.label}" kept — ${g.error}`); return { entry: top.e, by: 'keywords', confidence: r3(top.s / 4), weak: true }; }
  }
  warn(`left without a sound (nothing in the library fits "${cue.what.slice(0, 60)}")`);
  return { entry: null, by: jv ? 'jev' : 'keywords', confidence: 0 };
}

// ---- the mix ---------------------------------------------------------------------------------------------------------

const STEREO = 'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo';
const dbs = (x) => `${r3(x)}dB`;

/** the ffmpeg arguments of the pre-master: voice + one-shots + ducked ambiences/bed */
export function mixArgs({ voice, total, oneshots, beds, out }) {
  const args = ['-y', '-v', 'error', '-i', voice], f = [];
  let n = 1;
  f.push(`[0:a]${STEREO},apad=whole_dur=${r3(total)},atrim=0:${r3(total)},asplit=2[vo][vk]`);
  const sfx = [], bed = [];
  for (const c of oneshots) {
    args.push('-i', c.path);
    f.push(`[${n}:a]${STEREO},atrim=0:8,afade=t=out:st=7.8:d=0.2,volume=${dbs(c.gainDb)},adelay=${Math.max(0, Math.round(c.at * 1000))}:all=1[s${n}]`);
    sfx.push(`[s${n}]`); n++;
  }
  for (const b of beds) {
    const len = Math.max(0.5, b.to - b.from), fade = Math.min(b.fade ?? 0.3, len / 2);
    args.push('-stream_loop', '-1', '-i', b.path);
    f.push(`[${n}:a]${STEREO},atrim=0:${r3(len)},asetpts=PTS-STARTPTS,afade=t=in:d=${fade},afade=t=out:st=${r3(len - fade)}:d=${fade},volume=${dbs(b.gainDb)},adelay=${Math.round(b.from * 1000)}:all=1[b${n}]`);
    bed.push(`[b${n}]`); n++;
  }
  const parts = ['[vo]'];
  if (sfx.length) { f.push(`${sfx.join('')}amix=inputs=${sfx.length}:normalize=0:duration=longest[sfx]`); parts.push('[sfx]'); }
  if (bed.length) {
    f.push(`${bed.join('')}amix=inputs=${bed.length}:normalize=0:duration=longest[bed]`);
    f.push('[bed][vk]sidechaincompress=threshold=0.03:ratio=6:attack=20:release=500[duck]');   // under the voice
    parts.push('[duck]');
  } else f.push('[vk]anullsink');
  f.push(`${parts.join('')}amix=inputs=${parts.length}:normalize=0:duration=longest,atrim=0:${r3(total)}[pre]`);
  args.push('-filter_complex', f.join(';'), '-map', '[pre]', '-c:a', 'pcm_f32le', '-ar', '48000', '-ac', '2', out);
  return args;
}

/** master to -14 LUFS: loudnorm measured on a first pass, applied linearly on the second */
async function master(pre, wav) {
  const T = 'I=-14:TP=-1.5:LRA=11';
  const m = await run('ffmpeg', ['-v', 'info', '-nostats', '-i', pre, '-af', `loudnorm=${T}:print_format=json`, '-f', 'null', '-']);
  let meas = null;
  try { meas = JSON.parse(m.stderr.slice(m.stderr.lastIndexOf('{'), m.stderr.lastIndexOf('}') + 1)); } catch { /* silent or too short: dynamic mode */ }
  const ok = meas && Number.isFinite(Number(meas.input_i)) && Number(meas.input_i) > -70;
  const af = ok ? `loudnorm=${T}:measured_I=${meas.input_i}:measured_TP=${meas.input_tp}:measured_LRA=${meas.input_lra}:measured_thresh=${meas.input_thresh}:offset=${meas.target_offset}:linear=true` : `loudnorm=${T}`;
  await run('ffmpeg', ['-y', '-v', 'error', '-i', pre, '-af', `${af},aresample=48000`, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', wav]);
}

/** integrated loudness (LUFS) of a file, ebur128 */
export async function measureLufs(file) {
  const { stderr } = await run('ffmpeg', ['-nostats', '-i', file, '-af', 'ebur128', '-f', 'null', '-']);
  const m = [...stderr.matchAll(/^\s*I:\s*(-?[\d.]+|-inf)\s*LUFS/gm)].pop();
  return m ? Number(m[1]) : null;
}

// ---- the stage -------------------------------------------------------------------------------------------------------

export async function buildSound(slug, { log = () => {}, force = false } = {}) {
  const dir = episodeDir(slug), errors = [], warnings = [], notes = [];
  const shotsJ = readJson(path.join(dir, 'shots.json')), source = readJson(path.join(dir, 'source.json')), tournage = readJson(path.join(dir, 'tournage.json'), {});
  const voice = path.join(dir, 'voice.mp3');
  if (!shotsJ?.shots?.length) errors.push('no shots.json — film_script first');
  if (!source?.words) errors.push('no source.json — film_source first');
  if (!fs.existsSync(voice)) errors.push('no voice.mp3 — film_source first');
  if (errors.length) return { ok: false, errors, warnings, notes };
  const shots = shotsJ.shots;
  const voiceDur = (await probeDuration(voice)) || source.voice?.duration || 0;
  const total = r3(Math.max(voiceDur, ...shots.map((s) => s.end || 0)));

  const lib = loadLibrary();
  if (!lib.length) warnings.push(`no sounds in the libraries (${libraryDirs().join(', ')}) — everything must be generated`);
  const sonFile = path.join(dir, 'son.json'), son = readJson(sonFile, null);
  const placeIds = [...new Set(shots.map((s) => s.place))];
  const chk = checkSon(son, { shots, places: placeIds, lib });
  warnings.push(...chk.warnings);
  if (chk.errors.length) return { ok: false, errors: chk.errors.map((e) => `son.json ${e}`), warnings, notes };

  const usage = readJson(usageFile(), {});
  const previous = force ? null : readJson(path.join(dir, 'sound.json'), null);
  const placeJ = (id) => (tournage?.places || []).find((p) => p.id === id);
  const state = { slug, lib, usage, warnings, generations: [], logline: tournage?.logline, place: placeJ, placeName: (id) => placeJ(id)?.name || id,
    budgetLeft: () => !!process.env.ELEVENLABS_API_KEY && state.generations.length < maxGen(),
    addEntry: (c) => { const e = { file: c.file, path: path.join(genDir(), c.file), label: stemOfFile(c.file), kind: c.kind, description: c.description || '', source: 'generated', durationS: c.durationS, words: keywordsOf(`${stemOfFile(c.file).replace(/_/g, ' ')} ${c.description || ''}`).all, labelWords: new Set(wordsOf(stemOfFile(c.file).replace(/_/g, ' '))) }; lib.push(e); return e; } };

  const planned = buildCues({ shots, words: source.words, tournage, total });
  warnings.push(...planned.warnings);
  // choices made on an earlier run stay (same need, file still there) unless --force: a second run does not re-ask or re-roll
  const prevBy = new Map((previous?.cues || []).map((c) => [c.id, c]));
  const keyOf = (c) => hashOf(c.kind, c.what, c.place || '', c.fx || '');
  const settle = async (cue, ov, opts) => {
    const prev = prevBy.get(cue.id);
    if (prev && prev.key === keyOf(cue) && !ov.file && !ov.prompt && prev.file) { const e = lib.find((x) => x.file === prev.file); if (e) return { entry: e, by: prev.chosenBy, confidence: prev.confidence }; }
    return decide(state, cue, ov, opts);
  };
  const ovCue = (id) => son?.cues?.[id] || {};

  // priority (the generation budget goes first to what is heard longest): ambiences and the bed, script sfx, editing hits (they spend the generation budget last)
  const results = new Map();
  const ambs = [], amBy = new Map();
  for (const a of planned.ambience) {
    const ov = son?.ambience?.[a.place] || {};
    if (ov.off) continue;
    if (!amBy.has(a.place)) {
      const cue = { id: `amb:${a.place}`, place: a.place, kind: 'ambience', what: a.what, from: a.from, to: a.to };
      const prev = (previous?.ambience || []).find((x) => x.place === a.place && x.key === keyOf(cue));
      const pe = prev && !ov.file && !ov.prompt && lib.find((x) => x.file === prev.file);
      amBy.set(a.place, pe ? { entry: pe, by: prev.chosenBy, confidence: prev.confidence } : await decide(state, cue, ov));
    }
    ambs.push({ ...a, key: keyOf({ kind: 'ambience', what: a.what, place: a.place }), ov, ...amBy.get(a.place) });
  }
  let music = null;
  if (!son?.music?.off) {
    const cue = { id: 'music', kind: 'bed', what: planned.music.what, extra: `${tournage?.logline || ''}`, place: '' };
    const prev = previous?.music;
    const pe = prev && prev.key === keyOf(cue) && !son?.music?.file && !son?.music?.prompt && lib.find((x) => x.file === prev.file);
    const d = pe ? { entry: pe, by: prev.chosenBy, confidence: prev.confidence } : await decide(state, cue, son?.music || {});
    music = { ...planned.music, key: keyOf(cue), ...d };
  }
  for (const c of planned.cues.filter((x) => x.kind === 'sfx')) if (!ovCue(c.id).off) results.set(c.id, await settle(c, ovCue(c.id), { variety: true }));

  const fxByKind = new Map();
  for (const c of planned.cues.filter((x) => x.kind === 'fx')) {
    const ov = ovCue(c.id);
    if (ov.off) continue;
    if (ov.file || ov.prompt) { results.set(c.id, await decide(state, c, ov)); continue; }
    if (!fxByKind.has(c.fx)) fxByKind.set(c.fx, await settle(c, ov));
    results.set(c.id, fxByKind.get(c.fx));
  }

  // assemble
  const cues = [];
  for (const c of planned.cues) {
    const r = results.get(c.id), ov = ovCue(c.id);
    if (!r) continue;
    const gainDb = (c.kind === 'fx' ? GAIN.fx : GAIN.sfx) + (Number(ov.gainDb) || 0);
    cues.push({ id: c.id, shot: c.shot, at: r3(Math.max(0, c.at + (Number(ov.offsetS) || 0))), kind: c.kind, ...(c.fx ? { fx: c.fx } : {}), what: c.what, file: r.entry?.file || null, source: r.entry ? (r.entry.source === 'generated' ? 'generated' : 'library') : null, chosenBy: r.by, confidence: r.confidence, gainDb, key: keyOf(c), _path: r.entry?.path });
  }
  const segments = ambs.filter((a) => a.entry).map((a) => ({ place: a.place, from: r3(a.from), to: r3(a.to), what: a.what, file: a.entry.file, source: a.entry.source === 'generated' ? 'generated' : 'library', chosenBy: a.by, confidence: a.confidence, gainDb: GAIN.ambience + (Number(a.ov.gainDb) || 0), key: a.key, _path: a.entry.path }));
  const bed = music?.entry ? { from: 0, to: total, what: music.what, file: music.entry.file, source: music.entry.source === 'generated' ? 'generated' : 'library', chosenBy: music.by, confidence: music.confidence, gainDb: GAIN.bed + (Number(son?.music?.gainDb) || 0), key: music.key, _path: music.entry.path } : null;
  for (const a of ambs.filter((x) => !x.entry)) warnings.push(`ambience ${a.place}: no sound`);

  // the mix, unless nothing changed since the last one
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  const wav = path.join(dir, 'out', 'mix.wav'), mp3 = path.join(dir, 'out', 'mix.mp3');
  const fileHash = new Map();
  const hf = (p) => { if (!fileHash.has(p)) fileHash.set(p, hashOf(p)); return fileHash.get(p); };
  const mixKey = hashOf(hf(voice), total, cues.filter((c) => c.file).map((c) => [c.at, c.gainDb, hf(c._path)]), segments.map((s) => [s.from, s.to, s.gainDb, hf(s._path)]), bed && [bed.gainDb, hf(bed._path)]);
  let lufs = null, remixed = true;
  if (!force && previous?.mixKey === mixKey && fs.existsSync(wav) && fs.existsSync(mp3)) { lufs = previous.lufs; remixed = false; log('mix unchanged — kept'); }
  else {
    const pre = path.join(dir, 'out', 'mix.pre.wav');
    log(`mixing ${cues.filter((c) => c.file).length} cue(s), ${segments.length} ambience(s)${bed ? ', a music bed' : ''}…`);
    try {
      await run('ffmpeg', mixArgs({ voice, total, oneshots: cues.filter((c) => c.file).map((c) => ({ path: c._path, at: c.at, gainDb: c.gainDb })), beds: [...segments.map((s) => ({ path: s._path, from: s.from, to: s.to, gainDb: s.gainDb })), ...(bed ? [{ path: bed._path, from: 0, to: total, gainDb: bed.gainDb, fade: 1.5 }] : [])], out: pre }));
      await master(pre, wav);
      await run('ffmpeg', ['-y', '-v', 'error', '-i', wav, '-c:a', 'libmp3lame', '-b:a', '192k', mp3]);
      lufs = await measureLufs(wav);
    } catch (e) { return { ok: false, errors: [`ffmpeg: ${String(e.stderr || e.message).slice(-400)}`], warnings, notes }; }
    finally { fs.rmSync(pre, { force: true }); }
  }
  const mixedDur = await probeDuration(wav);

  const strip = ({ _path, ...rest }) => rest;
  const sound = {
    schema: 'whatif.sound.v1', slug, mixKey, total, voiceDuration: r3(voiceDur), durationS: mixedDur && r3(mixedDur), lufs,
    cues: cues.map(strip), ambience: segments.map(strip), music: bed && strip(bed),
    jev: { on: jevOn(), inputTokens: jevSpent() }, generations: state.generations, warnings,
    files: { wav: 'out/mix.wav', mp3: 'out/mix.mp3' },
  };
  // keep the earlier generations in the ledger of this episode when the mix was cached
  if (!remixed && previous?.generations?.length && !state.generations.length) sound.generations = previous.generations;
  writeJson(path.join(dir, 'sound.json'), sound);

  const used = new Set([...cues.map((c) => c.file), ...segments.map((s) => s.file), bed?.file].filter(Boolean));
  for (const f of Object.keys(usage)) usage[f] = usage[f].filter((s) => s !== slug);
  for (const f of used) usage[f] = [...new Set([...(usage[f] || []), slug])];
  for (const f of Object.keys(usage)) if (!usage[f].length) delete usage[f];
  writeJson(usageFile(), usage);

  if (state.generations.length) notes.push(`${state.generations.length} sound(s) generated with ElevenLabs (${r3(state.generations.reduce((t, g) => t + g.requestedS, 0))} s requested)`);
  markStage(slug, 'sound', { files: ['sound.json', 'out/mix.wav', 'out/mix.mp3'], inputs: hashOf(mixKey, son), notes: [...warnings, ...notes] });
  return { ok: true, errors: [], warnings, notes, sound, remixed };
}

export function report(r) {
  if (!r.ok) return [`NO SOUND — ${r.errors.length} error(s):`, ...r.errors.map((e) => `- ${e}`), ...(r.warnings?.length ? ['', 'warnings:', ...r.warnings.map((w) => `- ${w}`)] : [])].join('\n');
  const s = r.sound, tag = (x) => `${x.file ? x.file.replace(/-[0-9a-f]{8}\.\w+$/, '') : '— nothing —'} [${x.source || 'none'}, ${x.chosenBy}${x.confidence ? ` ${Math.round(x.confidence * 100)} %` : ''}]`;
  const lines = [`OK — mix ${s.durationS} s (voice ${s.voiceDuration} s), ${s.lufs} LUFS, ${s.cues.length} cue(s), ${s.ambience.length} ambience segment(s)${s.music ? ', music bed' : ''}${r.remixed ? '' : ' (unchanged, not remixed)'}`];
  const byShot = new Map();
  for (const c of s.cues) byShot.set(c.shot, [...(byShot.get(c.shot) || []), c]);
  lines.push('', 'cues (son.json: cues."<shot>:<n>" for a sfx, "<shot>:fx<n>" for an effect):');
  for (const [shot, list] of byShot) for (const c of list) lines.push(`  ${c.id.padEnd(7)} ${String(c.at).padStart(6)} s  ${c.kind === 'fx' ? `fx ${c.fx}` : `"${c.what.slice(0, 50)}"`} → ${tag(c)}`);
  lines.push('', 'ambiences (son.json: ambience.<place>):');
  for (const a of s.ambience) lines.push(`  ${a.place.padEnd(10)} ${a.from}–${a.to} s → ${tag(a)}`);
  if (s.music) lines.push('', `music bed (son.json: music) → ${tag(s.music)}`);
  if (s.generations.length) { lines.push('', 'generated with ElevenLabs:'); for (const g of s.generations) lines.push(`  ${g.file} (${g.kind}, ${g.requestedS} s) "${g.prompt.slice(0, 90)}"`); }
  lines.push('', `Jev: ${s.jev.on ? `${s.jev.inputTokens} input tokens` : 'off (keyword matching)'}`, ...(r.notes || []).map((n) => `note: ${n}`));
  if (r.warnings?.length) lines.push('', 'warnings:', ...r.warnings.map((w) => `- ${w}`));
  lines.push('', 'listen: out/mix.mp3 — every cue lands on its word, the voice stays clear over ambience and music; then edit son.json.');
  return lines.join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const [slug, ...flags] = process.argv.slice(2);
  if (!slug) { console.error('usage: node film/sound.mjs <slug> [--force]'); process.exit(2); }
  buildSound(slug, { log: (m) => console.error(m), force: flags.includes('--force') }).then((r) => { console.log(report(r)); process.exit(r.ok ? 0 : 1); }).catch((e) => { console.error(e.stack || e.message); process.exit(1); });
}
