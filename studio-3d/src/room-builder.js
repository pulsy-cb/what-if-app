import * as THREE from 'three';
import { stylizePolyfork25D, buildRoomShell, addContactShadow } from './stylize-25d.js';
import { FACTORIES as EPISODE_FACTORIES } from './factories-episode.js';

export function captureRigRestTransforms(root) {
  root.traverse((o) => {
    if (o.name) {
      o.userData.basePos = o.position.clone();
      o.userData.baseRot = o.rotation.clone();
    }
  });
}

export function setRigPartAdditive(obj, partName, axis, deltaOrValue, { isSlide = false, absoluteRot = false } = {}) {
  if (!obj) return;
  const part = obj.getObjectByName(partName);
  if (!part) return;
  const bp = part.userData.basePos || part.position;
  const br = part.userData.baseRot || part.rotation;
  if (isSlide) part.position[axis] = bp[axis] + deltaOrValue;
  else if (absoluteRot) part.rotation[axis] = deltaOrValue;
  else part.rotation[axis] = br[axis] + deltaOrValue;
}

export function buildRoomInstance(roomData, factoriesMap = EPISODE_FACTORIES) {
  const scene = new THREE.Scene();
  const isExterior = roomData.shell?.type === 'exterior';
  scene.background = new THREE.Color(isExterior ? 0x9fd4f8 : 0xe6f4fc);

  const hemi = new THREE.HemisphereLight(0xffffff, 0xd4ccc0, 1.05);
  const key = new THREE.DirectionalLight(0xfff8ee, 1.45);
  key.position.set(3.4, 5.6, 3.2);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  const shExtent = isExterior ? 6.2 : 3.6;
  key.shadow.camera.left = -shExtent;
  key.shadow.camera.right = shExtent;
  key.shadow.camera.top = shExtent;
  key.shadow.camera.bottom = -shExtent;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 22.0;
  key.shadow.bias = -0.00015;
  key.shadow.normalBias = 0.012;
  key.shadow.radius = 2.6;

  const rim = new THREE.DirectionalLight(0xdfeaff, 0.48);
  rim.position.set(-3.0, 2.8, -3.0);
  const fill = new THREE.DirectionalLight(0xf6f8ff, 0.42);
  fill.position.set(-2.4, 2.6, 2.8);
  scene.add(hemi, key, rim, fill);

  const shell = buildRoomShell(roomData.size[0], roomData.size[1], roomData.height || 2.85, roomData.shell);
  shell.userData.propId = 'room_shell';
  shell.userData.propAsset = 'shell';
  shell.traverse((o) => { if (!o.userData.propId) o.userData.propId = 'room_shell'; });
  scene.add(shell);

  const refs = {};
  const occluders = isExterior ? [] : [shell];
  for (const it of roomData.items) {
    const fn = factoriesMap[it.asset];
    if (!fn) continue;
    const obj = fn(it.params || {});
    obj.userData.propId = it.id;
    obj.userData.propAsset = it.asset;
    obj.traverse((o) => {
      if (!o.userData.propId) o.userData.propId = it.id;
      if (!o.userData.propAsset) o.userData.propAsset = it.asset;
    });
    captureRigRestTransforms(obj);
    stylizePolyfork25D(obj, 'medium');
    obj.position.set(it.x, it.y, it.z);
    obj.rotation.set(0, it.rotY, 0);
    if (it.asset === 'area-rug-5c56e2') obj.scale.y = 0.12;
    scene.add(obj);
    refs[it.id] = obj;
    if (!it.isFloorFlat && !it.dynamic) occluders.push(obj);

    if (!it.isFloorFlat && !it.isWallFixture && !it.onSurfaceOf && !it.dynamic) {
      const cShadow = addContactShadow(it.fp.fx, it.fp.fz, 0.14);
      cShadow.position.set(it.centerX, 0.002, it.centerZ);
      scene.add(cShadow);
    }
  }

  const nightLights = [];
  const lampGlowMeshes = [];
  const lamp = refs.table_lamp;
  if (lamp) {
    const p1 = new THREE.PointLight(0xffcf96, 0, 5.0, 1.35);
    p1.position.set(lamp.position.x, lamp.position.y + 0.36, lamp.position.z + 0.16);
    lamp.traverse((o) => {
      if (o.isMesh && o.geometry) {
        const b = new THREE.Box3().setFromObject(o);
        if (b.min.y > 0.22) lampGlowMeshes.push(o);
      }
    });
    scene.add(p1);
    nightLights.push({ light: p1, target: 1.85 });
  }
  const fl = refs.floor_lamp;
  if (fl) {
    const p2 = new THREE.PointLight(0xffd6a4, 0, 5.5, 1.35);
    p2.position.set(fl.position.x - 0.32, fl.position.y + 1.48, fl.position.z - 0.14);
    scene.add(p2);
    nightLights.push({ light: p2, target: 2.15 });
  }
  const lap = refs.laptop;
  if (lap) {
    const p3 = new THREE.PointLight(0x88dcff, 0, 3.2, 1.45);
    p3.position.set(lap.position.x + 0.14, lap.position.y + 0.18, lap.position.z);
    scene.add(p3);
    nightLights.push({ light: p3, target: 1.05 });
  }
  const stLamp = refs.porch_lamp || refs.lamp_l;
  if (stLamp) {
    const p4 = new THREE.PointLight(0xffcf88, 0, 9.0, 1.25);
    p4.position.set(stLamp.position.x, stLamp.position.y + 3.2, stLamp.position.z + 0.4);
    scene.add(p4);
    nightLights.push({ light: p4, target: 3.2 });
  }

  const byId = Object.fromEntries(roomData.items.map((it) => [it.id, it]));
  return { scene, hemi, key, rim, fill, shell, refs, byId, occluders, nightLights, lampGlowMeshes, data: roomData };
}

