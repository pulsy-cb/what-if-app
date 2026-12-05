// Stage 4 — the casting. The casting director writes casting.json: for each character of the script, a VRM — one of the
// library (data/characters, its catalog says who each is), one already made in the VRoid Character Studio service
// (:8787), or a new one from a recipe the service builds (gender, age, face, hair, outfit, build, drawn look). This
// stage gets each VRM into the episode (vrm/<who>.vrm), measures its stature, brings a generated one to the script's
// height (one regeneration at the right heightScale), and pictures the line-up: everyone side by side at their height.
//
//   node film/casting.mjs <slug>      → vrm/*.vrm, cast.json, out/casting.png
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { episodeDir, readJson, writeJson, markStage, hashOf } from './episode.mjs';
import { chromePath } from './cozy-editor.mjs';
import { jev, jevOn, jevImage, jevSpent } from './jev.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const STUDIO = path.resolve(here, '..');
export const vroidUrl = () => (process.env.VROID_STUDIO_URL || 'http://127.0.0.1:8787').replace(/\/$/, '');
export const libraryDir = () => path.resolve(process.env.WHATIF_CHARACTERS_DIR || (process.env.WHATIF_DATA ? path.join(process.env.WHATIF_DATA, 'characters') : path.join(STUDIO, '..', 'data', 'characters')));
const HS = { min: 75, max: 125 };
const TOLERANCE = 0.03;                                  // a stature within 3 % of the script's is the script's
const r3 = (v) => Math.round(v * 1000) / 1000;

/** the library's characters, as its catalog says them: [{ file, label, gender, description }] */
export function library() {
  const cat = readJson(path.join(libraryDir(), 'catalog.json'), { characters: [] });
  return (cat.characters || []).filter((c) => c.file && fs.existsSync(path.join(libraryDir(), c.file))).map((c) => ({ file: c.file, label: c.label, gender: c.gender, description: c.description }));
}

/** a VRM's stature in metres: its eyes' height and the skull above them (hair left out); else its head bone; else its box */
export function statureOf(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.toString('utf8', 0, 4) !== 'glTF') throw new Error('not a VRM (GLB) file');
  const json = JSON.parse(buf.toString('utf8', 20, 20 + buf.readUInt32LE(12)));
  const nodes = json.nodes || [], world = new Map();
  const visit = (i, parent) => {
    const n = nodes[i];
    if (!n) return;
    const m = n.matrix ? new THREE.Matrix4().fromArray(n.matrix) : new THREE.Matrix4().compose(new THREE.Vector3(...(n.translation || [0, 0, 0])), new THREE.Quaternion(...(n.rotation || [0, 0, 0, 1])), new THREE.Vector3(...(n.scale || [1, 1, 1])));
    const w = parent.clone().multiply(m);
    world.set(i, w);
    for (const c of n.children || []) visit(c, w);
  };
  for (const r of json.scenes?.[json.scene ?? 0]?.nodes || []) visit(r, new THREE.Matrix4());
  const vrm1 = json.extensions?.VRMC_vrm?.humanoid?.humanBones || {};
  const vrm0 = Object.fromEntries((json.extensions?.VRM?.humanoid?.humanBones || []).map((b) => [b.bone, { node: b.node }]));
  const bones = Object.keys(vrm1).length ? vrm1 : vrm0;
  const y = (b) => (bones[b] && world.has(bones[b].node) ? new THREE.Vector3().setFromMatrixPosition(world.get(bones[b].node)).y : null);
  const eyes = [y('leftEye'), y('rightEye')].filter((v) => v != null);
  if (eyes.length) return r3((eyes.reduce((a, b) => a + b) / eyes.length) * 1.07);
  if (y('head') != null) return r3(y('head') + 0.18);
  throw new Error('the VRM has no humanoid head');
}

