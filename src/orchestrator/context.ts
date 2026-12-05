import fs from 'node:fs';
import path from 'node:path';
import type { ChatMessage, ImagePart, ToolCall } from './providers/types.js';
import type { MessageRow } from './db.js';
import { readText, walk } from '../tools/paths.js';
import { FILM_STAGES_READY, filmSystemPrompt } from '../tools/film.js';

/** the film stages in order (studio-3d/film/episode.mjs STAGES; test/film-app.test.mjs keeps the two equal) */
export const FILM_STAGES = ['source', 'script', 'cozy', 'motion', 'cast', 'dress', 'camera', 'face', 'vfx', 'sound', 'render'];

type Ledger = { stages?: Record<string, { at?: string; stale?: boolean }> };

/** where the episode in this project folder stands, from its ledger studio.json */
export function filmProgress(projectRoot: string): { done: string[]; stale: string[]; next: string | null; todo: string[]; started: boolean } {
  let l: Ledger | null = null;
  try {
    l = JSON.parse(fs.readFileSync(path.join(projectRoot, 'studio.json'), 'utf8'));
  } catch {
    l = null;
  }
  const st = l?.stages ?? {};
  const done = FILM_STAGES.filter((s) => st[s] && !st[s]!.stale);
  const stale = FILM_STAGES.filter((s) => st[s]?.stale);
  const next = FILM_STAGES.find((s) => !st[s] || st[s]!.stale) ?? null;
  const todo = FILM_STAGES_READY.filter((s) => !done.includes(s));
  return { done, stale, next, todo, started: Boolean(l) };
}

function projectState(projectRoot: string): string {
  const p = filmProgress(projectRoot);
  if (!p.started) return 'nothing yet: start with film_source if the project has a video id';
  return `done: ${p.done.join(' ') || '-'} | to run again: ${p.stale.join(' ') || '-'} | next: ${p.next ?? '-'} | the studio can run today: ${FILM_STAGES_READY.join(', ')}`;
}

/** The project folder is the episode: its name is the slug. */
export function activeEpisodeSlug(projectRoot: string, _history?: MessageRow[]): string | null {
  return filmProgress(projectRoot).started ? path.basename(projectRoot) : null;
}

/** The stages the episode still owes among those the studio can run, or [] when nothing has started. */
export function pipelineTodo(projectRoot: string, _history?: MessageRow[]): string[] {
  const p = filmProgress(projectRoot);
  return p.started ? p.todo : [];
}

function fileList(projectRoot: string, cap = 200): string {
  return walk(projectRoot, { maxFiles: 1000 }).slice(0, cap).join('\n');
}

function memory(projectRoot: string): string {
  const projectMd = readText(projectRoot, 'PROJECT.md', 40_000);
  return projectMd ? `## PROJECT.md\n${projectMd.slice(0, 6000)}` : '(no PROJECT.md yet)';
}

const TOOL_BUDGET = 2_500;

type ImageBudget = { left: number; seen: Set<string> };

function imagesFromPayload(payload: any, projectRoot: string, budget: ImageBudget): { images: ImagePart[]; skippedDuplicate: number } {
  const paths: string[] = Array.isArray(payload?.images) ? payload.images : [];
  const out: ImagePart[] = [];
  let skippedDuplicate = 0;
  for (const rel of paths) {
    if (!/\.(png|jpe?g|webp)$/i.test(rel)) continue;
    const norm = path.posix.normalize(rel.replace(/\\/g, '/'));
    if (budget.seen.has(norm)) {
      skippedDuplicate++;
      continue;
    }
    if (out.length >= 3 || budget.left <= 0) continue;
    try {
      const abs = path.join(projectRoot, rel);
      const st = fs.statSync(abs);
      if (st.size > budget.left || st.size > 4_000_000) continue;
      budget.left -= st.size;
      budget.seen.add(norm);
      out.push({ mime: rel.toLowerCase().endsWith('.png') ? 'image/png' : rel.toLowerCase().endsWith('.webp') ? 'image/webp' : 'image/jpeg', data: fs.readFileSync(abs).toString('base64') });
    } catch {
      /* missing file: skip */
    }
  }
  return { images: out, skippedDuplicate };
}


