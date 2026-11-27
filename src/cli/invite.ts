#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../orchestrator/config.js';
import {
  DEFAULT_INVITE_TTL_MS,
  MAX_INVITE_TTL_MS,
  MIN_INVITE_TTL_MS,
  OwnerInviteStore,
  normalizeExactOrigin,
} from '../orchestrator/invites.js';

function printHelp(): void {
  process.stdout.write(
    [
      'What If Studio — Local Admin Owner Invitation CLI',
      '',
      'Usage:',
      '  node dist/cli/invite.js create [--origin <exact-origin>] [--ttl <seconds> | --ttl-minutes <n>] [--label <name>] [--data <dir>] [--json]',
      '  node dist/cli/invite.js list [--data <dir>] [--json]',
      '  node dist/cli/invite.js revoke <invite-id | --all> [--data <dir>] [--json]',
      '  node dist/cli/invite.js prune [--data <dir>] [--json]',
      '',
      'Security notes:',
      '  - Issuance is local-CLI only; there is no HTTP issuance endpoint.',
      '  - Only SHA-256 token hashes are stored in <dataRoot>/.owner-invites.db (mode 0600).',
      '  - The invite URL uses a URL fragment (#<token>) so proxies/referrers do not log the secret.',
      '  - The plaintext token is displayed ONCE and never stored or re-disclosed.',
      '',
    ].join('\n'),
  );
}

function parseFlagValue(args: string[], idx: number, flag: string): string {
  const next = args[idx + 1];
  if (next === undefined || next.startsWith('--')) {
    throw new Error(`missing value for ${flag}`);
  }
  return next;
}

export function runInviteCli(argv: string[]): number {
  const args = [...argv];
  if (args.includes('--help') || args.includes('-h')) {
    printHelp();
    return 0;
  }

  let subcommand = 'create';
  if (args[0] && !args[0].startsWith('-')) {
    subcommand = args.shift()!;
  }

  let dataDir: string | null = null;
  let originArg: string | null = null;
  let ttlMs = DEFAULT_INVITE_TTL_MS;
  let ttlExplicit = false;
  let label: string | null = null;
  let asJson = false;
  let revokeAll = false;
  const positional: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--data') {
      dataDir = parseFlagValue(args, i, a);
      i++;
    } else if (a === '--origin') {
      originArg = parseFlagValue(args, i, a);
      i++;
    } else if (a === '--ttl' || a === '--ttl-seconds') {
      const raw = Number(parseFlagValue(args, i, a));
      i++;
      if (!Number.isFinite(raw) || raw <= 0) throw new Error(`invalid ${a}: must be a positive number of seconds`);
      ttlMs = Math.trunc(raw * 1000);
      ttlExplicit = true;
    } else if (a === '--ttl-minutes') {
      const raw = Number(parseFlagValue(args, i, a));
      i++;
      if (!Number.isFinite(raw) || raw <= 0) throw new Error(`invalid ${a}: must be a positive number of minutes`);
      ttlMs = Math.trunc(raw * 60 * 1000);
      ttlExplicit = true;
    } else if (a === '--label') {
      label = parseFlagValue(args, i, a);
      i++;
    } else if (a === '--json') {
      asJson = true;
    } else if (a === '--all') {
      revokeAll = true;
    } else if (a.startsWith('-')) {
      throw new Error(`unknown option: ${a}`);
    } else {
      positional.push(a);
    }
  }

  if (ttlExplicit && (ttlMs < MIN_INVITE_TTL_MS || ttlMs > MAX_INVITE_TTL_MS)) {
    throw new Error(
      `TTL must be between ${MIN_INVITE_TTL_MS / 1000}s and ${MAX_INVITE_TTL_MS / 1000}s (24h)`,
    );
  }

  const cfg = loadConfig();
  const resolvedDataRoot = path.resolve(dataDir || cfg.dataRoot);
  const store = new OwnerInviteStore(resolvedDataRoot);

  try {
    if (subcommand === 'create') {
      const defaultOrigin =
        cfg.allowedOrigins[0] || `http://${cfg.host === '0.0.0.0' || cfg.host === '::' ? '127.0.0.1' : cfg.host}:${cfg.port}`;
      const rawOrigin = originArg ?? defaultOrigin;
      const exactOrigin = normalizeExactOrigin(rawOrigin);
      if (!exactOrigin) {
        throw new Error(`invalid --origin "${rawOrigin}": must be an exact http(s)://host[:port] origin without path, query, fragment, or credentials`);
      }

      const issued = store.issue({ ttlMs, label });
      // Fragment URL ensures reverse proxies, access logs, and HTTP Referer headers never receive the secret token.
      const inviteUrl = `${exactOrigin}/invite#${issued.token}`;
      if (asJson) {
        process.stdout.write(
          JSON.stringify({
            id: issued.id,
            url: inviteUrl,
            origin: exactOrigin,
            label: issued.label,
            createdAt: issued.createdAt,
            expiresAt: issued.expiresAt,
            expiresInSeconds: Math.round(ttlMs / 1000),
            storePath: store.filePath,
          }) + '\n',
        );
      } else {
        process.stdout.write(`${inviteUrl}\n`);
        process.stderr.write(
          `[invite] id=${issued.id} expires=${issued.expiresAt} (${Math.round(ttlMs / 1000)}s) store=${store.filePath} (mode 0600, hash-only)\n` +
            `[invite] One-time link shown ONCE above and NOT saved in plaintext. Share privately.\n`,
        );
      }
      return 0;
    }

    if (subcommand === 'list') {
      const rows = store.list();
      if (asJson) {
        process.stdout.write(JSON.stringify({ invites: rows, storePath: store.filePath }) + '\n');
      } else if (rows.length === 0) {
        process.stdout.write('No owner invitations found.\n');
      } else {
        for (const r of rows) {
          process.stdout.write(
            `${r.id}  status=${r.status}  expires=${r.expiresAt}${r.label ? `  label=${r.label}` : ''}${r.consumedAt ? `  consumed=${r.consumedAt}` : ''}${r.revokedAt ? `  revoked=${r.revokedAt}` : ''}\n`,
          );
        }
      }
      return 0;
    }

    if (subcommand === 'revoke') {
      if (revokeAll) {
        const count = store.revokeAllPending();
        if (asJson) process.stdout.write(JSON.stringify({ ok: true, revoked: count }) + '\n');
        else process.stdout.write(`Revoked ${count} pending invitation(s).\n`);
        return 0;
      }
      const targetId = positional[0];
      if (!targetId) throw new Error('specify an invite id to revoke, or pass --all');
      const ok = store.revoke(targetId);
      if (asJson) process.stdout.write(JSON.stringify({ ok, id: targetId }) + '\n');
      else process.stdout.write(ok ? `Revoked ${targetId}.\n` : `No pending invitation with id ${targetId}.\n`);
      return ok ? 0 : 1;
    }

    if (subcommand === 'prune') {
      const removed = store.prune();
      if (asJson) process.stdout.write(JSON.stringify({ ok: true, removed }) + '\n');
      else process.stdout.write(`Pruned ${removed} inactive invitation(s).\n`);
      return 0;
    }

    throw new Error(`unknown subcommand "${subcommand}" (expected create | list | revoke | prune)`);
  } finally {
    store.close();
  }
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntry) {
  try {
    process.exitCode = runInviteCli(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  }
}
