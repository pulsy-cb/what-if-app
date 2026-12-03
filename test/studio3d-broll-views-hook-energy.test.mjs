import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  VALID_CAMERA_VIEWS,
  resolveRoomZoneTarget,
  computeViewCameraDirection,
  computeDetailCamera,
  computeTopDownCamera,
  computePhoneCamera,
  avoidForegroundActorOcclusion,
} from '../studio-3d/src/cinema-camera.js';
import {
  SCALE,
  auditCoverage,
  summarizeCoverage,
  facelessReason,
  classifyFacelessCut,
  hasHookElement,
  hasShotEnergyEvent,
  framingSignature,
  planCoverage,
} from '../studio-3d/src/shot-coverage.js';
import { validateEpisodeTimeline } from '../studio-3d/validate-episode.mjs';
import { auditEpisodePreRender } from '../studio-3d/src/workflow-2d-parity.mjs';
import { buildQaFixHint } from '../studio-3d/src/qa-hints.js';
import { drawOverlays2D, drawFullFramePhone2D } from '../studio-3d/src/overlays-2d.js';
import { drawForegroundDepth2D, drawCutTransition2D, VALID_FOREGROUND_KINDS } from '../studio-3d/src/vfx-3d.js';
import * as mjsSchemas from '../studio-3d/src/recipe-schemas.mjs';
import * as tsSchemas from '../dist/tools/studio3d-schemas.js';
import { classifyReviewSpecialists } from '../dist/orchestrator/studio3d-crew.js';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const ofCode = (issues, code) => issues.filter((i) => i.code === code);
const dot2 = (a, b) => a[0] * b[0] + a[2] * b[2];

function makeMockCtx() {
  const ops = [];
  const noop = () => {};
  const grad = { addColorStop: noop };
  return {
    ops,
    save: noop,
    restore: noop,
    translate: noop,
    scale: noop,
    rotate: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arcTo: noop,
    arc: noop,
    ellipse: noop,
    quadraticCurveTo: noop,
    clip: noop,
    fill: () => ops.push('fill'),
    stroke: () => ops.push('stroke'),
    fillRect: (...a) => ops.push(['fillRect', ...a]),
    rect: noop,
    fillText: (txt) => ops.push(['fillText', txt]),
    drawImage: () => ops.push('drawImage'),
    measureText: (txt) => ({ width: String(txt || '').length * 14 }),
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
  };
}

const SAMPLE_ROOM = {
  size: [5.4, 4.6],
  height: 2.85,
  shell: { type: 'interior', windowWall: 'north' },
  items: [
    { id: 'sofa_main', role: 'seat', centerX: -1.2, centerZ: -1.6, worldMinY: 0, worldMaxY: 0.88, fp: { minX: -2.1, maxX: -0.3, minZ: -2.0, maxZ: -1.2 } },
    { id: 'coffee_table', role: 'surface', centerX: -1.2, centerZ: -0.4, worldMinY: 0, worldMaxY: 0.48, fp: { minX: -1.7, maxX: -0.7, minZ: -0.7, maxZ: -0.1 } },
    { id: 'wall_clock', role: 'prop', isWallFixture: true, againstWall: 'east', rotY: -Math.PI / 2, centerX: 2.6, centerZ: 0.2, worldMinY: 1.5, worldMaxY: 1.9 },
    { id: 'entry_door', role: 'door', againstWall: 'south', rotY: Math.PI, centerX: 1.4, centerZ: 2.2, worldMinY: 0, worldMaxY: 2.1 },
  ],
};

