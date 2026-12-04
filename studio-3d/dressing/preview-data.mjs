// The data a browser needs to play a CozyClay scene in the dressed room: the dressed scene, each character's retargeted take,
// the shots (cuts + camera), the door's opening. node preview-data.mjs <project> <dressed.json> <out.json>
import fs from 'node:fs';
import * as THREE from 'three';
import { takesOf, retargetTake, ikEditsTake, bonesWorld } from './retarget.mjs';
import { readCozyClayScene, scenesOf } from './read-scene.mjs';
import { sceneMotions, groupMotion, holdsOf } from './motion.mjs';
import { shotCamera, chestOf } from './camera.mjs';
import { stageLook, practicalLights } from './lighting.mjs';

const DEG = Math.PI / 180;
// the joints a camera keeps in the picture: head to toes, hands out
const BODY_JOINTS = ['Hips', 'Spine', 'Spine2', 'Neck', 'Head', 'HeadTop_End', ...['Left', 'Right'].flatMap((s) => ['Shoulder', 'Arm', 'ForeArm', 'Hand', 'UpLeg', 'Leg', 'Foot', 'ToeBase'].map((b) => s + b))];
const r4 = (v) => Math.round(v * 1e4) / 1e4;

/** The stage look, with the HDR file the project embeds when the look names one (resources.assets, base64 bytes). */
function lookOf(stage, project) {
  const look = stageLook(stage), id = look.hdr?.id;
  const assets = project.resources?.assets ?? project.assets ?? [];
  const a = id && id.startsWith('hdr-') ? assets.find((x) => x.id === id) : null;
  if (a?.bytes) look.hdrFile = { type: a.type, url: `data:${a.type};base64,${a.bytes}` };
  return look;
}

/** The shot a scene without shots gets: a steadicam on its first character, else a wide still view of what is in the set. */
function autoShot(characters, sheet, frameCount) {
  const base = { name: 'Plan auto', startFrame: 0, endFrame: frameCount - 1, cameraKeys: [] };
  if (characters.length) return { ...base, subjectIds: [characters[0].id], camera: { mode: 'follow', followCam: { distance: 4, height: 1.7, orbitOffsetDeg: 180 } } };
  // the set's pieces that a camera can hold (not a 200 m ground or a cloud): their middle, seen from the front, 30° up
  const boxes = sheet.groups.map((g) => g.box).filter((b) => Math.max(b.size[0], b.size[2]) < 40 && b.min[1] < 5);
  const lo = [0, 2].map((i) => Math.min(...boxes.map((b) => b.min[i]))), hi = [0, 2].map((i) => Math.max(...boxes.map((b) => b.max[i])));
  const c = boxes.length ? [(lo[0] + hi[0]) / 2, 1, (lo[1] + hi[1]) / 2] : [0, 1, 0], span = boxes.length ? Math.max(4, hi[0] - lo[0], hi[1] - lo[1]) : 8;
  const d = span * 1.1, pos = [c[0], c[1] + d * 0.45, c[2] - d], yaw = Math.PI, pitch = -Math.atan2(d * 0.45, d);
  return { ...base, subjectIds: [], mode: 'still', from: 0, to: frameCount - 1, cams: Array.from({ length: frameCount }, () => [r4(pos[0]), r4(pos[1]), r4(pos[2]), yaw, r4(pitch), 45, 0]) };
}

// a character with no take keeps one still pose for the whole scene: seated when it is raised off the ground or rides
// something (a passenger), standing otherwise. VRM normalized bones: thighs forward, shins down, arms down by the sides.
const QX = (deg) => [Math.sin((deg * DEG) / 2), 0, 0, Math.cos((deg * DEG) / 2)], QZ = (deg) => [0, 0, Math.sin((deg * DEG) / 2), Math.cos((deg * DEG) / 2)];
const ARMS_DOWN = { leftUpperArm: QZ(-72), rightUpperArm: QZ(72) };
const SEATED = { ...ARMS_DOWN, leftUpperLeg: QX(-88), rightUpperLeg: QX(-88), leftLowerLeg: QX(85), rightLowerLeg: QX(85), leftLowerArm: [0, 0.38, 0, 0.92], rightLowerArm: [0, -0.38, 0, 0.92] };

