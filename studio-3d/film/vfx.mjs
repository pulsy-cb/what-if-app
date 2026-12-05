// Stage 8 — the effects. The script lists per shot the `vfx` that live in the picture (smoke, steam, sparks…), the `fx` that
// hit the frame (punch, flash, shake…) and, for an insert, what the screen shows (`insert.show`). This stage settles each one
// in the dressed place — a particle's anchor (a character's mouth or hand, a piece), an effect's frames, a screen's piece,
// layout and words — and the player (dressing/play.html) draws them as pure functions of the frame:
//   particles  Points that follow their anchor        post  a 2D pass over the picture (shake, flash, glitch…)
//   screens    a drawn interface on the piece's face (or in the held phone, or over the frame when there is nothing to draw on)
//
//   node film/vfx.mjs <slug>                          → vfx.json, out/vfx-shots.png
//   node film/vfx.mjs <slug> --frames S10+1,S18+3     → out/vfx-frames/*.jpg: those frames (shot + frames after its start) only
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { episodeDir, readJson, writeJson, markStage, hashOf } from './episode.mjs';
import { makeStills, servePlayer, withBrowser } from './stills.mjs';
import { assemble } from './assemble.mjs';
import { jev, screenShot, jevOn, jevSpent } from './jev.mjs';

export const PARTICLE_KINDS = ['smoke', 'exhale', 'steam', 'fire', 'sparks', 'dust', 'rain', 'snow', 'trail'];
export const FX_KINDS = ['punch', 'shake', 'flash', 'glitch', 'vignette_pulse', 'freeze', 'blackout', 'zoom_punch', 'chromatic'];
export const LAYOUTS = ['call', 'chat', 'social_video', 'payment', 'message', 'notification', 'stream', 'text'];
const deaccent = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const sq = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

// ---------------------------------------------------------------- the effects' frames (pure, tested)

/** the kind of an effect as the script may write it (« vignette-pulse », « Zoom punch ») → one of FX_KINDS / PARTICLE_KINDS, or null */
export function kindOf(k, list) { const x = deaccent(k).trim().replace(/[\s-]+/g, '_'); return list.includes(x) ? x : null; }

/** where a post effect plays, in the place's frames, from its shot's [from, to] (24 fps) */
export function fxSpan(kind, shot, fps = 24) {
  const k = fps / 24, { from, to } = shot, len = (n) => Math.min(to, from + Math.max(2, Math.round(n * k)) - 1);
  switch (kind) {
    case 'punch': return { from, to: len(8) };
    case 'zoom_punch': return { from, to: len(10) };
    case 'flash': return { from, to: len(8) };
    case 'shake': return { from, to: len(12) };
    case 'glitch': return { from, to: len(6) };
    case 'chromatic': return { from, to: len(8) };
    case 'vignette_pulse': return { from, to, pulses: 3 };
    case 'blackout': return { from: Math.max(from, to - Math.round(10 * k) + 1), to };
    case 'freeze': { const mid = Math.round((from + to) / 2); return { from: mid, to }; }   // the middle frame held for the rest of the shot
    default: return { from, to };
  }
}

// ---------------------------------------------------------------- where a particle comes from

const BONES = [[/bouche|souffl|expire|cigarette|vape|levres|haleine|respir|fum[eé]e? de sa/, 'mouth'], [/tete|cheveux|oreille|front|nuque|crane|chapeau|casquette/, 'head'], [/main|doigt|poing|paume|paumes|poignet/, 'hand'], [/pied|botte|talon|chaussure|sol sous/, 'foot'], [/torse|poitrine|ventre|dos|epaule/, 'chest']];
const COOKWARE = /tasse|mug|cafe|the\b|tisane|casserole|poele|marmite|bouilloire|theiere|soupe|bol\b|cup|pan\b|pot\b|plat\b|cuisini|fourneau|gazini|cheminee|bougie|torche|feu\b|brasier|barbecue|grill|poubelle|fumeur|cigarette|moteur|capot|pot d.echappement|tuyau|usine|chaudron/;
const KIND_HINT = { steam: /tasse|mug|cafe|the\b|tisane|casserole|poele|marmite|bouilloire|theiere|soupe|bol\b|cup|pan\b|pot\b|plat\b|chaudron/, fire: /feu|flamme|cheminee|brasier|bougie|torche|barbecue|poubelle|bucher|fourneau|gazini/, smoke: /cigarette|cheminee|usine|feu|brasier|moteur|capot|barbecue|fumeur|tuyau|echappement|poele|fourneau/, sparks: /fil|cable|prise|disjoncteur|soudure|meule|metal|rail|prise|ordinateur|ecran|tour/, dust: /sol|tapis|sac|carton|livre|meuble/ };

