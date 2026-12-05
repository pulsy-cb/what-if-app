// Step 4: the room's shell dressed with real things, from the scene sheet.
//   floor / walls   the exact CozyClay boxes (a catalogue never has a wall of the right size), with a material (parquet,
//                   paint) and a baseboard along each wall's inner face, cut where the room opens
//   openings        a real model set in each opening: sized to its width, turned so it opens INTO the room, with the
//                   hinge the model has (Polyfork's interior door: hinge on the -x edge, opens toward +z, origin at its centre)
// Output is data (dressed-room.v1): the viewer and, later, the studio build it; nothing here draws.
import { readCozyClayScene } from './read-scene.mjs';
import { orientSheet } from './orient.mjs';
import { materialFor } from './materials.mjs';

const r3 = (v) => Math.round(v * 1000) / 1000;
const heading = ([x, z]) => Math.round((Math.atan2(x, z) * 180) / Math.PI + 360) % 360;

// Until the Polyfork index (step 5) measures every model, what a door leaf needs is written here once.
export const DOOR_MODELS = {
  'interior-door-leaf-a02f28': { part: 'leaf', widthRange: [0.7, 0.95], heightM: 2.1, depthM: 0.14, hingeLocalX: -0.5, openingLocalZ: 1, openRangeDeg: [0, -92], widthParam: 'width' },
};
export const DEFAULT_STYLE = {
  floor: { kind: 'parquet', color: '#b48a5a', plankM: [0.12, 0.9] },
  wall: { kind: 'wallpaper', color: '#ecd9b2', stripe: '#dfc79b', stripeM: [0.1, 0.1], pattern: 'stripes' },
  baseboard: { heightM: 0.1, thicknessM: 0.018, color: '#f2eee6' },
  casing: { widthM: 0.07, thicknessM: 0.02, color: '#f2eee6' },
  door: { asset: 'interior-door-leaf-a02f28', params: { colorway: 'chalk-white', style: 'four-panel', swing: 'closed' } },
};

const levelBox = (b) => { const t = b.size[1], min = [b.min[0], -t, b.min[2]], max = [b.max[0], 0, b.max[2]]; return { ...b, min, max, center: [b.center[0], -t / 2, b.center[2]] }; };

function placeDoor(op, style, interior) {
  const model = DOOR_MODELS[style.door.asset];
  const warnings = [];
  let width = op.width;
  if (width < model.widthRange[0] || width > model.widthRange[1]) { width = Math.min(model.widthRange[1], Math.max(model.widthRange[0], width)); warnings.push({ code: 'DOOR_WIDTH_CLAMPED', opening: op.id, message: `the opening is ${op.width} m wide, the model takes ${model.widthRange.join('–')} m: ${width} m used, the gap is covered by the casing` }); }
  const thin = op.wallAxis === 'z' ? 0 : 2, along = op.wallAxis === 'z' ? 2 : 0;
  // the model opens toward its local +z: aim that at the room
  const yawDeg = heading(interior);
  const yaw = (yawDeg * Math.PI) / 180;
  const leafDir = [Math.cos(yaw), -Math.sin(yaw)];                          // where the model's local +x points on the floor
  const pos = [0, op.sill, 0]; pos[thin] = op.wallLine; pos[along] = op.center;
  const hingeEdge = [pos[0] + leafDir[0] * model.hingeLocalX * width, pos[2] + leafDir[1] * model.hingeLocalX * width];
  const hingeSide = Math.abs(leafDir[0]) > Math.abs(leafDir[1]) ? (hingeEdge[0] > pos[0] ? '+x' : '-x') : (hingeEdge[1] > pos[2] ? '+z' : '-z');
  const take = op.hinge;
  const openDeg = take ? Math.max(model.openRangeDeg[1], -Math.abs(take.deg)) : model.openRangeDeg[1];
  if (take && Math.abs(take.deg) > Math.abs(model.openRangeDeg[1])) warnings.push({ code: 'DOOR_ANGLE_CLAMPED', opening: op.id, message: `the take opens ${take.deg}°, the model's range is ${model.openRangeDeg[1]}°` });
  if (take?.swing?.side === 'outside') warnings.push({ code: 'DOOR_FLIPPED_INWARD', opening: op.id, message: `the take swings "${op.id}" outward with its hinge on ${take.pivot[2] > op.center ? '+' : '-'}${along === 2 ? 'z' : 'x'}; dressed so it opens into the room, hinge on ${hingeSide}. The door track is regenerated from the hinge, not copied from the take.` });
  return {
    id: op.id, kind: 'door', leaf: op.leaf, asset: { id: style.door.asset, params: { ...style.door.params, width: r3(width) } },
    pos: pos.map(r3), yawDeg, swing: 'inward', hingeSide, hingePivot: [r3(hingeEdge[0]), r3(op.sill + op.height / 2), r3(hingeEdge[1])],
    hinge: { part: model.part, axis: 'y', restDeg: 0, openDeg, atSec: take?.atSec ?? null, overSec: take?.over != null ? take.over / 24 : 0.35, ease: 'out' },
    casing: { widthM: style.casing.widthM, thicknessM: style.casing.thicknessM, color: style.casing.color, openingWidth: op.width, openingHeight: op.height },
    warnings,
  };
}

