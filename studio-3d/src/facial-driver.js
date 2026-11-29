import { naturalBlinks } from '../vendor/text-to-vrma/facialPerformance.js';

const ALL_PRESETS = ['happy', 'angry', 'sad', 'relaxed', 'surprised', 'neutral', 'blink', 'aa', 'ih', 'ou', 'ee', 'oh'];

const EMOTION_RECIPES = {
  neutral: { neutral: 0.0 },
  happy: { happy: 0.78 },
  smile: { happy: 0.48 },
  angry: { angry: 0.85 },
  annoyed: { angry: 0.52, sad: 0.16 },
  sad: { sad: 0.78 },
  surprised: { surprised: 0.88 },
  shock: { surprised: 0.95 },
  fear: { sad: 0.45, surprised: 0.38 },
  worried: { sad: 0.42, surprised: 0.18 },
  relaxed: { relaxed: 0.62 },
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

/**
 * Convert French speech text into VRM vowel visemes (aa, ih, ou, ee, oh) with natural syllable pacing.
 */
function frenchSpeechVisemes(text) {
  const clean = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const out = [];
  for (const word of clean.split(/([\s,.!?;:'"-]+)/)) {
    if (/^[\s,.!?;:'"-]+$/.test(word)) {
      const pause = /[.!?]/.test(word) ? 1.8 : /[,;:]/.test(word) ? 1.0 : 0.35;
      out.push({ mouth: null, beats: pause });
      continue;
    }
    const groups = word.match(/(?:eau|au|ou|eu|ai|ei|oi|[aeiouy])/g) || [];
    for (const g of groups) {
      let mouth = 'aa';
      if (g === 'ou' || g === 'u') mouth = 'ou';
      else if (g === 'o' || g === 'au' || g === 'eau' || g === 'oi') mouth = 'oh';
      else if (g === 'i' || g === 'y') mouth = 'ih';
      else if (g === 'e' || g === 'eu' || g === 'ai' || g === 'ei') mouth = 'ee';
      else mouth = 'aa';
      out.push({ mouth, beats: 1.0 });
    }
  }
  return out;
}

export function createFacialTrack({ duration = 18.0, seed = 'actor', emotionBeats = [], speechSegments = [] } = {}) {
  const emotionAt = (t) => {
    const weights = {};
    for (const b of emotionBeats) {
      if (t < b.start || t > b.end) continue;
      const fadeIn = Math.min(0.28, (b.end - b.start) * 0.25);
      const fadeOut = Math.min(0.28, (b.end - b.start) * 0.25);
      const env = smoothstep(b.start, b.start + fadeIn, t) * (1 - smoothstep(b.end - fadeOut, b.end, t));
      const recipe = EMOTION_RECIPES[b.emotion] || { [b.emotion]: b.weight ?? 0.75 };
      const scale = b.intensity ?? 1.0;
      for (const [k, v] of Object.entries(recipe)) {
        weights[k] = Math.max(weights[k] || 0, v * scale * env);
      }
    }
    return weights;
  };

  // Precompute natural organic blinks from text-to-vrma, suppressed when surprised > 0.45
  const blinkKeys = naturalBlinks(duration, {
    seed,
    suppressAt: (t) => (emotionAt(t).surprised || 0) > 0.45,
  });

  // Precompute French lip-sync keyframes
  const mouthTracks = {};
  const pushMouth = (name, t, w) => {
    (mouthTracks[name] ??= [{ t: 0, w: 0 }]).push({ t, w });
  };
  for (const seg of speechSegments) {
    const visemes = frenchSpeechVisemes(seg.text || '');
    if (!visemes.length) continue;
    const totalBeats = visemes.reduce((s, v) => s + v.beats, 0);
    const span = Math.max(0.25, seg.end - seg.start);
    const beatDur = span / Math.max(1, totalBeats);
    const loud = seg.loudness ?? 0.78;
    let cur = seg.start;
    for (const v of visemes) {
      const len = v.beats * beatDur;
      if (v.mouth) {
        pushMouth(v.mouth, cur, 0);
        pushMouth(v.mouth, cur + len * 0.42, Math.min(1, loud));
        pushMouth(v.mouth, cur + len * 0.92, 0);
      }
      cur += len;
    }
  }
  for (const [name, keys] of Object.entries(mouthTracks)) {
    keys.push({ t: duration, w: 0 });
    keys.sort((a, b) => a.t - b.t);
  }

  return {
    apply(vrm, tSec) {
      const em = vrm.expressionManager;
      if (!em) return { speakingEnergy: 0 };

      for (const p of ALL_PRESETS) {
        try { em.setValue(p, 0); } catch {}
      }

      const emo = emotionAt(tSec);
      for (const [k, v] of Object.entries(emo)) {
        try { em.setValue(k, Math.min(1, v)); } catch {}
      }

      const blinkW = evalKeys(blinkKeys, tSec);
      if (blinkW > 0.001) {
        try { em.setValue('blink', blinkW); } catch {}
      }

      let speakingEnergy = 0;
      for (const [mName, keys] of Object.entries(mouthTracks)) {
        const w = evalKeys(keys, tSec);
        if (w > 0.001) {
          try { em.setValue(mName, w); } catch {}
          if (w > speakingEnergy) speakingEnergy = w;
        }
      }

      // Also check if currently inside any speech segment for body gesture energy
      for (const seg of speechSegments) {
        if (tSec >= seg.start && tSec <= seg.end) {
          speakingEnergy = Math.max(speakingEnergy, seg.loudness ?? 0.7);
        }
      }

      return { speakingEnergy, emo };
    },
  };
}
