// Stage 5 — the dressing. CozyClay holds the film as blocks: the sets of stage 2, the acting of stage 3 on its X Bot, the
// shots. The dressing layer (studio-3d/dressing) turns each place into the real thing — every block of the set becomes a
// model of the catalogues (Polyfork, Poly Pizza) placed, measured and settled on what holds it; the rooms get their floors,
// walls and doors; each character becomes the VRM of the casting (stage 4) at the script's height, playing the CozyClay
// take retargeted to its own bones; the shots keep their cameras, the scene its light. This stage runs it on every place
// of the episode, with the choices of the dresser (habillage.json: a model for a piece, the words to search it by), and
// pictures every shot as the film now looks: out/dress-shots.png.
//
//   node film/dress.mjs <slug>      → dressed/<place>.json, dressed/<place>.preview.json, dress.json, out/dress-shots.png
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { episodeDir, readJson, writeJson, markStage, hashOf } from './episode.mjs';
import { chromePath } from './cozy-editor.mjs';
import { contactSheet } from './cozy.mjs';
import { startDress, autoPick } from '../dressing/dress.mjs';
import { previewData } from '../dressing/preview-data.mjs';
import { scenesOf } from '../dressing/read-scene.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const PLAYER = path.join(here, '..', 'dressing', 'play.mjs');
const MODAL_RENDER = path.join(here, '..', 'modal_t4_render.py');
export const AUTO_LIMIT = 0.45;                            // the deformation an automatic pick may give a model

/** the live catalogues the dressing searches when a piece has no good model in the local index */
async function liveDeps() {
  const [{ searchPolyforkLive, ensurePolyforkAssets }, { searchPolyPizza }, { fetchGlbEntry }] = await Promise.all([
    import('../dressing/polyfork-registry.mjs'), import('../dressing/polypizza-registry.mjs'), import('../dressing/glb.mjs'),
  ]);
  return { search: searchPolyforkLive, ensure: ensurePolyforkAssets, searchPizza: searchPolyPizza, fetchGlb: fetchGlbEntry };
}

/** habillage.json against the episode's places: { errors, warnings } */
export function checkHabillage(hab, cozy) {
  const errors = [], warnings = [];
  if (!hab || typeof hab !== 'object') return { errors, warnings };
  if (hab.auto !== undefined && hab.auto !== false && !(Number(hab.auto) > 0 && Number(hab.auto) <= 1)) errors.push('auto: false, or the deformation an automatic pick may give (0.1–1, default 0.45)');
  for (const [place, p] of Object.entries(hab.places || {})) {
    if (!cozy.scenes?.[place]) { errors.push(`places.${place}: no such place (places: ${Object.keys(cozy.scenes || {}).join(', ')})`); continue; }
    for (const [piece, v] of Object.entries(p.picks || {})) {
      const model = typeof v === 'string' ? v : v?.model;
      if (!model) errors.push(`places.${place}.picks.${piece}: a model id, or { model, maxDeformation, why }`);
      if (v && typeof v === 'object' && v.maxDeformation !== undefined && !(v.maxDeformation > 0 && v.maxDeformation <= 2)) errors.push(`places.${place}.picks.${piece}.maxDeformation: 0–2 (0.3 = 30 %)`);
      if (v && typeof v === 'object' && v.maxDeformation > AUTO_LIMIT && !v.why) warnings.push(`places.${place}.picks.${piece}: a deformation over ${AUTO_LIMIT * 100} % deserves a why`);
    }
    for (const [piece, words] of Object.entries(p.search || {})) if (!Array.isArray(words) || !words.length) errors.push(`places.${place}.search.${piece}: English words, ["computer", "tower"]`);
  }
  return { errors, warnings };
}

/** the candidates for one piece of one place, each placed and measured (what the dresser chooses from) */
export async function candidates(slug, { place, piece, words = null, more = true }) {
  const dir = episodeDir(slug), cozy = readJson(path.join(dir, 'cozy.json'));
  if (!cozy?.scenes?.[place]) throw new Error(`no place "${place}" (places: ${Object.keys(cozy?.scenes || {}).join(', ')})`);
  const s = await startDress(path.join(dir, cozy.project), { deps: await liveDeps(), sceneIndex: cozy.scenes[place].index });
  return s.candidates(piece, { more, words });
}

