// Review-round and Vision-persistence limits for the 3D crew, from the environment.
//
// The crew used to clamp WHATIF_REVIEW_MAX_ROUNDS to 3 whatever .env said (8), while a cut
// rejected by Vision is only "accepted with limitations" after WHATIF_3D_VISION_PERSIST_LIMIT
// (3) rejections in a row: with both at 3 the persistence fired at best on the very last round,
// and never if the DoP skipped that cut once. The persistence limit is now derived from the
// round limit so it always leaves at least one round of margin when there is room for it.
//
// Mirrored in src/orchestrator/config.ts (resolveReviewLimits); test/studio3d-review-limits
// checks both give the same result.

export const DEFAULT_REVIEW_ROUNDS = 3;
export const MAX_REVIEW_ROUNDS = 12;
export const DEFAULT_PERSIST_LIMIT = 3;
/** One rejection is never enough to accept a cut over the reviewer. */
export const MIN_PERSIST_LIMIT = 2;

function intOr(raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

/**
 * @param {{ maxRounds?: unknown, persistLimit?: unknown }} raw env strings or numbers
 * @returns {{ maxRounds: number, persistLimit: number }} persistLimit 0 = disabled
 */
export function resolveReviewLimits({ maxRounds, persistLimit } = {}) {
  const roundsAsked = intOr(maxRounds, DEFAULT_REVIEW_ROUNDS);
  const rounds = Math.min(MAX_REVIEW_ROUNDS, Math.max(1, roundsAsked || DEFAULT_REVIEW_ROUNDS));
  const asked = intOr(persistLimit, DEFAULT_PERSIST_LIMIT);
  if (asked <= 0 || rounds < MIN_PERSIST_LIMIT) return { maxRounds: rounds, persistLimit: 0 };
  // Strictly below the round limit when possible (one round of margin), never below 2.
  const ceiling = Math.max(MIN_PERSIST_LIMIT, rounds - 1);
  return { maxRounds: rounds, persistLimit: Math.min(Math.max(MIN_PERSIST_LIMIT, asked), ceiling) };
}

export function reviewLimitsFromEnv(env = process.env) {
  return resolveReviewLimits({ maxRounds: env.WHATIF_REVIEW_MAX_ROUNDS, persistLimit: env.WHATIF_3D_VISION_PERSIST_LIMIT });
}
