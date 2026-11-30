import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMAnimationLoaderPlugin, createVRMAnimationClip } from '@pixiv/three-vrm-animation';
import { MIXAMO_TO_VRM } from '../vendor/kimodo-interaction.js';
import { computeBeatEnvelope } from './motion-curves.js';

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
  if (gltf.userData?.vrmAnimations?.length) {
    return { kind: 'vrma', anim: gltf.userData.vrmAnimations[0] };
  }
  if (gltf.animations?.length) {
    return { kind: 'mixamo', clip: gltf.animations[0] };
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
 * with snappy anticipation/overshoot quaternion slerp crossfade from the current base pose.
 */
export function applyVrmaGesture(
  actor,
  gestureName,
  vrmAsset,
  localTimeSec,
  { loop = true, weight = 1.0, skipRightArm = false, fullBody = false, blendInSec = 0.14, overshoot = 0.14 } = {}
) {
  if (!vrmAsset || weight <= 0.001) return;
  const entry = getGestureClipEntry(actor, gestureName, vrmAsset, { skipRightArm, fullBody });
  const { mixer, action, duration, nodes } = entry;

  // Snapshot base pose before mixer overwrites bones
  const baseSnap = nodes.map(({ node, bName }) => ({
    node,
    bName,
    q: node.quaternion.clone(),
    p: bName === 'hips' ? node.position.clone() : null,
  }));

  const t = loop
    ? ((localTimeSec % duration) + duration) % duration
    : Math.min(duration, Math.max(0, localTimeSec));
  action.setEffectiveWeight(1.0);
  mixer.setTime(t);

  const ramp = computeBeatEnvelope(localTimeSec, blendInSec, { overshoot });
  const effW = Math.max(0, weight * ramp);
  if (Math.abs(effW - 1.0) > 0.001) {
    for (const s of baseSnap) {
      s.node.quaternion.copy(slerpWithOvershoot(s.q, s.node.quaternion, effW));
      if (s.p && fullBody) {
        s.node.position.lerpVectors(s.p, s.node.position, effW);
      }
    }
  }
}

export function applyUpperBodyVrmaGesture(actor, gestureName, vrmAsset, localTimeSec, opts = {}) {
  return applyVrmaGesture(actor, gestureName, vrmAsset, localTimeSec, opts);
}
