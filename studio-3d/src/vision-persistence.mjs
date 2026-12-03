// Per-cut persistence of Vision review rejections.
//
// Recent runs ended on "Limite de 3 tours de revue atteinte" 18 times, mostly because
// one cut was rejected again and again for the same subjective reason (2b8j6z6kixc3:
// C08 "card on terminal" rejected 10+ times) while everything else passed, so the
// user had to relaunch the whole crew.
//
// Policy (server-side, deterministic, never driven by the model):
//  - A cut's streak only grows when THAT cut's content changed since its last counted
//    rejection: re-requesting a review, or editing other cuts, never counts as another
//    attempt on it.
//  - A VISION blocking item is demoted to a warning only when EVERY cut it names has been
//    rejected `limit` reviews in a row AND passes deterministic QA. Items that name no
//    cut, deterministic blockers and QA failures are never demoted.
//  - limit <= 0 disables demotion.

const CUT_ID_RE = /\bC\d{2,3}\b/g;

export function cutIdsIn(text) {
  return [...new Set(String(text || '').match(CUT_ID_RE) || [])];
}

/**
 * @param {object} p
 * @param {string[]} p.blocking         verdict blocking items (VISION items start with "VISION: ")
 * @param {string[]} p.warnings
 * @param {{ lastInputHash?: string, cuts?: Record<string, { streak: number }> }} p.history
 * @param {string} p.inputHash          hash of the reviewed board inputs
 * @param {Record<string, string>} p.cutHashes  content hash per cut id
 * @param {Array<{ id: string, ok?: boolean }>} p.qaCuts  deterministic QA per cut
 * @param {number} p.limit
 */
export function applyVisionPersistence({ blocking, warnings, history, inputHash, cutHashes = {}, qaCuts = [], limit = 3 }) {
  const prev = history && typeof history === 'object' ? history : {};
  const prevCuts = prev.cuts && typeof prev.cuts === 'object' ? prev.cuts : {};
  const isVision = (item) => typeof item === 'string' && item.startsWith('VISION: ');
  const rejectedNow = new Set(blocking.filter(isVision).flatMap(cutIdsIn));
  const cuts = {};
  for (const id of rejectedNow) {
    const before = prevCuts[id];
    const hash = cutHashes[id] ?? null;
    const edited = !before || (before.cutHash ?? null) !== hash;
    cuts[id] = { streak: edited ? (before?.streak || 0) + 1 : Math.max(1, before.streak || 0), cutHash: hash };
  }
  const nextHistory = { lastInputHash: inputHash, cuts, updatedAt: new Date().toISOString() };

  const qaOk = new Map(qaCuts.map((c) => [c.id, c.ok !== false]));
  const accepted = [];
  const keptBlocking = [];
  const nextWarnings = [...warnings];
  for (const item of blocking) {
    const ids = isVision(item) ? cutIdsIn(item) : [];
    const demote =
      limit > 0 &&
      ids.length > 0 &&
      ids.every((id) => (cuts[id]?.streak || 0) >= limit && qaOk.get(id) === true);
    if (demote) {
      const attempts = Math.max(...ids.map((id) => cuts[id].streak));
      accepted.push({ cuts: ids, attempts, issue: item.slice('VISION: '.length) });
      nextWarnings.push(`VISION_ACCEPTED_AFTER_${attempts}_ATTEMPTS (${ids.join(', ')}): ${item.slice('VISION: '.length)}`);
    } else {
      keptBlocking.push(item);
    }
  }
  const persistentCuts = Object.fromEntries(Object.entries(cuts).filter(([, v]) => v.streak >= 2).map(([k, v]) => [k, v.streak]));
  return { blocking: keptBlocking, warnings: nextWarnings, history: nextHistory, accepted, persistentCuts };
}
