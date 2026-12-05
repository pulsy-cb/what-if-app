// Step 1 of the dressing layer: read a CozyClay project (.cclayproject, JSON v5) into a "scene sheet".
//
// A CozyClay scene is boxes: a name, a box (cube: scale = size, y = bottom; sculpt: parts around the origin),
// a yaw. Nothing says "this is a chair" or "this is the front". The sheet adds what the replacement needs:
//   - a world box per object (from the drawn geometry, not the stored footprint: a keyboard is a 1x1 cube scaled)
//   - a category (floor | wall | ceiling | opening | furniture | small | light) from the name, then from the size
//   - groups (a chair is a seat + a back + a foot; a mattress on its bed frame; a stand under a screen)
//   - openings (a door set in a wall, with its lintel and hinge)
//   - contacts: what the motion recipe touches (sit on, hand on, hinge), with the surface height it relies on
// The frame stays CozyClay's (x right, y up, z forward, metres): no room preset, no transform.
// Written from the project format, not from CozyClay's code (AGPL).
import fs from 'node:fs';

const strip = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const r3 = (v) => Math.round(v * 1000) / 1000;
// Names first (French or English, interior or exterior), then the shape. Only floor / wall / opening change what the
// dressing does with a box; everything else is an object (furniture or small, by size) to replace with a model.
const RULES = [
  ['ceiling', /\b(plafond|ceiling|faux plafond)\b/],
  ['floor', /\b(sol|floor|plancher|parquet|carrelage|ground|chaussee|route|road|rue|street|trottoir|sidewalk|pavement|pelouse|gazon|herbe|grass|jardinet|allee|path|dalle|terrasse|quai|plage|sable|sand|parking|ligne|marquage|passage|moquette|tapis_sol|lino)\b/],
  ['opening', /\b(porte|door|fenetre|window|baie|linteau|lintel|arche|archway)\b/],
  ['wall', /\b(mur|wall|cloison|facade)\b|^mur/],
  ['furniture', /\b(lit|bed|bureau|desk|commode|chaise|chair|fauteuil|armchair|table|armoire|wardrobe|canape|sofa|etagere|shelf|bibliotheque|bookcase|tabouret|stool|buffet|cabinet|meuble|tapis|rug|coiffeuse|maison|house|immeuble|batiment|building|cloture|fence|haie|banc|bench|arbre|tree|buisson|bush|voiture|car|bus|camion|truck|velo|bike|abri|shelter|kiosque|fontaine|comptoir|counter|frigo|fridge|four|oven|evier|sink|lavabo|toilettes|baignoire|douche|lampadaire|poteau|pilier|pillar|pole|post|escalier|stairs)\b/],
  ['small', /\b(ecran|screen|monitor|clavier|keyboard|souris|mouse|lampe|lamp|tasse|mug|livre|book|cadre|frame|coussin|cushion|plante|plant|telephone|phone|ordinateur|computer|laptop|panneau|sign|billet|ticket|poubelle|bin|sac|bag|bouteille|bottle|verre|glass|assiette|plate)\b/],
];
const PART_WORDS = /^(pied|pieds|dossier|assise|socle|support|base|accoudoir|leg|back|seat|stand|toit|roof|tronc|trunk|feuillage|foliage|pilier|pillar|tete|head|boite|box|cadre|frame|plateau|top|porte|door|roue|wheel|vitre|pane)$/;

