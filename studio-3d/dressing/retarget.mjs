// Mixamo-rig (CozyClay's X Bot) take -> VRM normalized-bone rotations, every frame. Own implementation of the maths:
// forward kinematics to world, delta from the rest pose, re-expressed in the parent's frame, the take's initial heading removed
// (the scene's placement gives the heading). The rest pose is read from the CozyClay checkout (COZYCLAY_DIR) as data.
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

const CC = process.env.COZYCLAY_DIR || '/home/azy/Musique/2d/CozyClay';
const MAP = { Hips: 'hips', Spine: 'spine', Spine1: 'chest', Spine2: 'upperChest', Neck: 'neck', Head: 'head' };
for (const s of ['Left', 'Right']) {
  const l = s.toLowerCase();
  Object.assign(MAP, { [`${s}Shoulder`]: `${l}Shoulder`, [`${s}Arm`]: `${l}UpperArm`, [`${s}ForeArm`]: `${l}LowerArm`, [`${s}Hand`]: `${l}Hand`, [`${s}UpLeg`]: `${l}UpperLeg`, [`${s}Leg`]: `${l}LowerLeg`, [`${s}Foot`]: `${l}Foot` });
  for (const [m, v] of [['Index', 'Index'], ['Middle', 'Middle'], ['Ring', 'Ring'], ['Pinky', 'Little']]) ['Proximal', 'Intermediate', 'Distal'].forEach((seg, i) => { MAP[`${s}Hand${m}${i + 1}`] = `${l}${v}${seg}`; });
}
const f32 = (b64) => { const u = Uint8Array.from(Buffer.from(b64, 'base64')); return new Float32Array(u.buffer); };
const Q = (a, i) => new THREE.Quaternion(a[i], a[i + 1], a[i + 2], a[i + 3]);
const r4 = (v) => Math.round(v * 10000) / 10000;

export function takesOf(sceneDoc) { return sceneDoc.stage.characters.filter((c) => c.motionTake).map((c) => ({ id: c.id, take: c.motionTake, placement: { x: c.x ?? 0, y: c.y ?? 0, z: c.z ?? 0, rotDeg: c.rot ?? 0, scale: c.scale ?? 1 } })); }

/**
 * A raw track (cozyclay.raw-track.v1) is in the units of the body it was made for (raw.scale): CozyClay places it at the take's
 * placement `at` and draws it at the character's body scale (its scale × that body), so a raw point p lands in the world at
 * at·(1 − scale) + scale · raw.scale · p. (Object tracks are world already.)
 */
export function toWorld(take, charScale = 1) {
  const s = take.spec.raw.scale ?? 1, at = take.placement?.position ?? [0, 0, 0];
  return { k: charScale * s, map: (p) => p.map((v, i) => (at[i] ?? 0) * (1 - charScale) + charScale * s * v) };
}

/**
 * Where some of the CozyClay rig's bones are in the world, every frame (forward kinematics from the take's hips position and
 * local rotations, bone offsets from the rig in cm at the take's scale): name → [{ pos: [x,y,z], q: [x,y,z,w] }] with q the
 * bone's turn from its rest pose (world-aligned, what a VRM normalized bone's world rotation is).
 */
export function bonesWorld(take, names, { charScale = 1 } = {}) {
  const raw = take.spec.raw, N = raw.frames, B = raw.bones.length, k = 0.01, world = toWorld(take, charScale);
  const rig = JSON.parse(fs.readFileSync(path.join(CC, 'src/motion3/rigs/x-bot-tpose.json'), 'utf8'));
  const idx = Object.fromEntries(rig.bones.map((b, i) => [b.name, i])), parent = rig.bones.map((b) => b.parent);
  const restInv = rig.bones.map((b) => new THREE.Quaternion(...b.worldQuat).invert());
  const off = rig.bones.map((b) => new THREE.Vector3(...b.localPos).multiplyScalar(k));
  const rot = f32(raw.rot), hips = f32(raw.hips), out = Object.fromEntries(names.map((n) => [n, []]));
  const W = new Array(B), P = new Array(B);
  for (let f = 0; f < N; f++) {
    for (let b = 0; b < B; b++) {
      const l = Q(rot, (f * B + b) * 4);
      if (parent[b] < 0) { W[b] = l; P[b] = new THREE.Vector3(hips[f * 3], hips[f * 3 + 1], hips[f * 3 + 2]); }
      else { W[b] = W[parent[b]].clone().multiply(l); P[b] = P[parent[b]].clone().add(off[b].clone().applyQuaternion(W[parent[b]])); }
    }
    for (const n of names) { const b = idx[n], q = W[b].clone().multiply(restInv[b]); out[n].push({ pos: world.map(P[b].toArray()), q: q.toArray() }); }
  }
  return out;
}

