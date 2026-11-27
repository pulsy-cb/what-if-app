import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The engine comes from the external skill and every project keeps its own (diverging) copy. This applies the
 * improvements the app owns (engine-overlay/) on top of a project's src/engine: files are added or replaced, small
 * edits are idempotent text patches located by an anchor. A patch whose anchor is missing changes nothing and says so.
 */
const OVERLAY_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'engine-overlay');

/** One edit inside a patch group: insert after an anchor, or replace an exact text a known number of times. */
type Op =
  | { kind: 'after'; anchor: string; insert: string }
  | { kind: 'replace'; find: string; replace: string; count: number };

/**
 * Edits to one file, applied all together or not at all: if any anchor is missing (the engine copy differs), nothing
 * in the group is written and the reason is reported. `marker` is text that is present once the group has been applied.
 */
type PatchGroup = { file: string; marker: string; ops: Op[]; optional?: boolean };

const PATCHES: PatchGroup[] = [
  {
    // a tall 9:16 frame reaches below the room's near plane: keep the floor darkening there (no light band)
    file: 'src/engine/furnish.tsx',
    marker: 'below the near plane (only a tall 9:16 frame reaches it)',
    ops: [
      {
        kind: 'after',
        anchor: "      <polygon points={Q([[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]])} fill={`url(#${id}F)`} />\n",
        insert:
          "      {/* below the near plane (only a tall 9:16 frame reaches it) the floor keeps the same darkening, no light band */}\n" +
          "      <rect x={-1500} y={r.P(0, 1, 1).y} width={5000} height={2200} fill={`url(#${id}F)`} />\n",
      },
    ],
  },
  {
    // views of the character: profile, three-quarter and back heads (views.tsx), a back jacket, and a body width that
    // comes back to full when the character turns away (yaw 2). Front view is untouched.
    file: 'src/engine/rig.tsx',
    marker: '<ViewHead pose={pose}',
    ops: [
      { kind: 'after', anchor: "import React from 'react';\n", insert: "import { ViewHead, ViewTorso, foldYaw } from './views';\n" },
      { kind: 'replace', find: '          {torso}\n', replace: '          <ViewTorso pose={pose} L={L} torso={torso} />\n', count: 1 },
      {
        kind: 'replace',
        find: '          {head}\n          {children}\n',
        replace: '          <ViewHead pose={pose} L={L} head={head} headGear={headGear} />\n          {children}\n',
        count: 1,
      },
      {
        kind: 'replace',
        find: 'export const turnWidth = (yaw: number) => 1 - 0.4 * Math.min(1, Math.abs(yaw));',
        replace: 'export const turnWidth = (yaw: number) => 1 - 0.4 * Math.min(1, foldYaw(yaw));',
        count: 1,
      },
      {
        kind: 'replace',
        find: 'export const limbSpread = (yaw: number) => 1 - 0.85 * Math.min(1, Math.abs(yaw));',
        replace: 'export const limbSpread = (yaw: number) => 1 - 0.85 * Math.min(1, foldYaw(yaw));',
        count: 1,
      },
      { kind: 'replace', find: 'pose.yaw * 6', replace: 'Math.sign(pose.yaw) * foldYaw(pose.yaw) * 6', count: 4 },
    ],
  },
  {
    file: 'src/engine/index.ts',
    marker: "export * from './pieces';",
    ops: [{ kind: 'after', anchor: "export * from './furnish';\n", insert: "export * from './pieces';\n" }],
  },
  {
    file: 'src/engine/index.ts',
    marker: "export * from './stage';",
    ops: [{ kind: 'after', anchor: "export * from './furnish';\n", insert: "export * from './stage';\n" }],
  },
  {
    file: 'src/engine/index.ts',
    marker: "export * from './person';",
    ops: [{ kind: 'after', anchor: "export * from './furnish';\n", insert: "export * from './person';\n" }],
  },
  {
    file: 'src/engine/index.ts',
    marker: "export * from './cast';",
    ops: [{ kind: 'after', anchor: "export * from './furnish';\n", insert: "export * from './cast';\n" }],
  },
  {
    file: 'src/engine/index.ts',
    marker: "export * from './actions';",
    ops: [{ kind: 'after', anchor: "export * from './furnish';\n", insert: "export * from './actions';\n" }],
  },
  {
    file: 'src/engine/index.ts',
    marker: "export * from './rooms';",
    ops: [{ kind: 'after', anchor: "export * from './furnish';\n", insert: "export * from './rooms';\n" }],
  },
  {
    file: 'src/engine/index.ts',
    marker: "export * from './shot';",
    ops: [{ kind: 'after', anchor: "export * from './furnish';\n", insert: "export * from './shot';\n" }],
  },
  {
    file: 'src/engine/index.ts',
    marker: "export * from './accents';",
    ops: [{ kind: 'after', anchor: "export * from './furnish';\n", insert: "export * from './accents';\n" }],
  },
  {
    file: 'src/engine/index.ts',
    marker: "export * from './subtitles';",
    ops: [{ kind: 'after', anchor: "export * from './furnish';\n", insert: "export * from './subtitles';\n" }],
  },
  {
    file: 'src/engine/index.ts',
    marker: "export * from './views';",
    ops: [{ kind: 'after', anchor: "export * from './rig';\n", insert: "export * from './views';\n" }],
  },
  {
    file: 'src/engine/index.ts',
    marker: "export * from './theme';",
    optional: true,
    ops: [{ kind: 'after', anchor: "export * from './ui';\n", insert: "export * from './theme';\n" }],
  },
  {
    // DA 1 refined cinematic rim-light filters (crisp single-edge directional rim without glowing ghost halo)
    file: 'src/engine/kit.tsx',
    marker: 'floodColor="#FFD89B" floodOpacity={0.52}',
    optional: true,
    ops: [
      {
        kind: 'replace',
        find:
          '      <feDropShadow dx={4} dy={-1} stdDeviation={1.8} floodColor={D.rim} floodOpacity={1} />\n' +
          '      <feDropShadow dx={0} dy={0} stdDeviation={14} floodColor="#FF9A4A" floodOpacity={0.35} />',
        replace:
          '      <feDropShadow dx={2.2} dy={-0.8} stdDeviation={0.55} floodColor="#FFD89B" floodOpacity={0.52} />',
        count: 1,
      },
      {
        kind: 'replace',
        find:
          '      <feDropShadow dx={-4} dy={-1} stdDeviation={1.8} floodColor={D.rim} floodOpacity={1} />\n' +
          '      <feDropShadow dx={0} dy={0} stdDeviation={14} floodColor="#FF9A4A" floodOpacity={0.35} />',
        replace:
          '      <feDropShadow dx={-2.2} dy={-0.8} stdDeviation={0.55} floodColor="#FFD89B" floodOpacity={0.52} />',
        count: 1,
      },
      {
        kind: 'replace',
        find:
          '      <feDropShadow dx={4} dy={-1} stdDeviation={1.8} floodColor={N.rim} floodOpacity={1} />\n' +
          '      <feDropShadow dx={0} dy={0} stdDeviation={14} floodColor="#6A8CFF" floodOpacity={0.3} />',
        replace:
          '      <feDropShadow dx={2.2} dy={-0.8} stdDeviation={0.55} floodColor="#B8D4FF" floodOpacity={0.48} />',
        count: 1,
      },
      {
        kind: 'replace',
        find:
          '      <feDropShadow dx={-4} dy={-1} stdDeviation={1.8} floodColor={N.rim} floodOpacity={1} />\n' +
          '      <feDropShadow dx={0} dy={0} stdDeviation={14} floodColor="#6A8CFF" floodOpacity={0.3} />',
        replace:
          '      <feDropShadow dx={-2.2} dy={-0.8} stdDeviation={0.55} floodColor="#B8D4FF" floodOpacity={0.48} />',
        count: 1,
      },
    ],
  },
  {
    // Upgrade projects previously patched with the earlier soft-halo rim filter
    file: 'src/engine/kit.tsx',
    marker: 'floodColor="#FFD89B" floodOpacity={0.52}',
    optional: true,
    ops: [
      {
        kind: 'replace',
        find:
          '      <feDropShadow dx={3} dy={-1} stdDeviation={1.3} floodColor="#FFE4AC" floodOpacity={0.85} />\n' +
          '      <feDropShadow dx={0} dy={0} stdDeviation={10} floodColor="#FFDFA8" floodOpacity={0.18} />',
        replace:
          '      <feDropShadow dx={2.2} dy={-0.8} stdDeviation={0.55} floodColor="#FFD89B" floodOpacity={0.52} />',
        count: 1,
      },
      {
        kind: 'replace',
        find:
          '      <feDropShadow dx={-3} dy={-1} stdDeviation={1.3} floodColor="#FFE4AC" floodOpacity={0.85} />\n' +
          '      <feDropShadow dx={0} dy={0} stdDeviation={10} floodColor="#FFDFA8" floodOpacity={0.18} />',
        replace:
          '      <feDropShadow dx={-2.2} dy={-0.8} stdDeviation={0.55} floodColor="#FFD89B" floodOpacity={0.52} />',
        count: 1,
      },
      {
        kind: 'replace',
        find:
          '      <feDropShadow dx={3} dy={-1} stdDeviation={1.3} floodColor="#BFD6FF" floodOpacity={0.82} />\n' +
          '      <feDropShadow dx={0} dy={0} stdDeviation={10} floodColor="#7DA2FF" floodOpacity={0.18} />',
        replace:
          '      <feDropShadow dx={2.2} dy={-0.8} stdDeviation={0.55} floodColor="#B8D4FF" floodOpacity={0.48} />',
        count: 1,
      },
      {
        kind: 'replace',
        find:
          '      <feDropShadow dx={-3} dy={-1} stdDeviation={1.3} floodColor="#BFD6FF" floodOpacity={0.82} />\n' +
          '      <feDropShadow dx={0} dy={0} stdDeviation={10} floodColor="#7DA2FF" floodOpacity={0.18} />',
        replace:
          '      <feDropShadow dx={-2.2} dy={-0.8} stdDeviation={0.55} floodColor="#B8D4FF" floodOpacity={0.48} />',
        count: 1,
      },
    ],
  },
];

