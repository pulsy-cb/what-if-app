import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { isLoopbackHost, loadConfig, normalizeIpAddress, type Config } from './config.js';
import { Db } from './db.js';
import { Bus } from './bus.js';
import { Approvals } from './approvals.js';
import {
  INVITE_STORE_FILENAME,
  OwnerInviteStore,
  isValidInviteTokenFormat,
  normalizeExactOrigin,
} from './invites.js';
import { defaultRegistry, type ToolContext, type ToolRegistry } from '../tools/index.js';
import {
  clearProvidersCatalogCache,
  discoverProviderModels,
  getEnvProviderSummary,
  getProviderPresets,
  getProvidersCatalogSummary,
  hasAgyCli,
  hasCodexAuth,
  providerConfig,
  resolveProvider,
  resolveReviewProvider,
  reviewProviderConfig,
} from './providers/index.js';
import { runTurn } from './agent.js';
import { createFilmProject } from './projects.js';
import { filmProgress, FILM_STAGES } from './context.js';
import { FILM_STAGES_READY, studioDir } from '../tools/film.js';
import { callMcpTool, listMcpTools } from '../mcp/service.js';
import { mimeOf, safeJoin, walk } from '../tools/paths.js';

function safeTokenEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const PROXY_FORWARD_HEADERS = [
  'cf-connecting-ip',
  'cf-ray',
  'cf-visitor',
  'cdn-loop',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-forwarded-server',
  'x-original-host',
  'x-original-url',
  'forwarded',
  'via',
  'x-real-ip',
  'true-client-ip',
] as const;

function hasProxyForwardHeaders(req: http.IncomingMessage): boolean {
  return PROXY_FORWARD_HEADERS.some((h) => {
    const val = req.headers[h];
    return typeof val === 'string' ? val.trim().length > 0 : Array.isArray(val) && val.some((v) => v.trim().length > 0);
  });
}

function isLoopbackRemoteAddress(req: http.IncomingMessage): boolean {
  const addr = normalizeIpAddress(req.socket?.remoteAddress);
  if (!addr) return true;
  return addr === '127.0.0.1' || addr === '::1';
}

function hasNonLoopbackOrigin(req: http.IncomingMessage): boolean {
  const originHeader = Array.isArray(req.headers.origin) ? req.headers.origin[0] : req.headers.origin;
  if (!originHeader) return false;
  try {
    const h = new URL(originHeader).hostname.toLowerCase();
    return !isLoopbackHost(h);
  } catch {
    return true;
  }
}

function hasNonLoopbackReferer(req: http.IncomingMessage): boolean {
  const refHeader = Array.isArray(req.headers.referer) ? req.headers.referer[0] : req.headers.referer;
  if (!refHeader) return false;
  try {
    const h = new URL(refHeader).hostname.toLowerCase();
    return !isLoopbackHost(h);
  } catch {
    return true;
  }
}

function hasCrossSiteFetch(req: http.IncomingMessage): boolean {
  const sfs = Array.isArray(req.headers['sec-fetch-site']) ? req.headers['sec-fetch-site'][0] : req.headers['sec-fetch-site'];
  return typeof sfs === 'string' && sfs.trim().toLowerCase() === 'cross-site';
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

const SESSION_COOKIE_NAME = 'whatif_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_SESSIONS = 256;

const INVITE_CSRF_COOKIE_NAME = 'whatif_invite_csrf';
const INVITE_CSRF_TTL_MS = 15 * 60 * 1000;
const MAX_INVITE_CSRF = 512;

const INVITE_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

function readCookie(req: http.IncomingMessage, cookieName: string): string {
  const raw = Array.isArray(req.headers.cookie) ? req.headers.cookie.join('; ') : String(req.headers.cookie ?? '');
  if (!raw) return '';
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    if (name === cookieName) {
      return part.slice(eq + 1).trim();
    }
  }
  return '';
}

function readSessionCookie(req: http.IncomingMessage): string {
  return readCookie(req, SESSION_COOKIE_NAME);
}

function formatCookie(
  name: string,
  value: string,
  opts: { isHttps: boolean; maxAgeSec: number; path: string; sameSite?: 'Strict' | 'Lax' },
): string {
  const parts = [
    `${name}=${value}`,
    'HttpOnly',
    `Path=${opts.path}`,
    `SameSite=${opts.sameSite ?? 'Strict'}`,
    `Max-Age=${opts.maxAgeSec}`,
  ];
  if (opts.isHttps) parts.push('Secure');
  return parts.join('; ');
}

function parseForwardedProtoHeaders(req: http.IncomingMessage): 'http' | 'https' | 'mismatch' | null {
  const found = new Set<'http' | 'https'>();
  const xfpRaw = Array.isArray(req.headers['x-forwarded-proto'])
    ? req.headers['x-forwarded-proto'].join(',')
    : req.headers['x-forwarded-proto'];
  if (typeof xfpRaw === 'string' && xfpRaw.trim()) {
    const vals = xfpRaw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const rightmost = vals[vals.length - 1];
    if (rightmost === 'http' || rightmost === 'https') {
      found.add(rightmost);
    } else if (vals.length > 0) {
      return 'mismatch';
    }
  }
  const cfVisitorRaw = Array.isArray(req.headers['cf-visitor']) ? req.headers['cf-visitor'][0] : req.headers['cf-visitor'];
  if (typeof cfVisitorRaw === 'string' && cfVisitorRaw.trim()) {
    try {
      const parsed = JSON.parse(cfVisitorRaw);
      const scheme = typeof parsed?.scheme === 'string' ? parsed.scheme.trim().toLowerCase() : '';
      if (scheme === 'http' || scheme === 'https') found.add(scheme);
    } catch {
      /* ignore malformed cf-visitor */
    }
  }
  const fwdRaw = Array.isArray(req.headers.forwarded) ? req.headers.forwarded.join(',') : req.headers.forwarded;
  if (typeof fwdRaw === 'string' && fwdRaw.trim()) {
    const entries = fwdRaw.split(',').map((s) => s.trim()).filter(Boolean);
    const lastEntry = entries[entries.length - 1] ?? '';
    const m = /(?:^|;\s*)proto="?([a-zA-Z]+)"?/i.exec(lastEntry);
    const proto = m?.[1]?.toLowerCase();
    if (proto === 'http' || proto === 'https') found.add(proto);
  }
  if (found.size > 1) return 'mismatch';
  return found.size === 1 ? [...found][0]! : null;
}

function renderInvitePageHtml(csrfToken: string): string {
  return `<!doctype html>
<html lang="fr" data-theme="dark">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="referrer" content="no-referrer" />
    <meta name="robots" content="noindex, nofollow, noarchive" />
    <meta name="whatif-csrf" content="${csrfToken}" />
    <title>What If Studio — Activation d'invitation</title>
    <link rel="stylesheet" href="/style.css" />
  </head>
  <body class="invite-page">
    <main class="invite-card" role="main">
      <div class="invite-brand">
        <span class="ws-logo">W</span>
        <div>
          <h1>What If <em>Studio</em></h1>
          <p class="muted small">Invitation propriétaire à usage unique</p>
        </div>
      </div>
      <p id="invite-lead" class="invite-lead">
        Clique sur le bouton ci-dessous pour activer ta session propriétaire sécurisée. Ce lien ne peut être utilisé qu'une seule fois.
      </p>
      <form id="invite-form" class="invite-form" autocomplete="off">
        <div id="invite-manual-wrap" hidden>
          <label>Jeton d'invitation
            <input id="invite-token-input" type="password" placeholder="Coller le jeton d'invitation" autocomplete="off" spellcheck="false" />
          </label>
        </div>
        <p id="invite-status" class="info-callout small" hidden role="status" aria-live="polite"></p>
        <div class="invite-actions">
          <button id="invite-activate-btn" type="submit" class="primary">Activer l'accès propriétaire</button>
          <a href="/" class="ghost invite-back-link">Retour au Studio</a>
        </div>
      </form>
    </main>
    <script type="module" src="/invite.js"></script>
  </body>
</html>
`;
}

