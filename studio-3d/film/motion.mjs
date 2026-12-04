// Stage 3 — the acting. The director's actor writes jeu.json: for each place, what each character does, keyed by shot
// ("S21+8" = 8 frames into S21), in the language of CozyClay's motion engine (lowvis: walk, sit, pose, hold, look...),
// naming things by their names in the set. This stage checks it, compiles each place with CozyClay's engine (its
// measures and contact sheets come back), installs the motion in the stage 2 project through CozyClay's editor, saves
// it, and pictures the middle of every shot as the editor now plays it.
//
//   node film/motion.mjs <slug>        → <slug>.cclayproject with motion, out/motion/*.png, out/motion-shots.png
import fs from 'node:fs';
import path from 'node:path';
import { episodeDir, readJson, writeJson, markStage, hashOf } from './episode.mjs';
import { FPS, planOf, seatTopOf, captureShots, contactSheet } from './cozy.mjs';
import { withEditor } from './cozy-editor.mjs';

/** an object's id in the motion engine: CozyClay derives it from the name */
export const propId = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
const r3 = (v) => Math.round(v * 1000) / 1000;
const lowvisChar = (ccId) => String(ccId).replace(/[^A-Za-z0-9]+/g, '_');

/** a key's frame in its place's timeline: a number (that frame), "S21" (the shot's first frame), "S21+8" / "S21-4"
 *  (frames from it), "S21+0.5s" (seconds from it) */
export function frameOf(when, timing) {
  if (typeof when === 'number' && Number.isFinite(when)) return { frame: Math.round(when) };
  const m = String(when).trim().match(/^(S\d+)\s*(?:([+-])\s*(\d+(?:\.\d+)?)\s*(s)?)?$/i);
  if (!m) return { error: `"${when}": a frame, or a shot as "S3", "S3+12" (frames) or "S3+0.5s"` };
  const t = timing[m[1].toUpperCase()];
  if (!t) return { error: `"${when}": ${m[1]} is not a shot of this place` };
  const d = m[3] ? Number(m[3]) * (m[4] ? FPS : 1) * (m[2] === '-' ? -1 : 1) : 0;
  return { frame: Math.round(t[0] + d), shot: m[1].toUpperCase() };
}

// option fields that name a thing (a prop, a character, a place on one)
const NAMES = new Set(['prop', 'on', 'look', 'chest', 'meet', 'of', 'focus']);
const BODY = new Set(['idle', 'walk', 'run', 'push', 'turn', 'sit', 'stand', 'kneel', 'lie', 'launch']);