// Phase D: what kind of room it is, read from the furniture CozyClay names (a bed makes a bedroom), and the floor and walls
// that kind of room usually has. A floor or wall whose own name says what it is (carrelage, moquette…) keeps that.
const ROOM_WORDS = {
  bedroom: ['lit', 'matelas', 'oreiller', 'chevet', 'commode', 'armoire', 'couette', 'berceau'],
  kitchen: ['frigo', 'refrigerateur', 'cuisiniere', 'four', 'evier', 'hotte', 'plan_de_travail', 'micro_ondes', 'lave_vaisselle', 'placard_cuisine'],
  bathroom: ['douche', 'baignoire', 'lavabo', 'toilettes', 'toilette', 'wc', 'bidet', 'vasque'],
  classroom: ['pupitre', 'tableau', 'tableau_noir', 'estrade', 'bureau_prof', 'table_eleve'],
  living: ['canape', 'sofa', 'fauteuil', 'tele', 'television', 'table_basse', 'meuble_tv', 'cheminee'],
  office: ['ordinateur', 'imprimante', 'classeur', 'photocopieuse', 'bureau_open'],
  restaurant: ['comptoir', 'bar', 'tabouret', 'caisse', 'banquette', 'menu'],
  hospital: ['lit_hopital', 'brancard', 'perfusion', 'moniteur'],
};
const ROOM_STYLES = {
  bedroom: {},                                                                                   // the default: parquet, striped wallpaper
  living: { wall: { kind: 'plaster', color: '#e9e1d3' }, floor: { kind: 'parquet', color: '#9c7450', plankM: [0.14, 1.2] } },
  kitchen: { wall: { kind: 'plaster', color: '#f1ede4' }, floor: { kind: 'tiles', color: '#d9d4ca' } },
  bathroom: { wall: { kind: 'plaster', color: '#e6eef0' }, floor: { kind: 'tiles', color: '#c9d3d6' } },
  classroom: { wall: { kind: 'plaster', color: '#e8e2c8' }, floor: { kind: 'plain', color: '#a7a08c' } },
  office: { wall: { kind: 'plaster', color: '#e4e6e8' }, floor: { kind: 'carpet', color: '#6f7479' } },
  restaurant: { wall: { kind: 'plaster', color: '#d8c3a5' }, floor: { kind: 'tiles', color: '#8c6f55' } },
  hospital: { wall: { kind: 'plaster', color: '#eef1ef' }, floor: { kind: 'plain', color: '#c8cdc8' } },
  corridor: { wall: { kind: 'plaster', color: '#e7e3da' }, floor: { kind: 'tiles', color: '#b8b2a6' } },
};
const norm = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\s-]+/g, '_');
/** The kind of room the furniture makes, with what decided it: { type, why } (null for an exterior). */
export function roomTypeOf(sheet) {
  if (sheet.kind !== 'interior') return null;
  const names = sheet.groups.map((g) => norm(g.id).replace(/_\d+$/, ''));
  const score = Object.fromEntries(Object.entries(ROOM_WORDS).map(([t, ws]) => [t, names.filter((n) => ws.some((w) => n === w || n.startsWith(`${w}_`))).length]));
  const [type, n] = Object.entries(score).sort((a, b) => b[1] - a[1])[0];
  if (n > 0) return { type, why: names.filter((x) => ROOM_WORDS[type].some((w) => x === w || x.startsWith(`${w}_`))) };
  const [w, d] = [sheet.room.bounds.size?.[0] ?? 0, sheet.room.bounds.size?.[2] ?? 0];
  if (Math.min(w, d) > 0 && Math.max(w, d) / Math.min(w, d) >= 2.5 && names.length <= 2) return { type: 'corridor', why: ['long and empty'] };
  return { type: 'bedroom', why: ['nothing tells: the default room'] };
}