// CozyClay's primitives are built with their base on the local floor: unit shapes (cube, sphere, cylinder, cone centred
// at y = 0.5; a capsule 0.7 wide and 1.4 tall; a plane 2 × 2 lying flat), then scaled and turned (Euler XYZ: rotX, rot, rotZ).
const UNIT = { cube: [1, 1, 1], sphere: [1, 1, 1], cylinder: [1, 1, 1], cone: [1, 1, 1], capsule: [0.7, 1.4, 0.7], plane: [2, 0.008, 2] };
/** The object's rotation (Euler XYZ, degrees) as a 3×3 matrix (rows), and as a quaternion [x, y, z, w]. */
function turnOf(o) {
  const [a, b, c] = [o.rotX || 0, o.rot || 0, o.rotZ || 0].map((d) => (d * Math.PI) / 180);
  const [ca, sa, cb, sb, cc, sc] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(c), Math.sin(c)];
  const m = [[cb * cc, -cb * sc, sb], [ca * sc + sa * sb * cc, ca * cc - sa * sb * sc, -sa * cb], [sa * sc - ca * sb * cc, sa * cc + ca * sb * sc, ca * cb]];
  const [x, y, z] = [a / 2, b / 2, c / 2].map((v) => [Math.cos(v), Math.sin(v)]);
  const q = [x[1] * y[0] * z[0] + x[0] * y[1] * z[1], x[0] * y[1] * z[0] - x[1] * y[0] * z[1], x[0] * y[0] * z[1] + x[1] * y[1] * z[0], x[0] * y[0] * z[0] - x[1] * y[1] * z[1]];
  return { m, q };
}
/** World box of an object, from what is drawn (null for what draws nothing solid: an empty, a light, an effect, a text). */
function boxOf(o) {
  const k = [o.scaleX ?? 1, o.scaleY ?? 1, o.scaleZ ?? 1], { m, q } = turnOf(o), flat = !(o.rotX || o.rotZ);
  const parts = UNIT[o.renderer]
    ? [{ size: UNIT[o.renderer].map((v, i) => v * k[i]), position: [0, (o.renderer === 'capsule' ? 0.7 : o.renderer === 'plane' ? 0.004 : 0.5) * k[1], 0], shape: o.renderer }]
    : (o.recipe?.parts || []).map((p) => ({ size: p.size.map((v, i) => v * k[i]), position: p.position.map((v, i) => v * k[i]), shape: 'cube' }));
  if (!parts.length) return null;
  const turn = (l) => [0, 1, 2].map((r) => m[r][0] * l[0] + m[r][1] * l[1] + m[r][2] * l[2]);
  const at = (l) => { const w = turn(l); return [o.x + w[0], o.y + w[1], o.z + w[2]]; };
  const drawn = parts.map((p) => ({ center: at(p.position).map(r3), size: p.size.map(r3), yawDeg: o.rot || 0, ...(flat ? {} : { quat: q.map((v) => Number(v.toFixed(6))) }), shape: p.shape }));
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const sy of [-1, 1]) {
    const w = at([p.position[0] + (sx * p.size[0]) / 2, p.position[1] + (sy * p.size[1]) / 2, p.position[2] + (sz * p.size[2]) / 2]);
    for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], w[i]); max[i] = Math.max(max[i], w[i]); }
  }
  return { min: min.map(r3), max: max.map(r3), size: max.map((v, i) => r3(v - min[i])), center: max.map((v, i) => r3((v + min[i]) / 2)), yawDeg: o.rot || 0, parts: drawn };
}

/** The scenes of a CozyClay file: a project (scenes.scenes) or an exported scene list (scenes). */
export function scenesOf(project) { return Array.isArray(project?.scenes) ? project.scenes : project?.scenes?.scenes || []; }
/** The empty a record is grouped under (its topmost empty ancestor), or null: CozyClay's group node. */
function groupNodeOf(o, byId) {
  let top = null; const seen = new Set();
  for (let x = byId.get(o.parent); x && !seen.has(x.id); x = byId.get(x.parent)) { seen.add(x.id); if (x.renderer === 'empty') top = x; }
  return top;
}

export function categoryOf(o, box) {
  if (o.renderer === 'light') return 'light';
  const n = strip(o.name);
  for (const [cat, re] of RULES) {
    if (!re.test(n.replace(/[_-]+/g, ' '))) continue;
    if (cat === 'floor' && !(box.min[1] < 0.05 && box.size[1] < 0.3)) continue;     // "toit" or "tapis" up on a shelf is not ground
    return cat;
  }
  const [sx, sy, sz] = box.size;
  if (sy < 0.2 && sx * sz > 4 && box.min[1] < 0.05) return 'floor';           // a slab up high (a shelter's roof) is not a floor
  if (sy > 1.8 && Math.min(sx, sz) < 0.25 && Math.max(sx, sz) > 1) return 'wall'; // a post is thin both ways: an object
  return Math.max(sx, sy, sz) < 0.6 ? 'small' : 'furniture';
}

