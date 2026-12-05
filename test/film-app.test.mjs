import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { loadConfig } from '../dist/orchestrator/config.js';
import { createApp } from '../dist/orchestrator/main.js';
import { FILM_STAGES, buildMessages, pipelineTodo } from '../dist/orchestrator/context.js';
import { listMcpTools, callMcpTool } from '../dist/mcp/service.js';
import { ToolRegistry, fsTools } from '../dist/tools/index.js';
import { STAGES } from '../studio-3d/film/episode.mjs';

function tmpApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-film-'));
  const config = { ...loadConfig(), dataRoot: dir, dbPath: path.join(dir, 'app.db'), projectsDir: path.join(dir, 'projects'), allowUnauthenticatedLocal: true };
  return { dir, app: createApp(config) };
}

// a source of 24 words (0.5 s each) and a script that passes, as the agent would have left them
const WORDS = 'Il ouvre la porte. Elle sursaute, renverse sa tasse, puis rit. Dehors il pleut fort. Ils sortent ensemble sous la pluie et courent vite.'.split(' ');
const SOURCE = { schema: 'whatif.source.v1', voice: { duration: 11.9 }, proposal: { title: 'La pluie' }, words: WORDS.map((w, i) => ({ i, w, start: i * 0.5, end: i * 0.5 + 0.45 })) };
const who = (id, is = 'happy') => ({ id, does: 'pousse la porte du plat de la main', face: { is, amount: 0.5 } });
const SCRIPT = {
  aspect: '9:16',
  cast: [{ id: 'leo', name: 'Léo', age: 30, heightM: 1.8, build: 'slim', look: { hair: 'brun', outfit: 'veste' } }, { id: 'ana', name: 'Ana', age: 28, heightM: 1.65, build: 'average', look: { hair: 'roux', outfit: 'robe' } }],
  places: [{ id: 'salon', name: 'salon', interior: true, time: 'day', light: 'fenêtre', set: ['mur avec fenêtre', 'canapé', 'table basse', 'porte'] }, { id: 'rue', name: 'rue', interior: false, time: 'day', light: 'ciel gris', sky: 'builtin:overcast-field', set: ['trottoir', 'immeubles', 'lampadaire', 'voiture garée'] }],
  shots: [
    { fromWord: 0, place: 'salon', size: 'close', angle: 'low', view: 'front', move: 'snap', fx: [{ kind: 'punch' }], cast: [who('leo')], sfx: [{ what: 'porte' }] },
    { fromWord: 4, place: 'salon', size: 'medium', angle: 'eye', view: '3/4-left', move: 'still', cast: [who('ana', 'surprised')], sfx: [{ what: 'cri' }] },
    { fromWord: 6, place: 'salon', size: 'insert', angle: 'high', move: 'still', insert: { kind: 'object', show: 'la tasse' }, sfx: [{ what: 'tasse' }] },
    { fromWord: 9, place: 'salon', size: 'wide', angle: 'eye', view: 'front', move: 'push', cast: [who('ana'), who('leo')] },
    { fromWord: 11, place: 'rue', size: 'establishing', angle: 'high', view: 'front', move: 'pan', transition: 'whip', cast: [who('leo')], sfx: [{ what: 'pluie' }] },
    { fromWord: 15, place: 'rue', size: 'medium', angle: 'eye', view: 'back', move: 'track', cast: [who('leo'), who('ana')] },
    { fromWord: 18, place: 'rue', size: 'close', angle: 'low', view: '3/4-right', move: 'push', cast: [who('ana')], sfx: [{ what: 'flaques' }] },
    { fromWord: 21, place: 'rue', size: 'wide', angle: 'top', view: 'front', move: 'pull', cast: [who('leo'), who('ana')] },
  ].map((s, k) => ({ id: `S${k + 1}`, see: 'ce que montre clairement cette image du film', ...s })),
};

test('the app and the studio agree on the stages', () => {
  assert.deepEqual(FILM_STAGES, STAGES);
});

test('write policy: the agent writes its script and notes, never what the stages produce', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-policy-'));
  const reg = new ToolRegistry(fsTools);
  const ctx = { projectId: 'p', projectRoot: root, dataRoot: root, skillDir: null, log: () => {} };
  const write = (p) => reg.run('write_file', { path: p, content: '{}' }, ctx);
  for (const ok of ['tournage.json', 'plateau.json', 'NOTES.md', 'notes/idee.md', 'out/brouillon.json']) assert.equal((await write(ok)).ok, true, ok);
  for (const no of ['source.json', 'shots.json', 'studio.json', 'cozy.json', 'la-pluie.cclayproject', 'voice.mp3', 'src/x.ts', '../evil.json']) assert.equal((await write(no)).ok, false, no);
});

