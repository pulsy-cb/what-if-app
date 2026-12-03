// Render a few exact frames of one cut locally (headless Chrome + SwiftShader), to check
// framing/contact without a Modal round-trip.
//   node render-frames-local.mjs <slug> --cut C08 [--at 0.2,0.5,0.9] [--qa] [--chrome /usr/bin/google-chrome]
// --qa also runs the board QA of the whole episode and prints every cut's verdict and issues.
// --at are fractions of the cut duration. PNGs go to <episode>/out/frames-<cut>-<fraction>.png
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { buildEpisode } from './build-episode.mjs';
import { createRenderSnapshot } from './episode-assets.mjs';
import { episodesDir, resolveInside } from './paths.mjs';

const [slug, ...args] = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(slug || '')) {
  throw new Error('Usage: node render-frames-local.mjs <slug> --cut C08 [--at 0.2,0.5,0.9] [--chrome path]');
}
const cutId = option('--cut');
const fractions = (option('--at') || '0.2,0.5,0.9').split(',').map(Number);
const executablePath = option('--chrome') || process.env.WHATIF_3D_CHROME || '/usr/bin/google-chrome';
const epDir = path.join(episodesDir, slug);
await buildEpisode(epDir);
const snapshot = createRenderSnapshot(epDir);
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.json': 'application/json' };
const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = resolveInside(snapshot.root, pathname.replace(/^\/(?:episode\/)?/, ''));
    if (!file) return res.writeHead(404).end();
    const data = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }).end(data);
  } catch {
    res.writeHead(404).end();
  }
});

let browser;
try {
  const ep = JSON.parse(await fs.readFile(path.join(snapshot.root, 'episode_3d.json'), 'utf8'));
  const cut = ep.cuts.find((c) => c.id === cutId);
  if (!cut) throw new Error(`Unknown cut ${cutId}`);
  const fps = ep.fps || 30;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
    protocolTimeout: 180000,
  });
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('[page]', e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/episode.html`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => window.__READY__ || window.__INIT_ERR__, { timeout: 120000 });
  const error = await page.evaluate(() => window.__INIT_ERR__);
  if (error) throw new Error(error);
  const outDir = path.join(epDir, 'out');
  await fs.mkdir(outDir, { recursive: true });
  for (const f of fractions) {
    const frame = Math.min(Math.round(ep.durationSec * fps) - 1, Math.round((cut.startSec + f * (cut.endSec - cut.startSec)) * fps));
    const jpeg = await page.evaluate((index) => window.renderEpisodeFrame(index), frame);
    const file = path.join(outDir, `frames-${cutId}-${f}.jpg`);
    await fs.writeFile(file, Buffer.from(jpeg.split(',')[1], 'base64'));
    const cam = await page.evaluate(() => window.__LAST_CAM__ || null).catch(() => null);
    const held = await page.evaluate(() => window.__HELD_DRIFT__ || []).catch(() => []);
    const diagnostics = await page.evaluate(() => (window.__RUNTIME_DIAGNOSTICS__ || []).map((d) => ({ code: d.code, severity: d.severity, detail: d.detail }))).catch(() => []);
    console.log(JSON.stringify({ file, frame, cam, held, diagnostics }));
  }
  if (args.includes('--qa')) {
    await page.evaluate(() => window.renderEpisodeBoard());
    const cuts = await page.evaluate(() => (window.__QA_SUMMARY__?.cuts || []).map((c) => ({ id: c.id, ok: c.ok, issues: c.issues })));
    const posture = await page.evaluate(() => window.__POSTURE_SUPPORT__ || []);
    for (const c of cuts) console.log(JSON.stringify({ qa: c }));
    console.log(JSON.stringify({ postureSupport: posture }));
    const fgDebug = await page.evaluate((id) => (window.__FOREGROUND_DEBUG__ || []).filter((d) => d.cutId === id), cutId);
    console.log(JSON.stringify({ foreground: fgDebug }));
  }
} finally {
  browser?.process()?.kill();
  server.closeAllConnections();
  if (server.listening) server.close();
  snapshot.dispose();
}