/** @returns {{fps, frames, bones: {vrmBone: number[][4] per frame}, hipsY: number[], root: [x,z][], yaw0Deg}} */
export function retargetTake(take, { charScale = 1 } = {}) {
  const world = toWorld(take, charScale), raw = take.spec.raw, fps = raw.fps, N = raw.frames, B = raw.bones.length;
  const rig = JSON.parse(fs.readFileSync(path.join(CC, 'src/motion3/rigs/x-bot-tpose.json'), 'utf8'));
  const idx = Object.fromEntries(rig.bones.map((b, i) => [b.name, i]));
  const rot = f32(raw.rot), hips = f32(raw.hips);
  const restInv = rig.bones.map((b) => new THREE.Quaternion(...b.worldQuat).invert());
  const parent = rig.bones.map((b) => b.parent);
  const vrmParent = {};                                                   // nearest mapped ancestor of each mapped bone
  for (const mx of Object.keys(MAP)) { let p = parent[idx[mx]]; while (p >= 0 && !Object.keys(MAP).some((k) => idx[k] === p)) p = parent[p]; vrmParent[mx] = p; }
  const yawOf = (q) => { const v = new THREE.Vector3(0, 0, 1).applyQuaternion(q); return Math.atan2(v.x, v.z); };
  const W = new Array(B), D = new Array(B);
  const fk = (f) => { for (let b = 0; b < B; b++) { const l = Q(rot, (f * B + b) * 4); W[b] = parent[b] < 0 ? l : W[parent[b]].clone().multiply(l); D[b] = W[b].clone().multiply(restInv[b]); } };
  fk(0); const yaw0 = yawOf(D[idx.Hips]);
  const unyaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -yaw0);
  const bones = {}, hipsY = [], root = [];
  for (let f = 0; f < N; f++) {
    fk(f);
    for (const [mx, vrm] of Object.entries(MAP)) {
      const b = idx[mx]; if (b === undefined) continue;
      const world = unyaw.clone().multiply(D[b]);
      const parentWorld = vrm === 'hips' ? new THREE.Quaternion() : unyaw.clone().multiply(D[vrmParent[mx]]);
      const q = parentWorld.invert().multiply(world);
      (bones[vrm] ??= []).push([r4(q.x), r4(q.y), r4(q.z), r4(q.w)]);
    }
    const [hx, hy, hz] = world.map([hips[f * 3], hips[f * 3 + 1], hips[f * 3 + 2]]);
    hipsY.push(hy); root.push([hx, hz]);
  }
  return { fps, frames: N, bones, hipsY: hipsY.map(r4), root: root.map(([x, z]) => [r4(x), r4(z)]), yaw0Deg: (yaw0 * 180) / Math.PI, bodyScale: world.k };
}

