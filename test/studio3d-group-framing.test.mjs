import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  computeMultiSubjectFraming,
  pickGroupSubjectIds,
  roomRayExit,
  GROUP_FRAMING_PRESETS,
  GROUP_AUTO_MIN_RATIO,
  isExplicitGroup,
} from '../studio-3d/src/cinema-camera.js';
import { buildQaFixHint } from '../studio-3d/src/qa-hints.js';

const actor = (x, z, fx, fz, h = 1.6) => ({ head: [x, h, z], feet: [x, 0, z], forward: [fx, 0, fz] });
const room = (W, D, items = []) => ({ size: [W, D], height: 2.8, items });
const VERTICAL = { fovDeg: 43, aspect: 9 / 16 };

// Screen-space check: every head and foot of every subject inside the frame.
function allInFrame(framing, subjects, { fovDeg, aspect }) {
  const f = framing.target.map((v, i) => v - framing.pos[i]);
  const len = Math.hypot(...f);
  const fwd = f.map((v) => v / len);
  const right = [-fwd[2], 0, fwd[0]].map((v, _, a) => v / Math.hypot(a[0], a[2]));
  const up = [right[1] * fwd[2] - right[2] * fwd[1], right[2] * fwd[0] - right[0] * fwd[2], right[0] * fwd[1] - right[1] * fwd[0]];
  const tanV = Math.tan((fovDeg * Math.PI) / 360), tanH = tanV * aspect;
  return subjects.every((s) => [s.head, s.feet].every((p) => {
    const rel = p.map((v, i) => v - framing.pos[i]);
    const depth = rel[0] * fwd[0] + rel[1] * fwd[1] + rel[2] * fwd[2];
    const x = (rel[0] * right[0] + rel[2] * right[2]) / (depth * tanH);
    const y = (rel[0] * up[0] + rel[1] * up[1] + rel[2] * up[2]) / (depth * tanV);
    return depth > 0 && Math.abs(x) <= 1 && Math.abs(y) <= 1;
  }));
}

test('group framing: which presets frame the whole group, and the opt-in/opt-out switches', () => {
  const ids = ['mere', 'pere', 'enfant'];
  assert.deepEqual([...GROUP_FRAMING_PRESETS], ['wide', 'establishing', 'deep']);
  for (const p of GROUP_FRAMING_PRESETS) assert.deepEqual(pickGroupSubjectIds({}, p, ids), ids);
  assert.equal(pickGroupSubjectIds({}, 'medium', ids), null, 'a medium single stays a single by default');
  assert.deepEqual(pickGroupSubjectIds({ group: true }, 'medium', ids), ids, 'two-shot on request');
  assert.deepEqual(pickGroupSubjectIds({ group: ['mere', 'pere', 'ghost'] }, 'wide', ids), ['mere', 'pere']);
  assert.equal(pickGroupSubjectIds({ group: false }, 'wide', ids), null);
  assert.equal(pickGroupSubjectIds({ focus: { type: 'prop', id: 'x' } }, 'wide', ids), null, 'inserts never group');
  assert.equal(pickGroupSubjectIds({}, 'wide', ['mere']), null, 'one actor is not a group');
  assert.deepEqual(pickGroupSubjectIds({ subjects: ['a', 'b'], group: false }, 'close', ids), ['a', 'b'], 'explicit subjects win');
});

test('group framing: two people facing each other are shot across their line, never from behind one of them', () => {
  // Before: forwards cancelled, the +z fallback put the camera at z=4.1 on the line of action.
  const subjects = [actor(0, -0.6, 0, 1), actor(0, 0.6, 0, -1)];
  const f = computeMultiSubjectFraming(subjects, VERTICAL);
  const dir = [f.pos[0] - f.target[0], f.pos[2] - f.target[2]];
  const alongLine = Math.abs(dir[1]) / Math.hypot(...dir);
  assert.ok(alongLine < 0.5, `camera direction is across the line (|cos| ${alongLine.toFixed(2)})`);
  assert.ok(allInFrame(f, subjects, VERTICAL));
});

test('group framing: in a room too small for a side-by-side two-shot, it turns around the group instead of hitting the wall', () => {
  // zeqhrkq02lg3d C06: 1.7 m apart, 9:16 needs ~5 m of throw; the room had 3.3 m.
  const subjects = [actor(-1, 0.9, 1, 0), actor(0.7, 0.8, -1, 0)];
  const r = room(9, 9);
  const f = computeMultiSubjectFraming(subjects, { ...VERTICAL, roomData: r });
  assert.equal(f.fits, true);
  assert.notEqual(f.azimuthOffsetDeg, 0, 'the straight-on angle does not fit');
  const back = [f.pos[0] - f.target[0], 0, f.pos[2] - f.target[2]];
  const n = Math.hypot(back[0], back[2]);
  assert.ok(f.dist <= roomRayExit(f.target, [back[0] / n, 0, back[2] / n], r) + 1e-6, 'camera stays inside the room');
  assert.ok(allInFrame(f, subjects, VERTICAL));
});

