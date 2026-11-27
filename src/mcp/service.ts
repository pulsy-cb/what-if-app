import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../orchestrator/config.js';
import type { Db } from '../orchestrator/db.js';
import type { Bus } from '../orchestrator/bus.js';
import type { Provider } from '../orchestrator/providers/types.js';
import { resolveReviewProvider } from '../orchestrator/providers/index.js';
import type { JsonSchema, ToolContext, ToolRegistry } from '../tools/index.js';
import { readText, safeJoin } from '../tools/paths.js';
import { extractShotIds, readEpisodeShots, sortShotIds } from '../tools/episode-source.js';
import { formatStageCards } from '../tools/staging.js';
import { detectEpisodeLanguage, directorSizeMismatches } from '../tools/whatif.js';
import { episodePin, shotWordFrames } from '../orchestrator/context.js';
import { engineDigest } from '../orchestrator/engine-digest.js';
import {
  MAX_STRIKES,
  type ReviewIssue,
  type ReviewReport,
  accentMetrics,
  deltaReviewerSystemPrompt,
  formatReviewFeedback,
  guardUnverifiedOpeningClaims,
  nextStrikes,
  openingReviewBlock,
  readOpeningStatus,
  refusedUnchanged,
  reviewEpisodeBoard,
  reviewerSystemPrompt,
  staticMetrics,
  summarizeShotsCode,
  timingMetrics,
  writeUnresolvedDefects,
} from '../orchestrator/reviewer.js';
import {
  type AuthoritativeVerdictRecord,
  ReviewVerdictStore,
  type VerdictSourceRole,
  computeFullReviewEvidence,
  isEpisodeLocked,
  verdictRecordToReport,
  withEpisodeLock,
  writeReviewMirror,
} from '../orchestrator/review-verdicts.js';

export type McpToolSpec = {
  name: string;
  description: string;
  inputSchema: JsonSchema;
};

export type McpToolResponse = {
  ok: boolean;
  summary: string;
  data?: unknown;
  artifacts?: { kind: string; path: string; mime?: string }[];
  projectRoot?: string;
};

function slugify(s: string): string {
  return (
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'project'
  );
}

const CLEAN_SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;

function parseCleanEpisodeSlug(raw: unknown, fallback: string): string | null {
  const s = String(raw ?? fallback).trim();
  if (!s || s.length > 96 || !CLEAN_SLUG_RE.test(s)) return null;
  return s;
}

function readAuthoritativeReview(verdictStore: ReviewVerdictStore, projectId: string, slug: string): ReviewReport | null {
  const loaded = verdictStore.getVerifiedVerdict(projectId, slug);
  if (loaded.status === 'valid') return verdictRecordToReport(loaded.record);
  return null;
}

function inferEpisodeFromWritePath(rawArgs: Record<string, unknown>, fallback: string): string {
  if (typeof rawArgs.episode === 'string' && CLEAN_SLUG_RE.test(rawArgs.episode.trim())) {
    return rawArgs.episode.trim();
  }
  if (typeof rawArgs.path === 'string') {
    const clean = rawArgs.path.replace(/\\/g, '/').replace(/^\/+/, '');
    const m = /^(?:src\/episodes|out|public)\/([^/]+)\//.exec(clean);
    if (m && CLEAN_SLUG_RE.test(m[1]!)) return m[1]!;
  }
  return fallback;
}

