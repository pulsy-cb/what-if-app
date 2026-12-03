import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMAnimationLoaderPlugin, createVRMAnimationClip } from '@pixiv/three-vrm-animation';
import { MIXAMO_TO_VRM } from '../vendor/kimodo-interaction.js';
import { computeBeatEnvelope } from './motion-curves.js';
import { boneLagSec } from './motion-onset.js';

export { computeBeatEnvelope };

const UPPER_BODY_BONES = new Set([
  'spine', 'chest', 'upperChest', 'neck', 'head',
  'leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand',
  'rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand',
]);

const FULL_BODY_BONES = new Set([
  ...UPPER_BODY_BONES,
  'hips',
  'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'leftToes',
  'rightUpperLeg', 'rightLowerLeg', 'rightFoot', 'rightToes',
]);

const RIGHT_ARM_BONES = new Set(['rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand']);

/**
 * Canonical gesture lifecycle policies:
 * - 'loop': continuous cyclic idle/activity animations
 * - 'oneshot_return': plays once, holds briefly, then blends smoothly back to base pose
 * - 'oneshot_hold': plays once and settles into end pose (unless returnToIdle=true)
 */
export const GESTURE_POLICIES = Object.freeze({
  // Continuous loops
  idle_relaxed: { mode: 'loop', defaultLoop: true, fullBodyRecommended: false },
  talk_explain: { mode: 'loop', defaultLoop: true, fullBodyRecommended: false },
  think_chin: { mode: 'loop', defaultLoop: true, fullBodyRecommended: false },
  crossed_arms_annoyed: { mode: 'loop', defaultLoop: true, fullBodyRecommended: false },
  hands_on_hips: { mode: 'loop', defaultLoop: true, fullBodyRecommended: false },
  hands_in_pockets: { mode: 'loop', defaultLoop: true, fullBodyRecommended: false },
  cheer_both_hands: { mode: 'loop', defaultLoop: true, fullBodyRecommended: false },
  excited_wave: { mode: 'loop', defaultLoop: true, fullBodyRecommended: false },
  head_shake_no: { mode: 'loop', defaultLoop: true, fullBodyRecommended: false },
  clap_hands: { mode: 'loop', defaultLoop: true, fullBodyRecommended: false },
  lean_forward_desk: { mode: 'loop', defaultLoop: true, fullBodyRecommended: false },
  rummage_bag: { mode: 'loop', defaultLoop: true, fullBodyRecommended: false },
  typing_fast: { mode: 'loop', defaultLoop: true, fullBodyRecommended: false },
  read_book: { mode: 'loop', defaultLoop: true, fullBodyRecommended: false },
  // One-shot return-to-idle gestures
  nod_yes: { mode: 'oneshot_return', defaultLoop: false, holdSec: 0.25, blendOutSec: 0.30, fullBodyRecommended: false },
  shrug: { mode: 'oneshot_return', defaultLoop: false, holdSec: 0.40, blendOutSec: 0.35, fullBodyRecommended: false },
  question_palms: { mode: 'oneshot_return', defaultLoop: false, holdSec: 0.45, blendOutSec: 0.35, fullBodyRecommended: false },
  bow_apology: { mode: 'oneshot_return', defaultLoop: false, holdSec: 0.20, blendOutSec: 0.35, fullBodyRecommended: false },
  pick_up_floor: { mode: 'oneshot_return', defaultLoop: false, holdSec: 0.15, blendOutSec: 0.35, fullBodyRecommended: true },
  push_shove: { mode: 'oneshot_return', defaultLoop: false, holdSec: 0.20, blendOutSec: 0.35, fullBodyRecommended: false },
  // One-shot hold gestures
  shock_recoil: { mode: 'oneshot_hold', defaultLoop: false, holdSec: 0.90, blendOutSec: 0.40, fullBodyRecommended: false },
  startle_jump: { mode: 'oneshot_return', defaultLoop: false, holdSec: 0.20, blendOutSec: 0.35, fullBodyRecommended: true },
  slump_defeat: { mode: 'oneshot_hold', defaultLoop: false, fullBodyRecommended: false },
  sit_down: { mode: 'oneshot_hold', defaultLoop: false, fullBodyRecommended: true },
  stand_up: { mode: 'oneshot_hold', defaultLoop: false, fullBodyRecommended: true },
  slam_table: { mode: 'oneshot_hold', defaultLoop: false, fullBodyRecommended: false },
  point_forward: { mode: 'oneshot_hold', defaultLoop: false, fullBodyRecommended: false },
  stop_palm: { mode: 'oneshot_hold', defaultLoop: false, fullBodyRecommended: false },
  thumbs_up: { mode: 'oneshot_hold', defaultLoop: false, fullBodyRecommended: false },
  fist_raise: { mode: 'oneshot_hold', defaultLoop: false, fullBodyRecommended: false },
  open_arms_plea: { mode: 'oneshot_hold', defaultLoop: false, fullBodyRecommended: false },
  hands_on_head_panic: { mode: 'oneshot_hold', defaultLoop: false, fullBodyRecommended: false },
  cover_mouth_gasp: { mode: 'oneshot_hold', defaultLoop: false, fullBodyRecommended: false },
  facepalm: { mode: 'oneshot_hold', defaultLoop: false, fullBodyRecommended: false },
  shout_lean: { mode: 'oneshot_hold', defaultLoop: false, fullBodyRecommended: false },
});