/** what jeu.json says, checked against the script, the sets and the shots: { errors, warnings } */
export function checkJeu(jeu, { script, cozy, plateau }) {
  const errors = [], warnings = [], E = (m) => errors.push(m), W = (m) => warnings.push(m);
  if (!jeu || typeof jeu !== 'object' || !jeu.places || typeof jeu.places !== 'object') return { errors: ['jeu.json: { "places": { "<place>": { "cast": { "<who>": [[when, verb, options], ...] } } } }'], warnings };
  for (const [pid, P] of Object.entries(jeu.places)) {
    const sc = cozy.scenes[pid];
    if (!sc) { E(`places.${pid}: no such place built at stage 2 (${Object.keys(cozy.scenes).join(', ')})`); continue; }
    const timing = timingOf(cozy, pid), plan = planOf(plateau, pid);
    const names = new Set([...(plan.objects || []).map((o) => o.name), ...sc.objects.map((o) => o.name), ...(P.props || []).map((p) => p.name)]);
    const cast = new Set(Object.keys(sc.cast));
    for (const [i, p] of (P.props || []).entries()) {
      const at = `places.${pid}.props[${i}]`;
      if (!p?.name) E(`${at}: a name`);
      else if (sc.objects.some((o) => o.name === p.name)) E(`${at}: "${p.name}" is in the set already — use it by its name`);
      if (!Array.isArray(p?.size) || p.size.length !== 3 || p.size.some((v) => !(v > 0))) E(`${at}: size [w, h, d] in metres`);
      if (!Array.isArray(p?.at) || p.at.length !== 3) E(`${at}: at [x, y, z], its centre (a box on the floor has y = h / 2)`);
    }
    const named = (v, at) => {
      if (Array.isArray(v)) return v.forEach((x, k) => named(x, `${at}[${k}]`));
      if (!v || typeof v !== 'object') return;
      for (const [k, x] of Object.entries(v)) {
        if (NAMES.has(k) && typeof x === 'string' && x !== 'fwd' && !names.has(x) && !cast.has(x)) E(`${at}.${k}: "${x}" is neither someone here nor a thing of the set (${[...cast].join(', ')}; objects by their plateau names, or a prop of places.${pid}.props)`);
        else named(x, `${at}.${k}`);
      }
    };
    const keys = (list, at, who) => {
      if (!Array.isArray(list)) return E(`${at}: a list of [when, verb, options]`);
      for (const [k, key] of list.entries()) {
        if (!Array.isArray(key) || key.length < 2 || typeof key[1] !== 'string') { E(`${at}[${k}]: [when, verb, options]`); continue; }
        const f = frameOf(key[0], timing);
        if (f.error) E(`${at}[${k}]: ${f.error}`);
        else if (f.frame < 0 || f.frame >= sc.frames) E(`${at}[${k}]: frame ${f.frame} is outside ${pid}'s ${sc.frames} frames`);
        named(key[2], `${at}[${k}][2]`);
        if (who && key[1] === 'sit' && !key[2]?.on) E(`${at}[${k}]: sit needs { on: <the seat's name> }`);
      }
    };
    for (const [who, list] of Object.entries(P.cast || {})) {
      if (!cast.has(who)) { E(`places.${pid}.cast.${who}: not in this place (${[...cast].join(', ')})`); continue; }
      keys(list, `places.${pid}.cast.${who}`, who);
    }
    for (const [prop, list] of Object.entries(P.keys || {})) {
      if (!names.has(prop)) E(`places.${pid}.keys.${prop}: no such thing`);
      keys(list, `places.${pid}.keys.${prop}`, null);
    }
  }
  // who the script has acting in a shot, with nothing keyed in it
  for (const s of script.shots || []) {
    const P = jeu.places?.[s.place], t = P && timingOf(cozy, s.place)[s.id];
    if (!t) continue;
    for (const c of s.cast || []) {
      if (!c.does) continue;
      const list = P.cast?.[c.id] || [];
      const inShot = list.some((k) => { const f = frameOf(k[0], timingOf(cozy, s.place)); return f.frame >= t[0] && f.frame < t[1]; });
      if (!inShot) W(`${s.id}: ${c.id} "${c.does}" — nothing keyed in it`);
    }
  }
  for (const pid of Object.keys(cozy.scenes)) if (!jeu.places?.[pid]) W(`${pid}: no acting (they keep still, the seated seated)`);
  return { errors, warnings };
}

/** a place's shots in its own frames: { S21: [start, endExclusive] } */
function timingOf(cozy, pid) {
  return Object.fromEntries(cozy.shots.filter((s) => s.scene === pid).map((s) => [s.shot, [s.startFrame, s.endFrame + 1]]));
}

