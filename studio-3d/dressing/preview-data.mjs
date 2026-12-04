// The data a browser needs to play a CozyClay scene in the dressed room: the dressed scene, each character's retargeted take,
// the shots (cuts + camera), the door's opening. node preview-data.mjs <project> <dressed.json> <out.json>
import fs from 'node:fs';
import { takesOf, retargetTake } from './retarget.mjs';
import { readCozyClayScene } from './read-scene.mjs';

const DEG = Math.PI / 180;
/** A key's framing as the player needs it: position, the point it looks at is given by yaw/pitch (three.js YXZ free look). */
const framing = (k) => ({ pos: [k.framing.pos.x, k.framing.pos.y, k.framing.pos.z], yaw: k.framing.yaw, pitch: k.framing.pitch, fovDeg: k.framing.fovDeg });

export function previewData(projectPath, dressed, { vrm = {} } = {}) {
  const project = JSON.parse(fs.readFileSync(projectPath, 'utf8'));
  const scene = project.scenes.scenes[0], doc = scene.shotDocument;
  const warnings = [];
  const characters = takesOf(scene).map(({ id, take, placement }) => ({ id, placement, vrm: vrm[id] ?? null, take: retargetTake(take) }));
  // until the rail and follow cameras are computed (phase C), a shot without keys holds the rail's start, aimed at its subjects
  const aimAt = (ids, frame, height) => {
    const pts = (ids || []).map((id) => characters.find((c) => c.id === id)).filter(Boolean).map((c) => c.take.root[Math.min(frame, c.take.frames - 1)]);
    if (!pts.length) return null;
    return [pts.reduce((a, p) => a + p[0], 0) / pts.length, height ?? 1.2, pts.reduce((a, p) => a + p[1], 0) / pts.length];
  };
  const shots = doc.shots.map((s) => {
    const mode = s.camera?.mode ?? 'keys';
    if (s.cameraKeys.length) {
      if (mode !== 'keys') warnings.push(`shot "${s.name}": camera mode ${mode} is not played yet: its first key is held`);
      if (s.cameraKeys.length > 1) warnings.push(`shot "${s.name}": ${s.cameraKeys.length} keys, only the first is held`);
      return { name: s.name, from: s.startFrame, to: s.endFrame, camera: framing(s.cameraKeys[0]), subjects: s.subjectIds };
    }
    const rail = s.camera?.cameraRail, h = s.camera?.craneHeight?.points?.[0]?.height ?? 1.6;
    const pos = rail?.length ? [rail[0].x, h, rail[0].z] : [0, 1.6, -4];
    const target = aimAt(s.camera?.aim?.ids ?? s.subjectIds, s.startFrame, s.camera?.aim?.height) || [pos[0], 1.2, pos[2] + 1];
    const d = target.map((v, i) => v - pos[i]), yaw = Math.atan2(-d[0], -d[2]), pitch = Math.atan2(d[1], Math.hypot(d[0], d[2]));
    warnings.push(`shot "${s.name}": ${mode} camera held at the rail's start, aimed at its subjects (the dolly comes in phase C)`);
    return { name: s.name, from: s.startFrame, to: s.endFrame, camera: { pos, yaw, pitch, fovDeg: s.camera?.fovDeg ?? 45 }, subjects: s.subjectIds };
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
      return { side: h.side, from: h.atFrame, to: h.untilFrame ?? doc.frameCount, target: [g.box.center[0] + lx * Math.cos(a) + lz * Math.sin(a), y, g.box.center[2] - lx * Math.sin(a) + lz * Math.cos(a)] };
    }).filter(Boolean);
  }
  return { schema: 'dressing.preview.v1', fps: 24, frameCount: doc.frameCount, aspect: scene.stage.shotAspect, shots, characters, dressed, warnings, _deg: DEG };
}

if (process.argv[1]?.endsWith('preview-data.mjs') && process.argv[4]) {
  const [project, dressedFile, out] = process.argv.slice(2).filter((a, i, all) => all[i - 1] !== '--vrm' && a !== '--vrm');
  // which VRM plays which CozyClay character: --vrm char-1=ado.vrm --vrm lowvis-P_re=pere.vrm
  const vrm = { 'char-1': 'ado_pyjama_pasteque.vrm', 'lowvis-P_re': 'cast2b8_pere_final.vrm' };
  process.argv.forEach((a, i) => { if (process.argv[i - 1] === '--vrm') { const [k, v] = a.split('='); vrm[k] = v; } });
  const d = previewData(project, JSON.parse(fs.readFileSync(dressedFile, 'utf8')), { vrm });
  delete d._deg; fs.writeFileSync(out, JSON.stringify(d));
  console.log(`${out}: ${(fs.statSync(out).size / 1e6).toFixed(1)} MB, ${d.characters.length} characters, ${d.shots.length} shots`, d.warnings);
}