function baseGestureKey(name) {
  return String(name || '').replace(/^.*[/\\]/, '').replace(/\.(vrma|glb|gltf)$/i, '').trim();
}

export function getGesturePolicy(gestureName, vrmAsset = null) {
  const key = baseGestureKey(gestureName);
  if (GESTURE_POLICIES[key]) {
    return { name: key, ...GESTURE_POLICIES[key] };
  }
  const metaLoop = vrmAsset?.metaLoop;
  if (typeof metaLoop === 'boolean') {
    return {
      name: key,
      mode: metaLoop ? 'loop' : 'oneshot_hold',
      defaultLoop: metaLoop,
      holdSec: 0.45,
      blendOutSec: 0.35,
      fullBodyRecommended: false,
    };
  }
  return {
    name: key,
    mode: 'loop',
    defaultLoop: true,
    holdSec: 0.45,
    blendOutSec: 0.35,
    fullBodyRecommended: false,
  };
}

/**
 * Pure deterministic gesture lifecycle evaluator (blend-in, active, hold, blend-out, done).
 */
export function evaluateGesturePlayback(gestureName, localTimeSec, durationSec = 1.2, opts = {}) {
  const policy = getGesturePolicy(gestureName, opts.vrmAsset || null);
  const dur = Math.max(0.05, Number(durationSec) || 1.2);
  const tLocal = Math.max(0, Number(localTimeSec) || 0);
  const loop = typeof opts.loop === 'boolean' ? opts.loop : policy.defaultLoop;
  const blendInSec = Math.max(0.02, Number(opts.blendInSec ?? 0.14));
  const overshoot = Number(opts.overshoot ?? 0.12);
  const rampIn = computeBeatEnvelope(tLocal, blendInSec, { overshoot });

  if (loop) {
    const sampleTime = ((tLocal % dur) + dur) % dur;
    return {
      loop: true,
      sampleTime,
      weightScale: Math.max(0, rampIn),
      phase: tLocal < blendInSec ? 'blend_in' : 'active',
      mode: policy.mode,
    };
  }

  const sampleTime = Math.min(dur, tLocal);
  const returnToIdle = typeof opts.returnToIdle === 'boolean'
    ? opts.returnToIdle
    : policy.mode === 'oneshot_return';

  if (!returnToIdle) {
    return {
      loop: false,
      sampleTime,
      weightScale: Math.max(0, rampIn),
      phase: tLocal < blendInSec ? 'blend_in' : (tLocal < dur ? 'active' : 'hold'),
      mode: policy.mode,
    };
  }

  const holdSec = Math.max(0, Number(opts.holdSec ?? policy.holdSec ?? 0.35));
  const blendOutSec = Math.max(0.05, Number(opts.blendOutSec ?? policy.blendOutSec ?? 0.35));
  const fadeStart = dur + holdSec;
  const fadeEnd = fadeStart + blendOutSec;

  if (tLocal <= fadeStart) {
    return {
      loop: false,
      sampleTime,
      weightScale: Math.max(0, rampIn),
      phase: tLocal < blendInSec ? 'blend_in' : (tLocal < dur ? 'active' : 'hold'),
      mode: policy.mode,
    };
  }
  if (tLocal >= fadeEnd) {
    return {
      loop: false,
      sampleTime: dur,
      weightScale: 0,
      phase: 'done',
      mode: policy.mode,
    };
  }
  const outU = (tLocal - fadeStart) / blendOutSec;
  const smoothOut = 1 - outU * outU * (3 - 2 * outU);
  return {
    loop: false,
    sampleTime: dur,
    weightScale: Math.max(0, smoothOut),
    phase: 'blend_out',
    mode: policy.mode,
  };
}

