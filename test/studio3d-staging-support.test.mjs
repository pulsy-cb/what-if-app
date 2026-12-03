import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  blockersFromRoomItems,
  rayHitsBlocker,
  measureForegroundCoverage,
  pickClearAzimuth,
  isBlocked,
  FOREGROUND_SHARE_WARN,
} from '../studio-3d/src/foreground-blockers.js';
import {
  postureClass,
  surfacesFromRoom,
  findSupport,
  auditPostureSupport,
} from '../studio-3d/src/posture-support.js';
import { buildQaFixHint } from '../studio-3d/src/qa-hints.js';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

// A standing person at (x, z): feet on the floor, hips 0.95, chest 1.3, head 1.6.
const person = (id, x, z) => ({ id, hips: [x, 0.95, z], chest: [x, 1.3, z], head: [x, 1.6, z] });
const cam = (pos, target) => ({ pos, target, fovDeg: 43, aspect: 9 / 16 });

// ── foreground blockers ─────────────────────────────────────────────

test('foreground: a door piece between the camera and a face is reported', () => {
  const pere = person('pere', 0, 0);
  const door = { id: 'porte', kind: 'piece', center: [0, 1.0, 1.0], half: [0.45, 1.0, 0.03], yaw: 0 };
  const m = measureForegroundCoverage(cam([0, 1.5, 3], [0, 1.3, 0]), [door], [pere]);
  const o = m.objects.find((x) => x.id === 'porte');
  assert.ok(o, 'door listed');
  assert.ok(o.headBlocked, 'the door hides the face');
  assert.ok(isBlocked(m));
});

test('foreground: a wardrobe behind the subject is background, not a blocker', () => {
  const pere = person('pere', 0, 0);
  const wardrobe = { id: 'armoire', kind: 'item', center: [0, 1.0, -1.0], half: [0.6, 1.0, 0.3], yaw: 0 };
  const m = measureForegroundCoverage(cam([0, 1.5, 3], [0, 1.3, 0]), [wardrobe], [pere]);
  assert.equal(m.objects.length, 0);
  assert.equal(isBlocked(m), false);
});

test('foreground: the bed someone lies on is support, even with a headboard above the chest', () => {
  const mere = { id: 'mere', hips: [0, 0.52, 0], chest: [0.3, 0.6, 0], head: [0.7, 0.65, 0] };
  const bed = { id: 'lit', kind: 'item', center: [0.2, 0.525, 0], half: [1.0, 0.525, 0.8], yaw: 0 };
  const m = measureForegroundCoverage(cam([0, 2.6, 2.5], [0, 0.6, 0]), [bed], [mere]);
  assert.equal(m.objects.length, 0);
});

test('foreground: a low table below the hips line is staging, not obstruction', () => {
  const pere = { id: 'pere', hips: [0, 0.58, 0], chest: [0, 0.95, 0], head: [0, 1.25, 0] };
  const table = { id: 'table', kind: 'item', center: [0, 0.22, 0.8], half: [0.5, 0.22, 0.3], yaw: 0 };
  const m = measureForegroundCoverage(cam([0, 1.2, 3], [0, 1.0, 0]), [table], [pere]);
  assert.ok(m.share < FOREGROUND_SHARE_WARN);
  assert.equal(isBlocked(m), false);
});

test('foreground: rayHitsBlocker honours the box yaw', () => {
  const thin = { id: 'b', center: [0, 1, 0], half: [1, 1, 0.02], yaw: 0 };
  assert.ok(rayHitsBlocker([0, 1, 2], [0, 0, -1], thin) !== null);
  const turned = { ...thin, center: [1.5, 1, 0], yaw: Math.PI / 2 }; // now long along Z, at x=1.5
  assert.equal(rayHitsBlocker([0, 1, 2], [0, 0, -1], turned), null);
  assert.ok(rayHitsBlocker([1.5, 1, 2], [0, 0, -1], turned) !== null);
});

test('foreground: blockersFromRoomItems skips rugs, wall fixtures and tiny items', () => {
  const items = [
    { id: 'tapis', fp: { minX: -1, maxX: 1, minZ: -1, maxZ: 1 }, isFloorFlat: true, worldMinY: 0, worldMaxY: 0.01 },
    { id: 'cadre', fp: { minX: 0, maxX: 0.5, minZ: 0, maxZ: 0.05 }, isWallFixture: true, worldMinY: 1.2, worldMaxY: 1.6 },
    { id: 'livre', fp: { minX: 0, maxX: 0.2, minZ: 0, maxZ: 0.2 }, worldMinY: 0.7, worldMaxY: 0.75 },
    { id: 'armoire', fp: { minX: 2, maxX: 3, minZ: -1, maxZ: -0.4 }, worldMinY: 0, worldMaxY: 2 },
  ];
  const b = blockersFromRoomItems(items, { ignore: [] });
  assert.deepEqual(b.map((x) => x.id), ['armoire']);
  assert.deepEqual(b[0].center, [2.5, 1, -0.7]);
  assert.equal(blockersFromRoomItems(items, { ignore: ['armoire'] }).length, 0);
});