export function previewData(projectPath, dressed, { vrm = {}, sceneIndex = Number(process.env.COZYCLAY_SCENE) || 0 } = {}) {
  const project = JSON.parse(fs.readFileSync(projectPath, 'utf8'));
  const scene = scenesOf(project)[sceneIndex], doc = scene.shotDocument || { frameCount: 240, shots: [] };
  scene.stage ??= {}; scene.stage.characters ??= [];
  const warnings = [];
  const characters = takesOf(scene).map(({ id, take, placement }) => ({ id, placement, vrm: vrm[id] ?? null, take: retargetTake(take, { charScale: placement.scale }), raw: take }));
  for (const c of scene.stage.characters) if (c.motionTake && c.ikEdits?.keys?.length) warnings.push(`${c.id}: its CozyClay pose corrections (ikEdits) over the take are not applied`);
  const motions = sceneMotions(scene, { frameCount: doc.frameCount, fps: 24 }), holds = holdsOf(scene), byObj = new Map((scene.objects || []).map((o) => [o.id, o]));
  for (const c of scene.stage.characters) {
    if (c.motionTake || c.hidden) continue;
    const placement = { x: c.x ?? 0, y: c.y ?? 0, z: c.z ?? 0, rotDeg: c.rot ?? 0, scale: c.scale ?? 1 }, rides = !!(c.parent && byObj.has(c.parent));
    // posed by hand in CozyClay (ikEdits): that pose, keyed over time, played as a take
    if (c.ikEdits?.keys?.length) {
      const { take, notes } = ikEditsTake(c.ikEdits, { frames: doc.frameCount, at: [placement.x, placement.y, placement.z], rotDeg: placement.rotDeg, figureBody: scene.stage.figureBody ?? 0.943 });
      characters.push({ id: c.id, placement, vrm: vrm[c.id] ?? null, take: retargetTake(take, { charScale: placement.scale }), raw: take, posed: true });
      warnings.push(...notes.map((n) => `${c.id}: ${n}`));
      continue;
    }
    const seated = rides || placement.y > 0.2;
    characters.push({ id: c.id, placement, vrm: vrm[c.id] ?? null, still: { bones: seated ? SEATED : ARMS_DOWN, seated } });
  }
  // a character grouped under a moving object rides it (CozyClay carries a grouped character's root the same way)
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), k = new THREE.Vector3();
  for (const c of characters) {
    const parent = scene.stage.characters.find((x) => x.id === c.id)?.parent;
    if (!parent || !motions.how(parent)) continue;
    const pos = [], quat = [];
    for (let f = 0; f < doc.frameCount; f++) { (motions.delta(parent, f) || new THREE.Matrix4()).decompose(p, q, k); pos.push(r4(p.x), r4(p.y), r4(p.z)); quat.push(r4(q.x), r4(q.y), r4(q.z), r4(q.w)); }
    c.carry = { by: parent, pos, quat };
  }
  // where a character stands at f (its take's chest, or a still one's chest carried along)
  const chestAt = (c, f) => {
    const t = c.take && chestOf(c.take, f);
    const v = t ? new THREE.Vector3(t.x, t.y, t.z) : new THREE.Vector3(c.placement.x, c.placement.y + (c.still.seated ? 0.9 : 1.3) * c.placement.scale, c.placement.z);
    if (c.carry) { const i = Math.min(f, c.carry.pos.length / 3 - 1); v.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3().fromArray(c.carry.pos, i * 3), new THREE.Quaternion().fromArray(c.carry.quat, i * 4), new THREE.Vector3(1, 1, 1))); }
    return { x: v.x, y: v.y, z: v.z };
  };
  // the cameras (phase C): every frame of every shot, keys, rail or follow, aimed at the cast where the takes put it
  const aspectOf = (a) => { const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(String(a)); return m ? m[1] / m[2] : Number(a) > 0 ? Number(a) : 16 / 9; };
  const film = { aspect: aspectOf(scene.stage.shotAspect), sensor: scene.stage.sensorId };
  const aimAt = (id, f) => { const c = characters.find((x) => x.id === id); return c ? chestAt(c, f) : null; };
  // each character's joints, every frame, where its take poses them (carried along when it rides): what a follow camera keeps in the picture
  const carryAt = (c, f) => { if (!c.carry) return null; const i = Math.min(f, c.carry.pos.length / 3 - 1); return new THREE.Matrix4().compose(new THREE.Vector3().fromArray(c.carry.pos, i * 3), new THREE.Quaternion().fromArray(c.carry.quat, i * 4), new THREE.Vector3(1, 1, 1)); };
  const joints = new Map();
  for (const c of characters) if (c.raw) { const w = bonesWorld(c.raw, BODY_JOINTS, { charScale: c.placement.scale }); joints.set(c.id, (f) => { const i = Math.min(Math.max(0, f), w.Hips.length - 1), m = carryAt(c, f); return BODY_JOINTS.map((n) => { const v = new THREE.Vector3(...w[n][i].pos); if (m) v.applyMatrix4(m); return [v.x, v.y, v.z]; }); }); }
  // a scene with no shot still gets one: a steadicam on the first character, or a wide still frame on the set
  const sheet = readCozyClayScene(projectPath, { sceneIndex });
  const shotList = doc.shots?.length ? doc.shots : [autoShot(characters, sheet, doc.frameCount)];
  if (!doc.shots?.length) warnings.push(`no shot in the scene: ${shotList[0].name}`);
  const shots = shotList.map((s) => {
    if (s.cams) return s;
    const ids = s.subjectIds?.length ? s.subjectIds : characters.slice(0, 1).map((c) => c.id);
    const subjectAt = (f) => { const pts = ids.map((id) => aimAt(id, f)).filter(Boolean); if (!pts.length) return null; const m = (k) => pts.reduce((t, q) => t + q[k], 0) / pts.length; return { x: m('x'), y: m('y'), z: m('z') }; };
    const first = scene.stage.characters.find((c) => c.id === ids[0]);
    const bodyAt = (f) => { const all = ids.map((id) => joints.get(id)?.(f)); return all.length && all.every(Boolean) ? all.flat() : null; };
    const { frames, notes } = shotCamera(s, { fps: 24, film, aimAt, subjectAt, fovDeg: s.cameraKeys?.[0]?.framing.fovDeg ?? 45, yawDeg: first?.rot ?? 0, bodyAt });
    warnings.push(...notes.map((n) => `shot "${s.name}": ${n}`));
    const cams = frames.map((k) => (k ? [r4(k.pos.x), r4(k.pos.y), r4(k.pos.z), r4(k.yaw), r4(k.pitch), r4(k.fovDeg ?? 45), r4(k.rollDeg ?? 0)] : null));
    return { name: s.name, from: s.startFrame, to: s.endFrame, mode: s.camera?.mode ?? 'keys', cams, subjects: s.subjectIds };
  });
  // where each sitter's pelvis goes: over the middle of the seat piece (the hands and the feet follow the pose)
  const norm = (id) => String(id).toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const c of characters) {
    const sit = sheet.contacts.sit.find((x) => norm(x.who) === norm(c.id));
    const g = sit && sheet.groups.find((x) => x.members.includes(sit.prop) || x.memberNames?.includes(sit.prop) || x.id === sit.prop);
    if (g) c.seat = { piece: g.id, center: [g.box.center[0], g.box.center[2]], top: sit.seatTopY ?? 0.49, fromFrame: sit.atFrame };
  }
  // where each hand rests and when: the surface the dressed model really has (settle measured it), at the recipe's spot on the piece
  for (const c of characters) {
    c.hands = sheet.contacts.hands.filter((h) => norm(h.who) === norm(c.id)).map((h) => {
      const g = sheet.groups.find((x) => x.members.includes(h.prop) || x.memberNames?.includes(h.prop) || x.id === h.prop);
      if (!g) return null;
      const y = (dressed.contacts || []).find((k) => k.kind === 'hand' && k.side === h.side && norm(k.who) === norm(h.who))?.after ?? h.surfaceTopY;
      const a = ((g.box.yawDeg || 0) * Math.PI) / 180, [lx, , lz] = h.local || [0, 0, 0];
      return { side: h.side, piece: g.id, from: h.atFrame, to: h.untilFrame ?? doc.frameCount, target: [g.box.center[0] + lx * Math.cos(a) + lz * Math.sin(a), y, g.box.center[2] - lx * Math.sin(a) + lz * Math.cos(a)] };
    }).filter(Boolean);
  }
  // what moves (phase B): each dressed group's rigid motion D(f) = pose(f) · authored⁻¹, from its CozyClay object's take track,
  // route, or a moving parent; the player draws the placed piece at D(f) · placed
  const moving = {};
  for (const g of sheet.groups) { const m = groupMotion(g, motions, holds); if (m) moving[g.id] = m; }
  // hinges: a door leaf the take turns (a compiled hinge track) swings as the track says — its amount and timing — in the
  // direction the dressed door opens; without a track the door keeps the recipe's timing (room.mjs)
  const doors = {};
  for (const o of dressed.room?.openings || []) {
    if (!o.leaf || !motions.how(o.leaf)) continue;
    doors[o.id] = Array.from({ length: doc.frameCount }, (_, f) => { const e = new THREE.Euler().setFromRotationMatrix(motions.delta(o.leaf, f) || new THREE.Matrix4(), 'YXZ'); return Math.round((Math.abs(e.y) * 180 / Math.PI) * 100) / 100; });
  }
  warnings.push(...motions.notes);
  for (const c of characters) delete c.raw;
  return { schema: 'dressing.preview.v1', scene: scene.name, fps: 24, frameCount: doc.frameCount, aspect: scene.stage.shotAspect ?? '16:9', shots, characters, motions: moving, doors, look: lookOf(scene.stage, project), deck: scene.stage.floor !== false, lamps: practicalLights((scene.objects || []).filter((o) => !o.hidden)), dressed, warnings, _deg: DEG };
}

