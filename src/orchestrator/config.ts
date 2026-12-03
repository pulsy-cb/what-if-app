import fs from 'node:fs';
import path from 'node:path';

export type Config = {
  host: string;
  /** Exact additional browser origins, e.g. the current public tunnel; local origins remain allowed. */
  allowedOrigins: string[];
  /**
   * Strict reverse-proxy trust boundary (WHATIF_TRUSTED_PROXIES):
   * - undefined: default strict mode — trust loopback proxies ONLY when allowedOrigins is non-empty.
   * - [] (WHATIF_TRUSTED_PROXIES=none): trust NO reverse proxies at all.
   * - ['127.0.0.1', ...]: trust ONLY those exact normalized remote IP addresses.
   */
  trustedProxies?: string[];
  port: number;
  dataRoot: string;
  dbPath: string;
  projectsDir: string;
  skillDir: string | null;
  webDir: string;
  authToken: string | null;
  mcpToken: string | null;
  /** Separate token for independent Reviewer subagents; auto-generated in <dataRoot>/.mcp-reviewer-token by default. */
  mcpReviewerToken?: string | null;
  /** Optional server-private directory for authoritative review verdicts, pack tokens, and signing key (outside editable projectRoot; defaults to <dataRoot>/.review-state). */
  reviewStateDir?: string | null;
  /** Optional server-only HMAC-SHA256 secret signing authoritative review verdicts (never written to disk or passed to child processes when set via env). */
  reviewVerdictSecret?: string | null;
  /** Explicit opt-in (WHATIF_ALLOW_UNAUTH_LOCAL=1) to allow unauthenticated HTTP UI access on clean loopback only. Default false (fail-closed). */
  allowUnauthenticatedLocal?: boolean;
  /** Explicit opt-in (WHATIF_ALLOW_SHARED_MCP_REVIEW=1) to allow legacy single-token MCP reviews without coding/reviewer separation. Default false (fail-closed). */
  allowSharedMcpReview?: boolean;
  maxSteps: number;
  contextChars: number;
  approvalTimeoutMs: number;
  /** 'off' = the agent runs the whole pipeline unattended (default), 'pipeline' = ask before the
   *  tools that mutate a project, 'all' = ask for every 'ask' policy tool. */
  maxTokens: number;
  approvalsMode: 'off' | 'pipeline' | 'all';
  /** Local TTS/translation API (the "nouveau" app), the one the videos and their takes live in. */
  nouveauUrl: string;
  /** "modal" (default) renders on Modal, "local" falls back to npx remotion inside this container. */
  renderMode: 'modal' | 'local';
  /** Maximum number of independent reviewer feedback rounds per episode before letting the pipeline proceed. */
  reviewMaxRounds: number;
};

/** Find the upstream skill folder: env first, then a sibling clone of this app. */
function detectSkillDir(): string | null {
  const env = process.env.WHATIF_SKILL_DIR;
  if (env && fs.existsSync(path.join(env, 'studio'))) return path.resolve(env);
  const here = path.dirname(new URL(import.meta.url).pathname);
  const root = path.resolve(here, '..', '..');
  for (const candidate of [
    path.join(path.dirname(root), 'what-if-animation'),
    path.join(root, 'what-if-animation'),
  ]) {
    if (fs.existsSync(path.join(candidate, 'studio'))) return candidate;
  }
  return null;
}

/**
 * 3D crew review limits. Mirror of studio-3d/src/review-limits.mjs (the 3D MCP server is a child
 * process reading the same env); test/studio3d-review-limits.test.mjs checks both agree.
 * The Vision persistence limit stays strictly below the round limit whenever rounds >= 3, so a
 * cut the reviewer keeps rejecting is accepted with limitations before the crew gives up.
 */
export const REVIEW_LIMITS = Object.freeze({ defaultRounds: 3, maxRounds: 12, defaultPersist: 3, minPersist: 2 });

export function resolveReviewLimits(raw: { maxRounds?: unknown; persistLimit?: unknown } = {}): { maxRounds: number; persistLimit: number } {
  const intOr = (v: unknown, fallback: number): number => {
    if (v === undefined || v === null || String(v).trim() === '') return fallback;
    const n = Number(v);
    return Number.isFinite(n) ? Math.trunc(n) : fallback;
  };
  const roundsAsked = intOr(raw.maxRounds, REVIEW_LIMITS.defaultRounds);
  const rounds = Math.min(REVIEW_LIMITS.maxRounds, Math.max(1, roundsAsked || REVIEW_LIMITS.defaultRounds));
  const asked = intOr(raw.persistLimit, REVIEW_LIMITS.defaultPersist);
  if (asked <= 0 || rounds < REVIEW_LIMITS.minPersist) return { maxRounds: rounds, persistLimit: 0 };
  const ceiling = Math.max(REVIEW_LIMITS.minPersist, rounds - 1);
  return { maxRounds: rounds, persistLimit: Math.min(Math.max(REVIEW_LIMITS.minPersist, asked), ceiling) };
}

