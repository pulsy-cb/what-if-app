import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { auditCoverage, planCoverage, framingSignature, SCALE } from '../studio-3d/src/shot-coverage.js';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const cut = (id, camera, actors = ['a'], room = 'chambre') => ({ id, room, camera: { side: 'right', angle: 'level', move: 'still', ...camera }, actors: actors.map((x) => ({ id: x })) });
const codes = (issues) => issues.map((i) => `${i.code}:${i.cutId}`);

test('coverage audit: an identical framing on the next cut is a blocking jump cut', () => {
  // zeqhrkq02lg3d C12 -> C13: same close push on the journal.
  const a = cut('C12', { cam: 'close', on: 'mere', angle: 'high', move: 'push', focus: { type: 'prop', id: 'journal' } }, ['mere']);
  const b = { ...a, id: 'C13' };
  const [jump] = auditCoverage([a, b]).filter((i) => i.code === 'JUMP_CUT');
  assert.equal(jump.severity, 'error');
  assert.equal(jump.cutId, 'C13');
  assert.deepEqual(jump.cause.cuts, ['C12', 'C13']);
  assert.match(jump.hint, /camera\.cam "medium"/);
  // Any real change is enough: another subject, side, room, or a camera beat.
  assert.equal(auditCoverage([a, { ...b, camera: { ...b.camera, side: 'left' } }]).some((i) => i.code === 'JUMP_CUT'), false);
  assert.equal(auditCoverage([a, { ...b, room: 'salon' }]).some((i) => i.code === 'JUMP_CUT'), false);
  assert.equal(auditCoverage([a, { ...b, camera: { ...b.camera, beats: [{ atWord: 3, cut: true, cam: 'wide' }] } }]).some((i) => i.code === 'JUMP_CUT'), false);
  assert.notEqual(framingSignature(a), framingSignature({ ...a, camera: { ...a.camera, on: 'pere' } }));
});

test('coverage audit: a staging card OTS / close dropped for a looser shot is reported', () => {
  const cuts = [
    cut('C03', { cam: 'wide', on: 'pere' }, ['pere', 'enfant']),
    cut('C04', { cam: 'medium', on: 'pere', move: 'push' }, ['pere']),
    cut('C05', { cam: 'wide', on: 'mere', move: 'pull' }, ['mere']),
    cut('C12', { cam: 'close', on: 'mere', move: 'pan' }, ['mere']),
  ];
  const cards = [
    { id: 'C03', cam: 'ots', angle: 'level', subject: 'pere' },
    { id: 'C04', cam: 'close', angle: 'low', subject: 'pere' },
    { id: 'C05', cam: 'medium', subject: 'mere' }, // wide vs medium: one step, fine
    { id: 'C12', cam: 'ots', subject: 'mere' }, // alone in the cut: no shoulder to look over
  ];
  const ignored = auditCoverage(cuts, { cards }).filter((i) => i.code === 'CARD_FRAMING_IGNORED');
  assert.deepEqual(ignored.map((i) => i.cutId), ['C03', 'C04']);
  assert.match(ignored[1].hint, /camera\.cam "close", angle "low", on: "pere"/);
  assert.ok(ignored.every((i) => i.severity === 'warning'));
});

