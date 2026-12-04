// What makes a set look like a place and not a box in a void, read from the script's place (its time, mood, light) and the
// set the director laid out — pure functions, no CozyClay here (cozy.mjs applies them through the editor):
//   lookOf        the stage's light: a CozyClay lighting recipe, then the key put where the light comes from (through the
//                 window for a room, the sun or moon outside), its colour and strength from the time, the exposure, the
//                 haze; warm against cool so a frame is never flat
//   practicals    the lights the set itself holds: lamps, screens, neons, street lamps... each a real light at its object
//   shellOf       what closes the world: a room's ceiling; the ground out to the horizon; what stands around a street
//                 (buildings, houses, trees, hedges, by the kind of place) and what a window looks out on
import { bare } from './source.mjs';

const words = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const has = (s, re) => re.test(words(s).join(' '));
const r3 = (v) => Math.round(v * 1000) / 1000;

/** the time of day in the few kinds the light knows */
export function timeOf(t) {
  const s = words(t).join(' ');
  if (/\b(nuit|night|minuit|midnight|soir tard|late)\b/.test(s)) return 'night';
  if (/\b(crepuscule|dusk|soir|evening|coucher|sunset|blue hour|heure bleue)\b/.test(s)) return 'dusk';
  if (/\b(aube|dawn|lever|sunrise|petit matin)\b/.test(s)) return 'dawn';
  if (/\b(dore|doree|golden|fin d apres midi|fin de journee|late afternoon)\b/.test(s)) return 'golden';
  if (/\b(gris|couvert|overcast|pluie|rain|pluvieux|brume|fog|neige|snow)\b/.test(s)) return 'overcast';
  return 'day';
}

// the base recipe per time (CozyClay's stage.applyLighting presets), then what we change on it
const BASE = {
  interior: { day: 'day', golden: 'golden', dusk: 'dusk', dawn: 'dusk', overcast: 'overcast', night: 'night' },
  exterior: { day: 'day', golden: 'golden', dusk: 'dusk', dawn: 'dusk', overcast: 'overcast', night: 'night' },
};
// the key: colour and strength (in CozyClay's keyLight units), elevation of the sun or moon
const KEY = {
  day: { color: '#fff1dc', intensity: 1.6, elev: 55 }, golden: { color: '#ffb26b', intensity: 1.5, elev: 14 }, dusk: { color: '#ff9a6a', intensity: 0.8, elev: 6 },
  dawn: { color: '#ffc6a0', intensity: 0.9, elev: 8 }, overcast: { color: '#e8eef5', intensity: 0.9, elev: 60 }, night: { color: '#9db8ff', intensity: 0.35, elev: 35 },
};
// sky colours (horizon, top), used as the backdrop: never a flat void
const SKY = {
  day: ['#cfe3f4', '#5d97d6'], golden: ['#ffd6a0', '#6f8fc4'], dusk: ['#f2a07b', '#2f3f73'], dawn: ['#f7c3a6', '#6d8cc0'],
  overcast: ['#c9cdd2', '#9aa3ad'], night: ['#1b2540', '#05070f'],
};
const HDR = { night: 'builtin:night-street', overcast: 'builtin:overcast-field' };

/** where the light comes from in a room: its main window (the one the most floor sees), else the front, high */
function windowOf(plan) {
  const r = plan.room;
  const wins = (plan.objects || []).filter((o) => has(o.name, /\b(fenetre|window|baie|vitre|vitrine|verriere)\b/));
  if (!wins.length) return null;
  const w = wins.sort((a, b) => b.size[0] * b.size[1] - a.size[0] * a.size[1])[0];
  // which wall: the one its centre is nearest
  const dx = r.w / 2 - Math.abs(w.at[0]), dz = r.d / 2 - Math.abs(w.at[1]);
  const out = dx < dz ? [Math.sign(w.at[0]) || 1, 0] : [0, Math.sign(w.at[1]) || -1];
  return { at: [w.at[0], (w.y || 1) + w.size[1] / 2, w.at[1]], out };
}

