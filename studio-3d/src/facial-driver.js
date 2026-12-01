import { naturalBlinks } from '../vendor/text-to-vrma/facialPerformance.js';

const ALL_PRESETS = [
  'happy', 'angry', 'sad', 'relaxed', 'surprised', 'neutral',
  'star_eyes', 'cat_smile',
  'blink', 'blinkLeft', 'blinkRight', 'aa', 'ih', 'ou', 'ee', 'oh',
  'lookUp', 'lookDown', 'lookLeft', 'lookRight',
];

export const EMOTION_RECIPES = {
  neutral: { neutral: 0.0 },
  happy: { happy: 0.92 },
  happy_star: { happy: 0.55, surprised: 0.18 },
  laugh: { happy: 0.96 },
  smile: { happy: 0.65 },
  smug: { happy: 0.52, relaxed: 0.45 },
  cool: { relaxed: 0.68, happy: 0.28 },
  determined: { angry: 0.68, relaxed: 0.14 },
  angry: { angry: 0.96 },
  furious: { angry: 1.0, surprised: 0.32 },
  annoyed: { angry: 0.68, sad: 0.22 },
  disgust: { angry: 0.68, sad: 0.46 },
  sad: { sad: 0.90 },
  cry: { sad: 1.0, blink: 0.38 },
  surprised: { surprised: 0.96 },
  shock: { surprised: 1.0 },
  scared: { sad: 0.55, surprised: 0.72 },
  terrified: { sad: 0.65, surprised: 0.96 },
  fear: { sad: 0.58, surprised: 0.58 },
  worried: { sad: 0.68, angry: 0.28 },
  shy: { happy: 0.42, sad: 0.28, relaxed: 0.25 },
  oops: { surprised: 0.62, happy: 0.30 },
  dizzy: { surprised: 0.42, sad: 0.36, relaxed: 0.34 },
  tired: { relaxed: 0.72, sad: 0.38, blink: 0.34 },
  relaxed: { relaxed: 0.68 },
  cat_smile: { cat_smile: 0.95 },
  playful: { cat_smile: 0.85, happy: 0.25 },
  wink_l: { blinkLeft: 1.0, happy: 0.45 },
  wink_r: { blinkRight: 1.0, happy: 0.45 },
  wink: { blinkLeft: 1.0, happy: 0.45 },
};

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-5, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function evalKeys(keys, t) {
  if (!keys || !keys.length) return 0;
  if (t <= keys[0].t) return keys[0].w;
  if (t >= keys[keys.length - 1].t) return keys[keys.length - 1].w;
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i].t) {
      const a = keys[i - 1], b = keys[i];
      const u = (t - a.t) / Math.max(1e-6, b.t - a.t);
      return a.w + (b.w - a.w) * u;
    }
  }
  return 0;
}