/** The edited text, or the reason the group cannot be applied to this engine copy. */
function applyGroup(src: string, g: PatchGroup): { out: string } | { error: string } {
  let out = src;
  for (const op of g.ops) {
    if (op.kind === 'after') {
      if (out.split(op.anchor).length !== 2) return { error: `anchor not found exactly once: ${JSON.stringify(op.anchor.trim().slice(0, 60))}` };
      out = out.replace(op.anchor, op.anchor + op.insert);
    } else {
      const n = out.split(op.find).length - 1;
      if (n !== op.count) return { error: `expected ${op.count} x ${JSON.stringify(op.find.trim().slice(0, 50))}, found ${n}` };
      out = out.split(op.find).join(op.replace);
    }
  }
  return { out };
}

export type OverlayReport = {
  added: string[];
  replaced: string[];
  identical: string[];
  patched: string[];
  skipped: { file: string; reason: string }[];
  backupDir?: string;
};

function listFiles(dir: string, base = dir): string[] {
  if (!fs.existsSync(dir)) return [];
  // hidden files (.DS_Store from macOS) are not part of the engine
  return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => !e.name.startsWith('.')).flatMap((e) => {
    const abs = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(abs, base) : [path.relative(base, abs).split(path.sep).join('/')];
  });
}

/** Apply (or, with dryRun, only report) the overlay on a project. Safe to run twice: the second run changes nothing.
 *  When not dryRun, any existing file that is about to be replaced or patched is backed up first under
 *  `.whatif/engine-backups/<timestamp>/` so previous engine versions are always preserved. */
