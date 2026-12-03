import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { resolveReviewLimits as resolveServer, reviewLimitsFromEnv } from '../studio-3d/src/review-limits.mjs';
import { resolveReviewLimits as resolveCrew } from '../dist/orchestrator/config.js';
import { applyVisionPersistence } from '../studio-3d/src/vision-persistence.mjs';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

test('review limits: the round cap follows the config instead of being clamped to 3', () => {
  assert.equal(resolveCrew({ maxRounds: 8 }).maxRounds, 8, '.env WHATIF_REVIEW_MAX_ROUNDS=8');
  assert.equal(resolveCrew({ maxRounds: '5' }).maxRounds, 5);
  assert.equal(resolveCrew({}).maxRounds, 3, 'default');
  assert.equal(resolveCrew({ maxRounds: 0 }).maxRounds, 3, '0 means "not set" for the 3D crew');
  assert.equal(resolveCrew({ maxRounds: 99 }).maxRounds, 12, 'hard ceiling');
  assert.equal(resolveCrew({ maxRounds: 'abc' }).maxRounds, 3);
  assert.equal(resolveCrew({ maxRounds: 1 }).maxRounds, 1);
});

test('review limits: Vision persistence fires before the crew stops, for every round cap', () => {
  for (let rounds = 1; rounds <= 12; rounds++) {
    for (const asked of [undefined, '', 1, 2, 3, 5, 20]) {
      const { maxRounds, persistLimit } = resolveCrew({ maxRounds: rounds, persistLimit: asked });
      if (maxRounds < 2) {
        assert.equal(persistLimit, 0, 'a single review has nothing to persist');
        continue;
      }
      assert.ok(persistLimit >= 2, `rounds ${rounds}, asked ${asked}: one rejection never accepts a cut`);
      assert.ok(persistLimit <= maxRounds, `rounds ${rounds}, asked ${asked}: limit ${persistLimit} reachable`);
      if (maxRounds >= 3) assert.ok(persistLimit < maxRounds, `rounds ${rounds}, asked ${asked}: one round of margin`);
    }
  }
  assert.deepEqual(resolveCrew({ maxRounds: 3 }), { maxRounds: 3, persistLimit: 2 }, 'the old 3/3 tie');
  assert.deepEqual(resolveCrew({ maxRounds: 8 }), { maxRounds: 8, persistLimit: 3 });
  assert.deepEqual(resolveCrew({ maxRounds: 8, persistLimit: 0 }), { maxRounds: 8, persistLimit: 0 }, 'explicitly disabled');
});

test('review limits: crew (TypeScript) and 3D server (mjs) agree', () => {
  for (const maxRounds of [undefined, '', 0, 1, 2, 3, 4, 8, 12, 40, 'x']) {
    for (const persistLimit of [undefined, '', 0, -1, 1, 2, 3, 7, 'x']) {
      assert.deepEqual(resolveServer({ maxRounds, persistLimit }), resolveCrew({ maxRounds, persistLimit }), `${maxRounds}/${persistLimit}`);
    }
  }
  assert.deepEqual(reviewLimitsFromEnv({ WHATIF_REVIEW_MAX_ROUNDS: '8' }), { maxRounds: 8, persistLimit: 3 });
});

test('review limits: simulated rejections of one cut are accepted with limitations before the last round', () => {
  for (const rounds of [2, 3, 4, 8]) {
    const { maxRounds, persistLimit } = resolveCrew({ maxRounds: rounds });
    let history = {};
    let acceptedAt = null;
    for (let round = 1; round <= maxRounds; round++) {
      const res = applyVisionPersistence({
        blocking: ['VISION: C08 the card is not on the terminal'],
        warnings: [],
        history,
        inputHash: `h${round}`,
        cutHashes: { C08: `edit-${round}` }, // the DoP edits the cut every round
        qaCuts: [{ id: 'C08', ok: true }],
        limit: persistLimit,
      });
      history = res.history;
      if (res.blocking.length === 0) {
        acceptedAt = round;
        break;
      }
    }
    assert.ok(acceptedAt !== null && acceptedAt <= maxRounds, `rounds ${rounds}: accepted at ${acceptedAt}`);
    if (maxRounds >= 3) assert.ok(acceptedAt < maxRounds, `rounds ${rounds}: margin kept`);
  }
});

test('review limits: wiring', () => {
  const crew = read('../src/orchestrator/studio3d-crew.ts');
  assert.doesNotMatch(crew, /config\.reviewMaxRounds \|\| 3\), 3\)/, 'no more hard clamp to 3');
  assert.match(crew, /resolveReviewLimits\(\{/);
  assert.match(crew, /Au \$\{persistLimit\}e refus/);
  const server = read('../studio-3d/mcp/server.mjs');
  assert.match(server, /limit: reviewLimitsFromEnv\(\)\.persistLimit/);
});
