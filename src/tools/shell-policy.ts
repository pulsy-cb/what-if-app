import path from 'node:path';
import { hasShellMetachars, splitCommand } from './exec.js';

/** Studio/skill Python script basenames explicitly permitted through the shell tool. */
export const ALLOWED_STUDIO_PY_SCRIPTS = new Set([
  'plan.py',
  'board.py',
  'mixcheck.py',
  'shotlist.py',
  'board_sheets.py',
]);

/** Studio/skill Node script basenames explicitly permitted through the shell tool. */
export const ALLOWED_STUDIO_JS_SCRIPTS = new Set([
  'stills.mjs',
]);

const PROTECTED_WRITE_TARGET_RE =
  /^(?:\.\/)?(?:scripts\/|src\/(?:engine|exports)\/|package(?:-lock)?\.json$|\.git\/|out\/[^/]+\/(?:review\.json|\.review-pack\.json|DEFAUTS-NON-CORRIGES\.md|opening\/|sheets\/opening\.json)$)/i;

const SAFE_FFMPEG_MEDIA_EXT_RE = /\.(?:wav|mp3|mp4|mkv|mov|webm|m4a|aac|flac|ogg|png|jpe?g|webp|gif|srt|vtt)$/i;

/** Command prefixes the agent may run. Everything else is refused: this is the shell sandbox of the app. */
export const ALLOWED_PREFIXES: { re: RegExp; note: string }[] = [
  { re: /^npx remotion (still|bundle|compositions|versions)(?:\s|$)/, note: 'remotion' },
  { re: /^npx tsc(?:\s|$)/, note: 'typecheck' },
  { re: /^npx eslint(?:\s|$)/, note: 'lint' },
  { re: /^node scripts\/[\w.-]+\.mjs(?:\s|$)/, note: 'skill node script' },
  { re: /^python3? scripts\/[\w.-]+\.py(?:\s|$)/, note: 'skill python script' },
  { re: /^python3? \/skill\/scripts\/[\w.-]+\.py(?:\s|$)/, note: 'skill python script (container /skill)' },
  { re: /^npm (install|ci|run (build|typecheck|lint))(?:\s|$)/, note: 'npm (ask policy)' },
  { re: /^ffprobe(?:\s|$)/, note: 'probe' },
  { re: /^ffmpeg(?:\s|$)/, note: 'audio/video' },
  { re: /^git (status|diff|log|show|add|commit|restore|checkout|branch|stash|rev-parse)(?:\s|$)/, note: 'git' },
  { re: /^ls(?:\s|$)/, note: 'list' },
  { re: /^cat(?:\s|$)/, note: 'cat' },
  { re: /^find(?:\s|$)/, note: 'find' },
];

export type CommandCheck = { ok: true; note: string } | { ok: false; reason: string };
export type CommandCheckOpts = { skillDir?: string | null };

function isUnsafePathValue(val: string): boolean {
  return (
    val.startsWith('/') ||
    /^(file|https?|ftp|tcp|udp|rtmp|pipe|subfile|concat|crypto|data|tee):/i.test(val) ||
    /(^|[/:=,])\.\.(\/|$)/.test(val) ||
    /(^|[/:=,])\.env(\.|$)/i.test(val) ||
    /(^|[/:=,])\.(?:auth-token|mcp-token|mcp-reviewer-token|verdict-key|owner-invites\.db(?:-[a-z]+)?)$/i.test(val) ||
    /(^|[/:=,])verdicts\.db(?:-[a-z]+)?$/i.test(val) ||
    /(^|[/:=,])\.review-pack\.json$/i.test(val) ||
    /(^|[/:=,])\.(?:review-packs|review-state|locks|render-staging)(\/|$)/i.test(val) ||
    /(^|[/:=,])\.modal\.toml$/i.test(val) ||
    /(^|[/:=,])providers\.json$/i.test(val)
  );
}

function flagAttachedValue(arg: string): string | null {
  const eq = arg.indexOf('=');
  if (eq > 0) return arg.slice(eq + 1);
  // Short flag with attached path/protocol value, e.g. -i/etc/passwd or -o../x
  if (/^-[A-Za-z][^A-Za-z0-9_-]/.test(arg)) return arg.slice(2);
  if (/^-[iIoOf]\S+/.test(arg) && (arg.includes('/') || arg.includes(':') || arg.includes('..'))) return arg.slice(2);
  return null;
}

