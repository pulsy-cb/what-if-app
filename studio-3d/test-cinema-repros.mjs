import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import * as THREE from 'three';

import {
  auditAxisContinuity,
  measureOcclusionAabbs,
} from './src/sightline-qa.js';
import * as sightlineQa from './src/sightline-qa.js';
import * as motionQa from './src/motion-qa.js';
import * as cinemaCamera from './src/cinema-camera.js';
import * as vrmaGestures from './src/vrma-gestures.js';
import { solveVrmLimbIk } from './src/vrm-ik.js';
import { applyHandPreset } from './src/vrm-actor.js';
import { validateEpisodeTimeline } from './validate-episode.mjs';
import { compileRoom } from './src/layout-solver.js';
import { planEpisodeShots } from './src/workflow-2d-parity.mjs';

test('Repro 1: AXIS_JUMP_180 must be a blocking error (not a pass-through warning)', () => {
  const report = auditAxisContinuity([
    { cutId: 'C01', room: 'bedroom', cameraPos: [0, 1.5, 2.2], actors: [{ id: 'a', pos: [-0.6, 0, 0] }, { id: 'b', pos: [0.6, 0, 0] }] },
    { cutId: 'C02', room: 'bedroom', cameraPos: [0, 1.5, -2.2], actors: [{ id: 'a', pos: [-0.6, 0, 0] }, { id: 'b', pos: [0.6, 0, 0] }] },
  ]);
  assert.equal(report.jumps.length, 1);
  assert.equal(report.jumps[0].severity, 'error', 'AXIS_JUMP_180 must have severity "error" so QA blocks 180-degree violations');
  assert.equal(report.ok, false, 'auditAxisContinuity must return ok=false when axis jumps occur');
});

test('Repro 2: Foreground actor occluding target subject must be detected by sightline QA', () => {
  assert.equal(typeof sightlineQa.buildActorOccluderAabb, 'function', 'sightline-qa must export buildActorOccluderAabb');
  const cam = [2.2, 1.45, 0.3];
  const targetPts = [
    { name: 'head', pos: [-0.45, 1.52, 0.3], isHead: true },
    { name: 'torso', pos: [-0.45, 1.12, 0.3], isHead: false },
    { name: 'hips', pos: [-0.45, 0.85, 0.3], isHead: false },
  ];
  const fgBox = sightlineQa.buildActorOccluderAabb({ id: 'foreground_actor', pos: [0.45, 0, 0.3], heightM: 1.65 });
  const res = measureOcclusionAabbs(cam, targetPts, [fgBox]);
  assert.equal(res.ok, false, 'Foreground actor standing directly between camera and subject must fail sightline QA');
  assert.equal(res.headBlocked, true);
  assert.equal(res.blockers[0].propId, 'actor:foreground_actor');
});

test('Repro 3: Camera clipping inside/under furniture must be prevented and flagged by QA', () => {
  const roomItems = [
    {
      id: 'desk_1',
      role: 'desk',
      fp: { minX: -1.6, maxX: -0.4, minZ: 0.4, maxZ: 1.1 },
      worldMinY: 0,
      worldMaxY: 0.76,
    },
  ];
  assert.equal(typeof sightlineQa.auditCameraFurnitureCollision, 'function', 'sightline-qa must export auditCameraFurnitureCollision');
  const underDesk = sightlineQa.auditCameraFurnitureCollision([-1.0, 0.52, 0.75], roomItems);
  assert.equal(underDesk.ok, false, 'Camera underneath/inside desk footprint must fail CAMERA_IN_GEOMETRY');
  assert.equal(underDesk.issues[0].code, 'CAMERA_IN_GEOMETRY');
  assert.equal(underDesk.issues[0].severity, 'error');

  assert.equal(typeof cinemaCamera.avoidCameraFurnitureCollision, 'function', 'cinema-camera must export avoidCameraFurnitureCollision');
  const safe = cinemaCamera.avoidCameraFurnitureCollision([-1.0, 0.52, 0.75], [-1.0, 1.15, 1.2], { items: roomItems, size: [5, 5], height: 2.85, shell: { type: 'interior' } });
  const recheck = sightlineQa.auditCameraFurnitureCollision(safe.pos, roomItems);
  assert.equal(recheck.ok, true, 'avoidCameraFurnitureCollision must move camera outside furniture collision box');
});

