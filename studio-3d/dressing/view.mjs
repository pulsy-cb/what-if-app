// Step 2: a browser viewer for the dressing layer. Shows the scene sheet as boxes (what CozyClay drew), grouped and
// labelled, with the door opening, its hinge and the contact heights. Later steps add the real models and the front arrows
// on top of the same page (layers).
//   node studio-3d/dressing/view.mjs <project.cclayproject> [--port 3107]
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCozyClayScene } from './read-scene.mjs';
import { orientSheet } from './orient.mjs';
import { dressRoom } from './room.mjs';
import { placeScene } from './place.mjs';
import { settleScene } from './settle.mjs';
import { loadIndex } from './polyfork-index.mjs';
import { creditsFor } from './glb.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
import { POLYPIZZA_MODELS_DIR } from '../src/polypizza-registry.mjs';
const THREE_ROOT = path.resolve(here, '../node_modules/three');
const POLYFORK = path.resolve(here, '../polyfork');
const args = process.argv.slice(2);
const flagged = new Set(['--port', '--picks']);
const project = args.find((a, i) => !a.startsWith('--') && !flagged.has(args[i - 1]));
const picksFile = args.includes('--picks') ? args[args.indexOf('--picks') + 1] : null;   // { group: modelId | { model, maxDeformation, why } }
const port = Number(args[args.indexOf('--port') + 1]) || 3107;
if (!project) { console.error('usage: view.mjs <project.cclayproject> [--port N] [--picks picks.json]'); process.exit(1); }

const PAGE = fs.readFileSync(path.join(here, 'viewer.html'), 'utf8');
const MIME = { '.js': 'text/javascript', '.html': 'text/html', '.json': 'application/json' };
http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(PAGE); }
  if (url === '/sheet.json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(orientSheet(readCozyClayScene(project)))); } // re-read each time: edit in CozyClay, refresh
  if (url === '/dressed.json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(dressRoom(orientSheet(readCozyClayScene(project))))); }
  if (/^\/polyfork\/[a-z0-9-]+\.mjs$/.test(url) && fs.existsSync(path.join(POLYFORK, url.slice(10)))) { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(fs.readFileSync(path.join(POLYFORK, url.slice(10)))); }
  if (/^\/polypizza\/[A-Za-z0-9_-]{6,40}\.glb$/.test(url) && fs.existsSync(path.join(POLYPIZZA_MODELS_DIR, url.slice(11)))) { res.writeHead(200, { 'content-type': 'model/gltf-binary' }); return res.end(fs.readFileSync(path.join(POLYPIZZA_MODELS_DIR, url.slice(11)))); }
  if (url === '/placements.json') {
    const tol = Math.min(1, Math.max(0.05, Number(new URL(req.url, 'http://x').searchParams.get('tol')) || 0.12));
    const sheet = orientSheet(readCozyClayScene(project));
    const idx = loadIndex(); placeScene(sheet, idx, { maxDeformation: tol, picks: picksFile ? JSON.parse(fs.readFileSync(picksFile, 'utf8')) : {} }).then(async (run) => ({ ...(await settleScene(sheet, run)), credits: creditsFor(run, idx) })).then((s) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ tol, ...s })); }).catch((e) => { res.writeHead(500); res.end(String(e.message)); });
    return;
  }
  if (url === '/hdr-maps.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(fs.readFileSync(path.join(here, 'hdr-maps.js'))); }
  if (url === '/dressed.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(fs.readFileSync(path.join(here, 'dressed.js'))); }
  if (url.startsWith('/three/')) {
    const f = path.resolve(THREE_ROOT, '.' + url.slice(6));
    if (f.startsWith(THREE_ROOT) && fs.existsSync(f) && fs.statSync(f).isFile()) { res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); return res.end(fs.readFileSync(f)); }
  }
  res.writeHead(404); res.end('not found');
}).listen(port, '127.0.0.1', () => console.log(`dressing viewer: http://127.0.0.1:${port}/`));
