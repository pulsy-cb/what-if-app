// Phase C: shot cameras. Our own implementation; CozyClay's buildShotCameraTracks / cameraMoveAt are the oracle (same
// inputs, same answer), used here only, when a CozyClay checkout is present.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { shotCamera } from '../studio-3d/dressing/camera.mjs';

const CC = process.env.COZYCLAY_DIR || '/home/azy/Musique/2d/CozyClay';
const has = existsSync(`${CC}/src/camera-direction.js`);
const dir = has ? await import(`${CC}/src/camera-direction.js`) : null, move = has ? await import(`${CC}/src/camera-move.js`) : null;

const F = 200, fps = 24, film = { aspect: 16 / 9, sensor: 'fullFrame' }, filmback = { aspectRatio: 16 / 9, sensorId: 'fullFrame' };
// a walk that turns, with a stop in the middle; a second body standing still
const walker = (f) => { const t = Math.min(f, 80) + Math.max(0, f - 120); return { x: 2 * Math.sin(t / 60), y: 1.3, z: t * 0.04 }; };
const stander = () => ({ x: 3, y: 1.25, z: 4 });
const aimAt = (id, f) => (id === 'a' ? walker(f) : id === 'b' ? stander() : null);
const subjectTrack = Array.from({ length: F }, (_, f) => ({ ...walker(f), rot: 0 }));
const env = (g) => Array.from({ length: 24 }, (_, i) => g(i / 23));
const SHOTS = [
  { id: 'aimed', startFrame: 0, endFrame: 99, cameraKeys: [], camera: { mode: 'rail', cameraRail: [{ x: -2, z: -1 }, { x: -2, z: -1 }, { x: 0, z: 1.5 }, { x: 3.5, z: 2 }], aim: { ids: ['a', 'b'], height: 1.2 }, focalMm: 35,
    craneHeight: { points: [{ t: 0, height: 1.2 }, { t: 0.4, height: 2.4, yawDeg: 10 }, { t: 1, height: 1.6 }] }, dollyTiming: { cuts: [{ t: 0.3, d: 0.6 }], envelopes: [env((x) => 1 + x), env((x) => 2 - x)] }, head: { yawDeg: -5, pitchDeg: 3 } } },
  { id: 'chest', startFrame: 100, endFrame: 199, cameraKeys: [], camera: { mode: 'rail', cameraRail: [{ x: 4, z: 0 }, { x: 4, z: 6 }], aim: { ids: ['a'] }, railFollow: { mode: 'range', startFrame: 20, endFrame: 80 } } },
  { id: 'follows', startFrame: 0, endFrame: 199, cameraKeys: [], camera: { mode: 'rail', cameraRail: [{ x: -1, z: -3 }, { x: -1.5, z: 3 }, { x: 0, z: 9 }], followCam: { distance: 2.5, height: 1.5 } } },
  { id: 'free', startFrame: 0, endFrame: 199, cameraKeys: [], camera: { mode: 'follow', followCam: { distance: 3.2, height: 1.7, orbitOffsetDeg: 30, lead: 0.4 } } },
];

const same = (ours, theirs, where) => {
  for (const k of ['x', 'y', 'z']) assert.ok(Math.abs(ours.pos.x !== undefined ? ours.pos[k] - theirs.pos[k] : NaN) < 1e-6, `${where} pos.${k}: ${ours.pos[k]} vs ${theirs.pos[k]}`);
  assert.ok(Math.abs(Math.atan2(Math.sin(ours.yaw - theirs.yaw), Math.cos(ours.yaw - theirs.yaw))) < 1e-6, `${where} yaw ${ours.yaw} vs ${theirs.yaw}`);
  assert.ok(Math.abs(ours.pitch - theirs.pitch) < 1e-6, `${where} pitch ${ours.pitch} vs ${theirs.pitch}`);
  if (theirs.fovDeg !== undefined) assert.ok(Math.abs(ours.fovDeg - theirs.fovDeg) < 1e-6, `${where} fov ${ours.fovDeg} vs ${theirs.fovDeg}`);
};

