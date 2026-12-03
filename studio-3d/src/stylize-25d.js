import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LOOK_GRADE_MAP, resolveLookGrade } from './color-grade.js';

/**
 * Smooths low-poly curved surfaces (< 52 deg) while keeping crisp 90-deg edges,
 * and preserves Polyfork's stage.mjs-calibrated MeshStandardMaterial so colors
 * remain 100% natural without Toon over-exposure.
 */
export function stylizePolyfork25D(root, mode = 'medium') {
  if (mode === 'raw') {
    root.traverse((obj) => {
      if (!obj.isMesh || !obj.geometry) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const isGlass = mats.some((m) => m && m.transparent && (m.opacity ?? 1) < 0.95);
      obj.castShadow = !isGlass;
      obj.receiveShadow = true;
      for (const m of mats) {
        if (m && m.shadowSide == null) m.shadowSide = m.side ?? THREE.FrontSide;
      }
    });
    return root;
  }

  root.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;

    const geo = obj.geometry.clone();
    const smoothGeo = toCreasedNormals(geo, THREE.MathUtils.degToRad(52));
    obj.geometry = smoothGeo;

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const hasVertexColors = !!smoothGeo.getAttribute('color');
    let hasGlass = false;

    const next = mats.map((m) => {
      const isGlass = !!(m && m.transparent && (m.opacity ?? 1) < 0.95);
      if (isGlass) hasGlass = true;
      return new THREE.MeshStandardMaterial({
        color: m && m.color ? m.color.clone() : new THREE.Color(0xffffff),
        vertexColors: hasVertexColors,
        roughness: isGlass ? 0.18 : Math.max(0.84, m?.roughness ?? 0.90),
        metalness: isGlass ? 0.08 : Math.min(0.06, m?.metalness ?? 0.0),
        flatShading: false,
        transparent: isGlass,
        opacity: isGlass ? (m.opacity ?? 0.35) : 1.0,
        emissive: m && m.emissive ? m.emissive.clone() : new THREE.Color(0x000000),
        emissiveIntensity: m?.emissiveIntensity ?? 0,
        side: m?.side ?? THREE.FrontSide,
        shadowSide: THREE.FrontSide,
      });
    });

    obj.castShadow = !hasGlass;
    obj.receiveShadow = true;
    obj.material = Array.isArray(obj.material) ? next : next[0];
  });

  return root;
}

