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

test('action evidence samples distinct phases and labels handover continuations', async () => {
  const { actionEvidence } = await import('../studio-3d/src/action-evidence.js');
  const cuts = [
    { id: 'C01', startSec: 0, endSec: 1, label: 'Pass the bill', handover: { durSec: 2 } },
    { id: 'C02', startSec: 1, endSec: 2, handover: { continueFrom: 'C01' } },
    { id: 'C03', startSec: 2, endSec: 3, contact: { atLocalSec: 0.5, intention: 'Put it down' } },
  ];
  const evidence = actionEvidence(cuts, 30, (event, start) => start + (event.atLocalSec ?? 0));
  assert.deepEqual(evidence.map(({ complete }) => complete), [true, true]);
  assert.deepEqual(evidence[0].samples.map(({ phase, cutId, frame }) => [phase, cutId, frame]), [
    ['before', 'C01', 23], ['contact', 'C02', 30], ['after', 'C02', 37],
  ]);
  assert.equal(evidence[1].intention, 'Put it down');
  assert.equal(evidence[1].samples[1].time, 2.5);
});

test('handovers can use a cut piece and validate its presence', async () => {
  const { validateEpisodeTimeline } = await import('../studio-3d/validate-episode.mjs');
  const scenes = { street: { items: [] } };
  const castIds = new Set(['donor', 'receiver']);
  const cut = {
    id: 'C01', startSec: 0, endSec: 1.5, room: 'street',
    actors: [{ id: 'donor', pos: [0, 0, 0] }, { id: 'receiver', pos: [0.7, 0, 0] }],
    pieces: [{ id: 'bill', kind: 'card', lines: ['20 €'] }],
    handover: { donor: 'donor', receiver: 'receiver', propId: 'bill' },
    camera: { focus: { type: 'handover' } },
  };
  const validate = (shot) => validateEpisodeTimeline({ durationSec: 1.5, cuts: [shot] }, scenes, [], castIds);
  validate(cut);
  assert.throws(() => validate({ ...cut, pieces: [] }), /handover.propId/);
});

test('posed limb audit detects self-penetration and rotated furniture while allowing intended contact', async () => {
  const { auditLimbCollisions } = await import('../studio-3d/src/limb-collision.js');
  const bones = {
    spine: [0, 0.9, 0],
    chest: [0, 1.3, 0],
    rightLowerArm: [0.35, 1.08, 0],
    rightHand: [-0.3, 1.08, 0],
    leftLowerArm: [-0.15, 1.08, -0.25],
    leftHand: [-0.15, 1.08, 0.25],
  };
  const stool = {
    id: 'stool', x: -0.15, y: 0.9, z: 0.1, rotY: Math.PI / 2,
    localBounds: { minX: -0.3, maxX: 0.3, minY: 0, maxY: 0.35, minZ: -0.12, maxZ: 0.12 },
  };
  const audit = (pose, ignorePropIds = []) => auditLimbCollisions(pose, [stool], { actorId: 'nora', ignorePropIds });
  const issues = audit(bones);
  assert(issues.some(({ code, obstacle }) => code === 'LIMB_SELF_INTERSECTION' && obstacle === 'torso'));
  assert(issues.some(({ code, obstacle }) => code === 'LIMB_SELF_INTERSECTION' && obstacle === 'right forearm'));
  assert(issues.some(({ code, propId }) => code === 'LIMB_PROP_INTERSECTION' && propId === 'stool'));
  assert(audit(bones, ['stool']).every(({ code }) => code === 'LIMB_SELF_INTERSECTION'));
  assert.deepEqual(audit({ ...bones, rightLowerArm: [0.4, 1.4, 0], rightHand: [0.6, 1.4, 0], leftLowerArm: null }), []);
});