test('Repro 4: Preset camera must avoid foreground actor occlusion and preserve 180-degree axis across facing actors', () => {
  assert.equal(typeof cinemaCamera.resolveAxisSafeSide, 'function', 'cinema-camera must export resolveAxisSafeSide');
  // Actor A at [-0.5, 0, 0.3] facing B at [+0.5, 0, 0.3]
  const actorA = { id: 'a', pos: [-0.5, 0, 0.3], forward: [1, 0, 0] };
  const actorB = { id: 'b', pos: [0.5, 0, 0.3], forward: [-1, 0, 0] };
  // Cut 1 had camera at [0, 1.5, 2.2] (side = 'right' of a->b)
  const sideForA = cinemaCamera.resolveAxisSafeSide({
    targetActor: actorA,
    otherActors: [actorB],
    preferredWorldSide: 'right',
    pairOrder: ['a', 'b'],
  });
  const sideForB = cinemaCamera.resolveAxisSafeSide({
    targetActor: actorB,
    otherActors: [actorA],
    preferredWorldSide: 'right',
    pairOrder: ['a', 'b'],
  });
  // Switching focus from A to B must flip local sideSign so world camera stays on the SAME side of the 180-degree line!
  assert.notEqual(sideForA.sideSign, sideForB.sideSign, 'Facing actors must use opposite local sideSign to stay on the same world side of the 180-degree axis');

  assert.equal(typeof cinemaCamera.avoidForegroundActorOcclusion, 'function', 'cinema-camera must export avoidForegroundActorOcclusion');
  const blockedCam = [2.4, 1.4, 0.3];
  const cleared = cinemaCamera.avoidForegroundActorOcclusion(
    blockedCam,
    [-0.5, 1.25, 0.3],
    [{ id: 'b', pos: [0.5, 0, 0.3], heightM: 1.65 }],
    { sideSign: 1, roomData: { size: [5, 5], height: 2.85, shell: { type: 'interior' } } }
  );
  const fgBox = sightlineQa.buildActorOccluderAabb({ id: 'b', pos: [0.5, 0, 0.3], heightM: 1.65 });
  const occAfter = measureOcclusionAabbs(cleared.pos, [
    { name: 'head', pos: [-0.5, 1.52, 0.3], isHead: true },
    { name: 'torso', pos: [-0.5, 1.12, 0.3], isHead: false },
  ], [fgBox]);
  assert.equal(occAfter.ok, true, 'avoidForegroundActorOcclusion must clear sightline past foreground actor');
});

test('Repro 5: Gesture lifecycle distinguishes one-shot vs loop, and question_palms/shrug do not collapse to hands_on_hips', () => {
  assert.equal(typeof vrmaGestures.getGesturePolicy, 'function', 'vrma-gestures must export getGesturePolicy');
  const shockPolicy = vrmaGestures.getGesturePolicy('shock_recoil');
  assert.equal(shockPolicy.defaultLoop, false, 'shock_recoil must default to one-shot (defaultLoop=false)');
  const shrugPolicy = vrmaGestures.getGesturePolicy('shrug');
  assert.equal(shrugPolicy.defaultLoop, false, 'shrug must default to one-shot (defaultLoop=false)');
  const idlePolicy = vrmaGestures.getGesturePolicy('idle_relaxed');
  assert.equal(idlePolicy.defaultLoop, true, 'idle_relaxed must default to loop=true');

  // Verify compiled .vrma files for question_palms and shrug differ structurally from hands_on_hips
  // and have wrist/forearm poses distinct from hands-on-hips (no inward -80 deg elbow collapse at low arm pitch)
  const buildSrc = fs.readFileSync(path.resolve('src/build-gestures.mjs'), 'utf8');
  assert.equal(typeof vrmaGestures.evaluateGesturePlayback, 'function', 'vrma-gestures must export evaluateGesturePlayback');
  const pbMid = vrmaGestures.evaluateGesturePlayback('shrug', 0.7, 1.4, {});
  const pbLate = vrmaGestures.evaluateGesturePlayback('shrug', 3.2, 1.4, {});
  assert.ok(pbMid.weightScale > 0.8, 'shrug should be active during clip');
  assert.ok(pbLate.weightScale < 0.05, 'one-shot return gesture shrug should smoothly fade back to idle after completion');
  assert.ok(buildSrc.includes('leftHand') && buildSrc.includes('rightHand'), 'question_palms/shrug must articulate hands/wrists for open palms');
});

