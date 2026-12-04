// Poly Pizza (https://poly.pizza) — low-poly CC0 / CC-BY GLB models: search, download, measure.
//
// Complements Polyfork: when no catalogue asset matches a story object (a mug, a letter, a toy),
// the crew can search here instead of building a box-made prop_recipe. The API gives title,
// thumbnail, triangle count and licence; the real-world size is not in the API, so the GLB is
// downloaded once and measured (glTF POSITION accessors carry min/max, no mesh decoding needed).
//
// Only CC0 and CC-BY models are accepted (no NC / unknown licences), and every downloaded model
// is recorded with its attribution in polypizza/index.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
export const POLYPIZZA_DIR = path.resolve(SRC_DIR, '..', 'polypizza');
export const POLYPIZZA_MODELS_DIR = path.join(POLYPIZZA_DIR, 'models');
const INDEX_PATH = path.join(POLYPIZZA_DIR, 'index.json');
const API_BASE = 'https://api.poly.pizza/v1.1';
const FILE_HOST = 'static.poly.pizza';
const MAX_GLB_BYTES = 25 * 1024 * 1024;
const MODEL_ID_RE = /^[A-Za-z0-9_-]{4,32}$/;

export const isValidModelId = (id) => typeof id === 'string' && MODEL_ID_RE.test(id);

/** CC0 and CC-BY (any version) only: no NC, no ND-restricted or unknown licences. */
export function isAcceptedLicense(licence) {
  const l = String(licence || '').trim().toUpperCase();
  return /^CC0(\s|$)/.test(l) || /^CC-BY(\s|$)/.test(l);
}

export function normalizeResult(raw) {
  return {
    id: raw.ID,
    title: raw.Title,
    category: raw.Category || null,
    tags: raw.Tags || [],
    triangles: raw['Tri Count'] ?? null,
    license: raw.Licence,
    author: raw.Creator?.Username || null,
    attribution: raw.Attribution || null,
    thumbnail: raw.Thumbnail || null,
    animated: Boolean(raw.Animated),
    download: raw.Download || null,
  };
}

function apiKey() {
  const key = String(process.env.POLY_PIZZA_API_KEY || '').trim();
  if (!key) throw new Error('POLY_PIZZA_API_KEY is not set (free key: https://poly.pizza/settings/api, then put it in .env)');
  return key;
}

async function api(pathname) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const resp = await fetch(`${API_BASE}${pathname}`, { headers: { 'x-auth-token': apiKey() }, signal: ctrl.signal });
    if (resp.status === 401 || resp.status === 403) throw new Error('Poly Pizza rejected the API key (check POLY_PIZZA_API_KEY)');
    if (resp.status === 429) throw new Error('Poly Pizza rate limit reached, retry in a minute');
    if (!resp.ok) throw new Error(`Poly Pizza HTTP ${resp.status}`);
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @returns {{ total: number, results: ReturnType<typeof normalizeResult>[], skippedLicenses: number }}
 */
export async function searchPolyPizza({ query = '', category = '', limit = 12 } = {}) {
  const q = String(query).trim();
  if (!q) throw new Error('query is required');
  const lim = Math.min(32, Math.max(1, Number(limit) || 12));
  const params = new URLSearchParams({ Limit: String(Math.min(32, lim * 2)), Animated: '0' });
  const data = await api(`/search/${encodeURIComponent(q)}?${params}`);
  const all = (data.results || []).map(normalizeResult);
  // The API's Category filter takes numeric ids; matching on the returned name is stable.
  const wanted = String(category || '').trim().toLowerCase();
  const accepted = all.filter((r) => isAcceptedLicense(r.license) && !r.animated
    && (!wanted || String(r.category || '').toLowerCase().includes(wanted)));
  const index = readIndex();
  return {
    total: data.total ?? all.length,
    skippedLicenses: all.length - accepted.length,
    results: accepted.slice(0, lim).map((r) => ({ ...r, download: undefined, downloaded: Boolean(index[r.id]), sizeM: index[r.id]?.sizeM ?? null })),
  };
}

export function readIndex() {
  try {
    return JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8'));
  } catch {
    return {};
  }
}

export function localModelPath(id) {
  if (!isValidModelId(id)) return null;
  const file = path.join(POLYPIZZA_MODELS_DIR, `${id}.glb`);
  return fs.existsSync(file) ? file : null;
}

/**
 * World-space bounding box [x, y, z] extents (metres, model units) of a GLB, from the glTF node
 * tree and POSITION accessor min/max. Returns null when no mesh declares its bounds.
 */
