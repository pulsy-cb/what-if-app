#!/usr/bin/env node
/**
 * Render a 5-orientation (front, 3/4-L, 3/4-R, profile, back) pose sheet across key gestures directly from
 * engine-overlay/files/src/engine/person.tsx + actions.ts + cast.ts into an SVG (and PNG if rsvg-convert/inkscape/ffmpeg exists).
 * Usage: node scripts/pose-sheet.mjs [out.svg]
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const engDir = path.resolve('engine-overlay/files/src/engine');
const outSvg = path.resolve(process.argv[2] || 'out-pose-sheet.svg');

const transpile = (file) =>
  ts.transpileModule(fs.readFileSync(path.join(engDir, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;

// Minimal deterministic React-to-SVG-string serializer (no external react-dom dependency needed)
const FRAG = Symbol('Fragment');
const h = (type, props, ...children) => ({ type, props: { ...(props || {}), children: children.flat(Infinity) } });
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ATTR_MAP = {
  strokeWidth: 'stroke-width', strokeLinecap: 'stroke-linecap', strokeLinejoin: 'stroke-linejoin',
  fillOpacity: 'fill-opacity', strokeOpacity: 'stroke-opacity', textAnchor: 'text-anchor',
  fontSize: 'font-size', fontWeight: 'font-weight', fontFamily: 'font-family',
};
const renderNode = (n) => {
  if (n == null || n === false || n === true) return '';
  if (typeof n === 'string' || typeof n === 'number') return esc(n);
  if (Array.isArray(n)) return n.map(renderNode).join('');
  if (n.type === FRAG) return renderNode(n.props?.children);
  if (typeof n.type === 'function') return renderNode(n.type(n.props || {}));
  const attrs = Object.entries(n.props || {})
    .filter(([k, v]) => k !== 'children' && k !== 'key' && v !== undefined && v !== null && v !== false)
    .map(([k, v]) => `${ATTR_MAP[k] || k}="${esc(v)}"`)
    .join(' ');
  const inner = renderNode(n.props?.children);
  return inner ? `<${n.type}${attrs ? ' ' + attrs : ''}>${inner}</${n.type}>` : `<${n.type}${attrs ? ' ' + attrs : ''} />`;
};

const cache = {};
const load = (name) => {
  if (cache[name]) return cache[name];
  const mod = { exports: {} };
  cache[name] = mod.exports;
  const file = ['person', 'views', 'hair', 'face-parts', 'wardrobe'].includes(name) ? `${name}.tsx` : `${name}.ts`;
  new Function('exports', 'require', 'module', transpile(file))(
    mod.exports,
    (id) => {
      if (id === 'react') return { default: { createElement: h, Fragment: FRAG }, createElement: h, Fragment: FRAG };
      if (id === './rig') return { C: {}, LOOKS: { pipHood: {} }, basePose: () => ({}) };
      if (id.startsWith('./')) return load(id.slice(2));
      throw new Error(`unexpected import ${id}`);
    },
    mod,
  );
  return mod.exports;
};

const { Person, BODIES } = load('person');
const LEGS = BODIES.adult.thigh + BODIES.adult.shin + 6;
const { gesture } = load('actions');
const { cast } = load('cast');

const CHAR = cast({ seed: 'prof-test', body: 'adult', hair: 'high-bun', outfit: ['shirt:coral', 'pants:teal', 'sneakers:white'] });
const GESTURES = ['idle', 'point', 'talk', 'shrug', 'open-arms', 'cross-arms', 'hands-hips', 'facepalm'];
const VIEWS = [
  { label: 'front (0)', yaw: 0 },
  { label: '3/4-L (-0.45)', yaw: -0.45 },
  { label: '3/4-R (+0.45)', yaw: 0.45 },
  { label: 'profile (+1)', yaw: 1 },
  { label: 'back (+2)', yaw: 2 },
];

const cellW = 240, cellH = 260, padTop = 44, padLeft = 120;
const W = padLeft + VIEWS.length * cellW;
const H = padTop + GESTURES.length * cellH;
const base = {
  x: 0, y: 0, scale: 0.56, facing: 1, tilt: 0, spin: 0, headTilt: 0, squash: 0, sway: 0,
  expr: 'neutral', blink: 0, look: 0, glasses: 0, handL: 'open', handR: 'open',
  armL: { a: 14, b: 12 }, armR: { a: 14, b: 12 }, legL: { a: 5, b: 0 }, legR: { a: -5, b: 0 },
};

const parts = [
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
  `<rect width="${W}" height="${H}" fill="#F4F1EA" />`,
];
VIEWS.forEach((v, ci) => {
  const cx = padLeft + ci * cellW + cellW / 2;
  parts.push(`<text x="${cx}" y="28" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="700" fill="#2C2028">${esc(v.label)}</text>`);
});
GESTURES.forEach((g, ri) => {
  const ry = padTop + ri * cellH;
  parts.push(`<line x1="0" y1="${ry}" x2="${W}" y2="${ry}" stroke="#DDD5C7" stroke-width="1" />`);
  parts.push(`<text x="16" y="${ry + cellH / 2}" font-family="monospace" font-size="15" font-weight="700" fill="#2C2028">${esc(g)}</text>`);
  VIEWS.forEach((v, ci) => {
    const cx = padLeft + ci * cellW + cellW / 2;
    const cy = ry + cellH * 0.58;
    const bits = gesture(g, 30, { yaw: v.yaw });
    const pose = { ...base, ...bits, x: cx, y: cy, yaw: v.yaw };
    parts.push(`<line x1="${padLeft + ci * cellW}" y1="${ry}" x2="${padLeft + ci * cellW}" y2="${ry + cellH}" stroke="#E5DEC9" stroke-width="1" />`);
    parts.push(`<line x1="${cx - 60}" y1="${cy + LEGS * 0.56}" x2="${cx + 60}" y2="${cy + LEGS * 0.56}" stroke="#C9BFA8" stroke-width="1.5" />`);
    parts.push(renderNode(h(Person, { pose, look: CHAR, shadow: 0.6 })));
  });
});
parts.push('</svg>');

fs.mkdirSync(path.dirname(outSvg), { recursive: true });
fs.writeFileSync(outSvg, parts.join('\n'));
console.log('SVG written:', outSvg);
const outPng = outSvg.replace(/\.svg$/i, '.png');
try {
  execFileSync('rsvg-convert', ['-o', outPng, outSvg], { stdio: 'pipe' });
  console.log('PNG written (rsvg-convert):', outPng);
} catch {
  try {
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', outSvg, outPng], { stdio: 'pipe' });
    console.log('PNG written (ffmpeg):', outPng);
  } catch {
    console.log('PNG conversion skipped (no rsvg-convert/ffmpeg svg decoder)');
  }
}
