// Stage 2 — the CozyClay scene. The director lays the sets out in plateau.json (one room or ground per place, every object
// the script's `set` asks for, where each character stands); this stage checks the plan against the script, then builds
// it through CozyClay's own MCP server (headless: scenes, objects, cast, and every shot framed by CozyClay's frame_shot),
// saves <slug>.cclayproject, and adds what the MCP cannot write: each character's height and the timed shots.
//
//   node film/cozy.mjs <slug>          (needs tournage.json, shots.json from stage 1, plateau.json)
//
// Coordinates are CozyClay's: metres, x right, z toward the default camera (the front of a room is +z), y up,
// facing in degrees with 0 facing +z. Written from CozyClay's tools and project format, not its code (AGPL).
import fs from 'node:fs';
import path from 'node:path';
import { episodeDir, readJson, writeJson, markStage, hashOf } from './episode.mjs';
import { bare } from './source.mjs';
import { withEditor } from './cozy-editor.mjs';
import { lookOf, practicals, shellOf, fixturesOf, missingLights } from './atmosphere.mjs';
import { focalToFovDeg, aimAngles } from '../dressing/camera.mjs';

export const FPS = 24;
/** the rig figure standing at scale 1 in CozyClay's default (cube) look, metres — CozyClay's figure.js STANDS.cube */
export const RIG_STAND_M = 1.7524;
const SCALE = { min: 0.2, max: 3 };
const WALL = 0.1;

// our framing words → CozyClay's frame_shot words
const SIZE = { establishing: 'extreme wide shot', wide: 'wide shot', full: 'medium-wide shot', medium: 'medium shot', close: 'close-up', 'extreme-close': 'extreme close-up', ots: 'medium close-up', pov: 'medium shot', insert: 'close-up' };
const LEVEL = { eye: 'eye', low: 'low', high: 'high', top: 'overhead', dutch: 'eye' };
const VIEW = { front: ['front', 'right'], back: ['back', 'right'], left: ['profile', 'left'], right: ['profile', 'right'], '3/4-left': ['front three-quarter', 'left'], '3/4-right': ['front three-quarter', 'right'] };
const SCREENISH = /\b(ecran|screen|moniteur|monitor|pc|ordinateur|computer|laptop|tele|tv|television|telephone|phone|terminal|tablette|tablet)\b/;

const r3 = (v) => Math.round(v * 1000) / 1000;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const words = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);

/** an object's footprint on the floor (axis-aligned box of its turned rectangle) */
function footprint(o) {
  const [w, , d] = o.size, a = ((o.facing || 0) * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  const hx = (w * c + d * s) / 2, hz = (w * s + d * c) / 2;
  return { x0: o.at[0] - hx, x1: o.at[0] + hx, z0: o.at[1] - hz, z1: o.at[1] + hz, area: w * d };
}
const overlapArea = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0));
const FLAT = /\b(tapis|rug|moquette|paillasson|marquage|ligne|passage|flaque|tache)\b/;

/** what a shot's camera looks at: a cast id, or an object of the set (by name) */
function aimOf(shot, place, plan) {
  const said = plan.shots?.[shot.id]?.aim;
  const objects = plan.objects || [];
  const byName = (q) => { const want = words(q); return want.length ? objects.find((o) => want.every((w) => words(o.name).includes(w))) || objects.find((o) => want.some((w) => words(o.name).includes(w))) : null; };
  if (said) {
    if ((plan.cast || {})[said]) return { cast: said };
    const o = byName(said);
    return o ? { object: o } : { error: `plateau.shots.${shot.id}.aim "${said}" is neither a cast id of ${place} nor an object there` };
  }
  if (shot.subject && (plan.cast || {})[shot.subject]) return { cast: shot.subject };
  if (shot.size === 'insert' || !shot.cast?.length) {
    const kind = shot.insert?.kind;
    const hit = (kind === 'screen' && objects.find((o) => SCREENISH.test(bare(o.name)) || words(o.name).some((w) => SCREENISH.test(w))))
      || byName(shot.insert?.show || '')
      || ((kind === 'phone' || kind === 'text') && Object.keys(plan.cast || {})[0] && { castFallback: Object.keys(plan.cast)[0] });
    if (hit?.castFallback) return { cast: hit.castFallback, close: true };
    if (hit) return { object: hit };
    if (shot.size === 'insert') return { error: `${shot.id} (insert) looks at nothing found in ${place}: give plateau.shots.${shot.id}.aim (an object name or a cast id)` };
  }
  const first = (shot.cast || []).map((c) => c.id).find((id) => (plan.cast || {})[id]);
  return first ? { cast: first } : { room: true };
}

/**
 * The plan against the script: every place laid out, every `set` item built, everyone who plays there standing
 * somewhere inside, nothing out of the room, nothing standing in something else.
 */