function episodeAspect(projectRoot: string, epRaw: string): string {
  try {
    const a = String(JSON.parse(epRaw)?.aspect ?? '');
    if (a === '9:16' || a === '16:9') return a;
  } catch {
    /* fall through */
  }
  const cfg = readText(path.join(projectRoot, 'src'), 'studio.config.ts', 50_000) ?? '';
  if (/aspect\s*:\s*['"]9:16['"]/.test(cfg) || (/width\s*:\s*1080\b/.test(cfg) && /height\s*:\s*1920\b/.test(cfg))) {
    return '9:16';
  }
  return '16:9';
}

export type McpCallerRole = 'reviewer' | 'coding-mcp' | 'shared-mcp';

/** Tools permitted to an independent Reviewer role (strictly read-only + review pack/verdict). */
export const REVIEWER_ALLOWED_TOOLS = new Set([
  'whatif_review_pack',
  'whatif_save_review',
  'whatif_read_file',
  'whatif_status',
  'whatif_episode_pin',
  'whatif_shot_words',
]);

/** Tools restricted exclusively to the independent Reviewer role when role separation is enforced (default). */
export const REVIEWER_ONLY_TOOLS = new Set([
  'whatif_review_pack',
  'whatif_save_review',
]);

export function listMcpTools(registry: ToolRegistry, role?: McpCallerRole): McpToolSpec[] {
  const planSchema = registry.get('plan_shots')?.schema ?? { type: 'object', properties: {} };
  const stageSchema = registry.get('stage_shots')?.schema ?? { type: 'object', properties: {} };
  const runSchema = registry.get('whatif_run')?.schema ?? { type: 'object', properties: {} };

  const withProjectProp = (schema: JsonSchema): JsonSchema => ({
    ...schema,
    properties: {
      project: {
        type: 'string',
        description: 'Project slug in data/projects/<project> (optional: defaults to episode slug).',
      },
      ...(schema.properties ?? {}),
    },
  });

  const allTools: McpToolSpec[] = [
    {
      name: 'whatif_create_project',
      description:
        'Create (or reuse) a What If Studio project in data/projects/<project> and scaffold src/episodes/<episode> with the latest 2D engine overlay (shot(), cast(), place(), 6 perspectives, OTS/POV, phoneShot, tabletopShot). Registers the project in the Studio database so it is also visible on http://localhost:3000.',
      inputSchema: {
        type: 'object',
        properties: {
          episode: { type: 'string', description: 'Episode slug (kebab-case, e.g. "the-promise" or "antiseche").' },
          project: { type: 'string', description: 'Optional project id (defaults to episode slug).' },
          video: { type: 'string', description: 'Optional source video ID from :8005 (e.g. "4v9iYHecGpU").' },
          aspect: { type: 'string', enum: ['9:16', '16:9'], description: 'Video orientation ("9:16" vertical Short or "16:9" landscape).' },
          force: { type: 'boolean', description: 'Overwrite existing episode scaffold if already present (default false).' },
        },
        required: ['episode'],
        additionalProperties: false,
      },
    },
    {
      name: 'whatif_run',
      description:
        'Run a What If pipeline step inside the Studio environment (:8005 TTS/ASR + Modal cloud render + layout/code audits): source | voice | shotlist | plan | stills | board | sfx | render | master | install. Note: before step="render", the independent Reviewer subagent must audit the current board via whatif_review_pack + whatif_save_review.',
      inputSchema: withProjectProp(runSchema),
    },
    {
      name: 'whatif_episode_pin',
      description:
        'Read the live Continuity, Language & Casting Pin for an episode: language lock (fr/en), narrator voice & POV lock (Léa/Hugo, first/third), shared.tsx summary, all shot lengths/sizes/views/accents/looks, exported vs missing shots, and optionally the full 2D engine export digest.',
      inputSchema: {
        type: 'object',
        properties: {
          episode: { type: 'string' },
          project: { type: 'string' },
          includeEngineDigest: { type: 'boolean', description: 'Include full src/engine TypeScript export & Pose signatures (set true once before coding shared.tsx).' },
        },
        required: ['episode'],
        additionalProperties: false,
      },
    },
    {
      name: 'whatif_plan_shots',
      description:
        'Direct the narrative cut (fromWord), real sets, shot sizes, mood, time, underscore music (+ pre-twist cutBefore), colour-grade look, VFX (fx), and SFX (library clips or custom ElevenLabs prompts) directly from words.json and automatically build timeline.json. Supports single-call shorts and windowed append:true batches for long 3-15 min videos.',
      inputSchema: withProjectProp(planSchema),
    },
    {
      name: 'whatif_shot_words',
      description:
        'Read measured words from words.json: either word@frame per shot after timeline.json exists, OR the compact word-indexed transcript `[0@0.0s] ...` (mode="script" or window=1..N) before calling whatif_plan_shots.',
      inputSchema: {
        type: 'object',
        properties: {
          episode: { type: 'string' },
          project: { type: 'string' },
          ids: { type: 'array', items: { type: 'string' }, description: 'Optional list of shot IDs (e.g. ["S1","S2"]); omit for all shots.' },
          mode: { type: 'string', enum: ['shots', 'script'], description: '"shots" for word@frame per shot, or "script" for indexed words [0@0.0s] before whatif_plan_shots.' },
          window: { type: 'integer', description: '1-based ~200-word window index for long videos (implies mode="script").' },
        },
        required: ['episode'],
        additionalProperties: false,
      },
    },
    {
      name: 'whatif_stage_shots',
      description:
        'Save the mandatory staging cards of each shot BEFORE coding shots (subject, see, people, handled objects, angle, view, cam, zone, foreground, moves, change; plus optional narrative overrides set/size/look/fx/sfx/mood/time/music) and run anti-monotony & staging audits.',
      inputSchema: withProjectProp(stageSchema),
    },
    {
      name: 'whatif_edit_shot',
      description:
        'Write or replace a single shot S<N> in isolated modular file src/episodes/<episode>/shots/S<N>.tsx, auto-importing React + engine helpers + ../shared symbols, syncing the shots.tsx barrel & index.tsx, and running TypeScript checks.',
      inputSchema: {
        type: 'object',
        properties: {
          episode: { type: 'string' },
          project: { type: 'string' },
          id: { type: 'string', description: 'Shot ID such as "S1", "S12".' },
          code: { type: 'string', description: 'Full TypeScript/JSX code for this shot ending with `export const S<N> = ...`.' },
        },
        required: ['episode', 'id', 'code'],
        additionalProperties: false,
      },
    },
    {
      name: 'whatif_write_file',
      description:
        'Write or append a project-relative text file inside the episode workspace (e.g. "src/episodes/<slug>/DIRECTOR.md", "src/episodes/<slug>/shared.tsx", "src/episodes/<slug>/episode.json", or "PROJECT.md") with automatic shared.tsx export normalization and barrel sync.',
      inputSchema: {
        type: 'object',
        properties: {
          project: { type: 'string', description: 'Project slug in data/projects/<project>.' },
          episode: { type: 'string', description: 'Episode slug (used as default project slug if project is omitted).' },
          path: { type: 'string', description: 'Project-relative file path (e.g. "src/episodes/my-ep/shared.tsx" or "PROJECT.md").' },
          content: { type: 'string' },
          append: { type: 'boolean' },
        },
        required: ['path', 'content'],
        additionalProperties: false,
      },
    },
    {
      name: 'whatif_read_file',
      description: 'Read a project-relative text file from data/projects/<project> with line numbers.',
      inputSchema: {
        type: 'object',
        properties: {
          project: { type: 'string' },
          episode: { type: 'string' },
          path: { type: 'string', description: 'Project-relative path.' },
          start: { type: 'integer' },
          end: { type: 'integer' },
        },
        required: ['path'],
        additionalProperties: false,
      },
    },
    {
      name: 'whatif_request_review',
      description:
        'Trigger the Studio server-side Independent Reviewer (clean context, zero write tools) to audit the current storyboard, contact sheets, opening captures, public assets, and episode code, and persist an HMAC-signed authoritative verdict outside the editable project workspace. Coding agents call this after step="board" without holding any reviewer secret.',
      inputSchema: {
        type: 'object',
        properties: {
          episode: { type: 'string' },
          project: { type: 'string' },
          mode: { type: 'string', enum: ['auto', 'global', 'delta'] },
        },
        required: ['episode'],
        additionalProperties: false,
      },
    },
    {
      name: 'whatif_review_pack',
      description:
        'Prepare the complete Independent Reviewer audit dossier after `board`: detects Round 1 (Global 100% contact sheets) vs Round 2+ (Targeted High-Res Delta stills on flagged/modified shots), returns hostImagePaths to inspect visually, Reviewer criteria matched to episode language (FR/EN), script, DIRECTOR.md, staging cards, AST per-shot code summary, and automatic metrics.',
      inputSchema: {
        type: 'object',
        properties: {
          episode: { type: 'string' },
          project: { type: 'string' },
          mode: { type: 'string', enum: ['auto', 'global', 'delta'] },
        },
        required: ['episode'],
        additionalProperties: false,
      },
    },
    {
      name: 'whatif_save_review',
      description:
        'Record the Independent Reviewer subagent verdict into out/<episode>/review.json (updating per-shot strike counts, unblocking `render` when `pass: true` or after maxRounds/3-strikes with DEFAUTS-NON-CORRIGES.md, or keeping `blocking: true` while fixes are required).',
      inputSchema: {
        type: 'object',
        properties: {
          episode: { type: 'string' },
          project: { type: 'string' },
          packToken: { type: 'string', description: 'Exact server-issued packToken returned by whatif_review_pack for this board.' },
          pass: { type: 'boolean' },
          summary: { type: 'string' },
          issues: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                shot: { type: 'string' },
                severity: { type: 'string', enum: ['error', 'warn'] },
                problem: { type: 'string' },
                fix: { type: 'string' },
              },
              required: ['shot', 'severity', 'problem', 'fix'],
            },
          },
          round: { type: 'integer' },
          mode: { type: 'string', enum: ['global', 'delta'] },
          reviewerModel: { type: 'string' },
          maxRounds: { type: 'integer', description: 'Max blocking review rounds before shipping with DEFAUTS-NON-CORRIGES.md (default 2).' },
        },
        required: ['episode', 'pass', 'summary'],
        additionalProperties: false,
      },
    },
    {
      name: 'whatif_status',
      description: 'Check completion state of an episode (script, voice, words, timeline, director, stills, board, review, sfx, render, final, LUFS report).',
      inputSchema: {
        type: 'object',
        properties: {
          episode: { type: 'string' },
          project: { type: 'string' },
        },
        required: ['episode'],
        additionalProperties: false,
      },
    },
  ];

  if (role === 'reviewer') return allTools.filter((t) => REVIEWER_ALLOWED_TOOLS.has(t.name));
  if (role === 'coding-mcp') return allTools.filter((t) => !REVIEWER_ONLY_TOOLS.has(t.name));
  return allTools;
}