function intEnv(raw: string | undefined, fallback: number, min = 0): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.trunc(n));
}

function parseAllowedOrigins(raw: string | undefined): string[] {
  const origins = new Set<string>();
  for (const candidate of raw?.split(',') ?? []) {
    const value = candidate.trim();
    if (!value || value.endsWith('/')) continue;
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol)) continue;
      if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) continue;
      if (value.toLowerCase() !== url.origin) continue;
      origins.add(url.origin);
    } catch {
      // Ignore malformed entries; a bad allowlist must never broaden access.
    }
  }
  return [...origins];
}

export function normalizeIpAddress(raw: string | undefined | null): string {
  const trimmed = String(raw ?? '').trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.startsWith('::ffff:')) return trimmed.slice('::ffff:'.length);
  return trimmed;
}

function parseTrustedProxies(raw: string | undefined): string[] | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === 'none' || trimmed === 'false' || trimmed === '0') return [];
  const ips = new Set<string>();
  for (const entry of raw.split(',')) {
    const norm = normalizeIpAddress(entry);
    if (!norm) continue;
    ips.add(norm);
  }
  return [...ips];
}

export function isLoopbackHost(rawHost: string | undefined): boolean {
  const h = String(rawHost ?? '').trim().toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
}

export function loadConfig(): Config {
  const here = path.dirname(new URL(import.meta.url).pathname);
  const packageRoot = path.resolve(here, '..', '..');
  const dataRoot = path.resolve(process.env.WHATIF_DATA ?? path.join(packageRoot, 'data'));
  const dbPath = process.env.WHATIF_DB ?? path.join(dataRoot, 'app.db');
  fs.mkdirSync(dataRoot, { recursive: true });
  return {
    host: process.env.WHATIF_HOST?.trim() || '127.0.0.1',
    allowedOrigins: parseAllowedOrigins(process.env.WHATIF_ALLOWED_ORIGINS),
    ...(parseTrustedProxies(process.env.WHATIF_TRUSTED_PROXIES) !== undefined
      ? { trustedProxies: parseTrustedProxies(process.env.WHATIF_TRUSTED_PROXIES) }
      : {}),
    port: intEnv(process.env.WHATIF_PORT, 3000, 0),
    dataRoot,
    dbPath,
    projectsDir: path.join(dataRoot, 'projects'),
    skillDir: detectSkillDir(),
    webDir: path.join(packageRoot, 'web', 'public'),
    authToken: process.env.WHATIF_AUTH_TOKEN?.trim() || null,
    mcpToken: process.env.WHATIF_MCP_TOKEN?.trim() || null,
    mcpReviewerToken: process.env.WHATIF_MCP_REVIEWER_TOKEN?.trim() || null,
    reviewStateDir: process.env.WHATIF_REVIEW_STATE_DIR?.trim() ? path.resolve(process.env.WHATIF_REVIEW_STATE_DIR.trim()) : null,
    reviewVerdictSecret: process.env.WHATIF_REVIEW_VERDICT_SECRET?.trim() || null,
    allowUnauthenticatedLocal: process.env.WHATIF_ALLOW_UNAUTH_LOCAL === '1',
    allowSharedMcpReview: process.env.WHATIF_ALLOW_SHARED_MCP_REVIEW === '1',
    maxSteps: intEnv(process.env.WHATIF_MAX_STEPS, 1_000, 1),
    contextChars: intEnv(process.env.WHATIF_CONTEXT_CHARS, 180_000, 2_000),
    approvalTimeoutMs: intEnv(process.env.WHATIF_APPROVAL_TIMEOUT_MS, 30 * 60_000, 100),
    maxTokens: intEnv(process.env.WHATIF_MAX_TOKENS, 24_000, 256),
    approvalsMode: ((): 'off' | 'pipeline' | 'all' => {
      const raw = (process.env.WHATIF_APPROVALS ?? 'off').toLowerCase();
      return raw === 'all' ? 'all' : raw === 'pipeline' || raw === 'on' ? 'pipeline' : 'off';
    })(),
    nouveauUrl: (process.env.WHATIF_NOUVEAU_URL?.trim() || 'http://127.0.0.1:8005').replace(/\/$/, ''),
    renderMode: process.env.WHATIF_RENDER === 'local' ? 'local' : 'modal',
    reviewMaxRounds: intEnv(process.env.WHATIF_REVIEW_MAX_ROUNDS, 3, 0),
  };
}