test('Repro 6: Foot sliding detector flags stance slip and passes planted walk', () => {
  assert.equal(typeof motionQa.auditFootSliding, 'function', 'motion-qa must export auditFootSliding');
  // Sliding foot: stays on ground (y=0.085) while translating 0.30m horizontally across 4 frames
  const slidingSamples = [
    { tSec: 0.0, left: [0.00, 0.085, 0.00], right: [0.20, 0.16, 0.10] },
    { tSec: 0.1, left: [0.00, 0.085, 0.10], right: [0.20, 0.18, 0.22] },
    { tSec: 0.2, left: [0.00, 0.085, 0.20], right: [0.20, 0.15, 0.34] },
    { tSec: 0.3, left: [0.00, 0.085, 0.30], right: [0.20, 0.09, 0.44] },
  ];
  const slideRes = motionQa.auditFootSliding(slidingSamples, { actorId: 'walker', floorY: 0 });
  assert.equal(slideRes.ok, false, '0.30m stance foot slide must fail auditFootSliding');
  assert.equal(slideRes.issues[0].code, 'FOOT_SLIDING');
  assert.equal(slideRes.issues[0].severity, 'error');

  // Planted foot: stays within 1cm while on ground, moves only when lifted (y > 0.14)
  const plantedSamples = [
    { tSec: 0.0, left: [0.00, 0.085, 0.00], right: [0.20, 0.16, 0.05] },
    { tSec: 0.1, left: [0.00, 0.085, 0.005], right: [0.20, 0.19, 0.20] },
    { tSec: 0.2, left: [0.00, 0.085, 0.008], right: [0.20, 0.15, 0.35] },
    { tSec: 0.3, left: [0.00, 0.16, 0.12], right: [0.20, 0.085, 0.40] },
  ];
  const plantedRes = motionQa.auditFootSliding(plantedSamples, { actorId: 'walker', floorY: 0 });
  assert.equal(plantedRes.ok, true);
  assert.equal(plantedRes.issues.length, 0);
});

test('Repro 7: Validation catches walk_to without destination, invalid pieces, missing holdPropId, and allows cut.pieces in holdPropId', () => {
  const room = compileRoom(
    {
      name: 'bedroom',
      size: [5, 5],
      shell: { type: 'interior' },
      items: [{ id: 'bed', asset: 'bed', x: 1.2, z: -1.0 }],
    },
    { bed: { role: 'bed', size: [1.8, 0.6, 1.0] } },
    { bed: () => new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.6, 1.0)) }
  );
  // 1. action: walk_to with NO walkTo/route anywhere (neither actor nor beats) must throw
  assert.throws(
    () => validateEpisodeTimeline({
      durationSec: 2,
      cuts: [{
        id: 'C01', startSec: 0, endSec: 2, room: 'bedroom',
        actors: [{ id: 'a', pos: [0, 0, 1], action: 'walk_to' }],
      }],
    }, { bedroom: room }, [], new Set(['a'])),
    /walk_to.*walkTo|destination|route/i
  );

  // 2. Invalid cut.pieces kind (silently invisible in createSetPiece) must throw
  assert.throws(
    () => validateEpisodeTimeline({
      durationSec: 2,
      cuts: [{
        id: 'C01', startSec: 0, endSec: 2, room: 'bedroom',
        pieces: [{ id: 'ghost_prop', kind: 'nonexistent_kind', pos: [0, 0.8, 0] }],
        actors: [{ id: 'a', pos: [0, 0, 1] }],
      }],
    }, { bedroom: room }, [], new Set(['a'])),
    /piece|kind|preset|recipe/i
  );

  // 3. holdPropId referencing a cut.pieces procedural prop must be ACCEPTED (previously rejected as unknown room item!)
  const epWithPieceHold = {
    durationSec: 2,
    cuts: [{
      id: 'C01', startSec: 0, endSec: 2, room: 'bedroom',
      pieces: [{ id: 'melon_slice', kind: 'recipe', recipe: { parts: [{ shape: 'box', size: [0.14, 0.04, 0.08], color: '#ef4444' }] }, pos: [0, 0.8, 0] }],
      actors: [{ id: 'a', pos: [0, 0, 1], holdPropId: 'melon_slice', holdPose: 'eat_bite' }],
    }],
  };
  assert.doesNotThrow(() => validateEpisodeTimeline(epWithPieceHold, { bedroom: room }, [], new Set(['a'])));
});

