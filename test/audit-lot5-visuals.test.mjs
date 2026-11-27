import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';

function transpileEsm(relPath) {
  const src = fs.readFileSync(path.resolve(relPath), 'utf8');
  return ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
  }).outputText;
}

test('Lot 5 (BUG-10): episode.tsx renders epSubScrim ONLY on frames with an active subtitle cue', async () => {
  const epSrc = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/episode.tsx'), 'utf8');
  assert.doesNotMatch(
    epSrc,
    /hasSubtitles=\{Boolean\(tl\.subtitles\?\.length\)\}/,
    'episode.tsx must not pass permanent hasSubtitles={Boolean(tl.subtitles?.length)} when no cue is active at frame f',
  );
  assert.match(
    epSrc,
    /tl\.subtitles\?\.some\(\(c\)\s*=>\s*f\s*>=\s*c\.a\s*&&\s*f\s*<\s*c\.b\)/,
    'episode.tsx must gate bottom scrim on whether a subtitle cue is active at frame f',
  );
});

test('Lot 5 (BUG-13 & BUG-14): subtitles.tsx never switches active word to italic and keeps long scaled words inside frame width', async () => {
  const subSrc = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/subtitles.tsx'), 'utf8');
  assert.doesNotMatch(subSrc, /fontStyle:\s*sem\s*\?\s*'italic'/, 'active subtitle word must not switch to italic (prevents horizontal jitter)');

  // Execute real <Subtitles> component with a lightweight pure-JS React.createElement stub (no React dependency needed in app root)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot5-sub-'));
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }));
    fs.mkdirSync(path.join(dir, 'engine'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'react-stub.mjs'),
      `export default { createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat() }) };\n`,
    );
    fs.writeFileSync(
      path.join(dir, 'studio.config.mjs'),
      `export const STUDIO = { width: 1080, height: 1920, aspect: '9:16', fps: 30 };\n`,
    );
    const subJs = transpileEsm('engine-overlay/files/src/engine/subtitles.tsx')
      .replace(/from ['"]react['"]/, `from '../react-stub.mjs'`)
      .replace(/from ['"]\.\.\/studio\.config['"]/, `from '../studio.config.mjs'`);
    const subModPath = path.join(dir, 'engine', 'subtitles.mjs');
    fs.writeFileSync(subModPath, subJs);
    const { Subtitles } = await import(`file://${subModPath}`);

    // 1. Active word renders with fontStyle: 'normal' (never italic)
    const tl = {
      subtitles: [
        {
          a: 10,
          b: 40,
          words: [{ w: 'ANTICONDITIONNELLEMENT', a: 10, b: 40 }],
        },
      ],
    };
    const tree = Subtitles({ tl, f: 20 });
    assert.ok(tree && tree.props && tree.props.style, 'active cue renders element tree');
    const span = tree.children[0];
    assert.equal(span.props.style.fontStyle, 'normal', `active word must keep fontStyle: normal (got ${span.props.style.fontStyle})`);

    // 2. Long 22-char word fontSize accounts for active scale & stays inside 9:16 usable width (<= 950px)
    const fsPx = Number(tree.props.style.fontSize);
    assert.ok(fsPx > 0, `expected positive fontSize, got ${fsPx}`);
    const scaleMatch = /scale\(([\d.]+)\)/.exec(String(span.props.style.transform ?? ''));
    const scale = scaleMatch ? Number(scaleMatch[1]) : 1.0;
    const estWidth = 22 * fsPx * (0.64 + 0.015) * scale;
    assert.ok(
      estWidth <= 1080 * 0.88,
      `scaled 22-char word width (${estWidth.toFixed(1)}px at fs=${fsPx}px, scale=${scale}) must stay within 9:16 usable width (${(1080 * 0.88).toFixed(1)}px)`,
    );

    // 3. No markup on frames without active subtitle
    assert.equal(Subtitles({ tl, f: 5 }), null, 'no subtitle element outside cue bounds');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Lot 5 (BUG-11): stage.tsx keeps a second dialogue character sharp in medium shots while still blurring true near-lens foreground', async () => {
  const stageSrc = fs.readFileSync(path.resolve('engine-overlay/files/src/engine/stage.tsx'), 'utf8');
  // Extract the signed > 0 branch thresholds and evaluate them directly
  const mBlock = /else if \(signed > 0\)\s*\{([\s\S]*?)\n\s*\}/.exec(stageSrc);
  assert.ok(mBlock, 'expected foreground signed > 0 DOF block in stage.tsx');
  const thresholds = [...mBlock[1].matchAll(/signed > ([\d.]+)/g)].map((m) => Number(m[1]));
  assert.ok(thresholds.length >= 2, `expected progressive foreground thresholds, got ${JSON.stringify(thresholds)}`);
  const lowestFgBlur = Math.min(...thresholds);
  assert.ok(
    lowestFgBlur >= 0.22,
    `lowest foreground blur threshold (${lowestFgBlur}) must be >= 0.22 so a second dialogue character in a medium shot stays sharp`,
  );
  const highestFgBlur = Math.max(...thresholds);
  assert.ok(
    highestFgBlur <= 0.55,
    `true near-lens foreground amorces (signed ~ 0.5) must still receive strong optical blur (highest threshold=${highestFgBlur})`,
  );
});
