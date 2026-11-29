import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildVRMA } from '../vendor/text-to-vrma/vrmaBuilder.js';

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(DIR, 'gestures');
fs.mkdirSync(OUT, { recursive: true });

// VRM 1.0 T-pose conventions (deg, Euler XYZ):
// leftUpperArm Z < 0 lowers arm; rightUpperArm Z > 0 lowers arm
// leftUpperArm Y < 0 brings arm forward; rightUpperArm Y > 0 brings arm forward
// spine/chest/neck/head X > 0 leans forward, head Y > 0 turns left
const GESTURES = {
  crossed_arms_annoyed: {
    name: 'crossed_arms_annoyed',
    duration: 2.0,
    loop: true,
    tracks: {
      spine: [{ t: 0, r: [-4, 0, 0] }, { t: 1.0, r: [-6, 2, 0] }, { t: 2.0, r: [-4, 0, 0] }],
      chest: [{ t: 0, r: [-3, 0, 0] }, { t: 1.0, r: [-5, 3, 0] }, { t: 2.0, r: [-3, 0, 0] }],
      head: [{ t: 0, r: [4, -6, 3] }, { t: 1.0, r: [6, -10, 5] }, { t: 2.0, r: [4, -6, 3] }],
      leftUpperArm: [{ t: 0, r: [16, -42, -52] }, { t: 1.0, r: [18, -45, -50] }, { t: 2.0, r: [16, -42, -52] }],
      leftLowerArm: [{ t: 0, r: [0, -88, -12] }, { t: 1.0, r: [0, -92, -14] }, { t: 2.0, r: [0, -88, -12] }],
      rightUpperArm: [{ t: 0, r: [18, 42, 52] }, { t: 1.0, r: [20, 45, 50] }, { t: 2.0, r: [18, 42, 52] }],
      rightLowerArm: [{ t: 0, r: [0, 92, 12] }, { t: 1.0, r: [0, 96, 14] }, { t: 2.0, r: [0, 92, 12] }],
    },
  },
  head_shake_no: {
    name: 'head_shake_no',
    duration: 1.8,
    loop: true,
    tracks: {
      spine: [{ t: 0, r: [3, 0, 0] }, { t: 0.9, r: [5, 0, 0] }, { t: 1.8, r: [3, 0, 0] }],
      neck: [
        { t: 0, r: [2, 0, 0] },
        { t: 0.45, r: [3, 12, 0] },
        { t: 0.9, r: [2, -12, 0] },
        { t: 1.35, r: [3, 10, 0] },
        { t: 1.8, r: [2, 0, 0] },
      ],
      head: [
        { t: 0, r: [3, 0, 2] },
        { t: 0.45, r: [4, 18, -3] },
        { t: 0.9, r: [4, -18, 3] },
        { t: 1.35, r: [4, 14, -2] },
        { t: 1.8, r: [3, 0, 2] },
      ],
      leftUpperArm: [{ t: 0, r: [12, -12, -66] }, { t: 0.9, r: [16, -15, -62] }, { t: 1.8, r: [12, -12, -66] }],
      leftLowerArm: [{ t: 0, r: [0, -45, -8] }, { t: 0.9, r: [0, -52, -10] }, { t: 1.8, r: [0, -45, -8] }],
      rightUpperArm: [{ t: 0, r: [12, 12, 66] }, { t: 0.9, r: [16, 15, 62] }, { t: 1.8, r: [12, 12, 66] }],
      rightLowerArm: [{ t: 0, r: [0, 45, 8] }, { t: 0.9, r: [0, 52, 10] }, { t: 1.8, r: [0, 45, 8] }],
    },
  },
  excited_wave: {
    name: 'excited_wave',
    duration: 1.4,
    loop: true,
    tracks: {
      spine: [{ t: 0, r: [6, 0, 0] }, { t: 0.7, r: [9, 3, -2] }, { t: 1.4, r: [6, 0, 0] }],
      chest: [{ t: 0, r: [4, 0, 0] }, { t: 0.7, r: [6, 4, -2] }, { t: 1.4, r: [4, 0, 0] }],
      head: [{ t: 0, r: [-4, 4, -4] }, { t: 0.7, r: [-6, -4, 4] }, { t: 1.4, r: [-4, 4, -4] }],
      rightUpperArm: [{ t: 0, r: [14, 32, 18] }, { t: 0.7, r: [18, 36, 10] }, { t: 1.4, r: [14, 32, 18] }],
      rightLowerArm: [{ t: 0, r: [0, 75, 25] }, { t: 0.35, r: [0, 88, 38] }, { t: 0.7, r: [0, 72, 18] }, { t: 1.05, r: [0, 88, 38] }, { t: 1.4, r: [0, 75, 25] }],
      leftUpperArm: [{ t: 0, r: [16, -24, -54] }, { t: 0.7, r: [20, -28, -48] }, { t: 1.4, r: [16, -24, -54] }],
      leftLowerArm: [{ t: 0, r: [0, -68, -12] }, { t: 0.7, r: [0, -76, -15] }, { t: 1.4, r: [0, -68, -12] }],
    },
  },
  shock_recoil: {
    name: 'shock_recoil',
    duration: 1.6,
    loop: false,
    tracks: {
      spine: [{ t: 0, r: [0, 0, 0] }, { t: 0.25, r: [-12, 0, 0] }, { t: 1.6, r: [-9, 0, 0] }],
      chest: [{ t: 0, r: [0, 0, 0] }, { t: 0.25, r: [-10, 0, 0] }, { t: 1.6, r: [-8, 0, 0] }],
      head: [{ t: 0, r: [0, 0, 0] }, { t: 0.25, r: [-6, 0, 0] }, { t: 1.6, r: [-3, 2, 0] }],
      leftUpperArm: [{ t: 0, r: [10, -15, -62] }, { t: 0.28, r: [28, -48, -36] }, { t: 1.6, r: [26, -44, -40] }],
      leftLowerArm: [{ t: 0, r: [0, -35, -8] }, { t: 0.28, r: [0, -108, -22] }, { t: 1.6, r: [0, -102, -18] }],
      rightUpperArm: [{ t: 0, r: [10, 15, 62] }, { t: 0.28, r: [24, 42, 42] }, { t: 1.6, r: [22, 38, 45] }],
      rightLowerArm: [{ t: 0, r: [0, 35, 8] }, { t: 0.28, r: [0, 95, 18] }, { t: 1.6, r: [0, 90, 15] }],
    },
  },
};

for (const [name, spec] of Object.entries(GESTURES)) {
  const buf = buildVRMA(spec);
  const outPath = path.join(OUT, `${name}.vrma`);
  fs.writeFileSync(outPath, Buffer.from(buf));
  console.log(`Built ${outPath} (${buf.byteLength} bytes)`);
}