test('foreground: pickClearAzimuth turns around a pillar that hides the face', () => {
  const pere = person('pere', 0, 0);
  const pillar = { id: 'pilier', kind: 'piece', center: [0, 1.2, 1.6], half: [0.15, 1.2, 0.15], yaw: 0 };
  const c = cam([0, 1.5, 3], [0, 1.3, 0]);
  const r = pickClearAzimuth(c, [pillar], [pere]);
  assert.notEqual(r.offsetDeg, 0, 'a nearby angle clears the pillar');
  assert.equal(isBlocked(r.after), false);
  assert.ok(Math.abs(Math.hypot(r.pos[0], r.pos[2] - 0) - 3) < 1e-6, 'same distance to the target');
  assert.equal(r.pos[1], 1.5, 'same height');
  // Clear frame: nothing to do.
  assert.equal(pickClearAzimuth(c, [], [pere]).offsetDeg, 0);
  // The side of the action line is respected: no allowed angle -> no move.
  assert.equal(pickClearAzimuth(c, [pillar], [pere], { sideOk: () => false }).offsetDeg, 0);
});

// ── posture support ─────────────────────────────────────────────────

test('posture: action classes', () => {
  assert.equal(postureClass('seat'), 'seated');
  assert.equal(postureClass('sit_chair'), 'seated');
  assert.equal(postureClass('sit_down'), null);
  assert.equal(postureClass('stand_up'), null);
  assert.equal(postureClass('floor'), 'floor');
  assert.equal(postureClass('lie_bed'), 'lying');
  assert.equal(postureClass('kneel'), 'kneel');
  assert.equal(postureClass('crouch'), 'crouch');
  assert.equal(postureClass('stand'), null);
  assert.equal(postureClass('phone', { seated: true }), 'seated');
});

test('posture: surfacesFromRoom uses the seat height, not the chair backrest', () => {
  const room = {
    items: [
      { id: 'chaise', fp: { minX: 0, maxX: 0.5, minZ: 0, maxZ: 0.5 }, worldMinY: 0, worldMaxY: 0.95 },
      { id: 'table', fp: { minX: 1, maxX: 2, minZ: 0, maxZ: 1 }, worldMinY: 0, worldMaxY: 0.78 },
      { id: 'lampe', fp: { minX: 3, maxX: 3.2, minZ: 0, maxZ: 0.2 }, worldMinY: 0, worldMaxY: 1.5 },
      { id: 'applique', fp: { minX: 0, maxX: 0.2, minZ: 3, maxZ: 3.1 }, isWallFixture: true, worldMinY: 1.5, worldMaxY: 1.8 },
    ],
    sockets: {
      seats: [{ id: 'chaise', x: 0.25, y: 0.46, z: 0.25 }, { id: 'banc', x: 5, y: 0.42, z: 5 }],
      surfaces: [{ id: 'table', x: 1.5, topY: 0.74, z: 0.5 }],
    },
  };
  const s = Object.fromEntries(surfacesFromRoom(room).map((x) => [x.id, x]));
  assert.equal(s.chaise.top, 0.46);
  assert.equal(s.table.top, 0.74);
  assert.equal(s.lampe.top, 1.5);
  assert.equal(s.applique, undefined);
  assert.equal(s.banc.top, 0.42, 'seat socket without an item still supports');
  assert.equal(surfacesFromRoom(room, [{ id: 'caisse', top: 0.4, minX: 9, maxX: 10, minZ: 9, maxZ: 10 }]).at(-1).id, 'caisse');
});

test('posture: findSupport picks flush, then the volume one sinks into, then the nearest top', () => {
  const sofa = { id: 'canape', top: 0.45, bottom: 0, minX: 0, maxX: 2, minZ: 0, maxZ: 1 };
  assert.equal(findSupport([1, 0.46, 0.5], [sofa]).id, 'canape');
  assert.equal(findSupport([1, 0.2, 0.5], [sofa]).id, 'canape', 'inside the sofa: sinks into it');
  assert.equal(findSupport([1, 0.8, 0.5], [sofa]).id, 'canape', 'above it: nearest top');
  assert.equal(findSupport([5, 0.3, 5], [sofa]).id, 'floor', 'nothing under: the floor');
});