/** pieces named after one thing and a number (immeuble_1 … immeuble_29) said once: "immeuble ×29" */
function grouped(names) {
  const by = new Map();
  for (const n of names) { const k = String(n).replace(/_\d+$/, ''); by.set(k, (by.get(k) || 0) + 1); }
  return [...by].map(([k, n]) => (n > 1 ? `${k} ×${n}` : k));
}

const freePort = () => new Promise((done, fail) => { const s = net.createServer(); s.unref(); s.on('error', fail); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });

/** the stills to make: every shot of every place at its middle frame, in the episode's order */
function stillsOf(previews, outDir, order) {
  const all = previews.flatMap((p) => p.shots.map((s) => ({ shot: s.name, place: p.place, preview: p.file, frame: Math.round((s.from + s.to) / 2), file: path.join(outDir, `${p.place}-${s.name}.jpg`) })));
  return all.sort((a, b) => (order.indexOf(a.shot) + 1 || 1e9) - (order.indexOf(b.shot) + 1 || 1e9));
}

const browserArgs = ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
async function withBrowser(fn) {
  const chrome = chromePath();
  if (!chrome) throw new Error('no Chrome / Chromium here (set CHROME_PATH)');
  const { default: puppeteer } = await import('puppeteer-core');
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: browserArgs });
  try { return await fn(browser); } finally { await browser.close().catch(() => {}); }
}