/** a piece of the place that the words name, by whole-name containment either way (accents of the piece names became dashes: « téléphone » ↔ t_l_phone) */
export function pieceNamed(text, pieces) {
  const t = deaccent(text), ascii = String(text).toLowerCase().replace(/[^a-z0-9]/g, ''), words = t.split(/[^a-z0-9]+/).filter((w) => w.length > 3);
  return pieces.find((g) => sq(g) === sq(t) || sq(g) === ascii)
    || pieces.find((g) => sq(t).length > 2 && sq(g).length > 3 && (sq(g).includes(sq(t)) || sq(t).includes(sq(g))))
    || pieces.find((g) => sq(g).length > 3 && ascii.length > 3 && (sq(g).includes(ascii) || ascii.includes(sq(g))))
    || pieces.find((g) => words.some((w) => sq(g).includes(w))) || null;
}
/** the first piece (in the place's order) whose name matches a regexp on its deaccented form */
const pieceLike = (re, pieces) => pieces.find((g) => re.test(deaccent(g).replace(/[_-]+/g, ' ')) || re.test(sq(g))) || null;

/** the anchor of a particle effect: { char, bone } (a preview character id and mouth|head|leftHand|rightHand|foot|chest), { piece, at }
 *  (a piece's group, at top|centre|base), or { volume } (room: around the camera; subjects: around the people).
 *  ctx: { cast: [{ id: char id, role, does }], pieces, charsByRole } */
export function anchorOf(kind, where, ctx) {
  const w = deaccent(where || ''), cast = ctx.cast || [], roles = ctx.charsByRole || {};
  // whom: a role named in the words, else who the words say acts (the first of the shot)
  const named = Object.entries(roles).find(([r]) => sq(r).length > 2 && w.replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).includes(sq(r)));
  const person = named ? named[1] : cast[0]?.id ?? Object.values(roles)[0] ?? null;
  const boneWord = BONES.find(([re]) => re.test(w))?.[1] || null;
  const side = /gauche/.test(w) ? 'left' : /droite/.test(w) ? 'right' : (/main gauche/.test(deaccent(cast.find((c) => c.id === person)?.hands || '')) && !/main droite/.test(deaccent(cast.find((c) => c.id === person)?.hands || '')) ? 'left' : 'right');
  const body = (bone) => (person ? { char: person, bone: bone === 'hand' ? `${side}Hand` : bone } : null);
  // a piece named in the words wins over a body (« la vapeur de la tasse »), unless the words are about a body part of a person
  const stripped = w.replace(/\b(de|du|des|la|le|les|l|d|sa|son|ses|au|aux|sur|dans|depuis|vers|autour|qui|sort|sortant|monte|montant|s|echappe|fume|fumee|vapeur|etincelles|flammes|poussiere|pluie|neige|trainee)\b/g, ' ');
  const piece = stripped.trim() ? pieceNamed(stripped, ctx.pieces || []) : null;
  if (piece && !(boneWord && !KIND_HINT[kind]?.test(sq(piece)) && !COOKWARE.test(deaccent(piece).replace(/[_-]/g, ' ')))) return { piece, at: kind === 'sparks' ? 'centre' : kind === 'fire' ? 'base' : 'top' };
  if (boneWord) return body(boneWord) || { volume: 'subjects' };
  switch (kind) {
    case 'exhale': return body('mouth') || { volume: 'subjects' };
    case 'smoke': { const p = pieceLike(KIND_HINT.smoke, ctx.pieces || []); return p ? { piece: p, at: 'top' } : body('mouth') || { volume: 'subjects' }; }
    case 'steam': {
      const p = pieceLike(KIND_HINT.steam, ctx.pieces || []);
      if (p) return { piece: p, at: 'top' };
      const holder = cast.find((c) => /tasse|mug|cafe|the\b|tisane|bol\b|assiette|casserole|poele/.test(deaccent(`${c.does} ${c.hands}`)));
      return holder ? { char: holder.id, bone: /main gauche/.test(deaccent(holder.hands || '')) && !/main droite/.test(deaccent(holder.hands || '')) ? 'leftHand' : 'rightHand' } : body('hand') || { volume: 'subjects' };
    }
    case 'fire': { const p = pieceLike(KIND_HINT.fire, ctx.pieces || []); return p ? { piece: p, at: 'base' } : { volume: 'subjects' }; }
    case 'sparks': return body('hand') || { volume: 'subjects' };
    case 'trail': return body('hand') || { volume: 'subjects' };
    case 'rain': case 'snow': return { volume: 'room' };
    default: return { volume: 'subjects' };   // dust
  }
}

