import * as THREE from 'three';
import { createOutlineComposer } from './stylize-25d.js';
import { buildRoomInstance, applyRoomLighting, setRigPartAdditive } from './room-builder.js';
import {
  loadVrmActor,
  sampleNavMeshPath,
  setRelaxedStandingPose,
  applySeatedOnChair,
  applyWalkingStep,
  applyTalkingGestures,
  applyHeadLookAt,
  applyIdleMicroMotion,
  resolveArmTorsoSelfCollision,
  applyBodyMorphology,
  applyBoneOffsets,
} from './vrm-actor.js';
import { loadVrmaGestureLibrary, applyUpperBodyVrmaGesture } from './vrma-gestures.js';
import { solveCalibratedInteraction, solveCalibratedHandover } from './interactions-helper.js';
import { createFacialTrack } from './facial-driver.js';
import { drawOverlay2D, drawSyncedSubtitles } from './overlays-2d.js';
import { applyCharacterFx } from './char-fx.js';
import { applySceneVfx3D, drawPostVfx2D, getCameraShakeOffset } from './vfx-3d.js';
import {
  analyzeShot,
  createSlopSmartphoneProp,
} from '../vendor/kimodo-interaction.js';

const outCanvas = document.getElementById('out');
const octx = outCanvas.getContext('2d');
const glCanvas = document.createElement('canvas');

let MW = 1080, MH = 1920;
let RW = 720, RH = 1280;
let renderer = null;
let composer = null;
let camera = null;

let EPISODE = null;
let SCENES_DATA = null;
let WORDS = [];
const ROOMS = {};
const ACTORS = {};
const FACIALS = {};
let GESTURES = {};
let HAND_PHONE = null;
let LAST_CUT_ID = null;

function getHeadWorld(actor) {
  const h = actor.vrm.humanoid.getNormalizedBoneNode('head');
  const v = new THREE.Vector3();
  if (h) h.getWorldPosition(v);
  else v.copy(actor.vrm.scene.position).add(new THREE.Vector3(0, actor.heightM * 0.88, 0));
  return v;
}

function getForwardWorld(actor) {
  const q = actor.vrm.scene.getWorldQuaternion(new THREE.Quaternion());
  return new THREE.Vector3(0, 0, 1).applyQuaternion(q).normalize();
}

function buildQaSubjectForActor(actor, primary = true) {
  actor.vrm.scene.updateMatrixWorld(true);
  const head = getHeadWorld(actor);
  const feet = actor.vrm.scene.position.clone();
  const torso = feet.clone().lerp(head, 0.58);
  return {
    id: actor.id,
    kind: 'character',
    points: { head, torso, feet },
    forward: getForwardWorld(actor),
    root: actor.vrm.scene,
    primary,
  };
}

function detachAllActors() {
  for (const r of Object.values(ROOMS)) {
    for (const a of Object.values(ACTORS)) {
      if (a.vrm.scene.parent === r.scene) r.scene.remove(a.vrm.scene);
    }
    if (HAND_PHONE && HAND_PHONE.parent === r.scene) r.scene.remove(HAND_PHONE);
  }
}

function findCutAtSec(tSec) {
  const cuts = EPISODE.cuts || [];
  for (const c of cuts) {
    if (tSec >= c.startSec && tSec <= c.endSec + 1e-4) return c;
  }
  return cuts[cuts.length - 1];
}

function applyCameraForCut(cut, u, tSec = 0) {
  const s = u * u * (3 - 2 * u);
  const cf = cut.camera.from;
  const ct = cut.camera.to || cf;
  const [sx, sy, sz] = getCameraShakeOffset(cut.vfx, tSec);
  camera.fov = cf.fov + (ct.fov - cf.fov) * s;
  camera.aspect = RW / RH;
  camera.updateProjectionMatrix();
  camera.position.set(
    cf.pos[0] + (ct.pos[0] - cf.pos[0]) * s + sx,
    cf.pos[1] + (ct.pos[1] - cf.pos[1]) * s + sy,
    cf.pos[2] + (ct.pos[2] - cf.pos[2]) * s + sz
  );
  camera.lookAt(
    cf.target[0] + (ct.target[0] - cf.target[0]) * s,
    cf.target[1] + (ct.target[1] - cf.target[1]) * s,
    cf.target[2] + (ct.target[2] - cf.target[2]) * s
  );
  camera.updateMatrixWorld(true);
}