export function checkPlateau(plateau, script) {
  const errors = [], warnings = [], E = (m) => errors.push(m), W = (m) => warnings.push(m);
  const places = plateau?.places || {};
  const castById = new Map((script.cast || []).map((c) => [c.id, c]));
  for (const id of Object.keys(places)) if (!(script.places || []).some((p) => p.id === id)) W(`plateau.places.${id}: no such place in tournage.json (ignored)`);
  for (const place of script.places || []) {
    const plan = places[place.id], at = `plateau.places.${place.id}`;
    const shots = (script.shots || []).filter((s) => s.place === place.id);
    if (!plan) { if (shots.length) E(`${at}: missing (${shots.length} shots play there)`); continue; }
    // the room or the ground
    let bounds = null;
    if (place.interior) {
      const r = plan.room;
      if (!r || ![r.w, r.d, r.h].every(isNum)) E(`${at}.room: an interior needs room { w, d, h } in metres`);
      else if (r.w < 1.5 || r.d < 1.5 || r.w > 40 || r.d > 40 || r.h < 2 || r.h > 8) E(`${at}.room: ${r.w} × ${r.d} m, ${r.h} m high is not a room`);
      else bounds = { x: r.w / 2, z: r.d / 2 };
    } else {
      const g = plan.ground;
      if (!g || ![g.w, g.d].every(isNum)) E(`${at}.ground: an exterior needs ground { w, d } in metres (and its name: rue, trottoir, pelouse...)`);
      else if (g.w < 4 || g.d < 4 || g.w > 300 || g.d > 300) E(`${at}.ground: ${g.w} × ${g.d} m?`);
      else bounds = { x: g.w / 2, z: g.d / 2 };
    }
    // the objects
    const objects = Array.isArray(plan.objects) ? plan.objects : [];
    if (!objects.length) E(`${at}.objects: empty — the set is what the camera sees`);
    const names = new Set();
    for (const [k, o] of objects.entries()) {
      const oat = `${at}.objects[${o?.name ?? k}]`;
      if (!o?.name || typeof o.name !== 'string') { E(`${at}.objects[${k}]: no name (the dressing finds the model by it)`); continue; }
      if (names.has(o.name)) E(`${oat}: two objects named "${o.name}" — number them (chaise 1, chaise 2)`);
      names.add(o.name);
      if (!Array.isArray(o.at) || o.at.length !== 2 || !o.at.every(isNum)) { E(`${oat}: at must be [x, z] in metres`); continue; }
      if (!Array.isArray(o.size) || o.size.length !== 3 || !o.size.every((v) => isNum(v) && v > 0 && v <= 60)) { E(`${oat}: size must be [width, height, depth] in metres`); continue; }
      if (o.y != null && (!isNum(o.y) || o.y < 0)) E(`${oat}: y is the height of its bottom above the floor, ≥ 0`);
      if (o.shape && !['cube', 'cylinder', 'sphere', 'cone', 'capsule'].includes(o.shape)) E(`${oat}: shape is cube | cylinder | sphere | cone | capsule`);
      if (o.color && !/^#[0-9a-fA-F]{6}$/.test(o.color)) E(`${oat}: color must be #rrggbb`);
      if (bounds) {
        const f = footprint(o), slack = 0.06;
        if (f.x0 < -bounds.x - slack || f.x1 > bounds.x + slack || f.z0 < -bounds.z - slack || f.z1 > bounds.z + slack)
          E(`${oat}: out of the ${place.interior ? 'room' : 'ground'} (x ${r3(f.x0)}..${r3(f.x1)}, z ${r3(f.z0)}..${r3(f.z1)}; it spans ±${bounds.x} × ±${bounds.z})`);
        if (place.interior && (o.y || 0) + o.size[1] > plan.room.h + 0.01) E(`${oat}: goes through the ceiling (${r3((o.y || 0) + o.size[1])} m > ${plan.room.h} m)`);
      }
    }
    // every set item built
    for (const item of place.set || []) {
      if (!objects.some((o) => o.for === item || (Array.isArray(o.for) && o.for.includes(item))))
        E(`${at}: nothing is "for" the set item "${item}" (give the object(s) that build it  "for": "${item}")`);
    }
    // things standing in each other (on the floor; one on top of the other is y > 0)
    const grounded = objects.filter((o) => Array.isArray(o.at) && Array.isArray(o.size) && !(o.y > 0.02) && !FLAT.test(bare(o.name)) && !words(o.name).some((w) => FLAT.test(w)));
    for (let i = 0; i < grounded.length; i++) for (let j = i + 1; j < grounded.length; j++) {
      const a = footprint(grounded[i]), b = footprint(grounded[j]), ov = overlapArea(a, b);
      if (ov > 0.25 * Math.min(a.area, b.area) && ov > 0.02) W(`${at}: "${grounded[i].name}" and "${grounded[j].name}" stand in each other (${r3(ov)} m² shared) — move one, or raise one onto the other with y`);
    }
    // the cast
    const cast = plan.cast || {};
    const plays = new Set(shots.flatMap((s) => (s.cast || []).map((c) => c.id)));
    for (const id of plays) if (!cast[id]) E(`${at}.cast.${id}: plays in ${place.id} (${shots.filter((s) => (s.cast || []).some((c) => c.id === id)).map((s) => s.id).join(', ')}) but stands nowhere`);
    const marks = [];
    for (const [id, m] of Object.entries(cast)) {
      const cat = `${at}.cast.${id}`;
      if (!castById.has(id)) { E(`${cat}: no such character in tournage.json`); continue; }
      if (!Array.isArray(m?.at) || m.at.length !== 2 || !m.at.every(isNum)) { E(`${cat}: at must be [x, z]`); continue; }
      if (m.facing != null && !isNum(m.facing)) E(`${cat}: facing is degrees (0 faces +z, the front)`);
      if (m.y != null && (!isNum(m.y) || m.y < 0)) E(`${cat}: y ≥ 0`);
      if (bounds && (Math.abs(m.at[0]) > bounds.x - 0.15 || Math.abs(m.at[1]) > bounds.z - 0.15)) E(`${cat}: at [${m.at}] is outside the ${place.interior ? 'room' : 'ground'} or in its wall`);
      for (const o of objects) {
        if (!Array.isArray(o.at) || !Array.isArray(o.size) || (o.y || 0) > 1.2) continue;
        const f = footprint(o), top = (o.y || 0) + o.size[1];
        const inside = m.at[0] > f.x0 + 0.08 && m.at[0] < f.x1 - 0.08 && m.at[1] > f.z0 + 0.08 && m.at[1] < f.z1 - 0.08;
        if (inside && top > 0.25 && !m.on) W(`${cat}: stands inside "${o.name}" (top at ${r3(top)} m) — if they sit or lie on it, say  "on": "${o.name}"`);
      }
      const seat = m.on && objects.find((o) => o.name === m.on);
      if (m.on && !seat) E(`${cat}.on: no object named "${m.on}" in ${place.id}`);
      if (seat && Array.isArray(seat.size) && seat.size[1] > 0.7 && !/\b(lit|bed|matelas|mattress)\b/.test(bare(seat.name)) && !words(seat.name).some((w) => /^(lit|bed|matelas)$/.test(w)))
        W(`${cat}: sits in "${seat.name}", a block ${seat.size[1]} m tall that swallows the body — give the seat its seat height (0.45–0.5 m) and its back as a separate object "${seat.name} dossier" behind it`);
      marks.push([id, m]);
    }
    for (let i = 0; i < marks.length; i++) for (let j = i + 1; j < marks.length; j++) {
      const d = Math.hypot(marks[i][1].at[0] - marks[j][1].at[0], marks[i][1].at[1] - marks[j][1].at[1]);
      if (d < 0.4) W(`${at}.cast: ${marks[i][0]} and ${marks[j][0]} are ${r3(d)} m apart — bodies overlap`);
    }
    // what each shot looks at
    for (const s of shots) { const a = aimOf(s, place.id, plan); if (a.error) E(a.error); }
  }
  for (const id of Object.keys(plateau?.shots || {})) if (!(script.shots || []).some((s) => s.id === id)) W(`plateau.shots.${id}: no such shot`);
  return { errors, warnings };
}

/** plateau.shots is global in the file; each place's plan sees it */
export function planOf(plateau, placeId) { return { ...(plateau.places?.[placeId] || {}), shots: plateau.shots || {} }; }

// ---------------------------------------------------------------- building through CozyClay's MCP

const CAMERA = /position\s+x (-?[\d.]+)\s+y (-?[\d.]+)\s+z (-?[\d.]+)[\s\S]*?lens\s+([\d.]+)mm[\s\S]*?distance\s+([\d.]+)m/;
/** the camera CozyClay just set: where it stands, its lens, and what it looks at (the subject's centre of mass) */
function cameraOf(described, target, standM) {
  const m = described.match(CAMERA);
  if (!m) throw new Error(`could not read CozyClay's camera from:\n${described.slice(0, 400)}`);
  const [x, y, z, mm, dist] = m.slice(1).map(Number);
  let aim = target;
  if (target.y == null) {                     // frame_shot aims at the body's centre of mass: its height from the distance
    const h = Math.hypot(target.x - x, target.z - z), v = Math.sqrt(Math.max(dist * dist - h * h, 0)), guess = 0.75 * standM;
    aim = { ...target, y: Math.abs(y + v - guess) < Math.abs(y - v - guess) ? y + v : y - v };
  }
  return { pos: { x, y, z }, mm, aim };
}
/** as a shot key; CozyClay frames on its 16:9 gate, so the vertical field it framed with is kept whatever the aspect */
function keyOf(cam) {
  const { yaw, pitch } = aimAngles(cam.pos, cam.aim);
  return { pos: { x: r3(cam.pos.x), y: r3(cam.pos.y), z: r3(cam.pos.z) }, yaw: Number(yaw.toFixed(5)), pitch: Number(pitch.toFixed(5)), fovDeg: Number(focalToFovDeg(cam.mm, 'fullFrame', 16 / 9).toFixed(4)), focalMm: cam.mm };
}
/** a camera frame_shot put behind a wall comes back inside on the same line of sight, the lens widened as much as it
 *  came closer, so the subject keeps its size in the frame (null when it is inside already) */
export function intoRoom(cam, room, margin = 0.25) {
  const bx = room.w / 2 - margin, bz = room.d / 2 - margin, { pos: p, aim: a } = cam;
  if (Math.abs(p.x) <= bx && Math.abs(p.z) <= bz && p.y <= room.h - 0.1) return null;
  let s = 1;                                   // the share of the aim→camera line that stays inside
  for (const [k, b] of [['x', bx], ['z', bz]]) {
    const d = p[k] - a[k];
    if (Math.abs(p[k]) > b && Math.abs(d) > 1e-6) s = Math.min(s, ((Math.sign(d) * b) - a[k]) / d);
  }
  if (p.y > room.h - 0.1 && p.y - a.y > 1e-6) s = Math.min(s, (room.h - 0.1 - a.y) / (p.y - a.y));
  s = Math.max(0.05, s);
  const at = (k) => a[k] + s * (p[k] - a[k]);
  return { pos: { x: at('x'), y: at('y'), z: at('z') }, mm: Math.max(14, cam.mm * s), aim: a };
}

/** the id a headless tool answered with, in its text: "... (char-2)" */
const idInParens = (s) => (s.match(/\(([^()\s]+)\)/) || [])[1];

/** the id of the newest object of the open scene (CozyClay lists the set in the order it was built) */
async function lastObjectId(cc, count) {
  const d = await cc.call('describe_scene', { object_cursor: Math.max(count - 1, 0), limit: 1 });
  const set = d.split(/\nSET /)[1] || '';
  const line = set.split('\n').find((l) => /^\s{2}\S+\s{2}.*\bat x\b/.test(l));
  if (!line) throw new Error(`could not read the new object's id from describe_scene:\n${set.slice(0, 300)}`);
  return line.trim().split(/\s{2,}/)[0];
}

/** the id a tool's answer gives to what it just made: with the editor live, its receipt lists everything it touched (the
 *  whole cast for a new character), so the new one is the id not `seen` before; headless, the "(id)" in its text */
function newIdOf(answer, seen) {
  let ids = null;
  try { ids = JSON.parse(answer).affectedIds; } catch { /* text */ }
  const id = ids ? ids.filter((x) => !seen.has(x)).at(-1) : idInParens(answer);
  if (id) seen.add(id);
  return id;
}

/** the receipt's scene id (any editor command answers which scene it ran in) */
const sceneIdOf = (receipt) => receipt?.host?.sceneId;

async function buildPlace(ed, place, plan, script, first, aspect, log) {
  const cc = ed.cc, out = { objects: [], cast: {}, lights: [], look: null };
  if (!first) await cc.call('add_scene', { name: place.id });
  const filmback = await ed.run('stage.setFilmback', { shotAspect: aspect, sensorId: 'fullFrame' });
  out.sceneId = sceneIdOf(filmback);
  if (first && out.sceneId) await ed.run('scene.rename', { sceneId: out.sceneId, name: place.id });
  // the light: CozyClay's recipe for the time, then the key where the light comes from, the sky, the haze, the HDR
  const look = lookOf(place, plan);
  out.look = { time: look.time, preset: look.preset, hdr: look.hdr };
  await ed.run('stage.applyLighting', { preset: look.preset });
  try { await ed.run('stage.set', look.stage); } catch (e) { log(`stage look of ${place.id}: ${e.message}`); }
  let count = 0;
  const taken = new Set(), seen = new Set();
  // what we add around the director's set takes the next free number when its name is the director's ("immeuble 1")
  const free = (name) => { if (!taken.has(name)) return name; const stem = name.replace(/ \d+$/, ''); let k = 2; while (taken.has(`${stem} ${k}`)) k++; return `${stem} ${k}`; };
  const put = async (o) => {
    o = { ...o, name: free(o.name) };
    taken.add(o.name);
    const placed = await cc.call('place_object', { kind: o.shape || 'cube', name: o.name, x: o.at[0], z: o.at[1], facing: o.facing || 0 });
    count++;
    // headless, the scene lists the new object last
    const id = newIdOf(placed, seen) || await lastObjectId(cc, count);
    seen.add(id);
    const unit = o.shape === 'capsule' ? [0.7, 1.4, 0.7] : o.shape === 'plane' ? [2, 1, 2] : [1, 1, 1];
    // place_object stands everything on the floor: the height goes in with the size
    await cc.call('update_object', { id, ...(o.y ? { y: o.y } : {}), scale_x: o.size[0] / unit[0], scale_y: o.size[1] / unit[1], scale_z: o.size[2] / unit[2], ...(o.color ? { color: o.color } : {}) });
    out.objects.push({ id, name: o.name, for: o.for ?? null, ...(o.shell ? { shell: true } : {}) });
    return id;
  };
  // the room: a floor, four walls and a ceiling; or the ground. Then what closes the world around it
  if (place.interior) {
    const { w, d, h } = plan.room, c = plan.room.colors || {};
    await put({ name: plan.room.floor || 'sol', shape: 'plane', at: [0, 0], size: [w, 1, d], color: c.floor || '#b49a7c' });
    const wall = c.walls || '#d8d2c6';
    await put({ name: 'mur du fond', at: [0, -d / 2 - WALL / 2], size: [w + 2 * WALL, h, WALL], color: wall });
    await put({ name: 'mur de face', at: [0, d / 2 + WALL / 2], size: [w + 2 * WALL, h, WALL], color: wall });
    await put({ name: 'mur gauche', at: [-w / 2 - WALL / 2, 0], size: [WALL, h, d], color: wall });
    await put({ name: 'mur droit', at: [w / 2 + WALL / 2, 0], size: [WALL, h, d], color: wall });
  } else {
    // the editor wants every name once: a ground named like one of the director's objects is just the ground
    const ground = plan.ground.name && !plan.objects.some((o) => o.name === plan.ground.name) ? plan.ground.name : 'sol';
    await put({ name: ground, shape: 'plane', at: [0, 0], size: [plan.ground.w, 1, plan.ground.d], color: plan.ground.color || '#8a8a84' });
  }
  const fixtures = fixturesOf(place, plan);
  for (const o of [...plan.objects, ...fixtures]) await put(o);
  const shell = shellOf(place, plan);
  out.around = shell.around;
  for (const o of shell.objects) await put(o);
  // the lights the set holds (lamps, screens, neons...), and the ones the director placed
  for (const L of [...practicals([...plan.objects, ...fixtures]), ...(plan.lights || [])]) {
    const id = await put({ name: L.name, at: L.at, y: L.y, size: [0.1, 0.1, 0.1] });
    try { await ed.run('object.set', { id, set: { renderer: 'light', light: L.light } }); out.lights.push(L.name); }
    catch (e) { log(`light ${L.name}: ${e.message}`); }
  }
  // the cast, at their height
  // (everyone on stage first, then each one named by id: add_character's subject names whoever is active, not the newcomer)
  for (const [id, m] of Object.entries(plan.cast || {})) {
    const r = await cc.call('add_character', { subject: id, x: m.at[0], z: m.at[1], facing: m.facing || 0 });
    const ccId = newIdOf(r, seen);
    if (!ccId) throw new Error(`could not read the character id CozyClay gave ${id}: ${r.slice(0, 200)}`);
    out.cast[id] = ccId;
  }
  for (const [id, m] of Object.entries(plan.cast || {})) {
    const who = script.cast.find((c) => c.id === id);
    const scale = r3(Math.min(SCALE.max, Math.max(SCALE.min, (who.heightM || RIG_STAND_M) / RIG_STAND_M)));
    await ed.run('character.set', { id: out.cast[id], set: { scale, subject: who.name || id, ...(m.y ? { position: { x: m.at[0], y: m.y, z: m.at[1] } } : {}) } });
  }
  return out;
}

// ---- what stands between the camera and what it films (the walls are intoRoom's)
/** an object or a body as a turned box: centre, half sizes, yaw (radians) */
const boxOfObject = (o) => ({ name: o.name, c: [o.at[0], (o.y || 0) + o.size[1] / 2, o.at[1]], h: [o.size[0] / 2, o.size[1] / 2, o.size[2] / 2], yaw: ((o.facing || 0) * Math.PI) / 180 });
/** the height the seat of `on` puts the hips at (the seat, not its backrest), or null when standing */
export function seatTopOf(mark, objects) {
  if (!mark?.on) return null;
  const seat = objects.find((o) => o.name === mark.on);
  return seat ? (seat.y || 0) + Math.min(seat.size[1], 0.5) : 0.45;
}
/** how much lower a seated body's chest and head are than standing: standing hips at 0.52 H, seated a little above the seat */
export const seatedDrop = (heightM, seatTop) => (seatTop == null ? 0 : Math.max(0, 0.52 * heightM - (seatTop + 0.08)));
function bodyBox(id, mark, heightM, objects) {
  const top = seatTopOf(mark, objects), H = top == null ? heightM : top + 0.47 * heightM;
  return { name: id, c: [mark.at[0], H / 2, mark.at[1]], h: [0.22, H / 2, 0.22], yaw: 0, body: true };
}
/** where the segment p→q (t in 0..1) enters and leaves a turned box, or null */
export function segmentBox(p, q, b) {
  const cs = Math.cos(-b.yaw), sn = Math.sin(-b.yaw);
  const local = (v) => { const x = v.x - b.c[0], z = v.z - b.c[2]; return [x * cs + z * sn, v.y - b.c[1], -x * sn + z * cs]; };
  const a = local(p), e = local(q);
  let t0 = 0, t1 = 1;
  for (let i = 0; i < 3; i++) {
    const d = e[i] - a[i];
    if (Math.abs(d) < 1e-9) { if (Math.abs(a[i]) > b.h[i]) return null; continue; }
    let u = (-b.h[i] - a[i]) / d, v = (b.h[i] - a[i]) / d;
    if (u > v) [u, v] = [v, u];
    t0 = Math.max(t0, u); t1 = Math.min(t1, v);
    if (t0 > t1) return null;
  }
  return [t0, t1];
}
const inBox = (v, b) => segmentBox(v, v, b) !== null;
/**
 * The line from what is filmed (t = 0) to the camera (t = 1) kept clear: the camera comes forward to just in front of the
 * nearest thing in the way, the lens widened as much as it came closer — as a crew does. A box holding the aim itself (the
 * chair someone sits in) is not in the way. Returns { cam, by } moved, { blocked } when it would have to come in closer than
 * 60 % of its distance (the shot would change: the layout has to), or null.
 */
export function clearLine(cam, boxes, { minShare = 0.6, minDist = 0.35, minMm = 14, margin = 0.12 } = {}) {
  const { pos: p, aim: a } = cam, len = Math.hypot(p.x - a.x, p.y - a.y, p.z - a.z);
  minDist = Math.max(minDist, minShare * len);           // closer than that, the shot is another shot: say so instead
  let first = null;
  for (const b of boxes) {
    if (inBox(a, b)) continue;
    const hit = segmentBox(a, p, b);
    if (hit && hit[1] > 0.02 && (!first || hit[0] < first.t)) first = { t: hit[0], b };
  }
  if (!first) return null;
  const s = first.t - margin / len;
  if (s * len < minDist) return { blocked: first.b.name };
  const at = (k) => a[k] + s * (p[k] - a[k]);
  return { cam: { pos: { x: at('x'), y: at('y'), z: at('z') }, mm: Math.max(minMm, cam.mm * s), aim: a }, by: first.b.name };
}

/** the shot the editor has under its playhead (any transient command's receipt tells it) */
const shotUnderPlayhead = async (ed, frame) => (await ed.run('timeline.seek', { frame })).delta?.[0]?.after?.shotId || null;

/** every shot of a place framed by CozyClay (frame_shot on its subject, or a lens set on the object it shows), then kept
 *  inside the room and in clear sight, and laid in the editor's timeline at its length: the editor keys it with that camera */
async function frameShots(ed, place, plan, shots, built, script) {
  const cc = ed.cc;
  await cc.call('switch_scene', { name: built.sceneName });
  const keys = {}, moved = [], blocked = [], timing = {};
  const objects = plan.objects || [];
  const heightOf = (id) => script.cast.find((c) => c.id === id)?.heightM || RIG_STAND_M;
  const ar = built.aspect === '16:9' ? 16 / 9 : 9 / 16;
  // the place's timeline: its shots end to end, nothing else on it (a new project's first scene comes with a shot)
  let total = 0;
  for (const s of shots) { const n = Math.max(1, Math.round(s.end * FPS) - Math.round(s.start * FPS)); timing[s.id] = [total, total + n]; total += n; }
  await ed.run('shot.setTimeline', { frameCount: Math.max(24, total) });
  for (let id, guard = 0; (id = await shotUnderPlayhead(ed, 0)) && guard < 20; guard++) await ed.run('shot.remove', { shotId: id });
  for (const s of shots) {
    // the shot first, in the editor's timeline at its length and under its name: the camera set below keys it
    const [f0, f1] = timing[s.id];
    await ed.run('timeline.seek', { frame: f0 });
    const shotId = (await ed.run('shot.create', {})).affectedIds?.[0];
    if (!shotId) throw new Error(`CozyClay did not say which shot it created for ${s.id}`);
    await ed.run('shot.setRange', { shotId, startFrame: f0, endFrameExclusive: f1 });
    await ed.run('shot.rename', { shotId, name: s.id });
    const subjectIds = [...new Set((s.cast || []).map((c) => built.cast[c.id]).filter(Boolean))];
    if (subjectIds.length) await ed.run('shot.set', { shotId, set: { subjectIds } }).catch(() => {});
    await ed.run('timeline.seek', { frame: f0 });
    const a = aimOf(s, place.id, plan);
    let cam, standM = RIG_STAND_M, exclude = new Set();
    if (a.cast) {
      const m = plan.cast[a.cast];
      standM = heightOf(a.cast);
      exclude.add(a.cast);
      await cc.call('focus_character', { character: built.cast[a.cast] });
      const [view, side] = VIEW[s.view] || VIEW['3/4-left'];
      await cc.call('frame_shot', { size: a.close ? 'extreme close-up' : SIZE[s.size] || 'medium shot', view, level: LEVEL[s.angle] || 'eye', side });
      cam = cameraOf(await cc.call('describe_scene', { limit: 1 }), { x: m.at[0], z: m.at[1] }, standM);
      // CozyClay's figure stands; a seated character's chest and head are lower: the framing comes down with them
      const drop = seatedDrop(standM, seatTopOf(m, objects));
      if (drop) cam = { ...cam, pos: { ...cam.pos, y: Math.max(0.2, cam.pos.y - drop) }, aim: { ...cam.aim, y: cam.aim.y - drop } };
    } else if (a.object) {
      // an insert: the object about half the picture high (or most of its width), from the side it faces — or, when
      // someone or something is in the way, from a little to the side (an insert has no side of its own to keep)
      const o = a.object, mm = 35, span = 2 * Math.tan((focalToFovDeg(mm, 'fullFrame', 16 / 9) * Math.PI) / 360);
      const dist = Math.max(0.3, o.size[1] / (0.5 * span), o.size[0] / (0.85 * span * ar));
      const c = { x: o.at[0], y: (o.y || 0) + o.size[1] * 0.5, z: o.at[1] };
      const lift = s.angle === 'high' || s.angle === 'top' ? 0.45 * dist : s.angle === 'low' ? -0.25 * dist : 0.08 * dist;
      exclude.add(o.name);
      const boxes = [...objects.filter((x) => x.name !== o.name).map(boxOfObject), ...Object.entries(plan.cast || {}).map(([id, m]) => bodyBox(id, m, heightOf(id), objects))];
      const from = (deg) => { const yaw = (((o.facing || 0) + deg) * Math.PI) / 180; return { pos: { x: c.x + Math.sin(yaw) * dist, y: Math.max(0.15, c.y + lift), z: c.z + Math.cos(yaw) * dist }, mm, aim: c }; };
      const tries = [0, 25, -25, 45, -45, 65, -65].map(from).map((k) => (plan.room ? intoRoom(k, plan.room) || k : k));
      cam = tries.find((k) => !clearLine(k, boxes)) || tries.find((k) => clearLine(k, boxes)?.cam) || tries[0];
    } else {                                   // a room with nobody: from the front corner, toward the back
      const r = plan.room || plan.ground, h = Math.min(plan.room?.h ?? 3, 3) * 0.6;
      cam = { pos: { x: r.w * 0.35, y: h, z: r.d * 0.45 }, mm: 24, aim: { x: 0, y: 1.1, z: -(r.d / 4) } };
    }
    const why = [];
    // inside the room's walls, or outside: on the ground the set stands on (beyond it, the filler that closes the world)
    const pen = plan.room || { w: plan.ground.w, d: plan.ground.d, h: 50 };
    { const r = intoRoom(cam, pen); if (r) { cam = r; why.push(plan.room ? 'wall' : 'edge of the set'); } }
    const boxes = [
      ...objects.filter((o) => !exclude.has(o.name)).map(boxOfObject),
      ...Object.entries(plan.cast || {}).filter(([id]) => !exclude.has(id)).map(([id, m]) => bodyBox(id, m, heightOf(id), objects)),
    ];
    const clear = clearLine(cam, boxes);
    if (clear?.cam) { cam = clear.cam; why.push(`"${clear.by}"`); }
    if (clear?.blocked) blocked.push(`${s.id}: "${clear.blocked}" stands between the camera and ${a.cast || a.object?.name || 'the room'} — turn ${a.cast ? 'them' : 'it'}, move it, or give the camera room`);
    if (why.length) moved.push(`${s.id} (${why.join(', ')})`);
    // the shot keyed with that camera, exactly (CozyClay measures its subjects in it: clipped, hidden)
    const { pos: p, aim: t } = cam, mm = Math.round(cam.mm * 10) / 10;
    const exact = (focalMm) => ({ position: { x: r3(p.x), y: r3(p.y), z: r3(p.z) }, lookAt: { x: r3(t.x), y: r3(t.y), z: r3(t.z) }, focalMm });
    const measured = subjectIds.length ? subjectIds : Object.values(built.cast).slice(0, 1);
    if (measured.length) {
      let r;
      try { r = await ed.run('shot.frame', { shotId, subjectIds: measured, framing: { exact: exact(mm) } }); }
      catch (e) {                               // a lens wider than CozyClay's 90° field: the widest it takes
        if (!/field of view|focal/i.test(e.message)) throw e;
        cam = { ...cam, mm: 18 };
        r = await ed.run('shot.frame', { shotId, subjectIds: measured, framing: { exact: exact(18) } });
      }
      const c = r.checks || {};
      if (subjectIds.length && c.behindCamera) blocked.push(`${s.id}: the subject is behind the camera`);
    } else {
      await cc.call('set_camera', { x: r3(p.x), y: r3(p.y), z: r3(p.z), focal_mm: mm, look_at_x: r3(t.x), look_at_y: r3(t.y), look_at_z: r3(t.z) });
      await ed.run('timeline.seek', { frame: f0 });
      await ed.run('shot.remove', { shotId });
      const again = (await ed.run('shot.create', {})).affectedIds?.[0];
      await ed.run('shot.setRange', { shotId: again, startFrame: f0, endFrameExclusive: f1 });
      await ed.run('shot.rename', { shotId: again, name: s.id });
    }
    keys[s.id] = { ...keyOf(cam), shotId };
  }
  return { keys, moved, blocked, timing };
}

/** what each shot shows, seen by the editor's own renderer: a picture per shot and what CozyClay measured in it */
/** opts.at: where in each shot (0 = its first frame, 0.5 its middle); opts.standIn: who sits is drawn seated-sized
 *  (stage 2, before any motion sits them) */
export async function captureShots(ed, place, plan, script, shots, built, timing, outDir, { at = 0, standIn = true } = {}) {
  await ed.cc.call('switch_scene', { name: built.sceneName });
  const seen = [], problems = [];
  // the project is saved: for the pictures alone, who sits is brought down to a seated body's height (CozyClay keeps feet
  // on the floor, so the figure is drawn smaller: head and chest where they will be) — the rig sits for real at stage 3
  for (const [id, m] of Object.entries(standIn ? plan.cast || {} : {})) {
    const H = script.cast.find((c) => c.id === id)?.heightM || RIG_STAND_M, drop = seatedDrop(H, seatTopOf(m, plan.objects || []));
    if (!drop || !built.cast[id]) continue;
    await ed.run('character.set', { id: built.cast[id], set: { scale: r3(Math.max(SCALE.min, (H - drop) / RIG_STAND_M)) } })
      .catch((e) => problems.push(`${id}: not drawn seated (${e.message.slice(0, 80)})`));
  }
  const nameOf = (oid) => built.objects.find((o) => o.id === oid)?.name || Object.entries(built.cast).find(([, c]) => c === oid)?.[0] || oid;
  for (const s of shots) {
    const [f0, f1] = timing[s.id];
    await ed.run('timeline.seek', { frame: Math.min(f1 - 1, f0 + Math.round(at * (f1 - f0))) });
    let shot;
    try { shot = await ed.capture(); } catch (e) { problems.push(`${s.id}: no picture (${e.message.slice(0, 120)})`); continue; }
    const file = path.join(outDir, `${s.id}.png`);
    fs.writeFileSync(file, shot.png);
    seen.push({ shot: s.id, place: place.id, file });
    const a = shot.assertions || {};
    if (a.blackFrame) problems.push(`${s.id}: the picture is black — no light reaches what the camera sees`);
    for (const c of s.cast || []) {
      const ccId = built.cast[c.id], m = (a.characters || []).find((x) => x.id === ccId);
      if (!m) continue;
      if (m.behindCameraPlane) problems.push(`${s.id}: ${c.id} is behind the camera`);
      else if (m.occludedBy) problems.push(`${s.id}: ${c.id} is hidden by "${nameOf(m.occludedBy)}"`);
      else if (m.visiblePixelCount === 0) problems.push(`${s.id}: ${c.id} is out of the picture`);
    }
  }
  return { seen, problems };
}

/** the shots side by side in one picture, drawn in the editor's page (its canvas is right there) */
export async function contactSheet(ed, seen, aspect, file) {
  if (!seen.length) return null;
  const pics = seen.map((x) => ({ label: `${x.shot} · ${x.place}`, src: `data:image/png;base64,${fs.readFileSync(x.file).toString('base64')}` }));
  const png = await ed.page.evaluate(async (pics, tall) => {
    const W = tall ? 202 : 320, H = tall ? 360 : 180, L = 20, cols = Math.min(tall ? 8 : 5, pics.length), rows = Math.ceil(pics.length / cols);
    const c = document.createElement('canvas'); c.width = cols * W; c.height = rows * (H + L);
    const g = c.getContext('2d'); g.fillStyle = '#111'; g.fillRect(0, 0, c.width, c.height);
    for (const [i, p] of pics.entries()) {
      const img = new Image(); img.src = p.src; await img.decode();
      const x = (i % cols) * W, y = Math.floor(i / cols) * (H + L);
      // the capture is CozyClay's 16:9 gate: a 9:16 film keeps its middle
      const sw = tall ? img.height * 9 / 16 : img.width, sx = (img.width - sw) / 2;
      g.drawImage(img, sx, 0, sw, img.height, x, y + L, W, H);
      g.fillStyle = '#fff'; g.font = '12px sans-serif'; g.fillText(p.label, x + 4, y + 14);
    }
    return c.toDataURL('image/png');
  }, pics, aspect === '9:16');
  fs.writeFileSync(file, Buffer.from(png.split(',')[1], 'base64'));
  return file;
}

/** the map from the episode's timeline to CozyClay's (one scene per place, its shots end to end) */
export function shotMap({ script, timed, built, keys }) {
  const map = [];
  for (const place of script.places) {
    const b = built[place.id];
    if (!b) continue;
    let f = 0;
    for (const s of timed.shots.filter((x) => x.place === place.id)) {
      const frames = Math.max(1, Math.round(s.end * FPS) - Math.round(s.start * FPS));
      map.push({ shot: s.id, scene: place.id, sceneIndex: b.sceneIndex, startFrame: f, endFrame: f + frames - 1, episodeStart: s.start, episodeEnd: s.end, focalMm: keys[s.id]?.focalMm });
      f += frames;
    }
  }
  return map.sort((a, b) => a.episodeStart - b.episodeStart);
}

export async function buildCozy(slug, { log = () => {}, pictures = true } = {}) {
  const dir = episodeDir(slug);
  const script = readJson(path.join(dir, 'tournage.json')), timed = readJson(path.join(dir, 'shots.json')), plateau = readJson(path.join(dir, 'plateau.json'));
  if (!script || !timed) return { ok: false, errors: ['run the script stage first (tournage.json checked into shots.json)'], warnings: [] };
  if (!plateau) return { ok: false, errors: ['no plateau.json: lay the sets out first'], warnings: [] };
  const { errors, warnings } = checkPlateau(plateau, script);
  if (errors.length) return { ok: false, errors, warnings };
  const aspect = script.aspect === '16:9' ? '16:9' : '9:16';
  const file = `${slug}.cclayproject`, outDir = path.join(dir, 'out', 'cozy');
  const built = {}, keys = {}, notes = [], seen = [];
  const used = script.places.filter((p) => timed.shots.some((s) => s.place === p.id));
  for (const place of used) for (const m of missingLights(place, planOf(plateau, place.id))) warnings.push(`${place.id}: ${m}`);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  let sheet = null;
  await withEditor({ projectRoot: dir, log }, async (ed) => {
    const cc = ed.cc;
    // the empty project comes with one scene and a stand-in character: the first place takes the scene, the stand-in goes
    const first = await cc.call('describe_scene', { limit: 5 });
    for (const id of [...first.matchAll(/^\s+Character \d+ (\S+)/gm)].map((m) => m[1])) await cc.call('remove_character', { character: id });
    for (const [i, place] of used.entries()) {
      log(`set ${place.id}`);
      built[place.id] = { ...(await buildPlace(ed, place, planOf(plateau, place.id), script, i === 0, aspect, log)), sceneIndex: i, sceneName: place.id, aspect };
    }
    for (const place of used) {
      log(`shots ${place.id}`);
      const shots = timed.shots.filter((s) => s.place === place.id);
      const f = await frameShots(ed, place, planOf(plateau, place.id), shots, built[place.id], script);
      Object.assign(keys, f.keys);
      built[place.id].timing = f.timing;
      if (f.moved.length) notes.push(`${place.id}: camera brought forward, on the same line and the lens widened as much, past a wall or what stood in the way — ${f.moved.join(', ')}`);
      warnings.push(...f.blocked.map((b) => `${place.id} ${b}`));
    }
    await cc.call('save_project', { path: file, name: script.title || slug, overwrite: true });
    if (pictures) {
      for (const place of used) {
        log(`pictures ${place.id}`);
        const c = await captureShots(ed, place, planOf(plateau, place.id), script, timed.shots.filter((s) => s.place === place.id), built[place.id], built[place.id].timing, outDir);
        seen.push(...c.seen);
        warnings.push(...c.problems.map((p) => `${place.id} ${p}`));
      }
      const order = new Map(timed.shots.map((s, i) => [s.id, i]));
      seen.sort((a, b) => order.get(a.shot) - order.get(b.shot));
      sheet = await contactSheet(ed, seen, aspect, path.join(dir, 'out', 'cozy-shots.png'));
    }
  });
  const project = readJson(path.join(dir, file));
  if (!project) throw new Error(`CozyClay did not write ${file}`);
  const map = shotMap({ script, timed, built, keys });
  const seated = (p, b) => Object.fromEntries(Object.entries(b.cast).map(([id, ccId]) => [ccId, seatTopOf(plateau.places[p].cast[id], plateau.places[p].objects || [])]).filter(([, t]) => t != null));
  const cozy = {
    schema: 'whatif.cozy.v1', project: file, fps: FPS, aspect,
    scenes: Object.fromEntries(Object.entries(built).map(([p, b]) => [p, { index: b.sceneIndex, objects: b.objects, cast: b.cast, seated: seated(p, b), look: b.look, lights: b.lights, around: b.around }])),
    shots: map,
  };
  writeJson(path.join(dir, 'cozy.json'), cozy);
  let plan = null;
  if (pictures) {
    try { plan = await (await import('./cozy-preview.mjs')).planCozy(slug); } catch (e) { warnings.push(`no plan picture: ${e.message.slice(0, 160)}`); }
  }
  const images = [plan, sheet].filter(Boolean).map((f) => path.relative(dir, f));
  markStage(slug, 'cozy', { files: [file, 'cozy.json', ...images], inputs: hashOf(plateau, timed), notes: [...warnings, ...notes] });
  return { ok: true, errors: [], warnings, notes, cozy, images, shots: seen.map((x) => path.relative(dir, x.file)) };
}

export function report(r) {
  if (!r.ok) return [`NOT BUILT — ${r.errors.length} error(s) in plateau.json:`, ...r.errors.map((e) => `- ${e}`), ...(r.warnings.length ? ['', 'warnings:', ...r.warnings.map((w) => `- ${w}`)] : [])].join('\n');
  const c = r.cozy;
  return [
    `OK — ${c.project}: ${Object.keys(c.scenes).length} scene(s), ${c.shots.length} shots framed and keyed in CozyClay's editor`,
    ...Object.entries(c.scenes).map(([p, s]) => `  ${p}: ${s.objects.filter((o) => !o.shell).length} objects + ${s.objects.filter((o) => o.shell).length} around (${s.around || 'ceiling only'}), ${s.look ? `${s.look.time}, light ${s.look.preset}` : ''}${s.lights?.length ? `, lamps ${s.lights.join(', ')}` : ''}; cast ${Object.keys(s.cast).join(', ') || '-'}`),
    ...(r.images?.length ? [`pictures: ${r.images.join(', ')} (one per shot in out/cozy/)`] : []),
    ...(r.notes?.length ? r.notes.map((n) => `note: ${n}`) : []),
    ...(r.warnings.length ? ['', 'warnings (built anyway; fix plateau.json and run again if they show):', ...r.warnings.map((w) => `- ${w}`)] : []),
    '',
    'look at the pictures; open it in CozyClay to move around: File › Open, or  cclay open',
  ].join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const [slug] = process.argv.slice(2);
  if (!slug) { console.error('usage: node film/cozy.mjs <slug>'); process.exit(2); }
  buildCozy(slug, { log: (m) => console.error(m) }).then((r) => { console.log(report(r)); process.exit(r.ok ? 0 : 1); }).catch((e) => { console.error(e.stack || e.message); process.exit(1); });
}