test('B-roll cameras: detail, top, and phone compute valid room-clamped endpoints with motion', () => {
  const detail = computeDetailCamera({
    target: [2.5, 1.7, 0.2],
    boundsRadius: 0.2,
    normal: [-1, 0, 0],
    move: 'push',
    roomData: SAMPLE_ROOM,
  });
  assert.ok(detail.from.pos[0] < 2.5, 'camera sits inside room in front of east wall clock');
  assert.ok(detail.to.pos[0] > detail.from.pos[0], 'push moves slightly closer along +X');
  assert.ok(detail.to.fov < detail.from.fov, 'push tightens FOV subtly');

  const top = computeTopDownCamera({
    target: [-1.2, 0.48, -0.4],
    surfaceExtent: 1.0,
    move: 'pull',
    roomData: SAMPLE_ROOM,
  });
  assert.ok(top.from.pos[1] > top.from.target[1] + 0.65, 'top camera sits overhead above table');
  assert.ok(top.from.pos[1] <= SAMPLE_ROOM.height - 0.17, 'top camera stays under ceiling');
  assert.ok(Math.abs(top.from.pos[0] - top.from.target[0]) < 0.05, 'top camera centered horizontally');
  assert.ok(top.to.pos[1] > top.from.pos[1], 'pull rises overhead');

  const phone = computePhoneCamera({
    actor: { pos: [0, 0, 0], forward: [0, 0, 1] },
    roomData: SAMPLE_ROOM,
    move: 'push',
  });
  assert.equal(phone.from.pos.length, 3);
  assert.ok(Math.hypot(phone.to.pos[0] - phone.from.pos[0], phone.to.pos[2] - phone.from.pos[2]) > 0.05);
  assert.ok(SCALE.detail === 4 && SCALE.top === 4 && SCALE.phone === 4);
});

test('explicit viewpoints (front, three_quarter, profile, reverse, back) compute distinct directions from actor facing', () => {
  assert.deepEqual([...VALID_CAMERA_VIEWS], ['front', 'reverse', 'profile', 'back', 'three_quarter']);
  const fwd = [0, 0, 1]; // actor faces +Z; actor's right is [-1, 0, 0]

  const front = computeViewCameraDirection({ forward: fwd, side: 'right', view: 'front' });
  assert.ok(dot2(front.dir, fwd) > 0.98, 'front looks straight at face');
  assert.equal(front.allowBehind, false);

  const profR = computeViewCameraDirection({ forward: fwd, side: 'right', view: 'profile' });
  const profL = computeViewCameraDirection({ forward: fwd, side: 'left', view: 'profile' });
  assert.ok(Math.abs(dot2(profR.dir, fwd)) < 0.15, 'profile is ~90° side angle');
  assert.ok(profR.dir[0] * profL.dir[0] < 0, 'left and right profiles sit on opposite sides');
  assert.equal(profR.allowBehind, true);

  const back = computeViewCameraDirection({ forward: fwd, side: 'right', view: 'back' });
  assert.ok(dot2(back.dir, fwd) < -0.9, 'back sits behind actor looking over their back');
  assert.equal(back.allowBehind, true);

  // Reverse with partner: A at [0,0,-1] facing +Z, B at [0,0,1] facing -Z -> camera for B looks from A's side (-Z) back toward B
  const revWithPartner = computeViewCameraDirection({
    forward: [0, 0, -1],
    side: 'right',
    view: 'reverse',
    subjectPos: [0, 0, 1],
    partnerPos: [0, 0, -1],
  });
  assert.ok(revWithPartner.dir[2] < -0.7, 'reverse with partner places camera on partner side (-Z) looking back at subject');

  // Solo reverse: opposite-side over-shoulder perspective
  const revSolo = computeViewCameraDirection({ forward: fwd, side: 'right', view: 'reverse' });
  assert.ok(dot2(revSolo.dir, fwd) < -0.5, 'solo reverse looks from opposite rear-3/4 angle');

  // Occlusion guard preserves rear view when allowBehindTarget is true
  const behindCam = [0, 1.4, -2.0];
  const kept = avoidForegroundActorOcclusion(behindCam, [0, 1.3, 0], [], {
    targetForward: [0, 0, 1],
    allowBehindTarget: true,
  });
  assert.equal(kept.adjusted, false);
  assert.deepEqual(kept.pos, behindCam);
});

