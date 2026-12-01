// Pure Declarative JSON Procedural Prop Recipe Engine (zero eval, browser & Node Three.js safe)
import * as THREE from 'three';
import { resolvePropPreset } from './prop-presets.js';

export const PROP_SHAPES = Object.freeze([
  'box',
  'cylinder',
  'sphere',
  'blob',
  'capsule',
  'torus',
  'ring',
  'lathe',
  'extrude',
]);

export const PROP_LIMITS = Object.freeze({
  maxParts: 48,
  maxExpandedParts: 160,
  minExtent: 0.004,
  maxExtent: 20,
  maxOffset: 10,
  maxRepeat: 24,
});

const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const DEG2RAD = Math.PI / 180;

function readVec3(val, fallback, maxAbs, label) {
  if (val === undefined) {
    if (Array.isArray(fallback)) return [...fallback];
    throw new Error(`${label} is required and must be a 3-number array`);
  }
  if (!Array.isArray(val) || val.length !== 3 || !val.every(Number.isFinite)) {
    throw new Error(`${label} must be a 3-number array`);
  }
  if (maxAbs !== undefined && val.some((v) => Math.abs(v) > maxAbs)) {
    throw new Error(`${label} values must be within ±${maxAbs}`);
  }
  return val.map(Number);
}

function readColor(val, fallback = '#cbd5e1', label = 'color') {
  if (val === undefined || val === null) return fallback;
  if (typeof val !== 'string' || !HEX_RE.test(val.trim())) {
    throw new Error(`${label} must be a #rrggbb hex string (got ${JSON.stringify(val)})`);
  }
  return val.trim();
}

/**
 * Validate a procedural prop JSON recipe and expand `repeat` and `mirror` directives.
 */
