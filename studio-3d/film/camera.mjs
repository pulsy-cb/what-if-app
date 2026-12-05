// Stage 6 — the camera. Stage 2 framed each shot in CozyClay around its blocks and capsule figures; the dressed film has
// real bodies (wider, taller, with hair) and real furniture, so a camera that was fine on the blocks can now stand inside
// the père or behind a PC tower. This stage frames every shot again, in the dressed scene, the way the script asks:
//   size  (wide · medium · close · insert) → how much of the subject the picture holds, and the lens
//   view  (front · 3/4-left · profile-right · back · over-shoulder…) → which side of the subject the camera stands on
//   angle (low · eye · high · overhead) → its height
//   move  (static · push · pull · snap · whip · pan · orbit · follow · tilt · crane · handheld) → how it moves in the shot
// For each shot it makes candidates around that ideal (other sides, nearer, farther), plays the shot's move with each,
// aims every frame at where the subject really is (the take plays), and measures each in the player (dressing/play.html:
// rays from the lens to the subject's joints): a camera inside a piece or a body is out, hidden joints and joints out of
// the frame cost, a turn away from the asked view costs a little. The best is kept; the stills are made on Modal and Jev
// screens them (a blocked or unreadable picture is said, with the shot, for the agent).
//
//   node film/camera.mjs <slug>      → camera.json, out/camera-shots.png
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { episodeDir, readJson, writeJson, markStage, hashOf } from './episode.mjs';
import { chromePath } from './cozy-editor.mjs';
import { makeStills, servePlayer } from './stills.mjs';
import { screenShot, jevOn, jevSpent } from './jev.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const DEG = Math.PI / 180;
const r4 = (v) => Math.round(v * 1e4) / 1e4;

// ---------------------------------------------------------------- the script's words → numbers (pure, tested)

/** size → the height of the picture at the subject (m, a person's own scale) and the vertical field of view (deg) */
export function sizeOf(size = 'medium') {
  const s = String(size).toLowerCase();
  if (/insert|detail|macro|tres.?serre|extreme/.test(s)) return { kind: 'insert', heightM: 0.32, fovDeg: 34 };
  if (/close|serre|gros/.test(s)) return { kind: 'close', heightM: 0.62, fovDeg: 30 };
  if (/wide|large|ensemble|long|establish/.test(s)) return { kind: 'wide', heightM: null, fovDeg: 52 };
  if (/full|pied|plein/.test(s)) return { kind: 'full', heightM: null, fovDeg: 44 };
  return { kind: 'medium', heightM: 1.05, fovDeg: 38 };
}

/** view → the camera's side around the subject: degrees from its facing (+ = toward its left), and whether it looks over a shoulder */
export function viewOf(view = 'front') {
  const v = String(view).toLowerCase(), sign = /right|droite/.test(v) ? -1 : 1;
  if (/over|shoulder|epaule|ots/.test(v)) return { azDeg: 155 * sign, over: true };
  if (/back|behind|dos|rear/.test(v)) return { azDeg: 180, over: false };
  if (/profile|profil|side|cote/.test(v)) return { azDeg: 88 * sign, over: false };
  if (/3\/4|three.?quarter|trois/.test(v)) return { azDeg: 38 * sign, over: false };
  if (/left|gauche|right|droite/.test(v)) return { azDeg: 38 * sign, over: false };
  return { azDeg: 0, over: false };
}

/** angle → the camera's pitch over the aim (deg, + = looking down at the subject) */
export function angleOf(angle = 'eye') {
  const a = String(angle).toLowerCase();
  if (/overhead|top|zenith|aplomb/.test(a)) return 62;
  if (/high|plong|haut/.test(a)) return 22;
  if (/low|contre|bas/.test(a)) return -16;
  return 2;
}

