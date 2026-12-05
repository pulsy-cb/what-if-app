import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkHabillage, buildDress, report } from '../studio-3d/film/dress.mjs';

const cozy = { project: 'ep.cclayproject', scenes: { chambre: { index: 0, cast: { mathis: 'character-a' } }, cuisine: { index: 1, cast: {} } } };

test('habillage.json is refused with the place, the pick or the words that are wrong', () => {
  const { errors, warnings } = checkHabillage({
    auto: 3,
    places: {
      grenier: {},
      chambre: { picks: { tour_pc: {}, lit: { model: 'double-bed-4f21a0', maxDeformation: 0.6 } }, search: { ring_light: 'ring light' } },
    },
  }, cozy);
  assert.ok(errors.some((e) => /^auto:/.test(e)));
  assert.ok(errors.some((e) => /places\.grenier: no such place \(places: chambre, cuisine\)/.test(e)));
  assert.ok(errors.some((e) => /picks\.tour_pc: a model id/.test(e)));
  assert.ok(errors.some((e) => /search\.ring_light: English words/.test(e)));
  assert.ok(warnings.some((w) => /picks\.lit: a deformation over 45 % deserves a why/.test(w)));
  assert.deepEqual(checkHabillage({ auto: false, places: { chambre: { picks: { lit: 'double-bed-4f21a0' }, search: { ring_light: ['ring', 'light'] } } } }, cozy).errors, []);
});

test('the dressing waits for the sets and the casting, and names a role without a VRM', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-dress-'));
  const env = process.env.STUDIO_EPISODES_DIR;
  process.env.STUDIO_EPISODES_DIR = dir;
  try {
    fs.mkdirSync(path.join(dir, 'ep'));
    assert.match((await buildDress('ep', { pictures: false })).errors[0], /film_cozy first/);
    fs.writeFileSync(path.join(dir, 'ep', 'cozy.json'), JSON.stringify(cozy));
    assert.match((await buildDress('ep', { pictures: false })).errors[0], /film_cast first/);
    fs.writeFileSync(path.join(dir, 'ep', 'cast.json'), JSON.stringify({ characters: { pere: { file: 'vrm/pere.vrm', scale: 1 } } }));
    fs.writeFileSync(path.join(dir, 'ep', 'ep.cclayproject'), JSON.stringify({ scenes: { scenes: [{ name: 'chambre', objects: [] }, { name: 'cuisine', objects: [] }] } }));
    const r = await buildDress('ep', { pictures: false });
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => /chambre: mathis has no VRM/.test(e)), report(r));
  } finally {
    if (env === undefined) delete process.env.STUDIO_EPISODES_DIR; else process.env.STUDIO_EPISODES_DIR = env;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the report says per place what is still a CozyClay shape and why, numbered pieces said once', () => {
  const text = report({ ok: true, images: ['out/dress-shots.png'], notes: ['magasin: pere stand still — no acting installed here (stage 3, jeu.json)'], warnings: [], places: {
    chambre: { kind: 'interior', issues: [], warnings: [], pieces: [
      { piece: 'bureau', status: 'ok', model: 'Office Desk' },
      { piece: 'tour_pc', status: 'cozyclay-shape', model: null, reasons: [] },
      { piece: 'lit', status: 'cozyclay-shape', model: 'Bed', reasons: ['deformation 60.7 % over the 15 % limit'] },
      { piece: 'immeuble_1', status: 'cozyclay-shape', reasons: ['x'] }, { piece: 'immeuble_2', status: 'cozyclay-shape', reasons: ['x'] },
    ] },
  } });
  assert.match(text, /chambre \(interior\): 1\/5 pieces are real models/);
  assert.match(text, /still CozyClay shapes: tour_pc, lit, immeuble ×2/);
  assert.match(text, /tour_pc: no candidate/);
  assert.match(text, /lit: best "Bed" — deformation 60\.7 %/);
  assert.doesNotMatch(text, /immeuble_1:/);
  assert.match(text, /picture: out\/dress-shots\.png/);
  assert.match(text, /pere stand still/);
});

test('the word judge picks the model that is the object, refuses all only when sure, and stays out when unsure', async () => {
  const { wordJudge } = await import('../studio-3d/film/dress.mjs');
  const fit = [{ title: 'Black Box' }, { title: 'Card Payment Terminal' }];
  const said = (choice, confidence) => async () => ({ pick: { choice, confidence } });
  assert.equal(await wordJudge('magasin', said('m1', 0.9))('terminal_de_paiement', fit), 1);
  assert.equal(await wordJudge('magasin', said('none_of_them', 0.85))('terminal_de_paiement', fit), -1);
  assert.equal(await wordJudge('magasin', said('none_of_them', 0.5))('terminal_de_paiement', fit), null);
  assert.equal(await wordJudge('magasin', said('m0', 0.2))('terminal_de_paiement', fit), null);
  assert.equal(await wordJudge('magasin', async () => null)('terminal_de_paiement', fit), null);
});
