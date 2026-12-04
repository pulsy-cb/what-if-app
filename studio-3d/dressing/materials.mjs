// What a surface is made of, from what CozyClay calls it. Shared by the floors (room.mjs) and by every piece that keeps
// its CozyClay shape because no model fits (place.mjs fallback): a piece is never left as grey clay or as a hole.
// kind = a texture the browser knows how to draw (dressed.js); color / roughness / metalness / opacity = the rest.
const strip = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[_\-—]+/g, ' ');

const TABLE = [
  // ground
  [/\b(chaussee|route|road|rue|street|asphalte|asphalt|bitume|parking)\b/, { kind: 'asphalt', color: '#4a4d52', roughness: 0.95 }],
  [/\b(ligne|marquage|passage pieton|zebra|crosswalk)\b/, { kind: 'paint', color: '#f1f1ec', roughness: 0.7 }],
  [/\b(trottoir|sidewalk|pavement|dalle|allee|quai|terrasse|parvis|cour)\b/, { kind: 'paving', color: '#a9a49b', roughness: 0.9 }],
  [/\b(pelouse|gazon|herbe|grass|jardinet|jardin|garden|prairie|lawn)\b/, { kind: 'grass', color: '#5f8a3d', roughness: 1 }],
  [/\b(sable|sand|plage|beach)\b/, { kind: 'sand', color: '#d8c38f', roughness: 1 }],
  [/\b(terre|dirt|chemin|soil|boue)\b/, { kind: 'dirt', color: '#7a5c3e', roughness: 1 }],
  [/\b(eau|water|piscine|pool|lac|mer|sea)\b/, { kind: 'water', color: '#3f7fa8', roughness: 0.1, opacity: 0.85 }],
  [/\b(carrelage|tile|tiles|faience)\b/, { kind: 'tiles', color: '#d9d6cf', roughness: 0.4 }],
  [/\b(moquette|carpet|tapis|rug)\b/, { kind: 'carpet', color: '#8b6f63', roughness: 1 }],
  [/\b(lino|vinyl|linoleum)\b/, { kind: 'plain', color: '#b9b7a8', roughness: 0.6 }],
  [/\b(parquet|plancher|sol|floor)\b/, { kind: 'parquet', color: '#b48a5a', roughness: 0.6, plankM: [0.12, 0.9] }],
  // things
  [/\b(feuillage|foliage|feuille|leaves|haie|hedge|buisson|bush|cime|canopy)\b/, { kind: 'foliage', color: '#4f7a34', roughness: 1 }],
  [/\b(tronc|trunk|branche|bark)\b/, { kind: 'bark', color: '#5b4330', roughness: 1 }],
  [/\b(toit|roof|tuile)\b/, { kind: 'roof', color: '#8c4a36', roughness: 0.9 }],
  [/\b(maison|house|immeuble|batiment|building|facade|mur|wall)\b/, { kind: 'render', color: '#e2d6c2', roughness: 0.95 }],
  [/\b(vitre|glass|verre|window|fenetre|ecran|screen)\b/, { kind: 'glass', color: '#9fc3d6', roughness: 0.05, metalness: 0.1, opacity: 0.45 }],
  [/\b(lampadaire|poteau|pilier|pillar|pole|post|grille|rail|metal|acier|steel|cloture metal)\b/, { kind: 'metal', color: '#5d6166', roughness: 0.4, metalness: 0.7 }],
  [/\b(lampe|lamp|light|ampoule)\b/, { kind: 'lamp', color: '#fff2c8', roughness: 0.3, emissive: '#ffe7a8' }],
  [/\b(cloture|fence|palissade|banc|bench|table|chaise|chair|bureau|desk|commode|armoire|etagere|shelf|porte|door|bois|wood|meuble|caisse)\b/, { kind: 'wood', color: '#8a6440', roughness: 0.7 }],
  [/\b(voiture|car|bus|camion|truck|carrosserie)\b/, { kind: 'paint', color: '#a23b32', roughness: 0.35, metalness: 0.5 }],
  [/\b(papier|paper|billet|ticket|livre|book|panneau|sign|affiche|poster)\b/, { kind: 'paper', color: '#efe8d6', roughness: 0.8 }],
  [/\b(lit|bed|matelas|mattress|coussin|cushion|canape|sofa|fauteuil|rideau|curtain|tissu|fabric)\b/, { kind: 'fabric', color: '#b9b2a6', roughness: 1 }],
  [/\b(beton|concrete|pierre|stone|brique|brick|marche|escalier|stairs)\b/, { kind: 'concrete', color: '#9a978f', roughness: 0.95 }],
];

