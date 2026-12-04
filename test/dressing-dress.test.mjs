import test from 'node:test';
import assert from 'node:assert/strict';
import { startDress, dressTools } from '../studio-3d/dressing/dress.mjs';

const project = new URL('./fixtures/cozyclay-ado.cclayproject', import.meta.url).pathname;
const s = await startDress(project);

test('pieces lists every piece with its status; the monitor is refused at 15 % and keeps its CozyClay shape', () => {
  const p = s.pieces();
  assert.equal(p.length, 6);
  assert.equal(p.find((x) => x.piece === 'ecran').status, 'cozyclay-shape');
  assert.equal(p.find((x) => x.piece === 'bureau').status, 'ok');
});

test('candidates are placed and measured, closest first; an unknown piece is an error that names the pieces', async () => {
  const c = await s.candidates('ecran');
  assert.ok(c.candidates.length >= 1);
  assert.deepEqual(c.candidates.map((x) => x.deformation), [...c.candidates.map((x) => x.deformation)].sort((a, b) => a - b));
  await assert.rejects(s.candidates('piano'), /pieces: .*bureau/);
});

test('an accepted deformation is recorded, the piece becomes ok, and the written scene carries the decision', async () => {
  const r = await s.pick('ecran', 'desk-monitor-32cfce', { maxDeformation: 0.45, why: 'stand deeper than the box' });
  assert.equal(r.status, 'ok');
  const d = await s.write(null);
  assert.equal(d.schema, 'dressing.dressed-scene.v1');
  assert.deepEqual(d.decisions.map((x) => x.piece), ['ecran']);
  assert.equal(d.decisions[0].acceptedDeformation, 0.45);
  assert.deepEqual(d.issues, []);
});

test('the tools an agent sees: pieces, candidates, pick, write', () => {
  assert.deepEqual(dressTools(s).map((t) => t.name), ['dress_pieces', 'dress_candidates', 'dress_pick', 'dress_write']);
});
