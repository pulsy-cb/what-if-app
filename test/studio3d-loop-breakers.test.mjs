import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runSpecialist, SPECIALISTS, trimLocalMessages, resetCrewReadCache, MAX_FAILS_PER_TOOL } from '../dist/orchestrator/studio3d-crew.js';
import { ToolRegistry } from '../dist/tools/index.js';

function env(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loop-breakers-'));
  fs.mkdirSync(path.join(root, 'proj', 'out', '3d'), { recursive: true });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const messages = [];
  let id = 1;
  const db = {
    messages,
    listMessages: () => messages,
    addMessage: (thread_id, role, content, payload) => {
      messages.push({ id: id++, thread_id, role, content, payload: payload ? JSON.stringify(payload) : null });
      return id - 1;
    },
  };
  const bus = { emit: () => {} };
  const ctx = { projectId: 'p', projectRoot: path.join(root, 'proj'), dataRoot: root, signal: new AbortController().signal, log: () => {} };
  return { db, bus, ctx };
}

const tool = (name, mutating, run) => ({ name, description: name, schema: { type: 'object', properties: {}, additionalProperties: true }, policy: 'auto', mutating, run });

async function runWith(t, { spec, tools, script, threadId = 'th' }) {
  const { db, bus, ctx } = env(t);
  resetCrewReadCache(threadId);
  let step = 0;
  const seen = [];
  const provider = {
    id: 'mock', label: 'Mock', model: 'mock-1',
    chat: async ({ messages }) => {
      seen.push(messages);
      return script(step++, messages);
    },
  };
  const res = await runSpecialist({
    spec,
    brief: 'test',
    deps: { db, bus, config: { maxSteps: 60, contextChars: 120000 }, registry: new ToolRegistry(tools), approvals: {}, provider: () => provider },
    threadId,
    ctx,
    provider,
    signal: ctx.signal,
  });
  return { res, db, seen };
}

test(`loop breaker: the same tool failing ${MAX_FAILS_PER_TOOL} times with DIFFERENT args stops the stage (DeepSeek save_room pattern)`, async (t) => {
  let attempts = 0;
  const keys = ['position', 'center', 'pos', 'at', 'location', 'coords', 'where'];
  const { res, db } = await runWith(t, {
    spec: SPECIALISTS.art_dept,
    tools: [
      tool('studio3d_save_room', true, async () => { attempts++; return { ok: false, summary: 'Layout collisions in salon (4): ...' }; }),
      tool('studio3d_search_polyfork', false, async () => ({ ok: true, summary: '{"results":[]}' })),
    ],
    // Interleave successful reads, and change the guessed key every attempt.
    script: (i) => (i % 2
      ? { text: '', toolCalls: [{ id: `r${i}`, name: 'studio3d_search_polyfork', args: { query: `sofa ${i}` } }] }
      : { text: '', toolCalls: [{ id: `w${i}`, name: 'studio3d_save_room', args: { recipe: { name: 'salon', items: [{ [keys[i / 2 % keys.length]]: [i, 0, 0] }] } } }] }),
  });
  assert.equal(res.loopBroken, true);
  assert.equal(attempts, MAX_FAILS_PER_TOOL, 'stops at the threshold instead of 38 attempts');
  const notice = db.messages.filter((m) => m.role === 'assistant').at(-1).content;
  assert.match(notice, /studio3d_save_room a échoué 5 fois sans aucun succès/);
  assert.match(notice, /Layout collisions in salon/);
});

test('loop breaker: a success of that tool resets its failure count', async (t) => {
  let n = 0;
  const { res } = await runWith(t, {
    spec: SPECIALISTS.art_dept,
    tools: [tool('studio3d_save_room', true, async () => (++n % 4 === 0 ? { ok: true, summary: 'saved' } : { ok: false, summary: `fail ${n}` }))],
    script: (i) => (i < 12 ? { text: '', toolCalls: [{ id: `w${i}`, name: 'studio3d_save_room', args: { recipe: { name: `r${i}` } } }] } : { text: 'fini', toolCalls: [] }),
  });
  assert.equal(res.loopBroken, false, '3 failures then a success, repeatedly, is progress');
  assert.equal(n, 12);
});

test('loop breaker: failed writes are not progress — alternating failing write tools still stop', async (t) => {
  // Before the fix a FAILED mutating call reset the read-only streak, so two write tools
  // failing alternately with varying args looped until maxSteps (60 here).
  const { res } = await runWith(t, {
    spec: SPECIALISTS.art_dept,
    tools: [
      tool('studio3d_save_room', true, async () => ({ ok: false, summary: 'bad room' })),
      tool('studio3d_save_prop', true, async () => ({ ok: false, summary: 'bad prop' })),
    ],
    script: (i) => ({ text: '', toolCalls: [{ id: `x${i}`, name: i % 2 ? 'studio3d_save_prop' : 'studio3d_save_room', args: { name: `n${i}`, recipe: { v: i } } }] }),
  });
  assert.equal(res.loopBroken, true);
  assert.equal(res.steps, 2 * MAX_FAILS_PER_TOOL - 1, 'stops when the first tool reaches the per-tool threshold');
});