const area = (b) => b.size[0] * b.size[2];
function overlapArea(a, b) {
  const w = Math.min(a.max[0], b.max[0]) - Math.max(a.min[0], b.min[0]);
  const d = Math.min(a.max[2], b.max[2]) - Math.max(a.min[2], b.min[2]);
  return w > 0 && d > 0 ? w * d : 0;
}

/** Union-find grouping: name parts ("chaise_dossier" -> chaise), stand-under-screen, and a covering slab on a frame (mattress on bed). */
function groupObjects(items) {
  const parent = new Map(items.map((i) => [i.id, i.id]));
  const find = (x) => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x)));
  const union = (a, b) => parent.set(find(a), find(b));
  const byName = new Map(items.map((i) => [strip(i.name), i]));
  const reasons = new Map();
  const why = (a, b, r) => reasons.set(`${a}~${b}`, r);
  // CozyClay's own group node: everything under one empty is one thing (a car of 95 parts)
  const byNode = new Map();
  for (const it of items) if (it.node) { const first = byNode.get(it.node.id); if (first) { union(it.id, first.id); why(it.id, first.id, `group "${it.node.name}"`); } else byNode.set(it.node.id, it); }
  for (const it of items) {
    if (!['furniture', 'small'].includes(it.category)) continue;
    const parts = strip(it.name).split(/[_\s-]+/);
    if (parts.length < 2) continue;
    const [head, ...rest] = parts; const tail = rest.join('_');
    if (PART_WORDS.test(head) && byName.has(tail)) { union(it.id, byName.get(tail).id); why(it.id, byName.get(tail).id, `part word "${head}"`); }       // pied_ecran -> ecran
    else if (PART_WORDS.test(tail)) {
      const sib = items.find((o) => o !== it && strip(o.name).split(/[_\s-]+/)[0] === head && ['furniture', 'small'].includes(o.category));
      if (sib) { union(it.id, sib.id); why(it.id, sib.id, `shared name "${head}"`); }
    }
  }
  // parts that touch and share a name (same head word, or the same number: "toit_1" on "maison_1", "arbre_tronc_1" under
  // "arbre_feuillage_1", "lampe_1" on "lampadaire_1") are one piece; touching is required, so tree 1 and tree 2 stay apart
  const words = (it) => strip(it.name).split(/[_\s—-]+/).filter(Boolean);
  const numOf = (it) => { const m = /(\d+)$/.exec(words(it).slice(-1)[0] || ''); return m ? m[1] : null; };
  const touch = (a, b, pad = 0.05) => [0, 1, 2].every((i) => a.box.min[i] <= b.box.max[i] + pad && b.box.min[i] <= a.box.max[i] + pad);
  const objs = items.filter((i) => ['furniture', 'small'].includes(i.category));
  for (const a of objs) for (const b of objs) {
    if (a.id >= b.id || !touch(a, b)) continue;
    const wa = words(a), wb = words(b), na = numOf(a), nb = numOf(b);
    if (wa.length > 1 && wb.length > 1 && wa[0] === wb[0] && (na === nb || !na || !nb)) { union(a.id, b.id); why(a.id, b.id, `shared name "${wa[0]}"`); }
    else if (na && na === nb) { union(a.id, b.id); why(a.id, b.id, `same number ${na}, touching`); }
  }
  const pieces = items.filter((i) => i.category === 'furniture');
  for (const a of pieces) for (const b of pieces) {
    if (a === b || area(a.box) > area(b.box) * 1.0001) continue;
    const onTop = Math.abs(a.box.min[1] - b.box.max[1]) < 0.03 || (a.box.min[1] >= b.box.min[1] - 0.01 && a.box.min[1] <= b.box.max[1] + 0.03 && a.box.max[1] > b.box.max[1] - 0.001);
    if (onTop && overlapArea(a.box, b.box) / area(a.box) > 0.9 && overlapArea(a.box, b.box) / area(b.box) > 0.8) { union(a.id, b.id); why(a.id, b.id, 'slab covering its frame'); }
  }
  const groups = new Map();
  for (const it of items) { const k = find(it.id); (groups.get(k) || groups.set(k, []).get(k)).push(it); }
  const taken = new Map();                                                 // two houses are house and house_2: an id names one piece
  const unique = (g) => { const n = (taken.get(g.id) || 0) + 1; taken.set(g.id, n); return n === 1 ? g : { ...g, id: `${g.id}_${n}` }; };
  return [...groups.values()].map((members) => {
    // the main member: the largest footprint (the frame, the desk, the seat+back as one)
    const main = [...members].sort((x, y) => area(y.box) * y.box.size[1] - area(x.box) * x.box.size[1])[0];
    const box = unionBox(members.map((m) => m.box));
    const cats = [...new Set(members.map((m) => m.category))];
    const ws = members.map((m) => strip(m.name).split(/[_\s—-]+/).filter(Boolean));
    const nums = [...new Set(ws.map((w) => (/(\d+)$/.exec(w.slice(-1)[0] || '') || [])[1]))];
    const head = ws.every((w) => w[0] === ws[0][0]) ? ws[0][0] : null;
    const mainWords = strip(main.name).split(/[_\s—-]+/).filter(Boolean);
    const sharedId = members.length > 1 && (head || nums.length === 1 && nums[0]) && !(head && PART_WORDS.test(head))
      ? `${head || mainWords[0]}${nums.length === 1 && nums[0] ? `_${nums[0]}` : ''}` : null;
    const legacy = () => {                                                   // one name, or the member that is not a part ("pied_ecran" + "ecran" -> ecran)
      if (members.length === 1 || strip(main.name).split(/[_\s-]+/)[0] === strip(main.name)) return strip(main.name).replace(/\s+/g, '_');
      const whole = members.find((m) => !PART_WORDS.test(strip(m.name).split(/[_\s-]+/)[0]) && !PART_WORDS.test(strip(m.name).split(/[_\s-]+/).slice(-1)[0]));
      return strip(whole?.name || main.name).split(/[_\s-]+/)[0];
    };
    const node = members.every((m) => m.node && m.node.id === members[0].node.id) ? members[0].node : null;
    return { id: node ? strip(node.name).replace(/\s+/g, '_') : sharedId || legacy(), ...(node ? { node: node.id } : {}),
      category: cats.length === 1 ? cats[0] : main.category, members: members.map((m) => m.id), memberNames: members.map((m) => m.name), box, main: main.id };
  }).map(unique);
}
function unionBox(boxes) {
  if (!boxes.length) return { min: [-3, 0, -3], max: [3, 2.5, 3], size: [6, 2.5, 6], center: [0, 1.25, 0], yawDeg: 0, empty: true };
  const min = [0, 1, 2].map((i) => Math.min(...boxes.map((b) => b.min[i]))), max = [0, 1, 2].map((i) => Math.max(...boxes.map((b) => b.max[i])));
  return { min: min.map(r3), max: max.map(r3), size: max.map((v, i) => r3(v - min[i])), center: max.map((v, i) => r3((v + min[i]) / 2)), yawDeg: boxes[0].yawDeg };
}