test('room sub-zone resolution matches exact item ids, semantic synonyms (EN/FR), pieces, and walls/corners', () => {
  const sofa = resolveRoomZoneTarget('sofa', SAMPLE_ROOM);
  assert.equal(sofa.id, 'sofa_main');
  assert.deepEqual(sofa.pos.slice(0, 1), [-1.2]);

  const canape = resolveRoomZoneTarget('canapé', SAMPLE_ROOM);
  assert.equal(canape.id, 'sofa_main');

  const table = resolveRoomZoneTarget('table', SAMPLE_ROOM);
  assert.equal(table.id, 'coffee_table');
  assert.equal(table.topY, 0.48);

  const clock = resolveRoomZoneTarget('clock', SAMPLE_ROOM);
  assert.equal(clock.id, 'wall_clock');
  assert.ok(clock.normal[0] < -0.9, 'east wall clock normal points inward (-X)');

  const door = resolveRoomZoneTarget('porte', SAMPLE_ROOM);
  assert.equal(door.id, 'entry_door');

  const win = resolveRoomZoneTarget('window', SAMPLE_ROOM);
  assert.equal(win.kind, 'wall');
  assert.ok(win.pos[2] < -2.0 && win.normal[2] === 1, 'north windowWall resolves inside room');

  const corner = resolveRoomZoneTarget('corner_nw', SAMPLE_ROOM);
  assert.equal(corner.kind, 'corner');
  assert.ok(corner.pos[0] < 0 && corner.pos[2] < 0);

  const pieceHit = resolveRoomZoneTarget('steaming_bowl', SAMPLE_ROOM, [{ id: 'steaming_bowl', pos: [-1.1, 0.55, -0.4] }]);
  assert.equal(pieceHit.kind, 'piece');
  assert.deepEqual(pieceHit.pos, [-1.1, 0.55, -0.4]);

  // View and zone changes prevent false JUMP_CUT
  const a = { id: 'C01', room: 'salon', camera: { cam: 'medium', on: 'a', view: 'front', zone: 'window', move: 'push' } };
  const b = { id: 'C02', room: 'salon', camera: { cam: 'medium', on: 'a', view: 'profile', zone: 'window', move: 'push' } };
  const c = { id: 'C03', room: 'salon', camera: { cam: 'medium', on: 'a', view: 'profile', zone: 'door', move: 'push' } };
  assert.notEqual(framingSignature(a), framingSignature(b));
  assert.notEqual(framingSignature(b), framingSignature(c));
});

test('intentional B-roll vs faceless staging gap in shot-coverage.js', () => {
  const detailCut = { id: 'C02', room: 'salon', startSec: 1.5, endSec: 2.7, camera: { cam: 'detail', zone: 'clock', move: 'push' }, actors: [] };
  const topCut = { id: 'C03', room: 'salon', startSec: 2.7, endSec: 3.9, camera: { cam: 'top', zone: 'table', move: 'pull' }, actors: [] };
  const phoneCut = { id: 'C04', room: 'salon', startSec: 3.9, endSec: 5.1, camera: { cam: 'phone', move: 'pan' }, phoneShot: { groupTitle: 'Famille', messages: [{ at: 4.0, sender: 'Maman', text: 'Rentre vite' }] }, actors: [] };
  const emptyCut = { id: 'C05', room: 'salon', startSec: 5.1, endSec: 6.5, camera: { cam: 'medium', move: 'push' }, actors: [] };
  const backCut = { id: 'C06', room: 'salon', startSec: 6.5, endSec: 8.0, camera: { cam: 'medium', on: 'a', view: 'back', move: 'pull' }, actors: [{ id: 'a' }] };

  assert.equal(facelessReason(detailCut), 'broll');
  assert.equal(classifyFacelessCut(detailCut).intentionalBroll, true);
  assert.equal(facelessReason(topCut), 'broll');
  assert.equal(facelessReason(phoneCut), 'phone');
  assert.equal(classifyFacelessCut(phoneCut).intentionalBroll, true);
  assert.equal(facelessReason(emptyCut), 'empty');
  assert.equal(classifyFacelessCut(emptyCut).intentionalBroll, false);
  assert.equal(facelessReason(backCut), 'back');

  // A crisp 3-shot B-roll montage (3.6s total) is NOT flagged as FACELESS_RUN or FACELESS_STAGING_GAP
  const hook = { id: 'C01', room: 'salon', startSec: 0, endSec: 1.5, camera: { cam: 'close', on: 'a', move: 'snap' }, actors: [{ id: 'a' }] };
  const montageIssues = auditCoverage([hook, detailCut, topCut, phoneCut]);
  assert.equal(ofCode(montageIssues, 'FACELESS_RUN').length, 0, 'short 3.6s B-roll montage allowed');
  assert.equal(ofCode(montageIssues, 'FACELESS_STAGING_GAP').length, 0);

  // Empty non-B-roll cut IS flagged as FACELESS_STAGING_GAP
  const gapIssues = auditCoverage([hook, emptyCut]);
  assert.equal(ofCode(gapIssues, 'FACELESS_STAGING_GAP').length, 1);
  assert.equal(ofCode(gapIssues, 'FACELESS_STAGING_GAP')[0].cutId, 'C05');

  // 4 consecutive B-roll cuts (or > 4.5s without a face) STILL trigger FACELESS_RUN
  const extraBroll = { id: 'C05', room: 'salon', startSec: 5.1, endSec: 6.3, camera: { cam: 'detail', zone: 'door', move: 'pan' }, actors: [] };
  const tooManyBroll = auditCoverage([hook, detailCut, topCut, phoneCut, extraBroll]);
  assert.equal(ofCode(tooManyBroll, 'FACELESS_RUN').length, 1);
  assert.equal(ofCode(tooManyBroll, 'FACELESS_RUN')[0].cause.intentionalBrollCount, 4);
});