// ---------------------------------------------------------------- screens

const LAYOUT_WORDS = {
  call: /\b(appel|call|sonne|sonnerie|decroch|raccroch|patron|appelant|en ligne)\w*/g,
  chat: /\b(chat|tchat|commentaire|pseudo|message du live|a rejoint|modérateur|moderateur|badge)\w*/g,
  stream: /\b(live|stream|streaming|spectateur|viewer|direct|twitch|compteur|audience|en ligne)\w*/g,
  social_video: /\b(tiktok|reel|short|vues?|clip|instagram|youtube|video|vidéo|likes?|abonnes|abonnés|followers?)\w*/g,
  payment: /\b(paiement|payer|carte|terminal|refus|caisse|total|ticket|achat|solde|virement|facture|cb|code pin)\w*|€|\beuros?\b/g,
  message: /\b(sms|message|conversation|whatsapp|imessage|messenger|discussion|texto|dm|reponse|répond)\w*/g,
  notification: /\b(notif|notification|alerte|rappel|banniere|bannière|push|ding|nouveau mail|email|e-mail)\w*/g,
};
const LAYOUT_ORDER = ['payment', 'call', 'social_video', 'chat', 'stream', 'notification', 'message'];   // the tie-breaker: the more specific first
/** the layout a show text asks for, by keywords: { layout, score } (text when nothing matches) */
export function layoutOf(show, kind = 'screen') {
  const t = String(show || '').toLowerCase();
  let best = { layout: 'text', score: 0 };
  for (const l of LAYOUT_ORDER) { const n = (t.match(LAYOUT_WORDS[l]) || []).length; if (n > best.score) best = { layout: l, score: n }; }
  if (!best.score && kind === 'phone') return { layout: 'text', score: 0 };
  return best;
}

/** the interface's lines from a show text: split on commas outside « quotes », trimmed; the quotes are kept as written */
export function linesOf(show) {
  const t = String(show || ''), out = []; let cur = '', depth = 0;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === '«' || ch === '“') depth++;
    if (ch === '»' || ch === '”') depth = Math.max(0, depth - 1);
    const decimal = ch === ',' && /\d/.test(t[i - 1] || '') && /\d/.test(t[i + 1] || '');   // « 2,4 M » stays whole
    if ((ch === ',' || ch === ';') && depth === 0 && !decimal) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

const RED = /refus|erreur|rejet|echec|échec|decline|décliné|bloqu|interdit|alerte|danger|invalide|ecran rouge|écran rouge|fond rouge|raccroch/i, GREEN = /badge|moderateur|modérateur|valid|accept|approuv|succes|succès|reussi|réussi|verifi|vérifi|vert\b|verte\b|autoris/i;
/** the accent colour from the show text: red for a refusal or an error, green for a badge or a validation (#hex), else the layout's own */
export function accentOf(show, layout = 'text') {
  const t = String(show || '');
  if (/refus|erreur|rejet|échec|echec|décliné|decline|bloqu|invalide|écran rouge|ecran rouge|fond rouge/i.test(t)) return '#e5383b';
  if (GREEN.test(t) && !/raccroch/i.test(t)) return '#2ecc71';
  return { call: '#2ecc71', chat: '#9146ff', stream: '#eb0400', social_video: '#fe2c55', payment: '#2d7ff9', message: '#2d7ff9', notification: '#8e8e93', text: '#f5f5f7' }[layout] || '#f5f5f7';
}

