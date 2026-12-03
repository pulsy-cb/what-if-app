/**
 * VRoid wardrobe knowledge for showrunner / casting agents.
 *
 * The VRoid Character Studio (:8787) catalog is a closed list of garments in fixed colours.
 * Hard limits the crew must respect (see WARDROBE_RULES):
 *  - ONE garment per slot: no layering (no overshirt over a shirt, no cardigan over a tee);
 *  - garments cannot be recoloured (only hair / skin / eyes accept hex colours);
 *  - no custom patterns, prints, logos, beards in an outfit (beard = face.facialHair).
 *
 * This module builds a compact brief from the API (cached, static fallback when the API is down),
 * maps a wished outfit to the closest catalogue choice (reporting substitutions) and checks that
 * cast members are visually distinct from each other and from the set's wall colour.
 */
import fs from 'node:fs';
import path from 'node:path';

export const WARDROBE_CATEGORIES = ['tops', 'bottoms', 'onepiece', 'clothingSets', 'hairSets', 'shoes', 'neck', 'hat', 'glasses'];

export const WARDROBE_RULES = [
  'Une seule couche par emplacement (haut OU robe/combinaison OU tenue complète) : pas de surchemise, pas de cardigan par-dessus une chemise.',
  'Les vêtements sont en couleurs FIXES du catalogue, non recolorables (seuls cheveux/peau/yeux acceptent un hex).',
  'Pas de motif, logo, imprimé ni accessoire inventé ; la barbe se règle côté visage (face.facialHair), pas dans la tenue.',
  'Décrire chaque tenue comme silhouette + couleur dominante PRISES DANS LE CATALOGUE (ex. "sweat à capuche bleu").',
  'Couleurs de hauts contrastées entre personnages ET contre la couleur des murs du décor (éviter blanc/beige/gris partout).',
  'Coiffures : utilise la clé EXACTE recipe.hair.hairSet (JAMAIS hairSetId ni set) et attribue une coiffure distincte à chaque personnage du même genre (hommes : varier dans les coupes male + unisex du catalogue, ne pas laisser la coupe par défaut hairset-n00-002).',
];