function evaluateEpisodeAtFrame(frameIdx) {
  const fps = EPISODE.fps || 30;
  const tSec = frameIdx / fps;
  const cut = findCutAtSec(tSec);
  const cutDur = Math.max(1e-4, cut.endSec - cut.startSec);
  const localT = Math.max(0, tSec - cut.startSec);
  const u = Math.max(0, Math.min(1, localT / cutDur));

  const inst = ROOMS[cut.room] || Object.values(ROOMS)[0];

  // 1. Rapier3D pre-baked physics frame
  if (inst.data.physicsFrames && inst.data.physicsFrames.length) {
    let pIdx = 0;
    if (cut.physicsRange) {
      const [p0, p1] = cut.physicsRange;
      pIdx = Math.round(p0 + (p1 - p0) * u);
    } else if (typeof cut.physicsFrame === 'number') {
      pIdx = cut.physicsFrame;
    }
    pIdx = Math.max(0, Math.min(inst.data.physicsFrames.length - 1, pIdx));
    const pf = inst.data.physicsFrames[pIdx];
    for (const [id, tr] of Object.entries(pf)) {
      const obj = inst.refs[id];
      if (!obj) continue;
      obj.visible = tr.v !== 0;
      obj.position.set(tr.p[0], tr.p[1], tr.p[2]);
      obj.quaternion.set(tr.q[0], tr.q[1], tr.q[2], tr.q[3]);
    }
  }

  // 2. Room lighting
  let nightMix = 0;
  if (cut.lighting === 'night') {
    nightMix = cut.nightRampSec ? Math.min(1, localT / cut.nightRampSec) : (cut.nightMix ?? 1.0);
  }
  applyRoomLighting(inst, cut.lighting || 'day', nightMix);

  // 3. Rigged props (e.g. doors, laptop lids)
  for (const p of (cut.props || [])) {
    const obj = inst.refs[p.id];
    if (!obj) continue;
    if (p.fromDeg !== undefined && p.toDeg !== undefined) {
      const deg = p.fromDeg + (p.toDeg - p.fromDeg) * u;
      setRigPartAdditive(obj, p.part, p.axis || 'y', THREE.MathUtils.degToRad(deg), { absoluteRot: !!p.absoluteRot });
    } else if (p.deg !== undefined) {
      setRigPartAdditive(obj, p.part, p.axis || 'y', THREE.MathUtils.degToRad(p.deg), { absoluteRot: !!p.absoluteRot });
    } else if (p.rad !== undefined) {
      setRigPartAdditive(obj, p.part, p.axis || 'y', p.rad, { absoluteRot: !!p.absoluteRot });
    }
  }

  // 4. Attach active actors
  detachAllActors();
  const activeSpecs = cut.actors || [];
  const activeActors = [];
  for (const sp of activeSpecs) {
    const actor = ACTORS[sp.id];
    if (!actor) continue;
    inst.scene.add(actor.vrm.scene);
    activeActors.push({ actor, sp });
  }

  // Apply camera first so lookAt="camera" has current camera world pos
  applyCameraForCut(cut, u, tSec);

  // 5. Pose each active actor + morphology + calibrated interaction + micro-motions + self-collision
  const lipStats = {};
  for (let ai = 0; ai < activeActors.length; ai++) {
    const { actor, sp } = activeActors[ai];
    const action = sp.action || 'stand';
    let rightArmBusy = false;
    let isSeated = false;

    if (sp.bodyBuild || actor.defaultBodyBuild) {
      applyBodyMorphology(actor, sp.bodyBuild || actor.defaultBodyBuild);
    }

    if (action === 'walk_navmesh') {
      const fromU = sp.fromU ?? 0;
      const toU = sp.toU ?? 1;
      const navU = fromU + (toU - fromU) * u;
      const wp = sampleNavMeshPath(inst.data.nav?.path, navU);
      applyWalkingStep(actor, [wp.x, 0, wp.z], wp.yaw, navU * Math.PI * (sp.cycles ?? 5.0), sp.speed ?? 0.78);
    } else if (action === 'walk_line') {
      const p0 = sp.from || [0, 0];
      const p1 = sp.to || [0, 0.5];
      const x = p0[0] + (p1[0] - p0[0]) * u;
      const z = p0[1] + (p1[1] - p0[1]) * u;
      const yaw = sp.yaw ?? Math.atan2(p1[0] - p0[0], p1[1] - p0[1]);
      applyWalkingStep(actor, [x, 0, z], yaw, u * Math.PI * (sp.cycles ?? 3.2), sp.speed ?? 0.82);
    } else if (action === 'seat' || action === 'phone') {
      isSeated = true;
      const item = sp.seatItem ? inst.byId[sp.seatItem] : null;
      const pos = sp.pos || (item ? [item.centerX, 0, item.centerZ] : [0, 0, 0]);
      const yaw = sp.yaw ?? (item ? item.rotY : 0);
      if (sp.seatItem && sp.chairYaw !== undefined && inst.refs[sp.seatItem]) {
        inst.refs[sp.seatItem].rotation.y = sp.chairYaw;
      }
      applySeatedOnChair(actor, pos, yaw, tSec, {
        seatHeight: sp.seatHeight ?? 0.44,
        forwardOffset: sp.forwardOffset ?? 0.05,
      });

      if (action === 'phone') {
        rightArmBusy = true;
        inst.scene.add(HAND_PHONE);
        HAND_PHONE.visible = true;
        const phoneAction = (sp.switchAtFrac !== undefined && u >= sp.switchAtFrac)
          ? (sp.secondPhoneAction || 'text_view')
          : (sp.phoneAction || 'call_ear');
        const resPhone = solveCalibratedInteraction(actor, {
          action: phoneAction,
          mesh: HAND_PHONE,
          yaw,
          basePos: [pos[0], 0, pos[2]],
          hand: sp.hand || 'right',
        });
        window.__LAST_PHONE_SOLVE__ = { action: phoneAction, feasible: resPhone.feasible, state: resPhone.state };
      }
    } else {
      const pos = sp.pos || [0, 0, 0];
      let yaw = sp.yaw ?? 0;
      if (sp.faceActor && ACTORS[sp.faceActor]) {
        const otherSpec = activeSpecs.find((s) => s.id === sp.faceActor);
        const otherItem = otherSpec?.seatItem ? inst.byId[otherSpec.seatItem] : null;
        const ox = otherSpec?.pos?.[0] ?? otherItem?.centerX ?? 0;
        const oz = otherSpec?.pos?.[2] ?? otherItem?.centerZ ?? 0;
        yaw = Math.atan2(ox - pos[0], oz - pos[2]);
      }
      setRelaxedStandingPose(actor, pos, yaw, tSec);

      if (action === 'phone_stand' || action === 'film_camera' || action === 'call_ear' || action === 'text_view') {
        rightArmBusy = true;
        inst.scene.add(HAND_PHONE);
        HAND_PHONE.visible = true;
        const phoneAction = sp.phoneAction || (action === 'phone_stand' ? 'text_view' : action);
        const resPhone = solveCalibratedInteraction(actor, {
          action: phoneAction,
          mesh: HAND_PHONE,
          yaw,
          basePos: [pos[0], 0, pos[2]],
          hand: sp.hand || 'right',
        });
        window.__LAST_PHONE_SOLVE__ = { action: phoneAction, feasible: resPhone.feasible, state: resPhone.state };
      } else if (action === 'bend_inspect') {
        const spn = actor.vrm.humanoid.getNormalizedBoneNode('spine');
        const chs = actor.vrm.humanoid.getNormalizedBoneNode('chest');
        if (spn) spn.rotation.x += 0.42;
        if (chs) chs.rotation.x += 0.25;
      }
    }

    // Optional upper-body binary .vrma gesture
    if (sp.gesture && GESTURES[sp.gesture] && !rightArmBusy) {
      applyUpperBodyVrmaGesture(actor, sp.gesture, GESTURES[sp.gesture], localT, {
        loop: sp.gestureLoop !== false,
        weight: sp.gestureWeight ?? 1.0,
      });
    }

    // Permanent natural micro-movements + relaxed finger curl
    applyIdleMicroMotion(actor, tSec, {
      intensity: sp.microIntensity ?? 1.0,
      listening: !!sp.listening,
      seed: ai + 1,
      isSeated,
      skipHands: rightArmBusy,
    });

    // Facial acting + STRICT dialogue-only lip-sync
    const ft = FACIALS[actor.id];
    if (ft) {
      lipStats[actor.id] = ft.apply(actor.vrm, tSec);
      if (lipStats[actor.id].speakingEnergy > 0.05 && !sp.gesture) {
        applyTalkingGestures(actor, tSec, lipStats[actor.id].speakingEnergy * 0.72, { rightArmBusy });
      }
    }

    if (sp.boneOffsets) applyBoneOffsets(actor, sp.boneOffsets);
    resolveArmTorsoSelfCollision(actor, { allowCrossed: sp.gesture === 'crossed_arms_annoyed' || !!sp.allowCrossed });
    applyCharacterFx(actor, sp.charFx || [], tSec);
  }

  // 5b. Optional 2-character handover prop
  if (cut.handover && ACTORS[cut.handover.donor] && ACTORS[cut.handover.receiver]) {
    if (!window.__HAND_ENVELOPE__) {
      window.__HAND_ENVELOPE__ = new THREE.Mesh(
        new THREE.BoxGeometry(0.22, 0.015, 0.14),
        new THREE.MeshStandardMaterial({ color: 0xf5deb3, roughness: 0.85 })
      );
    }
    inst.scene.add(window.__HAND_ENVELOPE__);
    solveCalibratedHandover(ACTORS[cut.handover.donor], ACTORS[cut.handover.receiver], window.__HAND_ENVELOPE__);
  }

  // 5c. 3D scene VFX particles
  applySceneVfx3D(inst.scene, cut.vfx || [], tSec);

  // 6. Second pass: head lookAt + VRM update
  for (const { actor } of activeActors) actor.vrm.scene.updateMatrixWorld(true);
  for (const { actor, sp } of activeActors) {
    if (!sp.lookAt) continue;
    let tgt = null;
    if (sp.lookAt === 'camera') {
      tgt = [camera.position.x, camera.position.y, camera.position.z];
    } else if (sp.lookAt === 'phone' && HAND_PHONE?.visible) {
      tgt = [HAND_PHONE.position.x, HAND_PHONE.position.y, HAND_PHONE.position.z];
    } else if (Array.isArray(sp.lookAt)) {
      tgt = sp.lookAt;
    } else if (ACTORS[sp.lookAt]) {
      const h = getHeadWorld(ACTORS[sp.lookAt]);
      tgt = [h.x, h.y, h.z];
    }
    if (tgt) applyHeadLookAt(actor, tgt, sp.lookWeight ?? 0.72);
  }

  const cutChanged = cut.id !== LAST_CUT_ID;
  LAST_CUT_ID = cut.id;
  for (const { actor } of activeActors) {
    actor.vrm.update(1 / fps);
    if (cutChanged) actor.vrm.springBoneManager?.reset();
    actor.vrm.scene.updateMatrixWorld(true);
  }

  return { inst, cut, tSec, lipStats };
}