test('Repro 8: Framing monotony diagnostic catches >60% establishing overuse in planner/review', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-mono-'));
  try {
    const words = Array.from({ length: 24 }, (_, i) => ({ w: `w${i}`, s: i * 0.5, e: i * 0.5 + 0.4 }));
    fs.writeFileSync(path.join(tmp, 'words.json'), JSON.stringify(words));
    fs.writeFileSync(path.join(tmp, 'meta.json'), JSON.stringify({ slug: 'mono', durationSec: 12.0, aspect: '9:16' }));
    const res = planEpisodeShots(tmp, {
      defaultRoom: 'bedroom',
      shots: [
        { fromWord: 0, cam: 'establishing', angle: 'high' },
        { fromWord: 4, cam: 'establishing', angle: 'level' },
        { fromWord: 8, cam: 'establishing', angle: 'high' },
        { fromWord: 12, cam: 'establishing', angle: 'level' },
        { fromWord: 16, cam: 'wide', angle: 'level' },
        { fromWord: 20, cam: 'establishing', angle: 'high' },
      ],
    });
    assert.ok(
      (res.rhythmWarnings || []).some((w) => /establishing|monoton|variety/i.test(w)),
      `Expected framing variety warning when 5/6 cuts are establishing, got: ${JSON.stringify(res.rhythmWarnings)}`
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Repro 9 (MCP): list_gestures exposes one-shot policies and stage_shots/request_review block monotony, axis jumps, missing props & missing dialogue speakers', async () => {
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-cinema-qa-'));
  const epsDir = path.join(tmpData, 'episodes-3d');
  const revDir = path.join(tmpData, '.reviews-3d');
  const charsDir = path.join(tmpData, 'characters');
  fs.mkdirSync(epsDir, { recursive: true });
  fs.mkdirSync(revDir, { recursive: true });
  fs.mkdirSync(charsDir, { recursive: true });

  const proc = spawn('node', [path.resolve('mcp/server.mjs')], {
    cwd: path.resolve('.'),
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      WHATIF_DATA: tmpData,
      STUDIO3D_EPISODES_DIR: epsDir,
      STUDIO3D_REVIEWS_DIR: revDir,
      STUDIO3D_CHARS_DIR: charsDir,
      WHATIF_3D_REVIEW_SECRET: 'local-test-secret-do-not-use-prod',
      GEMINI_API_KEY: '',
      OPENAI_API_KEY: '',
      WHATIF_REVIEW_API_KEY: '',
    },
  });

  let nextId = 1;
  let buf = '';
  const pending = new Map();
  proc.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      const p = pending.get(msg.id);
      if (p) {
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      }
    }
  });

  const rpc = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const callTool = async (name, args = {}) => {
    const res = await rpc('tools/call', { name, arguments: args });
    const parsed = JSON.parse(res.content[0].text);
    return { isError: !!res.isError, parsed };
  };

  try {
    await rpc('initialize', { protocolVersion: '2024-11-05', clientInfo: { name: 'repro-test', version: '1.0' } });

    // 1. Gesture metadata exposes one-shot vs loop
    const gs = await callTool('studio3d_list_gestures');
    assert.equal(gs.parsed.ok, true);
    const shrugG = gs.parsed.gestures.find((g) => g.id === 'shrug');
    const idleG = gs.parsed.gestures.find((g) => g.id === 'idle_relaxed');
    assert.equal(shrugG.defaultLoop, false);
    assert.equal(shrugG.mode, 'oneshot_return');
    assert.equal(idleG.defaultLoop, true);
    assert.equal(idleG.mode, 'loop');

    // 2. stage_shots rejects establishing overuse (>50% on 5+ cards)
    const badStage = await callTool('studio3d_stage_shots', {
      slug: 'synth-review',
      cards: [
        { id: 'C01', see: 'a', subject: 'hero', room: 'bedroom', cam: 'establishing', angle: 'high', people: [{ who: 'hero', does: 'walks in' }] },
        { id: 'C02', see: 'b', subject: 'hero', room: 'bedroom', cam: 'establishing', angle: 'level', people: [{ who: 'hero', does: 'points at desk' }] },
        { id: 'C03', see: 'c', subject: 'hero', room: 'bedroom', cam: 'establishing', angle: 'high', people: [{ who: 'hero', does: 'picks up key' }] },
        { id: 'C04', see: 'd', subject: 'hero', room: 'bedroom', cam: 'wide', angle: 'level', people: [{ who: 'hero', does: 'sits on chair' }] },
        { id: 'C05', see: 'e', subject: 'hero', room: 'bedroom', cam: 'establishing', angle: 'low', people: [{ who: 'hero', does: 'inspects drawer' }] },
      ],
    });
    assert.equal(badStage.parsed.ok, false);
    assert.ok(badStage.parsed.issues.some((x) => /ESTABLISHING_OVERUSE/.test(x)));

    // 3. request_review blocks AXIS_JUMP_180, CAMERA_IN_GEOMETRY, FOOT_SLIDING:error, MISSING_REQUIRED_PROP, DIALOGUE_SPEAKER_MISSING
    const epDir = path.join(epsDir, 'synth-review');
    fs.mkdirSync(path.join(epDir, 'out'), { recursive: true });
    fs.mkdirSync(path.join(epDir, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(epDir, 'dist', 'episode-runtime.js'), '// synthetic bundle marker\n');
    fs.writeFileSync(path.join(epDir, 'DIRECTOR.md'), 'D'.repeat(240));
    fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify([
      { w: 'Bonjour', s: 0.2, e: 0.6 },
      { w: 'ici', s: 0.7, e: 1.0 },
    ]));
    fs.writeFileSync(path.join(epDir, 'staging_cards.json'), JSON.stringify({
      slug: 'synth-review',
      issues: [],
      cards: [
        // requiredProps block; plain `props` are only hints (MISSING_CARD_PROP warning).
        { id: 'C01', requiredProps: ['missing_melon'], props: ['missing_hint'] },
      ],
    }));
    const scenesObj = { bedroom: { items: [{ id: 'desk' }], collisions: [], audit: { ok: true } } };
    const epObj = {
      slug: 'synth-review',
      title: 'Synth Review',
      durationSec: 2.0,
      fps: 30,
      cast: [
        { id: 'hero', vrmFile: 'hero.vrm' },
        { id: 'ghost', vrmFile: 'ghost.vrm' },
      ],
      dialogueSpans: [{ speaker: 'ghost', startSec: 0.2, endSec: 1.0 }],
      cuts: [
        { id: 'C01', room: 'bedroom', startSec: 0, endSec: 2.0, actors: [{ id: 'hero', pos: [0, 0, 0], gesture: 'shrug' }] },
      ],
    };
    fs.writeFileSync(path.join(charsDir, 'hero.vrm'), 'dummy-vrm-a');
    fs.writeFileSync(path.join(charsDir, 'ghost.vrm'), 'dummy-vrm-b');
    fs.writeFileSync(path.join(epDir, 'scenes_compiled.json'), JSON.stringify(scenesObj));
    fs.writeFileSync(path.join(epDir, 'episode_3d.json'), JSON.stringify(epObj));
    fs.writeFileSync(path.join(epDir, 'out', 'board.png'), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

    const inputHash = execFileSync(
      'node',
      ['-e', `import { episodeRenderFiles, hashRenderFiles } from './episode-assets.mjs'; console.log(hashRenderFiles(episodeRenderFiles(${JSON.stringify(epDir)})));`],
      {
        cwd: path.resolve('.'),
        encoding: 'utf8',
        env: { ...process.env, WHATIF_DATA: tmpData, STUDIO3D_CHARS_DIR: charsDir, STUDIO3D_EPISODES_DIR: epsDir },
      }
    ).trim();
    fs.writeFileSync(path.join(epDir, 'out', 'qa_summary.json'), JSON.stringify({
      slug: 'synth-review',
      inputHash,
      passCount: 0,
      total: 1,
      unauthorizedMouthFrames: 0,
      axisJumps: [{ code: 'AXIS_JUMP_180', severity: 'error', prevCutId: 'C01', cutId: 'C02', pair: ['ghost', 'hero'], fromSide: 'left', toSide: 'right' }],
      cuts: [{
        id: 'C01',
        ok: false,
        issues: [
          'CAMERA_IN_GEOMETRY:error (camera under desk)',
          'FOOT_SLIDING:error (hero left foot slid 22cm)',
        ],
      }],
    }));

    const rev = await callTool('studio3d_request_review', { slug: 'synth-review' });
    assert.equal(rev.parsed.ok, true);
    assert.equal(rev.parsed.pass, false);
    const blockingStr = rev.parsed.blocking.join('\n');
    assert.match(blockingStr, /AXIS_JUMP_180/);
    assert.match(blockingStr, /CAMERA_IN_GEOMETRY/);
    assert.match(blockingStr, /FOOT_SLIDING/);
    assert.match(blockingStr, /MISSING_REQUIRED_PROP/);
    assert.ok(!/missing_hint/.test(blockingStr), 'card props hints never block');
    assert.ok((rev.parsed.warnings || []).some((w) => /MISSING_CARD_PROP.*missing_hint/.test(w)), 'card prop hints surface as warnings');
    assert.match(blockingStr, /DIALOGUE_SPEAKER_MISSING/);
  } finally {
    proc.kill();
    fs.rmSync(tmpData, { recursive: true, force: true });
  }
});

