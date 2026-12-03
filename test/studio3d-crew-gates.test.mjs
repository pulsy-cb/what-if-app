import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runStudio3DCrew, SPECIALISTS, lastToolFailure } from '../dist/orchestrator/studio3d-crew.js';
import { ToolRegistry } from '../dist/tools/index.js';

// Shared harness: stub tools that write the files the real ones would, and a scripted
// provider that calls the Showrunner's pre-production tools once per specialist run.
function harness({ createEpisodeFailures }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-gate-'));
  const dataRoot = path.join(root, 'data');
  const projRoot = path.join(root, 'proj');
  for (const d of ['episodes-3d', 'characters', '.reviews-3d']) fs.mkdirSync(path.join(dataRoot, d), { recursive: true });
  fs.mkdirSync(path.join(projRoot, 'out', '3d'), { recursive: true });
  const slug = 'gate_ep';
  const epDir = path.join(dataRoot, 'episodes-3d', slug);
  const called = [];
  let createCalls = 0;

  const files = {
    studio3d_plan_shots: () => {
      if (!fs.existsSync(path.join(epDir, 'words.json'))) return 'words.json missing or empty — call studio3d_create_episode with voiced audio first';
      fs.writeFileSync(path.join(epDir, 'plan.json'), JSON.stringify({ cuts: [{ id: 'C01', room: 'bedroom' }] }));
      return null;
    },
    studio3d_write_director: () => {
      fs.mkdirSync(epDir, { recursive: true });
      fs.writeFileSync(path.join(epDir, 'DIRECTOR.md'), '# Direction\n' + 'x'.repeat(220));
      return null;
    },
    studio3d_stage_shots: () => {
      fs.writeFileSync(path.join(epDir, 'staging_cards.json'), JSON.stringify({ cards: [{ id: 'C01' }] }));
      return null;
    },
  };

  const tools = [...new Set(Object.values(SPECIALISTS).flatMap((s) => s.allowedTools))].map((name) => ({
    name,
    description: name,
    schema: { type: 'object', properties: {}, additionalProperties: true },
    policy: 'auto',
    mutating: true,
    run: async () => {
      called.push(name);
      if (name === 'studio3d_create_episode') {
        createCalls++;
        fs.mkdirSync(epDir, { recursive: true });
        if (createCalls <= createEpisodeFailures) {
          return { ok: false, summary: JSON.stringify({ ok: false, error: 'source_import.py failed (exit 7): nouveau :8005 unreachable (connection refused)' }) };
        }
        fs.writeFileSync(path.join(epDir, 'audio.wav'), 'wav');
        fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify([{ w: 'Bonjour', s: 0, e: 0.4 }]));
        return { ok: true, summary: '{"ok":true}' };
      }
      const err = files[name]?.();
      return err ? { ok: false, summary: err } : { ok: true, summary: 'ok' };
    },
  }));

  const showrunnerSeq = ['studio3d_create_episode', 'studio3d_plan_shots', 'studio3d_write_director', 'studio3d_stage_shots'];
  const roles = [];
  const provider = {
    id: 'mock',
    label: 'Mock',
    model: 'mock-1',
    chat: async ({ messages }) => {
      const sys = messages[0].content;
      roles.push(sys.slice(0, 30));
      if (sys.includes('SHOWRUNNER') && messages.length === 2) {
        return { text: '', toolCalls: showrunnerSeq.map((n, i) => ({ id: `s${roles.length}_${i}`, name: n, args: { slug } })) };
      }
      return { text: 'Terminé.', toolCalls: [] };
    },
  };

  const db = (() => {
    const messages = [];
    let id = 1;
    return {
      messages,
      listMessages: () => messages,
      addMessage: (thread_id, role, content, payload) => {
        messages.push({ id: id++, thread_id, role, content, payload: payload ? JSON.stringify(payload) : null });
        return id - 1;
      },
    };
  })();
  db.addMessage('t', 'user', `Nouvel épisode 3D « ${slug} ». Fais tout, du début à la fin.`);
  const bus = { events: [], emit(_t, type, data) { this.events.push({ type, data }); } };
  const ctx = { projectId: 'p', projectRoot: projRoot, dataRoot, signal: new AbortController().signal, log: () => {} };

  const run = async () => {
    let finished = null;
    const handled = await runStudio3DCrew({
      deps: { db, bus, config: { maxSteps: 50, contextChars: 120000, reviewMaxRounds: 1 }, registry: new ToolRegistry(tools), approvals: {}, provider: () => provider },
      threadId: 't',
      ctx,
      provider,
      signal: ctx.signal,
      finishTurn: (steps, aborted) => { finished = { steps, aborted }; },
    });
    return { handled, finished };
  };
  return { root, run, called, roles, db, get createCalls() { return createCalls; } };
}