test('group framing: when nothing fits, the closest compromise stays on the asked side of the line', () => {
  const subjects = [actor(-1, 0.9, 1, 0), actor(0.7, 0.8, -1, 0)];
  const f = computeMultiSubjectFraming(subjects, { ...VERTICAL, roomData: room(7, 7) });
  assert.equal(f.fits, false);
  assert.ok(Math.abs(f.azimuthOffsetDeg) <= 90, `offset ${f.azimuthOffsetDeg}° keeps the 180° rule`);
  assert.ok(Math.abs(f.pos[0]) <= 3.5 && Math.abs(f.pos[2]) <= 3.5, 'inside the room');
});

test('group framing: a wardrobe between camera and actors is avoided', () => {
  const subjects = [actor(1.5, -2, 0, 1), actor(2.4, -3.1, -1, 0)];
  const free = computeMultiSubjectFraming(subjects, { ...VERTICAL, roomData: room(7, 7) });
  // Put a tall wardrobe right on the free solution's sight line.
  const mid = free.pos.map((v, i) => (v + free.target[i]) / 2);
  const wardrobe = { id: 'placard', fp: { minX: mid[0] - 0.4, maxX: mid[0] + 0.4, minZ: mid[2] - 0.4, maxZ: mid[2] + 0.4 }, worldMinY: 0, worldMaxY: 2.1 };
  const f = computeMultiSubjectFraming(subjects, { ...VERTICAL, roomData: room(7, 7, [wardrobe]) });
  assert.notEqual(f.azimuthOffsetDeg, free.azimuthOffsetDeg, 'another angle is chosen');
  assert.equal(f.fits, true);
});

test('roomRayExit: distance to the wall, infinite outdoors', () => {
  assert.equal(roomRayExit([0, 1, 0], [1, 0, 0], room(6, 4)), 3 - 0.22);
  assert.equal(roomRayExit([0, 1, 0], [0, 0, -1], room(6, 4)), 2 - 0.22);
  assert.equal(roomRayExit([0, 1, 0], [1, 0, 0], { shell: { type: 'exterior' } }), Infinity);
});

test('group framing: a group that does not fit is covered with separate shots instead of squeezed', () => {
  // zeqhrkq02lg3d C06 in a 7 m room: the best angle only gets part of the throw it needs.
  const subjects = [actor(-1, 0.9, 1, 0), actor(0.7, 0.8, -1, 0)];
  const tight = computeMultiSubjectFraming(subjects, { ...VERTICAL, roomData: room(7, 7) });
  assert.equal(tight.fits, false);
  assert.ok(tight.ratio < GROUP_AUTO_MIN_RATIO, `ratio ${tight.ratio}: the automatic group is not used`);
  assert.ok(computeMultiSubjectFraming(subjects, { ...VERTICAL, roomData: room(9, 9) }).fits);
  // An explicit request is always honoured.
  assert.equal(isExplicitGroup({ group: true }), true);
  assert.equal(isExplicitGroup({ group: ['a', 'b'] }), true);
  assert.equal(isExplicitGroup({ subjects: ['a', 'b'] }), true);
  assert.equal(isExplicitGroup({}), false);
  assert.equal(isExplicitGroup({ group: false }), false);

  const runtime = fs.readFileSync(new URL('../studio-3d/src/episode-runtime.js', import.meta.url), 'utf8');
  assert.match(runtime, /explicit \|\| framed\.fits \|\| framed\.ratio >= GROUP_AUTO_MIN_RATIO/);
  assert.match(runtime, /code: 'GROUP_SPLIT_SUGGESTED',\s*severity: 'warning'/);
  assert.match(buildQaFixHint({ code: 'GROUP_SPLIT_SUGGESTED' }).hint, /camera\.beats cuts/);
  const crew = fs.readFileSync(new URL('../src/orchestrator/studio3d-crew.ts', import.meta.url), 'utf8');
  assert.match(crew, /DÉCOUPE alors la scène/);
});

test('group framing: runtime wiring, QA and agent documentation', () => {
  const runtime = fs.readFileSync(new URL('../studio-3d/src/episode-runtime.js', import.meta.url), 'utf8');
  assert.match(runtime, /pickGroupSubjectIds\(camSpec, preset, activeVisibleIds\)/);
  assert.match(runtime, /code: 'ACTOR_CUT_OFF'/);
  assert.match(runtime, /if \(decision\?\.applied\)/, 'ACTOR_CUT_OFF only judges group framings actually used');
  assert.match(runtime, /preset !== 'establishing' && !isGroupShot/, 'single-subject occlusion swing skipped for groups');
  assert.match(buildQaFixHint({ code: 'ACTOR_CUT_OFF' }).hint, /camera\.group/);
  const tool = fs.readFileSync(new URL('../src/tools/studio3d.ts', import.meta.url), 'utf8');
  assert.match(tool, /group: \{\s*description:/);
  const crew = fs.readFileSync(new URL('../src/orchestrator/studio3d-crew.ts', import.meta.url), 'utf8');
  assert.match(crew, /Cadrage de groupe/);
});