test('a project over HTTP: created, its stages shown, the script checked by the agent tool, the files listed', async () => {
  const { dir, app } = tmpApp();
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const post = (url, body) => fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const created = await (await post('/api/projects', { name: 'La Pluie', aspect: '9:16' })).json();
    assert.equal(created.project.id, 'la-pluie');
    assert.equal(created.project.film.started, false);
    assert.deepEqual(created.project.film.stages, STAGES);
    assert.match(fs.readFileSync(path.join(dir, 'projects', 'la-pluie', 'PROJECT.md'), 'utf8'), /format: 9:16/);
    assert.equal((await post('/api/projects', { name: 'La Pluie' })).status, 409);

    // the source as film_source leaves it (written by hand here: no :8005 in a test), then the agent's script
    const root = path.join(dir, 'projects', 'la-pluie');
    fs.writeFileSync(path.join(root, 'source.json'), JSON.stringify(SOURCE));
    fs.writeFileSync(path.join(root, 'studio.json'), JSON.stringify({ slug: 'la-pluie', stages: { source: { at: 'x' } } }));
    assert.deepEqual(pipelineTodo(root), ['script', 'cozy', 'motion', 'cast', 'dress', 'camera', 'face', 'vfx', 'sound', 'render']);
    fs.writeFileSync(path.join(root, 'tournage.json'), JSON.stringify(SCRIPT));
    const r = await app.registry.run('film_check_script', {}, { projectId: 'la-pluie', projectRoot: root, dataRoot: dir, skillDir: null, log: () => {} });
    assert.equal(r.ok, true, r.summary);
    assert.match(r.summary, /^OK — 8 shots/);
    assert.deepEqual(pipelineTodo(root), ['cozy', 'motion', 'cast', 'dress', 'camera', 'face', 'vfx', 'sound', 'render']);

    const list = await (await fetch(`${base}/api/projects`)).json();
    const film = list.find((p) => p.id === 'la-pluie').film;
    assert.deepEqual([film.done, film.next, film.shots, film.title], [['source', 'script'], 'cozy', 8, 'La pluie']);
    const files = (await (await fetch(`${base}/api/projects/la-pluie/artifacts`)).json()).files.map((f) => f.path);
    assert.ok(files.includes('tournage.json') && files.includes('shots.json'));

    // the agent is briefed as the studio's director, with where the episode stands
    const head = buildMessages({ projectRoot: root, history: [], maxChars: 200_000 }).map((m) => m.content).join('\n');
    assert.match(head, /done: source script \| to run again: - \| next: cozy/);
    // the brief carries the guide of the stage at hand: the set designer's now, not the director's
    assert.match(head, /Agent décorateur/);
    assert.doesNotMatch(head, /Agent réalisateur/);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('MCP: an outside agent sees the film tools on a named project, and its calls are journaled', async () => {
  const { dir, app } = tmpApp();
  try {
    const tools = listMcpTools(app.registry);
    const names = tools.map((t) => t.name);
    for (const n of ['studio_create_project', 'studio_projects', 'film_source', 'film_check_script', 'film_cozy', 'write_file']) assert.ok(names.includes(n), n);
    assert.ok(!names.some((n) => n.startsWith('whatif_')));
    assert.deepEqual(tools.find((t) => t.name === 'film_source').inputSchema.required, ['project', 'video']);

    const deps = { db: app.db, bus: app.bus, config: app.config, registry: app.registry };
    const made = await callMcpTool(deps, 'studio_create_project', { name: 'Mcp Film' });
    assert.equal(made.ok, true);
    const w = await callMcpTool(deps, 'write_file', { project: 'mcp-film', path: 'NOTES.md', content: 'idée' });
    assert.equal(w.ok, true, w.summary);
    assert.equal((await callMcpTool(deps, 'film_words', { project: 'nope' })).ok, false);
    assert.match((await callMcpTool(deps, 'studio_projects', {})).summary, /mcp-film: done -/);
    const journal = app.db.listThreads('mcp-film').find((t) => t.title === 'MCP · journal');
    assert.ok(journal && app.db.listMessages(journal.id).length >= 2);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