export function checkCommand(line: string, opts?: CommandCheckOpts): CommandCheck {
  const trimmed = line.trim();
  if (!trimmed) return { ok: false, reason: 'empty command' };
  if (hasShellMetachars(trimmed)) {
    return { ok: false, reason: 'shell metacharacters (; & | < > ` $ ( ) { } [ ] \\ and newlines) are refused: pass a single command' };
  }
  let argv: string[];
  try {
    argv = splitCommand(trimmed);
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
  const cmd = argv[0] ?? '';

  // Prevent accidental 2-hour local CPU video renders or legacy O(N^2) skill scripts via shell
  if (/^npx\s+remotion\s+render\b/.test(trimmed)) {
    return { ok: false, reason: 'local CPU "npx remotion render" is refused in shell — use whatif_run { step: "render" } (Modal GPU + auto-master)' };
  }
  if (/^python3?\s+\S*scripts\/(master|motiongrid|sfx)\.py\b/.test(trimmed)) {
    return { ok: false, reason: 'legacy skill script is refused in shell — use whatif_run { step: "master" | "sfx" | "motiongrid" } instead' };
  }

  // Block dangerous flags on find, npx, remotion, npm, git, python, node, and path escapes on file-reading/writing commands
  if (cmd === 'find' && argv.some((a) => /^-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)(?:=|$)/.test(a))) {
    return { ok: false, reason: 'find with -delete, -exec, or -fprint* is refused' };
  }
  if (cmd === 'python' || cmd === 'python3') {
    const scriptArg = argv[1] ?? '';
    if (!scriptArg || scriptArg.startsWith('-') || scriptArg.includes('..') || /(^|\/)(out|src\/episodes)\//.test(scriptArg)) {
      return { ok: false, reason: `python script "${scriptArg}" is refused: only allowlisted studio/skill scripts/ are allowed` };
    }
    const base = path.posix.basename(scriptArg);
    if (!ALLOWED_STUDIO_PY_SCRIPTS.has(base)) {
      return { ok: false, reason: `python script "${scriptArg}" is refused: only allowlisted studio scripts (${[...ALLOWED_STUDIO_PY_SCRIPTS].join(', ')}) are allowed` };
    }
    const allowedSkillScriptsDir = opts?.skillDir ? `${path.resolve(opts.skillDir).replace(/\/+$/, '')}/scripts/` : null;
    const isRelStudioScript = /^scripts\/[\w.-]+\.py$/.test(scriptArg);
    const isContainerSkillScript = /^\/skill\/scripts\/[\w.-]+\.py$/.test(scriptArg);
    const isConfiguredSkillScript = Boolean(allowedSkillScriptsDir && scriptArg.startsWith(allowedSkillScriptsDir) && !scriptArg.slice(allowedSkillScriptsDir.length).includes('/'));
    if (!isRelStudioScript && !isContainerSkillScript && !isConfiguredSkillScript) {
      return { ok: false, reason: `python script "${scriptArg}" is refused: only studio scripts/ or configured skill scripts/ are allowed` };
    }
    for (const a of argv.slice(2)) {
      if (isUnsafePathValue(a)) return { ok: false, reason: `argument "${a}" is refused by shell security policy` };
    }
    return { ok: true, note: 'skill python script' };
  }
  if (cmd === 'node') {
    const scriptArg = argv[1] ?? '';
    const base = path.posix.basename(scriptArg);
    if (!/^scripts\/[\w.-]+\.mjs$/.test(scriptArg) || scriptArg.includes('..') || !ALLOWED_STUDIO_JS_SCRIPTS.has(base)) {
      return { ok: false, reason: `node script "${scriptArg}" is refused: only allowlisted studio scripts (${[...ALLOWED_STUDIO_JS_SCRIPTS].join(', ')}) are allowed` };
    }
    for (const a of argv.slice(2)) {
      if (isUnsafePathValue(a)) return { ok: false, reason: `argument "${a}" is refused by shell security policy` };
    }
  }
  if (cmd === 'npx' && argv[1] === 'remotion') {
    const sub = argv[2] ?? '';
    if (!['still', 'bundle', 'compositions', 'versions'].includes(sub)) {
      return { ok: false, reason: `remotion subcommand "${sub}" is refused in shell` };
    }
    for (const a of argv.slice(3)) {
      if (
        /^(-c|--config|--env-file|--browser-executable|--webpack-override|--chrome-mode|--public-dir)(?:=|$)/.test(a) ||
        isUnsafePathValue(a)
      ) {
        return { ok: false, reason: `dangerous remotion argument "${a}" is refused` };
      }
      const attached = flagAttachedValue(a);
      if (attached && isUnsafePathValue(attached)) {
        return { ok: false, reason: `dangerous remotion argument "${a}" is refused` };
      }
    }
  }
  if (cmd === 'npx' && argv[1] === 'tsc') {
    const rest = argv.slice(2);
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i]!;
      if (/^(-b|--build|-w|--watch|-c|--config|--plugins|--outDir|--outFile|-o|--output|--tsBuildInfoFile|--emitDeclarationOnly|--declaration)(?:=|$)/.test(a)) {
        return { ok: false, reason: `dangerous tsc flag "${a}" is refused (read-only typecheck only)` };
      }
      if (a === '-p' || a === '--project') {
        const next = rest[i + 1] ?? '';
        if (next !== 'tsconfig.json' && next !== './tsconfig.json') {
          return { ok: false, reason: `custom tsc project "${next}" is refused (only root tsconfig.json is allowed)` };
        }
        i++;
        continue;
      }
      if (/^(?:-p|--project)=/.test(a)) {
        const val = a.slice(a.indexOf('=') + 1);
        if (val !== 'tsconfig.json' && val !== './tsconfig.json') {
          return { ok: false, reason: `custom tsc project "${val}" is refused (only root tsconfig.json is allowed)` };
        }
        continue;
      }
      if (isUnsafePathValue(a)) {
        return { ok: false, reason: `unsafe tsc argument "${a}" is refused` };
      }
    }
  }
  if (cmd === 'npx' && argv[1] === 'eslint') {
    if (
      argv
        .slice(2)
        .some(
          (a) =>
            /^(-c|--config|--rulesdir|--plugin|--parser|--formatter|--resolve-plugins-relative-to|--outDir|--outFile|-o|--output|--output-file|--fix|--fix-dry-run|--env-file)(?:=|$)/.test(a) ||
            isUnsafePathValue(a),
        )
    ) {
      return { ok: false, reason: 'dangerous eslint flag refused (custom config/plugin/parser/formatter/output/fix is not allowed)' };
    }
  }
  if (cmd === 'npm') {
    const sub = argv[1] ?? '';
    if (sub === 'install' || sub === 'ci') {
      const allowedInstallFlags = new Set(['--include=dev', '--no-audit', '--no-fund', '--ignore-scripts', '--prefer-offline', '--silent', '--quiet']);
      for (const a of argv.slice(2)) {
        if (!allowedInstallFlags.has(a)) {
          return { ok: false, reason: `npm ${sub} argument "${a}" is refused (arbitrary packages and config overrides are not allowed)` };
        }
      }
    } else if (sub === 'run') {
      if (!['build', 'typecheck', 'lint'].includes(argv[2] ?? '') || argv.length > 3) {
        return { ok: false, reason: 'npm run only allows build, typecheck, or lint without extra arguments' };
      }
    }
  }
  if (cmd === 'git') {
    if (
      argv.slice(1).some((a) =>
        /^-c(?:$|.+)/.test(a) ||
        /^(--config-env|--exec-path|--git-dir|--work-tree|--output|--ext-diff|--textconv|--upload-pack|--receive-pack|--no-index|--paginate)(?:=|$)/.test(a) ||
        isUnsafePathValue(a),
      )
    ) {
      return { ok: false, reason: 'git config/output overrides and sensitive or out-of-project paths are refused' };
    }
  }
  if (cmd === 'ffmpeg') {
    const rest = argv.slice(1);
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i]!;
      if (/^-(filter_script(?::\w+)?|filter_complex_script|report|vstats_file|passlogfile|sdp_file|dump_attachment(?::\w+)?)(?:=|$)/.test(arg)) {
        return { ok: false, reason: `dangerous ffmpeg flag "${arg}" is refused` };
      }
      if (arg.startsWith('-')) {
        const attached = flagAttachedValue(arg);
        if (attached && (isUnsafePathValue(attached) || PROTECTED_WRITE_TARGET_RE.test(attached))) {
          return { ok: false, reason: `ffmpeg argument "${arg}" is refused by security policy` };
        }
        continue;
      }
      if (isUnsafePathValue(arg) || /\b(?:movie|amovie)\s*=\s*(?:\/|\.\.)/i.test(arg) || PROTECTED_WRITE_TARGET_RE.test(arg)) {
        return { ok: false, reason: `ffmpeg path "${arg}" is refused by security policy` };
      }
      // Final positional argument (output file, unless '-' for null sink) must be a media file inside the project
      if (i === rest.length - 1 && arg !== '-' && !SAFE_FFMPEG_MEDIA_EXT_RE.test(arg)) {
        return { ok: false, reason: `ffmpeg output "${arg}" must use a media file extension (or "-" for null sink)` };
      }
    }
  }
  if (cmd === 'cat' || cmd === 'ls' || cmd === 'find' || cmd === 'ffprobe') {
    for (const arg of argv.slice(1)) {
      if (arg.startsWith('-')) {
        const attached = flagAttachedValue(arg);
        if (attached && isUnsafePathValue(attached)) {
          return { ok: false, reason: `argument "${arg}" must stay inside the project folder (no absolute paths, protocols, .., .env, .mcp-token, .review-pack.json, or providers.json)` };
        }
        continue;
      }
      if (isUnsafePathValue(arg) || /\b(?:movie|amovie)\s*=\s*(?:\/|\.\.)/i.test(arg)) {
        return { ok: false, reason: `argument "${arg}" must stay inside the project folder (no absolute paths, protocols, .., .env, .mcp-token, .review-pack.json, or providers.json)` };
      }
    }
  }

  for (const p of ALLOWED_PREFIXES) if (p.re.test(trimmed)) return { ok: true, note: p.note };
  return { ok: false, reason: 'command not in the allowlist; add it in src/tools/shell-policy.ts if it is legitimate' };
}
