import fs from 'node:fs';
import path from 'node:path';
import { shotWordFrames } from '../orchestrator/context.js';
import { formatIndexedWordsWindow, type WordToken } from './plan-shots.js';
import type { Tool } from './types.js';

/**
 * The words of each shot with the frame each is said at, plus the shot's size and its line — OR, before cutting
 * (or when `mode: "script"` / `window` is passed), the word-indexed spoken transcript ready for `plan_shots`.
 */
export const shotWords: Tool = {
  name: 'shot_words',
  description:
    'Read measured spoken words from words.json without shell/python. ' +
    'After timeline.json is built: returns each shot\'s size, frame length, and word@frame on the shot\'s own clock (pass `ids` for specific shots). ' +
    'Before cutting (or with `mode: "script"` / `window: 1..N`): returns the compact word-indexed transcript `[0@0.0s] ...` windowed at ~200 words for `plan_shots` (handles both shorts and long 3-15 min videos).',
  policy: 'auto',
  schema: {
    type: 'object',
    properties: {
      episode: { type: 'string' },
      ids: { type: 'array', items: { type: 'string' }, description: 'shot ids such as ["S3","S4"]; default all (first 40 words each)' },
      mode: { type: 'string', enum: ['shots', 'script'], description: '"shots" (default when timeline exists) for word@frame per shot; "script" for indexed words [0@0.0s] before plan_shots.' },
      window: { type: 'integer', description: '1-based ~200-word window index for script mode on long videos (implies mode="script").' },
    },
    required: ['episode'],
    additionalProperties: false,
  },
  async run(input: { episode: string; ids?: string[]; mode?: 'shots' | 'script'; window?: number }, ctx) {
    const slug = String(input.episode ?? '').trim();
    if (!/^[A-Za-z0-9_-]+$/.test(slug)) throw new Error('episode must be a slug such as "my-episode"');
    const dir = path.join(ctx.projectRoot, 'src', 'episodes', slug);
    if (!fs.existsSync(dir)) throw new Error(`src/episodes/${slug} does not exist`);

    const wantScriptMode = input.mode === 'script' || typeof input.window === 'number';
    const ids = input.ids?.length ? input.ids.map((i) => String(i).toUpperCase()) : undefined;

    if (!wantScriptMode) {
      const rows = shotWordFrames(ctx.projectRoot, slug, ids, ids ? 200 : 40);
      let isPlaceholderTl = false;
      try {
        const tl = JSON.parse(fs.readFileSync(path.join(dir, 'timeline.json'), 'utf8'));
        isPlaceholderTl = String(tl?.title ?? '') === 'PLACEHOLDER' || (!ids && Array.isArray(tl?.segments) && tl.segments.length <= 1);
      } catch {
        isPlaceholderTl = true;
      }
      if (rows.length && !isPlaceholderTl) {
        let sizes = new Map<string, string>();
        try {
          const ep = JSON.parse(fs.readFileSync(path.join(dir, 'episode.json'), 'utf8'));
          sizes = new Map((ep.shots ?? []).map((s: any) => [String(s.id), String(s.size ?? '')]));
        } catch {
          /* no episode.json */
        }
        const text = rows.map((r) => {
          const id = r.split(' ')[0]!;
          const size = sizes.get(id);
          return size ? r.replace(id, `${id} [${size}]`) : r;
        });
        return { ok: true, summary: text.join('\n') };
      }
      if (ids?.length) {
        throw new Error(`no words for ${slug} ${ids.join(', ')}: run voice then plan_shots (or plan) first`);
      }
    }

    // Script mode (or automatic pre-cut fallback when timeline.json does not exist yet or is still placeholder)
    const wordsPath = path.join(dir, 'words.json');
    if (!fs.existsSync(wordsPath)) {
      throw new Error(`no words for ${slug}: run voice first (words.json must exist)`);
    }
    const words: WordToken[] = JSON.parse(fs.readFileSync(wordsPath, 'utf8'));
    if (!Array.isArray(words) || !words.length) {
      throw new Error(`words.json for ${slug} is empty: run voice first`);
    }
    let aspect: '16:9' | '9:16' = '9:16';
    try {
      const ep = JSON.parse(fs.readFileSync(path.join(dir, 'episode.json'), 'utf8'));
      if (ep?.aspect === '16:9' || ep?.aspect === '9:16') aspect = ep.aspect;
    } catch {
      /* default 9:16 */
    }
    const formatted = formatIndexedWordsWindow(words, aspect, input.window ?? 1);
    return {
      ok: true,
      summary: formatted.text,
      data: {
        mode: 'script',
        windowIndex: formatted.windowIndex,
        totalWindows: formatted.totalWindows,
        startWord: formatted.startWord,
        endWord: formatted.endWord,
        totalWords: formatted.totalWords,
      },
    };
  },
};