function remapMixamoClipToVrm(rawClip, vrm) {
  const tracks = [];
  for (const tr of rawClip.tracks || []) {
    const dotIdx = tr.name.indexOf('.');
    if (dotIdx < 0) continue;
    const rawNodeName = tr.name.slice(0, dotIdx);
    const prop = tr.name.slice(dotIdx + 1);
    const stripped = rawNodeName.replace(/^mixamorig[:_]?/i, '');
    const vrmBone = MIXAMO_TO_VRM[stripped] || MIXAMO_TO_VRM[rawNodeName];
    if (!vrmBone) continue;
    if (prop !== 'quaternion' && !(vrmBone === 'hips' && prop === 'position')) continue;
    const node = vrm.humanoid.getNormalizedBoneNode(vrmBone);
    if (!node || !node.name) continue;
    const cloned = tr.clone();
    cloned.name = `${node.name}.${prop}`;
    tracks.push(cloned);
  }
  return new THREE.AnimationClip(rawClip.name || 'mixamo_clip', rawClip.duration, tracks);
}

/**
 * Load a single external animation (.vrma, .glb, or .gltf Mixamo) for an actor or library.
 */
export async function loadExternalAnimation(url) {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMAnimationLoaderPlugin(parser));
  const gltf = await loader.loadAsync(url);
  const animExtras = gltf.parser?.json?.animations?.[0]?.extras?.textToMotionLoop;
  const metaLoop = typeof animExtras?.enabled === 'boolean' ? animExtras.enabled : undefined;
  if (gltf.userData?.vrmAnimations?.length) {
    return { kind: 'vrma', anim: gltf.userData.vrmAnimations[0], metaLoop };
  }
  if (gltf.animations?.length) {
    return { kind: 'mixamo', clip: gltf.animations[0], metaLoop };
  }
  throw new Error(`No VRMAnimation or GLTF AnimationClip found in ${url}`);
}