let _contactShadowTex = null;
export function createContactShadowTexture() {
  if (_contactShadowTex) return _contactShadowTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
  g.addColorStop(0.0, 'rgba(18, 16, 14, 0.95)');
  g.addColorStop(0.45, 'rgba(18, 16, 14, 0.55)');
  g.addColorStop(0.8, 'rgba(18, 16, 14, 0.16)');
  g.addColorStop(1.0, 'rgba(18, 16, 14, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  _contactShadowTex = tex;
  return tex;
}

export function addContactShadow(footprintX, footprintZ, opacity = 0.14) {
  const mat = new THREE.MeshBasicMaterial({
    map: createContactShadowTexture(),
    transparent: true,
    opacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(Math.max(0.2, footprintX * 1.18), Math.max(0.2, footprintZ * 1.18)),
    mat
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.002;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = -1;
  return mesh;
}

export function createSurfacePatternTexture(pattern = 'plain', baseHex = '#ECE5DC', accentHex = '#D4C7B8', repeatX = 2, repeatY = 2) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);

  if (pattern === 'wainscot') {
    ctx.fillStyle = accentHex;
    ctx.fillRect(0, 166, 256, 90);
    ctx.fillStyle = 'rgba(0,0,0,0.08)';
    ctx.fillRect(0, 164, 256, 5);
    ctx.strokeStyle = 'rgba(0,0,0,0.06)';
    ctx.lineWidth = 2;
    for (let x = 16; x < 256; x += 64) ctx.strokeRect(x, 180, 48, 60);
  } else if (pattern === 'stripes') {
    ctx.fillStyle = accentHex;
    ctx.globalAlpha = 0.25;
    for (let x = 0; x < 256; x += 32) ctx.fillRect(x, 0, 12, 256);
    ctx.globalAlpha = 1;
  } else if (pattern === 'tile' || pattern === 'checker_tile') {
    ctx.fillStyle = accentHex;
    ctx.globalAlpha = pattern === 'checker_tile' ? 0.30 : 0.16;
    for (let y = 0; y < 256; y += 64) {
      for (let x = 0; x < 256; x += 64) {
        if (pattern === 'checker_tile' && ((x + y) / 64) % 2 === 0) ctx.fillRect(x, y, 64, 64);
      }
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = 'rgba(0,0,0,0.10)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 256; i += 64) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, 256); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(256, i); ctx.stroke();
    }
  } else if (pattern === 'wood_planks') {
    ctx.strokeStyle = 'rgba(60,35,15,0.14)';
    ctx.lineWidth = 2;
    for (let y = 0; y < 256; y += 32) {
      ctx.fillStyle = (y / 32) % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)';
      ctx.fillRect(0, y, 256, 32);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(256, y); ctx.stroke();
      const jx = ((y / 32) * 96 + 48) % 256;
      ctx.beginPath(); ctx.moveTo(jx, y); ctx.lineTo(jx, y + 32); ctx.stroke();
    }
  } else if (pattern === 'panels') {
    ctx.strokeStyle = 'rgba(0,0,0,0.09)';
    ctx.lineWidth = 3;
    ctx.strokeRect(14, 14, 106, 228);
    ctx.strokeRect(136, 14, 106, 228);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  return tex;
}

/**
 * Cutaway studio room shell: inward-facing FrontSide walls + cutaway ceiling (invisible from outside/above,
 * visible from low-angle inside shots), OR exterior sky dome + clouds + distant horizon silhouettes.
 */
export function buildRoomShell(W, D, H, {
  type = 'interior',
  wallColor = '#ECE5DC',
  accentColor = '#D4C7B8',
  accentWall = null,
  wallPattern = 'plain',
  floorColor = '#CCB18F',
  floorPattern = 'wood_planks',
  trimColor = '#7D6248',
  ceiling = true,
  ceilingColor = '#F5F2EC',
  ceilingLight = 'pendant',
  sidewalkColor,
  roadColor,
  waterColor,
  windowWall = 'east',
} = {}) {
  const grp = new THREE.Group();

  if (type === 'exterior') {
    // Sky dome with smooth 3-stop gradient (updated dynamically by applyRoomLighting)
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uHorizon: { value: new THREE.Color(0xd7ecfc) },
        uMid:     { value: new THREE.Color(0x9fd4f8) },
        uZenith:  { value: new THREE.Color(0x5ea5e6) },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uHorizon;
        uniform vec3 uMid;
        uniform vec3 uZenith;
        varying vec3 vWorldPos;
        void main() {
          float h = clamp(normalize(vWorldPos).y, 0.0, 1.0);
          vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.25, h));
          col = mix(col, uZenith, smoothstep(0.25, 0.85, h));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const skyDome = new THREE.Mesh(new THREE.SphereGeometry(42, 24, 16), skyMat);
    skyDome.name = 'skyDome';
    grp.add(skyDome);

    // Stylized 2.5D cloud puffs in the upper sky
    const cloudMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.88 });
    const cloudsGroup = new THREE.Group();
    cloudsGroup.name = 'skyClouds';
    for (const [cx, cy, cz, cs] of [[-12, 9.5, -18, 1.4], [5, 11, -22, 1.8], [16, 8.8, -15, 1.2], [-6, 10.5, 18, 1.5]]) {
      const cg = new THREE.Group();
      for (const [ox, oy, r] of [[0, 0, 1.3], [-1.1, -0.2, 0.95], [1.15, -0.15, 1.0]]) {
        const puff = new THREE.Mesh(new THREE.SphereGeometry(r * cs, 10, 8), cloudMat);
        puff.position.set(ox * cs, oy * cs, 0);
        puff.scale.y = 0.62;
        cg.add(puff);
      }
      cg.position.set(cx, cy, cz);
      cloudsGroup.add(cg);
    }
    grp.add(cloudsGroup);

    // Distant atmospheric horizon silhouettes (stylized gabled houses & layered foliage trees)
    const bldgMat = new THREE.MeshBasicMaterial({ color: 0x9aa9b8 });
    const roofMat = new THREE.MeshBasicMaterial({ color: 0x7c8a99 });
    const treeMat = new THREE.MeshBasicMaterial({ color: 0x7da18c });
    const silGroup = new THREE.Group();
    silGroup.name = 'horizonSilhouettes';
    for (let i = 0; i < 28; i++) {
      const ang = (i / 28) * Math.PI * 2;
      const rad = 23 + (i % 3) * 2.8;
      const item = new THREE.Group();
      if (i % 3 === 0) {
        // Stylized tree cluster
        const r = 1.4 + (i % 2) * 0.5;
        const crown = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), treeMat);
        crown.position.y = r * 1.1;
        crown.scale.set(1.2, 0.85, 0.9);
        const side = new THREE.Mesh(new THREE.SphereGeometry(r * 0.72, 7, 5), treeMat);
        side.position.set(r * 0.8, r * 0.75, 0);
        item.add(crown, side);
      } else {
        // Stylized house/building with pitched roof
        const h = 2.0 + (i % 4) * 0.95;
        const w = 2.2 + (i % 2) * 1.1;
        const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, 1.4), bldgMat);
        body.position.y = h / 2 - 0.1;
        const roof = new THREE.Mesh(new THREE.ConeGeometry(w * 0.75, 1.1, 4), roofMat);
        roof.position.y = h + 0.4;
        roof.rotation.y = Math.PI / 4;
        item.add(body, roof);
      }
      item.position.set(Math.cos(ang) * rad, 0, Math.sin(ang) * rad);
      item.rotation.y = -ang + Math.PI / 2;
      silGroup.add(item);
    }
    grp.add(silGroup);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(54, 54),
      new THREE.MeshStandardMaterial({ color: floorColor || '#8CA37A', roughness: 0.94, metalness: 0.0 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.castShadow = false;
    ground.receiveShadow = true;
    grp.add(ground);

    if (waterColor) {
      const ocean = new THREE.Mesh(
        new THREE.PlaneGeometry(54, 18),
        new THREE.MeshStandardMaterial({ color: waterColor, roughness: 0.35, metalness: 0.08 })
      );
      ocean.rotation.x = -Math.PI / 2;
      ocean.position.set(0, 0.005, -D / 2 - 9.0);
      ocean.receiveShadow = true;
      grp.add(ocean);

      const foam = new THREE.Mesh(
        new THREE.PlaneGeometry(54, 0.45),
        new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.78 })
      );
      foam.rotation.x = -Math.PI / 2;
      foam.position.set(0, 0.008, -D / 2 + 0.15);
      grp.add(foam);
    }
    if (sidewalkColor) {
      const swD = D * 0.56;
      const sw = new THREE.Mesh(
        new THREE.BoxGeometry(W * 1.8, 0.024, swD),
        new THREE.MeshStandardMaterial({ color: sidewalkColor, roughness: 0.92, metalness: 0.0 })
      );
      sw.position.set(0, 0.012, -D / 2 + swD / 2);
      sw.castShadow = false;
      sw.receiveShadow = true;
      grp.add(sw);
    }
    if (roadColor) {
      const rdD = D * 0.52;
      const road = new THREE.Mesh(
        new THREE.PlaneGeometry(W * 2.6, rdD),
        new THREE.MeshStandardMaterial({ color: roadColor, roughness: 0.92, metalness: 0.0 })
      );
      road.rotation.x = -Math.PI / 2;
      road.position.set(0, 0.004, D / 2 - rdD / 2 + 0.25);
      road.castShadow = false;
      road.receiveShadow = true;
      grp.add(road);

      const dashMat = new THREE.MeshStandardMaterial({ color: 0xf4ecd4, roughness: 0.9, metalness: 0.0 });
      for (let dx = -W * 1.1; dx <= W * 1.1; dx += 1.4) {
        const dash = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.10), dashMat);
        dash.rotation.x = -Math.PI / 2;
        dash.position.set(dx, 0.007, D / 2 - rdD / 2 + 0.25);
        dash.castShadow = false;
        dash.receiveShadow = true;
        grp.add(dash);
      }
    }
    return grp;
  }

  const floorTex = floorPattern !== 'plain'
    ? createSurfacePatternTexture(floorPattern, floorColor, accentColor, Math.max(2, Math.round(W)), Math.max(2, Math.round(D)))
    : null;
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(W, D),
    new THREE.MeshStandardMaterial({
      color: floorTex ? 0xffffff : floorColor,
      map: floorTex,
      roughness: 0.92,
      metalness: 0.0,
    })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.castShadow = false;
  floor.receiveShadow = true;
  grp.add(floor);

  const wallTex = wallPattern !== 'plain'
    ? createSurfacePatternTexture(wallPattern, wallColor, accentColor, Math.max(2, Math.round(W / 1.5)), 1)
    : null;
  const wallMat = new THREE.MeshStandardMaterial({
    color: wallTex ? 0xffffff : wallColor,
    map: wallTex,
    roughness: 0.92,
    metalness: 0.0,
    side: THREE.FrontSide,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: accentColor,
    roughness: 0.92,
    metalness: 0.0,
    side: THREE.FrontSide,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: trimColor,
    roughness: 0.88,
    metalness: 0.0,
  });

  // Cutaway Ceiling (FrontSide facing DOWN -> invisible from outside/above, visible in eye-level/low-angle shots!)
  if (ceiling !== false) {
    const ceilMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(W, D),
      new THREE.MeshStandardMaterial({ color: ceilingColor, roughness: 0.94, metalness: 0.0, side: THREE.FrontSide })
    );
    ceilMesh.rotation.x = Math.PI / 2;
    ceilMesh.position.y = H;
    ceilMesh.castShadow = false;
    ceilMesh.receiveShadow = true;
    grp.add(ceilMesh);

    if (ceilingLight === 'pendant') {
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.34, 8), trimMat);
      cord.position.set(0, H - 0.17, 0);
      const shade = new THREE.Mesh(
        new THREE.ConeGeometry(0.24, 0.18, 16, 1, true),
        new THREE.MeshStandardMaterial({ color: 0xfef3c7, emissive: 0xffe0a0, emissiveIntensity: 0.25, side: THREE.DoubleSide })
      );
      shade.position.set(0, H - 0.36, 0);
      grp.add(cord, shade);
    } else if (ceilingLight === 'fluorescent') {
      const fix = new THREE.Mesh(
        new THREE.BoxGeometry(1.15, 0.06, 0.22),
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, emissive: 0xeff6ff, emissiveIntensity: 0.28 })
      );
      fix.position.set(0, H - 0.04, 0);
      grp.add(fix);
    }
  }

  // North (-Z), South (+Z), West (-X), East (+X) — normals pointing INTO the room
  const walls = [
    { name: 'north', w: W, x: 0, z: -D / 2, ry: 0 },
    { name: 'south', w: W, x: 0, z: D / 2, ry: Math.PI },
    { name: 'west', w: D, x: -W / 2, z: 0, ry: Math.PI / 2 },
    { name: 'east', w: D, x: W / 2, z: 0, ry: -Math.PI / 2 },
  ];

  for (const wl of walls) {
    const mat = wl.name === accentWall ? accentMat : wallMat;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(wl.w, H), mat);
    plane.position.set(wl.x, H / 2, wl.z);
    plane.rotation.y = wl.ry;
    plane.castShadow = false;
    plane.receiveShadow = true;
    grp.add(plane);

    // Baseboard trim
    const trim = new THREE.Mesh(new THREE.BoxGeometry(wl.w, 0.11, 0.03), trimMat);
    trim.position.set(
      wl.x + Math.sin(wl.ry) * 0.015,
      0.055,
      wl.z + Math.cos(wl.ry) * 0.015
    );
    trim.rotation.y = wl.ry;
    trim.castShadow = false;
    trim.receiveShadow = true;
    grp.add(trim);

    if (wl.name === windowWall) {
      const winGroup = new THREE.Group();
      const glassMat = new THREE.MeshBasicMaterial({ color: 0xbfe6ff });
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(1.55, 1.35), glassMat);
      glass.name = 'windowGlass';
      glass.castShadow = false;
      const frameTop = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.08, 0.06), trimMat);
      frameTop.position.y = 0.68;
      const frameBot = frameTop.clone();
      frameBot.position.y = -0.68;
      const frameL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.44, 0.06), trimMat);
      frameL.position.x = -0.80;
      const frameR = frameL.clone();
      frameR.position.x = 0.80;
      const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.35, 0.05), trimMat);
      for (const fPart of [frameTop, frameBot, frameL, frameR, mullion]) {
        fPart.castShadow = false;
        fPart.receiveShadow = true;
      }
      winGroup.add(glass, frameTop, frameBot, frameL, frameR, mullion);
      winGroup.position.set(
        wl.x + Math.sin(wl.ry) * 0.02,
        1.65,
        wl.z + Math.cos(wl.ry) * 0.02
      );
      winGroup.rotation.y = wl.ry;
      grp.add(winGroup);
    }
  }

  return grp;
}

