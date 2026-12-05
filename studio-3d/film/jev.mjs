// Jev (TypeSafe's "System One" model): fast, cheap, typed judgments — a choice among options, a score on a rubric, a
// yes/no probability ("noul"), a box in an image. The studio asks it what a deterministic rule decides badly (which model
// is the thing the script means, is this shot readable, which sound fits) and what would otherwise cost the main agent
// vision tokens. ~$0.04 per million input tokens, outputs free, ~0.2 s a call. https://docs.typesafe.ai
//
// Every caller has a deterministic fallback: without TYPE_SAFE_API_KEY (or when the API fails), jev() answers null.
import fs from 'node:fs';
import path from 'node:path';

const URL_ = () => (process.env.TYPESAFE_URL || 'https://api.typesafe.ai').replace(/\/$/, '') + '/v1/systemone';
export const jevKey = () => String(process.env.TYPE_SAFE_API_KEY || process.env.TYPESAFE_API_KEY || '').trim();
export const jevOn = () => !!jevKey() && process.env.FILM_JEV !== 'off';

let spent = 0;
/** input tokens used by this process (what the run cost: × $0.042 / 1e6) */
export const jevSpent = () => spent;

/** an image for the state or the criteria: { ref, asset } — a JPEG/PNG file between 280 and 1568 px a side */
export function jevImage(file, ref = null) {
  const ext = path.extname(file).slice(1).toLowerCase();
  return { ref: ref || `img-${Math.random().toString(36).slice(2, 10)}`, asset: { type: 'image', format: ext === 'png' ? 'png' : 'jpg', data_base64: fs.readFileSync(file).toString('base64') } };
}

/**
 * Ask Jev. state: a string or an object (an image goes in it as its ref; pass the image in `images`). questions:
 * { id: { type: 'choice', instructions, criteria: { option: description } } | { type: 'score', instructions, criteria: [low…high] }
 *   | { type: 'noul', instructions } | { type: 'box', instructions } }.
 * Answers { id: { choice, confidence, probabilities } | { score, … } | { noul } | { box, confidence } }, or null when Jev
 * is not configured or fails (the caller falls back).
 */
export async function jev(state, questions, { images = [], timeoutMs = 30_000, retries = 2 } = {}) {
  if (!jevOn()) return null;
  const body = { model: process.env.FILM_JEV_MODEL || 'jev-latest', state, questions };
  if (images.length) body.assets = Object.fromEntries(images.map((i) => [i.ref, i.asset]));
  const headers = { Authorization: `Bearer ${jevKey()}`, 'Content-Type': 'application/json', ...(images.length ? { 'TypeSafe-Danger-Zone-Images': 'true' } : {}) };
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(URL_(), { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
      if (res.status === 429 || res.status >= 500) throw Object.assign(new Error(`Jev HTTP ${res.status}`), { retry: true });
      if (!res.ok) { process.env.FILM_JEV_DEBUG && console.error(`Jev HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`); return null; }
      const r = await res.json();
      spent += r.usage?.input_tokens || 0;
      return r.answers || null;
    } catch (e) {
      if (attempt >= retries || (!e.retry && e.name !== 'TimeoutError')) { process.env.FILM_JEV_DEBUG && console.error(`Jev: ${e.message}`); return null; }
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
}

/** a picture of a shot, screened: { blocked, face, … } probabilities (0–1), or null without Jev */
export async function screenShot(file, { what = 'One frame of an animated short film.', checks = {} } = {}) {
  const img = jevImage(file, 'frame');
  const questions = {
    blocked: { type: 'noul', instructions: 'The camera\'s view is mostly blocked by a wall, an object or a body very close to the lens, so the scene cannot be read.' },
    ...Object.fromEntries(Object.entries(checks).map(([k, instructions]) => [k, { type: 'noul', instructions }])),
  };
  const a = await jev({ frame: 'frame', about: what }, questions, { images: [img] });
  return a && Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v.noul ?? v.score ?? v.choice ?? null]));
}
