import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMAnimationLoaderPlugin, createVRMAnimationClip } from '@pixiv/three-vrm-animation';

const UPPER_BODY_BONES = new Set([
  'spine', 'chest', 'upperChest', 'neck', 'head',
  'leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand',
  'rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand',
]);

const RIGHT_ARM_BONES = new Set(['rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand']);

export async function loadVrmaGestureLibrary(gestureNames) {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMAnimationLoaderPlugin(parser));
  const lib = {};
  for (const name of gestureNames) {
    const gltf = await loader.loadAsync(`/gestures/${name}.vrma`);
    const vrmAnims = gltf.userData.vrmAnimations;
    if (!vrmAnims || !vrmAnims.length) {
      throw new Error(`No VRMAnimation found in /gestures/${name}.vrma`);
    }
    lib[name] = vrmAnims[0];
  }
  return lib;
}

const _clipCache = new WeakMap();

function getUpperBodyClip(actor, gestureName, vrmAnim, skipRightArm) {
  let byActor = _clipCache.get(actor.vrm);
  if (!byActor) {
    byActor = new Map();
    _clipCache.set(actor.vrm, byActor);
  }
  const key = `${gestureName}::${skipRightArm ? 'noR' : 'all'}`;
  if (byActor.has(key)) return byActor.get(key);

  const fullClip = createVRMAnimationClip(vrmAnim, actor.vrm);
  // Keep only upper-body quaternion tracks matching allowed normalized bone names
  const allowedNodeNames = new Set();
  for (const bName of UPPER_BODY_BONES) {
    if (skipRightArm && RIGHT_ARM_BONES.has(bName)) continue;
    const node = actor.vrm.humanoid.getNormalizedBoneNode(bName);
    if (node && node.name) allowedNodeNames.add(node.name);
  }

  const filteredTracks = fullClip.tracks.filter((tr) => {
    if (!tr.name.endsWith('.quaternion')) return false;
    const nodeName = tr.name.slice(0, tr.name.indexOf('.'));
    return allowedNodeNames.has(nodeName);
  });

  const clip = new THREE.AnimationClip(`${key}_upper`, fullClip.duration, filteredTracks);
  const mixer = new THREE.AnimationMixer(actor.vrm.scene);
  const action = mixer.clipAction(clip);
  action.play();
  const entry = { mixer, action, duration: Math.max(0.05, clip.duration) };
  byActor.set(key, entry);
  return entry;
}

/**
 * Deterministically apply a binary .vrma upper-body gesture at `localTimeSec`,
 * preserving seated/standing lower-body posture!
 */
export function applyUpperBodyVrmaGesture(actor, gestureName, vrmAnim, localTimeSec, { loop = true, weight = 1.0, skipRightArm = false } = {}) {
  if (!vrmAnim || weight <= 0.001) return;
  const { mixer, action, duration } = getUpperBodyClip(actor, gestureName, vrmAnim, skipRightArm);
  const t = loop ? ((localTimeSec % duration) + duration) % duration : Math.min(duration, Math.max(0, localTimeSec));
  action.setEffectiveWeight(weight);
  mixer.setTime(t);
}