/** @param sheet an oriented scene sheet (orientSheet(readCozyClayScene(...))) */
export function dressRoom(sheet, styleOverride = {}) {
  const roomType = roomTypeOf(sheet);
  const style = { ...DEFAULT_STYLE, ...(roomType ? ROOM_STYLES[roomType.type] : {}), ...styleOverride };
  const center = sheet.room.bounds.center;
  const walls = sheet.room.walls.map((w) => {
    const thin = w.box.size[0] <= w.box.size[2] ? 0 : 2;
    const inner = Math.sign(center[thin] - w.box.center[thin]) || 1;
    const innerDir = thin === 0 ? [inner, 0] : [0, inner];
    return { id: w.id, box: w.box, innerDir, material: style.wall, baseboard: { ...style.baseboard, faceCoord: r3(w.box.center[thin] + (inner * w.box.size[thin]) / 2), along: thin === 0 ? 'z' : 'x', range: thin === 0 ? [w.box.min[2], w.box.max[2]] : [w.box.min[0], w.box.max[0]] } };
  });
  const openings = []; const warnings = [];
  for (const op of sheet.room.openings) {
    const o = sheet.orientation.openings.find((x) => x.id === op.id);
    const placed = placeDoor(op, style, o?.front || op.interiorDir);
    warnings.push(...placed.warnings); delete placed.warnings; openings.push(placed);
  }
  return {
    schema: 'dressing.dressed-room.v1', kind: sheet.kind, roomType, style, bounds: sheet.room.bounds,
    // the walking level is y = 0 (the takes' feet, the seat and desk heights); CozyClay draws its floor slab above it, so the slab goes below
    // an interior's slab is drawn above the walking level: it goes below y = 0. A street keeps its heights (a kerb is
    // 15 cm, the takes walk on the pavement's top); a slab someone walks "on" keeps its top everywhere.
    floor: sheet.room.floor.map((f) => {
      const indoor = sheet.kind === 'interior' && !f.outside;   // a road beyond the window stays a road
      const material = indoor && !styleOverride.floor ? (materialFor(f.id).kind === 'parquet' ? style.floor : materialFor(f.id, { floor: true, fallbackColor: f.color })) : materialFor(f.id, { floor: true, fallbackColor: f.color });
      return { id: f.id, box: indoor && !f.walkedOn ? levelBox(f.box) : f.box, material, ...(f.outside ? { outside: true } : {}) };
    }),
    walls,
    // the ceiling closes the room (a camera looking up meets it, not the sky): plain paint, the walls' colour lightened
    ceilings: (sheet.room.ceilings || []).map((c) => ({ id: c.id, box: c.box, material: { kind: 'plain', color: c.color || '#f4f1ea' } })),
    lintels: sheet.room.openings.filter((o) => o.lintelBox).map((o) => ({ id: o.lintel, opening: o.id, box: o.lintelBox, material: style.wall })),
    openings, warnings,
  };
}
export const dressRoomFromProject = (path, style) => dressRoom(orientSheet(readCozyClayScene(path)), style);

if (process.argv[1] === import.meta.filename && process.argv[2]) {
  const d = dressRoomFromProject(process.argv[2]);
  console.log(JSON.stringify({ openings: d.openings, warnings: d.warnings, walls: d.walls.map((w) => [w.id, w.innerDir, w.baseboard.faceCoord]) }, null, 1));
}
