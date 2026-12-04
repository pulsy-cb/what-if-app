import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
export const STUDIO_DIR = path.resolve(SRC_DIR, '..');
export const POLYFORK_DIR = path.join(STUDIO_DIR, 'polyfork');
export const CATALOG_PATH = path.join(POLYFORK_DIR, 'catalog.json');
const POLYFORK_BASE = 'https://polyfork.dev';
const POLYFORK_HEADERS = { 'User-Agent': 'Mozilla/5.0 (compatible; WhatIfStudio3D/1.0)' };
const KITS_CACHE_PATH = path.join(POLYFORK_DIR, 'kits-cache.json');

function readCatalog() {
  try {
    return JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function writeCatalog(cat) {
  fs.mkdirSync(POLYFORK_DIR, { recursive: true });
  fs.writeFileSync(CATALOG_PATH, JSON.stringify(cat, null, 2));
}

function safeIdent(id, idx) {
  return 'pf_' + id.replace(/[^a-zA-Z0-9]/g, '_') + '_' + idx;
}

export function isLocalCached(assetId) {
  return fs.existsSync(path.join(POLYFORK_DIR, `${assetId}.mjs`));
}

/**
 * Search the live polyfork.dev 3,673+ free asset catalog (with graceful local fallback).
 */
export async function searchPolyforkLive({
  query = '',
  kit = '',
  assetClass = '',
  freeOnly = true,
  limit = 25,
} = {}) {
  const lim = Math.min(50, Math.max(1, Number(limit || 25)));
  const params = new URLSearchParams();
  if (query) params.set('q', String(query).trim());
  if (kit) params.set('kit', String(kit).trim());
  if (assetClass) params.set('class', String(assetClass).trim());
  params.set('limit', String(lim));

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    const resp = await fetch(`${POLYFORK_BASE}/api/assets?${params.toString()}`, {
      headers: POLYFORK_HEADERS,
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    const rows = data.assets || data.items || data.results || (Array.isArray(data) ? data : []);
    const filtered = rows
      .filter((a) => !freeOnly || a.free !== false)
      .slice(0, lim)
      .map((a) => ({
        id: a.id,
        title: a.title,
        class: a.class,
        kit: a.kit || null,
        free: a.free !== false,
        size_m: a.size_m || null,
        has_rig: !!a.has_rig,
        pivots: a.preview_pivots || [],
        localCached: isLocalCached(a.id),
        mjsUrl: `${POLYFORK_BASE}/cdn/${a.id}.mjs`,
      }));
    return {
      source: 'live_polyfork_api',
      totalAvailable: data.total ?? filtered.length,
      shown: filtered.length,
      assets: filtered,
    };
  } catch (err) {
    // Fallback to local catalog.json
    const cat = readCatalog();
    const q = String(query || '').toLowerCase().trim();
    const k = String(kit || '').toLowerCase().trim();
    const c = String(assetClass || '').toLowerCase().trim();
    const matches = [];
    for (const [id, meta] of Object.entries(cat)) {
      if (freeOnly && meta.free === false) continue;
      if (c && String(meta.class || '').toLowerCase() !== c) continue;
      if (k && String(meta.kit || '').toLowerCase() !== k) continue;
      if (q && !`${id} ${meta.title || ''} ${meta.class || ''} ${meta.kit || ''}`.toLowerCase().includes(q)) continue;
      matches.push({
        id,
        title: meta.title,
        class: meta.class,
        kit: meta.kit || null,
        free: meta.free !== false,
        size_m: meta.size_m || null,
        has_rig: !!meta.has_rig,
        pivots: meta.preview_pivots || [],
        localCached: isLocalCached(id),
        mjsUrl: `${POLYFORK_BASE}/cdn/${id}.mjs`,
      });
      if (matches.length >= lim) break;
    }
    return {
      source: 'local_cache_fallback',
      fallbackReason: String(err?.message || err),
      totalAvailable: Object.keys(cat).length,
      shown: matches.length,
      assets: matches,
    };
  }
}

/**
 * Automatically downloads any missing free Polyfork .mjs modules and metadata JSON
 * into studio-3d/polyfork/ and updates polyfork/catalog.json.
 */
export async function ensurePolyforkAssets(assetIds = []) {
  const unique = [...new Set(assetIds.filter(Boolean))];
  const catalog = readCatalog();
  const downloaded = [];
  const cached = [];
  let catalogDirty = false;

  const jobs = unique.map(async (id) => {
    const mjsPath = path.join(POLYFORK_DIR, `${id}.mjs`);
    const needMjs = !fs.existsSync(mjsPath);
    const needMeta = !catalog[id];

    if (!needMjs && !needMeta) {
      cached.push(id);
      return;
    }

    if (needMeta) {
      const rMeta = await fetch(`${POLYFORK_BASE}/api/assets/${encodeURIComponent(id)}`);
      if (!rMeta.ok) throw new Error(`Polyfork metadata fetch failed for "${id}": HTTP ${rMeta.status}`);
      const meta = await rMeta.json();
      if (meta.free === false) throw new Error(`Polyfork asset "${id}" is not marked free`);
      catalog[id] = meta;
      catalogDirty = true;
    }

    if (needMjs) {
      const rMod = await fetch(`${POLYFORK_BASE}/cdn/${encodeURIComponent(id)}.mjs`);
      if (!rMod.ok) throw new Error(`Polyfork .mjs download failed for "${id}": HTTP ${rMod.status}`);
      const code = await rMod.text();
      if (!code.includes('createAsset')) {
        throw new Error(`Downloaded ${id}.mjs does not export createAsset`);
      }
      fs.mkdirSync(POLYFORK_DIR, { recursive: true });
      fs.writeFileSync(mjsPath, code, 'utf8');
      downloaded.push(id);
    } else {
      cached.push(id);
    }
  });

  await Promise.all(jobs);
  if (catalogDirty) writeCatalog(catalog);
  return { downloaded, cached, catalog };
}

/**
 * Dynamically imports every requested Polyfork .mjs asset directly in Node.
 */
export async function loadNodeFactories(assetIds = []) {
  const { downloaded, cached, catalog } = await ensurePolyforkAssets(assetIds);
  const factories = {};
  const unique = [...new Set(assetIds.filter(Boolean))];
  for (const id of unique) {
    const modPath = path.join(POLYFORK_DIR, `${id}.mjs`);
    const mod = await import(pathToFileURL(modPath).href);
    const fn = mod.createAsset || mod.default;
    if (typeof fn !== 'function') throw new Error(`Asset ${id}.mjs has no createAsset export`);
    factories[id] = fn;
  }
  return { factories, downloaded, cached, catalog };
}

/**
 * Writes a lean ES module importing ONLY the requested assetIds so esbuild stays fast (<300ms)
 * and Modal upload bundles stay small even as studio-3d/polyfork/ caches hundreds of .mjs files.
 */
export function writeEpisodeFactoriesFile(assetIds = [], outPath = path.join(SRC_DIR, 'factories-episode.js')) {
  const unique = [...new Set(assetIds.filter(Boolean))].sort();
  const imports = [];
  const entries = [];
  unique.forEach((id, idx) => {
    const ident = safeIdent(id, idx);
    imports.push(`import { createAsset as ${ident} } from '../polyfork/${id}.mjs';`);
    entries.push(`  '${id}': ${ident},`);
  });
  const content = [
    '// Auto-generated active Polyfork factories for the current episode / room inspector.',
    ...imports,
    '',
    'export const FACTORIES = {',
    ...entries,
    '};',
    '',
  ].join('\n');
  fs.writeFileSync(outPath, content, 'utf8');
  return outPath;
}

/**
 * List ready-made Polyfork kits (58+ coherent scenes: neighborhoods, waterfronts, cafes, schools, cities).
 */
export async function listPolyforkKits({ query = '', limit = 40 } = {}) {
  const lim = Math.min(100, Math.max(1, Number(limit || 40)));
  let kits = [];
  let source = 'live_polyfork_kits_api';
  let fallbackReason = null;

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    const resp = await fetch(`${POLYFORK_BASE}/api/kits`, { headers: POLYFORK_HEADERS, signal: ctrl.signal });
    clearTimeout(timer);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    kits = Array.isArray(data?.kits) ? data.kits : [];
    fs.mkdirSync(POLYFORK_DIR, { recursive: true });
    fs.writeFileSync(KITS_CACHE_PATH, JSON.stringify({ kits }, null, 2));
  } catch (err) {
    source = 'local_kits_cache_fallback';
    fallbackReason = String(err?.message || err);
    try {
      const cached = JSON.parse(fs.readFileSync(KITS_CACHE_PATH, 'utf8'));
      kits = Array.isArray(cached?.kits) ? cached.kits : [];
    } catch {
      kits = [];
    }
  }

  const q = String(query || '').toLowerCase().trim();
  const filtered = kits
    .filter((k) => !q || `${k.id || ''} ${k.title || ''}`.toLowerCase().includes(q))
    .slice(0, lim)
    .map((k) => ({
      id: k.id,
      title: k.title,
      status: k.status,
      parts_published: k.parts_published ?? 0,
      page: k.page || `${POLYFORK_BASE}/kit/${k.id}`,
      hasTerrain: !!k.terrain,
      placementsCount: k.composition?.placements ?? null,
    }));

  return {
    source,
    ...(fallbackReason ? { fallbackReason } : {}),
    total: kits.length,
    shown: filtered.length,
    kits: filtered,
  };
}

/**
 * Inspect all parts, terrain, and composition metadata of a specific Polyfork kit.
 */
export async function getPolyforkKit(kitId) {
  const id = String(kitId || '').trim();
  if (!id) throw new Error('kitId is required');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  const resp = await fetch(`${POLYFORK_BASE}/api/kits/${encodeURIComponent(id)}`, {
    headers: POLYFORK_HEADERS,
    signal: ctrl.signal,
  });
  clearTimeout(timer);
  if (!resp.ok) throw new Error(`Polyfork kit fetch failed for "${id}": HTTP ${resp.status}`);
  const d = await resp.json();
  const parts = (Array.isArray(d.parts) ? d.parts : []).map((p) => ({
    id: p.id,
    title: p.title,
    class: p.class,
    size_m: p.size_m || null,
    free: p.free !== false,
    localCached: isLocalCached(p.id),
  }));
  return {
    ok: true,
    id: d.id || id,
    title: d.title || id,
    status: d.status || null,
    composition: d.composition || null,
    terrain: d.terrain || null,
    partsCount: parts.length,
    parts,
  };
}