/** Doors and windows: the opening a wall leaves, with the leaf, the lintel and the hinge the recipe turns. */
function openingsOf(items, groups, tips, roomCenter) {
  const walls = items.filter((i) => i.category === 'wall');
  const doors = items.filter((i) => i.category === 'opening' && !/linteau|lintel/.test(strip(i.name)));
  const lintels = items.filter((i) => /linteau|lintel/.test(strip(i.name)));
  return doors.map((d) => {
    const axisAlong = d.box.size[0] < d.box.size[2] ? 2 : 0;           // a wall running along z has a thin x
    const thin = axisAlong === 2 ? 0 : 2;
    const sameWall = walls.filter((w) => Math.abs(w.box.center[thin] - d.box.center[thin]) < 0.15 && w.box.size[thin] <= 0.3 && w.box.size[axisAlong] > 0.2);
    const lintel = lintels.find((l) => Math.abs(l.box.center[thin] - d.box.center[thin]) < 0.15 && Math.abs(l.box.center[axisAlong] - d.box.center[axisAlong]) < d.box.size[axisAlong]);
    const tip = tips.find((t) => t.prop === d.id || t.prop === d.name);
    const interior = roomCenter[thin] - d.box.center[thin] > 0 ? 1 : -1;      // which side of the wall is the room
    let swing = null;
    if (tip) {                                                                  // the leaf's centre turned about the pivot (right-handed, about Y: heading convention)
      const th = (tip.deg * Math.PI) / 180, rx = d.box.center[0] - tip.pivot[0], rz = d.box.center[2] - tip.pivot[2];
      const end = [tip.pivot[0] + rx * Math.cos(th) + rz * Math.sin(th), tip.pivot[2] - rx * Math.sin(th) + rz * Math.cos(th)];
      const off = (end[thin === 0 ? 0 : 1] - d.box.center[thin]) * interior;
      swing = { side: off > 0.05 ? 'inside' : off < -0.05 ? 'outside' : 'flat', leafCentreAt: end.map(r3) };
    }
    return {
      id: d.name, kind: 'door', leaf: d.id, wallAxis: axisAlong === 2 ? 'z' : 'x', wallLine: d.box.center[thin], wallThickness: Math.max(...sameWall.map((w) => w.box.size[thin]), d.box.size[thin]),
      center: d.box.center[axisAlong], width: d.box.size[axisAlong], height: lintel ? lintel.box.min[1] : d.box.size[1], sill: d.box.min[1],
      walls: sameWall.map((w) => w.name), lintel: lintel?.name ?? null, lintelBox: lintel?.box ?? null,
      interiorDir: thin === 0 ? [interior, 0] : [0, interior],
      hinge: tip ? { pivot: tip.pivot, axis: tip.axis, deg: tip.deg, atSec: tip.atFrame / 24, swing } : null,
    };
  });
}

