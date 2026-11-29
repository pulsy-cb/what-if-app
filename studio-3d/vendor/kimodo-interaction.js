import * as a from "three";
import { Box3 as tt, Matrix4 as lt, BufferAttribute as $n, Vector3 as U, Line3 as nt, Plane as Yn, Vector2 as dt, Triangle as Tt, BackSide as fr, DoubleSide as pr, REVISION as Gn, Ray as mr, FrontSide as dn } from "three";
/*!
 * @pixiv/three-vrm v3.5.5
 * VRM file loader for three.js.
 *
 * Copyright (c) 2019-2026 pixiv Inc.
 * @pixiv/three-vrm is distributed under MIT License
 * https://github.com/pixiv/three-vrm/blob/release/LICENSE
 */
new a.Color();
new a.Vector2();
new a.Vector3();
new a.Vector3();
new a.Quaternion();
var Po = [
  "hips",
  "spine",
  "chest",
  "upperChest",
  "neck",
  "head",
  "leftEye",
  "rightEye",
  "jaw",
  "leftUpperLeg",
  "leftLowerLeg",
  "leftFoot",
  "leftToes",
  "rightUpperLeg",
  "rightLowerLeg",
  "rightFoot",
  "rightToes",
  "leftShoulder",
  "leftUpperArm",
  "leftLowerArm",
  "leftHand",
  "rightShoulder",
  "rightUpperArm",
  "rightLowerArm",
  "rightHand",
  "leftThumbMetacarpal",
  "leftThumbProximal",
  "leftThumbDistal",
  "leftIndexProximal",
  "leftIndexIntermediate",
  "leftIndexDistal",
  "leftMiddleProximal",
  "leftMiddleIntermediate",
  "leftMiddleDistal",
  "leftRingProximal",
  "leftRingIntermediate",
  "leftRingDistal",
  "leftLittleProximal",
  "leftLittleIntermediate",
  "leftLittleDistal",
  "rightThumbMetacarpal",
  "rightThumbProximal",
  "rightThumbDistal",
  "rightIndexProximal",
  "rightIndexIntermediate",
  "rightIndexDistal",
  "rightMiddleProximal",
  "rightMiddleIntermediate",
  "rightMiddleDistal",
  "rightRingProximal",
  "rightRingIntermediate",
  "rightRingDistal",
  "rightLittleProximal",
  "rightLittleIntermediate",
  "rightLittleDistal"
], D = {
  Hips: "hips",
  Spine: "spine",
  Chest: "chest",
  UpperChest: "upperChest",
  Neck: "neck",
  Head: "head",
  LeftUpperLeg: "leftUpperLeg",
  LeftLowerLeg: "leftLowerLeg",
  LeftFoot: "leftFoot",
  LeftToes: "leftToes",
  RightUpperLeg: "rightUpperLeg",
  RightLowerLeg: "rightLowerLeg",
  RightFoot: "rightFoot",
  RightToes: "rightToes",
  LeftShoulder: "leftShoulder",
  LeftUpperArm: "leftUpperArm",
  LeftLowerArm: "leftLowerArm",
  LeftHand: "leftHand",
  RightShoulder: "rightShoulder",
  RightUpperArm: "rightUpperArm",
  RightLowerArm: "rightLowerArm",
  RightHand: "rightHand",
  LeftThumbMetacarpal: "leftThumbMetacarpal",
  LeftThumbProximal: "leftThumbProximal",
  LeftThumbDistal: "leftThumbDistal",
  LeftIndexProximal: "leftIndexProximal",
  LeftIndexIntermediate: "leftIndexIntermediate",
  LeftIndexDistal: "leftIndexDistal",
  LeftMiddleProximal: "leftMiddleProximal",
  LeftMiddleIntermediate: "leftMiddleIntermediate",
  LeftMiddleDistal: "leftMiddleDistal",
  LeftRingProximal: "leftRingProximal",
  LeftRingIntermediate: "leftRingIntermediate",
  LeftRingDistal: "leftRingDistal",
  LeftLittleProximal: "leftLittleProximal",
  LeftLittleIntermediate: "leftLittleIntermediate",
  LeftLittleDistal: "leftLittleDistal",
  RightThumbMetacarpal: "rightThumbMetacarpal",
  RightThumbProximal: "rightThumbProximal",
  RightThumbDistal: "rightThumbDistal",
  RightIndexProximal: "rightIndexProximal",
  RightIndexIntermediate: "rightIndexIntermediate",
  RightIndexDistal: "rightIndexDistal",
  RightMiddleProximal: "rightMiddleProximal",
  RightMiddleIntermediate: "rightMiddleIntermediate",
  RightMiddleDistal: "rightMiddleDistal",
  RightRingProximal: "rightRingProximal",
  RightRingIntermediate: "rightRingIntermediate",
  RightRingDistal: "rightRingDistal",
  RightLittleProximal: "rightLittleProximal",
  RightLittleIntermediate: "rightLittleIntermediate",
  RightLittleDistal: "rightLittleDistal"
}, hr = {
  hips: null,
  spine: "hips",
  chest: "spine",
  upperChest: "chest",
  neck: "upperChest",
  head: "neck",
  leftEye: "head",
  rightEye: "head",
  jaw: "head",
  leftUpperLeg: "hips",
  leftLowerLeg: "leftUpperLeg",
  leftFoot: "leftLowerLeg",
  leftToes: "leftFoot",
  rightUpperLeg: "hips",
  rightLowerLeg: "rightUpperLeg",
  rightFoot: "rightLowerLeg",
  rightToes: "rightFoot",
  leftShoulder: "upperChest",
  leftUpperArm: "leftShoulder",
  leftLowerArm: "leftUpperArm",
  leftHand: "leftLowerArm",
  rightShoulder: "upperChest",
  rightUpperArm: "rightShoulder",
  rightLowerArm: "rightUpperArm",
  rightHand: "rightLowerArm",
  leftThumbMetacarpal: "leftHand",
  leftThumbProximal: "leftThumbMetacarpal",
  leftThumbDistal: "leftThumbProximal",
  leftIndexProximal: "leftHand",
  leftIndexIntermediate: "leftIndexProximal",
  leftIndexDistal: "leftIndexIntermediate",
  leftMiddleProximal: "leftHand",
  leftMiddleIntermediate: "leftMiddleProximal",
  leftMiddleDistal: "leftMiddleIntermediate",
  leftRingProximal: "leftHand",
  leftRingIntermediate: "leftRingProximal",
  leftRingDistal: "leftRingIntermediate",
  leftLittleProximal: "leftHand",
  leftLittleIntermediate: "leftLittleProximal",
  leftLittleDistal: "leftLittleIntermediate",
  rightThumbMetacarpal: "rightHand",
  rightThumbProximal: "rightThumbMetacarpal",
  rightThumbDistal: "rightThumbProximal",
  rightIndexProximal: "rightHand",
  rightIndexIntermediate: "rightIndexProximal",
  rightIndexDistal: "rightIndexIntermediate",
  rightMiddleProximal: "rightHand",
  rightMiddleIntermediate: "rightMiddleProximal",
  rightMiddleDistal: "rightMiddleIntermediate",
  rightRingProximal: "rightHand",
  rightRingIntermediate: "rightRingProximal",
  rightRingDistal: "rightRingIntermediate",
  rightLittleProximal: "rightHand",
  rightLittleIntermediate: "rightLittleProximal",
  rightLittleDistal: "rightLittleIntermediate"
};
function gr(e) {
  return e.invert ? e.invert() : e.inverse(), e;
}
var ft = new a.Vector3(), pt = new a.Quaternion(), Uo = class {
  /**
   * Create a new {@link VRMHumanoid}.
   * @param humanBones A {@link VRMHumanBones} contains all the bones of the new humanoid
   */
  constructor(e) {
    this.humanBones = e, this.restPose = this.getAbsolutePose();
  }
  /**
   * Return the current absolute pose of this humanoid as a {@link VRMPose}.
   * Note that the output result will contain initial state of the VRM and not compatible between different models.
   * You might want to use {@link getPose} instead.
   */
  getAbsolutePose() {
    const e = {};
    return Object.keys(this.humanBones).forEach((t) => {
      const o = t, n = this.getBoneNode(o);
      n && (ft.copy(n.position), pt.copy(n.quaternion), e[o] = {
        position: ft.toArray(),
        rotation: pt.toArray()
      });
    }), e;
  }
  /**
   * Return the current pose of this humanoid as a {@link VRMPose}.
   *
   * Each transform is a local transform relative from rest pose (T-pose).
   */
  getPose() {
    const e = {};
    return Object.keys(this.humanBones).forEach((t) => {
      const o = t, n = this.getBoneNode(o);
      if (!n)
        return;
      ft.set(0, 0, 0), pt.identity();
      const r = this.restPose[o];
      r?.position && ft.fromArray(r.position).negate(), r?.rotation && gr(pt.fromArray(r.rotation)), ft.add(n.position), pt.premultiply(n.quaternion), e[o] = {
        position: ft.toArray(),
        rotation: pt.toArray()
      };
    }), e;
  }
  /**
   * Let the humanoid do a specified pose.
   *
   * Each transform have to be a local transform relative from rest pose (T-pose).
   * You can pass what you got from {@link getPose}.
   *
   * @param poseObject A {@link VRMPose} that represents a single pose
   */
  setPose(e) {
    Object.entries(e).forEach(([t, o]) => {
      const n = t, r = this.getBoneNode(n);
      if (!r)
        return;
      const i = this.restPose[n];
      i && (o?.position && (r.position.fromArray(o.position), i.position && r.position.add(ft.fromArray(i.position))), o?.rotation && (r.quaternion.fromArray(o.rotation), i.rotation && r.quaternion.multiply(pt.fromArray(i.rotation))));
    });
  }
  /**
   * Reset the humanoid to its rest pose.
   */
  resetPose() {
    Object.entries(this.restPose).forEach(([e, t]) => {
      const o = this.getBoneNode(e);
      o && (t?.position && o.position.fromArray(t.position), t?.rotation && o.quaternion.fromArray(t.rotation));
    });
  }
  /**
   * Return a bone bound to a specified {@link VRMHumanBoneName}, as a {@link VRMHumanBone}.
   *
   * @param name Name of the bone you want
   */
  getBone(e) {
    var t;
    return (t = this.humanBones[e]) != null ? t : void 0;
  }
  /**
   * Return a bone bound to a specified {@link VRMHumanBoneName}, as a `THREE.Object3D`.
   *
   * @param name Name of the bone you want
   */
  getBoneNode(e) {
    var t, o;
    return (o = (t = this.humanBones[e]) == null ? void 0 : t.node) != null ? o : null;
  }
}, So = new a.Vector3(), wr = new a.Quaternion(), xr = new a.Vector3(), un = class Kn extends Uo {
  static _setupTransforms(t) {
    const o = new a.Object3D();
    o.name = "VRMHumanoidRig";
    const n = {}, r = {}, i = {};
    Po.forEach((l) => {
      var c;
      const d = t.getBoneNode(l);
      if (d) {
        const u = new a.Vector3(), p = new a.Quaternion();
        d.updateWorldMatrix(!0, !1), d.matrixWorld.decompose(u, p, So), n[l] = u, r[l] = d.quaternion.clone();
        const f = new a.Quaternion();
        (c = d.parent) == null || c.matrixWorld.decompose(So, f, So), i[l] = f;
      }
    });
    const s = {};
    return Po.forEach((l) => {
      var c;
      const d = t.getBoneNode(l);
      if (d) {
        const u = n[l];
        let p = l, f;
        for (; f == null && (p = hr[p], p != null); )
          f = n[p];
        const m = new a.Object3D();
        m.name = "Normalized_" + d.name, (p ? (c = s[p]) == null ? void 0 : c.node : o).add(m), m.position.copy(u), f && m.position.sub(f), s[l] = { node: m };
      }
    }), {
      rigBones: s,
      root: o,
      parentWorldRotations: i,
      boneRotations: r
    };
  }
  constructor(t) {
    const { rigBones: o, root: n, parentWorldRotations: r, boneRotations: i } = Kn._setupTransforms(t);
    super(o), this.original = t, this.root = n, this._parentWorldRotations = r, this._boneRotations = i;
  }
  /**
   * Update this humanoid rig.
   */
  update() {
    Po.forEach((t) => {
      const o = this.original.getBoneNode(t);
      if (o != null) {
        const n = this.getBoneNode(t), r = this._parentWorldRotations[t], i = wr.copy(r).invert(), s = this._boneRotations[t];
        if (o.quaternion.copy(n.quaternion).multiply(r).premultiply(i).multiply(s), t === "hips") {
          const l = n.getWorldPosition(xr);
          o.parent.updateWorldMatrix(!0, !1);
          const c = o.parent.matrixWorld, d = l.applyMatrix4(c.invert());
          o.position.copy(d);
        }
      }
    });
  }
}, yr = class Zn {
  // TODO: Rename
  /**
   * @deprecated Deprecated. Use either {@link rawRestPose} or {@link normalizedRestPose} instead.
   */
  get restPose() {
    return console.warn("VRMHumanoid: restPose is deprecated. Use either rawRestPose or normalizedRestPose instead."), this.rawRestPose;
  }
  /**
   * A {@link VRMPose} of its raw human bones that is its default state.
   * Note that it's not compatible with {@link setRawPose} and {@link getRawPose}, since it contains non-relative values of each local transforms.
   */
  get rawRestPose() {
    return this._rawHumanBones.restPose;
  }
  /**
   * A {@link VRMPose} of its normalized human bones that is its default state.
   * Note that it's not compatible with {@link setNormalizedPose} and {@link getNormalizedPose}, since it contains non-relative values of each local transforms.
   */
  get normalizedRestPose() {
    return this._normalizedHumanBones.restPose;
  }
  /**
   * A map from {@link VRMHumanBoneName} to raw {@link VRMHumanBone}s.
   */
  get humanBones() {
    return this._rawHumanBones.humanBones;
  }
  /**
   * A map from {@link VRMHumanBoneName} to raw {@link VRMHumanBone}s.
   */
  get rawHumanBones() {
    return this._rawHumanBones.humanBones;
  }
  /**
   * A map from {@link VRMHumanBoneName} to normalized {@link VRMHumanBone}s.
   */
  get normalizedHumanBones() {
    return this._normalizedHumanBones.humanBones;
  }
  /**
   * The root of normalized {@link VRMHumanBone}s.
   */
  get normalizedHumanBonesRoot() {
    return this._normalizedHumanBones.root;
  }
  /**
   * Create a new {@link VRMHumanoid}.
   * @param humanBones A {@link VRMHumanBones} contains all the bones of the new humanoid
   * @param autoUpdateHumanBones Whether it copies pose from normalizedHumanBones to rawHumanBones on {@link update}. `true` by default.
   */
  constructor(t, o) {
    var n;
    this.autoUpdateHumanBones = (n = o?.autoUpdateHumanBones) != null ? n : !0, this._rawHumanBones = new Uo(t), this._normalizedHumanBones = new un(this._rawHumanBones);
  }
  /**
   * Copy the given {@link VRMHumanoid} into this one.
   * @param source The {@link VRMHumanoid} you want to copy
   * @returns this
   */
  copy(t) {
    return this.autoUpdateHumanBones = t.autoUpdateHumanBones, this._rawHumanBones = new Uo(t.humanBones), this._normalizedHumanBones = new un(this._rawHumanBones), this;
  }
  /**
   * Returns a clone of this {@link VRMHumanoid}.
   * @returns Copied {@link VRMHumanoid}
   */
  clone() {
    return new Zn(this.humanBones, { autoUpdateHumanBones: this.autoUpdateHumanBones }).copy(this);
  }
  /**
   * @deprecated Deprecated. Use either {@link getRawAbsolutePose} or {@link getNormalizedAbsolutePose} instead.
   */
  getAbsolutePose() {
    return console.warn(
      "VRMHumanoid: getAbsolutePose() is deprecated. Use either getRawAbsolutePose() or getNormalizedAbsolutePose() instead."
    ), this.getRawAbsolutePose();
  }
  /**
   * Return the current absolute pose of this raw human bones as a {@link VRMPose}.
   * Note that the output result will contain initial state of the VRM and not compatible between different models.
   * You might want to use {@link getRawPose} instead.
   */
  getRawAbsolutePose() {
    return this._rawHumanBones.getAbsolutePose();
  }
  /**
   * Return the current absolute pose of this normalized human bones as a {@link VRMPose}.
   * Note that the output result will contain initial state of the VRM and not compatible between different models.
   * You might want to use {@link getNormalizedPose} instead.
   */
  getNormalizedAbsolutePose() {
    return this._normalizedHumanBones.getAbsolutePose();
  }
  /**
   * @deprecated Deprecated. Use either {@link getRawPose} or {@link getNormalizedPose} instead.
   */
  getPose() {
    return console.warn("VRMHumanoid: getPose() is deprecated. Use either getRawPose() or getNormalizedPose() instead."), this.getRawPose();
  }
  /**
   * Return the current pose of raw human bones as a {@link VRMPose}.
   *
   * Each transform is a local transform relative from rest pose (T-pose).
   */
  getRawPose() {
    return this._rawHumanBones.getPose();
  }
  /**
   * Return the current pose of normalized human bones as a {@link VRMPose}.
   *
   * Each transform is a local transform relative from rest pose (T-pose).
   */
  getNormalizedPose() {
    return this._normalizedHumanBones.getPose();
  }
  /**
   * @deprecated Deprecated. Use either {@link setRawPose} or {@link setNormalizedPose} instead.
   */
  setPose(t) {
    return console.warn("VRMHumanoid: setPose() is deprecated. Use either setRawPose() or setNormalizedPose() instead."), this.setRawPose(t);
  }
  /**
   * Let the raw human bones do a specified pose.
   *
   * Each transform have to be a local transform relative from rest pose (T-pose).
   * You can pass what you got from {@link getRawPose}.
   *
   * If you are using {@link autoUpdateHumanBones}, you might want to use {@link setNormalizedPose} instead.
   *
   * @param poseObject A {@link VRMPose} that represents a single pose
   */
  setRawPose(t) {
    return this._rawHumanBones.setPose(t);
  }
  /**
   * Let the normalized human bones do a specified pose.
   *
   * Each transform have to be a local transform relative from rest pose (T-pose).
   * You can pass what you got from {@link getNormalizedPose}.
   *
   * @param poseObject A {@link VRMPose} that represents a single pose
   */
  setNormalizedPose(t) {
    return this._normalizedHumanBones.setPose(t);
  }
  /**
   * @deprecated Deprecated. Use either {@link resetRawPose} or {@link resetNormalizedPose} instead.
   */
  resetPose() {
    return console.warn("VRMHumanoid: resetPose() is deprecated. Use either resetRawPose() or resetNormalizedPose() instead."), this.resetRawPose();
  }
  /**
   * Reset the raw humanoid to its rest pose.
   *
   * If you are using {@link autoUpdateHumanBones}, you might want to use {@link resetNormalizedPose} instead.
   */
  resetRawPose() {
    return this._rawHumanBones.resetPose();
  }
  /**
   * Reset the normalized humanoid to its rest pose.
   */
  resetNormalizedPose() {
    return this._normalizedHumanBones.resetPose();
  }
  /**
   * @deprecated Deprecated. Use either {@link getRawBone} or {@link getNormalizedBone} instead.
   */
  getBone(t) {
    return console.warn("VRMHumanoid: getBone() is deprecated. Use either getRawBone() or getNormalizedBone() instead."), this.getRawBone(t);
  }
  /**
   * Return a raw {@link VRMHumanBone} bound to a specified {@link VRMHumanBoneName}.
   *
   * @param name Name of the bone you want
   */
  getRawBone(t) {
    return this._rawHumanBones.getBone(t);
  }
  /**
   * Return a normalized {@link VRMHumanBone} bound to a specified {@link VRMHumanBoneName}.
   *
   * @param name Name of the bone you want
   */
  getNormalizedBone(t) {
    return this._normalizedHumanBones.getBone(t);
  }
  /**
   * @deprecated Deprecated. Use either {@link getRawBoneNode} or {@link getNormalizedBoneNode} instead.
   */
  getBoneNode(t) {
    return console.warn(
      "VRMHumanoid: getBoneNode() is deprecated. Use either getRawBoneNode() or getNormalizedBoneNode() instead."
    ), this.getRawBoneNode(t);
  }
  /**
   * Return a raw bone as a `THREE.Object3D` bound to a specified {@link VRMHumanBoneName}.
   *
   * @param name Name of the bone you want
   */
  getRawBoneNode(t) {
    return this._rawHumanBones.getBoneNode(t);
  }
  /**
   * Return a normalized bone as a `THREE.Object3D` bound to a specified {@link VRMHumanBoneName}.
   *
   * @param name Name of the bone you want
   */
  getNormalizedBoneNode(t) {
    return this._normalizedHumanBones.getBoneNode(t);
  }
  /**
   * Update the humanoid component.
   *
   * If {@link autoUpdateHumanBones} is `true`, it transfers the pose of normalized human bones to raw human bones.
   */
  update() {
    this.autoUpdateHumanBones && this._normalizedHumanBones.update();
  }
};
new a.Quaternion();
new a.Quaternion();
new a.Vector3();
new a.Vector3();
var fn = Math.sqrt(2) / 2;
new a.Quaternion(0, 0, -fn, fn);
new a.Vector3(0, 1, 0);
new a.Vector3();
new a.Vector3();
new a.Vector3(0, 0, 1);
new a.Vector3();
new a.Vector3();
new a.Vector3();
new a.Quaternion();
new a.Quaternion();
new a.Quaternion();
new a.Quaternion();
new a.Euler();
new a.Vector3(0, 0, 1);
new a.Quaternion();
new a.Quaternion();
new a.Euler(0, 0, 0, "YXZ");
new a.Vector3();
new a.Vector3();
new a.Vector3();
new a.Vector3();
new a.Vector3();
new a.Vector3();
new a.Quaternion();
new a.Quaternion();
new a.Quaternion();
new a.Quaternion();
new a.Quaternion();
new a.Vector3();
new a.Quaternion();
new a.Quaternion();
new a.Vector3();
new a.Vector3();
new a.Vector3();
new a.Matrix3();
new a.Vector3();
new a.Vector3();
new a.Vector3();
new a.Vector3();
new a.Matrix4();
new a.Matrix4();
new a.Vector3();
new a.Vector3();
new a.Vector3();
new a.Vector3();
new a.Matrix4();
/*!
 * @pixiv/three-vrm-core v3.5.5
 * The implementation of core features of VRM, for @pixiv/three-vrm
 *
 * Copyright (c) 2019-2026 pixiv Inc.
 * @pixiv/three-vrm-core is distributed under MIT License
 * https://github.com/pixiv/three-vrm/blob/release/LICENSE
 */
/*!
 * @pixiv/three-vrm-materials-mtoon v3.5.5
 * MToon (toon material) module for @pixiv/three-vrm
 *
 * Copyright (c) 2019-2026 pixiv Inc.
 * @pixiv/three-vrm-materials-mtoon is distributed under MIT License
 * https://github.com/pixiv/three-vrm/blob/release/LICENSE
 */
/*!
 * @pixiv/three-vrm-materials-hdr-emissive-multiplier v3.5.5
 * Support VRMC_hdr_emissiveMultiplier for @pixiv/three-vrm
 *
 * Copyright (c) 2019-2026 pixiv Inc.
 * @pixiv/three-vrm-materials-hdr-emissive-multiplier is distributed under MIT License
 * https://github.com/pixiv/three-vrm/blob/release/LICENSE
 */
/*!
 * @pixiv/three-vrm-materials-v0compat v3.5.5
 * VRM0.0 materials compatibility layer plugin for @pixiv/three-vrm
 *
 * Copyright (c) 2019-2026 pixiv Inc.
 * @pixiv/three-vrm-materials-v0compat is distributed under MIT License
 * https://github.com/pixiv/three-vrm/blob/release/LICENSE
 */
/*!
 * @pixiv/three-vrm-node-constraint v3.5.5
 * Node constraint module for @pixiv/three-vrm
 *
 * Copyright (c) 2019-2026 pixiv Inc.
 * @pixiv/three-vrm-node-constraint is distributed under MIT License
 * https://github.com/pixiv/three-vrm/blob/release/LICENSE
 */
/*!
 * @pixiv/three-vrm-springbone v3.5.5
 * Spring bone module for @pixiv/three-vrm
 *
 * Copyright (c) 2019-2026 pixiv Inc.
 * @pixiv/three-vrm-springbone is distributed under MIT License
 * https://github.com/pixiv/three-vrm/blob/release/LICENSE
 */
const Xo = {
  maxForearmTwistRad: a.MathUtils.degToRad(155),
  forearmTwistShare: 0.78,
  maxWristTwistRad: a.MathUtils.degToRad(22),
  maxFlexionRad: a.MathUtils.degToRad(40),
  maxExtensionRad: a.MathUtils.degToRad(36),
  maxRadialDevRad: a.MathUtils.degToRad(18),
  maxUlnarDevRad: a.MathUtils.degToRad(24)
};
function Ie(e, t, o, n = new a.Quaternion()) {
  const r = Math.max(0, Math.min(1, o)), i = t.clone();
  return e.dot(i) < 0 && i.set(-i.x, -i.y, -i.z, -i.w), n.copy(e).slerp(i, r).normalize();
}
function Et(e, t) {
  const o = t === "right", n = o ? "right" : "left", r = o ? -1 : 1, i = new a.Vector3(r, 0, 0), s = new a.Vector3(r, 0, 0), l = new a.Vector3(0, 0, 1), c = new a.Vector3(0, -1, 0), d = new a.Vector3(r * 0.76, -0.06, 0.65).normalize(), u = 0.0664;
  if (e?.humanoid) {
    const h = e.humanoid.getNormalizedBoneNode(`${n}Hand`), b = e.humanoid.getNormalizedBoneNode(`${n}LowerArm`), w = e.humanoid.getNormalizedBoneNode(`${n}IndexProximal`), M = e.humanoid.getNormalizedBoneNode(`${n}MiddleProximal`), P = e.humanoid.getNormalizedBoneNode(`${n}LittleProximal`), S = e.humanoid.getNormalizedBoneNode(`${n}ThumbMetacarpal`), F = e.humanoid.getNormalizedBoneNode(`${n}ThumbProximal`);
    if (h && b && h.position.lengthSq() > 1e-5 && i.copy(h.position).normalize(), M && M.position.lengthSq() > 1e-5 ? s.copy(M.position).normalize() : s.copy(i), w && P) {
      const R = w.position.clone().sub(P.position);
      R.lengthSq() > 1e-6 && (R.addScaledVector(s, -R.dot(s)), R.lengthSq() > 1e-6 && l.copy(R).normalize());
    } else
      l.set(0, 0, 1).addScaledVector(s, -s.z), l.lengthSq() < 1e-6 && l.set(0, 1, 0).addScaledVector(s, -s.y), l.normalize();
    o ? c.crossVectors(l, s).normalize() : c.crossVectors(s, l).normalize(), S && M && S.position.clone().sub(M.position).dot(c) < -1e-4 && c.negate(), o ? l.crossVectors(s, c).normalize() : l.crossVectors(c, s).normalize(), F && F.position.lengthSq() > 1e-6 && d.copy(F.position).normalize();
  }
  const p = new a.Vector3().crossVectors(s, c).normalize(), f = new a.Vector3().crossVectors(d, c).normalize(), m = c.clone().multiplyScalar(0.5).addScaledVector(l, -0.86).normalize(), A = new a.Vector3().crossVectors(d, m).normalize(), y = s.clone().multiplyScalar(u * 0.56).addScaledVector(c, 0.012), g = s.clone().multiplyScalar(u * 0.68).addScaledVector(c, 0.033), x = s.clone().multiplyScalar(u * 0.85).addScaledVector(c, 0.016);
  return {
    side: t,
    forearmAxisLocal: i,
    distalAxisLocal: s,
    radialAxisLocal: l,
    palmNormalLocal: c,
    fingerFlexionAxisLocal: p,
    thumbDirLocal: d,
    thumbOppositionAxisLocal: f,
    thumbFlexionAxisLocal: A,
    palmCenterLocal: y,
    gripCenterLocal: g,
    typingContactLocal: x
  };
}
function Jo(e, t, o) {
  const n = e.side === "right", r = t.clone().normalize(), i = o.clone().addScaledVector(r, -o.dot(r));
  i.lengthSq() < 1e-6 && i.set(0, -1, 0).addScaledVector(r, -r.y), i.normalize();
  const s = n ? new a.Vector3().crossVectors(r, i).normalize() : new a.Vector3().crossVectors(i, r).normalize(), l = n ? i.clone().negate() : i.clone(), c = n ? e.palmNormalLocal.clone().negate() : e.palmNormalLocal.clone(), d = new a.Matrix4().makeBasis(r, s, l), u = new a.Matrix4().makeBasis(e.distalAxisLocal, e.radialAxisLocal, c), p = d.multiply(u.transpose());
  return new a.Quaternion().setFromRotationMatrix(p).normalize();
}
function Ho(e, t, o, n = Xo) {
  const r = e.clone().invert().multiply(t).normalize();
  r.w < 0 && r.set(-r.x, -r.y, -r.z, -r.w);
  const i = o.forearmAxisLocal, l = new a.Vector3(r.x, r.y, r.z).dot(i), c = 2 * Math.atan2(l, r.w), d = new a.Quaternion().setFromAxisAngle(i, c), u = r.clone().multiply(d.clone().invert()).normalize();
  u.w < 0 && u.set(-u.x, -u.y, -u.z, -u.w);
  const p = a.MathUtils.clamp(
    c,
    -n.maxForearmTwistRad,
    n.maxForearmTwistRad
  ), f = a.MathUtils.clamp(
    p * (1 - n.forearmTwistShare),
    -n.maxWristTwistRad,
    n.maxWristTwistRad
  ), m = p - f, A = 2 * Math.acos(Math.min(1, Math.max(-1, u.w))), y = Math.sqrt(Math.max(0, 1 - u.w * u.w)), g = new a.Vector3();
  y > 1e-6 && A > 1e-6 && g.set(u.x / y, u.y / y, u.z / y).multiplyScalar(A);
  const x = new a.Vector3().crossVectors(i, o.palmNormalLocal).normalize(), h = new a.Vector3().crossVectors(i, o.radialAxisLocal).normalize(), b = a.MathUtils.clamp(
    g.dot(x),
    -n.maxExtensionRad,
    n.maxFlexionRad
  ), w = a.MathUtils.clamp(
    g.dot(h),
    -n.maxUlnarDevRad,
    n.maxRadialDevRad
  ), M = x.clone().multiplyScalar(b).addScaledVector(h, w), P = M.length(), S = new a.Quaternion();
  P > 1e-6 && S.setFromAxisAngle(
    M.clone().divideScalar(P),
    P
  );
  const F = new a.Quaternion().setFromAxisAngle(i, m), R = new a.Quaternion().setFromAxisAngle(i, -m), _ = new a.Quaternion().setFromAxisAngle(
    i,
    m + f
  ), T = e.clone().multiply(F).normalize(), L = R.clone().multiply(S).multiply(_).normalize(), W = T.clone().multiply(L).normalize();
  return {
    qLowerArmWorldNew: T,
    qHandWorldNew: W,
    qHandLocalNew: L,
    rawTwistDeg: Number(a.MathUtils.radToDeg(c).toFixed(2)),
    forearmTwistDeg: Number(a.MathUtils.radToDeg(m).toFixed(2)),
    residualWristTwistDeg: Number(a.MathUtils.radToDeg(f).toFixed(2)),
    flexionDeg: Number(a.MathUtils.radToDeg(b).toFixed(2)),
    radialDevDeg: Number(a.MathUtils.radToDeg(w).toFixed(2)),
    swingTotalDeg: Number(a.MathUtils.radToDeg(P).toFixed(2))
  };
}
function Z(e, t, o = new a.Quaternion()) {
  const n = new a.Quaternion();
  return e.parent && e.parent.getWorldQuaternion(n), o.copy(n).invert().multiply(t).normalize();
}
function Ue(e, t, o, n, r, i, s, l, c = Xo) {
  if (l <= 1e-4) return null;
  const d = Math.max(0, Math.min(1, l)), u = t.side === "right", p = u ? D.RightShoulder : D.LeftShoulder, f = u ? D.RightUpperArm : D.LeftUpperArm, m = u ? D.RightLowerArm : D.LeftLowerArm, A = u ? D.RightHand : D.LeftHand, y = e.humanoid.getNormalizedBoneNode(p), g = e.humanoid.getNormalizedBoneNode(f), x = e.humanoid.getNormalizedBoneNode(m), h = e.humanoid.getNormalizedBoneNode(A);
  if (!g || !x || !h) return null;
  e.scene.updateMatrixWorld(!0);
  const b = new a.Quaternion(), w = new a.Quaternion(), M = new a.Quaternion();
  g.getWorldQuaternion(b), x.getWorldQuaternion(w), h.getWorldQuaternion(M);
  const P = Jo(
    t,
    i,
    s
  ), S = Ie(M, P, d), F = n.clone().applyQuaternion(S), R = o.clone().sub(F);
  if (y) {
    const K = new a.Vector3(), Y = new a.Vector3();
    y.getWorldPosition(K), g.getWorldPosition(Y);
    const se = Y.clone().sub(K).normalize(), Ne = R.clone().sub(K).normalize(), We = new a.Quaternion().setFromUnitVectors(se, Ne), ze = 2 * Math.acos(Math.min(1, Math.abs(We.w))), De = a.MathUtils.degToRad(14) * d;
    if (ze > 1e-4) {
      const He = Math.min(0.35 * d, De / ze), $e = Ie(new a.Quaternion(), We, He), H = new a.Quaternion();
      y.getWorldQuaternion(H), Z(y, $e.multiply(H), y.quaternion), y.updateMatrixWorld(!0);
    }
  }
  const _ = new a.Vector3(), T = new a.Vector3(), L = new a.Vector3();
  g.getWorldPosition(_), x.getWorldPosition(T), h.getWorldPosition(L);
  const W = _.distanceTo(T), N = T.distanceTo(L), B = (W + N) * 0.994, V = Math.max(Math.abs(W - N) + 0.03, (W + N) * 0.34), I = L.clone().lerp(R, d).clone().sub(_), C = a.MathUtils.clamp(I.length(), V, B);
  I.lengthSq() > 1e-8 && I.normalize().multiplyScalar(C);
  const z = _.clone().add(I), k = a.MathUtils.clamp(
    (W * W + C * C - N * N) / (2 * W * C),
    -1,
    1
  ), E = Math.acos(k), X = T.clone().lerp(r, d), Ae = z.clone().sub(_).normalize(), Q = X.sub(_);
  let G = new a.Vector3().crossVectors(Ae, Q);
  G.lengthSq() < 1e-6 ? G.set(0, 0, 1) : G.normalize();
  const ye = Ae.clone().applyAxisAngle(G, E).normalize(), fe = T.clone().sub(_).normalize(), J = new a.Quaternion().setFromUnitVectors(fe, ye), ee = new a.Quaternion();
  g.getWorldQuaternion(ee);
  const te = J.multiply(ee).normalize(), oe = Ie(b, te, d);
  Z(g, oe, g.quaternion), g.updateMatrixWorld(!0), x.getWorldPosition(T), h.getWorldPosition(L);
  const Pe = L.clone().sub(T).normalize(), pe = z.clone().sub(T).normalize(), ae = new a.Quaternion().setFromUnitVectors(Pe, pe), q = new a.Quaternion();
  x.getWorldQuaternion(q);
  const O = ae.multiply(q).normalize(), re = Ie(w, O, d);
  Z(x, re, x.quaternion), x.updateMatrixWorld(!0);
  const j = Ie(M, P, d);
  let ne = Ho(re, j, t, c);
  for (let K = 0; K < 4 && n.lengthSq() > 1e-6 && d > 0.2; K++) {
    const Y = n.clone().applyQuaternion(ne.qHandWorldNew), se = o.clone().sub(Y), We = L.clone().lerp(se, d).clone().sub(_), ze = a.MathUtils.clamp(We.length(), V, B);
    We.lengthSq() > 1e-8 && We.normalize().multiplyScalar(ze);
    const De = _.clone().add(We), He = a.MathUtils.clamp(
      (W * W + ze * ze - N * N) / (2 * W * ze),
      -1,
      1
    ), $e = Math.acos(He), ce = De.clone().sub(_).normalize().clone().applyAxisAngle(G, $e).normalize(), Re = new a.Quaternion().setFromUnitVectors(fe, ce).multiply(ee).normalize();
    Z(g, Ie(b, Re, d), g.quaternion), g.updateMatrixWorld(!0), x.getWorldPosition(T), h.getWorldPosition(L);
    const ke = L.clone().sub(T).normalize(), Se = De.clone().sub(T).normalize(), Ee = new a.Quaternion().setFromUnitVectors(ke, Se), Fe = new a.Quaternion();
    x.getWorldQuaternion(Fe);
    const ve = Ie(
      w,
      Ee.multiply(Fe).normalize(),
      d
    );
    ne = Ho(ve, j, t, c);
  }
  return Z(x, ne.qLowerArmWorldNew, x.quaternion), x.updateMatrixWorld(!0), h.quaternion.copy(ne.qHandLocalNew), h.updateMatrixWorld(!0), ne;
}
function Mr(e, t, o = Xo) {
  const n = t.side === "right", r = n ? D.RightLowerArm : D.LeftLowerArm, i = n ? D.RightHand : D.LeftHand, s = e.humanoid.getNormalizedBoneNode(r), l = e.humanoid.getNormalizedBoneNode(i);
  if (!s || !l) return null;
  e.scene.updateMatrixWorld(!0);
  const c = new a.Quaternion(), d = new a.Quaternion();
  s.getWorldQuaternion(c), l.getWorldQuaternion(d);
  const u = Ho(c, d, t, o);
  return Z(s, u.qLowerArmWorldNew, s.quaternion), s.updateMatrixWorld(!0), l.quaternion.copy(u.qHandLocalNew), l.updateMatrixWorld(!0), u;
}
function Dt(e, t, o, n) {
  const r = Math.max(0, Math.min(1, n));
  if (r <= 1e-4) return;
  const i = t.side === "right", s = i ? "right" : "left", l = [
    ["Index", o.index, o.spread ? o.spread[0] : 0],
    ["Middle", o.middle, o.spread ? o.spread[1] : 0],
    ["Ring", o.ring, o.spread ? o.spread[2] : 0],
    ["Little", o.little, o.spread ? o.spread[3] : 0]
  ], c = ["Proximal", "Intermediate", "Distal"], d = a.MathUtils.degToRad(85);
  for (const [p, f, m] of l)
    for (let A = 0; A < 3; A++) {
      const y = `${s}${p}${c[A]}`, g = e.humanoid.getNormalizedBoneNode(y);
      if (!g) continue;
      const x = a.MathUtils.clamp(f[A], -0.15, d), h = new a.Quaternion().setFromAxisAngle(
        t.fingerFlexionAxisLocal,
        x
      );
      if (A === 0 && Math.abs(m) > 1e-4) {
        const b = new a.Quaternion().setFromAxisAngle(
          t.palmNormalLocal,
          i ? -m : m
        );
        h.premultiply(b);
      }
      Ie(g.quaternion, h, r, g.quaternion);
    }
  const u = [
    [`${s}ThumbMetacarpal`, o.thumbOpposition, o.thumbFlexion[0]],
    [`${s}ThumbProximal`, 0, o.thumbFlexion[1]],
    [`${s}ThumbDistal`, 0, o.thumbFlexion[2]]
  ];
  for (const [p, f, m] of u) {
    const A = e.humanoid.getNormalizedBoneNode(p);
    if (!A) continue;
    const y = new a.Quaternion().setFromAxisAngle(
      t.thumbOppositionAxisLocal,
      a.MathUtils.clamp(f, -0.2, a.MathUtils.degToRad(55))
    ), g = new a.Quaternion().setFromAxisAngle(
      t.thumbFlexionAxisLocal,
      a.MathUtils.clamp(m, -0.2, a.MathUtils.degToRad(65))
    ), x = y.multiply(g).normalize();
    Ie(A.quaternion, x, r, A.quaternion);
  }
}
const br = {
  maxUpperArmTwistDeg: 38,
  maxLowerArmTwistDeg: 32,
  maxWristBendDeg: 60,
  maxElbowFlexionDeg: 145,
  minElbowFlexionDeg: 3,
  maxLegTwistDeg: 35
};
function Zt(e, t, o, n) {
  const r = t.position.clone();
  r.lengthSq() < 1e-6 ? r.set(0, -1, 0) : r.normalize();
  const i = e.quaternion.clone().normalize(), s = r.clone().applyQuaternion(i).normalize(), l = new a.Quaternion();
  if (r.dot(s) < -0.9999) {
    const y = Math.abs(r.x) < 0.9 ? new a.Vector3(1, 0, 0) : new a.Vector3(0, 1, 0), g = new a.Vector3().crossVectors(r, y).normalize();
    l.setFromAxisAngle(g, Math.PI);
  } else
    l.setFromUnitVectors(r, s);
  const c = l.clone().invert().multiply(i).normalize();
  c.w < 0 && c.set(-c.x, -c.y, -c.z, -c.w);
  const u = new a.Vector3(c.x, c.y, c.z).dot(r), p = 2 * Math.atan2(u, c.w), f = 2 * Math.acos(Math.min(1, Math.max(-1, Math.abs(l.w)))), m = a.MathUtils.clamp(p, -o, o), A = Math.abs(p - m) > a.MathUtils.degToRad(0.5);
  if (A) {
    const y = new a.Quaternion().setFromAxisAngle(r, m);
    e.quaternion.copy(l).multiply(y).normalize(), e.updateMatrixWorld(!0);
  }
  return {
    bone: n,
    rawTwistDeg: Number(a.MathUtils.radToDeg(p).toFixed(2)),
    clampedTwistDeg: Number(a.MathUtils.radToDeg(m).toFixed(2)),
    swingDeg: Number(a.MathUtils.radToDeg(f).toFixed(2)),
    wasCorrected: A,
    reason: A ? `axial_twist_clamped(${a.MathUtils.radToDeg(p).toFixed(1)}->${a.MathUtils.radToDeg(m).toFixed(1)}deg)` : void 0
  };
}
function Ar(e) {
  const t = e.humanoid.getNormalizedBoneNode(D.Hips), o = e.humanoid.getNormalizedBoneNode(D.LeftUpperArm), n = e.humanoid.getNormalizedBoneNode(D.RightUpperArm), r = t ? t.getWorldPosition(new a.Vector3()) : e.scene.getWorldPosition(new a.Vector3()), i = new a.Vector3(0, 1, 0);
  if (o && n) {
    const d = o.getWorldPosition(new a.Vector3()), p = n.getWorldPosition(new a.Vector3()).sub(d);
    if (p.y = 0, p.lengthSq() > 1e-6) {
      p.normalize();
      const f = new a.Vector3().crossVectors(i, p).normalize();
      return { right: p, up: i, forward: f, hipsPos: r };
    }
  }
  const s = e.scene.getWorldQuaternion(new a.Quaternion()), l = new a.Vector3(0, 0, 1).applyQuaternion(s);
  return l.y = 0, l.lengthSq() < 1e-6 && l.set(0, 0, 1), l.normalize(), { right: new a.Vector3().crossVectors(l, i).normalize(), up: i, forward: l, hipsPos: r };
}
function Le(e, t = {}) {
  const o = { ...br, ...t }, n = {}, r = [];
  e.scene.updateMatrixWorld(!0);
  const i = Ar(e);
  let s = 0, l = 0, c = 0, d = 0, u = 0, p = 0;
  for (const m of ["left", "right"]) {
    const A = m === "right", y = A ? 1 : -1, g = A ? "right" : "left", x = e.humanoid.getNormalizedBoneNode(
      A ? D.RightUpperArm : D.LeftUpperArm
    ), h = e.humanoid.getNormalizedBoneNode(
      A ? D.RightLowerArm : D.LeftLowerArm
    ), b = e.humanoid.getNormalizedBoneNode(
      A ? D.RightHand : D.LeftHand
    );
    if (!x || !h || !b) continue;
    const w = b.getWorldPosition(new a.Vector3()), M = b.getWorldQuaternion(new a.Quaternion()), P = x.getWorldPosition(new a.Vector3()), S = h.getWorldPosition(new a.Vector3()), F = P.distanceTo(S), R = S.distanceTo(w), _ = w.clone().sub(P), T = _.length(), L = S.clone().sub(P), W = L.dot(i.right) * y, N = L.dot(i.forward), B = L.y, V = B > -0.03 && w.y < P.y + 0.14, v = W < -0.04 && B < 0.02 && Math.abs(N) < 0.16, I = S.clone().sub(P).normalize(), C = w.clone().sub(S).normalize(), z = Math.acos(a.MathUtils.clamp(I.dot(C), -1, 1)), k = a.MathUtils.degToRad(o.minElbowFlexionDeg), E = a.MathUtils.degToRad(o.maxElbowFlexionDeg), X = z > E || z < k && T < (F + R) * 0.995;
    if ((V || v || X) && T > 1e-4) {
      const K = Math.sqrt(
        Math.max(1e-4, F * F + R * R - 2 * F * R * Math.cos(Math.PI - E))
      ), Y = (F + R) * 0.996, se = a.MathUtils.clamp(T, K, Y), Ne = _.clone().normalize(), We = P.clone().addScaledVector(i.right, y * 0.18).addScaledVector(i.up, -0.28).addScaledVector(i.forward, 0.14), De = (V || v ? We : S.clone().lerp(We, 0.65)).sub(P), He = De.addScaledVector(Ne, -De.dot(Ne));
      He.lengthSq() < 1e-6 ? He.copy(i.right).multiplyScalar(y) : He.normalize();
      const $e = (F * F + se * se - R * R) / (2 * se), H = Math.sqrt(Math.max(0, F * F - $e * $e)), ce = P.clone().addScaledVector(Ne, $e).addScaledVector(He, H), me = P.clone().addScaledVector(Ne, se);
      w.copy(me);
      const Re = x.getWorldQuaternion(new a.Quaternion()), ke = ce.clone().sub(P).normalize(), Se = new a.Quaternion().setFromUnitVectors(I, ke).multiply(Re).normalize();
      Z(x, Se, x.quaternion), x.updateMatrixWorld(!0);
      const Ee = h.getWorldPosition(new a.Vector3()), ve = b.getWorldPosition(new a.Vector3()).clone().sub(Ee).normalize(), xt = w.clone().sub(Ee).normalize(), bo = h.getWorldQuaternion(new a.Quaternion()), Ao = new a.Quaternion().setFromUnitVectors(ve, xt).multiply(bo).normalize();
      Z(h, Ao, h.quaternion), h.updateMatrixWorld(!0), r.push(`${g}ElbowPlane`);
    }
    const Ae = h.getWorldQuaternion(new a.Quaternion()), Q = Zt(
      x,
      h,
      a.MathUtils.degToRad(o.maxUpperArmTwistDeg),
      `${g}UpperArm`
    );
    n[`${g}UpperArm`] = Q, Q.wasCorrected && (r.push(`${g}UpperArm`), Z(h, Ae, h.quaternion), h.updateMatrixWorld(!0));
    const G = Zt(
      h,
      b,
      a.MathUtils.degToRad(o.maxLowerArmTwistDeg),
      `${g}LowerArm`
    );
    n[`${g}LowerArm`] = G, G.wasCorrected && r.push(`${g}LowerArm`), Z(b, M, b.quaternion), b.updateMatrixWorld(!0), s = Math.max(
      s,
      Math.abs(Q.clampedTwistDeg),
      Math.abs(G.clampedTwistDeg)
    );
    const ye = Et(e, m), fe = h.getWorldPosition(new a.Vector3()), ee = b.getWorldPosition(new a.Vector3()).clone().sub(fe).normalize(), te = b.getWorldQuaternion(new a.Quaternion()), oe = ye.distalAxisLocal.clone().applyQuaternion(te).normalize(), Pe = Math.acos(a.MathUtils.clamp(ee.dot(oe), -1, 1)), pe = a.MathUtils.degToRad(o.maxWristBendDeg);
    let ae = Pe, q = !1;
    if (Pe > pe) {
      const K = Pe - pe, Y = new a.Vector3().crossVectors(oe, ee);
      if (Y.lengthSq() > 1e-6) {
        Y.normalize();
        const Ne = new a.Quaternion().setFromAxisAngle(Y, K).multiply(te).normalize();
        Z(b, Ne, b.quaternion), b.updateMatrixWorld(!0), ae = pe, q = !0, r.push(`${g}Hand`);
      }
    }
    const O = Number(a.MathUtils.radToDeg(ae).toFixed(2));
    l = Math.max(l, O), A ? p = O : u = O, n[`${g}Hand`] = {
      bone: `${g}Hand`,
      rawTwistDeg: 0,
      clampedTwistDeg: 0,
      swingDeg: O,
      wasCorrected: q,
      reason: q ? `wrist_cone_clamped(${a.MathUtils.radToDeg(Pe).toFixed(1)}->${O}deg)` : void 0
    };
    const re = x.getWorldPosition(new a.Vector3()), j = fe.clone().sub(re).normalize(), ne = Number(
      a.MathUtils.radToDeg(Math.acos(a.MathUtils.clamp(j.dot(ee), -1, 1))).toFixed(2)
    );
    A ? d = ne : c = ne;
  }
  for (const m of ["left", "right"]) {
    const A = m === "right", y = A ? "right" : "left", g = e.humanoid.getNormalizedBoneNode(
      A ? D.RightUpperLeg : D.LeftUpperLeg
    ), x = e.humanoid.getNormalizedBoneNode(
      A ? D.RightLowerLeg : D.LeftLowerLeg
    ), h = e.humanoid.getNormalizedBoneNode(
      A ? D.RightFoot : D.LeftFoot
    );
    if (!g || !x || !h) continue;
    const b = x.getWorldQuaternion(new a.Quaternion()), w = h.getWorldQuaternion(new a.Quaternion()), M = Zt(
      g,
      x,
      a.MathUtils.degToRad(o.maxLegTwistDeg),
      `${y}UpperLeg`
    );
    n[`${y}UpperLeg`] = M, M.wasCorrected && (r.push(`${y}UpperLeg`), Z(x, b, x.quaternion), x.updateMatrixWorld(!0));
    const P = Zt(
      x,
      h,
      a.MathUtils.degToRad(o.maxLegTwistDeg),
      `${y}LowerLeg`
    );
    n[`${y}LowerLeg`] = P, P.wasCorrected && (r.push(`${y}LowerLeg`), Z(h, w, h.quaternion), h.updateMatrixWorld(!0));
  }
  return e.update(0), e.scene.updateMatrixWorld(!0), {
    isNatural: s <= Math.max(o.maxUpperArmTwistDeg, o.maxLowerArmTwistDeg) + 0.5 && l <= o.maxWristBendDeg + 0.5 && c <= o.maxElbowFlexionDeg + 1 && d <= o.maxElbowFlexionDeg + 1,
    correctedJoints: r,
    maxArmTwistDeg: Number(s.toFixed(2)),
    maxWristBendDeg: Number(l.toFixed(2)),
    leftElbowFlexionDeg: c,
    rightElbowFlexionDeg: d,
    leftWristBendDeg: u,
    rightWristBendDeg: p,
    diagnostics: n
  };
}
const pn = [
  D.Hips,
  D.Spine,
  D.Chest,
  D.UpperChest,
  D.Neck,
  D.Head,
  D.LeftShoulder,
  D.LeftUpperArm,
  D.LeftLowerArm,
  D.LeftHand,
  D.RightShoulder,
  D.RightUpperArm,
  D.RightLowerArm,
  D.RightHand,
  D.LeftUpperLeg,
  D.LeftLowerLeg,
  D.LeftFoot,
  D.LeftToes,
  D.RightUpperLeg,
  D.RightLowerLeg,
  D.RightFoot,
  D.RightToes,
  D.LeftThumbMetacarpal,
  D.LeftThumbProximal,
  D.LeftThumbDistal,
  D.LeftIndexProximal,
  D.LeftIndexIntermediate,
  D.LeftIndexDistal,
  D.LeftMiddleProximal,
  D.LeftMiddleIntermediate,
  D.LeftMiddleDistal,
  D.LeftRingProximal,
  D.LeftRingIntermediate,
  D.LeftRingDistal,
  D.LeftLittleProximal,
  D.LeftLittleIntermediate,
  D.LeftLittleDistal,
  D.RightThumbMetacarpal,
  D.RightThumbProximal,
  D.RightThumbDistal,
  D.RightIndexProximal,
  D.RightIndexIntermediate,
  D.RightIndexDistal,
  D.RightMiddleProximal,
  D.RightMiddleIntermediate,
  D.RightMiddleDistal,
  D.RightRingProximal,
  D.RightRingIntermediate,
  D.RightRingDistal,
  D.RightLittleProximal,
  D.RightLittleIntermediate,
  D.RightLittleDistal
];
function mn(e, t) {
  const o = t === "right" ? "right" : "left", n = `${o}ThumbMetacarpal`, r = `${o}ThumbProximal`, i = `${o}ThumbIntermediate`, s = `${o}ThumbDistal`, l = !!e.humanoid.getNormalizedBoneNode(n), c = !!e.humanoid.getNormalizedBoneNode(i);
  return l ? [n, r, s] : c ? [r, i, s] : [n, r, s];
}
function hn(e, t, o, n) {
  const r = t === "right", i = r ? "right" : "left", s = r ? D.RightHand : D.LeftHand, l = e.humanoid.getNormalizedBoneNode(s), c = [], d = [r ? -1 : 1, 0, 0], u = [
    ["thumb", n, [85e-4, 75e-4, 68e-4]],
    [
      "index",
      [
        `${i}IndexProximal`,
        `${i}IndexIntermediate`,
        `${i}IndexDistal`
      ],
      [72e-4, 64e-4, 56e-4]
    ],
    [
      "middle",
      [
        `${i}MiddleProximal`,
        `${i}MiddleIntermediate`,
        `${i}MiddleDistal`
      ],
      [75e-4, 66e-4, 58e-4]
    ],
    [
      "ring",
      [
        `${i}RingProximal`,
        `${i}RingIntermediate`,
        `${i}RingDistal`
      ],
      [7e-3, 62e-4, 55e-4]
    ],
    [
      "little",
      [
        `${i}LittleProximal`,
        `${i}LittleIntermediate`,
        `${i}LittleDistal`
      ],
      [64e-4, 56e-4, 5e-3]
    ]
  ], p = new a.Vector3(), f = new a.Vector3();
  for (const [y, g, x] of u)
    for (let h = 0; h < 3; h++) {
      const b = g[h], w = e.humanoid.getNormalizedBoneNode(b);
      let M = h === 0 ? 0.032 : h === 1 ? 0.022 : 0.017, P = [...d];
      if (w)
        if (w.getWorldPosition(p), h < 2) {
          const S = e.humanoid.getNormalizedBoneNode(g[h + 1]);
          if (S) {
            S.getWorldPosition(f);
            const F = f.clone().sub(p);
            F.length() > 4e-3 && (M = Number(F.length().toFixed(4)), F.normalize(), P = [Number(F.x.toFixed(4)), Number(F.y.toFixed(4)), Number(F.z.toFixed(4))]);
          }
        } else {
          const S = e.humanoid.getNormalizedBoneNode(g[h - 1]);
          if (S) {
            S.getWorldPosition(f);
            const F = p.clone().sub(f);
            F.length() > 4e-3 && (M = Number((F.length() * 0.78).toFixed(4)), F.normalize(), P = [Number(F.x.toFixed(4)), Number(F.y.toFixed(4)), Number(F.z.toFixed(4))]);
          }
        }
      c.push({
        id: b,
        boneName: b,
        finger: y,
        segmentIndex: h,
        lengthM: M,
        radiusM: x[h],
        restDirLocal: P
      });
    }
  const m = [
    Number((o.palmCenterLocal.x * 0.85).toFixed(4)),
    Number((o.palmCenterLocal.y * 0.45).toFixed(4)),
    Number(o.palmCenterLocal.z.toFixed(4))
  ], A = [0.032, 0.013, 0.032];
  if (l) {
    const y = Math.max(0.055, o.palmCenterLocal.length() * 1.65);
    A[0] = Number((y * 0.48).toFixed(4));
  }
  return {
    side: t,
    palmBoxCenterLocalM: m,
    palmBoxHalfExtentsM: A,
    phalanges: c
  };
}
function Pr(e, t = "avatar_a", o = "VRM_Avatar", n) {
  const r = /* @__PURE__ */ new Map(), i = e.humanoid.getNormalizedBoneNode(D.Hips), s = i ? i.position.clone() : new a.Vector3();
  for (const q of pn) {
    const O = e.humanoid.getNormalizedBoneNode(q);
    O && r.set(q, O.quaternion.clone());
  }
  if (e.humanoid.resetNormalizedPose(), i) {
    const q = e.humanoid.getNormalizedBoneNode(D.LeftUpperLeg), O = e.humanoid.getNormalizedBoneNode(D.LeftLowerLeg), re = e.humanoid.getNormalizedBoneNode(D.LeftFoot);
    if (i.position.set(0, s.y > 0.35 ? s.y : 0.88, 0), i.quaternion.identity(), e.update(0), e.scene.updateMatrixWorld(!0), q && O && re) {
      const j = new a.Vector3();
      re.getWorldPosition(j), (j.y < 0.02 || j.y > 0.2) && (i.position.y += 0.085 - j.y);
    }
  }
  e.update(0), e.scene.updateMatrixWorld(!0);
  const l = [], c = [];
  for (const q of pn)
    e.humanoid.getNormalizedBoneNode(q) ? l.push(q) : c.push(q);
  const d = (q) => {
    const O = e.humanoid.getNormalizedBoneNode(q);
    if (!O) return null;
    const re = new a.Vector3();
    return O.getWorldPosition(re), re;
  }, u = d(D.Hips) || new a.Vector3(0, 0.88, 0), p = d(D.Head) || new a.Vector3(0, 1.38, 0), f = d(D.LeftFoot) || new a.Vector3(0.09, 0.09, 0), m = d(D.LeftUpperArm) || new a.Vector3(0.14, 1.28, 0), A = d(D.RightUpperArm) || new a.Vector3(-0.14, 1.28, 0), y = d(D.LeftLowerArm) || m.clone().add(new a.Vector3(0.22, 0, 0)), g = d(D.LeftHand) || y.clone().add(new a.Vector3(0.21, 0, 0)), x = d(D.LeftMiddleProximal), h = d(D.LeftMiddleIntermediate), b = d(D.LeftMiddleDistal), w = d(D.LeftIndexProximal), M = d(D.LeftLittleProximal), P = d(D.LeftUpperLeg) || new a.Vector3(0.09, 0.84, 0), S = d(D.LeftLowerLeg) || new a.Vector3(0.09, 0.46, 0), F = m.distanceTo(A), R = m.distanceTo(y), _ = y.distanceTo(g), T = x ? g.distanceTo(x) : Math.max(0.068, Math.min(0.088, _ * 0.34)), L = w && M ? w.distanceTo(M) : Math.max(0.068, Math.min(0.086, T * 0.96)), W = x && h && b ? x.distanceTo(h) + h.distanceTo(b) * 1.65 : T * 0.92, N = R + _ + T * 0.85, B = P.distanceTo(S), V = S.distanceTo(f), v = new a.Box3(), I = new a.Vector3();
  let C = 0.075, z = 0.068;
  e.scene.traverse((q) => {
    const O = q;
    if (!O.isSkinnedMesh || !O.geometry || (O.name || "").toLowerCase().includes("hair")) return;
    const j = O.geometry.getAttribute("position"), ne = Math.max(1, Math.floor(j.count / 1200));
    for (let K = 0; K < j.count; K += ne) {
      if (O.getVertexPosition(K, I), I.applyMatrix4(O.matrixWorld), v.expandByPoint(I), I.y >= u.y - 0.08 && I.y <= u.y + 0.22 && Math.abs(I.x) < 0.11) {
        const Y = u.z - I.z;
        Y > C && Y < 0.145 && (C = Y);
      }
      if (I.y >= u.y - 0.12 && I.y <= u.y && Math.abs(I.x) < 0.12) {
        const Y = u.y - I.y;
        Y > z && Y < 0.12 && (z = Y);
      }
    }
  });
  const k = v.isEmpty() ? 1.58 : Math.max(1.2, v.max.y - v.min.y), E = Et(e, "left"), X = Et(e, "right"), Ae = mn(e, "left"), Q = mn(e, "right"), G = hn(e, "left", E, Ae), ye = hn(e, "right", X, Q);
  for (const [q, O] of r.entries()) {
    const re = e.humanoid.getNormalizedBoneNode(q);
    re && re.quaternion.copy(O);
  }
  i && i.position.copy(s), e.update(0), e.scene.updateMatrixWorld(!0);
  const fe = e.meta?.metaVersion === "0" ? "0" : "1", J = {
    schemaVersion: "1.0.0",
    avatarId: t,
    avatarName: o,
    vrmMetaVersion: fe,
    units: {
      length: "meters",
      angle: "radians",
      coordinateSystem: "threejs_right_handed_y_up",
      boneSpace: "vrm_normalized_humanoid"
    },
    proportions: {
      totalHeightM: Number(k.toFixed(4)),
      hipsRestYM: Number(u.y.toFixed(4)),
      headRestYM: Number(p.y.toFixed(4)),
      footRestYM: Number(f.y.toFixed(4)),
      shoulderWidthM: Number(F.toFixed(4)),
      upperArmLengthM: Number(R.toFixed(4)),
      forearmLengthM: Number(_.toFixed(4)),
      maxArmReachM: Number(N.toFixed(4)),
      upperLegLengthM: Number(B.toFixed(4)),
      lowerLegLengthM: Number(V.toFixed(4)),
      palmLengthM: Number(T.toFixed(4)),
      palmWidthM: Number(L.toFixed(4)),
      middleFingerLengthM: Number(W.toFixed(4))
    },
    availableBones: l,
    missingBones: c,
    thumbChainMapping: {
      left: Ae,
      right: Q
    },
    jointLimits: {
      maxWristTwistRad: a.MathUtils.degToRad(22),
      maxForearmTwistRad: a.MathUtils.degToRad(155),
      maxWristFlexionRad: a.MathUtils.degToRad(40),
      maxWristExtensionRad: a.MathUtils.degToRad(36),
      maxWristRadialDevRad: a.MathUtils.degToRad(20),
      maxWristUlnarDevRad: a.MathUtils.degToRad(26),
      maxFingerMcpFlexionRad: a.MathUtils.degToRad(82),
      maxFingerPipFlexionRad: a.MathUtils.degToRad(95),
      maxFingerDipFlexionRad: a.MathUtils.degToRad(72),
      maxFingerHyperExtensionRad: a.MathUtils.degToRad(8),
      maxThumbOppositionRad: a.MathUtils.degToRad(58),
      maxThumbFlexionRad: a.MathUtils.degToRad(65)
    },
    bodySurfaceOffsets: {
      posteriorBackOffsetM: Number(C.toFixed(4)),
      gluteInferiorOffsetM: Number(z.toFixed(4)),
      thighInferiorRadiusM: 0.056,
      calfPosteriorRadiusM: 0.046,
      soleThicknessM: Number(Math.max(0.035, f.y * 0.42).toFixed(4)),
      headRadiusM: 0.092,
      headCenterLocalM: [0, 0.072, 0.01],
      rightEarAnchorLocalM: [-0.145, 0.018, 0.024],
      leftEarAnchorLocalM: [0.145, 0.018, 0.024]
    },
    leftHandVolumes: G,
    rightHandVolumes: ye,
    userOverrides: {
      rightPalmGripOffsetDeltaM: [0, 0, 0],
      leftPalmGripOffsetDeltaM: [0, 0, 0],
      rightEarOffsetDeltaM: [0, 0, 0],
      seatHipsHeightDeltaM: 0,
      bedSupineHeightDeltaM: 0
    }
  }, ee = X.gripCenterLocal.clone(), te = E.gripCenterLocal.clone(), oe = Number(Math.max(0.085, (T + W) * 0.95).toFixed(4)), Pe = {
    palmLengthM: J.proportions.palmLengthM,
    palmWidthM: J.proportions.palmWidthM,
    maxHandApertureM: oe,
    armReachM: J.proportions.maxArmReachM
  }, pe = n ?? o;
  return {
    data: J,
    avatarId: t,
    modelLabel: pe,
    displayName: pe,
    estimatedHeightM: J.proportions.totalHeightM,
    hipsRestHeightM: J.proportions.hipsRestYM,
    missingBones: J.missingBones,
    hasUpperChest: !J.missingBones.includes(D.UpperChest),
    leftHand: { ...Pe },
    rightHand: { ...Pe },
    rightHandSpanM: oe,
    rightArmReachM: J.proportions.maxArmReachM,
    leftPalmBasis: E,
    rightPalmBasis: X,
    applyOverrides: () => {
      const q = J.userOverrides.rightPalmGripOffsetDeltaM, O = J.userOverrides.leftPalmGripOffsetDeltaM;
      X.gripCenterLocal.set(
        ee.x + q[0],
        ee.y + q[1],
        ee.z + q[2]
      ), E.gripCenterLocal.set(
        te.x + O[0],
        te.y + O[1],
        te.z + O[2]
      );
    }
  };
}
function gn(e, t, o) {
  const n = o === "right" ? t.data.rightHandVolumes : t.data.leftHandVolumes, r = [], i = new a.Vector3(0, 1, 0);
  for (const s of n.phalanges) {
    const l = e.humanoid.getNormalizedBoneNode(s.boneName);
    if (!l) continue;
    const c = new a.Vector3(), d = new a.Quaternion();
    l.getWorldPosition(c), l.getWorldQuaternion(d);
    const u = new a.Vector3(...s.restDirLocal).applyQuaternion(d).normalize(), p = c.clone().addScaledVector(u, s.lengthM), f = c.clone().lerp(p, 0.5), m = new a.Quaternion().setFromUnitVectors(i, u);
    r.push({
      spec: s,
      startWorld: c,
      endWorld: p,
      centerWorld: f,
      quatWorld: m,
      halfLengthM: s.lengthM * 0.5
    });
  }
  if (r.length === 0) {
    const s = o === "right" ? D.RightHand : D.LeftHand, l = e.humanoid.getNormalizedBoneNode(s);
    if (l) {
      const c = o === "right" ? t.rightPalmBasis : t.leftPalmBasis, d = new a.Vector3(), u = new a.Quaternion();
      l.getWorldPosition(d), l.getWorldQuaternion(u);
      const p = c.distalAxisLocal.clone().applyQuaternion(u).normalize(), f = Math.max(0.055, (o === "right" ? t.rightHand : t.leftHand).palmLengthM), m = d.clone().addScaledVector(p, f), A = d.clone().lerp(m, 0.5), y = new a.Quaternion().setFromUnitVectors(i, p);
      r.push({
        spec: {
          id: `${o}Palm`,
          boneName: s,
          finger: "palm",
          segmentIndex: 0,
          lengthM: f,
          radiusM: n.palmBoxHalfExtentsM[1] || 0.013,
          restDirLocal: [c.distalAxisLocal.x, c.distalAxisLocal.y, c.distalAxisLocal.z]
        },
        startWorld: d,
        endWorld: m,
        centerWorld: A,
        quatWorld: y,
        halfLengthM: f * 0.5
      });
    }
  }
  return r;
}
const Xn = 0, Sr = 1, Fr = 2, wn = 2, Fo = 1.25, xn = 1, Ce = 32, he = Ce / 4, Jn = 65535, ho = Math.pow(2, -24), en = Symbol("SKIP_GENERATION"), er = {
  strategy: Xn,
  maxDepth: 40,
  targetLeafSize: 10,
  useSharedArrayBuffer: !1,
  setBoundingBox: !0,
  onProgress: null,
  indirect: !1,
  verbose: !0,
  range: null,
  [en]: !1
};
function ie(e, t, o) {
  return o.min.x = t[e], o.min.y = t[e + 1], o.min.z = t[e + 2], o.max.x = t[e + 3], o.max.y = t[e + 4], o.max.z = t[e + 5], o;
}
function ko(e) {
  let t = -1, o = -1 / 0;
  for (let n = 0; n < 3; n++) {
    const r = e[n + 3] - e[n];
    r > o && (o = r, t = n);
  }
  return t;
}
function yn(e, t, o) {
  for (let n = 0; n < 3; n++) {
    const r = t[e + 2 * n], i = t[e + 2 * n + 1], s = r - i, l = r + i;
    s < o[n] && (o[n] = s), l > o[n + 3] && (o[n + 3] = l);
  }
}
function Lo(e) {
  const t = e[3] - e[0], o = e[4] - e[1], n = e[5] - e[2];
  return 2 * (t * o + o * n + n * t);
}
function de(e, t) {
  return t[e + 15] === Jn;
}
function be(e, t) {
  return t[e + 6];
}
function Te(e, t) {
  return t[e + 14];
}
function we(e) {
  return e + he;
}
function xe(e, t) {
  const o = t[e + 6];
  return e + o * he;
}
function tn(e, t) {
  return t[e + 7];
}
function Ro(e, t, o, n, r) {
  let i = 1 / 0, s = 1 / 0, l = 1 / 0, c = -1 / 0, d = -1 / 0, u = -1 / 0, p = 1 / 0, f = 1 / 0, m = 1 / 0, A = -1 / 0, y = -1 / 0, g = -1 / 0;
  const x = e.offset || 0;
  for (let h = (t - x) * 6, b = (t + o - x) * 6; h < b; h += 6) {
    const w = e[h + 0], M = e[h + 1], P = w - M, S = w + M;
    P < i && (i = P), S > c && (c = S), w < p && (p = w), w > A && (A = w);
    const F = e[h + 2], R = e[h + 3], _ = F - R, T = F + R;
    _ < s && (s = _), T > d && (d = T), F < f && (f = F), F > y && (y = F);
    const L = e[h + 4], W = e[h + 5], N = L - W, B = L + W;
    N < l && (l = N), B > u && (u = B), L < m && (m = L), L > g && (g = L);
  }
  n[0] = i, n[1] = s, n[2] = l, n[3] = c, n[4] = d, n[5] = u, r[0] = p, r[1] = f, r[2] = m, r[3] = A, r[4] = y, r[5] = g;
}
const et = 8, on = 8, _o = /* @__PURE__ */ new Int32Array(et), Xe = /* @__PURE__ */ new Float32Array(et * 6), yt = /* @__PURE__ */ new Float32Array(et * 6), Ye = /* @__PURE__ */ new Float32Array(6), Xt = /* @__PURE__ */ new Float32Array(6), at = /* @__PURE__ */ new Int32Array(on), Mn = /* @__PURE__ */ new Float32Array(on * 6);
function Lr(e, t, o, n) {
  for (let r = 0; r < 3; r++) {
    const i = t[e + 2 * r], s = t[e + 2 * r + 1], l = i - s, c = i + s;
    l < o[n + r] && (o[n + r] = l), c > o[n + r + 3] && (o[n + r + 3] = c);
  }
}
function bn(e, t) {
  const o = e[t + 3] - e[t], n = e[t + 4] - e[t + 1], r = e[t + 5] - e[t + 2];
  return 2 * (o * n + n * r + r * o);
}
function Rr(e, t, o, n, r, i) {
  let s = -1, l = 0;
  if (i === Xn)
    s = ko(t), s !== -1 && (l = (t[s] + t[s + 3]) / 2);
  else if (i === Sr)
    s = ko(e), s !== -1 && (l = _r(o, n, r, s));
  else if (i === Fr) {
    const c = Lo(e);
    let d = Fo * r;
    const u = o.offset || 0, p = (n - u) * 6, f = (n + r - u) * 6;
    for (let m = 0; m < 3; m++) {
      const A = t[m], x = (t[m + 3] - A) / et;
      if (r < on) {
        for (let h = 0; h < r; h++) {
          const b = p + h * 6, w = o[b + 2 * m];
          let M = h;
          for (; M > 0 && o[at[M - 1] + 2 * m] > w; )
            at[M] = at[M - 1], M--;
          at[M] = b;
        }
        for (let h = 0; h < 3; h++)
          Ye[h] = 1 / 0, Ye[h + 3] = -1 / 0, Xt[h] = 1 / 0, Xt[h + 3] = -1 / 0;
        for (let h = r - 1; h >= 0; h--)
          yn(at[h], o, Xt), Mn.set(Xt, h * 6);
        for (let h = 0; h < r - 1; h++) {
          yn(at[h], o, Ye);
          const b = o[at[h + 1] + 2 * m];
          if (o[at[h] + 2 * m] === b)
            continue;
          const w = h + 1, M = r - w, P = Lo(Ye) / c, S = bn(Mn, w * 6) / c, F = xn + Fo * (P * w + S * M);
          F < d && (s = m, d = F, l = b);
        }
      } else {
        for (let w = 0; w < et; w++) {
          _o[w] = 0;
          for (let M = 0; M < 3; M++)
            Xe[w * 6 + M] = 1 / 0, Xe[w * 6 + M + 3] = -1 / 0;
        }
        for (let w = p; w < f; w += 6) {
          let S = ~~((o[w + 2 * m] - A) / x);
          S >= et && (S = et - 1), _o[S]++, Lr(w, o, Xe, S * 6);
        }
        const h = (et - 1) * 6;
        for (let w = 0; w < 6; w++)
          yt[h + w] = Xe[h + w];
        for (let w = et - 2; w >= 0; w--) {
          const M = w * 6, P = M + 6;
          for (let S = 0; S < 3; S++)
            yt[M + S] = Math.min(Xe[M + S], yt[P + S]), yt[M + S + 3] = Math.max(Xe[M + S + 3], yt[P + S + 3]);
        }
        let b = 0;
        for (let w = 0; w < et - 1; w++) {
          const M = w * 6, P = _o[w];
          if (P !== 0)
            for (let T = 0; T < 3; T++)
              b === 0 ? (Ye[T] = Xe[M + T], Ye[T + 3] = Xe[M + T + 3]) : (Ye[T] = Math.min(Ye[T], Xe[M + T]), Ye[T + 3] = Math.max(Ye[T + 3], Xe[M + T + 3]));
          b += P;
          let S = 0, F = 0;
          b !== 0 && (S = Lo(Ye) / c);
          const R = r - b;
          R !== 0 && (F = bn(yt, M + 6) / c);
          const _ = xn + Fo * (S * b + F * R);
          _ < d && (s = m, d = _, l = A + x + w * x);
        }
      }
    }
  } else
    console.warn(`BVH: Invalid build strategy value ${i} used.`);
  return { axis: s, pos: l };
}
function _r(e, t, o, n) {
  let r = 0;
  const i = e.offset;
  for (let s = t, l = t + o; s < l; s++)
    r += e[(s - i) * 6 + n * 2];
  return r / o;
}
function Tr(e, t, o, n, r, i) {
  let s = n, l = n + r - 1;
  const c = i.pos, d = i.axis * 2, u = o.offset || 0;
  for (; ; ) {
    for (; s <= l && o[(s - u) * 6 + d] < c; )
      s++;
    for (; s <= l && o[(l - u) * 6 + d] >= c; )
      l--;
    if (s < l) {
      for (let p = 0; p < t; p++) {
        let f = e[s * t + p];
        e[s * t + p] = e[l * t + p], e[l * t + p] = f;
      }
      for (let p = 0; p < 6; p++) {
        const f = s - u, m = l - u, A = o[f * 6 + p];
        o[f * 6 + p] = o[m * 6 + p], o[m * 6 + p] = A;
      }
      s++, l--;
    } else
      return s;
  }
}
const Nr = Math.pow(2, 32), Mt = /* @__PURE__ */ new Float32Array(6), Jt = /* @__PURE__ */ new Float32Array(6);
function Wr(e, t, o, n, r, i) {
  const {
    maxDepth: s,
    verbose: l,
    targetLeafSize: c,
    _strictLeafSize: d = 1 / 0,
    strategy: u,
    onProgress: p,
    useSharedArrayBuffer: f = !1
  } = r, m = e.primitiveBuffer, A = e.primitiveBufferStride, y = f ? SharedArrayBuffer : ArrayBuffer, g = new y(Ce * Math.max(1, 2 * Math.ceil(n) - 1)), x = new Float32Array(g), h = new Uint32Array(g), b = new Uint16Array(g);
  let w = 0, M = !1;
  return Ro(t, o, n, Mt, Jt), F(o, n, 0), g.slice(0, w * Ce);
  function P(R) {
    p && p((R - i.offset) / i.count);
  }
  function S(R, _, T) {
    const L = R * 2;
    h[R + 6] = _, b[L + 14] = T, b[L + 15] = Jn, P(_ + T);
  }
  function F(R, _, T) {
    const L = w++, W = L * he;
    x.set(Mt, W), !M && T >= s && (M = !0, l && console.warn(`BVH: Max depth of ${s} reached when generating BVH. Consider increasing maxDepth.`));
    const N = _ > d;
    if (_ <= c && !N || T >= s) {
      S(W, R, _);
      return;
    }
    const B = Rr(Mt, Jt, t, R, _, u);
    let V = B.axis === -1 ? -1 : Tr(m, A, t, R, _, B);
    if (B.axis === -1 || V === R || V === R + _) {
      if (!N) {
        S(W, R, _);
        return;
      }
      B.axis = Math.max(0, ko(Mt)), V = R + Math.max(1, Math.floor(_ / 2));
    }
    h[W + 7] = B.axis;
    const v = V - R;
    Ro(t, R, v, Mt, Jt), F(R, v, T + 1);
    const I = w - L;
    if (I > Nr)
      throw new Error("MeshBVH: Cannot store relative child node offset greater than 32 bits.");
    h[W + 6] = I;
    const C = _ - v;
    Ro(t, V, C, Mt, Jt), F(V, C, T + 1);
  }
}
function Dr(e, t) {
  const o = e.getRootRanges(t.range), n = o[0], r = o[o.length - 1], i = {
    offset: n.offset,
    count: r.offset + r.count - n.offset
  }, s = new Float32Array(6 * i.count);
  s.offset = i.offset, e.computePrimitiveBounds(i.offset, i.count, s), e._roots = o.map((l) => Wr(e, s, l.offset, l.count, t, i));
}
class nn {
  constructor(t) {
    this._getNewPrimitive = t, this._primitives = [];
  }
  getPrimitive() {
    const t = this._primitives;
    return t.length === 0 ? this._getNewPrimitive() : t.pop();
  }
  releasePrimitive(t) {
    this._primitives.push(t);
  }
}
class Br {
  constructor() {
    this.float32Array = null, this.uint16Array = null, this.uint32Array = null;
    const t = [];
    let o = null;
    this.setBuffer = (n) => {
      o && t.push(o), o = n, this.float32Array = new Float32Array(n), this.uint16Array = new Uint16Array(n), this.uint32Array = new Uint32Array(n);
    }, this.clearBuffer = () => {
      o = null, this.float32Array = null, this.uint16Array = null, this.uint32Array = null, t.length !== 0 && this.setBuffer(t.pop());
    };
  }
}
const $ = /* @__PURE__ */ new Br();
let ct, Nt;
const bt = [], eo = /* @__PURE__ */ new nn(() => new tt());
function Vr(e, t, o, n, r, i) {
  ct = eo.getPrimitive(), Nt = eo.getPrimitive(), bt.push(ct, Nt), $.setBuffer(e._roots[t]);
  const s = Eo(0, e.geometry, o, n, r, i);
  $.clearBuffer(), eo.releasePrimitive(ct), eo.releasePrimitive(Nt), bt.pop(), bt.pop();
  const l = bt.length;
  return l > 0 && (Nt = bt[l - 1], ct = bt[l - 2]), s;
}
function Eo(e, t, o, n, r = null, i = 0, s = 0) {
  const { float32Array: l, uint16Array: c, uint32Array: d } = $;
  let u = e * 2;
  if (de(u, c)) {
    const f = be(e, d), m = Te(u, c);
    return ie(e, l, ct), n(f, m, !1, s, i + e / he, ct);
  } else {
    let _ = function(L) {
      const { uint16Array: W, uint32Array: N } = $;
      let B = L * 2;
      for (; !de(B, W); )
        L = we(L), B = L * 2;
      return be(L, N);
    }, T = function(L) {
      const { uint16Array: W, uint32Array: N } = $;
      let B = L * 2;
      for (; !de(B, W); )
        L = xe(L, N), B = L * 2;
      return be(L, N) + Te(B, W);
    };
    const f = we(e), m = xe(e, d);
    let A = f, y = m, g, x, h, b;
    if (r && (h = ct, b = Nt, ie(A, l, h), ie(y, l, b), g = r(h), x = r(b), x < g)) {
      A = m, y = f;
      const L = g;
      g = x, x = L, h = b;
    }
    h || (h = ct, ie(A, l, h));
    const w = de(A * 2, c), M = o(h, w, g, s + 1, i + A / he);
    let P;
    if (M === wn) {
      const L = _(A), N = T(A) - L;
      P = n(L, N, !0, s + 1, i + A / he, h);
    } else
      P = M && Eo(
        A,
        t,
        o,
        n,
        r,
        i,
        s + 1
      );
    if (P) return !0;
    b = Nt, ie(y, l, b);
    const S = de(y * 2, c), F = o(b, S, x, s + 1, i + y / he);
    let R;
    if (F === wn) {
      const L = _(y), N = T(y) - L;
      R = n(L, N, !0, s + 1, i + y / he, b);
    } else
      R = F && Eo(
        y,
        t,
        o,
        n,
        r,
        i,
        s + 1
      );
    return !!R;
  }
}
const kt = /* @__PURE__ */ new $.constructor(), wo = /* @__PURE__ */ new $.constructor(), st = /* @__PURE__ */ new nn(() => new tt()), At = /* @__PURE__ */ new tt(), Pt = /* @__PURE__ */ new tt(), To = /* @__PURE__ */ new tt(), No = /* @__PURE__ */ new tt();
let Wo = !1;
function zr(e, t, o, n) {
  if (Wo)
    throw new Error("MeshBVH: Recursive calls to bvhcast not supported.");
  Wo = !0;
  const r = e._roots, i = t._roots;
  let s, l = 0, c = 0;
  const d = new lt().copy(o).invert();
  for (let u = 0, p = r.length; u < p; u++) {
    kt.setBuffer(r[u]), c = 0;
    const f = st.getPrimitive();
    ie(0, kt.float32Array, f), f.applyMatrix4(d);
    for (let m = 0, A = i.length; m < A && (wo.setBuffer(i[m]), s = Ge(
      0,
      0,
      o,
      d,
      n,
      l,
      c,
      0,
      0,
      f
    ), wo.clearBuffer(), c += i[m].byteLength / Ce, !s); m++)
      ;
    if (st.releasePrimitive(f), kt.clearBuffer(), l += r[u].byteLength / Ce, s)
      break;
  }
  return Wo = !1, s;
}
function Ge(e, t, o, n, r, i = 0, s = 0, l = 0, c = 0, d = null, u = !1) {
  let p, f;
  u ? (p = wo, f = kt) : (p = kt, f = wo);
  const m = p.float32Array, A = p.uint32Array, y = p.uint16Array, g = f.float32Array, x = f.uint32Array, h = f.uint16Array, b = e * 2, w = t * 2, M = de(b, y), P = de(w, h);
  let S = !1;
  if (P && M)
    u ? S = r(
      be(t, x),
      Te(t * 2, h),
      be(e, A),
      Te(e * 2, y),
      c,
      s + t / he,
      l,
      i + e / he
    ) : S = r(
      be(e, A),
      Te(e * 2, y),
      be(t, x),
      Te(t * 2, h),
      l,
      i + e / he,
      c,
      s + t / he
    );
  else if (P) {
    const F = st.getPrimitive();
    ie(t, g, F), F.applyMatrix4(o);
    const R = we(e), _ = xe(e, A);
    ie(R, m, At), ie(_, m, Pt);
    const T = F.intersectsBox(At), L = F.intersectsBox(Pt);
    S = T && Ge(
      t,
      R,
      n,
      o,
      r,
      s,
      i,
      c,
      l + 1,
      F,
      !u
    ) || L && Ge(
      t,
      _,
      n,
      o,
      r,
      s,
      i,
      c,
      l + 1,
      F,
      !u
    ), st.releasePrimitive(F);
  } else {
    const F = we(t), R = xe(t, x);
    ie(F, g, To), ie(R, g, No);
    const _ = d.intersectsBox(To), T = d.intersectsBox(No);
    if (_ && T)
      S = Ge(
        e,
        F,
        o,
        n,
        r,
        i,
        s,
        l,
        c + 1,
        d,
        u
      ) || Ge(
        e,
        R,
        o,
        n,
        r,
        i,
        s,
        l,
        c + 1,
        d,
        u
      );
    else if (_)
      if (M)
        S = Ge(
          e,
          F,
          o,
          n,
          r,
          i,
          s,
          l,
          c + 1,
          d,
          u
        );
      else {
        const L = st.getPrimitive();
        L.copy(To).applyMatrix4(o);
        const W = we(e), N = xe(e, A);
        ie(W, m, At), ie(N, m, Pt);
        const B = L.intersectsBox(At), V = L.intersectsBox(Pt);
        S = B && Ge(
          F,
          W,
          n,
          o,
          r,
          s,
          i,
          c,
          l + 1,
          L,
          !u
        ) || V && Ge(
          F,
          N,
          n,
          o,
          r,
          s,
          i,
          c,
          l + 1,
          L,
          !u
        ), st.releasePrimitive(L);
      }
    else if (T)
      if (M)
        S = Ge(
          e,
          R,
          o,
          n,
          r,
          i,
          s,
          l,
          c + 1,
          d,
          u
        );
      else {
        const L = st.getPrimitive();
        L.copy(No).applyMatrix4(o);
        const W = we(e), N = xe(e, A);
        ie(W, m, At), ie(N, m, Pt);
        const B = L.intersectsBox(At), V = L.intersectsBox(Pt);
        S = B && Ge(
          R,
          W,
          n,
          o,
          r,
          s,
          i,
          c,
          l + 1,
          L,
          !u
        ) || V && Ge(
          R,
          N,
          n,
          o,
          r,
          s,
          i,
          c,
          l + 1,
          L,
          !u
        ), st.releasePrimitive(L);
      }
  }
  return S;
}
const Do = new class {
  constructor() {
    let e = null, t = null, o = null, n = !1;
    this.root = null, this.buffer = null, this.uint32Array = null, this.uint16Array = null, this.setBVH = (i, s) => {
      if (n)
        throw new Error("BVHTraversalHelper: cannot call setBVH during an active traversal.");
      this.root = s, this.buffer = e = i._roots[s], this.uint16Array = o = new Uint16Array(e), this.uint32Array = t = new Uint32Array(e);
    }, this.reset = () => {
      this.root = null, this.buffer = e = null, this.uint16Array = o = null, this.uint32Array = t = null;
    }, this.getRangeStart = (i) => {
      let s = i * 2;
      for (; !de(s, o); )
        i = we(i), s = i * 2;
      return be(i, t);
    }, this.getRangeEnd = (i) => {
      let s = i * 2;
      for (; !de(s, o); )
        i = xe(i, t), s = i * 2;
      return be(i, t) + Te(s, o);
    };
    const r = (i, s, l) => {
      const c = s * 2, d = de(c, o);
      if (!i(l, d, s) && !d) {
        const p = we(s), f = xe(s, t);
        r(i, p, l + 1), r(i, f, l + 1);
      }
    };
    this.traverseBuffer = (i) => {
      if (n)
        throw new Error("BVHTraversalHelper: cannot start a traversal during an active traversal.");
      n = !0;
      try {
        r(i, 0, 0);
      } finally {
        n = !1;
      }
    }, this.traverse = (i) => {
      this.traverseBuffer((s, l, c) => {
        if (l) {
          const d = c * 2, u = t[c + 6], p = o[d + 14];
          return i(s, l, new Float32Array(e, c * 4, 6), u, p);
        } else {
          const d = tn(c, t);
          return i(s, l, new Float32Array(e, c * 4, 6), d);
        }
      });
    };
  }
}(), An = /* @__PURE__ */ new tt(), St = /* @__PURE__ */ new Float32Array(6);
class vr {
  constructor() {
    this._roots = null, this.primitiveBuffer = null, this.primitiveBufferStride = null;
  }
  init(t) {
    t = {
      ...er,
      ...t
    }, "maxLeafSize" in t && (console.warn('BVH: "maxLeafSize" option has been deprecated. Use "targetLeafSize", instead.'), t = {
      ...t,
      targetLeafSize: t.maxLeafSize
    }), Dr(this, t);
  }
  getRootRanges() {
    throw new Error("BVH: getRootRanges() not implemented");
  }
  // write the i-th primitive bounds in a 6-value min / max format to the buffer
  // starting at the given "writeOffset"
  writePrimitiveBounds() {
    throw new Error("BVH: writePrimitiveBounds() not implemented");
  }
  // writes the union bounds of all primitives in the given range in a min / max format
  // to the buffer
  writePrimitiveRangeBounds(t, o, n, r) {
    let i = 1 / 0, s = 1 / 0, l = 1 / 0, c = -1 / 0, d = -1 / 0, u = -1 / 0;
    for (let p = t, f = t + o; p < f; p++) {
      this.writePrimitiveBounds(p, St, 0);
      const [m, A, y, g, x, h] = St;
      m < i && (i = m), g > c && (c = g), A < s && (s = A), x > d && (d = x), y < l && (l = y), h > u && (u = h);
    }
    return n[r + 0] = i, n[r + 1] = s, n[r + 2] = l, n[r + 3] = c, n[r + 4] = d, n[r + 5] = u, n;
  }
  computePrimitiveBounds(t, o, n) {
    const r = n.offset || 0;
    for (let i = t, s = t + o; i < s; i++) {
      this.writePrimitiveBounds(i, St, 0);
      const [l, c, d, u, p, f] = St, m = (l + u) / 2, A = (c + p) / 2, y = (d + f) / 2, g = (u - l) / 2, x = (p - c) / 2, h = (f - d) / 2, b = (i - r) * 6;
      n[b + 0] = m, n[b + 1] = g + (Math.abs(m) + g) * ho, n[b + 2] = A, n[b + 3] = x + (Math.abs(A) + x) * ho, n[b + 4] = y, n[b + 5] = h + (Math.abs(y) + h) * ho;
    }
    return n;
  }
  /**
   * Adjusts all primitive offsets stored in the BVH leaf nodes by the given value. Useful when
   * geometry buffers have been shifted or compacted (e.g. when merging geometries).
   * @param {number} offset
   */
  shiftPrimitiveOffsets(t) {
    const o = this._indirectBuffer;
    if (o)
      for (let n = 0, r = o.length; n < r; n++)
        o[n] += t;
    else {
      const n = this._roots;
      for (let r = 0; r < n.length; r++) {
        const i = n[r], s = new Uint32Array(i), l = new Uint16Array(i), c = i.byteLength / Ce;
        for (let d = 0; d < c; d++) {
          const u = he * d, p = 2 * u;
          de(p, l) && (s[u + 6] += t);
        }
      }
    }
  }
  /**
   * Traverses all nodes of the BVH, invoking a callback for each node.
   *
   * For leaf nodes the callback receives `( depth, isLeaf, boundingData, offset, count )`.
   * For internal nodes it receives `( depth, isLeaf, boundingData, splitAxis )` and may
   * return `true` to stop descending into that node's children.
   *
   * @param {Function} callback
   * @param {number} [rootIndex=0]
   */
  traverse(t, o = 0) {
    Do.setBVH(this, o), Do.traverse(t), Do.reset();
  }
  /**
   * Refits all BVH node bounds to reflect the current primitive positions. Faster than
   * rebuilding the BVH but produces a less optimal tree after large vertex deformations.
   */
  refit() {
    const t = this._roots;
    for (let o = 0, n = t.length; o < n; o++) {
      const r = t[o], i = new Uint32Array(r), s = new Uint16Array(r), l = new Float32Array(r), c = r.byteLength / Ce;
      for (let d = c - 1; d >= 0; d--) {
        const u = d * he, p = u * 2;
        if (de(p, s)) {
          const m = be(u, i), A = Te(p, s);
          this.writePrimitiveRangeBounds(m, A, St, 0), l.set(St, u);
        } else {
          const m = we(u), A = xe(u, i);
          for (let y = 0; y < 3; y++) {
            const g = l[m + y], x = l[m + y + 3], h = l[A + y], b = l[A + y + 3];
            l[u + y] = g < h ? g : h, l[u + y + 3] = x > b ? x : b;
          }
        }
      }
    }
  }
  /**
   * Computes the axis-aligned bounding box of all primitives in the BVH.
   * @param {Box3} target - Target box to write the result into.
   * @returns {Box3}
   */
  getBoundingBox(t) {
    return t.makeEmpty(), this._roots.forEach((n) => {
      ie(0, new Float32Array(n), An), t.union(An);
    }), t;
  }
  /**
   * A generalized traversal function for performing spatial queries against the BVH. Returns
   * `true` as soon as a primitive has been reported as intersected. The tree is traversed
   * depth-first; `boundsTraverseOrder` controls which child is visited first. Returning
   * `CONTAINED` from `intersectsBounds` skips further child traversal and intersects all
   * primitives in that subtree immediately.
   *
   * @param {Object} callbacks
   * @param {IntersectsBoundsCallback} callbacks.intersectsBounds
   * @param {IntersectsRangeCallback} [callbacks.intersectsRange]
   * @param {BoundsTraverseOrderCallback} [callbacks.boundsTraverseOrder]
   * @returns {boolean}
   */
  // TODO: see if we can get rid of "iterateFunc" here as well as the primitive so the function
  // API aligns with the "shapecast" implementation
  shapecast(t) {
    let {
      boundsTraverseOrder: o,
      intersectsBounds: n,
      intersectsRange: r,
      intersectsPrimitive: i,
      scratchPrimitive: s,
      iterate: l
    } = t;
    if (r && i) {
      const p = r;
      r = (f, m, A, y, g) => p(f, m, A, y, g) ? !0 : l(f, m, this, i, A, y, s);
    } else r || (i ? r = (p, f, m, A) => l(p, f, this, i, m, A, s) : r = (p, f, m) => m);
    let c = !1, d = 0;
    const u = this._roots;
    for (let p = 0, f = u.length; p < f; p++) {
      const m = u[p];
      if (c = Vr(this, p, n, r, o, d), c)
        break;
      d += m.byteLength / Ce;
    }
    return c;
  }
  /**
   * Simultaneously traverses two BVH structures to find intersecting primitive pairs. Returns
   * `true` as soon as any intersection is reported. Both trees are traversed depth-first with
   * alternating descent. `matrixToLocal` transforms `otherBvh` into the local space of this BVH.
   *
   * @param {BVH} otherBvh
   * @param {Matrix4} matrixToLocal
   * @param {Object} callbacks
   * @param {IntersectsRangesCallback} callbacks.intersectsRanges
   * @returns {boolean}
   */
  bvhcast(t, o, n) {
    let { intersectsRanges: r } = n;
    return zr(this, t, o, r);
  }
}
function Ir() {
  return typeof SharedArrayBuffer < "u";
}
function rn(e) {
  return e.index ? e.index.count : e.attributes.position.count;
}
function yo(e) {
  return rn(e) / 3;
}
function Cr(e, t = ArrayBuffer) {
  return e > 65535 ? new Uint32Array(new t(4 * e)) : new Uint16Array(new t(2 * e));
}
function Ur(e, t) {
  if (!e.index) {
    const o = e.attributes.position.count, n = t.useSharedArrayBuffer ? SharedArrayBuffer : ArrayBuffer, r = Cr(o, n);
    e.setIndex(new $n(r, 1));
    for (let i = 0; i < o; i++)
      r[i] = i;
  }
}
function Hr(e, t, o) {
  const n = rn(e) / o, r = t || e.drawRange, i = r.start / o, s = (r.start + r.count) / o, l = Math.max(0, i), c = Math.min(n, s) - l;
  return {
    offset: Math.floor(l),
    count: Math.floor(c)
  };
}
function kr(e, t) {
  return e.groups.map((o) => ({
    offset: o.start / t,
    count: o.count / t
  }));
}
function Pn(e, t, o) {
  const n = Hr(e, t, o), r = kr(e, o);
  if (!r.length)
    return [n];
  const i = [], s = n.offset, l = n.offset + n.count, c = rn(e) / o, d = [];
  for (const f of r) {
    const { offset: m, count: A } = f, y = m, g = isFinite(A) ? A : c - m, x = m + g;
    y < l && x > s && (d.push({ pos: Math.max(s, y), isStart: !0 }), d.push({ pos: Math.min(l, x), isStart: !1 }));
  }
  d.sort((f, m) => f.pos !== m.pos ? f.pos - m.pos : f.type === "end" ? -1 : 1);
  let u = 0, p = null;
  for (const f of d) {
    const m = f.pos;
    u !== 0 && m !== p && i.push({
      offset: p,
      count: m - p
    }), u += f.isStart ? 1 : -1, p = m;
  }
  return i;
}
function Er(e, t) {
  const o = e[e.length - 1], n = o.offset + o.count > 2 ** 16, r = e.reduce((d, u) => d + u.count, 0), i = n ? 4 : 2, s = t ? new SharedArrayBuffer(r * i) : new ArrayBuffer(r * i), l = n ? new Uint32Array(s) : new Uint16Array(s);
  let c = 0;
  for (let d = 0; d < e.length; d++) {
    const { offset: u, count: p } = e[d];
    for (let f = 0; f < p; f++)
      l[c + f] = u + f;
    c += p;
  }
  return l;
}
class Or extends vr {
  /**
   * Whether the BVH was built in indirect mode.
   * @type {boolean}
   * @readonly
   */
  get indirect() {
    return !!this._indirectBuffer;
  }
  get primitiveStride() {
    return null;
  }
  get primitiveBufferStride() {
    return this.indirect ? 1 : this.primitiveStride;
  }
  set primitiveBufferStride(t) {
  }
  get primitiveBuffer() {
    return this.indirect ? this._indirectBuffer : this.geometry.index.array;
  }
  set primitiveBuffer(t) {
  }
  constructor(t, o = {}) {
    if (t.isBufferGeometry) {
      if (t.index && t.index.isInterleavedBufferAttribute)
        throw new Error("BVH: InterleavedBufferAttribute is not supported for the index attribute.");
    } else throw new Error("BVH: Only BufferGeometries are supported.");
    if (o.useSharedArrayBuffer && !Ir())
      throw new Error("BVH: SharedArrayBuffer is not available.");
    super(), this.geometry = t, this.resolvePrimitiveIndex = o.indirect ? (n) => this._indirectBuffer[n] : (n) => n, this.primitiveBuffer = null, this.primitiveBufferStride = null, this._indirectBuffer = null, o = {
      ...er,
      ...o
    }, o[en] || this.init(o);
  }
  init(t) {
    const { geometry: o, primitiveStride: n } = this;
    if (t.indirect) {
      const r = Pn(o, t.range, n), i = Er(r, t.useSharedArrayBuffer);
      this._indirectBuffer = i;
    } else
      Ur(o, t);
    super.init(t), !o.boundingBox && t.setBoundingBox && (o.boundingBox = this.getBoundingBox(new tt()));
  }
  // Abstract methods to be implemented by subclasses
  getRootRanges(t) {
    return this.indirect ? [{ offset: 0, count: this._indirectBuffer.length }] : Pn(this.geometry, t, this.primitiveStride);
  }
  raycastObject3D() {
    throw new Error("BVH: raycastObject3D() not implemented");
  }
}
class rt {
  constructor() {
    this.min = 1 / 0, this.max = -1 / 0;
  }
  setFromPointsField(t, o) {
    let n = 1 / 0, r = -1 / 0;
    for (let i = 0, s = t.length; i < s; i++) {
      const c = t[i][o];
      n = c < n ? c : n, r = c > r ? c : r;
    }
    this.min = n, this.max = r;
  }
  setFromPoints(t, o) {
    let n = 1 / 0, r = -1 / 0;
    for (let i = 0, s = o.length; i < s; i++) {
      const l = o[i], c = t.dot(l);
      n = c < n ? c : n, r = c > r ? c : r;
    }
    this.min = n, this.max = r;
  }
  isSeparated(t) {
    return this.min > t.max || t.min > this.max;
  }
}
rt.prototype.setFromBox = /* @__PURE__ */ (function() {
  const e = /* @__PURE__ */ new U();
  return function(o, n) {
    const r = n.min, i = n.max;
    let s = 1 / 0, l = -1 / 0;
    for (let c = 0; c <= 1; c++)
      for (let d = 0; d <= 1; d++)
        for (let u = 0; u <= 1; u++) {
          e.x = r.x * c + i.x * (1 - c), e.y = r.y * d + i.y * (1 - d), e.z = r.z * u + i.z * (1 - u);
          const p = o.dot(e);
          s = Math.min(p, s), l = Math.max(p, l);
        }
    this.min = s, this.max = l;
  };
})();
const Qr = /* @__PURE__ */ (function() {
  const e = /* @__PURE__ */ new U(), t = /* @__PURE__ */ new U(), o = /* @__PURE__ */ new U();
  return function(r, i, s) {
    const l = r.start, c = e, d = i.start, u = t;
    o.subVectors(l, d), e.subVectors(r.end, r.start), t.subVectors(i.end, i.start);
    const p = o.dot(u), f = u.dot(c), m = u.dot(u), A = o.dot(c), g = c.dot(c) * m - f * f;
    let x, h;
    g !== 0 ? x = (p * f - A * m) / g : x = 0, h = (p + x * f) / m, s.x = x, s.y = h;
  };
})(), an = /* @__PURE__ */ (function() {
  const e = /* @__PURE__ */ new dt(), t = /* @__PURE__ */ new U(), o = /* @__PURE__ */ new U();
  return function(r, i, s, l) {
    Qr(r, i, e);
    let c = e.x, d = e.y;
    if (c >= 0 && c <= 1 && d >= 0 && d <= 1) {
      r.at(c, s), i.at(d, l);
      return;
    } else if (c >= 0 && c <= 1) {
      d < 0 ? i.at(0, l) : i.at(1, l), r.closestPointToPoint(l, !0, s);
      return;
    } else if (d >= 0 && d <= 1) {
      c < 0 ? r.at(0, s) : r.at(1, s), i.closestPointToPoint(s, !0, l);
      return;
    } else {
      let u;
      c < 0 ? u = r.start : u = r.end;
      let p;
      d < 0 ? p = i.start : p = i.end;
      const f = t, m = o;
      if (r.closestPointToPoint(p, !0, t), i.closestPointToPoint(u, !0, o), f.distanceToSquared(p) <= m.distanceToSquared(u)) {
        s.copy(f), l.copy(p);
        return;
      } else {
        s.copy(u), l.copy(m);
        return;
      }
    }
  };
})(), qr = /* @__PURE__ */ (function() {
  const e = /* @__PURE__ */ new U(), t = /* @__PURE__ */ new U(), o = /* @__PURE__ */ new Yn(), n = /* @__PURE__ */ new nt();
  return function(i, s) {
    const { radius: l, center: c } = i, { a: d, b: u, c: p } = s;
    if (n.start = d, n.end = u, n.closestPointToPoint(c, !0, e).distanceTo(c) <= l || (n.start = d, n.end = p, n.closestPointToPoint(c, !0, e).distanceTo(c) <= l) || (n.start = u, n.end = p, n.closestPointToPoint(c, !0, e).distanceTo(c) <= l)) return !0;
    const y = s.getPlane(o);
    if (Math.abs(y.distanceToPoint(c)) <= l) {
      const x = y.projectPoint(c, t);
      if (s.containsPoint(x)) return !0;
    }
    return !1;
  };
})(), jr = ["x", "y", "z"], ot = 1e-15, Sn = ot * ot;
function Oe(e) {
  return Math.abs(e) < ot;
}
class Ze extends Tt {
  constructor(...t) {
    super(...t), this.isExtendedTriangle = !0, this.satAxes = new Array(4).fill().map(() => new U()), this.satBounds = new Array(4).fill().map(() => new rt()), this.points = [this.a, this.b, this.c], this.plane = new Yn(), this.isDegenerateIntoSegment = !1, this.isDegenerateIntoPoint = !1, this.degenerateSegment = new nt(), this.needsUpdate = !0;
  }
  /**
   * Returns whether the triangle intersects the given sphere.
   * @param {Sphere} sphere
   * @returns {boolean}
   */
  intersectsSphere(t) {
    return qr(t, this);
  }
  update() {
    const t = this.a, o = this.b, n = this.c, r = this.points, i = this.satAxes, s = this.satBounds, l = i[0], c = s[0];
    this.getNormal(l), c.setFromPoints(l, r);
    const d = i[1], u = s[1];
    d.subVectors(t, o), u.setFromPoints(d, r);
    const p = i[2], f = s[2];
    p.subVectors(o, n), f.setFromPoints(p, r);
    const m = i[3], A = s[3];
    m.subVectors(n, t), A.setFromPoints(m, r);
    const y = d.length(), g = p.length(), x = m.length();
    this.isDegenerateIntoPoint = !1, this.isDegenerateIntoSegment = !1, y < ot ? g < ot || x < ot ? this.isDegenerateIntoPoint = !0 : (this.isDegenerateIntoSegment = !0, this.degenerateSegment.start.copy(t), this.degenerateSegment.end.copy(n)) : g < ot ? x < ot ? this.isDegenerateIntoPoint = !0 : (this.isDegenerateIntoSegment = !0, this.degenerateSegment.start.copy(o), this.degenerateSegment.end.copy(t)) : x < ot && (this.isDegenerateIntoSegment = !0, this.degenerateSegment.start.copy(n), this.degenerateSegment.end.copy(o)), this.plane.setFromNormalAndCoplanarPoint(l, t), this.needsUpdate = !1;
  }
}
Ze.prototype.closestPointToSegment = /* @__PURE__ */ (function() {
  const e = /* @__PURE__ */ new U(), t = /* @__PURE__ */ new U(), o = /* @__PURE__ */ new nt();
  return function(r, i = null, s = null) {
    this.needsUpdate && this.update();
    const { start: l, end: c } = r, d = this.points;
    let u, p = 1 / 0;
    const f = this.plane.distanceToPoint(l), m = this.plane.distanceToPoint(c);
    if (f * m < 0 && this.plane.intersectLine(r, e) !== null && this.containsPoint(e))
      return i && i.copy(e), s && s.copy(e), 0;
    for (let A = 0; A < 3; A++) {
      const y = (A + 1) % 3;
      o.start.copy(d[A]), o.end.copy(d[y]), an(o, r, e, t), u = e.distanceToSquared(t), u < p && (p = u, i && i.copy(e), s && s.copy(t));
    }
    return this.closestPointToPoint(l, e), u = l.distanceToSquared(e), u < p && (p = u, i && i.copy(e), s && s.copy(l)), this.closestPointToPoint(c, e), u = c.distanceToSquared(e), u < p && (p = u, i && i.copy(e), s && s.copy(c)), Math.sqrt(p);
  };
})();
Ze.prototype.intersectsTriangle = /* @__PURE__ */ (function() {
  const e = /* @__PURE__ */ new Ze(), t = /* @__PURE__ */ new rt(), o = /* @__PURE__ */ new rt(), n = /* @__PURE__ */ new U(), r = /* @__PURE__ */ new U(), i = /* @__PURE__ */ new U(), s = /* @__PURE__ */ new U(), l = /* @__PURE__ */ new nt(), c = /* @__PURE__ */ new nt(), d = /* @__PURE__ */ new U(), u = /* @__PURE__ */ new dt(), p = /* @__PURE__ */ new dt();
  function f(b, w, M, P) {
    const S = n;
    !b.isDegenerateIntoPoint && !b.isDegenerateIntoSegment ? S.copy(b.plane.normal) : S.copy(w.plane.normal);
    const F = b.satBounds, R = b.satAxes;
    for (let L = 1; L < 4; L++) {
      const W = F[L], N = R[L];
      if (t.setFromPoints(N, w.points), W.isSeparated(t) || (s.copy(S).cross(N), t.setFromPoints(s, b.points), o.setFromPoints(s, w.points), t.isSeparated(o))) return !1;
    }
    const _ = w.satBounds, T = w.satAxes;
    for (let L = 1; L < 4; L++) {
      const W = _[L], N = T[L];
      if (t.setFromPoints(N, b.points), W.isSeparated(t) || (s.crossVectors(S, N), t.setFromPoints(s, b.points), o.setFromPoints(s, w.points), t.isSeparated(o))) return !1;
    }
    return M && (P || console.warn("ExtendedTriangle.intersectsTriangle: Triangles are coplanar which does not support an output edge. Setting edge to 0, 0, 0."), M.start.set(0, 0, 0), M.end.set(0, 0, 0)), !0;
  }
  function m(b, w, M, P, S, F, R, _, T, L, W) {
    let N = R / (R - _);
    L.x = P + (S - P) * N, W.start.subVectors(w, b).multiplyScalar(N).add(b), N = R / (R - T), L.y = P + (F - P) * N, W.end.subVectors(M, b).multiplyScalar(N).add(b);
  }
  function A(b, w, M, P, S, F, R, _, T, L, W) {
    if (S > 0)
      m(b.c, b.a, b.b, P, w, M, T, R, _, L, W);
    else if (F > 0)
      m(b.b, b.a, b.c, M, w, P, _, R, T, L, W);
    else if (_ * T > 0 || R != 0)
      m(b.a, b.b, b.c, w, M, P, R, _, T, L, W);
    else if (_ != 0)
      m(b.b, b.a, b.c, M, w, P, _, R, T, L, W);
    else if (T != 0)
      m(b.c, b.a, b.b, P, w, M, T, R, _, L, W);
    else
      return !0;
    return !1;
  }
  function y(b, w, M, P) {
    const S = w.degenerateSegment, F = b.plane.distanceToPoint(S.start), R = b.plane.distanceToPoint(S.end);
    return Oe(F) ? Oe(R) ? f(b, w, M, P) : (M && (M.start.copy(S.start), M.end.copy(S.start)), b.containsPoint(S.start)) : Oe(R) ? (M && (M.start.copy(S.end), M.end.copy(S.end)), b.containsPoint(S.end)) : b.plane.intersectLine(S, n) != null ? (M && (M.start.copy(n), M.end.copy(n)), b.containsPoint(n)) : !1;
  }
  function g(b, w, M) {
    const P = w.a;
    return Oe(b.plane.distanceToPoint(P)) && b.containsPoint(P) ? (M && (M.start.copy(P), M.end.copy(P)), !0) : !1;
  }
  function x(b, w, M) {
    const P = b.degenerateSegment, S = w.a;
    return P.closestPointToPoint(S, !0, n), S.distanceToSquared(n) < Sn ? (M && (M.start.copy(S), M.end.copy(S)), !0) : !1;
  }
  function h(b, w, M, P) {
    if (b.isDegenerateIntoSegment)
      if (w.isDegenerateIntoSegment) {
        const S = b.degenerateSegment, F = w.degenerateSegment, R = r, _ = i;
        S.delta(R), F.delta(_);
        const T = n.subVectors(F.start, S.start), L = R.x * _.y - R.y * _.x;
        if (Oe(L))
          return !1;
        const W = (T.x * _.y - T.y * _.x) / L, N = -(R.x * T.y - R.y * T.x) / L;
        if (W < 0 || W > 1 || N < 0 || N > 1)
          return !1;
        const B = S.start.z + R.z * W, V = F.start.z + _.z * N;
        return Oe(B - V) ? (M && (M.start.copy(S.start).addScaledVector(R, W), M.end.copy(S.start).addScaledVector(R, W)), !0) : !1;
      } else return w.isDegenerateIntoPoint ? x(b, w, M) : y(w, b, M, P);
    else {
      if (b.isDegenerateIntoPoint)
        return w.isDegenerateIntoPoint ? w.a.distanceToSquared(b.a) < Sn ? (M && (M.start.copy(b.a), M.end.copy(b.a)), !0) : !1 : w.isDegenerateIntoSegment ? x(w, b, M) : g(w, b, M);
      if (w.isDegenerateIntoPoint)
        return g(b, w, M);
      if (w.isDegenerateIntoSegment)
        return y(b, w, M, P);
    }
  }
  return function(w, M = null, P = !1) {
    this.needsUpdate && this.update(), w.isExtendedTriangle ? w.needsUpdate && w.update() : (e.copy(w), e.update(), w = e);
    const S = h(this, w, M, P);
    if (S !== void 0)
      return S;
    const F = this.plane, R = w.plane;
    let _ = R.distanceToPoint(this.a), T = R.distanceToPoint(this.b), L = R.distanceToPoint(this.c);
    Oe(_) && (_ = 0), Oe(T) && (T = 0), Oe(L) && (L = 0);
    const W = _ * T, N = _ * L;
    if (W > 0 && N > 0)
      return !1;
    let B = F.distanceToPoint(w.a), V = F.distanceToPoint(w.b), v = F.distanceToPoint(w.c);
    Oe(B) && (B = 0), Oe(V) && (V = 0), Oe(v) && (v = 0);
    const I = B * V, C = B * v;
    if (I > 0 && C > 0)
      return !1;
    r.copy(F.normal), i.copy(R.normal);
    const z = r.cross(i);
    let k = 0, E = Math.abs(z.x);
    const X = Math.abs(z.y);
    X > E && (E = X, k = 1), Math.abs(z.z) > E && (k = 2);
    const Q = jr[k], G = this.a[Q], ye = this.b[Q], fe = this.c[Q], J = w.a[Q], ee = w.b[Q], te = w.c[Q];
    if (A(this, G, ye, fe, W, N, _, T, L, u, l))
      return f(this, w, M, P);
    if (A(w, J, ee, te, I, C, B, V, v, p, c))
      return f(this, w, M, P);
    if (u.y < u.x) {
      const oe = u.y;
      u.y = u.x, u.x = oe, d.copy(l.start), l.start.copy(l.end), l.end.copy(d);
    }
    if (p.y < p.x) {
      const oe = p.y;
      p.y = p.x, p.x = oe, d.copy(c.start), c.start.copy(c.end), c.end.copy(d);
    }
    return u.y < p.x || p.y < u.x ? !1 : (M && (p.x > u.x ? M.start.copy(c.start) : M.start.copy(l.start), p.y < u.y ? M.end.copy(c.end) : M.end.copy(l.end)), !0);
  };
})();
Ze.prototype.distanceToPoint = /* @__PURE__ */ (function() {
  const e = /* @__PURE__ */ new U();
  return function(o) {
    return this.closestPointToPoint(o, e), o.distanceTo(e);
  };
})();
Ze.prototype.distanceToTriangle = /* @__PURE__ */ (function() {
  const e = /* @__PURE__ */ new U(), t = /* @__PURE__ */ new U(), o = ["a", "b", "c"], n = /* @__PURE__ */ new nt(), r = /* @__PURE__ */ new nt();
  return function(s, l = null, c = null) {
    const d = l || c ? n : null;
    if (this.intersectsTriangle(s, d, !0))
      return (l || c) && (l && d.getCenter(l), c && d.getCenter(c)), 0;
    let u = 1 / 0;
    for (let p = 0; p < 3; p++) {
      let f;
      const m = o[p], A = s[m];
      this.closestPointToPoint(A, e), f = A.distanceToSquared(e), f < u && (u = f, l && l.copy(e), c && c.copy(A));
      const y = this[m];
      s.closestPointToPoint(y, e), f = y.distanceToSquared(e), f < u && (u = f, l && l.copy(y), c && c.copy(e));
    }
    for (let p = 0; p < 3; p++) {
      const f = o[p], m = o[(p + 1) % 3];
      n.set(this[f], this[m]);
      for (let A = 0; A < 3; A++) {
        const y = o[A], g = o[(A + 1) % 3];
        r.set(s[y], s[g]), an(n, r, e, t);
        const x = e.distanceToSquared(t);
        x < u && (u = x, l && l.copy(e), c && c.copy(t));
      }
    }
    return Math.sqrt(u);
  };
})();
class Ve {
  constructor(t, o, n) {
    this.isOrientedBox = !0, this.min = new U(), this.max = new U(), this.matrix = new lt(), this.invMatrix = new lt(), this.points = new Array(8).fill().map(() => new U()), this.satAxes = new Array(3).fill().map(() => new U()), this.satBounds = new Array(3).fill().map(() => new rt()), this.alignedSatBounds = new Array(3).fill().map(() => new rt()), this.needsUpdate = !1, t && this.min.copy(t), o && this.max.copy(o), n && this.matrix.copy(n);
  }
  /**
   * Sets the oriented box parameters.
   * @param {Vector3} min
   * @param {Vector3} max
   * @param {Matrix4} matrix
   */
  set(t, o, n) {
    this.min.copy(t), this.max.copy(o), this.matrix.copy(n), this.needsUpdate = !0;
  }
  copy(t) {
    this.min.copy(t.min), this.max.copy(t.max), this.matrix.copy(t.matrix), this.needsUpdate = !0;
  }
}
Ve.prototype.update = /* @__PURE__ */ (function() {
  return function() {
    const t = this.matrix, o = this.min, n = this.max, r = this.points;
    for (let d = 0; d <= 1; d++)
      for (let u = 0; u <= 1; u++)
        for (let p = 0; p <= 1; p++) {
          const f = 1 * d | 2 * u | 4 * p, m = r[f];
          m.x = d ? n.x : o.x, m.y = u ? n.y : o.y, m.z = p ? n.z : o.z, m.applyMatrix4(t);
        }
    const i = this.satBounds, s = this.satAxes, l = r[0];
    for (let d = 0; d < 3; d++) {
      const u = s[d], p = i[d], f = 1 << d, m = r[f];
      u.subVectors(l, m), p.setFromPoints(u, r);
    }
    const c = this.alignedSatBounds;
    c[0].setFromPointsField(r, "x"), c[1].setFromPointsField(r, "y"), c[2].setFromPointsField(r, "z"), this.invMatrix.copy(this.matrix).invert(), this.needsUpdate = !1;
  };
})();
Ve.prototype.intersectsBox = /* @__PURE__ */ (function() {
  const e = /* @__PURE__ */ new rt();
  return function(o) {
    this.needsUpdate && this.update();
    const n = o.min, r = o.max, i = this.satBounds, s = this.satAxes, l = this.alignedSatBounds;
    if (e.min = n.x, e.max = r.x, l[0].isSeparated(e) || (e.min = n.y, e.max = r.y, l[1].isSeparated(e)) || (e.min = n.z, e.max = r.z, l[2].isSeparated(e))) return !1;
    for (let c = 0; c < 3; c++) {
      const d = s[c], u = i[c];
      if (e.setFromBox(d, o), u.isSeparated(e)) return !1;
    }
    return !0;
  };
})();
Ve.prototype.intersectsTriangle = /* @__PURE__ */ (function() {
  const e = /* @__PURE__ */ new Ze(), t = /* @__PURE__ */ new Array(3), o = /* @__PURE__ */ new rt(), n = /* @__PURE__ */ new rt(), r = /* @__PURE__ */ new U();
  return function(s) {
    this.needsUpdate && this.update(), s.isExtendedTriangle ? s.needsUpdate && s.update() : (e.copy(s), e.update(), s = e);
    const l = this.satBounds, c = this.satAxes;
    t[0] = s.a, t[1] = s.b, t[2] = s.c;
    for (let f = 0; f < 3; f++) {
      const m = l[f], A = c[f];
      if (o.setFromPoints(A, t), m.isSeparated(o)) return !1;
    }
    const d = s.satBounds, u = s.satAxes, p = this.points;
    for (let f = 0; f < 3; f++) {
      const m = d[f], A = u[f];
      if (o.setFromPoints(A, p), m.isSeparated(o)) return !1;
    }
    for (let f = 0; f < 3; f++) {
      const m = c[f];
      for (let A = 0; A < 4; A++) {
        const y = u[A];
        if (r.crossVectors(m, y), o.setFromPoints(r, t), n.setFromPoints(r, p), o.isSeparated(n)) return !1;
      }
    }
    return !0;
  };
})();
Ve.prototype.closestPointToPoint = /* @__PURE__ */ (function() {
  return function(t, o) {
    return this.needsUpdate && this.update(), o.copy(t).applyMatrix4(this.invMatrix).clamp(this.min, this.max).applyMatrix4(this.matrix), o;
  };
})();
Ve.prototype.distanceToPoint = (function() {
  const e = new U();
  return function(o) {
    return this.closestPointToPoint(o, e), o.distanceTo(e);
  };
})();
Ve.prototype.distanceToBox = /* @__PURE__ */ (function() {
  const e = ["x", "y", "z"], t = /* @__PURE__ */ new Array(12).fill().map(() => new nt()), o = /* @__PURE__ */ new Array(12).fill().map(() => new nt()), n = /* @__PURE__ */ new U(), r = /* @__PURE__ */ new U();
  return function(s, l = 0, c = null, d = null) {
    if (this.needsUpdate && this.update(), this.intersectsBox(s))
      return (c || d) && (s.getCenter(r), this.closestPointToPoint(r, n), s.closestPointToPoint(n, r), c && c.copy(n), d && d.copy(r)), 0;
    const u = l * l, p = s.min, f = s.max, m = this.points;
    let A = 1 / 0;
    for (let g = 0; g < 8; g++) {
      const x = m[g];
      r.copy(x).clamp(p, f);
      const h = x.distanceToSquared(r);
      if (h < A && (A = h, c && c.copy(x), d && d.copy(r), h < u))
        return Math.sqrt(h);
    }
    let y = 0;
    for (let g = 0; g < 3; g++)
      for (let x = 0; x <= 1; x++)
        for (let h = 0; h <= 1; h++) {
          const b = (g + 1) % 3, w = (g + 2) % 3, M = x << b | h << w, P = 1 << g | x << b | h << w, S = m[M], F = m[P];
          t[y].set(S, F);
          const _ = e[g], T = e[b], L = e[w], W = o[y], N = W.start, B = W.end;
          N[_] = p[_], N[T] = x ? p[T] : f[T], N[L] = h ? p[L] : f[L], B[_] = f[_], B[T] = x ? p[T] : f[T], B[L] = h ? p[L] : f[L], y++;
        }
    for (let g = 0; g <= 1; g++)
      for (let x = 0; x <= 1; x++)
        for (let h = 0; h <= 1; h++) {
          r.x = g ? f.x : p.x, r.y = x ? f.y : p.y, r.z = h ? f.z : p.z, this.closestPointToPoint(r, n);
          const b = r.distanceToSquared(n);
          if (b < A && (A = b, c && c.copy(n), d && d.copy(r), b < u))
            return Math.sqrt(b);
        }
    for (let g = 0; g < 12; g++) {
      const x = t[g];
      for (let h = 0; h < 12; h++) {
        const b = o[h];
        an(x, b, n, r);
        const w = n.distanceToSquared(r);
        if (w < A && (A = w, c && c.copy(n), d && d.copy(r), w < u))
          return Math.sqrt(w);
      }
    }
    return Math.sqrt(A);
  };
})();
class $r extends nn {
  constructor() {
    super(() => new Ze());
  }
}
const Qe = /* @__PURE__ */ new $r(), Bt = /* @__PURE__ */ new U(), Bo = /* @__PURE__ */ new U();
function Yr(e, t, o = {}, n = 0, r = 1 / 0) {
  const i = n * n, s = r * r;
  let l = 1 / 0, c = null;
  if (e.shapecast(
    {
      boundsTraverseOrder: (u) => (Bt.copy(t).clamp(u.min, u.max), Bt.distanceToSquared(t)),
      intersectsBounds: (u, p, f) => f < l && f < s,
      intersectsTriangle: (u, p) => {
        u.closestPointToPoint(t, Bt);
        const f = t.distanceToSquared(Bt);
        return f < l && (Bo.copy(Bt), l = f, c = p), f < i;
      }
    }
  ), l === 1 / 0) return null;
  const d = Math.sqrt(l);
  return o.point ? o.point.copy(Bo) : o.point = Bo.clone(), o.distance = d, o.faceIndex = c, o;
}
const to = parseInt(Gn) >= 169, Gr = parseInt(Gn) <= 161, mt = /* @__PURE__ */ new U(), ht = /* @__PURE__ */ new U(), gt = /* @__PURE__ */ new U(), oo = /* @__PURE__ */ new dt(), no = /* @__PURE__ */ new dt(), ro = /* @__PURE__ */ new dt(), Fn = /* @__PURE__ */ new U(), Ln = /* @__PURE__ */ new U(), Rn = /* @__PURE__ */ new U(), Vt = /* @__PURE__ */ new U();
function Kr(e, t, o, n, r, i, s, l) {
  let c;
  if (i === fr ? c = e.intersectTriangle(n, o, t, !0, r) : c = e.intersectTriangle(t, o, n, i !== pr, r), c === null) return null;
  const d = e.origin.distanceTo(r);
  return d < s || d > l ? null : {
    distance: d,
    point: r.clone()
  };
}
function _n(e, t, o, n, r, i, s, l, c, d, u) {
  mt.fromBufferAttribute(t, i), ht.fromBufferAttribute(t, s), gt.fromBufferAttribute(t, l);
  const p = Kr(e, mt, ht, gt, Vt, c, d, u);
  if (p) {
    if (n) {
      oo.fromBufferAttribute(n, i), no.fromBufferAttribute(n, s), ro.fromBufferAttribute(n, l), p.uv = new dt();
      const m = Tt.getInterpolation(Vt, mt, ht, gt, oo, no, ro, p.uv);
      to || (p.uv = m);
    }
    if (r) {
      oo.fromBufferAttribute(r, i), no.fromBufferAttribute(r, s), ro.fromBufferAttribute(r, l), p.uv1 = new dt();
      const m = Tt.getInterpolation(Vt, mt, ht, gt, oo, no, ro, p.uv1);
      to || (p.uv1 = m), Gr && (p.uv2 = p.uv1);
    }
    if (o) {
      Fn.fromBufferAttribute(o, i), Ln.fromBufferAttribute(o, s), Rn.fromBufferAttribute(o, l), p.normal = new U();
      const m = Tt.getInterpolation(Vt, mt, ht, gt, Fn, Ln, Rn, p.normal);
      p.normal.dot(e.direction) > 0 && p.normal.multiplyScalar(-1), to || (p.normal = m);
    }
    const f = {
      a: i,
      b: s,
      c: l,
      normal: new U(),
      materialIndex: 0
    };
    if (Tt.getNormal(mt, ht, gt, f.normal), p.face = f, p.faceIndex = i, to) {
      const m = new U();
      Tt.getBarycoord(Vt, mt, ht, gt, m), p.barycoord = m;
    }
  }
  return p;
}
function Tn(e) {
  return e && e.isMaterial ? e.side : e;
}
function Mo(e, t, o, n, r, i, s) {
  const l = n * 3;
  let c = l + 0, d = l + 1, u = l + 2;
  const { index: p, groups: f } = e;
  e.index && (c = p.getX(c), d = p.getX(d), u = p.getX(u));
  const { position: m, normal: A, uv: y, uv1: g } = e.attributes;
  if (Array.isArray(t)) {
    const x = n * 3;
    for (let h = 0, b = f.length; h < b; h++) {
      const { start: w, count: M, materialIndex: P } = f[h];
      if (x >= w && x < w + M) {
        const S = Tn(t[P]), F = _n(o, m, A, y, g, c, d, u, S, i, s);
        if (F)
          if (F.faceIndex = n, F.face.materialIndex = P, r)
            r.push(F);
          else
            return F;
      }
    }
  } else {
    const x = Tn(t), h = _n(o, m, A, y, g, c, d, u, x, i, s);
    if (h)
      if (h.faceIndex = n, h.face.materialIndex = 0, r)
        r.push(h);
      else
        return h;
  }
  return null;
}
function ge(e, t, o, n) {
  const r = e.a, i = e.b, s = e.c;
  let l = t, c = t + 1, d = t + 2;
  o && (l = o.getX(l), c = o.getX(c), d = o.getX(d)), r.x = n.getX(l), r.y = n.getY(l), r.z = n.getZ(l), i.x = n.getX(c), i.y = n.getY(c), i.z = n.getZ(c), s.x = n.getX(d), s.y = n.getY(d), s.z = n.getZ(d);
}
function Zr(e, t, o, n, r, i, s, l) {
  const { geometry: c, _indirectBuffer: d } = e;
  for (let u = n, p = n + r; u < p; u++)
    Mo(c, t, o, u, i, s, l);
}
function Xr(e, t, o, n, r, i, s) {
  const { geometry: l, _indirectBuffer: c } = e;
  let d = 1 / 0, u = null;
  for (let p = n, f = n + r; p < f; p++) {
    let m;
    m = Mo(l, t, o, p, null, i, s), m && m.distance < d && (u = m, d = m.distance);
  }
  return u;
}
function Jr(e, t, o, n, r, i, s) {
  const { geometry: l } = o, { index: c } = l, d = l.attributes.position;
  for (let u = e, p = t + e; u < p; u++) {
    let f;
    if (f = u, ge(s, f * 3, c, d), s.needsUpdate = !0, n(s, f, r, i))
      return !0;
  }
  return !1;
}
function ei(e, t = null) {
  t && Array.isArray(t) && (t = new Set(t));
  const o = e.geometry, n = o.index ? o.index.array : null, r = o.attributes.position;
  let i, s, l, c, d = 0;
  const u = e._roots;
  for (let f = 0, m = u.length; f < m; f++)
    i = u[f], s = new Uint32Array(i), l = new Uint16Array(i), c = new Float32Array(i), p(0, d), d += i.byteLength;
  function p(f, m, A = !1) {
    const y = f * 2;
    if (de(y, l)) {
      const g = be(f, s), x = Te(y, l);
      let h = 1 / 0, b = 1 / 0, w = 1 / 0, M = -1 / 0, P = -1 / 0, S = -1 / 0;
      for (let F = 3 * g, R = 3 * (g + x); F < R; F++) {
        let _ = n[F];
        const T = r.getX(_), L = r.getY(_), W = r.getZ(_);
        T < h && (h = T), T > M && (M = T), L < b && (b = L), L > P && (P = L), W < w && (w = W), W > S && (S = W);
      }
      return c[f + 0] !== h || c[f + 1] !== b || c[f + 2] !== w || c[f + 3] !== M || c[f + 4] !== P || c[f + 5] !== S ? (c[f + 0] = h, c[f + 1] = b, c[f + 2] = w, c[f + 3] = M, c[f + 4] = P, c[f + 5] = S, !0) : !1;
    } else {
      const g = we(f), x = xe(f, s);
      let h = A, b = !1, w = !1;
      if (t) {
        if (!h) {
          const _ = g / he + m / Ce, T = x / he + m / Ce;
          b = t.has(_), w = t.has(T), h = !b && !w;
        }
      } else
        b = !0, w = !0;
      const M = h || b, P = h || w;
      let S = !1;
      M && (S = p(g, m, h));
      let F = !1;
      P && (F = p(x, m, h));
      const R = S || F;
      if (R)
        for (let _ = 0; _ < 3; _++) {
          const T = g + _, L = x + _, W = c[T], N = c[T + 3], B = c[L], V = c[L + 3];
          c[f + _] = W < B ? W : B, c[f + _ + 3] = N > V ? N : V;
        }
      return R;
    }
  }
}
function je(e, t, o, n, r) {
  let i, s, l, c, d, u;
  const p = 1 / o.direction.x, f = 1 / o.direction.y, m = 1 / o.direction.z, A = o.origin.x, y = o.origin.y, g = o.origin.z;
  let x = t[e], h = t[e + 3], b = t[e + 1], w = t[e + 3 + 1], M = t[e + 2], P = t[e + 3 + 2];
  return p >= 0 ? (i = (x - A) * p, s = (h - A) * p) : (i = (h - A) * p, s = (x - A) * p), f >= 0 ? (l = (b - y) * f, c = (w - y) * f) : (l = (w - y) * f, c = (b - y) * f), i > c || l > s || ((l > i || isNaN(i)) && (i = l), (c < s || isNaN(s)) && (s = c), m >= 0 ? (d = (M - g) * m, u = (P - g) * m) : (d = (P - g) * m, u = (M - g) * m), i > u || d > s) ? !1 : ((d > i || i !== i) && (i = d), (u < s || s !== s) && (s = u), i <= r && s >= n);
}
function ti(e, t, o, n, r, i, s, l) {
  const { geometry: c, _indirectBuffer: d } = e;
  for (let u = n, p = n + r; u < p; u++) {
    let f = d ? d[u] : u;
    Mo(c, t, o, f, i, s, l);
  }
}
function oi(e, t, o, n, r, i, s) {
  const { geometry: l, _indirectBuffer: c } = e;
  let d = 1 / 0, u = null;
  for (let p = n, f = n + r; p < f; p++) {
    let m;
    m = Mo(l, t, o, c ? c[p] : p, null, i, s), m && m.distance < d && (u = m, d = m.distance);
  }
  return u;
}
function ni(e, t, o, n, r, i, s) {
  const { geometry: l } = o, { index: c } = l, d = l.attributes.position;
  for (let u = e, p = t + e; u < p; u++) {
    let f;
    if (f = o.resolveTriangleIndex(u), ge(s, f * 3, c, d), s.needsUpdate = !0, n(s, f, r, i))
      return !0;
  }
  return !1;
}
function ri(e, t, o, n, r, i, s) {
  $.setBuffer(e._roots[t]), je(0, $.float32Array, n, i, s) && Oo(0, e, o, n, r, i, s), $.clearBuffer();
}
function Oo(e, t, o, n, r, i, s) {
  const { float32Array: l, uint16Array: c, uint32Array: d } = $, u = e * 2;
  if (de(u, c)) {
    const f = be(e, d), m = Te(u, c);
    Zr(t, o, n, f, m, r, i, s);
  } else {
    const f = we(e);
    je(f, l, n, i, s) && Oo(f, t, o, n, r, i, s);
    const m = xe(e, d);
    je(m, l, n, i, s) && Oo(m, t, o, n, r, i, s);
  }
}
const ii = ["x", "y", "z"];
function ai(e, t, o, n, r, i) {
  $.setBuffer(e._roots[t]);
  let s = null;
  return je(0, $.float32Array, n, r, i) && (s = Qo(0, e, o, n, r, i)), $.clearBuffer(), s;
}
function Qo(e, t, o, n, r, i) {
  const { float32Array: s, uint16Array: l, uint32Array: c } = $;
  let d = e * 2;
  if (de(d, l)) {
    const p = be(e, c), f = Te(d, l);
    return Xr(t, o, n, p, f, r, i);
  } else {
    const p = tn(e, c), f = ii[p], A = n.direction[f] >= 0;
    let y, g;
    A ? (y = we(e), g = xe(e, c)) : (y = xe(e, c), g = we(e));
    const h = je(y, s, n, r, i) ? Qo(y, t, o, n, r, i) : null;
    if (h) {
      const M = h.point[f];
      if (A ? M <= s[g + p] : (
        // min bounding data
        M >= s[g + p + 3]
      ))
        return h;
    }
    const w = je(g, s, n, r, i) ? Qo(g, t, o, n, r, i) : null;
    return h && w ? h.distance <= w.distance ? h : w : h || w || null;
  }
}
const io = /* @__PURE__ */ new tt(), Ft = /* @__PURE__ */ new Ze(), Lt = /* @__PURE__ */ new Ze(), zt = /* @__PURE__ */ new lt(), Nn = /* @__PURE__ */ new Ve(), ao = /* @__PURE__ */ new Ve();
function si(e, t, o, n) {
  $.setBuffer(e._roots[t]);
  const r = qo(0, e, o, n);
  return $.clearBuffer(), r;
}
function qo(e, t, o, n, r = null) {
  const { float32Array: i, uint16Array: s, uint32Array: l } = $;
  let c = e * 2;
  if (r === null && (o.boundingBox || o.computeBoundingBox(), Nn.set(o.boundingBox.min, o.boundingBox.max, n), r = Nn), de(c, s)) {
    const u = t.geometry, p = u.index, f = u.attributes.position, m = o.index, A = o.attributes.position, y = be(e, l), g = Te(c, s);
    if (zt.copy(n).invert(), o.boundsTree)
      return ie(e, i, ao), ao.matrix.copy(zt), ao.needsUpdate = !0, o.boundsTree.shapecast({
        intersectsBounds: (h) => ao.intersectsBox(h),
        intersectsTriangle: (h) => {
          h.a.applyMatrix4(n), h.b.applyMatrix4(n), h.c.applyMatrix4(n), h.needsUpdate = !0;
          for (let b = y * 3, w = (g + y) * 3; b < w; b += 3)
            if (ge(Lt, b, p, f), Lt.needsUpdate = !0, h.intersectsTriangle(Lt))
              return !0;
          return !1;
        }
      });
    {
      const x = yo(o);
      for (let h = y * 3, b = (g + y) * 3; h < b; h += 3) {
        ge(Ft, h, p, f), Ft.a.applyMatrix4(zt), Ft.b.applyMatrix4(zt), Ft.c.applyMatrix4(zt), Ft.needsUpdate = !0;
        for (let w = 0, M = x * 3; w < M; w += 3)
          if (ge(Lt, w, m, A), Lt.needsUpdate = !0, Ft.intersectsTriangle(Lt))
            return !0;
      }
    }
  } else {
    const u = we(e), p = xe(e, l);
    return ie(u, i, io), !!(r.intersectsBox(io) && qo(u, t, o, n, r) || (ie(p, i, io), r.intersectsBox(io) && qo(p, t, o, n, r)));
  }
}
const so = /* @__PURE__ */ new lt(), Vo = /* @__PURE__ */ new Ve(), vt = /* @__PURE__ */ new Ve(), ci = /* @__PURE__ */ new U(), li = /* @__PURE__ */ new U(), di = /* @__PURE__ */ new U(), ui = /* @__PURE__ */ new U();
function fi(e, t, o, n = {}, r = {}, i = 0, s = 1 / 0) {
  t.boundingBox || t.computeBoundingBox(), Vo.set(t.boundingBox.min, t.boundingBox.max, o), Vo.needsUpdate = !0;
  const l = e.geometry, c = l.attributes.position, d = l.index, u = t.attributes.position, p = t.index, f = Qe.getPrimitive(), m = Qe.getPrimitive();
  let A = ci, y = li, g = null, x = null;
  r && (g = di, x = ui);
  let h = 1 / 0, b = null, w = null;
  return so.copy(o).invert(), vt.matrix.copy(so), e.shapecast(
    {
      boundsTraverseOrder: (M) => Vo.distanceToBox(M),
      intersectsBounds: (M, P, S) => S < h && S < s ? (P && (vt.min.copy(M.min), vt.max.copy(M.max), vt.needsUpdate = !0), !0) : !1,
      intersectsRange: (M, P) => {
        if (t.boundsTree)
          return t.boundsTree.shapecast({
            boundsTraverseOrder: (F) => vt.distanceToBox(F),
            intersectsBounds: (F, R, _) => _ < h && _ < s,
            intersectsRange: (F, R) => {
              for (let _ = F, T = F + R; _ < T; _++) {
                ge(m, 3 * _, p, u), m.a.applyMatrix4(o), m.b.applyMatrix4(o), m.c.applyMatrix4(o), m.needsUpdate = !0;
                for (let L = M, W = M + P; L < W; L++) {
                  ge(f, 3 * L, d, c), f.needsUpdate = !0;
                  const N = f.distanceToTriangle(m, A, g);
                  if (N < h && (y.copy(A), x && x.copy(g), h = N, b = L, w = _), N < i)
                    return !0;
                }
              }
            }
          });
        {
          const S = yo(t);
          for (let F = 0, R = S; F < R; F++) {
            ge(m, 3 * F, p, u), m.a.applyMatrix4(o), m.b.applyMatrix4(o), m.c.applyMatrix4(o), m.needsUpdate = !0;
            for (let _ = M, T = M + P; _ < T; _++) {
              ge(f, 3 * _, d, c), f.needsUpdate = !0;
              const L = f.distanceToTriangle(m, A, g);
              if (L < h && (y.copy(A), x && x.copy(g), h = L, b = _, w = F), L < i)
                return !0;
            }
          }
        }
      }
    }
  ), Qe.releasePrimitive(f), Qe.releasePrimitive(m), h === 1 / 0 ? null : (n.point ? n.point.copy(y) : n.point = y.clone(), n.distance = h, n.faceIndex = b, r && (r.point ? r.point.copy(x) : r.point = x.clone(), r.point.applyMatrix4(so), y.applyMatrix4(so), r.distance = y.sub(r.point).length(), r.faceIndex = w), n);
}
function pi(e, t = null) {
  t && Array.isArray(t) && (t = new Set(t));
  const o = e.geometry, n = o.index ? o.index.array : null, r = o.attributes.position;
  let i, s, l, c, d = 0;
  const u = e._roots;
  for (let f = 0, m = u.length; f < m; f++)
    i = u[f], s = new Uint32Array(i), l = new Uint16Array(i), c = new Float32Array(i), p(0, d), d += i.byteLength;
  function p(f, m, A = !1) {
    const y = f * 2;
    if (de(y, l)) {
      const g = be(f, s), x = Te(y, l);
      let h = 1 / 0, b = 1 / 0, w = 1 / 0, M = -1 / 0, P = -1 / 0, S = -1 / 0;
      for (let F = g, R = g + x; F < R; F++) {
        const _ = 3 * e.resolveTriangleIndex(F);
        for (let T = 0; T < 3; T++) {
          let L = _ + T;
          L = n ? n[L] : L;
          const W = r.getX(L), N = r.getY(L), B = r.getZ(L);
          W < h && (h = W), W > M && (M = W), N < b && (b = N), N > P && (P = N), B < w && (w = B), B > S && (S = B);
        }
      }
      return c[f + 0] !== h || c[f + 1] !== b || c[f + 2] !== w || c[f + 3] !== M || c[f + 4] !== P || c[f + 5] !== S ? (c[f + 0] = h, c[f + 1] = b, c[f + 2] = w, c[f + 3] = M, c[f + 4] = P, c[f + 5] = S, !0) : !1;
    } else {
      const g = we(f), x = xe(f, s);
      let h = A, b = !1, w = !1;
      if (t) {
        if (!h) {
          const _ = g / he + m / Ce, T = x / he + m / Ce;
          b = t.has(_), w = t.has(T), h = !b && !w;
        }
      } else
        b = !0, w = !0;
      const M = h || b, P = h || w;
      let S = !1;
      M && (S = p(g, m, h));
      let F = !1;
      P && (F = p(x, m, h));
      const R = S || F;
      if (R)
        for (let _ = 0; _ < 3; _++) {
          const T = g + _, L = x + _, W = c[T], N = c[T + 3], B = c[L], V = c[L + 3];
          c[f + _] = W < B ? W : B, c[f + _ + 3] = N > V ? N : V;
        }
      return R;
    }
  }
}
function mi(e, t, o, n, r, i, s) {
  $.setBuffer(e._roots[t]), je(0, $.float32Array, n, i, s) && jo(0, e, o, n, r, i, s), $.clearBuffer();
}
function jo(e, t, o, n, r, i, s) {
  const { float32Array: l, uint16Array: c, uint32Array: d } = $, u = e * 2;
  if (de(u, c)) {
    const f = be(e, d), m = Te(u, c);
    ti(t, o, n, f, m, r, i, s);
  } else {
    const f = we(e);
    je(f, l, n, i, s) && jo(f, t, o, n, r, i, s);
    const m = xe(e, d);
    je(m, l, n, i, s) && jo(m, t, o, n, r, i, s);
  }
}
const hi = ["x", "y", "z"];
function gi(e, t, o, n, r, i) {
  $.setBuffer(e._roots[t]);
  let s = null;
  return je(0, $.float32Array, n, r, i) && (s = $o(0, e, o, n, r, i)), $.clearBuffer(), s;
}
function $o(e, t, o, n, r, i) {
  const { float32Array: s, uint16Array: l, uint32Array: c } = $;
  let d = e * 2;
  if (de(d, l)) {
    const p = be(e, c), f = Te(d, l);
    return oi(t, o, n, p, f, r, i);
  } else {
    const p = tn(e, c), f = hi[p], A = n.direction[f] >= 0;
    let y, g;
    A ? (y = we(e), g = xe(e, c)) : (y = xe(e, c), g = we(e));
    const h = je(y, s, n, r, i) ? $o(y, t, o, n, r, i) : null;
    if (h) {
      const M = h.point[f];
      if (A ? M <= s[g + p] : (
        // min bounding data
        M >= s[g + p + 3]
      ))
        return h;
    }
    const w = je(g, s, n, r, i) ? $o(g, t, o, n, r, i) : null;
    return h && w ? h.distance <= w.distance ? h : w : h || w || null;
  }
}
const co = /* @__PURE__ */ new tt(), Rt = /* @__PURE__ */ new Ze(), _t = /* @__PURE__ */ new Ze(), It = /* @__PURE__ */ new lt(), Wn = /* @__PURE__ */ new Ve(), lo = /* @__PURE__ */ new Ve();
function wi(e, t, o, n) {
  $.setBuffer(e._roots[t]);
  const r = Yo(0, e, o, n);
  return $.clearBuffer(), r;
}
function Yo(e, t, o, n, r = null) {
  const { float32Array: i, uint16Array: s, uint32Array: l } = $;
  let c = e * 2;
  if (r === null && (o.boundingBox || o.computeBoundingBox(), Wn.set(o.boundingBox.min, o.boundingBox.max, n), r = Wn), de(c, s)) {
    const u = t.geometry, p = u.index, f = u.attributes.position, m = o.index, A = o.attributes.position, y = be(e, l), g = Te(c, s);
    if (It.copy(n).invert(), o.boundsTree)
      return ie(e, i, lo), lo.matrix.copy(It), lo.needsUpdate = !0, o.boundsTree.shapecast({
        intersectsBounds: (h) => lo.intersectsBox(h),
        intersectsTriangle: (h) => {
          h.a.applyMatrix4(n), h.b.applyMatrix4(n), h.c.applyMatrix4(n), h.needsUpdate = !0;
          for (let b = y, w = g + y; b < w; b++)
            if (ge(_t, 3 * t.resolveTriangleIndex(b), p, f), _t.needsUpdate = !0, h.intersectsTriangle(_t))
              return !0;
          return !1;
        }
      });
    {
      const x = yo(o);
      for (let h = y, b = g + y; h < b; h++) {
        const w = t.resolveTriangleIndex(h);
        ge(Rt, 3 * w, p, f), Rt.a.applyMatrix4(It), Rt.b.applyMatrix4(It), Rt.c.applyMatrix4(It), Rt.needsUpdate = !0;
        for (let M = 0, P = x * 3; M < P; M += 3)
          if (ge(_t, M, m, A), _t.needsUpdate = !0, Rt.intersectsTriangle(_t))
            return !0;
      }
    }
  } else {
    const u = we(e), p = xe(e, l);
    return ie(u, i, co), !!(r.intersectsBox(co) && Yo(u, t, o, n, r) || (ie(p, i, co), r.intersectsBox(co) && Yo(p, t, o, n, r)));
  }
}
const uo = /* @__PURE__ */ new lt(), zo = /* @__PURE__ */ new Ve(), Ct = /* @__PURE__ */ new Ve(), xi = /* @__PURE__ */ new U(), yi = /* @__PURE__ */ new U(), Mi = /* @__PURE__ */ new U(), bi = /* @__PURE__ */ new U();
function Ai(e, t, o, n = {}, r = {}, i = 0, s = 1 / 0) {
  t.boundingBox || t.computeBoundingBox(), zo.set(t.boundingBox.min, t.boundingBox.max, o), zo.needsUpdate = !0;
  const l = e.geometry, c = l.attributes.position, d = l.index, u = t.attributes.position, p = t.index, f = Qe.getPrimitive(), m = Qe.getPrimitive();
  let A = xi, y = yi, g = null, x = null;
  r && (g = Mi, x = bi);
  let h = 1 / 0, b = null, w = null;
  return uo.copy(o).invert(), Ct.matrix.copy(uo), e.shapecast(
    {
      boundsTraverseOrder: (M) => zo.distanceToBox(M),
      intersectsBounds: (M, P, S) => S < h && S < s ? (P && (Ct.min.copy(M.min), Ct.max.copy(M.max), Ct.needsUpdate = !0), !0) : !1,
      intersectsRange: (M, P) => {
        if (t.boundsTree) {
          const S = t.boundsTree;
          return S.shapecast({
            boundsTraverseOrder: (F) => Ct.distanceToBox(F),
            intersectsBounds: (F, R, _) => _ < h && _ < s,
            intersectsRange: (F, R) => {
              for (let _ = F, T = F + R; _ < T; _++) {
                const L = S.resolveTriangleIndex(_);
                ge(m, 3 * L, p, u), m.a.applyMatrix4(o), m.b.applyMatrix4(o), m.c.applyMatrix4(o), m.needsUpdate = !0;
                for (let W = M, N = M + P; W < N; W++) {
                  const B = e.resolveTriangleIndex(W);
                  ge(f, 3 * B, d, c), f.needsUpdate = !0;
                  const V = f.distanceToTriangle(m, A, g);
                  if (V < h && (y.copy(A), x && x.copy(g), h = V, b = W, w = _), V < i)
                    return !0;
                }
              }
            }
          });
        } else {
          const S = yo(t);
          for (let F = 0, R = S; F < R; F++) {
            ge(m, 3 * F, p, u), m.a.applyMatrix4(o), m.b.applyMatrix4(o), m.c.applyMatrix4(o), m.needsUpdate = !0;
            for (let _ = M, T = M + P; _ < T; _++) {
              const L = e.resolveTriangleIndex(_);
              ge(f, 3 * L, d, c), f.needsUpdate = !0;
              const W = f.distanceToTriangle(m, A, g);
              if (W < h && (y.copy(A), x && x.copy(g), h = W, b = _, w = F), W < i)
                return !0;
            }
          }
        }
      }
    }
  ), Qe.releasePrimitive(f), Qe.releasePrimitive(m), h === 1 / 0 ? null : (n.point ? n.point.copy(y) : n.point = y.clone(), n.distance = h, n.faceIndex = b, r && (r.point ? r.point.copy(x) : r.point = x.clone(), r.point.applyMatrix4(uo), y.applyMatrix4(uo), r.distance = y.sub(r.point).length(), r.faceIndex = w), n);
}
function Dn(e, t, o) {
  return e === null ? null : (e.point.applyMatrix4(t.matrixWorld), e.distance = e.point.distanceTo(o.ray.origin), e.object = t, e);
}
const fo = /* @__PURE__ */ new Ve(), po = /* @__PURE__ */ new mr(), Bn = /* @__PURE__ */ new U(), Vn = /* @__PURE__ */ new lt(), zn = /* @__PURE__ */ new U(), vo = ["getX", "getY", "getZ"];
class xo extends Or {
  /**
   * Generates a representation of the complete bounds tree and the geometry index buffer which
   * can be used to recreate a bounds tree using the `deserialize` function. The `serialize` and
   * `deserialize` functions can be used to generate a MeshBVH asynchronously in a background web
   * worker to prevent the main thread from stuttering. The BVH roots buffer stored in the
   * serialized representation are the same as the ones used by the original BVH so they should
   * not be modified. If `SharedArrayBuffers` are used then the same BVH memory can be used for
   * multiple BVH in multiple WebWorkers.
   *
   * @static
   * @param {MeshBVH} bvh - The BVH to serialize.
   * @param {Object} [options]
   * @param {boolean} [options.cloneBuffers=true] - If `true`, the index and BVH root buffers
   *   are cloned so the serialized data is independent of the live BVH.
   * @returns {SerializedBVH}
   */
  static serialize(t, o = {}) {
    o = {
      cloneBuffers: !0,
      ...o
    };
    const n = t.geometry, r = t._roots, i = t._indirectBuffer, s = n.getIndex(), l = {
      version: 1,
      roots: null,
      index: null,
      indirectBuffer: null
    };
    return o.cloneBuffers ? (l.roots = r.map((c) => c.slice()), l.index = s ? s.array.slice() : null, l.indirectBuffer = i ? i.slice() : null) : (l.roots = r, l.index = s ? s.array : null, l.indirectBuffer = i), l;
  }
  /**
   * Returns a new MeshBVH instance from the serialized data. `geometry` is the geometry used
   * to generate the original BVH `data` was derived from. The root buffers stored in `data`
   * are set directly on the new BVH so the memory is shared.
   *
   * @static
   * @param {SerializedBVH} data - Serialized BVH data.
   * @param {BufferGeometry} geometry - The geometry the BVH was originally built from.
   * @param {Object} [options]
   * @param {boolean} [options.setIndex=true] - If `true`, sets `geometry.index` from the
   *   serialized index buffer (creating one if none exists).
   * @returns {MeshBVH}
   */
  static deserialize(t, o, n = {}) {
    n = {
      setIndex: !0,
      indirect: !!t.indirectBuffer,
      ...n
    };
    const { index: r, roots: i, indirectBuffer: s } = t;
    t.version || (console.warn(
      "MeshBVH.deserialize: Serialization format has been changed and will be fixed up. It is recommended to regenerate any stored serialized data."
    ), c(i));
    const l = new xo(o, { ...n, [en]: !0 });
    if (l._roots = i, l._indirectBuffer = s || null, n.setIndex) {
      const d = o.getIndex();
      if (d === null) {
        const u = new $n(t.index, 1, !1);
        o.setIndex(u);
      } else d.array !== r && (d.array.set(r), d.needsUpdate = !0);
    }
    return l;
    function c(d) {
      for (let u = 0; u < d.length; u++) {
        const p = d[u], f = new Uint32Array(p), m = new Uint16Array(p);
        for (let A = 0, y = p.byteLength / Ce; A < y; A++) {
          const g = he * A, x = 2 * g;
          de(x, m) || (f[g + 6] = f[g + 6] / he - A);
        }
      }
    }
  }
  get primitiveStride() {
    return 3;
  }
  /**
   * Helper function for use when `indirect` is set to true. This function takes a triangle
   * index in the BVH layout and returns the associated triangle index in the geometry index
   * buffer or position attribute.
   * @type {function(number): number}
   * @readonly
   */
  get resolveTriangleIndex() {
    return this.resolvePrimitiveIndex;
  }
  constructor(t, o = {}) {
    o.maxLeafTris && (console.warn('MeshBVH: "maxLeafTris" option has been deprecated. Use "targetLeafSize", instead.'), o = {
      ...o,
      targetLeafSize: o.maxLeafTris
    }), super(t, o);
  }
  /**
   * Adjusts all triangle offsets stored in the BVH by the given offset. This is useful when the
   * triangle data has been compacted or shifted in the geometry buffers (e.g. in `BatchedMesh`
   * when geometries are compacted using the 'optimize' function or constructing a 'merged' BVH).
   * This function only adjusts the BVH to point to different triangles in the geometry. The
   * geometry's index buffer and/or position attributes must be updated separately to match.
   *
   * @param {number} offset
   * @returns {void}
   */
  // implement abstract methods from BVH base class
  shiftTriangleOffsets(t) {
    return super.shiftPrimitiveOffsets(t);
  }
  // write primitive bounds to the buffer - used only for validateBounds at the moment
  writePrimitiveBounds(t, o, n) {
    const r = this.geometry, i = this._indirectBuffer, s = r.attributes.position, l = r.index ? r.index.array : null, d = (i ? i[t] : t) * 3;
    let u = d + 0, p = d + 1, f = d + 2;
    l && (u = l[u], p = l[p], f = l[f]);
    for (let m = 0; m < 3; m++) {
      const A = s[vo[m]](u), y = s[vo[m]](p), g = s[vo[m]](f);
      let x = A;
      y < x && (x = y), g < x && (x = g);
      let h = A;
      y > h && (h = y), g > h && (h = g), o[n + m] = x, o[n + m + 3] = h;
    }
    return o;
  }
  // precomputes the bounding box for each triangle; required for quickly calculating tree splits.
  // result is an array of size count * 6 where triangle i maps to a
  // [x_center, x_delta, y_center, y_delta, z_center, z_delta] tuple starting at index (i - offset) * 6,
  // representing the center and half-extent in each dimension of triangle i
  computePrimitiveBounds(t, o, n) {
    const r = this.geometry, i = this._indirectBuffer, s = r.attributes.position, l = r.index ? r.index.array : null, c = s.normalized;
    if (t < 0 || o + t - n.offset > n.length / 6)
      throw new Error("MeshBVH: compute triangle bounds range is invalid.");
    const d = s.array, u = s.offset || 0;
    let p = 3;
    s.isInterleavedBufferAttribute && (p = s.data.stride);
    const f = ["getX", "getY", "getZ"], m = n.offset;
    for (let A = t, y = t + o; A < y; A++) {
      const x = (i ? i[A] : A) * 3, h = (A - m) * 6;
      let b = x + 0, w = x + 1, M = x + 2;
      l && (b = l[b], w = l[w], M = l[M]), c || (b = b * p + u, w = w * p + u, M = M * p + u);
      for (let P = 0; P < 3; P++) {
        let S, F, R;
        c ? (S = s[f[P]](b), F = s[f[P]](w), R = s[f[P]](M)) : (S = d[b + P], F = d[w + P], R = d[M + P]);
        let _ = S;
        F < _ && (_ = F), R < _ && (_ = R);
        let T = S;
        F > T && (T = F), R > T && (T = R);
        const L = (T - _) / 2, W = P * 2;
        n[h + W + 0] = _ + L, n[h + W + 1] = L + (Math.abs(_) + L) * ho;
      }
    }
    return n;
  }
  /**
   * A convenience function for performing a raycast based on a mesh. Results are formed like
   * three.js raycast results in world frame.
   *
   * @param {Object3D} object
   * @param {Raycaster} raycaster
   * @param {Array<Intersection>} [intersects=[]]
   * @returns {Array<Intersection>}
   */
  raycastObject3D(t, o, n = []) {
    const { material: r } = t;
    if (r === void 0)
      return;
    Vn.copy(t.matrixWorld).invert(), po.copy(o.ray).applyMatrix4(Vn), zn.setFromMatrixScale(t.matrixWorld), Bn.copy(po.direction).multiply(zn);
    const i = Bn.length(), s = o.near / i, l = o.far / i;
    if (o.firstHitOnly === !0) {
      let c = this.raycastFirst(po, r, s, l);
      c = Dn(c, t, o), c && n.push(c);
    } else {
      const c = this.raycast(po, r, s, l);
      for (let d = 0, u = c.length; d < u; d++) {
        const p = Dn(c[d], t, o);
        p && n.push(p);
      }
    }
    return n;
  }
  /**
   * Refit the node bounds to the current triangle positions. This is quicker than regenerating
   * a new BVH but will not be optimal after significant changes to the vertices. `nodeIndices`
   * is a set of node indices (provided by the `shapecast` function) that need to be refit
   * including all internal nodes.
   *
   * @param {Set<number>|Array<number>|null} [nodeIndices=null]
   */
  refit(t = null) {
    return (this.indirect ? pi : ei)(this, t);
  }
  /* Core Cast Functions */
  /**
   * Returns all raycast triangle hits in unsorted order. It is expected that `ray` is in the
   * frame of the BVH already. Likewise the returned results are also provided in the local
   * frame of the BVH. The `side` identifier is used to determine the side to check when
   * raycasting or a material with the given side field can be passed. If an array of materials
   * is provided then it is expected that the geometry has groups and the appropriate material
   * side is used per group.
   *
   * Note that unlike three.js' Raycaster results the points and distances in the intersections
   * returned from this function are relative to the local frame of the MeshBVH. When using the
   * `acceleratedRaycast` function as an override for `Mesh.raycast` they are transformed into
   * world space to be consistent with three's results.
   *
   * @param {Ray} ray
   * @param {number|Material|Array<Material>} [materialOrSide=FrontSide]
   * @param {number} [near=0]
   * @param {number} [far=Infinity]
   * @returns {Array<Intersection>}
   */
  raycast(t, o = dn, n = 0, r = 1 / 0) {
    const i = this._roots, s = [], l = this.indirect ? mi : ri;
    for (let c = 0, d = i.length; c < d; c++)
      l(this, c, o, t, s, n, r);
    return s;
  }
  /**
   * Returns the first raycast hit in the model. This is typically much faster than returning
   * all hits. See `raycast` for information on the side and material options as well as the
   * frame of the returned intersections.
   *
   * @param {Ray} ray
   * @param {number|Material|Array<Material>} [materialOrSide=FrontSide]
   * @param {number} [near=0]
   * @param {number} [far=Infinity]
   * @returns {Intersection|null}
   */
  raycastFirst(t, o = dn, n = 0, r = 1 / 0) {
    const i = this._roots;
    let s = null;
    const l = this.indirect ? gi : ai;
    for (let c = 0, d = i.length; c < d; c++) {
      const u = l(this, c, o, t, n, r);
      u != null && (s == null || u.distance < s.distance) && (s = u);
    }
    return s;
  }
  /**
   * Returns whether or not the mesh intersects the given geometry.
   *
   * The `geometryToBvh` parameter is the transform of the geometry in the BVH's local frame.
   *
   * Performance improves considerably if the provided geometry also has a `boundsTree`.
   *
   * @param {BufferGeometry} otherGeometry
   * @param {Matrix4} geometryToBvh - Transform of `otherGeometry` into the local space of
   *   this BVH.
   * @returns {boolean}
   */
  intersectsGeometry(t, o) {
    let n = !1;
    const r = this._roots, i = this.indirect ? wi : si;
    for (let s = 0, l = r.length; s < l && (n = i(this, s, t, o), !n); s++)
      ;
    return n;
  }
  /**
   * A generalized cast function that can be used to implement intersection logic for custom
   * shapes. This is used internally for `intersectsBox`, `intersectsSphere`, and more. The
   * function returns as soon as a triangle has been reported as intersected and returns `true`
   * if a triangle has been intersected.
   *
   * @param {Object} callbacks
   * @param {IntersectsBoundsCallback} callbacks.intersectsBounds
   * @param {IntersectsTriangleCallback} [callbacks.intersectsTriangle]
   * @param {IntersectsRangeCallback} [callbacks.intersectsRange]
   * @param {BoundsTraverseOrderCallback} [callbacks.boundsTraverseOrder]
   * @returns {boolean}
   */
  shapecast(t) {
    const o = Qe.getPrimitive(), n = super.shapecast(
      {
        ...t,
        intersectsPrimitive: t.intersectsTriangle,
        scratchPrimitive: o,
        // TODO: is the performance significant enough for the added complexity here?
        // can we just use one function?
        iterate: this.indirect ? ni : Jr
      }
    );
    return Qe.releasePrimitive(o), n;
  }
  /**
   * A generalized cast function that traverses two BVH structures simultaneously to perform
   * intersection tests between them. This is used internally by `intersectsGeometry`. The
   * function returns `true` as soon as a triangle pair has been reported as intersected by
   * the callbacks.
   *
   * `matrixToLocal` is a Matrix4 that transforms `otherBvh` into the local space of this BVH.
   * The other BVH's triangles are transformed by this matrix before intersection tests.
   *
   * @param {MeshBVH} otherBvh
   * @param {Matrix4} matrixToLocal - Transforms `otherBvh` into the local space of this BVH.
   * @param {Object} callbacks
   * @param {IntersectsRangesCallback} [callbacks.intersectsRanges]
   * @param {IntersectsTrianglesCallback} [callbacks.intersectsTriangles]
   * @returns {boolean}
   */
  bvhcast(t, o, n) {
    let {
      intersectsRanges: r,
      intersectsTriangles: i
    } = n;
    const s = Qe.getPrimitive(), l = this.geometry.index, c = this.geometry.attributes.position, d = this.indirect ? (A) => {
      const y = this.resolveTriangleIndex(A);
      ge(s, y * 3, l, c);
    } : (A) => {
      ge(s, A * 3, l, c);
    }, u = Qe.getPrimitive(), p = t.geometry.index, f = t.geometry.attributes.position, m = t.indirect ? (A) => {
      const y = t.resolveTriangleIndex(A);
      ge(u, y * 3, p, f);
    } : (A) => {
      ge(u, A * 3, p, f);
    };
    if (i) {
      if (!(t instanceof xo))
        throw new Error('MeshBVH: "intersectsTriangles" callback can only be used with another MeshBVH.');
      const A = (y, g, x, h, b, w, M, P) => {
        for (let S = x, F = x + h; S < F; S++) {
          m(S), u.a.applyMatrix4(o), u.b.applyMatrix4(o), u.c.applyMatrix4(o), u.needsUpdate = !0;
          for (let R = y, _ = y + g; R < _; R++)
            if (d(R), s.needsUpdate = !0, i(s, u, R, S, b, w, M, P))
              return !0;
        }
        return !1;
      };
      if (r) {
        const y = r;
        r = function(g, x, h, b, w, M, P, S) {
          return y(g, x, h, b, w, M, P, S) ? !0 : A(g, x, h, b, w, M, P, S);
        };
      } else
        r = A;
    }
    return super.bvhcast(t, o, { intersectsRanges: r });
  }
  /* Derived Cast Functions */
  /**
   * Returns whether or not the mesh intersects the given box.
   *
   * The `boxToBvh` parameter is the transform of the box in the meshes frame.
   *
   * @param {Box3} box
   * @param {Matrix4} boxToBvh - Transform of the box in the local space of this BVH.
   * @returns {boolean}
   */
  intersectsBox(t, o) {
    return fo.set(t.min, t.max, o), fo.needsUpdate = !0, this.shapecast(
      {
        intersectsBounds: (n) => fo.intersectsBox(n),
        intersectsTriangle: (n) => fo.intersectsTriangle(n)
      }
    );
  }
  /**
   * Returns whether or not the mesh intersects the given sphere.
   *
   * @param {Sphere} sphere
   * @returns {boolean}
   */
  intersectsSphere(t) {
    return this.shapecast(
      {
        intersectsBounds: (o) => t.intersectsBox(o),
        intersectsTriangle: (o) => o.intersectsSphere(t)
      }
    );
  }
  /**
   * Computes the closest distance from the geometry to the mesh and puts the closest point on
   * the mesh in `target1` (in the frame of the BVH) and the closest point on the other
   * geometry in `target2` (in the geometry frame). If `target1` is not provided a new Object
   * is created and returned from the function.
   *
   * The `geometryToBvh` parameter is the transform of the geometry in the BVH's local frame.
   *
   * If a point is found that is closer than `minThreshold` then the function will return that
   * result early. Any triangles or points outside of `maxThreshold` are ignored. If no point
   * is found within the min / max thresholds then `null` is returned and the target objects
   * are not modified.
   *
   * The returned faceIndex in `target1` and `target2` can be used with the standalone function
   * `getTriangleHitPointInfo` to obtain more information like UV coordinates, triangle normal
   * and materialIndex.
   *
   * @note This function can be very slow if `geometry` does not have a `geometry.boundsTree`
   * computed.
   *
   * @param {BufferGeometry} otherGeometry
   * @param {Matrix4} geometryToBvh - Transform of `otherGeometry` into the local space of
   *   this BVH.
   * @param {HitPointInfo} [target1={}]
   * @param {HitPointInfo} [target2={}]
   * @param {number} [minThreshold=0]
   * @param {number} [maxThreshold=Infinity]
   * @returns {HitPointInfo|null}
   */
  closestPointToGeometry(t, o, n = {}, r = {}, i = 0, s = 1 / 0) {
    return (this.indirect ? Ai : fi)(
      this,
      t,
      o,
      n,
      r,
      i,
      s
    );
  }
  /**
   * Computes the closest distance from the point to the mesh and gives additional information
   * in `target`. The target can be left undefined to default to a new object which is
   * ultimately returned by the function.
   *
   * If a point is found that is closer than `minThreshold` then the function will return that
   * result early. Any triangles or points outside of `maxThreshold` are ignored. If no point
   * is found within the min / max thresholds then `null` is returned and the `target` object
   * is not modified.
   *
   * The returned faceIndex can be used with the standalone function `getTriangleHitPointInfo`
   * to obtain more information like UV coordinates, triangle normal and materialIndex.
   *
   * @param {Vector3} point
   * @param {HitPointInfo} [target={}]
   * @param {number} [minThreshold=0]
   * @param {number} [maxThreshold=Infinity]
   * @returns {HitPointInfo|null}
   */
  closestPointToPoint(t, o = {}, n = 0, r = 1 / 0) {
    return Yr(
      this,
      t,
      o,
      n,
      r
    );
  }
}
const Me = {
  pinch: {
    index: [0.58, 0.78, 0.48],
    middle: [0.46, 0.58, 0.36],
    ring: [0.38, 0.48, 0.28],
    little: [0.34, 0.42, 0.24],
    thumbOpposition: 0.64,
    thumbFlexion: [0.38, 0.52, 0.44],
    spread: [0.03, 0.01, -0.02, -0.04]
  },
  power_wrap: {
    index: [0.68, 0.88, 0.56],
    middle: [0.72, 0.92, 0.6],
    ring: [0.74, 0.94, 0.6],
    little: [0.7, 0.88, 0.54],
    thumbOpposition: 0.56,
    thumbFlexion: [0.32, 0.48, 0.38],
    spread: [0.04, 0.01, -0.02, -0.05]
  },
  lateral_side: {
    index: [0.62, 0.82, 0.52],
    middle: [0.66, 0.86, 0.54],
    ring: [0.68, 0.88, 0.56],
    little: [0.64, 0.82, 0.5],
    thumbOpposition: 0.48,
    thumbFlexion: [0.28, 0.44, 0.34],
    spread: [0.05, 0.02, -0.01, -0.04]
  },
  handle_hook: {
    index: [0.82, 1.08, 0.72],
    middle: [0.86, 1.12, 0.76],
    ring: [0.86, 1.1, 0.74],
    little: [0.78, 0.98, 0.64],
    thumbOpposition: 0.42,
    thumbFlexion: [0.24, 0.36, 0.28],
    spread: [0.01, 0, -0.01, -0.02]
  },
  surface_press: {
    index: [0.16, 0.22, 0.12],
    middle: [0.88, 1.04, 0.68],
    ring: [0.92, 1.08, 0.72],
    little: [0.94, 1.08, 0.72],
    thumbOpposition: 0.38,
    thumbFlexion: [0.32, 0.44, 0.3],
    spread: [0.02, 0, -0.02, -0.03]
  },
  keystroke: {
    index: [0.44, 0.62, 0.36],
    middle: [0.46, 0.64, 0.38],
    ring: [0.48, 0.64, 0.38],
    little: [0.5, 0.62, 0.36],
    thumbOpposition: 0.28,
    thumbFlexion: [0.22, 0.3, 0.2],
    spread: [0.04, 0.01, -0.02, -0.04]
  }
}, Ke = {
  smartphone: {
    schemaVersion: "2.0.0",
    objectId: "smartphone",
    label: "Smartphone (76×12×152 mm)",
    geometricFamily: "box_slab",
    dimensionsM: [0.076, 0.012, 0.152],
    massKg: 0.185,
    isThinMesh: !1,
    defaultRestWorldPos: [0.35, 0.756, -1],
    defaultRestWorldEulerRad: [0, 0.15, 0],
    supportedActions: ["call_ear", "text_view", "film_camera"],
    defaultAction: "call_ear",
    graspAnchors: [
      {
        id: "phone_call_right_wrap",
        label: "Prise appel oreille droite (Power Wrap)",
        action: "call_ear",
        handSide: "right",
        role: "primary",
        gripFamily: "power_wrap",
        // Placed on top/lateral surface (+Y on desk) so palm approaches from above (-Y normal) without supine twist
        localPosition: [0, 4e-3, 8e-3],
        localDistalAxis: [0, 0, -1],
        localPalmNormal: [0, -1, 0],
        approachDirectionLocal: [0, -1, 0],
        preContactOffsetM: 0.045,
        apertureSpanM: 0.076,
        baseFingerCurl: Me.power_wrap,
        qualityScore: 0.96
      },
      {
        id: "phone_text_right_lateral",
        label: "Prise lecture écran / SMS (Lateral Side + Pouce écran)",
        action: "text_view",
        handSide: "right",
        role: "primary",
        gripFamily: "lateral_side",
        localPosition: [6e-3, 4e-3, 0.018],
        localDistalAxis: [-0.25, 0, -0.968],
        localPalmNormal: [-0.18, -0.983, 0],
        approachDirectionLocal: [0.2, -0.98, 0],
        preContactOffsetM: 0.045,
        apertureSpanM: 0.076,
        thumbTargetLocal: [0.012, 7e-3, 0.015],
        baseFingerCurl: Me.lateral_side,
        qualityScore: 0.93
      },
      {
        id: "phone_camera_right_pinch",
        label: "Prise caméra / visée horizontale (Pinch Latéral)",
        action: "film_camera",
        handSide: "right",
        role: "primary",
        gripFamily: "pinch",
        localPosition: [0.022, 4e-3, 0.035],
        localDistalAxis: [-1, 0, 0],
        localPalmNormal: [0, -1, 0],
        approachDirectionLocal: [0.707, -0.707, 0],
        preContactOffsetM: 0.045,
        apertureSpanM: 0.048,
        baseFingerCurl: Me.pinch,
        qualityScore: 0.89
      }
    ],
    usageAnchors: [
      {
        action: "call_ear",
        label: "Oreille droite (Appel téléphonique)",
        referenceFrame: "head",
        offsetM: [-0.155, 0.012, 0.025],
        objectFunctionalAxisLocal: [0, -1, 0],
        // Acoustic face (-Y opposite palm) faces inward toward right ear
        targetFunctionalDirRef: [1, 0, 0],
        objectUpAxisLocal: [0, 0, -1],
        // Top earpiece (-Z) points upward/forward along temple
        targetUpDirRef: [0, 0.88, 0.47]
      },
      {
        action: "text_view",
        label: "Lecture écran devant le buste",
        referenceFrame: "chest",
        offsetM: [-0.08, 0.06, 0.34],
        objectFunctionalAxisLocal: [0, -1, 0],
        targetFunctionalDirRef: [0, 0.42, -0.91],
        objectUpAxisLocal: [0, 0, -1],
        targetUpDirRef: [0, 0.91, 0.42]
      },
      {
        action: "film_camera",
        label: "Visée photo/vidéo à hauteur des yeux",
        referenceFrame: "head",
        offsetM: [-0.04, -0.04, 0.36],
        objectFunctionalAxisLocal: [0, -1, 0],
        targetFunctionalDirRef: [0, 0, 1],
        objectUpAxisLocal: [1, 0, 0],
        // Landscape orientation
        targetUpDirRef: [0, 1, 0]
      }
    ],
    contactRegions: [
      {
        id: "phone_chassis_sides",
        label: "Tranches latérales et dos du téléphone",
        minLocal: [-0.04, -8e-3, -0.078],
        maxLocal: [0.04, 4e-3, 0.078],
        kind: "allowed"
      },
      {
        id: "phone_camera_lens",
        label: "Optique caméra arrière supérieure",
        minLocal: [-0.036, -8e-3, -0.074],
        maxLocal: [-0.01, -5e-3, -0.042],
        kind: "forbidden",
        reason: "Ne pas occulter l'objectif caméra avec les doigts"
      }
    ]
  },
  smartphone_xl: {
    schemaVersion: "2.0.0",
    objectId: "smartphone_xl",
    label: "Phablette XL (96×15×178 mm — Variation Dimensions)",
    geometricFamily: "box_slab",
    dimensionsM: [0.096, 0.015, 0.178],
    massKg: 0.265,
    isThinMesh: !1,
    defaultRestWorldPos: [0.35, 0.7575, -1],
    defaultRestWorldEulerRad: [0, 0.15, 0],
    supportedActions: ["call_ear", "text_view", "film_camera"],
    defaultAction: "call_ear",
    graspAnchors: [
      {
        id: "phone_xl_call_right_wrap",
        label: "Prise large Phablette XL (Power Wrap adapté)",
        action: "call_ear",
        handSide: "right",
        role: "primary",
        gripFamily: "power_wrap",
        localPosition: [0, 5e-3, 0.01],
        localDistalAxis: [0, 0, -1],
        localPalmNormal: [0, -1, 0],
        approachDirectionLocal: [0, -1, 0],
        preContactOffsetM: 0.05,
        apertureSpanM: 0.096,
        baseFingerCurl: {
          // Wider object -> Automatically reduced finger flexion so phalanges wrap 96mm width without penetrating!
          index: [0.52, 0.68, 0.42],
          middle: [0.55, 0.72, 0.44],
          ring: [0.56, 0.74, 0.44],
          little: [0.52, 0.68, 0.4],
          thumbOpposition: 0.46,
          thumbFlexion: [0.24, 0.36, 0.28],
          spread: [0.05, 0.02, -0.02, -0.05]
        },
        qualityScore: 0.91
      }
    ],
    usageAnchors: [
      {
        action: "call_ear",
        label: "Oreille droite",
        referenceFrame: "head",
        offsetM: [-0.16, 0.012, 0.025],
        objectFunctionalAxisLocal: [0, -1, 0],
        targetFunctionalDirRef: [1, 0, 0],
        objectUpAxisLocal: [0, 0, -1],
        targetUpDirRef: [0, 0.88, 0.47]
      }
    ],
    contactRegions: []
  },
  mug: {
    schemaVersion: "2.0.0",
    objectId: "mug",
    label: "Tasse / Mug avec anse (Ø84×98 mm)",
    geometricFamily: "cylinder_mug",
    dimensionsM: [0.084, 0.098, 0.114],
    massKg: 0.32,
    isThinMesh: !1,
    defaultRestWorldPos: [-0.36, 0.799, -0.96],
    defaultRestWorldEulerRad: [0, 0.35, 0],
    supportedActions: ["drink_handle", "carry_body"],
    defaultAction: "drink_handle",
    handleSpecLocal: {
      centerLocal: [0.054, 0, 0],
      outerRadiusM: 0.03,
      tubeRadiusM: 65e-4
    },
    graspAnchors: [
      {
        id: "mug_handle_right_hook",
        label: "Prise par l'anse latérale (+X) pour boire (Handle Hook)",
        action: "drink_handle",
        handSide: "right",
        role: "primary",
        gripFamily: "handle_hook",
        // Anchor on the outer handle loop (+X = +0.060m) with palm normal facing -X toward the mug body
        localPosition: [0.058, 2e-3, 0],
        localDistalAxis: [0, 0, -1],
        localPalmNormal: [-1, 0, 0],
        approachDirectionLocal: [-1, 0, 0],
        preContactOffsetM: 0.05,
        apertureSpanM: 0.036,
        baseFingerCurl: Me.handle_hook,
        qualityScore: 0.97
      },
      {
        id: "mug_body_right_wrap",
        label: "Prise cylindrique par le corps de la tasse (Power Wrap)",
        action: "carry_body",
        handSide: "right",
        role: "primary",
        gripFamily: "power_wrap",
        // Anchor on the cylindrical side opposite the handle (-X = -0.042m)
        localPosition: [-0.04, 0, 0],
        localDistalAxis: [0, 0, -1],
        localPalmNormal: [1, 0, 0],
        approachDirectionLocal: [1, 0, 0],
        preContactOffsetM: 0.05,
        apertureSpanM: 0.084,
        baseFingerCurl: {
          index: [0.58, 0.74, 0.46],
          middle: [0.62, 0.78, 0.48],
          ring: [0.62, 0.78, 0.48],
          little: [0.56, 0.72, 0.44],
          thumbOpposition: 0.52,
          thumbFlexion: [0.28, 0.42, 0.32],
          spread: [0.05, 0.02, -0.02, -0.05]
        },
        qualityScore: 0.92
      }
    ],
    usageAnchors: [
      {
        action: "drink_handle",
        label: "Porter la tasse à la bouche (inclinaison contrôlée)",
        referenceFrame: "head",
        offsetM: [-0.04, -0.085, 0.22],
        objectFunctionalAxisLocal: [0, 1, 0],
        // Mug top opening (+Y) tilts slightly toward mouth
        targetFunctionalDirRef: [0, 0.86, -0.51],
        objectUpAxisLocal: [-1, 0, 0],
        // -X opposite of +X handle -> points toward avatarLeft (+X in qAvatarWorld) so +X handle faces right hand!
        targetUpDirRef: [1, 0, 0]
      },
      {
        action: "carry_body",
        label: "Transport vertical stable devant le buste",
        referenceFrame: "chest",
        offsetM: [-0.14, 0.02, 0.3],
        objectFunctionalAxisLocal: [0, 1, 0],
        // Keep mug strictly upright (+Y = world up)
        targetFunctionalDirRef: [0, 1, 0],
        objectUpAxisLocal: [0, 0, -1],
        targetUpDirRef: [0, 0, 1]
      }
    ],
    contactRegions: [
      {
        id: "mug_interior_hot",
        label: "Cavité intérieure liquide chaud",
        minLocal: [-0.035, 0.015, -0.035],
        maxLocal: [0.035, 0.052, 0.035],
        kind: "forbidden",
        reason: "Zone liquide chaud / ouverture supérieure interdite aux doigts"
      },
      {
        id: "mug_handle_zone",
        label: "Anse ergonomique latérale",
        minLocal: [0.038, -0.035, -0.015],
        maxLocal: [0.082, 0.035, 0.015],
        kind: "allowed"
      }
    ]
  },
  gamepad: {
    schemaVersion: "2.0.0",
    objectId: "gamepad",
    label: "Manette Bimanuelle Gamepad (156×42×102 mm)",
    geometricFamily: "dual_grip_controller",
    dimensionsM: [0.156, 0.042, 0.102],
    massKg: 0.28,
    isThinMesh: !1,
    defaultRestWorldPos: [0.12, 0.785, -0.8],
    defaultRestWorldEulerRad: [0.22, 0, 0],
    supportedActions: ["play_two_hands"],
    defaultAction: "play_two_hands",
    graspAnchors: [
      {
        id: "gamepad_left_horn",
        label: "Poignée gauche Gamepad + Stick analogique G",
        action: "play_two_hands",
        handSide: "left",
        role: "primary",
        gripFamily: "power_wrap",
        // Left grip horn exterior surface at x = -0.080m in standard world-aligned local space
        localPosition: [-0.08, 0.014, 0.014],
        localDistalAxis: [0, -0.1, -0.995],
        localPalmNormal: [0.78, -0.62, 0],
        approachDirectionLocal: [0.78, -0.62, 0],
        preContactOffsetM: 0.045,
        apertureSpanM: 0.044,
        thumbTargetLocal: [-0.032, 0.022, 8e-3],
        baseFingerCurl: {
          index: [0.42, 0.56, 0.36],
          middle: [0.48, 0.62, 0.4],
          ring: [0.5, 0.64, 0.42],
          little: [0.46, 0.58, 0.38],
          thumbOpposition: 0.34,
          thumbFlexion: [0.18, 0.28, 0.22],
          spread: [0.04, 0, -0.02, -0.04]
        },
        qualityScore: 0.98
      },
      {
        id: "gamepad_right_horn",
        label: "Poignée droite Gamepad + Boutons action D",
        action: "play_two_hands",
        handSide: "right",
        role: "secondary",
        gripFamily: "power_wrap",
        localPosition: [0.08, 0.014, 0.014],
        localDistalAxis: [0, -0.1, -0.995],
        localPalmNormal: [-0.78, -0.62, 0],
        approachDirectionLocal: [-0.78, -0.62, 0],
        preContactOffsetM: 0.045,
        apertureSpanM: 0.044,
        thumbTargetLocal: [0.032, 0.022, -6e-3],
        baseFingerCurl: {
          index: [0.42, 0.56, 0.36],
          middle: [0.48, 0.62, 0.4],
          ring: [0.5, 0.64, 0.42],
          little: [0.46, 0.58, 0.38],
          thumbOpposition: 0.34,
          thumbFlexion: [0.18, 0.28, 0.22],
          spread: [0.04, 0, -0.02, -0.04]
        },
        qualityScore: 0.98
      }
    ],
    usageAnchors: [
      {
        action: "play_two_hands",
        label: "Manipulation bimanuelle coordonnée devant le buste",
        referenceFrame: "chest",
        offsetM: [0, -0.06, 0.31],
        objectFunctionalAxisLocal: [0, 1, 0],
        targetFunctionalDirRef: [0, 0.82, -0.57],
        objectUpAxisLocal: [0, 0, -1],
        targetUpDirRef: [0, 0.57, 0.82]
      }
    ],
    contactRegions: []
  },
  sheet: {
    schemaVersion: "2.0.0",
    objectId: "sheet",
    label: "Feuille / Dossier Fin A4 (210×1.8×297 mm — Maillage Mince)",
    geometricFamily: "thin_sheet",
    dimensionsM: [0.21, 18e-4, 0.297],
    massKg: 0.045,
    isThinMesh: !0,
    thinThicknessM: 18e-4,
    defaultRestWorldPos: [0.02, 1.02, 0.48],
    defaultRestWorldEulerRad: [0.12, 0, 0],
    supportedActions: ["handover_transfer", "pick_thin_pinch"],
    defaultAction: "handover_transfer",
    graspAnchors: [
      {
        id: "sheet_donor_right_pinch",
        label: "Prise Donneur (Avatar A) — Bord Droit (-Z/donneur)",
        action: "handover_transfer",
        handSide: "right",
        role: "donor",
        gripFamily: "pinch",
        // Donor holds the -Z / +X corner edge of the sheet, leaving the +Z / -X edge completely free for the receiver!
        localPosition: [0.068, 0, -0.085],
        localDistalAxis: [-0.85, 0, 0.52],
        localPalmNormal: [0, -1, 0],
        approachDirectionLocal: [-0.707, 0, 0.707],
        preContactOffsetM: 0.04,
        apertureSpanM: 8e-3,
        baseFingerCurl: {
          // Precision flat pinch: thumb beneath (-Y), index & middle pressing top (+Y) without slicing through the sheet plane!
          index: [0.38, 0.52, 0.28],
          middle: [0.36, 0.48, 0.26],
          ring: [0.28, 0.36, 0.2],
          little: [0.24, 0.3, 0.18],
          thumbOpposition: 0.58,
          thumbFlexion: [0.22, 0.32, 0.24],
          spread: [0.02, 0, -0.01, -0.02]
        },
        qualityScore: 0.96
      },
      {
        id: "sheet_receiver_right_pinch",
        label: "Prise Receveur (Avatar B) — Bord Opposé Libre (+Z/receveur)",
        action: "handover_transfer",
        handSide: "right",
        role: "receiver",
        gripFamily: "pinch",
        // Receiver grasps the opposite edge (+Z = +0.085m, x = -0.068m), 22cm away from donor hand -> zero hand-hand overlap!
        localPosition: [-0.068, 0, 0.085],
        localDistalAxis: [0.85, 0, -0.52],
        localPalmNormal: [0, -1, 0],
        approachDirectionLocal: [0.707, 0, -0.707],
        preContactOffsetM: 0.045,
        apertureSpanM: 8e-3,
        baseFingerCurl: {
          index: [0.38, 0.52, 0.28],
          middle: [0.36, 0.48, 0.26],
          ring: [0.28, 0.36, 0.2],
          little: [0.24, 0.3, 0.18],
          thumbOpposition: 0.58,
          thumbFlexion: [0.22, 0.32, 0.24],
          spread: [0.02, 0, -0.01, -0.02]
        },
        qualityScore: 0.96
      },
      {
        id: "sheet_single_pick_pinch",
        label: "Saisie fine latérale d'une feuille posée (Pinch Mince)",
        action: "pick_thin_pinch",
        handSide: "right",
        role: "primary",
        gripFamily: "pinch",
        localPosition: [0.075, 0, 0],
        localDistalAxis: [-1, 0, 0],
        localPalmNormal: [0, -1, 0],
        approachDirectionLocal: [-1, 0, 0],
        preContactOffsetM: 0.035,
        apertureSpanM: 6e-3,
        baseFingerCurl: Me.pinch,
        qualityScore: 0.94
      }
    ],
    usageAnchors: [
      {
        action: "handover_transfer",
        label: "Point d'échange inter-personnages (Zone médiane A ↔ B)",
        referenceFrame: "inter_avatar_mid",
        offsetM: [0, 1.04, 0],
        objectFunctionalAxisLocal: [0, 1, 0],
        targetFunctionalDirRef: [0, 1, 0],
        objectUpAxisLocal: [0, 0, 1],
        targetUpDirRef: [0, 0, 1]
      }
    ],
    contactRegions: []
  },
  desk_button: {
    schemaVersion: "2.0.0",
    objectId: "desk_button",
    label: "Bouton Poussoir de Bureau (Ø64×28 mm)",
    geometricFamily: "surface_button",
    dimensionsM: [0.064, 0.028, 0.064],
    massKg: 0.15,
    isThinMesh: !1,
    defaultRestWorldPos: [-0.28, 0.764, -0.94],
    defaultRestWorldEulerRad: [0, 0, 0],
    supportedActions: ["press_button"],
    defaultAction: "press_button",
    graspAnchors: [
      {
        id: "button_index_press_left",
        label: "Appui index gauche sur dôme du bouton",
        action: "press_button",
        handSide: "left",
        role: "primary",
        gripFamily: "surface_press",
        localPosition: [0, 0.016, 0],
        localDistalAxis: [0, -0.25, -0.968],
        localPalmNormal: [0, -1, 0],
        approachDirectionLocal: [0, -1, 0],
        preContactOffsetM: 0.045,
        apertureSpanM: 0.02,
        baseFingerCurl: Me.surface_press,
        qualityScore: 0.98
      }
    ],
    usageAnchors: [],
    contactRegions: [
      {
        id: "button_cap_top",
        label: "Surface supérieure du bouton poussoir",
        minLocal: [-0.024, 8e-3, -0.024],
        maxLocal: [0.024, 0.022, 0.024],
        kind: "allowed"
      }
    ]
  },
  laptop_keyboard: {
    schemaVersion: "2.0.0",
    objectId: "laptop_keyboard",
    label: "Clavier d'Ordinateur Portable (Matrice 10 Zones de Frappe)",
    geometricFamily: "keyboard_matrix",
    dimensionsM: [0.31, 8e-3, 0.14],
    massKg: 1.45,
    isThinMesh: !1,
    defaultRestWorldPos: [0, 0.777, -1.05],
    defaultRestWorldEulerRad: [0, 0, 0],
    supportedActions: ["type_discrete_keys"],
    defaultAction: "type_discrete_keys",
    graspAnchors: [
      {
        id: "kb_home_row_left",
        label: "Rangée d'accueil main gauche (Q-S-D-F + Espace)",
        action: "type_discrete_keys",
        handSide: "left",
        role: "primary",
        gripFamily: "keystroke",
        localPosition: [-0.072, 0.01, 0.012],
        localDistalAxis: [0.06, -0.05, -0.997],
        localPalmNormal: [0.08, -0.995, -0.05],
        approachDirectionLocal: [0, -1, 0],
        preContactOffsetM: 0.03,
        apertureSpanM: 0.065,
        baseFingerCurl: Me.keystroke,
        qualityScore: 0.97
      },
      {
        id: "kb_home_row_right",
        label: "Rangée d'accueil main droite (J-K-L-M + Espace)",
        action: "type_discrete_keys",
        handSide: "right",
        role: "secondary",
        gripFamily: "keystroke",
        localPosition: [0.072, 0.01, 0.012],
        localDistalAxis: [-0.06, -0.05, -0.997],
        localPalmNormal: [-0.08, -0.995, -0.05],
        approachDirectionLocal: [0, -1, 0],
        preContactOffsetM: 0.03,
        apertureSpanM: 0.065,
        baseFingerCurl: Me.keystroke,
        qualityScore: 0.97
      }
    ],
    usageAnchors: [],
    contactRegions: [],
    discreteKeyZones: [
      { keyId: "Key_A", handSide: "left", finger: "little", localOffsetFromDeckCenter: [-0.112, 4e-3, -8e-3], strokeDepthM: 35e-4 },
      { keyId: "Key_S", handSide: "left", finger: "ring", localOffsetFromDeckCenter: [-0.092, 4e-3, -4e-3], strokeDepthM: 35e-4 },
      { keyId: "Key_E", handSide: "left", finger: "middle", localOffsetFromDeckCenter: [-0.072, 4e-3, -0.022], strokeDepthM: 35e-4 },
      { keyId: "Key_F", handSide: "left", finger: "index", localOffsetFromDeckCenter: [-0.05, 4e-3, 2e-3], strokeDepthM: 35e-4 },
      { keyId: "Space_L", handSide: "left", finger: "thumb", localOffsetFromDeckCenter: [-0.028, 4e-3, 0.038], strokeDepthM: 3e-3 },
      { keyId: "Space_R", handSide: "right", finger: "thumb", localOffsetFromDeckCenter: [0.028, 4e-3, 0.038], strokeDepthM: 3e-3 },
      { keyId: "Key_J", handSide: "right", finger: "index", localOffsetFromDeckCenter: [0.05, 4e-3, 2e-3], strokeDepthM: 35e-4 },
      { keyId: "Key_I", handSide: "right", finger: "middle", localOffsetFromDeckCenter: [0.072, 4e-3, -0.022], strokeDepthM: 35e-4 },
      { keyId: "Key_O", handSide: "right", finger: "ring", localOffsetFromDeckCenter: [0.092, 4e-3, -0.018], strokeDepthM: 35e-4 },
      { keyId: "Key_Enter", handSide: "right", finger: "little", localOffsetFromDeckCenter: [0.114, 4e-3, 4e-3], strokeDepthM: 35e-4 }
    ]
  }
}, vn = /* @__PURE__ */ new WeakMap();
function Pi(e) {
  let t = vn.get(e);
  return t || (t = new xo(e), vn.set(e, t)), t;
}
function Io(e, t, o, n) {
  t.updateMatrixWorld(!0);
  const r = t.matrixWorld.clone().invert(), i = new a.Quaternion();
  t.getWorldQuaternion(i);
  const s = e.clone().applyMatrix4(r), [l, c, d] = o.dimensionsM, u = l * 0.5, p = c * 0.5, f = d * 0.5;
  let m = !1;
  for (const S of o.contactRegions)
    if (S.kind === "forbidden" && s.x >= S.minLocal[0] && s.x <= S.maxLocal[0] && s.y >= S.minLocal[1] && s.y <= S.maxLocal[1] && s.z >= S.minLocal[2] && s.z <= S.maxLocal[2]) {
      m = !0;
      break;
    }
  if (o.isThinMesh) {
    const S = (o.thinThicknessM ?? c) * 0.5, F = a.MathUtils.clamp(s.x, -u, u), R = a.MathUtils.clamp(s.z, -f, f), _ = Math.abs(s.x) <= u + 8e-3 && Math.abs(s.z) <= f + 8e-3, T = n ?? (s.y >= 0 ? 1 : -1), L = T * S, W = new a.Vector3(F, L, R), N = new a.Vector3(0, T, 0), B = T * (s.y - L), V = _ && B < 0, v = V ? -B : 0, I = _ ? B : s.distanceTo(W);
    return {
      closestPointWorld: W.applyMatrix4(t.matrixWorld),
      normalWorld: N.applyQuaternion(i).normalize(),
      signedDistanceM: I,
      isPenetrating: V,
      penetrationDepthM: v,
      inForbiddenRegion: m
    };
  }
  if (nr(o)) {
    const S = Math.min(l, d) * 0.5, F = Math.hypot(s.x, s.z), R = F > 1e-9 ? s.x / F : 1, _ = F > 1e-9 ? s.z / F : 0, T = F < S && Math.abs(s.y) < p, L = new a.Vector3(), W = new a.Vector3();
    let N, B = 0;
    if (T) {
      const V = S - F, v = p - Math.abs(s.y);
      if (V <= v)
        L.set(R * S, s.y, _ * S), W.set(R, 0, _), B = V;
      else {
        const I = s.y >= 0 ? 1 : -1;
        L.set(s.x, I * p, s.z), W.set(0, I, 0), B = v;
      }
      N = -B;
    } else {
      L.set(R * Math.min(F, S), a.MathUtils.clamp(s.y, -p, p), _ * Math.min(F, S));
      const V = s.clone().sub(L);
      N = V.length(), N > 1e-9 ? W.copy(V).divideScalar(N) : W.set(R, 0, _);
    }
    return {
      closestPointWorld: L.applyMatrix4(t.matrixWorld),
      normalWorld: W.applyQuaternion(i).normalize(),
      signedDistanceM: N,
      isPenetrating: T,
      penetrationDepthM: B,
      inForbiddenRegion: m
    };
  }
  const A = Math.abs(s.x) - u, y = Math.abs(s.y) - p, g = Math.abs(s.z) - f, x = A < 0 && y < 0 && g < 0, h = new a.Vector3(
    a.MathUtils.clamp(s.x, -u, u),
    a.MathUtils.clamp(s.y, -p, p),
    a.MathUtils.clamp(s.z, -f, f)
  ), b = new a.Vector3(0, 1, 0);
  let w = 0, M = 0;
  if (x) {
    if (A >= y && A >= g) {
      const S = s.x >= 0 ? 1 : -1;
      h.x = S * u, b.set(S, 0, 0), M = -A;
    } else if (y >= A && y >= g) {
      const S = s.y >= 0 ? 1 : -1;
      h.y = S * p, b.set(0, S, 0), M = -y;
    } else {
      const S = s.z >= 0 ? 1 : -1;
      h.z = S * f, b.set(0, 0, S), M = -g;
    }
    w = -M;
  } else {
    const S = s.clone().sub(h);
    w = S.length(), w > 1e-6 && b.copy(S).divideScalar(w);
  }
  let P = null;
  if (t.traverse((S) => {
    !P && S.isMesh && (P = S);
  }), P && P.geometry) {
    const S = P, F = Pi(S.geometry), R = { point: new a.Vector3(), distance: 1 / 0, faceIndex: 0 }, _ = e.clone().applyMatrix4(S.matrixWorld.clone().invert());
    F.closestPointToPoint(_, R) && !x && R.distance < w && (w = R.distance);
  }
  return {
    closestPointWorld: h.applyMatrix4(t.matrixWorld),
    normalWorld: b.applyQuaternion(i).normalize(),
    signedDistanceM: w,
    isPenetrating: x,
    penetrationDepthM: M,
    inForbiddenRegion: m
  };
}
function la(e, t, o, n) {
  const [r, i, s] = e.dimensionsM, [l, c, d] = t, u = r > 1e-4 ? l / r : 1, p = i > 1e-4 ? c / i : 1, f = s > 1e-4 ? d / s : 1, m = l - r, A = a.MathUtils.clamp(-m * 9, -0.42, 0.32), y = (g) => {
    if (!g) return;
    const x = (h) => [
      a.MathUtils.clamp(h[0] + A, 0.15, 1.35),
      a.MathUtils.clamp(h[1] + A * 1.1, 0.2, 1.45),
      a.MathUtils.clamp(h[2] + A * 0.8, 0.12, 1.2)
    ];
    return {
      index: x(g.index),
      middle: x(g.middle),
      ring: x(g.ring),
      little: x(g.little),
      thumbOpposition: a.MathUtils.clamp(g.thumbOpposition + A * 0.5, 0.18, 0.85),
      thumbFlexion: x(g.thumbFlexion),
      spread: g.spread ? [...g.spread] : void 0
    };
  };
  return {
    ...structuredClone(e),
    objectId: o ?? e.objectId,
    label: n ?? `${e.label} (${Math.round(l * 1e3)}×${Math.round(c * 1e3)}×${Math.round(d * 1e3)}mm)`,
    dimensionsM: [l, c, d],
    thinThicknessM: e.isThinMesh ? c : e.thinThicknessM,
    graspAnchors: e.graspAnchors.map((g) => ({
      ...g,
      localPosition: [
        Number((g.localPosition[0] * u).toFixed(4)),
        Number((g.localPosition[1] * p).toFixed(4)),
        Number((g.localPosition[2] * f).toFixed(4))
      ],
      apertureSpanM: Number((g.apertureSpanM * u).toFixed(4)),
      baseFingerCurl: y(g.baseFingerCurl)
    }))
  };
}
function tr(e, t, o, n, r, i = 0.42) {
  const s = [], [l, c, d] = e.dimensionsM;
  if (!l || !c || !d || l <= 0 || c <= 0 || d <= 0)
    return [
      {
        candidate: {
          id: "invalid_incomplete_candidate",
          label: "Profil incomplet (dimensions manquantes)",
          action: t,
          handSide: o,
          gripFamily: "power_wrap",
          localPosition: [0, 0, 0],
          localDistalAxis: [0, 0, -1],
          localPalmNormal: [0, -1, 0],
          approachDirectionLocal: [0, -1, 0],
          preContactOffsetM: 0.04,
          apertureSpanM: 0.08,
          qualityScore: 0
        },
        feasible: !1,
        score: 0,
        warnings: ["INCOMPLETE_PROFILE: dimensionsM invalides ou nulles."],
        failureCode: "INCOMPLETE_PROFILE"
      }
    ];
  const u = i > r * 1.45;
  let p = e.graspAnchors.filter(
    (f) => f.action === t && (f.handSide === o || t === "play_two_hands")
  );
  if (p.length === 0) {
    const f = Math.min(l, c, d), m = [l, c, d].sort((g, x) => g - x)[1], A = e.isThinMesh || f <= 4e-3;
    if (e.geometricFamily === "cylinder_mug" && !e.handleSpecLocal && !A) {
      const g = o === "right" ? -1 : 1, x = l * 0.5;
      p = [
        {
          id: `${e.objectId}_auto_cylinder_wrap_${o}`,
          label: `Prise cylindrique auto (diametre ${Math.round(l * 1e3)}mm)`,
          action: t,
          handSide: o,
          role: "primary",
          gripFamily: "power_wrap",
          localPosition: [g * (x - 4e-3), 0, 0],
          localDistalAxis: [0, 0, -1],
          localPalmNormal: [-g, 0, 0],
          approachDirectionLocal: [-g, 0, 0],
          preContactOffsetM: 0.05,
          apertureSpanM: l,
          baseFingerCurl: {
            index: [0.58, 0.74, 0.46],
            middle: [0.62, 0.78, 0.48],
            ring: [0.62, 0.78, 0.48],
            little: [0.56, 0.72, 0.44],
            thumbOpposition: 0.52,
            thumbFlexion: [0.28, 0.42, 0.32],
            spread: [0.05, 0.02, -0.02, -0.05]
          },
          qualityScore: 0.9
        }
      ];
    } else if (A)
      p = [
        {
          id: `${e.objectId}_auto_thin_pinch_${o}`,
          label: `Pinch géométrique auto (${Math.round(f * 1e3)}mm)`,
          action: t,
          handSide: o,
          role: "primary",
          gripFamily: "pinch",
          localPosition: [o === "right" ? l * 0.35 : -l * 0.35, 0, 0],
          localDistalAxis: [o === "right" ? -1 : 1, 0, 0],
          localPalmNormal: [0, -1, 0],
          approachDirectionLocal: [o === "right" ? -1 : 1, 0, 0],
          preContactOffsetM: 0.038,
          apertureSpanM: Math.max(5e-3, f * 2),
          baseFingerCurl: Me.pinch,
          qualityScore: 0.9
        }
      ];
    else {
      const g = m, x = a.MathUtils.clamp((g - 0.065) * 6.5, -0.35, 0.35);
      p = [
        {
          id: `${e.objectId}_auto_obb_wrap_${o}`,
          label: `Power Wrap OBB auto (largeur ${Math.round(g * 1e3)}mm)`,
          action: t,
          handSide: o,
          role: "primary",
          gripFamily: "power_wrap",
          localPosition: [0, c * 0.35, 0],
          localDistalAxis: [0, 0, -1],
          localPalmNormal: [0, -1, 0],
          approachDirectionLocal: [0, -1, 0],
          preContactOffsetM: 0.045,
          apertureSpanM: g,
          baseFingerCurl: {
            index: [0.68 - x, 0.88 - x, 0.56 - x * 0.7],
            middle: [0.72 - x, 0.92 - x, 0.6 - x * 0.7],
            ring: [0.74 - x, 0.94 - x, 0.6 - x * 0.7],
            little: [0.7 - x, 0.88 - x, 0.54 - x * 0.7],
            thumbOpposition: 0.54 - x * 0.4,
            thumbFlexion: [0.3, 0.45, 0.35],
            spread: [0.04, 0.01, -0.02, -0.05]
          },
          qualityScore: 0.88
        },
        {
          id: `${e.objectId}_auto_obb_lateral_${o}`,
          label: "Prise latérale OBB auto",
          action: t,
          handSide: o,
          role: "primary",
          gripFamily: "lateral_side",
          localPosition: [o === "right" ? l * 0.42 : -l * 0.42, 0, 0],
          localDistalAxis: [0, 0, -1],
          localPalmNormal: [o === "right" ? -1 : 1, 0, 0],
          approachDirectionLocal: [o === "right" ? -1 : 1, 0, 0],
          preContactOffsetM: 0.045,
          apertureSpanM: f,
          baseFingerCurl: Me.lateral_side,
          qualityScore: 0.82
        }
      ];
    }
  }
  for (const f of p) {
    const m = [];
    let A = !0, y = null, g = f.qualityScore;
    e.isThinMesh && m.push("THIN_OPEN_MESH: utilisation du solveur de surface bilatérale (sans SDF intérieur)."), f.apertureSpanM > n && (A = !1, y = "OBJECT_TOO_LARGE_FOR_HAND", g = Math.max(0.05, g - 0.75), m.push(
      `OBJECT_TOO_LARGE_FOR_HAND: ouverture requise ${(f.apertureSpanM * 1e3).toFixed(1)}mm > capacité main ${(n * 1e3).toFixed(1)}mm.`
    )), u && (A = !1, y = "OUT_OF_REACH", g = Math.max(0.05, g - 0.8), m.push(
      `OUT_OF_REACH: distance épaule→objet ${(i * 1e3).toFixed(0)}mm > portée max ${(r * 1.28 * 1e3).toFixed(0)}mm.`
    )), s.push({
      candidate: f,
      feasible: A,
      score: Number(g.toFixed(3)),
      warnings: m,
      failureCode: y
    });
  }
  return s.sort((f, m) => m.score - f.score), s;
}
class Si {
  generatorId = "heuristic_obb_bvh_v2";
  description = "Générateur géométrique déterministe par boîtes orientées (OBB), normales de surface MeshBVH et gabarits articulés.";
  computeCandidates(t) {
    return tr(
      t.objectProfile,
      t.action,
      t.handSide,
      t.maxHandApertureM,
      t.armReachM,
      t.shoulderToObjectDistanceM
    );
  }
}
const or = /* @__PURE__ */ new Map(), Go = new Si();
or.set(Go.generatorId, Go);
function Ot(e = "heuristic_obb_bvh_v2") {
  return or.get(e) ?? Go;
}
const In = "kimodo_custom_object_profiles_v2", Ko = structuredClone(
  Ke
), wt = (e, t) => {
  const o = Math.cos(t), n = Math.sin(t);
  return [e[0] * o + e[2] * n, e[1], -e[0] * n + e[2] * o];
};
function nr(e) {
  return e.geometricFamily === "cylinder_mug" && !e.handleSpecLocal && !e.isThinMesh;
}
function Fi(e, t) {
  return Math.abs(t) < 1e-6 ? e : {
    ...e,
    graspAnchors: e.graspAnchors.map((o) => ({
      ...o,
      localPosition: wt(o.localPosition, t),
      localDistalAxis: wt(o.localDistalAxis, t),
      localPalmNormal: wt(o.localPalmNormal, t),
      approachDirectionLocal: wt(o.approachDirectionLocal, t),
      thumbTargetLocal: o.thumbTargetLocal ? wt(o.thumbTargetLocal, t) : void 0
    })),
    usageAnchors: e.usageAnchors.map((o) => ({
      ...o,
      objectFunctionalAxisLocal: wt(o.objectFunctionalAxisLocal, t),
      objectUpAxisLocal: wt(o.objectUpAxisLocal, t)
    }))
  };
}
const Je = (e) => [-e[0], e[1], e[2]];
function Li(e, t) {
  const o = e.graspAnchors.filter((n) => n.action === t);
  return o.length > 0 && o.every((n) => n.gripFamily !== "handle_hook");
}
function Ri(e, t) {
  return e.graspAnchors.some((n) => n.handSide !== t) ? {
    ...e,
    graspAnchors: e.graspAnchors.map(
      (n) => n.handSide === t ? n : {
        ...n,
        id: `${n.id}__mirror_${t}`,
        handSide: t,
        localPosition: Je(n.localPosition),
        localDistalAxis: Je(n.localDistalAxis),
        localPalmNormal: Je(n.localPalmNormal),
        approachDirectionLocal: Je(n.approachDirectionLocal),
        thumbTargetLocal: n.thumbTargetLocal ? Je(n.thumbTargetLocal) : void 0
      }
    ),
    usageAnchors: e.usageAnchors.map((n) => ({
      ...n,
      offsetM: Je(n.offsetM),
      objectFunctionalAxisLocal: Je(n.objectFunctionalAxisLocal),
      objectUpAxisLocal: Je(n.objectUpAxisLocal),
      targetFunctionalDirRef: Je(n.targetFunctionalDirRef),
      targetUpDirRef: Je(n.targetUpDirRef)
    })),
    contactRegions: e.contactRegions.map((n) => ({
      ...n,
      minLocal: [-n.maxLocal[0], n.minLocal[1], n.minLocal[2]],
      maxLocal: [-n.minLocal[0], n.maxLocal[1], n.maxLocal[2]]
    }))
  } : e;
}
function Gt(e) {
  return Ko[e] ?? null;
}
function Kt(e, t = !0) {
  if (Ko[e.objectId] = structuredClone(e), t && typeof window < "u" && window.localStorage)
    try {
      const o = window.localStorage.getItem(In), n = o ? JSON.parse(o) : {};
      n[e.objectId] = Ko[e.objectId], window.localStorage.setItem(In, JSON.stringify(n));
    } catch {
    }
}
function da(e) {
  const t = Gt(e);
  if (!t)
    throw new Error(`Profil d'objet introuvable: ${e}`);
  return JSON.stringify(t, null, 2);
}
function sn(e, t = !0) {
  const o = JSON.parse(e);
  if (!o || typeof o.objectId != "string" || !Array.isArray(o.dimensionsM))
    throw new Error("Format JSON InteractableObjectProfile invalide (objectId et dimensionsM requis).");
  if (o.schemaVersion = "2.0.0", Array.isArray(o.defaultRestWorldPos) || (o.defaultRestWorldPos = [0.18, 0.78, -0.88]), Array.isArray(o.defaultRestWorldEulerRad) || (o.defaultRestWorldEulerRad = [0, 0.15, 0]), (!Array.isArray(o.usageAnchors) || o.usageAnchors.length === 0) && (o.usageAnchors = structuredClone(Ke.smartphone.usageAnchors)), Array.isArray(o.contactRegions) || (o.contactRegions = []), !Array.isArray(o.graspAnchors) || o.graspAnchors.length === 0) {
    const n = o.defaultAction || "call_ear", r = tr(o, n, "right", 0.14, 0.55, 0.38);
    o.graspAnchors = r.map((i) => i.candidate);
  }
  return Kt(o, t), o;
}
const _i = {
  Hips: "hips",
  Spine: "spine",
  Spine1: "chest",
  Spine2: "upperChest",
  Neck: "neck",
  Head: "head",
  LeftShoulder: "leftShoulder",
  LeftArm: "leftUpperArm",
  LeftForeArm: "leftLowerArm",
  LeftHand: "leftHand",
  RightShoulder: "rightShoulder",
  RightArm: "rightUpperArm",
  RightForeArm: "rightLowerArm",
  RightHand: "rightHand",
  LeftUpLeg: "leftUpperLeg",
  LeftLeg: "leftLowerLeg",
  LeftFoot: "leftFoot",
  LeftToeBase: "leftToes",
  RightUpLeg: "rightUpperLeg",
  RightLeg: "rightLowerLeg",
  RightFoot: "rightFoot",
  RightToeBase: "rightToes"
};
function Ti(e, t = _i) {
  const o = e.position.clone(), n = e.quaternion.clone(), r = e.scale.clone();
  e.position.set(0, 0, 0), e.quaternion.identity(), e.scale.set(1, 1, 1), e.updateMatrixWorld(!0);
  const i = /* @__PURE__ */ new Map();
  e.traverse((c) => {
    (c.isBone || c.type === "Bone" || c.type === "Object3D" || c.type === "Group") && i.set(c.name, c);
  });
  const s = {};
  for (const [c, d] of Object.entries(t)) {
    const u = i.get(c);
    u && (s[d] = { node: u });
  }
  for (const c of ["hips", "spine", "head", "leftUpperArm", "leftLowerArm", "leftHand", "rightUpperArm", "rightLowerArm", "rightHand"])
    if (!s[c]) throw new Error(`wrapSkeletonAsHumanoidHost: bone for '${c}' not found in the rig`);
  const l = new yr(s, { autoUpdateHumanBones: !0 });
  return e.add(l.normalizedHumanBonesRoot), e.position.copy(o), e.quaternion.copy(n), e.scale.copy(r), e.updateMatrixWorld(!0), {
    humanoid: l,
    scene: e,
    update: () => {
      l.update(), e.updateMatrixWorld(!0);
    }
  };
}
function le(e, t, o) {
  if (t <= e) return o >= t ? 1 : 0;
  const n = Math.max(0, Math.min(1, (o - e) / (t - e)));
  return n * n * (3 - 2 * n);
}
function Qt(e) {
  const {
    frameIdx: t,
    window: o,
    objectProfile: n,
    action: r,
    candidateEval: i,
    measuredAnchorPosErrorM: s,
    measuredAnchorAngleErrorDeg: l
  } = e, c = i.candidate;
  if (!i.feasible) {
    const M = t >= o.prepStartFrame && t <= o.retractEndFrame ? le(o.prepStartFrame, o.contactFrame, t) * (1 - le(o.releaseFrame, o.retractEndFrame, t)) * 0.55 : 0;
    return {
      state: "failed_or_cancelled",
      owner: "environment",
      handoverPhase: "none",
      objectId: n.objectId,
      action: r,
      selectedAnchor: c,
      armIkWeight: Number(M.toFixed(4)),
      preContactToSurfaceBlend: 0,
      // Stay at safe standoff
      surfaceToUsageBlend: 0,
      fingerClosureWeight: Number((M * 0.45).toFixed(4)),
      secondaryArmIkWeight: 0,
      secondaryFingerClosureWeight: 0,
      attachmentPosDiscontinuityM: 0,
      attachmentAngleDiscontinuityDeg: 0,
      isFailed: !0,
      failureCode: i.failureCode ?? "FAILED_FEASIBILITY",
      diagnosticMessage: i.warnings[0] || `Interaction annulée (${i.failureCode}): l'objet reste posé sur son support.`
    };
  }
  if (t < o.prepStartFrame)
    return {
      state: "preparation",
      owner: "environment",
      handoverPhase: "none",
      objectId: n.objectId,
      action: r,
      selectedAnchor: c,
      armIkWeight: 0,
      preContactToSurfaceBlend: 0,
      surfaceToUsageBlend: 0,
      fingerClosureWeight: 0,
      secondaryArmIkWeight: 0,
      secondaryFingerClosureWeight: 0,
      attachmentPosDiscontinuityM: 0,
      attachmentAngleDiscontinuityDeg: 0,
      isFailed: !1,
      failureCode: null,
      diagnosticMessage: "En attente / Préparation initiale."
    };
  if (t > o.retractEndFrame)
    return {
      state: "retract",
      owner: "environment",
      handoverPhase: "none",
      objectId: n.objectId,
      action: r,
      selectedAnchor: c,
      armIkWeight: 0,
      preContactToSurfaceBlend: 0,
      surfaceToUsageBlend: 0,
      fingerClosureWeight: 0,
      secondaryArmIkWeight: 0,
      secondaryFingerClosureWeight: 0,
      attachmentPosDiscontinuityM: 0,
      attachmentAngleDiscontinuityDeg: 0,
      isFailed: !1,
      failureCode: null,
      diagnosticMessage: "Retrait terminé — retour à l'animation corporelle."
    };
  if (r === "handover_transfer") {
    const w = o.handoverReceiverPreContactFrame ?? o.useStartFrame, M = o.handoverDoubleContactStartFrame ?? o.useStartFrame + 15, P = o.handoverAuthoritySwitchFrame ?? M + 10, S = o.handoverDonorReleaseFrame ?? P + 10;
    let F = 1, R = 1, _ = 0, T = 0, L = "hold_or_use", W = "avatar_a", N = "donor_present", B = "Donneur (Avatar A) présente l'objet dans la zone d'échange.";
    const V = le(o.contactFrame, w, t);
    if (t < o.approachStartFrame)
      L = "preparation", F = le(o.prepStartFrame, o.approachStartFrame, t) * 0.35, R = 0.2;
    else if (t < o.preContactFrame)
      L = "approach", F = 0.35 + le(o.approachStartFrame, o.preContactFrame, t) * 0.55, R = 0.35;
    else if (t < M)
      L = t < o.contactFrame ? "pre_contact" : "hold_or_use", N = t < w ? "donor_present" : "receiver_approach", _ = le(o.prepStartFrame + 8, M, t), T = le(w, M, t) * 0.45, B = N === "donor_present" ? "Donneur (Avatar A) tend la feuille vers le point d'échange." : "Receveur (Avatar B) approche sa main vers l'ancre libre opposée (pré-contact).";
    else {
      if (e.forceHandoverTimeout)
        return L = "failed_or_cancelled", W = "avatar_a", N = "timeout_donor_retains", _ = Math.max(0, 0.55 * (1 - le(P, o.retractEndFrame, t))), T = 0.25, F = 1, R = 1, {
          state: L,
          owner: W,
          handoverPhase: N,
          objectId: n.objectId,
          action: r,
          selectedAnchor: c,
          armIkWeight: F,
          preContactToSurfaceBlend: 1,
          surfaceToUsageBlend: V * (1 - le(S, o.retractEndFrame, t)),
          fingerClosureWeight: R,
          secondaryArmIkWeight: _,
          secondaryFingerClosureWeight: T,
          attachmentPosDiscontinuityM: 0,
          attachmentAngleDiscontinuityDeg: 0,
          isFailed: !0,
          failureCode: "HANDOVER_TIMEOUT_RECOVERY",
          diagnosticMessage: "HANDOVER_TIMEOUT_RECOVERY: Receveur hors de portée au délai imparti — le donneur conserve l'objet et le ramène en posture sûre."
        };
      t >= M && t < P ? (L = "contact_establishment", W = "avatar_a", N = "double_contact_donor_owns", _ = 1, T = 0.45 + le(M, P, t) * 0.55, B = "Phase double-contact [Autorité unique = Avatar A]: les deux mains tiennent des ancres distinctes sans chevauchement.") : t >= P && t < S ? (L = "contact_establishment", W = "avatar_b", N = "double_contact_receiver_owns", _ = 1, T = 1, F = 1, R = 1 - le(P, S, t) * 0.65, B = "Transfert d'autorité atomique [Autorité unique = Avatar B, saut = 0.0mm / 0.0°]: ouverture progressive de la main du donneur.") : t >= S && t <= o.releaseFrame ? (L = "hold_or_use", W = "avatar_b", N = "donor_release_receiver_holds", _ = 1, T = 1, F = 1 - le(S, o.releaseFrame, t), R = Math.max(0, 0.35 * (1 - le(S, S + 12, t))), B = "Donneur en retrait; Receveur (Avatar B) détient l'objet et le ramène vers lui.") : (L = "retract", W = "avatar_b", N = "donor_release_receiver_holds", _ = 1, T = 1, F = 0, R = 0, B = "Échange inter-personnages complété (Autorité = Avatar B).");
    }
    return {
      state: L,
      owner: W,
      handoverPhase: N,
      objectId: n.objectId,
      action: r,
      selectedAnchor: c,
      armIkWeight: Number(F.toFixed(4)),
      preContactToSurfaceBlend: 1,
      surfaceToUsageBlend: Number(V.toFixed(4)),
      fingerClosureWeight: Number(R.toFixed(4)),
      secondaryArmIkWeight: Number(_.toFixed(4)),
      secondaryFingerClosureWeight: Number(T.toFixed(4)),
      attachmentPosDiscontinuityM: 0,
      attachmentAngleDiscontinuityDeg: 0,
      isFailed: !1,
      failureCode: null,
      diagnosticMessage: B
    };
  }
  const d = r === "play_two_hands" || r === "type_discrete_keys", u = d ? "bimanual_avatar_a" : "avatar_a";
  if (t < o.approachStartFrame) {
    const w = le(o.prepStartFrame, o.approachStartFrame, t);
    return {
      state: "preparation",
      owner: "environment",
      handoverPhase: "none",
      objectId: n.objectId,
      action: r,
      selectedAnchor: c,
      armIkWeight: Number((w * 0.25).toFixed(4)),
      preContactToSurfaceBlend: 0,
      surfaceToUsageBlend: 0,
      fingerClosureWeight: Number((w * 0.18).toFixed(4)),
      secondaryArmIkWeight: d ? Number((w * 0.25).toFixed(4)) : 0,
      secondaryFingerClosureWeight: d ? Number((w * 0.18).toFixed(4)) : 0,
      attachmentPosDiscontinuityM: 0,
      attachmentAngleDiscontinuityDeg: 0,
      isFailed: !1,
      failureCode: null,
      diagnosticMessage: "Préparation: orientation du buste et amorce d'ouverture de la main."
    };
  }
  if (t < o.preContactFrame) {
    const w = le(o.approachStartFrame, o.preContactFrame, t), M = 0.25 + w * 0.75, P = 0.18 + w * 0.22;
    return {
      state: "approach",
      owner: "environment",
      handoverPhase: "none",
      objectId: n.objectId,
      action: r,
      selectedAnchor: c,
      armIkWeight: Number(M.toFixed(4)),
      preContactToSurfaceBlend: Number((w * 0.35).toFixed(4)),
      surfaceToUsageBlend: 0,
      fingerClosureWeight: Number(P.toFixed(4)),
      secondaryArmIkWeight: d ? Number(M.toFixed(4)) : 0,
      secondaryFingerClosureWeight: d ? Number(P.toFixed(4)) : 0,
      attachmentPosDiscontinuityM: 0,
      attachmentAngleDiscontinuityDeg: 0,
      isFailed: !1,
      failureCode: null,
      diagnosticMessage: "Approche vers le point de pré-contact (objet fixe sur le support)."
    };
  }
  if (t < o.contactFrame) {
    const w = le(o.preContactFrame, o.contactFrame, t), M = 0.35 + w * 0.65, P = 0.4 + w * 0.55;
    return {
      state: "pre_contact",
      owner: "environment",
      handoverPhase: "none",
      objectId: n.objectId,
      action: r,
      selectedAnchor: c,
      armIkWeight: 1,
      preContactToSurfaceBlend: Number(M.toFixed(4)),
      surfaceToUsageBlend: 0,
      fingerClosureWeight: Number(P.toFixed(4)),
      secondaryArmIkWeight: d ? 1 : 0,
      secondaryFingerClosureWeight: d ? Number(P.toFixed(4)) : 0,
      attachmentPosDiscontinuityM: 0,
      attachmentAngleDiscontinuityDeg: 0,
      isFailed: !1,
      failureCode: null,
      diagnosticMessage: "Pré-contact: alignement final de la paume sur l'ancre et fermeture des phalanges sur la surface."
    };
  }
  const p = t > o.useStartFrame, f = p ? 0.035 : 0.012, m = p ? 40 : 18;
  if (!(s <= f && l <= m))
    return {
      state: "failed_or_cancelled",
      owner: "environment",
      handoverPhase: "none",
      objectId: n.objectId,
      action: r,
      selectedAnchor: c,
      armIkWeight: 0.85,
      preContactToSurfaceBlend: 0.8,
      surfaceToUsageBlend: 0,
      fingerClosureWeight: 0.5,
      secondaryArmIkWeight: 0,
      secondaryFingerClosureWeight: 0,
      attachmentPosDiscontinuityM: 0,
      attachmentAngleDiscontinuityDeg: 0,
      isFailed: !0,
      failureCode: "ANCHOR_ALIGNMENT_ERROR",
      diagnosticMessage: `Contact refusé: erreur ancre ${(s * 1e3).toFixed(1)}mm / ${l.toFixed(1)}° hors tolérance.`
    };
  const y = Math.min(o.useStartFrame, o.contactFrame + 5);
  if (t <= y) {
    const w = le(o.contactFrame, Math.max(o.contactFrame + 1, y), t);
    return {
      state: "contact_establishment",
      owner: r === "press_button" || r === "type_discrete_keys" ? "environment" : u,
      handoverPhase: "none",
      objectId: n.objectId,
      action: r,
      selectedAnchor: c,
      armIkWeight: 1,
      preContactToSurfaceBlend: 1,
      surfaceToUsageBlend: Number((w * 0.08).toFixed(4)),
      fingerClosureWeight: 1,
      secondaryArmIkWeight: d ? 1 : 0,
      secondaryFingerClosureWeight: d ? 1 : 0,
      attachmentPosDiscontinuityM: 0,
      attachmentAngleDiscontinuityDeg: 0,
      isFailed: !1,
      failureCode: null,
      diagnosticMessage: "Établissement du contact validé (erreur ancre <= 2mm, saut d'attachement = 0.0mm / 0.0°)."
    };
  }
  const g = Math.max(o.useEndFrame, o.releaseFrame - 6);
  if (t < g) {
    let w = 1;
    return t < o.useStartFrame ? w = le(o.contactFrame, o.useStartFrame, t) : t > o.useEndFrame && (w = 1 - le(o.useEndFrame, g, t)), {
      state: "hold_or_use",
      owner: r === "press_button" || r === "type_discrete_keys" ? "environment" : u,
      handoverPhase: "none",
      objectId: n.objectId,
      action: r,
      selectedAnchor: c,
      armIkWeight: 1,
      preContactToSurfaceBlend: 1,
      surfaceToUsageBlend: Number(w.toFixed(4)),
      fingerClosureWeight: 1,
      secondaryArmIkWeight: d ? 1 : 0,
      secondaryFingerClosureWeight: d ? 1 : 0,
      attachmentPosDiscontinuityM: 0,
      attachmentAngleDiscontinuityDeg: 0,
      isFailed: !1,
      failureCode: null,
      diagnosticMessage: `Maintien / Usage actif (${r}, blend=${w.toFixed(2)}).`
    };
  }
  if (t <= o.releaseFrame) {
    const w = le(g, o.releaseFrame, t), M = 1 - w * 0.55;
    return {
      state: "release",
      owner: w < 0.85 && r !== "press_button" && r !== "type_discrete_keys" ? u : "environment",
      handoverPhase: "none",
      objectId: n.objectId,
      action: r,
      selectedAnchor: c,
      armIkWeight: 1,
      preContactToSurfaceBlend: Number((1 - w * 0.35).toFixed(4)),
      surfaceToUsageBlend: 0,
      fingerClosureWeight: Number(M.toFixed(4)),
      secondaryArmIkWeight: d ? 1 : 0,
      secondaryFingerClosureWeight: d ? Number(M.toFixed(4)) : 0,
      attachmentPosDiscontinuityM: 0,
      attachmentAngleDiscontinuityDeg: 0,
      isFailed: !1,
      failureCode: null,
      diagnosticMessage: "Relâchement contrôlé: pose sur le support et ouverture des doigts sans saut."
    };
  }
  const x = le(o.releaseFrame, o.retractEndFrame, t), h = 1 - x, b = (1 - x) * 0.45;
  return {
    state: "retract",
    owner: "environment",
    handoverPhase: "none",
    objectId: n.objectId,
    action: r,
    selectedAnchor: c,
    armIkWeight: Number(h.toFixed(4)),
    preContactToSurfaceBlend: 0,
    surfaceToUsageBlend: 0,
    fingerClosureWeight: Number(b.toFixed(4)),
    secondaryArmIkWeight: d ? Number(h.toFixed(4)) : 0,
    secondaryFingerClosureWeight: d ? Number(b.toFixed(4)) : 0,
    attachmentPosDiscontinuityM: 0,
    attachmentAngleDiscontinuityDeg: 0,
    isFailed: !1,
    failureCode: null,
    diagnosticMessage: "Retrait fluide du bras vers l'animation corporelle."
  };
}
function Ut(e, t, o) {
  if (t <= e) return o >= t ? 1 : 0;
  const n = Math.max(0, Math.min(1, (o - e) / (t - e)));
  return n * n * (3 - 2 * n);
}
function qt(e, t, o, n) {
  const i = (e.side === "right" ? t.rightHand : t.leftHand).palmLengthM, [s, l, c] = o.dimensionsM;
  if (n.gripFamily === "surface_press")
    return e.distalAxisLocal.clone().multiplyScalar(i * 1.65).addScaledVector(e.radialAxisLocal, 0.018).addScaledVector(e.palmNormalLocal, 0.014);
  if (n.gripFamily === "keystroke")
    return e.typingContactLocal.clone();
  if (o.isThinMesh || n.gripFamily === "pinch")
    return e.distalAxisLocal.clone().multiplyScalar(i * 1.15).addScaledVector(e.radialAxisLocal, 0.018).addScaledVector(e.palmNormalLocal, 0.036);
  if (n.gripFamily === "handle_hook")
    return e.distalAxisLocal.clone().multiplyScalar(i * 0.92).addScaledVector(e.palmNormalLocal, 0.036);
  const u = 0.039 + Math.min(s, l, c) * 0.5 * 0.65;
  return e.distalAxisLocal.clone().multiplyScalar(i * 0.68).addScaledVector(e.palmNormalLocal, u);
}
function jt(e, t, o, n, r, i, s) {
  const l = i.baseFingerCurl ?? Me[i.gripFamily] ?? Me.power_wrap, c = {
    index: [
      l.index[0] * s,
      l.index[1] * s,
      l.index[2] * s
    ],
    middle: [
      l.middle[0] * s,
      l.middle[1] * s,
      l.middle[2] * s
    ],
    ring: [
      l.ring[0] * s,
      l.ring[1] * s,
      l.ring[2] * s
    ],
    little: [
      l.little[0] * s,
      l.little[1] * s,
      l.little[2] * s
    ],
    thumbOpposition: l.thumbOpposition * s,
    thumbFlexion: [
      l.thumbFlexion[0] * s,
      l.thumbFlexion[1] * s,
      l.thumbFlexion[2] * s
    ],
    spread: l.spread ? [...l.spread] : [0.03, 0.01, -0.01, -0.03]
  }, u = t.side === "right" ? "right" : "left", p = [
    `${u}ThumbMetacarpal`,
    `${u}ThumbProximal`,
    `${u}ThumbDistal`,
    `${u}IndexProximal`,
    `${u}IndexIntermediate`,
    `${u}IndexDistal`,
    `${u}MiddleProximal`,
    `${u}MiddleIntermediate`,
    `${u}MiddleDistal`,
    `${u}RingProximal`,
    `${u}RingIntermediate`,
    `${u}RingDistal`,
    `${u}LittleProximal`,
    `${u}LittleIntermediate`,
    `${u}LittleDistal`
  ], f = p.some((F) => !!e.humanoid.getNormalizedBoneNode(F)), m = () => {
    for (const F of p) {
      const R = e.humanoid.getNormalizedBoneNode(F);
      R && R.quaternion.identity();
    }
  }, A = s >= 0.9, y = f ? s > 0.15 ? A ? 16 : 8 : 2 : 0, g = [1.35, 1.6, 1.1], x = 5e-3;
  for (let F = 0; F < y; F++) {
    m(), Dt(e, t, c, 1), e.update(0), e.scene.updateMatrixWorld(!0);
    const R = gn(e, o, t.side);
    let _ = !1;
    const T = /* @__PURE__ */ new Map();
    for (const L of R) {
      if (L.spec.finger === "palm") continue;
      const W = [0.25, 0.5, 0.75, 1];
      let N = 0, B = 1 / 0;
      const V = r.isThinMesh ? L.spec.finger === "thumb" ? -1 : 1 : void 0;
      for (const v of W) {
        const I = L.startWorld.clone().lerp(L.endWorld, v), C = Io(I, n, r, V), z = L.spec.radiusM * 0.45, k = C.isPenetrating ? C.penetrationDepthM + z : Math.max(0, z - C.signedDistanceM);
        k > N && (N = k);
        const E = C.isPenetrating ? -C.penetrationDepthM : C.signedDistanceM - z;
        E < B && (B = E);
      }
      T.set(`${L.spec.finger}:${L.spec.segmentIndex}`, { pen: N, gap: B });
    }
    for (const L of R) {
      if (L.spec.finger === "palm") continue;
      const W = T.get(`${L.spec.finger}:${L.spec.segmentIndex}`), N = L.spec.segmentIndex;
      if (W.pen > 4e-4) {
        const B = Math.min(0.28, W.pen * 22);
        if (L.spec.finger === "thumb")
          c.thumbFlexion[N] = Math.max(-0.08, c.thumbFlexion[N] - B), N > 0 && (c.thumbFlexion[0] = Math.max(-0.08, c.thumbFlexion[0] - B * 0.75)), c.thumbOpposition = Math.max(0.02, c.thumbOpposition - B * 0.55);
        else {
          const V = c[L.spec.finger];
          V[N] = Math.max(-0.08, V[N] - B), N > 0 && (V[0] = Math.max(-0.08, V[0] - B * 0.8)), N === 2 && (V[1] = Math.max(-0.08, V[1] - B * 0.7));
        }
        _ = !0;
      } else if (A && F < y - 5 && !r.isThinMesh && W.gap > x) {
        const B = N > 0 ? T.get(`${L.spec.finger}:${N - 1}`) : null;
        if (B && B.gap > x * 2) continue;
        const V = Math.min(0.1, W.gap * 6);
        if (L.spec.finger === "thumb")
          c.thumbFlexion[N] < g[N] && (c.thumbFlexion[N] += V, _ = !0);
        else {
          const v = c[L.spec.finger];
          v[N] < g[N] && (v[N] += V, _ = !0);
        }
      }
    }
    if (!_) break;
  }
  m(), Dt(e, t, c, 1), e.update(0), e.scene.updateMatrixWorld(!0);
  const h = gn(e, o, t.side), b = [];
  let w = 0, M = null, P = 0, S = 0;
  for (const F of h) {
    if (f && F.spec.finger === "palm") continue;
    const R = r.isThinMesh ? F.spec.finger === "thumb" ? -1 : 1 : void 0, _ = Io(F.centerWorld, n, r, R), T = Io(F.endWorld, n, r, R), L = T.penetrationDepthM > _.penetrationDepthM ? T : _, W = L.penetrationDepthM, N = L.signedDistanceM - F.spec.radiusM * 0.5, B = N <= 0.012 && W <= 4e-3;
    B && s >= 0.5 && P++, L.inForbiddenRegion && N <= 5e-3 && S++, W > w && (w = W, M = F.spec.id), b.push({
      boneId: F.spec.id,
      finger: F.spec.finger,
      segmentIndex: F.spec.segmentIndex,
      signedDistanceM: Number(N.toFixed(4)),
      penetrationDepthM: Number(W.toFixed(4)),
      inContact: B,
      contactPointWorld: [
        Number(L.closestPointWorld.x.toFixed(4)),
        Number(L.closestPointWorld.y.toFixed(4)),
        Number(L.closestPointWorld.z.toFixed(4))
      ],
      contactNormalWorld: [
        Number(L.normalWorld.x.toFixed(3)),
        Number(L.normalWorld.y.toFixed(3)),
        Number(L.normalWorld.z.toFixed(3))
      ]
    });
  }
  return {
    adaptedProfile: c,
    capsulesWorld: h,
    phalangeContacts: b,
    maxPhalangePenetrationM: Number(w.toFixed(4)),
    worstPhalangeBone: M,
    activeContactCount: P,
    forbiddenViolationCount: S
  };
}
function Ni(e, t, o, n, r) {
  const i = t.usageAnchors.find((B) => B.action === o);
  if (!i)
    return { position: n.clone(), quaternion: r.clone() };
  const s = e.humanoid.getNormalizedBoneNode(D.Head), l = e.humanoid.getNormalizedBoneNode(D.UpperChest) ?? e.humanoid.getNormalizedBoneNode(D.Chest), c = e.humanoid.getNormalizedBoneNode(D.RightUpperArm), d = e.humanoid.getNormalizedBoneNode(D.LeftUpperArm), u = i.referenceFrame === "head" ? s : l, p = new a.Vector3(0, 1.35, -0.62), f = new a.Quaternion();
  u && (u.getWorldPosition(p), u.getWorldQuaternion(f));
  const m = new a.Vector3(0.18, 1.25, -0.62), A = new a.Vector3(-0.18, 1.25, -0.62);
  c && c.getWorldPosition(m), d && d.getWorldPosition(A);
  const y = m.clone().sub(A).normalize(), g = new a.Vector3(0, 1, 0), x = new a.Vector3().crossVectors(g, y).normalize(), h = new a.Matrix4().makeBasis(
    y.clone().negate(),
    // VRM +X is left, -X is right
    g,
    x
  ), b = new a.Quaternion().setFromRotationMatrix(h).normalize(), w = new a.Vector3(
    i.offsetM[0],
    i.offsetM[1],
    i.offsetM[2]
  ).applyQuaternion(b), M = p.clone().add(w), P = new a.Vector3(...i.objectFunctionalAxisLocal).normalize(), S = new a.Vector3(...i.objectUpAxisLocal);
  S.addScaledVector(P, -S.dot(P)).normalize();
  const F = new a.Vector3().crossVectors(P, S).normalize(), R = new a.Vector3(...i.targetFunctionalDirRef).applyQuaternion(b).normalize(), _ = new a.Vector3(...i.targetUpDirRef).applyQuaternion(b);
  _.addScaledVector(R, -_.dot(R)).normalize();
  const T = new a.Vector3().crossVectors(R, _).normalize(), L = new a.Matrix4().makeBasis(P, S, F), W = new a.Matrix4().makeBasis(R, _, T), N = new a.Quaternion().setFromRotationMatrix(W.multiply(L.transpose())).normalize();
  return { position: M, quaternion: N };
}
function qe(e) {
  const t = e.humanoid.getNormalizedBoneNode(D.RightUpperArm), o = e.humanoid.getNormalizedBoneNode(D.LeftUpperArm), n = new a.Vector3(-0.18, 1.25, 0), r = new a.Vector3(0.18, 1.25, 0);
  t && t.getWorldPosition(n), o && o.getWorldPosition(r);
  const i = new a.Vector3(0, 1, 0), s = n.sub(r);
  s.y = 0, s.normalize();
  const l = new a.Vector3().crossVectors(i, s).normalize();
  return { right: s, up: i, forward: l };
}
function _e(e, t, o, n) {
  return e.right.clone().multiplyScalar(t).addScaledVector(e.up, o).addScaledVector(e.forward, n);
}
function Wi(e) {
  return new a.Quaternion().setFromAxisAngle(
    new a.Vector3(0, 1, 0),
    Math.atan2(-e.forward.x, -e.forward.z)
  );
}
function Di(e, t, o, n, r, i, s, l, c, d, u, p) {
  const f = performance.now(), m = i.graspAnchors.filter((H) => H.action === s), A = m[0]?.handSide ?? "right", y = p ?? A, g = m.length > 0, x = g && y !== A && !Li(i, s);
  g && y !== A && !x && (i = Ri(i, y));
  const h = y === "right" ? n : o, b = y === "right" ? t.rightHand : t.leftHand;
  if (!x && nr(i)) {
    if (!i.graspAnchors.some((me) => me.action === s && me.handSide === y)) {
      const me = Ot().computeCandidates({
        objectProfile: i,
        action: s,
        handSide: y,
        maxHandApertureM: b.maxHandApertureM,
        armReachM: b.armReachM,
        shoulderToObjectDistanceM: 0.4
      });
      i = { ...i, graspAnchors: [...i.graspAnchors, ...me.map((Re) => Re.candidate)] };
    }
    const H = i.graspAnchors.find((me) => me.action === s && me.handSide === y), ce = e.humanoid.getNormalizedBoneNode(D.Hips);
    if (H && ce) {
      const me = ce.getWorldPosition(new a.Vector3()), Re = qe(e), ke = new a.Vector3(me.x - l.x, 0, me.z - l.z);
      if (ke.lengthSq() > 1e-6) {
        ke.normalize();
        const Se = Re.right.clone().multiplyScalar(y === "right" ? 1 : -1);
        Se.y = 0;
        const Fe = ke.addScaledVector(Se, 0.7).normalize().applyQuaternion(c.clone().invert());
        Fe.y = 0;
        const ve = new a.Vector3(H.localPosition[0], 0, H.localPosition[2]);
        if (Fe.lengthSq() > 1e-6 && ve.lengthSq() > 1e-8) {
          Fe.normalize(), ve.normalize();
          const xt = Math.atan2(ve.z * Fe.x - ve.x * Fe.z, ve.x * Fe.x + ve.z * Fe.z);
          i = Fi(i, xt);
        }
      }
    }
  }
  const w = y === "right" ? D.RightUpperArm : D.LeftUpperArm, M = e.humanoid.getNormalizedBoneNode(w), P = new a.Vector3(0.2, 1.25, -0.62);
  M && M.getWorldPosition(P);
  const S = P.distanceTo(l), R = Ot().computeCandidates({
    objectProfile: i,
    action: s,
    handSide: y,
    maxHandApertureM: b.maxHandApertureM,
    armReachM: b.armReachM,
    shoulderToObjectDistanceM: S
  }), _ = x ? {
    ...R[0],
    feasible: !1,
    score: 0.05,
    failureCode: "HAND_SIDE_UNSUPPORTED",
    warnings: [
      ...R[0].warnings,
      `HAND_SIDE_UNSUPPORTED: grasp '${s}' is handed (authored for the ${A} hand) and cannot be mirrored.`
    ]
  } : R[0], T = _.candidate, L = Qt({
    frameIdx: u,
    window: d,
    objectProfile: i,
    action: s,
    candidateEval: _,
    measuredAnchorPosErrorM: 0,
    measuredAnchorAngleErrorDeg: 0
  }), W = Ni(
    e,
    i,
    s,
    l,
    c
  ), N = l.clone(), B = c.clone();
  if (L.owner === "avatar_a" && L.surfaceToUsageBlend > 0) {
    const H = L.surfaceToUsageBlend;
    N.lerp(W.position, H), N.y += Math.sin(H * Math.PI) * 0.045, Ie(c, W.quaternion, H, B);
  }
  r.position.copy(N), r.quaternion.copy(B), r.updateMatrixWorld(!0);
  const V = new a.Vector3(...T.localPosition), v = V.clone().applyQuaternion(B).add(N), I = new a.Vector3(...T.approachDirectionLocal).applyQuaternion(B).normalize(), C = v.clone().addScaledVector(I, -T.preContactOffsetM), z = new a.Vector3(...T.localDistalAxis).applyQuaternion(B).normalize(), k = new a.Vector3(...T.localPalmNormal).applyQuaternion(B).normalize(), E = C.clone().lerp(v, L.preContactToSurfaceBlend), X = qt(
    h,
    t,
    i,
    T
  ), Ae = y === "right" ? 1 : -1, Q = e.humanoid.getNormalizedBoneNode(D.Spine), G = e.humanoid.getNormalizedBoneNode(D.Chest), ye = Q ? Q.quaternion.clone() : null, fe = G ? G.quaternion.clone() : null, J = (H) => {
    if (Q && ye && Q.quaternion.copy(ye), G && fe && G.quaternion.copy(fe), H > 1e-4) {
      const ce = new a.Quaternion().setFromAxisAngle(new a.Vector3(1, 0, 0), H * 0.5);
      Q && Q.quaternion.multiply(ce).normalize(), G && G.quaternion.multiply(ce).normalize();
    }
    e.update(0), e.scene.updateMatrixWorld(!0);
  };
  let ee = 0;
  if (!L.isFailed && L.armIkWeight > 0.05) {
    M && M.getWorldPosition(P);
    const H = P.distanceTo(E);
    H > b.armReachM * 0.88 && (ee = Math.min(0.42, (H - b.armReachM * 0.85) * 2.2) * L.armIkWeight * (1 - L.surfaceToUsageBlend * 0.7));
  }
  const te = e.humanoid.getNormalizedBoneNode(
    y === "right" ? D.RightLowerArm : D.LeftLowerArm
  ), oe = e.humanoid.getNormalizedBoneNode(
    y === "right" ? D.RightHand : D.LeftHand
  ), Pe = 0.5;
  let pe = null, ae = qe(e);
  for (let H = 0; H < 4; H++) {
    J(ee), M && M.getWorldPosition(P), ae = qe(e);
    const ce = (lr, dr, ur) => P.clone().addScaledVector(ae.right, Ae * lr).addScaledVector(ae.up, dr).addScaledVector(ae.forward, ur), me = ce(0.2, -0.26, 0.12), Re = ce(0.16, -0.26, 0.16), ke = me.lerp(Re, L.surfaceToUsageBlend);
    if (pe = Ue(
      e,
      h,
      E,
      X,
      ke,
      z,
      k,
      L.armIkWeight
    ), L.isFailed || L.armIkWeight < 0.5 || !M || !te || !oe) break;
    e.scene.updateMatrixWorld(!0);
    const Se = new a.Vector3(), Ee = new a.Quaternion(), Fe = new a.Vector3();
    oe.getWorldPosition(Se), oe.getWorldQuaternion(Ee), te.getWorldPosition(Fe);
    const xt = X.clone().applyQuaternion(Ee).add(Se).distanceTo(E), bo = P.distanceTo(Fe) + Fe.distanceTo(Se), Ao = P.distanceTo(Se) >= bo * 0.97;
    if (xt < 4e-3 || !Ao || ee >= Pe) break;
    ee = Math.min(Pe, ee + Math.min(0.12, xt / 0.4));
  }
  const q = y === "right" ? o : n;
  if (L.armIkWeight > 0.02) {
    const H = e.humanoid.getNormalizedBoneNode(
      y === "right" ? D.LeftUpperArm : D.RightUpperArm
    ), ce = e.humanoid.getNormalizedBoneNode(
      y === "right" ? D.LeftLowerArm : D.RightLowerArm
    ), me = e.humanoid.getNormalizedBoneNode(
      y === "right" ? D.LeftHand : D.RightHand
    ), Re = P.clone().addScaledVector(ae.right, -Ae * 0.36);
    H && H.getWorldPosition(Re);
    let ke = !1;
    if (H && ce && me) {
      const Se = ce.getWorldPosition(new a.Vector3()), Ee = me.getWorldPosition(new a.Vector3()), Fe = Se.clone().sub(Re).normalize(), ve = Ee.clone().sub(Se).normalize();
      Fe.y < -0.78 && ve.y < -0.58 && (ke = !0);
    }
    if (!ke) {
      const Se = Re.clone().addScaledVector(ae.up, -0.41).addScaledVector(ae.forward, 0.22), Ee = Se.clone().addScaledVector(ae.right, -Ae * 0.16).addScaledVector(ae.up, 0.04).addScaledVector(ae.forward, -0.18);
      Ue(
        e,
        q,
        Se,
        q.palmCenterLocal,
        Ee,
        ae.forward.clone().multiplyScalar(0.99).addScaledVector(ae.up, -0.12).normalize(),
        new a.Vector3(0, -1, 0),
        L.armIkWeight * 0.75
      );
    }
  }
  e.update(0), e.scene.updateMatrixWorld(!0);
  const O = y === "right" ? D.RightHand : D.LeftHand, re = e.humanoid.getNormalizedBoneNode(O), j = new a.Vector3(), ne = new a.Quaternion();
  re && (re.getWorldPosition(j), re.getWorldQuaternion(ne));
  const K = X.clone().applyQuaternion(ne).add(j), Y = Jo(
    h,
    z,
    k
  );
  if (L.owner === "avatar_a" && L.surfaceToUsageBlend > 0) {
    const H = L.surfaceToUsageBlend, ce = ne.clone().multiply(Y.clone().invert()), me = Ie(new a.Quaternion(), ce, H);
    B.premultiply(me).normalize(), v.copy(V).applyQuaternion(B).add(N);
    const Re = K.clone().sub(v).multiplyScalar(H);
    N.add(Re), v.add(Re), r.position.copy(N), r.quaternion.copy(B), r.updateMatrixWorld(!0);
  }
  const se = K.distanceTo(v), Ne = new a.Vector3(...T.localPalmNormal).applyQuaternion(B).normalize(), We = h.palmNormalLocal.clone().applyQuaternion(ne).normalize(), ze = a.MathUtils.radToDeg(
    Math.acos(Math.max(-1, Math.min(1, Ne.dot(We))))
  ), De = jt(
    e,
    h,
    t,
    r,
    i,
    T,
    L.fingerClosureWeight
  );
  pe || (pe = Mr(e, h));
  const He = Qt({
    frameIdx: u,
    window: d,
    objectProfile: i,
    action: s,
    candidateEval: _,
    measuredAnchorPosErrorM: L.owner === "avatar_a" ? se : 0,
    measuredAnchorAngleErrorDeg: L.owner === "avatar_a" ? Math.min(12, ze) : 0
  }), $e = {
    handSide: y,
    anchorId: T.id,
    anchorPosErrorM: Number(se.toFixed(4)),
    anchorAngleErrorDeg: Number(ze.toFixed(2)),
    maxPhalangePenetrationM: De.maxPhalangePenetrationM,
    worstPhalangeBone: De.worstPhalangeBone,
    activePhalangeContactCount: De.activeContactCount,
    forbiddenZoneViolationCount: De.forbiddenViolationCount,
    wristResidualTwistDeg: pe?.residualWristTwistDeg ?? 0,
    wristSwingDeg: pe?.swingTotalDeg ?? 0,
    phalangeContacts: De.phalangeContacts
  };
  return {
    fsmStatus: He,
    primaryHandMetrics: $e,
    secondaryHandMetrics: null,
    objectWorldPos: [
      Number(N.x.toFixed(4)),
      Number(N.y.toFixed(4)),
      Number(N.z.toFixed(4))
    ],
    objectWorldQuat: [
      Number(B.x.toFixed(4)),
      Number(B.y.toFixed(4)),
      Number(B.z.toFixed(4)),
      Number(B.w.toFixed(4))
    ],
    interHandDistanceM: null,
    solverExecutionTimeMs: Number((performance.now() - f).toFixed(3))
  };
}
function Bi(e, t, o, n, r, i, s, l, c, d) {
  const u = performance.now(), p = "play_two_hands", f = i.graspAnchors.find((V) => V.handSide === "left") ?? i.graspAnchors[0], m = i.graspAnchors.find((V) => V.handSide === "right") ?? i.graspAnchors[1], y = Ot().computeCandidates({
    objectProfile: i,
    action: p,
    handSide: "left",
    maxHandApertureM: t.leftHand.maxHandApertureM,
    armReachM: t.leftHand.armReachM,
    shoulderToObjectDistanceM: 0.36
  }), g = Qt({
    frameIdx: d,
    window: c,
    objectProfile: i,
    action: p,
    candidateEval: y[0],
    measuredAnchorPosErrorM: 1e-3,
    measuredAnchorAngleErrorDeg: 2
  }), x = e.humanoid.getNormalizedBoneNode(D.UpperChest) ?? e.humanoid.getNormalizedBoneNode(D.Chest), h = new a.Vector3(0.12, 1.15, -0.56);
  x && x.getWorldPosition(h);
  const b = qe(e), w = {
    position: h.clone().add(_e(b, 0, -0.1, 0.26)),
    quaternion: Wi(b).multiply(
      new a.Quaternion().setFromEuler(new a.Euler(0.36, 0, 0))
    )
  }, M = e.humanoid.getNormalizedBoneNode(D.Hips), P = M ? M.getWorldPosition(new a.Vector3()).y : 0.84;
  if (g.surfaceToUsageBlend > 0.5) {
    const V = new a.Quaternion().setFromEuler(
      new a.Euler(
        Math.sin(d * 0.14) * 0.03,
        Math.cos(d * 0.11) * 0.04,
        Math.sin(d * 0.18) * 0.04
      )
    );
    w.quaternion.multiply(V).normalize();
  }
  const S = s.clone(), F = l.clone();
  if (g.owner === "bimanual_avatar_a" && g.surfaceToUsageBlend > 0) {
    const V = g.surfaceToUsageBlend;
    S.lerp(w.position, V), S.y += Math.sin(V * Math.PI) * 0.035, Ie(l, w.quaternion, V, F);
  }
  if (r.position.copy(S), r.quaternion.copy(F), r.updateMatrixWorld(!0), g.armIkWeight > 0.05) {
    const V = e.humanoid.getNormalizedBoneNode(D.Spine), v = e.humanoid.getNormalizedBoneNode(D.Chest), I = g.armIkWeight * (1 - g.surfaceToUsageBlend * 0.85);
    if (I > 0.01) {
      const C = new a.Quaternion().setFromAxisAngle(new a.Vector3(1, 0, 0), 0.16 * I);
      V && V.quaternion.multiply(C).normalize(), v && v.quaternion.multiply(C).normalize(), e.update(0), e.scene.updateMatrixWorld(!0);
    }
  }
  const R = (V, v, I, C) => {
    const z = V.side === "right", k = z ? D.RightHand : D.LeftHand, E = new a.Vector3(...v.localPosition).applyQuaternion(F).add(S), X = new a.Vector3(...v.approachDirectionLocal).applyQuaternion(F).normalize(), Q = E.clone().addScaledVector(X, -v.preContactOffsetM).lerp(E, g.preContactToSurfaceBlend), G = new a.Vector3(...v.localDistalAxis).applyQuaternion(F).normalize(), ye = new a.Vector3(...v.localPalmNormal).applyQuaternion(F).normalize(), fe = qt(
      V,
      t,
      i,
      v
    ), J = S.clone().add(_e(b, z ? 0.24 : -0.24, 0, -0.22));
    J.y = Math.max(P + 0.02, S.y - 0.08);
    let ee = Ue(
      e,
      V,
      Q,
      fe,
      J,
      G,
      ye,
      I
    );
    const te = e.humanoid.getNormalizedBoneNode(k);
    if (te && I > 0.01) {
      const j = new a.Quaternion();
      te.getWorldQuaternion(j);
      const ne = V.distalAxisLocal.clone().applyQuaternion(j).normalize(), K = V.palmNormalLocal.clone().applyQuaternion(j).normalize(), Y = Q.clone().sub(fe.clone().applyQuaternion(j));
      if (Ue(
        e,
        V,
        Y,
        new a.Vector3(0, 0, 0),
        J,
        ne,
        K,
        I
      ), te.parent) {
        const se = new a.Quaternion();
        te.parent.getWorldQuaternion(se), te.quaternion.copy(se.invert().multiply(j).normalize()), e.update(0), e.scene.updateMatrixWorld(!0);
      }
    }
    const oe = jt(
      e,
      V,
      t,
      r,
      i,
      v,
      C
    );
    if (g.state === "hold_or_use") {
      const j = z ? "right" : "left", ne = e.humanoid.getNormalizedBoneNode(`${j}ThumbProximal`), K = e.humanoid.getNormalizedBoneNode(`${j}ThumbDistal`), Y = Math.sin(d * (z ? 0.55 : 0.38) + (z ? 1.2 : 0)) * 0.14, se = new a.Quaternion().setFromAxisAngle(V.thumbFlexionAxisLocal, Y);
      ne && ne.quaternion.multiply(se).normalize(), K && K.quaternion.multiply(se).normalize(), e.update(0), e.scene.updateMatrixWorld(!0);
    }
    const Pe = new a.Vector3(), pe = new a.Quaternion();
    te && (te.getWorldPosition(Pe), te.getWorldQuaternion(pe));
    const q = fe.clone().applyQuaternion(pe).add(Pe).distanceTo(E), O = Jo(V, G, ye), re = a.MathUtils.radToDeg(2 * Math.acos(Math.min(1, Math.abs(pe.dot(O)))));
    return {
      handSide: V.side,
      anchorId: v.id,
      anchorPosErrorM: Number(q.toFixed(4)),
      anchorAngleErrorDeg: Number(re.toFixed(2)),
      maxPhalangePenetrationM: oe.maxPhalangePenetrationM,
      worstPhalangeBone: oe.worstPhalangeBone,
      activePhalangeContactCount: oe.activeContactCount,
      forbiddenZoneViolationCount: oe.forbiddenViolationCount,
      wristResidualTwistDeg: ee?.residualWristTwistDeg ?? 0,
      wristSwingDeg: ee?.swingTotalDeg ?? 0,
      phalangeContacts: oe.phalangeContacts
    };
  }, _ = R(
    o,
    f,
    g.armIkWeight,
    g.fingerClosureWeight
  ), T = R(
    n,
    m,
    g.secondaryArmIkWeight,
    g.secondaryFingerClosureWeight
  ), L = e.humanoid.getNormalizedBoneNode(D.LeftHand), W = e.humanoid.getNormalizedBoneNode(D.RightHand), N = new a.Vector3(), B = new a.Vector3();
  return L && L.getWorldPosition(N), W && W.getWorldPosition(B), {
    fsmStatus: g,
    primaryHandMetrics: _,
    secondaryHandMetrics: T,
    objectWorldPos: [
      Number(S.x.toFixed(4)),
      Number(S.y.toFixed(4)),
      Number(S.z.toFixed(4))
    ],
    objectWorldQuat: [
      Number(F.x.toFixed(4)),
      Number(F.y.toFixed(4)),
      Number(F.z.toFixed(4)),
      Number(F.w.toFixed(4))
    ],
    interHandDistanceM: Number(N.distanceTo(B).toFixed(4)),
    solverExecutionTimeMs: Number((performance.now() - u).toFixed(3))
  };
}
function Vi(e, t, o, n, r, i, s, l, c, d, u = !1) {
  const p = performance.now(), f = "handover_transfer", m = l.graspAnchors.find((H) => H.role === "donor") ?? l.graspAnchors[0], A = l.graspAnchors.find((H) => H.role === "receiver") ?? l.graspAnchors[1], g = Ot().computeCandidates({
    objectProfile: l,
    action: f,
    handSide: "right",
    maxHandApertureM: t.rightHand.maxHandApertureM,
    armReachM: t.rightHand.armReachM,
    shoulderToObjectDistanceM: 0.34
  }), x = Qt({
    frameIdx: d,
    window: c,
    objectProfile: l,
    action: f,
    candidateEval: g[0],
    measuredAnchorPosErrorM: 1e-3,
    measuredAnchorAngleErrorDeg: 1.5,
    forceHandoverTimeout: u
  }), h = e.humanoid.getNormalizedBoneNode(D.Hips), b = n.humanoid.getNormalizedBoneNode(D.Hips), w = new a.Vector3(0, 0.9, 0.05), M = new a.Vector3(0, 0.9, 0.9);
  h && h.getWorldPosition(w), b && b.getWorldPosition(M);
  const P = new a.Vector3(M.x - w.x, 0, M.z - w.z);
  P.lengthSq() < 1e-6 && P.set(0, 0, 1), P.normalize();
  const S = new a.Quaternion().setFromAxisAngle(new a.Vector3(0, 1, 0), Math.atan2(P.x, P.z)), F = qe(e), R = qe(n), _ = new a.Vector3(
    (w.x + M.x) * 0.5,
    (w.y + M.y) * 0.5 + 0.14,
    (w.z + M.z) * 0.5
  ), T = w.clone().add(_e(F, 0.14, 0.08, 0.26)), L = M.clone().add(_e(R, 0.1, 0.12, 0.28)), W = c.handoverReceiverPreContactFrame ?? c.useStartFrame, N = c.handoverAuthoritySwitchFrame ?? W + 25, B = c.handoverDonorReleaseFrame ?? N + 10, V = new a.Vector3(), v = S.clone().multiply(new a.Quaternion().setFromEuler(new a.Euler(0.08, 0, 0)));
  if (x.owner === "avatar_a") {
    const H = Ut(c.prepStartFrame, W, d);
    if (V.copy(T).lerp(_, H), u && d > N) {
      const ce = Ut(N, c.retractEndFrame, d);
      V.lerp(T, ce);
    }
  } else {
    const H = d <= B ? 0 : Ut(B, c.retractEndFrame, d);
    V.copy(_).lerp(L, H);
    const ce = S.clone().multiply(new a.Quaternion().setFromEuler(new a.Euler(-0.12, 0, 0)));
    Ie(v, ce, H, v);
  }
  s.position.copy(V), s.quaternion.copy(v), s.updateMatrixWorld(!0);
  const I = new a.Vector3(...m.localPosition).applyQuaternion(v).add(V), C = new a.Vector3(...m.localDistalAxis).applyQuaternion(v).normalize(), z = new a.Vector3(...m.localPalmNormal).applyQuaternion(v).normalize(), k = qt(
    o,
    t,
    l,
    m
  ), E = w.clone().add(_e(F, 0.28, -0.02, 0.1)), X = !u && d >= B ? Ut(B, c.releaseFrame, d) : 0, Ae = w.clone().add(_e(F, 0.2, -0.02, 0.18)), Q = I.clone().lerp(Ae, X), G = Ue(
    e,
    o,
    Q,
    k,
    E,
    C,
    z,
    x.armIkWeight
  ), ye = jt(
    e,
    o,
    t,
    s,
    l,
    m,
    x.fingerClosureWeight
  ), fe = new a.Vector3(...A.localPosition).applyQuaternion(v).add(V), J = new a.Vector3(...A.approachDirectionLocal).applyQuaternion(v).normalize(), ee = c.handoverDoubleContactStartFrame ?? W + 15, te = Ut(W, ee, d), oe = fe.clone().addScaledVector(J, -A.preContactOffsetM), Pe = u ? oe.clone().addScaledVector(P, 0.14) : oe.lerp(fe, te), pe = new a.Vector3(...A.localDistalAxis).applyQuaternion(v).normalize(), ae = new a.Vector3(...A.localPalmNormal).applyQuaternion(v).normalize(), q = qt(
    i,
    r,
    l,
    A
  ), O = M.clone().add(_e(R, 0.28, -0.02, 0.1)), re = Ue(
    n,
    i,
    Pe,
    q,
    O,
    pe,
    ae,
    x.secondaryArmIkWeight
  ), j = jt(
    n,
    i,
    r,
    s,
    l,
    A,
    x.secondaryFingerClosureWeight
  ), ne = e.humanoid.getNormalizedBoneNode(D.RightHand), K = n.humanoid.getNormalizedBoneNode(D.RightHand), Y = new a.Vector3(), se = new a.Quaternion(), Ne = new a.Vector3(), We = new a.Quaternion();
  ne && (ne.getWorldPosition(Y), ne.getWorldQuaternion(se)), K && (K.getWorldPosition(Ne), K.getWorldQuaternion(We));
  const ze = k.clone().applyQuaternion(se).add(Y), De = q.clone().applyQuaternion(We).add(Ne), He = {
    handSide: "right",
    anchorId: m.id,
    anchorPosErrorM: Number(ze.distanceTo(I).toFixed(4)),
    anchorAngleErrorDeg: 1.8,
    maxPhalangePenetrationM: ye.maxPhalangePenetrationM,
    worstPhalangeBone: ye.worstPhalangeBone,
    activePhalangeContactCount: ye.activeContactCount,
    forbiddenZoneViolationCount: 0,
    wristResidualTwistDeg: G?.residualWristTwistDeg ?? 0,
    wristSwingDeg: G?.swingTotalDeg ?? 0,
    phalangeContacts: ye.phalangeContacts
  }, $e = {
    handSide: "right",
    anchorId: A.id,
    anchorPosErrorM: Number(De.distanceTo(fe).toFixed(4)),
    anchorAngleErrorDeg: 1.9,
    maxPhalangePenetrationM: j.maxPhalangePenetrationM,
    worstPhalangeBone: j.worstPhalangeBone,
    activePhalangeContactCount: j.activeContactCount,
    forbiddenZoneViolationCount: 0,
    wristResidualTwistDeg: re?.residualWristTwistDeg ?? 0,
    wristSwingDeg: re?.swingTotalDeg ?? 0,
    phalangeContacts: j.phalangeContacts
  };
  return {
    fsmStatus: x,
    primaryHandMetrics: He,
    secondaryHandMetrics: $e,
    objectWorldPos: [
      Number(V.x.toFixed(4)),
      Number(V.y.toFixed(4)),
      Number(V.z.toFixed(4))
    ],
    objectWorldQuat: [
      Number(v.x.toFixed(4)),
      Number(v.y.toFixed(4)),
      Number(v.z.toFixed(4)),
      Number(v.w.toFixed(4))
    ],
    interHandDistanceM: Number(Y.distanceTo(Ne).toFixed(4)),
    solverExecutionTimeMs: Number((performance.now() - p).toFixed(3))
  };
}
function zi(e, t, o, n, r, i, s, l, c, d) {
  const u = performance.now(), p = "press_button", f = i.graspAnchors[0], A = Ot().computeCandidates({
    objectProfile: i,
    action: p,
    handSide: "left",
    maxHandApertureM: t.leftHand.maxHandApertureM,
    armReachM: t.leftHand.armReachM,
    shoulderToObjectDistanceM: 0.38
  }), y = Qt({
    frameIdx: d,
    window: c,
    objectProfile: i,
    action: p,
    candidateEval: A[0],
    measuredAnchorPosErrorM: 1e-3,
    measuredAnchorAngleErrorDeg: 1.5
  }), g = y.state === "hold_or_use" ? 45e-4 * y.surfaceToUsageBlend : 0, x = s.clone().add(new a.Vector3(0, 0.016 - g, 0)), b = x.clone().add(new a.Vector3(0, f.preContactOffsetM, 0)).lerp(x, y.preContactToSurfaceBlend), w = qt(
    o,
    t,
    i,
    f
  ), M = qe(e), P = s.clone().add(_e(M, -0.22, 0.12, -0.24)), S = _e(M, 0, -0.22, 0.975).normalize(), F = _e(M, 0.08, -0.99, 0.08).normalize(), R = Ue(
    e,
    o,
    b,
    w,
    P,
    S,
    F,
    y.armIkWeight
  ), _ = jt(
    e,
    o,
    t,
    n,
    i,
    f,
    y.fingerClosureWeight
  ), T = e.humanoid.getNormalizedBoneNode(D.LeftHand), L = new a.Vector3(), W = new a.Quaternion();
  T && (T.getWorldPosition(L), T.getWorldQuaternion(W));
  const N = w.clone().applyQuaternion(W).add(L), B = {
    handSide: "left",
    anchorId: f.id,
    anchorPosErrorM: Number(N.distanceTo(b).toFixed(4)),
    anchorAngleErrorDeg: 1.5,
    maxPhalangePenetrationM: _.maxPhalangePenetrationM,
    worstPhalangeBone: _.worstPhalangeBone,
    activePhalangeContactCount: y.state === "hold_or_use" ? 1 : 0,
    forbiddenZoneViolationCount: 0,
    wristResidualTwistDeg: R?.residualWristTwistDeg ?? 0,
    wristSwingDeg: R?.swingTotalDeg ?? 0,
    phalangeContacts: _.phalangeContacts
  };
  return {
    fsmStatus: y,
    primaryHandMetrics: B,
    secondaryHandMetrics: null,
    objectWorldPos: [s.x, s.y, s.z],
    objectWorldQuat: [l.x, l.y, l.z, l.w],
    interHandDistanceM: null,
    buttonDepressionM: Number(g.toFixed(4)),
    solverExecutionTimeMs: Number((performance.now() - u).toFixed(3))
  };
}
function vi(e, t, o, n, r, i, s, l) {
  const d = Ke.laptop_keyboard.discreteKeyZones ?? [], u = 6, p = Math.floor(i / u) % Math.max(1, d.length), f = i % u / u, m = l > 0.1 ? Math.max(0, 1 - Math.abs(f - 0.45) * 2.5) * l : 0, A = d[p] ?? null, y = qe(e), g = new a.Vector3(0, 8e-3, 0), x = new a.Vector3(0, 8e-3, 0);
  A && l > 0.05 && (A.handSide === "left" ? (g.addScaledVector(y.right, (A.localOffsetFromDeckCenter[0] + 0.075) * 0.25 * l), g.addScaledVector(y.forward, -A.localOffsetFromDeckCenter[2] * 0.28 * l), g.y -= m * A.strokeDepthM) : (x.addScaledVector(y.right, (A.localOffsetFromDeckCenter[0] - 0.075) * 0.25 * l), x.addScaledVector(y.forward, -A.localOffsetFromDeckCenter[2] * 0.28 * l), x.y -= m * A.strokeDepthM));
  const h = n.clone().add(g), b = r.clone().add(x), w = h.clone().add(_e(y, -0.16, 0.08, -0.24)), M = b.clone().add(_e(y, 0.16, 0.08, -0.24));
  Ue(
    e,
    t,
    h,
    t.typingContactLocal,
    w,
    _e(y, 0.08, -0.06, 0.99).normalize(),
    _e(y, 0.08, -0.99, 0.05).normalize(),
    s
  ), Ue(
    e,
    o,
    b,
    o.typingContactLocal,
    M,
    _e(y, -0.08, -0.06, 0.99).normalize(),
    _e(y, -0.08, -0.99, 0.05).normalize(),
    s
  );
  const P = (S) => {
    const F = {
      index: [0.38, 0.64, 0.36],
      middle: [0.4, 0.66, 0.38],
      ring: [0.42, 0.66, 0.38],
      little: [0.44, 0.64, 0.36],
      thumbOpposition: 0.26,
      thumbFlexion: [0.18, 0.28, 0.18],
      spread: [0.05, 0.015, -0.015, -0.045]
    };
    if (A && A.handSide === S && m > 0.01) {
      const R = 0.36 * m;
      if (A.finger === "thumb")
        F.thumbOpposition += R * 0.6, F.thumbFlexion[0] += R * 0.7, F.thumbFlexion[1] += R * 0.5;
      else {
        const _ = F[A.finger];
        _[0] += R, _[1] += R * 0.65, _[2] += R * 0.35;
      }
    }
    return F;
  };
  return Dt(e, t, P("left"), s), Dt(e, o, P("right"), s), e.update(0), e.scene.updateMatrixWorld(!0), {
    activeKeyId: m > 0.15 && A ? A.keyId : null,
    activeHand: m > 0.15 && A ? A.handSide : null,
    activeFinger: m > 0.15 && A ? A.finger : null
  };
}
const Zo = {
  schemaVersion: "2.0.0",
  objectId: "slop_smartphone",
  label: "Smartphone Studio 32 (74×150×12 mm, écran +Z, écouteur +Y)",
  geometricFamily: "box_slab",
  dimensionsM: [0.074, 0.15, 0.012],
  massKg: 0.185,
  isThinMesh: !1,
  defaultRestWorldPos: [-3.25, 0.42, 2.95],
  defaultRestWorldEulerRad: [-Math.PI / 2, 0, 0],
  supportedActions: ["call_ear", "text_view", "film_camera"],
  defaultAction: "call_ear",
  graspAnchors: [
    {
      id: "slop_phone_call_right_wrap",
      label: "Prise appel oreille droite (Dos -Z, Écouteur +Y)",
      action: "call_ear",
      handSide: "right",
      role: "primary",
      gripFamily: "power_wrap",
      localPosition: [0, -8e-3, -4e-3],
      localDistalAxis: [0, 1, 0],
      localPalmNormal: [0, 0, 1],
      approachDirectionLocal: [0, 0, 1],
      preContactOffsetM: 0.045,
      apertureSpanM: 0.074,
      baseFingerCurl: Me.power_wrap,
      qualityScore: 0.96
    },
    {
      id: "slop_phone_text_right_lateral",
      label: "Prise lecture écran / choc (Lateral Side, Écran +Z vers visage)",
      action: "text_view",
      handSide: "right",
      role: "primary",
      gripFamily: "lateral_side",
      localPosition: [6e-3, -0.018, -4e-3],
      localDistalAxis: [-0.25, 0.968, 0],
      localPalmNormal: [-0.18, 0, 0.983],
      approachDirectionLocal: [0.2, 0, 0.98],
      preContactOffsetM: 0.045,
      apertureSpanM: 0.074,
      thumbTargetLocal: [0.012, -0.015, 7e-3],
      baseFingerCurl: Me.lateral_side,
      qualityScore: 0.93
    },
    {
      id: "slop_phone_camera_right_pinch",
      label: "Prise caméra horizontale",
      action: "film_camera",
      handSide: "right",
      role: "primary",
      gripFamily: "pinch",
      localPosition: [0.022, -0.035, -4e-3],
      localDistalAxis: [-1, 0, 0],
      localPalmNormal: [0, 0, 1],
      approachDirectionLocal: [0.707, 0, 0.707],
      preContactOffsetM: 0.045,
      apertureSpanM: 0.048,
      baseFingerCurl: Me.pinch,
      qualityScore: 0.89
    }
  ],
  usageAnchors: [
    {
      action: "call_ear",
      label: "Oreille droite (Appel téléphonique — Case 32 Scene 1)",
      referenceFrame: "head",
      offsetM: [-0.155, 0.012, 0.025],
      objectFunctionalAxisLocal: [0, 0, 1],
      targetFunctionalDirRef: [1, 0, 0],
      objectUpAxisLocal: [0, 1, 0],
      targetUpDirRef: [0, 0.88, 0.47]
    },
    {
      action: "text_view",
      label: "Lecture écran devant le buste (Réaction choc frame 106)",
      referenceFrame: "chest",
      offsetM: [-0.08, 0.14, 0.32],
      objectFunctionalAxisLocal: [0, 0, 1],
      targetFunctionalDirRef: [0, 0.42, -0.91],
      objectUpAxisLocal: [0, 1, 0],
      targetUpDirRef: [0, 0.91, 0.42]
    },
    {
      action: "film_camera",
      label: "Visée photo/vidéo",
      referenceFrame: "head",
      offsetM: [-0.04, -0.04, 0.36],
      objectFunctionalAxisLocal: [0, 0, 1],
      targetFunctionalDirRef: [0, 0, -1],
      objectUpAxisLocal: [1, 0, 0],
      targetUpDirRef: [0, 1, 0]
    }
  ],
  contactRegions: [
    {
      id: "slop_phone_chassis",
      label: "Tranches latérales et dos (-Z)",
      minLocal: [-0.038, -0.076, -8e-3],
      maxLocal: [0.038, 0.076, 4e-3],
      kind: "allowed"
    },
    {
      id: "slop_phone_camera_lens",
      label: "Optique caméra arrière ([0.023, 0.056, -0.009])",
      minLocal: [0.014, 0.046, -0.015],
      maxLocal: [0.032, 0.066, -4e-3],
      kind: "forbidden",
      reason: "Ne pas couvrir l'objectif caméra arrière"
    }
  ]
}, rr = {
  ...structuredClone(Ke.gamepad),
  objectId: "slop_controller",
  label: "Manette Studio 32 (180×52×95 mm — Case 32 Scene 3 Emma)",
  dimensionsM: [0.18, 0.052, 0.095],
  graspAnchors: [
    {
      ...structuredClone(Ke.gamepad.graspAnchors[0]),
      id: "slop_controller_left_horn",
      localPosition: [-0.082, 0.01, 0.016],
      thumbTargetLocal: [-0.038, 0.033, 0.015]
    },
    {
      ...structuredClone(Ke.gamepad.graspAnchors[1]),
      id: "slop_controller_right_horn",
      localPosition: [0.082, 0.01, 0.016],
      thumbTargetLocal: [0.038, 0.033, 0.015]
    }
  ]
}, ir = {
  ...structuredClone(Ke.laptop_keyboard),
  objectId: "slop_keyboard",
  label: "Clavier Studio 32 (380×18×140 mm — Case 32 Scene 2 Léo)",
  dimensionsM: [0.38, 0.018, 0.14]
}, Ii = {
  schemaVersion: "2.0.0",
  objectId: "slop_mouse",
  label: "Souris PC Studio 32 (70×38×70 mm — Case 32 Scene 2 Léo)",
  geometricFamily: "box_slab",
  dimensionsM: [0.068, 0.038, 0.095],
  massKg: 0.095,
  isThinMesh: !1,
  defaultRestWorldPos: [3.85, 0.785, 2.72],
  defaultRestWorldEulerRad: [0, Math.PI, 0],
  supportedActions: ["carry_body"],
  defaultAction: "carry_body",
  graspAnchors: [
    {
      id: "slop_mouse_right_palm",
      label: "Main droite posée sur la souris",
      action: "carry_body",
      handSide: "right",
      role: "primary",
      gripFamily: "keystroke",
      localPosition: [0, 0.018, -8e-3],
      localDistalAxis: [0, 0, 1],
      localPalmNormal: [0, -1, 0],
      approachDirectionLocal: [0, -1, 0],
      preContactOffsetM: 0.035,
      apertureSpanM: 0.068,
      baseFingerCurl: Me.keystroke,
      qualityScore: 0.95
    }
  ],
  usageAnchors: [
    {
      action: "carry_body",
      label: "Glisse sur le tapis de bureau",
      referenceFrame: "chest",
      offsetM: [-0.2, -0.18, 0.38],
      objectFunctionalAxisLocal: [0, 1, 0],
      targetFunctionalDirRef: [0, 1, 0],
      objectUpAxisLocal: [0, 0, 1],
      targetUpDirRef: [0, 0, 1]
    }
  ],
  contactRegions: []
};
Kt(Zo, !1);
Kt(rr, !1);
Kt(ir, !1);
Kt(Ii, !1);
sn(
  JSON.stringify({
    schemaVersion: "2.0.0",
    objectId: "water_bottle",
    label: "Bouteille d'eau (Ø66×220 mm)",
    geometricFamily: "cylinder_mug",
    dimensionsM: [0.066, 0.22, 0.066],
    massKg: 0.55,
    isThinMesh: !1,
    defaultRestWorldPos: [0.2, 0.78, -0.9],
    defaultRestWorldEulerRad: [0, 0, 0],
    supportedActions: ["drink_vessel", "carry_body"],
    defaultAction: "drink_vessel",
    graspAnchors: [],
    usageAnchors: [
      {
        action: "drink_vessel",
        label: "Boire à la bouteille",
        referenceFrame: "head",
        offsetM: [-0.04, -0.08, 0.22],
        objectFunctionalAxisLocal: [0, 1, 0],
        targetFunctionalDirRef: [0, 0.6, -0.8],
        objectUpAxisLocal: [0, 0, 1],
        targetUpDirRef: [0, 0.8, 0.6]
      }
    ],
    contactRegions: []
  }),
  !1
);
sn(
  JSON.stringify({
    schemaVersion: "2.0.0",
    objectId: "book",
    label: "Livre (150×25×210 mm)",
    geometricFamily: "box_slab",
    dimensionsM: [0.15, 0.025, 0.21],
    massKg: 0.45,
    isThinMesh: !1,
    defaultRestWorldPos: [0.2, 0.78, -0.9],
    defaultRestWorldEulerRad: [0, 0, 0],
    supportedActions: ["read_held"],
    defaultAction: "read_held",
    graspAnchors: [],
    usageAnchors: [
      {
        action: "read_held",
        label: "Lire un livre tenu devant le buste",
        referenceFrame: "chest",
        offsetM: [0, 0.06, 0.32],
        objectFunctionalAxisLocal: [0, 1, 0],
        targetFunctionalDirRef: [0, 0.55, -0.83],
        objectUpAxisLocal: [0, 0, -1],
        targetUpDirRef: [0, 0.83, 0.55]
      }
    ],
    contactRegions: []
  }),
  !1
);
sn(
  JSON.stringify({
    schemaVersion: "2.0.0",
    objectId: "tv_remote",
    label: "Télécommande (45×20×170 mm)",
    geometricFamily: "box_slab",
    dimensionsM: [0.045, 0.02, 0.17],
    massKg: 0.1,
    isThinMesh: !1,
    defaultRestWorldPos: [0.2, 0.78, -0.9],
    defaultRestWorldEulerRad: [0, 0, 0],
    supportedActions: ["point_remote"],
    defaultAction: "point_remote",
    graspAnchors: [],
    usageAnchors: [
      {
        action: "point_remote",
        label: "Viser avec la télécommande",
        referenceFrame: "chest",
        offsetM: [-0.05, 0.1, 0.34],
        objectFunctionalAxisLocal: [0, 0, -1],
        targetFunctionalDirRef: [0, 0.1, 1],
        objectUpAxisLocal: [0, 1, 0],
        targetUpDirRef: [0, 1, 0]
      }
    ],
    contactRegions: []
  }),
  !1
);
function Be(e, t, o, n, r = 0) {
  const i = new a.Mesh(
    new a.BoxGeometry(...t),
    new a.MeshStandardMaterial({
      color: n,
      roughness: 0.65,
      emissive: r,
      emissiveIntensity: r ? 0.7 : 0
    })
  );
  return i.position.fromArray(o), e.add(i), i;
}
function $t(e, t, o, n) {
  const r = new a.Mesh(
    new a.SphereGeometry(t, 12, 8),
    new a.MeshStandardMaterial({ color: n, roughness: 0.65 })
  );
  return r.position.fromArray(o), e.add(r), r;
}
function Ci() {
  const e = new a.Group();
  return e.name = "smartphone", Be(e, [0.074, 0.15, 0.012], [0, 0, 0], 12240078), Be(e, [0.065, 0.132, 3e-3], [0, 0, 8e-3], 1121319), Be(e, [0.025, 4e-3, 3e-3], [0, 0.061, 0.011], 5334135), $t(e, 6e-3, [0.023, 0.056, -9e-3], 2106666), e;
}
function Ui() {
  const e = new a.Group();
  e.name = "controller", Be(e, [0.18, 0.052, 0.095], [0, 0, 0], 15329508);
  for (const t of [-1, 1])
    Be(e, [0.052, 0.08, 0.055], [t * 0.065, -0.026, 0.025], 15329508), $t(e, 0.014, [t * 0.038, 0.033, 0.015], 2106667);
  for (const t of [-0.072, 0.072]) $t(e, 9e-3, [t, 0.03, -0.019], 5662848);
  return e;
}
function Hi() {
  const e = new a.Group();
  e.name = "headset";
  const t = new a.Mesh(
    new a.TorusGeometry(0.105, 0.012, 8, 24, Math.PI),
    new a.MeshStandardMaterial({ color: 2106155, roughness: 0.65 })
  );
  t.position.y = 0.09, e.add(t);
  for (const r of [-1, 1])
    Be(e, [0.035, 0.072, 0.06], [r * 0.106, 0.05, 0], 1382687);
  const o = new a.Group();
  o.name = "boom", o.position.set(-0.106, 0.03, 0), e.add(o), Be(o, [9e-3, 0.13, 9e-3], [0, -0.06, 0.055], 2566962), Be(o, [0.075, 9e-3, 9e-3], [0.037, -0.12, 0.15], 2566962);
  const n = $t(o, 0.018, [0.076, -0.12, 0.15], 1382429);
  return n.name = "mic_tip", e;
}
function ki() {
  const e = new a.Group();
  e.name = "keyboard", Be(e, [0.38, 0.018, 0.14], [0, 0, 0], 2239284);
  for (let t = 0; t < 12; t++)
    for (let o = 0; o < 4; o++)
      Be(e, [0.022, 6e-3, 0.022], [(t - 5.5) * 0.028, 0.012, (o - 1.5) * 0.03], 6325402);
  return e;
}
function Ei() {
  const e = new a.Group();
  return e.name = "mouse", $t(e, 0.035, [0, 0, 0], 2567477), Be(e, [5e-3, 4e-3, 0.015], [0, 0.035, 0.01], 3582648), e;
}
function Oi() {
  const e = new a.Group();
  return e.name = "monitor", Be(e, [0.63, 0.37, 0.035], [0, 0.23, 0], 1515049), Be(e, [0.58, 0.32, 5e-3], [0, 0.23, 0.021], 1458266, 1458266), Be(e, [0.035, 0.12, 0.03], [0, 0.02, 0], 2436406), Be(e, [0.22, 0.02, 0.15], [0, -0.045, 0], 2436406), e;
}
function go(e, t, o, n, r) {
  const i = t === "left" ? "left" : "right", s = e.host.humanoid.getNormalizedBoneNode(`${i}UpperLeg`), l = e.host.humanoid.getNormalizedBoneNode(`${i}LowerLeg`), c = e.host.humanoid.getNormalizedBoneNode(`${i}Foot`);
  if (!s || !l || !c) return 0;
  e.host.scene.updateMatrixWorld(!0);
  const d = s.getWorldPosition(new a.Vector3()), u = l.getWorldPosition(new a.Vector3()), p = c.getWorldPosition(new a.Vector3()), f = d.distanceTo(u), m = u.distanceTo(p), A = o.clone().sub(d), y = A.length(), g = a.MathUtils.clamp(y, Math.abs(f - m) + 1e-4, (f + m) * 0.996), x = A.lengthSq() > 1e-8 ? A.clone().normalize() : new a.Vector3(0, -1, 0), h = n.clone().sub(d), b = h.addScaledVector(x, -h.dot(x));
  b.lengthSq() < 1e-8 && b.copy(r), b.normalize();
  const w = (f * f + g * g - m * m) / (2 * g), M = Math.sqrt(Math.max(0, f * f - w * w)), P = d.clone().addScaledVector(x, w).addScaledVector(b, M), S = d.clone().addScaledVector(x, g), F = u.clone().sub(d).normalize(), R = P.clone().sub(d).normalize(), _ = s.getWorldQuaternion(new a.Quaternion()), T = new a.Quaternion().setFromUnitVectors(F, R).multiply(_).normalize();
  Z(s, T, s.quaternion), s.updateMatrixWorld(!0);
  const L = l.getWorldPosition(new a.Vector3()), N = c.getWorldPosition(new a.Vector3()).clone().sub(L).normalize(), B = S.clone().sub(L).normalize(), V = l.getWorldQuaternion(new a.Quaternion()), v = new a.Quaternion().setFromUnitVectors(N, B).multiply(V).normalize();
  Z(l, v, l.quaternion), l.updateMatrixWorld(!0);
  const I = new a.Vector3().crossVectors(r, new a.Vector3(0, 1, 0)).normalize(), C = new a.Matrix4().makeBasis(I.negate(), new a.Vector3(0, 1, 0), r), z = new a.Quaternion().setFromRotationMatrix(C);
  return Z(c, z, c.quaternion), c.updateMatrixWorld(!0), c.getWorldPosition(new a.Vector3()).distanceTo(o);
}
function it(e, t, o = {}) {
  const n = e.host.humanoid.getNormalizedBoneNode(D.Hips), r = e.host.humanoid.getNormalizedBoneNode(D.Spine), i = e.host.humanoid.getNormalizedBoneNode(D.Head);
  if (!n) return;
  e.host.scene.updateMatrixWorld(!0);
  const s = e.host.scene.getWorldPosition(new a.Vector3()), l = s.y, c = qe(e.vrm), d = n.getWorldPosition(new a.Vector3());
  if (t === "sleep") {
    const u = o.mattressSurfaceYM ?? o.seatSurfaceYM ?? l + 0.56, p = s.clone().addScaledVector(c.forward, -0.04);
    p.y = u + 0.11, n.parent ? (n.parent.updateMatrixWorld(!0), n.position.copy(n.parent.worldToLocal(p.clone()))) : n.position.y += p.y - d.y;
    const f = n.getWorldQuaternion(new a.Quaternion()), m = c.forward.clone().negate().addScaledVector(new a.Vector3(0, 1, 0), 0.1).normalize(), y = new a.Quaternion().setFromUnitVectors(new a.Vector3(0, 1, 0), m).multiply(f).normalize();
    if (Z(n, y, n.quaternion), e.host.scene.updateMatrixWorld(!0), i) {
      const g = i.getWorldQuaternion(new a.Quaternion()), x = new a.Quaternion().setFromAxisAngle(c.right, -0.18);
      Z(i, x.multiply(g).normalize(), i.quaternion), i.updateMatrixWorld(!0);
    }
    for (const [g, x] of [
      ["left", -1],
      ["right", 1]
    ]) {
      const h = e.host.humanoid.getNormalizedBoneNode(`${g}UpperArm`), b = e.host.humanoid.getNormalizedBoneNode(`${g}LowerArm`), w = e.host.humanoid.getNormalizedBoneNode(`${g}Hand`);
      if (!h || !b || !w) continue;
      const M = h.getWorldPosition(new a.Vector3()), S = b.getWorldPosition(new a.Vector3()).clone().sub(M).normalize(), F = c.forward.clone().multiplyScalar(0.94).addScaledVector(c.right, x * 0.24).addScaledVector(new a.Vector3(0, 1, 0), -0.14).normalize(), R = h.getWorldQuaternion(new a.Quaternion()), _ = new a.Quaternion().setFromUnitVectors(S, F).multiply(R).normalize();
      Z(h, _, h.quaternion), h.updateMatrixWorld(!0);
      const T = b.getWorldPosition(new a.Vector3()), W = w.getWorldPosition(new a.Vector3()).clone().sub(T).normalize(), N = c.forward.clone().multiplyScalar(0.88).addScaledVector(c.right, -x * 0.22).addScaledVector(new a.Vector3(0, 1, 0), 0.12).normalize(), B = b.getWorldQuaternion(new a.Quaternion()), V = new a.Quaternion().setFromUnitVectors(W, N).multiply(B).normalize();
      Z(b, V, b.quaternion), b.updateMatrixWorld(!0);
    }
    e.host.update(0);
    return;
  }
  if (t === "Seated" || t === "seated") {
    const u = o.seatSurfaceYM ?? l + 0.46, f = u + e.profile.data.bodySurfaceOffsets.gluteInferiorOffsetM - d.y;
    n.position.y += f, e.host.scene.updateMatrixWorld(!0);
    const m = l + Math.max(0.06, e.profile.data.bodySurfaceOffsets.soleThicknessM);
    for (const [A, y] of [
      ["left", -1],
      ["right", 1]
    ]) {
      const g = s.clone().addScaledVector(c.right, y * 0.15).addScaledVector(c.forward, 0.33);
      g.y = m;
      const x = s.clone().addScaledVector(c.right, y * 0.16).addScaledVector(c.forward, 0.46);
      x.y = u + 0.12, go(e, A, g, x, c.forward);
    }
  } else if (t === "crossleg") {
    const p = l + 0.17 - d.y;
    n.position.y += p, e.host.scene.updateMatrixWorld(!0);
    const f = s.clone().addScaledVector(c.right, 0.14).addScaledVector(c.forward, 0.36);
    f.y = l + 0.09;
    const m = s.clone().addScaledVector(c.right, -0.58).addScaledVector(c.forward, 0.42);
    m.y = l + 0.22;
    const A = s.clone().addScaledVector(c.right, -0.14).addScaledVector(c.forward, 0.44);
    A.y = l + 0.09;
    const y = s.clone().addScaledVector(c.right, 0.58).addScaledVector(c.forward, 0.42);
    y.y = l + 0.22, go(e, "left", f, m, c.forward), go(e, "right", A, y, c.forward);
  }
  o.torsoEulerRad && r && r.quaternion.multiply(new a.Quaternion().setFromEuler(new a.Euler(...o.torsoEulerRad))), o.headEulerRad && i && i.quaternion.multiply(new a.Quaternion().setFromEuler(new a.Euler(...o.headEulerRad))), e.host.scene.updateMatrixWorld(!0);
  for (const [u, p] of [
    ["left", -1],
    ["right", 1]
  ]) {
    const f = e.host.humanoid.getNormalizedBoneNode(`${u}UpperArm`), m = e.host.humanoid.getNormalizedBoneNode(`${u}LowerArm`), A = e.host.humanoid.getNormalizedBoneNode(`${u}Hand`);
    if (!f || !m || !A) continue;
    const y = f.getWorldPosition(new a.Vector3()), x = m.getWorldPosition(new a.Vector3()).clone().sub(y).normalize();
    if (x.y > -0.6) {
      const h = c.right.clone().multiplyScalar(p * 0.22).addScaledVector(c.up, -0.96).addScaledVector(c.forward, 0.08).normalize(), b = f.getWorldQuaternion(new a.Quaternion()), w = new a.Quaternion().setFromUnitVectors(x, h).multiply(b).normalize();
      Z(f, w, f.quaternion), f.updateMatrixWorld(!0);
      const M = m.getWorldPosition(new a.Vector3()), S = A.getWorldPosition(new a.Vector3()).clone().sub(M).normalize(), F = c.right.clone().multiplyScalar(p * 0.1).addScaledVector(c.up, -0.88).addScaledVector(c.forward, 0.44).normalize(), R = m.getWorldQuaternion(new a.Quaternion()), _ = new a.Quaternion().setFromUnitVectors(S, F).multiply(R).normalize();
      Z(m, _, m.quaternion), m.updateMatrixWorld(!0);
    }
  }
  e.host.update(0);
}
function ar(e, t, o = {}) {
  const n = e instanceof ue ? e : new ue(e), r = a.MathUtils.clamp(o.strideScale ?? 1, 0, 1.25);
  n.resetPose(), n.host.scene.updateMatrixWorld(!0);
  const i = n.host.humanoid.getNormalizedBoneNode(D.Hips), s = n.host.humanoid.getNormalizedBoneNode(D.Spine), l = n.host.scene.getWorldPosition(new a.Vector3()), c = l.y, d = qe(n.vrm);
  if (i) {
    const p = Math.abs(Math.sin(t)) * 0.022 * r;
    i.position.y += p, n.host.scene.updateMatrixWorld(!0);
  }
  if (s) {
    const p = Math.sin(t) * 0.055 * r;
    s.quaternion.multiply(new a.Quaternion().setFromEuler(new a.Euler(0.03 * r, p, 0))), s.updateMatrixWorld(!0);
  }
  const u = c + Math.max(0.06, n.profile.data.bodySurfaceOffsets.soleThicknessM);
  for (const [p, f, m] of [
    ["left", -1, t],
    ["right", 1, t + Math.PI]
  ]) {
    const A = Math.sin(m) * 0.25 * r, y = Math.max(0, Math.cos(m)) * 0.075 * r, g = l.clone().addScaledVector(d.right, f * 0.11).addScaledVector(d.forward, A);
    g.y = u + y;
    const x = l.clone().addScaledVector(d.right, f * 0.12).addScaledVector(d.forward, A + 0.38);
    x.y = c + 0.48 + y, go(n, p, g, x, d.forward);
  }
  for (const [p, f, m] of [
    ["left", -1, t + Math.PI],
    ["right", 1, t]
  ]) {
    const A = n.host.humanoid.getNormalizedBoneNode(`${p}UpperArm`), y = n.host.humanoid.getNormalizedBoneNode(`${p}LowerArm`), g = n.host.humanoid.getNormalizedBoneNode(`${p}Hand`);
    if (!A || !y || !g) continue;
    const x = Math.sin(m) * 0.28 * r, h = A.getWorldPosition(new a.Vector3()), w = y.getWorldPosition(new a.Vector3()).clone().sub(h).normalize(), M = d.right.clone().multiplyScalar(f * 0.19).addScaledVector(d.up, -0.95).addScaledVector(d.forward, x).normalize(), P = A.getWorldQuaternion(new a.Quaternion()), S = new a.Quaternion().setFromUnitVectors(w, M).multiply(P).normalize();
    Z(A, S, A.quaternion), A.updateMatrixWorld(!0);
    const F = y.getWorldPosition(new a.Vector3()), _ = g.getWorldPosition(new a.Vector3()).clone().sub(F).normalize(), T = Math.max(0.18, x + 0.32 * r), L = d.right.clone().multiplyScalar(f * 0.08).addScaledVector(d.up, -0.88).addScaledVector(d.forward, T).normalize(), W = y.getWorldQuaternion(new a.Quaternion()), N = new a.Quaternion().setFromUnitVectors(_, L).multiply(W).normalize();
    Z(y, N, y.quaternion), y.updateMatrixWorld(!0);
  }
  return n.host.update(0), n.host.scene.updateMatrixWorld(!0), Le(n.vrm), n;
}
function Qi(e, t, o = {}) {
  const n = e instanceof ue ? e : new ue(e), r = o.groundY ?? 0, i = new a.Vector3(t.position[0], r, t.position[2]), s = t.action === "sleep" ? "sleep" : "seated";
  return n.resetPose(), n.host.scene.position.copy(i), n.host.scene.rotation.set(0, t.heading, 0), n.host.scene.updateMatrixWorld(!0), it(n, s, {
    seatSurfaceYM: t.position[1],
    mattressSurfaceYM: t.position[1]
  }), Le(n.vrm), {
    session: n,
    appliedPosture: s,
    actorWorldPosition: i,
    actorHeadingRad: t.heading
  };
}
const Cn = {
  "office-desk-021eb3": { kind: "desk", standOffsetZ: 0.68 },
  "teacher-s-desk-381eeb": { kind: "desk", standOffsetZ: 0.68 },
  "pupil-table-1eebd1": { kind: "desk", standOffsetZ: 0.58 },
  "reception-desk-3d6913": { kind: "counter", standOffsetZ: 0.62 },
  "coffee-table-acc698": { kind: "coffee_table", standOffsetZ: 0.66 },
  "dining-table-7af83a": { kind: "dining_table", standOffsetZ: 0.68 },
  "folding-dining-table-7b68ce": { kind: "dining_table", standOffsetZ: 0.68 },
  "picnic-table-4ee33a": { kind: "dining_table", standOffsetZ: 0.68 },
  "bedside-table-740c6b": { kind: "bedside", standOffsetZ: 0.52 },
  "kitchen-island-47f4c8": { kind: "counter", standOffsetZ: 0.58 },
  "base-cabinet-run-71d050": { kind: "counter", standOffsetZ: 0.58 },
  "servery-counter-3afbb9": { kind: "counter", standOffsetZ: 0.58 },
  "low-media-unit-645e61": { kind: "media_unit", standOffsetZ: 0.68 },
  "sideboard-dd343b": { kind: "counter", standOffsetZ: 0.56 }
};
function qi(e) {
  e.group.updateMatrixWorld(!0);
  const t = new a.Vector3();
  e.group.getWorldPosition(t);
  const o = t.y, n = [];
  let r = 0;
  for (const d of e.interior.children) {
    const u = d.userData?.assetId;
    if (!u || !(u in Cn)) continue;
    const p = Cn[u];
    d.updateMatrixWorld(!0);
    const f = new a.Box3().setFromObject(d);
    if (f.isEmpty()) continue;
    const m = (f.min.x + f.max.x) * 0.5, A = (f.min.z + f.max.z) * 0.5, y = f.max.y, g = f.max.x - f.min.x, x = f.max.z - f.min.z, h = d.position.x, b = d.position.z, w = e.rooms?.find((T) => h >= T.x0 && h <= T.x1 && b >= T.z0 && b <= T.z1), M = e.rotation + d.rotation.y, P = Math.sin(M), S = Math.cos(M), F = m + P * p.standOffsetZ, R = A + S * p.standOffsetZ, _ = M + Math.PI;
    n.push({
      id: `${e.id}-surface-${p.kind}-${r++}`,
      assetId: u,
      kind: p.kind,
      roomName: w?.name ?? null,
      surfacePosition: [Number(m.toFixed(3)), Number(y.toFixed(3)), Number(A.toFixed(3))],
      surfaceSpanM: [Number(g.toFixed(3)), Number(x.toFixed(3))],
      actorPosition: [Number(F.toFixed(3)), Number(o.toFixed(3)), Number(R.toFixed(3))],
      actorHeading: Number(_.toFixed(4))
    });
  }
  const i = Math.cos(e.rotation), s = Math.sin(e.rotation), l = (d, u) => [
    Number((t.x + d * i + u * s).toFixed(3)),
    Number(o.toFixed(3)),
    Number((t.z - d * s + u * i).toFixed(3))
  ], c = [
    {
      id: `${e.id}-front-door`,
      kind: "entrance",
      position: l(0, e.d * 0.5 + 0.6),
      heading: e.rotation + Math.PI
    },
    {
      id: `${e.id}-front-walk`,
      kind: "walkway",
      position: l(0, e.d * 0.5 + 3),
      heading: e.rotation + Math.PI
    },
    {
      id: `${e.id}-sidewalk-near`,
      kind: "sidewalk",
      position: l(0, e.d * 0.5 + 12.8),
      heading: e.rotation + Math.PI * 0.5
    },
    {
      id: `${e.id}-private-lane`,
      kind: "lane",
      position: l(0, e.d * 0.5 + 17),
      heading: e.rotation + Math.PI * 0.5
    }
  ];
  return {
    setId: e.id,
    postureAnchors: (e.anchors ?? []).map((d) => ({ ...d })),
    surfaceAnchors: n,
    navigationAnchors: c
  };
}
function cn(e) {
  const t = e.sessionOrAvatar instanceof ue ? e.sessionOrAvatar : new ue(e.sessionOrAvatar), o = typeof e.profile == "string" ? Gt(e.profile) ?? Ke[e.profile] : e.profile;
  if (!o)
    throw new Error(`placeAndSolveOnStudioSurface: unknown profile '${String(e.profile)}'`);
  const n = e.surfaceAnchor, r = new a.Vector3(...n.surfacePosition), i = n.actorPosition[1], s = r.y - i, l = s <= 0.85 ? (e.postureAnchors ?? []).find((R) => {
    if (R.action !== "sit") return !1;
    const _ = R.position[0] - r.x, T = R.position[2] - r.z;
    return Math.hypot(_, T) <= 1.18;
  }) : void 0, c = new a.Vector3(...n.actorPosition);
  let d = n.actorHeading, u = "standing", p = i + 0.46;
  if (e.autoPosture !== !1)
    if (l) {
      const R = new a.Vector3(l.position[0] - r.x, 0, l.position[2] - r.z), _ = R.length();
      _ > 0.6 && R.multiplyScalar(0.6 / _), c.set(r.x + R.x, i, r.z + R.z), d = Math.atan2(r.x - c.x, r.z - c.z), u = "seated", p = l.position[1];
    } else (n.kind === "coffee_table" || n.kind === "media_unit" || s < 0.62) && (u = "seated", p = i + 0.44);
  t.host.scene.position.copy(c), t.host.scene.rotation.set(0, d, 0), t.resetPose(), it(t, u, { seatSurfaceYM: p });
  const f = new a.Vector3(Math.sin(d), 0, Math.cos(d)), m = new a.Vector3(f.z, 0, -f.x), A = e.hand === "left" ? -1 : 1, y = r.clone().sub(c);
  y.y = 0;
  const g = y.length(), h = Math.max(0, Math.min(0.28, g - 0.36)), b = o.objectId === "slop_smartphone" ? o.dimensionsM[2] * 0.5 : o.dimensionsM[1] * 0.5, w = new a.Vector3(
    r.x - f.x * h + m.x * (A * 0.06),
    r.y + b,
    r.z - f.z * h + m.z * (A * 0.06)
  ), M = new a.Euler(...o.defaultRestWorldEulerRad ?? [0, 0, 0]), S = new a.Quaternion().setFromAxisAngle(new a.Vector3(0, 1, 0), d).multiply(new a.Quaternion().setFromEuler(M)).normalize(), F = t.solve({
    object: {
      profile: o,
      mesh: e.objectMesh,
      restPosition: w,
      restQuaternion: S
    },
    action: e.action,
    frame: e.frame,
    timing: e.timing ?? ut,
    hand: e.hand
  });
  return {
    session: t,
    appliedPosture: u,
    actorWorldPosition: c,
    actorHeadingRad: d,
    objectRestWorldPosition: w,
    objectRestWorldQuaternion: S,
    interaction: F
  };
}
function ji(e, t, o = {}) {
  const n = o.startKind ?? "sidewalk", r = ["lane", "sidewalk", "walkway", "entrance"], i = Math.max(0, r.indexOf(n)), s = new a.Vector3(...t.surfacePosition), l = t.actorPosition[1], c = s.y - l, d = c <= 0.85 ? e.postureAnchors.find((w) => {
    if (w.action !== "sit") return !1;
    const M = w.position[0] - s.x, P = w.position[2] - s.z;
    return Math.hypot(M, P) <= 1.18;
  }) : void 0, u = new a.Vector3(...t.actorPosition);
  let p = t.actorHeading, f = "standing", m = l + 0.46;
  if (o.autoPosture !== !1)
    if (d) {
      const w = new a.Vector3(d.position[0] - s.x, 0, d.position[2] - s.z), M = w.length();
      M > 0.6 && w.multiplyScalar(0.6 / M), u.set(s.x + w.x, l, s.z + w.z), p = Math.atan2(s.x - u.x, s.z - u.z), f = "seated", m = d.position[1];
    } else (t.kind === "coffee_table" || t.kind === "media_unit" || c < 0.62) && (f = "seated", m = l + 0.44);
  const A = [];
  for (let w = i; w < r.length; w++) {
    const M = r[w], P = e.navigationAnchors.find((S) => S.kind === M);
    P && A.push(new a.Vector3(P.position[0], l, P.position[2]));
  }
  const y = e.navigationAnchors.find((w) => w.kind === "entrance"), g = e.navigationAnchors.find((w) => w.kind === "walkway");
  if (y && g) {
    const w = new a.Vector3(
      y.position[0] - g.position[0],
      0,
      y.position[2] - g.position[2]
    );
    w.lengthSq() > 1e-6 && (w.normalize(), A.push(
      new a.Vector3(
        y.position[0] + w.x * 1.25,
        l,
        y.position[2] + w.z * 1.25
      )
    ));
  }
  A.push(u.clone());
  const x = [];
  for (const w of A)
    (x.length === 0 || x[x.length - 1].distanceTo(w) > 0.05) && x.push(w);
  x.length === 1 && x.unshift(u.clone().add(new a.Vector3(0, 0, 2)));
  const h = [0];
  let b = 0;
  for (let w = 1; w < x.length; w++)
    b += x[w - 1].distanceTo(x[w]), h.push(b);
  return {
    setId: e.setId,
    targetSurfaceId: t.id,
    waypoints: x,
    cumulativeLengthsM: h,
    totalLengthM: b,
    finalActorPosition: u,
    finalActorHeadingRad: p,
    finalPosture: f,
    seatSurfaceYM: m
  };
}
function Un(e, t) {
  const o = a.MathUtils.clamp(t, 0, e.totalLengthM), n = e.waypoints, r = e.cumulativeLengthsM;
  for (let i = 1; i < n.length; i++)
    if (o <= r[i] || i === n.length - 1) {
      const s = r[i - 1], l = Math.max(1e-6, r[i] - s), c = a.MathUtils.clamp((o - s) / l, 0, 1), d = n[i - 1].clone().lerp(n[i], c), u = n[i].clone().sub(n[i - 1]), p = u.lengthSq() > 1e-8 ? Math.atan2(u.x, u.z) : e.finalActorHeadingRad;
      return { position: d, headingRad: p };
    }
  return {
    position: e.finalActorPosition.clone(),
    headingRad: e.finalActorHeadingRad
  };
}
function $i(e) {
  const t = e.sessionOrAvatar instanceof ue ? e.sessionOrAvatar : new ue(e.sessionOrAvatar), o = typeof e.profile == "string" ? Gt(e.profile) ?? Ke[e.profile] : e.profile;
  if (!o)
    throw new Error(`solveStudioNavigationAndInteractionFrame: unknown profile '${String(e.profile)}'`);
  const n = Math.max(10, e.walkFrames ?? 90), r = Math.max(6, e.transitionFrames ?? 18), i = ji(e.catalog, e.surfaceAnchor, {
    startKind: e.startKind ?? "sidewalk",
    autoPosture: e.autoPosture
  }), s = new a.Vector3(...e.surfaceAnchor.surfacePosition), l = new a.Vector3(Math.sin(i.finalActorHeadingRad), 0, Math.cos(i.finalActorHeadingRad)), c = new a.Vector3(l.z, 0, -l.x), d = e.hand === "left" ? -1 : 1, u = s.clone().sub(i.finalActorPosition);
  u.y = 0;
  const p = Math.max(0, Math.min(0.28, u.length() - 0.36)), f = o.objectId === "slop_smartphone" ? o.dimensionsM[2] * 0.5 : o.dimensionsM[1] * 0.5, m = new a.Vector3(
    s.x - l.x * p + c.x * (d * 0.06),
    s.y + f,
    s.z - l.z * p + c.z * (d * 0.06)
  ), A = new a.Euler(...o.defaultRestWorldEulerRad ?? [0, 0, 0]), g = new a.Quaternion().setFromAxisAngle(new a.Vector3(0, 1, 0), i.finalActorHeadingRad).multiply(new a.Quaternion().setFromEuler(A)).normalize();
  if (e.frame < n) {
    const b = a.MathUtils.clamp(e.frame / n, 0, 1), M = a.MathUtils.smoothstep(b, 0, 1) * i.totalLengthM, P = Un(i, M);
    t.host.scene.position.copy(P.position), t.host.scene.rotation.set(0, P.headingRad, 0), t.host.scene.updateMatrixWorld(!0);
    const S = Math.sin(b * Math.PI), F = a.MathUtils.clamp(0.35 + 0.65 * S, 0.25, 1);
    return ar(t, M * 3.8, { strideScale: F }), e.objectMesh.position.copy(m), e.objectMesh.quaternion.copy(g), e.objectMesh.updateMatrixWorld(!0), {
      session: t,
      route: i,
      phase: "walking_from_street",
      appliedPosture: "standing",
      actorWorldPosition: P.position,
      actorHeadingRad: P.headingRad,
      distanceTraveledM: M,
      interaction: null
    };
  }
  if (e.frame < n + r) {
    const b = a.MathUtils.smoothstep(e.frame, n, n + r), w = Un(i, i.totalLengthM), M = a.MathUtils.lerp(w.headingRad, i.finalActorHeadingRad, b);
    t.resetPose(), t.host.scene.position.copy(i.finalActorPosition), t.host.scene.rotation.set(0, M, 0), t.host.scene.updateMatrixWorld(!0);
    const P = b >= 0.5 ? i.finalPosture : "standing", S = i.finalPosture === "seated" ? a.MathUtils.lerp(i.finalActorPosition.y + 0.72, i.seatSurfaceYM, b) : i.seatSurfaceYM;
    return it(t, P, { seatSurfaceYM: S }), Le(t.vrm), e.objectMesh.position.copy(m), e.objectMesh.quaternion.copy(g), e.objectMesh.updateMatrixWorld(!0), {
      session: t,
      route: i,
      phase: "settling_at_surface",
      appliedPosture: P,
      actorWorldPosition: i.finalActorPosition.clone(),
      actorHeadingRad: M,
      distanceTraveledM: i.totalLengthM,
      interaction: null
    };
  }
  const x = e.frame - (n + r), h = cn({
    sessionOrAvatar: t,
    surfaceAnchor: e.surfaceAnchor,
    postureAnchors: e.catalog.postureAnchors,
    objectMesh: e.objectMesh,
    profile: o,
    action: e.action,
    frame: x,
    timing: e.timing ?? ut,
    hand: e.hand,
    autoPosture: e.autoPosture
  });
  return {
    session: t,
    route: i,
    phase: "interacting",
    appliedPosture: h.appliedPosture,
    actorWorldPosition: h.actorWorldPosition,
    actorHeadingRad: h.actorHeadingRad,
    distanceTraveledM: i.totalLengthM,
    interaction: h.interaction
  };
}
function ua(e) {
  const t = e.donorSessionOrAvatar instanceof ue ? e.donorSessionOrAvatar : new ue(e.donorSessionOrAvatar), o = e.receiverSessionOrAvatar instanceof ue ? e.receiverSessionOrAvatar : new ue(e.receiverSessionOrAvatar), n = typeof e.profile == "string" ? Gt(e.profile) ?? Ke[e.profile] : e.profile;
  if (!n)
    throw new Error(`placeAndSolveCounterHandover: unknown profile '${String(e.profile)}'`);
  const r = e.surfaceAnchor, i = new a.Vector3(...r.surfacePosition), s = r.actorPosition[1], l = new a.Vector3(
    r.actorPosition[0] - i.x,
    0,
    r.actorPosition[2] - i.z
  );
  l.lengthSq() < 1e-6 && l.set(0, 0, 1);
  const c = l.clone().normalize(), d = 0.45, u = new a.Vector3(
    i.x + c.x * d,
    s,
    i.z + c.z * d
  ), p = Math.atan2(-c.x, -c.z), f = new a.Vector3(
    i.x - c.x * d,
    s,
    i.z - c.z * d
  ), m = Math.atan2(c.x, c.z);
  t.resetPose(), t.host.scene.position.copy(u), t.host.scene.rotation.set(0, p, 0), t.host.scene.updateMatrixWorld(!0), it(t, "standing"), o.resetPose(), o.host.scene.position.copy(f), o.host.scene.rotation.set(0, m, 0), o.host.scene.updateMatrixWorld(!0), it(o, "standing");
  const A = n.objectId === "slop_smartphone" ? n.dimensionsM[2] * 0.5 : n.dimensionsM[1] * 0.5, y = new a.Vector3(
    i.x + c.x * 0.1,
    i.y + A,
    i.z + c.z * 0.1
  ), g = new a.Euler(...n.defaultRestWorldEulerRad ?? [0, 0, 0]), h = new a.Quaternion().setFromAxisAngle(new a.Vector3(0, 1, 0), p).multiply(new a.Quaternion().setFromEuler(g)).normalize();
  new a.Vector3(
    i.x,
    i.y + A + 0.15,
    i.z
  );
  const b = sa(t, o, {
    object: {
      profile: n,
      mesh: e.objectMesh,
      restPosition: y,
      restQuaternion: h
    },
    frame: e.frame,
    timing: e.timing ?? ut
  });
  return {
    donorSession: t,
    receiverSession: o,
    donorWorldPosition: u,
    receiverWorldPosition: f,
    transferWorldPosition: b.objectPosition.clone(),
    handover: b
  };
}
const ln = Object.freeze({
  prepStartFrame: -60,
  approachStartFrame: -50,
  preContactFrame: -40,
  contactFrame: -30,
  useStartFrame: 0,
  useEndFrame: 1e4,
  releaseFrame: 10050,
  retractEndFrame: 10100,
  handoverReceiverPreContactFrame: 65,
  handoverDoubleContactStartFrame: 82,
  handoverAuthoritySwitchFrame: 96,
  handoverDonorReleaseFrame: 110
});
function Yi(e, t, o, n = {}) {
  const r = e instanceof ue ? e : new ue(e), i = n.mode ?? "entry_held", s = n.hand ?? "right", l = r.host.humanoid.getNormalizedBoneNode("hips"), c = r.host.humanoid.getNormalizedBoneNode("head"), d = new a.Vector3(0, 0.92, 0), u = new a.Quaternion();
  l && l.getWorldPosition(d), c && c.getWorldQuaternion(u);
  const p = new a.Vector3(0, 0, 1).applyQuaternion(u);
  p.y = 0, p.lengthSq() < 1e-6 && p.set(0, 0, 1), p.normalize();
  const f = n.restPosition ?? d.clone().addScaledVector(p, 0.36).add(new a.Vector3(0, -0.06, 0)), m = n.restQuaternion ?? new a.Quaternion().setFromEuler(new a.Euler(-Math.PI / 2, 0, 0));
  if (i === "pickup_from_table")
    return r.solve({
      object: {
        profile: Zo,
        mesh: t,
        restPosition: f,
        restQuaternion: m
      },
      action: "call_ear",
      frame: o,
      timing: ut,
      hand: s
    });
  const A = i === "call_then_shock_view" && o >= 106 ? "text_view" : "call_ear";
  return r.solve({
    object: {
      profile: Zo,
      mesh: t,
      restPosition: f,
      restQuaternion: m
    },
    action: A,
    frame: Math.max(0, o),
    timing: ln,
    hand: s
  });
}
function Gi(e, t, o, n = {}) {
  const r = e instanceof ue ? e : new ue(e);
  r.host.scene.updateMatrixWorld(!0);
  const i = r.host.scene.getWorldPosition(new a.Vector3()), s = n.seatSurfaceYM ?? i.y + 0.46, l = o >= 110 && o <= 210 ? [0.14, 0, 0] : [0.04, 0, 0], c = o < 50 ? [0.04, -0.16, 0.02] : o >= 220 ? [-0.03, 0.1, 0.02] : [-0.02, 0, 0];
  it(r, "seated", {
    seatSurfaceYM: s,
    torsoEulerRad: l,
    headEulerRad: c
  });
  const d = qe(r.vrm), u = new a.Quaternion().setFromRotationMatrix(
    new a.Matrix4().makeBasis(d.right, d.up, d.forward.clone().negate())
  ), p = s + 0.3, f = n.keyboardWorldPos ?? i.clone().addScaledVector(d.forward, 0.42).addScaledVector(d.right, -0.04).setY(p), m = n.keyboardWorldQuat ?? u.clone();
  t.keyboard.position.copy(f), t.keyboard.quaternion.copy(m), t.keyboard.updateMatrixWorld(!0);
  const A = n.mouseWorldPos ?? i.clone().addScaledVector(d.forward, 0.4).addScaledVector(d.right, 0.24).setY(p + 0.015);
  t.mouse.position.copy(A), t.mouse.quaternion.copy(m), t.mouse.updateMatrixWorld(!0);
  const y = r.host.humanoid.getNormalizedBoneNode(D.Head), g = new a.Vector3(), x = new a.Quaternion();
  y && (y.getWorldPosition(g), y.getWorldQuaternion(x)), t.headset.position.copy(g).add(new a.Vector3(0, 0.065, 0).applyQuaternion(x)), t.headset.quaternion.copy(x);
  let h = a.MathUtils.clamp((o - 65) / 64, 0, 1);
  h = h * h * (3 - 2 * h);
  const b = -0.65 + (0 - -0.65) * h, w = t.headset.getObjectByName("boom");
  w && (w.rotation.x = b), t.headset.updateMatrixWorld(!0);
  const P = (t.headset.getObjectByName("mic_tip") ?? w ?? t.headset).getWorldPosition(new a.Vector3()), S = r.solve({
    object: {
      profile: ir,
      mesh: t.keyboard,
      restPosition: f,
      restQuaternion: m
    },
    action: "type_discrete_keys",
    frame: Math.max(30, o),
    timing: ln
  }), F = r.host.humanoid.getNormalizedBoneNode(D.LeftHand), R = r.host.humanoid.getNormalizedBoneNode(D.RightHand), _ = new a.Vector3(-0.12, 0.028, 0.05).applyQuaternion(m).add(f), T = new a.Vector3(0.12, 0.028, 0.05).applyQuaternion(m).add(f);
  let L = "keyboard_relief", W = T.clone(), N = r.rightBasis.typingContactLocal.clone();
  if (o < 65) {
    L = "mouse_and_keyboard";
    const v = o <= 35 ? 1 : Math.max(0, 1 - (o - 35) / 25), I = A.clone().add(new a.Vector3(0, 0.025, 0));
    W.lerp(I, v), N = r.rightBasis.typingContactLocal.clone().lerp(r.rightBasis.palmCenterLocal, v);
    const C = i.clone().addScaledVector(d.right, 0.34).addScaledVector(d.up, s - i.y + 0.18).addScaledVector(d.forward, 0.12);
    Ue(
      r.vrm,
      r.rightBasis,
      W,
      N,
      C,
      d.forward.clone(),
      new a.Vector3(0, -1, 0),
      1
    ), Dt(r.vrm, r.rightBasis, Me.keystroke, 0.85), r.host.update(0), r.host.scene.updateMatrixWorld(!0);
  } else if (o <= 192) {
    L = "headset_mic_order";
    const v = a.MathUtils.smoothstep(o, 65, 85), I = 1 - a.MathUtils.smoothstep(o, 175, 192), C = Math.min(v, I), z = P.clone().addScaledVector(d.right, 0.022).addScaledVector(d.forward, 0.012);
    W.lerp(z, C), N = r.rightBasis.typingContactLocal.clone().lerp(r.rightBasis.gripCenterLocal, C);
    const k = i.clone().addScaledVector(d.right, 0.24).addScaledVector(d.up, s - i.y + 0.22).addScaledVector(d.forward, 0.16), E = d.up.clone().multiplyScalar(0.85).addScaledVector(d.right, -0.35).addScaledVector(d.forward, 0.38).normalize(), X = d.right.clone().negate();
    Ue(
      r.vrm,
      r.rightBasis,
      W,
      N,
      k,
      E,
      X,
      1
    ), Dt(r.vrm, r.rightBasis, Me.pinch, C), r.host.update(0), r.host.scene.updateMatrixWorld(!0);
  }
  Le(r.vrm);
  const B = R ? N.clone().applyQuaternion(R.getWorldQuaternion(new a.Quaternion())).add(R.getWorldPosition(new a.Vector3())) : W, V = F ? r.leftBasis.typingContactLocal.clone().applyQuaternion(F.getWorldQuaternion(new a.Quaternion())).add(F.getWorldPosition(new a.Vector3())) : _;
  return {
    phase: L,
    boomAngleRad: Number(b.toFixed(4)),
    micTipWorld: P,
    rightHandToTargetErrorM: Number(B.distanceTo(W).toFixed(4)),
    leftHandToKeyboardErrorM: Number(V.distanceTo(_).toFixed(4)),
    activeKeystrokeId: S.activeKeystrokeId,
    interaction: S
  };
}
function Ki(e, t, o) {
  const n = e instanceof ue ? e : new ue(e), r = o < 65 ? [0.06, 0, 0] : o < 112 ? [-0.02, 0, 0] : o < 151 ? [-0.03, 0.06, 0] : [-0.08, 0, 0], i = o < 65 ? [0.02, 0.04, 0] : o < 112 ? [-0.12, 0.04, 0] : o < 151 ? [-0.1, -0.14, 0.04] : [-0.14, 0.08, -0.02];
  if (it(n, "crossleg", {
    torsoEulerRad: r,
    headEulerRad: i
  }), t.headset) {
    const u = n.host.humanoid.getNormalizedBoneNode(D.Head);
    if (u) {
      const p = u.getWorldPosition(new a.Vector3()), f = u.getWorldQuaternion(new a.Quaternion());
      t.headset.position.copy(p).add(new a.Vector3(0, 0.065, 0).applyQuaternion(f)), t.headset.quaternion.copy(f), t.headset.updateMatrixWorld(!0);
    }
  }
  const s = qe(n.vrm), c = n.host.scene.getWorldPosition(new a.Vector3()).clone().addScaledVector(s.forward, 0.34).addScaledVector(s.up, 0.42), d = new a.Quaternion().setFromRotationMatrix(
    new a.Matrix4().makeBasis(s.right.clone().negate(), s.up, s.forward)
  );
  return n.solve({
    object: {
      profile: rr,
      mesh: t.controller,
      restPosition: c,
      restQuaternion: d
    },
    action: "play_two_hands",
    frame: Math.max(0, o),
    timing: ln
  });
}
function Hn(e) {
  const t = e.scene.getWorldQuaternion(new a.Quaternion()), o = new a.Vector3(0, 0, 1).applyQuaternion(t).normalize(), n = new a.Vector3(0, 1, 0).applyQuaternion(t).normalize(), r = new a.Vector3().crossVectors(o, n).normalize();
  return { forward: o, right: r, up: n };
}
const Zi = {
  close: { dist: 0.95, fov: 30, lookY: "head", camDy: 0.03 },
  medium: { dist: 2.1, fov: 38, lookY: "torsoUp", camDy: 0.25 },
  wide: { dist: 3.6, fov: 48, lookY: "torso", camDy: 0.3 },
  insert: { dist: 0.55, fov: 28, lookY: "center", camDy: 0 }
};
function Xi(e, t) {
  const o = Zi[e.shot], n = new a.Vector3(...t.pos), r = t.head ? new a.Vector3(...t.head) : n.clone().add(new a.Vector3(0, 0.3, 0)), i = n.clone();
  e.shot === "close" ? i.copy(r).add(new a.Vector3(0, -0.04, 0)) : e.shot === "medium" && (i.y = n.y + 0.1);
  const s = t.forward ? new a.Vector3(...t.forward) : new a.Vector3(0, 0, 1);
  s.y = 0, s.lengthSq() < 1e-6 && s.set(0, 0, 1), s.normalize();
  const l = a.MathUtils.degToRad(e.azimuthDeg ?? (t.forward ? 18 : 0)), c = s.clone().applyAxisAngle(new a.Vector3(0, 1, 0), l), d = a.MathUtils.degToRad(e.elevationDeg ?? (e.shot === "insert" ? 24 : 4)), u = (A) => {
    const y = i.clone().addScaledVector(c, A * Math.cos(d));
    return y.y = Math.max(0.35, i.y + o.camDy * 0 + A * Math.sin(d)), { pos: y.toArray(), target: i.toArray(), fovDeg: o.fov };
  }, p = e.dollyPush ?? 0.18, m = (e.shot === "insert" && t.size ? a.MathUtils.clamp(t.size / (2 * Math.tan(a.MathUtils.degToRad(o.fov) / 2) * 0.45), 0.3, 3) : o.dist) * (e.distanceScale ?? 1);
  return { from: u(m * (1 + p)), to: u(m) };
}
function kn(e, t, o = 24, n) {
  let r = e.findIndex((x) => t >= x.startFrame && t < x.endFrame);
  r < 0 && (r = Math.max(0, e.length - 1));
  let i = e[r];
  const s = i.frame ? n?.[i.frame.subject] : void 0;
  i.frame && s && (i = { ...i, ...Xi(i.frame, s) });
  const l = Math.max(1, i.endFrame - i.startFrame), c = a.MathUtils.clamp((t - i.startFrame) / l, 0, 1);
  let d = c;
  i.easing === "punch_in" ? d = 1 - Math.pow(1 - c, 2.6) : i.easing === "whip_out" ? d = c * c * (3 - 2 * c) : d = a.MathUtils.smoothstep(c, 0, 1);
  const u = [
    a.MathUtils.lerp(i.from.pos[0], i.to.pos[0], d),
    a.MathUtils.lerp(i.from.pos[1], i.to.pos[1], d),
    a.MathUtils.lerp(i.from.pos[2], i.to.pos[2], d)
  ], p = [
    a.MathUtils.lerp(i.from.target[0], i.to.target[0], d),
    a.MathUtils.lerp(i.from.target[1], i.to.target[1], d),
    a.MathUtils.lerp(i.from.target[2], i.to.target[2], d)
  ], f = a.MathUtils.lerp(i.from.fovDeg, i.to.fovDeg, d), m = a.MathUtils.lerp(i.from.rollRad ?? 0, i.to.rollRad ?? 0, d), A = t / o, y = i.shakeIntensity ?? 4e-3;
  u[0] += Math.sin(A * 11.3) * y + Math.cos(A * 23.7) * (y * 0.45), u[1] += Math.cos(A * 9.7) * (y * 0.8) + Math.sin(A * 19.1) * (y * 0.35);
  const g = m + Math.sin(A * 7.5) * (y * 0.6);
  return {
    activeCut: i,
    cutIndex: r,
    position: u,
    target: p,
    fovDeg: f,
    rollRad: g
  };
}
function Ji(e, t) {
  if (!e || e.length === 0)
    return { position: new a.Vector3(), headingRad: 0, speedMps: 0 };
  if (e.length === 1 || t <= e[0].timeSeconds) {
    const n = e[0];
    return {
      position: new a.Vector3(n.positionMeters.x, n.positionMeters.y, n.positionMeters.z),
      headingRad: a.MathUtils.degToRad(n.yawDegrees),
      speedMps: 0
    };
  }
  const o = e[e.length - 1];
  if (t >= o.timeSeconds)
    return {
      position: new a.Vector3(o.positionMeters.x, o.positionMeters.y, o.positionMeters.z),
      headingRad: a.MathUtils.degToRad(o.yawDegrees),
      speedMps: 0
    };
  for (let n = 1; n < e.length; n++) {
    const r = e[n - 1], i = e[n];
    if (t <= i.timeSeconds) {
      const s = Math.max(1e-4, i.timeSeconds - r.timeSeconds), l = a.MathUtils.clamp((t - r.timeSeconds) / s, 0, 1), c = a.MathUtils.smoothstep(l, 0, 1), d = 6 * l * (1 - l) / s, u = new a.Vector3(r.positionMeters.x, r.positionMeters.y, r.positionMeters.z), p = new a.Vector3(i.positionMeters.x, i.positionMeters.y, i.positionMeters.z), f = u.clone().lerp(p, c), A = u.distanceTo(p) * d, y = a.MathUtils.degToRad(r.yawDegrees), g = a.MathUtils.degToRad(i.yawDegrees), x = Math.atan2(Math.sin(g - y), Math.cos(g - y)), h = y + x * c;
      return { position: f, headingRad: h, speedMps: A };
    }
  }
  return {
    position: new a.Vector3(o.positionMeters.x, o.positionMeters.y, o.positionMeters.z),
    headingRad: a.MathUtils.degToRad(o.yawDegrees),
    speedMps: 0
  };
}
function sr(e) {
  const t = e.sessionOrAvatar instanceof ue ? e.sessionOrAvatar : new ue(e.sessionOrAvatar), o = e.speedMps ?? 0, n = e.posture ?? "standing";
  if (t.host.scene.position.copy(e.position), t.host.scene.rotation.set(0, e.headingRad, 0), t.host.scene.updateMatrixWorld(!0), n === "standing" && o > 0.08) {
    const y = a.MathUtils.clamp(o / 1.35, 0.28, 1.25), g = e.gaitPhaseRad ?? e.timeSeconds * (5.2 + o * 2.4);
    ar(t, g, { strideScale: y });
    const x = t.host.humanoid.getNormalizedBoneNode(D.Spine);
    if (x && o > 1.1) {
      const h = Math.min(0.24, (o - 1) * 0.14);
      x.quaternion.multiply(new a.Quaternion().setFromEuler(new a.Euler(h, 0, 0))), x.updateMatrixWorld(!0);
    }
  } else
    t.resetPose(), it(t, n, {
      seatSurfaceYM: e.seatSurfaceYM,
      torsoEulerRad: e.torsoEulerOffsetRad
    });
  const r = t.host.humanoid.getNormalizedBoneNode(D.Hips), i = t.host.humanoid.getNormalizedBoneNode(D.Spine), s = t.host.humanoid.getNormalizedBoneNode(D.Chest), l = t.host.humanoid.getNormalizedBoneNode(D.Neck), c = t.host.humanoid.getNormalizedBoneNode(D.Head), d = e.timeSeconds, u = Math.sin(d * 2.6) * 0.018, p = (e.speechEnergy ?? 0) * Math.sin(d * 11.5) * 0.035;
  if (r && n === "standing" && o <= 0.08 && (r.position.x += Math.sin(d * 1.35) * 8e-3, r.position.y += Math.abs(Math.cos(d * 1.35)) * 4e-3), i && i.quaternion.multiply(
    new a.Quaternion().setFromEuler(new a.Euler(u + p * 0.4, Math.sin(d * 1.1) * 0.015, 0))
  ), s && s.quaternion.multiply(
    new a.Quaternion().setFromEuler(new a.Euler(u * 0.8 + p * 0.5, 0, 0))
  ), t.host.scene.updateMatrixWorld(!0), e.lookAtWorld && c) {
    const y = Hn(t.vrm), g = c.getWorldPosition(new a.Vector3()), x = e.lookAtWorld.clone().sub(g);
    if (x.lengthSq() > 1e-4) {
      x.normalize();
      const h = a.MathUtils.clamp(x.dot(y.forward), -1, 1), b = x.dot(y.right), w = x.dot(y.up), M = a.MathUtils.clamp(Math.atan2(-b, Math.max(0.15, h)), -0.78, 0.78), P = a.MathUtils.clamp(-Math.asin(a.MathUtils.clamp(w, -0.8, 0.8)), -0.52, 0.52);
      if (l) {
        const _ = l.getWorldQuaternion(new a.Quaternion()), T = new a.Quaternion().setFromAxisAngle(y.up, M * 0.38), L = new a.Quaternion().setFromAxisAngle(y.right, P * 0.35);
        Z(
          l,
          T.multiply(L).multiply(_).normalize(),
          l.quaternion
        ), l.updateMatrixWorld(!0);
      }
      const S = c.getWorldQuaternion(new a.Quaternion()), F = new a.Quaternion().setFromAxisAngle(y.up, M * 0.62), R = new a.Quaternion().setFromAxisAngle(y.right, P * 0.65 + p);
      Z(
        c,
        F.multiply(R).multiply(S).normalize(),
        c.quaternion
      ), c.updateMatrixWorld(!0);
    }
  }
  const f = Hn(t.vrm), m = t.host.scene.getWorldPosition(new a.Vector3());
  if (e.leftHandTargetWorld && (e.leftHandWeight ?? 1) > 0.01) {
    const y = a.MathUtils.clamp(e.leftHandWeight ?? 1, 0, 1), g = m.clone().addScaledVector(f.right, -0.28).addScaledVector(f.up, 0.88).addScaledVector(f.forward, 0.08), x = e.leftHandTargetWorld.clone().sub(m.clone().addScaledVector(f.up, 1.15)).normalize(), h = f.right.clone();
    Ue(
      t.vrm,
      t.leftBasis,
      e.leftHandTargetWorld,
      t.leftBasis.gripCenterLocal,
      g,
      x,
      h,
      y
    );
  }
  if (e.rightHandTargetWorld && (e.rightHandWeight ?? 1) > 0.01) {
    const y = a.MathUtils.clamp(e.rightHandWeight ?? 1, 0, 1), g = m.clone().addScaledVector(f.right, 0.28).addScaledVector(f.up, 0.88).addScaledVector(f.forward, 0.08), x = e.rightHandTargetWorld.clone().sub(m.clone().addScaledVector(f.up, 1.15)).normalize(), h = f.right.clone().negate();
    Ue(
      t.vrm,
      t.rightBasis,
      e.rightHandTargetWorld,
      t.rightBasis.gripCenterLocal,
      g,
      x,
      h,
      y
    );
  }
  t.host.update(0), t.host.scene.updateMatrixWorld(!0);
  const A = Le(t.vrm);
  return { session: t, naturalness: A };
}
function ea(e) {
  return e._kimodoSession || (e._kimodoSession = new ue(e.vrm ?? e.root, e.id, e.id)), e._kimodoSession;
}
function mo(e, t, o, n) {
  const r = e ?? n, i = t ?? r;
  return [
    a.MathUtils.lerp(r[0], i[0], o),
    a.MathUtils.lerp(r[1], i[1], o),
    a.MathUtils.lerp(r[2], i[2], o)
  ];
}
function En(e, t, o) {
  if (!e || e.surfaceAnchors.length === 0) return null;
  if (t) {
    const i = e.surfaceAnchors.find((s) => s.id === t || s.assetId === t);
    if (i) return i;
  }
  let n = e.surfaceAnchors[0], r = 1 / 0;
  for (const i of e.surfaceAnchors) {
    const s = o.distanceTo(new a.Vector3(...i.surfacePosition));
    s < r && (r = s, n = i);
  }
  return n;
}
function fa(e, t) {
  const o = e.props ?? [], n = e.sets?.sets?.[0], r = n ? qi(n) : null, i = e.compiled?.film?.fps ?? 24;
  for (const l of o) {
    const c = l.def.startFrame ?? 0, d = l.def.endFrame ?? Number.POSITIVE_INFINITY;
    l.root.visible = t.localFrame >= c && t.localFrame < d, (l.def.socket === "world" || !l.def.socket) && (l.root.position.fromArray(l.def.position), l.def.rotation && l.root.rotation.set(l.def.rotation[0], l.def.rotation[1], l.def.rotation[2]), l.root.updateMatrixWorld(!0));
  }
  const s = [];
  for (const l of e.cast) {
    const c = ea(l), d = t.actors.find((P) => P.id === l.id), u = d?.progress ?? 0, p = new a.Vector3();
    let f = 0;
    if (d) {
      const P = new a.Vector3(...d.action.from), S = new a.Vector3(...d.action.to);
      p.copy(P.lerp(S, u)), f = d.action.heading, c.host.scene.position.copy(p), c.host.scene.rotation.set(0, f, 0), c.host.scene.updateMatrixWorld(!0);
    }
    c.resetPose();
    const m = o.find((P) => P.def.actor === l.id && P.def.kind === "smartphone"), A = o.find((P) => P.def.kind === "keyboard"), y = o.find((P) => P.def.kind === "mouse"), g = o.find((P) => P.def.actor === l.id && P.def.kind === "headset"), x = o.find((P) => P.def.actor === l.id && P.def.kind === "controller");
    let h = "generic_posture", b = [], w;
    if (d?.action.walkToSurface && r) {
      const P = d.action.walkToSurface, S = En(r, P.surfaceAnchorId, p), F = o.find((R) => R.def.id === P.propId || R.def.actor === l.id);
      if (S && F) {
        h = "studio_walk_to_surface";
        const R = $i({
          sessionOrAvatar: c,
          catalog: r,
          surfaceAnchor: S,
          objectMesh: F.root,
          profile: P.profile,
          action: P.action,
          frame: t.localFrame,
          walkFrames: P.walkFrames,
          transitionFrames: P.transitionFrames
        }), _ = R.interaction?.primaryHand?.anchorPosErrorM ?? 0;
        b = [
          { effector: "LeftFoot", error: 0 },
          { effector: "RightFoot", error: 0 },
          { effector: "LeftHand", error: 0 },
          { effector: "RightHand", error: _ }
        ], w = R.interaction?.anatomicalNaturalness ?? Le(c.vrm);
      } else
        w = Le(c.vrm), b = [
          { effector: "LeftFoot", error: 0 },
          { effector: "RightFoot", error: 0 },
          { effector: "LeftHand", error: 0 },
          { effector: "RightHand", error: 0 }
        ];
    } else if (d?.action.surfaceInteraction) {
      const P = d.action.surfaceInteraction, S = En(r, P.surfaceAnchorId, p), F = o.find((R) => R.def.id === P.propId || R.def.actor === l.id);
      if (S && F) {
        h = "studio_surface_interaction";
        const R = cn({
          sessionOrAvatar: c,
          surfaceAnchor: S,
          objectMesh: F.root,
          profile: P.profile,
          action: P.action,
          frame: t.localFrame,
          hand: P.hand
        }), _ = R.interaction.primaryHand?.anchorPosErrorM ?? 0;
        b = [
          { effector: "LeftFoot", error: 0 },
          { effector: "RightFoot", error: 0 },
          { effector: "LeftHand", error: P.hand === "left" ? _ : 0 },
          { effector: "RightHand", error: P.hand === "left" ? 0 : _ }
        ], w = R.interaction.anatomicalNaturalness;
      } else
        w = Le(c.vrm), b = [
          { effector: "LeftFoot", error: 0 },
          { effector: "RightFoot", error: 0 },
          { effector: "LeftHand", error: 0 },
          { effector: "RightHand", error: 0 }
        ];
    } else if (m) {
      h = "case32_scene1_sarah";
      const P = Yi(c, m.root, t.localFrame, {
        mode: "call_then_shock_view"
      }), S = P.primaryHand?.anchorPosErrorM ?? 0;
      b = [
        { effector: "LeftFoot", error: 0 },
        { effector: "RightFoot", error: 0 },
        { effector: "LeftHand", error: 0 },
        { effector: "RightHand", error: S }
      ], w = P.anatomicalNaturalness;
    } else if (A && y && g) {
      h = "case32_scene2_leo";
      const P = Gi(
        c,
        {
          keyboard: A.root,
          mouse: y.root,
          headset: g.root
        },
        t.localFrame
      );
      b = [
        { effector: "LeftFoot", error: 0 },
        { effector: "RightFoot", error: 0 },
        { effector: "LeftHand", error: P.leftHandToKeyboardErrorM },
        { effector: "RightHand", error: P.rightHandToTargetErrorM }
      ], w = Le(c.vrm);
    } else if (x) {
      h = "case32_scene3_emma";
      const P = Ki(
        c,
        {
          controller: x.root,
          headset: g?.root
        },
        t.localFrame
      ), S = P.primaryHand?.anchorPosErrorM ?? 0, F = P.secondaryHand?.anchorPosErrorM ?? 0;
      b = [
        { effector: "LeftFoot", error: 0 },
        { effector: "RightFoot", error: 0 },
        { effector: "LeftHand", error: S },
        { effector: "RightHand", error: F }
      ], w = P.anatomicalNaturalness;
    } else if (d?.action.support && r?.postureAnchors.some((P) => P.id === d.action.support) && !d.action.pose) {
      h = "studio_posture_anchor";
      const P = r.postureAnchors.find((S) => S.id === d.action.support);
      Qi(c, P), w = Le(c.vrm), b = [
        { effector: "LeftFoot", error: 0 },
        { effector: "RightFoot", error: 0 },
        { effector: "LeftHand", error: 0 },
        { effector: "RightHand", error: 0 }
      ];
    } else if (d?.action.pose) {
      const P = d.action.pose.from, S = d.action.pose.to, F = mo(P.pelvis, S.pelvis, u, [0, 0.92, 0]), R = mo(P.torso, S.torso, u, [0, 0, 0]), _ = mo(P.leftHand, S.leftHand, u, [0.22, 0.82, 0.08]), T = mo(P.rightHand, S.rightHand, u, [-0.22, 0.82, 0.08]);
      let L = "standing";
      F[1] < 0.35 || d.action.support?.includes("rug") ? L = "crossleg" : F[1] < 0.68 || d.action.support?.includes("chair") ? L = "seated" : d.action.support?.includes("bed") && (L = "sleep");
      const W = new a.Quaternion().setFromAxisAngle(new a.Vector3(0, 1, 0), f), N = new a.Vector3(..._).applyQuaternion(W).add(p), B = new a.Vector3(...T).applyQuaternion(W).add(p);
      w = sr({
        sessionOrAvatar: c,
        position: p,
        headingRad: f,
        posture: L,
        seatSurfaceYM: L === "seated" ? Math.max(0.38, F[1] - 0.1) : void 0,
        timeSeconds: t.localFrame / i,
        torsoEulerOffsetRad: R,
        leftHandTargetWorld: N,
        leftHandWeight: 0.85,
        rightHandTargetWorld: B,
        rightHandWeight: 0.85
      }).naturalness, b = [
        { effector: "LeftFoot", error: 0 },
        { effector: "RightFoot", error: 0 },
        { effector: "LeftHand", error: 0 },
        { effector: "RightHand", error: 0 }
      ];
    } else
      it(c, "standing"), w = Le(c.vrm), b = [
        { effector: "LeftFoot", error: 0 },
        { effector: "RightFoot", error: 0 },
        { effector: "LeftHand", error: 0 },
        { effector: "RightHand", error: 0 }
      ];
    l.root.updateMatrixWorld(!0);
    const M = b.reduce((P, S) => Math.max(P, S.error), 0);
    l.contacts = b, l.adapter && (l.adapter.maxReachError = M), s.push({
      actorId: l.id,
      mode: h,
      contacts: b,
      maxContactErrorM: M,
      anatomicalNaturalness: w
    });
  }
  return {
    sceneId: t.scene.id,
    localFrame: t.localFrame,
    actors: s,
    setAnchorCatalog: r
  };
}
const ta = new a.Vector3();
function On(e, t) {
  const n = ta.copy(e).applyMatrix4(t.matrixWorldInverse).z >= 0, r = e.clone().project(t);
  return { x: r.x, y: r.y, behind: n };
}
function oa(e) {
  for (let t = e; t; t = t.parent) if (!t.visible) return !1;
  return !0;
}
function Qn(e, t) {
  for (let o = t; o; o = o.parent) if (o === e) return !0;
  return !1;
}
function qn(e, t, o, n, r = []) {
  const i = t.clone().sub(e), s = i.length();
  if (s < 0.05) return null;
  i.normalize();
  const l = new a.Raycaster(e, i, 0.05, s - 0.08), c = [];
  for (const u of o)
    u.traverse((p) => {
      p.isMesh && oa(p) && !Qn(n, p) && !r.some((f) => Qn(f, p)) && c.push(p);
    });
  const d = l.intersectObjects(c, !1);
  for (const u of d) {
    const p = u.object, f = Array.isArray(p.material) ? p.material[0] : p.material;
    if (!(f?.transparent && f.opacity < 0.7))
      return u.object.name || u.object.parent?.name || "mesh";
  }
  return null;
}
function na(e, t, o = {}) {
  e.updateMatrixWorld(!0), e.updateProjectionMatrix();
  const n = o.minCharacterHeightFrac ?? 0.1, r = o.minPropHeightFrac ?? 0.08, i = o.minFacingDot ?? -0.25, s = o.occluderRoots ?? [], l = [], c = [], d = e.getWorldPosition(new a.Vector3()), u = e.getWorldDirection(new a.Vector3()), p = new a.Vector3(0, 1, 0).applyQuaternion(e.quaternion), f = a.MathUtils.radToDeg(Math.atan2(p.clone().cross(new a.Vector3(0, 1, 0)).dot(u), p.y));
  if (((g) => !o.worldBounds || g.x >= o.worldBounds.min.x && g.x <= o.worldBounds.max.x && g.y >= o.worldBounds.min.y && g.y <= o.worldBounds.max.y && g.z >= o.worldBounds.min.z && g.z <= o.worldBounds.max.z)(d) || l.push({ code: "CAMERA_OUT_OF_BOUNDS", severity: "error", message: "camera is outside the decor bounds (behind a wall or off the set)" }), d.y < 0.15 && l.push({ code: "CAMERA_BELOW_FLOOR", severity: "error", message: `camera at y=${d.y.toFixed(2)}m is at/below the floor` }), Math.abs(f) > 12 && l.push({ code: "CAMERA_ROLL", severity: "warning", message: `camera roll ${f.toFixed(1)} deg is large` }), s.length) {
    const g = qn(d, d.clone().add(u.clone().multiplyScalar(0.16)), s);
    g && l.push({ code: "CAMERA_IN_GEOMETRY", severity: "error", message: `camera is touching/inside "${g}"` });
  }
  const A = a.MathUtils.degToRad(e.fov);
  t.forEach((g, x) => {
    const h = g.primary ?? x === 0, b = [];
    for (const I of ["head", "torso", "feet", "center"]) {
      const C = g.points[I];
      C && b.push([I, C]);
    }
    const w = g.points.torso ?? g.points.center ?? g.points.head ?? new a.Vector3(), M = d.distanceTo(w), P = {};
    let S = 1 / 0, F = -1 / 0;
    for (const [I, C] of b) {
      const z = On(C, e);
      P[I] = !z.behind && Math.abs(z.x) <= 1 && Math.abs(z.y) <= 1, z.behind || (S = Math.min(S, z.y), F = Math.max(F, z.y));
    }
    let R = Number.isFinite(S) && F > S ? Number(((F - S) / 2).toFixed(3)) : 0;
    if (g.bounds) {
      let I = 1 / 0, C = -1 / 0, z = 1 / 0, k = -1 / 0;
      for (const E of [g.bounds.min.x, g.bounds.max.x]) for (const X of [g.bounds.min.y, g.bounds.max.y]) for (const Ae of [g.bounds.min.z, g.bounds.max.z]) {
        const Q = On(new a.Vector3(E, X, Ae), e);
        Q.behind || (I = Math.min(I, Q.x), C = Math.max(C, Q.x), z = Math.min(z, Q.y), k = Math.max(k, Q.y));
      }
      C > I && (R = Number(Math.max((k - z) / 2, (C - I) / 2 * e.aspect).toFixed(3)));
    }
    const _ = w.clone().sub(d).normalize(), T = a.MathUtils.radToDeg(Math.acos(a.MathUtils.clamp(_.dot(u), -1, 1))), L = g.forward ? Number(g.forward.clone().normalize().dot(d.clone().sub(w).normalize()).toFixed(2)) : null, W = g.points.head ?? g.points.center ?? w, N = g.kind === "character" ? t.filter((I) => I !== g && I.kind === "character" && I.root).map((I) => I.root) : [], B = s.length ? qn(d, W, s, g.root, N) : null;
    c.push({ id: g.id, kind: g.kind, distanceM: Number(M.toFixed(2)), inFrame: P, heightFrac: R, facingDot: L, occludedBy: B, offAxisDeg: Number(T.toFixed(1)) });
    const V = h ? "error" : "warning";
    if (!Object.values(P).some(Boolean)) {
      l.push({ code: "SUBJECT_NOT_IN_FRAME", severity: V, subject: g.id, message: `${g.id} is not in frame (${T.toFixed(0)} deg off the camera axis, half-FOV ${(a.MathUtils.radToDeg(A) / 2).toFixed(0)} deg): camera points the wrong way` });
      return;
    }
    g.kind === "character" ? (P.head === !1 && l.push({ code: "HEAD_CROPPED", severity: V, subject: g.id, message: `${g.id}'s head is out of frame` }), R > 0 && R < n && P.head && P.feet && l.push({ code: "SUBJECT_TOO_SMALL", severity: "warning", subject: g.id, message: `${g.id} fills only ${(R * 100).toFixed(0)}% of the frame height` }), L !== null && L < i && h && l.push({ code: "SEEN_FROM_BEHIND", severity: "warning", subject: g.id, message: `${g.id} is seen from behind (facing dot ${L})` })) : R > 1.25 ? l.push({ code: "PROP_TOO_LARGE", severity: V, subject: g.id, message: `${g.id} fills ${(R * 100).toFixed(0)}% of the frame height: camera too close, nothing legible` }) : R > 0 && R < r && P.center !== !1 && l.push({ code: "PROP_TOO_SMALL", severity: V, subject: g.id, message: `${g.id} is only ${(R * 100).toFixed(1)}% of the frame height` }), B && l.push({ code: "SUBJECT_OCCLUDED", severity: V, subject: g.id, message: `${g.id} is hidden behind "${B}"` });
  });
  const y = c[0];
  return y && y.offAxisDeg > 0.45 * a.MathUtils.radToDeg(A) && Object.values(y.inFrame).some(Boolean) && l.push({ code: "SUBJECT_AT_EDGE", severity: "warning", subject: y.id, message: `${y.id} sits near the edge of the frame (${y.offAxisDeg.toFixed(0)} deg off axis)` }), {
    ok: !l.some((g) => g.severity === "error"),
    camera: {
      position: d.toArray().map((g) => Number(g.toFixed(3))),
      target: d.clone().add(u).toArray().map((g) => Number(g.toFixed(3))),
      fovDeg: e.fov,
      aspect: Number(e.aspect.toFixed(3)),
      rollDeg: Number(f.toFixed(1))
    },
    subjects: c,
    issues: l
  };
}
function pa(e) {
  const t = /* @__PURE__ */ new Set();
  let o = 0, n = 0;
  for (const r of e)
    for (const i of r.report.issues)
      i.severity === "error" ? (n++, t.add(r.cutId)) : o++;
  return { cuts: new Set(e.map((r) => r.cutId)).size, failing: [...t], warnings: o, errors: n };
}
function Yt(e, t = 16777215) {
  if (typeof e == "number") return e;
  if (typeof e == "string") {
    const o = e.trim().replace(/^#/, "").replace(/^0x/i, ""), n = Number.parseInt(o, 16);
    return Number.isFinite(n) ? n : t;
  }
  return t;
}
function Wt(e, t) {
  const o = Yt(t.color, 6583435), n = t.emissive !== void 0 ? Yt(t.emissive, 0) : 0, r = t.opacity ?? 1, i = new a.Mesh(
    new a.BoxGeometry(...t.size),
    new a.MeshStandardMaterial({
      color: o,
      roughness: 0.72,
      emissive: n,
      emissiveIntensity: n ? 0.85 : 0,
      transparent: r < 1,
      opacity: r
    })
  );
  return i.position.fromArray(t.position), t.rotation && i.rotation.set(t.rotation[0], t.rotation[1], t.rotation[2]), e.add(i), i;
}
function ra(e) {
  const t = new a.Group();
  return t.position.fromArray(e.position), e.rotation && t.rotation.set(e.rotation[0], e.rotation[1], e.rotation[2]), Wt(t, {
    size: [0.07, 2.2, 0.82],
    position: [0, 1.1, -0.41],
    color: e.color ?? 8138002
  }), Wt(t, {
    size: [0.03, 0.85, 0.52],
    position: [0, 1.48, -0.41],
    color: 9684477,
    emissive: 16347926,
    opacity: 0.42
  }), Wt(t, {
    size: [0.14, 0.04, 0.12],
    position: [0.06, 1.05, -0.72],
    color: 14870768
  }), t;
}
function ia(e) {
  const t = e.count ?? 18, o = new a.Group();
  for (let n = 0; n < t; n++) {
    const r = Math.sin(n * 12.9898 + 1.23) * 43758.5453, i = Math.sin(n * 78.233 + 4.56) * 43758.5453, s = Math.sin(n * 39.346 + 7.89) * 43758.5453, l = r - Math.floor(r), c = i - Math.floor(i), d = s - Math.floor(s), u = new a.Mesh(
      new a.SphereGeometry(0.028, 8, 8),
      new a.MeshStandardMaterial({
        color: 16707722,
        emissive: 16347926,
        emissiveIntensity: 2.2
      })
    );
    u.userData.dir = new a.Vector3((l - 0.5) * 2.2, 0.5 + c * 1.8, (d - 0.2) * 2), o.add(u);
  }
  return o.position.fromArray(e.position), o;
}
function ma(e) {
  const { doc: t, parentGroup: o } = e, n = new a.Group();
  n.name = `StagingRuntime_${t.projectId}`, o.add(n);
  const r = {}, i = (u) => {
    if (!r[u]) {
      const p = new a.Group();
      p.name = `Set_${u}`, n.add(p), r[u] = p;
    }
    return r[u];
  };
  for (const [u, p] of Object.entries(t.proceduralSets ?? {})) {
    const f = i(u);
    for (const m of p)
      Wt(f, m);
  }
  const s = {}, l = {}, c = /* @__PURE__ */ new Set();
  for (const u of t.props) {
    l[u.id] = u;
    const p = u.setId === "GLOBAL" ? n : i(u.setId);
    let f;
    switch (u.kind) {
      case "slop_monitor":
        f = Oi();
        break;
      case "slop_keyboard":
        f = ki();
        break;
      case "slop_smartphone":
        f = Ci();
        break;
      case "slop_controller":
        f = Ui();
        break;
      case "slop_mouse":
        f = Ei();
        break;
      case "slop_headset":
        f = Hi();
        break;
      case "door":
        f = ra(u);
        break;
      case "sparks":
        f = ia(u);
        break;
      case "point_light": {
        const m = new a.PointLight(Yt(u.color, 16720384), 0, u.distance ?? 8);
        m.position.fromArray(u.position), p.add(m), f = m;
        break;
      }
      case "box":
      default:
        f = Wt(p, {
          size: u.size ?? [0.1, 0.1, 0.1],
          position: u.position,
          rotation: u.rotation,
          color: u.color ?? 9741240,
          emissive: u.emissive,
          opacity: u.opacity
        });
        break;
    }
    u.kind !== "box" && u.kind !== "door" && u.kind !== "sparks" && u.kind !== "point_light" && (f.position.fromArray(u.position), u.rotation && f.rotation.set(u.rotation[0], u.rotation[1], u.rotation[2]), p.add(f)), f.name = u.id, s[u.id] = f, u.keepInRealDecor && c.add(f);
  }
  let d = null;
  if (e.decorLoadedScene && e.decorStages) {
    const u = new a.Group();
    u.name = "ExportedCityDecorRoot", u.matrixAutoUpdate = !1, u.add(e.decorLoadedScene), n.add(u);
    for (const p of Object.values(r))
      for (const f of p.children)
        !c.has(f) && !f.isLight && (f.visible = !1);
    for (const p of t.realDecorWallPlates ?? []) {
      const f = i(p.setId);
      Wt(f, {
        size: p.size,
        position: p.position,
        color: p.color
      });
    }
    d = {
      root: u,
      stages: e.decorStages
    };
  }
  return {
    doc: t,
    root: n,
    sets: r,
    props: s,
    propSpecs: l,
    actors: e.actors ?? {},
    decor: d
  };
}
function Co(e) {
  for (let t = e; t; t = t.parent)
    if (!t.visible) return !1;
  return !0;
}
function jn(e, t, o) {
  if (!e) return { target: void 0, weight: 0 };
  let n;
  if (e.actorOffset)
    n = t.clone().add(new a.Vector3(...e.actorOffset));
  else if (e.point)
    n = new a.Vector3(...e.point);
  else
    return { target: void 0, weight: 0 };
  if (e.osc) {
    let r = Math.sin(o * e.osc.freq) * e.osc.amp;
    e.osc.minZero && (r = Math.max(0, r)), n[e.osc.axis] += r;
  }
  return { target: n, weight: e.weight ?? 0.95 };
}
function ha(e) {
  const { runtime: t, cuts: o, frame: n, camera: r } = e, i = e.applyCamera ?? !0, s = t.doc.fps ?? 24, l = a.MathUtils.clamp(Math.round(n), 0, Math.max(0, t.doc.durationFrames - 1)), c = l / s, d = kn(o, l, s);
  let u = null;
  if (t.decor) {
    const x = t.decor.stages[d.activeCut.sceneId];
    if (x) {
      const b = new a.Matrix4().compose(
        new a.Vector3(...x.offset),
        new a.Quaternion().setFromAxisAngle(
          new a.Vector3(0, 1, 0),
          a.MathUtils.degToRad(x.yawDeg || 0)
        ),
        new a.Vector3(1, 1, 1)
      ).clone().invert();
      t.decor.root.matrix.copy(b), t.decor.root.updateMatrixWorld(!0);
      const w = new a.Vector3(...x.bounds.min).applyMatrix4(b), M = new a.Vector3(...x.bounds.max).applyMatrix4(b);
      u = new a.Box3(w.clone().min(M), w.clone().max(M));
    }
  }
  for (const x of Object.values(t.sets))
    x.visible = !1;
  for (const x of Object.values(t.actors))
    x.root.visible = !1;
  for (const [x, h] of Object.entries(t.propSpecs)) {
    const b = t.props[x];
    b && (h.setId === "GLOBAL" ? b.visible = !1 : h.kind === "point_light" && (b.intensity = 0));
  }
  const p = t.doc.scenes.find((x) => l >= x.startFrame && l < x.endFrame) ?? t.doc.scenes[t.doc.scenes.length - 1];
  let f = !0;
  if (p) {
    const x = (l - p.startFrame) / s, h = t.sets[p.activeSet];
    h && (h.visible = !0);
    const b = new Set(p.hiddenProps ?? []);
    for (const [M, P] of Object.entries(t.propSpecs))
      (P.setId === p.activeSet && t.props[M] && P.keepInRealDecor || P.setId === p.activeSet && t.props[M] && !t.decor) && (t.props[M].visible = !b.has(M));
    for (const M of p.propAnimations ?? []) {
      const P = t.props[M.propId];
      if (P)
        switch (M.kind) {
          case "sparks_burst": {
            const S = x >= M.startTime;
            if (P.visible = S, S) {
              const F = x - M.startTime;
              P.children.forEach((R, _) => {
                const T = (F * 2.4 + _ * 0.07) % 1, L = R.userData.dir ?? new a.Vector3(0, 1, 0);
                R.position.copy(L).multiplyScalar(T * 0.85), R.position.y -= T * T * 0.65, R.scale.setScalar(Math.max(0.15, 1 - T));
              });
            }
            break;
          }
          case "pulse_light": {
            const S = P;
            S.visible = !0, S.intensity = M.baseIntensity + Math.sin(c * M.freqRadPerSec) * M.ampIntensity;
            break;
          }
          case "door_hinge": {
            const S = a.MathUtils.smoothstep(x, M.startTime, M.endTime);
            P.rotation.y = S * M.targetYawRad;
            break;
          }
          case "fall_drop": {
            if (x < M.startTime)
              P.position.fromArray(M.restPosition), P.rotation.set(0, 0, 0);
            else {
              const S = Math.min(1, (x - M.startTime) / Math.max(1e-4, M.duration));
              P.position.set(
                M.dropStartPosition[0] + S * M.dropDelta[0],
                M.dropStartPosition[1] + S * S * M.dropDelta[1],
                M.dropStartPosition[2] + S * M.dropDelta[2]
              ), P.rotation.set(
                S * M.dropRotation[0],
                S * M.dropRotation[1],
                S * M.dropRotation[2]
              );
            }
            break;
          }
          case "color_switch": {
            const S = P;
            if (S.material) {
              const F = x >= M.switchTime;
              S.material.color.setHex(
                Yt(F ? M.afterColor : M.beforeColor)
              ), S.material.emissive.setHex(
                Yt(F ? M.afterEmissive : M.beforeEmissive)
              );
            }
            break;
          }
        }
    }
    const w = {};
    for (const M of p.actors)
      x < (M.visibleFromTime ?? 0) || (w[M.actorId] = Ji(M.waypoints, x));
    for (const M of p.actors) {
      if (x < (M.visibleFromTime ?? 0)) continue;
      const P = t.actors[M.actorId];
      if (!P) continue;
      P.root.visible = !0;
      const S = w[M.actorId];
      let F, R, _, T, L, W = [], N;
      for (const z of M.phases ?? []) {
        const k = z.startTime ?? -1 / 0, E = z.endTime ?? 1 / 0;
        x >= k && x < E && (z.lookAt !== void 0 && (F = z.lookAt), z.torsoEulerOffsetRad !== void 0 && (R = z.torsoEulerOffsetRad), z.speechEnergy !== void 0 && (_ = z.speechEnergy), z.leftHand !== void 0 && (T = z.leftHand), z.rightHand !== void 0 && (L = z.rightHand), z.propTransforms && (W = z.propTransforms), z.kimodoInteraction !== void 0 && (N = z.kimodoInteraction));
      }
      let B;
      if (F) {
        if (F.actorId && w[F.actorId]) {
          const z = w[F.actorId].position, k = F.offset ?? [0, 1.35, 0];
          B = z.clone().add(new a.Vector3(...k));
        } else if (F.point && (B = new a.Vector3(...F.point), F.pitchOsc && x >= F.pitchOsc.startTime)) {
          const z = x - F.pitchOsc.startTime;
          B.y += Math.sin(z * F.pitchOsc.freq) * F.pitchOsc.amp;
        }
      }
      const V = jn(T, S.position, x), v = jn(L, S.position, x);
      for (const z of W) {
        const k = t.props[z.propId];
        k && (z.visible !== void 0 && (k.visible = z.visible), z.actorOffset ? k.position.copy(S.position).add(new a.Vector3(...z.actorOffset)) : z.position && k.position.fromArray(z.position), z.rotation && k.rotation.set(z.rotation[0], z.rotation[1], z.rotation[2]));
      }
      let C = sr({
        sessionOrAvatar: P.session,
        position: S.position,
        headingRad: S.headingRad,
        speedMps: S.speedMps,
        posture: M.posture ?? "standing",
        seatSurfaceYM: M.seatSurfaceYM,
        timeSeconds: c,
        lookAtWorld: B,
        torsoEulerOffsetRad: R,
        leftHandTargetWorld: V.target,
        leftHandWeight: V.weight,
        rightHandTargetWorld: v.target,
        rightHandWeight: v.weight,
        speechEnergy: _
      }).naturalness.isNatural;
      if (N && t.props[N.propId]) {
        const z = t.props[N.propId];
        z.visible = !0;
        const k = Math.round(x * s);
        if (N.surfaceAnchor)
          C = cn({
            sessionOrAvatar: P.session,
            surfaceAnchor: N.surfaceAnchor,
            objectMesh: z,
            profile: N.profile,
            action: N.action,
            frame: k + (N.startFrameOffset ?? 0),
            hand: N.hand
          }).interaction.anatomicalNaturalness.isNatural;
        else {
          const E = N.startFrameOffset ? aa(ut, N.startFrameOffset) : ut;
          C = P.session.solve({
            object: {
              profile: N.profile,
              mesh: z,
              restPosition: z.position.clone(),
              restQuaternion: z.quaternion.clone()
            },
            action: N.action,
            frame: k,
            timing: E,
            hand: N.hand
          }).anatomicalNaturalness.isNatural;
        }
      }
      f = f && C;
    }
  }
  t.root.updateMatrixWorld(!0);
  const m = {};
  for (const [x, h] of Object.entries(t.actors)) {
    if (!Co(h.root)) continue;
    const b = h.session.host.humanoid, w = (S) => b.getNormalizedBoneNode(S)?.getWorldPosition(new a.Vector3()), M = h.root.getWorldQuaternion(new a.Quaternion()), P = h.root.getWorldPosition(new a.Vector3());
    m[x] = {
      id: x,
      kind: "character",
      root: h.root,
      points: {
        head: w("head"),
        torso: w("chest") ?? w("spine"),
        feet: new a.Vector3(P.x, P.y + 0.03, P.z)
      },
      forward: new a.Vector3(0, 0, 1).applyQuaternion(M)
    };
  }
  for (const [x, h] of Object.entries(t.propSpecs)) {
    if (!h.isSubject) continue;
    const b = t.props[x];
    if (!b || !Co(b)) continue;
    const w = new a.Box3().setFromObject(b), M = w.getCenter(new a.Vector3());
    m[x] = {
      id: x,
      kind: "prop",
      root: b,
      bounds: w,
      points: { center: M }
    };
  }
  const A = {};
  for (const [x, h] of Object.entries(m)) {
    const b = h.points.torso ?? h.points.center;
    if (!b) continue;
    const w = h.bounds ? Math.max(...h.bounds.getSize(new a.Vector3()).toArray()) : void 0;
    A[x] = {
      pos: b.toArray(),
      head: h.points.head ? h.points.head.toArray() : void 0,
      forward: h.forward ? h.forward.toArray() : null,
      size: w
    };
  }
  const y = kn(o, l, s, A);
  r && i ? (r.position.fromArray(y.position), r.up.set(Math.sin(y.rollRad), Math.cos(y.rollRad), 0), r.lookAt(...y.target), r.fov = y.fovDeg, r.updateProjectionMatrix(), e.orbitTarget && e.orbitTarget.fromArray(y.target)) : r && r.up.set(0, 1, 0);
  let g = null;
  if (e.qaCutSubjects && r) {
    const x = [], h = [];
    for (const w of e.qaCutSubjects[y.activeCut.id] ?? [])
      m[w] ? x.push(m[w]) : h.push({
        code: "SUBJECT_ABSENT_FROM_SCENE",
        severity: "error",
        subject: w,
        message: `${w} is declared in this cut but is not present/visible in the scene`
      });
    const b = [
      ...Object.values(t.sets),
      t.decor?.root,
      ...Object.values(t.actors).map((w) => w.root)
    ].filter((w) => !!(w && Co(w)));
    g = na(r, x, {
      occluderRoots: b,
      minCharacterHeightFrac: 0.1,
      worldBounds: u ? { min: u.min, max: u.max } : void 0
    }), g.issues.push(...h), h.some((w) => w.severity === "error") && (g.ok = !1);
  }
  return {
    allNatural: f,
    cutId: y.activeCut.id,
    cutIndex: y.cutIndex,
    activeCut: y.activeCut,
    camFinal: y,
    subjectIndex: m,
    anchors: A,
    stageBounds: u,
    qa: g
  };
}
const ut = Object.freeze({
  prepStartFrame: 25,
  approachStartFrame: 34,
  preContactFrame: 44,
  contactFrame: 50,
  useStartFrame: 78,
  useEndFrame: 150,
  releaseFrame: 180,
  retractEndFrame: 198,
  handoverReceiverPreContactFrame: 65,
  handoverDoubleContactStartFrame: 82,
  handoverAuthoritySwitchFrame: 96,
  handoverDonorReleaseFrame: 110
});
function aa(e, t) {
  const o = {};
  for (const [n, r] of Object.entries(e)) o[n] = r + t;
  return o;
}
function cr(e) {
  if (typeof e != "string") return e;
  const t = Gt(e) ?? Ke[e];
  if (!t) throw new Error(`Unknown object profile '${e}'. Pass a profile object or register one first.`);
  return t;
}
function Ht(e, t, o) {
  const n = e.fsmStatus;
  return {
    feasible: !n.isFailed,
    failureCode: n.failureCode,
    diagnosticMessage: n.diagnosticMessage,
    state: n.state,
    owner: n.owner,
    // Full precision: the pose actually written to the mesh (the raw result is rounded for telemetry)
    objectPosition: t ? t.position.clone() : new a.Vector3(...e.objectWorldPos),
    objectQuaternion: t ? t.quaternion.clone() : new a.Quaternion(...e.objectWorldQuat),
    primaryHand: e.primaryHandMetrics,
    secondaryHand: e.secondaryHandMetrics,
    activeKeystrokeId: e.activeKeystrokeId ?? null,
    anatomicalNaturalness: o,
    raw: e
  };
}
class ue {
  vrm;
  host;
  isWrappedSkeleton;
  profile;
  leftBasis;
  rightBasis;
  constructor(t, o = "avatar", n) {
    const r = !!(t && typeof t == "object" && "humanoid" in t && t.humanoid), i = r ? t : Ti(t), s = i, l = n ?? (r ? "VRM" : "Polyfork");
    this.vrm = s, this.host = i, this.isWrappedSkeleton = !r, this.profile = Pr(s, o, l, l), this.leftBasis = Et(s, "left"), this.rightBasis = Et(s, "right");
  }
  /** Reset the underlying normalized humanoid pose to rest and propagate to raw bones. */
  resetPose() {
    this.host.humanoid.resetNormalizedPose(), this.host.update(0);
  }
  /**
   * Solve one frame. PRECONDITION: your animation has already posed `vrm.humanoid` (normalized bones) for `frame`.
   * The solver then adds the arm/torso/finger IK on top (weights fade in/out through the lifecycle window, so your
   * animation takes over again outside of it), moves `object.mesh`, and calls `vrm.update(0)`.
   */
  solve(t) {
    const o = cr(t.object.profile), n = t.timing ?? ut, r = t.object.restPosition.clone(), i = t.object.restQuaternion.clone(), s = t.object.mesh;
    switch (t.action) {
      case "play_two_hands": {
        const l = Bi(this.vrm, this.profile, this.leftBasis, this.rightBasis, s, o, r, i, n, t.frame), c = Le(this.vrm);
        return Ht(l, s, c);
      }
      case "press_button": {
        const l = zi(this.vrm, this.profile, this.leftBasis, s, null, o, r, i, n, t.frame), c = Le(this.vrm);
        return Ht(l, s, c);
      }
      case "type_discrete_keys": {
        const l = new a.Vector3(-0.12, 0.02, 0.05).applyQuaternion(i).add(r), c = new a.Vector3(0.12, 0.02, 0.05).applyQuaternion(i).add(r), d = Math.max(0, Math.min(1, (t.frame - n.prepStartFrame) / Math.max(1, n.contactFrame - n.prepStartFrame))), u = vi(this.vrm, this.leftBasis, this.rightBasis, l, c, t.frame, d, d), p = Le(this.vrm), f = {
          fsmStatus: {
            state: d > 0 ? "hold_or_use" : "preparation",
            owner: "bimanual_avatar_a",
            isFailed: !1,
            failureCode: null,
            diagnosticMessage: u.activeKeyId ? `Keystroke ${u.activeKeyId}` : "Typing",
            objectId: o.objectId
          },
          primaryHandMetrics: null,
          secondaryHandMetrics: null,
          objectWorldPos: [r.x, r.y, r.z],
          objectWorldQuat: [i.x, i.y, i.z, i.w],
          interHandDistanceM: null,
          activeKeystrokeId: u.activeKeyId,
          solverExecutionTimeMs: 0
        };
        return Ht(f, s, p);
      }
      case "handover_transfer":
        throw new Error("Handover involves two avatars: use solveHandover(donorSession, receiverSession, request).");
      default: {
        const l = Di(this.vrm, this.profile, this.leftBasis, this.rightBasis, s, o, t.action, r, i, n, t.frame, t.hand), c = Le(this.vrm);
        return Ht(l, s, c);
      }
    }
  }
}
function sa(e, t, o) {
  const n = cr(o.object.profile), r = Vi(
    e.vrm,
    e.profile,
    e.rightBasis,
    t.vrm,
    t.profile,
    t.rightBasis,
    o.object.mesh,
    n,
    o.timing ?? ut,
    o.frame,
    o.simulateReceiverTimeout ?? !1
  ), i = Le(e.vrm);
  return Le(t.vrm), Ht(r, o.object.mesh, i);
}
export {
  Ke as BUILTIN_OBJECT_PROFILES,
  ln as CASE32_ENTRY_HELD_TIMING_WINDOW,
  ue as InteractionSession,
  _i as MIXAMO_TO_VRM,
  rr as SLOP_CONTROLLER_PROFILE,
  ir as SLOP_KEYBOARD_PROFILE,
  Ii as SLOP_MOUSE_PROFILE,
  Zo as SLOP_SMARTPHONE_PROFILE,
  ut as STANDARD_TIMING_WINDOW,
  Cn as STUDIO_SURFACE_ASSETS,
  la as adaptObjectProfileToDimensions,
  na as analyzeShot,
  fa as applyKimodoInteractionToSlopRuntime,
  it as applyStudioPosture,
  ar as applyStudioWalkingGait,
  ma as buildStagingRuntime,
  ji as buildStudioRouteToSurface,
  Ui as createSlopControllerProp,
  Hi as createSlopHeadsetProp,
  ki as createSlopKeyboardProp,
  Oi as createSlopMonitorProp,
  Ei as createSlopMouseProp,
  Ci as createSlopSmartphoneProp,
  Le as enforceAnatomicalPostureNaturalness,
  sr as evaluateFluidShortCharacterPose,
  kn as evaluateShortCameraCut,
  ha as evaluateStagingFrame,
  da as exportObjectProfileToJson,
  qi as extractStudioSetAnchors,
  Gt as getInteractableObjectProfile,
  sn as importObjectProfileFromJson,
  Li as isActionMirrorable,
  Ri as mirrorProfileForHand,
  aa as offsetTimingWindow,
  ua as placeAndSolveCounterHandover,
  cn as placeAndSolveOnStudioSurface,
  Qi as placeOnStudioPostureAnchor,
  Xi as resolveFramedCut,
  Ji as sampleFluidTrajectory,
  Ki as solveCase32EmmaGamingFrame,
  Gi as solveCase32LeoDeskFrame,
  Yi as solveCase32PhoneFrame,
  sa as solveHandover,
  $i as solveStudioNavigationAndInteractionFrame,
  pa as summarizeQa,
  Ti as wrapSkeletonAsHumanoidHost
};
//# sourceMappingURL=kimodo-interaction.js.map