const SCREEN_WORDS = /ecran|moniteur|monitor|screen|laptop|portable pc|ordinateur|television|\btv\b|\btele\b/, PHONE_WORDS = /phone|portable|mobile|smartphone|tlphone/, NOT_SCREEN = /tour|tower|unite|boitier|clavier|souris|support|pied/;
/** the piece a screen is drawn on: for 'screen' the monitor-like piece, 'phone' the phone, 'object' the piece the props or the words name; null when there is none */
export function screenPiece(kind, { pieces = [], props = [], show = '' }) {
  const norm = (g) => deaccent(g).replace(/[_-]+/g, ' ');
  if (kind === 'screen') {
    return pieces.find((g) => SCREEN_WORDS.test(norm(g)) && !NOT_SCREEN.test(sq(g))) || pieces.find((g) => SCREEN_WORDS.test(sq(g)) && !NOT_SCREEN.test(sq(g)))
      || pieces.find((g) => /\bpc\b/.test(norm(g)) && !NOT_SCREEN.test(sq(g))) || null;
  }
  if (kind === 'phone') return pieces.find((g) => PHONE_WORDS.test(sq(g)) || /telephone|phone|smartphone|portable/.test(norm(g))) || null;
  for (const p of props) { const g = pieceNamed(p, pieces); if (g) return g; }
  const head = linesOf(show)[0];
  return head ? pieceNamed(head, pieces) : null;
}

