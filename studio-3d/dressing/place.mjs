// Step 6: put a real model where a CozyClay box stands. Deterministic: an agent (step 9) only chooses candidates.
//   1. orientation  the model's front (+z) is turned to the piece's front (step 3); with a doubtful front the alternatives
//                   are tried too, and the one that deforms least wins
//   2. knobs        size knobs absorb the gap first (a desk's width, a bed's size), solved against the measured response
//   3. scale        what the knobs cannot absorb is scaled, per axis, within a limit: the stretch between the matched axes
//                   (max scale / min scale - 1) stays under MAX_DEFORMATION and the mean scale under MAX_RESIZE
//   4. position     the model's measured box is centred on the piece's footprint, standing on its base
// Matched axes: footprint always; height too, except where the box height is the back's (chair, bed head) — there the
// height is free and step 7 fixes the contact heights (seat, surface) the motion depends on.
// The result is checked by building the model and measuring it in the world, not computed from the index alone.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as THREE from 'three';

import { isGlbId, glbFactory, glbUnit } from './glb.mjs';
import { materialFor } from './materials.mjs';

/** A title says a word when it has it as a word ("Gatehouse" is not a house), plurals allowed. */
export const titleHits = (title, alts) => { const t = String(title).toLowerCase().split(/[^a-z0-9]+/); return alts.some((words) => words.length && words.every((w) => t.includes(w) || t.includes(`${w}s`) || t.includes(`${w}es`))); };
const POLYFORK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../polyfork');
export const MAX_DEFORMATION = 0.15, MIN_SCALE = 0.75, MAX_SCALE = 1.3;
const ABS_OK_M = 0.02;                                                   // an axis off by less than 2 cm is a match (a keyboard 7 mm too thick is not a 27 % deformation)
const r3 = (v) => Math.round(v * 1000) / 1000;
const sizeOf = (g) => { g.updateMatrixWorld(true); const b = new THREE.Box3().setFromObject(g); return { size: b.getSize(new THREE.Vector3()).toArray(), min: b.min.toArray(), max: b.max.toArray() }; };
const headingOf = ([x, z]) => Math.round((Math.atan2(x, z) * 180) / Math.PI + 360) % 360;

/** The placed model as a THREE group in world coordinates (what the viewer and the settling measure). */
export async function buildPlaced(p) {
  const create = await factory(p.model.id); const holder = new THREE.Group(); holder.add(create(p.params));
  holder.scale.set(...p.scale); holder.rotation.y = (p.yawDeg * Math.PI) / 180; holder.position.set(...p.pos); holder.updateMatrixWorld(true); return holder;
}