function ensureLocalSecretFile(dataRoot: string, filename: string): string {
  const tokenPath = path.join(dataRoot, filename);
  try {
    if (fs.existsSync(tokenPath)) {
      const existing = fs.readFileSync(tokenPath, 'utf8').trim();
      if (existing.length >= 32) {
        try {
          fs.chmodSync(tokenPath, 0o600);
        } catch {
          /* ignore */
        }
        return existing;
      }
    }
  } catch {
    /* regenerate below */
  }
  const fresh = crypto.randomBytes(32).toString('hex');
  try {
    fs.mkdirSync(dataRoot, { recursive: true });
    fs.writeFileSync(tokenPath, `${fresh}\n`, { encoding: 'utf8', mode: 0o600 });
    fs.chmodSync(tokenPath, 0o600);
  } catch {
    /* keep in-memory token if filesystem is read-only */
  }
  return fresh;
}

const MAX_BODY = 12 * 1024 * 1024;

function json(res: http.ServerResponse, code: number, body: unknown, extraHeaders: Record<string, string | string[]> = {}): void {
  const data = Buffer.from(JSON.stringify(body));
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': data.length,
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  });
  res.end(data);
}

async function readJson(req: http.IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > MAX_BODY) throw new Error('body too large');
    chunks.push(buf);
  }
  if (!size) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function slugify(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'project';
}

export type App = {
  server: http.Server;
  db: Db;
  invites: OwnerInviteStore;
  bus: Bus;
  config: Config;
  registry: ToolRegistry;
  approvals: Approvals;
  close: () => Promise<void>;
};

/** what the project list shows of a film: the stages and where it stands, its title, length and shot count */
function filmCard(root: string) {
  const readJsonOpt = (f: string): any => {
    try {
      return JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
    } catch {
      return null;
    }
  };
  const src = readJsonOpt('source.json');
  const shots = readJsonOpt('shots.json');
  const md = fs.existsSync(path.join(root, 'PROJECT.md')) ? fs.readFileSync(path.join(root, 'PROJECT.md'), 'utf8') : '';
  return {
    ...filmProgress(root),
    stages: FILM_STAGES,
    ready: FILM_STAGES_READY,
    video: /video :8005: (\S+)/.exec(md)?.[1] ?? src?.video?.id ?? null,
    aspect: /format: (\S+)/.exec(md)?.[1] ?? null,
    title: src?.proposal?.title ?? null,
    seconds: shots?.total ?? src?.voice?.duration ?? null,
    shots: Array.isArray(shots?.shots) ? shots.shots.length : null,
  };
}