/**
 * The stage's light for a place: { preset, hdr, stage } where stage is what stage.set writes after the preset
 * (keyLight, lighting fields). The director may override any of it in plateau.json (places.<id>.look).
 */
export function lookOf(place, plan = {}) {
  const look = plan.look || {};
  const time = look.time ? timeOf(look.time) : timeOf(`${place.time} ${place.mood || ''} ${place.light || ''}`);
  const inside = !!place.interior;
  const preset = look.preset || BASE[inside ? 'interior' : 'exterior'][time];
  const k = KEY[time];
  // where the key stands: through the window for a room, else from a side and behind (back-light reads better than a flat front)
  let pos;
  const win = inside && windowOf(plan);
  if (win) {
    const dist = 6, up = Math.tan((Math.min(k.elev, 45) * Math.PI) / 180) * dist;
    pos = { x: win.at[0] + win.out[0] * dist, y: Math.min(win.at[1] + up, 12), z: win.at[2] + win.out[1] * dist };
  } else {
    const dist = 20, a = (-35 * Math.PI) / 180, up = Math.tan((k.elev * Math.PI) / 180) * dist;
    pos = { x: Math.sin(a) * dist, y: Math.max(2.5, up), z: -Math.cos(a) * dist };
  }
  const [horizon, top] = look.sky || (Array.isArray(place.sky) ? place.sky : SKY[time]);
  const hdr = look.hdr !== undefined ? look.hdr : typeof place.sky === 'string' && place.sky.startsWith('builtin:') ? place.sky : HDR[time] || null;
  const dark = time === 'night', low = time === 'dusk' || time === 'dawn';
  const stage = {
    keyLight: { x: r3(pos.x), y: r3(pos.y), z: r3(pos.z), intensity: look.key?.intensity ?? (inside && !win ? k.intensity * 0.6 : k.intensity), color: look.key?.color ?? k.color },
    lighting: {
      sky: horizon, skyTop: top,
      // a room at night lives on its practicals: low cool ambient, deep shadows; a day room is filled by its window
      ambient: look.ambient ?? (dark ? (inside ? 0.14 : 0.2) : low ? 0.35 : inside ? 0.45 : 0.6),
      fill: look.fill ?? (dark ? 0.12 : inside ? 0.35 : 0.45),
      hemiSky: dark ? '#26345c' : low ? '#ffb48a' : '#dfeaf7', hemiGround: dark ? '#120f14' : inside ? '#4a3a2e' : '#5b5346',
      fog: look.fog ?? (inside ? (dark ? 0.12 : 0.05) : dark ? 0.35 : time === 'overcast' ? 0.45 : 0.25),
      exposure: look.exposure ?? (dark ? 1.15 : 1),
      shadowSoftness: time === 'overcast' ? 0.85 : dark ? 0.6 : 0.35,
      envLight: 1, ao: 0.85,
      ...(hdr ? { hdr, hdrIntensity: look.hdrIntensity ?? (dark ? 0.6 : 0.9), hdrBackground: false } : {}),
    },
  };
  return { time, preset, hdr, stage };
}

