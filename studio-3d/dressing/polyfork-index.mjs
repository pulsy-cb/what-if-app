// Step 5: an index of the Polyfork models the dressing layer can pick from, measured once and kept as data.
// For each model: real size, where its origin is, which way it faces, and what each knob does to its size — so the
// placement (step 6) can pick a model whose knobs absorb the gap before it ever scales anything.
//   node studio-3d/dressing/polyfork-index.mjs            rebuild index/polyfork-index.json from the local models
//
// Measured, not trusted: the catalogue's size_m is compared with the model's real bounding box. The front is +Z by
// Polyfork's convention; here it is checked against the geometry (the mass of a chair back / bed head sits behind).
// Knob probing: a range knob is built at its min and max, a short choice knob at each option; a knob that moves
// the box by more than 2 % is recorded with the sizes it gives. Knobs are probed one at a time from the defaults.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as THREE from 'three';

const here = path.dirname(fileURLToPath(import.meta.url));
const POLYFORK = path.resolve(here, '../polyfork');
export const INDEX_PATH = path.join(here, 'index', 'polyfork-index.json');
const r3 = (v) => Math.round(v * 1000) / 1000;
const sizeOf = (g) => { g.updateMatrixWorld(true); const b = new THREE.Box3().setFromObject(g); return { size: b.getSize(new THREE.Vector3()).toArray(), min: b.min.toArray(), max: b.max.toArray() }; };

/** The OPTIONS block of a model's header: name, type, default, range / choices (a truncated choice list is dropped). */
export function parseOptions(src) {
  const block = src.split('OPTIONS')[1]?.split(/Every option is described|SPECS/)[0] || '';
  const knobs = [];
  for (const line of block.split('\n')) {
    const m = /^\s*\*\s{2,}(\w+)\s+(choice|range|color|toggle|boolean|number|text)\s+(.*?)\s*$/.exec(line);
    if (!m) continue;
    const [, name, type, rest] = m;
    if (type === 'range') { const r = /^(\S+)\s+(-?[\d.]+) to (-?[\d.]+)/.exec(rest); if (r) knobs.push({ name, type, default: Number(r[1]), min: Number(r[2]), max: Number(r[3]) }); }
    else if (type === 'choice') {
      const quoted = [...rest.matchAll(/'([^']*)'/g)].map((x) => x[1]);
      if (rest.includes('…') || quoted.length < 2) { knobs.push({ name, type, default: quoted[0], choices: null }); continue; }
      knobs.push({ name, type, default: quoted[0], choices: quoted.slice(1) });
    } else knobs.push({ name, type });
  }
  return knobs;
}

/** Which way is the front? Compare the mass high up with the mass overall along z and x: a back (chair, sofa, bed head) sits behind. */
function frontSignal(g) {
  g.updateMatrixWorld(true);
  const pts = []; const v = new THREE.Vector3();
  g.traverse((o) => { const pos = o.geometry?.attributes?.position; if (!pos || !o.isMesh) return; for (let i = 0; i < pos.count; i += 1) { v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld); pts.push(v.toArray()); } });
  if (pts.length < 20) return null;
  const ys = pts.map((p) => p[1]), top = Math.max(...ys), bot = Math.min(...ys), h = top - bot;
  const upper = pts.filter((p) => p[1] > bot + 0.7 * h), low = pts.filter((p) => p[1] <= bot + 0.7 * h);
  if (upper.length < 8 || low.length < 8 || h < 0.3) return null;
  const mean = (a, i) => a.reduce((s, p) => s + p[i], 0) / a.length;
  const ext = (i) => Math.max(...pts.map((p) => p[i])) - Math.min(...pts.map((p) => p[i]));
  const dz = (mean(upper, 2) - mean(low, 2)) / (ext(2) || 1), dx = (mean(upper, 0) - mean(low, 0)) / (ext(0) || 1);
  if (Math.abs(dz) >= 0.12 && Math.abs(dz) > 2 * Math.abs(dx)) return { backAt: dz > 0 ? '+z' : '-z', strength: r3(Math.abs(dz)) };
  if (Math.abs(dx) >= 0.12 && Math.abs(dx) > 2 * Math.abs(dz)) return { backAt: dx > 0 ? '+x' : '-x', strength: r3(Math.abs(dx)) };
  return null;
}