// ── poses set by hand in CozyClay (ikEdits) ─────────────────────────────────────────────────────────────────────
// A character posed in CozyClay's Pose mode keeps keys of LOCAL bone rotations on its X Bot rig: a limb track holds its
// chain (upper, lower, end: arm–forearm–hand, thigh–leg–foot), a joint track one bone, the hips also their local position
// (cm). Between two keys a track turns smoothly (slerp); before the first and after the last it holds. Bones no key names
// keep the rig's rest. We build the raw take those keys make, so it plays through the same retargeting as any take.
const IK_BONES = {
  leftHand: ['LeftArm', 'LeftForeArm', 'LeftHand'], rightHand: ['RightArm', 'RightForeArm', 'RightHand'],
  leftFoot: ['LeftUpLeg', 'LeftLeg', 'LeftFoot'], rightFoot: ['RightUpLeg', 'RightLeg', 'RightFoot'],
  hips: ['Hips'], spine: ['Spine'], chest: ['Spine1'], neck: ['Neck'], head: ['Head'], leftShoulder: ['LeftShoulder'], rightShoulder: ['RightShoulder'],
};

/** → { take (cozyclay.raw-track.v1 shaped), notes } for a character with ikEdits and no take, `frames` long */
export function ikEditsTake(ikEdits, { frames = 1, fps = 24, at = [0, 0, 0], rotDeg = 0, figureBody = 0.943 } = {}) {
  const rig = JSON.parse(fs.readFileSync(path.join(CC, 'src/motion3/rigs/x-bot-tpose.json'), 'utf8'));
  const idx = Object.fromEntries(rig.bones.map((b, i) => [b.name, i])), B = rig.bones.length, notes = [];
  const keys = [...(ikEdits?.keys || [])].filter((k) => Number.isFinite(k.frame)).sort((a, b) => a.frame - b.frame);
  const byTrack = {};
  for (const k of keys) for (const [track, v] of Object.entries(k.tracks || {})) {
    if (!IK_BONES[track]) { notes.push(`ik track "${track}" not read`); continue; }
    if (v.baseQ || v.basePos) notes.push(`ik track "${track}" at ${k.frame} is a correction over a take: read as a pose`);
    (byTrack[track] ??= []).push({ f: k.frame, q: (v.q || []).map((q) => new THREE.Quaternion(q.x, q.y, q.z, q.w).normalize()), p: v.p ? [v.p.x, v.p.y, v.p.z] : null });
  }
  const sample = (list, f) => {                                            // held outside, slerped between
    let i = list.findIndex((k) => k.f > f); if (i === -1) return list[list.length - 1]; if (i === 0) return list[0];
    const a = list[i - 1], b = list[i], t = (f - a.f) / (b.f - a.f);
    return { q: a.q.map((q, j) => (b.q[j] ? q.clone().slerp(b.q[j], t) : q)), p: a.p && b.p ? a.p.map((v, j) => v + (b.p[j] - v) * t) : a.p ?? b.p };
  };
  const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (rotDeg * Math.PI) / 180);
  const rot = new Float32Array(frames * B * 4), hips = new Float32Array(frames * 3);
  for (let f = 0; f < frames; f++) {
    const local = rig.bones.map((b) => new THREE.Quaternion(...b.localQuat));
    let hp = rig.bones[idx.Hips].localPos;
    for (const [track, list] of Object.entries(byTrack)) {
      const s = sample(list, f);
      IK_BONES[track].forEach((name, j) => { if (s.q[j] && idx[name] !== undefined) local[idx[name]] = s.q[j]; });
      if (track === 'hips' && s.p) hp = s.p;
    }
    local[idx.Hips] = yaw.clone().multiply(local[idx.Hips]);                 // the character's heading turns the whole body
    local.forEach((q, b) => rot.set([q.x, q.y, q.z, q.w], (f * B + b) * 4));
    // raw units are the body's metres (raw.scale = the figure's body): the hips sit at the placement plus their turned offset
    const off = new THREE.Vector3(...hp).multiplyScalar(0.01).applyQuaternion(yaw);
    hips.set([at[0] / figureBody + off.x, at[1] / figureBody + off.y, at[2] / figureBody + off.z], f * 3);
  }
  const b64 = (a) => Buffer.from(a.buffer).toString('base64');
  return { take: { placement: { position: at }, spec: { raw: { schema: 'cozyclay.raw-track.v1', bones: rig.bones.map((b) => b.name), frames, fps, scale: figureBody, rot: b64(rot), hips: b64(hips) } } }, notes: [...new Set(notes)] };
}
