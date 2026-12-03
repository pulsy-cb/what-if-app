import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { auditCoverage, planCoverage, facelessReason, textSimilarity, textTokens } from '../studio-3d/src/shot-coverage.js';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const of = (issues, code) => issues.filter((i) => i.code === code);
const cutAt = (id, startSec, endSec, extra = {}) => ({ id, room: 'salon', startSec, endSec, camera: { cam: 'medium', on: 'a', move: 'push' }, actors: [{ id: 'a', pos: [0, 0, 0] }], ...extra });
const words = (text, from, step = 0.3) => text.split(' ').map((w, i) => ({ w, s: from + i * step, e: from + i * step + 0.25 }));

test('faceless: inserts, solo POV and explicit camera behind the actors read no face', () => {
  assert.equal(facelessReason({ camera: { cam: 'close', focus: { type: 'prop', id: 'x' } }, actors: [{ id: 'a' }] }), 'insert');
  assert.equal(facelessReason({ camera: { cam: 'close', focus: { type: 'handover' } }, actors: [{ id: 'a' }, { id: 'b' }] }), 'insert');
  assert.equal(facelessReason({ camera: { cam: 'pov', on: 'a' }, actors: [{ id: 'a' }] }), 'pov');
  assert.equal(facelessReason({ camera: { cam: 'pov', on: 'a' }, actors: [{ id: 'a' }, { id: 'b' }] }), null, 'the POV sees the other person');
  // Actor faces +z (yaw 0); a camera at z = -2 is behind, at z = +2 in front.
  const actor = { id: 'a', pos: [0, 0, 0], yaw: 0 };
  assert.equal(facelessReason({ camera: { cam: 'medium', from: { pos: [0, 1.5, -2] } }, actors: [actor] }), 'back');
  assert.equal(facelessReason({ camera: { cam: 'medium', from: { pos: [0, 1.5, 2] } }, actors: [actor] }), null);
  // faceActor gives the facing too; one actor facing the camera is enough to read a face.
  const pair = [{ id: 'a', pos: [0, 0, 0], faceActor: 'b' }, { id: 'b', pos: [0, 0, 1], faceActor: 'a' }];
  assert.equal(facelessReason({ camera: { cam: 'medium', from: { pos: [0, 1.5, 3] } }, actors: pair }), null);
  // Unknown facing (no yaw, no faceActor): never assumed to be a back.
  assert.equal(facelessReason({ camera: { cam: 'medium', from: { pos: [0, 1.5, -2] } }, actors: [{ id: 'a', pos: [0, 0, 0] }] }), null);
});

test('FACELESS_RUN: three shots in a row without a face, with the cut to change and how', () => {
  const insert = (id) => cutAt(id, 0, 1, { camera: { cam: 'close', on: 'mere', focus: { type: 'prop', id: 'journal' }, move: 'push' }, actors: [{ id: 'mere' }] });
  const cuts = [insert('C12'), { ...insert('C13'), camera: { cam: 'close', focus: { type: 'prop', id: 'lettre' }, move: 'still' } }, insert('C14')];
  const [run] = of(auditCoverage(cuts), 'FACELESS_RUN');
  assert.equal(run.severity, 'warning');
  assert.deepEqual(run.cause.cuts, ['C12:insert', 'C13:insert', 'C14:insert']);
  assert.match(run.hint, /Turn C13 into a reaction on a face: camera \{ cam: "close", on: "mere" \}/);
  assert.equal(of(auditCoverage(cuts.slice(0, 2)), 'FACELESS_RUN').length, 0, 'two is fine');
  // Works the same with any cast and any number of shots.
  const many = Array.from({ length: 5 }, (_, i) => ({ ...insert(`K${i}`), actors: [{ id: 'zoe' }, { id: 'tom' }], camera: { cam: 'close', on: 'tom', focus: { type: 'prop', id: `p${i}` } } }));
  const [run5] = of(auditCoverage(many), 'FACELESS_RUN');
  assert.equal(run5.cause.length, 5);
  assert.match(run5.hint, /Turn K2 .* on: "tom"/);
});