// What the scene calls things -> what to look for. Each entry is a list of alternatives; a model's title must contain
// every word of at least one alternative (the index is English; the scene may be French).
export const WORDS = {
  // interior
  lit: [['bed']], bed: [['bed']], chaise: [['chair']], chair: [['chair']], fauteuil: [['armchair']], bureau: [['desk']], desk: [['desk']],
  commode: [['sideboard'], ['filing', 'cabinet'], ['bedside'], ['dresser'], ['drawers'], ['locker']], armoire: [['wardrobe']], ecran: [['monitor']], screen: [['monitor']],
  clavier: [['keyboard']], keyboard: [['keyboard']], souris: [['mouse']], canape: [['sofa']], sofa: [['sofa']], table: [['table']], etagere: [['shelf'], ['bookshelf']],
  bibliotheque: [['bookcase']], lampe: [['lamp']], tapis: [['rug']], ordinateur: [['laptop']], laptop: [['laptop']], tasse: [['mug']], mug: [['mug']],
  radiateur: [['radiator']], rideau: [['curtain']], plante: [['plant']], tabouret: [['stool']], placard: [['cupboard'], ['cabinet']], frigo: [['fridge'], ['refrigerator']],
  four: [['oven']], evier: [['sink']], lavabo: [['basin'], ['sink']], toilettes: [['toilet']], baignoire: [['bathtub'], ['bath']], douche: [['shower']],
  comptoir: [['counter']], tableau: [['blackboard'], ['whiteboard'], ['board']], horloge: [['clock']], tele: [['television'], ['tv']], television: [['television'], ['tv']],
  poubelle: [['bin'], ['trash']], micro: [['microphone'], ['mic']], micro_ondes: [['microwave']], microondes: [['microwave']], miroir: [['mirror']], pupitre: [['lectern'], ['desk']], casier: [['locker']], lavabo_: [['sink']],
  refrigerateur: [['fridge'], ['refrigerator']], frigidaire: [['fridge'], ['refrigerator']], congelateur: [['freezer']], plan_de_travail: [['kitchen', 'counter'], ['countertop'], ['counter']],
  cuisiniere: [['stove'], ['cooker']], plaque: [['stove'], ['hob']], hotte: [['hood']], lave_vaisselle: [['dishwasher']], lave_linge: [['washing', 'machine']], machine_a_laver: [['washing', 'machine']],
  lampe_suspendue: [['pendant', 'lamp'], ['ceiling', 'lamp'], ['pendant', 'light'], ['lamp']], suspension: [['pendant', 'lamp'], ['ceiling', 'lamp']], plafonnier: [['ceiling', 'light'], ['ceiling', 'lamp']],
  lampe_de_bureau: [['desk', 'lamp']], lampe_de_chevet: [['bedside', 'lamp'], ['table', 'lamp']], neon: [['fluorescent'], ['ceiling', 'light'], ['tube', 'light']], ampoule: [['bulb']],
  tour_pc: [['computer', 'tower'], ['pc'], ['computer']], tour: [['computer', 'tower'], ['tower']], unite_centrale: [['computer', 'tower'], ['computer']], ecran_pc: [['monitor']], moniteur: [['monitor']],
  ordinateur_portable: [['laptop']], imprimante: [['printer']], enceinte: [['speaker']], casque: [['headphones'], ['headset']], manette: [['controller'], ['gamepad']], console: [['console']],
  micro_sur_pied: [['microphone', 'stand'], ['microphone'], ['mic']], ring_light: [['ring', 'light'], ['light', 'stand'], ['studio', 'light']], projecteur: [['spotlight'], ['projector']],
  camera: [['camera']], camera_sur_trepied: [['camera', 'tripod'], ['tripod'], ['camera']], trepied: [['tripod']], appareil_photo: [['camera']],
  telephone: [['phone'], ['smartphone']], t_l_phone: [['phone'], ['smartphone']], portable: [['phone'], ['smartphone']], smartphone: [['smartphone'], ['phone']], tablette: [['tablet']],
  caisse: [['cash', 'register'], ['checkout'], ['register']], caisse_enregistreuse: [['cash', 'register']], terminal_de_paiement: [['card', 'terminal'], ['payment', 'terminal'], ['card', 'reader'], ['pos']], terminal: [['terminal'], ['card', 'reader']],
  tapis_de_caisse: [['checkout', 'counter'], ['conveyor']], rayon: [['shelf'], ['shelving'], ['aisle']], rayonnage: [['shelving'], ['shelf']], gondole: [['shelving'], ['shelf']],
  presentoir: [['display', 'stand'], ['display', 'rack'], ['display']], presentoir_de_bonbons: [['candy', 'display'], ['candy'], ['display', 'rack']], vitrine: [['display', 'case'], ['showcase'], ['shop', 'window']],
  chariot: [['shopping', 'cart'], ['trolley'], ['cart']], panier: [['basket']], caddie: [['shopping', 'cart']], panneau_promo: [['sale', 'sign'], ['sign']], enseigne: [['sign']], affiche: [['poster']],
  lit_superpose: [['bunk', 'bed']], table_de_chevet: [['nightstand'], ['bedside', 'table']], table_basse: [['coffee', 'table']], table_de_cuisine: [['kitchen', 'table'], ['dining', 'table'], ['table']],
  bouteille: [['bottle']], verre: [['glass']], assiette: [['plate']], casserole: [['pot'], ['saucepan']], poele: [['pan']], livre: [['book']], carton: [['cardboard', 'box'], ['box']], boite: [['box']], sac: [['bag']],
  valise: [['suitcase']], porte_manteau: [['coat', 'rack']], cadre: [['picture', 'frame'], ['frame']], tableau_blanc: [['whiteboard']], porte: [['door']], fenetre: [['window']], volet: [['shutter']],
  // exterior
  centre_commercial: [['mall'], ['shopping', 'center'], ['store'], ['building']], magasin: [['shop'], ['store']], parking: [['parking']], route: [['road']], trottoir: [['sidewalk'], ['pavement']],
  feu_rouge: [['traffic', 'light']], feu_tricolore: [['traffic', 'light']], passage_pieton: [['crosswalk']], moto: [['motorcycle'], ['motorbike']], scooter: [['scooter']], taxi: [['taxi']],
  pont: [['bridge']], tour_eau: [['water', 'tower']], usine: [['factory']], eglise: [['church']], ecole: [['school']], hopital: [['hospital']], gare: [['station']], station_service: [['gas', 'station']],
  maison: [['house'], ['cottage'], ['home']], immeuble: [['apartment'], ['building']], batiment: [['building']], toit: [['roof']], cloture: [['fence']], haie: [['hedge']],
  banc: [['bench']], arbre: [['tree']], buisson: [['bush'], ['shrub']], voiture: [['car'], ['sedan'], ['hatchback']], bus: [['bus']], camion: [['truck'], ['lorry']],
  velo: [['bicycle'], ['bike']], abri: [['bus', 'shelter'], ['shelter']], lampadaire: [['street', 'lamp'], ['lamp', 'post'], ['lamppost']], poteau: [['pole'], ['post']],
  poteau_arret: [['bus', 'stop'], ['pole']], panneau: [['sign']], panneau_bus: [['bus', 'stop', 'sign'], ['bus', 'sign'], ['sign']], billet: [['ticket'], ['banknote'], ['bill']],
  fontaine: [['fountain']], kiosque: [['kiosk']], escalier: [['stairs'], ['staircase']], parasol: [['parasol'], ['umbrella']], boite_aux_lettres: [['mailbox']],
};
const strip = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** What to search for a piece: the agent's own words first, then the longest known start of its name ("panneau_bus" before "panneau"), then its words. */
export const alternativesFor = (groupId, words = null) => {
  // the agent's phrases come first, each one an alternative of its own words; the name's words follow
  const agent = (words || []).map((w) => (Array.isArray(w) ? w : strip(w).split(/[\s_—-]+/)).filter(Boolean)).filter((a) => a.length);
  const parts = strip(groupId).split(/[_\s—-]+/).filter((w) => w && !/^\d/.test(w));
  for (let n = parts.length; n >= 1; n -= 1) { const k = parts.slice(0, n).join('_'); if (WORDS[k]) return [...agent, ...WORDS[k]]; }
  return [...agent, parts.filter((w) => w.length >= 3)];
};
export const queryFor = (groupId) => alternativesFor(groupId).map((a) => a.join(' ')).join(' ');