/** Small static snapshot used when the API is unavailable (labels mirror the real catalogue). */
export const STATIC_FALLBACK_CATALOG = {
  tops: [
    ['T-shirt basique noir', 'noir'], ['T-shirt basique rouge', 'rouge'], ['T-shirt basique bleu', 'bleu'],
    ['T-shirt basique jaune pastel', 'jaune'], ['T-shirt basique bleu ciel', 'bleu ciel'], ['T-shirt basique rose pastel', 'rose'],
    ['T-shirt basique gris clair', 'gris clair'], ['T-shirt basique vert kaki', 'vert'],
    ['Sweat à capuche noir', 'noir'], ['Sweat à capuche rouge', 'rouge'], ['Sweat à capuche bleu', 'bleu'],
    ['Sweat à capuche jaune pastel', 'jaune'], ['Sweat à capuche rose pastel', 'rose'], ['Sweat à capuche gris clair', 'gris clair'],
    ['Sweat à capuche vert kaki', 'vert'], ['Chemise blanche cintrée manches longues', 'blanc'], ['Chemise gris foncé cintrée', 'gris foncé'],
    ['Chemise bleu ciel cintrée', 'bleu ciel'], ['Pull torsadé blanc', 'blanc'], ['Pull beige sur chemise manches longues', 'beige'],
    ['Pull bleu sur chemise manches longues', 'bleu'], ['Pull rose sur chemise manches longues', 'rose'],
    ['Veste de survêtement rouge', 'rouge'], ['Veste de survêtement bleue', 'bleu'], ['Veste de survêtement noire', 'noir'],
    ['Blazer scolaire bleu marine', 'bleu marine'], ['Trench long beige', 'beige'],
  ].map(([label, c], i) => ({ id: `fallback-tops-${i}`, label, colors: [c] })),
  bottoms: [
    ['Pantalon chino beige classique', 'beige'], ['Pantalon chino vert kaki', 'vert'], ['Pantalon classique noir uni', 'noir'],
    ['Jean droit bleu marine foncé', 'bleu marine'], ['Pantalon marron foncé avec ceinture', 'marron'],
    ['Pantalon classique gris anthracite', 'gris foncé'], ['Jupe plissée grise à rayures', 'gris'], ['Jupe plissée à carreaux rose', 'rose'],
    ['Pantalon de jogging bordeaux', 'bordeaux'], ['Pantalon de jogging bleu marine', 'bleu marine'],
  ].map(([label, c], i) => ({ id: `fallback-bottoms-${i}`, label, colors: [c] })),
  onepiece: [
    ['Robe longue bleue boutonnée', 'bleu'], ['Robe longue noire col blanc', 'noir'], ['Robe blanche manches longues bouffantes', 'blanc'],
    ['Robe gothique bordeaux à volants', 'bordeaux'], ['Kimono violet à fleurs roses', 'violet'], ['Robe princesse rose épaules dénudées', 'rose'],
  ].map(([label, c], i) => ({ id: `fallback-onepiece-${i}`, label, colors: [c] })),
  clothingSets: [],
  hairSets: [
    ['hairset-n00-014', 'Coupe courte lisse effilée', 'male'],
    ['hairset-n00-015', 'Coupe courte avec ahoge', 'male'],
    ['hairset-n00-017', 'Coupe très courte à micro-frange', 'male'],
    ['hairset-n00-020', 'Coupe courte ébouriffée en pointes', 'male'],
    ['hairset-n00-030', 'Coupe courte ébouriffée à ahoge', 'male'],
    ['hairset-n00-037', 'Coupe courte droite effilée', 'male'],
    ['hairset-n00-002', 'Coupe courte arrondie avec frange', 'unisex'],
    ['hairset-n00-018', 'Coupe mulet effilée à mèches', 'unisex'],
    ['hairset-n00-025', 'Coupe courte à frange droite', 'unisex'],
    ['hairset-n00-027', 'Coupe courte dégradée à ahoge', 'unisex'],
    ['hairset-n00-029', 'Coupe wolf mi-longue effilée', 'unisex'],
    ['hairset-n00-033', 'Coupe courte à frange latérale', 'unisex'],
    ['hairset-n00-034', 'Coupe courte à frange couvrante', 'unisex'],
    ['hairset-n00-001', 'Cheveux longs lisses raie latérale', 'female'],
    ['hairset-n00-004', 'Queue de cheval haute effilée', 'female'],
    ['hairset-n00-009', 'Chignon haut rond frange droite', 'female'],
    ['hairset-n00-011', 'Carré arrondi à longues mèches', 'female'],
    ['hairset-n00-019', 'Carré court droit à frange', 'female'],
    ['hairset-n00-023', 'Carré arrondi à frange séparée', 'female'],
    ['hairset-n00-031', 'Carré court lisse à raie', 'female'],
  ].map(([id, label, gender]) => ({ id, label, colors: [], gender })),
  shoes: [], neck: [], hat: [], glasses: [],
};

// ---------------------------------------------------------------- colours