test('WEAK_HOOK: blocking error when C01 > 2.0s or lacks a hook element; passes on valid hooks', () => {
  // 1. Failing: slow wide on back, 2.5s
  const weakWide = [{
    id: 'C01', room: 'salon', startSec: 0, endSec: 2.5,
    camera: { cam: 'wide', on: 'a', view: 'back', move: 'pull' },
    actors: [{ id: 'a' }],
  }];
  const [err1] = ofCode(auditCoverage(weakWide), 'WEAK_HOOK');
  assert.equal(err1.severity, 'error');
  assert.equal(err1.cause.tooLong, true);
  assert.equal(err1.cause.hasHook, false);

  // 2. Failing: <= 2.0s but plain medium push with no VFX/title/tight framing
  const plainShort = [{
    id: 'C01', room: 'salon', startSec: 0, endSec: 1.8,
    camera: { cam: 'medium', on: 'a', move: 'push' },
    actors: [{ id: 'a' }],
  }];
  const [err2] = ofCode(auditCoverage(plainShort), 'WEAK_HOOK');
  assert.equal(err2.severity, 'error');
  assert.equal(err2.cause.tooLong, false);
  assert.equal(err2.cause.hasHook, false);

  // 3. Failing: tight close-up with VFX, but 2.1s (> 2.0s strict threshold)
  const longClose = [{
    id: 'C01', room: 'salon', startSec: 0, endSec: 2.1,
    camera: { cam: 'close', on: 'a', move: 'snap' },
    vfx: [{ type: 'impact_flash' }],
    actors: [{ id: 'a' }],
  }];
  const [err3] = ofCode(auditCoverage(longClose), 'WEAK_HOOK');
  assert.equal(err3.severity, 'error');
  assert.equal(err3.cause.tooLong, true);
  assert.equal(err3.cause.hasHook, true);

  // 4. Passing variants (all <= 2.0s)
  const passingHooks = [
    { id: 'C01', room: 'salon', startSec: 0, endSec: 2.0, camera: { cam: 'close', on: 'a', move: 'push' }, actors: [{ id: 'a' }] },
    { id: 'C01', room: 'salon', startSec: 0, endSec: 1.6, camera: { cam: 'detail', zone: 'clock', move: 'push' }, actors: [] },
    { id: 'C01', room: 'salon', startSec: 0, endSec: 1.8, camera: { cam: 'top', zone: 'table', move: 'pull' }, actors: [] },
    { id: 'C01', room: 'salon', startSec: 0, endSec: 1.7, camera: { cam: 'wide', on: 'a', move: 'whip' }, actors: [{ id: 'a' }] },
    { id: 'C01', room: 'salon', startSec: 0, endSec: 1.5, camera: { cam: 'medium', on: 'a', move: 'push' }, vfx: [{ type: 'burst' }], actors: [{ id: 'a' }] },
    { id: 'C01', room: 'salon', startSec: 0, endSec: 1.9, camera: { cam: 'medium', on: 'a', move: 'push' }, overlay: { type: 'title_card', title: '3 HEURES DU MATIN' }, actors: [{ id: 'a' }] },
    { id: 'C01', room: 'salon', startSec: 0, endSec: 1.8, camera: { cam: 'medium', on: 'a', move: 'push' }, transition: 'flash', actors: [{ id: 'a' }] },
  ];
  for (const h of passingHooks) {
    assert.equal(hasHookElement(h), true);
    assert.equal(ofCode(auditCoverage([h]), 'WEAK_HOOK').length, 0, `expected hook to pass: ${JSON.stringify(h.camera)}`);
  }

  // Pre-render audit also blocks WEAK_HOOK at 0 GPU cost
  const pre = auditEpisodePreRender({ cast: [{ id: 'a' }], cuts: weakWide }, { salon: { items: [] } }, null, []);
  assert.ok(pre.blocking.some((b) => b.includes('WEAK_HOOK (C01)')));
});