function renderFrameToOutCanvas(frameIdx) {
  const { inst, cut, tSec, lipStats } = evaluateEpisodeAtFrame(frameIdx);
  composer.render(renderer, inst.scene, camera, 1.85, 0.12);

  octx.clearRect(0, 0, MW, MH);
  octx.drawImage(glCanvas, 0, 0, MW, MH);

  if (cut.vfx && cut.vfx.length) {
    drawPostVfx2D(octx, cut.vfx, tSec, cut.startSec, MW, MH);
  }
  if (cut.overlay) {
    drawOverlay2D(octx, cut.overlay, tSec, cut.startSec, MW, MH);
  }

  const isDialogue = Object.values(lipStats).some((st) => st && st.authorized);
  if (EPISODE.subtitles !== false && WORDS.length) {
    drawSyncedSubtitles(octx, WORDS, tSec, MW, MH, isDialogue);
  }
  return { inst, cut, tSec, lipStats };
}

window.renderEpisodeFrame = function (frameIdx) {
  renderFrameToOutCanvas(frameIdx);
  return outCanvas.toDataURL('image/jpeg', 0.92);
};

window.renderEpisodeBoard = function () {
  const cuts = EPISODE.cuts || [];
  const fps = EPISODE.fps || 30;
  const isLandscape = MW > MH;
  const cols = isLandscape ? 3 : 4;
  const rows = Math.max(1, Math.ceil(cuts.length / cols));
  const cw = isLandscape ? 540 : 400;
  const ch = Math.round(cw * (MH / MW));
  const pad = 26, gap = 20, hh = 92, lh = 38;

  const sheet = document.createElement('canvas');
  sheet.width = pad * 2 + cols * cw + (cols - 1) * gap;
  sheet.height = hh + rows * (lh + ch + gap) + pad;
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#0D0F14';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  // Strict lip-sync leak audit across timeline (sampled every 6 frames)
  const totalFrames = Math.max(1, Math.round((EPISODE.durationSec || 18) * fps));
  let unauthorizedMouthFrames = 0;
  let authorizedDialogueFrames = 0;
  for (let f = 0; f < totalFrames; f += 6) {
    const { lipStats } = evaluateEpisodeAtFrame(f);
    for (const st of Object.values(lipStats)) {
      if (!st) continue;
      if (!st.authorized && st.mouthOpen > 0.001) unauthorizedMouthFrames++;
      if (st.authorized && st.mouthOpen > 0.02) authorizedDialogueFrames++;
    }
  }

  const qaResults = [];
  cuts.forEach((cut, idx) => {
    const midSec = (cut.startSec + cut.endSec) * 0.5;
    const midFrame = Math.min(totalFrames - 1, Math.round(midSec * fps));
    const { inst } = renderFrameToOutCanvas(midFrame);

    let qa = { ok: true, issues: [] };
    if (cut.subject && cut.subject !== 'insert2d' && ACTORS[cut.subject]) {
      qa = analyzeShot(camera, [buildQaSubjectForActor(ACTORS[cut.subject], true)], {
        occluderRoots: inst.occluders,
        minCharacterHeightFrac: 0.14,
        minFacingDot: -0.35,
      });
    }
    qaResults.push({
      id: cut.id,
      label: cut.label || cut.id,
      ok: qa.ok,
      issues: qa.issues.map((i) => `${i.code}:${i.severity}`),
    });

    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = pad + col * (cw + gap);
    const y = hh + row * (lh + ch + gap);

    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = qa.ok ? '#4CE09A' : '#F59E0B';
    ctx.fillText(String(cut.label || cut.id).slice(0, 52), x, y + 24);
    ctx.drawImage(outCanvas, x, y + lh, cw, ch);
    ctx.strokeStyle = qa.ok ? '#22C55E' : '#F59E0B';
    ctx.lineWidth = 3;
    ctx.strokeRect(x, y + lh, cw, ch);

    ctx.fillStyle = qa.ok ? 'rgba(22, 101, 52, 0.9)' : 'rgba(180, 83, 9, 0.9)';
    ctx.fillRect(x + 8, y + lh + 8, 128, 26);
    ctx.font = 'bold 13px monospace';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(qa.ok ? 'QA: PASS' : `QA: ${qa.issues.length} err`, x + 16, y + lh + 26);
  });

  const passCount = qaResults.filter((r) => r.ok).length;
  window.__QA_SUMMARY__ = {
    slug: EPISODE.slug,
    passCount,
    total: qaResults.length,
    unauthorizedMouthFrames,
    authorizedDialogueFrames,
    lastPhoneSolve: window.__LAST_PHONE_SOLVE__ || null,
    cuts: qaResults,
  };

  ctx.font = 'bold 28px sans-serif';
  ctx.fillStyle = '#FAF5EC';
  ctx.fillText(
    `${String(EPISODE.title || EPISODE.slug).toUpperCase()} · QA: ${passCount}/${qaResults.length} PASS · FUITES LIP-SYNC: ${unauthorizedMouthFrames}`,
    pad,
    54
  );
  return sheet.toDataURL('image/png');
};

