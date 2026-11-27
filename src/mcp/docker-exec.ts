#!/usr/bin/env node
/**
 * Zero-downtime helper executed via `docker exec -i what-if-app-studio-1 node /app/dist/mcp/docker-exec.js`
 * when the live container has not yet been restarted onto the HTTP `/api/mcp-tool` build (e.g. while other
 * episodes are actively rendering).
 *
 * Security: `--role reviewer` is NEVER granted on CLI flag or inherited container env alone — the caller MUST
 * explicitly present the matching reviewer token via stdin JSON `authToken`, distinct from the coding token.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../orchestrator/config.js';
import { Db } from '../orchestrator/db.js';
import { Bus } from '../orchestrator/bus.js';
import { ReviewVerdictStore } from '../orchestrator/review-verdicts.js';
import { defaultRegistry } from '../tools/index.js';
import { callMcpTool } from './service.js';

function safeTokenEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function readTokenFile(filePath: string): string {
  try {
    return fs.readFileSync(filePath, 'utf8').trim();
  } catch {
    return '';
  }
}

async function main(): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  const config = loadConfig();
  const db = new Db(config.dbPath);
  const bus = new Bus();
  const registry = defaultRegistry();
  const verdictStore = new ReviewVerdictStore({
    dataRoot: config.dataRoot,
    reviewStateDir: config.reviewStateDir,
    verdictSecret: config.reviewVerdictSecret,
  });

  const argRoleIdx = process.argv.indexOf('--role');
  const argRole = argRoleIdx >= 0 ? String(process.argv[argRoleIdx + 1] ?? '').trim().toLowerCase() : '';
  const envRole = String(process.env.WHATIF_MCP_ROLE ?? '').trim().toLowerCase();
  const wantsReviewer = argRole === 'reviewer' || envRole === 'reviewer';

  try {
    if (wantsReviewer) {
      const expectedRevToken = config.mcpReviewerToken || readTokenFile(path.join(config.dataRoot, '.mcp-reviewer-token'));
      const expectedCodingToken = config.mcpToken || readTokenFile(path.join(config.dataRoot, '.mcp-token'));
      // Caller MUST present authToken explicitly on stdin (never auto-trust container's own WHATIF_MCP_REVIEWER_TOKEN env!)
      const presentedToken = typeof body.authToken === 'string' ? body.authToken.trim() : '';
      const validReviewer =
        Boolean(expectedRevToken) &&
        Boolean(presentedToken) &&
        (!expectedCodingToken || !safeTokenEqual(expectedRevToken, expectedCodingToken)) &&
        safeTokenEqual(presentedToken, expectedRevToken);
      if (!validReviewer) {
        process.stdout.write(
          `\nRESULT_MCP_JSON:${JSON.stringify({
            ok: false,
            summary:
              'REFUSED: docker-exec --role reviewer requires a valid reviewer credential (stdin authToken) distinct from the coding token.',
            dataRoot: config.dataRoot,
          })}\n`,
        );
        return;
      }
    }

    const callerRole = wantsReviewer
      ? 'reviewer'
      : config.allowSharedMcpReview
        ? 'shared-mcp'
        : 'coding-mcp';

    const res = await callMcpTool(
      { db, bus, config, registry, callerRole, verdictStore },
      String(body.name ?? ''),
      body.arguments && typeof body.arguments === 'object' ? (body.arguments as Record<string, unknown>) : {},
    );
    process.stdout.write(`\nRESULT_MCP_JSON:${JSON.stringify({ ...res, dataRoot: config.dataRoot })}\n`);
  } finally {
    try {
      verdictStore.close();
    } catch {
      /* ignore */
    }
    try {
      db.raw.close();
    } catch {
      /* ignore */
    }
  }
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exit(1);
});