// knobs that clutter or open a model (a lived-in desk, an open wardrobe) move its box without sizing it: placement ignores them
const DECOR_KNOB = /^(lived_in|occupancy|era|clutter|state|swing|ajar|open|mount|bay|front|screens|style|variant|cushion)$/;

async function probe(id, catalogEntry) {
  const file = path.join(POLYFORK, `${id}.mjs`);
  const src = fs.readFileSync(file, 'utf8');
  const { createAsset } = await import(pathToFileURL(file).href);
  const knobs = parseOptions(src);
  const base = createAsset(); const b = sizeOf(base);
  const entry = {
    sizeM: b.size.map(r3), minY: r3(b.min[1]), centerXZ: [r3((b.min[0] + b.max[0]) / 2), r3((b.min[2] + b.max[2]) / 2)],
    parts: Object.keys(catalogEntry?.rigged_parts || {}).length ? catalogEntry.rigged_parts : undefined,
    knobs: {}, colorKnobs: knobs.filter((k) => k.type === 'color').map((k) => k.name),
  };
  // a geometry reading means something only where a back exists (seat, bed head, case); a desk's raised part may be a hutch behind or a ledge in front, a door's mass is its handle
  const hasBack = /chair|armchair|sofa|couch|bench|stool|\bbed\b|wardrobe|bookcase|shelf|cabinet|locker|sink/i.test(catalogEntry?.title || '') && !/door/i.test(catalogEntry?.title || '');
  const front = hasBack ? frontSignal(base) : null;
  entry.front = front ? { local: front.backAt === '-z' ? [0, 1] : front.backAt === '+z' ? [0, -1] : front.backAt === '-x' ? [1, 0] : [-1, 0], evidence: `back mass at ${front.backAt} (${front.strength})`, conventionHolds: front.backAt === '-z' } : { local: [0, 1], evidence: hasBack ? 'convention (+z): the geometry shows no clear back' : 'convention (+z): no back to read (a raised part may be a hutch or a ledge)', conventionHolds: null };
  const tries = [];
  for (const k of knobs) {
    if (k.type === 'range') tries.push([k, 'min', { [k.name]: k.min }], [k, 'max', { [k.name]: k.max }]);
    else if (k.type === 'choice' && k.choices && k.choices.length <= 6) for (const c of k.choices) tries.push([k, c, { [k.name]: c }]);
  }
  for (const [k, label, params] of tries) {
    let s; try { s = sizeOf(createAsset(params)).size; } catch { continue; }
    if (s.some((v, i) => Math.abs(v - b.size[i]) > 0.02 * Math.max(b.size[i], 0.05))) {
      const slot = entry.knobs[k.name] ||= { role: DECOR_KNOB.test(k.name) ? 'decor' : 'size', type: k.type, default: k.default, ...(k.type === 'range' ? { min: k.min, max: k.max } : { choices: k.choices }), sizeAt: {} };
      slot.sizeAt[label] = s.map(r3);
    }
  }
  return entry;
}

/** One model's index entry: catalogue facts, then (when the .mjs is local) the measured size, front and knobs. */
export async function indexEntry(id, c) {
  const base = {
    id, title: c.title, class: c.class, kit: c.kit, triangles: c.triangles, catalogSizeM: c.size_m ? [c.size_m.x, c.size_m.y, c.size_m.z] : null,
    tags: [...new Set(`${c.title} ${c.description || ''}`.toLowerCase().match(/[a-zà-ÿ]{3,}/g) || [])].slice(0, 40),
    license: 'polyfork free: own-project use, no resale of the file',
  };
  if (!fs.existsSync(path.join(POLYFORK, `${id}.mjs`))) return { ...base, local: false, sizeM: base.catalogSizeM, front: { local: [0, 1], evidence: 'convention (+z), not measured: model not downloaded' } };
  try { return { ...base, local: true, ...(await probe(id, c)) }; } catch (e) { return { ...base, local: true, error: String(e.message).slice(0, 120) }; }
}

