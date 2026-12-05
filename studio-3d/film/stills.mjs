// The pictures a stage checks its work with: every shot of every place at its middle frame, drawn by the player
// (dressing/play.html) from the assembled film (assemble.mjs) — on Modal's T4 GPUs (one machine per place, side by side;
// the user's rule: anything over ~45 s of rendering goes to Modal), here in software when Modal fails or
// FILM_PICTURES=local. Then a contact sheet, out/<stage>-shots.png.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { episodeDir, readJson } from './episode.mjs';
import { chromePath } from './cozy-editor.mjs';
import { contactSheet } from './cozy.mjs';
import { assemble } from './assemble.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const PLAYER = path.join(here, '..', 'dressing', 'play.mjs');
export const MODAL_RENDER = path.join(here, '..', 'modal_t4_render.py');

export const freePort = () => new Promise((done, fail) => { const s = net.createServer(); s.unref(); s.on('error', fail); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });

const browserArgs = ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
export async function withBrowser(fn) {
  const chrome = chromePath();
  if (!chrome) throw new Error('no Chrome / Chromium here (set CHROME_PATH)');
  const { default: puppeteer } = await import('puppeteer-core');
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: browserArgs });
  try { return await fn(browser); } finally { await browser.close().catch(() => {}); }
}

/** the player serving these previews (and the episode's VRMs) on a free port: { port, close } */
export async function servePlayer(files, vrmDir) {
  const port = await freePort();
  const srv = spawn(process.execPath, [PLAYER, ...files, '--port', String(port), '--characters', vrmDir], { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = ''; srv.stderr.on('data', (d) => { err += d; });
  for (let tries = 0; ; tries++) {
    try { await fetch(`http://127.0.0.1:${port}/scenes.json`); break; }
    catch { if (tries > 80) { srv.kill(); throw new Error(`the player did not start: ${err.slice(0, 300)}`); } await new Promise((r) => setTimeout(r, 100)); }
  }
  return { port, close: () => srv.kill() };
}

/** `modal run modal_t4_render.py <args>`; resolves with its output, rejects with its tail */
export function runModal(args, { timeoutMs = 30 * 60_000, onLine = null } = {}) {
  return new Promise((done, fail) => {
    // an empty MODAL_TOKEN_* (docker-compose passes them through even when unset) hides ~/.modal.toml from Modal: drop them
    const env = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => !(k.startsWith('MODAL_TOKEN_') && !v)));
    const p = spawn(process.env.MODAL_BIN || 'modal', ['run', MODAL_RENDER, ...args], { cwd: path.dirname(MODAL_RENDER), env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const take = (d) => { out += d; if (onLine) for (const l of String(d).split('\n')) if (l.trim()) onLine(l.trim()); };
    p.stdout.on('data', take); p.stderr.on('data', take);
    const timer = setTimeout(() => p.kill(), timeoutMs);
    p.on('error', (e) => { clearTimeout(timer); fail(e); });
    p.on('close', (code) => { clearTimeout(timer); code === 0 ? done(out) : fail(new Error(`modal exited ${code}: ${out.slice(-500)}`)); });
  });
}

/** the stills to make: every shot of every place at its middle frame, in the episode's order */
export function stillsOf(previews, outDir, order) {
  const all = previews.flatMap((p) => p.shots.map((s) => ({ shot: s.name, place: p.place, preview: p.file, frame: Math.round((s.from + s.to) / 2), file: path.join(outDir, `${p.place}-${s.name}.jpg`) })));
  return all.sort((a, b) => (order.indexOf(a.shot) + 1 || 1e9) - (order.indexOf(b.shot) + 1 || 1e9));
}

async function shootLocal(previews, stills, vrmDir, log) {
  const player = await servePlayer(previews.map((p) => p.file), vrmDir);
  try {
    await withBrowser(async (browser) => {
      const page = await browser.newPage();
      const fails = []; page.on('console', (m) => { if (/PLAYERR|ERREUR/.test(m.text())) fails.push(m.text()); });
      for (const [i, p] of previews.entries()) {
        log(`pictures: ${p.place} (here)`);
        await page.goto(`http://127.0.0.1:${player.port}/?s=${i}&long=640&t=0`);   // the sheet shows 360 px: 640 is plenty, and 4× faster in software
        await page.waitForFunction('window.__READY__ || document.getElementById("info")?.textContent.startsWith("ERREUR")', { timeout: 300_000 });
        if (fails.length) throw new Error(`the player failed on ${p.place}: ${fails[0].slice(0, 300)}`);
        for (const s of stills.filter((x) => x.place === p.place)) {
          const url = await page.evaluate((f) => window.__frame(f), s.frame);
          fs.writeFileSync(s.file, Buffer.from(url.split(',')[1], 'base64'));
        }
      }
    });
  } finally { player.close(); }
}

async function shootModal(previews, stills, vrmDir, outDir, log) {
  const job = path.join(outDir, 'modal-job.json');
  fs.writeFileSync(job, JSON.stringify({ charsDir: vrmDir, long: 1280, places: previews.map((p) => {
    const mine = stills.filter((s) => s.place === p.place);
    return { preview: p.file, frames: mine.map((s) => s.frame), files: mine.map((s) => s.file) };
  }) }));
  log(`pictures: on Modal T4 (${previews.length} place(s) side by side)`);
  for (const s of stills) fs.rmSync(s.file, { force: true });
  await runModal(['--mode', 'dressing-stills', '--job', job], { timeoutMs: 15 * 60_000 });
  const missing = stills.filter((s) => !fs.existsSync(s.file));
  if (missing.length) throw new Error(`Modal returned no picture for ${missing.map((s) => s.shot).join(', ')}`);
}

/** assemble the film with `layers`, picture every shot, make the sheet out/<outName>-shots.png: { files, sheet (relative) } */
export async function makeStills(slug, { log = () => {}, layers, outName }) {
  const dir = episodeDir(slug), cozy = readJson(path.join(dir, 'cozy.json'), {});
  const previews = assemble(slug, { layers });
  const outDir = path.join(dir, 'out', outName); fs.mkdirSync(outDir, { recursive: true });
  const vrmDir = path.join(dir, 'vrm');
  const stills = stillsOf(previews, outDir, (cozy.shots || []).map((s) => s.shot));
  let made = false;
  if ((process.env.FILM_PICTURES || 'modal') === 'modal') {
    try { await shootModal(previews, stills, vrmDir, outDir, log); made = true; }
    catch (e) { log(`Modal: ${e.message.slice(0, 200)} — pictures made here instead`); }
  }
  if (!made) await shootLocal(previews, stills, vrmDir, log);
  const sheet = await withBrowser(async (browser) => contactSheet({ page: await browser.newPage() }, stills, cozy.aspect, path.join(dir, 'out', `${outName}-shots.png`)));
  return { files: stills, sheet: sheet && path.relative(dir, sheet) };
}