function frenchWordVowels(word) {
  const clean = String(word || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const groups = clean.match(/(?:eau|au|ou|eu|ai|ei|oi|[aeiouy])/g) || [];
  return groups.map((g) => {
    if (g === 'ou' || g === 'u') return 'ou';
    if (g === 'o' || g === 'au' || g === 'eau' || g === 'oi') return 'oh';
    if (g === 'i' || g === 'y') return 'ih';
    if (g === 'e' || g === 'eu' || g === 'ai' || g === 'ei') return 'ee';
    return 'aa';
  });
}

/**
 * Normalize dialogueSpans supporting { start, end }, { startSec, endSec }, and { startWord, endWord }.
 */
export function normalizeDialogueSpans(dialogueSpans = [], words = []) {
  const out = [];
  const seen = new Set();
  for (const raw of dialogueSpans || []) {
    if (!raw || typeof raw !== 'object' || !raw.speaker) continue;
    let start = Number(raw.start ?? raw.startSec ?? raw.fromSec);
    let end = Number(raw.end ?? raw.endSec ?? raw.toSec);
    const sw = raw.startWord ?? raw.fromWord;
    const ew = raw.endWord ?? raw.toWord;
    if (!Number.isFinite(start) && Number.isInteger(sw) && words[sw]) {
      start = Number(words[sw].s);
    }
    if (!Number.isFinite(end) && Number.isInteger(ew) && words[ew]) {
      end = Number(words[ew].e);
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const key = `${raw.speaker}|${start.toFixed(3)}|${end.toFixed(3)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...raw, speaker: String(raw.speaker), start, end });
  }
  return out;
}

/**
 * STRICT dialogue-only word-level lip-sync builder.
 * Mouth visemes are generated EXCLUSIVELY for words inside `dialogueSpans` whose `speaker === actorId`.
 * During narrator voice-over (`speaker !== actorId`), mouth weights are strictly 0.000!
 */
export function buildStrictDialogueLipSync(words = [], dialogueSpans = [], actorId = '') {
  const mouthTracks = {};
  const normalized = normalizeDialogueSpans(dialogueSpans, words);
  const mySpans = normalized.filter((sp) => sp.speaker === actorId);
  if (!mySpans.length || !words.length) return { mouthTracks, mySpans };

  const pushMouth = (name, t, w) => {
    (mouthTracks[name] ??= [{ t: 0, w: 0 }]).push({ t, w });
  };

  for (const wObj of words) {
    const mid = (wObj.s + wObj.e) * 0.5;
    const span = mySpans.find((sp) => mid >= sp.start && mid <= sp.end);
    if (!span) continue; // Narrator or another character -> strictly silent!

    const vowels = frenchWordVowels(wObj.w);
    if (!vowels.length) continue;
    const dur = Math.max(0.06, wObj.e - wObj.s);
    const step = dur / vowels.length;
    const loud = span.loudness ?? 0.85;
    vowels.forEach((v, idx) => {
      const t0 = wObj.s + idx * step;
      pushMouth(v, Math.max(0, t0 - 0.01), 0);
      pushMouth(v, t0 + step * 0.45, loud);
      pushMouth(v, t0 + step * 0.95, 0);
    });
  }

  for (const [name, keys] of Object.entries(mouthTracks)) {
    keys.sort((a, b) => a.t - b.t);
    keys.push({ t: 999, w: 0 });
  }
  return { mouthTracks, mySpans };
}

export function createFacialTrack({
  actorId = 'actor',
  duration = 18.0,
  seed = 'actor',
  emotionBeats = [],
  words = [],
  dialogueSpans = [],
} = {}) {
  const emotionAt = (t) => {
    const weights = {};
    for (const b of emotionBeats) {
      if (t < b.start || t > b.end) continue;
      const fadeIn = Math.min(0.24, (b.end - b.start) * 0.22);
      const fadeOut = Math.min(0.24, (b.end - b.start) * 0.22);
      const env = smoothstep(b.start, b.start + fadeIn, t) * (1 - smoothstep(b.end - fadeOut, b.end, t));
      const recipe = EMOTION_RECIPES[b.emotion] || { [b.emotion]: b.weight ?? 0.75 };
      const scale = b.intensity ?? 1.0;
      for (const [k, v] of Object.entries(recipe)) {
        weights[k] = Math.max(weights[k] || 0, v * scale * env);
      }
    }
    return weights;
  };

  const blinkKeys = naturalBlinks(duration, {
    seed,
    suppressAt: (t) => {
      const e = emotionAt(t);
      return (e.surprised || 0) > 0.45 || (e.blinkLeft || 0) > 0.3 || (e.blinkRight || 0) > 0.3;
    },
  });

  const { mouthTracks, mySpans } = buildStrictDialogueLipSync(words, dialogueSpans, actorId);

  return {
    isAuthorizedToSpeak(tSec) {
      return mySpans.some((sp) => tSec >= sp.start - 0.02 && tSec <= sp.end + 0.02);
    },
    apply(vrm, tSec, overrideEmotion = null) {
      const em = vrm.expressionManager;
      if (!em) return { speakingEnergy: 0, mouthOpen: 0, authorized: false };

      for (const p of ALL_PRESETS) {
        try { em.setValue(p, 0); } catch {}
      }

      const emo = emotionAt(tSec);
      let swapBlink = 0;
      if (overrideEmotion && overrideEmotion.emotion) {
        const dt = Math.max(0, tSec - (overrideEmotion.sinceSec ?? tSec));
        const ramp = smoothstep(0, 0.07, dt);
        if (dt >= 0 && dt < 0.07) {
          swapBlink = Math.sin((dt / 0.07) * Math.PI) * 0.75;
        }
        const ovRecipe = EMOTION_RECIPES[overrideEmotion.emotion] || { [overrideEmotion.emotion]: 0.8 };
        const ovInt = overrideEmotion.intensity ?? 1.0;
        for (const k of Object.keys(emo)) {
          emo[k] *= 1 - ramp;
        }
        for (const [k, v] of Object.entries(ovRecipe)) {
          emo[k] = Math.max(emo[k] || 0, v * ovInt * ramp);
        }
      }

      for (const [k, v] of Object.entries(emo)) {
        try { em.setValue(k, Math.min(1, v)); } catch {}
      }

      const isWinking = (emo.blinkLeft || 0) > 0.3 || (emo.blinkRight || 0) > 0.3;
      const blinkW = isWinking ? 0 : Math.max(evalKeys(blinkKeys, tSec), swapBlink, emo.blink || 0);
      if (blinkW > 0.001) {
        try { em.setValue('blink', Math.min(1, blinkW)); } catch {}
      }

      const authorized = mySpans.some((sp) => tSec >= sp.start - 0.02 && tSec <= sp.end + 0.02);
      let mouthOpen = 0;
      let speakingEnergy = 0;

      if (authorized) {
        for (const [mName, keys] of Object.entries(mouthTracks)) {
          const w = evalKeys(keys, tSec);
          if (w > 0.001) {
            try { em.setValue(mName, w); } catch {}
            if (w > mouthOpen) mouthOpen = w;
          }
        }
        speakingEnergy = Math.max(mouthOpen, 0.55);
      }
      // Strictly 0 mouth weights outside authorized dialogue spans!

      return { speakingEnergy, mouthOpen, authorized, emo };
    },
  };
}