const modCache = new Map();
const factory = async (id) => { if (isGlbId(id)) return glbFactory(id); if (!modCache.has(id)) modCache.set(id, (await import(pathToFileURL(path.join(POLYFORK, `${id}.mjs`)).href)).createAsset); return modCache.get(id); };

/** Solve the size knobs against real builds: choices first (greedy), then ranges axis by axis with a secant step. */
async function fitKnobs(entry, target, matched) {
  if (entry.glb) {                                                       // a fixed model: only its units are unknown
    const u = glbUnit(entry.sizeM, target);
    return { params: { unit: u }, built: { size: entry.sizeM.map((v) => v * u), min: entry.glb.min.map((v) => v * u), max: entry.glb.max.map((v) => v * u) }, notes: u === 1 ? [] : [`units ×${u} (model authored in ${u === 0.01 ? 'cm' : u === 0.001 ? 'mm' : 'inches'})`] };
  }
  const create = await factory(entry.id);
  const err = (s) => matched.reduce((a, m, i) => a + (m ? Math.abs(s[i] / target[i] - 1) : 0), 0);
  const knobs = Object.entries(entry.knobs || {}).filter(([, k]) => k.role === 'size');
  const params = {}; const notes = [];
  let cur = sizeOf(create(params));
  for (const [name, k] of knobs.filter(([, k]) => k.type === 'choice')) {
    let best = { v: undefined, e: err(cur.size) };
    for (const c of k.choices) { if (c === k.default) continue; let s; try { s = sizeOf(create({ ...params, [name]: c })).size; } catch { continue; } const e = err(s); if (e < best.e - 0.01) best = { v: c, e }; }
    if (best.v !== undefined) { params[name] = best.v; cur = sizeOf(create(params)); notes.push(`${name}: ${best.v}`); }
  }
  for (const [name, k] of knobs.filter(([, k]) => k.type === 'range' && k.sizeAt?.min && k.sizeAt?.max)) {
    const axis = [0, 1, 2].reduce((b, i) => (Math.abs(k.sizeAt.max[i] - k.sizeAt.min[i]) > Math.abs(k.sizeAt.max[b] - k.sizeAt.min[b]) ? i : b), 0);
    if (!matched[axis]) continue;
    let v = params[name] ?? k.default;
    for (let it = 0; it < 3; it++) {
      const gap = target[axis] - cur.size[axis];
      if (Math.abs(gap) < 0.005) break;
      const slope = (k.sizeAt.max[axis] - k.sizeAt.min[axis]) / (k.max - k.min);
      if (!slope) break;
      const nv = Math.min(k.max, Math.max(k.min, v + gap / slope));
      if (Math.abs(nv - v) < 1e-4) break;
      v = nv; let s; try { s = sizeOf(create({ ...params, [name]: v })); } catch { break; } cur = s; params[name] = r3(v);
    }
    if (params[name] !== undefined) notes.push(`${name}: ${params[name]} (range ${k.min}–${k.max}, ${['x', 'y', 'z'][axis]} ${r3(cur.size[axis])} m)`);
  }
  return { params, built: cur, notes };
}