/** move → a function of t (0…1 through the shot) giving { dist (× distance), az (deg added), fov (× fov), up (m), roll } */
export function moveOf(move = 'static', seed = 1) {
  const m = String(move).toLowerCase();
  const ease = (t) => t * t * (3 - 2 * t), fast = (t, n = 0.22) => 1 - Math.pow(1 - Math.min(1, t / n), 3);
  const noise = (t, k) => Math.sin((t * 9.1 + seed * 1.7) * (k + 1)) * 0.6 + Math.sin((t * 23.3 + seed) * (k + 2)) * 0.4;
  if (/push|dolly.?in|avance|zoom.?in|creep/.test(m)) return (t) => ({ dist: 1.14 - 0.26 * ease(t), az: 0, fov: 1, up: 0, roll: 0 });
  if (/pull|dolly.?out|recul|zoom.?out|reveal/.test(m)) return (t) => ({ dist: 0.88 + 0.28 * ease(t), az: 0, fov: 1, up: 0, roll: 0 });
  if (/snap|crash|punch/.test(m)) return (t) => ({ dist: 1, az: 0, fov: 1.35 - 0.35 * fast(t), up: 0, roll: 0 });
  if (/whip/.test(m)) return (t) => ({ dist: 1, az: 28 * (1 - fast(t, 0.18)), fov: 1, up: 0, roll: 0 });
  if (/orbit|arc|circle|tourne/.test(m)) return (t) => ({ dist: 1, az: -18 + 36 * ease(t), fov: 1, up: 0, roll: 0 });
  if (/pan|panoram/.test(m)) return (t) => ({ dist: 1, az: -9 + 18 * ease(t), fov: 1, up: 0, roll: 0 });
  if (/tilt|bascule/.test(m)) return (t) => ({ dist: 1, az: 0, fov: 1, up: -0.25 + 0.5 * ease(t), roll: 0 });
  if (/crane|rise|grue|monte|jib/.test(m)) return (t) => ({ dist: 1.05, az: 0, fov: 1, up: 0.55 * ease(t), roll: 0 });
  if (/hand|epaule|shaky|camera.?portee/.test(m)) return (t) => ({ dist: 1 + 0.015 * noise(t, 0), az: 1.2 * noise(t, 1), fov: 1, up: 0.012 * noise(t, 2), roll: 0.8 * noise(t, 3) });
  return () => ({ dist: 1, az: 0, fov: 1, up: 0, roll: 0 });          // static, follow (the aim follows anyway), cut, unknown
}
export const follows = (move) => /follow|track|suit|travel|steadi/.test(String(move).toLowerCase());

/** where the camera aims and how tall the picture must be at the subject, from the subjects at one frame */
export function aimOf(subjects, size) {
  const list = Object.values(subjects).filter(Boolean);
  if (!list.length) return null;
  const s = sizeOf(size), people = list.filter((x) => x.kind === 'character'), props = list.filter((x) => x.kind === 'prop');
  const mean = (pts) => pts.reduce((a, p) => a.map((v, i) => v + p[i] / pts.length), [0, 0, 0]);
  if (s.kind === 'insert' || !people.length) {
    const p = props.length ? props : people;
    const c = mean(p.map((x) => x.center || x.chest || x.head));
    const span = Math.max(...p.map((x) => Math.max(x.box[1][0] - x.box[0][0], x.box[1][1] - x.box[0][1], x.box[1][2] - x.box[0][2])));
    return { at: c, heightM: Math.max(0.22, Math.min(0.7, span * 2.4)), facing: people[0]?.yawDeg ?? null };
  }
  const tall = Math.max(...people.map((x) => x.head[1] - x.feet[1]));
  const facing = people[0].yawDeg;
  if (s.kind === 'close') return { at: mean(people.map((x) => [x.head[0], x.head[1] - 0.06, x.head[2]])), heightM: s.heightM * Math.max(1, people.length * 0.8), facing };
  if (s.kind === 'medium') return { at: mean(people.map((x) => [(x.head[0] + x.chest[0]) / 2, (x.head[1] + x.hips[1]) / 2 + 0.05, (x.head[2] + x.chest[2]) / 2])), heightM: s.heightM, facing };
  // full and wide: the whole bodies (and their spread), more room around them when wide
  const lo = [0, 1, 2].map((i) => Math.min(...people.map((x) => x.box[0][i]))), hi = [0, 1, 2].map((i) => Math.max(...people.map((x) => x.box[1][i])));
  const spread = Math.max(hi[0] - lo[0], hi[2] - lo[2]);
  return { at: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2 + 0.05, (lo[2] + hi[2]) / 2], heightM: Math.max(tall, spread * 0.75) * (s.kind === 'wide' ? 1.9 : 1.3), facing };
}