test('loop breaker: a legitimate read → fail → fix → success cycle is not cut short', async (t) => {
  const seq = ['studio3d_episode_pin', 'studio3d_list_rooms', 'studio3d_get_kit', 'studio3d_search_polyfork', 'studio3d_save_room', 'studio3d_save_room', 'studio3d_save_room', 'studio3d_compile_rooms'];
  let saves = 0;
  const { res, db } = await runWith(t, {
    spec: SPECIALISTS.art_dept,
    tools: [
      ...['studio3d_episode_pin', 'studio3d_list_rooms', 'studio3d_get_kit', 'studio3d_search_polyfork'].map((n) => tool(n, false, async () => ({ ok: true, summary: n }))),
      tool('studio3d_save_room', true, async () => (++saves < 3 ? { ok: false, summary: `collision ${saves}` } : { ok: true, summary: 'saved' })),
      tool('studio3d_compile_rooms', true, async () => ({ ok: true, summary: 'compiled' })),
    ],
    script: (i) => (i < seq.length ? { text: '', toolCalls: [{ id: `s${i}`, name: seq[i], args: { q: i } }] } : { text: 'Salles prêtes', toolCalls: [] }),
  });
  assert.equal(res.loopBroken, false);
  assert.ok(db.messages.some((m) => m.role === 'tool' && JSON.parse(m.payload).name === 'studio3d_compile_rooms'));
});

test('read cache: identical reads are served from cache until a write succeeds', async (t) => {
  let pinRuns = 0;
  const calls = ['studio3d_episode_pin', 'studio3d_episode_pin', 'studio3d_edit_shot', 'studio3d_episode_pin'];
  const { db } = await runWith(t, {
    spec: SPECIALISTS.director_of_photography,
    tools: [
      tool('studio3d_episode_pin', false, async () => { pinRuns++; return { ok: true, summary: `PIN v${pinRuns}` }; }),
      tool('studio3d_edit_shot', true, async () => ({ ok: true, summary: 'edited' })),
    ],
    script: (i) => (i < calls.length ? { text: '', toolCalls: [{ id: `c${i}`, name: calls[i], args: { slug: 'ep' } }] } : { text: 'ok', toolCalls: [] }),
  });
  assert.equal(pinRuns, 2, 'second identical read hit the cache, the read after edit_shot re-ran');
  const pinResults = db.messages.filter((m) => m.role === 'tool' && JSON.parse(m.payload).name === 'studio3d_episode_pin').map((m) => m.content);
  assert.match(pinResults[1], /^ok\s*\[Résultat déjà lu, inchangé/m);
  assert.match(pinResults[1], /PIN v1/);
  assert.match(pinResults[2], /PIN v2/);
  assert.doesNotMatch(pinResults[2], /déjà lu/);
});

test('trimLocalMessages keeps the latest episode_pin result even when it is the oldest turn', () => {
  const big = 'x'.repeat(20_000);
  const pair = (i, name, content) => [
    { role: 'assistant', content: '', toolCalls: [{ id: `c${i}`, name, args: {} }] },
    { role: 'tool', toolCallId: `c${i}`, name, content },
  ];
  const msgs = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'brief' },
    ...pair(0, 'studio3d_episode_pin', `OLD PIN ${big}`),
    ...pair(1, 'studio3d_episode_pin', `LATEST PIN ${big}`),
    ...pair(2, 'studio3d_list_props', big),
    ...pair(3, 'studio3d_edit_shot', big),
    ...pair(4, 'studio3d_edit_shot', big),
    ...pair(5, 'studio3d_edit_shot', 'last'),
  ];
  const out = trimLocalMessages(msgs, 60_000);
  const contents = out.map((m) => String(m.content));
  assert.ok(contents.some((c) => c.startsWith('LATEST PIN')), 'latest pin kept');
  assert.ok(!contents.some((c) => c.startsWith('OLD PIN')), 'older pin trimmed');
  assert.ok(contents.reduce((a, c) => a + c.length, 0) <= 60_000);
  // tool_call / tool pairing stays aligned
  out.forEach((m, i) => {
    if (m.role === 'tool') assert.ok(out[i - 1].role === 'assistant' || out[i - 1].role === 'tool');
  });
});