/** The extents the model must have for a piece facing `front`: local width x depth along the piece's world axes. */
const alongZ = (v) => Math.abs(v[1]) >= Math.abs(v[0]);
const localTarget = (box, front, modelFront = [0, 1]) => (alongZ(front) === alongZ(modelFront) ? [box.size[0], box.size[1], box.size[2]] : [box.size[2], box.size[1], box.size[0]]);

async function evaluate(entry, group, front, heightFree, maxDeformation) {
  const mf = entry.glb ? entry.front.local : [0, 1];                      // Polyfork's front is +z; a glb's is read from its shape
  const target = localTarget(group.box, front, mf);
  const matched = [true, !heightFree, true];
  const { params, built, notes } = await fitKnobs(entry, target, matched);
  const close = built.size.map((v, i) => Math.abs(target[i] - v) <= ABS_OK_M);
  const s = built.size.map((v, i) => (close[i] ? 1 : target[i] / v));
  const ms = s.filter((_, i) => matched[i]);                            // an axis that already matches counts as scale 1
  const deformation = Math.max(...ms) / Math.min(...ms) - 1;
  const mean = Math.exp(ms.reduce((a, v) => a + Math.log(v), 0) / ms.length);
  const scale = [s[0], heightFree ? mean : s[1], s[2]];
  const reasons = [];
  if (deformation > maxDeformation) reasons.push(`deformation ${(deformation * 100).toFixed(1)} % over the ${(maxDeformation * 100).toFixed(0)} % limit`);
  if (mean < MIN_SCALE || mean > MAX_SCALE) reasons.push(`mean scale ${mean.toFixed(2)} outside ${MIN_SCALE}–${MAX_SCALE}`);
  return { front, yawDeg: (headingOf(front) - headingOf(mf) + 360) % 360, target, params, built, notes, scale, deformation, mean, reasons };
}

