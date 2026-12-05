// Stage "render" — the film. Every shot of the assembled cut (assemble.mjs: dressed set, cameras, faces, effects) is drawn
// by the player (dressing/play.html) frame by frame — on Modal's T4 GPUs, several machines side by side, a few shots each
// (the user's rule: anything over ~45 s of rendering goes to Modal); here in software, smaller, when Modal fails or
// FILM_RENDER=local. The clips are put end to end in the script's order (a fade where the script asks for one), and the
// sound (out/mix.wav from the sound stage, else the voice) goes under them: out/<slug>.mp4.
//
//   node film/render.mjs <slug> [--local]   → out/<slug>.mp4, render.json
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { episodeDir, readJson, writeJson, markStage } from './episode.mjs';
import { assemble } from './assemble.mjs';
import { runModal, servePlayer, withBrowser } from './stills.mjs';

const run = (cmd, args, opts = {}) => new Promise((res, rej) => execFile(cmd, args, { maxBuffer: 64 << 20, ...opts }, (e, stdout, stderr) => (e ? rej(Object.assign(e, { message: `${cmd} failed: ${String(stderr).slice(-600)}` })) : res({ stdout, stderr }))));
const r3 = (x) => Math.round(x * 1000) / 1000;

// ---------------------------------------------------------------- pure (tested)

/** the shots in the film's order, each with its place, its frames in that place's cut and its transition into the next */
export function cutList(previews, script) {
  const where = new Map();
  for (const p of previews) for (const s of p.shots) where.set(s.name, { place: p.place, preview: p.file, from: s.from, to: s.to });
  const order = script.length ? script.map((s) => s.id) : previews.flatMap((p) => p.shots.map((s) => s.name));
  const byId = Object.fromEntries(script.map((s) => [s.id, s]));
  return order.filter((id) => where.has(id)).map((id) => ({ shot: id, ...where.get(id), transition: transitionOf(byId[id]?.transition) }));
}

/** the script's transition word → cut | fade (through black) | dissolve (a short one, rendered as a quick dip) */
export function transitionOf(t) {
  const s = String(t || 'cut').toLowerCase();
  if (/fondu.?(au|en).?noir|fade|noir|black/.test(s)) return 'fade';
  if (/dissol|enchain|cross|fondu/.test(s)) return 'dissolve';
  return 'cut';
}

/** the Modal jobs: per place, its shots in chunks of at most `chunk` frames (one T4 each) */
export function jobsOf(cuts, chunk = 160) {
  const jobs = [];
  for (const place of [...new Set(cuts.map((c) => c.place))]) {
    let cur = null;
    for (const c of cuts.filter((x) => x.place === place)) {
      const n = c.to - c.from + 1;
      if (!cur || cur.frames + n > chunk) { cur = { place, preview: c.preview, cuts: [], frames: 0 }; jobs.push(cur); }
      cur.cuts.push(c); cur.frames += n;
    }
  }
  return jobs;
}

/** the fades of each clip (seconds): a fade or a dissolve darkens the end of a shot and opens the next one */
export function fadesOf(cuts, fps) {
  return cuts.map((c, i) => {
    const prev = cuts[i - 1], dur = (c.to - c.from + 1) / fps, len = (t) => (t === 'fade' ? 0.35 : t === 'dissolve' ? 0.15 : 0);
    const fin = Math.min(dur / 3, len(prev?.transition)), fout = i < cuts.length - 1 ? Math.min(dur / 3, len(c.transition)) : Math.min(dur / 3, 0.4);
    return { in: r3(fin), out: r3(fout), dur: r3(dur) };
  });
}

// ---------------------------------------------------------------- the stage

async function clipsOnModal(jobs, { dir, long, fps, log }) {
  const job = path.join(dir, 'out', 'render', 'modal-job.json');
  fs.writeFileSync(job, JSON.stringify({ charsDir: path.join(dir, 'vrm'), long, fps, jobs: jobs.map((j) => ({ preview: j.preview, segments: j.cuts.map((c) => [c.from, c.to]), files: j.cuts.map((c) => c.clip) })) }));
  log(`render: on Modal T4 — ${jobs.length} machine(s) side by side, ${jobs.reduce((t, j) => t + j.frames, 0)} frames at ${long} px`);
  await runModal(['--mode', 'film-clips', '--job', job], { timeoutMs: 40 * 60_000, onLine: (l) => { if (/^CLIPS|Uploading|Error|error/.test(l)) log(`  ${l.slice(0, 200)}`); } });
}

