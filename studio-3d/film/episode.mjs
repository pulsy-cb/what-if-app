// One folder per episode, and a small ledger (studio.json) of the stages it has been through, so the work can stop at any
// stage and start again from there: each stage records when it ran, the files it wrote and a hash of the inputs it read.
// A stage whose inputs changed since it ran is stale, and so is every stage after it.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
/** the stages, in the order an episode goes through them */
export const STAGES = ['source', 'script', 'cozy', 'motion', 'cast', 'dress', 'camera', 'face', 'vfx', 'sound', 'render'];

export const episodesDir = () => path.resolve(process.env.STUDIO_EPISODES_DIR || path.join(here, '..', 'episodes'));
export const slugOk = (slug) => /^[a-z0-9][a-z0-9-]{0,47}$/.test(String(slug || ''));

export function episodeDir(slug) {
  if (!slugOk(slug)) throw new Error(`bad episode slug ${JSON.stringify(slug)}: lowercase letters, digits and dashes`);
  return path.join(episodesDir(), slug);
}

export const readJson = (file, fallback = null) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
export const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n'); };

/** a short hash of files (missing files count as empty) and plain values, for "did the inputs change" */
export function hashOf(...things) {
  const h = crypto.createHash('sha256');
  for (const t of things) {
    if (typeof t === 'string' && fs.existsSync(t) && fs.statSync(t).isFile()) h.update(fs.readFileSync(t));
    else h.update(JSON.stringify(t ?? null));
    h.update('\0');
  }
  return h.digest('hex').slice(0, 16);
}

export function ledger(slug) {
  const file = path.join(episodeDir(slug), 'studio.json');
  return readJson(file, { slug, stages: {} });
}

/** record that a stage ran: { files: [...relative paths], inputs: hash } */
export function markStage(slug, stage, { files = [], inputs = null, notes = [] } = {}) {
  if (!STAGES.includes(stage)) throw new Error(`unknown stage ${stage}`);
  const l = ledger(slug);
  l.stages[stage] = { at: new Date().toISOString(), files, inputs, notes };
  // a stage run again makes everything after it out of date
  for (const later of STAGES.slice(STAGES.indexOf(stage) + 1)) if (l.stages[later]) l.stages[later].stale = true;
  writeJson(path.join(episodeDir(slug), 'studio.json'), l);
  return l;
}

/** where an episode stands: done stages, stale stages, the next stage to run */
export function status(slug) {
  const l = ledger(slug), done = [], stale = [];
  for (const s of STAGES) { const r = l.stages[s]; if (r) (r.stale ? stale : done).push(s); }
  const next = STAGES.find((s) => !l.stages[s] || l.stages[s].stale) || null;
  return { slug, done, stale, next };
}
