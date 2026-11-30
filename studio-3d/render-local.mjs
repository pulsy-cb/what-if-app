import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import puppeteer from 'puppeteer-core';
import { buildEpisode } from './build-episode.mjs';
import { createRenderSnapshot } from './episode-assets.mjs';
import { episodesDir, repoRoot, resolveInside, studioDir } from './paths.mjs';

const run = promisify(execFile);
const [slug, ...args] = process.argv.slice(2);
const option = (name) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(slug || '')) {
  throw new Error('Usage: npm run render:preview -- <slug> --chrome <chrome executable> [--frames <count>]');
}
const executablePath = option('--chrome') || process.env.WHATIF_3D_CHROME;
if (!executablePath) throw new Error('Set WHATIF_3D_CHROME or pass --chrome');
const epDir = path.join(episodesDir, slug);
await buildEpisode(epDir);
const snapshot = createRenderSnapshot(epDir);
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.json': 'application/json' };
const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const relativePath = pathname.replace(/^\/(?:episode\/)?/, '');
    const file = resolveInside(snapshot.root, relativePath);
    if (!file) return res.writeHead(404).end();
    const data = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' })
      .end(data);
  } catch {
    res.writeHead(404).end();
  }
});

let browser;
try {
  const ep = JSON.parse(await fs.readFile(path.join(snapshot.root, 'episode_3d.json'), 'utf8'));
  const fps = ep.fps || 30;
  const maximum = Math.round(ep.durationSec * fps);
  const count = option('--frames') === undefined ? maximum : Number(option('--frames'));
  if (!Number.isInteger(count) || count < 1 || count > maximum) throw new Error(`Frame count must be between 1 and ${maximum}`);
  const out = path.join(epDir, 'out');
  const cache = path.join(out, 'preview-frames', snapshot.hash);
  await fs.mkdir(cache, { recursive: true });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
    protocolTimeout: 120000,
  });
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/episode.html`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForFunction(() => window.__READY__ || window.__INIT_ERR__, { timeout: 90000 });
  const error = await page.evaluate(() => window.__INIT_ERR__);
  if (error) throw new Error(error);
  for (let frame = 0; frame < count; frame++) {
    const file = path.join(cache, `frame-${String(frame).padStart(6, '0')}.jpg`);
    if (await fs.stat(file).then((stat) => stat.size > 0).catch(() => false)) continue;
    const jpeg = await page.evaluate((index) => window.renderEpisodeFrame(index), frame);
    const temporary = file + `.${process.pid}.tmp`;
    await fs.writeFile(temporary, Buffer.from(jpeg.split(',')[1], 'base64'));
    await fs.rename(temporary, file);
    if (frame % 30 === 0 || frame === count - 1) console.log(`${frame + 1}/${count}`);
  }

  const audio = path.join(snapshot.root, 'audio.wav');
  let audioArgs = [];
  if (await fs.stat(audio).then(() => true).catch(() => false)) {
    const python = process.env.WHATIF_3D_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
    const { stdout } = await run(python, [
      path.join(studioDir, 'src', 'mix-episode-audio.py'), '--episode-dir', snapshot.root, '--repo-root', repoRoot,
    ], { timeout: 120000 });
    const mix = JSON.parse(stdout);
    audioArgs = ['-i', mix.out, '-af', 'apad', '-c:a', 'aac'];
    if (mix.missingClips?.length) console.log(`Missing sound clips: ${mix.missingClips.join(', ')}`);
  }
  const target = path.join(out, `${slug}-preview.mp4`);
  const temporary = path.join(out, `.${slug}-preview-${process.pid}.mp4`);
  try {
    await run('ffmpeg', [
      '-v', 'error', '-y', '-framerate', String(fps), '-i', path.join(cache, 'frame-%06d.jpg'), ...audioArgs,
      '-t', String(count / fps), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', temporary,
    ]);
    await fs.rename(temporary, target);
  } finally {
    await fs.rm(temporary, { force: true });
  }
  console.log(target);
} finally {
  browser?.process()?.kill();
  server.closeAllConnections();
  if (server.listening) server.close();
  snapshot.dispose();
}