test('rail and follow cameras match CozyClay frame by frame (dolly schedule, crane, aim, lens, head, distance correction, steadicam)', { skip: !has && 'no CozyClay checkout' }, () => {
  for (const shot of SHOTS) {
    const theirs = dir.buildShotCameraTracks({ shots: [shot], subjectTrack, fps, filmback, fovDeg: 45, aimAt: (id, f) => aimAt(id, f), yawDegOf: () => 0 });
    const ours = shotCamera(shot, { fps, film, fovDeg: 45, aimAt, subjectAt: (f) => subjectTrack[f], yawDeg: 0 });
    let compared = 0;
    for (let f = shot.startFrame; f <= shot.endFrame; f++) {
      if (!theirs[f]) continue;
      same(ours.frames[f - shot.startFrame], theirs[f], `${shot.id} f${f}`); compared++;
    }
    assert.ok(compared >= 50, `${shot.id}: ${compared} frames compared`);
  }
});

test('keyed moves match CozyClay: subject-centred orbit, eases, lens in millimetres', { skip: !has && 'no CozyClay checkout' }, () => {
  const fr = (x, y, z, yaw, pitch, fovDeg) => ({ pos: { x, y, z }, yaw, pitch, fovDeg });
  const keys = [{ frame: 10, framing: fr(-2, 1.6, -2, -2.4, -0.2, 50), ease: 'linear' }, { frame: 70, framing: fr(3, 2.1, 1, 1.9, -0.35, 30) }, { frame: 150, framing: fr(1, 1.4, 6, -0.4, -0.1, 40), ease: 'easeOut' }, { frame: 190, framing: fr(1, 1.4, 6, -0.4, -0.1, 40) }];
  const shot = { id: 'k', startFrame: 0, endFrame: 199, cameraKeys: keys, camera: { mode: 'keys' } };
  const ours = shotCamera(shot, { fps, film, aimAt, subjectAt: (f) => subjectTrack[f] });
  for (let f = 0; f < 200; f += 3) same(ours.frames[f], move.cameraMoveAt(keys, (at) => subjectTrack[at], f, filmback), `keys f${f}`);
});

test('the body is held in the picture as CozyClay holds it (follow: turn and back away; following rail: turn only)', { skip: !has && 'no CozyClay checkout' }, () => {
  // a walker who crouches to the floor, then raises both arms high, then lies down along the path
  const body = (f) => {
    const c = walker(f), low = f > 60 && f < 110 ? 0.9 : 0, up = f > 130 && f < 170 ? 0.8 : 0, lie = f > 180;
    const pts = [[0, 0.05, 0], [0, 0.95 - low * 0.5, 0], [0, 1.45 - low, 0], [0, 1.7 - low + up * 0.6, 0], [0.4, 1.3 - low + up * 1.2, 0.1], [-0.4, 1.3 - low + up * 1.2, -0.1], [0.15, 0.05, 0.3], [-0.15, 0.05, -0.2]];
    return pts.map(([x, y, z]) => (lie ? [c.x + y, 0.2 + x * 0.2, c.z + z] : [c.x + x, y, c.z + z]));
  };
  const shots = [SHOTS[3], { ...SHOTS[3], id: 'close', camera: { mode: 'follow', followCam: { distance: 1.4, height: 1.2 } } }, SHOTS[2]];
  for (const shot of shots) {
    const theirs = dir.buildShotCameraTracks({ shots: [shot], subjectTrack, fps, filmback, fovDeg: 45, aimAt: (id, f) => aimAt(id, f), yawDegOf: () => 0, bodyAt: body });
    const ours = shotCamera(shot, { fps, film, fovDeg: 45, aimAt, subjectAt: (f) => subjectTrack[f], yawDeg: 0, bodyAt: body });
    let compared = 0;
    for (let f = shot.startFrame; f <= shot.endFrame; f++) { if (!theirs[f]) continue; same(ours.frames[f - shot.startFrame], theirs[f], `hold ${shot.id} f${f}`); compared++; }
    assert.ok(compared >= 100, `${shot.id}: ${compared}`);
  }
});
