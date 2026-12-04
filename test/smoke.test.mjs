import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';

import { loadConfig } from '../dist/orchestrator/config.js';
import { createApp } from '../dist/orchestrator/main.js';
import { ToolRegistry, fsTools, defaultRegistry } from '../dist/tools/index.js';

// The audio pipeline scripts need numpy. Where python has none, those tests say why they are not run instead of failing
// on an ImportError that has nothing to do with the code (the install is documented in README).
const HAS_NUMPY = spawnSync('python3', ['-c', 'import numpy'], { stdio: 'ignore' }).status === 0;
const NEEDS_NUMPY = HAS_NUMPY ? {} : { skip: 'python3 has no numpy: pip install numpy to run this test' };

function tmpApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-'));
  const config = { ...loadConfig(), dataRoot: dir, dbPath: path.join(dir, 'app.db'), projectsDir: path.join(dir, 'projects'), allowUnauthenticatedLocal: true };
  return { dir, app: createApp(config) };
}

test('tools: schema validation and unique-match editing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-tools-'));
  fs.mkdirSync(path.join(dir, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'notes', 'a.ts'), 'export const A = 1;\nexport const B = 2;\n');
  const registry = new ToolRegistry(fsTools);
  const ctx = { projectId: 'p', projectRoot: dir, dataRoot: dir, skillDir: null, log: () => {} };

  const bad = await registry.run('read_file', { nope: 1 }, ctx);
  assert.equal(bad.ok, false);
  assert.match(bad.summary, /invalid arguments/);

  const read = await registry.run('read_file', { path: 'notes/a.ts' }, ctx);
  assert.equal(read.ok, true);
  assert.match(read.summary, /export const A/);

  const edit = await registry.run('edit_file', { path: 'notes/a.ts', edits: [{ oldText: 'A = 1', newText: 'A = 42' }] }, ctx);
  assert.equal(edit.ok, true);
  assert.match(fs.readFileSync(path.join(dir, 'notes', 'a.ts'), 'utf8'), /A = 42/);

  const ambiguous = await registry.run('edit_file', { path: 'notes/a.ts', edits: [{ oldText: 'export const', newText: 'x' }] }, ctx);
  assert.equal(ambiguous.ok, false);
  assert.match(ambiguous.summary, /not unique/);

  const escape = await registry.run('read_file', { path: '../../etc/passwd' }, ctx);
  assert.equal(escape.ok, false);
});

test('shell: allowlist refuses operators and unknown commands', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-shell-'));
  const registry = defaultRegistry();
  const ctx = { projectId: 'p', projectRoot: dir, dataRoot: dir, skillDir: null, log: () => {} };
  const { checkCommand } = await import('../dist/tools/shell-policy.js');
  assert.equal(checkCommand('ls -la').ok, true);
  assert.equal(checkCommand('npm install').ok, true);
  assert.equal(checkCommand('rm -rf /').ok, false);
  assert.equal(checkCommand('ls; rm -rf /').ok, false);
  assert.equal(checkCommand('git status').ok, true);
  assert.equal(registry.get('shell').policy, 'ask');
});

