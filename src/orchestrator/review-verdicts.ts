import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { relOf, safeJoin } from '../tools/paths.js';
import type { ReviewIssue, ReviewReport } from './reviewer.js';

export const REVIEW_STATE_DIRNAME = '.review-state';
export const REVIEW_VERDICTS_DB_FILENAME = 'verdicts.db';
export const REVIEW_VERDICT_KEY_FILENAME = '.verdict-key';

export type VerdictSourceRole = 'server-reviewer' | 'mcp-reviewer' | 'shared-mcp';

export type ReviewEvidenceFile = {
  path: string;
  sha256: string;
  bytes: number;
};

export type FullReviewEvidence = {
  /** Overall SHA-256 binding renderContentHash + boardEvidenceHash */
  evidenceHash: string;
  /** SHA-256 of ALL renderable code, configs, episode files, and public assets */
  renderContentHash: string;
  /** SHA-256 of ALL board, contact sheets, and opening capture artifacts */
  boardEvidenceHash: string;
  renderFiles: ReviewEvidenceFile[];
  boardFiles: ReviewEvidenceFile[];
  imageFiles: ReviewEvidenceFile[];
};

export type StoredReviewPack = {
  projectId: string;
  episode: string;
  round: number;
  mode: 'global' | 'delta';
  evidenceHash: string;
  renderContentHash: string;
  boardEvidenceHash: string;
  imagePaths: string[];
  evidenceFiles: ReviewEvidenceFile[];
  createdAt: string;
  usedAt: string | null;
};

export type AuthoritativeVerdictRecord = {
  version: 2;
  projectId: string;
  episode: string;
  ok: boolean;
  pass: boolean;
  blocking: boolean;
  timedOut: boolean;
  model: string;
  summary: string;
  issues: ReviewIssue[];
  createdAt: string;
  mode: 'global' | 'delta';
  round: number;
  sawImages: boolean;
  sourceRole: VerdictSourceRole;
  roleSeparationEnforced: boolean;
  evidenceHash: string;
  renderContentHash: string;
  boardEvidenceHash: string;
  packTokenHash: string | null;
  strikes: Record<string, number>;
  gaveUpOn: string[];
  reopened: boolean;
  defectsFile: string | null;
  openingFrames?: ReviewReport['openingFrames'];
  targetShots?: string[];
  batches?: number;
  salvaged?: boolean;
  sfxReboundAt?: string | null;
};

