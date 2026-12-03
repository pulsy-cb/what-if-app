// Semantic pre-check for agent-written room recipes, run BEFORE spawning the
// compiler. The JSON schema catches unknown keys; this catches what a schema cannot:
// duplicate ids, references to items placed later (or never), several placement
// modes at once, degrees passed as radians, free placements outside the room.
// Each issue names the item and says how to fix it.

import { validateRoomPalette } from './room-palettes.js';

const PLACEMENT_KEYS = ['againstWall', 'nextTo', 'inFrontOf', 'onSurfaceOf'];
const GUESSED_POSITION_KEYS = ['pos', 'center', 'position', 'at', 'location', 'coords'];

export function checkRoomRecipe(recipe) {
  const issues = [];
  if (!recipe || typeof recipe !== 'object' || Array.isArray(recipe)) {
    return ['recipe must be an object { name, size, shell, items }'];
  }
  const size = recipe.size;
  if (!Array.isArray(size) || size.length !== 2 || !size.every((v) => Number.isFinite(v) && v >= 1.5 && v <= 60)) {
    issues.push('size must be [width, depth] in metres, each between 1.5 and 60');
  }
  if (recipe.palette !== undefined) {
    issues.push(...validateRoomPalette(recipe.palette, 'palette'));
  }
  if (recipe.shell?.palette !== undefined) {
    issues.push(...validateRoomPalette(recipe.shell.palette, 'shell.palette'));
  }
  const items = Array.isArray(recipe.items) ? recipe.items : null;
  if (!items) {
    issues.push('items must be an array of placed objects');
    return issues;
  }
  const [W, D] = Array.isArray(size) ? size : [Infinity, Infinity];
  const seen = new Set();
  items.forEach((item, i) => {
    const at = `items[${i}]${item?.id ? ` "${item.id}"` : ''}`;
    if (!item || typeof item !== 'object') {
      issues.push(`${at} must be an object`);
      return;
    }
    if (typeof item.id !== 'string' || !item.id.trim()) issues.push(`${at}: missing id (add a unique snake_case id)`);
    else if (seen.has(item.id)) issues.push(`${at}: duplicate id "${item.id}" (ids must be unique)`);
    if (typeof item.asset !== 'string' || !item.asset.trim()) {
      issues.push(`${at}: missing asset (Polyfork id from studio3d_search_polyfork/get_kit, or "prop_recipe" with params.preset)`);
    } else if (item.asset === 'prop_recipe' && !item.params?.preset && !Array.isArray(item.params?.parts)) {
      issues.push(`${at}: asset "prop_recipe" needs params: { preset: "<name>" } (see studio3d_list_props)`);
    }
    const guessed = GUESSED_POSITION_KEYS.filter((k) => item[k] !== undefined);
    if (guessed.length) {
      issues.push(`${at}: "${guessed.join('", "')}" is ignored by the solver — use againstWall / nextTo / inFrontOf / onSurfaceOf, or free x and z`);
    }
    const modes = PLACEMENT_KEYS.filter((k) => item[k] !== undefined);
    if (modes.length > 1) issues.push(`${at}: uses ${modes.join(' + ')} — pick exactly one placement mode`);
    for (const key of ['nextTo', 'inFrontOf', 'onSurfaceOf']) {
      const ref = item[key];
      if (ref === undefined) continue;
      if (!seen.has(ref)) {
        const later = items.slice(i + 1).some((other) => other?.id === ref);
        issues.push(later
          ? `${at}: ${key} "${ref}" is placed later — move "${ref}" before this item in items[]`
          : `${at}: ${key} "${ref}" does not match any item id`);
      }
    }
    if (item.rotY !== undefined && Number.isFinite(item.rotY) && Math.abs(item.rotY) > 2 * Math.PI + 0.01) {
      issues.push(`${at}: rotY ${item.rotY} looks like degrees — rotY is in radians (use ${(item.rotY * Math.PI / 180).toFixed(4)})`);
    }
    if (!modes.length) {
      if (item.x === undefined && item.z === undefined) {
        issues.push(`${at}: no placement — it would land at the room centre (0, 0); add againstWall / nextTo / inFrontOf / onSurfaceOf or x and z`);
      }
      if (Number.isFinite(item.x) && Math.abs(item.x) > W / 2) issues.push(`${at}: x=${item.x} is outside the room (|x| must be <= ${W / 2})`);
      if (Number.isFinite(item.z) && Math.abs(item.z) > D / 2) issues.push(`${at}: z=${item.z} is outside the room (|z| must be <= ${D / 2})`);
    }
    if (typeof item.id === 'string') seen.add(item.id);
  });
  return issues;
}

export function formatRoomRecipeIssues(name, issues) {
  return `Room recipe "${name || '?'}" rejected before compiling (${issues.length} issue${issues.length > 1 ? 's' : ''}):\n- ${issues.join('\n- ')}`;
}