function normAccents(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

const FAMILY_WORDS = [
  ['light_neutral', /\b(blanc|blanche|blancs|white|creme|cream|ivoire|ivory|beige|taupe|gris clair|light gr[ae]y|off-white|sable|sand)\b/i],
  ['dark', /\b(noir|noire|black|gris fonce|anthracite|charcoal|dark gr[ae]y)\b/i],
  ['grey', /\b(gris|grise|gr[ae]y|argent)\b/i],
  ['blue', /\b(bleu|bleue|bleus|blue|marine|navy|cyan|turquoise|indigo|denim)\b/i],
  ['red', /\b(rouge|red|bordeaux|burgundy|carmin|cramoisi)\b/i],
  ['orange', /\b(orange|terracotta|terre cuite|rouille|rust|corail|coral|abricot)\b/i],
  ['yellow', /\b(jaune|yellow|moutarde|mustard|dore|gold)\b/i],
  ['green', /\b(vert|verte|verts|green|kaki|khaki|olive|menthe|mint|sapin)\b/i],
  ['purple', /\b(violet|violette|purple|lavande|lavender|prune|mauve|lilas)\b/i],
  ['pink', /\b(rose|roses|pink|fuchsia|saumon)\b/i],
  ['brown', /\b(marron|brun|brown|chocolat|caramel|cuivre|camel)\b/i],
];

/** Colour family of a colour word / label ("bleu marine" -> blue). null when unknown. */
export function colorFamily(text) {
  const s = normAccents(text);
  for (const [fam, re] of FAMILY_WORDS) if (re.test(s)) return fam;
  return null;
}

const FAMILY_HEX = {
  light_neutral: '#E8E0D0', dark: '#2A2A2E', grey: '#808080', blue: '#3A62B0', red: '#B8302C', orange: '#D0702F',
  yellow: '#E6C84A', green: '#4C8A4A', purple: '#7A52A8', pink: '#E58FB0', brown: '#6B4A32',
};

export function hexToFamily(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const l = (max + min) / 2;
  const sat = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (l < 0.22) return 'dark';
  if (sat < 0.14) return l > 0.62 ? 'light_neutral' : 'grey';
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  if (l > 0.8 && sat < 0.5) return 'light_neutral'; // cream / ivory / pale wall paints
  if (h < 15 || h >= 345) return l > 0.7 ? 'pink' : 'red';
  if (h < 40) return l < 0.42 ? 'brown' : 'orange';
  if (h < 70) return l < 0.4 ? 'brown' : 'yellow';
  if (h < 165) return 'green';
  if (h < 255) return 'blue';
  if (h < 290) return 'purple';
  return 'pink';
}

/** Dominant colour word of a catalogue item (first declared colour, else from label). */
export function itemColor(item) {
  const c = Array.isArray(item?.colors) && item.colors.length ? String(item.colors[0]) : '';
  return c || String(item?.label || '').split(/\s+/).find((w) => colorFamily(w)) || '';
}
export function itemFamily(item) {
  return colorFamily(itemColor(item)) || colorFamily(item?.label) || null;
}

// ---------------------------------------------------------------- catalogue fetch / cache

const _cache = { at: 0, key: '', value: null };
const DEFAULT_TTL_MS = 10 * 60 * 1000;

function normalizeItems(items) {
  return (Array.isArray(items) ? items : []).map((it) => ({
    id: String(it.id ?? it.nodeName ?? ''),
    label: String(it.label || it.id || ''),
    colors: Array.isArray(it.colors) ? it.colors.map(String) : [],
    gender: it.gender || undefined,
  })).filter((it) => it.id);
}

const CORE_WARDROBE_CATEGORIES = new Set(['tops', 'bottoms', 'onepiece', 'clothingSets']);

/**
 * Fetch the wardrobe catalogue from the VRoid API. Never throws: falls back to the static snapshot.
 * @returns {{source:'api'|'fallback', fetchedAt:number, categories:Record<string,Array>, error?:string}}
 */
export async function fetchWardrobeCatalog({
  apiUrl = process.env.VROID_STUDIO_URL || 'http://127.0.0.1:8787',
  fetchImpl = globalThis.fetch,
  ttlMs = DEFAULT_TTL_MS,
  timeoutMs = 4000,
  force = false,
  now = Date.now(),
} = {}) {
  const base = String(apiUrl).replace(/\/$/, '');
  if (!force && _cache.value && _cache.key === base && now - _cache.at < ttlMs) return _cache.value;
  try {
    const categories = {};
    await Promise.all(WARDROBE_CATEGORIES.map(async (cat) => {
      const res = await fetchImpl(`${base}/api/catalog?category=${cat}&limit=200`, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res?.ok) {
        if (CORE_WARDROBE_CATEGORIES.has(cat)) throw new Error(`HTTP ${res?.status} on ${cat}`);
        categories[cat] = [];
        return;
      }
      const data = await res.json();
      categories[cat] = normalizeItems(data?.items);
    }));
    if (!categories.tops?.length && !categories.clothingSets?.length) throw new Error('empty catalogue');
    const value = { source: 'api', fetchedAt: now, categories };
    _cache.at = now; _cache.key = base; _cache.value = value;
    return value;
  } catch (e) {
    return { source: 'fallback', fetchedAt: now, categories: STATIC_FALLBACK_CATALOG, error: String(e?.message || e) };
  }
}

export function resetWardrobeCache() { _cache.at = 0; _cache.key = ''; _cache.value = null; }

// ---------------------------------------------------------------- brief

/** Compact summary: counts, colour families per category, a few sample labels, and the hard rules. */
export function buildWardrobeBrief(catalog, { maxLabels = 14 } = {}) {
  const cats = catalog?.categories || {};
  const summary = {};
  for (const [cat, items] of Object.entries(cats)) {
    if (!items?.length) continue;
    const fams = {};
    for (const it of items) { const f = itemFamily(it) || 'autre'; fams[f] = (fams[f] || 0) + 1; }
    const sample = [];
    const seen = new Set();
    for (const it of items) {
      const key = it.label.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      if (sample.length < maxLabels) sample.push(it.label);
    }
    summary[cat] = { count: items.length, colorFamilies: fams, examples: sample };
  }
  const hairItems = (cats.hairSets || []).filter((it) => !/oreilles?\s+f[eé]lines?|cat\s*ear/i.test(it.label || ''));
  const maleHairs = hairItems.filter((it) => it.gender === 'male');
  const unisexHairs = hairItems.filter((it) => it.gender === 'unisex');
  const femaleHairs = hairItems.filter((it) => it.gender === 'female');
  const hairLines = [];
  if (maleHairs.length || unisexHairs.length) {
    hairLines.push(
      `- hairSets hommes (${maleHairs.length} male + ${unisexHairs.length} unisex, clé EXACTE recipe.hair.hairSet) : ${[...maleHairs, ...unisexHairs].map((h) => `${h.id} (${h.label})`).join(' | ')}`,
    );
  }
  if (femaleHairs.length) {
    hairLines.push(
      `- hairSets femmes (${femaleHairs.length}, ex.) : ${femaleHairs.slice(0, 8).map((h) => `${h.id} (${h.label})`).join(' | ')}`,
    );
  }
  const lines = [
    `Garde-robe VRoid (${catalog?.source === 'api' ? 'catalogue :8787' : 'repli statique, API indisponible'}) :`,
    ...Object.entries(summary).filter(([c]) => ['tops', 'bottoms', 'onepiece', 'clothingSets'].includes(c)).map(([c, s]) =>
      `- ${c} (${s.count}) couleurs: ${Object.keys(s.colorFamilies).join('/')} ; ex.: ${s.examples.slice(0, 6).join(' | ')}`),
    ...hairLines,
    'Règles :',
    ...WARDROBE_RULES.map((r) => `- ${r}`),
  ];
  return { source: catalog?.source || 'fallback', rules: WARDROBE_RULES, categories: summary, text: lines.join('\n') };
}

// ---------------------------------------------------------------- wish -> catalogue

/** keyword -> catalogue slot + label hints (ordered by preference) + explanation when it is a stand-in. */
const GARMENT_RULES = [
  { re: /\b(cardigan|gilet|veste de laine|knit jacket)\b/i, slot: 'tops', labels: [/sweat/i, /pull/i, /chemise/i], note: 'cardigan/gilet indisponible (pas de superposition)', alwaysNote: true },
  { re: /\b(sur-?chemise|over-?shirt|chemise ouverte)\b/i, slot: 'tops', labels: [/chemise/i], note: 'surchemise impossible (une seule couche)', alwaysNote: true, layer: true },
  { re: /\b(pull(-?over)?|sweater|jumper|tricot|knit)\b/i, slot: 'tops', labels: [/pull/i, /sweat/i], note: 'pull remplacé par le haut le plus proche' },
  { re: /\b(sweat(-?shirt)?|hoodie|capuche)\b/i, slot: 'tops', labels: [/sweat/i] },
  { re: /\b(t-?shirt|tee|polo|maillot)\b/i, slot: 'tops', labels: [/t-?shirt/i] },
  { re: /\b(chemise|shirt|blouse|chemisier)\b/i, slot: 'tops', labels: [/chemise/i, /chemisier/i] },
  { re: /\b(veste|blouson|manteau|coat|jacket|blazer|costume|trench|parka|doudoune)\b/i, slot: 'tops', labels: [/veste/i, /blazer/i, /trench/i], note: 'veste/manteau approché par le haut le plus proche', approxRe: /\b(blouson|manteau|coat|jacket|costume|parka|doudoune)\b/i },
  { re: /\b(robe|dress|combinaison|kimono)\b/i, slot: 'onepiece', labels: [/robe/i, /kimono/i] },
  { re: /\b(jean|denim)\b/i, slot: 'bottoms', labels: [/jean/i] },
  { re: /\b(chino|pantalon|trousers|pants|jogging|cargo)\b/i, slot: 'bottoms', labels: [/chino/i, /pantalon/i, /jogging/i] },
  { re: /\b(jupe|skirt)\b/i, slot: 'bottoms', labels: [/jupe/i] },
  { re: /\b(short|bermuda)\b/i, slot: 'bottoms', labels: [/short/i, /bermuda/i] },
];

const UNSUPPORTED = [
  [/\b(rayures?|rayee?s?|stripe[sd]?|carreaux|plaid|pois|polka|imprimes?|motifs?|logo|fleuries?|floral)\b/i, 'motif/imprimé non reproductible (couleurs unies du catalogue uniquement)'],
  [/\b(barbe|beard|moustache|mustache)\b/i, 'barbe = face.facialHair du visage, pas la tenue'],
];

const SPECIFIC_GARMENT_WORDS = ['blazer', 'trench', 'kimono', 'jogging', 'chino', 'chemisier'];

function splitWish(wish) {
  return String(wish || '').split(/[,;\n+]|\bet\b|\bavec\b|\bsur\b|\bover\b|\band\b|\bwith\b/i).map((s) => s.trim()).filter(Boolean);
}

function pickItem(items, rule, wantedFam, wantedWord, seg = '') {
  const segLow = String(seg || '').toLowerCase();
  const specificWord = SPECIFIC_GARMENT_WORDS.find((w) => segLow.includes(w)) || '';
  let best = null;
  for (const it of items) {
    let score = 0;
    const li = rule.labels.findIndex((re) => re.test(it.label));
    if (li >= 0) score += 10 - li * 2; else if (rule.labels.length) continue;
    const labelLow = it.label.toLowerCase();
    if (specificWord && labelLow.includes(specificWord)) score += 5;
    const fam = itemFamily(it);
    if (wantedFam && fam === wantedFam) score += 6;
    if (wantedWord && labelLow.includes(wantedWord.toLowerCase())) score += 2;
    if (!best || score > best.score) best = { it, score, exactColor: !!wantedFam && fam === wantedFam, labelIdx: li };
  }
  return best;
}

/**
 * Map a wished outfit ("cardigan terracotta, surchemise verte, jean") to the closest catalogue pieces.
 * @returns {{outfit:{tops?:string,bottoms?:string,onepiece?:string}, picks:Array, substitutions:string[], dropped:string[]}}
 */
export function mapWishedOutfit(wish, catalog) {
  const cats = catalog?.categories || {};
  const outfit = {};
  const picks = [];
  const substitutions = [];
  const dropped = [];
  for (const seg of splitWish(wish)) {
    const segNorm = normAccents(seg);
    for (const [re, msg] of UNSUPPORTED) if (re.test(segNorm)) substitutions.push(`"${seg}" : ${msg}`);
    const rule = GARMENT_RULES.find((r) => r.re.test(segNorm));
    if (!rule) continue; // colour-only / unknown fragments (e.g. shoes) are ignored here
    const wantedFam = colorFamily(segNorm);
    const wantedWord = (FAMILY_WORDS.map(([, r]) => segNorm.match(r)).find(Boolean) || [''])[0];
    if (outfit[rule.slot] || (rule.slot === 'onepiece' && outfit.tops) || (rule.slot === 'tops' && outfit.onepiece)) {
      dropped.push(seg);
      substitutions.push(`"${seg}" ignoré : une seule couche possible (${rule.slot === 'bottoms' ? 'un seul bas' : 'un seul haut/robe'}), pas de superposition`);
      continue;
    }
    const best = pickItem(cats[rule.slot] || [], rule, wantedFam, wantedWord, seg);
    if (!best) { substitutions.push(`"${seg}" : aucun équivalent ${rule.slot} dans le catalogue`); continue; }
    outfit[rule.slot] = best.it.id;
    picks.push({ slot: rule.slot, id: best.it.id, label: best.it.label, color: itemColor(best.it), family: itemFamily(best.it) });
    const needsGarmentNote = Boolean(
      rule.note && (
        rule.alwaysNote ||
        (rule.approxRe && rule.approxRe.test(seg)) ||
        (!rule.approxRe && best.labelIdx > 0)
      )
    );
    if (needsGarmentNote) substitutions.push(`"${seg}" -> ${best.it.label} (${rule.note})`);
    if (wantedFam && !best.exactColor) {
      substitutions.push(`"${seg}" -> ${best.it.label} (couleur ${wantedWord || wantedFam} indisponible, non recolorable)`);
    } else if (!wantedFam && /\b(couleur|color)\b/i.test(seg)) {
      substitutions.push(`"${seg}" -> ${best.it.label}`);
    }
  }
  if (outfit.onepiece) { delete outfit.tops; delete outfit.bottoms; }
  return { outfit, picks, substitutions, dropped };
}

/**
 * Normalize outfit substitutions declared on a cast entry or character catalog entry.
 * Accepts `substitutions`, `outfitSubstitutions`, or `wardrobeNotes` (string or string[]).
 * @returns {string[]}
 */
export function extractCastSubstitutions(...sources) {
  const out = [];
  const seen = new Set();
  const push = (val) => {
    if (typeof val === 'string') {
      const s = val.trim().slice(0, 240);
      if (s && !seen.has(s)) { seen.add(s); out.push(s); }
    } else if (Array.isArray(val)) {
      for (const item of val) push(item);
    }
  };
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    push(src.substitutions);
    push(src.outfitSubstitutions);
    push(src.wardrobeNotes);
  }
  return out.slice(0, 12);
}

