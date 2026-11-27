import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { isLoopbackHost, loadConfig, type Config } from './config.js';
import { Db } from './db.js';
import { Bus } from './bus.js';
import { Approvals } from './approvals.js';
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
  const addr = req.socket?.remoteAddress;
  if (!addr) return true;
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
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

const SESSION_COOKIE_NAME = 'whatif_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_SESSIONS = 256;

function readSessionCookie(req: http.IncomingMessage): string {
  const raw = Array.isArray(req.headers.cookie) ? req.headers.cookie.join('; ') : String(req.headers.cookie ?? '');
  if (!raw) return '';
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    if (name === SESSION_COOKIE_NAME) {
      return part.slice(eq + 1).trim();
    }
  }
  return '';
}

function isHttpsRequest(req: http.IncomingMessage): boolean {
  if ((req.socket as { encrypted?: boolean } | undefined)?.encrypted) return true;
  const proto = Array.isArray(req.headers['x-forwarded-proto'])
    ? req.headers['x-forwarded-proto'][0]
    : req.headers['x-forwarded-proto'];
  return typeof proto === 'string' && proto.split(',')[0]!.trim().toLowerCase() === 'https';
}

function formatSessionCookie(value: string, req: http.IncomingMessage, maxAgeSec: number): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${value}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Strict',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttpsRequest(req)) parts.push('Secure');
  return parts.join('; ');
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

function json(res: http.ServerResponse, code: number, body: unknown): void {
  const data = Buffer.from(JSON.stringify(body));
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': data.length });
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
  bus: Bus;
  config: Config;
  registry: ToolRegistry;
  approvals: Approvals;
  close: () => Promise<void>;
};