export function createApp(config: Config = loadConfig()): App {
  const allowedOrigins = new Set(
    (config.allowedOrigins ?? [])
      .map((o) => normalizeExactOrigin(o))
      .filter((o): o is string => Boolean(o)),
  );
  const allowedOriginHosts = new Set<string>();
  const httpsAllowedOriginHosts = new Set<string>();
  for (const origin of allowedOrigins) {
    try {
      const u = new URL(origin);
      allowedOriginHosts.add(u.host.toLowerCase());
      if (u.protocol === 'https:') httpsAllowedOriginHosts.add(u.host.toLowerCase());
    } catch {
      /* ignore */
    }
  }
  const explicitTrustedProxies = Array.isArray(config.trustedProxies)
    ? new Set(config.trustedProxies.map((ip) => normalizeIpAddress(ip)).filter(Boolean))
    : null;

  const db = new Db(config.dbPath);
  const invites = new OwnerInviteStore(config.dataRoot);
  // Expire any stale pending approvals left over from a previous crashed/restarted server process
  try {
    db.raw.prepare("UPDATE approvals SET status = 'timeout', decided_at = datetime('now') WHERE status = 'pending'").run();
  } catch {
    /* ignore */
  }
  const bootId = crypto.randomUUID().slice(0, 12);
  const bus = new Bus();
  const registry = defaultRegistry();
  const approvals = new Approvals(db, bus);
  const running = new Map<
    string,
    { controller: AbortController; startedAt: number; projectId: string; promise: Promise<void> }
  >();

  // Strict reverse-proxy trust boundary:
  // - If config.trustedProxies is explicitly provided (including [] for 'none'), trust ONLY those exact remote IPs.
  // - Otherwise, trust loopback reverse proxies (e.g. local cloudflared/nginx) ONLY when allowedOrigins is non-empty.
  const isTrustedProxy = (req: http.IncomingMessage): boolean => {
    const remote = normalizeIpAddress(req.socket?.remoteAddress);
    if (explicitTrustedProxies !== null) {
      return Boolean(remote && explicitTrustedProxies.has(remote));
    }
    return isLoopbackRemoteAddress(req) && allowedOrigins.size > 0;
  };

  const trustedForwardedProto = (req: http.IncomingMessage): 'http' | 'https' | 'mismatch' | null => {
    if (!isTrustedProxy(req)) return null;
    return parseForwardedProtoHeaders(req);
  };

  const isHttpsRequest = (req: http.IncomingMessage, validatedOrigin?: string | null, rawHost?: string): boolean => {
    if ((req.socket as { encrypted?: boolean } | undefined)?.encrypted) return true;
    if (!isTrustedProxy(req)) return false;
    const fwdProto = trustedForwardedProto(req);
    if (fwdProto === 'https') return true;
    if (fwdProto === 'http' || fwdProto === 'mismatch') return false;
    if (validatedOrigin && validatedOrigin.startsWith('https://')) return true;
    if (rawHost && httpsAllowedOriginHosts.has(rawHost.trim().toLowerCase())) return true;
    return false;
  };

  const isAllowedHost = (rawHost: string | undefined, req?: http.IncomingMessage): boolean => {
    if (!rawHost) return !(req && hasProxyForwardHeaders(req));
    const normHost = rawHost.trim().toLowerCase();
    if (!normHost || /[\s/@\\]/.test(normHost)) return false;
    if (allowedOriginHosts.has(normHost)) return true;
    let hostname = normHost;
    if (hostname.startsWith('[')) {
      const end = hostname.indexOf(']');
      if (end > 0) hostname = hostname.slice(0, end + 1);
    } else {
      hostname = hostname.split(':')[0] ?? hostname;
    }
    const cfgHost = config.host.trim().toLowerCase();
    if (allowedOrigins.size === 0 && (cfgHost === '0.0.0.0' || cfgHost === '::')) return true;
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === cfgHost;
  };

  const computeDirectOrigin = (req: http.IncomingMessage, rawHost: string | undefined): string | null => {
    if (!rawHost) return null;
    const directScheme = (req.socket as { encrypted?: boolean } | undefined)?.encrypted ? 'https' : 'http';
    return normalizeExactOrigin(`${directScheme}://${rawHost.trim()}`);
  };

  const validateExactOrigin = (
    originHeader: string | undefined,
    reqHost: string | undefined,
    req: http.IncomingMessage,
  ): { ok: true; origin: string } | { ok: false; reason: string } => {
    const exact = normalizeExactOrigin(originHeader);
    if (!exact) return { ok: false, reason: 'invalid or missing origin' };
    const hasProxyHdrs = hasProxyForwardHeaders(req);
    const directLoopback = !hasProxyHdrs && isLoopbackRemoteAddress(req);
    if (!directLoopback) {
      if (hasProxyHdrs && !isTrustedProxy(req)) {
        return { ok: false, reason: 'untrusted proxy' };
      }
      if (!allowedOrigins.has(exact)) {
        return { ok: false, reason: 'origin not in allowlist' };
      }
      const parsedOrigin = new URL(exact);
      // If the proxy preserved a non-loopback Host header, it must match the exact Origin host[:port]
      if (reqHost) {
        const normHost = reqHost.trim().toLowerCase();
        const hostOnly = normHost.startsWith('[')
          ? normHost.slice(0, normHost.indexOf(']') + 1)
          : normHost.split(':')[0] ?? normHost;
        if (!isLoopbackHost(hostOnly) && normHost !== parsedOrigin.host.toLowerCase()) {
          return { ok: false, reason: 'origin host mismatch' };
        }
      }
      const fwdProto = trustedForwardedProto(req);
      if (fwdProto === 'mismatch') {
        return { ok: false, reason: 'ambiguous proxy protocol' };
      }
      if (fwdProto && `${fwdProto}:` !== parsedOrigin.protocol) {
        return { ok: false, reason: 'proxy protocol mismatch' };
      }
      return { ok: true, origin: exact };
    }
    const directOrigin = computeDirectOrigin(req, reqHost);
    if ((directOrigin && exact === directOrigin) || allowedOrigins.has(exact)) {
      return { ok: true, origin: exact };
    }
    return { ok: false, reason: 'origin mismatch' };
  };

  const isAllowedOrigin = (originHeader: string | undefined, reqHost: string | undefined, req: http.IncomingMessage): boolean => {
    if (!originHeader) return true; // Non-browser / Node fetch / same-origin GETs
    return validateExactOrigin(originHeader, reqHost, req).ok;
  };

  const toolContext = (projectId: string, threadId: string, signal?: AbortSignal): ToolContext => {
    const project = db.getProject(projectId);
    if (!project) throw new Error(`unknown project ${projectId}`);
    return {
      projectId,
      projectRoot: project.root,
      dataRoot: config.dataRoot,
      skillDir: config.skillDir,
      log: (line) => bus.emit(threadId, 'log', { line }),
      signal,
      reviewProvider: () => resolveReviewProvider(db, db.getProject(projectId)),
    };
  };

  // Fail-closed defaults:
  // - HTTP /api/* requires WHATIF_AUTH_TOKEN or auto-generated <dataRoot>/.auth-token (0600) unless
  //   allowUnauthenticatedLocal is explicitly opted in on clean loopback with no proxy headers.
  // - MCP requires distinct coding (.mcp-token) and reviewer (.mcp-reviewer-token) tokens by default.
  const effectiveAuthToken =
    config.authToken || (!config.allowUnauthenticatedLocal ? ensureLocalSecretFile(config.dataRoot, '.auth-token') : null);
  const effectiveMcpToken = config.mcpToken || ensureLocalSecretFile(config.dataRoot, '.mcp-token');
  const effectiveMcpReviewerToken =
    config.mcpReviewerToken ||
    (!config.allowSharedMcpReview ? ensureLocalSecretFile(config.dataRoot, '.mcp-reviewer-token') : null);
  const requiresAuthByConfig = !isLoopbackHost(config.host) || (config.allowedOrigins?.length ?? 0) > 0;

  const sessions = new Map<string, { createdAt: number; expiresAt: number; source: 'token' | 'invite'; inviteId?: string }>();
  const inviteCsrfTokens = new Map<string, { tokenHash: string; host: string; isHttps: boolean; expiresAt: number }>();

  const pruneSessions = (now = Date.now()) => {
    for (const [sidHash, s] of sessions) {
      if (s.expiresAt <= now) sessions.delete(sidHash);
    }
    while (sessions.size >= MAX_SESSIONS) {
      const oldest = sessions.keys().next().value;
      if (!oldest) break;
      sessions.delete(oldest);
    }
  };

  const pruneInviteCsrf = (now = Date.now()) => {
    for (const [keyHash, entry] of inviteCsrfTokens) {
      if (entry.expiresAt <= now) inviteCsrfTokens.delete(keyHash);
    }
    while (inviteCsrfTokens.size >= MAX_INVITE_CSRF) {
      const oldest = inviteCsrfTokens.keys().next().value;
      if (!oldest) break;
      inviteCsrfTokens.delete(oldest);
    }
  };

  const getValidSession = (
    req: http.IncomingMessage,
  ): { createdAt: number; expiresAt: number; source: 'token' | 'invite'; inviteId?: string } | null => {
    const sid = readSessionCookie(req);
    if (!sid || sid.length < 32) return null;
    const sidHash = sha256Hex(sid);
    const entry = sessions.get(sidHash);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      sessions.delete(sidHash);
      return null;
    }
    return entry;
  };

  const hasSameOriginSignal = (req: http.IncomingMessage, originHeader: string | undefined, hostHeader: string | undefined): boolean => {
    const sfsRaw = Array.isArray(req.headers['sec-fetch-site']) ? req.headers['sec-fetch-site'][0] : req.headers['sec-fetch-site'];
    const sfs = typeof sfsRaw === 'string' ? sfsRaw.trim().toLowerCase() : '';
    if (sfs && sfs !== 'same-origin') return false;
    if (originHeader) return validateExactOrigin(originHeader, hostHeader, req).ok;
    if (sfs === 'same-origin') {
      if (hasProxyForwardHeaders(req) && !isTrustedProxy(req)) return false;
      return true;
    }
    return false;
  };

  const checkAuth = (
    url: URL,
    req: http.IncomingMessage,
    method: string,
    originHeader: string | undefined,
    hostHeader: string | undefined,
  ): { ok: boolean; status: 200 | 401 | 403; error?: string } => {
    const hasProxyHdrs = hasProxyForwardHeaders(req);
    const proxied =
      hasProxyHdrs ||
      !isLoopbackRemoteAddress(req) ||
      hasNonLoopbackOrigin(req) ||
      hasNonLoopbackReferer(req) ||
      hasCrossSiteFetch(req);

    // Check valid server-side session cookie first for invite-authenticated sessions
    // (still enforcing strict proxy trust boundary and CSRF/Origin checks on mutations).
    const session = getValidSession(req);
    if (session) {
      if (hasProxyHdrs && !isTrustedProxy(req)) {
        return { ok: false, status: 401, error: 'unauthorized' };
      }
      if (proxied && session.source === 'token' && !config.authToken) {
        return { ok: false, status: 401, error: 'unauthorized' };
      }
      const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
      if (isMutation && !hasSameOriginSignal(req, originHeader, hostHeader)) {
        return { ok: false, status: 403, error: 'csrf check failed' };
      }
      return { ok: true, status: 200 };
    }

    if (!effectiveAuthToken) {
      if (requiresAuthByConfig || proxied) return { ok: false, status: 401, error: 'unauthorized' };
      return { ok: true, status: 200 };
    }
    // Proxied/tunnelled requests require an explicit configured WHATIF_AUTH_TOKEN (never local file fallback).
    if (proxied && !config.authToken) return { ok: false, status: 401, error: 'unauthorized' };
    const header = String(req.headers['x-whatif-token'] ?? '');
    const bearer = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    const qToken = url.searchParams.get('token') ?? '';
    const tokenAuthed =
      (header.length > 0 && safeTokenEqual(header, effectiveAuthToken)) ||
      (bearer.length > 0 && safeTokenEqual(bearer, effectiveAuthToken)) ||
      (qToken.length > 0 && safeTokenEqual(qToken, effectiveAuthToken));
    if (tokenAuthed) return { ok: true, status: 200 };

    return { ok: false, status: 401, error: 'unauthorized' };
  };

  const authorised = (url: URL, req: http.IncomingMessage): boolean => {
    const originHeader = Array.isArray(req.headers.origin) ? req.headers.origin[0] : req.headers.origin;
    const hostHeader = Array.isArray(req.headers.host) ? req.headers.host[0] : req.headers.host;
    return checkAuth(url, req, req.method ?? 'GET', originHeader, hostHeader).ok;
  };

  const authenticateMcp = (
    req: http.IncomingMessage,
  ): { ok: boolean; role: 'reviewer' | 'coding-mcp' | 'shared-mcp' | null } => {
    // Proxied/tunnelled requests to MCP endpoints require an explicit configured token (never local file fallback).
    const proxied =
      hasProxyForwardHeaders(req) ||
      !isLoopbackRemoteAddress(req) ||
      hasNonLoopbackOrigin(req) ||
      hasNonLoopbackReferer(req) ||
      hasCrossSiteFetch(req);
    const mcpHeader = String(req.headers['x-whatif-mcp-token'] ?? '');
    const revHeader = String(req.headers['x-whatif-reviewer-token'] ?? '');
    const tokHeader = String(req.headers['x-whatif-token'] ?? '');
    const bearer = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    const revCandidates = [revHeader, bearer].filter((s) => s.length > 0);
    const codingCandidates = [mcpHeader, tokHeader, bearer].filter((s) => s.length > 0);

    // Check reviewer token first — refuse if misconfigured equal to coding token
    if (
      effectiveMcpReviewerToken &&
      !safeTokenEqual(effectiveMcpReviewerToken, effectiveMcpToken) &&
      (!proxied || Boolean(config.mcpReviewerToken)) &&
      revCandidates.some((c) => safeTokenEqual(c, effectiveMcpReviewerToken))
    ) {
      return { ok: true, role: 'reviewer' };
    }
    if (proxied && !config.mcpToken && !config.authToken) return { ok: false, role: null };
    const acceptedCodingTokens = [effectiveMcpToken, ...(config.authToken ? [config.authToken] : [])];
    if (codingCandidates.some((c) => acceptedCodingTokens.some((t) => safeTokenEqual(c, t)))) {
      return { ok: true, role: config.allowSharedMcpReview ? 'shared-mcp' : 'coding-mcp' };
    }
    return { ok: false, role: null };
  };

  const server = http.createServer(async (req, res) => {
    try {
      const hostHeader = Array.isArray(req.headers.host) ? req.headers.host[0] : req.headers.host;
      let url: URL;
      let pathname: string;
      try {
        url = new URL(req.url ?? '/', `http://${hostHeader || 'localhost'}`);
        pathname = decodeURIComponent(url.pathname);
      } catch {
        return json(res, 400, { error: 'bad request url' });
      }
      const method = req.method ?? 'GET';

      if (pathname.startsWith('/api/')) {
        if (!isAllowedHost(hostHeader, req)) return json(res, 403, { error: 'forbidden host' });
        const originHeader = Array.isArray(req.headers.origin) ? req.headers.origin[0] : req.headers.origin;
        if (!isAllowedOrigin(originHeader, hostHeader, req)) return json(res, 403, { error: 'cross-origin request blocked' });
        if (pathname === '/api/health' && method === 'GET') {
          if (authorised(url, req)) {
            return json(res, 200, { ok: true, skillDir: config.skillDir, node: process.version });
          }
          // Public liveness probe: expose zero filesystem paths or runtime versions when unauthenticated
          return json(res, 200, { ok: true });
        }
        if (pathname === '/api/auth/status' && method === 'GET') {
          const authRes = checkAuth(url, req, method, originHeader, hostHeader);
          return json(
            res,
            200,
            { authenticated: authRes.ok, authRequired: Boolean(effectiveAuthToken) || requiresAuthByConfig },
            { 'cache-control': 'no-store' },
          );
        }
        if (pathname === '/api/auth/invite/activate') {
          const noStore = { 'cache-control': 'no-store, no-cache, must-revalidate, private', pragma: 'no-cache' };
          // Explicit POST only: GET/HEAD/etc. NEVER consume an invitation
          if (method !== 'POST') {
            return json(res, 405, { error: 'method not allowed' }, { ...noStore, allow: 'POST' });
          }
          if (hasProxyForwardHeaders(req) && !isTrustedProxy(req)) {
            return json(res, 403, { error: 'untrusted proxy' }, noStore);
          }
          const originCheck = validateExactOrigin(originHeader, hostHeader, req);
          if (!originCheck.ok) {
            return json(res, 403, { error: originCheck.reason }, noStore);
          }
          const sfsRaw = Array.isArray(req.headers['sec-fetch-site'])
            ? req.headers['sec-fetch-site'][0]
            : req.headers['sec-fetch-site'];
          const sfs = typeof sfsRaw === 'string' ? sfsRaw.trim().toLowerCase() : '';
          if (sfs && sfs !== 'same-origin') {
            return json(res, 403, { error: 'cross-site activation blocked' }, noStore);
          }
          const contentType = String(req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
          if (contentType !== 'application/json') {
            return json(res, 415, { error: 'content-type must be application/json' }, noStore);
          }
          // Validate CSRF pair (HttpOnly cookie + X-Whatif-CSRF header) BEFORE reading or consuming invite token
          const csrfCookieId = readCookie(req, INVITE_CSRF_COOKIE_NAME);
          const csrfHeaderRaw = Array.isArray(req.headers['x-whatif-csrf'])
            ? req.headers['x-whatif-csrf'][0]
            : req.headers['x-whatif-csrf'];
          const csrfHeader = typeof csrfHeaderRaw === 'string' ? csrfHeaderRaw.trim() : '';
          if (!csrfCookieId || csrfCookieId.length < 32 || !csrfHeader || csrfHeader.length < 32) {
            return json(res, 403, { error: 'csrf check failed' }, noStore);
          }
          const csrfKeyHash = sha256Hex(csrfCookieId);
          const csrfEntry = inviteCsrfTokens.get(csrfKeyHash);
          const normHost = (hostHeader ?? '').trim().toLowerCase();
          if (
            !csrfEntry ||
            csrfEntry.expiresAt <= Date.now() ||
            csrfEntry.host !== normHost ||
            !safeTokenEqual(sha256Hex(csrfHeader), csrfEntry.tokenHash)
          ) {
            if (csrfEntry && csrfEntry.expiresAt <= Date.now()) inviteCsrfTokens.delete(csrfKeyHash);
            return json(res, 403, { error: 'csrf check failed' }, noStore);
          }
          let body: any;
          try {
            body = await readJson(req);
          } catch {
            return json(res, 400, { error: 'invalid json' }, noStore);
          }
          const submittedToken = typeof body?.token === 'string' ? body.token.trim() : '';
          if (!isValidInviteTokenFormat(submittedToken)) {
            return json(res, 401, { error: 'invalid or expired invitation' }, noStore);
          }
          // Atomic one-time consumption (safe under concurrent replay races)
          const consumed = invites.consume(submittedToken);
          if (!consumed.ok) {
            return json(res, 401, { error: 'invalid or expired invitation' }, noStore);
          }
          inviteCsrfTokens.delete(csrfKeyHash);
          const prevSid = readSessionCookie(req);
          if (prevSid) sessions.delete(sha256Hex(prevSid));
          pruneSessions();
          const sid = crypto.randomBytes(32).toString('hex');
          const now = Date.now();
          sessions.set(sha256Hex(sid), {
            createdAt: now,
            expiresAt: now + SESSION_TTL_MS,
            source: 'invite',
            inviteId: consumed.id,
          });
          const httpsFlag = isHttpsRequest(req, originCheck.origin, hostHeader);
          return json(
            res,
            200,
            { ok: true, authenticated: true },
            {
              ...noStore,
              'set-cookie': [
                formatCookie(SESSION_COOKIE_NAME, sid, {
                  isHttps: httpsFlag,
                  maxAgeSec: Math.floor(SESSION_TTL_MS / 1000),
                  path: '/',
                }),
                formatCookie(INVITE_CSRF_COOKIE_NAME, '', {
                  isHttps: httpsFlag,
                  maxAgeSec: 0,
                  path: '/api/auth/invite',
                }),
              ],
            },
          );
        }
        if (pathname === '/api/auth/login' && method === 'POST') {
          if (hasCrossSiteFetch(req)) return json(res, 403, { error: 'cross-site login blocked' }, { 'cache-control': 'no-store' });
          const proxied =
            hasProxyForwardHeaders(req) ||
            !isLoopbackRemoteAddress(req) ||
            hasNonLoopbackOrigin(req) ||
            hasNonLoopbackReferer(req);
          if (proxied && !config.authToken) return json(res, 401, { error: 'unauthorized' }, { 'cache-control': 'no-store' });
          if (!effectiveAuthToken) {
            if (requiresAuthByConfig || proxied) return json(res, 401, { error: 'unauthorized' }, { 'cache-control': 'no-store' });
            return json(res, 200, { ok: true, authenticated: true }, { 'cache-control': 'no-store' });
          }
          let body: any;
          try {
            body = await readJson(req);
          } catch {
            return json(res, 400, { error: 'invalid json' }, { 'cache-control': 'no-store' });
          }
          const submitted = typeof body?.token === 'string' ? body.token.trim() : '';
          if (!submitted || !safeTokenEqual(submitted, effectiveAuthToken)) {
            return json(res, 401, { error: 'invalid token' }, { 'cache-control': 'no-store' });
          }
          const prevSid = readSessionCookie(req);
          if (prevSid) sessions.delete(sha256Hex(prevSid));
          pruneSessions();
          const sid = crypto.randomBytes(32).toString('hex');
          const now = Date.now();
          sessions.set(sha256Hex(sid), { createdAt: now, expiresAt: now + SESSION_TTL_MS, source: 'token' });
          const httpsFlag = isHttpsRequest(req, originHeader ? normalizeExactOrigin(originHeader) : null, hostHeader);
          return json(
            res,
            200,
            { ok: true, authenticated: true },
            {
              'set-cookie': formatCookie(SESSION_COOKIE_NAME, sid, {
                isHttps: httpsFlag,
                maxAgeSec: Math.floor(SESSION_TTL_MS / 1000),
                path: '/',
              }),
              'cache-control': 'no-store',
            },
          );
        }
        if (pathname === '/api/auth/logout' && method === 'POST') {
          if (hasCrossSiteFetch(req)) return json(res, 403, { error: 'cross-site logout blocked' }, { 'cache-control': 'no-store' });
          const sid = readSessionCookie(req);
          if (sid && !hasSameOriginSignal(req, originHeader, hostHeader)) {
            return json(res, 403, { error: 'csrf check failed' }, { 'cache-control': 'no-store' });
          }
          if (sid) sessions.delete(sha256Hex(sid));
          const httpsFlag = isHttpsRequest(req, originHeader ? normalizeExactOrigin(originHeader) : null, hostHeader);
          return json(
            res,
            200,
            { ok: true, authenticated: false },
            {
              'set-cookie': formatCookie(SESSION_COOKIE_NAME, '', {
                isHttps: httpsFlag,
                maxAgeSec: 0,
                path: '/',
              }),
              'cache-control': 'no-store',
            },
          );
        }
        if (pathname === '/api/mcp-tool' || pathname === '/api/mcp-tools') {
          const authMcp = authenticateMcp(req);
          if (!authMcp.ok) return json(res, 401, { error: 'unauthorized mcp request' });
          return await api(method, pathname, url, req, res, authMcp.role ?? 'coding-mcp');
        }
        const authRes = checkAuth(url, req, method, originHeader, hostHeader);
        if (!authRes.ok) return json(res, authRes.status, { error: authRes.error ?? 'unauthorized' });
        return await api(method, pathname, url, req, res);
      }

      // Owner one-time invitation activation page (GET/HEAD NEVER consume any invitation token)
      if (pathname === '/invite' || pathname === '/invite/') {
        const noStoreHeaders: Record<string, string | string[]> = {
          'cache-control': 'no-store, no-cache, must-revalidate, private',
          pragma: 'no-cache',
          'referrer-policy': 'no-referrer',
          'x-robots-tag': 'noindex, nofollow, noarchive',
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'DENY',
          'content-security-policy': INVITE_CSP,
        };
        if (!isAllowedHost(hostHeader, req)) return json(res, 403, { error: 'forbidden host' }, noStoreHeaders);
        if (hasProxyForwardHeaders(req) && !isTrustedProxy(req)) {
          return json(res, 403, { error: 'untrusted proxy' }, noStoreHeaders);
        }
        const fwdProto = trustedForwardedProto(req);
        const normHost = (hostHeader ?? '').trim().toLowerCase();
        if (
          fwdProto === 'mismatch' ||
          (fwdProto === 'http' && httpsAllowedOriginHosts.has(normHost) && !allowedOrigins.has(`http://${normHost}`))
        ) {
          return json(res, 403, { error: 'https required' }, noStoreHeaders);
        }
        if (method !== 'GET' && method !== 'HEAD') {
          return json(res, 405, { error: 'method not allowed' }, { ...noStoreHeaders, allow: 'GET, HEAD' });
        }
        if (method === 'HEAD') {
          res.writeHead(200, { ...noStoreHeaders, 'content-type': 'text/html; charset=utf-8', 'content-length': 0 });
          res.end();
          return;
        }
        pruneInviteCsrf();
        const csrfCookieId = crypto.randomBytes(32).toString('hex');
        const csrfToken = crypto.randomBytes(32).toString('base64url');
        const httpsFlag = isHttpsRequest(req, null, hostHeader);
        const now = Date.now();
        inviteCsrfTokens.set(sha256Hex(csrfCookieId), {
          tokenHash: sha256Hex(csrfToken),
          host: (hostHeader ?? '').trim().toLowerCase(),
          isHttps: httpsFlag,
          expiresAt: now + INVITE_CSRF_TTL_MS,
        });
        const html = Buffer.from(renderInvitePageHtml(csrfToken), 'utf8');
        res.writeHead(200, {
          ...noStoreHeaders,
          'content-type': 'text/html; charset=utf-8',
          'content-length': html.length,
          'set-cookie': formatCookie(INVITE_CSRF_COOKIE_NAME, csrfCookieId, {
            isHttps: httpsFlag,
            maxAgeSec: Math.floor(INVITE_CSRF_TTL_MS / 1000),
            path: '/api/auth/invite',
          }),
        });
        res.end(html);
        return;
      }
      if (pathname.startsWith('/invite/')) {
        return json(
          res,
          404,
          { error: 'not found' },
          {
            'cache-control': 'no-store, no-cache, must-revalidate, private',
            'x-robots-tag': 'noindex, nofollow, noarchive',
          },
        );
      }

      return serveStatic(pathname, method, res);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (!res.headersSent) json(res, 500, { error: message });
      else res.end();
    }
  });

  // ---------------------------------------------------------------- static
  function serveStatic(pathname: string, method: string, res: http.ServerResponse): void {
    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const webRoot = path.resolve(config.webDir);
    let abs = path.resolve(webRoot, rel);
    if (abs !== webRoot && !abs.startsWith(webRoot + path.sep)) return json(res, 403, { error: 'forbidden' });
    if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
      // Return 404 for missing asset extensions (.js, .css, .png, etc.), only SPA-fallback extensionless routes
      if (path.extname(rel)) return json(res, 404, { error: 'not found' });
      abs = path.join(webRoot, 'index.html');
    }
    if (!fs.existsSync(abs)) return json(res, 404, { error: 'not found' });
    const data = fs.readFileSync(abs);
    res.writeHead(200, {
      'content-type': `${mimeOf(abs)}; charset=utf-8`,
      'content-length': data.length,
      'cache-control': 'no-cache',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    });
    res.end(method === 'HEAD' ? undefined : data);
  }

  // ---------------------------------------------------------------- api
  async function api(
    method: string,
    pathname: string,
    url: URL,
    req: http.IncomingMessage,
    res: http.ServerResponse,
    mcpCallerRole?: 'reviewer' | 'coding-mcp' | 'shared-mcp',
  ): Promise<void> {
    const parts = pathname.split('/').filter(Boolean); // ['api', ...]

    if (parts[1] === 'health') return json(res, 200, { ok: true, skillDir: config.skillDir, node: process.version });

    // ---- settings
    if (parts[1] === 'settings') {
      if (method === 'GET') {
        const cfg = providerConfig(db);
        const revCfg = reviewProviderConfig(db);
        const codexReady = hasCodexAuth();
        const agyReady = hasAgyCli();
        const envProvider = getEnvProviderSummary();
        const providersCatalog = getProvidersCatalogSummary(process.env, config.dataRoot);
        return json(res, 200, {
          provider: cfg.provider,
          baseURL: cfg.baseURL,
          model: cfg.model,
          hasKey:
            cfg.provider === 'codex'
              ? codexReady
              : cfg.provider === 'agy'
                ? agyReady
                : cfg.provider === 'mock'
                  ? true
                  : Boolean(cfg.apiKey) || /127\.0\.0\.1|localhost/.test(cfg.baseURL),
          codexReady,
          agyReady,
          envProvider,
          providersCatalog,
          reviewer: revCfg ? { provider: revCfg.provider, model: revCfg.model, baseURL: revCfg.baseURL } : null,
          presets: getProviderPresets(process.env, config.dataRoot),
          skillDir: config.skillDir,
          maxSteps: config.maxSteps,
        });
      }
      if (method === 'POST') {
        const body = await readJson(req);
        for (const key of ['provider', 'baseURL', 'model', 'reviewProvider', 'reviewBaseURL', 'reviewModel', 'reviewerEnabled'] as const) {
          if (typeof body[key] === 'string') db.setSetting(key, body[key].trim());
        }
        if (typeof body.apiKey === 'string' && body.apiKey.trim()) db.setSetting('apiKey', body.apiKey.trim());
        if (body.clearKey === true) db.setSetting('apiKey', '');
        if (typeof body.reviewApiKey === 'string' && body.reviewApiKey.trim()) db.setSetting('reviewApiKey', body.reviewApiKey.trim());
        return json(res, 200, { ok: true });
      }
    }

    // ---- MCP tool bridge for host CLI agents (agy CLI + Reviewer subagents)
    if (parts[1] === 'mcp-tools' && method === 'GET') {
      return json(res, 200, { tools: listMcpTools(registry, mcpCallerRole), role: mcpCallerRole ?? 'coding-mcp', dataRoot: config.dataRoot });
    }
    if (parts[1] === 'mcp-tool' && method === 'POST') {
      const body = await readJson(req);
      const toolName = String(body?.name ?? '').trim();
      const toolArgs = body?.arguments && typeof body.arguments === 'object' ? (body.arguments as Record<string, unknown>) : {};
      if (!toolName) return json(res, 400, { ok: false, summary: 'missing tool "name"' });
      const ac = new AbortController();
      req.on('close', () => {
        if (!res.writableEnded) ac.abort();
      });
      const result = await callMcpTool({ db, bus, config, registry, callerRole: mcpCallerRole }, toolName, toolArgs, ac.signal);
      return json(res, 200, { ...result, dataRoot: config.dataRoot });
    }

    // ---- live model discovery per provider
    if (parts[1] === 'models') {
      if (method === 'GET') {
        const provider = url.searchParams.get('provider') || undefined;
        const baseURL = url.searchParams.get('baseURL') || undefined;
        const forceRefresh = url.searchParams.get('refresh') === '1' || url.searchParams.get('refresh') === 'true';
        if (forceRefresh) clearProvidersCatalogCache();
        const result = await discoverProviderModels(db, { provider, baseURL, forceRefresh });
        return json(res, 200, result);
      }
      if (method === 'POST') {
        const body = await readJson(req);
        const forceRefresh = Boolean(body.refresh);
        if (forceRefresh) clearProvidersCatalogCache();
        const result = await discoverProviderModels(db, {
          provider: typeof body.provider === 'string' ? body.provider : undefined,
          baseURL: typeof body.baseURL === 'string' ? body.baseURL : undefined,
          apiKey: typeof body.apiKey === 'string' ? body.apiKey : undefined,
          forceRefresh,
        });
        return json(res, 200, result);
      }
    }

    // ---- providers (presets you can pick, for the UI)
    if (parts[1] === 'presets') return json(res, 200, getProviderPresets(process.env, config.dataRoot));

    // ---- projects
    if (parts[1] === 'projects') {
      const enrichProject = (p: ReturnType<typeof db.listProjects>[number], activityMap?: Map<string, string>) => {
        const pThreads = db.listThreads(p.id);
        const activeRun = pThreads.map((t) => running.get(t.id)).find(Boolean) ?? null;
        const timing = db.projectTiming(p.id);
        const archivedThreadCount = pThreads.filter((t) => Boolean(t.archived_at)).length;
        const effAgent = providerConfig(db, p);
        const effRev = reviewProviderConfig(db, p);
        return {
          ...p,
          archived_at: p.archived_at ?? null,
          provider: p.provider ?? null,
          model: p.model ?? null,
          review_provider: p.review_provider ?? null,
          review_model: p.review_model ?? null,
          effectiveModel: {
            provider: effAgent.provider,
            model: effAgent.model,
            reviewProvider: effRev?.provider ?? null,
            reviewModel: effRev?.model ?? null,
          },
          film: filmCard(p.root),
          lastActivityAt: activityMap?.get(p.id) ?? p.created_at,
          threadCount: pThreads.length - archivedThreadCount,
          archivedThreadCount,
          credits: db.creditsSpent(p.id),
          running: Boolean(activeRun),
          startedAt: activeRun?.startedAt ?? null,
          elapsedMs: timing.totalMs,
          lastRunMs: timing.lastRunMs,
        };
      };

      if (method === 'GET' && parts.length === 2) {
        const activityMap = db.projectLastActivityMap();
        return json(
          res,
          200,
          db.listProjects().map((p) => enrichProject(p, activityMap)),
        );
      }
      if (
        (method === 'PATCH' && parts.length === 3 && parts[2]) ||
        (method === 'POST' && parts.length === 4 && parts[2] && parts[3] === 'archive')
      ) {
        const projectId = parts[2];
        let project = db.getProject(projectId);
        if (!project) return json(res, 404, { error: 'no such project' });
        const body = await readJson(req);
        if (typeof body.name === 'string' && body.name.trim()) {
          project = db.renameProject(projectId, body.name) ?? project;
        }
        if (typeof body.archived === 'boolean') {
          project = db.setProjectArchived(projectId, body.archived) ?? project;
        }
        if ('provider' in body || 'model' in body || 'reviewProvider' in body || 'reviewModel' in body || 'review_provider' in body || 'review_model' in body) {
          project =
            db.setProjectModels(projectId, {
              ...('provider' in body ? { provider: body.provider == null ? null : String(body.provider) } : {}),
              ...('model' in body ? { model: body.model == null ? null : String(body.model) } : {}),
              ...('reviewProvider' in body || 'review_provider' in body
                ? { review_provider: (body.reviewProvider ?? body.review_provider) == null ? null : String(body.reviewProvider ?? body.review_provider) }
                : {}),
              ...('reviewModel' in body || 'review_model' in body
                ? { review_model: (body.reviewModel ?? body.review_model) == null ? null : String(body.reviewModel ?? body.review_model) }
                : {}),
            }) ?? project;
        }
        bus.emit('global', 'projects_changed', { id: projectId });
        return json(res, 200, enrichProject(project, db.projectLastActivityMap()));
      }
      if (method === 'POST' && parts.length === 2) {
        const body = await readJson(req);
        try {
          const { project, source } = await createFilmProject(db, config, registry, {
            name: String(body.name ?? body.id ?? 'projet'),
            ...(body.id ? { id: String(body.id) } : {}),
            ...(body.video ? { video: String(body.video).trim() } : {}),
            ...(body.aspect ? { aspect: String(body.aspect) } : {}),
            provider: typeof body.provider === 'string' ? body.provider : null,
            model: typeof body.model === 'string' ? body.model : null,
            reviewProvider: typeof body.reviewProvider === 'string' ? body.reviewProvider : null,
            reviewModel: typeof body.reviewModel === 'string' ? body.reviewModel : null,
          });
          bus.emit('global', 'projects_changed', { id: project.id });
          return json(res, 201, { project: enrichProject(project, db.projectLastActivityMap()), tool: source });
        } catch (e: any) {
          return json(res, e?.status ?? 500, { error: e instanceof Error ? e.message : String(e) });
        }
      }
      if (method === 'GET' && parts[2] && parts[3] === 'files') {
        const project = db.getProject(parts[2]);
        if (!project) return json(res, 404, { error: 'no such project' });
        return json(res, 200, { files: walk(project.root, { maxFiles: 800 }) });
      }
      if (method === 'GET' && parts[2] && parts[3] === 'artifacts') {
        const project = db.getProject(parts[2]);
        if (!project) return json(res, 404, { error: 'no such project' });
        // walk() skips out/ on purpose (build output, not source): the deliverables need their own listing
        const outDir = path.join(project.root, 'out');
        const files = fs.existsSync(outDir)
          ? walk(outDir, { maxFiles: 400, includeBinary: true, maxBytes: 300 * 1024 * 1024 })
              .filter((rel) => /\.(mp4|jpg|jpeg|png|wav|json)$/i.test(rel))
              .map((rel) => {
                const st = fs.statSync(path.join(outDir, rel));
                return { path: `out/${rel}`, name: path.basename(rel), size: st.size, mtime: st.mtimeMs };
              })
              .sort((a, b) => b.mtime - a.mtime)
          : [];
        // the film's own files at the root of the project: the voice, the script and its timed shots, the sets and their CozyClay project
        for (const name of ['voice.mp3', 'voice.wav', 'tournage.json', 'shots.json', 'source.json', 'plateau.json', 'cozy.json', 'jeu.json', 'motion.json', 'casting.json', 'cast.json', 'habillage.json', 'dress.json', 'cadrage.json', 'camera.json', 'visage.json', 'face.json', 'effets.json', 'vfx.json', 'son.json', 'sound.json', 'render.json', `${project.id}.cclayproject`]) {
          const abs = path.join(project.root, name);
          if (fs.existsSync(abs)) {
            const st = fs.statSync(abs);
            files.push({ path: name, name, size: st.size, mtime: st.mtimeMs });
          }
        }
        return json(res, 200, { files });
      }
      if (method === 'GET' && parts[2] && parts[3] === 'credits') {
        return json(res, 200, { credits: db.creditsSpent(parts[2]) });
      }
    }

    // ---- threads
    if (parts[1] === 'threads') {
      if (method === 'GET' && parts.length === 2) {
        const list = db.listThreads(url.searchParams.get('projectId') ?? undefined);
        return json(res, 200, list.map((t) => ({ ...t, archived_at: t.archived_at ?? null, running: running.has(t.id) })));
      }
      if (method === 'POST' && parts.length === 2) {
        const body = await readJson(req);
        const project = db.getProject(String(body.projectId ?? ''));
        if (!project) return json(res, 400, { error: 'unknown project' });
        const thread = db.createThread(project.id, body.title ? String(body.title) : null);
        return json(res, 201, { ...thread, archived_at: thread.archived_at ?? null, running: false });
      }
      const threadId = parts[2];
      let thread = threadId ? db.getThread(threadId) : null;
      if (threadId && !thread) return json(res, 404, { error: 'no such thread' });

      if (
        (method === 'PATCH' && parts.length === 3 && threadId) ||
        (method === 'POST' && parts.length === 4 && threadId && parts[3] === 'archive')
      ) {
        const body = await readJson(req);
        if (typeof body.title === 'string' && body.title.trim()) {
          thread = db.renameThread(threadId, body.title) ?? thread;
        }
        if (typeof body.archived === 'boolean') {
          thread = db.setThreadArchived(threadId, body.archived) ?? thread;
        }
        return json(res, 200, { ...thread!, archived_at: thread!.archived_at ?? null, running: running.has(threadId) });
      }

      if (method === 'GET' && parts[3] === 'messages') {
        const messages = db.listMessages(threadId!).map((m) => ({ ...m, payload: m.payload ? JSON.parse(m.payload) : null }));
        const activeRun = running.get(threadId!);
        const timing = db.projectTiming(thread!.project_id);
        return json(res, 200, {
          thread,
          messages,
          pending: db.pendingApprovals(threadId!),
          running: Boolean(activeRun),
          startedAt: activeRun?.startedAt ?? null,
          elapsedMs: timing.totalMs,
          lastRunMs: timing.lastRunMs,
          maxSeq: bus.lastSeq(threadId!),
          bootId,
        });
      }

      if (method === 'POST' && parts[3] === 'messages') {
        if (running.has(threadId!)) return json(res, 409, { error: 'the agent is already running on this thread' });
        for (const [otherId, r] of running.entries()) {
          if (otherId !== threadId && r.projectId === thread!.project_id) {
            return json(res, 409, { error: 'the agent is already running on another thread in this project' });
          }
        }
        // Reserve lock synchronously BEFORE awaiting body so concurrent POSTs cannot both enter runTurn
        const controller = new AbortController();
        const startedAt = Date.now();
        running.set(threadId!, { controller, startedAt, projectId: thread!.project_id, promise: Promise.resolve() });
        let text = '';
        try {
          const body = await readJson(req);
          text = String(body.text ?? '').trim();
        } catch (err) {
          running.delete(threadId!);
          throw err;
        }
        if (!text) {
          running.delete(threadId!);
          return json(res, 400, { error: 'empty message' });
        }
        const id = db.addMessage(threadId!, 'user', text);
        bus.emit(threadId!, 'user_message', { id, text });
        if (!thread!.title) {
          db.raw.prepare('UPDATE threads SET title = ? WHERE id = ?').run(text.slice(0, 80), threadId!);
        }
        const runPromise = runTurn(
          {
            db,
            bus,
            config,
            registry,
            approvals,
            provider: () => resolveProvider(db, db.getProject(thread!.project_id)),
            reviewProvider: () => resolveReviewProvider(db, db.getProject(thread!.project_id)),
          },
          threadId!,
          controller.signal,
        )
          .catch((err) => {
            console.error(`[runTurn] unhandled error on thread ${threadId}:`, err);
          })
          .finally(() => running.delete(threadId!));
        const cur = running.get(threadId!);
        if (cur) cur.promise = runPromise;
        return json(res, 202, { ok: true, startedAt });
      }

      if (method === 'POST' && parts[3] === 'stop') {
        running.get(threadId!)?.controller.abort();
        return json(res, 200, { ok: true });
      }

      if (method === 'GET' && parts[3] === 'events') {
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        });
        const write = (e: { seq: number; type: string; data: unknown }) => {
          res.write(`id: ${e.seq}\nevent: ${e.type}\ndata: ${JSON.stringify(e.data)}\n\n`);
        };
        const activeRun = running.get(threadId!);
        const timing = db.projectTiming(thread!.project_id);
        const lastEvtHeader = Array.isArray(req.headers['last-event-id'])
          ? req.headers['last-event-id'][0]
          : req.headers['last-event-id'];
        const sinceRaw = url.searchParams.get('since') ?? lastEvtHeader ?? '0';
        const sinceSeq = Math.max(0, Number.isFinite(Number(sinceRaw)) ? Math.trunc(Number(sinceRaw)) : 0);
        write({
          seq: 0,
          type: 'hello',
          data: {
            threadId,
            bootId,
            running: Boolean(activeRun),
            startedAt: activeRun?.startedAt ?? null,
            elapsedMs: timing.totalMs,
            lastRunMs: timing.lastRunMs,
          },
        });
        for (const e of bus.replay(threadId!, sinceSeq)) write(e);
        const unsubscribe = bus.subscribe(threadId!, write);
        const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
        req.on('close', () => {
          clearInterval(ping);
          unsubscribe();
        });
        return;
      }
    }

    // ---- approvals
    if (parts[1] === 'approvals' && parts[2] && method === 'POST') {
      const body = await readJson(req);
      const row = db.getApproval(parts[2]);
      if (!row) return json(res, 404, { error: 'no such approval' });
      const accepted = approvals.decide(parts[2], body.approve === true);
      return json(res, 200, { ok: accepted, decision: body.approve === true ? 'approved' : 'denied' });
    }

    // ---- pending approvals (a reload used to lose the buttons while the run stayed blocked)
    if (parts[1] === 'approvals' && method === 'GET') {
      const threadId = url.searchParams.get('thread') ?? '';
      const rows = threadId ? db.pendingApprovals(threadId) : db.pendingApprovalsAll();
      return json(
        res,
        200,
        rows.map((a) => ({ id: a.id, threadId: a.thread_id, tool: a.tool, input: JSON.parse(a.input) })),
      );
    }

    // ---- files (artifacts) with Range support for video
    if (parts[1] === 'file' && method === 'GET') {
      const project = db.getProject(url.searchParams.get('project') ?? '');
      if (!project) return json(res, 404, { error: 'unknown project' });
      const rel = url.searchParams.get('path') ?? '';
      let abs: string;
      try {
        abs = safeJoin(project.root, rel);
      } catch {
        return json(res, 403, { error: 'forbidden path' });
      }
      const baseName = path.basename(abs);
      if (
        baseName === '.env' ||
        baseName.startsWith('.env.') ||
        baseName === '.auth-token' ||
        baseName === '.mcp-token' ||
        baseName === '.mcp-reviewer-token' ||
        baseName === INVITE_STORE_FILENAME ||
        baseName.startsWith(`${INVITE_STORE_FILENAME}-`) ||
        baseName === '.verdict-key' ||
        baseName.startsWith('verdicts.db') ||
        baseName === '.review-pack.json' ||
        baseName === '.modal.toml' ||
        baseName.toLowerCase() === 'providers.json' ||
        abs.split(path.sep).includes('.git') ||
        abs.split(path.sep).includes('.review-packs') ||
        abs.split(path.sep).includes('.review-state') ||
        abs.split(path.sep).includes('.locks') ||
        abs.split(path.sep).includes('.render-staging')
      ) {
        return json(res, 403, { error: 'forbidden path' });
      }
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return json(res, 404, { error: 'no such file' });
      const stat = fs.statSync(abs);
      const type = mimeOf(abs);
      const range = req.headers.range;
      if (range && stat.size > 0) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
        if (!m || (!m[1] && !m[2])) {
          res.writeHead(416, { 'content-range': `bytes */${stat.size}` });
          res.end();
          return;
        }
        let start: number;
        let end: number;
        if (!m[1] && m[2]) {
          // Suffix byte-range-spec: bytes=-N
          const suffixLen = Number(m[2]);
          start = Math.max(0, stat.size - suffixLen);
          end = stat.size - 1;
        } else {
          start = Number(m[1]);
          end = m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
        }
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= stat.size || start > end) {
          res.writeHead(416, { 'content-range': `bytes */${stat.size}` });
          res.end();
          return;
        }
        res.writeHead(206, {
          'content-type': type,
          'content-range': `bytes ${start}-${end}/${stat.size}`,
          'accept-ranges': 'bytes',
          'content-length': end - start + 1,
        });
        pipeline(fs.createReadStream(abs, { start, end }), res, () => {});
        return;
      }
      res.writeHead(200, { 'content-type': type, 'content-length': stat.size, 'accept-ranges': 'bytes' });
      pipeline(fs.createReadStream(abs), res, () => {});
      return;
    }

    json(res, 404, { error: `no route for ${method} ${pathname}` });
  }

  const close = async () => {
    const activePromises: Promise<void>[] = [];
    for (const c of running.values()) {
      c.controller.abort();
      activePromises.push(c.promise);
    }
    server.closeAllConnections?.();
    if (activePromises.length > 0) {
      await Promise.race([
        Promise.allSettled(activePromises),
        new Promise<void>((resolve) => setTimeout(resolve, 3_000)),
      ]);
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    invites.close();
    db.close();
  };

  return { server, db, invites, bus, config, registry, approvals, close };
}

