import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const INVITE_STORE_FILENAME = '.owner-invites.db';
export const DEFAULT_INVITE_TTL_MS = 15 * 60 * 1000;
export const MIN_INVITE_TTL_MS = 1_000;
export const MAX_INVITE_TTL_MS = 24 * 60 * 60 * 1000;

const TOKEN_FORMAT_RE = /^[A-Za-z0-9_-]{32,128}$/;

export type InviteStatus = 'pending' | 'consumed' | 'expired' | 'revoked';

export type IssuedInvite = {
  id: string;
  token: string;
  label: string | null;
  createdAt: string;
  expiresAt: string;
  expiresAtMs: number;
};

export type InviteSummary = {
  id: string;
  label: string | null;
  createdAt: string;
  expiresAt: string;
  expiresAtMs: number;
  consumedAt: string | null;
  revokedAt: string | null;
  status: InviteStatus;
};

export type ConsumeResult =
  | { ok: true; id: string; label: string | null }
  | { ok: false };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS owner_invites (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  label TEXT,
  created_at TEXT NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  consumed_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS owner_invites_expires ON owner_invites(expires_at_ms);
`;

export function hashInviteToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

export function isValidInviteTokenFormat(token: unknown): token is string {
  return typeof token === 'string' && TOKEN_FORMAT_RE.test(token);
}

/**
 * Normalize an exact browser origin (`http(s)://host[:port]`).
 * Rejects userinfo, non-root paths, query strings, fragments, and non-HTTP(S) schemes.
 */
export function normalizeExactOrigin(raw: string | undefined | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'null' || trimmed.endsWith('/')) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username || u.password || u.pathname !== '/' || u.search || u.hash) return null;
    if (trimmed.toLowerCase() !== u.origin) return null;
    return u.origin;
  } catch {
    return null;
  }
}

function ensurePrivateFile0600(filePath: string): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  // Atomically create with 0600 if missing so there is never a window with 0644 permissions
  const fd = fs.openSync(filePath, fs.constants.O_CREAT | fs.constants.O_RDWR, 0o600);
  try {
    fs.fchmodSync(fd, 0o600);
  } finally {
    fs.closeSync(fd);
  }
  fs.chmodSync(filePath, 0o600);
}

function enforceMode0600(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) fs.chmodSync(filePath, 0o600);
  } catch {
    /* ignore on filesystems that disallow chmod */
  }
}

export function sanitizeInviteLabel(raw: string | undefined | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\r\n\t\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 64);
  return cleaned.length > 0 ? cleaned : null;
}

export class OwnerInviteStore {
  readonly filePath: string;
  private readonly raw: DatabaseSync;

  constructor(dataRoot: string, filename = INVITE_STORE_FILENAME) {
    this.filePath = path.join(path.resolve(dataRoot), filename);
    ensurePrivateFile0600(this.filePath);
    this.raw = new DatabaseSync(this.filePath);
    // DELETE journal avoids persistent -wal/-shm sidecar files with looser permissions;
    // busy_timeout + BEGIN IMMEDIATE give serializable multi-process atomic consumption.
    this.raw.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
    this.raw.exec(SCHEMA);
    enforceMode0600(this.filePath);
  }

  close(): void {
    try {
      this.raw.close();
    } finally {
      enforceMode0600(this.filePath);
    }
  }

  issue(opts?: { ttlMs?: number; label?: string | null; nowMs?: number }): IssuedInvite {
    const nowMs = opts?.nowMs ?? Date.now();
    const rawTtl = opts?.ttlMs ?? DEFAULT_INVITE_TTL_MS;
    if (!Number.isFinite(rawTtl) || rawTtl < MIN_INVITE_TTL_MS || rawTtl > MAX_INVITE_TTL_MS) {
      throw new Error(`ttlMs must be between ${MIN_INVITE_TTL_MS} and ${MAX_INVITE_TTL_MS}`);
    }
    const ttlMs = Math.trunc(rawTtl);
    const id = `inv_${crypto.randomBytes(6).toString('hex')}`;
    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashInviteToken(token);
    const label = sanitizeInviteLabel(opts?.label);
    const createdAt = new Date(nowMs).toISOString();
    const expiresAtMs = nowMs + ttlMs;
    const expiresAt = new Date(expiresAtMs).toISOString();

    this.raw
      .prepare(
        `INSERT INTO owner_invites (id, token_hash, label, created_at, expires_at_ms, consumed_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, NULL, NULL)`,
      )
      .run(id, tokenHash, label, createdAt, expiresAtMs);
    enforceMode0600(this.filePath);

    return { id, token, label, createdAt, expiresAt, expiresAtMs };
  }

