// Curated per-location room colour palettes, shell resolution & textile/accent tinting
// Pure browser & Node safe (no Node builtins, no direct THREE import required).

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export const PALETTE_COLOR_KEYS = Object.freeze([
  'wallColor',
  'accentColor',
  'floorColor',
  'trimColor',
  'ceilingColor',
  'fabricColor',
]);

export const ROOM_PALETTES = Object.freeze({
  mediterranean_terracotta: Object.freeze({
    name: 'mediterranean_terracotta',
    mood: 'warm',
    description: 'Warm Mediterranean terracotta walls, clay accent, honey oak floor, olive-sage fabrics.',
    wallColor: '#E6C5AE',
    accentColor: '#C67D5B',
    accentWall: 'north',
    floorColor: '#B98A5C',
    trimColor: '#6B442B',
    ceilingColor: '#F5EAE0',
    fabricColor: '#6F805E',
  }),
  nordic_slate: Object.freeze({
    name: 'nordic_slate',
    mood: 'cool',
    description: 'Cool Nordic slate-blue walls, deep fjord accent, pale birch floor, warm rust-ochre textiles.',
    wallColor: '#C9D6E2',
    accentColor: '#7F9AB3',
    accentWall: 'north',
    floorColor: '#D8C8B2',
    trimColor: '#4A5868',
    ceilingColor: '#EDF2F7',
    fabricColor: '#C47D4E',
  }),
  sage_walnut: Object.freeze({
    name: 'sage_walnut',
    mood: 'cozy',
    description: 'Cozy sage-green walls, eucalyptus accent, rich walnut floor, warm mustard-linen fabrics.',
    wallColor: '#CCD8CB',
    accentColor: '#8FA890',
    accentWall: 'north',
    floorColor: '#8C674A',
    trimColor: '#523C2B',
    ceilingColor: '#EEF3EC',
    fabricColor: '#C9A05B',
  }),
  petrol_ochre: Object.freeze({
    name: 'petrol_ochre',
    mood: 'editorial',
    description: 'Soft mist-teal walls, deep petrol accent wall, smoked-oak floor, golden ochre fabrics.',
    wallColor: '#C3D7DC',
    accentColor: '#2E5E6E',
    accentWall: 'north',
    floorColor: '#9E7856',
    trimColor: '#24434E',
    ceilingColor: '#E8F0F2',
    fabricColor: '#D49A3A',
  }),
  burgundy_charcoal: Object.freeze({
    name: 'burgundy_charcoal',
    mood: 'dramatic',
    description: 'Moody dove-grey walls, deep burgundy accent wall, dark slate-wood floor, velvet burgundy fabrics.',
    wallColor: '#CFC9CE',
    accentColor: '#7A3244',
    accentWall: 'north',
    floorColor: '#6B5E5B',
    trimColor: '#3B3439',
    ceilingColor: '#EAE5E8',
    fabricColor: '#8C3B4E',
  }),
  lavender_cream: Object.freeze({
    name: 'lavender_cream',
    mood: 'soft',
    description: 'Soft lavender-grey walls, dusty indigo-plum accent, pale ash-oak floor, dusty rose textiles.',
    wallColor: '#D8D4E6',
    accentColor: '#9D92BD',
    accentWall: 'north',
    floorColor: '#CBBBA6',
    trimColor: '#5C526E',
    ceilingColor: '#F2F0F8',
    fabricColor: '#B87A8E',
  }),
  urban_concrete_mustard: Object.freeze({
    name: 'urban_concrete_mustard',
    mood: 'urban',
    description: 'Urban cool concrete walls, charcoal industrial accent, ash floor, bold mustard fabrics.',
    wallColor: '#C8CCD0',
    accentColor: '#6F7782',
    accentWall: 'north',
    floorColor: '#9A9EA3',
    trimColor: '#42474F',
    ceilingColor: '#E5E8EB',
    fabricColor: '#D49B2A',
  }),
  coastal_indigo: Object.freeze({
    name: 'coastal_indigo',
    mood: 'coastal',
    description: 'Crisp sea-salt walls, coastal indigo accent, driftwood floor, coral-terracotta fabrics.',
    wallColor: '#DCE7EE',
    accentColor: '#4D7499',
    accentWall: 'north',
    floorColor: '#BEA98E',
    trimColor: '#37516B',
    ceilingColor: '#F0F6FA',
    fabricColor: '#CF7258',
  }),
  bistro_forest: Object.freeze({
    name: 'bistro_forest',
    mood: 'botanical',
    description: 'Warm cream-pistachio walls, Parisian forest-green accent, aged parquet floor, cognac leather fabrics.',
    wallColor: '#E4DFCE',
    accentColor: '#3D6652',
    accentWall: 'north',
    floorColor: '#9C734B',
    trimColor: '#5A3B28',
    ceilingColor: '#F4F0E4',
    fabricColor: '#B35B3A',
  }),
  sunrise_apricot: Object.freeze({
    name: 'sunrise_apricot',
    mood: 'lively',
    description: 'Warm apricot-peach walls, coral-clay accent, honey maple floor, contrasting teal-blue fabrics.',
    wallColor: '#F0D3BE',
    accentColor: '#D98A6C',
    accentWall: 'north',
    floorColor: '#C9A276',
    trimColor: '#784E36',
    ceilingColor: '#FBF0E6',
    fabricColor: '#48828E',
  }),
});

