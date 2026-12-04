// The data a browser needs to play a CozyClay scene in the dressed room: the dressed scene, each character's retargeted take,
// the shots (cuts + camera), the door's opening. node preview-data.mjs <project> <dressed.json> <out.json>
import fs from 'node:fs';
import * as THREE from 'three';
import { takesOf, retargetTake } from './retarget.mjs';
import { readCozyClayScene } from './read-scene.mjs';
import { sceneMotions, groupMotion, holdsOf } from './motion.mjs';
import { shotCamera, chestOf } from './camera.mjs';
import { stageLook, practicalLights } from './lighting.mjs';

const DEG = Math.PI / 180;

export function previewData(projectPath, dressed, { vrm = {} } = {}) {
  const project = JSON.parse(fs.readFileSync(projectPath, 'utf8'));
  const scene = project.scenes.scenes[0], doc = scene.shotDocument;
  const warnings = [];
  const characters = takesOf(scene).map(({ id, take, placement }) => ({ id, placement, vrm: vrm[id] ?? null, take: retargetTake(take, { charScale: placement.scale }) }));
  // the cameras (phase C): every frame of every shot, keys, rail or follow, aimed at the cast where the takes put it
  const r4 = (v) => Math.round(v * 1e4) / 1e4;
  const aspectOf = (a) => { const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(String(a)); return m ? m[1] / m[2] : Number(a) > 0 ? Number(a) : 16 / 9; };
  const film = { aspect: aspectOf(scene.stage.shotAspect), sensor: scene.stage.sensorId };
  const aimAt = (id, f) => { const c = characters.find((x) => x.id === id); return c ? chestOf(c.take, f) : null; };
  const shots = doc.shots.map((s) => {
    const ids = s.subjectIds?.length ? s.subjectIds : characters.slice(0, 1).map((c) => c.id);
    const subjectAt = (f) => { const pts = ids.map((id) => aimAt(id, f)).filter(Boolean); if (!pts.length) return null; const m = (k) => pts.reduce((t, q) => t + q[k], 0) / pts.length; return { x: m('x'), y: m('y'), z: m('z') }; };
    const first = scene.stage.characters.find((c) => c.id === ids[0]);
    const { frames, notes } = shotCamera(s, { fps: 24, film, aimAt, subjectAt, fovDeg: s.cameraKeys[0]?.framing.fovDeg ?? 45, yawDeg: first?.rot ?? 0 });
    warnings.push(...notes.map((n) => `shot "${s.name}": ${n}`));
    const cams = frames.map((k) => (k ? [r4(k.pos.x), r4(k.pos.y), r4(k.pos.z), r4(k.yaw), r4(k.pitch), r4(k.fovDeg ?? 45), r4(k.rollDeg ?? 0)] : null));
    return { name: s.name, from: s.startFrame, to: s.endFrame, mode: s.camera?.mode ?? 'keys', cams, subjects: s.subjectIds };
  });
  // where each sitter's pelvis goes: over the middle of the seat piece (the hands and the feet follow the pose)
  const sheet = readCozyClayScene(projectPath);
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
  const motions = sceneMotions(scene, { frameCount: doc.frameCount, fps: 24 }), holds = holdsOf(scene), moving = {};
  for (const g of sheet.groups) { const m = groupMotion(g, motions, holds); if (m) moving[g.id] = m; }
  // hinges: a door leaf the take turns (a compiled hinge track) swings as the track says — its amount and timing — in the
  // direction the dressed door opens; without a track the door keeps the recipe's timing (room.mjs)
  const doors = {};
  for (const o of dressed.room?.openings || []) {
    if (!o.leaf || !motions.how(o.leaf)) continue;
    doors[o.id] = Array.from({ length: doc.frameCount }, (_, f) => { const e = new THREE.Euler().setFromRotationMatrix(motions.delta(o.leaf, f) || new THREE.Matrix4(), 'YXZ'); return Math.round((Math.abs(e.y) * 180 / Math.PI) * 100) / 100; });
  }
  warnings.push(...motions.notes);
  return { schema: 'dressing.preview.v1', fps: 24, frameCount: doc.frameCount, aspect: scene.stage.shotAspect, shots, characters, motions: moving, doors, look: stageLook(scene.stage), deck: scene.stage.floor !== false, lamps: practicalLights((scene.objects || []).filter((o) => !o.hidden)), dressed, warnings, _deg: DEG };
}

if (process.argv[1]?.endsWith('preview-data.mjs') && process.argv[4]) {
  const [project, dressedFile, out] = process.argv.slice(2).filter((a, i, all) => all[i - 1] !== '--vrm' && a !== '--vrm');
  // which VRM plays which CozyClay character: --vrm char-1=ado.vrm --vrm lowvis-P_re=pere.vrm
  const vrm = { 'char-1': 'ado_pyjama_pasteque.vrm', 'lowvis-P_re': 'cast2b8_pere_final.vrm' };
  process.argv.forEach((a, i) => { if (process.argv[i - 1] === '--vrm') { const [k, v] = a.split('='); vrm[k] = v; } });
  // a character nobody named gets a stand-in, in turn, so it is never left out (--vrm still decides)
  const STAND_INS = ['cast2b8_client01_final.vrm', 'cast2b8_client02_final.vrm', 'cast2b8_mathis_final.vrm', 'cast2b8_pere_final.vrm'];
  const ids = takesOf(JSON.parse(fs.readFileSync(project, 'utf8')).scenes.scenes[0]).map((t) => t.id);
  ids.filter((id) => !vrm[id]).forEach((id, i) => { vrm[id] = STAND_INS[i % STAND_INS.length]; });
  const d = previewData(project, JSON.parse(fs.readFileSync(dressedFile, 'utf8')), { vrm });
  delete d._deg; fs.writeFileSync(out, JSON.stringify(d));
  console.log(`${out}: ${(fs.statSync(out).size / 1e6).toFixed(1)} MB, ${d.characters.length} characters, ${d.shots.length} shots`, d.warnings);
}
