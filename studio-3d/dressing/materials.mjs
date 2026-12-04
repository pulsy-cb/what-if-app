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

/** The material of a surface or a piece; `fallbackColor` (the CozyClay colour) when the name says nothing. */
export function materialFor(name, { fallbackColor = '#b9b3a8', floor = false } = {}) {
  const n = strip(name);
  for (const [re, m] of TABLE) if (re.test(n)) return { ...m, from: `name "${re.exec(n)[0]}"` };
  return floor ? { kind: 'parquet', color: '#b48a5a', roughness: 0.6, plankM: [0.12, 0.9], from: 'default floor' } : { kind: 'plain', color: fallbackColor, roughness: 0.85, from: 'CozyClay colour' };
}