export type BuildOptions = {
  projectRoot: string;
  history: MessageRow[];
  maxChars: number;
};

/** Compact large write_file / edit_file tool call payloads from older steps while keeping real code framing so models never mistake the summary comment for a command. */
function compactToolCalls(calls: ToolCall[] | undefined, age: number): ToolCall[] | undefined {
  if (!calls?.length) return undefined;
  if (age <= 4) return calls;
  return calls.map((c) => {
    if (c.name === 'write_file' && typeof c.args?.content === 'string' && c.args.content.length > 1_200) {
      const allLines = c.args.content.split('\n');
      const lines = allLines.length;
      // One plain line, nothing that looks like a file: with the first and last lines kept around a comment, models
      // copied the comment as the body of a new call (15 edit_shot calls refused, 2026-11-14)
      return {
        ...c,
        args: {
          ...c.args,
          content: `[compacted: ${lines} lines (${c.args.content.length} chars) were written to disk by this call. System note, not file content: read_file the path to see it]`,
        },
      };
    }
    return c;
  });
}

function messageCharCost(msg: ChatMessage): number {
  let cost = 'content' in msg ? msg.content.length : 0;
  if (msg.role === 'assistant' && msg.toolCalls?.length) {
    for (const tc of msg.toolCalls) {
      cost += tc.name.length + JSON.stringify(tc.args ?? {}).length + 24;
    }
  }
  if (msg.role === 'user' && msg.images?.length) {
    cost += msg.images.length * 2_000;
  }
  return cost;
}

