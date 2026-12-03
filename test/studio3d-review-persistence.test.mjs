import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyVisionPersistence, cutIdsIn } from '../studio-3d/src/vision-persistence.mjs';
import { CARRY_GRIPS, resolveCarryGrip } from '../studio-3d/src/vrm-ik.js';
import { validateEpisodeTimeline, CARRY_GRIP_NAMES } from '../studio-3d/validate-episode.mjs';
import { runStudio3DCrew } from '../dist/orchestrator/studio3d-crew.js';
import { ToolRegistry } from '../dist/tools/index.js';

// Text copied from the real 2b8j6z6kixc3 verdicts.
const C08 = 'VISION: C08, 12.35–13.46 s: The card-contact action remains unreadable. Add a close insert showing his hand holding a recognizable card.';
const review = (state, { blocking, cutHashes, qaCuts = [{ id: 'C08', ok: true }, { id: 'C03', ok: true }], limit = 3 }) => {
  const res = applyVisionPersistence({ blocking, warnings: [], history: state.history, inputHash: `h${++state.n}`, cutHashes, qaCuts, limit });
  state.history = res.history;
  return res;
};

test('vision persistence: a cut rejected 3 times across real edits is accepted with a signed warning', () => {
  const s = { history: {}, n: 0 };
  let r = review(s, { blocking: [C08], cutHashes: { C08: 'v1' } });
  assert.deepEqual(r.blocking, [C08]);
  assert.deepEqual(r.persistentCuts, {});
  r = review(s, { blocking: [C08], cutHashes: { C08: 'v2' } });
  assert.deepEqual(r.blocking, [C08]);
  assert.deepEqual(r.persistentCuts, { C08: 2 }, 'second rejection is reported so the crew changes approach');
  r = review(s, { blocking: [C08], cutHashes: { C08: 'v3' } });
  assert.deepEqual(r.blocking, []);
  assert.equal(r.accepted.length, 1);
  assert.deepEqual(r.accepted[0].cuts, ['C08']);
  assert.equal(r.accepted[0].attempts, 3);
  assert.match(r.warnings[0], /^VISION_ACCEPTED_AFTER_3_ATTEMPTS \(C08\): C08, 12\.35/);
});

test('vision persistence: re-reviewing without editing that cut never counts as an attempt', () => {
  const s = { history: {}, n: 0 };
  for (let i = 0; i < 6; i++) {
    // Other cuts change (new board inputHash), C08 content does not.
    const r = review(s, { blocking: [C08], cutHashes: { C08: 'same', C03: `c3-v${i}` } });
    assert.deepEqual(r.blocking, [C08], `round ${i + 1}`);
  }
  assert.equal(s.history.cuts.C08.streak, 1);
});

test('vision persistence: a fixed cut resets its streak', () => {
  const s = { history: {}, n: 0 };
  review(s, { blocking: [C08], cutHashes: { C08: 'v1' } });
  review(s, { blocking: [C08], cutHashes: { C08: 'v2' } });
  review(s, { blocking: [], cutHashes: { C08: 'v3' } });
  const r = review(s, { blocking: [C08], cutHashes: { C08: 'v4' } });
  assert.deepEqual(r.blocking, [C08]);
  assert.equal(s.history.cuts.C08.streak, 1);
});

test('vision persistence: never demotes deterministic blockers, cut-less items, QA failures or partially persistent items', () => {
  const s = { history: {}, n: 0 };
  const deterministic = 'MISSING_REQUIRED_PROP (C08): planned prop "carte" not found';
  const generic = 'VISION: reviewer rejected the episode';
  const pair = 'VISION: C03 and C08 show only one actor';
  for (let i = 1; i <= 3; i++) {
    review(s, { blocking: [C08, deterministic, generic, i === 3 ? pair : C08], cutHashes: { C08: `v${i}`, C03: `c${i}` } });
  }
  const r = review(s, { blocking: [C08, deterministic, generic, pair], cutHashes: { C08: 'v4', C03: 'c4' } });
  assert.ok(!r.blocking.includes(C08), 'C08 alone is accepted');
  assert.ok(r.blocking.includes(deterministic));
  assert.ok(r.blocking.includes(generic));
  assert.ok(r.blocking.includes(pair), 'C03 has only 2 consecutive rejections');

  const q = { history: {}, n: 0 };
  for (let i = 1; i <= 4; i++) {
    const res = review(q, { blocking: [C08], cutHashes: { C08: `v${i}` }, qaCuts: [{ id: 'C08', ok: false }] });
    assert.deepEqual(res.blocking, [C08], 'a cut failing deterministic QA is never accepted');
  }
  const off = { history: {}, n: 0 };
  for (let i = 1; i <= 5; i++) {
    assert.deepEqual(review(off, { blocking: [C08], cutHashes: { C08: `v${i}` }, limit: 0 }).blocking, [C08], 'limit 0 disables');
  }
  assert.deepEqual(cutIdsIn('VISION: C05, C07 and C11/C12 show only one actor'), ['C05', 'C07', 'C11', 'C12']);
});

test('carryGrip: names stay in sync and the left hand is mirrored', () => {
  assert.deepEqual(CARRY_GRIP_NAMES, Object.keys(CARRY_GRIPS));
  const r = resolveCarryGrip('pinch', 'right');
  const l = resolveCarryGrip('pinch', 'left');
  assert.equal(l.offset[0], -r.offset[0]);
  assert.deepEqual(l.offset.slice(1), r.offset.slice(1));
  assert.equal(l.rot[0], r.rot[0]);
  assert.equal(r.hand, 'pinch');
  assert.equal(resolveCarryGrip('nope'), null);
});