test('text similarity: accents, case, punctuation and function words do not matter', () => {
  assert.deepEqual(textTokens('Salut maman. Pourquoi tu lis ça ?'), ['salut', 'maman', 'pourquoi', 'lis']);
  assert.equal(textSimilarity('Salut maman. Pourquoi tu lis ça ?', 'salut MAMAN pourquoi tu lis ca'), 1);
  assert.equal(textSimilarity('ÉCOLE : absence signalée', 'Ecole absence signalee'), 1);
  assert.ok(textSimilarity('Réunion parents vendredi 18h', 'ton fils a encore séché les cours') < 0.6);
  assert.equal(textSimilarity('OK', 'ok ok'), 0, 'too short to judge');
});

test('DUPLICATED_TEXT: an overlay saying what the subtitles already show', () => {
  const ep = [cutAt('C14', 20, 23, { overlay: { type: 'title_card', title: 'Salut maman.', subtitle: 'Pourquoi tu lis ça ?' } })];
  const w = words('Première page : Salut maman. Pourquoi tu lis ça ?', 20.2);
  const [dup] = of(auditCoverage(ep, { words: w }), 'DUPLICATED_TEXT');
  assert.equal(dup.cutId, 'C14');
  assert.equal(dup.cause.where, 'overlay');
  assert.ok(dup.cause.similarity >= 0.99);
  assert.match(dup.hint, /what the voice does not say/);
  // An overlay that adds information is fine; so is one shown after the words were said (atSec).
  const informative = [cutAt('C09', 10, 12, { overlay: { type: 'notif', header: 'École', title: 'Absence signalée', subtitle: 'Lundi 8h12' } })];
  assert.equal(of(auditCoverage(informative, { words: words('Ses parents reçoivent un message', 10.1) }), 'DUPLICATED_TEXT').length, 0);
  const later = [cutAt('C14', 20, 26, { overlay: { type: 'stamp', text: 'Salut maman pourquoi', atSec: 24 } })];
  assert.equal(of(auditCoverage(later, { words: words('Salut maman pourquoi', 20.2) }), 'DUPLICATED_TEXT').length, 0);
});

test('DUPLICATED_TEXT: chat messages and signs count; a page read aloud only flags the overlay on top', () => {
  const chat = [cutAt('C05', 5, 8, { overlay: { type: 'chat', groupTitle: 'Famille', messages: [{ at: 5.5, sender: 'mere', text: 'Tu rentres quand ce soir ?' }] } })];
  const [m] = of(auditCoverage(chat, { words: words('Tu rentres quand ce soir', 5.6) }), 'DUPLICATED_TEXT');
  assert.equal(m.cause.where, 'overlay.messages[0]');

  const page = { id: 'page', kind: 'sign', lines: ['Salut maman.', 'Pourquoi tu lis ça ?'] };
  const w = words('Salut maman pourquoi tu lis ça', 20.2);
  const both = of(auditCoverage([cutAt('C14', 20, 23, { pieces: [page], overlay: { type: 'title_card', title: 'Salut maman.', subtitle: 'Pourquoi tu lis ça ?' } })], { words: w }), 'DUPLICATED_TEXT');
  assert.deepEqual(both.map((i) => i.cause.where), ['overlay']);
  assert.match(both[0].hint, /piece "page" already shows these words/);
  const onlySign = of(auditCoverage([cutAt('C14', 20, 23, { pieces: [page] })], { words: w }), 'DUPLICATED_TEXT');
  assert.deepEqual(onlySign.map((i) => i.cause.where), ['piece "page"']);
});