/** Compile the conversation: stable system prefix first (for prompt caching), live state, then compacted history. */
export function buildMessages(opts: BuildOptions): ChatMessage[] {
  // static instructions first so the prompt cache hits on every step of a turn, then the live state
  const head: ChatMessage[] = [
    { role: 'system', content: filmSystemPrompt(filmProgress(opts.projectRoot).next) },
    { role: 'system', content: `## Project folder (= the episode)\n${opts.projectRoot}\n\n${memory(opts.projectRoot)}` },
    { role: 'system', content: `## Files\n${fileList(opts.projectRoot)}` },
    { role: 'system', content: `## Where the episode stands (live, recomputed each turn)\n${projectState(opts.projectRoot)}` },
  ];
  const headChars = head.reduce((n, m) => n + m.content.length, 0);
  // Guarantee at least 48k chars (~12k tokens) of conversation memory above the static system head on real runs,
  // even if `.env` still carries an older `WHATIF_CONTEXT_CHARS=90000` on an 80-shot episode where `headChars` is ~75k.
  const effectiveMaxChars = opts.maxChars < 20_000 ? opts.maxChars : Math.max(opts.maxChars, headChars + 48_000);

  // Walk history backwards, keeping recent turns in full and older ones trimmed.
  const history = opts.history;
  const kept: ChatMessage[] = [];
  let used = headChars;
  let dropped = 0;
  const imageBudget: ImageBudget = { left: 4_500_000, seen: new Set<string>() };

  for (let i = history.length - 1; i >= 0; i--) {
    const row = history[i]!;
    const payload = row.payload ? JSON.parse(row.payload) : null;
    if (row.role === 'assistant' && !row.content.trim() && !payload?.toolCalls?.length) continue;
    const age = history.length - 1 - i;
    let content = row.content;
    if (row.role === 'tool' && age > 3) content = content.slice(0, TOOL_BUDGET);
    if (row.role === 'assistant' && age > 6) content = content.slice(0, 1_500);

    const msg = toChatMessage(row, payload, content, opts.projectRoot, imageBudget, age);
    const cost = messageCharCost(msg);
    if (used + cost > effectiveMaxChars && kept.length >= 4) {
      dropped = i + 1;
      break;
    }
    used += cost;
    kept.unshift(msg);
  }

  // Never start the kept window with orphan `tool` messages whose `assistant` call was compacted away.
  // IMPORTANT: Do NOT shift `assistant` messages here — during a long autonomous turn with a single initial `user` message,
  // shifting `assistant` would wipe out 100% of `kept` and cause total step-by-step amnesia!
  while (kept.length > 0 && kept[0]!.role === 'tool') {
    kept.shift();
    dropped++;
  }
  // Ensure every assistant tool_call in `kept` has its matching tool result (even if an earlier turn crashed or aborted mid-batch),
  // and drop any orphan `tool` message whose assistant call is absent.
  const validCallIds = new Set<string>();
  const presentToolIds = new Set<string>();
  for (const m of kept) {
    if (m.role === 'assistant' && m.toolCalls) {
      for (const tc of m.toolCalls) validCallIds.add(tc.id);
    } else if (m.role === 'tool' && m.toolCallId) {
      presentToolIds.add(m.toolCallId);
    }
  }
  const filtered = kept.filter((m) => m.role !== 'tool' || validCallIds.has(m.toolCallId));
  const sanitized: ChatMessage[] = [];
  for (let i = 0; i < filtered.length; i++) {
    const m = filtered[i]!;
    sanitized.push(m);
    if (m.role === 'assistant' && m.toolCalls?.length) {
      const missingCalls = m.toolCalls.filter((tc) => !presentToolIds.has(tc.id));
      if (missingCalls.length > 0) {
        // Advance past any existing tool messages belonging to this assistant turn first, then append synthetic results
        while (i + 1 < filtered.length && filtered[i + 1]!.role === 'tool') {
          i++;
          sanitized.push(filtered[i]!);
        }
        for (const mc of missingCalls) {
          presentToolIds.add(mc.id);
          sanitized.push({
            role: 'tool',
            toolCallId: mc.id,
            name: mc.name,
            content: 'ERROR\n(tool call interrupted before completion)',
          });
        }
      }
    }
  }

  const out = [...head];
  if (dropped > 0) {
    out.push({
      role: 'system',
      content: `(${dropped} older messages were compacted to stay inside the context window. Check Where the episode stands above or read_file if you need details; .git keeps checkpoints.)`,
    });
    // Ensure the non-system conversation always starts with a `user` turn anchor (required by Anthropic and prevents
    // models from thinking the conversation just started when the original kickoff user message was >N steps ago).
    if (sanitized.length === 0 || sanitized[0]!.role !== 'user') {
      let anchorText = '';
      for (let j = Math.min(dropped - 1, history.length - 1); j >= 0; j--) {
        const r = history[j];
        if (r && r.role === 'user' && !r.content.startsWith('[orchestrateur]')) {
          anchorText = r.content.slice(0, 2_500);
          break;
        }
      }
      const resumeNote = `[Contexte : ${dropped} étapes précédentes ont été compactées. Poursuis directement à partir des étapes récentes ci-dessous sans recommencer du début ni relire les fichiers déjà lus.]`;
      sanitized.unshift({
        role: 'user',
        content: anchorText ? `${anchorText}\n\n${resumeNote}` : resumeNote,
      });
    }
  }
  out.push(...sanitized);
  return out;
}

function toChatMessage(
  row: MessageRow,
  payload: any,
  content: string,
  projectRoot: string,
  imageBudget: ImageBudget,
  age = 0,
): ChatMessage {
  if (row.role === 'tool') {
    return { role: 'tool', toolCallId: String(payload?.toolCallId ?? ''), name: String(payload?.name ?? 'tool'), content };
  }
  if (row.role === 'assistant') {
    return { role: 'assistant', content, toolCalls: compactToolCalls(payload?.toolCalls, age) };
  }
  if (row.role === 'system') return { role: 'system', content };
  const { images, skippedDuplicate } = imagesFromPayload(payload, projectRoot, imageBudget);
  const finalContent =
    skippedDuplicate > 0 && images.length === 0
      ? `${content}\n(fichier(s) image mis à jour sur disque et attachés uniquement au message le plus récent)`
      : content;
  return { role: 'user', content: finalContent, images };
}

/** The text a tool result is stored as: what the model reads on the next turn. */
export function toolMessageContent(result: { ok: boolean; summary: string; artifacts?: { path: string; kind: string }[] }): string {
  const arts = (result.artifacts ?? []).filter((a) => a.kind !== 'text');
  const suffix = arts.length ? `\n[files: ${arts.map((a) => `${a.path} (${a.kind})`).join(', ')}]` : '';
  return `${result.ok ? 'ok' : 'ERROR'}\n${result.summary}${suffix}`.slice(0, 12_000);
}
