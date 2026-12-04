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
  const shots = doc.shots.map((s) => {
    if ((s.camera?.mode ?? 'keys') !== 'keys' || s.cameraKeys.length < 1) warnings.push(`shot "${s.name}": camera mode ${s.camera?.mode} (rail / follow) is not played yet: its first key is held`);
    if (s.cameraKeys.length > 1) warnings.push(`shot "${s.name}": ${s.cameraKeys.length} keys, only the first is held`);
    return { name: s.name, from: s.startFrame, to: s.endFrame, camera: framing(s.cameraKeys[0]), subjects: s.subjectIds };
  });
  const characters = takesOf(scene).map(({ id, take, placement }) => ({ id, placement, vrm: vrm[id] ?? null, take: retargetTake(take) }));
  // where each sitter's pelvis goes: over the middle of the seat piece (the hands and the feet follow the pose)
  const sheet = readCozyClayScene(projectPath);
  const norm = (id) => String(id).toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const c of characters) {
    const sit = sheet.contacts.sit.find((x) => norm(x.who) === norm(c.id));
    const g = sit && sheet.groups.find((x) => x.members.includes(sit.prop) || x.memberNames?.includes(sit.prop) || x.id === sit.prop);
    if (g) c.seat = { piece: g.id, center: [g.box.center[0], g.box.center[2]], top: sit.seatTopY ?? 0.49, fromFrame: sit.atFrame };
  }
  return { schema: 'dressing.preview.v1', fps: 24, frameCount: doc.frameCount, aspect: scene.stage.shotAspect, shots, characters, dressed, warnings, _deg: DEG };
}

if (process.argv[1]?.endsWith('preview-data.mjs') && process.argv[4]) {
  const [project, dressedFile, out] = process.argv.slice(2);
  const vrm = { 'char-1': 'ado_pyjama_pasteque.vrm', 'lowvis-P_re': 'pere_v3.vrm' };
  const d = previewData(project, JSON.parse(fs.readFileSync(dressedFile, 'utf8')), { vrm });
  delete d._deg; fs.writeFileSync(out, JSON.stringify(d));
  console.log(`${out}: ${(fs.statSync(out).size / 1e6).toFixed(1)} MB, ${d.characters.length} characters, ${d.shots.length} shots`, d.warnings);
}