/**
 * Lightweight non-blocking scan of DIRECTOR.md text for classic unfeasible VRoid outfit wishes.
 * @returns {string[]}
 */
export function checkDirectorWardrobeWishes(directorText) {
  const text = normAccents(directorText);
  if (!text.trim()) return [];
  const warnings = [];
  if (/\b(cardigan|gilet|sur-?chemise|over-?shirt|chemise ouverte|superposee?s?)\b/i.test(text)) {
    warnings.push('DIRECTOR.md mentionne une superposition (cardigan/gilet/surchemise) : VRoid n’accepte qu’une seule couche par emplacement. Consulte studio3d_wardrobe_brief pour choisir un haut du catalogue.');
  }
  if (/\b(rayures?|rayee?s?|carreaux|plaid|imprimes?|logo|motifs?)\b/i.test(text)) {
    warnings.push('DIRECTOR.md mentionne un motif/imprimé/logo sur les tenues : les vêtements VRoid sont en couleurs fixes du catalogue sans motif personnalisé. Consulte studio3d_wardrobe_brief.');
  }
  return warnings;
}

// ---------------------------------------------------------------- recipe normalization

const HAIR_SET_ALIASES = ['hairSetId', 'setId', 'set', 'presetId', 'preset', 'id'];
const FACE_SET_ALIASES = ['faceSetId', 'setId', 'set'];
const OUTFIT_KEY_ALIASES = [
  ['top', 'tops'],
  ['bottom', 'bottoms'],
  ['shoe', 'shoes'],
  ['clothingSetId', 'clothingSet'],
  ['set', 'clothingSet'],
  ['dress', 'onepiece'],
  ['onePiece', 'onepiece'],
];