async function init() {
  const [epResp, scResp, wResp] = await Promise.all([
    fetch('/episode/episode_3d.json'),
    fetch('/episode/scenes_compiled.json'),
    fetch('/episode/words.json').catch(() => null),
  ]);
  EPISODE = await epResp.json();
  SCENES_DATA = await scResp.json();
  WORDS = (wResp && wResp.ok) ? await wResp.json() : [];

  const isLandscape = EPISODE.aspect === '16:9';
  MW = isLandscape ? 1920 : 1080;
  MH = isLandscape ? 1080 : 1920;
  RW = isLandscape ? 1280 : 720;
  RH = isLandscape ? 720 : 1280;
  outCanvas.width = MW;
  outCanvas.height = MH;
  glCanvas.width = RW;
  glCanvas.height = RH;

  renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(RW, RH, false);
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = EPISODE.exposure ?? 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  composer = createOutlineComposer(RW, RH, renderer);
  camera = new THREE.PerspectiveCamera(40, RW / RH, 0.08, 60);

  for (const [roomName, roomData] of Object.entries(SCENES_DATA)) {
    ROOMS[roomName] = buildRoomInstance(roomData);
  }

  // Collect unique gestures referenced in cuts
  const gestureSet = new Set();
  for (const c of (EPISODE.cuts || [])) {
    for (const a of (c.actors || [])) {
      if (a.gesture) gestureSet.add(a.gesture);
    }
  }

  const castList = EPISODE.cast || [];
  const [loadedActors, loadedGestures] = await Promise.all([
    Promise.all(
      castList.map((c) =>
        loadVrmActor(`/characters/${c.vrmFile}`, c.id, c.label || c.id, {
          outlineMode: c.outlineMode || EPISODE.outlineMode || 'native',
        })
      )
    ),
    gestureSet.size ? loadVrmaGestureLibrary([...gestureSet]) : Promise.resolve({}),
  ]);
  GESTURES = loadedGestures;

  const dialogueSpans = EPISODE.dialogueSpans || [];
  const duration = EPISODE.durationSec || 18.0;
  loadedActors.forEach((actor, idx) => {
    ACTORS[actor.id] = actor;
    const spec = castList[idx];
    FACIALS[actor.id] = createFacialTrack({
      actorId: actor.id,
      duration,
      seed: `${EPISODE.slug}_${actor.id}`,
      words: WORDS,
      dialogueSpans,
      emotionBeats: spec.emotionBeats || [],
    });
  });

  HAND_PHONE = createSlopSmartphoneProp();
  HAND_PHONE.visible = false;

  window.__READY__ = true;
}

init().catch((err) => {
  window.__INIT_ERR__ = String(err?.stack || err);
  console.error(err);
});