test('agent loop end-to-end over HTTP with the mock provider', async () => {
  const { dir, app } = tmpApp();
  app.db.setSetting('provider', 'mock');
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const port = app.server.address().port;
  const base = `http://127.0.0.1:${port}`;
  try {
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.ok, true);

    const created = await (
      await fetch(`${base}/api/projects`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'demo' }) })
    ).json();
    assert.equal(created.project.id, 'demo');

    const thread = await (
      await fetch(`${base}/api/threads`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId: 'demo' }),
      })
    ).json();

    const posted = await fetch(`${base}/api/threads/${thread.id}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'fais un tour de reconnaissance' }),
    });
    assert.equal(posted.status, 202);

    let done = false;
    for (let i = 0; i < 100 && !done; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const data = await (await fetch(`${base}/api/threads/${thread.id}/messages`)).json();
      const last = data.messages[data.messages.length - 1];
      if (last?.role === 'assistant' && /Terminé/.test(last.content)) done = true;
    }
    assert.equal(done, true, 'the mock agent should finish its script');

    const notes = path.join(dir, 'projects', 'demo', 'NOTES.md');
    assert.ok(fs.existsSync(notes), 'write_file should have created NOTES.md');
    assert.match(fs.readFileSync(notes, 'utf8'), /Agent notes/);

    const served = await fetch(`${base}/api/file?project=demo&path=NOTES.md`);
    assert.equal(served.status, 200);
    assert.match(await served.text(), /Agent notes/);

    const messages = await (await fetch(`${base}/api/threads/${thread.id}/messages`)).json();
    assert.ok(messages.messages.some((m) => m.role === 'tool' && m.payload?.name === 'repo_map'));
    assert.equal(typeof messages.elapsedMs, 'number');
    assert.ok(messages.elapsedMs >= 0);

    const projs = await (await fetch(`${base}/api/projects`)).json();
    const demoProj = projs.find((p) => p.id === 'demo');
    assert.ok(demoProj);
    assert.equal(typeof demoProj.elapsedMs, 'number');
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('approval gate blocks a run until the human answers', async () => {
  const { dir, app } = tmpApp();
  const thread = app.db.createThread((app.db.createProject('p2', 'p2', path.join(dir, 'p2'))).id, 'gate');
  const pending = app.approvals.request(thread.id, 'whatif_run', { step: 'voice' }, 5000);
  const row = app.db.pendingApprovals(thread.id)[0];
  assert.ok(row, 'an approval row must be pending');
  assert.equal(app.approvals.decide(row.id, true), true);
  assert.equal(await pending, 'approved');
  assert.equal(app.db.getApproval(row.id).status, 'approved');

  const denied = app.approvals.request(thread.id, 'shell', { command: 'ls' }, 5000);
  const row2 = app.db.pendingApprovals(thread.id)[0];
  app.approvals.decide(row2.id, false);
  assert.equal(await denied, 'denied');

  const timeout = await app.approvals.request(thread.id, 'shell', { command: 'ls' }, 30);
  assert.equal(timeout, 'timeout');
  await app.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('db: project_runs gains a model column on an old database and records it', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { Db } = await import('../dist/orchestrator/db.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-db-'));
  const dbPath = path.join(dir, 'old.db');
  const old = new DatabaseSync(dbPath);
  old.exec(
    `CREATE TABLE project_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, thread_id TEXT NOT NULL, elapsed_ms INTEGER NOT NULL, steps INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);` +
      `INSERT INTO project_runs (project_id, thread_id, elapsed_ms, steps, created_at) VALUES ('p', 't', 5, 1, 'x');`,
  );
  old.close();
  try {
    const db = new Db(dbPath);
    db.addRunDuration('p', 't', 10, 2, 'zai-org/GLM-5.3-Flash');
    const rows = db.raw.prepare('SELECT model FROM project_runs ORDER BY id').all();
    assert.deepEqual(rows.map((r) => r.model), [null, 'zai-org/GLM-5.3-Flash']);
    db.close();
    new Db(dbPath).close(); // reopening an already-migrated database is a no-op
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('image pick: re-rendered shots first, then contact sheets, then an even spread (never S1, S10, S11)', async () => {
  const { pickImages } = await import('../dist/orchestrator/image-pick.js');
  const stills = Array.from({ length: 36 }, (_, i) => `out/e/board/S${i + 1}.png`);
  const board = 'out/e/storyboard.jpg';
  const sheets = [1, 2, 3, 4, 5].map((n) => `out/e/sheets/sheet-0${n}.jpg`);

  assert.deepEqual(pickImages([...stills, board], ['S7', 'S3']), ['out/e/board/S7.png', 'out/e/board/S3.png'], 'asked shots, in the asked order');
  assert.deepEqual(pickImages([...stills, board, ...sheets]), sheets.slice(0, 3), 'sheets win over loose stills');
  const spread = pickImages([...stills, board]);
  assert.deepEqual(spread, ['out/e/board/S1.png', 'out/e/board/S19.png', 'out/e/board/S36.png'], 'even spread (indices 0, 18, 35), natural order, no storyboard strip');
  assert.deepEqual(pickImages(['out/e/board/S2.png', 'out/e/board/S10.png']), ['out/e/board/S2.png', 'out/e/board/S10.png'], 'few images: all, natural order');
});

test('projects and threads archiving, renaming, and activity metadata over HTTP + SQLite migration', async () => {
  const { dir, app } = tmpApp();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const port = app.server.address().port;
  const base = `http://127.0.0.1:${port}`;
  try {
    const p1 = await (
      await fetch(`${base}/api/projects`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Ancien Projet' }),
      })
    ).json();
    const p2 = await (
      await fetch(`${base}/api/projects`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Projet Actif' }),
      })
    ).json();
    assert.equal(p1.project.archived_at, null);
    assert.equal(p2.project.archived_at, null);

    // Create two threads in p2
    const t1 = await (
      await fetch(`${base}/api/threads`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId: p2.project.id, title: 'Brouillon initial' }),
      })
    ).json();
    const t2 = await (
      await fetch(`${base}/api/threads`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId: p2.project.id, title: 'Conversation principale' }),
      })
    ).json();
    assert.equal(t1.archived_at, null);
    assert.equal(t2.archived_at, null);

    // Archive thread t1 and rename t2
    const t1Arch = await (
      await fetch(`${base}/api/threads/${t1.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ archived: true }),
      })
    ).json();
    assert.equal(typeof t1Arch.archived_at, 'string');

    const t2Ren = await (
      await fetch(`${base}/api/threads/${t2.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: ' Montage final ' }),
      })
    ).json();
    assert.equal(t2Ren.title, 'Montage final');

    // Archive project p1
    const p1Arch = await (
      await fetch(`${base}/api/projects/${p1.project.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ archived: true, name: 'Ancien Projet (V1)' }),
      })
    ).json();
    assert.equal(typeof p1Arch.archived_at, 'string');
    assert.equal(p1Arch.name, 'Ancien Projet (V1)');

    // Verify GET /api/projects reflects archive state and thread counts
    const list = await (await fetch(`${base}/api/projects`)).json();
    const gotP1 = list.find((p) => p.id === p1.project.id);
    const gotP2 = list.find((p) => p.id === p2.project.id);
    assert.ok(gotP1.archived_at);
    assert.equal(gotP2.archived_at, null);
    assert.equal(gotP2.threadCount, 1);
    assert.equal(gotP2.archivedThreadCount, 1);
    assert.equal(typeof gotP2.lastActivityAt, 'string');

    // Unarchive project p1 and thread t1
    const p1Restored = await (
      await fetch(`${base}/api/projects/${p1.project.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ archived: false }),
      })
    ).json();
    assert.equal(p1Restored.archived_at, null);

    const t1Restored = await (
      await fetch(`${base}/api/threads/${t1.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ archived: false }),
      })
    ).json();
    assert.equal(t1Restored.archived_at, null);

    // Verify static UI serves theme toggle & archive hooks
    const indexHtml = await (await fetch(`${base}/`)).text();
    assert.match(indexHtml, /theme-toggle/);
    assert.match(indexHtml, /toggle-archived-projects/);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('loop-breaker: hashes full tool args (>240 chars) without false stops, and emits assistant message on real 5x identical loop', async () => {
  const { runTurn } = await import('../dist/orchestrator/agent.js');
  const { Db } = await import('../dist/orchestrator/db.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-loophash-'));
  const db = new Db(path.join(dir, 'app.db'));
  try {
    const pRoot = path.join(dir, 'p');
    fs.mkdirSync(path.join(pRoot, 'notes'), { recursive: true });
    fs.writeFileSync(
      path.join(pRoot, 'notes', 'shots.md'),
      'export const S1 = 1;\nconst place = STREET;\nexport const S2 = 2;\nconst place2 = STREET;\n',
    );
    const fsReg = new ToolRegistry(fsTools);
    const ctx = { projectId: 'p', projectRoot: pRoot, dataRoot: dir, skillDir: null, log: () => {} };
    const dup = await fsReg.run('edit_file', { path: 'notes/shots.md', edits: [{ oldText: 'STREET', newText: 'FRONT' }] }, ctx);
    assert.equal(dup.ok, false);
    assert.match(dup.summary, /matches at lines 2, 4/);

    db.createProject('p', 'p', pRoot);

    // Case 1: 6 failed calls that share a 300-char prefix in args, but differ at the end -> must NOT trigger 5x stop!
    const th1 = db.createThread('p', 't1');
    db.addMessage(th1.id, 'user', 'fix shots');
    let calls1 = 0;
    const longPrefix = 'A'.repeat(300);
    const reg1 = new ToolRegistry([
      {
        name: 'edit_file',
        description: 'e',
        policy: 'auto',
        schema: { type: 'object' },
        run: async (a) => (a.tail === 6 ? { ok: true, summary: 'ok' } : { ok: false, summary: 'oldText not found' }),
      },
      { name: 'git', description: 'g', policy: 'auto', schema: { type: 'object' }, run: async () => ({ ok: true, summary: 'ok' }) },
    ]);
    const prov1 = {
      id: 'x',
      label: 'x',
      model: 'm',
      chat: async () => {
        calls1++;
        if (calls1 <= 6) {
          return { text: '', toolCalls: [{ id: `c${calls1}`, name: 'edit_file', args: { prefix: longPrefix, tail: calls1 } }] };
        }
        return { text: 'Tout est corrigé.', toolCalls: [] };
      },
    };
    const config = { ...loadConfig(), maxSteps: 20, reviewMaxRounds: 0, approvalsMode: 'off', contextChars: 90_000 };
    await runTurn({ db, bus: { emit() {} }, config, registry: reg1, approvals: null, provider: () => prov1, reviewProvider: () => null }, th1.id, new AbortController().signal);
    assert.equal(calls1, 7, '6 distinct >240-char edit_file calls should not be killed at attempt 5');
    assert.equal(db.listMessages(th1.id).at(-1).content, 'Tout est corrigé.');

    // Case 2: 5 genuinely identical failing calls -> stops cleanly AND records an assistant message explaining why
    const th2 = db.createThread('p', 't2');
    db.addMessage(th2.id, 'user', 'loop');
    let calls2 = 0;
    const prov2 = {
      id: 'x',
      label: 'x',
      model: 'm',
      chat: async () => {
        calls2++;
        return { text: '', toolCalls: [{ id: `k${calls2}`, name: 'edit_file', args: { prefix: longPrefix, tail: 1 } }] };
      },
    };
    await runTurn({ db, bus: { emit() {} }, config, registry: reg1, approvals: null, provider: () => prov2, reviewProvider: () => null }, th2.id, new AbortController().signal);
    assert.equal(calls2, 5);
    const last2 = db.listMessages(th2.id).at(-1);
    assert.equal(last2.role, 'assistant');
    assert.match(last2.content, /Arrêt : l'outil "edit_file" a échoué 5 fois de suite/);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('codex provider: normalizes gpt 6.1 terra/sol, converts Responses payload + images/tools, and auto-refreshes OAuth on 401', async () => {
  const http = await import('node:http');
  const { codexProvider, normalizeCodexModel, toCodexResponsesPayload } = await import('../dist/orchestrator/providers/codex.js');
  const { Db } = await import('../dist/orchestrator/db.js');
  const { providerConfig, reviewProviderConfig } = await import('../dist/orchestrator/providers/index.js');

  assert.deepEqual(normalizeCodexModel('gpt 6.1 terra'), { model: 'gpt-6.1-terra', effort: 'medium' });
  assert.deepEqual(normalizeCodexModel('GPT 6.1 Sol:low'), { model: 'gpt-6.1-sol', effort: 'low' });

  const converted = toCodexResponsesPayload(
    [
      { role: 'system', content: 'System rule' },
      { role: 'user', content: 'Look at this', images: [{ mime: 'image/png', data: 'AAAA' }] },
      { role: 'assistant', content: 'Checking', toolCalls: [{ id: 'call_1', name: 'read_file', args: { path: 'a.ts' } }] },
      { role: 'tool', toolCallId: 'call_1', name: 'read_file', content: 'ok\n1| const x = 1;' },
    ],
    [{ type: 'function', function: { name: 'read_file', description: 'Read', parameters: { type: 'object' } } }],
    'gpt 6.1 terra',
  );
  assert.equal(converted.model, 'gpt-6.1-terra');
  assert.equal(converted.instructions, 'System rule');
  assert.equal(converted.tools[0].name, 'read_file');
  assert.equal(converted.input[0].content[1].type, 'input_image');
  assert.equal(converted.input[2].type, 'function_call');
  assert.equal(converted.input[3].type, 'function_call_output');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-codex-'));
  const authPath = path.join(dir, 'auth.json');
  fs.writeFileSync(
    authPath,
    JSON.stringify({
      auth_mode: 'chatgpt',
      tokens: { access_token: 'stale-token', refresh_token: 'ref-123', account_id: 'acc_42' },
    }),
  );

  let responsesHits = 0;
  let refreshHits = 0;
  const srv = http.createServer(async (req, res) => {
    if (req.url === '/oauth/token') {
      refreshHits++;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ access_token: 'fresh-token', refresh_token: 'ref-456' }));
      return;
    }
    if (req.url === '/responses') {
      responsesHits++;
      if (req.headers.authorization === 'Bearer stale-token') {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'expired' }));
        return;
      }
      assert.equal(req.headers.authorization, 'Bearer fresh-token');
      assert.equal(req.headers['chatgpt-account-id'], 'acc_42');
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'Salut ' })}\n\n`);
      res.write(
        `data: ${JSON.stringify({
          type: 'response.output_item.done',
          item: { type: 'function_call', call_id: 'c_99', name: 'repo_map', arguments: '{"maxFiles":10}' },
        })}\n\n`,
      );
      res.write(`data: ${JSON.stringify({ type: 'response.completed', response: { status: 'completed' } })}\n\n`);
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const db = new Db(path.join(dir, 'app.db'));
  try {
    const prov = codexProvider({
      baseURL: `http://127.0.0.1:${port}`,
      oauthTokenUrl: `http://127.0.0.1:${port}/oauth/token`,
      authPath,
      model: 'gpt 6.1 terra',
    });
    let streamed = '';
    const out = await prov.chat({
      messages: [{ role: 'user', content: 'Go' }],
      tools: [],
      onText: (d) => (streamed += d),
    });
    assert.equal(refreshHits, 1, '401 triggers OAuth refresh');
    assert.equal(responsesHits, 2);
    assert.equal(streamed, 'Salut ');
    assert.equal(out.text, 'Salut ');
    assert.deepEqual(out.toolCalls, [{ id: 'c_99', name: 'repo_map', args: { maxFiles: 10 } }]);
    const savedAuth = JSON.parse(fs.readFileSync(authPath, 'utf8'));
    assert.equal(savedAuth.tokens.access_token, 'fresh-token');

    // Verify DB codex settings override differing .env provider cleanly
    db.setSetting('provider', 'codex');
    db.setSetting('model', 'gpt-6.1-terra');
    db.setSetting('reviewProvider', 'codex');
    db.setSetting('reviewModel', 'gpt-6.1-sol');
    assert.equal(providerConfig(db).provider, 'codex');
    assert.equal(providerConfig(db).model, 'gpt-6.1-terra');
    assert.equal(reviewProviderConfig(db).provider, 'codex');
    assert.equal(reviewProviderConfig(db).model, 'gpt-6.1-sol');
  } finally {
    db.close();
    await new Promise((r) => srv.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('agy provider + per-project models: live CLI model parsing, mock agy CLI (tools, images & auth fast-fail), and isolated project overrides', async () => {
  const {
    agyProvider,
    normalizeAgyModel,
    parseAgyModelsOutput,
    providerConfig,
    reviewProviderConfig,
  } = await import('../dist/orchestrator/providers/index.js');
  const { createApp } = await import('../dist/orchestrator/main.js');
  const { loadConfig } = await import('../dist/orchestrator/config.js');

  // 1. Model normalization + canonical IDs + live `agy models` stdout parsing
  assert.equal(normalizeAgyModel('3.8 flash medium'), 'gemini-3.8-flash-medium');
  assert.equal(normalizeAgyModel('carbon low'), 'gemini-4-carbon-low');
  assert.equal(normalizeAgyModel('aragon low'), 'gemini-4-argon-low');
  assert.equal(normalizeAgyModel('claude-sonnet-4-6'), 'claude-sonnet-4-6');
  assert.equal(normalizeAgyModel('claude-opus-4-6-thinking'), 'claude-opus-4-6-thinking');
  assert.equal(normalizeAgyModel('gpt-oss-120b-medium'), 'gpt-oss-120b-medium');

  const parsedAgy = parseAgyModelsOutput(
    [
      'Fetching available models...',
      'gemini-3.8-flash-high\tGemini 3.8 Flash (High)',
      'gemini-3.8-flash-medium\tGemini 3.8 Flash (Medium)',
      'gemini-3.8-flash-low      Gemini 3.8 Flash (Low)',
      'claude-sonnet-4-6\tClaude Sonnet 4.6 (Thinking)',
      'claude-opus-4-6-thinking  Claude Opus 4.6 (Thinking)',
      'gpt-oss-120b-medium\tGPT-OSS 120B (Medium)',
    ].join('\n'),
  );
  assert.deepEqual(
    parsedAgy.map((m) => m.id),
    [
      'gemini-3.8-flash-high',
      'gemini-3.8-flash-medium',
      'gemini-3.8-flash-low',
      'claude-sonnet-4-6',
      'claude-opus-4-6-thinking',
      'gpt-oss-120b-medium',
    ],
  );

  // 2. Mock agy binary: test structured tool calls, reviewer image streaming, and instant auth-prompt abort
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-agy-test-'));
  const fakeAgy = path.join(dir, 'fake-agy');
  fs.writeFileSync(
    fakeAgy,
    `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const modelIdx = args.indexOf('--model');
const model = modelIdx >= 0 ? args[modelIdx + 1] : 'unknown';
const hasSchema = args.includes('--json-schema');
const printArg = args.find((a) => a.startsWith('--print=')) || '';
const prompt = printArg.slice('--print='.length);
if (process.env.FAKE_AGY_UNAUTH === '1') {
  process.stdout.write('Authentication required. Please visit the URL to log in:\\nhttps://accounts.google.com/...\\n');
  setTimeout(() => process.exit(1), 30000);
} else if (hasSchema) {
  const out = {
    event: 'result',
    result: {
      status: 'SUCCESS',
      response: JSON.stringify({ text: 'Plan prêt (' + model + ')', toolCalls: [{ name: 'whatif_run', argsJson: '{"step":"stills"}' }] }),
      structured_output: { text: 'Plan prêt (' + model + ')', toolCalls: [{ name: 'whatif_run', argsJson: '{"step":"stills"}' }] },
      usage: { total_tokens: 42 },
    },
  };
  process.stdout.write(JSON.stringify(out) + '\\n');
} else {
  const imgMatch = prompt.match(/attached_1\\.png/);
  const imgExists = imgMatch ? fs.existsSync(require('node:path').join(process.cwd(), 'attached_1.png')) : false;
  process.stdout.write(JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: '{"pass":true,' } }) + '\\n');
  const finalJson = JSON.stringify({ pass: true, summary: 'Image vue=' + imgExists + ' via ' + model, issues: [] });
  process.stdout.write(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: finalJson } }) + '\\n');
}
`,
    { mode: 0o755 },
  );

  const app = createApp({
    ...loadConfig(),
    dataRoot: dir,
    projectsDir: path.join(dir, 'projects'),
    dbPath: path.join(dir, 'app.db'),
    skillDir: null,
    allowUnauthenticatedLocal: true,
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // Agent call with tools
    const agentProv = agyProvider({ model: 'aragon low', agyBin: fakeAgy });
    assert.equal(agentProv.model, 'gemini-4-argon-low');
    const agentRes = await agentProv.chat({
      messages: [{ role: 'user', content: 'Lance stills' }],
      tools: [{ type: 'function', function: { name: 'whatif_run', description: 'run', parameters: { type: 'object' } } }],
    });
    assert.equal(agentRes.text, 'Plan prêt (gemini-4-argon-low)');
    assert.equal(agentRes.toolCalls.length, 1);
    assert.equal(agentRes.toolCalls[0].name, 'whatif_run');
    assert.deepEqual(agentRes.toolCalls[0].args, { step: 'stills' });

    // Reviewer call with image attachment and no tools
    const revProv = agyProvider({ model: 'carbon medium', agyBin: fakeAgy });
    let streamed = '';
    const revRes = await revProv.chat({
      messages: [{ role: 'user', content: 'Vérifie la planche', images: [{ mime: 'image/png', data: Buffer.from('PNGDATA').toString('base64') }] }],
      tools: [],
      onText: (d) => (streamed += d),
    });
    assert.ok(streamed.includes('{"pass":true,'));
    assert.match(revRes.text, /Image vue=true via gemini-4-carbon-medium/);

    // Fast fail (<1.5s, never waiting 30s) when agy asks for interactive login
    const unauthProv = agyProvider({ model: '3.8 flash medium', agyBin: fakeAgy, env: { FAKE_AGY_UNAUTH: '1' } });
    const t0 = Date.now();
    await assert.rejects(
      () => unauthProv.chat({ messages: [{ role: 'user', content: 'hi' }], tools: [] }),
      /Session Google Antigravity \(agy\) non connectée/,
    );
    assert.ok(Date.now() - t0 < 3000, 'kills unauthenticated agy prompt immediately without hanging');

    // 3. Per-project concurrent model configuration via HTTP API
    await fetch(`${base}/api/settings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'codex',
        model: 'gpt-6.1-terra',
        reviewProvider: 'codex',
        reviewModel: 'gpt-6.1-sol',
      }),
    });

    const pCodexRes = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Projet Codex' }),
    });
    const { project: pCodex } = await pCodexRes.json();
    assert.equal(pCodex.effectiveModel.provider, 'codex');
    assert.equal(pCodex.effectiveModel.model, 'gpt-6.1-terra');
    assert.equal(pCodex.effectiveModel.reviewModel, 'gpt-6.1-sol');

    const pAgyRes = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Projet AGY',
        provider: 'agy',
        model: 'gemini-4-carbon-low',
        reviewProvider: 'agy',
        reviewModel: 'gemini-4-argon-medium',
      }),
    });
    const { project: pAgy } = await pAgyRes.json();
    assert.equal(pAgy.effectiveModel.provider, 'agy');
    assert.equal(pAgy.effectiveModel.model, 'gemini-4-carbon-low');
    assert.equal(pAgy.effectiveModel.reviewProvider, 'agy');
    assert.equal(pAgy.effectiveModel.reviewModel, 'gemini-4-argon-medium');

    // Verify DB-level resolution stays isolated across both projects simultaneously
    assert.equal(providerConfig(app.db, app.db.getProject(pCodex.id)).provider, 'codex');
    assert.equal(providerConfig(app.db, app.db.getProject(pCodex.id)).model, 'gpt-6.1-terra');
    assert.equal(providerConfig(app.db, app.db.getProject(pAgy.id)).provider, 'agy');
    assert.equal(providerConfig(app.db, app.db.getProject(pAgy.id)).model, 'gemini-4-carbon-low');
    assert.equal(reviewProviderConfig(app.db, app.db.getProject(pAgy.id)).model, 'gemini-4-argon-medium');

    // Patching project back to null resets to global default
    const resetRes = await fetch(`${base}/api/projects/${pAgy.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: null, model: null, reviewProvider: null, reviewModel: null }),
    });
    const resetProj = await resetRes.json();
    assert.equal(resetProj.effectiveModel.provider, 'codex');
    assert.equal(resetProj.effectiveModel.model, 'gpt-6.1-terra');
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('live model discovery & .env custom API: queries agy CLI, Codex models, and OpenAI /models + preserves .env provider alongside codex/agy', async () => {
  const http = await import('node:http');
  const {
    clearModelDiscoveryCache,
    discoverProviderModels,
    getEnvProviderSummary,
    getProviderPresets,
    providerConfig,
    reviewProviderConfig,
  } = await import('../dist/orchestrator/providers/index.js');
  const { createApp } = await import('../dist/orchestrator/main.js');
  const { loadConfig } = await import('../dist/orchestrator/config.js');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-live-models-'));
  const fakeAgy = path.join(dir, 'fake-agy');
  fs.writeFileSync(
    fakeAgy,
    `#!/usr/bin/env node
if (process.argv.includes('models')) {
  process.stdout.write([
    'gemini-3.8-flash-high     Gemini 3.8 Flash (High)',
    'gemini-3.8-flash-medium   Gemini 3.8 Flash (Medium)',
    'gemini-3.8-flash-low      Gemini 3.8 Flash (Low)',
    'claude-sonnet-4-6         Claude Sonnet 4.6 (Thinking)',
    'claude-opus-4-6-thinking  Claude Opus 4.6 (Thinking)',
    'gpt-oss-120b-medium       GPT-OSS 120B (Medium)',
  ].join('\\n') + '\\n');
  process.exit(0);
}
process.exit(1);
`,
    { mode: 0o755 },
  );

  // Mock Codex cache + auth + custom OpenAI-compatible API server (like river.ai)
  const codexDir = path.join(dir, 'codex');
  fs.mkdirSync(codexDir, { recursive: true });
  const codexAuth = path.join(codexDir, 'auth.json');
  fs.writeFileSync(codexAuth, JSON.stringify({ tokens: { access_token: 'codex-tok', account_id: 'acc_1' } }));

  let customApiAuthHeader = '';
  const apiSrv = http.createServer((req, res) => {
    if (req.url?.startsWith('/v1/models')) {
      customApiAuthHeader = req.headers.authorization || '';
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          object: 'list',
          data: [
            { id: 'GLM-5.3' },
            { id: 'deepseek-ai/DeepSeek-V4.1-Flash-1017' },
            { id: 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4' },
            { id: 'moonshotai/Kimi-K3.1-Pro' },
            { id: 'text-embedding-3-small' }, // should be filtered out
          ],
        }),
      );
      return;
    }
    if (req.url?.startsWith('/codex/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          models: [
            { slug: 'gpt-6-astra', display_name: 'GPT-6-Astra', visibility: 'list', input_modalities: ['text', 'image'] },
            { slug: 'gpt-6.1-terra', display_name: 'GPT-6.1 Terra', visibility: 'list', input_modalities: ['text', 'image'] },
            { slug: 'gpt-6-sol', display_name: 'GPT-6-Sol', visibility: 'list', input_modalities: ['text', 'image'] },
            { slug: 'codex-auto-review', display_name: 'Internal Helper', visibility: 'hide', input_modalities: ['text'] },
          ],
        }),
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => apiSrv.listen(0, '127.0.0.1', r));
  const apiPort = apiSrv.address().port;

  const savedEnv = {
    WHATIF_PROVIDER: process.env.WHATIF_PROVIDER,
    WHATIF_BASE_URL: process.env.WHATIF_BASE_URL,
    WHATIF_MODEL: process.env.WHATIF_MODEL,
    WHATIF_API_KEY: process.env.WHATIF_API_KEY,
    WHATIF_REVIEW_PROVIDER: process.env.WHATIF_REVIEW_PROVIDER,
    WHATIF_REVIEW_BASE_URL: process.env.WHATIF_REVIEW_BASE_URL,
    WHATIF_REVIEW_MODEL: process.env.WHATIF_REVIEW_MODEL,
    WHATIF_REVIEW_API_KEY: process.env.WHATIF_REVIEW_API_KEY,
    WHATIF_AGY_BIN: process.env.WHATIF_AGY_BIN,
    WHATIF_CODEX_AUTH: process.env.WHATIF_CODEX_AUTH,
  };

  process.env.WHATIF_PROVIDER = 'openai';
  process.env.WHATIF_BASE_URL = `http://127.0.0.1:${apiPort}/v1`;
  process.env.WHATIF_MODEL = 'deepseek-ai/DeepSeek-V4.1-Flash-1017';
  process.env.WHATIF_API_KEY = 'sk-river-secret';
  process.env.WHATIF_REVIEW_PROVIDER = 'openai';
  process.env.WHATIF_REVIEW_BASE_URL = `http://127.0.0.1:${apiPort}/v1`;
  process.env.WHATIF_REVIEW_MODEL = 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4';
  process.env.WHATIF_REVIEW_API_KEY = 'sk-river-secret';
  process.env.WHATIF_AGY_BIN = fakeAgy;
  process.env.WHATIF_CODEX_AUTH = codexAuth;

  clearModelDiscoveryCache();
  const app = createApp({
    ...loadConfig(),
    dataRoot: dir,
    projectsDir: path.join(dir, 'projects'),
    dbPath: path.join(dir, 'app.db'),
    skillDir: null,
    allowUnauthenticatedLocal: true,
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const appBase = `http://127.0.0.1:${app.server.address().port}`;

  try {
    // 1. `.env` custom provider appears as first-class `env` preset
    const envSummary = getEnvProviderSummary();
    assert.equal(envSummary.available, true);
    assert.ok('env' in getProviderPresets(), 'presets expose env custom API provider');

    // 2. Live discovery via HTTP `/api/models` for agy, env, and codex
    const agyRes = await (await fetch(`${appBase}/api/models?provider=agy&refresh=1`)).json();
    assert.equal(agyRes.source, 'live');
    assert.deepEqual(
      agyRes.models.map((m) => m.id),
      [
        'gemini-3.8-flash-high',
        'gemini-3.8-flash-medium',
        'gemini-3.8-flash-low',
        'claude-sonnet-4-6',
        'claude-opus-4-6-thinking',
        'gpt-oss-120b-medium',
      ],
    );
    assert.equal(agyRes.defaultAgentModel, 'gemini-3.8-flash-medium');
    assert.equal(agyRes.defaultReviewerModel, 'claude-sonnet-4-6');

    const envRes = await (await fetch(`${appBase}/api/models?provider=env&refresh=1`)).json();
    assert.equal(envRes.source, 'live');
    assert.equal(customApiAuthHeader, 'Bearer sk-river-secret');
    assert.ok(envRes.models.some((m) => m.id === 'moonshotai/Kimi-K3.1-Pro'), 'discovers all chat models on custom API');
    assert.ok(!envRes.models.some((m) => m.id === 'text-embedding-3-small'), 'filters out embedding models');
    assert.equal(envRes.defaultAgentModel, 'deepseek-ai/DeepSeek-V4.1-Flash-1017');
    assert.equal(envRes.defaultReviewerModel, 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4');

    const codexRes = await discoverProviderModels(app.db, {
      provider: 'codex',
      baseURL: `http://127.0.0.1:${apiPort}/codex`,
      codexAuthPath: codexAuth,
      forceRefresh: true,
    });
    assert.equal(codexRes.source, 'live');
    assert.deepEqual(
      codexRes.models.map((m) => m.id),
      ['gpt-6-astra', 'gpt-6.1-terra', 'gpt-6-sol'],
      'filters out visibility:hide codex-auto-review and returns real subscription models',
    );

    // 3. Even when global DB settings are switched to `agy`, a project selecting `env` (or switching back to `env`)
    // preserves `.env` baseURL, API key, Agent model, and Reviewer model!
    await fetch(`${appBase}/api/settings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'agy',
        model: 'gemini-3.8-flash-medium',
        reviewProvider: 'agy',
        reviewModel: 'claude-sonnet-4-6',
      }),
    });

    const pEnvRes = await fetch(`${appBase}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Projet River Env',
        provider: 'env',
        model: 'moonshotai/Kimi-K3.1-Pro',
        reviewProvider: 'env',
        reviewModel: 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4',
      }),
    });
    const { project: pEnv } = await pEnvRes.json();
    const pEnvDb = app.db.getProject(pEnv.id);
    const effAgent = providerConfig(app.db, pEnvDb);
    const effRev = reviewProviderConfig(app.db, pEnvDb);
    assert.equal(effAgent.provider, 'env');
    assert.equal(effAgent.baseURL, `http://127.0.0.1:${apiPort}/v1`);
    assert.equal(effAgent.apiKey, 'sk-river-secret');
    assert.equal(effAgent.model, 'moonshotai/Kimi-K3.1-Pro');
    assert.equal(effRev.provider, 'env');
    assert.equal(effRev.apiKey, 'sk-river-secret');
    assert.equal(effRev.model, 'nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4');
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await app.close();
    await new Promise((r) => apiSrv.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('reliability & speed fixes: image deduplication, targeted layoutReport, layout skips expensiveFails, SSE retry, SIGTERM cleanup', async () => {
  const { buildMessages } = await import('../dist/orchestrator/context.js');
  const { layoutReport } = await import('../dist/orchestrator/layout.js');
  const { openAIProvider } = await import('../dist/orchestrator/providers/openai.js');
  const { exec } = await import('../dist/tools/exec.js');
  const { runTurn } = await import('../dist/orchestrator/agent.js');
  const { Db } = await import('../dist/orchestrator/db.js');
  const { ToolRegistry } = await import('../dist/tools/index.js');
  const { loadConfig } = await import('../dist/orchestrator/config.js');
  const http = await import('node:http');
  const { execFileSync } = await import('node:child_process');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-rel-'));
  let sseSrv = null;
  try {
    // 1. Historical mutable PNG deduplication in buildMessages: only newest turn attaches S8.png
    const boardDir = path.join(dir, 'out', 'ep', 'board');
    fs.mkdirSync(boardDir, { recursive: true });
    // Create S28.png (blank black = fails layoutReport) and S63.png (balanced drawing across left & right halves = passes)
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=320x180', '-frames:v', '1', path.join(boardDir, 'S28.png')]);
    execFileSync('ffmpeg', [
      '-y', '-v', 'error', '-f', 'lavfi',
      '-i', 'color=c=black:s=320x180,drawbox=x=30:y=30:w=110:h=110:color=white:t=fill,drawbox=x=180:y=30:w=110:h=110:color=yellow:t=fill',
      '-frames:v', '1',
      path.join(boardDir, 'S63.png'),
    ]);

    const history = [
      { id: 1, thread_id: 't1', role: 'user', content: 'Ancien rendu S63', payload: JSON.stringify({ images: ['out/ep/board/S63.png'] }), created_at: '2026-11-11T00:01:00Z' },
      { id: 2, thread_id: 't1', role: 'assistant', content: 'Je corrige S63', payload: null, created_at: '2026-11-11T00:02:00Z' },
      { id: 3, thread_id: 't1', role: 'user', content: 'Nouveau rendu S63', payload: JSON.stringify({ images: ['out/ep/board/S63.png'] }), created_at: '2026-11-11T00:03:00Z' },
    ];
    const msgs = buildMessages({ projectRoot: dir, history, maxChars: 90_000 });
    const userMsgs = msgs.filter((m) => m.role === 'user');
    assert.equal(userMsgs.length, 2);
    assert.equal(userMsgs[0].images?.length ?? 0, 0, 'older turn must not re-attach overwritten S63.png');
    assert.match(userMsgs[0].content, /attachés uniquement au message le plus récent/);
    assert.equal(userMsgs[1].images?.length ?? 0, 1, 'newest turn attaches current S63.png');

    // 2. Targeted layoutReport(dir, ['S63']) ignores un-regenerated S28.png, while full layoutReport(dir) flags S28
    const targetedLayout = await layoutReport(boardDir, ['S63']);
    assert.ok(!targetedLayout.includes('EMPTY:'), `targeted S63 check should pass, got: ${targetedLayout}`);
    const fullLayout = await layoutReport(boardDir);
    assert.match(fullLayout, /FAILED_SHOTS:\s*S28/);

    // 3. runTurn: 4 layout/ink checks ("FAILED_SHOTS: S...") on different shots do NOT trigger expensiveFails
    const db = new Db(path.join(dir, 'app.db'));
    db.createProject('lay-test', 'LayTest', dir);
    const thread = db.createThread('lay-test', 'Run');
    db.addMessage(thread.id, 'user', 'Go');
    let stillsCount = 0;
    const reg = new ToolRegistry([
      {
        name: 'whatif_run',
        description: 'mock pipeline',
        policy: 'auto',
        schema: { type: 'object' },
        async run(input) {
          stillsCount++;
          const shot = input.args?.[0] ?? `S${stillsCount}`;
          if (stillsCount <= 4) {
            return {
              ok: false,
              summary: `layout (measured on the stills):\nEMPTY: ${shot} leaves the right half dead\nFAILED_SHOTS: ${shot}\nOne or more shots failed the layout/ink check (see EMPTY above)`,
            };
          }
          return { ok: true, summary: 'all stills balanced' };
        },
      },
      { name: 'git', description: 'g', policy: 'auto', schema: { type: 'object' }, run: async () => ({ ok: true, summary: 'ok' }) },
    ]);
    let llmCalls = 0;
    const fakeProv = {
      id: 'fake',
      label: 'fake',
      model: 'fake',
      async chat() {
        llmCalls++;
        if (llmCalls <= 5) {
          return {
            text: '',
            toolCalls: [{ id: `c${llmCalls}`, name: 'whatif_run', args: { episode: 'ep', step: 'stills', args: [`S${llmCalls}`] } }],
            finishReason: 'tool_calls',
          };
        }
        return { text: 'Épisode terminé sans faux arrêt !', toolCalls: [], finishReason: 'stop' };
      },
    };
    const config = { ...loadConfig(), maxSteps: 12, reviewMaxRounds: 0, approvalsMode: 'off', contextChars: 60_000 };
    await runTurn(
      {
        db,
        bus: { emit() {} },
        config,
        registry: reg,
        approvals: null,
        provider: () => fakeProv,
        reviewProvider: () => null,
      },
      thread.id,
      new AbortController().signal,
    );
    assert.equal(stillsCount, 5, '4 FAILED_SHOTS layout warnings did not kill the turn via expensiveFails');
    const finalMsgs = db.listMessages(thread.id);
    assert.equal(finalMsgs.at(-1).content, 'Épisode terminé sans faux arrêt !');
    db.close();

    // 4. openAIProvider retries transient in-stream SSE error ("Inference is temporarily unavailable. Please retry.")
    let sseHits = 0;
    sseSrv = http.createServer((_req, res) => {
      sseHits++;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (sseHits === 1) {
        res.end('data: {"error":{"message":"Inference is temporarily unavailable. Please retry."}}\n\n');
        return;
      }
      res.write('data: {"choices":[{"delta":{"content":"Reprise SSE OK"},"finish_reason":null}]}\n\n');
      res.write('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n');
      res.end('data: [DONE]\n\n');
    });
    await new Promise((r) => sseSrv.listen(0, '127.0.0.1', r));
    const ssePort = sseSrv.address().port;
    const oai = openAIProvider({
      baseURL: `http://127.0.0.1:${ssePort}/v1`,
      apiKey: 'test',
      model: 'deepseek-ai/DeepSeek-V4.1-Flash-1017',
      sseRetryBaseMs: 15,
    });
    const sseRes = await oai.chat({ messages: [{ role: 'user', content: 'ping' }], tools: [] });
    assert.equal(sseHits, 2, 'retried after transient SSE error');
    assert.equal(sseRes.text, 'Reprise SSE OK');

    // 5. exec sends SIGTERM before SIGKILL so child processes can tear down external resources (e.g. Modal app)
    const cleanupMarker = path.join(dir, 'sigterm_cleaned.txt');
    const ac = new AbortController();
    const safety = setTimeout(() => ac.abort(), 3_000);
    await exec(
      [
        process.execPath,
        '-e',
        `const fs = require('node:fs'); process.on('SIGTERM', () => { fs.writeFileSync(${JSON.stringify(cleanupMarker)}, 'cleaned'); process.exit(143); }); console.log('READY'); setInterval(() => {}, 1000);`,
      ],
      {
        cwd: dir,
        timeoutMs: 5_000,
        signal: ac.signal,
        onLine: (line) => {
          if (line.trim() === 'READY') ac.abort();
        },
      },
    );
    clearTimeout(safety);
    assert.equal(fs.readFileSync(cleanupMarker, 'utf8'), 'cleaned', 'child received SIGTERM and ran cleanup handler');
  } finally {
    if (sseSrv) await new Promise((r) => sseSrv.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('CSRF Origin: the configured public tunnel origin passes, while an unlisted origin stays blocked', async () => {
  const previous = process.env.WHATIF_ALLOWED_ORIGINS;
  process.env.WHATIF_ALLOWED_ORIGINS = 'https://chart-llc-intense-pay.trycloudflare.com';
  const { dir, app } = tmpApp();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    const allowed = await fetch(`${base}/api/health`, { headers: { origin: 'https://chart-llc-intense-pay.trycloudflare.com' } });
    assert.equal(allowed.status, 200);
    const denied = await fetch(`${base}/api/health`, { headers: { origin: 'https://evil.example' } });
    assert.equal(denied.status, 403);
    assert.deepEqual(await denied.json(), { error: 'cross-origin request blocked' });
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
    if (previous === undefined) delete process.env.WHATIF_ALLOWED_ORIGINS;
    else process.env.WHATIF_ALLOWED_ORIGINS = previous;
  }
});


test('security hardening (C1-C4): malformed URL 400, CSRF Origin 403, .env block, Range 416/206, C2 path normalization, symlink escape, shell policy, SSR VM sandbox & API key origin guard', async () => {
  const http = await import('node:http');
  const { dir, app } = tmpApp();
  app.db.setSetting('provider', 'mock');
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const port = app.server.address().port;
  const base = `http://127.0.0.1:${port}`;
  try {
    // 1. C1: malformed percent-encoding returns 400 instead of crashing the HTTP server
    const badStatus = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: '/%E0%A4%A', method: 'GET' }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(badStatus, 400);
    // Server is still alive right after malformed URL
    assert.equal((await fetch(`${base}/api/health`)).status, 200);

    // 2. Cross-origin CSRF & Host rebinding blocked on /api/*
    const csrfRes = await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: JSON.stringify({ model: 'pwned' }),
    });
    assert.equal(csrfRes.status, 403);

    // 3. /api/file blocks .env & handles suffix / out-of-bounds Range headers cleanly
    const created = await (
      await fetch(`${base}/api/projects`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'secproj' }),
      })
    ).json();
    const pid = created.project.id;
    const proot = created.project.root;
    fs.writeFileSync(path.join(proot, '.env'), 'SECRET_KEY=topsecret\n');
    fs.mkdirSync(path.join(proot, 'out'), { recursive: true });
    fs.writeFileSync(path.join(proot, 'out', 'sample.bin'), '0123456789');

    assert.equal((await fetch(`${base}/api/file?project=${pid}&path=.env`)).status, 403);
    assert.equal(
      (await fetch(`${base}/api/file?project=${pid}&path=out/sample.bin`, { headers: { range: 'bytes=999-' } })).status,
      416,
    );
    const suffixRes = await fetch(`${base}/api/file?project=${pid}&path=out/sample.bin`, { headers: { range: 'bytes=-4' } });
    assert.equal(suffixRes.status, 206);
    assert.equal(await suffixRes.text(), '6789');

    // 4. C2: write_file normalizes ../ segments before checking WRITABLE_PATHS, read_file blocks .env, safeJoin blocks symlinks
    const registry = defaultRegistry();
    const ctx = { projectId: pid, projectRoot: proot, dataRoot: dir, skillDir: null, log: () => {} };
    const dotGitEscape = await registry.run('write_file', { path: 'src/episodes/../../.git/config', content: 'x' }, ctx);
    assert.equal(dotGitEscape.ok, false);
    const engineEscape = await registry.run('write_file', { path: 'src/episodes/../engine/hack.ts', content: 'x' }, ctx);
    assert.equal(engineEscape.ok, false);
    const envRead = await registry.run('read_file', { path: '.env' }, ctx);
    assert.equal(envRead.ok, false);

    const outsideFile = path.join(os.tmpdir(), `whatif-outside-${Date.now()}.txt`);
    fs.writeFileSync(outsideFile, 'outside-secret');
    try {
      fs.mkdirSync(path.join(proot, 'src', 'episodes', 'sym'), { recursive: true });
      fs.symlinkSync(outsideFile, path.join(proot, 'src', 'episodes', 'sym', 'escape.ts'));
      const symRead = await registry.run('read_file', { path: 'src/episodes/sym/escape.ts' }, ctx);
      assert.equal(symRead.ok, false);
    } finally {
      fs.rmSync(outsideFile, { force: true });
    }

    // 5. Shell policy blocks npx prefix spoofing, ffmpeg file:/network protocols, python out/ scripts, and git -c
    const { checkCommand } = await import('../dist/tools/shell-policy.js');
    assert.equal(checkCommand('npx tsc-evil').ok, false);
    assert.equal(checkCommand('npx tsc --noEmit').ok, true);
    assert.equal(checkCommand('ffmpeg -i file:/etc/passwd out/x.mp4').ok, false);
    assert.equal(checkCommand('python3 out/evil.py').ok, false);
    assert.equal(checkCommand('git -c core.sshCommand=evil status').ok, false);

    // 7. C4: isAllowedCodexBase & discoverProviderModels origin check prevent credential exfiltration
    const { isAllowedCodexBase, discoverProviderModels } = await import('../dist/orchestrator/providers/index.js');
    assert.equal(isAllowedCodexBase('https://chatgpt.com/backend-api/codex'), true);
    assert.equal(isAllowedCodexBase('http://127.0.0.1:8123/codex'), true);
    assert.equal(isAllowedCodexBase('https://evil.example/?chatgpt.com'), false);
    assert.equal(isAllowedCodexBase('https://chatgpt.com.evil.example/v1'), false);

    let leakedAuthHeader = null;
    const spySrv = http.createServer((req, res) => {
      leakedAuthHeader = req.headers.authorization ?? null;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'spy-model' }] }));
    });
    await new Promise((r) => spySrv.listen(0, '127.0.0.1', r));
    const spyPort = spySrv.address().port;
    try {
      app.db.setSetting('provider', 'openai');
      app.db.setSetting('apiKey', 'sk-super-secret-stored-key');
      app.db.setSetting('baseURL', 'https://api.openai.com/v1');
      await discoverProviderModels(app.db, {
        provider: 'openai',
        baseURL: `http://127.0.0.1:${spyPort}/v1`,
        forceRefresh: true,
        env: {},
      });
      assert.equal(leakedAuthHeader, null, 'stored DB apiKey must NOT be sent to an untrusted overrideBaseURL');
    } finally {
      await new Promise((r) => spySrv.close(r));
    }

    // 8. Context buildMessages repairs orphan tool_calls, and Bus coalesces assistant_delta without evicting tool_call
    const { buildMessages } = await import('../dist/orchestrator/context.js');
    const { Bus } = await import('../dist/orchestrator/bus.js');
    const th = app.db.createThread(pid, 'orphan');
    app.db.addMessage(th.id, 'user', 'bonjour');
    app.db.addMessage(th.id, 'assistant', '', { toolCalls: [{ id: 'tc_orphan', name: 'read_file', args: { path: 'PROJECT.md' } }] });
    app.db.addMessage(th.id, 'user', 'relance');
    const built = buildMessages({ projectRoot: proot, history: app.db.listMessages(th.id), maxChars: 120_000 });
    assert.ok(
      built.some((m) => m.role === 'tool' && m.toolCallId === 'tc_orphan'),
      'orphan assistant.toolCalls receives a synthetic error tool message so OpenAI/Anthropic never 400',
    );

    const bus = new Bus();
    bus.emit(th.id, 'tool_call', { id: 'tc1', name: 'read_file' });
    for (let i = 0; i < 600; i++) bus.emit(th.id, 'assistant_delta', { text: 'a' });
    const replayed = bus.replay(th.id, 0);
    assert.equal(replayed[0].type, 'tool_call', 'coalesced assistant_delta stream never evicts earlier tool_call events');
    assert.equal(replayed[1].data.text.length, 600);
    assert.equal(bus.replay(th.id, replayed[0].seq).length, 1, 'replay(afterSeq) returns only newer events');
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('providers.json multi-provider & multi-model catalog: JSONC parsing, $ENV keys, hot-reload, concurrent OpenAI/Anthropic routing & secret isolation', async () => {
  const http = await import('node:http');
  const {
    clearModelDiscoveryCache,
    clearProvidersCatalogCache,
    providerConfig,
    resolveCatalogFilePaths,
    resolveProvider,
    resolveReviewProvider,
    reviewProviderConfig,
  } = await import('../dist/orchestrator/providers/index.js');
  const { checkCommand } = await import('../dist/tools/shell-policy.js');
  const { walk } = await import('../dist/tools/paths.js');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-catalog-'));
  // Empty WHATIF_PROVIDERS_FILE (as passed by docker-compose `${WHATIF_PROVIDERS_FILE:-}`) must still resolve default paths
  assert.deepEqual(resolveCatalogFilePaths({ WHATIF_PROVIDERS_FILE: '' }, dir), [path.join(dir, 'providers.json')]);
  assert.deepEqual(resolveCatalogFilePaths({ WHATIF_PROVIDERS_FILE: 'none' }, dir), []);
  const seenRequests = [];

  const mockGateway = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    seenRequests.push({
      url: req.url,
      auth: req.headers.authorization || '',
      xApiKey: req.headers['x-api-key'] || '',
      body: body ? JSON.parse(body) : null,
    });

    if (req.url === '/proxy/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'live-discovered-vl' }, { id: 'text-embedding-3-large' }] }));
      return;
    }
    if (req.url === '/or/v1/chat/completions') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('data: {"choices":[{"delta":{"content":"Réponse OpenRouter OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
      return;
    }
    if (req.url === '/claude/v1/messages') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Réponse Claude OK"}}\n\n' +
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
      );
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise((r) => mockGateway.listen(0, '127.0.0.1', r));
  const gwPort = mockGateway.address().port;
  const prevSecret = process.env.WHATIF_TEST_CAT_SECRET;
  process.env.WHATIF_TEST_CAT_SECRET = 'sk-from-env-interpolation-999';

  const catalogPath = path.join(dir, 'providers.json');
  fs.writeFileSync(
    catalogPath,
    `{
      // JSONC comments + trailing commas must work cleanly with URLs containing "https://"
      "defaultProvider": "openrouter-pro",
      "defaultReviewProvider": "proxy-live",
      "providers": {
        "openrouter-pro": {
          "label": "OpenRouter Pro",
          "driver": "openai",
          "baseURL": "http://127.0.0.1:${gwPort}/or/v1",
          "apiKey": "$WHATIF_TEST_CAT_SECRET",
          "defaultModel": "anthropic/claude-sonnet-4.5",
          "reviewModel": "google/gemini-2.5-pro",
          "models": [
            "anthropic/claude-sonnet-4.5",
            { "id": "google/gemini-2.5-pro", "label": "Gemini 2.5 Pro Vision", "supportsVision": true },
            "deepseek/deepseek-chat-v3",
          ],
        },
        "claude-perso": {
          "label": "Claude Direct Perso",
          "driver": "anthropic",
          "baseURL": "http://127.0.0.1:${gwPort}/claude",
          "apiKey": "sk-ant-literal-secret-777",
          "defaultModel": "claude-sonnet-4-5",
          "models": ["claude-sonnet-4-5", "claude-opus-4-5"],
        },
        "proxy-live": {
          "label": "Proxy Live Discovery",
          "driver": "openai",
          "baseURL": "http://127.0.0.1:${gwPort}/proxy/v1",
          "apiKey": "sk-proxy-live-555",
          "defaultModel": "pinned-model-1",
          "discoverModels": true,
          "models": ["pinned-model-1"],
        },
        "disabled-prov": {
          "enabled": false,
          "baseURL": "https://disabled.example.com/v1",
          "apiKey": "sk-disabled"
        }
      }
    }\n`,
  );

  clearProvidersCatalogCache();
  clearModelDiscoveryCache();
  const app = createApp({
    ...loadConfig(),
    dataRoot: dir,
    dbPath: path.join(dir, 'app.db'),
    projectsDir: path.join(dir, 'projects'),
    skillDir: null,
    allowUnauthenticatedLocal: true,
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;

  try {
    // 1. /api/settings exposes catalog providers & defaults without ever leaking secret apiKey strings
    const rawSettingsText = await (await fetch(`${base}/api/settings`)).text();
    assert.ok(!rawSettingsText.includes('sk-from-env-interpolation-999'), 'never leak env-interpolated apiKey');
    assert.ok(!rawSettingsText.includes('sk-ant-literal-secret-777'), 'never leak literal apiKey');
    const settings = JSON.parse(rawSettingsText);
    assert.equal(settings.provider, 'openrouter-pro');
    assert.equal(settings.model, 'anthropic/claude-sonnet-4.5');
    assert.equal(settings.hasKey, true);
    assert.equal(settings.reviewer?.provider, 'proxy-live');
    assert.deepEqual(settings.providersCatalog.providerIds, ['openrouter-pro', 'claude-perso', 'proxy-live']);
    assert.equal('disabled-prov' in settings.presets, false, 'enabled:false provider is omitted');

    // 2. Static catalog models return immediately (`source: "config_file"`), while `discoverModels: true` merges pinned + live
    const orModels = await (await fetch(`${base}/api/models?provider=openrouter-pro`)).json();
    assert.equal(orModels.source, 'config_file');
    assert.deepEqual(
      orModels.models.map((m) => m.id),
      ['anthropic/claude-sonnet-4.5', 'google/gemini-2.5-pro', 'deepseek/deepseek-chat-v3'],
    );
    assert.equal(orModels.defaultAgentModel, 'anthropic/claude-sonnet-4.5');
    assert.equal(orModels.defaultReviewerModel, 'google/gemini-2.5-pro');

    const liveModels = await (await fetch(`${base}/api/models?provider=proxy-live`)).json();
    assert.equal(liveModels.source, 'live');
    assert.deepEqual(
      liveModels.models.map((m) => m.id),
      ['pinned-model-1', 'live-discovered-vl'],
      'merges pinned providers.json models with live /models and filters out embeddings',
    );

    // 3. Hot-reload on file edit without restarting server
    await new Promise((r) => setTimeout(r, 15));
    const updatedRaw = fs
      .readFileSync(catalogPath, 'utf8')
      .replace('"deepseek/deepseek-chat-v3",', '"deepseek/deepseek-chat-v3", "qwen/qwen3-max-hot",');
    fs.writeFileSync(catalogPath, updatedRaw);

    const orModelsAfterEdit = await (await fetch(`${base}/api/models?provider=openrouter-pro`)).json();
    assert.ok(
      orModelsAfterEdit.models.some((m) => m.id === 'qwen/qwen3-max-hot'),
      'editing providers.json hot-reloads new models immediately without restart',
    );

    // 4. Concurrent projects use distinct catalog providers & drivers simultaneously without touching .env
    const p1 = app.db.createProject('proj-or', 'Proj OR', path.join(dir, 'projects', 'proj-or'), {
      provider: 'openrouter-pro',
      model: 'qwen/qwen3-max-hot',
      review_provider: 'claude-perso',
      review_model: 'claude-opus-4-5',
    });
    const p2 = app.db.createProject('proj-cl', 'Proj Claude', path.join(dir, 'projects', 'proj-cl'), {
      provider: 'claude-perso',
      model: 'claude-sonnet-4-5',
    });

    assert.equal(providerConfig(app.db, p1).apiKey, 'sk-from-env-interpolation-999');
    assert.equal(reviewProviderConfig(app.db, p1)?.apiKey, 'sk-ant-literal-secret-777');
    assert.equal(reviewProviderConfig(app.db, p1)?.model, 'claude-opus-4-5');

    const prov1 = resolveProvider(app.db, p1);
    const prov2 = resolveProvider(app.db, p2);
    const rev1 = resolveReviewProvider(app.db, p1);
    assert.equal(prov1.id, 'openrouter-pro');
    assert.equal(prov2.id, 'claude-perso');
    assert.equal(rev1?.id, 'claude-perso');

    const res1 = await prov1.chat({ messages: [{ role: 'user', content: 'ping 1' }], tools: [] });
    const res2 = await prov2.chat({ messages: [{ role: 'user', content: 'ping 2' }], tools: [] });
    assert.equal(res1.text, 'Réponse OpenRouter OK');
    assert.equal(res2.text, 'Réponse Claude OK');

    const orReq = seenRequests.find((r) => r.url === '/or/v1/chat/completions');
    const clReq = seenRequests.find((r) => r.url === '/claude/v1/messages');
    assert.equal(orReq?.auth, 'Bearer sk-from-env-interpolation-999');
    assert.equal(orReq?.body?.model, 'qwen/qwen3-max-hot');
    assert.equal(clReq?.xApiKey, 'sk-ant-literal-secret-777');
    assert.equal(clReq?.body?.model, 'claude-sonnet-4-5');

    // 5. Security: providers.json is blocked from /api/file, read_file, write_file, walk(), and shell
    fs.mkdirSync(p1.root, { recursive: true });
    fs.writeFileSync(path.join(p1.root, 'providers.json'), '{"providers":{"leak":{"apiKey":"sk-leak"}}}');
    fs.writeFileSync(path.join(p1.root, 'PROJECT.md'), '# ok\n');

    assert.equal((await fetch(`${base}/api/file?project=${p1.id}&path=providers.json`)).status, 403);
    assert.equal(walk(p1.root).includes('providers.json'), false, 'walk() hides providers.json');

    const reg = defaultRegistry();
    const tctx = { projectId: p1.id, projectRoot: p1.root, dataRoot: dir, skillDir: null, log: () => {} };
    assert.equal((await reg.run('read_file', { path: 'providers.json' }, tctx)).ok, false);
    assert.equal((await reg.run('write_file', { path: 'providers.json', content: '{}' }, tctx)).ok, false);
    assert.equal(checkCommand('cat providers.json').ok, false);
  } finally {
    if (prevSecret === undefined) delete process.env.WHATIF_TEST_CAT_SECRET;
    else process.env.WHATIF_TEST_CAT_SECRET = prevSecret;
    await app.close();
    await new Promise((r) => mockGateway.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('mid-turn compaction preserves recent assistant+tool steps and prepends user anchor instead of wiping kept history', async () => {
  const { buildMessages } = await import('../dist/orchestrator/context.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-midturn-'));
  try {
    const history = [
      {
        id: 1,
        thread_id: 't1',
        role: 'user',
        content: 'Nouvel épisode « custom-100-pintes » (format 16:9). Fais tout du début à la fin.',
        payload: null,
        created_at: '',
      },
    ];
    let nextId = 2;
    for (let step = 1; step <= 18; step++) {
      const tcId = `call_${step}`;
      history.push({
        id: nextId++,
        thread_id: 't1',
        role: 'assistant',
        content: `Step ${step}`,
        payload: JSON.stringify({ toolCalls: [{ id: tcId, name: 'read_file', args: { path: `file_${step}.tsx` } }] }),
        created_at: '',
      });
      history.push({
        id: nextId++,
        thread_id: 't1',
        role: 'tool',
        content: `ok\n${'x'.repeat(2500)}\nstep_${step}_done`,
        payload: JSON.stringify({ toolCallId: tcId, name: 'read_file', ok: true }),
        created_at: '',
      });
    }

    // Force tight maxChars (<19k test budget) so older steps + initial user message get compacted mid-turn
    const msgs = buildMessages({ projectRoot: dir, history, maxChars: 16_000 });
    const nonSystem = msgs.filter((m) => m.role !== 'system');
    assert.ok(nonSystem.length >= 5, `expected preserved assistant+tool history, got ${nonSystem.length} messages`);
    assert.equal(nonSystem[0].role, 'user', 'first non-system message is the re-anchored user prompt');
    assert.match(nonSystem[0].content, /custom-100-pintes/, 'original kickoff user goal is preserved in anchor');
    assert.ok(
      nonSystem.some((m) => m.role === 'assistant' && m.content === 'Step 18'),
      'most recent assistant step is preserved (zero amnesia)',
    );
    assert.ok(
      nonSystem.some((m) => m.role === 'tool' && m.content.includes('step_18_done')),
      'most recent tool result is preserved',
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

