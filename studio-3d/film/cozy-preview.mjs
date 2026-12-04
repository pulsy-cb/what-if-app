// A look at stage 2 without opening CozyClay: every shot as its camera key sees the blocked set (boxes in their colours,
// each character a capsule at their height with a nose where they face), and a plan of each place from above with the
// cameras. Drawn from the saved .cclayproject in headless Chrome.
//
//   node film/cozy-preview.mjs <slug>      → episodes/<slug>/out/cozy-preview.png
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { episodeDir, readJson } from './episode.mjs';
import { RIG_STAND_M } from './cozy.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const THREE = path.resolve(here, '..', 'node_modules', 'three', 'build', 'three.module.js');
import { chromePath } from './cozy-editor.mjs';
const CHROME = chromePath();

const PAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#111"><script type="importmap">{"imports":{"three":"/three.js"}}</script>
<script type="module">
import * as THREE from 'three';
const data = await (await fetch('/data.json')).json();
const W = data.aspect === '16:9' ? 480 : 270, H = data.aspect === '16:9' ? 270 : 480, PW = 360, LABEL = 22;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
const D = Math.PI / 180;
function sceneOf(sc, seated = {}) {
  const s = new THREE.Scene(); s.background = new THREE.Color('#1d2230');
  s.add(new THREE.HemisphereLight(0xffffff, 0x555566, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(3, 6, 4); s.add(sun);
  for (const o of sc.objects) {
    if (o.hidden) continue;
    const k = [o.scaleX ?? 1, o.scaleY ?? 1, o.scaleZ ?? 1];
    let g, y = 0.5;
    if (o.renderer === 'plane') { g = new THREE.BoxGeometry(2, 0.01, 2); y = 0.005; }
    else if (o.renderer === 'cylinder') g = new THREE.CylinderGeometry(0.5, 0.5, 1, 20);
    else if (o.renderer === 'cone') g = new THREE.ConeGeometry(0.5, 1, 20);
    else if (o.renderer === 'sphere') g = new THREE.SphereGeometry(0.5, 20, 14);
    else if (o.renderer === 'capsule') { g = new THREE.CapsuleGeometry(0.35, 0.7, 6, 12); y = 0.7; }
    else g = new THREE.BoxGeometry(1, 1, 1);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: o.color || '#aaaaaa', roughness: 0.8, side: THREE.DoubleSide }));
    const pivot = new THREE.Group(); pivot.position.set(o.x, o.y || 0, o.z); pivot.rotation.set((o.rotX || 0) * D, (o.rot || 0) * D, (o.rotZ || 0) * D, 'XYZ');
    m.scale.set(...k); m.position.y = y * k[1]; pivot.add(m); s.add(pivot);
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35 })); e.scale.copy(m.scale); e.position.copy(m.position); pivot.add(e);
  }
  for (const c of sc.stage.characters) {
    const h = ${RIG_STAND_M} * (c.scale || 1), r = 0.17 * (c.scale || 1);
    const body = new THREE.Group(); body.position.set(c.x, c.y || 0, c.z); body.rotation.y = (c.rot || 0) * D;
    const mat = new THREE.MeshStandardMaterial({ color: c.color || '#f2c14e', roughness: 0.6 });
    // standing, or seated on its seat (hips just above it, thighs forward) as stage 3 will pose it
    const seat = seated[c.id], hips = seat == null ? h * 0.52 : seat + 0.08, headY = hips + h * 0.4;
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(0.05, headY - h * 0.07 - hips - 2 * r), 6, 12), mat); torso.position.y = (hips + headY - h * 0.07) / 2; body.add(torso);
    if (seat == null) { const legs = new THREE.Mesh(new THREE.CapsuleGeometry(r * 0.8, hips - 2 * r, 6, 12), mat); legs.position.y = hips / 2; body.add(legs); }
    else { const thighs = new THREE.Mesh(new THREE.BoxGeometry(2 * r, 0.14, 0.45), mat); thighs.position.set(0, hips, 0.22); body.add(thighs); const shins = new THREE.Mesh(new THREE.BoxGeometry(2 * r, hips, 0.12), mat); shins.position.set(0, hips / 2, 0.42); body.add(shins); }
    const head = new THREE.Mesh(new THREE.SphereGeometry(h * 0.065, 16, 12), mat); head.position.y = headY; body.add(head);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.14, 10), new THREE.MeshStandardMaterial({ color: '#e0453a' })); nose.rotation.x = Math.PI / 2; nose.position.set(0, headY, h * 0.065 + 0.05); body.add(nose);
    s.add(body);
  }
  return s;
}
const shots = data.plans ? [] : data.shots, cols = data.plans ? Math.min(3, data.scenes.length) : Math.max(4, Math.min(7, data.shots.length));
const out = document.createElement('canvas');
const rows = Math.ceil(shots.length / cols), perRow = data.plans ? cols : Math.floor(cols * W / PW), planRows = Math.ceil(data.scenes.length / perRow);
out.width = data.plans ? cols * PW : cols * W; out.height = rows * (H + LABEL) + planRows * (PW + LABEL);
const ctx = out.getContext('2d'); ctx.fillStyle = '#111'; ctx.fillRect(0, 0, out.width, out.height);
const scenes = data.scenes.map((sc, i) => sceneOf(sc, data.seated[i]));
const sets = data.scenes.map((sc, i) => sceneOf({ ...sc, objects: sc.objects.filter((o) => !(data.shell[i] || []).includes(o.id)) }, data.seated[i]));
renderer.setSize(W, H);
shots.forEach((s, i) => {
  const sc = data.scenes[s.sceneIndex], key = sc.shotDocument.shots.find((x) => x.name === s.shot).cameraKeys[0].framing;
  const cam = new THREE.PerspectiveCamera(key.fovDeg, W / H, 0.03, 300);
  cam.position.set(key.pos.x, key.pos.y, key.pos.z); cam.rotation.set(key.pitch, key.yaw, 0, 'YXZ');
  renderer.render(scenes[s.sceneIndex], cam);
  const x = (i % cols) * W, y = Math.floor(i / cols) * (H + LABEL);
  ctx.drawImage(renderer.domElement, x, y + LABEL);
  ctx.fillStyle = '#fff'; ctx.font = '13px sans-serif'; ctx.fillText(s.shot + ' · ' + s.scene + ' · ' + s.what, x + 4, y + 15);
});
renderer.setSize(PW, PW);
data.scenes.forEach((sc, i) => {
  // from above, without the ceiling and what closes the world around the set
  const s = sets[i], b = new THREE.Box3();
  for (const o of sc.objects) if (o.renderer === 'plane' && !(data.shell[i] || []).includes(o.id)) b.expandByPoint(new THREE.Vector3(o.x - (o.scaleX || 1), 0, o.z - (o.scaleZ || 1))).expandByPoint(new THREE.Vector3(o.x + (o.scaleX || 1), 0, o.z + (o.scaleZ || 1)));
  const half = Math.max(b.max.x - b.min.x, b.max.z - b.min.z, 4) / 2 + 0.6, cx = (b.max.x + b.min.x) / 2 || 0, cz = (b.max.z + b.min.z) / 2 || 0;
  const cam = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 100); cam.position.set(cx, 40, cz); cam.up.set(0, 0, -1); cam.lookAt(cx, 0, cz);
  const marks = new THREE.Group();
  for (const sh of sc.shotDocument.shots) {
    const k = sh.cameraKeys[0].framing, dir = new THREE.Vector3(-Math.sin(k.yaw), 0, -Math.cos(k.yaw));
    marks.add(new THREE.ArrowHelper(dir, new THREE.Vector3(k.pos.x, 30, k.pos.z), 0.6, 0x3dd5ff, 0.2, 0.15));
  }
  s.add(marks); renderer.render(s, cam); s.remove(marks);
  const per = perRow, x = (i % per) * PW, y = rows * (H + LABEL) + Math.floor(i / per) * (PW + LABEL);
  ctx.drawImage(renderer.domElement, x, y + LABEL);
  ctx.fillStyle = '#fff'; ctx.font = '13px sans-serif'; ctx.fillText('plan de ' + sc.name + ' (fond en haut, caméras en bleu)', x + 4, y + 15);
  // the shot names next to their cameras
  ctx.fillStyle = '#3dd5ff'; ctx.font = '11px sans-serif';
  for (const sh of sc.shotDocument.shots) {
    const k = sh.cameraKeys[0].framing, px = x + ((k.pos.x - cx + half) / (2 * half)) * PW, pz = y + LABEL + ((k.pos.z - cz + half) / (2 * half)) * PW;
    ctx.fillText(sh.name, px + 4, pz - 4);
  }
});
window.__png = out.toDataURL('image/png');
</script></body></html>`;

/** the plans alone: each place from above with its cameras → out/cozy-plan.png */
export const planCozy = (slug) => previewCozy(slug, { plans: true });

export async function previewCozy(slug, { plans = false } = {}) {
  const dir = episodeDir(slug), cozy = readJson(path.join(dir, 'cozy.json'));
  if (!cozy) throw new Error('no cozy.json: build the sets first (film/cozy.mjs)');
  const project = readJson(path.join(dir, cozy.project)), timed = readJson(path.join(dir, 'shots.json'));
  const what = Object.fromEntries((timed?.shots || []).map((s) => [s.id, `${s.size} ${s.angle}${s.view ? ' ' + s.view : ''}`]));
  const seated = [], shell = [];
  for (const sc of Object.values(cozy.scenes)) { seated[sc.index] = sc.seated || {}; shell[sc.index] = (sc.objects || []).filter((o) => o.shell).map((o) => o.id); }
  const data = { plans, aspect: cozy.aspect, seated, shell, scenes: project.scenes.scenes, shots: cozy.shots.map((s) => ({ ...s, what: what[s.shot] || '' })) };
  const server = http.createServer((req, res) => {
    if (req.url === '/three.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(fs.readFileSync(THREE)); }
    const lib = path.join(path.dirname(THREE), path.basename(req.url));          // three's module imports its siblings (three.core.js)
    if (/^\/[\w.-]+\.js$/.test(req.url) && fs.existsSync(lib)) { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(fs.readFileSync(lib)); }
    if (req.url === '/data.json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(data)); }
    res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { default: puppeteer } = await import('puppeteer-core');
  if (!CHROME) throw new Error('no Chrome found (set CHROME_PATH)');
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('requestfailed', (r) => errors.push(`${r.url()} ${r.failure()?.errorText}`));
    await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction('window.__png || null', { timeout: 60_000 }).catch(() => { throw new Error(`preview failed: ${errors.join('; ') || 'timeout'}`); });
    const png = await page.evaluate('window.__png');
    const file = path.join(dir, 'out', plans ? 'cozy-plan.png' : 'cozy-preview.png');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(png.split(',')[1], 'base64'));
    return file;
  } finally {
    await browser.close();
    server.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const [slug] = process.argv.slice(2);
  if (!slug) { console.error('usage: node film/cozy-preview.mjs <slug>'); process.exit(2); }
  previewCozy(slug).then((f) => console.log(f)).catch((e) => { console.error(e.message); process.exit(1); });
}