/** casting.json checked against the script: { errors, warnings } */
export function checkCasting(casting, script, lib = library()) {
  const errors = [], warnings = [], E = (m) => errors.push(m);
  const C = casting?.cast;
  if (!C || typeof C !== 'object') return { errors: ['casting.json: { "cast": { "<who>": { "library": "<file.vrm>" } | { "service": "<id>" } | { "recipe": { ... } } } }'], warnings };
  for (const who of script.cast || []) if (!C[who.id]) E(`cast.${who.id} (${who.name || who.id}): nobody cast`);
  for (const [id, e] of Object.entries(C)) {
    const at = `cast.${id}`, who = (script.cast || []).find((c) => c.id === id);
    if (!who) { E(`${at}: not in the script's cast (${(script.cast || []).map((c) => c.id).join(', ')})`); continue; }
    const kinds = ['library', 'service', 'recipe'].filter((k) => e?.[k] != null);
    if (kinds.length !== 1) { E(`${at}: one of library (a file of the library), service (an id of :8787) or recipe`); continue; }
    if (e.library && !lib.some((l) => l.file === e.library)) E(`${at}.library: "${e.library}" is not in the library (film_cast { library: true } lists it)`);
    if (e.recipe) {
      if (typeof e.recipe !== 'object') E(`${at}.recipe: the service's recipe object`);
      else if (!['male', 'female'].includes(e.recipe.gender)) E(`${at}.recipe.gender: "male" or "female"`);
    }
    if (!(who.heightM > 0)) warnings.push(`${id}: the script gives no heightM — the VRM keeps its own`);
  }
  // the same VRM for two people reads as one person
  const seen = new Map();
  for (const [id, e] of Object.entries(C)) { const k = e?.library || e?.service; if (!k) continue; if (seen.has(k)) E(`cast.${id}: ${k} plays ${seen.get(k)} already`); seen.set(k, id); }
  return { errors, warnings };
}

/** the heightScale that brings a stature measured at `hs` to `target` (the service scales the whole body) */
export const heightScaleFor = (hs, measured, target) => Math.round(Math.min(HS.max, Math.max(HS.min, (hs || 100) * (target / measured))) * 10) / 10;

async function vroid(method, url, body) {
  let res;
  try {
    res = await fetch(vroidUrl() + url, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(600_000) });
  } catch (e) { throw new Error(`the VRoid Character Studio service is not answering at ${vroidUrl()} (${e.message})`); }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    if (/Target crashed|Target closed|Session closed/i.test(text)) throw new Error(`the VRoid Character Studio service's browser has crashed (${text.slice(0, 120)}): restart its container (docker restart vroid-character-studio) and run again`);
    throw new Error(`VRoid ${method} ${url}: ${res.status} ${text.slice(0, 300)}`);
  }
  return /json/.test(res.headers.get('content-type') || '') ? res.json() : Buffer.from(await res.arrayBuffer());
}