export function validatePropRecipe(rawRecipe) {
  const recipe = (typeof rawRecipe === 'string' || (rawRecipe && typeof rawRecipe === 'object' && !Array.isArray(rawRecipe) && typeof rawRecipe.preset === 'string' && !Array.isArray(rawRecipe.parts)))
    ? resolvePropPreset(rawRecipe)
    : rawRecipe;
  if (!recipe || typeof recipe !== 'object' || Array.isArray(recipe)) {
    throw new Error('Prop recipe must be an object');
  }
  if (!Array.isArray(recipe.parts) || recipe.parts.length === 0) {
    throw new Error('Prop recipe must have a non-empty parts array');
  }
  if (recipe.parts.length > PROP_LIMITS.maxParts) {
    throw new Error(`Prop recipe exceeds maxParts (${PROP_LIMITS.maxParts})`);
  }

  const expanded = [];
  for (let i = 0; i < recipe.parts.length; i++) {
    const raw = recipe.parts[i];
    const at = `parts[${i}]`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error(`${at} must be an object`);
    }
    const shape = String(raw.shape || '').trim();
    if (!PROP_SHAPES.includes(shape)) {
      throw new Error(`${at}.shape must be one of ${PROP_SHAPES.join(', ')}`);
    }

    let size = null;
    let profile = null;
    let points = null;
    let depth = null;

    if (shape === 'lathe') {
      if (!Array.isArray(raw.profile) || raw.profile.length < 2) {
        throw new Error(`${at}.profile must have >= 2 [r, y] pairs for lathe`);
      }
      profile = raw.profile.map((pt, j) => {
        if (!Array.isArray(pt) || pt.length !== 2 || !pt.every(Number.isFinite) || pt[0] < 0) {
          throw new Error(`${at}.profile[${j}] must be [r >= 0, y]`);
        }
        return [Number(pt[0]), Number(pt[1])];
      });
    } else if (shape === 'extrude') {
      if (!Array.isArray(raw.points) || raw.points.length < 3) {
        throw new Error(`${at}.points must have >= 3 [x, y] pairs for extrude`);
      }
      points = raw.points.map((pt, j) => {
        if (!Array.isArray(pt) || pt.length !== 2 || !pt.every(Number.isFinite)) {
          throw new Error(`${at}.points[${j}] must be [x, y]`);
        }
        return [Number(pt[0]), Number(pt[1])];
      });
      depth = Number(raw.depth ?? 0.04);
      if (!Number.isFinite(depth) || depth < PROP_LIMITS.minExtent || depth > PROP_LIMITS.maxExtent) {
        throw new Error(`${at}.depth must be in [${PROP_LIMITS.minExtent}, ${PROP_LIMITS.maxExtent}]`);
      }
    } else {
      size = readVec3(raw.size, null, PROP_LIMITS.maxExtent, `${at}.size`);
      if (size.some((s) => s < PROP_LIMITS.minExtent)) {
        throw new Error(`${at}.size extents must be >= ${PROP_LIMITS.minExtent}`);
      }
    }

    const basePos = readVec3(raw.pos ?? raw.position, [0, 0, 0], PROP_LIMITS.maxOffset, `${at}.pos`);
    const baseRot = readVec3(raw.rot ?? raw.rotation, [0, 0, 0], 3600, `${at}.rot`);
    const color = readColor(raw.color, '#cbd5e1', `${at}.color`);
    const emissive = raw.emissive ? readColor(raw.emissive, '#000000', `${at}.emissive`) : null;
    const roughness = raw.roughness !== undefined ? Math.max(0.05, Math.min(1, Number(raw.roughness))) : 0.72;
    const metalness = raw.metalness !== undefined ? Math.max(0, Math.min(1, Number(raw.metalness))) : 0.08;
    const opacity = raw.opacity !== undefined ? Math.max(0.05, Math.min(1, Number(raw.opacity))) : 1.0;
    const taper = raw.taper !== undefined ? Math.max(-0.9, Math.min(0.9, Number(raw.taper))) : 0;

    const repeatCount = raw.repeat?.count !== undefined ? Math.floor(Number(raw.repeat.count)) : 1;
    if (!Number.isFinite(repeatCount) || repeatCount < 1 || repeatCount > PROP_LIMITS.maxRepeat) {
      throw new Error(`${at}.repeat.count must be 1..${PROP_LIMITS.maxRepeat}`);
    }
    const repeatStep = raw.repeat?.step ? readVec3(raw.repeat.step, [0, 0, 0], PROP_LIMITS.maxOffset, `${at}.repeat.step`) : [0, 0, 0];
    const repeatRot = raw.repeat?.rotStepDeg ? readVec3(raw.repeat.rotStepDeg, [0, 0, 0], 360, `${at}.repeat.rotStepDeg`) : [0, 0, 0];

    const mirrorAxis = raw.mirror === 'x' || raw.mirror === 'z' ? raw.mirror : null;

    for (let k = 0; k < repeatCount; k++) {
      const p = [
        basePos[0] + repeatStep[0] * k,
        basePos[1] + repeatStep[1] * k,
        basePos[2] + repeatStep[2] * k,
      ];
      const r = [
        baseRot[0] + repeatRot[0] * k,
        baseRot[1] + repeatRot[1] * k,
        baseRot[2] + repeatRot[2] * k,
      ];
      const item = {
        id: raw.id || `part_${i}_${k}`,
        shape,
        size,
        profile,
        points,
        depth,
        bevel: !!raw.bevel,
        pos: p,
        rot: r,
        color,
        emissive,
        emissiveIntensity: Number(raw.emissiveIntensity ?? 0.6),
        roughness,
        metalness,
        opacity,
        taper,
      };
      expanded.push(item);

      if (mirrorAxis) {
        const mp = [...p];
        const mr = [...r];
        if (mirrorAxis === 'x') {
          mp[0] = -mp[0];
          mr[1] = -mr[1];
          mr[2] = -mr[2];
        } else {
          mp[2] = -mp[2];
          mr[0] = -mr[0];
          mr[1] = -mr[1];
        }
        expanded.push({ ...item, id: `${item.id}.mirror`, pos: mp, rot: mr });
      }

      if (expanded.length > PROP_LIMITS.maxExpandedParts) {
        throw new Error(`Expanded parts exceed maxExpandedParts (${PROP_LIMITS.maxExpandedParts})`);
      }
    }
  }

  return {
    ok: true,
    name: String(recipe.name || 'custom_prop'),
    ground: recipe.ground !== false,
    centerXZ: recipe.centerXZ !== false,
    partCount: expanded.length,
    parts: expanded,
  };
}