export type VerdictCheckResult =
  | {
      ok: true;
      verdict: AuthoritativeVerdictRecord;
      evidence: FullReviewEvidence;
    }
  | {
      ok: false;
      code:
        | 'missing_verdict'
        | 'invalid_signature'
        | 'verdict_not_ok'
        | 'verdict_timed_out'
        | 'verdict_blocking'
        | 'missing_role_separation'
        | 'invalid_source_role'
        | 'evidence_mismatch'
        | 'render_content_mismatch'
        | 'board_evidence_mismatch'
        | 'mirror_tampered';
      reason: string;
      verdict?: AuthoritativeVerdictRecord;
    };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS review_verdicts (
  project_id TEXT NOT NULL,
  episode TEXT NOT NULL,
  verdict_json TEXT NOT NULL,
  evidence_hash TEXT NOT NULL,
  render_content_hash TEXT NOT NULL,
  board_evidence_hash TEXT NOT NULL,
  source_role TEXT NOT NULL,
  role_separation_enforced INTEGER NOT NULL,
  round INTEGER NOT NULL,
  ok INTEGER NOT NULL,
  pass INTEGER NOT NULL,
  blocking INTEGER NOT NULL,
  timed_out INTEGER NOT NULL,
  signature TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (project_id, episode)
);
CREATE TABLE IF NOT EXISTS review_packs (
  project_id TEXT NOT NULL,
  episode TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  round INTEGER NOT NULL,
  mode TEXT NOT NULL,
  evidence_hash TEXT NOT NULL,
  render_content_hash TEXT NOT NULL,
  board_evidence_hash TEXT NOT NULL,
  image_paths_json TEXT NOT NULL,
  evidence_files_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  used_at TEXT,
  PRIMARY KEY (project_id, episode)
);
`;

const ROOT_CONFIG_FILES = [
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'remotion.config.ts',
  'remotion.config.mjs',
  'remotion.config.js',
  'remotion.config.cjs',
];

const SKIP_WALK_DIRS = new Set(['node_modules', '.git', 'out', 'dist', '.whatif', '.cache', '__pycache__', '.chunks']);
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif)$/i;

export function resolveReviewStateDir(dataRoot: string, explicitDir?: string | null): string {
  const fromArg = explicitDir?.trim();
  const fromEnv = process.env.WHATIF_REVIEW_STATE_DIR?.trim();
  if (fromArg) return path.resolve(fromArg);
  if (fromEnv) return path.resolve(fromEnv);
  return path.join(path.resolve(dataRoot), REVIEW_STATE_DIRNAME);
}

function sha256Hex(value: string | Buffer): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      const v = (value as Record<string, unknown>)[k];
      if (v !== undefined) out[k] = canonicalizeValue(v);
    }
    return out;
  }
  return value;
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

function ensurePrivateDir0700(dirPath: string): void {
  fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dirPath, 0o700);
  } catch {
    /* ignore on filesystems without POSIX chmod */
  }
}

function ensurePrivateFile0600(filePath: string): void {
  ensurePrivateDir0700(path.dirname(filePath));
  const fd = fs.openSync(filePath, fs.constants.O_CREAT | fs.constants.O_RDWR, 0o600);
  try {
    fs.fchmodSync(fd, 0o600);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    /* ignore */
  }
}

function enforceMode0600(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) fs.chmodSync(filePath, 0o600);
  } catch {
    /* ignore */
  }
}

function loadOrCreateVerdictSecret(stateDir: string, explicitSecret?: string | null): string {
  const fromArg = explicitSecret?.trim();
  if (fromArg && fromArg.length >= 16) return fromArg;
  const fromEnv = process.env.WHATIF_REVIEW_VERDICT_SECRET?.trim();
  if (fromEnv && fromEnv.length >= 16) return fromEnv;

  ensurePrivateDir0700(stateDir);
  const keyPath = path.join(stateDir, REVIEW_VERDICT_KEY_FILENAME);
  try {
    if (fs.existsSync(keyPath)) {
      const existing = fs.readFileSync(keyPath, 'utf8').trim();
      if (existing.length >= 32) {
        enforceMode0600(keyPath);
        return existing;
      }
    }
  } catch {
    /* regenerate below */
  }
  const fresh = crypto.randomBytes(32).toString('hex');
  const fd = fs.openSync(keyPath, fs.constants.O_CREAT | fs.constants.O_WRONLY | fs.constants.O_TRUNC, 0o600);
  try {
    fs.fchmodSync(fd, 0o600);
    fs.writeSync(fd, `${fresh}\n`, 0, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
  enforceMode0600(keyPath);
  return fresh;
}

function collectFilesRecursive(
  projectRoot: string,
  relBaseDir: string,
  out: Set<string>,
  opts?: { includeDotFiles?: boolean; excludeRel?: Set<string> },
): void {
  let absDir: string;
  try {
    absDir = safeJoin(projectRoot, relBaseDir);
  } catch {
    return;
  }
  if (!fs.existsSync(absDir)) return;
  let st: fs.Stats;
  try {
    st = fs.lstatSync(absDir);
  } catch {
    return;
  }
  if (st.isSymbolicLink()) {
    // Reject symlinks escaping projectRoot
    safeJoin(projectRoot, relBaseDir);
    st = fs.statSync(absDir);
  }
  if (!st.isDirectory()) return;

  const stack: string[] = [absDir];
  while (stack.length) {
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const ent of entries) {
      if (SKIP_WALK_DIRS.has(ent.name)) continue;
      if (!opts?.includeDotFiles && ent.name.startsWith('.')) continue;
      const abs = path.join(dir, ent.name);
      const rel = relOf(projectRoot, abs);
      if (opts?.excludeRel?.has(rel)) continue;
      // Validate symlink containment on every visited path (throws if symlink escapes projectRoot)
      safeJoin(projectRoot, rel);
      let est: fs.Stats;
      try {
        est = fs.statSync(abs);
      } catch {
        continue;
      }
      if (est.isDirectory()) {
        stack.push(abs);
      } else if (est.isFile()) {
        out.add(rel);
      }
    }
  }
}

function hashFileEntries(projectRoot: string, relPaths: string[]): { hash: string; files: ReviewEvidenceFile[] } {
  const uniqueSorted = [...new Set(relPaths)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const files: ReviewEvidenceFile[] = [];
  const overall = crypto.createHash('sha256');
  for (const rel of uniqueSorted) {
    const abs = safeJoin(projectRoot, rel);
    if (!fs.existsSync(abs)) continue;
    const st = fs.statSync(abs);
    if (!st.isFile()) continue;
    const bytes = fs.readFileSync(abs);
    const sha256 = sha256Hex(bytes);
    files.push({ path: rel, sha256, bytes: bytes.length });
    overall.update(`${rel}\0${bytes.length}\0${sha256}\n`, 'utf8');
  }
  return { hash: overall.digest('hex'), files };
}

/**
 * Compute cryptographic SHA-256 digest of ALL renderable code, configs, episode files, and public assets.
 * Works identically on the live projectRoot AND on an immutable render staging snapshot.
 */
export function computeRenderContentEvidence(
  projectRoot: string,
  _slug: string,
): { hash: string; files: ReviewEvidenceFile[] } {
  const relSet = new Set<string>();

  // 1. Entire src/ tree (matches everything Remotion / modal_render.py bundles: episodes, engine, exports, Root.tsx, studio.config.ts)
  collectFilesRecursive(projectRoot, 'src', relSet);

  // 2. All public/ static assets (images, fonts, SVGs, voice, sfx, music)
  collectFilesRecursive(projectRoot, 'public', relSet);

  // 3. Build/bundler configuration manifests at projectRoot
  for (const cfg of ROOT_CONFIG_FILES) {
    try {
      const abs = safeJoin(projectRoot, cfg);
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) relSet.add(cfg);
    } catch {
      /* ignore */
    }
  }

  return hashFileEntries(projectRoot, [...relSet]);
}

/**
 * Compute cryptographic SHA-256 digest of ALL storyboard/contact-sheet/still/opening artifacts for an episode.
 */
export function computeBoardEvidence(
  projectRoot: string,
  slug: string,
  extraRelativeImagePaths: string[] = [],
): { hash: string; files: ReviewEvidenceFile[]; imageFiles: ReviewEvidenceFile[] } {
  const relSet = new Set<string>();
  const boardRel = `out/${slug}/storyboard.jpg`;
  try {
    const abs = safeJoin(projectRoot, boardRel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) relSet.add(boardRel);
  } catch {
    /* ignore */
  }
  collectFilesRecursive(projectRoot, `out/${slug}/board`, relSet);
  collectFilesRecursive(projectRoot, `out/${slug}/sheets`, relSet);
  collectFilesRecursive(projectRoot, `out/${slug}/opening`, relSet);
  for (const rel of extraRelativeImagePaths) {
    const clean = rel.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!clean) continue;
    try {
      const abs = safeJoin(projectRoot, clean);
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) relSet.add(clean);
    } catch {
      /* ignore */
    }
  }
  const { hash, files } = hashFileEntries(projectRoot, [...relSet]);
  const imageFiles = files.filter((f) => IMAGE_EXT_RE.test(f.path) && f.bytes > 0);
  return { hash, files, imageFiles };
}

/**
 * Compute the full cryptographic review evidence root binding BOTH renderable code/assets AND reviewed board/sheets/opening images.
 */
export function computeFullReviewEvidence(
  projectRoot: string,
  slug: string,
  extraRelativeImagePaths: string[] = [],
): FullReviewEvidence {
  const render = computeRenderContentEvidence(projectRoot, slug);
  const board = computeBoardEvidence(projectRoot, slug, extraRelativeImagePaths);
  const evidenceHash = sha256Hex(`v2\nrender:${render.hash}\nboard:${board.hash}\n`);
  return {
    evidenceHash,
    renderContentHash: render.hash,
    boardEvidenceHash: board.hash,
    renderFiles: render.files,
    boardFiles: board.files,
    imageFiles: board.imageFiles,
  };
}

/**
 * Check whether two JSON files differ ONLY in the allowed top-level keys (used to safely rebind verdicts after server-run `sfx`).
 */
function jsonDiffOnlyKeys(beforeRaw: string, afterRaw: string, allowedChangedKeys: Set<string>): boolean {
  try {
    const a = JSON.parse(beforeRaw);
    const b = JSON.parse(afterRaw);
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) || Array.isArray(b)) {
      return false;
    }
    const strip = (obj: Record<string, unknown>) => {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(obj)) {
        if (!allowedChangedKeys.has(k)) out[k] = obj[k];
      }
      return out;
    };
    return canonicalJson(strip(a as Record<string, unknown>)) === canonicalJson(strip(b as Record<string, unknown>));
  } catch {
    return false;
  }
}

export type SfxPreSnapshot = {
  renderContentHash: string;
  boardEvidenceHash: string;
  evidenceHash: string;
  fileMap: Map<string, ReviewEvidenceFile>;
  episodeJsonRaw: string | null;
  timelineJsonRaw: string | null;
};

export function capturePreSfxSnapshot(projectRoot: string, slug: string): SfxPreSnapshot {
  const ev = computeFullReviewEvidence(projectRoot, slug);
  const readOpt = (rel: string): string | null => {
    try {
      const abs = safeJoin(projectRoot, rel);
      return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
    } catch {
      return null;
    }
  };
  return {
    renderContentHash: ev.renderContentHash,
    boardEvidenceHash: ev.boardEvidenceHash,
    evidenceHash: ev.evidenceHash,
    fileMap: new Map(ev.renderFiles.map((f) => [f.path, f])),
    episodeJsonRaw: readOpt(`src/episodes/${slug}/episode.json`),
    timelineJsonRaw: readOpt(`src/episodes/${slug}/timeline.json`),
  };
}

/**
 * Verify that server-run `sfx_run.py` mutated ONLY the exact SFX/audio/subtitle outputs
 * (public/<slug>/sfx.wav, public/<slug>/music.wav, episode.json.sound, timeline.json.audio, timeline.json.subtitles)
 * and zero lines of shot code, script, cast, segments, images, or board artifacts.
 */
export function isStrictlyServerSfxDelta(
  projectRoot: string,
  slug: string,
  before: SfxPreSnapshot,
): { ok: true; after: FullReviewEvidence } | { ok: false; reason: string } {
  const after = computeFullReviewEvidence(projectRoot, slug);
  if (after.boardEvidenceHash !== before.boardEvidenceHash) {
    return { ok: false, reason: 'board artifacts changed during sfx' };
  }
  const allowedAudioFiles = new Set([`public/${slug}/sfx.wav`, `public/${slug}/music.wav`]);
  const epRel = `src/episodes/${slug}/episode.json`;
  const tlRel = `src/episodes/${slug}/timeline.json`;

  const afterMap = new Map(after.renderFiles.map((f) => [f.path, f]));
  const allPaths = new Set([...before.fileMap.keys(), ...afterMap.keys()]);

  for (const rel of allPaths) {
    const prev = before.fileMap.get(rel);
    const cur = afterMap.get(rel);
    if (prev && cur && prev.sha256 === cur.sha256 && prev.bytes === cur.bytes) continue;
    if (allowedAudioFiles.has(rel)) continue;
    if (rel === epRel && before.episodeJsonRaw !== null && cur) {
      const afterRaw = fs.readFileSync(safeJoin(projectRoot, epRel), 'utf8');
      if (jsonDiffOnlyKeys(before.episodeJsonRaw, afterRaw, new Set(['sound']))) continue;
      return { ok: false, reason: 'episode.json changed outside .sound during sfx' };
    }
    if (rel === tlRel && before.timelineJsonRaw !== null && cur) {
      const afterRaw = fs.readFileSync(safeJoin(projectRoot, tlRel), 'utf8');
      if (jsonDiffOnlyKeys(before.timelineJsonRaw, afterRaw, new Set(['audio', 'subtitles']))) continue;
      return { ok: false, reason: 'timeline.json changed outside .audio/.subtitles during sfx' };
    }
    return { ok: false, reason: `unexpected file change during sfx: ${rel}` };
  }
  return { ok: true, after };
}

// ---------------------------------------------------------------------------
// Per-(project, episode) exclusive locks (in-process + cross-process lockfile)
// ---------------------------------------------------------------------------

const activeProcessLocks = new Map<string, { operation: string; startedAt: number }>();

function safeLockSlug(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 80) || 'default';
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

export type EpisodeLockHandle = {
  key: string;
  operation: string;
  release: () => void;
};

/**
 * Acquire an exclusive non-blocking lock on (projectId, episode) across both in-process async operations
 * and sibling Node processes (e.g. HTTP server + docker-exec). Throws immediately if another exclusive
 * operation (render, review, sfx, mutation) is already in progress.
 */
export function acquireEpisodeLock(
  stateDir: string,
  projectId: string,
  episode: string,
  operation: string,
): EpisodeLockHandle {
  const key = `${safeLockSlug(projectId)}__${safeLockSlug(episode)}`;
  const existingMem = activeProcessLocks.get(key);
  if (existingMem) {
    throw new Error(
      `CONFLICT: cannot start "${operation}" for "${episode}" while "${existingMem.operation}" is already in progress.`,
    );
  }

  const locksDir = path.join(stateDir, '.locks');
  ensurePrivateDir0700(locksDir);
  const lockFile = path.join(locksDir, `${key}.lock`);

  const tryCreate = (): boolean => {
    try {
      const fd = fs.openSync(lockFile, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY, 0o600);
      try {
        fs.writeSync(
          fd,
          JSON.stringify({ pid: process.pid, operation, projectId, episode, startedAt: new Date().toISOString() }) + '\n',
        );
      } finally {
        fs.closeSync(fd);
      }
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') throw err;
      return false;
    }
  };

  if (!tryCreate()) {
    let holderOp = 'another operation';
    let stale = false;
    try {
      const raw = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
      if (typeof raw?.operation === 'string') holderOp = raw.operation;
      const holderPid = Number(raw?.pid);
      if (holderPid && holderPid !== process.pid && !isPidAlive(holderPid)) {
        stale = true;
      }
    } catch {
      try {
        const st = fs.statSync(lockFile);
        if (Date.now() - st.mtimeMs > 5_000) stale = true;
      } catch {
        stale = true;
      }
    }
    if (stale) {
      try {
        fs.unlinkSync(lockFile);
      } catch {
        /* ignore */
      }
      if (!tryCreate()) {
        throw new Error(`CONFLICT: cannot start "${operation}" for "${episode}" while "${holderOp}" is already in progress.`);
      }
    } else {
      throw new Error(`CONFLICT: cannot start "${operation}" for "${episode}" while "${holderOp}" is already in progress.`);
    }
  }

  activeProcessLocks.set(key, { operation, startedAt: Date.now() });
  let released = false;
  return {
    key,
    operation,
    release: () => {
      if (released) return;
      released = true;
      activeProcessLocks.delete(key);
      try {
        fs.unlinkSync(lockFile);
      } catch {
        /* ignore */
      }
    },
  };
}

export function isEpisodeLocked(stateDir: string, projectId: string, episode: string): { locked: boolean; operation?: string } {
  const key = `${safeLockSlug(projectId)}__${safeLockSlug(episode)}`;
  const mem = activeProcessLocks.get(key);
  if (mem) return { locked: true, operation: mem.operation };
  const lockFile = path.join(stateDir, '.locks', `${key}.lock`);
  if (!fs.existsSync(lockFile)) return { locked: false };
  try {
    const raw = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    const pid = Number(raw?.pid);
    if (pid && !isPidAlive(pid)) return { locked: false };
    return { locked: true, operation: typeof raw?.operation === 'string' ? raw.operation : 'active operation' };
  } catch {
    return { locked: true, operation: 'active operation' };
  }
}

export async function withEpisodeLock<T>(
  stateDir: string,
  projectId: string,
  episode: string,
  operation: string,
  fn: () => Promise<T> | T,
): Promise<T> {
  const handle = acquireEpisodeLock(stateDir, projectId, episode, operation);
  try {
    return await fn();
  } finally {
    handle.release();
  }
}

// ---------------------------------------------------------------------------
// Authoritative HMAC-signed Verdict Store (OUTSIDE editable projectRoot)
// ---------------------------------------------------------------------------

export class ReviewVerdictStore {
  readonly stateDir: string;
  readonly dbPath: string;
  private readonly secret: string;
  private readonly raw: DatabaseSync;

  constructor(opts: { dataRoot: string; reviewStateDir?: string | null; verdictSecret?: string | null }) {
    this.stateDir = resolveReviewStateDir(opts.dataRoot, opts.reviewStateDir);
    ensurePrivateDir0700(this.stateDir);
    this.secret = loadOrCreateVerdictSecret(this.stateDir, opts.verdictSecret);
    this.dbPath = path.join(this.stateDir, REVIEW_VERDICTS_DB_FILENAME);
    ensurePrivateFile0600(this.dbPath);
    this.raw = new DatabaseSync(this.dbPath);
    this.raw.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
    this.raw.exec(SCHEMA);
    enforceMode0600(this.dbPath);
  }

  close(): void {
    try {
      this.raw.close();
    } finally {
      enforceMode0600(this.dbPath);
    }
  }

  signVerdict(record: AuthoritativeVerdictRecord): string {
    return crypto
      .createHmac('sha256', this.secret)
      .update(`whatif-review-verdict:v2\n${canonicalJson(record)}`, 'utf8')
      .digest('hex');
  }

  verifySignature(record: AuthoritativeVerdictRecord, signature: string): boolean {
    if (!signature || typeof signature !== 'string') return false;
    const expected = this.signVerdict(record);
    return timingSafeHexEqual(expected, signature);
  }

  /**
   * Issue a fresh one-time review pack bound to the exact current cryptographic evidence hashes.
   * Stores only sha256(packToken) on disk (hash-only persistence).
   */
  issuePack(params: {
    projectId: string;
    episode: string;
    round: number;
    mode: 'global' | 'delta';
    evidence: FullReviewEvidence;
    imagePaths: string[];
  }): { packToken: string; packTokenHash: string; createdAt: string } {
    const packToken = crypto.randomBytes(24).toString('hex');
    const packTokenHash = sha256Hex(packToken);
    const createdAt = new Date().toISOString();
    const evidenceFiles = [...params.evidence.renderFiles, ...params.evidence.boardFiles];

    this.raw.exec('BEGIN IMMEDIATE');
    try {
      this.raw
        .prepare(
          `INSERT INTO review_packs (
             project_id, episode, token_hash, round, mode,
             evidence_hash, render_content_hash, board_evidence_hash,
             image_paths_json, evidence_files_json, created_at, used_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
           ON CONFLICT(project_id, episode) DO UPDATE SET
             token_hash = excluded.token_hash,
             round = excluded.round,
             mode = excluded.mode,
             evidence_hash = excluded.evidence_hash,
             render_content_hash = excluded.render_content_hash,
             board_evidence_hash = excluded.board_evidence_hash,
             image_paths_json = excluded.image_paths_json,
             evidence_files_json = excluded.evidence_files_json,
             created_at = excluded.created_at,
             used_at = NULL`,
        )
        .run(
          params.projectId,
          params.episode,
          packTokenHash,
          params.round,
          params.mode,
          params.evidence.evidenceHash,
          params.evidence.renderContentHash,
          params.evidence.boardEvidenceHash,
          JSON.stringify(params.imagePaths),
          JSON.stringify(evidenceFiles),
          createdAt,
        );
      this.raw.exec('COMMIT');
      enforceMode0600(this.dbPath);
    } catch (err) {
      try {
        this.raw.exec('ROLLBACK');
      } catch {
        /* ignore */
      }
      throw err;
    }
    return { packToken, packTokenHash, createdAt };
  }

  getPack(projectId: string, episode: string): StoredReviewPack | null {
    const row = this.raw
      .prepare(
        `SELECT project_id, episode, round, mode, evidence_hash, render_content_hash, board_evidence_hash,
                image_paths_json, evidence_files_json, created_at, used_at
         FROM review_packs WHERE project_id = ? AND episode = ?`,
      )
      .get(projectId, episode) as
      | {
          project_id: string;
          episode: string;
          round: number;
          mode: 'global' | 'delta';
          evidence_hash: string;
          render_content_hash: string;
          board_evidence_hash: string;
          image_paths_json: string;
          evidence_files_json: string;
          created_at: string;
          used_at: string | null;
        }
      | undefined;
    if (!row) return null;
    try {
      return {
        projectId: row.project_id,
        episode: row.episode,
        round: Number(row.round),
        mode: row.mode === 'delta' ? 'delta' : 'global',
        evidenceHash: row.evidence_hash,
        renderContentHash: row.render_content_hash,
        boardEvidenceHash: row.board_evidence_hash,
        imagePaths: JSON.parse(row.image_paths_json),
        evidenceFiles: JSON.parse(row.evidence_files_json),
        createdAt: row.created_at,
        usedAt: row.used_at,
      };
    } catch {
      return null;
    }
  }

  /**
   * Atomically consume an active review pack token AND persist the HMAC-signed authoritative verdict
   * inside a single serializable BEGIN IMMEDIATE SQLite transaction.
   * Prevents concurrent replay/double-spend races on packToken.
   */
  consumePackAndSaveVerdict(params: {
    projectId: string;
    episode: string;
    packToken: string;
    expectedEvidenceHash: string;
    buildRecord: (pack: StoredReviewPack, packTokenHash: string) => AuthoritativeVerdictRecord;
  }):
    | { ok: true; record: AuthoritativeVerdictRecord; signature: string }
    | { ok: false; code: 'no_pack' | 'invalid_token' | 'already_used' | 'evidence_changed'; reason: string } {
    const tokenHash = sha256Hex(params.packToken);
    const nowIso = new Date().toISOString();

    this.raw.exec('BEGIN IMMEDIATE');
    try {
      const row = this.raw
        .prepare(
          `SELECT project_id, episode, token_hash, round, mode, evidence_hash, render_content_hash, board_evidence_hash,
                  image_paths_json, evidence_files_json, created_at, used_at
           FROM review_packs WHERE project_id = ? AND episode = ?`,
        )
        .get(params.projectId, params.episode) as
        | {
            project_id: string;
            episode: string;
            token_hash: string;
            round: number;
            mode: 'global' | 'delta';
            evidence_hash: string;
            render_content_hash: string;
            board_evidence_hash: string;
            image_paths_json: string;
            evidence_files_json: string;
            created_at: string;
            used_at: string | null;
          }
        | undefined;

      if (!row) {
        this.raw.exec('ROLLBACK');
        return { ok: false, code: 'no_pack', reason: `no fresh review pack exists for "${params.episode}"` };
      }
      if (row.used_at) {
        this.raw.exec('ROLLBACK');
        return { ok: false, code: 'already_used', reason: `review pack for "${params.episode}" was already consumed` };
      }
      if (!timingSafeHexEqual(row.token_hash, tokenHash)) {
        this.raw.exec('ROLLBACK');
        return { ok: false, code: 'invalid_token', reason: 'missing or invalid packToken' };
      }
      if (row.evidence_hash !== params.expectedEvidenceHash) {
        this.raw.exec('ROLLBACK');
        return {
          ok: false,
          code: 'evidence_changed',
          reason: 'storyboard/sheet images, public assets, or episode sources changed after whatif_review_pack was issued',
        };
      }

      const upd = this.raw
        .prepare(
          `UPDATE review_packs SET used_at = ?
           WHERE project_id = ? AND episode = ? AND token_hash = ? AND used_at IS NULL`,
        )
        .run(nowIso, params.projectId, params.episode, tokenHash);
      if (Number(upd.changes) !== 1) {
        this.raw.exec('ROLLBACK');
        return { ok: false, code: 'already_used', reason: `review pack for "${params.episode}" was already consumed` };
      }

      const pack: StoredReviewPack = {
        projectId: row.project_id,
        episode: row.episode,
        round: Number(row.round),
        mode: row.mode === 'delta' ? 'delta' : 'global',
        evidenceHash: row.evidence_hash,
        renderContentHash: row.render_content_hash,
        boardEvidenceHash: row.board_evidence_hash,
        imagePaths: JSON.parse(row.image_paths_json),
        evidenceFiles: JSON.parse(row.evidence_files_json),
        createdAt: row.created_at,
        usedAt: nowIso,
      };
      const record = params.buildRecord(pack, tokenHash);
      const signature = this.signVerdict(record);
      this.upsertVerdictInTx(record, signature, nowIso);
      this.raw.exec('COMMIT');
      enforceMode0600(this.dbPath);
      return { ok: true, record, signature };
    } catch (err) {
      try {
        this.raw.exec('ROLLBACK');
      } catch {
        /* ignore */
      }
      throw err;
    }
  }

  /**
   * Persist an HMAC-signed authoritative verdict directly (used by trusted server-side reviewer / server state transitions).
   */
  saveAuthoritativeVerdict(record: AuthoritativeVerdictRecord): { record: AuthoritativeVerdictRecord; signature: string } {
    const signature = this.signVerdict(record);
    const nowIso = new Date().toISOString();
    this.raw.exec('BEGIN IMMEDIATE');
    try {
      this.upsertVerdictInTx(record, signature, nowIso);
      this.raw.exec('COMMIT');
      enforceMode0600(this.dbPath);
    } catch (err) {
      try {
        this.raw.exec('ROLLBACK');
      } catch {
        /* ignore */
      }
      throw err;
    }
    return { record, signature };
  }

  private upsertVerdictInTx(record: AuthoritativeVerdictRecord, signature: string, updatedAt: string): void {
    this.raw
      .prepare(
        `INSERT INTO review_verdicts (
           project_id, episode, verdict_json, evidence_hash, render_content_hash, board_evidence_hash,
           source_role, role_separation_enforced, round, ok, pass, blocking, timed_out, signature, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_id, episode) DO UPDATE SET
           verdict_json = excluded.verdict_json,
           evidence_hash = excluded.evidence_hash,
           render_content_hash = excluded.render_content_hash,
           board_evidence_hash = excluded.board_evidence_hash,
           source_role = excluded.source_role,
           role_separation_enforced = excluded.role_separation_enforced,
           round = excluded.round,
           ok = excluded.ok,
           pass = excluded.pass,
           blocking = excluded.blocking,
           timed_out = excluded.timed_out,
           signature = excluded.signature,
           updated_at = excluded.updated_at`,
      )
      .run(
        record.projectId,
        record.episode,
        canonicalJson(record),
        record.evidenceHash,
        record.renderContentHash,
        record.boardEvidenceHash,
        record.sourceRole,
        record.roleSeparationEnforced ? 1 : 0,
        record.round,
        record.ok ? 1 : 0,
        record.pass ? 1 : 0,
        record.blocking ? 1 : 0,
        record.timedOut ? 1 : 0,
        signature,
        updatedAt,
      );
  }

  /**
   * Read and cryptographically verify the stored authoritative verdict record.
   * Returns { status: 'missing' } if none exists, { status: 'tampered' } if signature or columns were altered,
   * or { status: 'valid', record, signature } when verified.
   */
  getVerifiedVerdict(
    projectId: string,
    episode: string,
  ):
    | { status: 'missing' }
    | { status: 'tampered'; reason: string }
    | { status: 'valid'; record: AuthoritativeVerdictRecord; signature: string } {
    const row = this.raw
      .prepare(
        `SELECT project_id, episode, verdict_json, evidence_hash, render_content_hash, board_evidence_hash,
                source_role, role_separation_enforced, round, ok, pass, blocking, timed_out, signature
         FROM review_verdicts WHERE project_id = ? AND episode = ?`,
      )
      .get(projectId, episode) as
      | {
          project_id: string;
          episode: string;
          verdict_json: string;
          evidence_hash: string;
          render_content_hash: string;
          board_evidence_hash: string;
          source_role: string;
          role_separation_enforced: number;
          round: number;
          ok: number;
          pass: number;
          blocking: number;
          timed_out: number;
          signature: string;
        }
      | undefined;
    if (!row) return { status: 'missing' };

    let parsed: AuthoritativeVerdictRecord;
    try {
      parsed = JSON.parse(row.verdict_json) as AuthoritativeVerdictRecord;
    } catch {
      return { status: 'tampered', reason: 'corrupted authoritative verdict JSON' };
    }
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 2) {
      return { status: 'tampered', reason: 'invalid authoritative verdict schema version' };
    }
    if (!this.verifySignature(parsed, row.signature)) {
      return { status: 'tampered', reason: 'authoritative verdict HMAC signature mismatch' };
    }
    // Cross-check indexed SQL columns against signed JSON payload so SQL column tampering is also detected
    if (
      parsed.projectId !== row.project_id ||
      parsed.episode !== row.episode ||
      parsed.evidenceHash !== row.evidence_hash ||
      parsed.renderContentHash !== row.render_content_hash ||
      parsed.boardEvidenceHash !== row.board_evidence_hash ||
      parsed.sourceRole !== row.source_role ||
      (parsed.roleSeparationEnforced ? 1 : 0) !== Number(row.role_separation_enforced) ||
      parsed.round !== Number(row.round) ||
      (parsed.ok ? 1 : 0) !== Number(row.ok) ||
      (parsed.pass ? 1 : 0) !== Number(row.pass) ||
      (parsed.blocking ? 1 : 0) !== Number(row.blocking) ||
      (parsed.timedOut ? 1 : 0) !== Number(row.timed_out)
    ) {
      return { status: 'tampered', reason: 'authoritative verdict columns diverge from signed payload' };
    }
    return { status: 'valid', record: parsed, signature: row.signature };
  }

  /**
   * Verify whether `projectRoot` / `episode` is authorized to render right now.
   * NEVER trusts editable `out/<slug>/review.json` to authorize a render; fails closed on any tampering,
   * missing/empty digest, missing role separation, blocking/timed-out verdict, or content drift.
   */
  verifyForRender(opts: {
    projectId: string;
    projectRoot: string;
    episode: string;
    roleSeparationEnforced: boolean;
    /** Optional pre-computed snapshot render hash (used when verifying an immutable render staging snapshot). */
    snapshotRenderHash?: string;
  }): VerdictCheckResult {
    const loaded = this.getVerifiedVerdict(opts.projectId, opts.episode);
    if (loaded.status === 'missing') {
      return {
        ok: false,
        code: 'missing_verdict',
        reason: `no authoritative reviewer verdict exists for "${opts.episode}"`,
      };
    }
    if (loaded.status === 'tampered') {
      return {
        ok: false,
        code: 'invalid_signature',
        reason: `authoritative verdict verification failed: ${loaded.reason}`,
      };
    }
    const v = loaded.record;
    if (!v.ok) {
      return {
        ok: false,
        code: 'verdict_not_ok',
        reason: `the independent reviewer did not complete successfully (${v.summary || 'error'})`,
        verdict: v,
      };
    }
    if (v.timedOut) {
      return {
        ok: false,
        code: 'verdict_timed_out',
        reason: `the independent reviewer timed out and did not validate "${opts.episode}"`,
        verdict: v,
      };
    }
    if (v.blocking) {
      const todo = (v.issues ?? [])
        .filter((i) => i.severity === 'error')
        .map((i) => `[${i.shot}] ${i.problem}`);
      return {
        ok: false,
        code: 'verdict_blocking',
        reason:
          `the independent reviewer refused this board. Fix these shots in shots.tsx, then re-run stills for them and board (the reviewer looks again)` +
          (todo.length ? `:\n- ${todo.slice(0, 8).join('\n- ')}` : '.'),
        verdict: v,
      };
    }
    if (opts.roleSeparationEnforced && !v.roleSeparationEnforced) {
      return {
        ok: false,
        code: 'missing_role_separation',
        reason: `verdict for "${opts.episode}" was recorded without enforced reviewer role separation`,
        verdict: v,
      };
    }
    const allowedRoles = opts.roleSeparationEnforced
      ? new Set<VerdictSourceRole>(['server-reviewer', 'mcp-reviewer'])
      : new Set<VerdictSourceRole>(['server-reviewer', 'mcp-reviewer', 'shared-mcp']);
    if (!allowedRoles.has(v.sourceRole)) {
      return {
        ok: false,
        code: 'invalid_source_role',
        reason: `verdict source role "${v.sourceRole}" is not authorized under current policy`,
        verdict: v,
      };
    }
    if (!v.evidenceHash || !v.renderContentHash || !v.boardEvidenceHash) {
      return {
        ok: false,
        code: 'evidence_mismatch',
        reason: `authoritative verdict for "${opts.episode}" is missing cryptographic content hashes`,
        verdict: v,
      };
    }

    const curEvidence = computeFullReviewEvidence(opts.projectRoot, opts.episode);
    const effectiveRenderHash = opts.snapshotRenderHash ?? curEvidence.renderContentHash;
    if (effectiveRenderHash !== v.renderContentHash) {
      return {
        ok: false,
        code: 'render_content_mismatch',
        reason: `episode code, config, or public assets changed since the last authoritative review of "${opts.episode}"`,
        verdict: v,
      };
    }
    if (curEvidence.boardEvidenceHash !== v.boardEvidenceHash) {
      return {
        ok: false,
        code: 'board_evidence_mismatch',
        reason: `storyboard, contact sheets, stills, or opening captures changed since the last authoritative review of "${opts.episode}"`,
        verdict: v,
      };
    }
    if (!opts.snapshotRenderHash && curEvidence.evidenceHash !== v.evidenceHash) {
      return {
        ok: false,
        code: 'evidence_mismatch',
        reason: `reviewed evidence digest mismatch for "${opts.episode}"`,
        verdict: v,
      };
    }

    // Fail closed if the non-authoritative mirror out/<slug>/review.json was tampered with to contradict the authoritative verdict
    const mirrorPath = path.join(opts.projectRoot, 'out', opts.episode, 'review.json');
    if (fs.existsSync(mirrorPath)) {
      try {
        const mirror = JSON.parse(fs.readFileSync(mirrorPath, 'utf8'));
        const mirrorDowngraded =
          !mirror ||
          typeof mirror !== 'object' ||
          mirror.ok !== v.ok ||
          mirror.pass !== v.pass ||
          Boolean(mirror.blocking) !== v.blocking ||
          Boolean(mirror.timedOut) !== v.timedOut ||
          (opts.roleSeparationEnforced && mirror.roleSeparationEnforced === false) ||
          (typeof mirror.evidenceHash === 'string' && mirror.evidenceHash !== v.evidenceHash);
        if (mirrorDowngraded) {
          return {
            ok: false,
            code: 'mirror_tampered',
            reason: `out/${opts.episode}/review.json does not match the authoritative server verdict (possible tampering); re-run review before render`,
            verdict: v,
          };
        }
      } catch {
        return {
          ok: false,
          code: 'mirror_tampered',
          reason: `out/${opts.episode}/review.json is corrupted or invalid JSON; re-run review before render`,
          verdict: v,
        };
      }
    }

    return { ok: true, verdict: v, evidence: curEvidence };
  }

  /**
   * Re-sign an existing valid authoritative verdict ONLY after server-run `sfx_run.py` produced a strictly verified SFX-only delta.
   */
  rebindAfterServerSfx(opts: {
    projectId: string;
    projectRoot: string;
    episode: string;
    before: SfxPreSnapshot;
  }): { rebound: boolean; reason?: string } {
    const loaded = this.getVerifiedVerdict(opts.projectId, opts.episode);
    if (loaded.status !== 'valid') return { rebound: false, reason: 'no valid verdict to rebind' };
    const prev = loaded.record;
    if (
      prev.renderContentHash !== opts.before.renderContentHash ||
      prev.boardEvidenceHash !== opts.before.boardEvidenceHash ||
      prev.evidenceHash !== opts.before.evidenceHash
    ) {
      return { rebound: false, reason: 'verdict did not match pre-sfx state' };
    }
    const delta = isStrictlyServerSfxDelta(opts.projectRoot, opts.episode, opts.before);
    if (!delta.ok) return { rebound: false, reason: delta.reason };
    if (delta.after.evidenceHash === prev.evidenceHash) return { rebound: true };

    const updated: AuthoritativeVerdictRecord = {
      ...prev,
      evidenceHash: delta.after.evidenceHash,
      renderContentHash: delta.after.renderContentHash,
      boardEvidenceHash: delta.after.boardEvidenceHash,
      sfxReboundAt: new Date().toISOString(),
    };
    this.saveAuthoritativeVerdict(updated);
    writeReviewMirror(opts.projectRoot, opts.episode, verdictRecordToReport(updated));
    return { rebound: true };
  }
}

export function verdictRecordToReport(record: AuthoritativeVerdictRecord): ReviewReport {
  return {
    ok: record.ok,
    pass: record.pass,
    model: record.model,
    episode: record.episode,
    summary: record.summary,
    issues: record.issues,
    createdAt: record.createdAt,
    mode: record.mode,
    round: record.round,
    ...(record.targetShots ? { targetShots: record.targetShots } : {}),
    ...(record.batches !== undefined ? { batches: record.batches } : {}),
    sawImages: record.sawImages,
    blocking: record.blocking,
    ...(record.defectsFile ? { defectsFile: record.defectsFile } : {}),
    strikes: record.strikes,
    ...(record.salvaged ? { salvaged: true } : {}),
    ...(record.timedOut ? { timedOut: true } : {}),
    ...(record.gaveUpOn.length ? { gaveUpOn: record.gaveUpOn } : {}),
    ...(record.reopened ? { reopened: true } : {}),
    ...(record.openingFrames ? { openingFrames: record.openingFrames } : {}),
    evidenceHash: record.evidenceHash,
    renderContentHash: record.renderContentHash,
    boardEvidenceHash: record.boardEvidenceHash,
    ...(record.packTokenHash ? { packTokenHash: record.packTokenHash } : {}),
    callerRole:
      record.sourceRole === 'mcp-reviewer'
        ? 'reviewer'
        : record.sourceRole === 'shared-mcp'
          ? 'shared-mcp'
          : 'server-reviewer',
    roleSeparationEnforced: record.roleSeparationEnforced,
    authoritative: true,
  };
}

/** Write the non-authoritative mirror `out/<slug>/review.json` for UI inspection and backwards-compatible tools. */
export function writeReviewMirror(projectRoot: string, slug: string, report: ReviewReport): void {
  try {
    const outDir = safeJoin(projectRoot, `out/${slug}`);
    fs.mkdirSync(outDir, { recursive: true });
    const target = path.join(outDir, 'review.json');
    const tmp = `${target}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
    fs.writeFileSync(tmp, JSON.stringify(report, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, target);
  } catch {
    /* non-authoritative mirror write error never weakens server authority */
  }
}