/**
 * Normalize common LLM alias mistakes in a VRoid :8787 CharacterRecipe / patch so :8787 never
 * silently ignores them and falls back to default hairstyle (hairset-n00-002 / hairset-n00-001).
 * @returns {{ recipe: object, normalized: string[] }}
 */
export function normalizeVroidRecipe(rawRecipe) {
  const recipe = rawRecipe && typeof rawRecipe === 'object' ? JSON.parse(JSON.stringify(rawRecipe)) : {};
  const normalized = [];

  if (typeof recipe.hair === 'string' && recipe.hair.trim()) {
    recipe.hair = { hairSet: recipe.hair.trim() };
    normalized.push('hair (string) -> hair.hairSet');
  }
  for (const rootKey of ['hairSet', 'hairSetId']) {
    if (typeof recipe[rootKey] === 'string' && recipe[rootKey].trim()) {
      recipe.hair = recipe.hair && typeof recipe.hair === 'object' ? recipe.hair : {};
      if (!recipe.hair.hairSet) recipe.hair.hairSet = recipe[rootKey].trim();
      delete recipe[rootKey];
      normalized.push(`${rootKey} -> hair.hairSet`);
    }
  }
  if (recipe.hair && typeof recipe.hair === 'object') {
    for (const alias of HAIR_SET_ALIASES) {
      if (recipe.hair[alias] !== undefined) {
        if (!recipe.hair.hairSet && typeof recipe.hair[alias] === 'string' && recipe.hair[alias].trim()) {
          recipe.hair.hairSet = recipe.hair[alias].trim();
          normalized.push(`hair.${alias} -> hair.hairSet`);
        }
        delete recipe.hair[alias];
      }
    }
  }
  if (recipe.face && typeof recipe.face === 'object') {
    for (const alias of FACE_SET_ALIASES) {
      if (recipe.face[alias] !== undefined) {
        if (!recipe.face.faceSet && typeof recipe.face[alias] === 'string' && recipe.face[alias].trim()) {
          recipe.face.faceSet = recipe.face[alias].trim();
          normalized.push(`face.${alias} -> face.faceSet`);
        }
        delete recipe.face[alias];
      }
    }
  }
  if (recipe.outfit && typeof recipe.outfit === 'object') {
    for (const [alias, canonical] of OUTFIT_KEY_ALIASES) {
      if (recipe.outfit[alias] !== undefined) {
        if (recipe.outfit[canonical] === undefined) {
          recipe.outfit[canonical] = recipe.outfit[alias];
          normalized.push(`outfit.${alias} -> outfit.${canonical}`);
        }
        delete recipe.outfit[alias];
      }
    }
  }
  return { recipe, normalized };
}