if (process.argv[1]?.endsWith('preview-data.mjs') && process.argv[4]) {
  const [project, dressedFile, out] = process.argv.slice(2).filter((a, i, all) => all[i - 1] !== '--vrm' && a !== '--vrm');
  // which VRM plays which CozyClay character: --vrm char-1=ado.vrm --vrm lowvis-P_re=pere.vrm
  const vrm = { 'char-1': 'ado_pyjama_pasteque.vrm', 'lowvis-P_re': 'cast2b8_pere_final.vrm' };
  process.argv.forEach((a, i) => { if (process.argv[i - 1] === '--vrm') { const [k, v] = a.split('='); vrm[k] = v; } });
  // a character nobody named gets a stand-in, in turn, so it is never left out (--vrm still decides)
  const STAND_INS = ['cast2b8_client01_final.vrm', 'cast2b8_client02_final.vrm', 'cast2b8_mathis_final.vrm', 'cast2b8_pere_final.vrm'];
  const sc = scenesOf(JSON.parse(fs.readFileSync(project, 'utf8')))[Number(process.env.COZYCLAY_SCENE) || 0];
  const ids = (sc.stage?.characters || []).filter((c) => !c.hidden).map((c) => c.id);
  ids.filter((id) => !vrm[id]).forEach((id, i) => { vrm[id] = STAND_INS[i % STAND_INS.length]; });
  const d = previewData(project, JSON.parse(fs.readFileSync(dressedFile, 'utf8')), { vrm });
  delete d._deg; fs.writeFileSync(out, JSON.stringify(d));
  console.log(`${out}: ${(fs.statSync(out).size / 1e6).toFixed(1)} MB, ${d.characters.length} characters, ${d.shots.length} shots`, d.warnings);
}