// ---------------------------------------------------------------------------
// Verified Immutable Render Staging Snapshot (Zero-TOCTOU Rendering)
// ---------------------------------------------------------------------------

export type VerifiedRenderSnapshot = {
  stagingDir: string;
  renderContentHash: string;
  verdict: AuthoritativeVerdictRecord;
  cleanup: () => void;
};

function copyVerifiedFilesToStaging(projectRoot: string, stagingDir: string, files: ReviewEvidenceFile[]): void {
  for (const f of files) {
    const srcAbs = safeJoin(projectRoot, f.path);
    const dstAbs = path.resolve(stagingDir, f.path);
    if (dstAbs !== stagingDir && !dstAbs.startsWith(stagingDir + path.sep)) {
      throw new Error(`staging path escape refused: ${f.path}`);
    }
    fs.mkdirSync(path.dirname(dstAbs), { recursive: true, mode: 0o700 });
    const bytes = fs.readFileSync(srcAbs);
    fs.writeFileSync(dstAbs, bytes, { mode: 0o444 });
  }
}

function chmodTreeWritableForRemoval(rootDir: string): void {
  const stack = [rootDir];
  while (stack.length) {
    const cur = stack.pop()!;
    try {
      fs.chmodSync(cur, 0o700);
    } catch {
      /* ignore */
    }
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      const full = path.join(cur, ent.name);
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) stack.push(full);
      else {
        try {
          fs.chmodSync(full, 0o600);
        } catch {
          /* ignore */
        }
      }
    }
  }
}

