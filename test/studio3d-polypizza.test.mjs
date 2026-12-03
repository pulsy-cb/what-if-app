import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  isAcceptedLicense,
  isValidModelId,
  measureGlb,
  normalizeResult,
  searchPolyPizza,
} from '../studio-3d/src/polypizza-registry.mjs';
import { glbScaleFor, glbPieceIds } from '../studio-3d/src/glb-props.js';
import { validateEpisodeTimeline } from '../studio-3d/validate-episode.mjs';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

function buildGlb(gltf) {
  const json = Buffer.from(JSON.stringify(gltf));
  const pad = Buffer.alloc((4 - (json.length % 4)) % 4, 0x20);
  const body = Buffer.concat([json, pad]);
  const head = Buffer.alloc(20);
  head.write('glTF', 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + body.length, 8);
  head.writeUInt32LE(body.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([head, body]);
}

test('licences: only CC0 and CC-BY are accepted', () => {
  for (const ok of ['CC0 1.0', 'CC-BY 3.0', 'cc-by 4.0', 'CC-BY']) assert.equal(isAcceptedLicense(ok), true, ok);
  for (const no of ['CC-BY-NC 4.0', 'CC-BY-SA 4.0', 'CC-BY-ND', '', undefined, 'All rights reserved']) assert.equal(isAcceptedLicense(no), false, String(no));
});

test('model ids are restricted (no path tricks)', () => {
  assert.equal(isValidModelId('2jVUdnj4mVP'), true);
  assert.equal(isValidModelId('eYH-QqBybgU'), true);
  for (const bad of ['../x', 'a/b', '', 'abc', 'x'.repeat(40), null]) assert.equal(isValidModelId(bad), false, String(bad));
});

test('measureGlb: bounding box from node transforms and accessor bounds, no mesh decoding', () => {
  const glb = buildGlb({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    // Parent scaled x10 and moved; child mesh offset: size must be 10x the accessor box.
    nodes: [{ scale: [10, 10, 10], translation: [5, 0, 0], children: [1] }, { mesh: 0, translation: [0, 0.5, 0] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ componentType: 5126, count: 8, type: 'VEC3', min: [-0.5, 0, -0.25], max: [0.5, 1, 0.25] }],
  });
  assert.deepEqual(measureGlb(glb), [10, 10, 5]);
  assert.throws(() => measureGlb(Buffer.from('not a glb at all, really')), /not a GLB/);
  const noBounds = buildGlb({ asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], accessors: [{}] });
  assert.equal(measureGlb(noBounds), null);
});

test('scale: height or length in metres, whatever the model units', () => {
  assert.equal(glbScaleFor([22.8, 17.8, 14.6], { height: 0.089 }), 0.089 / 17.8);
  assert.equal(glbScaleFor([0.136, 0.098, 0.098], { length: 0.136 }), 1);
  assert.equal(glbScaleFor([1, 1, 1], {}), null, 'no size, no guess');
  assert.deepEqual(glbPieceIds([{ pieces: [{ kind: 'glb', model: 'abc12345' }, { kind: 'sign' }] }, { pieces: [{ kind: 'glb', model: 'abc12345' }] }]), ['abc12345']);
});