export function createApp(config: Config = loadConfig()): App {
  const allowedOrigins = new Set(config.allowedOrigins ?? []);
  const db = new Db(config.dbPath);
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

  const isAllowedHost = (rawHost: string | undefined): boolean => {
    if (!rawHost) return true;
    let hostname = rawHost.trim().toLowerCase();
    if (hostname.startsWith('[')) {
      const end = hostname.indexOf(']');
      if (end > 0) hostname = hostname.slice(0, end + 1);
    } else {
      hostname = hostname.split(':')[0] ?? hostname;
    }
    const cfgHost = config.host.trim().toLowerCase();
    if (cfgHost === '0.0.0.0' || cfgHost === '::') return true;
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === cfgHost;
  };

  const isAllowedOrigin = (originHeader: string | undefined, reqHost: string | undefined): boolean => {
    if (!originHeader) return true; // Non-browser / Node fetch / same-origin GETs
    try {
      const u = new URL(originHeader);
      const h = u.hostname.toLowerCase();
      const cfgHost = config.host.trim().toLowerCase();
      const reqHostname = (reqHost ?? '').trim().toLowerCase().replace(/:\d+$/, '');
      if (h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1') return true;
      if (cfgHost !== '0.0.0.0' && cfgHost !== '::' && h === cfgHost) return true;
      if (allowedOrigins.has(u.origin)) return true;
      if ((cfgHost === '0.0.0.0' || cfgHost === '::') && reqHostname && h === reqHostname) return true;
      return false;
    } catch {
      return false;
    }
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

  const sessions = new Map<string, { createdAt: number; expiresAt: number }>();

  const pruneSessions = (now = Date.now()) => {
    for (const [sid, s] of sessions) {
      if (s.expiresAt <= now) sessions.delete(sid);
    }
    while (sessions.size >= MAX_SESSIONS) {
      const oldest = sessions.keys().next().value;
      if (!oldest) break;
      sessions.delete(oldest);
    }
  };

  const isValidSessionCookie = (req: http.IncomingMessage): boolean => {
    const sid = readSessionCookie(req);
    if (!sid || sid.length < 32) return false;
    const entry = sessions.get(sid);
    if (!entry) return false;
    if (entry.expiresAt <= Date.now()) {
      sessions.delete(sid);
      return false;
    }
    return true;
  };

  const hasSameOriginSignal = (req: http.IncomingMessage, originHeader: string | undefined, hostHeader: string | undefined): boolean => {
    if (hasCrossSiteFetch(req)) return false;
    if (originHeader && isAllowedOrigin(originHeader, hostHeader)) return true;
    const sfs = Array.isArray(req.headers['sec-fetch-site']) ? req.headers['sec-fetch-site'][0] : req.headers['sec-fetch-site'];
    return typeof sfs === 'string' && sfs.trim().toLowerCase() === 'same-origin';
  };

  const checkAuth = (
    url: URL,
    req: http.IncomingMessage,
    method: string,
    originHeader: string | undefined,
    hostHeader: string | undefined,
  ): { ok: boolean; status: 200 | 401 | 403; error?: string } => {
    const proxied =
      hasProxyForwardHeaders(req) ||
      !isLoopbackRemoteAddress(req) ||
      hasNonLoopbackOrigin(req) ||
      hasNonLoopbackReferer(req) ||
      hasCrossSiteFetch(req);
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

    if (isValidSessionCookie(req)) {
      const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
      if (isMutation && !hasSameOriginSignal(req, originHeader, hostHeader)) {
        return { ok: false, status: 403, error: 'csrf check failed' };
      }
      return { ok: true, status: 200 };
    }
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
        if (!isAllowedHost(hostHeader)) return json(res, 403, { error: 'forbidden host' });
        const originHeader = Array.isArray(req.headers.origin) ? req.headers.origin[0] : req.headers.origin;
        if (!isAllowedOrigin(originHeader, hostHeader)) return json(res, 403, { error: 'cross-origin request blocked' });
        if (pathname === '/api/health' && method === 'GET') {
          if (authorised(url, req)) {
            return json(res, 200, { ok: true, skillDir: config.skillDir, node: process.version });
          }
          // Public liveness probe: expose zero filesystem paths or runtime versions when unauthenticated
          return json(res, 200, { ok: true });
        }
        if (pathname === '/api/auth/status' && method === 'GET') {
          const authRes = checkAuth(url, req, method, originHeader, hostHeader);
          return json(res, 200, { authenticated: authRes.ok, authRequired: Boolean(effectiveAuthToken) });
        }
        if (pathname === '/api/auth/login' && method === 'POST') {
          if (hasCrossSiteFetch(req)) return json(res, 403, { error: 'cross-site login blocked' });
          const proxied =
            hasProxyForwardHeaders(req) ||
            !isLoopbackRemoteAddress(req) ||
            hasNonLoopbackOrigin(req) ||
            hasNonLoopbackReferer(req);
          if (proxied && !config.authToken) return json(res, 401, { error: 'unauthorized' });
          if (!effectiveAuthToken) {
            if (requiresAuthByConfig || proxied) return json(res, 401, { error: 'unauthorized' });
            return json(res, 200, { ok: true, authenticated: true });
          }
          let body: any;
          try {
            body = await readJson(req);
          } catch {
            return json(res, 400, { error: 'invalid json' });
          }
          const submitted = typeof body?.token === 'string' ? body.token.trim() : '';
          if (!submitted || !safeTokenEqual(submitted, effectiveAuthToken)) {
            return json(res, 401, { error: 'invalid token' });
          }
          const prevSid = readSessionCookie(req);
          if (prevSid) sessions.delete(prevSid);
          pruneSessions();
          const sid = crypto.randomBytes(32).toString('hex');
          const now = Date.now();
          sessions.set(sid, { createdAt: now, expiresAt: now + SESSION_TTL_MS });
          const payload = Buffer.from(JSON.stringify({ ok: true, authenticated: true }));
          res.writeHead(200, {
            'content-type': 'application/json; charset=utf-8',
            'content-length': payload.length,
            'set-cookie': formatSessionCookie(sid, req, Math.floor(SESSION_TTL_MS / 1000)),
            'cache-control': 'no-store',
          });
          res.end(payload);
          return;
        }
        if (pathname === '/api/auth/logout' && method === 'POST') {
          if (hasCrossSiteFetch(req)) return json(res, 403, { error: 'cross-site logout blocked' });
          const sid = readSessionCookie(req);
          if (sid && !hasSameOriginSignal(req, originHeader, hostHeader)) {
            return json(res, 403, { error: 'csrf check failed' });
          }
          if (sid) sessions.delete(sid);
          const payload = Buffer.from(JSON.stringify({ ok: true, authenticated: false }));
          res.writeHead(200, {
            'content-type': 'application/json; charset=utf-8',
            'content-length': payload.length,
            'set-cookie': formatSessionCookie('', req, 0),
            'cache-control': 'no-store',
          });
          res.end(payload);
          return;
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
      return serveStatic(pathname, res);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (!res.headersSent) json(res, 500, { error: message });
      else res.end();
    }
  });

  // ---------------------------------------------------------------- static
  function serveStatic(pathname: string, res: http.ServerResponse): void {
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
    res.writeHead(200, { 'content-type': `${mimeOf(abs)}; charset=utf-8`, 'cache-control': 'no-cache' });
    res.end(data);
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
        const name = String(body.name ?? body.id ?? 'projet');
        const id = slugify(String(body.id ?? name));
        if (db.getProject(id)) return json(res, 409, { error: `project ${id} already exists` });
        const root = path.join(config.projectsDir, id);
        let toolResult = null;
        if (body.episode) {
          fs.mkdirSync(root, { recursive: true });
          toolResult = await registry.run(
            'whatif_new',
            {
              episode: String(body.episode),
              force: true,
              ...(body.video ? { video: String(body.video) } : {}),
              ...(body.aspect ? { aspect: String(body.aspect) } : {}),
            },
            { projectId: id, projectRoot: root, dataRoot: config.dataRoot, skillDir: config.skillDir, log: () => {} },
          );
        } else {
          fs.mkdirSync(root, { recursive: true });
          if (!fs.existsSync(path.join(root, 'PROJECT.md'))) {
            fs.writeFileSync(path.join(root, 'PROJECT.md'), `# ${name}\n\n- created ${new Date().toISOString()}\n`);
          }
        }
        const project = db.createProject(id, name, root, {
          provider: typeof body.provider === 'string' ? body.provider : null,
          model: typeof body.model === 'string' ? body.model : null,
          review_provider: typeof body.reviewProvider === 'string' ? body.reviewProvider : null,
          review_model: typeof body.reviewModel === 'string' ? body.reviewModel : null,
        });
        bus.emit('global', 'projects_changed', { id });
        return json(res, 201, { project: enrichProject(project, db.projectLastActivityMap()), tool: toolResult });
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
        baseName === '.review-pack.json' ||
        baseName === '.modal.toml' ||
        baseName.toLowerCase() === 'providers.json' ||
        abs.split(path.sep).includes('.git') ||
        abs.split(path.sep).includes('.review-packs')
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
    db.close();
  };

  return { server, db, bus, config, registry, approvals, close };
}

export async function main(): Promise<void> {
  process.on('unhandledRejection', (err) => {
    console.error('[what-if-app] unhandledRejection:', err);
  });
  const config = loadConfig();
  const app = createApp(config);
  await new Promise<void>((resolve) => app.server.listen(config.port, config.host, resolve));
  const skill = config.skillDir ? config.skillDir : '(not found — set WHATIF_SKILL_DIR)';
  console.log(`what-if-app  http://${config.host}:${config.port}`);
  console.log(`  data      ${config.dataRoot}`);
  console.log(`  skill     ${skill}`);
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