test('LOW_ENERGY_CUT: cuts <= 1.5s exempt; cuts > 1.5s static without events flagged; events clear it', () => {
  const shortStatic = { id: 'C01', room: 'salon', startSec: 0, endSec: 1.5, camera: { cam: 'close', on: 'a', move: 'still' }, actors: [{ id: 'a' }] };
  const longStatic = { id: 'C02', room: 'salon', startSec: 1.5, endSec: 3.4, camera: { cam: 'medium', on: 'a', move: 'static' }, actors: [{ id: 'a' }] };
  const issues = auditCoverage([shortStatic, longStatic]);
  const low = ofCode(issues, 'LOW_ENERGY_CUT');
  assert.deepEqual(low.map((i) => i.cutId), ['C02']);

  // Every valid energy event passes even on a > 1.5s static shot
  const energized = [
    { ...longStatic, camera: { cam: 'medium', on: 'a', move: 'push' } },
    { ...longStatic, camera: { cam: 'medium', on: 'a', move: 'still', beats: [{ atLocalSec: 0.8, cam: 'close' }] } },
    { ...longStatic, camera: { cam: 'medium', on: 'a', move: 'still', rail: [{ pos: [0, 1.4, 2] }, { pos: [1, 1.4, 2] }] } },
    { ...longStatic, vfx: [{ type: 'dramatic_vignette' }] },
    { ...longStatic, sfx: [{ clip: 'door_creak' }] },
    { ...longStatic, overlay: { type: 'stamp', text: 'MINUIT' } },
    { ...longStatic, transition: 'whip' },
  ];
  for (const c of energized) {
    assert.equal(hasShotEnergyEvent(c), true);
    assert.equal(ofCode(auditCoverage([shortStatic, c]), 'LOW_ENERGY_CUT').length, 0);
  }
  // Episode-level SFX anchored inside the cut window also energizes the cut
  assert.equal(hasShotEnergyEvent(longStatic, [{ clip: 'boom_impact', atSec: 2.1 }]), true);
  assert.equal(ofCode(auditCoverage([shortStatic, longStatic], { sfx: [{ clip: 'boom_impact', atSec: 2.1 }] }), 'LOW_ENERGY_CUT').length, 0);
});

