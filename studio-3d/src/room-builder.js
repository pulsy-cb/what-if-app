import * as THREE from 'three';
import { stylizePolyfork25D, buildRoomShell, addContactShadow } from './stylize-25d.js';
import { FACTORIES as EPISODE_FACTORIES } from './factories-episode.js';
import { resolveLightingRecipe, evalLightFlicker } from './cinema-lighting.js';
import { resolveRoomShell, applyPaletteTintToObject } from './room-palettes.js';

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

  const resolvedShell = resolveRoomShell(roomData);
  const shell = buildRoomShell(roomData.size[0], roomData.size[1], roomData.height || 2.85, resolvedShell);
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
    applyPaletteTintToObject(obj, it, resolvedShell);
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
  scene.updateMatrixWorld(true);
  return { scene, hemi, key, rim, fill, shell, refs, byId, occluders, nightLights, lampGlowMeshes, cutLightPool: [], data: roomData };
}

export function applyRoomLighting(inst, lightingMode = 'day', nightMix = 1, { renderer = null, baseExposure = 1.05, override = null, tSec = 0 } = {}) {
  const glass = inst.shell.getObjectByName('windowGlass');
  const skyDome = inst.shell.getObjectByName('skyDome');
  const isExt = inst.data?.shell?.type === 'exterior';
  const r = resolveLightingRecipe(lightingMode, { nightMix, isExterior: isExt, override });

  if (skyDome?.material?.uniforms) {
    const u = skyDome.material.uniforms;
    u.uHorizon.value.setHex(r.sky.horizon);
    u.uMid.value.setHex(r.sky.mid);
    u.uZenith.value.setHex(r.sky.zenith);
  }

  inst.scene.background.setHex(r.bg);
  inst.hemi.color.setHex(r.hemi.sky);
  inst.hemi.groundColor.setHex(r.hemi.ground);
  inst.hemi.intensity = r.hemi.intensity;

  inst.key.position.set(r.key.pos[0], r.key.pos[1], r.key.pos[2]);
  inst.key.color.setHex(r.key.color);
  let keyInt = r.key.intensity;
  if (r.lightning) {
    keyInt *= evalLightFlicker('lightning', tSec).mul;
  }
  inst.key.intensity = keyInt;

  inst.rim.color.setHex(r.rim.color);
  inst.rim.intensity = r.rim.intensity;
  if (inst.fill) {
    inst.fill.color.setHex(r.fill.color);
    inst.fill.intensity = r.fill.intensity;
  }
  if (glass) glass.material.color.setHex(r.glass);

  if (r.fog.enabled) {
    if (inst.scene.fog && inst.scene.fog.isFog) {
      inst.scene.fog.color.setHex(r.fog.color);
      inst.scene.fog.near = r.fog.near;
      inst.scene.fog.far = r.fog.far;
    } else {
      inst.scene.fog = new THREE.Fog(r.fog.color, r.fog.near, r.fog.far);
    }
  } else {
    inst.scene.fog = null;
  }

  const nStrength = r.nightLightsStrength || 0;
  inst.nightLights.forEach((n) => (n.light.intensity = nStrength * n.target));
  inst.lampGlowMeshes.forEach((m) => {
    if (m.material && !Array.isArray(m.material)) {
      m.material.emissive.setHex(nStrength > 0.01 ? 0xffd296 : 0x000000);
      m.material.emissiveIntensity = 0.45 * nStrength;
    }
  });

  if (renderer) {
    renderer.toneMappingExposure = r.exposure * (baseExposure / 1.05);
  }
}

export function applyCutPracticalLights(inst, cutLights = [], tSec = 0, { resolvePos = null, resolveAim = null } = {}) {
  const pool = inst.cutLightPool || (inst.cutLightPool = []);
  for (const slot of pool) {
    slot.point.intensity = 0;
    slot.point.visible = false;
    slot.spot.intensity = 0;
    slot.spot.visible = false;
  }
  if (!Array.isArray(cutLights) || !cutLights.length) return;

  const list = cutLights.slice(0, 6);
  for (let i = 0; i < list.length; i++) {
    const spec = list[i];
    if (!spec) continue;
    let slot = pool[i];
    if (!slot) {
      const point = new THREE.PointLight(0xffdfb8, 0, 6, 1.5);
      const spot = new THREE.SpotLight(0xffdfb8, 0, 10, Math.PI / 5, 0.45, 1.4);
      const spotTarget = new THREE.Object3D();
      point.visible = false;
      spot.visible = false;
      spot.target = spotTarget;
      inst.scene.add(point, spot, spotTarget);
      slot = { point, spot, spotTarget };
      pool.push(slot);
    }

    const pos = resolvePos ? resolvePos(spec.pos) : (Array.isArray(spec.pos) ? spec.pos : [0, 1.6, 0]);
    if (!pos) continue;

    const { mul, useAltColor } = evalLightFlicker(spec.flicker, tSec, {
      seed: i * 1.73,
      onAtSec: spec.onAtSec,
      offAtSec: spec.offAtSec,
      fadeSec: spec.fadeSec ?? 0.08,
    });
    const baseInt = Number.isFinite(Number(spec.intensity)) ? Number(spec.intensity) : 1.6;
    const finalInt = baseInt * mul;
    if (finalInt <= 0.001) continue;

    const colorStr = useAltColor && spec.altColor ? spec.altColor : (spec.color || '#ffdfb8');
    const dist = Number.isFinite(Number(spec.distance)) ? Number(spec.distance) : 6.0;
    const decay = Number.isFinite(Number(spec.decay)) ? Number(spec.decay) : 1.45;

    if (spec.type === 'spot') {
      slot.spot.visible = true;
      slot.spot.color.set(colorStr);
      slot.spot.intensity = finalInt;
      slot.spot.distance = dist;
      slot.spot.decay = decay;
      slot.spot.angle = Number.isFinite(Number(spec.angle)) ? Number(spec.angle) : Math.PI / 5;
      slot.spot.penumbra = Number.isFinite(Number(spec.penumbra)) ? Number(spec.penumbra) : 0.45;
      slot.spot.position.set(pos[0], pos[1], pos[2]);
      const aim = resolveAim ? resolveAim(spec.aimAt) : (Array.isArray(spec.aimAt) ? spec.aimAt : [0, 1.2, 0]);
      if (aim) {
        slot.spotTarget.position.set(aim[0], aim[1], aim[2]);
        slot.spotTarget.updateMatrixWorld(true);
      }
    } else {
      slot.point.visible = true;
      slot.point.color.set(colorStr);
      slot.point.intensity = finalInt;
      slot.point.distance = dist;
      slot.point.decay = decay;
      slot.point.position.set(pos[0], pos[1], pos[2]);
    }
  }
}