/** a camera [x,y,z,yaw,pitch,fov,roll] that sees `heightM` of picture at `at`, from azimuth `azDeg` around facing, pitched down `pitchDeg` */
export function cameraAt(at, { facingDeg = 0, azDeg = 0, pitchDeg = 2, heightM = 1, fovDeg = 38, dist = 1, up = 0, roll = 0, fov = 1 }) {
  const v = fovDeg * fov, d = (heightM / 2) / Math.tan((v * DEG) / 2) * dist;
  const a = (facingDeg + azDeg) * DEG, p = pitchDeg * DEG;
  const pos = [at[0] + Math.sin(a) * Math.cos(p) * d, at[1] + Math.sin(p) * d + up, at[2] + Math.cos(a) * Math.cos(p) * d];
  const dx = at[0] - pos[0], dy = at[1] - pos[1], dz = at[2] - pos[2];
  return [r4(pos[0]), r4(pos[1]), r4(pos[2]), r4(Math.atan2(-dx, -dz)), r4(Math.atan2(dy, Math.hypot(dx, dz))), r4(v), r4(roll)];
}

/** the candidates around the asked framing: other sides, nearer, farther (the asked one first) */
export function candidatesOf(base) {
  const out = [];
  for (const dAz of [0, 18, -18, 36, -36, 60, -60]) {
    for (const k of [1, 0.84, 1.2]) out.push({ ...base, azDeg: base.azDeg + dAz, distK: k, cost: Math.abs(dAz) / 120 + Math.abs(Math.log(k)) * 0.6 });
    // a small room: come nearer on a wider lens, the frame holding the same height (what a crew does against a wall)
    for (const k of [0.7, 0.5]) {
      const fovDeg = Math.min(84, 2 * Math.atan(Math.tan((base.fovDeg * DEG) / 2) / k) / DEG);
      out.push({ ...base, azDeg: base.azDeg + dAz, fovDeg, distK: 1, wideK: k, cost: Math.abs(dAz) / 120 + (k === 0.7 ? 0.22 : 0.4) });
    }
  }
  return out;
}

/** every frame of a shot for one candidate: the move played around the aim, the aim smoothed over the subject's motion */
export function shotCams(cand, aims, moveFn, followAll) {
  const n = aims.length, first = aims.find(Boolean);
  const smooth = aims.map((a, i) => {
    const win = aims.slice(Math.max(0, i - 5), i + 6).filter(Boolean);
    if (!win.length) return first;
    return { ...a, at: [0, 1, 2].map((j) => win.reduce((t, w) => t + w.at[j], 0) / win.length) };
  });
  // a camera that does not follow keeps its feet where the first frame put it: it only turns to keep the subject
  const anchor = first.at;
  return smooth.map((a, i) => {
    const m = moveFn(n > 1 ? i / (n - 1) : 0);
    const at = followAll ? a.at : anchor;
    const c = cameraAt(at, { facingDeg: cand.facingDeg, azDeg: cand.azDeg + m.az, pitchDeg: cand.pitchDeg, heightM: cand.heightM, fovDeg: cand.fovDeg, dist: cand.distK * m.dist, up: m.up, roll: m.roll, fov: m.fov });
    if (followAll) return c;
    // aim at where the subject is now, from where the camera stands (a pan of the head, not of the feet), lightly
    const t = [anchor[0] + (a.at[0] - anchor[0]) * 0.7, anchor[1] + (a.at[1] - anchor[1]) * 0.7, anchor[2] + (a.at[2] - anchor[2]) * 0.7];
    const dx = t[0] - c[0], dy = t[1] - c[1], dz = t[2] - c[2];
    return [c[0], c[1], c[2], r4(Math.atan2(-dx, -dz)), r4(Math.atan2(dy, Math.hypot(dx, dz))), c[5], c[6]];
  });
}

const INSERT_WORDS = {
  phone: ['téléphone', 'telephone', 'portable', 'smartphone', 'phone', 'mobile'],
  screen: ['écran', 'ecran', 'moniteur', 'monitor', 'screen', 'ordinateur', 'laptop', 'télé', 'tv'],
};
/** who a shot is about, in the order to try (each a list of ids: a character id, a prop name, or "<id>#hands"): the agent's
 *  subject; for an insert its props, the pieces its kind names (a phone, a screen), then the hands of whoever holds it;
 *  otherwise the script's subject or the cast of the shot; at worst the first person of the place */
