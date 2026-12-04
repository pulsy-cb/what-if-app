// Step 8b: a Poly Pizza model as an index entry the placement can use like a Polyfork one — with no knobs.
// Its units are unknown (metres, centimetres, a unit cube), its front is glTF's convention (+z, unverified), its
// origin is wherever the author left it: all three are read here, measured, and recorded.
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { getPolyPizzaModel, localModelPath, measureGlbBox } from '../src/polypizza-registry.mjs';

export const PP = 'pp:';
export const isGlbId = (id) => String(id).startsWith(PP);
const r3 = (v) => Math.round(v * 1000) / 1000;

// units a model may be authored in: metres, centimetres, millimetres, inches
const UNITS = [1, 0.01, 0.001, 0.0254];
/** The unit that brings the model closest to the target size (sorted dimensions: the quarter turn is not known yet). */
export function glbUnit(sizeM, target) {
  const a = [...sizeM].sort((x, y) => x - y), b = [...target].sort((x, y) => x - y);
  const gap = (u) => a.reduce((t, v, i) => t + Math.abs(Math.log((v * u) / b[i])), 0);
  return UNITS.reduce((best, u) => (gap(u) < gap(best) - 1e-9 ? u : best), 1);
}

/** Authors turn their models any way: a flat piece (monitor, cabinet) faces along its shorter horizontal axis. Which side is not known. */
export function frontOf([w, , d]) {
  if (Math.abs(w - d) <= 0.25 * Math.max(w, d)) return { local: [0, 1], evidence: 'near-square footprint: glTF convention (+z), unverified', conventionHolds: null };
  return d < w ? { local: [0, 1], evidence: 'shorter horizontal axis is z: faces +z (side by convention, unverified)', conventionHolds: null }
    : { local: [1, 0], evidence: 'shorter horizontal axis is x: faces +x (side by convention, unverified)', conventionHolds: null };
}

/** The index entry of a downloaded model (size in its own units; place.mjs scales it by the unit it picks). */
export function glbEntry(meta, bytes) {
  const box = measureGlbBox(bytes);
  if (!box) return { id: PP + meta.id, title: meta.title, error: 'no bounds in the file' };
  return {
    id: PP + meta.id, title: meta.title, class: 'prop', kit: null, triangles: meta.triangles, catalogSizeM: null, tags: [],
    local: true, source: 'polypizza', glb: { id: meta.id, min: box.min, max: box.max },
    sizeM: box.size, minY: box.min[1], centerXZ: [r3((box.min[0] + box.max[0]) / 2), r3((box.min[2] + box.max[2]) / 2)],
    knobs: {}, colorKnobs: [], front: frontOf(box.size),
    license: meta.license, author: meta.author, attribution: meta.attribution, page: meta.page || `https://poly.pizza/m/${meta.id}`,
  };
}

/** Download (once) and measure a Poly Pizza model; the entry to merge into the index. */
export async function fetchGlbEntry(id) {
  const meta = await getPolyPizzaModel(id);
  return glbEntry(meta, fs.readFileSync(localModelPath(id)));
}

// Node has no image decoder: the geometry is what settling measures, so the textures are dropped before parsing
function geometryOnly(buf) {
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
  delete gltf.images; delete gltf.textures; delete gltf.samplers;
  for (const m of gltf.materials || []) {
    for (const k of ['normalTexture', 'occlusionTexture', 'emissiveTexture']) delete m[k];
    for (const k of ['baseColorTexture', 'metallicRoughnessTexture']) delete m.pbrMetallicRoughness?.[k];
  }
  const json = Buffer.from(JSON.stringify(gltf)); const pad = Buffer.alloc((4 - (json.length % 4)) % 4, 0x20);
  const rest = buf.subarray(20 + jsonLen); const body = Buffer.concat([json, pad]);
  const head = Buffer.alloc(20); head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + body.length + rest.length, 8); head.writeUInt32LE(body.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  const out = Buffer.concat([head, body, rest]);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.length);
}

const scenes = new Map();
/** Hand a parsed scene to the factory (tests, and models that arrive some way other than the cache). */
export const registerGlbScene = (raw, scene) => scenes.set(raw, scene);
/** createAsset-shaped factory for a Poly Pizza id: params.unit scales the model to metres. */
export async function glbFactory(id) {
  const raw = id.slice(PP.length);
  if (!scenes.has(raw)) {
    const file = localModelPath(raw); if (!file) throw new Error(`Poly Pizza model ${raw} is not downloaded`);
    scenes.set(raw, await new Promise((res, rej) => new GLTFLoader().parse(geometryOnly(fs.readFileSync(file)), '', (g) => res(g.scene), rej)));
  }
  return (params = {}) => { const g = new THREE.Group(); g.add(scenes.get(raw).clone(true)); g.scale.setScalar(params.unit ?? 1); return g; };
}

/** CC-BY asks for the author to be named: one line per Poly Pizza model that stands in the scene (Polyfork models need none). */
export function creditsFor(run, idx) {
  const lines = run.map((r) => r.chosen && r.chosen.status === 'ok' ? idx.models[r.chosen.model.id] : null)
    .filter((m) => m?.source === 'polypizza').map((m) => m.attribution || `${m.title} by ${m.author} (${m.license}), ${m.page}`);
  return [...new Set(lines)];
}
