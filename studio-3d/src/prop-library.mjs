// Node-only prop_recipe library manager (lists built-in presets + data/props-3d custom recipes)
import fs from 'node:fs';
import path from 'node:path';
import { resolveInside } from '../paths.mjs';
import { PROP_PRESETS, listBuiltinPropPresets, applyRecipeOverrides, resolvePropPreset } from './prop-presets.js';
import { validatePropRecipe } from './prop-recipe.js';

export const PROP_NAME_RE = /^[a-z0-9][a-z0-9_-]{1,47}$/;

function readCustomPropFiles(propsDir) {
  if (!propsDir || !fs.existsSync(propsDir)) return [];
  const files = fs.readdirSync(propsDir).filter((f) => f.endsWith('.json')).sort();
  const out = [];
  for (const file of files) {
    const name = file.replace(/\.json$/i, '');
    if (!PROP_NAME_RE.test(name)) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(propsDir, file), 'utf8'));
      out.push({ name, file, data: raw });
    } catch {
      /* ignore corrupt custom prop file */
    }
  }
  return out;
}

export function listPropsLibrary(propsDir, { query = '', source = 'all' } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const srcFilter = String(source || 'all').trim().toLowerCase();

  const items = [];
  if (srcFilter === 'all' || srcFilter === 'builtin') {
    items.push(...listBuiltinPropPresets());
  }
  if (srcFilter === 'all' || srcFilter === 'custom') {
    for (const entry of readCustomPropFiles(propsDir)) {
      const d = entry.data || {};
      const parts = Array.isArray(d.parts) ? d.parts : [];
      items.push({
        name: entry.name,
        category: d.category || 'custom',
        description: d.description || 'Custom saved prop_recipe',
        partCount: parts.length,
        defaultColor: parts[0]?.color || '#cbd5e1',
        defaultAccentColor: null,
        source: 'custom',
      });
    }
  }

  const filtered = q
    ? items.filter((it) =>
      it.name.toLowerCase().includes(q) ||
      String(it.category || '').toLowerCase().includes(q) ||
      String(it.description || '').toLowerCase().includes(q)
    )
    : items;

  return {
    ok: true,
    count: filtered.length,
    builtinCount: filtered.filter((i) => i.source === 'builtin').length,
    customCount: filtered.filter((i) => i.source === 'custom').length,
    props: filtered,
  };
}

/**
 * Resolve a recipe object, built-in preset, or custom saved prop in propsDir into a validated { name, ground, centerXZ, parts }.
 */
export function loadPropRecipe(specOrName, propsDir) {
  if (typeof specOrName === 'string') {
    const key = specOrName.trim();
    if (Object.hasOwn(PROP_PRESETS, key)) {
      const resolved = resolvePropPreset(key);
      validatePropRecipe(resolved);
      return resolved;
    }
    const target = propsDir && PROP_NAME_RE.test(key) ? resolveInside(propsDir, `${key}.json`) : null;
    if (target && fs.existsSync(target)) {
      const raw = JSON.parse(fs.readFileSync(target, 'utf8'));
      const applied = applyRecipeOverrides(raw, { name: key });
      validatePropRecipe(applied);
      return applied;
    }
    throw new Error(`Unknown prop preset "${key}"`);
  }

  if (!specOrName || typeof specOrName !== 'object' || Array.isArray(specOrName)) {
    throw new Error('Prop recipe must be an object or preset name');
  }

  if (Array.isArray(specOrName.parts)) {
    const cleaned = applyRecipeOverrides(specOrName, { name: specOrName.name || 'custom_prop' });
    validatePropRecipe(cleaned);
    return cleaned;
  }

  if (typeof specOrName.preset === 'string') {
    const key = specOrName.preset.trim();
    if (Object.hasOwn(PROP_PRESETS, key)) {
      const resolved = resolvePropPreset(specOrName);
      validatePropRecipe(resolved);
      return resolved;
    }
    const target = propsDir && PROP_NAME_RE.test(key) ? resolveInside(propsDir, `${key}.json`) : null;
    if (target && fs.existsSync(target)) {
      const raw = JSON.parse(fs.readFileSync(target, 'utf8'));
      const applied = applyRecipeOverrides(raw, {
        name: specOrName.name || key,
        color: specOrName.color,
        accentColor: specOrName.accentColor,
        scale: specOrName.scale,
        ground: specOrName.ground,
        centerXZ: specOrName.centerXZ,
      });
      validatePropRecipe(applied);
      return applied;
    }
    throw new Error(`Unknown prop preset "${key}"`);
  }

  throw new Error('Prop recipe must have either a non-empty parts array or a valid preset name');
}

export function savePropRecipe(name, recipe, propsDir, { description = '', category = 'custom' } = {}) {
  const cleanName = String(name || '').trim().toLowerCase();
  if (!PROP_NAME_RE.test(cleanName)) {
    throw new Error(`Invalid prop name "${name}" (use 2-48 chars: a-z, 0-9, -, _)`);
  }
  if (!propsDir) throw new Error('propsDir is required');
  const target = resolveInside(propsDir, `${cleanName}.json`);
  if (!target) throw new Error(`Invalid prop path for "${cleanName}"`);

  const resolved = loadPropRecipe({ ...(recipe || {}), name: cleanName }, propsDir);
  const validated = validatePropRecipe(resolved);
  const payload = {
    name: cleanName,
    category: String(category || 'custom').trim() || 'custom',
    description: String(description || recipe?.description || '').trim(),
    ground: resolved.ground !== false,
    centerXZ: resolved.centerXZ !== false,
    parts: resolved.parts,
    savedAt: new Date().toISOString(),
  };

  fs.mkdirSync(propsDir, { recursive: true });
  fs.writeFileSync(target, JSON.stringify(payload, null, 2));
  return {
    ok: true,
    name: cleanName,
    path: target,
    partCount: validated.partCount,
    source: 'custom',
  };
}

/**
 * Expand any custom-saved prop presets in cut.pieces into inline piece.recipe objects
 * so browser/Modal bundles never require filesystem access at runtime.
 */
export function inlineCustomPropsInCut(cut, propsDir) {
  if (!cut || typeof cut !== 'object' || !Array.isArray(cut.pieces) || !cut.pieces.length) return cut;
  let changed = false;
  const nextPieces = cut.pieces.map((pc) => {
    if (!pc || typeof pc !== 'object') return pc;
    const isRecipeLike = pc.kind === 'recipe' || pc.asset === 'prop_recipe' || pc.preset || pc.recipe?.preset || pc.params?.preset;
    if (!isRecipeLike) return pc;
    const spec = pc.recipe || pc.params || (pc.preset ? pc : null);
    if (!spec) return pc;
    const presetName = typeof spec === 'string' ? spec.trim() : (typeof spec.preset === 'string' ? spec.preset.trim() : null);
    if (!presetName || Object.hasOwn(PROP_PRESETS, presetName)) return pc;
    const resolved = loadPropRecipe(spec, propsDir);
    changed = true;
    return { ...pc, kind: 'recipe', recipe: resolved };
  });
  return changed ? { ...cut, pieces: nextPieces } : cut;
}