/** Place one group with one model; returns the placement (status 'ok' | 'rejected') with a measured match. */
export async function placeGroup(group, orientation, entry, { heightFree = false, maxDeformation = MAX_DEFORMATION } = {}) {
  const fronts = [{ front: orientation.front, primary: true }, ...(orientation.confidence < 0.6 ? orientation.alternatives.map((a) => ({ front: a.front, primary: false })) : [])];
  const tried = [];
  for (const f of fronts) tried.push({ ...(await evaluate(entry, group, f.front, heightFree, maxDeformation)), primary: f.primary });
  const primary = tried[0];
  const best = tried.reduce((b, t) => (t.deformation < b.deformation - 0.05 ? t : b), primary);
  const yaw = (best.yawDeg * Math.PI) / 180;
  const centre = [(best.built.min[0] + best.built.max[0]) / 2, (best.built.min[2] + best.built.max[2]) / 2];
  const off = [centre[0] * best.scale[0], centre[1] * best.scale[2]];
  const gc = group.box.center;
  const pos = [gc[0] - (off[0] * Math.cos(yaw) + off[1] * Math.sin(yaw)), group.box.min[1] - best.built.min[1] * best.scale[1], gc[2] - (-off[0] * Math.sin(yaw) + off[1] * Math.cos(yaw))].map(r3);
  // measure what actually stands in the world
  const create = await factory(entry.id); const g = create(best.params); const holder = new THREE.Group(); holder.add(g);
  holder.scale.set(...best.scale); holder.rotation.y = yaw; holder.position.set(...pos); holder.updateMatrixWorld(true);
  const wb = new THREE.Box3().setFromObject(holder);
  const world = { min: wb.min.toArray().map(r3), max: wb.max.toArray().map(r3), size: wb.getSize(new THREE.Vector3()).toArray().map(r3) };
  const sizeErr = world.size.map((v, i) => r3(v / group.box.size[i] - 1));
  const centreErr = [0, 2].map((i) => r3((world.min[i] + world.max[i]) / 2 - gc[i]));
  const notes = [...best.notes];
  if (!best.primary) notes.push(`front turned to ${best.yawDeg}° (the doubtful reading gave ${primary.yawDeg}° at ${(primary.deformation * 100).toFixed(0)} % deformation)`);
  if (heightFree) notes.push('height free: the box height is a back, not the piece; step 7 fixes the contact heights');
  return {
    group: group.id, model: { id: entry.id, title: entry.title }, status: best.reasons.length ? 'rejected' : 'ok', reasons: best.reasons,
    params: best.params, scale: best.scale.map(r3), yawDeg: best.yawDeg, pos,
    deformation: r3(best.deformation), meanScale: r3(best.mean), heightFree,
    target: group.box.size, achieved: world.size, sizeError: sizeErr, centreError: centreErr, notes,
    tried: tried.map((t) => ({ yawDeg: t.yawDeg, deformation: r3(t.deformation), primary: t.primary })),
  };
}

const isHeightFree = (group, orient) => /back slab|bed head/.test(orient.evidence.join(' '));

/** Candidates for a group: search the index by what the scene calls it, local models only. */
export function candidatesFor(idx, groupId, { limit = 6, box = null, words = null } = {}) {
  const alts = alternativesFor(groupId, words);
  const hit = (m) => titleHits(m.title, alts);
  const found = Object.values(idx.models).filter((m) => m.local && !m.error && m.class !== 'kit' && hit(m));   // props, buildings, vehicles…
  // with the box known, keep the models whose size is closest to it (sorted dimensions: the quarter turn is not known yet); else the lightest
  const sorted = (v) => [...v].sort((a, b) => a - b);
  const gap = (m) => { const u = m.glb ? glbUnit(m.sizeM, box.size) : 1; const a = sorted(m.sizeM.map((v) => v * u)), b = sorted(box.size); return a.reduce((t, v, i) => t + Math.abs(Math.log(v / b[i])), 0); };
  return found.sort(box ? (x, y) => gap(x) - gap(y) : (x, y) => x.triangles - y.triangles).slice(0, limit);
}

