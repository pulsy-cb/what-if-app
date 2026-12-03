import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { codexProvider } from '../dist/orchestrator/providers/codex.js';

// The exact in-stream error that killed recent crew runs on Codex.
const OVERLOADED = { type: 'error', error: { message: 'Our servers are currently overloaded. Please try again later.' } };

async function withFakeCodex(t, script) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-sse-'));
  const authPath = path.join(dir, 'auth.json');
  fs.writeFileSync(authPath, JSON.stringify({ auth_mode: 'chatgpt', tokens: { access_token: 'tok', refresh_token: 'r', account_id: 'acc' } }));
  let hits = 0;
  const srv = http.createServer((req, res) => {
    if (req.url !== '/responses') return res.writeHead(404).end();
    req.resume();
    const events = script(hits++);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const e of events) res.write(`data: ${JSON.stringify(e)}\n\n`);
    res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => {
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const prov = codexProvider({ baseURL: `http://127.0.0.1:${srv.address().port}`, authPath, model: 'gpt-6.1-terra', sseRetryBaseMs: 5 });
  let streamed = '';
  const chat = () => prov.chat({ messages: [{ role: 'user', content: 'Go' }], tools: [], onText: (d) => (streamed += d) });
  return { chat, hits: () => hits, streamed: () => streamed };
}

const ok = [
  { type: 'response.output_text.delta', delta: 'Salut' },
  { type: 'response.output_item.done', item: { type: 'function_call', call_id: 'c1', name: 'repo_map', arguments: '{}' } },
  { type: 'response.completed', response: { status: 'completed' } },
];

test('codex: an in-stream "overloaded" error is retried and the turn succeeds', async (t) => {
  const f = await withFakeCodex(t, (i) => (i < 2 ? [OVERLOADED] : ok));
  const out = await f.chat();
  assert.equal(f.hits(), 3);
  assert.equal(out.text, 'Salut');
  assert.equal(f.streamed(), 'Salut', 'nothing duplicated');
  assert.deepEqual(out.toolCalls.map((c) => c.name), ['repo_map']);
});

test('codex: response.failed with a 5xx-like message is retried too', async (t) => {
  const f = await withFakeCodex(t, (i) => (i === 0 ? [{ type: 'response.failed', response: { error: { message: 'upstream connect error (503)' } } }] : ok));
  assert.equal((await f.chat()).text, 'Salut');
  assert.equal(f.hits(), 2);
});

test('codex: a persistent overload gives up after a bounded number of attempts', async (t) => {
  const f = await withFakeCodex(t, () => [OVERLOADED]);
  await assert.rejects(f.chat(), /Codex stream error .*overloaded/);
  assert.equal(f.hits(), 4);
});

test('codex: non-transient errors and errors after streamed output are not retried', async (t) => {
  const bad = await withFakeCodex(t, () => [{ type: 'error', error: { message: 'Invalid schema for function repo_map' } }]);
  await assert.rejects(bad.chat(), /Invalid schema/);
  assert.equal(bad.hits(), 1);

  const mid = await withFakeCodex(t, () => [{ type: 'response.output_text.delta', delta: 'Début' }, OVERLOADED]);
  await assert.rejects(mid.chat(), /overloaded/);
  assert.equal(mid.hits(), 1, 'text was already streamed: retrying would duplicate it');
  assert.equal(mid.streamed(), 'Début');
});