function normalizeGenderKey(g) {
  const s = String(g || '').trim().toLowerCase();
  if (s === 'm' || s === 'male' || s === 'homme' || s === 'masc') return 'male';
  if (s === 'f' || s === 'fem' || s === 'female' || s === 'femme') return 'female';
  return null;
}

export function suggestDistinctHairSets(usedHairSets = [], gender = 'male', catalog = null) {
  const used = new Set((usedHairSets || []).filter(Boolean));
  const items = (catalog?.categories?.hairSets?.length ? catalog.categories.hairSets : STATIC_FALLBACK_CATALOG.hairSets) || [];
  const g = normalizeGenderKey(gender);
  const pool = items.filter((it) => {
    if (!it?.id || used.has(it.id)) return false;
    if (/oreilles?\s+f[eé]lines?|cat\s*ear/i.test(it.label || '')) return false;
    if (g === 'male') return it.gender === 'male' || it.gender === 'unisex';
    if (g === 'female') return it.gender === 'female' || it.gender === 'unisex';
    return true;
  });
  // Prefer gender-specific cuts before unisex defaults (and avoid suggesting default hairset-n00-002 first).
  pool.sort((a, b) => {
    const score = (it) => (it.gender === g ? 2 : 1) - (it.id === 'hairset-n00-002' || it.id === 'hairset-n00-001' ? 2 : 0);
    return score(b) - score(a);
  });
  return pool.slice(0, 5).map((it) => `${it.id} (${it.label})`);
}

