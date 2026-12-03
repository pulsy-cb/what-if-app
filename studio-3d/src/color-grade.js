// Canonical per-cut color grading / look definitions & episode grade-variety audit.
// Pure browser & Node safe (no Node builtins, zero external deps).

export const LOOK_GRADES = Object.freeze({
  vibrant: Object.freeze({
    id: 0,
    name: 'vibrant',
    description: 'Clean, vivid default look for bright everyday narrative scenes.',
    lowSaturation: false,
  }),
  drama: Object.freeze({
    id: 1,
    name: 'drama',
    description: 'Deeper contrast and subtle warm-cool split for emotional peaks and confrontations.',
    lowSaturation: false,
  }),
  memory: Object.freeze({
    id: 2,
    name: 'memory',
    description: 'Warm nostalgic pastel-sepia grade for flashbacks, memories, and "before" moments.',
    lowSaturation: true,
  }),
  tension: Object.freeze({
    id: 3,
    name: 'tension',
    description: 'Cool desaturated teal/slate grade for counter-examples ("À éviter"), conflict, and suspense.',
    lowSaturation: true,
  }),
  revelation: Object.freeze({
    id: 4,
    name: 'revelation',
    description: 'Bright, crisp lift for payoffs, solutions, discoveries, and clarity beats.',
    lowSaturation: false,
  }),
  nightmare: Object.freeze({
    id: 5,
    name: 'nightmare',
    description: 'Dark crimson-violet stylized tint for dread, panic, or horror beats.',
    lowSaturation: true,
  }),
  rewind: Object.freeze({
    id: 6,
    name: 'rewind',
    description: 'Cool cyan-magenta shift for recaps, rewinds, and time-jump transitions.',
    lowSaturation: false,
  }),
});

export const LOOK_GRADE_NAMES = Object.freeze(Object.keys(LOOK_GRADES));

export const LOOK_GRADE_MAP = Object.freeze(
  Object.fromEntries(LOOK_GRADE_NAMES.map((name) => [name, LOOK_GRADES[name].id]))
);

export function isValidLookGrade(value) {
  if (typeof value !== 'string') return false;
  return Object.hasOwn(LOOK_GRADE_MAP, value.trim().toLowerCase());
}

export function isLowSaturationLook(look) {
  const norm = typeof look === 'string' ? look.trim().toLowerCase() : 'vibrant';
  return Boolean(LOOK_GRADES[norm]?.lowSaturation);
}

/**
 * Normalize a single look/grade value, returning null when unset or 'default'/'none'.
 */
export function resolveLookGrade(value) {
  if (value === undefined || value === null) return null;
  const norm = String(value).trim().toLowerCase();
  if (!norm || norm === 'default' || norm === 'none') return null;
  return Object.hasOwn(LOOK_GRADE_MAP, norm) ? norm : null;
}

/**
 * Resolve the effective look/grade for a cut:
 *   cut.look -> cut.grade -> episode.look -> episode.grade -> 'vibrant'
 * Guarantees strict per-cut isolation (never inherits from a previous cut).
 */
export function resolveCutLook(cut, episode = null) {
  const cutRaw = cut?.look ?? cut?.grade;
  const cutNorm = resolveLookGrade(cutRaw);
  if (cutNorm) return cutNorm;
  const epRaw = episode?.look ?? episode?.grade;
  const epNorm = resolveLookGrade(epRaw);
  if (epNorm) return epNorm;
  return 'vibrant';
}

const CONTRAST_BEAT_RE = /\b(a eviter|erreur|piege|mauvais|flashback|souvenir|revelation|solution|secret|verite|tension|choc|drame|panique|cauchemar|regret|conflit|dispute|don't|dont|avoid|mistake|trap|wrong|flashback|memory|instead|reveal|truth|panic|nightmare|payoff|twist)\b/i;

function normalizeTextForContrast(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const NEGATIVE_EMOTIONS = new Set(['angry', 'sad', 'fear', 'disgust', 'tense', 'anxious', 'shocked', 'stressed', 'cry']);
const POSITIVE_EMOTIONS = new Set(['happy', 'joy', 'relaxed', 'proud', 'relieved', 'excited', 'smile']);

/**
 * Informational episode-level audit: warn if an episode with clear contrast / counter-example /
 * flashback / emotional-shift beats leaves every cut in the exact same flat look.
 */
export function auditEpisodeGradeVariety(episode, { cards = [] } = {}) {
  const cuts = Array.isArray(episode?.cuts) ? episode.cuts : [];
  if (cuts.length < 4) return [];

  const resolvedLooks = cuts.map((c) => resolveCutLook(c, episode));
  const uniqueLooks = new Set(resolvedLooks);
  if (uniqueLooks.size > 1) return [];

  const cardById = new Map((cards || []).map((c) => [c.id, c]));
  const contrastCuts = [];
  let hasNegEmotion = false;
  let hasPosEmotion = false;
  let hasNegToneOverlay = false;
  let hasPosToneOverlay = false;

  for (const cut of cuts) {
    const card = cardById.get(cut.id);
    const texts = [
      cut.label,
      cut.subject,
      card?.see,
      card?.change,
      cut.overlay?.text,
      cut.overlay?.title,
      cut.overlay?.sub,
      cut.overlay?.header,
      ...(cut.overlays || []).flatMap((o) => [o?.text, o?.title, o?.sub, o?.header]),
    ].filter(Boolean).join(' ');

    if (CONTRAST_BEAT_RE.test(normalizeTextForContrast(texts))) {
      contrastCuts.push(cut.id);
    }

    for (const ov of [cut.overlay, ...(cut.overlays || [])]) {
      if (!ov || typeof ov !== 'object') continue;
      const tone = String(ov.tone || ov.mark || '').toLowerCase();
      if (['bad', 'danger', 'error', 'warn', 'warning', 'negative', 'red', 'cross', 'x'].includes(tone)) hasNegToneOverlay = true;
      if (['good', 'ok', 'success', 'positive', 'green', 'check'].includes(tone)) hasPosToneOverlay = true;
    }

    for (const a of cut.actors || []) {
      const emos = [a.emotion, ...(a.beats || []).map((b) => b.emotion)].filter(Boolean).map((e) => String(e).toLowerCase());
      for (const e of emos) {
        if (NEGATIVE_EMOTIONS.has(e)) hasNegEmotion = true;
        if (POSITIVE_EMOTIONS.has(e)) hasPosEmotion = true;
      }
    }
  }

  const hasContrastSignal =
    contrastCuts.length >= 1 ||
    (hasNegToneOverlay && hasPosToneOverlay) ||
    (hasNegEmotion && hasPosEmotion);

  if (!hasContrastSignal) return [];

  const flatLook = [...uniqueLooks][0];
  const sampleIds = contrastCuts.slice(0, 3);
  return [{
    code: 'FLAT_COLOR_GRADING',
    severity: 'warning',
    cutId: sampleIds[0] || cuts[0].id,
    detail: `All ${cuts.length} cuts use the same "${flatLook}" look despite contrast/emotional beats${sampleIds.length ? ` (${sampleIds.join(', ')})` : ''}`,
    measure: { cutsCount: cuts.length, uniqueLooks: 1, look: flatLook, contrastCuts: sampleIds },
    hint: `Vary cut.look across narrative beats (e.g. "tension" on counter-examples/conflict, "memory" on flashbacks, "drama" on emotional peaks, "revelation" on payoffs) instead of leaving every cut in "${flatLook}".`,
  }];
}