export function subjectChoices(sc = {}, o = {}, castIds = {}) {
  const id = (r) => { const [a, part] = String(r).split('#'); return (castIds[a] || a) + (part ? `#${part}` : ''); }, out = [];
  if (o.subject) out.push([].concat(o.subject).map(id));
  const people = sc.subject ? [id(sc.subject)] : (sc.cast || []).map((c) => id(c.id)).filter(Boolean);
  if (sizeOf(o.size || sc.size || 'medium').kind === 'insert') {
    if (sc.props?.length) out.push([...sc.props]);
    for (const w of INSERT_WORDS[sc.insert?.kind] || []) out.push([w]);
    const words = (sc.props || []).map((p) => String(p).toLowerCase().split(/\s+/)[0]);
    const holder = (sc.cast || []).find((c) => words.some((w) => String(c.does || '').toLowerCase().includes(w)) || c.hands);
    for (const p of [holder && id(holder.id), ...people, ...Object.values(castIds)].filter(Boolean)) out.push([`${p}#hands`]);
  }
  if (people.length) out.push(people);
  if (Object.values(castIds).length) out.push(Object.values(castIds).slice(0, 1));
  return out.filter((l, i) => out.findIndex((m) => m.join() === l.join()) === i);
}

/** a candidate's score from its probes at a few frames (higher is better): what of the subject is seen, never from inside a thing */
export function scoreOf(probes, cost = 0) {
  if (probes.some((p) => p.inside)) return { score: -10, why: 'camera inside a piece or a body' };
  const vis = Math.min(...probes.map((p) => p.visible)), framed = Math.min(...probes.map((p) => p.inFrame));
  const near = Math.min(...probes.map((p) => (p.nearest == null ? 99 : p.nearest)));
  const score = vis * 1.6 + framed * 0.6 - (near < 0.3 ? 1.2 : near < 0.6 ? 0.4 : 0) - cost;   // a lens against a sleeve shows nothing
  const by = {}; for (const p of probes) if (p.hiddenBy) by[p.hiddenBy] = (by[p.hiddenBy] || 0) + 1;
  return { score, visible: vis, inFrame: framed, nearest: near === 99 ? null : near, hiddenBy: Object.entries(by).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null };
}

// ---------------------------------------------------------------- the stage

/** checks camera.json/cadrage.json (the agent's overrides): { errors } */
export function checkCadrage(cad, shotIds) {
  const errors = [];
  for (const [id, o] of Object.entries(cad?.shots || {})) {
    if (!shotIds.includes(id)) errors.push(`shots.${id}: no such shot`);
    for (const k of Object.keys(o || {})) if (!['size', 'view', 'angle', 'move', 'subject', 'distanceK', 'focalMm', 'keep', 'why'].includes(k)) errors.push(`shots.${id}.${k}: unknown (size, view, angle, move, subject, distanceK, focalMm, keep)`);
  }
  return { errors };
}