async function clipsHere(jobs, { dir, fps, log }) {
  const long = Number(process.env.FILM_RENDER_LOCAL_LONG) || 720;
  const previews = [...new Set(jobs.map((j) => j.preview))];
  const player = await servePlayer(previews, path.join(dir, 'vrm'));
  try {
    await withBrowser(async (browser) => {
      const page = await browser.newPage();
      for (const [i, file] of previews.entries()) {
        log(`render: ${path.basename(file, '.json')} here, in software at ${long} px (slow)`);
        await page.goto(`http://127.0.0.1:${player.port}/?s=${i}&long=${long}&t=0`);
        await page.waitForFunction('window.__READY__', { timeout: 300_000 });
        for (const c of jobs.filter((j) => j.preview === file).flatMap((j) => j.cuts)) {
          const frames = path.join(path.dirname(c.clip), `${c.shot}-frames`); fs.rmSync(frames, { recursive: true, force: true }); fs.mkdirSync(frames, { recursive: true });
          for (let f = c.from; f <= c.to; f++) {
            const url = await page.evaluate((f) => window.__frame(f), f);
            fs.writeFileSync(path.join(frames, `${String(f - c.from).padStart(5, '0')}.jpg`), Buffer.from(url.split(',')[1], 'base64'));
          }
          await run('ffmpeg', ['-y', '-v', 'error', '-framerate', String(fps), '-i', path.join(frames, '%05d.jpg'), '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-preset', 'fast', c.clip]);
          fs.rmSync(frames, { recursive: true, force: true });
        }
      }
    });
  } finally { player.close(); }
}

