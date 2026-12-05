// Step 9: the dressing session. One object an agent (or the CLI) drives:
//   pieces()                      every piece of the scene with its current placement and what is wrong with it
//   candidates(group, {more})     the models that could stand for a piece, each really placed and measured; `more` searches further
//   pick(group, model, {maxDeformation, why})   choose a model (and, if needed, accept more deformation, on the record)
//   write(file)                   settle (supports, contacts, checks) and write the dressed scene
// Everything numeric is the deterministic layers (steps 3-8); the agent only chooses among measured candidates and says why.
//   node studio-3d/dressing/dress.mjs <project.cclayproject> [out.json] [--auto 0.45]
import fs from 'node:fs';
import { readCozyClayScene } from './read-scene.mjs';
import { orientSheet } from './orient.mjs';
import { dressRoom } from './room.mjs';
import { loadIndex } from './polyfork-index.mjs';
import { placeScene, placeGroup, candidatesFor, MAX_DEFORMATION } from './place.mjs';
import { findMore } from './find.mjs';
import { settleScene } from './settle.mjs';
import { creditsFor } from './glb.mjs';

const brief = (r) => {
  const c = r.chosen;
  return { piece: r.group, model: c?.model.title ?? null, modelId: c?.model.id ?? null, status: c?.status === 'ok' ? 'ok' : 'cozyclay-shape', deformation: c?.deformation ?? null, reasons: c?.reasons ?? [], notes: c?.notes ?? [], needsSearch: r.needsSearch };
};

export async function startDress(project, { deps = {}, style = {}, maxDeformation = MAX_DEFORMATION, sceneIndex } = {}) {
  const sheet = orientSheet(readCozyClayScene(project, sceneIndex === undefined ? {} : { sceneIndex }));
  const idx = loadIndex();
  const picks = {}; const decisions = [];
  let run = await placeScene(sheet, idx, { maxDeformation });
  const redo = async () => { run = await placeScene(sheet, idx, { maxDeformation, picks }); };
  const groupOf = (id) => { const g = sheet.groups.find((x) => x.id === id); if (!g) throw new Error(`no piece "${id}" (pieces: ${sheet.groups.map((x) => x.id).join(', ')})`); return g; };
  return {
    sheet, idx, picks, decisions,
    pieces: () => run.map(brief),
    async candidates(id, { more = false, words = null } = {}) {
      const group = groupOf(id); let search = null;
      if (more) search = await findMore(idx, group, { ...deps, words });
      const orient = sheet.orientation.groups.find((o) => o.id === id);
      const out = [];
      for (const m of candidatesFor(idx, id, { limit: 12, box: group.box, words })) {
        const r = await placeGroup(group, orient, m, { maxDeformation: 1 });
        out.push({ modelId: m.id, title: m.title, source: m.source || 'polyfork', deformation: r.deformation, meanScale: r.meanScale, withinLimit: r.deformation <= maxDeformation && !r.reasons.some((x) => /mean scale/.test(x)), notes: r.notes, thumbnail: m.thumbnail || null, front: m.front?.evidence });
      }
      return { piece: id, box: group.box.size, candidates: out.sort((a, b) => a.deformation - b.deformation), search };
    },
    async pick(id, model, { maxDeformation: accept, why } = {}) {
      groupOf(id); picks[id] = accept ? { model, maxDeformation: accept, why } : model;
      decisions.push({ piece: id, model, ...(accept ? { acceptedDeformation: accept } : {}), why: why || null });
      await redo();
      return brief(run.find((r) => r.group === id));
    },
    async write(file) {
      const settled = await settleScene(sheet, run);
      const dressed = {
        schema: 'dressing.dressed-scene.v1', source: sheet.source, builtAt: new Date().toISOString(),
        room: dressRoom(sheet, style), placements: settled.placements, supports: settled.supports, contacts: settled.contacts, issues: settled.issues,
        credits: creditsFor(run, idx), decisions,
        unresolved: run.filter((r) => !r.chosen || r.chosen.status !== 'ok').map((r) => ({ piece: r.group, why: r.chosen?.reasons?.length ? r.chosen.reasons : ['no candidate'], kept: 'CozyClay shape with materials' })),
      };
      if (file) fs.writeFileSync(file, JSON.stringify(dressed));
      return dressed;
    },
  };
}