/** The CozyClay parts of a piece, as drawn, each with a material from its own name (else the piece's, else its colour). */
export function fallbackFor(group, sheet) {
  const objs = (sheet.objects || []).filter((o) => group.members.includes(o.id));
  return { kind: 'cozyclay-shape', parts: objs.flatMap((o) => {
    const own = materialFor(o.name, { fallbackColor: o.color || '#b9b3a8' });
    const m = own.from.startsWith('name') ? own : materialFor(group.id, { fallbackColor: o.color || '#b9b3a8' });
    return (o.box.parts || [{ center: o.box.center, size: o.box.size, yawDeg: o.box.yawDeg }]).map((p) => ({ ...p, material: m, of: o.name }));
  }) };
}

/** Place every group of an oriented sheet: each candidate is tried, the best placement kept; `picks` forces a model per group. */
export async function placeScene(sheet, idx, { picks = {}, limit = 6, maxDeformation = MAX_DEFORMATION } = {}) {
  const out = [];
  for (const group of sheet.groups) {
    const orient = sheet.orientation.groups.find((o) => o.id === group.id);
    const heightFree = isHeightFree(group, orient);
    // a pick is a model id, or { model, maxDeformation, why }: an explicit, recorded decision to accept more deformation for this piece
    const pick = typeof picks[group.id] === 'string' ? { model: picks[group.id] } : picks[group.id];
    const cands = pick?.model ? [idx.models[pick.model]].filter(Boolean) : candidatesFor(idx, group.id, { limit, box: group.box, words: pick?.words });
    const results = [];
    for (const m of cands) {
      const r = await placeGroup(group, orient, m, { heightFree, maxDeformation: pick?.maxDeformation ?? maxDeformation });
      if (pick?.maxDeformation) r.notes.push(`deformation up to ${(pick.maxDeformation * 100).toFixed(0)} % accepted for this piece${pick.why ? `: ${pick.why}` : ''}`);
      results.push(r);
    }
    results.sort((a, b) => (a.status === b.status ? a.deformation - b.deformation : a.status === 'ok' ? -1 : 1));
    const ok = results.some((r) => r.status === 'ok');
    // never a hole: what no model fits keeps its CozyClay shape, each part with the material its name says
    const fallback = ok ? null : fallbackFor(group, sheet);
    out.push({ group: group.id, fallback, chosen: results[0] || null, others: results.slice(1).map((r) => ({ model: r.model.title, status: r.status, deformation: r.deformation, reasons: r.reasons })), candidates: cands.length, needsSearch: !results.some((r) => r.status === 'ok') });
  }
  return out;
}

if (process.argv[1] === import.meta.filename && process.argv[2]) {
  const { readCozyClayScene } = await import('./read-scene.mjs'); const { orientSheet } = await import('./orient.mjs'); const { loadIndex } = await import('./polyfork-index.mjs');
  const t = performance.now();
  const res = await placeScene(orientSheet(readCozyClayScene(process.argv[2])), loadIndex());
  for (const r of res) {
    const c = r.chosen;
    console.log(r.group.padEnd(8), c ? `${c.status.padEnd(8)} ${c.model.title.padEnd(18)} def ${(c.deformation * 100).toFixed(0).padStart(3)}% scale ${c.scale.join(',')} yaw ${c.yawDeg} err ${c.sizeError.map((v) => (v * 100).toFixed(0) + '%').join('/')} ${c.params ? JSON.stringify(c.params) : ''}${c.reasons.length ? ' ' + c.reasons.join('; ') : ''}` : 'no candidate', `(${r.candidates} tried)`);
  }
  console.log(`placed in ${(performance.now() - t).toFixed(0)} ms`);
}
