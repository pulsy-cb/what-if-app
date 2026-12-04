import test from 'node:test';
import assert from 'node:assert/strict';
import { materialFor } from '../studio-3d/dressing/materials.mjs';
import { alternativesFor, titleHits } from '../studio-3d/dressing/place.mjs';

test('a surface gets a material from its CozyClay name', () => {
  assert.equal(materialFor('chaussee').kind, 'asphalt');
  assert.equal(materialFor('trottoir_gauche').kind, 'paving');
  assert.equal(materialFor('jardinet_2').kind, 'grass');
});

test('search words: known prefix of the name, numbers skipped, agent words first', () => {
  const alts = alternativesFor('lampadaire_2');
  assert.ok(alts.length > 0);
  assert.ok(alts.flat().every((w) => !/^\d+$/.test(w)));
  const withAgent = alternativesFor('lampadaire_2', ['street light']);
  assert.deepEqual(withAgent[0], ['street', 'light']);
  assert.ok(withAgent.length > 1, 'the name words are still tried after');
  assert.ok(titleHits('Old Street Light', withAgent));
});

test('titles match whole words (plurals allowed), not substrings', () => {
  assert.ok(titleHits('Modern Gable House', [['house']]));
  assert.ok(titleHits('Two Houses', [['house']]));
  assert.ok(!titleHits('Gatehouse', [['house']]));
});