test('coverage audit: runs of fixed cameras, runs of one scale, no face ever close', () => {
  const stills = ['C01', 'C02', 'C03', 'C04'].map((id, i) => cut(id, { cam: ['wide', 'medium', 'wide', 'medium'][i], on: 'a' }));
  const [run] = auditCoverage(stills).filter((i) => i.code === 'STATIC_CAMERA_RUN');
  assert.deepEqual(run.cause.cuts, ['C01', 'C02', 'C03', 'C04']);
  assert.match(run.hint, /C02, C04/);
  assert.equal(auditCoverage(stills.slice(0, 3)).some((i) => i.code === 'STATIC_CAMERA_RUN'), false, '3 is fine');

  const mediums = ['C01', 'C02', 'C03'].map((id, i) => cut(id, { cam: 'medium', on: ['a', 'b', 'a'][i], move: ['push', 'still', 'pull'][i] }, ['a', 'b']));
  assert.deepEqual(codes(auditCoverage(mediums)), ['SAME_SCALE_RUN:C01']);

  const noFace = Array.from({ length: 6 }, (_, i) => cut(`C0${i + 1}`, { cam: i % 2 ? 'wide' : 'medium', on: 'a', move: i % 2 ? 'push' : 'still' }, ['a', 'b']));
  const [face] = auditCoverage(noFace).filter((i) => i.code === 'NO_FACE_CLOSEUP');
  assert.match(face.hint, /cam: "ots", on: "a", over: "b"/);
  noFace[3] = cut('C04', { cam: 'close', on: 'b', move: 'push' }, ['a', 'b']);
  assert.equal(auditCoverage(noFace).some((i) => i.code === 'NO_FACE_CLOSEUP'), false);
  const inserts = noFace.map((c) => ({ ...c, camera: { ...c.camera, cam: 'close', focus: { type: 'prop', id: 'x' } } }));
  assert.ok(auditCoverage(inserts).some((i) => i.code === 'NO_FACE_CLOSEUP'), 'object inserts are not faces');
});

test('coverage plan: card intent first, reverse shots, inserts, moves that do not stall', () => {
  const people = (...ids) => ids.map((who) => ({ who }));
  const shots = [
    { id: 'C01', room: 'salon', card: { people: people('a', 'b'), subject: 'a' } },
    { id: 'C02', room: 'salon', card: { people: people('a', 'b'), subject: 'a' } },
    { id: 'C03', room: 'salon', card: { people: people('a', 'b'), subject: 'a', cam: 'ots' } },
    { id: 'C04', room: 'salon', card: { people: people('a'), subject: 'a', cam: 'close', angle: 'low' } },
    { id: 'C05', room: 'salon', card: { people: people('a'), subject: 'phone', focusProp: 'phone' } },
    { id: 'C06', room: 'salon', card: { people: people('a'), subject: 'phone', focusProp: 'phone' } },
    { id: 'C07', room: 'rue', durSec: 3, card: { people: people('a', 'b'), subject: 'b' } },
  ];
  const plan = planCoverage(shots);
  assert.deepEqual(plan.map((s) => s.cam), ['wide', 'ots', 'ots', 'close', 'close', 'medium', 'wide']);
  assert.equal(plan[0].move, 'pull', 'establish the place');
  assert.deepEqual([plan[1].on, plan[1].over], ['a', 'b']);
  assert.deepEqual([plan[2].on, plan[2].over], ['b', 'a'], 'reverse shot');
  assert.equal(plan[3].angle, 'low', 'card angle kept');
  assert.equal(plan[4].focus.id, 'phone');
  assert.equal(plan[5].focus, undefined, 'second insert in a row shows who holds it');
  assert.ok(plan[6].beatsTip, 'long two-person cut: reaction beat');
  // Never more than two fixed cameras in a row, never an identical framing in a row.
  let still = 0;
  for (const s of plan) {
    still = s.move === 'still' ? still + 1 : 0;
    assert.ok(still <= 2);
  }
  const asCuts = plan.map((s) => ({ id: s.id, room: s.room, actors: [{ id: s.on }], camera: { cam: s.cam, on: s.on, over: s.over, focus: s.focus, angle: s.angle, move: s.move } }));
  assert.deepEqual(auditCoverage(asCuts).filter((i) => i.code === 'JUMP_CUT'), []);
  assert.ok(SCALE.close > SCALE.ots && SCALE.ots > SCALE.medium && SCALE.medium > SCALE.wide);
});

test('coverage wiring: pin proposes, board reports, review blocks jump cuts, DoP is told', () => {
  const pin = read('../studio-3d/src/workflow-2d-parity.mjs');
  assert.match(pin, /coverage: planCoverage\(shots\)/);
  assert.match(pin, /cam: card\.cam,\s*angle: card\.angle/);
  const server = read('../studio-3d/mcp/server.mjs');
  assert.match(server, /qa\.coverage = auditCoverage\(/);
  assert.match(server, /\(issue\.severity === 'error' \? blocking : warnings\)\.push/);
  const crew = read('../src/orchestrator/studio3d-crew.ts');
  assert.match(crew, /pin\.coverage\[\]/);
  assert.match(crew, /JUMP_CUT/);
});