test('camera move variety (> 55% monotony/static overuse, 3-in-a-row streak) & VFX/transition metrics', () => {
  const mk = (i, move, extra = {}) => ({
    id: `C0${i + 1}`,
    room: 'salon',
    startSec: i * 1.4,
    endSec: (i + 1) * 1.4,
    camera: { cam: i === 0 ? 'close' : (i % 2 ? 'medium' : 'wide'), on: 'a', side: i % 2 ? 'left' : 'right', move },
    actors: [{ id: 'a' }],
    ...extra,
  });

  // 4/5 static (80% > 55%) + 3 still in a row
  const tooStatic = [mk(0, 'still'), mk(1, 'still'), mk(2, 'still'), mk(3, 'push'), mk(4, 'still')];
  const staticIssues = auditCoverage(tooStatic);
  assert.equal(ofCode(staticIssues, 'STATIC_OVERUSE').length, 1);
  assert.equal(ofCode(staticIssues, 'CAMERA_MOVE_STREAK').length, 1);
  assert.deepEqual(ofCode(staticIssues, 'CAMERA_MOVE_STREAK')[0].cause.cuts, ['C01', 'C02', 'C03']);

  // 4/5 push (80% > 55%) + 3 push_in in a row
  const tooPush = [mk(0, 'push_in'), mk(1, 'push'), mk(2, 'dolly_in'), mk(3, 'pull'), mk(4, 'push')];
  const pushIssues = auditCoverage(tooPush);
  assert.equal(ofCode(pushIssues, 'CAMERA_MOVE_MONOTONY').length, 1);
  assert.equal(ofCode(pushIssues, 'CAMERA_MOVE_STREAK').length, 1);

  // Varied 6-cut episode with VFX & transitions passes cleanly with zero monotony/streak/VFX warnings
  const varied = [
    mk(0, 'snap', { vfx: [{ type: 'impact_flash' }] }),
    mk(1, 'pull', { camera: { cam: 'wide', on: 'a', move: 'pull' } }),
    mk(2, 'pan', { camera: { cam: 'detail', zone: 'clock', move: 'pan' }, actors: [] }),
    mk(3, 'push', { camera: { cam: 'close', on: 'a', view: 'profile', move: 'push' }, transition: 'whip' }),
    mk(4, 'still', { camera: { cam: 'top', zone: 'table', move: 'still' }, actors: [] }),
    mk(5, 'whip', { camera: { cam: 'medium', on: 'a', view: 'reverse', move: 'whip' }, vfx: [{ type: 'burst' }] }),
  ];
  const cleanIssues = auditCoverage(varied);
  for (const forbidden of ['WEAK_HOOK', 'LOW_ENERGY_CUT', 'STATIC_OVERUSE', 'CAMERA_MOVE_MONOTONY', 'CAMERA_MOVE_STREAK', 'NO_VFX_USED', 'NO_TRANSITIONS_USED']) {
    assert.equal(ofCode(cleanIssues, forbidden).length, 0, `unexpected ${forbidden}: ${JSON.stringify(cleanIssues)}`);
  }

  // 6-cut episode with 0 VFX and 0 marked transitions triggers NO_VFX_USED and NO_TRANSITIONS_USED
  const bare6 = [
    mk(0, 'push', { camera: { cam: 'close', on: 'a', move: 'push' } }),
    mk(1, 'pull'),
    mk(2, 'pan'),
    mk(3, 'push'),
    mk(4, 'pull'),
    mk(5, 'pan'),
  ];
  const bareIssues = auditCoverage(bare6);
  assert.equal(ofCode(bareIssues, 'NO_VFX_USED').length, 1);
  assert.equal(ofCode(bareIssues, 'NO_TRANSITIONS_USED').length, 1);

  const summary = summarizeCoverage(varied);
  assert.equal(summary.vfxCount, 2);
  assert.equal(summary.cutsWithVfx, 2);
  assert.equal(summary.transitionCount, 3);
  assert.equal(summary.brollCuts, 2);
  assert.equal(summary.hookStrong, true);
});