/** who holds the phone when there is no phone piece: the cast of this shot or of the nearest shots of the place who has it in the hand */
export function phoneHolder(shotId, order, script, charsByRole) {
  const i = order.indexOf(shotId), near = order.map((id, k) => [Math.abs(k - i), id]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  for (const id of near) for (const c of script[id]?.cast || []) {
    if (!charsByRole[c.id]) continue;
    const t = deaccent(`${c.does} ${c.hands}`);
    if (/telephone|portable|smartphone|phone|mobile/.test(t)) return { char: charsByRole[c.id], hand: /main gauche/.test(deaccent(c.hands || '')) && !/main droite/.test(deaccent(c.hands || '')) ? 'left' : 'right' };
  }
  const any = Object.values(charsByRole)[0];
  return any ? { char: any, hand: 'right' } : null;
}

// ---------------------------------------------------------------- overrides

const COLOR = /^(#[0-9a-f]{6}|red|green|blue|purple|pink|orange|yellow|gray|grey|white)$/i;
/** checks effets.json (the agent's overrides): { errors } naming the valid shots, kinds and layouts */
export function checkEffets(eff, shotIds) {
  const errors = [];
  for (const [id, o] of Object.entries(eff?.shots || {})) {
    if (!shotIds.includes(id)) { errors.push(`shots.${id}: no such shot (shots: ${shotIds.join(', ')})`); continue; }
    for (const [k, v] of Object.entries(o || {})) {
      if (k === 'why') continue;
      if (k === 'fx') {
        if (!Array.isArray(v)) errors.push(`shots.${id}.fx: a list of effects (${FX_KINDS.join(', ')})`);
        else for (const x of v) if (!kindOf(x?.kind ?? x, FX_KINDS)) errors.push(`shots.${id}.fx: « ${x?.kind ?? x} » is not an effect (${FX_KINDS.join(', ')})`);
      } else if (k === 'vfx') {
        if (!Array.isArray(v)) errors.push(`shots.${id}.vfx: a list of { kind, where } (${PARTICLE_KINDS.join(', ')})`);
        else for (const x of v) if (!kindOf(x?.kind, PARTICLE_KINDS)) errors.push(`shots.${id}.vfx: « ${x?.kind} » is not a particle effect (${PARTICLE_KINDS.join(', ')})`);
      } else if (k === 'screen') {
        if (v === false || v === null) continue;
        if (typeof v !== 'object') { errors.push(`shots.${id}.screen: { layout, lines, accent } or false`); continue; }
        for (const [sk, sv] of Object.entries(v)) {
          if (!['layout', 'lines', 'accent', 'piece'].includes(sk)) errors.push(`shots.${id}.screen.${sk}: unknown (layout, lines, accent, piece)`);
          else if (sk === 'layout' && !LAYOUTS.includes(sv)) errors.push(`shots.${id}.screen.layout: « ${sv} » is not a layout (${LAYOUTS.join(', ')})`);
          else if (sk === 'lines' && !(Array.isArray(sv) && sv.every((l) => typeof l === 'string'))) errors.push(`shots.${id}.screen.lines: a list of strings`);
          else if (sk === 'accent' && !COLOR.test(String(sv))) errors.push(`shots.${id}.screen.accent: a #rrggbb colour or red, green, blue, purple, pink, orange, yellow, gray`);
        }
      } else errors.push(`shots.${id}.${k}: unknown (screen, fx, vfx)`);
    }
  }
  return { errors };
}
const NAMED = { red: '#e5383b', green: '#2ecc71', blue: '#2d7ff9', purple: '#9146ff', pink: '#fe2c55', orange: '#ff9f1c', yellow: '#ffd60a', gray: '#8e8e93', grey: '#8e8e93', white: '#f5f5f7' };
export const colorOf = (c) => NAMED[String(c).toLowerCase()] || c;

// ---------------------------------------------------------------- the stage

export async function buildVfx(slug, { log = () => {}, pictures = true } = {}) {
  const dir = episodeDir(slug);
  const shotsDoc = readJson(path.join(dir, 'shots.json')), dress = readJson(path.join(dir, 'dress.json'));
  if (!shotsDoc?.shots || !dress?.places) return { ok: false, errors: ['nothing dressed yet: film_dress first'], warnings: [] };
  const script = Object.fromEntries(shotsDoc.shots.map((s) => [s.id, s]));
  const eff = readJson(path.join(dir, 'effets.json'), { shots: {} });
  const { errors } = checkEffets(eff, Object.keys(script));
  if (errors.length) return { ok: false, errors, warnings: [] };
  const previews = Object.fromEntries(Object.entries(dress.places).map(([place, p]) => [place, readJson(path.join(dir, p.preview))]));
  if (Object.values(previews).some((p) => !p)) return { ok: false, errors: ['a dressed preview is missing: film_dress again'], warnings: [] };

  const warnings = [], notes = [], summary = { particles: [], post: [], screens: [] };
  const out = { schema: 'whatif.vfx.v1', places: {} };
  for (const [place, pv] of Object.entries(previews)) {
    const fps = pv.fps || 24, charsByRole = Object.fromEntries(pv.characters.filter((c) => c.role).map((c) => [c.role, c.id]));
    const pieces = [...new Set((pv.dressed?.placements || []).map((p) => p.group).filter(Boolean))];
    const order = [...pv.shots].sort((a, b) => a.from - b.from).map((s) => s.name), res = { particles: [], post: [], screens: [] };
    for (const ps of pv.shots) {
      const sc = script[ps.name] || {}, ov = eff.shots?.[ps.name] || {};
      const cast = (sc.cast || []).filter((c) => charsByRole[c.id]).map((c) => ({ id: charsByRole[c.id], role: c.id, does: c.does, hands: c.hands }));
      // post effects
      for (const x of ov.fx ?? sc.fx ?? []) {
        const kind = kindOf(x?.kind ?? x, FX_KINDS);
        if (!kind) { warnings.push(`${ps.name}: effect « ${x?.kind ?? x} » is not one we draw (${FX_KINDS.join(', ')}) — dropped`); continue; }
        const span = fxSpan(kind, ps, fps);
        res.post.push({ kind, shot: ps.name, ...span });
        summary.post.push({ shot: ps.name, kind, ...span });
      }
      // particles
      let seed = 1;
      for (const x of ov.vfx ?? sc.vfx ?? []) {
        const kind = kindOf(x?.kind, PARTICLE_KINDS);
        if (!kind) { warnings.push(`${ps.name}: vfx « ${x?.kind} » is not one we draw (${PARTICLE_KINDS.join(', ')}) — dropped`); continue; }
        const anchor = anchorOf(kind, x.where, { cast, pieces, charsByRole });
        if (!anchor || (anchor.volume === 'subjects' && !cast.length && !['dust'].includes(kind))) { warnings.push(`${ps.name}: ${kind} « ${x.where || ''} » — nothing to hang it on in ${place}`); if (!anchor) continue; }
        const p = { kind, shot: ps.name, from: ps.from, to: ps.to, anchor, seed: seed++ + order.indexOf(ps.name) * 7 };
        if (anchor.piece == null && anchor.char == null && x.where && !['rain', 'snow', 'dust'].includes(kind)) warnings.push(`${ps.name}: ${kind} « ${x.where} » — no piece or person of that name in ${place}, drawn around the people`);
        res.particles.push(p); summary.particles.push({ shot: ps.name, kind, where: x.where || '', anchor, from: ps.from, to: ps.to });
      }
      // the screen an insert shows
      const ins = sc.insert;
      if (ov.screen !== false && ov.screen !== null && (ins?.show || ov.screen)) {
        const show = ins?.show || '', kind = ['screen', 'phone', 'object'].includes(ins?.kind) ? ins.kind : 'screen';
        let layout = ov.screen?.layout, by = 'agent';
        if (!layout) {
          const kw = layoutOf(show, kind); layout = kw.layout; by = 'keywords';
          if (jevOn()) {
            const j = await jev({ shows: show, kind }, { pick: { type: 'choice', instructions: 'An insert shot of an animated film: a close-up of a screen. From the text that says what it shows, choose the interface to draw.', criteria: { call: 'a phone call screen (caller, timer, hang-up button)', chat: 'a live chat or comment feed with usernames and messages', social_video: 'a short-video app (TikTok, reels) with views and likes', payment: 'a payment terminal or checkout screen', message: 'a text-message conversation', notification: 'a notification banner', stream: 'a live-stream page with a viewer counter', text: 'plain text on a screen, none of the above' } } });
            if (j?.pick?.choice && LAYOUTS.includes(j.pick.choice) && (j.pick.confidence ?? 0) >= 0.5) { if (j.pick.choice !== layout) notes.push(`${ps.name}: Jev chose « ${j.pick.choice} » over the keywords' « ${layout} »`); layout = j.pick.choice; by = 'jev'; }
          }
        }
        const piece = ov.screen?.piece || screenPiece(kind, { pieces, props: sc.props || [], show });
        const spec = { shot: ps.name, from: ps.from, to: ps.to, kind, piece: piece || null, layout, lines: ov.screen?.lines || linesOf(show), accent: colorOf(ov.screen?.accent || accentOf(show, layout)), show };
        if (!piece && kind === 'phone') { spec.holder = phoneHolder(ps.name, order, script, charsByRole); if (!spec.holder) warnings.push(`${ps.name}: no phone piece and nobody to hold one — the phone fills the frame`); }
        else if (!piece) warnings.push(`${ps.name}: no ${kind === 'screen' ? 'screen' : 'piece'} to draw on in ${place} — the interface fills the frame`);
        res.screens.push(spec); summary.screens.push({ shot: ps.name, kind, layout, by, piece: spec.piece, holder: spec.holder || null, accent: spec.accent, lines: spec.lines });
      }
    }
    out.places[place] = { fps, ...res };
  }
  writeJson(path.join(dir, 'vfx.json'), out);

  let images = [];
  if (pictures) {
    try {
      const stills = await makeStills(slug, { log, layers: ['camera', 'face', 'vfx'], outName: 'vfx' });
      images = stills.sheet ? [stills.sheet] : [];
      if (jevOn()) {
        await Promise.all(stills.files.filter((st) => script[st.shot]?.insert?.show).map(async (st) => {
          const r = await screenShot(st.file, { what: 'An insert shot of an animated film: a screen.', checks: { readable: 'A screen or a phone fills much of the picture and shows an interface with readable text.' } });
          if (r && r.readable != null && r.readable < 0.35) warnings.push(`${st.shot}: Jev cannot read a screen in this picture (${r.readable.toFixed(2)}) — look at it (the piece may face away from the camera)`);
        }));
      }
    } catch (e) { warnings.push(`no pictures: ${e.message.slice(0, 300)}`); }
  }
  notes.push(`Jev: ${jevSpent()} input tokens`);
  markStage(slug, 'vfx', { files: ['vfx.json', ...images], inputs: hashOf(eff, dress, shotsDoc.shots.map((s) => [s.id, s.vfx, s.fx, s.insert])), notes: [...warnings, ...notes] });
  return { ok: true, errors: [], warnings, notes, summary, images };
}

/** pictures of chosen frames ("S10+1": the shot's start plus 1 frame; "S6": its start) → out/vfx-frames/<spec>.jpg (here, 640 px: a handful of frames) */
export async function shootFrames(slug, specs, { log = () => {} } = {}) {
  const dir = episodeDir(slug), previews = assemble(slug), vrm = path.join(dir, 'vrm'), outDir = path.join(dir, 'out', 'vfx-frames');
  fs.mkdirSync(outDir, { recursive: true });
  const player = await servePlayer(previews.map((p) => p.file), vrm), files = [];
  try {
    await withBrowser(async (browser) => {
      const page = await browser.newPage();
      for (const spec of specs) {
        const [id, off] = String(spec).split('+'), i = previews.findIndex((p) => p.shots.some((s) => s.name === id));
        if (i < 0) { log(`${spec}: no such shot`); continue; }
        const s = previews[i].shots.find((x) => x.name === id), f = Math.min(s.to, s.from + (Number(off) || 0));
        await page.goto(`http://127.0.0.1:${player.port}/?s=${i}&long=640&t=0`);
        await page.waitForFunction('window.__READY__', { timeout: 300_000 });
        const url = await page.evaluate((fr) => window.__frame(fr), f), file = path.join(outDir, `${String(spec).replace('+', '_')}.jpg`);
        fs.writeFileSync(file, Buffer.from(url.split(',')[1], 'base64')); files.push(file); log(`${spec}: frame ${f} → ${path.relative(dir, file)}`);
      }
    });
  } finally { player.close(); }
  return files;
}

export function report(r) {
  if (!r.ok) return [`NOT DONE — ${r.errors.length} error(s):`, ...r.errors.map((e) => `- ${e}`)].join('\n');
  const s = r.summary, lines = [`OK — ${s.screens.length} screen(s), ${s.particles.length} particle effect(s), ${s.post.length} post effect(s)`];
  for (const x of s.screens) lines.push(`  screen ${x.shot}: ${x.layout} on ${x.piece ? `« ${x.piece} »` : x.holder ? 'the phone in the hand of ' + x.holder.char : 'the whole frame'} (${x.kind}, ${x.accent}) ${x.lines.map((l) => `« ${l.replace(/[«»]/g, '').trim()} »`).join(' · ')}`);
  for (const x of s.particles) lines.push(`  ${x.kind} ${x.shot}: ${x.anchor.piece ? `on « ${x.anchor.piece} » (${x.anchor.at})` : x.anchor.char ? `at ${x.anchor.char} ${x.anchor.bone}` : `around ${x.anchor.volume}`}, frames ${x.from}–${x.to}`);
  for (const x of s.post) lines.push(`  ${x.kind} ${x.shot}: frames ${x.from}–${x.to}`);
  if (r.images?.length) lines.push(`picture: ${r.images.join(', ')} (every shot, effects on — look at it; post effects at a shot's start are not on the middle frames: node film/vfx.mjs <slug> --frames S10+1)`);
  lines.push(...(r.notes || []).map((n) => `note: ${n}`));
  if (r.warnings?.length) lines.push('', 'warnings:', ...r.warnings.map((w) => `- ${w}`));
  return lines.join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const [slug, ...rest] = process.argv.slice(2), fi = rest.indexOf('--frames');
  if (!slug) { console.error('usage: node film/vfx.mjs <slug> [--frames S10+1,S18+3]'); process.exit(2); }
  const job = fi >= 0 ? shootFrames(slug, String(rest[fi + 1] || '').split(',').filter(Boolean), { log: (m) => console.error(m) }).then((f) => { console.log(f.join('\n')); return 0; })
    : buildVfx(slug, { log: (m) => console.error(m) }).then((r) => { console.log(report(r)); return r.ok ? 0 : 1; });
  job.then((c) => process.exit(c)).catch((e) => { console.error(e.stack || e.message); process.exit(1); });
}