// ---------------------------------------------------------------- distinction check

function readJson(p, fb) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fb; } }

const CONTRAST_FAMILIES = ['blue', 'red', 'green', 'dark', 'yellow', 'purple', 'pink', 'brown', 'orange', 'light_neutral'];

/**
 * Pure check. cast: [{id, topFamily, topLabel, hairSet?, gender?, rooms?: string[]}], walls: {room: hex}.
 * @returns {string[]} actionable warnings (French, for the casting agent)
 */
export function checkDistinction(cast, walls = {}, { allowSharedUniform = false, catalog = null } = {}) {
  const warnings = [];
  const byFam = new Map();
  const usedFams = new Set();
  for (const c of cast) {
    if (!c.topFamily) continue;
    usedFams.add(c.topFamily);
    if (!byFam.has(c.topFamily)) byFam.set(c.topFamily, []);
    byFam.get(c.topFamily).push(c);
  }
  const wallFams = new Map();
  for (const [room, hex] of Object.entries(walls)) {
    const f = hexToFamily(hex);
    if (f) { wallFams.set(room, f); usedFams.add(f); }
  }
  const suggestions = CONTRAST_FAMILIES.filter((f) => !usedFams.has(f)).slice(0, 4);
  const suggestText = suggestions.length ? ` (ex. ${suggestions.join('/')})` : '';

  if (!allowSharedUniform) {
    for (const [fam, list] of byFam) {
      if (list.length > 1) {
        warnings.push(`Hauts trop proches (${fam}) : ${list.map((c) => `${c.id} (${c.topLabel || fam})`).join(', ')}. Casting : change le haut de ${list.slice(1).map((c) => c.id).join(', ')} via studio3d_create_character_variant (patch.outfit.tops) vers une autre famille de couleur du catalogue${suggestText} (studio3d_wardrobe_brief).`);
      }
    }
  }
  for (const c of cast) {
    if (!c.topFamily) continue;
    const rooms = (c.rooms?.length ? c.rooms : Object.keys(walls)).filter((r) => wallFams.get(r) === c.topFamily);
    if (rooms.length) {
      warnings.push(`${c.id} : haut ${c.topLabel || c.topFamily} de la même famille que les murs (${rooms.join(', ')}, ${walls[rooms[0]]}) : il se fondra dans le décor. Casting : choisis un haut d'une famille contrastée${suggestText}, ou demande à l'Art Dept de changer wallColor.`);
    }
  }

  // Duplicate hairstyle check (especially catches male cast members falling back to hairset-n00-002 or reusing hairset-n00-014)
  const byHair = new Map();
  const usedHairs = cast.map((c) => c.hairSet).filter(Boolean);
  for (const c of cast) {
    if (!c.hairSet) continue;
    const g = normalizeGenderKey(c.gender) || 'any';
    const key = `${g}::${c.hairSet}`;
    if (!byHair.has(key)) byHair.set(key, { gender: g, hairSet: c.hairSet, list: [] });
    byHair.get(key).list.push(c);
  }
  for (const { gender, hairSet, list } of byHair.values()) {
    if (list.length > 1) {
      const hairSuggestions = suggestDistinctHairSets(usedHairs, gender, catalog);
      const sug = hairSuggestions.length ? ` (ex. ${hairSuggestions.slice(0, 4).join(', ')})` : '';
      warnings.push(`Coiffure identique (${hairSet}) partagée par ${list.map((c) => c.id).join(', ')}. Casting : change la coiffure de ${list.slice(1).map((c) => c.id).join(', ')} via studio3d_create_character_variant avec patch: { hair: { hairSet: "<id>" } } (clé EXACTE hairSet)${sug}.`);
    }
  }
  return warnings;
}