test('crew gate: a persistent voice/source failure stops before Casting and reports the real cause', async (t) => {
  const h = harness({ createEpisodeFailures: 99 });
  t.after(() => fs.rmSync(h.root, { recursive: true, force: true }));
  const { handled, finished } = await h.run();
  assert.equal(handled, true);
  assert.deepEqual(finished?.aborted, false);
  assert.equal(h.createCalls, 2, 'initial Showrunner run + exactly one targeted recovery');
  assert.ok(!h.roles.some((r) => r.includes('CASTING') || r.includes('DÉCORATEUR') || r.includes('OPÉRATEUR')), `no downstream specialist woke up: ${h.roles.join(' | ')}`);
  for (const tool of ['studio3d_create_character', 'studio3d_save_room', 'studio3d_edit_shot', 'studio3d_render_board']) {
    assert.ok(!h.called.includes(tool), `${tool} must not run`);
  }
  const stop = h.db.messages.filter((m) => m.role === 'assistant').at(-1).content;
  assert.match(stop, /Arrêt avant le casting/);
  assert.match(stop, /la voix \(audio\.wav \+ words\.json horodaté\)/);
  assert.match(stop, /Cause : studio3d_create_episode: source_import\.py failed \(exit 7\): nouveau :8005 unreachable/);
});

test('crew gate: a transient failure recovered by the targeted Showrunner pass lets the crew continue', async (t) => {
  const h = harness({ createEpisodeFailures: 1 });
  t.after(() => fs.rmSync(h.root, { recursive: true, force: true }));
  await h.run();
  assert.equal(h.createCalls, 2);
  assert.ok(h.roles.some((r) => r.includes('CASTING')), `Casting runs after recovery: ${h.roles.join(' | ')}`);
  assert.ok(!h.db.messages.some((m) => /Arrêt avant le casting/.test(m.content)));
});

test('lastToolFailure reports the most upstream prerequisite whose latest call failed', () => {
  const row = (name, ok, content) => ({ role: 'tool', content, payload: JSON.stringify({ name, ok }) });
  const tools = ['studio3d_create_episode', 'studio3d_plan_shots'];
  // Root cause wins over the downstream symptom.
  assert.equal(
    lastToolFailure([
      row('studio3d_create_episode', false, 'ERROR {"ok":false,"error":"source_import.py failed (exit 7): no proposal"}'),
      row('studio3d_plan_shots', false, 'ERROR {\n  "ok": false,\n  "error": "words.json missing or empty"\n}'),
    ], tools),
    'studio3d_create_episode: source_import.py failed (exit 7): no proposal',
  );
  // A prerequisite that failed then succeeded is not the cause anymore.
  assert.equal(
    lastToolFailure([
      row('studio3d_create_episode', false, 'ERROR {"ok":false,"error":"old failure"}'),
      row('studio3d_create_episode', true, 'ok'),
      row('studio3d_plan_shots', false, 'ERROR {"ok":false,"error":"Duplicate shot id C02"}'),
      row('studio3d_edit_shot', false, 'ERROR unrelated'),
    ], tools),
    'studio3d_plan_shots: Duplicate shot id C02',
  );
  assert.equal(lastToolFailure([], tools), '');
});