function resolveProjectForTool(
  db: Db,
  config: Config,
  rawArgs: Record<string, unknown>,
): { projectId: string; projectRoot: string } {
  const fromPath = typeof rawArgs.path === 'string' ? /^src\/episodes\/([^/]+)\//.exec(rawArgs.path.replace(/^\/+/, ''))?.[1] : undefined;
  const rawId = String(rawArgs.project ?? rawArgs.episode ?? fromPath ?? '').trim();
  if (!rawId) {
    throw new Error('Pass "episode" (or "project") so the Studio knows which project in data/projects/<slug> to target.');
  }
  const exact = db.getProject(rawId);
  if (exact) return { projectId: exact.id, projectRoot: exact.root };
  const slug = slugify(rawId);
  const bySlug = db.getProject(slug);
  if (bySlug) return { projectId: bySlug.id, projectRoot: bySlug.root };
  const candidateDir = path.join(config.projectsDir, slug);
  if (fs.existsSync(candidateDir)) {
    const created = db.createProject(slug, slug, candidateDir);
    return { projectId: created.id, projectRoot: created.root };
  }
  throw new Error(`Project "${slug}" does not exist yet: call whatif_create_project { episode: "${slug}" } first.`);
}

export const MCP_JOURNAL_TITLE = 'MCP · journal';
let mcpCallSeq = 0;

/** Long strings (a whole file in whatif_write_file) are cut: the journal says what was asked, it is not a second copy of the project. */
function journalArgs(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return value.length > 4000 ? `${value.slice(0, 4000)}… [${value.length} chars]` : value;
  if (Array.isArray(value)) return depth > 4 ? '[…]' : value.slice(0, 60).map((v) => journalArgs(v, depth + 1));
  if (value && typeof value === 'object') {
    if (depth > 4) return '{…}';
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, journalArgs(v, depth + 1)]));
  }
  return value;
}

/**
 * Every MCP call leaves two rows in the project's "MCP · journal" thread, in the shape the Studio's own agent writes
 * (an assistant message carrying the tool call, then the tool result). An episode made over MCP used to leave nothing:
 * 4 projects of 6 had no trace of their duration, failures or loops (2026-11-19). A journal that cannot be written
 * never fails the call.
 */
function journalMcpCall(db: Db, name: string, rawArgs: Record<string, unknown>, res: McpToolResponse, ms: number): void {
  try {
    const rawId = String(rawArgs.project ?? rawArgs.episode ?? '').trim();
    const fromPath = typeof rawArgs.path === 'string' ? /^src\/episodes\/([^/]+)\//.exec(rawArgs.path.replace(/^\/+/, ''))?.[1] : undefined;
    const project = (rawId ? db.getProject(rawId) ?? db.getProject(slugify(rawId)) : null) ?? (fromPath ? db.getProject(fromPath) : null);
    if (!project) return;
    const thread = db.listThreads(project.id).find((t) => t.title === MCP_JOURNAL_TITLE) ?? db.createThread(project.id, MCP_JOURNAL_TITLE);
    const id = `mcp-${Date.now().toString(36)}-${++mcpCallSeq}`;
    db.addMessage(thread.id, 'assistant', '', { toolCalls: [{ id, name, args: journalArgs(rawArgs) }], via: 'mcp' });
    const summary = String(res.summary ?? '');
    db.addMessage(thread.id, 'tool', summary.length > 8000 ? `${summary.slice(0, 8000)}… [${summary.length} chars]` : summary, {
      toolCallId: id,
      name,
      ok: res.ok,
      artifacts: res.artifacts ?? [],
      credits: 0,
      ms,
      via: 'mcp',
    });
  } catch {
    /* the journal is a trace, not a condition */
  }
}

export type McpCallDeps = {
  db: Db;
  bus: Bus;
  config: Config;
  registry: ToolRegistry;
  callerRole?: McpCallerRole;
  verdictStore?: ReviewVerdictStore;
  reviewProvider?: (projectId: string) => Provider | null;
};

export async function callMcpTool(
  deps: McpCallDeps,
  name: string,
  rawArgs: Record<string, unknown> = {},
  signal?: AbortSignal,
): Promise<McpToolResponse> {
  const t0 = Date.now();
  const ownedStore = deps.verdictStore
    ? null
    : new ReviewVerdictStore({
        dataRoot: deps.config.dataRoot,
        reviewStateDir: deps.config.reviewStateDir,
        verdictSecret: deps.config.reviewVerdictSecret,
      });
  const effectiveDeps: McpCallDeps & { verdictStore: ReviewVerdictStore } = {
    ...deps,
    verdictStore: deps.verdictStore ?? ownedStore!,
  };
  let res: McpToolResponse;
  try {
    res = await runMcpTool(effectiveDeps, name, rawArgs, signal);
  } catch (e) {
    journalMcpCall(deps.db, name, rawArgs, { ok: false, summary: `ERROR ${e instanceof Error ? e.message : String(e)}` }, Date.now() - t0);
    throw e;
  } finally {
    if (ownedStore) {
      try {
        ownedStore.close();
      } catch {
        /* ignore */
      }
    }
  }
  journalMcpCall(deps.db, name, rawArgs, res, Date.now() - t0);
  return res;
}