/** Resolve the top colour family of a character catalogue entry through its recipe/resolvedState ids. */
export function resolveTop(entry, catalog) {
  const o = entry?.recipe?.outfit || {};
  const active = entry?.resolvedState?.outfit?.activeSlots || {};
  const cats = catalog?.categories || {};
  const find = (cat, id) => {
    if (!id) return null;
    const s = String(id);
    const low = s.toLowerCase();
    return (cats[cat] || []).find((it) => it.id === s || it.label?.toLowerCase() === low) || null;
  };
  const hit =
    find('onepiece', o.onepiece) ||
    find('onepiece', active.onepiece) ||
    find('tops', o.tops) ||
    find('tops', active.tops) ||
    find('clothingSets', o.clothingSet) ||
    find('clothingSets', entry?.resolvedState?.outfit?.clothingSet);
  if (hit) return { family: itemFamily(hit), label: hit.label };
  const raw = active.onepiece || o.onepiece || active.tops || o.tops || o.clothingSet || entry?.resolvedState?.outfit?.clothingSet || '';
  if (raw) {
    const cleaned = String(raw).replace(/[_-]+/g, ' ');
    const fam = colorFamily(cleaned);
    if (fam) return { family: fam, label: String(raw) };
  }
  return { family: null, label: null };
}

/** Episode-level check: reads cast, characters catalogue, rooms and cuts from disk. Never throws. */
export function checkEpisodeWardrobe(epDir, { charsDir, catalog } = {}) {
  try {
    const epMeta = readJson(path.join(epDir, 'episode_meta.json'), null);
    const ep = readJson(path.join(epDir, 'episode_3d.json'), null);
    const castList = ep?.cast || epMeta?.cast || [];
    const chars = charsDir ? readJson(path.join(charsDir, 'catalog.json'), { characters: [] }).characters || [] : [];
    const scenes = readJson(path.join(epDir, 'scenes_compiled.json'), {});
    const walls = {};
    for (const [room, r] of Object.entries(scenes || {})) if (r?.shell?.wallColor) walls[room] = r.shell.wallColor;
    const resolvedCatalog = catalog || { source: 'fallback', categories: STATIC_FALLBACK_CATALOG };
    const cast = castList.map((c) => {
      const entry = chars.find((x) => x.file === c.vrmFile);
      const top = resolveTop(entry, resolvedCatalog);
      const rooms = new Set();
      for (const cut of ep?.cuts || []) if (cut.room && (cut.actors || []).some((a) => a.id === c.id)) rooms.add(cut.room);
      const substitutions = extractCastSubstitutions(c, entry);
      const hairSet = entry?.resolvedState?.hair?.hairSet || entry?.recipe?.hair?.hairSet || null;
      const gender = entry?.recipe?.gender || entry?.resolvedState?.gender || entry?.gender || null;
      return {
        id: c.id,
        topFamily: top.family,
        topLabel: top.label,
        ...(hairSet ? { hairSet } : {}),
        ...(gender ? { gender } : {}),
        rooms: [...rooms],
        ...(substitutions.length ? { substitutions } : {}),
      };
    });
    const allowSharedUniform = ep?.allowSharedUniform === true || epMeta?.allowSharedUniform === true;
    return { cast, walls, warnings: checkDistinction(cast, walls, { allowSharedUniform, catalog: resolvedCatalog }) };
  } catch (e) {
    return { cast: [], walls: {}, warnings: [], error: String(e?.message || e) };
  }
}
