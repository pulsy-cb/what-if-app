import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { statureOf, heightScaleFor, checkCasting, buildCasting, report } from '../studio-3d/film/casting.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
// a real VRM to measure (the studio's library, read only); the tests that need one skip without it
const VRM = path.join(here, '..', 'data', 'characters', 'cast2b8_pere_final.vrm');
const hasVrm = fs.existsSync(VRM);
const script = { cast: [{ id: 'pere', name: 'le père', heightM: 1.8 }, { id: 'mere', name: 'la mère', heightM: 1.64 }] };

test('a VRM stands at its eyes and the skull above them, its hair left out', { skip: !hasVrm && 'no VRM library here' }, () => {
  const s = statureOf(fs.readFileSync(VRM));
  assert.ok(s > 1.7 && s < 1.8, `${s}`);
  assert.throws(() => statureOf(Buffer.from('not a model at all')), /not a VRM/);
});

test('the heightScale that reaches the script\'s height stays within what the service takes', () => {
  assert.equal(heightScaleFor(100, 1.772, 1.64), 92.6);
  assert.equal(heightScaleFor(100, 1.5, 2.2), 125);
  assert.equal(heightScaleFor(undefined, 1.6, 1.6), 100);
});

test('the casting is refused with who has no body, who shares one, and what is not there', () => {
  const lib = [{ file: 'a.vrm' }];
  const r = checkCasting({ cast: { pere: { library: 'a.vrm' }, mere: { library: 'a.vrm' }, voisin: { library: 'a.vrm' } } }, script, lib);
  assert.ok(r.errors.some((e) => /cast\.mere: a\.vrm plays pere already/.test(e)));
  assert.ok(r.errors.some((e) => /cast\.voisin: not in the script/.test(e)));
  const r2 = checkCasting({ cast: { pere: { library: 'b.vrm' }, mere: { recipe: { proportions: {} } } } }, script, lib);
  assert.ok(r2.errors.some((e) => /"b\.vrm" is not in the library/.test(e)));
  assert.ok(r2.errors.some((e) => /recipe\.gender/.test(e)));
  assert.ok(checkCasting({ cast: { pere: { library: 'a.vrm' } } }, script, lib).errors.some((e) => /mere \(la mère\): nobody cast/.test(e)));
});

test('cast: a library VRM copied, a recipe made by the service and remade at the script\'s height', { skip: !hasVrm && 'no VRM library here' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-cast-'));
  const lib = path.join(dir, 'library');
  fs.mkdirSync(lib);
  fs.copyFileSync(VRM, path.join(lib, 'pere.vrm'));
  fs.writeFileSync(path.join(lib, 'catalog.json'), JSON.stringify({ characters: [{ file: 'pere.vrm', label: 'Père', gender: 'male' }] }));
  // the VRoid service, faked: it makes the model, and remakes it on a patch
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      calls.push([req.method, req.url, body && JSON.parse(body)]);
      if (req.method === 'POST' && req.url === '/api/characters') { res.writeHead(201, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ id: 'mere_x1' })); }
      if (req.method === 'PATCH') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{}'); }
      if (req.url.endsWith('/download.vrm')) { res.writeHead(200, { 'content-type': 'model/gltf-binary' }); return res.end(fs.readFileSync(VRM)); }
      res.writeHead(404); res.end();
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const env = { ...process.env };
  Object.assign(process.env, { STUDIO_EPISODES_DIR: dir, WHATIF_CHARACTERS_DIR: lib, VROID_STUDIO_URL: `http://127.0.0.1:${server.address().port}` });
  try {
    const ep = path.join(dir, 'ep');
    fs.mkdirSync(ep);
    fs.writeFileSync(path.join(ep, 'tournage.json'), JSON.stringify(script));
    fs.writeFileSync(path.join(ep, 'casting.json'), JSON.stringify({ cast: { pere: { library: 'pere.vrm' }, mere: { recipe: { gender: 'female', hair: { color: '#5a3825' } } } } }));
    const r = await buildCasting('ep', { pictures: false });
    assert.equal(r.ok, true, report(r));
    assert.equal(r.cast.pere.source, 'library');
    assert.ok(fs.existsSync(path.join(ep, 'vrm', 'pere.vrm')));
    // made at the recipe's heightScale, measured, remade at the one for 1.64 m
    const post = calls.find((c) => c[0] === 'POST');
    assert.equal(post[2].recipe.gender, 'female');
    const patch = calls.find((c) => c[0] === 'PATCH');
    assert.equal(patch[1], '/api/characters/mere_x1');
    assert.equal(patch[2].patch.proportions.heightScale, heightScaleFor(100, statureOf(fs.readFileSync(VRM)), 1.64));
    assert.equal(r.cast.mere.serviceId, 'mere_x1');
    assert.ok(Math.abs(r.cast.mere.scale - 1.64 / r.cast.mere.statureM) < 0.002);
    assert.equal(JSON.parse(fs.readFileSync(path.join(ep, 'cast.json'), 'utf8')).characters.mere.file, 'vrm/mere.vrm');
    assert.ok(JSON.parse(fs.readFileSync(path.join(ep, 'studio.json'), 'utf8')).stages.cast);
    // run again with nothing changed: nothing is remade
    const n = calls.length;
    assert.equal((await buildCasting('ep', { pictures: false })).ok, true);
    assert.equal(calls.slice(n).filter((c) => c[0] !== 'GET').length, 0);
  } finally {
    for (const k of ['STUDIO_EPISODES_DIR', 'WHATIF_CHARACTERS_DIR', 'VROID_STUDIO_URL']) if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k];
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Jev\'s look at a cast member warns when the age is two bands off or the outfit is not the written one', async () => {
  const { castWarnings, bandOf } = await import('../studio-3d/film/casting.mjs');
  assert.equal(bandOf(52), 'middle_aged'); assert.equal(bandOf(20), 'young_adult'); assert.equal(bandOf(8), 'child');
  const pere = { id: 'pere', age: 52, look: { outfit: 'chemise à carreaux, pantalon de toile' } };
  assert.deepEqual(castWarnings(pere, { age: 'adult', ageP: 0.8, outfit: 0.7 }), []);                      // one band off: fine
  const w = castWarnings(pere, { age: 'young_adult', ageP: 0.8, outfit: 0.1 });
  assert.equal(w.length, 2); assert.match(w[0], /looks young adult for 52/); assert.match(w[1], /chemise à carreaux/);
  assert.deepEqual(castWarnings(pere, { age: 'young_adult', ageP: 0.2 }), []);                               // Jev unsure: no warning
});