// ---- the lights the set holds: by what the object is called
const PRACTICAL = [
  [/\b(lampadaire|street ?lamp|reverbere)\b/, { type: 'point', color: '#ffc47a', intensity: 40, range: 14, at: 'top', shadow: true }],
  [/\b(neon|neons|tube)\b/, { type: 'point', color: '#eef4ff', intensity: 14, range: 7, at: 'under' }],
  [/\b(suspension|suspendue|lustre|plafonnier|ampoule)\b/, { type: 'point', color: '#ffcf8a', intensity: 9, range: 6, at: 'under', shadow: true }],
  [/\b(ring ?light)\b/, { type: 'point', color: '#fff6ee', intensity: 10, range: 3.5, at: 'front' }],
  [/\b(lampe|lamp|applique|chevet|liseuse|veilleuse)\b/, { type: 'point', color: '#ffb469', intensity: 5, range: 4.5, at: 'top', shadow: true }],
  [/\b(bougie|candle|cheminee|fireplace|feu)\b/, { type: 'point', color: '#ff9a40', intensity: 2, range: 3, at: 'top', flicker: 0.35 }],
  [/\b(ecran|screen|moniteur|monitor|tele|tv|television|ordinateur|laptop)\b/, { type: 'point', color: '#86b4ff', intensity: 2.2, range: 2.5, at: 'front' }],
  [/\b(enseigne|sign|panneau lumineux|vitrine lumineuse)\b/, { type: 'point', color: '#ff5fa2', intensity: 8, range: 5, at: 'front' }],
  [/\b(frigo|refrigerateur|fridge)\b/, null],
];
/** a light for each object that gives light, placed just outside it (CozyClay blocks a light inside a solid) */
export function practicals(objects = [], { max = 12 } = {}) {
  const out = [];
  for (const o of objects) {
    const n = words(o.name).join(' ');
    if (/\b(dossier|pied|socle|support|abat jour)\b/.test(n)) continue;
    const hit = PRACTICAL.find(([re]) => re.test(n));
    if (!hit || !hit[1]) continue;
    const L = hit[1], [w, h, d] = o.size, y0 = o.y || 0, yaw = ((o.facing || 0) * Math.PI) / 180;
    const at = L.at === 'top' ? [o.at[0], y0 + h + 0.06, o.at[1]]
      : L.at === 'under' ? [o.at[0], Math.max(0.3, y0 - 0.06), o.at[1]]
      : [o.at[0] + Math.sin(yaw) * (d / 2 + 0.12), y0 + h * 0.6, o.at[1] + Math.cos(yaw) * (d / 2 + 0.12)];
    out.push({ name: `lumière ${o.name}`, for: o.name, at: [r3(at[0]), r3(at[2])], y: r3(at[1]), light: { type: L.type, color: L.color, intensity: L.intensity, range: L.range, ...(L.shadow ? { shadow: true } : {}), ...(L.flicker ? { flicker: L.flicker } : {}) } });
  }
  // CozyClay draws 16 lights and shadows the first 4 that ask: the strongest first
  out.sort((a, b) => b.light.intensity - a.light.intensity);
  let shadows = 0;
  for (const l of out) if (l.light.shadow && ++shadows > 4) delete l.light.shadow;
  return out.slice(0, max);
}

/**
 * Ceiling fixtures the script's light describes and the set lacks (néons, spots, plafonnier): a grid under the ceiling,
 * named so practicals() lights them. A lamp the light names (desk lamp, bedside...) is the director's to place: missing()
 * says which.
 */
const CEILING = [
  [/\b(neon|neons)\b/, 'néon', [1.2, 0.05, 0.15]],
  [/\b(spot|spots|encastre)\b/, 'plafonnier', [0.15, 0.05, 0.15]],
  [/\b(plafonnier|plafonniers|lumiere du plafond|ceiling light)\b/, 'plafonnier', [0.4, 0.08, 0.4]],
];
export function fixturesOf(place, plan = {}) {
  if (!place.interior || !plan.room) return [];
  const said = words(`${place.light || ''} ${place.mood || ''}`).join(' ');
  const hit = CEILING.find(([re]) => re.test(said));
  if (!hit) return [];
  const [re, name, size] = hit;
  if ((plan.objects || []).some((o) => re.test(words(o.name).join(' ')) || has(o.name, /\b(neon|plafonnier|suspension|lustre)\b/))) return [];
  const { w, d, h } = plan.room, nx = Math.max(1, Math.min(3, Math.round(w / 3.5))), nz = Math.max(1, Math.min(3, Math.round(d / 3.5)));
  const out = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    out.push({ name: `${name} ${out.length + 1}`, at: [r3(-w / 2 + (w * (i + 0.5)) / nx), r3(-d / 2 + (d * (j + 0.5)) / nz)], y: r3(h - size[1] - 0.02), size, color: '#f4f6fa' });
  }
  return out;
}
/** lights the script names that nothing in the set gives: what the director should add */
export function missingLights(place, plan = {}) {
  const said = words(`${place.light || ''}`).join(' '), names = (plan.objects || []).map((o) => words(o.name).join(' ')).join(' | ');
  const want = [['lampe', /\b(lampe|lamp|applique|chevet)\b/], ['lampadaire', /\b(lampadaire|reverbere)\b/], ['bougie', /\b(bougie|candle)\b/], ['enseigne', /\b(enseigne|neon colore)\b/]];
  return want.filter(([, re]) => re.test(said) && !re.test(names)).map(([n]) => n);
}

