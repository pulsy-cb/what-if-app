// Step 8: when no model of the index fits a piece, look further — the live Polyfork catalogue (3,000+ models) —
// download what could fit, measure it like the others, and keep it apart from the committed index.
//   findMore(idx, group, {search, ensure})  -> { added: [ids], seen: n, skipped: [{id, why}] }
//
// A model is fetched only if its title says what the scene calls the piece (same rule as local candidates) and the
// catalogue's own size is within reach of the box (a pre-filter: the real fit is measured after download, by place.mjs).
import { alternativesFor } from './place.mjs';
import { indexEntry, saveExtra } from './polyfork-index.mjs';

// the catalogue size is the default build: knobs can move it, so the pre-filter is generous (half to double)
const REACH = [0.5, 2];

export const titleHits = (title, alts) => alts.some((words) => words.length && words.every((w) => String(title).toLowerCase().includes(w)));

/** Is the catalogue size within reach of the box on every axis? Unknown sizes pass (measured later). */
export function sizeInReach(sizeM, box) {
  if (!sizeM) return true;
  const s = Array.isArray(sizeM) ? sizeM : [sizeM.x, sizeM.y, sizeM.z];
  return s.every((v, i) => !(v > 0) || (v / box.size[i] >= REACH[0] && v / box.size[i] <= REACH[1]));
}

export async function findMore(idx, group, { search, ensure, searchPizza, fetchGlb, limit = 8, pizzaLimit = 4, sources = ['polyfork', 'pizza'] } = {}) {
  const alts = alternativesFor(group.id);
  const skipped = []; const wanted = new Map(); const known = new Set(); let seen = 0;
  for (const words of sources.includes('polyfork') ? alts : []) {
    if (!words.length) continue;
    const found = await search({ query: words.join(' '), assetClass: 'prop', limit: 25 });
    for (const a of found.assets || []) {
      if (known.has(a.id)) continue;
      known.add(a.id); seen += 1;
      if (idx.models[a.id]?.local) continue;
      if (!titleHits(a.title, alts)) { skipped.push({ id: a.id, why: 'title' }); continue; }
      if (!sizeInReach(a.size_m, group.box)) { skipped.push({ id: a.id, why: 'size' }); continue; }
      wanted.set(a.id, a);
    }
  }
  const ids = [...wanted.keys()].slice(0, limit);
  const entries = {};
  if (ids.length) {
    const { catalog } = await ensure(ids);
    for (const id of ids) {
      const e = await indexEntry(id, catalog[id] || wanted.get(id));
      if (e.error) { skipped.push({ id, why: e.error }); continue; }
      entries[id] = e; idx.models[id] = e;
    }
  }
  // Poly Pizza: no size in the search answer, so the few whose title fits are downloaded and measured before judging
  if (sources.includes('pizza') && searchPizza && fetchGlb) {
    const tried = new Set();
    for (const words of alts) {
      if (!words.length || tried.size >= pizzaLimit) continue;
      let found; try { found = await searchPizza({ query: words.join(' '), limit: 10 }); } catch (e) { skipped.push({ id: 'polypizza', why: String(e.message) }); break; }
      for (const r of found.results) {
        if (tried.size >= pizzaLimit || tried.has(r.id) || !titleHits(r.title, alts)) continue;
        tried.add(r.id); seen += 1;
        try { const e = await fetchGlb(r.id); if (e.error) skipped.push({ id: e.id, why: e.error }); else { entries[e.id] = e; idx.models[e.id] = e; } } catch (err) { skipped.push({ id: r.id, why: String(err.message).slice(0, 80) }); }
      }
    }
  }
  if (Object.keys(entries).length) saveExtra(entries);
  return { added: Object.keys(entries), seen, skipped };
}
/** placeScene, then for each group that nothing local fits: search further, and place again with what was found. */
export async function placeWithSearch(sheet, idx, deps, opts = {}) {
  const { placeScene } = await import('./place.mjs');
  const res = await placeScene(sheet, idx, opts);
  for (let i = 0; i < res.length; i += 1) {
    if (!res[i].needsSearch) continue;
    const group = sheet.groups.find((g) => g.id === res[i].group);
    // Polyfork first (parametric, knobs absorb the gap), Poly Pizza only if that did not give a fit
    for (const sources of [['polyfork'], ['pizza']]) {
      const more = await findMore(idx, group, { ...deps, sources });
      res[i].search = { ...(res[i].search || {}), [sources[0]]: more };
      if (!more.added.length) continue;
      const again = (await placeScene({ ...sheet, groups: [group] }, idx, opts))[0];
      if (again.chosen && (again.chosen.status === 'ok' || !res[i].chosen || again.chosen.deformation < res[i].chosen.deformation)) res[i] = { ...again, search: res[i].search };
      if (!res[i].needsSearch) break;
    }
  }
  return res;
}

if (process.argv[1]?.endsWith('find.mjs') && process.argv[2]) {
  const { readCozyClayScene } = await import('./read-scene.mjs'); const { orientSheet } = await import('./orient.mjs'); const { loadIndex } = await import('./polyfork-index.mjs');
  const { searchPolyforkLive, ensurePolyforkAssets } = await import('../src/polyfork-registry.mjs');
  const { searchPolyPizza } = await import('../src/polypizza-registry.mjs'); const { fetchGlbEntry } = await import('./glb.mjs');
  const res = await placeWithSearch(orientSheet(readCozyClayScene(process.argv[2])), loadIndex(), { search: searchPolyforkLive, ensure: ensurePolyforkAssets, searchPizza: searchPolyPizza, fetchGlb: fetchGlbEntry });
  for (const r of res) {
    const c = r.chosen;
    console.log(r.group.padEnd(8), c ? `${c.status.padEnd(8)} ${c.model.title.padEnd(20)} def ${(c.deformation * 100).toFixed(0).padStart(3)}% ${c.reasons.join('; ')}` : 'no candidate', r.search ? '[' + Object.entries(r.search).map(([k, v]) => `${k}: seen ${v.seen} added ${v.added.join(',') || '-'}`).join(' | ') + ']' : '');
  }
}
