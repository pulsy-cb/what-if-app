#!/usr/bin/env node
/**
 * Compiles any declarative JSON gesture spec into a valid binary .vrma file
 * with automatic anatomical Euler angle clamping (prevents broken/twisted joints).
 *
 * Usage:
 *   node src/create-gesture.mjs --spec '<json>'
 *   node src/create-gesture.mjs --spec-file /path/to/spec.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildVRMA } from '../vendor/text-to-vrma/vrmaBuilder.js';

const STUDIO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GESTURES_DIR = path.join(STUDIO_DIR, 'gestures');

const CLAMPS_DEG = {
  hips: { x: [-45, 45], y: [-70, 70], z: [-35, 35] },
  head: { x: [-40, 40], y: [-65, 65], z: [-35, 35] },
  neck: { x: [-25, 25], y: [-35, 35], z: [-25, 25] },
  chest: { x: [-25, 35], y: [-40, 40], z: [-25, 25] },
  spine: { x: [-25, 35], y: [-35, 35], z: [-25, 25] },
  leftShoulder: { x: [-25, 25], y: [-25, 25], z: [-15, 30] },
  rightShoulder: { x: [-25, 25], y: [-25, 25], z: [-30, 15] },
  leftUpperArm: { x: [-110, 130], y: [-95, 95], z: [-110, 75] },
  rightUpperArm: { x: [-110, 130], y: [-95, 95], z: [-75, 110] },
  leftLowerArm: { x: [-45, 45], y: [-145, 15], z: [-30, 30] },
  rightLowerArm: { x: [-45, 45], y: [-15, 145], z: [-30, 30] },
  leftHand: { x: [-65, 65], y: [-45, 45], z: [-55, 55] },
  rightHand: { x: [-65, 65], y: [-45, 45], z: [-55, 55] },
  leftUpperLeg: { x: [-115, 55], y: [-45, 45], z: [-45, 45] },
  rightUpperLeg: { x: [-115, 55], y: [-45, 45], z: [-45, 45] },
  leftLowerLeg: { x: [-10, 135], y: [-20, 20], z: [-15, 15] },
  rightLowerLeg: { x: [-10, 135], y: [-20, 20], z: [-15, 15] },
  leftFoot: { x: [-55, 55], y: [-30, 30], z: [-25, 25] },
  rightFoot: { x: [-55, 55], y: [-30, 30], z: [-25, 25] },
};

function clampDeg(bone, [x = 0, y = 0, z = 0]) {
  const c = CLAMPS_DEG[bone] || { x: [-90, 90], y: [-90, 90], z: [-90, 90] };
  const cl = (v, [lo, hi]) => Math.max(lo, Math.min(hi, Number(v || 0)));
  return [cl(x, c.x), cl(y, c.y), cl(z, c.z)];
}

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--spec' && argv[i + 1]) out.spec = argv[++i];
    else if (argv[i] === '--spec-file' && argv[i + 1]) out.specFile = argv[++i];
  }
  return out;
}

const args = parseArgs(process.argv);
const spec = args.specFile
  ? JSON.parse(fs.readFileSync(args.specFile, 'utf8'))
  : JSON.parse(args.spec || '{}');

const name = String(spec.name || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
if (!name) throw new Error('Gesture spec requires "name"');

const duration = Math.max(0.4, Number(spec.duration || 2.0));
const loop = spec.loop !== false;
const rawTracks = spec.tracks || {};
const tracks = {};

for (const [bone, keys] of Object.entries(rawTracks)) {
  if (!Array.isArray(keys) || !keys.length) continue;
  tracks[bone] = keys
    .map((k) => ({
      t: Math.max(0, Math.min(duration, Number(k.t || 0))),
      r: clampDeg(bone, k.r || k.eulerDeg || [0, 0, 0]),
    }))
    .sort((a, b) => a.t - b.t);
}

const glbBytes = buildVRMA(
  {
    name,
    duration,
    loop,
    tracks,
    ...(Array.isArray(spec.hips) ? { hips: spec.hips } : {}),
    ...(spec.expressions ? { expressions: spec.expressions } : {}),
    ...(Array.isArray(spec.lookAt) ? { lookAt: spec.lookAt } : {}),
  },
  { seamlessLoop: loop }
);

fs.mkdirSync(GESTURES_DIR, { recursive: true });
const outPath = path.join(GESTURES_DIR, `${name}.vrma`);
fs.writeFileSync(outPath, Buffer.from(glbBytes));
console.log(
  JSON.stringify({
    ok: true,
    id: name,
    path: outPath,
    bytes: glbBytes.byteLength ?? glbBytes.length,
    bones: Object.keys(tracks),
  })
);