/** What the motion recipe relies on: surfaces to sit and rest hands on, a hinge to turn, walks. */
function contactsOf(recipes, itemByName) {
  const out = { sit: [], hands: [], looks: [], tips: [], walks: [], characters: [] };
  const top = (n) => (itemByName.get(strip(n)) ? itemByName.get(strip(n)).box.max[1] : null);
  for (const rec of recipes) {
    for (const c of rec.scene?.characters || []) if (!out.characters.some((x) => x.id === c.id)) out.characters.push({ id: c.id, at: c.at, heading: c.heading, scale: c.scale });
    for (const [who, acts] of Object.entries(rec.spec || {})) {
      for (const [frame, kind, a] of acts) {
        if (kind === 'sit') out.sit.push({ who, prop: a.on, seatTopY: top(a.on), atFrame: frame });
        else if (kind === 'pose') {
          for (const side of ['L', 'R']) {
            if (a[side] === undefined) continue;                                  // a pose that does not name a hand keeps what it held
            const open = out.hands.find((h) => h.who === who && h.side === side && h.untilFrame === null);
            if (open && open.prop !== a[side]?.on) open.untilFrame = frame;        // the hand leaves the surface at this pose
            if (a[side]?.on && (!open || open.prop !== a[side].on)) out.hands.push({ who, side, prop: a[side].on, local: a[side].at, surfaceTopY: top(a[side].on), atFrame: frame, untilFrame: null });
          }
          if (a.look) out.looks.push({ who, target: a.look, atFrame: frame });
        } else if (kind === 'tip') out.tips.push({ who, prop: who, pivot: a.pivot, axis: a.axis, deg: a.deg, atFrame: frame, over: a.over });
        else if (kind === 'walk') out.walks.push({ who, to: a.to, heading: a.heading, on: a.on ?? null, atFrame: frame });
        else if (kind === 'idle' && a?.on) out.walks.push({ who, to: null, on: a.on, atFrame: frame });
      }
    }
  }
  return out;
}