/** Every piece still drawn as its CozyClay shape gets the best candidate the live catalogues have, when it deforms the
 *  model no more than `limit` and keeps its scale near 1 (0.75–1.3); `skip` names pieces left alone (an agent chose them).
 *  Returns the pieces it picked. */
export async function autoPick(session, { limit = 0.45, skip = new Set(), words = {}, judge = null } = {}) {
  const picked = [], searched = new Set();
  for (const p of session.pieces().filter((x) => x.status !== 'ok' && !skip.has(x.piece))) {
    // a family of numbered pieces (immeuble_1 … immeuble_29) is searched online once: what that search found joins the
    // local index, where its other members look
    const family = String(p.piece).replace(/_\d+$/, ''), more = !searched.has(family) || !!words[p.piece];
    searched.add(family);
    const c = await session.candidates(p.piece, { more, words: words[p.piece] || null });
    const fit = c.candidates.filter((x) => x.meanScale >= 0.75 && x.meanScale <= 1.3 && x.deformation <= limit);
    let best = fit[0];
    // the numbers say it fits the block; a judge (when given) says whether it is the right thing: { index } of fit, or -1 for none
    if (best && judge) {
      const j = await judge(p.piece, fit.slice(0, 6)).catch(() => null);
      if (j === -1) { session.note?.(p.piece, 'auto: no candidate is this object (judge)'); continue; }
      if (Number.isInteger(j) && fit[j]) best = fit[j];
    }
    if (best && best.deformation <= limit) {
      await session.pick(p.piece, best.modelId, { maxDeformation: limit, why: `auto: best candidate (${(best.deformation * 100).toFixed(0)} %) under ${(limit * 100).toFixed(0)} %` });
      picked.push(p.piece);
    }
  }
  return picked;
}

/** The tools an agent harness exposes (same shape as CozyClay's lowvis ones: name, description, run). */
export function dressTools(session) {
  return [
    { name: 'dress_pieces', description: 'Every piece of the scene with its placed model, deformation, status and reasons.', run: async () => session.pieces() },
    { name: 'dress_candidates', description: 'Candidate models for a piece, each placed and measured (deformation, scale, front evidence, thumbnail). more:true also searches the live Polyfork catalogue and Poly Pizza. words: English search words of your own when the piece\'s name says nothing useful (["bus","shelter"]).', run: async ({ piece, more, words }) => session.candidates(piece, { more, words }) },
    { name: 'dress_pick', description: 'Choose a model for a piece. maxDeformation + why accepts a larger deformation for this piece only (recorded).', run: async ({ piece, model, maxDeformation, why }) => session.pick(piece, model, { maxDeformation, why }) },
    { name: 'dress_write', description: 'Settle supports and contacts, run the checks, write the dressed scene file.', run: async ({ file }) => { const d = await session.write(file); return { file, issues: d.issues, unresolved: d.unresolved, credits: d.credits }; } },
  ];
}

if (process.argv[1] === import.meta.filename && process.argv[2]) {
  const [project, out = 'dressed-scene.json'] = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && all[i - 1] !== '--auto');
  const auto = process.argv.includes('--auto') ? Number(process.argv[process.argv.indexOf('--auto') + 1]) : 0;
  const { searchPolyforkLive, ensurePolyforkAssets } = await import('./polyfork-registry.mjs');
  const { searchPolyPizza } = await import('./polypizza-registry.mjs'); const { fetchGlbEntry } = await import('./glb.mjs');
  const s = await startDress(project, { deps: { search: searchPolyforkLive, ensure: ensurePolyforkAssets, searchPizza: searchPolyPizza, fetchGlb: fetchGlbEntry } });
  if (auto) await autoPick(s, { limit: auto });
  const d = await s.write(out);
  for (const p of s.pieces()) console.log(p.piece.padEnd(8), p.status.padEnd(9), String(p.model).padEnd(18), p.deformation !== null ? `${(p.deformation * 100).toFixed(0)} %` : '', p.reasons.join('; '));
  console.log(`issues: ${d.issues.length}, unresolved: ${d.unresolved.length}, credits: ${d.credits.length} → ${out}`);
}