test('DUPLICATED_TEXT: the same overlay text twice, across cuts or in the same cut; a continuing chat is fine', () => {
  const stamp = { type: 'stamp', text: 'Confisqué jusqu’à nouvel ordre' };
  const twice = [cutAt('C07', 0, 1, { overlay: stamp }), cutAt('C08', 1, 2, { overlay: { ...stamp } })];
  const [rep] = of(auditCoverage(twice), 'DUPLICATED_TEXT');
  assert.equal(rep.cutId, 'C08');
  assert.match(rep.detail, /already shown in C07 overlay/);
  const sameCut = [cutAt('C07', 0, 1, { overlay: stamp, overlays: [{ type: 'tag', text: 'Confisqué jusqu’à nouvel ordre !' }] })];
  assert.match(of(auditCoverage(sameCut), 'DUPLICATED_TEXT')[0].detail, /the same cut/);
  const chat = (n) => ({ type: 'chat', groupTitle: 'Famille', messages: Array.from({ length: n }, (_, i) => ({ at: i, sender: 'a', text: `message numéro ${i} important` })) });
  assert.equal(of(auditCoverage([cutAt('C01', 0, 1, { overlay: chat(1) }), cutAt('C02', 1, 2, { overlay: chat(2) })]), 'DUPLICATED_TEXT').length, 0);
});

test('plan: each person keeps a side in a scene, reverse shots face each other, scenes may switch', () => {
  const people = (...ids) => ids.map((who) => ({ who }));
  const plan = planCoverage([
    { id: 'C01', room: 'chambre', card: { people: people('pere', 'mere', 'enfant'), subject: 'pere', cam: 'wide' } },
    { id: 'C02', room: 'chambre', card: { people: people('enfant'), subject: 'enfant', cam: 'medium' } },
    { id: 'C03', room: 'chambre', card: { people: people('pere', 'enfant'), subject: 'pere', cam: 'ots' } },
    { id: 'C04', room: 'chambre', card: { people: people('pere', 'enfant'), subject: 'pere', cam: 'ots' } },
    { id: 'C05', room: 'chambre', card: { people: people('pere'), subject: 'pere', cam: 'close' } },
    { id: 'C06', room: 'cuisine', card: { people: people('mere'), subject: 'mere', cam: 'medium' } },
  ]);
  const side = Object.fromEntries(plan.map((s) => [s.id, `${s.on}:${s.side}`]));
  assert.equal(side.C01, 'pere:right');
  assert.equal(side.C02, 'enfant:left', 'the second person filmed gets the other side');
  assert.equal(side.C03, 'pere:right');
  assert.equal(side.C04, 'enfant:left', 'reverse shot: the other side, looking back');
  assert.equal(side.C05, 'pere:right', 'a single keeps the side of that person in the scene');
  assert.equal(side.C06, 'mere:left', 'a new place starts a new axis');
});

test('plan: never more than two shots in a row without a face', () => {
  const people = [{ who: 'mere' }];
  const plan = planCoverage(['journal', 'lettre', 'photo', 'cle'].map((p, i) => ({ id: `C0${i + 1}`, room: 'chambre', card: { people, subject: 'mere', focusProp: p } })));
  assert.deepEqual(plan.map((s) => (s.focus ? 'insert' : s.cam)), ['insert', 'insert', 'close', 'insert']);
  assert.equal(plan[2].on, 'mere');
  // Objects with nobody in the cut cannot get a face: left alone.
  const objects = planCoverage(['a', 'b', 'c'].map((p, i) => ({ id: `K${i}`, room: 'x', card: { focusProp: p } })));
  assert.ok(objects.every((s) => s.focus));
});

test('wiring: words reach the audit everywhere and the DoP knows the new codes', () => {
  assert.match(read('../studio-3d/src/workflow-2d-parity.mjs'), /auditCoverage\(ep\.cuts, \{ cards: staging\?\.cards \|\| \[\], words \}\)/);
  const server = read('../studio-3d/mcp/server.mjs');
  assert.equal((server.match(/auditCoverage\([^)]*words: readJsonSafe\(path\.join\(epDir, 'words\.json'\), \[\]\)/g) || []).length, 2);
  const crew = read('../src/orchestrator/studio3d-crew.ts');
  assert.match(crew, /FACELESS_RUN/);
  assert.match(crew, /DUPLICATED_TEXT/);
  assert.match(crew, /camera\.side proposé par pin\.coverage/);
});
