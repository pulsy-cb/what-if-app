#!/usr/bin/env node
/**
 * Render a 360° turntable + full-body 3D posture sheet (sit, walk, crouch, kneel, across-chest IK) directly from
 * engine-overlay/files/src/engine/person.tsx + skeleton3d.ts + actions.ts + cast.ts.
 * Usage: node scripts/turntable-3d.mjs [out.svg]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';

const engDir = path.resolve('engine-overlay/files/src/engine');
const outSvg = path.resolve(process.argv[2] || 'out-turntable-3d.svg');

const transpile = (file) =>
  ts.transpileModule(fs.readFileSync(path.join(engDir, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;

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

const { Person, ikArmOf, BODIES } = load('person');
const LEGS = BODIES.adult.thigh + BODIES.adult.shin + 6;
const { gesture, STANCES, clip } = load('actions');
const { cast } = load('cast');

const CHAR = cast({ seed: 'prof-3d', body: 'adult', hair: 'high-bun', outfit: ['shirt:coral', 'pants:teal', 'sneakers:white'] });
const base = {
  x: 0, y: 0, scale: 0.52, facing: 1, tilt: 0, spin: 0, headTilt: 0, squash: 0, sway: 0,
  expr: 'neutral', blink: 0, look: 0, glasses: 0, handL: 'open', handR: 'open',
  armL: { a: 14, b: 12 }, armR: { a: 14, b: 12 }, legL: { a: 5, b: 0 }, legR: { a: -5, b: 0 },
};

const ROW1 = [-1.5, -1.0, -0.6, -0.3, 0.0, 0.3, 0.6, 1.0, 1.5, 2.0].map((yaw) => ({
  label: `yaw ${yaw >= 0 ? '+' : ''}${yaw.toFixed(1)}`,
  pose: (cx, cy) => ({ ...base, ...gesture('point', 24, { yaw }), x: cx, y: cy, yaw }),
}));

const ROW2 = [
  { label: 'sit front', pose: (cx, cy) => ({ ...base, ...STANCES.sit, ...gesture('talk', 20, { yaw: 0 }), x: cx, y: cy, yaw: 0 }) },
  { label: 'sit 3/4-R', pose: (cx, cy) => ({ ...base, ...STANCES.sit, ...gesture('talk', 20, { yaw: 0.45 }), x: cx, y: cy, yaw: 0.45 }) },
  { label: 'sit profile', pose: (cx, cy) => ({ ...base, ...STANCES.sit, ...gesture('talk', 20, { yaw: 1 }), x: cx, y: cy, yaw: 1 }) },
  { label: 'sit back', pose: (cx, cy) => ({ ...base, ...STANCES.sit, ...gesture('talk', 20, { yaw: 2 }), x: cx, y: cy, yaw: 2 }) },
  { label: 'walk 3/4-L', pose: (cx, cy) => ({ ...base, ...clip('walk', 10, { yaw: -0.45 }), x: cx, y: cy, yaw: -0.45 }) },
  { label: 'walk 3/4-R', pose: (cx, cy) => ({ ...base, ...clip('walk', 10, { yaw: 0.45 }), x: cx, y: cy, yaw: 0.45 }) },
  { label: 'walk profile', pose: (cx, cy) => ({ ...base, ...clip('walk', 10, { yaw: 1 }), x: cx, y: cy, yaw: 1 }) },
  { label: 'crouch 3/4', pose: (cx, cy) => ({ ...base, ...STANCES.crouch, x: cx, y: cy, yaw: 0.45 }) },
  { label: 'kneel profile', pose: (cx, cy) => ({ ...base, ...STANCES.kneel, x: cx, y: cy, yaw: 1 }) },
  {
    label: 'IK across',
    pose: (cx, cy) => {
      const p0 = { ...base, x: cx, y: cy, yaw: 0 };
      const target = { x: cx - 34, y: cy - 42 };
      return { ...p0, armR: ikArmOf(p0, target, 'R', BODIES.adult), _target: target };
    },
  },
];

const cellW = 190, cellH = 260, padTop = 44;
const W = ROW1.length * cellW;
const H = padTop + 2 * cellH + 36;
const parts = [
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
  `<rect width="${W}" height="${H}" fill="#F4F1EA" />`,
  `<text x="16" y="28" font-family="sans-serif" font-size="16" font-weight="700" fill="#2C2028">1. Rotation 360° continue (point) — z-sorting 3D automatique</text>`,
  `<text x="16" y="${padTop + cellH + 26}" font-family="sans-serif" font-size="16" font-weight="700" fill="#2C2028">2. Postures corps entier 3D (sit / walk / crouch / kneel / IK en travers)</text>`,
];

[ROW1, ROW2].forEach((row, ri) => {
  const ry = padTop + ri * (cellH + 36);
  row.forEach((item, ci) => {
    const cx = ci * cellW + cellW / 2;
    const cy = ry + cellH * 0.6;
    const p = item.pose(cx, cy);
    parts.push(`<rect x="${ci * cellW + 4}" y="${ry + 4}" width="${cellW - 8}" height="${cellH - 8}" rx="8" fill="#FAF8F3" stroke="#E0D8C8" />`);
    parts.push(`<text x="${cx}" y="${ry + 24}" text-anchor="middle" font-family="monospace" font-size="13" font-weight="700" fill="#2C2028">${esc(item.label)}</text>`);
    parts.push(`<line x1="${cx - 48}" y1="${cy + LEGS * base.scale}" x2="${cx + 48}" y2="${cy + LEGS * base.scale}" stroke="#C9BFA8" stroke-width="1.5" />`);
    parts.push(renderNode(h(Person, { pose: p, look: CHAR, shadow: 0.6 })));
    if (p._target) {
      parts.push(`<circle cx="${p._target.x}" cy="${p._target.y}" r="6" fill="none" stroke="#E03E3E" stroke-width="2.5" />`);
      parts.push(`<circle cx="${p._target.x}" cy="${p._target.y}" r="2" fill="#E03E3E" />`);
    }
  });
});
parts.push('</svg>');

fs.mkdirSync(path.dirname(outSvg), { recursive: true });
fs.writeFileSync(outSvg, parts.join('\n'));
const outPng = outSvg.replace(/\.svg$/i, '.png');
try {
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', outSvg, outPng], { stdio: 'pipe' });
  console.log('PNG written:', outPng);
} catch {
  console.log('SVG written:', outSvg);
}