  /**
   * Read-only status check for local diagnostics/tests. NEVER mutates or consumes.
   */
  peekStatus(token: string, nowMs = Date.now()): InviteStatus | 'invalid' {
    if (!isValidInviteTokenFormat(token)) return 'invalid';
    const tokenHash = hashInviteToken(token);
    const row = this.raw
      .prepare('SELECT expires_at_ms, consumed_at, revoked_at FROM owner_invites WHERE token_hash = ?')
      .get(tokenHash) as unknown as
      | { expires_at_ms: number; consumed_at: string | null; revoked_at: string | null }
      | undefined;
    if (!row) return 'invalid';
    if (row.revoked_at) return 'revoked';
    if (row.consumed_at) return 'consumed';
    if (row.expires_at_ms <= nowMs) return 'expired';
    return 'pending';
  }

  /**
   * Atomically consume a valid, unexpired, unrevoked, unused invite token.
   * Safe against concurrent single-process and multi-process replay races.
   */
  consume(token: string, nowMs = Date.now()): ConsumeResult {
    if (!isValidInviteTokenFormat(token)) return { ok: false };
    const tokenHash = hashInviteToken(token);
    const consumedAt = new Date(nowMs).toISOString();

    this.raw.exec('BEGIN IMMEDIATE');
    try {
      const updateInfo = this.raw
        .prepare(
          `UPDATE owner_invites
           SET consumed_at = ?
           WHERE token_hash = ?
             AND consumed_at IS NULL
             AND revoked_at IS NULL
             AND expires_at_ms > ?`,
        )
        .run(consumedAt, tokenHash, nowMs);

      if (Number(updateInfo.changes) !== 1) {
        this.raw.exec('ROLLBACK');
        return { ok: false };
      }

      const row = this.raw
        .prepare('SELECT id, label FROM owner_invites WHERE token_hash = ?')
        .get(tokenHash) as unknown as { id: string; label: string | null } | undefined;

      this.raw.exec('COMMIT');
      enforceMode0600(this.filePath);
      if (!row) return { ok: false };
      return { ok: true, id: row.id, label: row.label ?? null };
    } catch (err) {
      try {
        this.raw.exec('ROLLBACK');
      } catch {
        /* ignore rollback error */
      }
      throw err;
    }
  }

  /**
   * Lists invite metadata without ever returning tokens or hashes.
   */
  list(nowMs = Date.now()): InviteSummary[] {
    const rows = this.raw
      .prepare(
        `SELECT id, label, created_at, expires_at_ms, consumed_at, revoked_at
         FROM owner_invites
         ORDER BY created_at DESC`,
      )
      .all() as unknown as {
      id: string;
      label: string | null;
      created_at: string;
      expires_at_ms: number;
      consumed_at: string | null;
      revoked_at: string | null;
    }[];

    return rows.map((r) => {
      let status: InviteStatus = 'pending';
      if (r.revoked_at) status = 'revoked';
      else if (r.consumed_at) status = 'consumed';
      else if (r.expires_at_ms <= nowMs) status = 'expired';
      return {
        id: r.id,
        label: r.label ?? null,
        createdAt: r.created_at,
        expiresAt: new Date(r.expires_at_ms).toISOString(),
        expiresAtMs: r.expires_at_ms,
        consumedAt: r.consumed_at ?? null,
        revokedAt: r.revoked_at ?? null,
        status,
      };
    });
  }

  revoke(id: string, nowMs = Date.now()): boolean {
    const revokedAt = new Date(nowMs).toISOString();
    const info = this.raw
      .prepare('UPDATE owner_invites SET revoked_at = ? WHERE id = ? AND consumed_at IS NULL AND revoked_at IS NULL')
      .run(revokedAt, id);
    enforceMode0600(this.filePath);
    return Number(info.changes) > 0;
  }

  revokeAllPending(nowMs = Date.now()): number {
    const revokedAt = new Date(nowMs).toISOString();
    const info = this.raw
      .prepare('UPDATE owner_invites SET revoked_at = ? WHERE consumed_at IS NULL AND revoked_at IS NULL')
      .run(revokedAt);
    enforceMode0600(this.filePath);
    return Number(info.changes);
  }

  prune(nowMs = Date.now()): number {
    const info = this.raw
      .prepare('DELETE FROM owner_invites WHERE consumed_at IS NOT NULL OR revoked_at IS NOT NULL OR expires_at_ms <= ?')
      .run(nowMs);
    enforceMode0600(this.filePath);
    return Number(info.changes);
  }
}
