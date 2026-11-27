import fs from 'node:fs';
import path from 'node:path';
import { buildSubprocessEnv, exec } from './exec.js';
import type { Tool, ToolResult } from './types.js';

const PY = process.env.PYTHON || 'python3';

export const VALID_MOODS = ['horror', 'tension', 'warm', 'quirky', 'mystery'] as const;
export type EpisodeMood = (typeof VALID_MOODS)[number];

export const VALID_TIMES = ['day', 'dusk', 'night'] as const;
export type EpisodeTime = (typeof VALID_TIMES)[number];

export const VALID_LOOKS = ['memory', 'tension', 'revelation', 'nightmare', 'rewind', 'none'] as const;
export type ShotLook = (typeof VALID_LOOKS)[number];

export const VALID_FX_KINDS = [
  'flash',
  'shake',
  'fade',
  'punch',
  'glitch',
  'vignette_pulse',
  'freeze',
  'blackout',
  'whip-left',
  'whip-right',
] as const;
export type FxKind = (typeof VALID_FX_KINDS)[number];

export const VALID_BEDS = ['bed_tension', 'bed_mystery', 'bed_warm', 'bed_quirky', 'none'] as const;
export type MusicBed = (typeof VALID_BEDS)[number];

export const VALID_VIEWS = ['front', 'reverse', 'left', 'right', '3/4-left', '3/4-right'] as const;
export const VALID_MOVES = ['push', 'pull', 'pan', 'track', 'whip', 'snap', 'still'] as const;

export const FX_DEFAULTS: Record<string, { len: number; amp?: number; o?: number; color?: string }> = {
  flash: { len: 6, o: 0.72 },
  shake: { len: 12, amp: 8 },
  fade: { len: 8 },
  punch: { len: 10 },
  glitch: { len: 8 },
  vignette_pulse: { len: 14 },
  freeze: { len: 12 },
  blackout: { len: 10 },
  'whip-left': { len: 8 },
  'whip-right': { len: 8 },
};

export const MOOD_DEFAULT_BED: Record<string, string> = {
  horror: 'bed_tension',
  tension: 'bed_tension',
  warm: 'bed_warm',
  quirky: 'bed_quirky',
  mystery: 'bed_mystery',
};

// Synchronized with pipeline/shotlist.py NO_CUT_AFTER (FR + EN inseparable function words)
export const NO_CUT_AFTER = new Set<string>([
  'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'd', 'au', 'aux',
  'ce', 'cet', 'cette', 'ces', 'mon', 'ton', 'son', 'ma', 'ta', 'sa', 'mes', 'tes', 'ses', 'nos', 'vos', 'leurs',
  'je', 'tu', 'il', 'elle', 'on', 'nous', 'vous', 'ils', 'elles', 'se', 's', 'ne', 'n', 'y', 'en',
  'a', 'dans', 'par', 'pour', 'vers', 'avec', 'sans', 'sous', 'sur', 'chez', 'entre',
  'et', 'ou', 'mais', 'donc', 'or', 'ni', 'car', 'que', 'qu', 'qui', 'dont', 'si', 'comme',
  'plus', 'moins', 'tres', 'trop', 'tout', 'toute', 'tous', 'toutes', 'meme', 'autre', 'autres',
  'demi', 'semi', 'non', 'pas', 'peu', 'bien',
  'ai', 'as', 'ont', 'avais', 'avait', 'avaient', 'suis', 'es', 'est', 'sommes', 'etes', 'sont',
  'etais', 'etait', 'etaient', 'vais', 'vas', 'va', 'allais', 'allait', 'allaient', 'peux', 'peut',
  'pouvais', 'pouvait', 'voulais', 'voulait', 'dois', 'doit', 'devait', 'commence', 'essayait', 'essaye',
  // English determiners, subject pronouns, prepositions & auxiliaries
  'the', 'an', 'this', 'that', 'these', 'those', 'my', 'your', 'his', 'her', 'its', 'our', 'their',
  'every', 'each', 'any', 'some', 'no', 'another',
  'i', 'he', 'she', 'we', 'they', 'who', 'which', 'whose',
  'to', 'of', 'in', 'on', 'at', 'by', 'for', 'with', 'from', 'into', 'onto', 'upon', 'under', 'over',
  'through', 'between', 'among', 'without', 'within', 'during', 'before', 'after', 'until', 'till',
  'toward', 'towards', 'against', 'about', 'around', 'and', 'but', 'if', 'when', 'while', 'because', 'although', 'though',
  'am', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did',
  'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might', 'must', 'not', 'very', 'too', 'so',
  "didn't", "don't", "doesn't", "wasn't", "weren't", "couldn't", "wouldn't", "shouldn't",
  "haven't", "hasn't", "hadn't", "won't", "can't", "isn't", "aren't", "i'm", "i've", "i'd", "i'll",
  "she's", "he's", "they're", "we're", "you're", "it's", "that's", "there's",
]);

export const COMPOUND_CONNECTORS = new Set<string>([
  'meme|si', 'parce|que', 'parce|qu', 'pendant|que', 'pendant|qu',
  'alors|que', 'alors|qu', 'tandis|que', 'avant|que', 'avant|de',
  'apres|que', 'apres|avoir', 'sans|que', 'bien|que', 'pour|que',
  'afin|que', 'afin|de', 'des|que', 'jusqu|a', 'au|lieu',
  'even|though', 'even|if', 'as|if', 'as|though', 'as|soon',
  'so|that', 'in|order', 'in|front', 'next|to', 'out|of',
  'instead|of', 'because|of', 'on|the', 'in|the', 'at|the',
  'to|the', 'of|the', 'from|the', 'into|the', 'all|of',
]);

export type WordToken = { w: string; s: number; e: number; p?: string };

export function bareAscii(w: string): string {
  return String(w ?? '')
    .toLowerCase()
    .replace(/\u2019/g, "'")
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9']/g, '')
    .replace(/^'+|'+$/g, '');
}

function cleanFrenchSpacing(text: string): string {
  return text
    .replace(/\b([A-Za-zÀ-ÖØ-öø-ÿ]+)-\s+t-\s+(il|elle|on|ils|elles)\b/gi, '$1-t-$2')
    .replace(/\b([A-Za-zÀ-ÖØ-öø-ÿ]+)-\s+(je|tu|il|elle|on|nous|vous|ils|elles|ce|la|le|les|moi|toi|lui|leur|y|en)\b/gi, '$1-$2');
}