export async function buildCamera(slug, { log = () => {}, pictures = true } = {}) {
  const dir = episodeDir(slug);
  const shotsDoc = readJson(path.join(dir, 'shots.json')), dress = readJson(path.join(dir, 'dress.json')), cozy = readJson(path.join(dir, 'cozy.json'));
  if (!dress?.places) return { ok: false, errors: ['nothing dressed yet: film_dress first'], warnings: [] };
  const cad = readJson(path.join(dir, 'cadrage.json'), { shots: {} });
  const script = Object.fromEntries((shotsDoc?.shots || []).map((s) => [s.id, s]));
  const { errors } = checkCadrage(cad, Object.keys(script));
  if (errors.length) return { ok: false, errors, warnings: [] };
  const warnings = [], out = { schema: 'whatif.camera.v1', shots: {} };
  const chrome = chromePath();
  if (!chrome) return { ok: false, errors: ['no Chrome / Chromium here (set CHROME_PATH)'], warnings };
  const places = Object.entries(dress.places);
  const player = await servePlayer(places.map(([, p]) => path.join(dir, p.preview)), path.join(dir, 'vrm')), port = player.port;
  const { default: puppeteer } = await import('puppeteer-core');
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage();
    for (const [i, [place, p]] of places.entries()) {
      log(`${place}: framing`);
      await page.goto(`http://127.0.0.1:${port}/?s=${i}&long=320&t=0`);   // t: paused at load (playing would run on into the next place)
      await page.waitForFunction('window.__READY__', { timeout: 300_000 });
      const preview = readJson(path.join(dir, p.preview));
      const castIds = Object.fromEntries(preview.characters.filter((c) => c.role).map((c) => [c.role, c.id]));
      for (const s of preview.shots) {
        const sc = script[s.name] || {}, o = cad.shots?.[s.name] || {};
        if (o.keep) { out.shots[s.name] = { place, kept: true, cams: s.cams }; continue; }
        // who the picture is about: the first of the choices the set really holds
        const size = o.size || sc.size || 'medium';
        const frames = Array.from({ length: s.to - s.from + 1 }, (_, k) => s.from + k);
        let ids = [];
        for (const choice of subjectChoices(sc, o, castIds)) {
          const found = await page.evaluate((f, ids) => window.__subjectAt(f, ids), frames[0], choice);
          ids = choice.filter((x) => found[x]);
          if (ids.length) break;
        }
        // where the subjects are, every 3rd frame (one call), held in between: the aim is smoothed over ±5 frames anyway
        const t0 = Date.now(), step = 3, sampled = frames.filter((_, k) => k % step === 0 || k === frames.length - 1);
        const track = await page.evaluate((fs_, ids) => window.__subjectTrack(fs_, ids), sampled, ids);
        const at = new Map(sampled.map((f, k) => [f, track[k]]));
        const aims = frames.map((f) => aimOf(at.get(f) ?? at.get(sampled.filter((x) => x <= f).at(-1)), size));
        const first = aims.find(Boolean);
        if (!first) { warnings.push(`${s.name}: nothing to frame (${ids.join(', ')} not found) — CozyClay's camera kept`); out.shots[s.name] = { place, kept: true, cams: s.cams }; continue; }
        const sz = sizeOf(size), view = viewOf(o.view || sc.view), pitchDeg = angleOf(o.angle || sc.angle);
        const fovDeg = o.focalMm ? 2 * Math.atan(18 / o.focalMm) / DEG * 1.0 : sz.fovDeg;
        // a thing has no face of its own: a screen or a phone faces whoever looks at it, hands are filmed from their owner's front
        let facingDeg = first.facing;
        if (facingDeg == null) {
          const owner = ids[0].includes('#') ? ids[0].split('#')[0] : subjectChoices(sc, {}, castIds).find((l) => l.every((x) => !x.includes('#') && Object.values(castIds).includes(x)))?.[0];
          const who = owner && (await page.evaluate((f, ids) => window.__subjectAt(f, ids), frames[0], [owner]))[owner];
          facingDeg = who ? (ids[0].includes('#') ? who.yawDeg : who.yawDeg + 180) : 0;
        }
        const base = { facingDeg, azDeg: view.azDeg, pitchDeg, heightM: first.heightM, fovDeg, distK: o.distanceK || 1 };
        const move = o.move || sc.move || 'static', moveFn = moveOf(move, s.from + 1), follow = follows(move);
        const sample = [0, Math.floor(frames.length / 2), frames.length - 1].filter((v, k, a) => a.indexOf(v) === k);
        let best = null;
        const cands = candidatesOf(base);
        const camsOf = cands.map((c) => shotCams({ ...c, distK: c.distK * (base.distK || 1) }, aims.map((a) => a || first), moveFn, follow));
        const probes = [];
        for (const k of sample) probes.push(await page.evaluate((f, ids, cams) => window.__probeCams(f, ids, cams), frames[k], ids, camsOf.map((cs) => cs[k])));
        cands.forEach((c, j) => {
          const sc2 = scoreOf(probes.map((pr) => pr[j]), c.cost);
          if (!best || sc2.score > best.score) best = { ...sc2, j, azDeg: c.azDeg, distK: c.distK, wideK: c.wideK, fovDeg: c.fovDeg };
        });
        // CozyClay's own camera, judged the same way, wins when it reads better (an agent may have keyed it on purpose)
        const orig = [];
        for (const k of sample) orig.push((await page.evaluate((f, ids, cams) => window.__probeCams(f, ids, cams), frames[k], ids, [s.cams[Math.min(k, s.cams.length - 1)]]))[0]);
        const origScore = scoreOf(orig, 0.15);
        const chosen = origScore.score > best.score ? { from: 'cozyclay', ...origScore, cams: s.cams } : { from: 'studio', ...best, cams: camsOf[best.j] };
        out.shots[s.name] = {
          place, subject: ids, size, view: o.view || sc.view || 'front', angle: o.angle || sc.angle || 'eye', move,
          from: chosen.from, visible: r4(chosen.visible ?? 0), inFrame: r4(chosen.inFrame ?? 0), nearest: chosen.nearest ?? null, hiddenBy: chosen.hiddenBy ?? null,
          ...(chosen.from === 'studio' ? { azOffsetDeg: r4(best.azDeg - view.azDeg), distK: best.distK, ...(best.wideK ? { wideK: best.wideK, fovDeg: r4(best.fovDeg) } : {}) } : {}),
          cams: chosen.cams,
        };
        log(`  ${s.name}: ${chosen.from}, ${Math.round((chosen.visible ?? 0) * 100)} % seen (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
        if ((chosen.visible ?? 0) < 0.45) warnings.push(`${s.name}: the subject stays hidden (${Math.round((chosen.visible ?? 0) * 100)} % seen at best)${chosen.hiddenBy ? `, mostly by « ${chosen.hiddenBy} »` : ''} — move that piece (plateau.json) or choose another view (cadrage.json)`);
      }
    }
  } finally {
    await browser.close().catch(() => {});
    player.close();
  }
  writeJson(path.join(dir, 'camera.json'), out);
  // the stills, dressed and framed, then Jev's screening: the agent looks at what Jev doubts
  let images = [], screened = {};
  if (pictures) {
    try {
      const stills = await makeStills(slug, { log, outName: 'camera' });
      images = stills.sheet ? [stills.sheet] : [];
      if (jevOn()) {
        await Promise.all(stills.files.map(async (s) => {
          const r = await screenShot(s.file, { what: `A shot of an animated short: ${script[s.shot]?.see || ''}`, checks: { subject: 'A person or the object the shot is about is clearly visible and readable.' } });
          if (r) screened[s.shot] = r;
        }));
        for (const [shot, r] of Object.entries(screened)) if (r.blocked > 0.6 || r.subject < 0.4) warnings.push(`${shot}: Jev doubts this picture (blocked ${r.blocked.toFixed(2)}, subject visible ${r.subject.toFixed(2)}) — look at it`);
      }
      for (const [shot, r] of Object.entries(screened)) out.shots[shot].jev = r;
      writeJson(path.join(dir, 'camera.json'), out);
    } catch (e) { warnings.push(`no pictures: ${e.message.slice(0, 300)}`); }
  }
  const notes = [jevOn() ? `Jev: ${jevSpent()} input tokens` : "Jev: off (TYPE_SAFE_API_KEY not set, or FILM_JEV=off) — the pictures were not screened"];
  markStage(slug, 'camera', { files: ['camera.json', ...images], inputs: hashOf(cad, dress, (shotsDoc?.shots || []).map((s) => [s.id, s.size, s.view, s.angle, s.move, s.subject])), notes: [...warnings, ...notes] });
  return { ok: true, errors: [], warnings, notes, shots: out.shots, images };
}

export function report(r) {
  if (!r.ok) return [`NOT FRAMED — ${r.errors.length} error(s):`, ...r.errors.map((e) => `- ${e}`)].join('\n');
  const lines = [`OK — ${Object.keys(r.shots).length} shot(s) framed`];
  for (const [id, s] of Object.entries(r.shots)) {
    if (s.kept) { lines.push(`  ${id}: CozyClay's camera kept`); continue; }
    const j = s.jev ? `, Jev: blocked ${s.jev.blocked?.toFixed(2)} subject ${s.jev.subject?.toFixed(2)}` : '';
    lines.push(`  ${id} (${s.place}): ${s.size} ${s.view} ${s.angle}, ${s.move} — ${s.from === 'cozyclay' ? 'CozyClay\'s camera reads best' : `${s.azOffsetDeg ? `${s.azOffsetDeg > 0 ? '+' : ''}${s.azOffsetDeg}° round, ` : ''}${s.wideK ? `×${s.wideK} nearer on a ${Math.round(s.fovDeg)}° lens` : `×${s.distK} distance`}`}; ${Math.round(s.visible * 100)} % of ${s.subject.join(', ')} seen${s.nearest != null && s.nearest < 0.6 ? `, something ${s.nearest} m in front` : ''}${j}`);
  }
  if (r.images?.length) lines.push(`picture: ${r.images.join(', ')} (every shot framed — look at it)`);
  lines.push(...(r.notes || []).map((n) => `note: ${n}`));
  if (r.warnings?.length) lines.push('', 'warnings:', ...r.warnings.map((w) => `- ${w}`));
  return lines.join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const [slug] = process.argv.slice(2);
  if (!slug) { console.error('usage: node film/camera.mjs <slug>'); process.exit(2); }
  buildCamera(slug, { log: (m) => console.error(m) }).then((r) => { console.log(report(r)); process.exit(r.ok ? 0 : 1); }).catch((e) => { console.error(e.stack || e.message); process.exit(1); });
}