/**
 * Create a private, immutable render staging snapshot OUTSIDE `projectRoot`, recompute the full cryptographic
 * `renderContentHash` directly ON THE SNAPSHOT ITSELF, and verify it against the HMAC-signed authoritative verdict.
 * Eliminates TOCTOU: renderers read strictly from `stagingDir`, never from mutable `projectRoot`.
 */
export function prepareVerifiedRenderSnapshot(opts: {
  verdictStore: ReviewVerdictStore;
  projectId: string;
  projectRoot: string;
  episode: string;
  roleSeparationEnforced: boolean;
  linkNodeModules?: boolean;
}): { ok: true; snapshot: VerifiedRenderSnapshot } | { ok: false; code: string; reason: string } {
  const preCheck = opts.verdictStore.verifyForRender({
    projectId: opts.projectId,
    projectRoot: opts.projectRoot,
    episode: opts.episode,
    roleSeparationEnforced: opts.roleSeparationEnforced,
  });
  if (!preCheck.ok) {
    return { ok: false, code: preCheck.code, reason: preCheck.reason };
  }

  const stagingBase = path.join(os.tmpdir(), 'whatif-render-snapshots');
  ensurePrivateDir0700(stagingBase);
  const stagingDir = fs.mkdtempSync(path.join(stagingBase, `snap-${safeLockSlug(opts.episode)}-`));
  try {
    fs.chmodSync(stagingDir, 0o700);
  } catch {
    /* ignore */
  }

  const cleanup = () => {
    try {
      chmodTreeWritableForRemoval(stagingDir);
      fs.rmSync(stagingDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  };

  try {
    // 1. Copy EVERY verified renderable file from projectRoot into private stagingDir (files written read-only 0444)
    copyVerifiedFilesToStaging(opts.projectRoot, stagingDir, preCheck.evidence.renderFiles);

    // 2. Recompute cryptographic renderContentHash DIRECTLY ON THE STAGING SNAPSHOT (never trusting pre-copy bytes!)
    const stagedEvidence = computeRenderContentEvidence(stagingDir, opts.episode);

    // 3. Re-verify authoritative verdict against the EXACT staged snapshot hash!
    const postCheck = opts.verdictStore.verifyForRender({
      projectId: opts.projectId,
      projectRoot: opts.projectRoot,
      episode: opts.episode,
      roleSeparationEnforced: opts.roleSeparationEnforced,
      snapshotRenderHash: stagedEvidence.hash,
    });
    if (!postCheck.ok) {
      cleanup();
      return { ok: false, code: postCheck.code, reason: postCheck.reason };
    }

    // 4. Create writable output dir for the renderer inside stagingDir, and optionally symlink read-only node_modules for local Remotion
    fs.mkdirSync(path.join(stagingDir, 'out', opts.episode), { recursive: true, mode: 0o700 });
    if (opts.linkNodeModules) {
      const projNm = path.join(opts.projectRoot, 'node_modules');
      if (fs.existsSync(projNm)) {
        const realNm = fs.realpathSync(projNm);
        fs.symlinkSync(realNm, path.join(stagingDir, 'node_modules'), 'junction');
      }
    }

    return {
      ok: true,
      snapshot: {
        stagingDir,
        renderContentHash: stagedEvidence.hash,
        verdict: postCheck.verdict,
        cleanup,
      },
    };
  } catch (err) {
    cleanup();
    return {
      ok: false,
      code: 'snapshot_failed',
      reason: `failed to prepare verified render snapshot: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