function joinWordsClause(words: WordToken[], start: number, endExclusive: number): string {
  const parts: string[] = [];
  for (let i = start; i < endExclusive && i < words.length; i++) {
    const w = words[i];
    if (!w) continue;
    const rawW = String(w.w ?? '').trim();
    const rawP = String(w.p ?? '').trim();
    if (!rawW) continue;
    parts.push(rawP && !rawW.endsWith(rawP) ? `${rawW}${rawP}` : rawW);
  }
  return cleanFrenchSpacing(
    parts
      .join(' ')
      .replace(/:\s*«/g, ' : « ')
      .replace(/([.!?…])»/g, '$1 »')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

/** Local copy of paceTarget so plan-shots.ts has zero circular imports with whatif.ts (exact same thresholds). */
export function rhythmLimits(durSec: number, aspect: string = '16:9'): { minCutsPerMin: number; maxShotSec: number; label: string } {
  if (durSec <= 30) return { minCutsPerMin: 24, maxShotSec: 3.8, label: 'short clip' };
  if (durSec <= 150) return { minCutsPerMin: 20, maxShotSec: 5.0, label: 'short (under 2.5 min)' };
  if (aspect === '9:16') return { minCutsPerMin: 20, maxShotSec: 5.0, label: 'vertical short (9:16, any length)' };
  return { minCutsPerMin: 10, maxShotSec: 9.0, label: 'long video (3-6 s per shot)' };
}

function detectAspect(projectRoot: string, ep?: any): '16:9' | '9:16' {
  const a = String(ep?.aspect ?? '');
  if (a === '9:16' || a === '16:9') return a;
  try {
    const cfg = fs.readFileSync(path.join(projectRoot, 'src', 'studio.config.ts'), 'utf8');
    if (/aspect\s*:\s*['"]9:16['"]/.test(cfg) || (/width\s*:\s*1080\b/.test(cfg) && /height\s*:\s*1920\b/.test(cfg))) {
      return '9:16';
    }
  } catch {
    /* default 16:9 */
  }
  return '16:9';
}

export type WordWindow = {
  windowIndex: number;
  totalWindows: number;
  startWord: number;
  endWord: number; // inclusive
};

/**
 * Partition measured words into sentence-aligned windows (~180-220 words each) so long 3-15 min videos
 * are planned cleanly window-by-window while shorts (<= 280 words) stay in a single window.
 */
export function partitionWordsIntoWindows(words: WordToken[], targetWords = 195): WordWindow[] {
  const n = words.length;
  if (n === 0) return [];
  if (n <= 280) {
    return [{ windowIndex: 1, totalWindows: 1, startWord: 0, endWord: n - 1 }];
  }
  const ranges: Array<[number, number]> = [];
  let start = 0;
  while (start < n) {
    const remaining = n - start;
    if (remaining <= 260) {
      ranges.push([start, n - 1]);
      break;
    }
    const ideal = start + targetWords;
    const lo = Math.max(start + 120, ideal - 45);
    const hi = Math.min(n - 40, ideal + 55);
    let cutAfter = ideal;
    let bestScore = -1e9;
    for (let i = lo; i <= hi; i++) {
      const w = words[i];
      if (!w) continue;
      const p = String(w.p ?? w.w ?? '');
      const next = words[i + 1];
      const gap = next ? Math.max(0, Number(next.s ?? 0) - Number(w.e ?? 0)) : 0;
      let score = -Math.abs(i - ideal) * 0.25 + gap * 10;
      if (/[.?!…]$/.test(p)) score += 60;
      else if (/[:;—]$/.test(p)) score += 25;
      else if (/,$/.test(p)) score += 10;
      if (score > bestScore) {
        bestScore = score;
        cutAfter = i;
      }
    }
    ranges.push([start, cutAfter]);
    start = cutAfter + 1;
  }
  return ranges.map(([s, e], idx) => ({
    windowIndex: idx + 1,
    totalWindows: ranges.length,
    startWord: s,
    endWord: e,
  }));
}

export type IndexedWordsSummary = {
  text: string;
  windowIndex: number;
  totalWindows: number;
  startWord: number;
  endWord: number;
  totalWords: number;
  durSec: number;
  targetShotsMin: number;
  targetShotsMax: number;
};

/**
 * Format measured words.json as a compact indexed transcript for Agent-driven cutting (`plan_shots`).
 * Displays `[idx@X.Xs] word` at sentence boundaries / pauses / every 5 words, and `[idx] word` in between.
 */
export function formatIndexedWordsWindow(
  words: WordToken[],
  aspect: '16:9' | '9:16' = '9:16',
  requestedWindow = 1,
): IndexedWordsSummary {
  const windows = partitionWordsIntoWindows(words);
  if (!windows.length) {
    return {
      text: '(words.json is empty)',
      windowIndex: 1,
      totalWindows: 1,
      startWord: 0,
      endWord: 0,
      totalWords: 0,
      durSec: 0,
      targetShotsMin: 0,
      targetShotsMax: 0,
    };
  }
  const winIdx = Math.max(1, Math.min(windows.length, Math.floor(requestedWindow || 1)));
  const win = windows[winIdx - 1]!;
  const totalDurSec = Math.max(0.5, Number(words[words.length - 1]?.e ?? 0) - Number(words[0]?.s ?? 0));
  const winStartSec = Number(words[win.startWord]?.s ?? 0);
  const winEndSec = Number(words[win.endWord]?.e ?? winStartSec);
  const winDurSec = Math.max(0.5, winEndSec - winStartSec);
  const want = rhythmLimits(totalDurSec, aspect);
  const idealShotSec = aspect === '9:16' || totalDurSec <= 150 ? 2.25 : 4.2;
  const targetShotsMin = Math.max(2, Math.ceil((winDurSec / 60) * want.minCutsPerMin));
  const targetShotsMax = Math.max(targetShotsMin + 2, Math.round(winDurSec / Math.max(1.3, idealShotSec * 0.72)));

  const lines: string[] = [];
  let curLine: string[] = [];
  for (let i = win.startWord; i <= win.endWord; i++) {
    const w = words[i]!;
    const prev = i > win.startWord ? words[i - 1] : undefined;
    const prevP = String(prev?.p ?? prev?.w ?? '');
    const pause = prev ? Number(w.s ?? 0) - Number(prev.e ?? 0) : 0;
    const sentenceStart = i === win.startWord || /[.?!…:;—]$/.test(prevP) || pause > 0.35;
    if (sentenceStart && curLine.length > 0) {
      lines.push(curLine.join(' '));
      curLine = [];
    }
    const rawW = String(w.w ?? '').trim();
    const rawP = String(w.p ?? '').trim();
    const tok = rawP && !rawW.endsWith(rawP) ? `${rawW}${rawP}` : rawW;
    const showTime = sentenceStart || (i - win.startWord) % 5 === 0 || i === win.endWord;
    const tag = showTime ? `[${i}@${Number(w.s ?? 0).toFixed(1)}s]` : `[${i}]`;
    curLine.push(`${tag} ${tok}`);
    if (curLine.length >= 16) {
      lines.push(curLine.join(' '));
      curLine = [];
    }
  }
  if (curLine.length) lines.push(curLine.join(' '));

  const header =
    windows.length === 1
      ? `INDEXED SCRIPT WORDS (${words.length} words, ${totalDurSec.toFixed(1)}s, aspect=${aspect}) — ready for plan_shots:`
      : `INDEXED SCRIPT WORDS — Window ${win.windowIndex}/${win.totalWindows} (words ${win.startWord}..${win.endWord} of ${words.length}, ${winStartSec.toFixed(1)}s–${winEndSec.toFixed(1)}s, total ${totalDurSec.toFixed(1)}s, aspect=${aspect}):`;

  const rhythmLine =
    `Rhythm target (${want.label}): aim for ~${targetShotsMin}–${targetShotsMax} shots in this ${windows.length === 1 ? 'episode' : 'window'} ` +
    `(>= ${want.minCutsPerMin} cuts/min, max ${want.maxShotSec}s/shot, min 0.7s/shot, never cut after determiners/prepositions like le/la/un/de/the/a/to).`;

  const nextHint =
    windows.length > 1
      ? win.windowIndex < win.totalWindows
        ? `Long-video batching: call plan_shots({ episode, ${win.windowIndex === 1 ? 'mood, time, ' : 'append: true, '}finalize: false, shots: [...] }) for words ${win.startWord}..${win.endWord}; the tool will automatically return Window ${win.windowIndex + 1}/${win.totalWindows}.`
        : `Final window: call plan_shots({ episode, append: true, finalize: true, shots: [...] }) covering through word ${win.endWord} to finalize timeline.json.`
      : `Call plan_shots({ episode, mood, time, music?, cutBefore?, defaultSet, shots: [{ fromWord: 0, set, size, look?, fx?, sfx? }, ...] }) to direct the cut, atmosphere & sound in one shot! (Music is OFF by default — omit \`music\` unless the user explicitly asks for music.)`;

  const catalogLine =
    `Catalog hints — mood: horror|tension|warm|quirky|mystery (pick quirky for ironic/funny stories, NOT tension!) · time: day|dusk|night · ` +
    `music (optional, default none): none|bed_tension|bed_mystery|bed_warm|bed_quirky · sets: bedroom, home-bathroom (family tub/vanity), bathroom (public/school stalls), closet, living, kitchen, corridor, street, school/classroom, hospital, supermarket, restaurant, bus, car, subway, hotel, forest, beach, desert, pool, blank · ` +
    `move: still|snap|pull|pan|track|whip|push (VARY actively — max 55% same move, never 3 identical in a row, stop defaulting everything to slow push!) · ` +
    `look: memory|tension|revelation|nightmare · fx (min 2-3 per episode, include 1 in S1..S3 hook!): punch|flash|shake|glitch|vignette_pulse|freeze|blackout|whip-left|whip-right|fade · ` +
    `sfx (min 40% of shots!): cached clips (whoosh_fast, boom_impact, sub_drop, slap_hit, door_creak, door_slam, phone_notif, phone_vibrate, camera_shutter, cash_beep, gavel_hit, car_brake, siren_distant, gasp, crowd_gasp, clock_back, soft_thud, paper_land, clink, shatter, step, riser_tension, heartbeat_loop, vinyl_stop, ding, sparkle, buzzer, chair_scrape) OR custom { at, clip, prompt, secs, vol }.`;

  return {
    text: `${header}\n${rhythmLine}\n${nextHint}\n${catalogLine}\n\n${lines.join('\n')}`,
    windowIndex: win.windowIndex,
    totalWindows: win.totalWindows,
    startWord: win.startWord,
    endWord: win.endWord,
    totalWords: words.length,
    durSec: totalDurSec,
    targetShotsMin,
    targetShotsMax,
  };
}

export type ShotFxInput =
  | string
  | { kind: string; at?: string; len?: number; amp?: number; color?: string; o?: number };

export type ShotSfxInput =
  | string
  | { at?: string; clip: string; prompt?: string; secs?: number; vol?: number; align?: 'onset' | 'peak'; until?: string };

function resolveRelativeCue(sid: string, rawAt?: string, defaultOffset = '+4'): string {
  const s = String(rawAt ?? '').trim();
  if (!s) return defaultOffset ? `${sid}${defaultOffset}` : sid;
  if (/^[+-]\d+$/.test(s)) return `${sid}${s}`;
  return s;
}

/** Normalize a shot's `fx` shorthand or object into an `episode.json.fx` entry. */
export function normalizeShotFx(sid: string, raw: ShotFxInput | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const kind = raw.trim().toLowerCase();
    if (!kind || kind === 'none') return null;
    if (!(VALID_FX_KINDS as readonly string[]).includes(kind)) {
      throw new Error(`${sid}: unknown fx kind "${raw}" (valid: ${VALID_FX_KINDS.join(', ')})`);
    }
    const def = FX_DEFAULTS[kind] ?? { len: 8 };
    return { at: sid, kind, ...def };
  }
  if (typeof raw === 'object') {
    const kind = String(raw.kind ?? '').trim().toLowerCase();
    if (!kind || kind === 'none') return null;
    if (!(VALID_FX_KINDS as readonly string[]).includes(kind)) {
      throw new Error(`${sid}: unknown fx kind "${raw.kind}" (valid: ${VALID_FX_KINDS.join(', ')})`);
    }
    const def = FX_DEFAULTS[kind] ?? { len: 8 };
    const out: Record<string, unknown> = {
      at: resolveRelativeCue(sid, raw.at, ''),
      kind,
      len: typeof raw.len === 'number' && raw.len > 0 ? Math.round(raw.len) : def.len,
    };
    if (typeof raw.amp === 'number') out.amp = raw.amp;
    else if (def.amp !== undefined) out.amp = def.amp;
    if (typeof raw.o === 'number') out.o = raw.o;
    else if (def.o !== undefined) out.o = def.o;
    if (typeof raw.color === 'string' && raw.color.trim()) out.color = raw.color.trim();
    return out;
  }
  return null;
}

/** Normalize a shot's `sfx` array into `directorEvents` rows + optional custom `directorClips` specs. */
export function normalizeShotSfx(
  sid: string,
  rawList: ShotSfxInput[] | undefined,
): { events: unknown[][]; customClips: Record<string, [string, number]> } {
  const events: unknown[][] = [];
  const customClips: Record<string, [string, number]> = {};
  if (!Array.isArray(rawList)) return { events, customClips };
  for (const item of rawList) {
    if (typeof item === 'string') {
      const clip = item.trim();
      if (!clip) continue;
      events.push([`${sid}+4`, clip, 0.34]);
      continue;
    }
    if (item && typeof item === 'object') {
      const clip = String(item.clip ?? '').trim();
      if (!clip) continue;
      const cue = resolveRelativeCue(sid, item.at, '+4');
      const vol = typeof item.vol === 'number' && item.vol > 0 ? Math.min(0.85, Math.max(0.08, Number(item.vol.toFixed(3)))) : 0.34;
      const ev: unknown[] = [cue, clip, vol];
      if (item.align === 'peak' || item.until) {
        ev.push(item.align === 'peak' ? 'peak' : 'onset');
        if (item.until) ev.push(String(item.until).trim());
      }
      events.push(ev);
      if (typeof item.prompt === 'string' && item.prompt.trim()) {
        const secs = typeof item.secs === 'number' && item.secs > 0 ? Math.max(0.5, Math.min(20, item.secs)) : 1.2;
        customClips[clip] = [item.prompt.trim(), secs];
      }
    }
  }
  return { events, customClips };
}

/**
 * Pure TypeScript fallback identical to `scripts/plan.py` (schema 2 `timeline.json`)
 * used only when `skillDir/scripts/plan.py` is absent (e.g. isolated unit tests).
 */
export function buildTimelineFallback(slug: string, ep: any, words: WordToken[], projectRoot: string): any {
  const fps = Number(ep?.fps ?? 30);
  const lead = Number(ep?.lead ?? 2);
  const tail = Number(ep?.tail ?? 0.25);
  const shotsById = new Map<string, any>((ep?.shots ?? []).map((s: any) => [String(s.id), s]));
  const edit: any[] = Array.isArray(ep?.edit) ? ep.edit : [];
  const starts: number[] = [];
  let prev = 0;
  for (let k = 0; k < edit.length; k++) {
    const e = edit[k]!;
    const at = String(e.at ?? 'f:0').trim();
    let a = 0;
    if (at.startsWith('f:')) a = Math.max(0, Math.round(Number(at.slice(2))));
    else if (at.startsWith('s:')) a = Math.max(0, Math.round(Number(at.slice(2)) * fps));
    else if (at.startsWith('+')) a = prev + Math.round(Number(at.slice(1)));
    else a = k === 0 ? 0 : prev + 1;
    if (k === 0) a = 0;
    if (k > 0 && a <= prev) a = prev + 1;
    starts.push(a);
    prev = a;
  }
  const lastEndSec = words.length ? Number(words[words.length - 1]!.e ?? words[words.length - 1]!.s ?? 0) : 10;
  const end = Math.max((starts[starts.length - 1] ?? 0) + 15, Math.round((lastEndSec + tail) * fps));

  const segments: any[] = [];
  for (let k = 0; k < edit.length; k++) {
    const e = edit[k]!;
    const a = starts[k]!;
    const b = k + 1 < starts.length ? starts[k + 1]! : end;
    const t0 = Number(e.from ?? 0);
    const t1 = t0 + (b - a);
    const line = words
      .filter((w) => {
        const wf = Math.round(Number(w.s ?? 0) * fps) + lead;
        return wf >= a && wf < b;
      })
      .map((w) => {
        const p = String(w.p ?? '').trim();
        return p && !String(w.w).endsWith(p) ? `${w.w}${p}` : String(w.w);
      })
      .join(' ');
    const seg: any = { shot: e.shot, a, b, t0, t1, line };
    if (e.look) seg.look = e.look;
    segments.push(seg);
  }

  const segByShot = new Map<string, any>();
  for (const s of segments) if (!segByShot.has(s.shot)) segByShot.set(s.shot, s);
  const info: any[] = [];
  for (const [sid, first] of segByShot) {
    const d = shotsById.get(sid) ?? {};
    const len = first.t1 - first.t0;
    info.push({
      id: sid,
      size: d.size ?? '',
      key: typeof d.key === 'number' ? d.key : Math.floor(len / 2),
      len,
      first: first.a,
      line: first.line,
      note: d.note ?? '',
    });
  }

  const resolveFxFrame = (cue: string): number => {
    const s = String(cue ?? '').trim();
    if (s.startsWith('f:')) return Math.max(0, Math.round(Number(s.slice(2))));
    if (s.startsWith('s:')) return Math.max(0, Math.round(Number(s.slice(2)) * fps));
    const m = /^([A-Za-z0-9_]+)([+-]\d+)?$/.exec(s);
    if (m) {
      const seg = segByShot.get(m[1]!);
      if (seg) return Math.max(0, Number(seg.a) + (m[2] ? Number(m[2]) : 0));
    }
    return 0;
  };
  const fx = (Array.isArray(ep?.fx) ? ep.fx : []).map((e: any) => {
    const { at, ...rest } = e;
    return { ...rest, f: resolveFxFrame(String(at ?? 'f:0')) };
  });

  const pubDir = path.join(projectRoot, 'public', slug);
  const audio: Record<string, unknown> = {};
  for (const stem of ['voice', 'sfx', 'music']) {
    for (const ext of ['wav', 'mp3']) {
      if (fs.existsSync(path.join(pubDir, `${stem}.${ext}`))) {
        audio[stem] = `${slug}/${stem}.${ext}`;
        break;
      }
    }
  }
  const title = Array.isArray(ep?.title) ? ep.title.join(' ') : String(ep?.title ?? '');
  return { slug, title, fps, total: end, segments, shots: info, fx, audio };
}

/** Merge previously computed audio mix volumes & subtitles onto a freshly built timeline so edits never silently wipe them. */
export function preserveTimelineMixAndSubtitles(nextTl: any, prevTl: any, ep: any): any {
  if (!nextTl || typeof nextTl !== 'object') return nextTl;
  const prevAudio = prevTl?.audio && typeof prevTl.audio === 'object' ? prevTl.audio : null;
  const nextAudio: Record<string, unknown> = nextTl.audio && typeof nextTl.audio === 'object' ? { ...nextTl.audio } : {};

  if (prevAudio) {
    for (const [stem, volKey] of [
      ['voice', 'voiceVol'],
      ['sfx', 'sfxVol'],
      ['music', 'musicVol'],
    ] as const) {
      if (stem === 'music' && ep?.music !== true) {
        delete nextAudio.music;
        delete nextAudio.musicVol;
        continue;
      }
      if (!nextAudio[stem] && typeof prevAudio[stem] === 'string') {
        nextAudio[stem] = prevAudio[stem];
      }
      if (nextAudio[stem] && nextAudio[volKey] === undefined && typeof prevAudio[volKey] === 'number') {
        nextAudio[volKey] = prevAudio[volKey];
      }
    }
  } else if (ep?.music !== true) {
    delete nextAudio.music;
    delete nextAudio.musicVol;
  }
  nextTl.audio = nextAudio;

  if (ep?.subtitles === false) {
    delete nextTl.subtitles;
  } else if (!(Array.isArray(nextTl.subtitles) && nextTl.subtitles.length > 0) && Array.isArray(prevTl?.subtitles) && prevTl.subtitles.length > 0) {
    nextTl.subtitles = prevTl.subtitles;
  }
  return nextTl;
}

/** Run `plan.py` if present in `skillDir/scripts/plan.py`, else write identical schema-2 `timeline.json` via fallback. */
export async function syncEpisodeTimeline(
  projectRoot: string,
  slug: string,
  ep: any,
  words: WordToken[],
  skillDir?: string | null,
  signal?: AbortSignal,
): Promise<{ timeline: any; usedPlanPy: boolean; log: string }> {
  const planPy = skillDir ? path.join(skillDir, 'scripts', 'plan.py') : '';
  const tlPath = path.join(projectRoot, 'src', 'episodes', slug, 'timeline.json');
  let prevTl: any = null;
  if (fs.existsSync(tlPath)) {
    try {
      prevTl = JSON.parse(fs.readFileSync(tlPath, 'utf8'));
    } catch {
      prevTl = null;
    }
  }
  if (planPy && fs.existsSync(planPy)) {
    const r = await exec([PY, planPy, slug], {
      cwd: projectRoot,
      timeoutMs: 120_000,
      signal,
      env: buildSubprocessEnv(['WHATIF_SKILL_DIR', 'PYTHON']),
    });
    if (r.code !== 0) {
      throw new Error(`plan.py failed (exit ${r.code}): ${r.stderr || r.stdout}`.slice(0, 600));
    }
    const timeline = preserveTimelineMixAndSubtitles(JSON.parse(fs.readFileSync(tlPath, 'utf8')), prevTl, ep);
    fs.writeFileSync(tlPath, `${JSON.stringify(timeline, null, 1)}\n`);
    return { timeline, usedPlanPy: true, log: r.stdout.trim() };
  }
  const timeline = preserveTimelineMixAndSubtitles(buildTimelineFallback(slug, ep, words, projectRoot), prevTl, ep);
  fs.writeFileSync(tlPath, `${JSON.stringify(timeline, null, 1)}\n`);
  return { timeline, usedPlanPy: false, log: 'timeline.json generated via built-in planner' };
}

export type PlanShotInput = {
  fromWord: number;
  set: string;
  size?: string;
  view?: string;
  move?: string;
  accent?: string;
  look?: string;
  fx?: ShotFxInput;
  sfx?: ShotSfxInput[];
  evoke?: boolean;
  note?: string;
};

export type PlanShotsArgs = {
  episode: string;
  append?: boolean;
  finalize?: boolean;
  force?: boolean;
  mood?: EpisodeMood;
  time?: EpisodeTime;
  music?: MusicBed | boolean;
  cutBefore?: string;
  defaultSet?: string;
  title?: string[];
  titleCard?: boolean;
  opening?: { type?: string; note?: string };
  shots: PlanShotInput[];
};

export const planShots: Tool = {
  name: 'plan_shots',
  description:
    'Direct the narrative cut, atmosphere, locations, looks, VFX & SFX directly from the indexed spoken words (words.json) BEFORE stage_shots, then automatically build timeline.json. ' +
    'Replaces brittle Python keyword guessing: YOU choose where each shot cuts (`fromWord`), the real `set`, framing `size`, `mood`, `time`, `music` (+ pre-twist `cutBefore`), `look`, `fx`, and `sfx` (library clips OR custom ElevenLabs prompts). ' +
    'For shorts (<= 280 words), call once with all shots (`fromWord: 0`, ...). For long videos (> 280 words), call window-by-window (`finalize: false` on earlier windows, `append: true` on subsequent windows, `finalize: true` on the last window). ' +
    'Enforces objective rhythm & grammar guardrails only (strictly increasing `fromWord`, never cutting after inseparable function words, min/max shot duration & cuts/min pace).',
  policy: 'auto',
  mutating: true,
  schema: {
    type: 'object',
    properties: {
      episode: { type: 'string', description: 'Episode slug (e.g. "my-story").' },
      append: { type: 'boolean', description: 'For long videos (>280 words): true to append the next window of shots onto the previous batch.' },
      finalize: { type: 'boolean', description: 'Build timeline.json and run full-episode pace validation (default true; pass false on intermediate windows of a long video).' },
      force: { type: 'boolean', description: 'Explicitly allow overwriting an already-staged episode (otherwise non-append plan_shots refuses to wipe existing stage cards & sound direction).' },
      mood: { type: 'string', enum: [...VALID_MOODS], description: 'Story emotional tone (decides ambience and optional music bed when music is explicitly enabled).' },
      time: { type: 'string', enum: [...VALID_TIMES], description: 'Story time of day (day | dusk | night).' },
      music: {
        type: 'string',
        enum: [...VALID_BEDS],
        description: 'Optional underscore bed ("none" by default; pass "bed_tension" | "bed_mystery" | "bed_warm" | "bed_quirky" only when music is explicitly requested).',
      },
      cutBefore: { type: 'string', description: 'Shot ID or cue where the underscore music cuts cleanly right before the twist/climax (e.g. "S12" or "S12-12").' },
      defaultSet: { type: 'string', description: 'Primary location recipe slug (e.g. "bedroom", "living", "hospital", "supermarket").' },
      title: { type: 'array', items: { type: 'string' }, description: 'Optional 1-2 line hook title (only displayed if titleCard is true).' },
      titleCard: { type: 'boolean', description: 'Whether S1 displays a hook title card (default false).' },
      opening: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['objet', 'ecrit', 'contraste', 'choc', 'situation'] },
          note: { type: 'string' },
        },
      },
      shots: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            fromWord: { type: 'integer', description: '0-based word index in words.json where this shot begins (strictly increasing; S1 must be 0).' },
            set: { type: 'string', description: 'Real location slug for this shot (bedroom, closet, living, kitchen, corridor, street, hospital, supermarket, custom, etc.).' },
            size: { type: 'string', description: 'Framing size: wide | medium | close | insert | establishing | medium, low angle | medium, high angle | close, low angle | close, high angle.' },
            view: { type: 'string', enum: [...VALID_VIEWS] },
            move: { type: 'string', enum: [...VALID_MOVES] },
            accent: { type: 'string', description: 'Optional graphic/VFX hint: hook-title | stamp | tag | vfx:shock | vfx:focus | vfx:anger | vfx:sweat | vfx:question | vfx:sparkle.' },
            look: { type: 'string', enum: [...VALID_LOOKS], description: 'Optional colour grade on this shot (memory | tension | revelation | nightmare | rewind | none).' },
            fx: {
              description: 'Optional transition/impact FX: string kind ("punch", "shake", "flash", "glitch", "vignette_pulse", "freeze", "blackout", "whip-left", "whip-right", "fade") OR object { kind, at?, len?, amp?, color?, o? }.',
            },
            sfx: {
              type: 'array',
              description: 'Optional SFX events on this shot: each item is a cached clip name string ("door_creak") OR an object { at?, clip, prompt?, secs?, vol?, align?, until? } (custom prompt triggers ElevenLabs generation + cache). Pass [] to force silence on a shot.',
              items: {
                description: 'Cached clip name string OR { at?, clip, prompt?, secs?, vol?, align?, until? }',
              },
            },
            evoke: { type: 'boolean', description: 'Optional: true if this insert shot is an intentional visual evocation.' },
            note: { type: 'string', description: 'Optional brief director intention (appended to the exact spoken words of this shot).' },
          },
          required: ['fromWord', 'set'],
        },
      },
    },
    required: ['episode', 'shots'],
    additionalProperties: false,
  },
  async run(input: PlanShotsArgs, ctx): Promise<ToolResult> {
    const slug = String(input.episode ?? '').trim();
    if (!/^[A-Za-z0-9_-]+$/.test(slug)) throw new Error('episode must be a slug such as "my-episode"');
    const epDir = path.join(ctx.projectRoot, 'src', 'episodes', slug);
    const epPath = path.join(epDir, 'episode.json');
    const wordsPath = path.join(epDir, 'words.json');
    if (!fs.existsSync(epPath)) throw new Error(`src/episodes/${slug}/episode.json does not exist: scaffold with whatif_new first`);
    if (!fs.existsSync(wordsPath)) {
      throw new Error(`src/episodes/${slug}/words.json is missing: run whatif_run { episode: "${slug}", step: "voice" } first`);
    }
    const ep = JSON.parse(fs.readFileSync(epPath, 'utf8'));
    const words: WordToken[] = JSON.parse(fs.readFileSync(wordsPath, 'utf8'));
    if (!Array.isArray(words) || !words.length) {
      throw new Error(`src/episodes/${slug}/words.json has no words: run whatif_run { episode: "${slug}", step: "voice" } first`);
    }

    const incoming = Array.isArray(input.shots) ? input.shots : [];
    if (!incoming.length) {
      return { ok: false, summary: 'plan_shots requires at least 1 shot in `shots`.' };
    }

    const fps = Number(ep?.fps ?? 30);
    const lead = Number(ep?.lead ?? 2);
    const aspect = detectAspect(ctx.projectRoot, ep);
    const firstWordStart = Number(words[0]!.s ?? 0);
    const lastWordEnd = Number(words[words.length - 1]!.e ?? words[words.length - 1]!.s ?? 0);
    const totalDurSec = Math.max(0.5, lastWordEnd - firstWordStart);
    const want = rhythmLimits(totalDurSec, aspect);
    const isAppend = Boolean(input.append);
    const shouldFinalize = input.finalize !== false;

    // Protect already-staged episodes from accidental reset when re-running plan_shots without append
    if (!isAppend && !input.force && Array.isArray(ep.shots)) {
      const stagedCount = ep.shots.filter((s: any) => s?.stage && typeof s.stage === 'object').length;
      if (stagedCount > 0) {
        return {
          ok: false,
          summary:
            `plan_shots refused: episode "${slug}" already has ${stagedCount} staged shot card(s) in episode.json. ` +
            `Re-running plan_shots without append: true would wipe staging cards and sound settings. ` +
            `Use stage_shots to adjust individual shots, or pass force: true to intentionally overwrite the whole plan.`,
        };
      }
    }

    // Gather existing shots if appending a long-video window
    type DraftShot = PlanShotInput & { _existingId?: string; _existingEdit?: any; _existingShot?: any };
    const existingShots: any[] = isAppend && Array.isArray(ep.shots) ? ep.shots : [];
    const existingEdit: any[] = isAppend && Array.isArray(ep.edit) ? ep.edit : [];
    const existingFx: any[] = isAppend && Array.isArray(ep.fx) ? ep.fx : [];
    const existingSound = isAppend && ep.sound && typeof ep.sound === 'object' ? ep.sound : {};

    if (isAppend && !existingShots.length) {
      return { ok: false, summary: 'append: true was passed, but episode.json has no previous shots from Window 1. Call plan_shots with append: false starting at fromWord: 0 first.' };
    }

    // Build combined sequence of fromWord boundaries for validation
    const prevFromWords: number[] = existingShots.map((s) => Number(s.fromWord));
    if (isAppend && prevFromWords.some((fw) => !Number.isInteger(fw) || fw < 0)) {
      return { ok: false, summary: 'Cannot append: existing episode.json shots were not created with fromWord indices. Re-run plan_shots without append: true.' };
    }

    const errors: string[] = [];
    const newFromWords: number[] = [];
    const baseIndex = existingShots.length;

    for (let i = 0; i < incoming.length; i++) {
      const sh = incoming[i]!;
      const sid = `S${baseIndex + i + 1}`;
      const fw = Number(sh.fromWord);
      if (!Number.isInteger(fw) || fw < 0 || fw >= words.length) {
        errors.push(`${sid}: fromWord=${String(sh.fromWord)} is out of bounds (must be integer 0..${words.length - 1}).`);
        continue;
      }
      if (!isAppend && i === 0 && fw !== 0) {
        errors.push(`S1 must start at fromWord=0 (got ${fw}).`);
      }
      const prevFw = i === 0 ? (prevFromWords.length ? prevFromWords[prevFromWords.length - 1]! : -1) : newFromWords[newFromWords.length - 1]!;
      if (fw <= prevFw) {
        errors.push(`${sid}: fromWord=${fw} must be strictly greater than previous shot's fromWord=${prevFw}.`);
      }
      if (!String(sh.set ?? '').trim()) {
        errors.push(`${sid}: set is required (e.g. "bedroom", "living", "street", "custom").`);
      }
      if (sh.look && !(VALID_LOOKS as readonly string[]).includes(sh.look)) {
        errors.push(`${sid}: invalid look "${sh.look}" (valid: ${VALID_LOOKS.join(', ')}).`);
      }
      if (sh.view && !(VALID_VIEWS as readonly string[]).includes(sh.view)) {
        errors.push(`${sid}: invalid view "${sh.view}" (valid: ${VALID_VIEWS.join(', ')}).`);
      }
      if (sh.move && !(VALID_MOVES as readonly string[]).includes(sh.move)) {
        errors.push(`${sid}: invalid move "${sh.move}" (valid: ${VALID_MOVES.join(', ')}).`);
      }
      // Grammar guardrail: never cut right after an inseparable function word or inside a compound connector
      if (fw > 0) {
        const prevW = words[fw - 1]!;
        const currW = words[fw]!;
        const prevP = String(prevW.p ?? prevW.w ?? '');
        const hasTerminalPunct = /[.?!…:;—]$/.test(prevP);
        const prevBare = bareAscii(prevW.w);
        const currBare = bareAscii(currW.w);
        if (!hasTerminalPunct) {
          const isBadTail = NO_CUT_AFTER.has(prevBare) || prevP.endsWith('-');
          const isCompound = COMPOUND_CONNECTORS.has(`${prevBare}|${currBare}`);
          const isBoutABout = fw + 1 < words.length && currBare === 'a' && bareAscii(words[fw + 1]!.w) === prevBare;
          if (isBadTail || isCompound || isBoutABout) {
            const ctxBefore = joinWordsClause(words, Math.max(0, fw - 3), fw);
            const ctxAfter = joinWordsClause(words, fw, Math.min(words.length, fw + 3));
            errors.push(
              `${sid} (fromWord=${fw}) cuts right after an inseparable word ("${ctxBefore} | ${ctxAfter}"): move fromWord to a natural clause boundary (e.g. ${Math.max(1, fw - 1)} or ${Math.min(words.length - 1, fw + 1)}).`,
            );
          }
        }
      }
      newFromWords.push(fw);
    }

    if (errors.length) {
      return { ok: false, summary: `plan_shots rejected (${errors.length} boundary/schema error(s)):\n- ${errors.slice(0, 15).join('\n- ')}` };
    }

    // Validate fx/sfx specs before mutating anything
    const allFromWords = [...prevFromWords, ...newFromWords];
    const parsedNewFx: Record<string, unknown>[] = [];
    const parsedNewEvents: unknown[][] = [];
    const parsedNewDirectorShots: string[] = [];
    const parsedNewClips: Record<string, [string, number]> = {};
    try {
      for (let i = 0; i < incoming.length; i++) {
        const sid = `S${baseIndex + i + 1}`;
        const sh = incoming[i]!;
        const fxObj = normalizeShotFx(sid, sh.fx);
        if (fxObj) parsedNewFx.push(fxObj);
        if (sh.sfx !== undefined) {
          parsedNewDirectorShots.push(sid);
          const { events, customClips } = normalizeShotSfx(sid, sh.sfx);
          parsedNewEvents.push(...events);
          Object.assign(parsedNewClips, customClips);
        }
      }
    } catch (e) {
      return { ok: false, summary: `plan_shots rejected: ${(e as Error).message}` };
    }

    // Rhythm & duration guardrails on all resolved intervals
    const durErrors: string[] = [];
    const startTimes = allFromWords.map((fw, idx) => (idx === 0 ? 0 : Number(words[fw]!.s ?? 0)));
    const checkCount = shouldFinalize ? allFromWords.length : allFromWords.length - 1; // when finalize=false, last shot's end comes from the next window
    const startCheckIdx = isAppend ? Math.max(0, baseIndex - 1) : 0; // also check the seam shot between previous window and new window!

    for (let i = startCheckIdx; i < checkCount; i++) {
      const sid = `S${i + 1}`;
      const t0 = startTimes[i]!;
      const t1 = i + 1 < allFromWords.length ? startTimes[i + 1]! : lastWordEnd;
      const dur = t1 - t0;
      const isLast = i === allFromWords.length - 1;
      const minDur = isLast ? 0.5 : 0.65;
      if (dur < minDur) {
        const wEnd = i + 1 < allFromWords.length ? allFromWords[i + 1]! : words.length;
        durErrors.push(
          `${sid} is too short (${dur.toFixed(2)}s < ${minDur}s, words ${allFromWords[i]}..${wEnd - 1}: "${joinWordsClause(words, allFromWords[i]!, wEnd)}"): merge it with a neighbor.`,
        );
      } else if (dur > want.maxShotSec + 0.15) {
        const wEnd = i + 1 < allFromWords.length ? allFromWords[i + 1]! : words.length;
        durErrors.push(
          `${sid} is too long (${dur.toFixed(2)}s > ${want.maxShotSec}s max for ${want.label}, words ${allFromWords[i]}..${wEnd - 1}): split it with an extra shot cut between word ${allFromWords[i]! + 2} and ${wEnd - 2}.`,
        );
      }
    }

    if (shouldFinalize && totalDurSec >= 12) {
      const cuts = Math.max(0, allFromWords.length - 1);
      const cutsPerMin = (cuts / totalDurSec) * 60;
      if (cutsPerMin < want.minCutsPerMin) {
        const longest = allFromWords
          .map((fw, i) => {
            const t0 = startTimes[i]!;
            const t1 = i + 1 < allFromWords.length ? startTimes[i + 1]! : lastWordEnd;
            return { sid: `S${i + 1}`, dur: t1 - t0, fw, wEnd: i + 1 < allFromWords.length ? allFromWords[i + 1]! - 1 : words.length - 1 };
          })
          .sort((a, b) => b.dur - a.dur)
          .slice(0, 4)
          .map((x) => `${x.sid} (${x.dur.toFixed(1)}s, words ${x.fw}..${x.wEnd})`)
          .join(', ');
        durErrors.push(
          `Overall pace is too slow for ${want.label}: ${allFromWords.length} shots over ${totalDurSec.toFixed(1)}s = ${cutsPerMin.toFixed(1)} cuts/min (need >= ${want.minCutsPerMin} cuts/min). Split the longest shots: ${longest}.`,
        );
      }
    }

    if (durErrors.length) {
      return { ok: false, summary: `plan_shots rejected by rhythm guardrails:\n- ${durErrors.slice(0, 12).join('\n- ')}` };
    }

    // Build updated shots & edit arrays (preserving any existing window shots cleanly when append=true)
    const allMeta: Array<{
      fromWord: number;
      set: string;
      size: string;
      view?: string;
      move?: string;
      accent?: string;
      look?: string;
      evoke?: boolean;
      customNote?: string;
      stage?: any;
    }> = [
      ...existingShots.map((s, idx) => ({
        fromWord: Number(s.fromWord),
        set: String(s.set ?? 'living'),
        size: String(s.size ?? 'medium'),
        view: s.view ? String(s.view) : undefined,
        move: s.move ? String(s.move) : undefined,
        accent: s.accent ? String(s.accent) : undefined,
        look: existingEdit[idx]?.look ? String(existingEdit[idx].look) : undefined,
        evoke: Boolean(s.evoke),
        customNote: typeof s.directorNote === 'string' ? s.directorNote : undefined,
        stage: Object.prototype.hasOwnProperty.call(s, 'stage') ? s.stage : null,
      })),
      ...incoming.map((sh) => ({
        fromWord: Number(sh.fromWord),
        set: String(sh.set).trim(),
        size: String(sh.size ?? 'medium').trim() || 'medium',
        view: sh.view ? String(sh.view).trim() : undefined,
        move: sh.move ? String(sh.move).trim() : undefined,
        accent: sh.accent ? String(sh.accent).trim() : undefined,
        look: sh.look && sh.look !== 'none' ? String(sh.look).trim() : undefined,
        evoke: Boolean(sh.evoke),
        customNote: typeof sh.note === 'string' && sh.note.trim() ? sh.note.trim() : undefined,
        stage: null,
      })),
    ];

    // Lot 9 creative direction & anti-monotony guardrails (when finalizing an episode >= 6 shots)
    const combinedFx = isAppend ? [...existingFx, ...parsedNewFx] : parsedNewFx;
    const prevDirectorEvents: unknown[][] = isAppend && Array.isArray(existingSound.directorEvents) ? existingSound.directorEvents : [];
    const prevDirectorShots: string[] = isAppend && Array.isArray(existingSound.directorShots) ? existingSound.directorShots : [];
    const prevDirectorClips: Record<string, [string, number]> =
      isAppend && existingSound.directorClips && typeof existingSound.directorClips === 'object' ? existingSound.directorClips : {};
    const combinedDirEvents = [...prevDirectorEvents, ...parsedNewEvents];
    const combinedDirShots = [...new Set([...prevDirectorShots, ...parsedNewDirectorShots])];
    const combinedDirClips = { ...prevDirectorClips, ...parsedNewClips };

    if (shouldFinalize && allMeta.length >= 6) {
      const creativeErrors: string[] = [];
      // 1. Hook S1 must grab fast on shorts / 9:16
      if ((aspect === '9:16' || totalDurSec <= 90) && startTimes.length >= 2) {
        const s1Dur = startTimes[1]! - startTimes[0]!;
        if (s1Dur > 2.45) {
          creativeErrors.push(
            `S1 hook is too slow (${s1Dur.toFixed(2)}s > 2.45s): make the opening cut snappier (0.9–1.9s) so the first 3 seconds immediately grab attention.`,
          );
        }
      }
      // 2. Camera movement variety (stop defaulting every single shot to the same slow 'push' zoom!)
      const nonInsert = allMeta
        .map((m, idx) => ({ sid: `S${idx + 1}`, size: m.size.toLowerCase(), move: m.move || 'push' }))
        .filter((x) => !x.size.includes('insert'));
      if (nonInsert.length >= 6) {
        const moveCounts = new Map<string, number>();
        for (const x of nonInsert) moveCounts.set(x.move, (moveCounts.get(x.move) ?? 0) + 1);
        const top = [...moveCounts.entries()].sort((a, b) => b[1] - a[1])[0];
        const maxSame = Math.ceil(nonInsert.length * 0.55);
        if (top && top[1] > maxSame) {
          creativeErrors.push(
            `Camera move '${top[0]}' is used on ${top[1]}/${nonInsert.length} shots (> 55%, including omitted moves which default to 'push'): explicitly set varied \`move\` across 'still', 'snap', 'pull', 'pan', 'track', 'whip', and 'push'.`,
          );
        }
        for (let i = 2; i < nonInsert.length; i++) {
          if (nonInsert[i]!.move === nonInsert[i - 1]!.move && nonInsert[i]!.move === nonInsert[i - 2]!.move) {
            creativeErrors.push(
              `${nonInsert[i - 2]!.sid}..${nonInsert[i]!.sid} repeat the exact same camera move '${nonInsert[i]!.move}' 3 times in a row: alternate 'still', 'snap', 'pull', 'pan', 'track', 'whip', 'push'.`,
            );
            break;
          }
        }
      }
      // 3. Episode VFX transitions/impacts (never ship fx: []!) + kinetic opening hook in S1..S3
      const minFx = allMeta.length >= 12 ? 3 : 2;
      if (combinedFx.length < minFx) {
        creativeErrors.push(
          `Too few episode FX (${combinedFx.length}, need at least ${minFx}): add cinematic transitions/impacts like S1 fx:"punch", scene-switch fx:"whip-left"|"whip-right", climax fx:"shake"|"vignette_pulse"|"glitch".`,
        );
      }
      const hasHookKinetic =
        combinedFx.some((f: any) => /^S[123](?:[+-]\d+)?$/i.test(String(f?.at ?? ''))) ||
        allMeta.slice(0, 3).some((m) => m.move === 'snap' || m.move === 'whip');
      if (!hasHookKinetic) {
        creativeErrors.push(
          `Opening hook (S1..S3) has no kinetic punch: add an opening fx ("punch" or "shake" on S1..S3) or move: "snap" / "whip" so the first 3 seconds hit harder.`,
        );
      }
      // 4. Explicit SFX sound design (never leave episodes silent on Python fallback!)
      const minSfxShots = Math.max(3, Math.ceil(allMeta.length * 0.4));
      const minSfxEvents = Math.max(3, Math.floor(allMeta.length * 0.35));
      if (combinedDirShots.length < minSfxShots || combinedDirEvents.length < minSfxEvents) {
        creativeErrors.push(
          `Too few directed SFX (${combinedDirEvents.length} sound(s) across ${combinedDirShots.length}/${allMeta.length} shots; need explicit \`sfx\` on >= ${minSfxShots} shots and >= ${minSfxEvents} sound events): place punchy Storytime SFX ("whoosh_fast", "door_creak", "door_slam", "boom_impact", "sub_drop", "phone_notif", "ding", "gasp", "soft_thud", or custom { clip, prompt, secs }) on key beats.`,
        );
      }
      // 5. Framing size variety on >= 8 shots
      if (allMeta.length >= 8) {
        const buckets = new Set<string>();
        for (const m of allMeta) {
          const s = m.size.toLowerCase();
          if (s.includes('angle')) buckets.add('angle');
          else if (s.includes('insert')) buckets.add('insert');
          else if (s.includes('close')) buckets.add('close');
          else if (s.includes('wide') || s.includes('establish')) buckets.add('wide');
          else buckets.add('medium');
        }
        if (buckets.size < 3) {
          creativeErrors.push(
            `Framing sizes are too monotonous (only ${[...buckets].join(', ')} across ${allMeta.length} shots): mix at least 3 distinct framings ('wide', 'medium', 'close', 'insert', 'medium, low angle' / 'high angle').`,
          );
        }
      }
      if (creativeErrors.length) {
        return {
          ok: false,
          summary: `plan_shots rejected by visual/audio punch guardrails:\n- ${creativeErrors.join('\n- ')}`,
        };
      }
    }

    const finalShots: any[] = [];
    const finalEdit: any[] = [];
    let prevStartFrame = 0;
    for (let i = 0; i < allMeta.length; i++) {
      const m = allMeta[i]!;
      const sid = `S${i + 1}`;
      const wStart = m.fromWord;
      const wEnd = i + 1 < allMeta.length ? allMeta[i + 1]!.fromWord : words.length;
      const rawFrame = i === 0 ? 0 : Math.max(prevStartFrame + 1, Math.round(Number(words[wStart]!.s ?? 0) * fps) - lead);
      prevStartFrame = rawFrame;
      const nextFrame =
        i + 1 < allMeta.length
          ? Math.max(rawFrame + 1, Math.round(Number(words[allMeta[i + 1]!.fromWord]!.s ?? 0) * fps) - lead)
          : Math.round((lastWordEnd + 0.25) * fps);
      const estFrames = Math.max(15, nextFrame - rawFrame);
      const spoken = joinWordsClause(words, wStart, wEnd);
      const note = m.customNote ? `${spoken} — ${m.customNote}` : spoken;

      const shotEntry: Record<string, unknown> = {
        id: sid,
        size: m.size,
        set: m.set,
        key: Math.max(8, Math.min(24, Math.round(estFrames * 0.45))),
        fromWord: wStart,
        note,
        stage: m.stage ?? null,
      };
      if (m.view) shotEntry.view = m.view;
      if (m.move) shotEntry.move = m.move;
      if (m.accent) shotEntry.accent = m.accent;
      if (m.evoke) shotEntry.evoke = true;
      if (m.customNote) shotEntry.directorNote = m.customNote;
      finalShots.push(shotEntry);

      const editEntry: Record<string, unknown> = {
        shot: sid,
        at: i === 0 ? 'f:0' : `f:${rawFrame}`,
      };
      if (m.look) editEntry.look = m.look;
      finalEdit.push(editEntry);
    }

    // Apply episode-level creative direction
    ep.plannedBy = 'agent';
    ep.tail = 0.25;
    if (input.mood) ep.mood = input.mood;
    else if (!ep.mood) ep.mood = 'mystery';
    if (input.time) ep.time = input.time;
    else if (!ep.time) ep.time = 'day';
    if (input.defaultSet) ep.defaultSet = String(input.defaultSet).trim();
    else if (!ep.defaultSet && finalShots[0]?.set) ep.defaultSet = String(finalShots[0].set);
    if (Array.isArray(input.title) && input.title.length) ep.title = input.title;
    if (typeof input.titleCard === 'boolean') ep.titleCard = input.titleCard;
    if (input.opening && typeof input.opening === 'object') {
      ep.opening = { ...input.opening, plannedBy: 'agent' };
    } else if (!isAppend) {
      const s1Size = String(finalShots[0]?.size ?? '').toLowerCase();
      ep.opening = { type: s1Size.includes('insert') ? 'objet' : 'situation', plannedBy: 'agent' };
    }

    ep.shots = finalShots;
    ep.edit = finalEdit;
    ep.fx = combinedFx;

    // Sound direction (Agent-First: sfx_run.py preserves & prioritizes directorEvents / directorClips / music)
    const moodNow = String(ep.mood || 'mystery').toLowerCase();

    const soundObj: Record<string, any> = {
      ...(isAppend ? existingSound : {}),
      auto: true,
      directorEvents: combinedDirEvents,
      directorShots: combinedDirShots,
      directorClips: combinedDirClips,
      levels: existingSound.levels ?? { sfx_lu: -4.5, music_lu: -9.5, sfx_db: 1.5 },
    };

    if (input.music === false || input.music === 'none') {
      ep.music = false;
      delete soundObj.music;
    } else if (typeof input.music === 'string') {
      ep.music = true;
      soundObj.music = { ...(soundObj.music ?? {}), clip: input.music };
    } else if (input.music === true) {
      ep.music = true;
      soundObj.music = { ...(soundObj.music ?? {}), clip: soundObj.music?.clip ?? MOOD_DEFAULT_BED[moodNow] ?? 'bed_mystery' };
    } else if (!isAppend) {
      if (ep.music === true) {
        soundObj.music = { ...(soundObj.music ?? {}), clip: soundObj.music?.clip ?? MOOD_DEFAULT_BED[moodNow] ?? 'bed_mystery' };
      } else {
        ep.music = false;
        delete soundObj.music;
      }
    }

    if (input.cutBefore && ep.music === true) {
      const cb = String(input.cutBefore).trim();
      const until = /[+-]/.test(cb) ? cb : `${cb}-12`;
      soundObj.music = { ...(soundObj.music ?? { clip: MOOD_DEFAULT_BED[moodNow] ?? 'bed_mystery' }), until };
    } else if (shouldFinalize && ep.music === true && soundObj.music && !soundObj.music.until && finalShots.length >= 4 && ['horror', 'tension', 'mystery'].includes(moodNow)) {
      soundObj.music.until = `${finalShots[finalShots.length - 1]!.id}-12`;
    }

    ep.sound = soundObj;
    fs.writeFileSync(epPath, `${JSON.stringify(ep, null, 2)}\n`);

    // If intermediate batch of a long video: return continuity summary + next window automatically!
    if (!shouldFinalize) {
      const windows = partitionWordsIntoWindows(words);
      const lastCoveredWord = allMeta[allMeta.length - 1]!.fromWord;
      const nextWin = windows.find((w) => w.startWord > lastCoveredWord);
      const recent2 = finalShots.slice(-2).map((s) => `${s.id} [set=${s.set}, size=${s.size}, fromWord=${s.fromWord}]: "${String(s.note).slice(0, 70)}"`);
      const nextBlock = nextWin
        ? `\n\n--- NEXT WINDOW (${nextWin.windowIndex}/${nextWin.totalWindows}) ---\n${formatIndexedWordsWindow(words, aspect, nextWin.windowIndex).text}`
        : `\n\nAll windows reached! Call plan_shots({ episode: "${slug}", append: true, finalize: true, shots: [...] }) (or finalize remaining words) to write timeline.json.`;
      return {
        ok: true,
        summary:
          `Saved ${finalShots.length} planned shot(s) so far (draft, finalize=false; mood=${ep.mood}, time=${ep.time}, music=${ep.music ? soundObj.music?.clip : 'none'}).\n` +
          `Last 2 shots for continuity:\n- ${recent2.join('\n- ')}${nextBlock}`,
        data: { shots: finalShots.length, finalized: false, nextWindow: nextWin?.windowIndex ?? null },
      };
    }

    // Finalize: run plan.py (or fallback) to build timeline.json immediately
    const { timeline, usedPlanPy } = await syncEpisodeTimeline(ctx.projectRoot, slug, ep, words, ctx.skillDir, ctx.signal);
    const tlShots: any[] = Array.isArray(timeline?.shots) ? timeline.shots : [];
    const durSec = Number(timeline?.total ?? 0) / fps;
    const cutsPerMin = durSec > 0 ? ((Math.max(0, tlShots.length - 1)) / durSec) * 60 : 0;
    const summaryRows = tlShots.map((s: any, idx: number) => {
      const es = finalShots[idx] ?? {};
      const lk = finalEdit[idx]?.look ? ` look=${finalEdit[idx].look}` : '';
      return `- ${s.id} (${s.len}f / ${(Number(s.len) / fps).toFixed(1)}s) [${es.size ?? s.size}] set=${es.set ?? ''}${lk}: "${String(es.note ?? s.line ?? '').slice(0, 85)}"`;
    });

    return {
      ok: true,
      summary:
        `Planned & built timeline.json (${usedPlanPy ? 'plan.py' : 'built-in'}) for "${slug}": ${tlShots.length} shots over ${durSec.toFixed(1)}s (${cutsPerMin.toFixed(1)} cuts/min, aspect=${aspect}).\n` +
        `Direction: mood=${ep.mood}, time=${ep.time}, music=${ep.music ? `${soundObj.music?.clip}${soundObj.music?.until ? ` (cut at ${soundObj.music.until})` : ''}` : 'none'}, ` +
        `fx=${ep.fx.length}, directorSfx=${soundObj.directorEvents.length} (customClips=${Object.keys(soundObj.directorClips).length}).\n` +
        `${summaryRows.join('\n')}\n\n` +
        `Next: write DIRECTOR.md, call stage_shots for all ${tlShots.length} shots, then code shared.tsx + shots via edit_shot (call shot_words anytime for exact word@frame beats).`,
      data: {
        shots: tlShots.length,
        totalFrames: timeline.total,
        cutsPerMin: Number(cutsPerMin.toFixed(1)),
        finalized: true,
        mood: ep.mood,
        time: ep.time,
        music: ep.music ? soundObj.music : false,
      },
    };
  },
};