// ---- what closes the world
function rng(seed) { let s = 0; for (const c of String(seed)) s = (s * 31 + c.charCodeAt(0)) >>> 0; s = s || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const pick = (r, [a, b]) => a + (b - a) * r();

// what stands around a place, by kind: near row (a street's sides), far row (the skyline)
const AROUND = {
  ville: { near: [['immeuble', [7, 12], [10, 24], [7, 10], ['#b9ada0', '#9e8f82', '#c8bcae', '#8d8a86']]], far: [['immeuble', [12, 22], [25, 60], [12, 18], ['#7d8590', '#8f96a0', '#6f7781']]], ground: 'route', groundColor: '#4b4d52' },
  banlieue: { near: [['maison', [7, 10], [6, 8], [7, 9], ['#e6dccb', '#d8c8b0', '#c9b79c']], ['arbre', [3, 5], [5, 8], [3, 5], ['#4f7a3a']], ['haie', [4, 8], [1.2, 1.6], [0.8, 1], ['#3f6b31']]], far: [['arbre', [5, 8], [8, 12], [5, 8], ['#3e6431']], ['immeuble', [12, 20], [12, 24], [10, 14], ['#a9a39a']]], ground: 'pelouse', groundColor: '#6f8f4e' },
  campagne: { near: [['arbre', [4, 7], [6, 10], [4, 7], ['#4d7a35', '#5b8a3c']], ['haie', [6, 12], [1.2, 1.8], [1, 1.4], ['#3f6b31']]], far: [['colline', [60, 120], [10, 25], [40, 70], ['#6c8c4c', '#7c9a58']], ['arbre', [6, 10], [8, 14], [6, 10], ['#3e6431']]], ground: 'pelouse', groundColor: '#7a9a55' },
  parc: { near: [['arbre', [4, 7], [6, 11], [4, 7], ['#4d7a35', '#5b8a3c', '#45703a']], ['haie', [5, 9], [1, 1.5], [0.8, 1.1], ['#3f6b31']]], far: [['immeuble', [12, 20], [15, 35], [10, 14], ['#9a958d', '#b0a89d']]], ground: 'pelouse', groundColor: '#6f8f4e' },
  foret: { near: [['arbre', [4, 7], [9, 16], [4, 7], ['#3c6630', '#4a7537', '#345a2b']]], far: [['arbre', [6, 10], [12, 20], [6, 10], ['#2f5228']]], ground: 'herbe', groundColor: '#5c7a43' },
  parking: { near: [['centre commercial', [30, 50], [7, 10], [20, 30], ['#c9c4ba', '#b6b0a6']], ['lampadaire', [0.3, 0.3], [6, 7], [0.3, 0.3], ['#555555']]], far: [['immeuble', [12, 20], [10, 22], [10, 14], ['#a29b92']], ['arbre', [5, 8], [7, 11], [5, 8], ['#4a7537']]], ground: 'parking', groundColor: '#55575c' },
  plage: { near: [['palmier', [3, 4], [7, 10], [3, 4], ['#5a8a3c']]], far: [['colline', [80, 140], [15, 35], [40, 70], ['#8c9a6a']]], ground: 'sable', groundColor: '#d9c79c' },
};
/** the kind of surroundings, said by the director (ground.around / room.outside) or read from the place */
export function aroundOf(place, plan = {}) {
  const said = plan.ground?.around || plan.room?.outside;
  if (said && AROUND[bare(said)]) return bare(said);
  const s = words(`${place.name} ${place.id} ${(place.set || []).join(' ')}`).join(' ');
  if (/\b(foret|bois|forest|woods)\b/.test(s)) return 'foret';
  if (/\b(plage|beach|mer|sea|ocean)\b/.test(s)) return 'plage';
  if (/\b(campagne|champ|ferme|field|farm|village)\b/.test(s)) return 'campagne';
  if (/\b(parc|park|jardin|garden|square)\b/.test(s)) return 'parc';
  if (/\b(parking|supermarche|centre commercial|mall|zone)\b/.test(s)) return 'parking';
  if (/\b(pavillon|maison|lotissement|banlieue|suburb)\b/.test(s)) return 'banlieue';
  return 'ville';
}

/** a row of things standing along the outside of a rectangle (half sizes hx, hz), `gap` beyond it, facing in */
function ring(r, kinds, hx, hz, gap, depthMax, budget) {
  const out = [];
  const sides = [[0, -1], [0, 1], [-1, 0], [1, 0]];
  for (const [sx, sz] of sides) {
    const along = sx ? hz : hx, span = 2 * (along + gap + depthMax);
    let t = -span / 2;
    while (t < span / 2 && out.length < budget) {
      const [name, W, H, D, colors] = kinds[Math.floor(r() * kinds.length)];
      const w = pick(r, W), h = pick(r, H), d = pick(r, D), skip = r() < 0.15;
      const off = (sx ? hx : hz) + gap + d / 2 + r() * 1.5;
      if (!skip && t + w <= span / 2) {
        const c = t + w / 2;
        out.push({ name, at: sx ? [sx * off, c] : [c, sz * off], size: sx ? [d, h, w] : [w, h, d], facing: sx ? (sx > 0 ? -90 : 90) : sz > 0 ? 180 : 0, color: colors[Math.floor(r() * colors.length)] });
      }
      t += w + pick(r, [0.6, 3]);
    }
  }
  return out;
}

/**
 * What closes the world around the director's set: { objects: [...], notes }. Interior: a ceiling, and when the room has
 * windows, an outside to look at (a ground and what stands around at a distance). Exterior: the ground out to the haze and
 * the surroundings in two rows (the street's sides, the skyline). Never inside the director's area.
 */
export function shellOf(place, plan = {}) {
  if (plan.fill === false) return { objects: [], around: null };
  const r = rng(place.id), objects = [];
  const around = aroundOf(place, plan), A = AROUND[around];
  let hx, hz;
  if (place.interior) {
    const { w, d, h } = plan.room;
    objects.push({ name: 'plafond', at: [0, 0], y: h, size: [w + 0.2, 0.08, d + 0.2], color: plan.room.colors?.ceiling || '#f1eee8', shell: true });
    const windows = (plan.objects || []).some((o) => has(o.name, /\b(fenetre|window|baie|vitre|vitrine|verriere)\b/));
    if (!windows) return { objects, around: null };
    hx = w / 2 + 6; hz = d / 2 + 6;                                    // a yard or a street between the room and the next buildings
  } else {
    hx = plan.ground.w / 2; hz = plan.ground.d / 2;
  }
  // the ground out to the haze, in four bands around the set's own floor (never over it: two floors at one height flicker)
  const R = 200, ix = place.interior ? plan.room.w / 2 + 0.1 : hx, iz = place.interior ? plan.room.d / 2 + 0.1 : hz;
  const band = (name, cx, cz, w, d) => objects.push({ name, shape: 'plane', at: [r3(cx), r3(cz)], size: [r3(w), 1, r3(d)], color: A.groundColor, shell: true });
  band(`${A.ground} lointain 1`, 0, -(iz + R) / 2, 2 * R, R - iz);
  band(`${A.ground} lointain 2`, 0, (iz + R) / 2, 2 * R, R - iz);
  band(`${A.ground} lointain 3`, -(ix + R) / 2, 0, R - ix, 2 * iz);
  band(`${A.ground} lointain 4`, (ix + R) / 2, 0, R - ix, 2 * iz);
  const count = {};
  const named = (o) => ({ ...o, name: `${o.name} ${(count[o.name] = (count[o.name] || 0) + 1)}`, shell: true });
  for (const o of ring(r, A.near, hx, hz, place.interior ? 0 : 1.5, 12, 28)) objects.push(named(o));
  for (const o of ring(r, A.far, hx + 25, hz + 25, 6, 40, 16)) objects.push(named(o));
  return { objects, around };
}