export const ROOM_PALETTE_NAMES = Object.freeze(Object.keys(ROOM_PALETTES));

export function isValidHexColor(val) {
  return typeof val === 'string' && HEX_COLOR_RE.test(val.trim());
}

export function listRoomPalettes() {
  return ROOM_PALETTE_NAMES.map((name) => {
    const p = ROOM_PALETTES[name];
    return {
      name: p.name,
      mood: p.mood,
      wallColor: p.wallColor,
      accentColor: p.accentColor,
      floorColor: p.floorColor,
      fabricColor: p.fabricColor,
      trimColor: p.trimColor,
      description: p.description,
    };
  });
}

/**
 * Resolve a named preset or custom palette object into a normalized colour map.
 * Returns null if paletteSpec is absent/empty.
 */
export function resolveRoomPalette(paletteSpec) {
  if (!paletteSpec) return null;
  if (typeof paletteSpec === 'string') {
    const key = paletteSpec.trim().toLowerCase();
    const preset = ROOM_PALETTES[key];
    return preset ? { ...preset } : null;
  }
  if (typeof paletteSpec === 'object' && !Array.isArray(paletteSpec)) {
    const baseKey = typeof (paletteSpec.preset || paletteSpec.base) === 'string'
      ? String(paletteSpec.preset || paletteSpec.base).trim().toLowerCase()
      : null;
    const base = baseKey && ROOM_PALETTES[baseKey] ? { ...ROOM_PALETTES[baseKey] } : {};
    const out = { ...base };
    if (baseKey && ROOM_PALETTES[baseKey]) out.name = baseKey;
    for (const k of PALETTE_COLOR_KEYS) {
      if (isValidHexColor(paletteSpec[k])) out[k] = paletteSpec[k].trim();
    }
    if (typeof paletteSpec.accentWall === 'string' && ['north', 'south', 'east', 'west'].includes(paletteSpec.accentWall)) {
      out.accentWall = paletteSpec.accentWall;
    }
    return Object.keys(out).length ? out : null;
  }
  return null;
}

/**
 * Merge a room's palette (recipe.palette or recipe.shell.palette) with its shell.
 * Explicit shell.<color> properties take precedence over palette defaults so existing
 * recipes with explicit wallColor/floorColor remain 100% backward compatible.
 * Pass `{ paletteOverridesShell: true }` when applying a palette override on top of a
 * built-in preset that already carries hardcoded wallColor/floorColor values.
 */
export function resolveRoomShell(recipeOrShell, { palette = null, paletteOverridesShell = false } = {}) {
  const isRecipe = Boolean(recipeOrShell && typeof recipeOrShell === 'object' && ('shell' in recipeOrShell || 'items' in recipeOrShell));
  const rawShell = isRecipe ? (recipeOrShell.shell || {}) : (recipeOrShell || {});
  const paletteSpec = palette ?? (isRecipe ? recipeOrShell.palette : null) ?? rawShell.palette ?? null;
  const resolvedPalette = resolveRoomPalette(paletteSpec);
  if (!resolvedPalette) return { ...rawShell };

  const merged = { ...rawShell };
  const applyField = (k) => {
    if (resolvedPalette[k] === undefined) return;
    if (paletteOverridesShell || merged[k] === undefined || merged[k] === null || merged[k] === '') {
      merged[k] = resolvedPalette[k];
    }
  };
  for (const k of PALETTE_COLOR_KEYS) applyField(k);
  applyField('accentWall');
  if (resolvedPalette.name && !merged.paletteName) {
    merged.paletteName = resolvedPalette.name;
  }
  return merged;
}

const VALID_PALETTE_OBJ_KEYS = new Set([
  'preset',
  'base',
  'accentWall',
  ...PALETTE_COLOR_KEYS,
]);

/**
 * Validate a palette spec (string preset name or explicit colour object).
 * Returns an array of human-readable issue strings.
 */
export function validateRoomPalette(paletteSpec, label = 'palette') {
  const issues = [];
  if (paletteSpec === undefined || paletteSpec === null) return issues;
  if (typeof paletteSpec === 'string') {
    const key = paletteSpec.trim().toLowerCase();
    if (!ROOM_PALETTES[key]) {
      issues.push(`${label}: unknown palette "${paletteSpec}" (valid: ${ROOM_PALETTE_NAMES.join(', ')})`);
    }
    return issues;
  }
  if (typeof paletteSpec !== 'object' || Array.isArray(paletteSpec)) {
    issues.push(`${label}: must be a palette preset name or an object { wallColor, floorColor, accentColor, fabricColor, trimColor }`);
    return issues;
  }
  const baseKey = paletteSpec.preset ?? paletteSpec.base;
  if (baseKey !== undefined) {
    const norm = String(baseKey).trim().toLowerCase();
    if (!ROOM_PALETTES[norm]) {
      issues.push(`${label}.preset: unknown palette "${baseKey}" (valid: ${ROOM_PALETTE_NAMES.join(', ')})`);
    }
  }
  for (const [k, v] of Object.entries(paletteSpec)) {
    if (!VALID_PALETTE_OBJ_KEYS.has(k)) {
      issues.push(`${label}.${k}: unexpected property (allowed: ${[...VALID_PALETTE_OBJ_KEYS].join(', ')})`);
      continue;
    }
    if (PALETTE_COLOR_KEYS.includes(k) && v !== undefined && !isValidHexColor(v)) {
      issues.push(`${label}.${k}: expected #rrggbb hex color (got ${JSON.stringify(v)})`);
    }
    if (k === 'accentWall' && v !== undefined && !['north', 'south', 'east', 'west'].includes(v)) {
      issues.push(`${label}.accentWall: must be north | south | east | west`);
    }
  }
  return issues;
}