test('posture: sitting in the void, on a seat, sinking into a table', () => {
  const seat = { id: 'fauteuil', top: 0.42, bottom: 0, minX: -0.4, maxX: 0.4, minZ: -0.4, maxZ: 0.4 };
  const table = { id: 'table', top: 0.7, bottom: 0, minX: 1, maxX: 2, minZ: -0.5, maxZ: 0.5 };
  const ok = auditPostureSupport({ actorId: 'pere', posture: 'seated', hips: [0, 0.56, 0], surfaces: [seat, table], seatItem: 'fauteuil' });
  assert.equal(ok.issue, null);
  assert.equal(ok.support.id, 'fauteuil');

  const vd = auditPostureSupport({ actorId: 'pere', posture: 'seated', hips: [5, 0.58, 5], surfaces: [seat, table] });
  assert.equal(vd.issue.code, 'UNSUPPORTED_POSTURE');
  assert.equal(vd.issue.severity, 'error');
  assert.match(vd.issue.detail, /sits in the void: hips contact 44 cm above the floor/);
  assert.match(vd.issue.detail, /no seatItem/);

  const sink = auditPostureSupport({ actorId: 'pere', posture: 'seated', hips: [1.5, 0.44, 0], surfaces: [seat, table], seatItem: 'table' });
  assert.equal(sink.issue.severity, 'error');
  assert.equal(sink.issue.propId, 'table');
  assert.match(sink.issue.detail, /sinks into the seat: hips contact 40 cm below "table"/);

  const slight = auditPostureSupport({ actorId: 'pere', posture: 'seated', hips: [0, 0.62, 0], surfaces: [seat] });
  assert.equal(slight.issue.severity, 'warning', '6 cm above: visible but not broken');
});

test('posture: lying on a bed vs in the void; kneel and crouch use the floor', () => {
  const bed = { id: 'lit', top: 0.52, bottom: 0, minX: -2, maxX: 0, minZ: -0.8, maxZ: 0.8 };
  assert.equal(auditPostureSupport({ actorId: 'mere', posture: 'lying', hips: [-1, 0.5, 0], surfaces: [bed] }).issue, null);
  const air = auditPostureSupport({ actorId: 'mere', posture: 'lying', hips: [2, 0.52, 0], surfaces: [bed] });
  assert.match(air.issue.detail, /lies in the void: hips contact 52 cm above the floor/);

  const knees = [[0, 0.08, 0], [0.2, 0.4, 0]];
  assert.equal(auditPostureSupport({ actorId: 'e', posture: 'kneel', knees }).issue, null);
  const high = auditPostureSupport({ actorId: 'e', posture: 'kneel', knees: [[0, 0.3, 0]], surfaces: [bed] });
  assert.match(high.issue.detail, /kneels in the air/);
  assert.equal(high.issue.severity, 'error');
  const sunk = auditPostureSupport({ actorId: 'e', posture: 'crouch', feet: [[0, 0.04, 0], [0.2, 0.09, 0]] });
  assert.equal(sunk.issue.severity, 'warning');
  assert.match(sunk.issue.detail, /feet go through the floor/);
});

test('qa hints exist for the new codes', () => {
  const fg = buildQaFixHint({ code: 'FOREGROUND_BLOCKER', propId: 'porte', cutId: 'C01' });
  assert.match(fg.hint, /"porte"/);
  assert.match(fg.hint, /camera\.side/);
  const up = buildQaFixHint({ code: 'UNSUPPORTED_POSTURE', actorId: 'pere', propId: 'table', cutId: 'P09' });
  assert.match(up.hint, /seatItem/);
  assert.match(up.hint, /lieHeight/);
  assert.match(up.hint, /"pere"/);
});

// ── wiring ──────────────────────────────────────────────────────────

test('runtime wiring: avoidance in the preset camera, QA codes, local --qa, lying heading', () => {
  const rt = read('../studio-3d/src/episode-runtime.js');
  assert.match(rt, /from '\.\/foreground-blockers\.js'/);
  assert.match(rt, /from '\.\/posture-support\.js'/);
  assert.match(rt, /pickClearAzimuth\(/);
  assert.match(rt, /FOREGROUND_DECISIONS/);
  assert.match(rt, /code: 'FOREGROUND_BLOCKER'/);
  assert.match(rt, /auditPostureSupport\(/);
  assert.match(rt, /cutPieceBlockers\(/);
  const local = read('../studio-3d/render-frames-local.mjs');
  assert.match(local, /--qa/);
  assert.match(local, /renderEpisodeBoard/);
  const actor = read('../studio-3d/src/vrm-actor.js');
  assert.match(actor, /rotation\.set\(-Math\.PI \/ 2, yawRad, 0, 'YXZ'\)/);
});