export async function main(): Promise<void> {
  process.on('unhandledRejection', (err) => {
    console.error('[what-if-app] unhandledRejection:', err);
  });
  const config = loadConfig();
  const app = createApp(config);
  await new Promise<void>((resolve) => app.server.listen(config.port, config.host, resolve));
  const studio = fs.existsSync(path.join(studioDir(), 'film')) ? studioDir() : `(no film/ in ${studioDir()} — set WHATIF_STUDIO_DIR)`;
  console.log(`what-if-studio-3d  http://${config.host}:${config.port}`);
  console.log(`  data      ${config.dataRoot}`);
  console.log(`  studio    ${studio}`);
  console.log(`  provider  ${providerConfig(app.db).provider} / ${providerConfig(app.db).model}`);
  if (!config.authToken && !config.allowUnauthenticatedLocal) {
    console.log(`  auth      fail-closed token file at ${path.join(config.dataRoot, '.auth-token')} (paste into UI ⚙ or set WHATIF_AUTH_TOKEN)`);
  } else if (!config.authToken && config.allowUnauthenticatedLocal) {
    console.warn(
      '  [security] WHATIF_ALLOW_UNAUTH_LOCAL=1 is active: HTTP UI routes accept unauthenticated clean-loopback requests. Do NOT use with a tunnel; set WHATIF_AUTH_TOKEN instead.',
    );
  }
  const shutdown = () => {
    void app.close().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntry) void main();
