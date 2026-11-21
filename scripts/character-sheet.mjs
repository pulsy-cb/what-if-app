#!/usr/bin/env node
/**
 * Side-by-side visual comparison: Proposal 1 concept art on the left, our 3 real SVG puppet v2 characters
 * (teacher in coral cardigan/white shirt/teal trousers, teen boy in mustard sweater/brown pants/afro,
 * teen girl in mint hoodie/jeans/bob) in front and 3/4 view on the right.
 * Usage: node scripts/character-sheet.mjs [out.svg] [concept.jpg]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';

const engDir = path.resolve('engine-overlay/files/src/engine');
const outSvg = path.resolve(process.argv[2] || 'puppet-v2-vs-concept.svg');
const conceptPath = process.argv[3] || '/home/azy/.gemini/antigravity-cli/brain/bfa1b525-09bd-4ce8-ae43-843b28f922cb/proposal_1_editorial_25d_1795251246448.jpg';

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

const { Person } = load('person');
const { gesture } = load('actions');
const { cast } = load('cast');

const TEACHER = cast({
  seed: 'teacher-p1',
  body: 'adult',
  skin: 'peach',
  hair: { style: 'high-bun', color: 'chestnut' },
  outfit: ['shirt:white', 'blazer:coral', 'pants:teal', 'formal:brown'],
  acc: ['earrings'],
});
const BOY = cast({
  seed: 'boy-p1',
  body: 'teen',
  headShape: 'square',
  skin: 'bronze',
  hair: { style: 'afro', color: 'black' },
  outfit: ['sweater:mustard', 'pants:brown', 'sneakers:brown'],
});
const GIRL = cast({
  seed: 'girl-p1',
  body: 'teen',
  skin: 'peach',
  hair: { style: 'bob', color: 'black' },
  outfit: ['hoodie:mint', 'jeans:denim', 'sneakers:charcoal'],
});

const W = 1920, H = 760;
const base = {
  x: 0, y: 0, scale: 1.05, facing: 1, tilt: 0, spin: 0, headTilt: 0, squash: 0, sway: 0,
  expr: 'neutral', blink: 0, look: 0, glasses: 0, handL: 'open', handR: 'open',
  armL: { a: 14, b: 12 }, armR: { a: 14, b: 12 }, legL: { a: 5, b: 0 }, legR: { a: -5, b: 0 },
};

const conceptB64 = fs.existsSync(conceptPath) ? fs.readFileSync(conceptPath).toString('base64') : '';
const parts = [
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
  `<rect width="${W}" height="${H}" fill="#EFECE4" />`,
  // Left panel: concept image
  `<text x="480" y="34" text-anchor="middle" font-family="sans-serif" font-size="20" font-weight="700" fill="#2C2028">Cible — Proposition 1 (concept)</text>`,
  conceptB64
    ? `<image x="24" y="52" width="912" height="513" href="data:image/jpeg;base64,${conceptB64}" preserveAspectRatio="xMidYMid meet" />`
    : `<rect x="24" y="52" width="912" height="513" fill="#DDD" />`,
  // Right panel: real SVG puppet v2 (top: 3/4, bottom-left note)
  `<rect x="960" y="52" width="936" height="680" rx="12" fill="#E3EAE0" stroke="#C5D0C0" stroke-width="2" />`,
  `<rect x="960" y="552" width="936" height="180" fill="#D5C8B4" />`,
  `<text x="1428" y="34" text-anchor="middle" font-family="sans-serif" font-size="20" font-weight="700" fill="#2C2028">Moteur SVG réel — Puppet v2 (3/4 + face)</text>`,
];

const lineup = [
  { who: TEACHER, x: 1120, y: 472, yaw: 0.35, act: 'idle', label: 'Prof (3/4)' },
  { who: BOY, x: 1428, y: 486, yaw: 0.25, act: 'idle', label: 'Garçon (3/4)' },
  { who: GIRL, x: 1736, y: 486, yaw: -0.35, act: 'idle', label: 'Fille (3/4)' },
];
for (const p of lineup) {
  const pose = { ...base, ...gesture(p.act, 20, { yaw: p.yaw }), x: p.x, y: p.y, yaw: p.yaw };
  parts.push(renderNode(h(Person, { pose, look: p.who, shadow: 0.7 })));
  parts.push(`<text x="${p.x}" y="704" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="700" fill="#2C2028">${esc(p.label)}</text>`);
}

// Small front-view row underneath concept image on left
const frontLineup = [
  { who: TEACHER, x: 180, y: 660, yaw: 0 },
  { who: BOY, x: 480, y: 668, yaw: 0 },
  { who: GIRL, x: 780, y: 668, yaw: 0 },
];
parts.push(`<rect x="24" y="578" width="912" height="154" rx="10" fill="#E3EAE0" stroke="#C5D0C0" />`);
parts.push(`<text x="480" y="598" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="700" fill="#2C2028">Moteur SVG réel — Vue de face (0)</text>`);
for (const p of frontLineup) {
  const pose = { ...base, scale: 0.33, x: p.x, y: p.y, yaw: 0 };
  parts.push(renderNode(h(Person, { pose, look: p.who, shadow: 0.5 })));
}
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