test('search: key header, encoded query, licence + animation filter, local download state', async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  const realKey = process.env.POLY_PIZZA_API_KEY;
  process.env.POLY_PIZZA_API_KEY = 'test-key';
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), headers: init?.headers });
    const item = (ID, Licence, Category = 'Objects') => ({ ID, Title: ID, Licence, Category, Tags: [], 'Tri Count': 100, Creator: { Username: 'x' }, Attribution: 'a', Thumbnail: 't', Download: 'd', Animated: false });
    return { ok: true, status: 200, json: async () => ({ total: 3, results: [item('GOODMUG1', 'CC-BY 3.0'), item('BADMUG01', 'CC-BY-NC 4.0'), item('FOODMUG1', 'CC0 1.0', 'Food & Drink')] }) };
  };
  try {
    const all = await searchPolyPizza({ query: 'coffee mug', limit: 5 });
    assert.match(calls[0].url, /\/search\/coffee%20mug\?/);
    assert.match(calls[0].url, /Animated=0/);
    assert.equal(calls[0].headers['x-auth-token'], 'test-key');
    assert.deepEqual(all.results.map((r) => r.id), ['GOODMUG1', 'FOODMUG1']);
    assert.equal(all.skippedLicenses, 1);
    assert.equal(all.results[0].download, undefined, 'raw download URL is not leaked to agents');
    const food = await searchPolyPizza({ query: 'mug', category: 'food' });
    assert.deepEqual(food.results.map((r) => r.id), ['FOODMUG1']);
    delete process.env.POLY_PIZZA_API_KEY;
    await assert.rejects(searchPolyPizza({ query: 'mug' }), /POLY_PIZZA_API_KEY is not set/);
    await assert.rejects(searchPolyPizza({ query: '  ' }), /query is required/);
  } finally {
    globalThis.fetch = realFetch;
    if (realKey === undefined) delete process.env.POLY_PIZZA_API_KEY;
    else process.env.POLY_PIZZA_API_KEY = realKey;
  }
  assert.equal(normalizeResult({ ID: 'a', Title: 't', 'Tri Count': 5, Creator: { Username: 'u' } }).author, 'u');
});

test('validation: a glb piece needs a model id and exactly one real-world size', () => {
  const ep = (piece) => ({ durationSec: 3, cuts: [{ id: 'C01', room: 'salon', startSec: 0, endSec: 3, pieces: [{ id: 'tasse', kind: 'glb', pos: [0, 1, 0], ...piece }], actors: [{ id: 'a', pos: [0, 0, 0] }], camera: { cam: 'medium', on: 'a' } }] });
  const run = (piece) => validateEpisodeTimeline(ep(piece), { salon: {} }, [], new Set(['a']));
  assert.doesNotThrow(() => run({ model: '2jVUdnj4mVP', height: 0.095 }));
  assert.doesNotThrow(() => run({ model: '2jVUdnj4mVP', length: 0.2 }));
  assert.throws(() => run({ height: 0.1 }), /needs model/);
  assert.throws(() => run({ model: '../etc', height: 0.1 }), /needs model/);
  assert.throws(() => run({ model: '2jVUdnj4mVP' }), /exactly one of height \| length/);
  assert.throws(() => run({ model: '2jVUdnj4mVP', height: 0.1, length: 0.2 }), /exactly one of height \| length/);
  assert.throws(() => run({ model: '2jVUdnj4mVP', height: 400 }), /exactly one of height \| length/);
});

test('wiring: runtime, render files, tools in MCP + orchestrator, agents, compose, env', () => {
  const runtime = read('../studio-3d/src/episode-runtime.js');
  assert.match(runtime, /loadGlbProps\(glbPieceIds\(EPISODE\.cuts/);
  assert.match(runtime, /GLB piece "\$\{spec\.id\}"/);
  assert.match(read('../studio-3d/src/episode-set-pieces.js'), /case 'glb':/);
  assert.match(read('../studio-3d/episode-assets.mjs'), /props3d\/\$\{piece\.model\}\.glb/);
  const mcp = read('../studio-3d/mcp/server.mjs');
  const ts = read('../src/tools/studio3d.ts');
  for (const name of ['studio3d_search_polypizza', 'studio3d_get_polypizza']) {
    assert.ok(mcp.includes(`name: '${name}'`), `${name} in MCP`);
    assert.ok(ts.includes(`'${name}'`), `${name} in orchestrator tools`);
  }
  const crew = read('../src/orchestrator/studio3d-crew.ts');
  assert.equal((crew.match(/'studio3d_get_polypizza'/g) || []).length, 2, 'art dept and DoP can download');
  assert.match(crew, /kind: "glb", model/);
  assert.match(read('../docker-compose.yml'), /POLY_PIZZA_API_KEY: \$\{POLY_PIZZA_API_KEY:-\}/);
  assert.match(read('../.env.example'), /^POLY_PIZZA_API_KEY=$/m);
  assert.match(read('../studio-3d/.gitignore'), /^polypizza\/$/m, 'downloaded models are not committed');
  assert.match(read('../studio-3d/modal_t4_render.py'), /props3d\//, 'Modal bundle packs props3d/*.glb');
  assert.match(read('../studio-3d/server.mjs'), /\/props3d\//, 'Preview server serves /props3d/*.glb');
});
