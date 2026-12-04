// Serves the preview: the dressed room, the characters playing their retargeted CozyClay takes, the CozyClay cuts.
//   node play.mjs <preview.json> [--port 3109] [--characters <dir of VRMs>]      (preview.json from preview-data.mjs)
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { POLYPIZZA_MODELS_DIR } from './polypizza-registry.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const STUDIO = path.resolve(here, '..');
const args = process.argv.slice(2);
// the VRMs it may load: the studio's library, or an episode's own cast (--characters <dir>)
const CHARS = path.resolve(args.includes('--characters') ? args[args.indexOf('--characters') + 1] : path.resolve(STUDIO, '../data/characters'));
// several previews (one per scene of a multi-scene project) play one after the other: /?s=1 is the second
const files = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--port' && args[i - 1] !== '--characters'), file = files[0];
const port = Number(args[args.indexOf('--port') + 1]) || 3109;
if (!file) { console.error('usage: play.mjs <preview.json> [more previews…] [--port N]'); process.exit(1); }
const MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.json': 'application/json' };
const send = (res, f, type) => { res.writeHead(200, { 'content-type': type || MIME[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f)); };
const under = (root, rel) => { const f = path.resolve(root, '.' + rel); return f.startsWith(root + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile() ? f : null; };
http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]); let f;
  if (url === '/') return send(res, path.join(here, 'play.html'));
  if (url === '/preview.json') return send(res, files[Math.min(files.length - 1, Number(new URL(req.url, 'http://x').searchParams.get('s')) || 0)] ?? file);
  if (url === '/scenes.json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(files.map((f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')).scene ?? path.basename(f); } catch { return path.basename(f); } }))); }
  if (url === '/lineup' && process.env.LINEUP) return send(res, process.env.LINEUP, 'text/html');
  if (url === '/dressed.js' || url === '/hdr-maps.js') return send(res, path.join(here, url.slice(1)));
  if (url.startsWith('/three/') && (f = under(path.join(STUDIO, 'node_modules/three'), url.slice(6)))) return send(res, f);
  if (url.startsWith('/vrm/') && (f = under(path.join(STUDIO, 'node_modules/@pixiv/three-vrm/lib'), url.slice(4)))) return send(res, f);
  if (url.startsWith('/polyfork/') && (f = under(path.join(STUDIO, 'polyfork'), url.slice(9)))) return send(res, f);
  if (url.startsWith('/polypizza/') && (f = under(POLYPIZZA_MODELS_DIR, url.slice(10)))) return send(res, f, 'model/gltf-binary');
  if (url.startsWith('/characters/') && /\.vrm$/.test(url) && (f = under(CHARS, url.slice(11)))) return send(res, f, 'application/octet-stream');
  res.writeHead(404); res.end('not found');
}).listen(port, '127.0.0.1', () => console.log(`preview: http://127.0.0.1:${port}/`));