/** jeu.json's place as the engine's scene and spec, on the scene CozyClay's editor reads (motion_scene) */
export function specOf(pid, P = {}, { scene, cozy, plan }) {
  const sc = cozy.scenes[pid], timing = timingOf(cozy, pid);
  const idOfName = new Map([...sc.objects.map((o) => [o.name, propId(o.name)]), ...(P.props || []).map((p) => [p.name, propId(p.name)])]);
  const who = new Map(Object.entries(sc.cast).map(([id, ccId]) => [id, lowvisChar(ccId)]));
  const ids = new Set([...(scene.props || []).map((p) => p.id), ...(P.props || []).map((p) => propId(p.name))]);
  const resolve = (v) => {
    if (Array.isArray(v)) return v.map(resolve);
    if (!v || typeof v !== 'object') return v;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, NAMES.has(k) && typeof x === 'string' ? who.get(x) || idOfName.get(x) || x : resolve(x)]));
  };
  const spec = {}, missing = [];
  const keyed = (list) => (list || []).map(([when, verb, opts]) => [frameOf(when, timing).frame, verb, resolve(opts || {})]).sort((a, b) => a[0] - b[0]);
  for (const [id, mark] of Object.entries(plan.cast || {})) {
    const lid = who.get(id);
    if (!lid) continue;
    const list = keyed(P.cast?.[id]);
    // who sits at stage 2 starts the clip on their seat, unless their own first body key says otherwise
    if (seatTopOf(mark, plan.objects || []) != null && !list.some((k) => k[0] === 0 && BODY.has(k[1]))) {
      const seat = idOfName.get(mark.on);
      if (seat && ids.has(seat)) list.unshift([0, 'sit', { on: seat, over: 0 }]);
      else missing.push(`${id}'s seat "${mark.on}"`);
    }
    if (list.length) spec[lid] = list;
  }
  for (const [prop, list] of Object.entries(P.keys || {})) spec[idOfName.get(prop) || propId(prop)] = keyed(list);
  // the engine takes boxes square to the axes: a turned one is given as the box around it; what stands around the set
  // (the far ground, the skyline) is not the actors' business
  const shell = new Set(sc.objects.filter((o) => o.shell).map((o) => propId(o.name)));
  const square = (p) => {
    if (!p.turn || !p.size) return p;
    const { turn, ...rest } = p, a = (turn * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
    const [w, h, d] = p.size;
    return { ...rest, size: [r3(w * c + d * s), h, r3(w * s + d * c)] };
  };
  // a prop of jeu.json replaces the stand-in an earlier install left in the scene under its id
  const ours = new Set((P.props || []).map((p) => propId(p.name)));
  const props = [...(scene.props || []).filter((p) => !shell.has(p.id) && !ours.has(p.id)).map(square), ...(P.props || []).map((p) => ({ id: propId(p.name), size: p.size, at: p.at, moves: p.moves !== false, ...(p.shape ? { shape: p.shape } : {}), ...(p.mass ? { mass: p.mass } : {}) }))];
  return { scene: { ...scene, frames: sc.frames, props }, spec, missing };
}

/** the engine's answer for the actor: the verdict and the checks, ids turned back into names, its once-said notes left out */
export function readable(text, names) {
  let t = text;
  // the longest ids first, whole ids only: chaise_1 inside chaise_1_dossier stays
  for (const [id, name] of [...names].sort((a, b) => b[0].length - a[0].length)) {
    t = t.replace(new RegExp(`(?<![A-Za-z0-9_])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_])`, 'g'), `"${name}"`);
  }
  const lines = t.split('\n'), out = [];
  let skip = false;
  for (const l of lines) {
    if (/\(said once\)/.test(l)) { skip = true; continue; }
    if (skip && /^(- |at the frames|image \d|motion \d|checks)/.test(l)) skip = false;
    if (!skip) out.push(l);
  }
  return out.join('\n').trim();
}

const valid = (text) => /clip valid/.test(text);