function buildGeometryForPart(part) {
  if (part.shape === 'box') {
    const [w, h, d] = part.size;
    return { geom: new THREE.BoxGeometry(w, h, d), scale: [1, 1, 1] };
  }
  if (part.shape === 'cylinder') {
    const [w, h, d] = part.size;
    const rx = w * 0.5;
    const rTop = part.taper > 0 ? rx * (1 - part.taper) : rx;
    const rBot = part.taper < 0 ? rx * (1 + part.taper) : rx;
    const geom = new THREE.CylinderGeometry(Math.max(0.002, rTop), Math.max(0.002, rBot), h, 20);
    return { geom, scale: [1, 1, d / Math.max(0.004, w)] };
  }
  if (part.shape === 'sphere' || part.shape === 'blob') {
    const [w, h, d] = part.size;
    return { geom: new THREE.SphereGeometry(0.5, 18, 14), scale: [w, h, d] };
  }
  if (part.shape === 'capsule') {
    const [w, h, d] = part.size;
    const diam = Math.min(w, d);
    const bodyLen = Math.max(0.005, h - diam);
    return {
      geom: new THREE.CapsuleGeometry(diam * 0.5, bodyLen, 8, 16),
      scale: [w / Math.max(0.004, diam), 1, d / Math.max(0.004, diam)],
    };
  }
  if (part.shape === 'torus' || part.shape === 'ring') {
    const [w, h, d] = part.size;
    const tube = Math.max(0.003, Math.min(h, w * 0.45));
    const major = Math.max(0.006, (w - tube) * 0.5);
    return {
      geom: new THREE.TorusGeometry(major, tube * 0.5, 10, 24),
      scale: [1, 1, d / Math.max(0.004, w)],
    };
  }
  if (part.shape === 'lathe') {
    const pts = part.profile.map(([r, y]) => new THREE.Vector2(r, y));
    return { geom: new THREE.LatheGeometry(pts, 22), scale: [1, 1, 1] };
  }
  if (part.shape === 'extrude') {
    const shape = new THREE.Shape();
    shape.moveTo(part.points[0][0], part.points[0][1]);
    for (let i = 1; i < part.points.length; i++) {
      shape.lineTo(part.points[i][0], part.points[i][1]);
    }
    shape.closePath();
    const geom = new THREE.ExtrudeGeometry(shape, {
      depth: part.depth,
      bevelEnabled: part.bevel,
      bevelSize: 0.006,
      bevelThickness: 0.006,
      bevelSegments: 2,
    });
    geom.translate(0, 0, -part.depth * 0.5);
    return { geom, scale: [1, 1, 1] };
  }
  throw new Error(`Unsupported shape: ${part.shape}`);
}

/**
 * Build a grounded, centered Three.js Group from a declarative JSON prop recipe.
 */
export function createPropFromRecipe(recipe = {}) {
  const validated = validatePropRecipe(recipe);
  const outer = new THREE.Group();
  outer.name = validated.name;
  const inner = new THREE.Group();

  for (const part of validated.parts) {
    const { geom, scale } = buildGeometryForPart(part);
    const matOpts = {
      color: part.color,
      roughness: part.roughness,
      metalness: part.metalness,
    };
    if (part.opacity < 0.999) {
      matOpts.transparent = true;
      matOpts.opacity = part.opacity;
    }
    if (part.emissive) {
      matOpts.emissive = part.emissive;
      matOpts.emissiveIntensity = part.emissiveIntensity;
    }
    const mat = new THREE.MeshStandardMaterial(matOpts);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = part.id;
    mesh.position.set(part.pos[0], part.pos[1], part.pos[2]);
    mesh.rotation.set(part.rot[0] * DEG2RAD, part.rot[1] * DEG2RAD, part.rot[2] * DEG2RAD, 'YXZ');
    mesh.scale.set(scale[0], scale[1], scale[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    inner.add(mesh);
  }

  outer.add(inner);
  outer.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(inner);
  if (!box.isEmpty()) {
    if (validated.ground) {
      inner.position.y -= box.min.y;
    }
    if (validated.centerXZ) {
      inner.position.x -= (box.min.x + box.max.x) * 0.5;
      inner.position.z -= (box.min.z + box.max.z) * 0.5;
    }
  }
  outer.updateMatrixWorld(true);
  return outer;
}
