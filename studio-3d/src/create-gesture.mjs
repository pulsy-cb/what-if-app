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
import * as THREE from 'three';
import { buildVRMA } from '../vendor/text-to-vrma/vrmaBuilder.js';

const STUDIO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GESTURES_DIR = path.join(STUDIO_DIR, 'gestures');

const CLAMPS_DEG = {
  head: { x: [-40, 40], y: [-65, 65], z: [-35, 35] },
  neck: { x: [-25, 25], y: [-35, 35], z: [-25, 25] },
  chest: { x: [-25, 35], y: [-40, 40], z: [-25, 25] },
  spine: { x: [-25, 35], y: [-35, 35], z: [-25, 25] },
  leftUpperArm: { x: [-95, 130], y: [-85, 95], z: [-110, 65] },
  rightUpperArm: { x: [-95, 130], y: [-95, 85], z: [-65, 110] },
  leftLowerArm: { x: [-40, 40], y: [-140, 15], z: [-25, 25] },
  rightLowerArm: { x: [-40, 40], y: [-15, 140], z: [-25, 25] },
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
const rawTracks = spec.tracks || {};
const rotationTracks = {};

for (const [bone, keys] of Object.entries(rawTracks)) {
  if (!Array.isArray(keys) || !keys.length) continue;
  const times = [];
  const quats = [];
  for (const k of keys) {
    const [dx, dy, dz] = clampDeg(bone, k.eulerDeg || [0, 0, 0]);
    const q = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(
        THREE.MathUtils.degToRad(dx),
        THREE.MathUtils.degToRad(dy),
        THREE.MathUtils.degToRad(dz),
        'XYZ'
      )
    );
    times.push(Math.max(0, Math.min(duration, Number(k.t || 0))));
    quats.push([q.x, q.y, q.z, q.w]);
  }
  rotationTracks[bone] = { times, quats };
}

const glbBytes = buildVRMA({
  name,
  duration,
  loop: spec.loop !== false,
  rotationTracks,
});

fs.mkdirSync(GESTURES_DIR, { recursive: true });
const outPath = path.join(GESTURES_DIR, `${name}.vrma`);
fs.writeFileSync(outPath, Buffer.from(glbBytes));
console.log(JSON.stringify({ ok: true, id: name, path: outPath, bytes: glbBytes.length, bones: Object.keys(rotationTracks) }));