export async function buildIndex({ log = () => {} } = {}) {
  const catalog = JSON.parse(fs.readFileSync(path.join(POLYFORK, 'catalog.json'), 'utf8'));
  const out = {};
  for (const [id, c] of Object.entries(catalog)) {
    out[id] = await indexEntry(id, c);
    if (out[id].error) log(`! ${id}: ${out[id].error}`);
  }
  return { schema: 'dressing.polyfork-index.v1', builtAt: new Date().toISOString().slice(0, 10), count: Object.keys(out).length, models: out };
}

// Models fetched on demand (step 8) depend on what this machine downloaded: kept apart from the committed index, merged on load.
export const EXTRA_PATH = path.join(here, 'index', 'polyfork-extra.json');
export function loadIndex({ extra = true } = {}) {
  const idx = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8'));
  if (extra && fs.existsSync(EXTRA_PATH)) { Object.assign(idx.models, JSON.parse(fs.readFileSync(EXTRA_PATH, 'utf8'))); idx.count = Object.keys(idx.models).length; }
  return idx;
}
export function saveExtra(entries) {
  const cur = fs.existsSync(EXTRA_PATH) ? JSON.parse(fs.readFileSync(EXTRA_PATH, 'utf8')) : {};
  fs.writeFileSync(EXTRA_PATH, JSON.stringify({ ...cur, ...entries }));
}

/** Text search on title and description words (French or English words are matched against the English tags as given). */
export function searchIndex(idx, query, { limit = 10, cls = null } = {}) {
  const words = String(query).toLowerCase().match(/[a-zà-ÿ]{3,}/g) || [];
  return Object.values(idx.models)
    .filter((m) => !m.error && (!cls || m.class === cls))
    .map((m) => ({ m, score: words.reduce((s, w) => s + (m.title.toLowerCase().includes(w) ? 3 : 0) + (m.tags.includes(w) ? 1 : 0), 0) }))
    .filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.m.triangles - b.m.triangles).slice(0, limit).map((x) => x.m);
}

if (process.argv[1]?.endsWith('polyfork-index.mjs')) {
  const t = performance.now();
  const idx = await buildIndex({ log: console.error });
  fs.mkdirSync(path.dirname(INDEX_PATH), { recursive: true });
  fs.writeFileSync(INDEX_PATH, JSON.stringify(idx));
  const ms = Object.values(idx.models);
  const measured = ms.filter((m) => m.local && !m.error);
  const front = measured.map((m) => m.front.conventionHolds);
  console.log(`index: ${ms.length} models, ${measured.length} measured, ${ms.filter((m) => m.error).length} errors, ${ms.filter((m) => !m.local).length} catalogue only — ${((performance.now() - t) / 1000).toFixed(1)} s`);
  console.log(`front: +z confirmed on ${front.filter((v) => v === true).length}, contradicted on ${front.filter((v) => v === false).length}, nothing to read on ${front.filter((v) => v === null).length}`);
  console.log(`models with size knobs: ${measured.filter((m) => Object.keys(m.knobs).length).length}`);
  const off = measured.filter((m) => m.catalogSizeM && m.sizeM.some((v, i) => Math.abs(v - m.catalogSizeM[i]) > 0.02));
  console.log(`size differs from the catalogue by more than 2 cm: ${off.length}`, off.slice(0, 5).map((m) => `${m.id} ${m.sizeM} vs ${m.catalogSizeM}`));
}