export async function loadVrmaGestureLibrary(gestureNames) {
  const lib = {};
  for (const name of gestureNames) {
    const isPath = name.includes('/') || /\.(vrma|glb|gltf)$/i.test(name);
    const candidates = isPath
      ? [name.startsWith('/') ? name : `/gestures/${name}`]
      : [`/gestures/${name}.vrma`, `/gestures/external/${name}.vrma`, `/gestures/external/${name}.glb`];

    let loaded = null;
    let lastErr = null;
    for (const url of candidates) {
      try {
        loaded = await loadExternalAnimation(url);
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (!loaded) {
      throw lastErr || new Error(`Failed to load gesture "${name}"`);
    }
    lib[name] = loaded;
  }
  return lib;
}

const _clipCache = new WeakMap();

function getGestureClipEntry(actor, gestureName, entryAsset, { skipRightArm = false, fullBody = false } = {}) {
  let byActor = _clipCache.get(actor.vrm);
  if (!byActor) {
    byActor = new Map();
    _clipCache.set(actor.vrm, byActor);
  }
  const key = `${gestureName}::${fullBody ? 'full' : 'upper'}::${skipRightArm ? 'noR' : 'all'}`;
  if (byActor.has(key)) return byActor.get(key);

  let rawClip;
  if (entryAsset?.kind === 'mixamo' && entryAsset.clip) {
    rawClip = remapMixamoClipToVrm(entryAsset.clip, actor.vrm);
  } else {
    const vrmAnim = entryAsset?.kind === 'vrma' ? entryAsset.anim : entryAsset;
    rawClip = createVRMAnimationClip(vrmAnim, actor.vrm);
  }

  const allowedBones = fullBody ? FULL_BODY_BONES : UPPER_BODY_BONES;
  const allowedNodes = new Map();
  for (const bName of allowedBones) {
    if (skipRightArm && RIGHT_ARM_BONES.has(bName)) continue;
    const node = actor.vrm.humanoid.getNormalizedBoneNode(bName);
    if (node && node.name) allowedNodes.set(node.name, { bName, node });
  }

  const filteredTracks = rawClip.tracks.filter((tr) => {
    const dot = tr.name.indexOf('.');
    if (dot < 0) return false;
    const nodeName = tr.name.slice(0, dot);
    const prop = tr.name.slice(dot + 1);
    const info = allowedNodes.get(nodeName);
    if (!info) return false;
    if (prop === 'quaternion') return true;
    if (fullBody && info.bName === 'hips' && prop === 'position') return true;
    return false;
  });

  const clip = new THREE.AnimationClip(`${key}_clip`, Math.max(0.05, rawClip.duration), filteredTracks);
  const mixer = new THREE.AnimationMixer(actor.vrm.scene);
  const action = mixer.clipAction(clip);
  // The lifecycle computes looping itself. LoopOnce preserves the exact last
  // keyframe rather than wrapping at duration as AnimationAction's default does.
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  const entry = {
    mixer,
    action,
    duration: Math.max(0.05, clip.duration),
    nodes: [...allowedNodes.values()],
  };
  byActor.set(key, entry);
  return entry;
}

function slerpWithOvershoot(qFrom, qTo, t) {
  if (t <= 1.0) {
    return qFrom.clone().slerp(qTo, Math.max(0, t));
  }
  const qDelta = qFrom.clone().invert().multiply(qTo);
  if (qDelta.w < 0) {
    qDelta.set(-qDelta.x, -qDelta.y, -qDelta.z, -qDelta.w);
  }
  if (Math.abs(qDelta.w) >= 0.999999) {
    return qTo.clone();
  }
  const halfAngle = Math.acos(Math.min(1, Math.max(-1, qDelta.w)));
  const sinHalf = Math.sqrt(Math.max(1e-12, 1 - qDelta.w * qDelta.w));
  const axis = new THREE.Vector3(qDelta.x / sinHalf, qDelta.y / sinHalf, qDelta.z / sinHalf).normalize();
  const angle = 2 * halfAngle * t;
  return qFrom.clone().multiply(new THREE.Quaternion().setFromAxisAngle(axis, angle));
}

/**
 * Deterministically apply a binary .vrma (or Mixamo .glb) gesture at `localTimeSec`
 * with policy-aware one-shot vs loop lifecycle and snappy anticipation/overshoot crossfade.
 */
export function applyVrmaGesture(
  actor,
  gestureName,
  vrmAsset,
  localTimeSec,
  {
    loop = undefined,
    weight = 1.0,
    skipRightArm = false,
    fullBody = false,
    blendInSec = 0.14,
    holdSec = undefined,
    blendOutSec = undefined,
    returnToIdle = undefined,
    overshoot = 0.12,
    stagger = true,
  } = {}
) {
  if (!vrmAsset || weight <= 0.001) {
    return { activeWeight: 0, phase: 'done', duration: 0, loop: false };
  }
  const entry = getGestureClipEntry(actor, gestureName, vrmAsset, { skipRightArm, fullBody });
  const { mixer, action, duration, nodes } = entry;
  const playbackAt = (t) => evaluateGesturePlayback(gestureName, t, duration, {
    vrmAsset,
    loop,
    blendInSec,
    holdSec,
    blendOutSec,
    returnToIdle,
    overshoot,
  });

  // Proximal-to-distal onset: each bone chain reads the clip a few frames behind the trunk, so
  // the movement starts in the body and the hand arrives (and settles) last.
  const byLag = new Map();
  nodes.forEach((n, i) => {
    const lag = stagger ? boneLagSec(n.bName) : 0;
    if (!byLag.has(lag)) byLag.set(lag, []);
    byLag.get(lag).push(i);
  });
  const pb = playbackAt(localTimeSec);
  const levels = [...byLag.keys()].map((lag) => {
    const lpb = lag ? playbackAt(localTimeSec - lag) : pb;
    return { lag, pb: lpb, w: Math.max(0, weight * (localTimeSec - lag < 0 ? 0 : lpb.weightScale)) };
  });
  const maxW = Math.max(0, ...levels.map((l) => l.w));
  if (maxW <= 0.001) {
    return { activeWeight: 0, phase: pb.phase, duration, loop: pb.loop };
  }

  // Snapshot base pose before mixer overwrites bones
  const baseSnap = nodes.map(({ node, bName }) => ({
    node,
    bName,
    q: node.quaternion.clone(),
    p: bName === 'hips' ? node.position.clone() : null,
  }));

  const target = new Array(nodes.length);
  for (const level of levels) {
    if (level.w <= 0.001) continue;
    // Restart the action for every absolute sample. Besides clearing the
    // clamped pause, this invalidates PropertyMixer's cached previous output:
    // the caller may have reset the bones even when sampleTime is unchanged.
    action.stop();
    action.play();
    action.setEffectiveWeight(1.0);
    mixer.setTime(level.pb.sampleTime);
    for (const i of byLag.get(level.lag)) {
      const { node } = nodes[i];
      target[i] = { q: node.quaternion.clone(), p: baseSnap[i].p ? node.position.clone() : null, w: level.w };
    }
  }
  for (let i = 0; i < baseSnap.length; i++) {
    const s = baseSnap[i];
    const t = target[i];
    if (!t) {
      s.node.quaternion.copy(s.q);
      if (s.p) s.node.position.copy(s.p);
      continue;
    }
    s.node.quaternion.copy(Math.abs(t.w - 1.0) > 0.001 ? slerpWithOvershoot(s.q, t.q, t.w) : t.q);
    if (s.p) s.node.position.lerpVectors(s.p, t.p, fullBody ? Math.min(1, t.w) : 1);
  }
  return { activeWeight: Math.min(1, pb.weightScale * weight), phase: pb.phase, duration, loop: pb.loop };
}

export function applyUpperBodyVrmaGesture(actor, gestureName, vrmAsset, localTimeSec, opts = {}) {
  return applyVrmaGesture(actor, gestureName, vrmAsset, localTimeSec, opts);
}