const TEXTILE_TOKEN_RE = /(?:^|[-_\s])(sofa|couch|armchair|lounge|rug|carpet|mat|bed|duvet|blanket|pillow|cushion|curtain|drape|ottoman|pouf|stool|chair|bench)(?:$|[-_\s])/i;
const RUG_TOKEN_RE = /(?:^|[-_\s])(rug|carpet|mat)(?:$|[-_\s])/i;
const HARDWARE_NAME_RE = /(leg|frame|wood|metal|steel|iron|chrome|foot|feet|base|knob|handle|rail|bolt|screw|caster|wheel|glass|lamp|bulb|screen)/i;

export function isTextileRoomItem(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.keepOriginalColor === true) return false;
  if (item.tintColor) return true;
  if (item.role === 'bed' || item.role === 'seat') return true;
  const text = `${item.id || ''} ${item.asset || ''}`;
  return TEXTILE_TOKEN_RE.test(text);
}

function parseHexToRgb01(hex) {
  const n = parseInt(String(hex).trim().slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/**
 * Blend a Three.js Color toward a target #rrggbb hex colour in-place (preserving shading variation).
 */
function blendThreeColor(colorObj, targetHex, weight) {
  if (!colorObj || typeof colorObj.r !== 'number') return false;
  const [tr, tg, tb] = parseHexToRgb01(targetHex);
  const w = Math.max(0, Math.min(1, weight));
  // Use THREE.Color.setRGB / lerp if available for proper sRGB->linear handling
  if (typeof colorObj.clone === 'function' && typeof colorObj.lerp === 'function' && typeof colorObj.set === 'function') {
    const tgt = colorObj.clone().set(targetHex);
    colorObj.lerp(tgt, w);
    return true;
  }
  colorObj.r = colorObj.r * (1 - w) + tr * w;
  colorObj.g = colorObj.g * (1 - w) + tg * w;
  colorObj.b = colorObj.b * (1 - w) + tb * w;
  return true;
}

/**
 * Apply room palette fabric/accent tint to soft-furniture & textile meshes of a built room item.
 * Skips glass, emissive fixtures, metallic/dark structural hardware, and items without a palette.
 * Returns the number of materials tinted.
 */
export function applyPaletteTintToObject(root, itemMeta, resolvedShell) {
  if (!root || !itemMeta || itemMeta.keepOriginalColor === true) return 0;
  const explicitTint = isValidHexColor(itemMeta.tintColor) ? itemMeta.tintColor.trim() : null;
  const fabricHex = isValidHexColor(resolvedShell?.fabricColor) ? resolvedShell.fabricColor.trim() : null;
  const accentHex = isValidHexColor(resolvedShell?.accentColor) ? resolvedShell.accentColor.trim() : null;

  const isRug = RUG_TOKEN_RE.test(`${itemMeta.id || ''} ${itemMeta.asset || ''}`);
  const targetHex = explicitTint || (isTextileRoomItem(itemMeta) ? (fabricHex || (isRug ? accentHex : null)) : null);
  if (!targetHex) return 0;

  const blendWeight = explicitTint ? 0.68 : (isRug ? 0.60 : 0.52);
  let tinted = 0;

  const visit = (obj) => {
    if (!obj) return;
    if (obj.isMesh && obj.material) {
      const name = String(obj.name || '');
      const skipByName = !explicitTint && HARDWARE_NAME_RE.test(name);
      if (!skipByName) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!m || !m.color) continue;
          if (m.transparent && (m.opacity ?? 1) < 0.95) continue;
          if ((m.emissiveIntensity ?? 0) > 0.1) continue;
          if (!explicitTint && (m.metalness ?? 0) > 0.35) continue;
          // Preserve very dark structural parts (iron legs, black frames) unless explicitly overridden
          const lum = 0.2126 * m.color.r + 0.7152 * m.color.g + 0.0722 * m.color.b;
          if (!explicitTint && lum < 0.06) continue;
          if (blendThreeColor(m.color, targetHex, blendWeight)) {
            tinted++;
          }
        }
      }
    }
    if (Array.isArray(obj.children)) {
      for (const ch of obj.children) visit(ch);
    }
  };
  visit(root);
  return tinted;
}