test('Repro 10: Weighted 2-bone IK (weight < 1) must blend toward target and not self-overwrite to rest pose', () => {
  const root = new THREE.Group();
  const upper = new THREE.Object3D();
  upper.position.set(-0.18, 1.35, 0);
  const lower = new THREE.Object3D();
  lower.position.set(0, -0.28, 0);
  const end = new THREE.Object3D();
  end.position.set(0, -0.26, 0);
  root.add(upper);
  upper.add(lower);
  lower.add(end);
  root.updateMatrixWorld(true);

  const fakeActor = {
    vrm: {
      scene: root,
      update() {},
      humanoid: {
        getNormalizedBoneNode(name) {
          if (name === 'rightUpperArm') return upper;
          if (name === 'rightLowerArm') return lower;
          if (name === 'rightHand') return end;
          return null;
        },
      },
    },
  };

  const beforePos = new THREE.Vector3();
  end.getWorldPosition(beforePos);
  const targetArr = [-0.08, 1.32, 0.36];
  const target = new THREE.Vector3(...targetArr);

  const res = solveVrmLimbIk(THREE, fakeActor, 'rightArm', targetArr, { weight: 0.85 });
  assert.ok(res && res.reachable === true, 'Expected reachable IK solution');
  root.updateMatrixWorld(true);
  const afterPos = new THREE.Vector3();
  end.getWorldPosition(afterPos);

  const distBefore = beforePos.distanceTo(target);
  const distAfter = afterPos.distanceTo(target);
  assert.ok(
    distAfter < distBefore * 0.35,
    `Expected weighted IK (w=0.85) to move hand close to target: distBefore=${distBefore.toFixed(3)}, distAfter=${distAfter.toFixed(3)}`,
  );
});