// a screen glows with its own picture; its frame, foot or shell is the device's plastic
const SCREEN = /\b(ecran|screen|moniteur|monitor|tele|tv|television|display|smartphone|tablette|tablet)\b/;
const DEVICE_PART = /\b(cadre|frame|pied|stand|support|coque|socle|base|dos|back|bord|bezel|housing)\b/;
const CLAY = new Set(['#c2c6c8', '#b9b3a8', '#c0c0c0', '#cccccc']);           // CozyClay's untouched clay: says nothing

/** hue (°), saturation, lightness of a #rrggbb colour */
export function hslOf(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (d < 1e-6) return { h: 0, s: 0, l };
  const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: d / (1 - Math.abs(2 * l - 1)), l };
}
/** what a ground of this colour most likely is: green → grass, dark grey → asphalt, light grey → paving, pale yellow → sand, brown → dirt */
export function groundKindOfColour(hex) {
  const { h, s, l } = hslOf(hex);
  if (s < 0.12) return l < 0.42 ? 'asphalt' : 'paving';
  if (h >= 65 && h <= 170) return 'grass';
  if (h >= 180 && h <= 250 && s > 0.3) return 'water';
  if (h >= 30 && h < 65) return l > 0.55 ? 'sand' : 'dirt';
  if (h < 30 || h > 330) return l < 0.5 ? 'dirt' : 'sand';
  return 'paving';
}
/** two colours that say different things: far apart in hue (both coloured), or one much lighter than the other */
function contradicts(a, b) {
  const x = hslOf(a), y = hslOf(b), dh = Math.min(Math.abs(x.h - y.h), 360 - Math.abs(x.h - y.h));
  return (x.s > 0.15 && y.s > 0.15 && dh > 45) || Math.abs(x.l - y.l) > 0.3 || (x.s > 0.2) !== (y.s > 0.2) && Math.abs(x.s - y.s) > 0.25;
}

/**
 * The material of a surface or a piece. The name says what it is made of; the colour CozyClay gave it (`fallbackColor`)
 * wins over the material's usual colour when they disagree (a "terrain" painted green is grass-green, whatever its texture),
 * and when the name says nothing a ground reads its kind from that colour.
 */
export function materialFor(name, { fallbackColor = '#b9b3a8', floor = false } = {}) {
  const n = strip(name), authored = /^#[0-9a-f]{6}$/i.test(fallbackColor || '') && !CLAY.has(fallbackColor.toLowerCase()) ? fallbackColor.toLowerCase() : null;
  if (SCREEN.test(n)) return DEVICE_PART.test(n) ? { kind: 'plain', color: authored ?? '#1c1c20', roughness: 0.5, from: `name "${SCREEN.exec(n)[0]}" (its frame)` }
    : { kind: 'screen', color: authored ?? '#8cc8ff', roughness: 0.25, emissive: authored ?? '#8cc8ff', glow: 1.6, from: `name "${SCREEN.exec(n)[0]}"` };
  for (const [re, m] of TABLE) if (re.test(n)) {
    if (authored && m.kind !== 'lamp' && m.kind !== 'glass' && contradicts(authored, m.color)) return { ...m, color: authored, from: `name "${re.exec(n)[0]}", CozyClay colour` };
    return { ...m, from: `name "${re.exec(n)[0]}"` };
  }
  if (floor && authored) { const kind = groundKindOfColour(authored); return { kind, color: authored, roughness: kind === 'water' ? 0.1 : 0.95, ...(kind === 'water' ? { opacity: 0.85 } : {}), from: `CozyClay colour (${kind})` }; }
  return floor ? { kind: 'parquet', color: '#b48a5a', roughness: 0.6, plankM: [0.12, 0.9], from: 'default floor' } : { kind: 'plain', color: fallbackColor, roughness: 0.85, from: 'CozyClay colour' };
}