async function runMcpTool(
  deps: McpCallDeps & { verdictStore: ReviewVerdictStore },
  name: string,
  rawArgs: Record<string, unknown> = {},
  signal?: AbortSignal,
): Promise<McpToolResponse> {
  const { db, bus, config, registry, verdictStore } = deps;
  const logs: string[] = [];
  const roleSeparationEnforced = !config.allowSharedMcpReview;
  const effectiveRole: McpCallerRole = deps.callerRole ?? (roleSeparationEnforced ? 'coding-mcp' : 'shared-mcp');

  // Bidirectional least-privilege enforcement across MCP roles:
  // 1. Reviewer role is strictly read-only + review pack/verdict (cannot mutate code or trigger render).
  if (effectiveRole === 'reviewer' && !REVIEWER_ALLOWED_TOOLS.has(name)) {
    return {
      ok: false,
      summary: `REFUSED: reviewer role is read-only and may only call ${[...REVIEWER_ALLOWED_TOOLS].join(', ')} (refused "${name}").`,
    };
  }
  // 2. When role separation is enforced (default), coding role cannot invoke reviewer-only tools (pack/save_review).
  if (roleSeparationEnforced && effectiveRole !== 'reviewer' && REVIEWER_ONLY_TOOLS.has(name)) {
    return {
      ok: false,
      summary: `REFUSED: "${name}" requires an independent reviewer authenticated with the dedicated reviewer credential (X-Whatif-Reviewer-Token / --role reviewer). Coding agents cannot self-validate.`,
    };
  }

  if (name === 'whatif_create_project') {
    const episode = slugify(String(rawArgs.episode ?? ''));
    const projectId = slugify(String(rawArgs.project ?? episode));
    const aspect = rawArgs.aspect === '9:16' || rawArgs.aspect === '16:9' ? rawArgs.aspect : '9:16';
    const video = typeof rawArgs.video === 'string' && rawArgs.video.trim() ? rawArgs.video.trim() : undefined;
    const force = Boolean(rawArgs.force);

    let project = db.getProject(projectId);
    const root = project ? project.root : path.join(config.projectsDir, projectId);
    fs.mkdirSync(root, { recursive: true });

    const epJsonPath = path.join(root, 'src', 'episodes', episode, 'episode.json');
    let toolRes = { ok: true, summary: `Reusing existing episode scaffold at src/episodes/${episode}` };
    if (!fs.existsSync(epJsonPath) || force) {
      const r = await registry.run(
        'whatif_new',
        {
          episode,
          force: true,
          aspect,
          ...(video ? { video } : {}),
        },
        { projectId, projectRoot: root, dataRoot: config.dataRoot, skillDir: config.skillDir, log: (l) => logs.push(l), signal },
      );
      toolRes = { ok: r.ok, summary: r.summary };
      if (!r.ok) return { ok: false, summary: r.summary, projectRoot: root };
    }

    if (!project) {
      project = db.createProject(projectId, episode, root, { provider: 'agy', review_provider: 'agy' });
    }
    bus.emit('global', 'projects_changed', { id: projectId });

    return {
      ok: true,
      projectRoot: root,
      summary: [
        `Project "${projectId}" ready (episode="${episode}", aspect="${aspect}"${video ? `, video="${video}"` : ''}).`,
        `Project root: ${root}`,
        toolRes.summary,
      ].join('\n'),
      data: {
        projectId,
        episode,
        aspect,
        video: video ?? null,
        containerRoot: root,
        episodeDir: `src/episodes/${episode}`,
        outDir: `out/${episode}`,
      },
    };
  }

  const { projectId, projectRoot } = resolveProjectForTool(db, config, rawArgs);
  const ctx: ToolContext = {
    projectId,
    projectRoot,
    dataRoot: config.dataRoot,
    skillDir: config.skillDir,
    log: (line) => logs.push(line),
    signal,
    reviewStateDir: verdictStore.stateDir,
    verdictStore,
    roleSeparationEnforced,
  };

  if (name === 'whatif_run') {
    const episode = parseCleanEpisodeSlug(rawArgs.episode, projectId);
    if (!episode) {
      return { ok: false, projectRoot, summary: `invalid episode slug: ${JSON.stringify(rawArgs.episode)}` };
    }
    const step = String(rawArgs.step ?? '').trim();
    const rawStepArgs = Array.isArray(rawArgs.args) ? rawArgs.args.map((a) => String(a)) : [];
    const requestedSkipReview = rawStepArgs.includes('--skip-review');
    if (requestedSkipReview && process.env.WHATIF_MCP_ALLOW_SKIP_REVIEW !== '1') {
      return {
        ok: false,
        projectRoot,
        summary:
          `REFUSED: --skip-review is disabled by security policy. Complete the Independent Reviewer flow ` +
          `(whatif_request_review on the server, or dedicated reviewer principal whatif_review_pack -> whatif_save_review) before calling render.`,
      };
    }
    const skipReview = requestedSkipReview && process.env.WHATIF_MCP_ALLOW_SKIP_REVIEW === '1';
    const cleanArgs = rawStepArgs.filter((a) => a !== '--skip-review');

    // Enforce HMAC-signed authoritative reviewer verdict (outside editable projectRoot) before cloud/local video render
    if (step === 'render' && !skipReview) {
      const outDir = safeJoin(projectRoot, `out/${episode}`);
      const boardPath = path.join(outDir, 'storyboard.jpg');
      if (fs.existsSync(boardPath)) {
        const check = verdictStore.verifyForRender({
          projectId,
          projectRoot,
          episode,
          roleSeparationEnforced,
        });
        if (!check.ok) {
          return {
            ok: false,
            projectRoot,
            summary:
              `STOP BEFORE RENDER: the current storyboard/code/assets for "${episode}" do not have a valid authoritative Independent Reviewer subagent/server verdict (${check.code}: ${check.reason}).\n` +
              `1. Trigger the server-side independent reviewer via whatif_request_review({ episode: "${episode}" }), OR\n` +
              `2. Have a separately authenticated Reviewer principal (X-Whatif-Reviewer-Token / --role reviewer) call whatif_review_pack({ episode: "${episode}" }), visually inspect hostImagePaths, and save its verdict via whatif_save_review({ episode: "${episode}", packToken, ... }),\n` +
              `3. Once the authoritative verdict passes (or closes at final round) and matches the unmodified files, call whatif_run({ episode: "${episode}", step: "render" }).`,
          };
        }
      }
    }

    const res = await registry.run(
      'whatif_run',
      { episode, step, ...(cleanArgs.length ? { args: cleanArgs } : {}) },
      { ...ctx, requireAuthoritativeReview: !skipReview },
    );
    if (typeof res.credits === 'number' && res.credits > 0) {
      try {
        db.addCredits(projectId, 'mcp', step, res.credits);
      } catch {
        /* optional cost tracking */
      }
    }
    return {
      ok: res.ok,
      projectRoot,
      summary: res.summary,
      data: res.data,
      artifacts: res.artifacts,
    };
  }

  if (name === 'whatif_episode_pin') {
    const pin = episodePin(projectRoot);
    const digest = rawArgs.includeEngineDigest ? engineDigest(projectRoot) : '';
    const summary = [
      pin || `(no active episode pin found in ${projectRoot})`,
      digest ? `\n## Engine exports & Pose types (src/engine)\n${digest}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    return { ok: true, projectRoot, summary };
  }

  if (name === 'whatif_plan_shots') {
    const epSlug = parseCleanEpisodeSlug(rawArgs.episode, projectId) ?? projectId;
    const { project: _p, ...rest } = rawArgs;
    try {
      const res = await withEpisodeLock(verdictStore.stateDir, projectId, epSlug, 'plan_shots', () =>
        registry.run('plan_shots', rest, ctx),
      );
      return { ok: res.ok, projectRoot, summary: res.summary, data: res.data };
    } catch (err) {
      return { ok: false, projectRoot, summary: err instanceof Error ? err.message : String(err) };
    }
  }

  if (name === 'whatif_shot_words') {
    const episode = String(rawArgs.episode ?? projectId).trim();
    const ids = Array.isArray(rawArgs.ids) ? rawArgs.ids.map((x) => String(x)) : undefined;
    const mode = rawArgs.mode === 'script' || rawArgs.mode === 'shots' ? rawArgs.mode : undefined;
    const win = typeof rawArgs.window === 'number' ? rawArgs.window : undefined;
    const res = await registry.run(
      'shot_words',
      { episode, ...(ids ? { ids } : {}), ...(mode ? { mode } : {}), ...(win !== undefined ? { window: win } : {}) },
      ctx,
    );
    return { ok: res.ok, projectRoot, summary: res.summary, data: res.data };
  }

  if (name === 'whatif_stage_shots') {
    const epSlug = parseCleanEpisodeSlug(rawArgs.episode, projectId) ?? projectId;
    const { project: _p, ...rest } = rawArgs;
    try {
      const res = await withEpisodeLock(verdictStore.stateDir, projectId, epSlug, 'stage_shots', () =>
        registry.run('stage_shots', rest, ctx),
      );
      return { ok: res.ok, projectRoot, summary: res.summary, data: res.data };
    } catch (err) {
      return { ok: false, projectRoot, summary: err instanceof Error ? err.message : String(err) };
    }
  }

  if (name === 'whatif_edit_shot') {
    const epSlug = parseCleanEpisodeSlug(rawArgs.episode, projectId) ?? projectId;
    const { project: _p, ...rest } = rawArgs;
    try {
      const res = await withEpisodeLock(verdictStore.stateDir, projectId, epSlug, 'edit_shot', () =>
        registry.run('edit_shot', rest, ctx),
      );
      return { ok: res.ok, projectRoot, summary: res.summary, data: res.data };
    } catch (err) {
      return { ok: false, projectRoot, summary: err instanceof Error ? err.message : String(err) };
    }
  }

  if (name === 'whatif_write_file') {
    const epSlug = inferEpisodeFromWritePath(rawArgs, projectId);
    const lockState = isEpisodeLocked(verdictStore.stateDir, projectId, epSlug);
    if (lockState.locked) {
      return {
        ok: false,
        projectRoot,
        summary: `CONFLICT: cannot write "${String(rawArgs.path ?? '')}" while "${lockState.operation}" is in progress for "${epSlug}".`,
      };
    }
    try {
      const res = await withEpisodeLock(verdictStore.stateDir, projectId, epSlug, 'write_file', () =>
        registry.run(
          'write_file',
          {
            path: String(rawArgs.path ?? ''),
            content: String(rawArgs.content ?? ''),
            ...(typeof rawArgs.append === 'boolean' ? { append: rawArgs.append } : {}),
          },
          ctx,
        ),
      );
      return { ok: res.ok, projectRoot, summary: res.summary, data: res.data };
    } catch (err) {
      return { ok: false, projectRoot, summary: err instanceof Error ? err.message : String(err) };
    }
  }

  if (name === 'whatif_read_file') {
    const relPath = String(rawArgs.path ?? '');
    const res = await registry.run(
      'read_file',
      {
        path: relPath,
        ...(typeof rawArgs.start === 'number' ? { start: rawArgs.start } : {}),
        ...(typeof rawArgs.end === 'number' ? { end: rawArgs.end } : {}),
      },
      ctx,
    );
    return { ok: res.ok, projectRoot, summary: res.summary, data: res.data };
  }

  if (name === 'whatif_status') {
    const episode = parseCleanEpisodeSlug(rawArgs.episode, projectId);
    if (!episode) {
      return { ok: false, projectRoot, summary: `invalid episode slug: ${JSON.stringify(rawArgs.episode)}` };
    }
    const res = await registry.run('whatif_status', { episode }, ctx);
    const rev = readAuthoritativeReview(verdictStore, projectId, episode);
    const reviewInfo = rev
      ? {
          pass: rev.pass,
          blocking: rev.blocking,
          round: rev.round,
          mode: rev.mode,
          issues: rev.issues?.length ?? 0,
          authoritative: true,
          callerRole: rev.callerRole ?? null,
        }
      : null;
    return {
      ok: res.ok,
      projectRoot,
      summary: `${res.summary}\nreview: ${JSON.stringify(reviewInfo)}`,
      data: { ...(typeof res.data === 'object' && res.data ? res.data : {}), review: reviewInfo },
    };
  }

  if (name === 'whatif_request_review') {
    const slug = parseCleanEpisodeSlug(rawArgs.episode, projectId);
    if (!slug) {
      return { ok: false, projectRoot, summary: `invalid episode slug: ${JSON.stringify(rawArgs.episode)}` };
    }
    const reviewer = deps.reviewProvider?.(projectId) ?? resolveReviewProvider(db, db.getProject(projectId));
    if (!reviewer) {
      return {
        ok: false,
        projectRoot,
        summary:
          `REFUSED: no server-side independent reviewer provider is configured for project "${projectId}". ` +
          `Configure WHATIF_REVIEWER_ENABLED=true and WHATIF_REVIEW_PROVIDER / WHATIF_REVIEW_MODEL in Studio settings (or authenticate an external reviewer principal with X-Whatif-Reviewer-Token).`,
      };
    }
    const requestedMode = rawArgs.mode === 'global' || rawArgs.mode === 'delta' ? rawArgs.mode : 'auto';
    try {
      return await withEpisodeLock(verdictStore.stateDir, projectId, slug, 'server-review', async () => {
        const stuck = refusedUnchanged(projectRoot, slug, { verdictStore, projectId });
        if (stuck && stuck.length) {
          return {
            ok: false,
            projectRoot,
            summary: `No code changed on the refused shots (${stuck.join(', ')}) since the last review! Edit them with whatif_edit_shot, then re-run stills (${JSON.stringify(stuck)}) and board before re-running the Reviewer.`,
          };
        }
        const preEvidence = computeFullReviewEvidence(projectRoot, slug);
        if (!preEvidence.imageFiles.length) {
          return {
            ok: false,
            projectRoot,
            summary: `REFUSED: no storyboard/sheet images exist yet for "${slug}". Run whatif_run({ episode: "${slug}", step: "stills" }) and step: "board" before requesting review.`,
          };
        }
        const prevRev = readAuthoritativeReview(verdictStore, projectId, slug);
        const prevRound = typeof prevRev?.round === 'number' ? prevRev.round : 0;
        const round = prevRev?.ok ? prevRound + 1 : 1;
        const maxRounds = config.reviewMaxRounds;
        const report = await reviewEpisodeBoard(reviewer, projectRoot, slug, signal, {
          round,
          final: maxRounds > 0 && round >= maxRounds,
          mode: requestedMode,
          verdictStore,
          projectId,
          expectedEvidence: preEvidence,
          roleSeparationEnforced,
        });
        const affectedShots = sortShotIds(
          report.issues.filter((i) => i.severity === 'error').flatMap((i) => extractShotIds(i.shot)),
        );
        const wordMarks = affectedShots.length ? shotWordFrames(projectRoot, slug, affectedShots) : [];
        const feedback = formatReviewFeedback(report, slug, wordMarks);
        return {
          ok: report.ok,
          projectRoot,
          summary: feedback,
          data: {
            ok: report.ok,
            pass: report.pass,
            blocking: Boolean(report.blocking),
            timedOut: Boolean(report.timedOut),
            round: report.round,
            mode: report.mode,
            model: report.model,
            callerRole: report.callerRole ?? 'server-reviewer',
            roleSeparationEnforced: report.roleSeparationEnforced ?? true,
            authoritative: true,
            evidenceHash: report.evidenceHash ?? null,
            renderContentHash: report.renderContentHash ?? null,
            boardEvidenceHash: report.boardEvidenceHash ?? null,
            strikes: report.strikes ?? {},
            gaveUpOn: report.gaveUpOn ?? [],
            defectsFile: report.defectsFile ?? null,
          },
        };
      });
    } catch (err) {
      return { ok: false, projectRoot, summary: err instanceof Error ? err.message : String(err) };
    }
  }

  if (name === 'whatif_review_pack') {
    const slug = parseCleanEpisodeSlug(rawArgs.episode, projectId);
    if (!slug) {
      return { ok: false, projectRoot, summary: `invalid episode slug: ${JSON.stringify(rawArgs.episode)}` };
    }
    try {
      return await withEpisodeLock(verdictStore.stateDir, projectId, slug, 'review-pack', async () => {
        const epDir = safeJoin(projectRoot, `src/episodes/${slug}`);
        const outDir = safeJoin(projectRoot, `out/${slug}`);
        const stuck = refusedUnchanged(projectRoot, slug, { verdictStore, projectId });
        if (stuck && stuck.length) {
          return {
            ok: false,
            projectRoot,
            summary: `No code changed on the refused shots (${stuck.join(', ')}) since the last review! Edit them with whatif_edit_shot, then re-run stills (${JSON.stringify(stuck)}) and board before re-running the Reviewer.`,
          };
        }

        const epRaw = readText(epDir, 'episode.json', 3_000_000) ?? '{}';
        const directorRaw = readText(epDir, 'DIRECTOR.md', 200_000) ?? '(aucun DIRECTOR.md)';
        const bibleRaw = readText(epDir, 'bible.json', 8_000) ?? '';
        let ep: any = {};
        try {
          ep = JSON.parse(epRaw);
        } catch {
          ep = {};
        }
        let timeline: any = null;
        try {
          timeline = JSON.parse(readText(epDir, 'timeline.json', 600_000) ?? 'null');
        } catch {
          timeline = null;
        }

        const epLang = detectEpisodeLanguage(ep);
        const langUpper = epLang.toUpperCase();
        const aspect = episodeAspect(projectRoot, epRaw);
        const epSrc = readEpisodeShots(epDir);
        const stagedShots = (Array.isArray(ep?.shots) ? ep.shots : []).filter((s: any) => s?.stage);

        const shotTimings = new Map<string, { len: number; key: number }>();
        for (const s of Array.isArray(timeline?.shots) ? timeline.shots : []) {
          if (s?.id) {
            const len = Number(s.len ?? 60);
            const key = Math.min(Math.max(0, Number(s.key ?? 18)), Math.max(0, len - 1));
            shotTimings.set(String(s.id).toUpperCase(), { len, key });
          }
        }

        const boardDir = path.join(outDir, 'board');
        const boardStillIds = fs.existsSync(boardDir)
          ? sortShotIds(
              fs
                .readdirSync(boardDir)
                .filter((n) => /^S\d+\.png$/i.test(n))
                .map((n) => n.replace(/\.png$/i, '').toUpperCase()),
            )
          : [];
        const sheetsDir = path.join(outDir, 'sheets');
        const sheetFiles = fs.existsSync(sheetsDir)
          ? fs
              .readdirSync(sheetsDir)
              .filter((n) => /^sheet-\d+\.jpe?g$/i.test(n))
              .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
          : [];

        const prevReview = readAuthoritativeReview(verdictStore, projectId, slug);
        const prevErrors = prevReview?.ok && !prevReview.pass ? prevReview.issues.filter((i) => i.severity === 'error') : [];
        const prevRound = typeof prevReview?.round === 'number' ? prevReview.round : 0;
        const round = prevReview?.ok ? prevRound + 1 : 1;
        const prevCreatedMs = prevReview?.createdAt ? Date.parse(prevReview.createdAt) || 0 : 0;
        const flaggedShots = sortShotIds(prevErrors.flatMap((i) => extractShotIds(i.shot)));
        const modifiedShots: string[] = [];
        if (prevCreatedMs > 0) {
          for (const [id, mt] of epSrc.shotMtimesMs) {
            if (epSrc.isModular && mt > prevCreatedMs + 500) modifiedShots.push(id);
          }
          for (const id of boardStillIds) {
            try {
              if (fs.statSync(path.join(boardDir, `${id}.png`)).mtimeMs > prevCreatedMs + 500) modifiedShots.push(id);
            } catch {
              /* ignore */
            }
          }
        }
        const deltaTargetShots = sortShotIds([...flaggedShots, ...modifiedShots]);
        const requestedMode = String(rawArgs.mode ?? 'auto');
        const useDelta =
          requestedMode === 'delta' ||
          (requestedMode === 'auto' &&
            Boolean(
              prevReview?.ok &&
                deltaTargetShots.length > 0 &&
                ((!prevReview.pass && (prevReview.blocking || prevReview.reopened) && prevErrors.length > 0) || prevReview.pass),
            ));

        const scriptLines = (Array.isArray(ep?.script) ? ep.script : [])
          .map((b: any, i: number) => `${i + 1}. ${String(b?.text ?? '').trim()}`)
          .join('\n');
        const formatShotBreakdown = (filterIds?: Set<string>) =>
          (Array.isArray(ep?.shots) ? ep.shots : [])
            .filter((s: any) => !filterIds || filterIds.has(String(s?.id ?? '').toUpperCase()))
            .map((s: any) => {
              const id = String(s?.id ?? '').toUpperCase();
              const tm = shotTimings.get(id);
              const tmTag = tm ? `, len=${tm.len}f, vignette@t=${tm.key}f` : '';
              return `- ${s.id} [${s.size ?? 'medium'}, set=${s.set ?? 'custom'}${tmTag}]: "${s.note ?? ''}"`;
            })
            .join('\n');

        const cardsText = formatStageCards(stagedShots, useDelta && deltaTargetShots.length ? deltaTargetShots : undefined);
        const cardsBlock = cardsText ? `\n\n## Fiches de mise en scène\n${cardsText.slice(0, 16_000)}` : '';
        const sizeDrift = directorSizeMismatches(directorRaw, ep);
        const autoMetrics = [
          staticMetrics(epSrc),
          accentMetrics(epSrc),
          timingMetrics(timeline),
          sizeDrift.length ? `écarts de taille DIRECTOR.md ↔ episode.json (${sizeDrift.length}) : ${sizeDrift.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join('\n');

        let relativeImagePaths: string[] = [];
        let systemPrompt = '';
        let dossier = '';

        const openingStatus = readOpeningStatus(projectRoot, slug, timeline);

        if (useDelta && deltaTargetShots.length > 0) {
          for (const id of deltaTargetShots) {
            const rel = `out/${slug}/board/${id}.png`;
            if (fs.existsSync(path.join(projectRoot, rel))) relativeImagePaths.push(rel);
          }
          if (!relativeImagePaths.length) {
            relativeImagePaths = sheetFiles.map((n) => `out/${slug}/sheets/${n}`);
          }
          const targetSet = new Set(deltaTargetShots);
          const prevIssuesList = prevErrors
            .map((iss) => `- [${iss.shot}] Problème signalé : ${iss.problem}\n  Correctif demandé : ${iss.fix}`)
            .join('\n');
          const wordMarks = shotWordFrames(projectRoot, slug, deltaTargetShots);
          systemPrompt = deltaReviewerSystemPrompt(epLang);
          dossier = [
            `# Contre-visite ciblée (Tour ${round}, mode=delta) de "${slug}" (orientation: ${aspect}, langue: ${langUpper})`,
            `Plans ciblés : ${deltaTargetShots.join(', ')}`,
            `## 1. Problèmes bloquants signalés au tour précédent\n${prevIssuesList}`,
            `## 2. Script complet (narration ${langUpper})\n${scriptLines.slice(0, 22_000)}`,
            `## 3. Découpage des plans ciblés\n${formatShotBreakdown(targetSet)}`,
            wordMarks.length ? `## 4. Repères mot@frame\n${wordMarks.join('\n')}` : '',
            bibleRaw ? `## 5. Bible\n${bibleRaw.slice(0, 3_000)}` : '',
            `## 6. Note de réalisation (DIRECTOR.md)\n${directorRaw.slice(0, 14_000)}${cardsBlock}`,
            `## 7. Code COMPLET non tronqué des plans ciblés\n${summarizeShotsCode(epSrc, { onlyShots: deltaTargetShots, shotTimings, perShotChars: 8_000 })}`,
          ]
            .filter(Boolean)
            .join('\n\n');
        } else {
          const hasOpening = openingStatus.hasSheet;
          relativeImagePaths = sheetFiles.length
            ? [...sheetFiles.map((n) => `out/${slug}/sheets/${n}`), ...(hasOpening ? [`out/${slug}/sheets/opening.jpg`] : [])]
            : fs.existsSync(path.join(outDir, 'storyboard.jpg'))
              ? [`out/${slug}/storyboard.jpg`, ...(hasOpening ? [`out/${slug}/sheets/opening.jpg`] : [])]
              : hasOpening
                ? [`out/${slug}/sheets/opening.jpg`]
                : [];
          systemPrompt = reviewerSystemPrompt(epLang);
          const openBlock = hasOpening
            ? openingReviewBlock(ep, scriptLines, openingStatus)
            : ep?.opening || openingStatus.stale || fs.existsSync(path.join(sheetsDir, 'opening.json'))
              ? openingReviewBlock(ep, scriptLines, { ...openingStatus, exact: [], hasSheet: false, verified: false })
              : '';
          dossier = [
            `# Audit indépendant (Tour ${round}, mode=global) de "${slug}" (orientation: ${aspect}, langue: ${langUpper}, defaultSet: ${JSON.stringify(ep?.defaultSet ?? '')})`,
            `## 1. Script complet (narration ${langUpper})\n${scriptLines.slice(0, 22_000)}`,
            `## 2. Découpage des plans (episode.json.shots)\n${formatShotBreakdown().slice(0, 22_000)}`,
            bibleRaw ? `## 3. Bible\n${bibleRaw.slice(0, 3_000)}` : '',
            `## 4. Note de réalisation (DIRECTOR.md)\n${directorRaw.slice(0, 14_000)}${cardsBlock}`,
            `## 5. Code des plans\n${summarizeShotsCode(epSrc, { shotTimings, perShotChars: 2_600 })}`,
            `## 6. Mesures automatiques\n${autoMetrics}`,
            openBlock,
          ]
            .filter(Boolean)
            .join('\n\n');
        }

        const modeUsed: 'global' | 'delta' = useDelta && deltaTargetShots.length > 0 ? 'delta' : 'global';
        const evidence = computeFullReviewEvidence(projectRoot, slug, relativeImagePaths);
        const issued = verdictStore.issuePack({
          projectId,
          episode: slug,
          round,
          mode: modeUsed,
          evidence,
          imagePaths: relativeImagePaths,
        });

        return {
          ok: true,
          projectRoot,
          summary: [
            `Reviewer pack ready for "${slug}" (round=${round}, mode=${modeUsed}, lang=${epLang}, aspect=${aspect}, images=${relativeImagePaths.length}).`,
            `packToken: ${issued.packToken}`,
            `evidenceHash: ${evidence.evidenceHash}`,
            `Inspect ALL images in hostImagePaths using read_file, apply the Reviewer rules below, then save the JSON verdict with whatif_save_review passing this exact packToken.`,
            `\n=== REVIEWER INSTRUCTIONS ===\n${systemPrompt}`,
            `\n=== EPISODE DOSSIER ===\n${dossier}`,
          ].join('\n'),
          data: {
            episode: slug,
            round,
            mode: modeUsed,
            lang: epLang,
            aspect,
            packToken: issued.packToken,
            evidenceHash: evidence.evidenceHash,
            renderContentHash: evidence.renderContentHash,
            boardEvidenceHash: evidence.boardEvidenceHash,
            targetShots: useDelta ? deltaTargetShots : epSrc.exportedShotIds,
            relativeImagePaths,
            openingFrames: {
              exact: openingStatus.exact,
              ...(openingStatus.unverified.length ? { unverified: openingStatus.unverified } : {}),
              missing: openingStatus.missing,
              verified: openingStatus.verified,
              ...(openingStatus.stale ? { stale: true } : {}),
              ...(openingStatus.reason ? { reason: openingStatus.reason } : {}),
            },
          },
        };
      });
    } catch (err) {
      return { ok: false, projectRoot, summary: err instanceof Error ? err.message : String(err) };
    }
  }

  if (name === 'whatif_save_review') {
    const slug = parseCleanEpisodeSlug(rawArgs.episode, projectId);
    if (!slug) {
      return { ok: false, projectRoot, summary: `invalid episode slug: ${JSON.stringify(rawArgs.episode)}` };
    }
    // Enforce independent reviewer role separation by default (unless WHATIF_ALLOW_SHARED_MCP_REVIEW=1)
    if (roleSeparationEnforced && effectiveRole !== 'reviewer') {
      return {
        ok: false,
        projectRoot,
        summary: `whatif_save_review refused: server enforces independent reviewer role separation; only a reviewer authenticated with X-Whatif-Reviewer-Token (--role reviewer) may submit verdicts.`,
      };
    }

    try {
      return await withEpisodeLock(verdictStore.stateDir, projectId, slug, 'save-review', async () => {
        const epDir = safeJoin(projectRoot, `src/episodes/${slug}`);
        const pack = verdictStore.getPack(projectId, slug);
        if (!pack || pack.episode !== slug || pack.usedAt) {
          return {
            ok: false,
            projectRoot,
            summary: `whatif_save_review refused: no fresh review pack exists for "${slug}". Call whatif_review_pack({ episode: "${slug}" }), inspect hostImagePaths, then call whatif_save_review with its packToken.`,
          };
        }
        const providedToken = typeof rawArgs.packToken === 'string' ? rawArgs.packToken.trim() : '';
        if (!providedToken) {
          return {
            ok: false,
            projectRoot,
            summary: `whatif_save_review refused: missing or invalid packToken. Pass the exact packToken returned by whatif_review_pack.`,
          };
        }

        const curEvidence = computeFullReviewEvidence(projectRoot, slug, pack.imagePaths);
        if (curEvidence.evidenceHash !== pack.evidenceHash) {
          return {
            ok: false,
            projectRoot,
            summary: `whatif_save_review refused: storyboard/sheet images, public assets, or episode sources changed after whatif_review_pack was issued. Call whatif_review_pack again to inspect the updated artifacts.`,
          };
        }
        const sawImages = pack.imagePaths.length > 0 && curEvidence.imageFiles.length > 0;
        if (Boolean(rawArgs.pass) && !sawImages) {
          return {
            ok: false,
            projectRoot,
            summary: `whatif_save_review refused: cannot record pass: true with zero verified board/sheet images (sawImages=false). Render stills + board and run whatif_review_pack first.`,
          };
        }

        let timeline: any = null;
        try {
          timeline = JSON.parse(readText(epDir, 'timeline.json', 600_000) ?? 'null');
        } catch {
          timeline = null;
        }
        const openingStatus = readOpeningStatus(projectRoot, slug, timeline);
        const prevReview = readAuthoritativeReview(verdictStore, projectId, slug);
        const prevRound = typeof prevReview?.round === 'number' ? prevReview.round : 0;
        const serverRound = prevReview?.ok ? prevRound + 1 : 1;
        const serverMaxRounds = config.reviewMaxRounds;

        // Anti-forgery: refuse client attempts to override server-controlled round or maxRounds
        if (rawArgs.maxRounds !== undefined && Number(rawArgs.maxRounds) !== serverMaxRounds) {
          return {
            ok: false,
            projectRoot,
            summary: `whatif_save_review refused: maxRounds is server-controlled (${serverMaxRounds}) and cannot be overridden by the caller.`,
          };
        }
        if (rawArgs.round !== undefined && Number(rawArgs.round) !== serverRound) {
          return {
            ok: false,
            projectRoot,
            summary: `whatif_save_review refused: round is server-controlled (expected ${serverRound}, got ${JSON.stringify(rawArgs.round)}).`,
          };
        }
        const round = serverRound;
        const maxRounds = serverMaxRounds;

        const rawIssues = Array.isArray(rawArgs.issues) ? rawArgs.issues : [];
        const issues: ReviewIssue[] = rawIssues
          .filter((it: any) => it && (it.problem || it.fix))
          .map((it: any) => ({
            shot: String(it.shot ?? 'GLOBAL').trim(),
            severity: (String(it.severity ?? 'warn').toLowerCase() === 'error' ? 'error' : 'warn') as 'error' | 'warn',
            problem: String(it.problem ?? '').trim(),
            fix: String(it.fix ?? '').trim(),
          }));
        const mode = pack.mode;
        if (mode === 'global' && openingStatus.stale) {
          issues.unshift({
            shot: 'S1',
            severity: 'error',
            problem: `Captures ou métadonnées d'ouverture obsolètes/invalides (${openingStatus.reason ?? 'stale'}) : les sources, timeline.json ou images out/${slug}/opening/ ne correspondent plus au dernier rendu.`,
            fix: `Relancer whatif_run({ episode: "${slug}", step: "stills" }) puis whatif_run({ episode: "${slug}", step: "board" }) avant de valider.`,
          });
        }
        const hasError = issues.some((i) => i.severity === 'error');
        const pass = Boolean(rawArgs.pass) && !hasError;
        const model = String(rawArgs.reviewerModel ?? 'agy-subagent-reviewer');
        const rawSummary = String(rawArgs.summary ?? '').trim() || (pass ? 'Réalisation cohérente.' : `${issues.length} problème(s) détecté(s).`);
        const summaryText = mode === 'global' ? guardUnverifiedOpeningClaims(rawSummary, openingStatus.missing, openingStatus) : rawSummary;
        const strikes = nextStrikes(prevReview?.ok && !prevReview.pass ? prevReview.strikes : undefined, { ok: true, pass, issues });
        const gaveUpOn = !pass ? Object.keys(strikes).filter((id) => strikes[id]! >= MAX_STRIKES) : [];
        const isFinal = (round >= maxRounds || gaveUpOn.length > 0) && !(mode === 'global' && openingStatus.stale);
        const blocking = !pass && !isFinal;
        const sourceRole: VerdictSourceRole = effectiveRole === 'reviewer' ? 'mcp-reviewer' : 'shared-mcp';
        const openingFrames = {
          exact: openingStatus.exact,
          ...(openingStatus.unverified.length ? { unverified: openingStatus.unverified } : {}),
          missing: openingStatus.missing,
          verified: openingStatus.verified,
          ...(openingStatus.stale ? { stale: true } : {}),
          ...(openingStatus.reason ? { reason: openingStatus.reason } : {}),
        };

        let defectsFile: string | null = null;
        if (isFinal && !pass) {
          defectsFile = writeUnresolvedDefects(projectRoot, slug, {
            ok: true,
            pass,
            model,
            episode: slug,
            summary: summaryText,
            issues,
            createdAt: new Date(Date.now() + 1_000).toISOString(),
            mode,
            round,
          });
        }

        // Atomic one-time pack consumption + HMAC-signed authoritative verdict persistence outside projectRoot
        const committed = verdictStore.consumePackAndSaveVerdict({
          projectId,
          episode: slug,
          packToken: providedToken,
          expectedEvidenceHash: curEvidence.evidenceHash,
          buildRecord: (_consumedPack, packTokenHash): AuthoritativeVerdictRecord => ({
            version: 2,
            projectId,
            episode: slug,
            ok: true,
            pass,
            blocking,
            timedOut: false,
            model,
            summary: summaryText,
            issues,
            createdAt: new Date(Date.now() + 1_000).toISOString(),
            mode,
            round,
            sawImages,
            sourceRole,
            roleSeparationEnforced,
            evidenceHash: curEvidence.evidenceHash,
            renderContentHash: curEvidence.renderContentHash,
            boardEvidenceHash: curEvidence.boardEvidenceHash,
            packTokenHash,
            strikes,
            gaveUpOn,
            reopened: false,
            defectsFile,
            openingFrames,
          }),
        });
        if (!committed.ok) {
          return {
            ok: false,
            projectRoot,
            summary: `whatif_save_review refused: ${committed.reason}.`,
          };
        }

        const report = verdictRecordToReport(committed.record);
        writeReviewMirror(projectRoot, slug, report);

        const affectedShots = sortShotIds(issues.filter((i) => i.severity === 'error').flatMap((i) => extractShotIds(i.shot)));
        const wordMarks = affectedShots.length ? shotWordFrames(projectRoot, slug, affectedShots) : [];
        const feedback = formatReviewFeedback(report, slug, wordMarks);

        return {
          ok: true,
          projectRoot,
          summary: feedback,
          data: {
            pass: report.pass,
            blocking: report.blocking,
            round: report.round,
            mode: report.mode,
            callerRole: report.callerRole,
            roleSeparationEnforced: report.roleSeparationEnforced,
            authoritative: true,
            evidenceHash: report.evidenceHash,
            renderContentHash: report.renderContentHash,
            boardEvidenceHash: report.boardEvidenceHash,
            strikes: report.strikes,
            gaveUpOn: report.gaveUpOn ?? [],
            defectsFile: report.defectsFile ?? null,
          },
        };
      });
    } catch (err) {
      return { ok: false, projectRoot, summary: err instanceof Error ? err.message : String(err) };
    }
  }

  return {
    ok: false,
    summary: `Unknown MCP tool "${name}". Available: ${listMcpTools(registry).map((t) => t.name).join(', ')}`,
  };
}