export function readCozyClayScene(projectOrPath, { sceneIndex = Number(process.env.COZYCLAY_SCENE) || 0 } = {}) {
  const project = typeof projectOrPath === 'string' ? JSON.parse(fs.readFileSync(projectOrPath, 'utf8')) : projectOrPath;
  const scene = scenesOf(project)[sceneIndex];
  if (!scene) throw new Error(`no scene #${sceneIndex} in this project (${scenesOf(project).length} scenes)`);
  const items = [], byId = new Map((scene.objects || []).map((o) => [o.id, o]));
  for (const o of scene.objects || []) {
    if (o.hidden) continue;
    const box = o.renderer === 'light' ? { min: [o.x, o.y, o.z], max: [o.x, o.y, o.z], size: [0, 0, 0], center: [o.x, o.y, o.z], yawDeg: 0 } : boxOf(o);
    if (!box) continue;
    items.push({ id: o.id, name: o.name, renderer: o.renderer, color: o.color, material: o.material || undefined, box, category: categoryOf(o, box), light: o.light || undefined, node: groupNodeOf(o, byId) || undefined });
    const it = items[items.length - 1];                                  // a part of a built thing (a car's floor pan) is not the set's floor
    if (it.node && ['floor', 'wall', 'opening'].includes(it.category)) it.category = 'furniture';
  }
  // recipes live on each character's take (the same agent run: take the one that carries the most characters)
  const recipes = [];
  for (const c of scene.stage?.characters || []) { const l = c.motionTake?.spec?.lowvis; if (l && !recipes.some((r) => r.name === l.name)) recipes.push(l); }
  const itemByName = new Map(items.map((i) => [strip(i.name), i]));
  const contacts = contactsOf(recipes, itemByName);
  const solid = items.filter((i) => i.category !== 'light');
  const groups = groupObjects(solid.filter((i) => !['floor', 'wall', 'opening', 'ceiling'].includes(i.category)));
  const floor = items.filter((i) => i.category === 'floor'), walls = items.filter((i) => i.category === 'wall');
  const openings = openingsOf(items, groups, contacts.tips, unionBox([...floor, ...walls].map((i) => i.box)).center);
  // interior when walls close the floor in (at least three, around most of it); else a street, a garden, a rooftop…
  // the room's own floor is what lies mostly within its walls: a far road or a ground plane under the whole district is the
  // scenery around it (seen through the windows), it neither opens the room nor stretches its bounds
  const wb = walls.length ? unionBox(walls.map((i) => i.box)) : null;
  const xzArea = (b) => b.size[0] * b.size[2], xzOverlap = (a, b) => Math.max(0, Math.min(a.max[0], b.max[0]) - Math.max(a.min[0], b.min[0])) * Math.max(0, Math.min(a.max[2], b.max[2]) - Math.max(a.min[2], b.min[2]));
  const within = wb ? floor.filter((f) => xzOverlap(f.box, wb) >= 0.5 * xzArea(f.box)) : [];
  const roomFloor = within.length ? within : floor;
  const fb = roomFloor.length ? unionBox(roomFloor.map((i) => i.box)) : null;
  const closed = walls.length >= 3 && fb && wb && (Math.min(fb.max[0], wb.max[0]) - Math.max(fb.min[0], wb.min[0])) * (Math.min(fb.max[2], wb.max[2]) - Math.max(fb.min[2], wb.min[2])) >= 0.8 * fb.size[0] * fb.size[2];
  const kind = closed ? 'interior' : 'exterior';
  const walkedOn = new Set(contacts.walks.map((w) => strip(w.on || '')).filter(Boolean));
  // the set's extent: its floor and walls, or else everything solid in it (a street, a car on a plain)
  const shell = [...roomFloor, ...walls].length ? [...roomFloor, ...walls] : solid;
  const room = { floor: floor.map((f) => ({ id: f.name, box: f.box, walkedOn: walkedOn.has(strip(f.name)), ...(f.color ? { color: f.color } : {}), ...(kind === 'interior' && !roomFloor.includes(f) ? { outside: true } : {}) })), walls: walls.map((w) => ({ id: w.name, box: w.box })), ceilings: items.filter((i) => i.category === 'ceiling').map((c) => ({ id: c.name, box: c.box, ...(c.color ? { color: c.color } : {}) })), bounds: unionBox(shell.map((i) => i.box)), openings };
  return {
    schema: 'dressing.scene-sheet.v1', source: { project: typeof projectOrPath === 'string' ? projectOrPath : undefined, scene: scene.name, sceneIndex, units: 'm', frame: 'cozyclay: x right, y up, z forward' },
    kind, room, objects: items.filter((i) => !['floor', 'wall', 'ceiling'].includes(i.category) && !(i.category === 'opening')).map(({ id, name, category, box, color, material, light }) => ({ id, name, category, box, color, ...(material ? { material } : {}), ...(light ? { light } : {}) })),
    groups, contacts,
  };
}

if (process.argv[1] === import.meta.filename && process.argv[2]) {
  const t = performance.now();
  const sheet = readCozyClayScene(process.argv[2], { sceneIndex: Number(process.argv[3]) || 0 });
  console.error(`read in ${(performance.now() - t).toFixed(1)} ms`);
  console.log(JSON.stringify(sheet, null, 1));
}