export function applyRoomLighting(inst, lightingMode = 'day', nightMix = 0) {
  const glass = inst.shell.getObjectByName('windowGlass');
  const skyDome = inst.shell.getObjectByName('skyDome');
  const isExt = inst.data?.shell?.type === 'exterior';
  if (skyDome?.material?.uniforms) {
    const u = skyDome.material.uniforms;
    if (lightingMode === 'day') {
      u.uHorizon.value.setHex(0xd7ecfc);
      u.uMid.value.setHex(0x9fd4f8);
      u.uZenith.value.setHex(0x5ea5e6);
    } else if (lightingMode === 'afternoon') {
      u.uHorizon.value.setHex(0xfde3bd);
      u.uMid.value.setHex(0xf4b686);
      u.uZenith.value.setHex(0x7c97cf);
    } else {
      const nm = Math.max(0, Math.min(1, nightMix));
      u.uHorizon.value.copy(new THREE.Color(0xfde3bd).lerp(new THREE.Color(0x283868), nm));
      u.uMid.value.copy(new THREE.Color(0xf4b686).lerp(new THREE.Color(0x162248), nm));
      u.uZenith.value.copy(new THREE.Color(0x7c97cf).lerp(new THREE.Color(0x090f24), nm));
    }
  }
  if (lightingMode === 'day') {
    inst.scene.background.setHex(isExt ? 0x9fd4f8 : 0xe6f4fc);
    inst.hemi.color.setHex(0xffffff);
    inst.hemi.groundColor.setHex(0xd4ccc0);
    inst.hemi.intensity = 1.05;
    inst.key.color.setHex(0xfff8ee);
    inst.key.intensity = 1.45;
    inst.rim.color.setHex(0xdfeaff);
    inst.rim.intensity = 0.48;
    if (inst.fill) { inst.fill.color.setHex(0xf6f8ff); inst.fill.intensity = 0.42; }
    if (glass) glass.material.color.setHex(0xccecff);
    inst.nightLights.forEach((n) => (n.light.intensity = 0));
    inst.lampGlowMeshes.forEach((m) => {
      if (m.material && !Array.isArray(m.material)) {
        m.material.emissive.setHex(0x000000);
        m.material.emissiveIntensity = 0;
      }
    });
  } else if (lightingMode === 'afternoon') {
    inst.scene.background.setHex(0xf8f0e2);
    inst.hemi.color.setHex(0xfffbf4);
    inst.hemi.groundColor.setHex(0xd4c7b8);
    inst.hemi.intensity = 1.02;
    inst.key.color.setHex(0xfff0d8);
    inst.key.intensity = 1.40;
    inst.rim.color.setHex(0xdce8ff);
    inst.rim.intensity = 0.46;
    if (inst.fill) { inst.fill.color.setHex(0xfff5e8); inst.fill.intensity = 0.40; }
    if (glass) glass.material.color.setHex(0xffebd0);
    inst.nightLights.forEach((n) => (n.light.intensity = 0));
    inst.lampGlowMeshes.forEach((m) => {
      if (m.material && !Array.isArray(m.material)) {
        m.material.emissive.setHex(0x000000);
        m.material.emissiveIntensity = 0;
      }
    });
  } else {
    const nm = Math.max(0, Math.min(1, nightMix));
    inst.scene.background.copy(new THREE.Color(0xf8f0e2).lerp(new THREE.Color(0x1a2648), nm));
    inst.hemi.color.copy(new THREE.Color(0xfffbf4).lerp(new THREE.Color(0x92ace6), nm));
    inst.hemi.groundColor.copy(new THREE.Color(0xd4c7b8).lerp(new THREE.Color(0x455175), nm));
    inst.hemi.intensity = 1.02 - 0.34 * nm;
    inst.key.color.copy(new THREE.Color(0xfff0d8).lerp(new THREE.Color(0xb6d0ff), nm));
    inst.key.intensity = 1.40 - 0.78 * nm;
    inst.rim.intensity = 0.46 - 0.04 * nm;
    if (inst.fill) { inst.fill.color.setHex(0xd8e4ff); inst.fill.intensity = 0.40 - 0.10 * nm; }
    if (glass) glass.material.color.copy(new THREE.Color(0xffebd0).lerp(new THREE.Color(0x243a6b), nm));
    inst.nightLights.forEach((n) => (n.light.intensity = nm * n.target));
    inst.lampGlowMeshes.forEach((m) => {
      if (m.material && !Array.isArray(m.material)) {
        m.material.emissive.setHex(0xffd296);
        m.material.emissiveIntensity = 0.45 * nm;
      }
    });
  }
}
