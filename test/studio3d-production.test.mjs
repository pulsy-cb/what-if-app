import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { editEpisodeShot, planEpisodeShots, undoEpisodeEdit } from '../studio-3d/src/workflow-2d-parity.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio3d-production-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'words.json'), JSON.stringify([
    { w: 'un', s: 0, e: 0.4 }, { w: 'deux', s: 1, e: 1.4 },
  ]));
  return dir;
}

test('planning rejects duplicate shot IDs without writing shots', (t) => {
  const dir = fixture(t);
  assert.throws(() => planEpisodeShots(dir, { shots: [
    { id: 'S01', fromWord: 0 }, { id: 'S01', fromWord: 1 },
  ] }), /Duplicate shot id/);
  assert.deepEqual(fs.readdirSync(dir), ['words.json']);
});

test('planning, editing and undo preserve explicit SFX', (t) => {
  const dir = fixture(t);
  const sfx = [{ atSec: 1, clip: 'paper' }];
  const episode = path.join(dir, 'episode_3d.json');
  fs.writeFileSync(episode, JSON.stringify({ sfx }));
  const readSfx = () => JSON.parse(fs.readFileSync(episode, 'utf8')).sfx;
  planEpisodeShots(dir, { shots: [{ id: 'S01', fromWord: 0 }] });
  assert.deepEqual(readSfx(), sfx);
  editEpisodeShot(dir, { id: 'S01', cut: { label: 'Billet' }, requireDirector: false });
  assert.deepEqual(readSfx(), sfx);
  undoEpisodeEdit(dir);
  assert.deepEqual(readSfx(), sfx);
});

test('object cameras accept room props and points and reject unresolved subjects', async () => {
  const { validateEpisodeTimeline } = await import('../studio-3d/validate-episode.mjs');
  const scenes = { street: { items: [{ id: 'bill' }] } };
  const cut = { id: 'S01', startSec: 0, endSec: 1, room: 'street', actors: [] };
  const validate = (focus) => validateEpisodeTimeline({
    durationSec: 1,
    cuts: [{ ...cut, camera: { focus } }],
  }, scenes, [], new Set());
  validate({ type: 'prop', id: 'bill' });
  validate({ type: 'point', point: [0, 0.02, 0] });
  assert.throws(() => validate({ type: 'prop', id: 'missing' }), /camera.focus/);
  assert.throws(() => validate({ type: 'handover' }), /camera.focus/);
});