export async function buildRender(slug, { log = () => {}, local = false } = {}) {
  const dir = episodeDir(slug), script = readJson(path.join(dir, 'shots.json'))?.shots || [];
  const warnings = [], notes = [];
  let previews;
  try { previews = assemble(slug); } catch (e) { return { ok: false, errors: [e.message], warnings }; }
  for (const l of ['camera', 'face', 'vfx']) if (!fs.existsSync(path.join(dir, `${l}.json`))) warnings.push(`no ${l}.json: the film is rendered without that layer (film_${l} first for it)`);
  const fps = readJson(previews[0].file)?.fps || 24;
  const cuts = cutList(previews, script);
  const missing = script.filter((s) => !cuts.some((c) => c.shot === s.id)).map((s) => s.id);
  if (missing.length) warnings.push(`not in any dressed place, left out: ${missing.join(', ')}`);
  if (!cuts.length) return { ok: false, errors: ['no shot to render'], warnings };
  const outDir = path.join(dir, 'out', 'render'); fs.mkdirSync(outDir, { recursive: true });
  for (const c of cuts) { c.clip = path.join(outDir, `${c.shot}.mp4`); fs.rmSync(c.clip, { force: true }); }
  const jobs = jobsOf(cuts, Number(process.env.FILM_RENDER_CHUNK) || 160);
  const long = Number(process.env.FILM_RENDER_LONG) || 1920;
  const t0 = Date.now();
  let where = 'modal';
  if (!local && (process.env.FILM_RENDER || 'modal') === 'modal') {
    try { await clipsOnModal(jobs, { dir, long, fps, log }); }
    catch (e) { log(`Modal: ${e.message.slice(0, 300)} — rendering here instead`); where = 'local'; }
  } else where = 'local';
  if (where === 'local' || cuts.some((c) => !fs.existsSync(c.clip))) {
    where = 'local';
    await clipsHere(jobs.map((j) => ({ ...j, cuts: j.cuts.filter((c) => !fs.existsSync(c.clip)) })).filter((j) => j.cuts.length), { dir, fps, log });
  }
  const lost = cuts.filter((c) => !fs.existsSync(c.clip));
  if (lost.length) return { ok: false, errors: [`no clip for ${lost.map((c) => c.shot).join(', ')}`], warnings };
  const renderS = (Date.now() - t0) / 1000;

  // end to end: each clip faded as its transitions ask, re-encoded once to one stream, the sound under it
  log('render: cutting the film together');
  const fades = fadesOf(cuts, fps);
  const inputs = cuts.flatMap((c) => ['-i', c.clip]);
  const chains = cuts.map((c, i) => {
    const f = fades[i], parts = [`[${i}:v]setpts=PTS-STARTPTS`, `fps=${fps}`, 'format=yuv420p'];
    if (f.in) parts.push(`fade=t=in:st=0:d=${f.in}`);
    if (f.out) parts.push(`fade=t=out:st=${r3(Math.max(0, f.dur - f.out))}:d=${f.out}`);
    return `${parts.join(',')},scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1[v${i}]`;
  });
  const graph = `${chains.join(';')};${cuts.map((_, i) => `[v${i}]`).join('')}concat=n=${cuts.length}:v=1:a=0[v]`;
  const silent = path.join(outDir, 'picture.mp4');
  await run('ffmpeg', ['-y', '-v', 'error', ...inputs, '-filter_complex', graph, '-map', '[v]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'medium', '-r', String(fps), silent], { timeout: 20 * 60_000 });
  const mix = path.join(dir, 'out', 'mix.wav'), voice = ['voice.wav', 'voice.mp3'].map((f) => path.join(dir, f)).find((f) => fs.existsSync(f));
  const audio = fs.existsSync(mix) ? mix : voice;
  if (!fs.existsSync(mix)) warnings.push(audio ? 'no out/mix.wav (film_sound): the voice alone is under the film' : 'no sound at all: the film is silent');
  const file = path.join(dir, 'out', `${slug}.mp4`);
  const a = audio ? ['-i', audio, '-map', '0:v', '-map', '1:a', '-c:a', 'aac', '-b:a', '192k', '-af', 'apad', '-shortest'] : [];
  await run('ffmpeg', ['-y', '-v', 'error', '-i', silent, ...a, '-c:v', 'copy', '-movflags', '+faststart', file]);
  const probe = JSON.parse((await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,nb_frames:format=duration', '-of', 'json', file])).stdout);
  const v = probe.streams.find((s) => s.codec_type === 'video'), duration = Number(probe.format.duration);
  const want = cuts.reduce((t, c) => t + c.to - c.from + 1, 0);
  if (Math.abs(Number(v.nb_frames) - want) > 1) warnings.push(`the film has ${v.nb_frames} frames, the cut ${want}`);
  const lastEnd = script.at(-1)?.end;
  if (lastEnd && Math.abs(duration - lastEnd) > 0.5) warnings.push(`the film lasts ${duration.toFixed(2)} s, the script ${lastEnd.toFixed(2)} s`);
  const res = { schema: 'whatif.render.v1', file: path.relative(dir, file), where, width: v.width, height: v.height, fps, frames: Number(v.nb_frames), duration: r3(duration), audio: audio ? path.relative(dir, audio) : null, renderS: Math.round(renderS), shots: cuts.map((c, i) => ({ shot: c.shot, place: c.place, frames: c.to - c.from + 1, transition: c.transition, fade: fades[i] })) };
  writeJson(path.join(dir, 'render.json'), res);
  notes.push(`${where === 'modal' ? `Modal T4 × ${jobs.length}` : 'rendered here'}, ${Math.round(renderS)} s`);
  markStage(slug, 'render', { files: ['render.json', res.file], notes });
  return { ok: true, ...res, warnings, notes };
}

export function report(r) {
  if (!r.ok) return [`NOT RENDERED — ${r.errors.length} error(s):`, ...r.errors.map((e) => `- ${e}`), ...(r.warnings || []).map((w) => `- ${w}`)].join('\n');
  const lines = [`OK — ${r.file}: ${r.width}×${r.height}, ${r.duration} s, ${r.frames} frames at ${r.fps} fps, ${r.shots.length} shots, sound: ${r.audio || 'none'}`];
  const t = r.shots.filter((s) => s.transition !== 'cut');
  if (t.length) lines.push(`transitions: ${t.map((s) => `${s.shot} → ${s.transition}`).join(', ')}`);
  lines.push(...(r.notes || []).map((n) => `note: ${n}`));
  if (r.warnings?.length) lines.push('', 'warnings:', ...r.warnings.map((w) => `- ${w}`));
  return lines.join('\n');
}

if (process.argv[1] === import.meta.filename) {
  const slug = process.argv[2];
  if (!slug) { console.error('usage: node film/render.mjs <slug> [--local]'); process.exit(2); }
  const r = await buildRender(slug, { log: (m) => console.log(m), local: process.argv.includes('--local') });
  console.log(report(r));
  process.exit(r.ok ? 0 : 1);
}