export function applyEngineOverlay(projectRoot: string, opts: { dryRun?: boolean; overlayDir?: string } = {}): OverlayReport {
  const overlay = opts.overlayDir ?? OVERLAY_DIR;
  const report: OverlayReport = { added: [], replaced: [], identical: [], patched: [], skipped: [] };
  if (!fs.existsSync(path.join(projectRoot, 'src', 'engine'))) {
    report.skipped.push({ file: 'src/engine', reason: 'the project has no engine to overlay' });
    return report;
  }

  let backupRel: string | undefined;
  const backedUp = new Set<string>();
  const ensureBackup = (rel: string, absTarget: string) => {
    if (opts.dryRun || backedUp.has(rel) || !fs.existsSync(absTarget)) return;
    if (!backupRel) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      backupRel = path.posix.join('.whatif', 'engine-backups', stamp);
      report.backupDir = backupRel;
    }
    const dst = path.join(projectRoot, backupRel, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(absTarget, dst);
    backedUp.add(rel);
  };

  for (const rel of listFiles(path.join(overlay, 'files'))) {
    const from = path.join(overlay, 'files', rel);
    const to = path.join(projectRoot, rel);
    const existed = fs.existsSync(to);
    if (!existed) report.added.push(rel);
    else if (fs.readFileSync(from).equals(fs.readFileSync(to))) {
      report.identical.push(rel);
      continue;
    } else report.replaced.push(rel);
    if (!opts.dryRun) {
      if (existed) ensureBackup(rel, to);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
    }
  }

  for (const g of PATCHES) {
    const target = path.join(projectRoot, g.file);
    if (!fs.existsSync(target)) {
      if (!g.optional) report.skipped.push({ file: g.file, reason: 'file not found' });
      continue;
    }
    const src = fs.readFileSync(target, 'utf8');
    if (src.includes(g.marker)) {
      report.identical.push(g.file);
      continue;
    }
    const res = applyGroup(src, g);
    if ('error' in res) {
      if (!g.optional) report.skipped.push({ file: g.file, reason: `${res.error} (this engine copy differs): nothing in this file was changed` });
      continue;
    }
    if (!report.patched.includes(g.file)) report.patched.push(g.file);
    if (!opts.dryRun) {
      ensureBackup(g.file, target);
      fs.writeFileSync(target, res.out, 'utf8');
    }
  }
  return report;
}

export function overlaySummary(r: OverlayReport, applied: boolean): string {
  const verb = applied ? '' : 'would be ';
  const parts = [
    r.added.length ? `${verb}added: ${r.added.join(', ')}` : '',
    r.replaced.length ? `${verb}replaced: ${r.replaced.join(', ')}` : '',
    r.patched.length ? `${verb}patched: ${r.patched.join(', ')}` : '',
    r.backupDir ? `backup: ${r.backupDir}` : '',
    r.skipped.length ? `skipped: ${r.skipped.map((s) => `${s.file} (${s.reason})`).join('; ')}` : '',
  ].filter(Boolean);
  return parts.length ? `engine overlay: ${parts.join(' | ')}` : 'engine overlay: already up to date';
}