export function createOutlineComposer(rw, rh, renderer = null) {
  const supportsHalfFloat = !!(
    renderer?.extensions?.has?.('EXT_color_buffer_float') ||
    renderer?.extensions?.has?.('EXT_color_buffer_half_float')
  );
  const colorRT = new THREE.WebGLRenderTarget(rw, rh, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    type: supportsHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
  });
  const normalRT = new THREE.WebGLRenderTarget(rw, rh, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    type: THREE.UnsignedByteType,
  });
  normalRT.depthTexture = new THREE.DepthTexture(rw, rh);
  normalRT.depthTexture.type = THREE.UnsignedIntType;

  const normalMat = new THREE.MeshNormalMaterial();

  function makeAlphaCutoutNormalMat(origMat) {
    if (!origMat || !origMat.map) return normalMat;
    const isCutout = (origMat.alphaTest ?? 0) > 0.01 || origMat.transparent || origMat.isMToonMaterial;
    if (!isCutout) return normalMat;
    const cutoff = Math.max(0.45, origMat.alphaTest || 0.5);
    const m = new THREE.MeshNormalMaterial({ side: origMat.side ?? THREE.FrontSide });
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uAlphaMap = { value: origMat.map };
      shader.uniforms.uAlphaCutoff = { value: cutoff };
      shader.vertexShader = 'varying vec2 vCutoutUv;\n' + shader.vertexShader
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCutoutUv = uv;');
      shader.fragmentShader = 'uniform sampler2D uAlphaMap;\nuniform float uAlphaCutoff;\nvarying vec2 vCutoutUv;\n' + shader.fragmentShader
        .replace('#include <normal_fragment_begin>', 'if (texture2D(uAlphaMap, vCutoutUv).a < uAlphaCutoff) discard;\n#include <normal_fragment_begin>');
    };
    m.customProgramCacheKey = () => `normal-cutout-${cutoff.toFixed(2)}`;
    return m;
  }

  function isExcludedFromPostOutline(obj) {
    for (let p = obj; p; p = p.parent) {
      if (p.userData && p.userData.__excludePostOutline) return true;
    }
    return false;
  }

  function makeMaskOutNormalMat(origMat) {
    const isCutout = !!(origMat && origMat.map && ((origMat.alphaTest ?? 0) > 0.01 || origMat.transparent || origMat.isMToonMaterial));
    const cutoff = isCutout ? Math.max(0.45, origMat.alphaTest || 0.5) : 0.0;
    const m = new THREE.MeshNormalMaterial({ side: origMat?.side ?? THREE.FrontSide });
    m.onBeforeCompile = (shader) => {
      if (isCutout) {
        shader.uniforms.uAlphaMap = { value: origMat.map };
        shader.uniforms.uAlphaCutoff = { value: cutoff };
        shader.vertexShader = 'varying vec2 vCutoutUv;\n' + shader.vertexShader
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCutoutUv = uv;');
        shader.fragmentShader = 'uniform sampler2D uAlphaMap;\nuniform float uAlphaCutoff;\nvarying vec2 vCutoutUv;\n' + shader.fragmentShader
          .replace('#include <normal_fragment_begin>', 'if (texture2D(uAlphaMap, vCutoutUv).a < uAlphaCutoff) discard;\n#include <normal_fragment_begin>')
          .replace('#include <opaque_fragment>', 'gl_FragColor = vec4(0.5, 0.5, 1.0, 0.0);');
      } else {
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <opaque_fragment>', 'gl_FragColor = vec4(0.5, 0.5, 1.0, 0.0);');
      }
    };
    m.customProgramCacheKey = () => isCutout ? `normal-maskout-cutout-${cutoff.toFixed(2)}` : 'normal-maskout-solid';
    return m;
  }

  function getNormalMaterialForMesh(obj) {
    if (obj.userData.__skipNormalPass) return null;
    const excluded = isExcludedFromPostOutline(obj);
    const cacheKey = excluded ? '__maskOutNormalMat' : '__normalPassMat';
    if (obj.userData[cacheKey] !== undefined) return obj.userData[cacheKey];
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    // Skip contact shadow planes / highly transparent glass in outline pass
    if (mats.length === 1 && mats[0]?.transparent && (mats[0].opacity ?? 1) < 0.55 && !mats[0].isMToonMaterial) {
      obj.userData.__skipNormalPass = true;
      return null;
    }
    const mapped = mats.map((m) => (excluded ? makeMaskOutNormalMat(m) : makeAlphaCutoutNormalMat(m)));
    obj.userData[cacheKey] = Array.isArray(obj.material) ? mapped : mapped[0];
    return obj.userData[cacheKey];
  }

  const postMat = new THREE.ShaderMaterial({
    toneMapped: true,
    uniforms: {
      tColor: { value: colorRT.texture },
      tNormal: { value: normalRT.texture },
      tDepth: { value: normalRT.depthTexture },
      uRes: { value: new THREE.Vector2(rw, rh) },
      uThickness: { value: 1.85 },
      uInkColor: { value: new THREE.Color(0x2d2428) },
      uCelStrength: { value: 0.12 },
      uDofStrength: { value: 0.0 },
      uFocusDepth: { value: 0.92 },
      uLookMode: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      precision highp float;
      uniform sampler2D tColor;
      uniform sampler2D tNormal;
      uniform sampler2D tDepth;
      uniform vec2 uRes;
      uniform float uThickness;
      uniform vec3 uInkColor;
      uniform float uCelStrength;
      uniform float uDofStrength;
      uniform float uFocusDepth;
      uniform int uLookMode;
      varying vec2 vUv;

      vec3 applyLookGrade(vec3 c, int mode) {
        if (mode == 0) return c; // vibrant (default)
        float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
        if (mode == 1) { // drama: slightly deeper contrast & warm-cool split
          vec3 g = pow(max(c, vec3(0.0)), vec3(1.08));
          return mix(g, vec3(g.r * 1.04, g.g * 0.98, g.b * 1.05), 0.35);
        } else if (mode == 2) { // memory: warm nostalgic pastel flashback (2D parity)
          vec3 desat = mix(vec3(luma), c, 0.68);
          vec3 sepia = vec3(luma * 1.12, luma * 0.99, luma * 0.80);
          vec3 mem = mix(desat, sepia, 0.44);
          return clamp(mem * 1.04 + vec3(0.045, 0.032, 0.012), 0.0, 1.0);
        } else if (mode == 3) { // tension: cool desaturated teal/slate
          vec3 desat = mix(vec3(luma), c, 0.72);
          return vec3(desat.r * 0.92, desat.g * 0.98, desat.b * 1.08);
        } else if (mode == 4) { // revelation: bright crisp lift
          return clamp(c * 1.08 + vec3(0.02, 0.02, 0.03), 0.0, 1.0);
        } else if (mode == 5) { // nightmare: dark crimson/violet tint
          vec3 desat = mix(vec3(luma), c, 0.55);
          return vec3(desat.r * 1.06, desat.g * 0.78, desat.b * 0.96);
        } else if (mode == 6) { // rewind: cool cyan-magenta shift
          return vec3(c.r * 0.94, c.g * 0.96, c.b * 1.12);
        }
        return c;
      }

      void main() {
        vec3 col = max(texture2D(tColor, vUv).rgb, vec3(0.0));

        // Optional bokeh DOF blur around uFocusDepth
        if (uDofStrength > 0.01) {
          float dC = texture2D(tDepth, vUv).r;
          float coc = clamp(abs(dC - uFocusDepth) * 42.0, 0.0, 1.0) * uDofStrength;
          if (coc > 0.02) {
            vec2 r = (1.0 / uRes) * (coc * 4.5);
            vec3 acc = col;
            acc += texture2D(tColor, vUv + vec2(r.x, 0.0)).rgb;
            acc += texture2D(tColor, vUv - vec2(r.x, 0.0)).rgb;
            acc += texture2D(tColor, vUv + vec2(0.0, r.y)).rgb;
            acc += texture2D(tColor, vUv - vec2(0.0, r.y)).rgb;
            acc += texture2D(tColor, vUv + vec2(r.x * 0.7, r.y * 0.7)).rgb;
            acc += texture2D(tColor, vUv + vec2(-r.x * 0.7, r.y * 0.7)).rgb;
            acc += texture2D(tColor, vUv + vec2(r.x * 0.7, -r.y * 0.7)).rgb;
            acc += texture2D(tColor, vUv + vec2(-r.x * 0.7, -r.y * 0.7)).rgb;
            col = acc / 9.0;
          }
        }

        // Subtle luminance-only 5-step cel softening evaluated in perceptual sRGB space
        if (uCelStrength > 0.001) {
          vec3 sCol = pow(col, vec3(1.0 / 2.2));
          float lum = dot(sCol, vec3(0.2126, 0.7152, 0.0722));
          if (lum > 1e-4) {
            float celLum = floor(lum * 5.0 + 0.5) / 5.0;
            vec3 celSCol = clamp(sCol * (celLum / lum), 0.0, 1.0);
            vec3 celLin = pow(celSCol, vec3(2.2));
            col = mix(col, celLin, uCelStrength);
          }
        }

        vec3 outCol = col;
        if (uThickness > 0.01) {
          vec2 px = (1.0 / uRes) * uThickness;
          vec4 nC = texture2D(tNormal, vUv);
          vec4 nR = texture2D(tNormal, vUv + vec2(px.x, 0.0));
          vec4 nL = texture2D(tNormal, vUv - vec2(px.x, 0.0));
          vec4 nU = texture2D(tNormal, vUv + vec2(0.0, px.y));
          vec4 nD = texture2D(tNormal, vUv - vec2(0.0, px.y));

          // Alpha=0.0 means mesh is excluded from post-outline (uses its own native MToon outline)
          float allowOutline = min(nC.a, min(min(nR.a, nL.a), min(nU.a, nD.a)));

          float nDiff = length(nR.rgb - nL.rgb) + length(nU.rgb - nD.rgb);
          // High threshold so smoothed curved facets never outline internally, only crisp 55+ deg edges
          float nEdge = smoothstep(0.68, 1.18, nDiff);

          float dR = texture2D(tDepth, vUv + vec2(px.x, 0.0)).r;
          float dL = texture2D(tDepth, vUv - vec2(px.x, 0.0)).r;
          float dU = texture2D(tDepth, vUv + vec2(0.0, px.y)).r;
          float dD = texture2D(tDepth, vUv - vec2(0.0, px.y)).r;
          float dDiff = (abs(dR - dL) + abs(dU - dD)) * 220.0;
          float dEdge = smoothstep(0.38, 0.96, dDiff);

          float edge = clamp(max(nEdge * 0.70, dEdge * 0.90), 0.0, 1.0) * allowOutline;
          vec3 tintedInk = mix(uInkColor, col * 0.28, 0.35);
          outCol = mix(col, tintedInk, edge * 0.78);
        }

        outCol = applyLookGrade(outCol, uLookMode);
        gl_FragColor = vec4(outCol, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const postScene = new THREE.Scene();
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  postScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMat));

  return {
    render(renderer, scene, camera, thickness = 1.85, celStrength = 0.16, opts = {}) {
      const resolvedLook = resolveLookGrade(opts?.look ?? opts?.grade) || 'vibrant';
      const lookModeId = LOOK_GRADE_MAP[resolvedLook] ?? 0;
      postMat.uniforms.uLookMode.value = lookModeId;

      if (thickness <= 0.01 && celStrength <= 0.001 && !(opts?.dofStrength > 0) && lookModeId === 0) {
        renderer.setRenderTarget(null);
        renderer.render(scene, camera);
        return;
      }
      postMat.uniforms.uThickness.value = thickness;
      postMat.uniforms.uCelStrength.value = celStrength;
      postMat.uniforms.uDofStrength.value = opts?.dofStrength ?? 0.0;
      postMat.uniforms.uFocusDepth.value = opts?.focusDepth ?? 0.92;

      renderer.setRenderTarget(colorRT);
      renderer.clear(true, true, true);
      renderer.render(scene, camera);

      const prevBg = scene.background;
      scene.background = null;
      const saved = [];
      scene.traverse((obj) => {
        if (!obj.isMesh || !obj.visible) return;
        const nMat = getNormalMaterialForMesh(obj);
        if (nMat === null) {
          saved.push([obj, obj.material, true, true]);
          obj.visible = false;
        } else {
          saved.push([obj, obj.material, false, true]);
          obj.material = nMat;
        }
      });
      renderer.setRenderTarget(normalRT);
      renderer.setClearColor(0x8080ff, 1);
      renderer.clear(true, true, true);
      renderer.render(scene, camera);
      for (const [obj, origMat, wasHidden] of saved) {
        obj.material = origMat;
        if (wasHidden) obj.visible = true;
      }
      scene.background = prevBg;

      renderer.setRenderTarget(null);
      renderer.render(postScene, postCam);
    },
  };
}