test('carryGrip: validated in edit_shot timelines', () => {
  const scenes = { magasin: { items: [{ id: 'terminal' }] } };
  const words = [{ w: 'Refusée', s: 0, e: 0.5 }];
  const ep = (rightArm) => ({
    durationSec: 1,
    cuts: [{
      id: 'C08', room: 'magasin', startSec: 0, endSec: 1,
      pieces: [{ id: 'carte', kind: 'recipe', preset: 'key', pos: [0, 1.2, 0] }],
      actors: [{ id: 'mathis', pos: [0, 0, -0.5], ik: { rightArm } }],
    }],
  });
  const cast = new Set(['mathis']);
  validateEpisodeTimeline(ep({ target: 'terminal', carryProp: 'carte', carryGrip: 'pinch' }), scenes, words, cast);
  assert.throws(() => validateEpisodeTimeline(ep({ target: 'terminal', carryProp: 'carte', carryGrip: 'fingers' }), scenes, words, cast), /carryGrip must be one of pinch, palm/);
  assert.throws(() => validateEpisodeTimeline(ep({ target: 'terminal', carryGrip: 'pinch' }), scenes, words, cast), /carryGrip needs carryProp/);
});

test('crew: repeated rejections change the fix brief, accepted cuts are reported in the final message', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-persist-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dataRoot = path.join(root, 'data');
  const slug = 'persist_ep';
  const epDir = path.join(dataRoot, 'episodes-3d', slug);
  const revDir = path.join(dataRoot, '.reviews-3d');
  for (const d of [path.join(epDir, 'out'), path.join(dataRoot, 'characters'), revDir, path.join(root, 'proj', 'out', '3d')]) fs.mkdirSync(d, { recursive: true });
  const w = (f, v) => fs.writeFileSync(path.join(epDir, f), typeof v === 'string' ? v : JSON.stringify(v));
  w('audio.wav', 'wav');
  w('words.json', [{ w: 'Carte', s: 0, e: 0.4 }]);
  w('DIRECTOR.md', '# Dir\n' + 'a'.repeat(220));
  w('plan.json', { cuts: [{ id: 'C08', room: 'magasin' }] });
  w('staging_cards.json', { cards: [{ id: 'C08' }] });
  fs.writeFileSync(path.join(dataRoot, 'characters', 'm.vrm'), 'vrm');
  w('episode_meta.json', { slug, cast: [{ id: 'mathis', vrmFile: 'm.vrm' }], sfx: [{ clip: 'a', atSec: 0 }, { clip: 'b', atSec: 1 }] });
  w('scenes_compiled.json', { magasin: {} });
  w('episode_3d.json', { slug, cast: [{ id: 'mathis', vrmFile: 'm.vrm' }], cuts: [{ id: 'C08', room: 'magasin', actors: [{ id: 'mathis' }] }] });
  w('out/board.png', 'png');

  const verdicts = [
    { pass: false, blocking: [C08], persistentCuts: { C08: 2 } },
    { pass: true, blocking: [], acceptedWithLimitations: [{ cuts: ['C08'], attempts: 3, issue: C08.slice(8) }] },
  ];
  const stub = (name, run, mutating = true) => ({ name, description: name, schema: { type: 'object', properties: {} }, policy: 'auto', mutating, run });
  const registry = new ToolRegistry([
    stub('studio3d_request_review', async () => {
      fs.writeFileSync(path.join(revDir, `${slug}.verdict.json`), JSON.stringify(verdicts.shift()));
      return { ok: true, summary: 'reviewed' };
    }, false),
    stub('studio3d_render_board', async () => ({ ok: true, summary: 'ok' })),
    stub('studio3d_render_video', async () => ({ ok: true, summary: 'ok' })),
  ]);
  const briefs = [];
  const provider = { id: 'mock', label: 'Mock', model: 'm', chat: async ({ messages }) => { briefs.push(String(messages[1].content)); return { text: 'Corrigé', toolCalls: [] }; } };
  const messages = [];
  const db = { listMessages: () => messages, addMessage: (thread_id, role, content, payload) => { messages.push({ id: messages.length + 1, thread_id, role, content, payload: payload ? JSON.stringify(payload) : null }); return messages.length; } };
  db.addMessage('t', 'user', `Crée ${slug}`, { toolCalls: [{ id: 'x', name: 'studio3d_render_board', args: { slug } }] });
  const ctx = { projectId: 'p', projectRoot: path.join(root, 'proj'), dataRoot, signal: new AbortController().signal, log: () => {} };
  await runStudio3DCrew({
    deps: { db, bus: { emit() {} }, config: { maxSteps: 50, contextChars: 120000, reviewMaxRounds: 3 }, registry, approvals: {}, provider: () => provider },
    threadId: 't', ctx, provider, signal: ctx.signal, finishTurn: () => {},
  });
  assert.ok(briefs.some((b) => /PLANS REFUSÉS À RÉPÉTITION : C08 \(2 fois\)/.test(b) && /NE REFAIS PAS la même retouche/.test(b)), briefs.join('\n---\n'));
  const final = messages.filter((m) => m.role === 'assistant').at(-1).content;
  assert.match(final, /validé et rendu avec succès/);
  assert.match(final, /acceptés avec réserve.*\n.*C08 \(3 tentatives\)/);
});
