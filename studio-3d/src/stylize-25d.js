import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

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

/**
 * Cutaway studio room shell: inward-facing FrontSide walls so a camera outside
 * a wall sees cleanly into the room, with castShadow=false on walls/trim/floor
 * so cutaway walls never project giant black triangles inside the room.
 */
export function buildRoomShell(W, D, H, { type = 'interior', wallColor, floorColor, trimColor, sidewalkColor, roadColor, windowWall = 'east' } = {}) {
  const grp = new THREE.Group();

  if (type === 'exterior') {
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(W * 2.4, D * 2.4),
      new THREE.MeshStandardMaterial({ color: floorColor || '#8CA37A', roughness: 0.94, metalness: 0.0 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.castShadow = false;
    ground.receiveShadow = true;
    grp.add(ground);

    if (sidewalkColor) {
      const swD = D * 0.56;
      const sw = new THREE.Mesh(
        new THREE.BoxGeometry(W * 1.4, 0.024, swD),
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
        new THREE.PlaneGeometry(W * 1.8, rdD),
        new THREE.MeshStandardMaterial({ color: roadColor, roughness: 0.92, metalness: 0.0 })
      );
      road.rotation.x = -Math.PI / 2;
      road.position.set(0, 0.004, D / 2 - rdD / 2 + 0.25);
      road.castShadow = false;
      road.receiveShadow = true;
      grp.add(road);

      const dashMat = new THREE.MeshStandardMaterial({ color: 0xf4ecd4, roughness: 0.9, metalness: 0.0 });
      for (let dx = -W * 0.7; dx <= W * 0.7; dx += 1.4) {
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

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(W, D),
    new THREE.MeshStandardMaterial({ color: floorColor, roughness: 0.92, metalness: 0.0 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.castShadow = false;
  floor.receiveShadow = true;
  grp.add(floor);

  const wallMat = new THREE.MeshStandardMaterial({
    color: wallColor,
    roughness: 0.92,
    metalness: 0.0,
    side: THREE.FrontSide,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: trimColor,
    roughness: 0.88,
    metalness: 0.0,
  });

  // North (-Z), South (+Z), West (-X), East (+X) — normals pointing INTO the room
  const walls = [
    { name: 'north', w: W, x: 0, z: -D / 2, ry: 0 },
    { name: 'south', w: W, x: 0, z: D / 2, ry: Math.PI },
    { name: 'west', w: D, x: -W / 2, z: 0, ry: Math.PI / 2 },
    { name: 'east', w: D, x: W / 2, z: 0, ry: -Math.PI / 2 },
  ];

  for (const wl of walls) {
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(wl.w, H), wallMat);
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
      varying vec2 vUv;

      void main() {
        vec3 col = max(texture2D(tColor, vUv).rgb, vec3(0.0));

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
    render(renderer, scene, camera, thickness = 1.85, celStrength = 0.16) {
      if (thickness <= 0.01 && celStrength <= 0.001) {
        renderer.setRenderTarget(null);
        renderer.render(scene, camera);
        return;
      }
      postMat.uniforms.uThickness.value = thickness;
      postMat.uniforms.uCelStrength.value = celStrength;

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