test('full-frame phone shot, foreground blur, transitions, validation, schemas & crew wiring', () => {
  // Timeline validation accepts detail, top, phone, view, zone, foreground, transition, phoneShot
  const scenes = { salon: SAMPLE_ROOM };
  const cast = new Set(['a', 'b']);
  const ep = {
    durationSec: 6.0,
    cuts: [
      { id: 'C01', startSec: 0, endSec: 1.5, room: 'salon', foreground: 'plant', transition: 'whip', camera: { cam: 'detail', zone: 'clock', move: 'snap' }, actors: [] },
      { id: 'C02', startSec: 1.5, endSec: 3.0, room: 'salon', camera: { cam: 'top', zone: 'table', move: 'pull', height: 1.3 }, actors: [] },
      { id: 'C03', startSec: 3.0, endSec: 4.5, room: 'salon', camera: { cam: 'phone', move: 'push' }, phoneShot: { groupTitle: 'Lycée', messages: [{ at: 3.1, sender: 'Lina', text: 'Viens vite !' }] }, actors: [] },
      { id: 'C04', startSec: 4.5, endSec: 6.0, room: 'salon', fg: 'doorframe', camera: { cam: 'medium', on: 'a', view: 'reverse', zone: 'window', move: 'pan' }, actors: [{ id: 'a', pos: [0, 0, 0] }, { id: 'b', pos: [0, 0, 1] }] },
    ],
  };
  validateEpisodeTimeline(ep, scenes, [], cast);

  // Rejects invalid view / foreground / transition
  assert.throws(() => validateEpisodeTimeline({
    durationSec: 1.5,
    cuts: [{ ...ep.cuts[3], startSec: 0, endSec: 1.5, camera: { cam: 'medium', on: 'a', view: 'upside_down' } }],
  }, scenes, [], cast), /invalid camera\.view/);
  assert.throws(() => validateEpisodeTimeline({
    durationSec: 1.5,
    cuts: [{ ...ep.cuts[0], foreground: 'spaceship' }],
  }, scenes, [], cast), /invalid foreground/);
  assert.throws(() => validateEpisodeTimeline({
    durationSec: 1.5,
    cuts: [{ ...ep.cuts[0], transition: 'star_wipe' }],
  }, scenes, [], cast), /invalid transition/);

  // 2D renderers execute cleanly on mock canvas context
  const ctx = makeMockCtx();
  drawOverlays2D(ctx, ep.cuts[2], 3.5, 1080, 1920);
  assert.ok(ctx.ops.some((op) => Array.isArray(op) && op[0] === 'fillText' && op[1] === 'Lycée'));
  assert.ok(ctx.ops.some((op) => Array.isArray(op) && op[0] === 'fillText' && op[1] === 'Viens vite !'));

  const ctx2 = makeMockCtx();
  drawFullFramePhone2D(ctx2, { name: 'Camille', time: '22:05', battery: '42%', messages: [{ at: 0, from: 'me', text: 'J arrive' }], typing: { at: 0.2, durSec: 1.0 }, notify: { at: 0.1, text: 'Appel manqué' } }, 0.5, 0, 1080, 1920);
  assert.ok(ctx2.ops.some((op) => Array.isArray(op) && op[0] === 'fillText' && op[1] === 'Camille'));
  assert.ok(ctx2.ops.some((op) => Array.isArray(op) && op[0] === 'fillText' && op[1] === 'Appel manqué'));

  for (const kind of VALID_FOREGROUND_KINDS) {
    drawForegroundDepth2D(makeMockCtx(), kind, 0.5, 1080, 1920, 1);
  }
  for (const tr of ['whip', 'flash', 'fade', 'glitch', 'blackout']) {
    drawCutTransition2D(makeMockCtx(), tr, 0.05, 0, 1080, 1920);
  }

  // Schema sync + QA hints + reviewer routing + planCoverage propagation
  assert.deepEqual(tsSchemas.CAMERA_SCHEMA, mjsSchemas.CAMERA_SCHEMA);
  for (const code of ['WEAK_HOOK', 'LOW_ENERGY_CUT', 'STATIC_OVERUSE', 'CAMERA_MOVE_MONOTONY', 'CAMERA_MOVE_STREAK', 'FACELESS_STAGING_GAP', 'NO_VFX_USED', 'NO_TRANSITIONS_USED']) {
    assert.ok(buildQaFixHint({ code })?.hint, `missing QA hint for ${code}`);
  }
  assert.ok(classifyReviewSpecialists({ blocking: ['WEAK_HOOK (C01): duration 2.8s'] }).includes('director_of_photography'));

  const planned = planCoverage([
    { id: 'C01', room: 'salon', card: { cam: 'detail', zone: 'clock' } },
    { id: 'C02', room: 'salon', card: { cam: 'medium', view: 'profile', zone: 'window', people: [{ who: 'a' }] } },
  ]);
  assert.equal(planned[0].cam, 'detail');
  assert.equal(planned[0].zone, 'clock');
  assert.equal(planned[1].view, 'profile');
  assert.equal(planned[1].zone, 'window');

  // DoP brief teaches all new Lot B mechanics
  const crew = read('../src/orchestrator/studio3d-crew.ts');
  for (const token of ['cam: "detail"', 'cam: "top"', 'cam: "phone"', 'camera.view', 'camera.zone', 'WEAK_HOOK', 'LOW_ENERGY_CUT', 'CAMERA_MOVE_STREAK']) {
    assert.ok(crew.includes(token), `DoP brief missing ${token}`);
  }
});