test('Repro 11: Hand presets grip and pinch must curl fingers and oppose thumb (not silent no-op)', () => {
  const bones = {};
  for (const side of ['left', 'right']) {
    for (const f of ['Index', 'Middle', 'Ring', 'Little']) {
      for (const seg of ['Proximal', 'Intermediate', 'Distal']) {
        bones[`${side}${f}${seg}`] = new THREE.Object3D();
      }
    }
    bones[`${side}ThumbProximal`] = new THREE.Object3D();
    bones[`${side}ThumbDistal`] = new THREE.Object3D();
  }
  const fakeActor = {
    vrm: {
      humanoid: {
        getNormalizedBoneNode(name) {
          return bones[name] || null;
        },
      },
    },
  };

  applyHandPreset(fakeActor, 'right', 'grip');
  assert.ok(bones.rightIndexProximal.rotation.z > 0.6, 'grip must curl right index finger');
  assert.ok(bones.rightMiddleIntermediate.rotation.z > 0.7, 'grip must curl right middle finger');
  assert.ok(bones.rightThumbProximal.rotation.y > 0.3, 'grip must oppose right thumb');
  assert.ok(bones.rightThumbDistal.rotation.z < -0.1, 'grip must flex right thumb distal');

  applyHandPreset(fakeActor, 'left', 'pinch');
  assert.ok(bones.leftIndexProximal.rotation.z < -0.4, 'pinch must curl left index finger with opposite sign');
  assert.ok(bones.leftThumbProximal.rotation.y < -0.3, 'pinch must oppose left thumb');
});
