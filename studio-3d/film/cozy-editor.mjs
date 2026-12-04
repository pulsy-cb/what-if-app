// CozyClay's own editor, headless, for the stages that need it: the studio's MCP server (cozy-mcp.mjs) on its own live port,
// the editor built once from the CozyClay checkout (into a cache outside it: the checkout stays read only), served here and
// opened in headless Chrome, where it connects to that port. Through it the studio reaches the same command bus as the
// editor's UI and its Agent panel (studio_run), and sees what it built (capture_frame).
//
//   const ed = await openEditor({ projectRoot });  await ed.cc.call('studio_run', {...});  await ed.close();
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cozyDir, openCozy } from './cozy-mcp.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const LIVE_PORT = () => String(process.env.COZYCLAY_STUDIO_LIVE_PORT || 5199);
export const chromePath = () => process.env.CHROME_PATH || ['/usr/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p)) || null;

/** what the build depends on: CozyClay's commit and working tree, and the live port it is built to call */
function buildKey() {
  const cc = cozyDir();
  const head = spawnSync('git', ['-C', cc, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout?.trim() || '';
  const dirty = spawnSync('git', ['-C', cc, 'status', '--porcelain', '--', 'src', 'app', 'public', 'vite.config.js'], { encoding: 'utf8' }).stdout || '';
  const version = JSON.parse(fs.readFileSync(path.join(cc, 'package.json'), 'utf8')).version;
  return crypto.createHash('sha1').update([head, dirty, version, LIVE_PORT()].join('|')).digest('hex').slice(0, 12);
}

/** the built editor (a folder with app/index.html), built on first use */
export function ensureEditorBuild({ log = () => {} } = {}) {
  const root = path.resolve(process.env.COZYCLAY_EDITOR_CACHE || path.join(here, '..', '.cozy-editor'));
  const dir = path.join(root, buildKey());
  if (fs.existsSync(path.join(dir, 'app', 'index.html'))) return dir;
  log(`building CozyClay's editor into ${dir}`);
  fs.mkdirSync(root, { recursive: true });
  const tmp = `${dir}.tmp-${process.pid}`;
  const r = spawnSync(process.execPath, [path.join(cozyDir(), 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--outDir', tmp, '--emptyOutDir'], {
    cwd: cozyDir(), env: { ...process.env, COZYCLAY_LIVE_PORT: LIVE_PORT() }, encoding: 'utf8', timeout: 600_000,
  });
  if (r.status !== 0) throw new Error(`CozyClay's editor did not build: ${(r.stderr || r.stdout || r.error?.message || '').slice(-800)}`);
  fs.renameSync(tmp, dir);
  for (const old of fs.readdirSync(root)) if (old !== path.basename(dir)) fs.rmSync(path.join(root, old), { recursive: true, force: true });
  return dir;
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.woff2': 'font/woff2', '.hdr': 'application/octet-stream', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain' };
const PROJECT_ROUTE = '/__whatif_project/';
function serve(dir, projectRoot) {
  const server = http.createServer((req, res) => {
    let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    // the project files the page's host bridge reads and writes: only .cclayproject files of this episode, by name
    if (rel.startsWith(PROJECT_ROUTE) && projectRoot) {
      const name = path.basename(rel.slice(PROJECT_ROUTE.length)), file = path.join(projectRoot, name);
      if (!name.endsWith('.cclayproject')) { res.writeHead(403); return res.end(); }
      if (req.method === 'PUT') {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => { fs.writeFileSync(file, Buffer.concat(chunks)); res.writeHead(204); res.end(); });
        return;
      }
      if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': 'application/json', 'x-last-modified': String(fs.statSync(file).mtimeMs) });
      return res.end(fs.readFileSync(file));
    }
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.join(dir, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

let queue = Promise.resolve();
/** one editor session at a time in this process: they share the live port */
export function withEditor(opts, fn) {
  const run = queue.then(async () => {
    const ed = await openEditor(opts);
    try { return await fn(ed); }
    catch (e) {
      // what the editor's page said, and what it showed, when it went wrong
      if (ed.errors.length) e.message += `\n  editor page errors: ${ed.errors.slice(-3).join(' | ').slice(0, 600)}`;
      if (process.env.COZYCLAY_EDITOR_SHOT) await ed.page.screenshot({ path: process.env.COZYCLAY_EDITOR_SHOT }).catch(() => {});
      throw e;
    } finally { await ed.close(); }
  });
  queue = run.catch(() => {});
  return run;
}

/**
 * opts.open: a .cclayproject of projectRoot the editor opens as it starts — handed to it the way CozyClay's desktop app
 * does, through the host bridge it documents (window.cozyclayHost.projectFiles, src/host-project-files.js: the host
 * asks the Studio to open a file it names by a token, and reads and writes it for the Studio).
 */
export async function openEditor({ projectRoot, open = null, log = () => {}, timeoutMs = 120_000 } = {}) {
  const chrome = chromePath();
  if (!chrome) throw new Error('no Chrome / Chromium here (set CHROME_PATH): the stage needs CozyClay\'s editor');
  const dist = ensureEditorBuild({ log });
  const server = await serve(dist, projectRoot);
  const cc = await openCozy({ projectRoot, timeoutMs: 300_000 });
  const { default: puppeteer } = await import('puppeteer-core');
  let browser;
  try {
    browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage();
    // small: SwiftShader draws the viewport on the CPU every frame, and the editor answers between two frames (captures
    // render on their own, at their own size)
    await page.setViewport({ width: Number(process.env.COZYCLAY_EDITOR_W || 900), height: Number(process.env.COZYCLAY_EDITOR_H || 560) });
    const errors = [];
    // what went wrong in the page, without CozyClay's analytics beacon (blocked from 127.0.0.1, and harmless)
    const noise = /cloudflareinsights|Failed to load resource/;
    page.on('pageerror', (e) => noise.test(e.message) || errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && !noise.test(m.text()) && errors.push(m.text().slice(0, 300)));
    // what CozyClay's own launcher hands a built editor: live control on, and the port to call
    await page.evaluateOnNewDocument((port) => { window.__COZYCLAY_LIVE__ = true; window.__COZYCLAY_LIVE_PORT__ = port; }, LIVE_PORT());
    if (open) {
      await page.evaluateOnNewDocument((name, route) => {
        const url = (token) => route + encodeURIComponent(token);
        window.cozyclayHost = { projectFiles: {
          pickForOpen: async () => null,
          pickForSave: async () => null,
          read: async (token) => { const r = await fetch(url(token)); return { text: await r.text(), lastModified: Number(r.headers.get('x-last-modified')) || undefined }; },
          write: async (token, text) => { await fetch(url(token), { method: 'PUT', body: text }); },
          onOpen: (listener) => { listener({ token: name, name }); return () => {}; },
        } };
      }, path.basename(open), PROJECT_ROUTE);
    }
    await page.goto(`http://127.0.0.1:${server.address().port}/app/`, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    const t0 = Date.now();
    let st = '';
    while (Date.now() - t0 < timeoutMs) {
      st = await cc.call('live_status', {});
      if (/Live editor connected/.test(st)) break;
      await new Promise((r) => setTimeout(r, 750));
    }
    if (!/Live editor connected/.test(st)) throw new Error(`CozyClay's editor did not connect on live port ${LIVE_PORT()} (is another session holding it?): ${st.slice(0, 200)} ${errors.slice(0, 2).join('; ')}`);
    log('CozyClay editor connected');
    if (open) {
      // opened when the scene the editor describes is one of the file's
      const want = JSON.parse(fs.readFileSync(path.join(projectRoot, path.basename(open)), 'utf8')).scenes.scenes.map((x) => x.name);
      let d = '';
      for (const t1 = Date.now(); Date.now() - t1 < timeoutMs; await new Promise((r) => setTimeout(r, 750))) {
        d = await cc.call('describe_scene', { limit: 1 }).catch(() => '');
        const scene = (d.match(/^Scene: (.+?)\s{2}/m) || [])[1];
        if (scene && want.includes(scene) && new RegExp(`\\(${want.length} scenes? in project\\)`).test(d)) break;
      }
      if (!/scenes? in project/.test(d) || !want.includes((d.match(/^Scene: (.+?)\s{2}/m) || [])[1])) throw new Error(`CozyClay's editor did not open ${open}: ${d.slice(0, 200)} ${errors.slice(-2).join('; ')}`);
      log(`opened ${path.basename(open)}`);
    }
    return {
      cc, page, errors,
      /** an editor command by id, its receipt as JSON; a refusal throws with its code and message */
      async run(action, args = {}) {
        const text = await cc.call('studio_run', { action, args });
        let r;
        try { r = JSON.parse(text); } catch { return { ok: true, text }; }
        if (r.ok === false) throw Object.assign(new Error(`CozyClay ${action}: ${r.code || ''} ${r.message || r.summary || ''}`.trim()), { receipt: r });
        return r;
      },
      /** a few frames drawn: the editor moves its shot camera to the playhead when it draws, not when it seeks */
      settle: (frames = 3) => page.evaluate((n) => new Promise((done) => { const tick = (k) => (k ? requestAnimationFrame(() => tick(k - 1)) : done()); tick(n); }), frames),
      /** the shot camera's picture at the playhead: { png: Buffer, assertions } */
      async capture() {
        await this.settle();
        const r = await cc.raw('capture_frame', {});
        const img = (r.content || []).find((c) => c.type === 'image');
        const info = (r.content || []).find((c) => c.type === 'text')?.text || '';
        if (r.isError || !img) throw new Error(`capture_frame: ${info.slice(0, 300)}`);
        let meta = {};
        try { meta = JSON.parse(info); } catch { /* text only */ }
        return { png: Buffer.from(img.data, 'base64'), assertions: meta.assertions || null };
      },
      async close() {
        await browser?.close().catch(() => {});
        cc.close();
        server.close();
      },
    };
  } catch (e) {
    await browser?.close().catch(() => {});
    cc.close();
    server.close();
    throw e;
  }
}