/** the stills on this machine, in software (SwiftShader): the player serves every place, 640 px is enough for the sheet */
async function shootLocal(previews, stills, vrmDir, log) {
  const port = await freePort();
  const srv = spawn(process.execPath, [PLAYER, ...previews.map((p) => p.file), '--port', String(port), '--characters', vrmDir], { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = ''; srv.stderr.on('data', (d) => { err += d; });
  try {
    await withBrowser(async (browser) => {
      const page = await browser.newPage();
      const fails = []; page.on('console', (m) => { if (/PLAYERR|ERREUR/.test(m.text())) fails.push(m.text()); });
      for (let tries = 0; ; tries++) { try { await fetch(`http://127.0.0.1:${port}/scenes.json`); break; } catch { if (tries > 50) throw new Error(`the player did not start: ${err.slice(0, 300)}`); await new Promise((r) => setTimeout(r, 100)); } }
      for (const [i, p] of previews.entries()) {
        log(`pictures: ${p.place}`);
        await page.goto(`http://127.0.0.1:${port}/?s=${i}&long=640`);   // the sheet shows 360 px: 640 is plenty, and 4× faster in software
        await page.waitForFunction('window.__READY__ || document.getElementById("info")?.textContent.startsWith("ERREUR")', { timeout: 300_000 });
        if (fails.length) throw new Error(`the player failed on ${p.place}: ${fails[0].slice(0, 300)}`);
        for (const s of stills.filter((x) => x.place === p.place)) {
          const url = await page.evaluate((f) => window.__frame(f), s.frame);
          fs.writeFileSync(s.file, Buffer.from(url.split(',')[1], 'base64'));
        }
      }
    });
  } finally { srv.kill(); }
}

/** the stills on Modal's T4 GPUs (modal_t4_render.py --mode dressing-stills): one machine per place, side by side */
async function shootModal(previews, stills, vrmDir, outDir, log) {
  const job = path.join(outDir, 'modal-job.json');
  fs.writeFileSync(job, JSON.stringify({ charsDir: vrmDir, long: 1280, places: previews.map((p) => {
    const mine = stills.filter((s) => s.place === p.place);
    return { preview: p.file, frames: mine.map((s) => s.frame), files: mine.map((s) => s.file) };
  }) }));
  log(`pictures: on Modal T4 (${previews.length} place(s) side by side)`);
  for (const s of stills) fs.rmSync(s.file, { force: true });
  await new Promise((done, fail) => {
    // an empty MODAL_TOKEN_* (docker-compose passes them through even when unset) hides ~/.modal.toml from Modal: drop them
    const env = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => !(k.startsWith('MODAL_TOKEN_') && !v)));
    const p = spawn(process.env.MODAL_BIN || 'modal', ['run', MODAL_RENDER, '--mode', 'dressing-stills', '--job', job], { cwd: path.dirname(MODAL_RENDER), env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill(), 15 * 60_000);
    p.on('error', (e) => { clearTimeout(timer); fail(e); });
    p.on('close', (code) => { clearTimeout(timer); code === 0 ? done() : fail(new Error(`modal exited ${code}: ${out.slice(-400)}`)); });
  });
  const missing = stills.filter((s) => !fs.existsSync(s.file));
  if (missing.length) throw new Error(`Modal returned no picture for ${missing.map((s) => s.shot).join(', ')}`);
}

export async function buildDress(slug, { log = () => {}, pictures = true } = {}) {
  const dir = episodeDir(slug);
  const cozy = readJson(path.join(dir, 'cozy.json'));
  if (!cozy?.project) return { ok: false, errors: ['no sets yet: film_cozy first (cozy.json)'], warnings: [] };
  const cast = readJson(path.join(dir, 'cast.json'));
  if (!cast?.characters) return { ok: false, errors: ['no casting yet: film_cast first (cast.json)'], warnings: [] };
  const hab = readJson(path.join(dir, 'habillage.json'), { places: {} });
  const { errors, warnings } = checkHabillage(hab, cozy);
  const project = path.join(dir, cozy.project);
  const scenes = scenesOf(JSON.parse(fs.readFileSync(project, 'utf8')));
  // every role the sets cast needs a VRM
  for (const [place, sc] of Object.entries(cozy.scenes)) for (const role of Object.keys(sc.cast || {})) if (!cast.characters[role]) errors.push(`${place}: ${role} has no VRM — cast them (casting.json, film_cast)`);
  if (errors.length) return { ok: false, errors, warnings };

  const before = readJson(path.join(dir, 'dress.json'), { places: {} });
  const limit = hab.auto === false ? 0 : Number(hab.auto) || AUTO_LIMIT;
  const places = {}, previews = [], notes = [];
  fs.mkdirSync(path.join(dir, 'dressed'), { recursive: true });
  const order = Object.entries(cozy.scenes).sort((a, b) => a[1].index - b[1].index);
  for (const [place, sc] of order) if (!scenes[sc.index]) errors.push(`${place}: scene #${sc.index} is not in ${cozy.project} — run film_cozy again`);
  if (errors.length) return { ok: false, errors, warnings };
  // the places are dressed together: their time goes in the catalogues' answers (searches, downloads), not here
  const deps = await liveDeps();
  const dressedAll = await Promise.all(order.map(async ([place, sc]) => {
    const scene = scenes[sc.index], cfg = hab.places?.[place] || {};
    // the dressing depends on the set and the dresser's choices, not on the acting: an unchanged place is not dressed again
    const key = hashOf(scene.objects, scene.stage?.floor ?? null, cfg, limit);
    const dressedFile = path.join(dir, 'dressed', `${place}.json`);
    if (before.places?.[place]?.key === key && fs.existsSync(dressedFile)) {
      log(`${place}: unchanged`);
      return { key, dressedFile, dressed: readJson(dressedFile), pieces: before.places[place].pieces };
    }
    log(`${place}: dressing`);
    const s = await startDress(project, { deps, sceneIndex: sc.index });
    for (const [piece, v] of Object.entries(cfg.picks || {})) {
      const model = typeof v === 'string' ? v : v.model;
      try { await s.pick(piece, model, typeof v === 'object' ? { maxDeformation: v.maxDeformation, why: v.why } : {}); }
      catch (e) { errors.push(`places.${place}.picks.${piece}: ${e.message}`); }
    }
    if (limit) {
      const auto = await autoPick(s, { limit, skip: new Set(Object.keys(cfg.picks || {})), words: cfg.search || {} });
      if (auto.length) log(`${place}: auto-picked ${auto.length} piece(s)`);
    }
    const dressed = await s.write(dressedFile);
    return { key, dressedFile, dressed, pieces: s.pieces().map((p) => ({ piece: p.piece, model: p.model, modelId: p.modelId, status: p.status, deformation: p.deformation, reasons: p.reasons })) };
  }));
  for (const [i, [place, sc]] of order.entries()) {
    const { key, dressedFile, dressed, pieces } = dressedAll[i];
    // each CozyClay character becomes the VRM its role was cast, at the script's height
    const vrm = {}, roleOf = {};
    for (const [role, cc] of Object.entries(sc.cast || {})) { vrm[cc] = path.basename(cast.characters[role].file); roleOf[cc] = role; }
    const preview = previewData(project, dressed, { vrm, sceneIndex: sc.index });
    delete preview._deg;
    for (const c of preview.characters) {
      const role = roleOf[c.id];
      c.role = role ?? null;
      c.vrmScale = role ? cast.characters[role].scale ?? 1 : 1;
      if (!role) { c.vrm = null; warnings.push(`${place}: ${c.id} is in the CozyClay scene but no role of the script — left out`); }
    }
    const previewFile = path.join(dir, 'dressed', `${place}.preview.json`);
    fs.writeFileSync(previewFile, JSON.stringify(preview));
    previews.push({ place, file: previewFile, shots: preview.shots });
    const still = preview.characters.filter((c) => c.role && c.still).map((c) => c.role);
    if (still.length) notes.push(`${place}: ${still.join(', ')} stand still — no acting installed here (stage 3, jeu.json)`);
    places[place] = {
      key, dressed: path.relative(dir, dressedFile), preview: path.relative(dir, previewFile), kind: dressed.room?.kind, pieces,
      unresolved: (dressed.unresolved || []).map((u) => ({ piece: u.piece, why: u.why })),
      issues: (dressed.issues || []).map((i) => `${i.code}: ${i.message}`),
      warnings: (preview.warnings || []).slice(0, 8),
    };
  }
  if (errors.length) return { ok: false, errors, warnings };

  let images = [];
  if (pictures) {
    const outDir = path.join(dir, 'out', 'dress'); fs.mkdirSync(outDir, { recursive: true });
    const vrmDir = path.join(dir, 'vrm');
    const stills = stillsOf(previews, outDir, (cozy.shots || []).map((s) => s.shot));
    // on Modal's GPUs unless FILM_PICTURES=local; when Modal fails, here in software
    let made = false;
    if ((process.env.FILM_PICTURES || 'modal') === 'modal') {
      try { await shootModal(previews, stills, vrmDir, outDir, log); made = true; }
      catch (e) { log(`Modal: ${e.message.slice(0, 200)} — pictures made here instead`); }
    }
    try {
      if (!made) await shootLocal(previews, stills, vrmDir, log);
      const sheet = await withBrowser(async (browser) => contactSheet({ page: await browser.newPage() }, stills, cozy.aspect, path.join(dir, 'out', 'dress-shots.png')));
      images = [sheet].filter(Boolean).map((f) => path.relative(dir, f));
    } catch (e) { warnings.push(`no pictures: ${e.message.slice(0, 300)}`); }
  }
  writeJson(path.join(dir, 'dress.json'), { schema: 'whatif.dress.v1', places });
  markStage(slug, 'dress', {
    files: ['dress.json', ...Object.values(places).flatMap((p) => [p.dressed, p.preview]), ...images],
    inputs: hashOf(Object.values(places).map((p) => p.key), cast.characters),
    notes: [...warnings, ...notes],
  });
  return { ok: true, errors: [], warnings, notes, places, images };
}

export function report(r) {
  if (!r.ok) return [`NOT DRESSED — ${r.errors.length} error(s):`, ...r.errors.map((e) => `- ${e}`), ...(r.warnings?.length ? ['', 'warnings:', ...r.warnings.map((w) => `- ${w}`)] : [])].join('\n');
  const lines = [`OK — ${Object.keys(r.places).length} place(s) dressed`];
  for (const [place, p] of Object.entries(r.places)) {
    const ok = p.pieces.filter((x) => x.status === 'ok');
    lines.push(`${place} (${p.kind}): ${ok.length}/${p.pieces.length} pieces are real models`);
    const shapes = p.pieces.filter((x) => x.status !== 'ok');
    if (shapes.length) lines.push(`  still CozyClay shapes: ${grouped(shapes.map((x) => x.piece)).join(', ')}`);
    for (const x of shapes.filter((y) => !/_\d+$/.test(y.piece)).slice(0, 12)) lines.push(`    ${x.piece}: ${x.model ? `best "${x.model}" — ` : ''}${(x.reasons || []).join('; ') || 'no candidate'}`);
    for (const i of p.issues.slice(0, 5)) lines.push(`  issue: ${i}`);
    for (const w of p.warnings.slice(0, 4)) lines.push(`  note: ${w}`);
  }
  if (r.images?.length) lines.push(`picture: ${r.images.join(', ')} (every shot at its middle, dressed — look at it)`);
  lines.push(...(r.notes || []).map((n) => `note: ${n}`));
  if (r.warnings?.length) lines.push('', 'warnings:', ...r.warnings.map((w) => `- ${w}`));
  return lines.join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const [slug] = process.argv.slice(2);
  if (!slug) { console.error('usage: node film/dress.mjs <slug>'); process.exit(2); }
  buildDress(slug, { log: (m) => console.error(m) }).then((r) => { console.log(report(r)); process.exit(r.ok ? 0 : 1); }).catch((e) => { console.error(e.stack || e.message); process.exit(1); });
}