export function measureGlb(buffer) {
  const b = measureGlbBox(buffer);
  return b ? b.size : null;
}

/** Same measure, with where the box sits: { min, max, size } in model units (the origin matters to stand the model on a floor). */
export function measureGlbBox(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.length < 20 || buf.toString('utf8', 0, 4) !== 'glTF') throw new Error('not a GLB file');
  const jsonLen = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== 0x4e4f534a) throw new Error('GLB has no JSON chunk');
  const gltf = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
  const nodes = gltf.nodes || [];
  const box = new THREE.Box3();
  const visit = (index, parent) => {
    const n = nodes[index];
    if (!n) return;
    const local = new THREE.Matrix4();
    if (n.matrix) local.fromArray(n.matrix);
    else {
      local.compose(
        new THREE.Vector3(...(n.translation || [0, 0, 0])),
        new THREE.Quaternion(...(n.rotation || [0, 0, 0, 1])),
        new THREE.Vector3(...(n.scale || [1, 1, 1])),
      );
    }
    const world = parent.clone().multiply(local);
    if (n.mesh !== undefined) {
      for (const prim of gltf.meshes?.[n.mesh]?.primitives || []) {
        const acc = gltf.accessors?.[prim.attributes?.POSITION];
        if (!acc?.min || !acc?.max) continue;
        for (const x of [acc.min[0], acc.max[0]]) {
          for (const y of [acc.min[1], acc.max[1]]) {
            for (const z of [acc.min[2], acc.max[2]]) box.expandByPoint(new THREE.Vector3(x, y, z).applyMatrix4(world));
          }
        }
      }
    }
    for (const child of n.children || []) visit(child, world);
  };
  const scene = gltf.scenes?.[gltf.scene ?? 0];
  for (const root of scene?.nodes || []) visit(root, new THREE.Matrix4());
  if (box.isEmpty()) return null;
  const s = box.getSize(new THREE.Vector3());
  const r = (v) => Math.round(v * 1000) / 1000;
  return { min: box.min.toArray().map(r), max: box.max.toArray().map(r), size: [s.x, s.y, s.z].map(r) };
}

/** Download (once), measure and record a model. Returns the index entry. */
export async function getPolyPizzaModel(id, { force = false } = {}) {
  if (!isValidModelId(id)) throw new Error(`Invalid Poly Pizza model id: ${id}`);
  const index = readIndex();
  if (!force && index[id] && localModelPath(id)) return index[id];

  const meta = normalizeResult(await api(`/model/${encodeURIComponent(id)}`));
  if (!meta.id) throw new Error(`Poly Pizza model not found: ${id}`);
  if (!isAcceptedLicense(meta.license)) throw new Error(`Model "${meta.title}" is licensed ${meta.license}: only CC0 and CC-BY are accepted`);
  if (meta.animated) throw new Error(`Model "${meta.title}" is animated: static props only`);
  const url = new URL(meta.download || '');
  if (url.protocol !== 'https:' || url.hostname !== FILE_HOST) throw new Error(`Unexpected download host: ${url.hostname}`);

  const resp = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!resp.ok) throw new Error(`GLB download failed: HTTP ${resp.status}`);
  const bytes = Buffer.from(await resp.arrayBuffer());
  if (bytes.length > MAX_GLB_BYTES) throw new Error(`GLB too large (${(bytes.length / 1e6).toFixed(1)} MB, max 25)`);
  const sizeM = measureGlb(bytes);

  fs.mkdirSync(POLYPIZZA_MODELS_DIR, { recursive: true });
  fs.writeFileSync(path.join(POLYPIZZA_MODELS_DIR, `${id}.glb`), bytes);
  const entry = {
    id,
    title: meta.title,
    category: meta.category,
    triangles: meta.triangles,
    license: meta.license,
    author: meta.author,
    attribution: meta.attribution,
    thumbnail: meta.thumbnail,
    page: `https://poly.pizza/m/${id}`,
    bytes: bytes.length,
    sizeM,
  };
  fs.writeFileSync(INDEX_PATH, JSON.stringify({ ...readIndex(), [id]: entry }, null, 2));
  return entry;
}

/** Attribution lines (CC-BY requires them) for the models used by an episode. */
export function attributionsFor(ids) {
  const index = readIndex();
  return [...new Set(ids)].map((id) => index[id]?.attribution).filter(Boolean);
}