export async function buildMotion(slug, { log = () => {}, pictures = true } = {}) {
  const dir = episodeDir(slug);
  const script = readJson(path.join(dir, 'tournage.json')), cozy = readJson(path.join(dir, 'cozy.json')), plateau = readJson(path.join(dir, 'plateau.json'));
  if (!cozy || !script || !plateau) return { ok: false, errors: ['build the sets first (stage 2: film_cozy)'], warnings: [] };
  const jeu = readJson(path.join(dir, 'jeu.json')) || { places: {} };
  for (const [p, sc] of Object.entries(cozy.scenes)) sc.frames ??= cozy.shots.filter((s) => s.scene === p).reduce((m, s) => Math.max(m, s.endFrame + 1), 0);
  const { errors, warnings } = checkJeu(jeu, { script, cozy, plateau });
  if (errors.length) return { ok: false, errors, warnings };
  const outDir = path.join(dir, 'out', 'motion');
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const places = {}, sheets = [];
  let shotsSheet = null, ok = true;
  await withEditor({ projectRoot: dir, open: cozy.project, log }, async (ed) => {
    const cc = ed.cc;
    for (const pid of Object.keys(cozy.scenes)) {
      log(`motion ${pid}`);
      await cc.call('switch_scene', { name: pid });
      const read = await cc.call('motion_scene', {});
      const scene = JSON.parse(read).scene;
      const { scene: sc, spec, missing } = specOf(pid, jeu.places[pid], { scene, cozy, plan: planOf(plateau, pid) });
      warnings.push(...missing.map((m) => `${pid}: ${m} is not in the engine's scene — standing`));
      if (!Object.keys(spec).length) { places[pid] = { still: true }; continue; }
      const r = await cc.raw('motion_compile', { scene: sc, spec });
      const text = (r.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
      const names = [
        ...Object.entries(cozy.scenes[pid].cast).map(([id, ccId]) => [lowvisChar(ccId), id]),
        ...[...cozy.scenes[pid].objects, ...(jeu.places[pid]?.props || [])].map((o) => [propId(o.name), o.name]),
      ];
      const images = (r.content || []).filter((c) => c.type === 'image').map((c, i) => {
        const f = path.join(outDir, `${pid}-${i + 1}.png`);
        fs.writeFileSync(f, Buffer.from(c.data, 'base64'));
        return f;
      });
      sheets.push(...images.slice(0, 1));
      places[pid] = { valid: !r.isError && valid(text), engine: readable(text, names), images: images.map((f) => path.relative(dir, f)) };
      if (!places[pid].valid) ok = false;
      else {
        log(`install ${pid}`);
        await cc.call('motion_install', { label: `jeu ${pid}` });
      }
    }
    if (!ok) return;
    // the editor writes a scene's installed take into the document when it leaves that scene: leave the last one
    const first = Object.keys(cozy.scenes)[0];
    await cc.call('switch_scene', { name: first });
    await ed.settle(5);
    await cc.call('save_project', { path: cozy.project, name: script.title || slug, overwrite: true });
    if (pictures) {
      const seen = [];
      for (const pid of Object.keys(cozy.scenes)) {
        const sc = cozy.scenes[pid], built = { ...sc, sceneName: pid };
        const shots = cozy.shots.filter((s) => s.scene === pid).map((s) => ({ id: s.shot, cast: script.shots.find((x) => x.id === s.shot)?.cast || [] }));
        const c = await captureShots(ed, { id: pid }, planOf(plateau, pid), script, shots, built, timingOf(cozy, pid), outDir, { at: 0.5, standIn: false });
        seen.push(...c.seen);
        warnings.push(...c.problems.map((p) => `${pid} ${p}`));
      }
      const order = new Map(cozy.shots.map((s, i) => [s.shot, i]));
      seen.sort((a, b) => order.get(a.shot) - order.get(b.shot));
      shotsSheet = await contactSheet(ed, seen, cozy.aspect, path.join(dir, 'out', 'motion-shots.png'));
    }
  });
  const images = [...(shotsSheet ? [shotsSheet] : []), ...sheets].map((f) => path.relative(dir, f));
  if (!ok) return { ok: false, errors: Object.entries(places).filter(([, p]) => p.valid === false).map(([pid, p]) => `${pid}: the engine did not make a clip:\n${p.engine}`), warnings, places, images };
  writeJson(path.join(dir, 'motion.json'), { schema: 'whatif.motion.v1', project: cozy.project, places: Object.fromEntries(Object.entries(places).map(([p, v]) => [p, { still: !!v.still, images: v.images || [] }])) });
  markStage(slug, 'motion', { files: [cozy.project, 'motion.json', ...images], inputs: hashOf(jeu, cozy), notes: warnings });
  return { ok: true, errors: [], warnings, places, images };
}

export function report(r) {
  const engine = Object.entries(r.places || {}).filter(([, p]) => p.engine).map(([pid, p]) => `## ${pid} — ${p.valid ? 'compiled' : 'NOT compiled'}\n${p.engine}`);
  if (!r.ok) return [`NOT INSTALLED — ${r.errors.length} error(s):`, ...r.errors.map((e) => `- ${e}`), ...(r.warnings.length ? ['', 'warnings:', ...r.warnings.map((w) => `- ${w}`)] : []), ...(engine.length ? ['', ...engine] : [])].join('\n');
  return [
    `OK — the acting is in the project: ${Object.entries(r.places).map(([p, v]) => `${p} ${v.still ? '(still)' : '(moving)'}`).join(', ')}`,
    ...(r.images?.length ? [`pictures: ${r.images.join(', ')}`] : []),
    ...(r.warnings.length ? ['', 'warnings:', ...r.warnings.map((w) => `- ${w}`)] : []),
    '', 'what the engine measured (fix what reads wrong in the pictures, or what the numbers flag):', ...engine,
  ].join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const [slug] = process.argv.slice(2);
  if (!slug) { console.error('usage: node film/motion.mjs <slug>'); process.exit(2); }
  buildMotion(slug, { log: (m) => console.error(m) }).then((r) => { console.log(report(r)); process.exit(r.ok ? 0 : 1); }).catch((e) => { console.error(e.stack || e.message); process.exit(1); });
}