/** the line-up: everyone at their stature, side by side before a height scale, front, in headless Chrome */
async function lineup(people, file) {
  const chrome = chromePath();
  if (!chrome || !people.length) return null;
  const nm = path.join(STUDIO, 'node_modules');
  const PAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#20242c">
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/","@pixiv/three-vrm":"/vrm/three-vrm.module.js"}}</script>
<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
const people = await (await fetch('/people.json')).json();
const gap = 0.75, W = Math.max(640, people.length * 230), H = 760, tall = Math.max(2, ...people.map((p) => p.heightM || p.statureM)) + 0.15;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); renderer.setSize(W, H);
const scene = new THREE.Scene(); scene.background = new THREE.Color('#20242c');
scene.add(new THREE.HemisphereLight(0xffffff, 0x445066, 2.2)); const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(1, 3, 4); scene.add(sun);
// a frame as wide as the picture's proportion, the scale's numbers in its left margin
const h = tall + 0.2, w = Math.max(h * (W / H), people.length * gap + 0.6), cam = new THREE.OrthographicCamera(-w / 2 - 0.15, w / 2 - 0.15, tall, -0.2, 0.1, 50);
cam.position.set(0, 0, 10); cam.lookAt(0, 0, 0);
// the height scale: a line every 10 cm, numbered every 50
for (let y = 0; y <= tall; y += 0.1) { const strong = Math.round(y * 10) % 5 === 0; const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(cam.left, y, -1), new THREE.Vector3(cam.right, y, -1)]); scene.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: strong ? 0x56607a : 0x323949 }))); }
const loader = new GLTFLoader().register((p) => new VRMLoaderPlugin(p));
for (const [i, p] of people.entries()) {
  const gltf = await loader.loadAsync('/vrm-file/' + encodeURIComponent(p.file)); const vrm = gltf.userData.vrm;
  VRMUtils.rotateVRM0(vrm);
  const k = p.scale || 1; vrm.scene.scale.setScalar(k);
  // arms down from the T-pose: the line-up reads as people
  for (const [b, z] of [['leftUpperArm', -1.2], ['rightUpperArm', 1.2]]) { const n = vrm.humanoid.getNormalizedBoneNode(b); if (n) n.rotation.z = z; }
  vrm.update(0);
  vrm.scene.position.x = (i - (people.length - 1) / 2) * gap; scene.add(vrm.scene);
  p.x = vrm.scene.position.x;
}
renderer.render(scene, cam);
// a row of portraits above (the age, the face, the hair read there), then the line-up
const P = Math.min(220, Math.floor(W / people.length)), top = P + 24;
const out = document.createElement('canvas'); out.width = W; out.height = H + top; const g = out.getContext('2d');
g.fillStyle = '#20242c'; g.fillRect(0, 0, W, H + top);
g.drawImage(renderer.domElement, 0, top);
const shot = document.createElement('canvas'); shot.width = P; shot.height = P;
for (const [i, p] of people.entries()) {
  const k = p.scale || 1, headTop = p.statureM * k, half = 0.17 * k;
  const pc = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 50); pc.position.set(p.x, headTop - 0.13 * k, 10); pc.lookAt(p.x, headTop - 0.13 * k, 0);
  renderer.setSize(P, P); renderer.render(scene, pc);
  shot.getContext('2d').drawImage(renderer.domElement, 0, 0);
  const x0 = (W - people.length * P) / 2 + i * P;
  g.drawImage(shot, x0, 0); g.fillStyle = '#e8ecf4'; g.font = '12px sans-serif'; g.textAlign = 'center'; g.fillText(p.name + (p.age ? ', ' + p.age + ' ans' : ''), x0 + P / 2, P + 16); g.textAlign = 'left';
}
g.translate(0, top);
const px = (x, y) => [((x - cam.left) / (cam.right - cam.left)) * W, H - ((y - cam.bottom) / (cam.top - cam.bottom)) * H];
g.font = '13px sans-serif'; g.fillStyle = '#aab3c5';
for (let y = 0.5; y <= tall; y += 0.5) { const [, yy] = px(0, y); g.fillText(y.toFixed(1) + ' m', 6, yy - 3); }
for (const p of people) {
  const target = p.heightM || p.statureM, [x, ty] = px(p.x, target), [, sy] = px(p.x, p.statureM * (p.scale || 1));
  g.strokeStyle = '#ffcc4d'; g.setLineDash([5, 4]); g.beginPath(); g.moveTo(x - 60, ty); g.lineTo(x + 60, ty); g.stroke(); g.setLineDash([]);
  g.fillStyle = '#ffffff'; g.font = 'bold 14px sans-serif'; g.textAlign = 'center'; g.fillText(p.name, x, H - 26);
  g.font = '12px sans-serif'; g.fillStyle = '#c8d0e0'; g.fillText((p.statureM * (p.scale || 1)).toFixed(2) + ' m' + (p.heightM ? ' / ' + p.heightM.toFixed(2) : ''), x, H - 10);
  g.textAlign = 'left';
}
g.setTransform(1, 0, 0, 1, 0, 0);
// each person alone, face and full length, large enough for Jev to look at (280 px a side at least)
const solo = [];
for (const p of people) {
  const k = p.scale || 1, headTop = p.statureM * k, half = 0.2 * k, tallK = headTop / 2 + 0.06;
  const fc = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 50); fc.position.set(p.x, headTop - 0.15 * k, 10); fc.lookAt(p.x, headTop - 0.15 * k, 0);
  renderer.setSize(320, 320); renderer.render(scene, fc); const face = renderer.domElement.toDataURL('image/jpeg', 0.9);
  const bc = new THREE.OrthographicCamera(-tallK / 2, tallK / 2, tallK, -tallK, 0.1, 50); bc.position.set(p.x, headTop / 2, 10); bc.lookAt(p.x, headTop / 2, 0);
  renderer.setSize(320, 640); renderer.render(scene, bc); const body = renderer.domElement.toDataURL('image/jpeg', 0.9);
  solo.push({ face, body });
}
window.__solo = solo;
window.__png = out.toDataURL('image/png');
</script></body></html>`;
  const files = new Map(people.map((p) => [p.file, p.path]));
  const server = http.createServer((req, res) => {
    const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const send = (f, type) => { res.writeHead(200, { 'content-type': type }); fs.createReadStream(f).pipe(res); };
    if (u === '/people.json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(people.map(({ path: _p, ...rest }) => rest))); }
    if (u.startsWith('/vrm-file/') && files.has(u.slice(10))) return send(files.get(u.slice(10)), 'model/gltf-binary');
    const under = (root, rel) => { const f = path.join(root, path.normalize(rel).replace(/^(\.\.[/\\])+/, '')); return f.startsWith(root) && fs.existsSync(f) ? f : null; };
    let f;
    if (u.startsWith('/three/') && (f = under(path.join(nm, 'three'), u.slice(7)))) return send(f, 'text/javascript');
    if (u.startsWith('/vrm/') && (f = under(path.join(nm, '@pixiv/three-vrm/lib'), u.slice(5)))) return send(f, 'text/javascript');
    res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { default: puppeteer } = await import('puppeteer-core');
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction('window.__png || null', { timeout: 180_000 }).catch(() => { throw new Error(`line-up failed: ${errors.join('; ') || 'timeout'}`); });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from((await page.evaluate('window.__png')).split(',')[1], 'base64'));
    const solo = await page.evaluate('window.__solo || []'), soloDir = path.join(path.dirname(file), 'casting');
    fs.mkdirSync(soloDir, { recursive: true });
    people.forEach((p, i) => { if (!solo[i]) return; for (const k of ['face', 'body']) fs.writeFileSync(path.join(soloDir, `${p.file.replace(/\.vrm$/, '')}-${k}.jpg`), Buffer.from(solo[i][k].split(',')[1], 'base64')); });
    return file;
  } finally {
    await browser.close();
    server.close();
  }
}

export const AGE_BANDS = { child: [0, 12], teen: [13, 17], young_adult: [18, 29], adult: [30, 44], middle_aged: [45, 64], elderly: [65, 120] };
export const bandOf = (age) => Object.entries(AGE_BANDS).find(([, [a, b]]) => age >= a && age <= b)?.[0] ?? null;

/** what Jev sees in one cast member's pictures: { age (band), ageP, outfit (0..1: wears what the script says) } or null */
async function lookOf(w, soloDir) {
  const face = path.join(soloDir, `${w.id}-face.jpg`), body = path.join(soloDir, `${w.id}-body.jpg`);
  if (!fs.existsSync(face) || !fs.existsSync(body)) return null;
  const criteria = Object.fromEntries(Object.keys(AGE_BANDS).map((k) => [k, `looks ${k.replace('_', ' ')} (${AGE_BANDS[k].join('–')} years)`]));
  const qs = { age: { type: 'choice', instructions: 'How old does this anime-style 3D character look, from the face [face] and the whole body [body]?', criteria } };
  if (w.look?.outfit) qs.outfit = { type: 'noul', instructions: `The character [body] wears this outfit: ${w.look.outfit}` };
  const a = await jev({ character: w.role || w.name || w.id, face: 'face', body: 'body' }, qs, { images: [jevImage(face, 'face'), jevImage(body, 'body')] });
  if (!a) return null;
  return { age: a.age?.choice ?? null, ageP: a.age?.confidence ?? null, ...(a.outfit ? { outfit: a.outfit.noul } : {}) };
}

/** the warnings a look gives against the script: an age two bands off, an outfit that is not the one written */
export function castWarnings(w, l) {
  const out = [], bands = Object.keys(AGE_BANDS), want = w.age != null ? bandOf(w.age) : null;
  if (want && l.age && Math.abs(bands.indexOf(want) - bands.indexOf(l.age)) >= 2 && (l.ageP ?? 1) >= 0.4) out.push(`${w.id}: looks ${l.age.replace('_', ' ')} for ${w.age} years (Jev) — cast an older/younger face, or another VRM`);
  if (w.look?.outfit && l.outfit != null && l.outfit < 0.3) out.push(`${w.id}: does not wear « ${w.look.outfit} » (Jev ${l.outfit.toFixed(2)}) — choose clothes closer to the script in casting.json`);
  return out;
}

const hashRecipe = (r) => crypto.createHash('sha1').update(JSON.stringify(r)).digest('hex').slice(0, 12);

export async function buildCasting(slug, { log = () => {}, pictures = true } = {}) {
  const dir = episodeDir(slug);
  const script = readJson(path.join(dir, 'tournage.json'));
  if (!script) return { ok: false, errors: ['run the script stage first'], warnings: [] };
  const casting = readJson(path.join(dir, 'casting.json'));
  if (!casting) return { ok: false, errors: ['no casting.json: cast each character first'], warnings: [] };
  const { errors, warnings } = checkCasting(casting, script);
  if (errors.length) return { ok: false, errors, warnings };
  const before = readJson(path.join(dir, 'cast.json'), { characters: {} });
  const vrmDir = path.join(dir, 'vrm');
  fs.mkdirSync(vrmDir, { recursive: true });
  const out = {}, notes = [];
  for (const who of script.cast) {
    const e = casting.cast[who.id], file = path.join(vrmDir, `${who.id}.vrm`), rel = path.relative(dir, file);
    const target = who.heightM > 0 ? who.heightM : null;
    let entry;
    if (e.library) {
      fs.copyFileSync(path.join(libraryDir(), e.library), file);
      entry = { source: 'library', library: e.library };
    } else if (e.service) {
      log(`${who.id}: VRoid ${e.service}`);
      fs.writeFileSync(file, await vroid('GET', `/api/characters/${encodeURIComponent(e.service)}/download.vrm`));
      entry = { source: 'service', serviceId: e.service };
    } else {
      const was = before.characters?.[who.id];
      const key = hashRecipe({ recipe: e.recipe, target });
      if (was?.recipeHash === key && fs.existsSync(file)) { out[who.id] = was; log(`${who.id}: unchanged`); continue; }
      // the service builds it; then once more at the heightScale that gives the script's height
      log(`${who.id}: generating`);
      const recipe = { schemaVersion: 2, ...e.recipe };
      const made = await vroid('POST', '/api/characters', { name: `${slug}_${who.id}`.replace(/[^A-Za-z0-9_-]+/g, '_'), formats: ['vrm'], previews: true, recipe });
      let buf = await vroid('GET', `/api/characters/${encodeURIComponent(made.id)}/download.vrm`);
      const hs = recipe.proportions?.heightScale ?? 100;
      const first = statureOf(buf);
      if (target && Math.abs(first - target) / target > TOLERANCE) {
        const hs2 = heightScaleFor(hs, first, target);
        if (hs2 !== hs) {
          log(`${who.id}: ${first} m at heightScale ${hs} → ${hs2}`);
          await vroid('PATCH', `/api/characters/${encodeURIComponent(made.id)}`, { patch: { proportions: { heightScale: hs2 } } });
          buf = await vroid('GET', `/api/characters/${encodeURIComponent(made.id)}/download.vrm`);
        }
      }
      fs.writeFileSync(file, buf);
      entry = { source: 'recipe', serviceId: made.id, recipeHash: key, ...(made.warnings?.length ? { serviceWarnings: made.warnings } : {}) };
    }
    const statureM = statureOf(fs.readFileSync(file));
    // what is left between the VRM and the script's height is the scale the dressing gives it
    const scale = target ? r3(target / statureM) : 1;
    if (Math.abs(scale - 1) > TOLERANCE) notes.push(`${who.id}: the VRM stands ${statureM} m for ${target} m — scaled ×${scale} when dressed${entry.source === 'recipe' ? ' (heightScale reached its limit)' : ''}`);
    if (scale < 0.85 || scale > 1.15) warnings.push(`${who.id}: ×${scale} changes the body a lot — cast someone closer to ${target} m`);
    out[who.id] = { name: who.name || who.id, file: rel, ...entry, heightM: target, statureM, scale };
  }
  let image = null;
  if (pictures) {
    try { image = await lineup(script.cast.map((w) => ({ name: w.name || w.id, age: w.age, file: `${w.id}.vrm`, path: path.join(dir, out[w.id].file), heightM: out[w.id].heightM, statureM: out[w.id].statureM, scale: out[w.id].scale })), path.join(dir, 'out', 'casting.png')); }
    catch (e) { warnings.push(`no line-up picture: ${e.message.slice(0, 200)}`); }
  }
  // Jev looks at each one alone: the age they show, and whether they wear what the script says
  if (image && jevOn()) {
    const looks = await Promise.all(script.cast.map((w) => lookOf(w, path.join(dir, 'out', 'casting'))));
    for (const [i, w] of script.cast.entries()) {
      const l = looks[i]; if (!l) continue;
      out[w.id].looks = l;
      warnings.push(...castWarnings(w, l));
    }
    notes.push(`Jev: ${jevSpent()} input tokens`);
  }
  writeJson(path.join(dir, 'cast.json'), { schema: 'whatif.cast.v1', characters: out });
  const images = image ? [path.relative(dir, image)] : [];
  markStage(slug, 'cast', { files: ['cast.json', ...Object.values(out).map((c) => c.file), ...images], inputs: hashOf(casting, script.cast), notes: [...warnings, ...notes] });
  return { ok: true, errors: [], warnings, notes, cast: out, images };
}

export function report(r) {
  if (!r.ok) return [`NOT CAST — ${r.errors.length} error(s):`, ...r.errors.map((e) => `- ${e}`), ...(r.warnings?.length ? ['', 'warnings:', ...r.warnings.map((w) => `- ${w}`)] : [])].join('\n');
  return [
    `OK — ${Object.keys(r.cast).length} VRM in the episode`,
    ...Object.entries(r.cast).map(([id, c]) => `  ${id} (${c.name}): ${c.source === 'library' ? c.library : c.source === 'service' ? `VRoid ${c.serviceId}` : `made by VRoid (${c.serviceId})`}, ${c.statureM} m${c.heightM ? ` for ${c.heightM} m` : ''}${c.scale !== 1 ? `, ×${c.scale}` : ''}`),
    ...(r.images?.length ? [`picture: ${r.images.join(', ')} (everyone at their height; the dashed line is the script's height)`] : []),
    ...(r.notes?.length ? r.notes.map((n) => `note: ${n}`) : []),
    ...(r.warnings?.length ? ['', 'warnings:', ...r.warnings.map((w) => `- ${w}`)] : []),
  ].join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const [slug] = process.argv.slice(2);
  if (!slug) { console.error('usage: node film/casting.mjs <slug>'); process.exit(2); }
  buildCasting(slug, { log: (m) => console.error(m) }).then((r) => { console.log(report(r)); process.exit(r.ok ? 0 : 1); }).catch((e) => { console.error(e.stack || e.message); process.exit(1); });
}
