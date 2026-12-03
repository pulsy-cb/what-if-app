import * as THREE from 'three';
import { createPropFromRecipe } from './prop-recipe.js';
import { createGlbPiece } from './glb-props.js';

const material = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.85 });

function box(group, size, position, color) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material(color));
  mesh.position.set(...position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function cylinder(group, radii, height, position, color) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(...radii, height, 24), material(color));
  mesh.position.set(...position);
  group.add(mesh);
  return mesh;
}

function print(group, size, position, lines, { flat = false, color = '#25373b', background = '#fbf4dd', thickness = 0 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, 768, 512);
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const [index, line] of lines.entries()) {
    let px = index === 0 ? 82 : 52;
    ctx.font = `bold ${px}px sans-serif`;
    while (ctx.measureText(line).width > 696) ctx.font = `bold ${--px}px sans-serif`;
    ctx.fillText(line, 384, 512 * (index + 1) / (lines.length + 1));
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const face = new THREE.MeshBasicMaterial({ map });
  const edge = new THREE.MeshBasicMaterial({ color: background });
  const mesh = thickness > 0
    ? new THREE.Mesh(new THREE.BoxGeometry(size[0], thickness, size[1]), [edge, edge, face, face, edge, edge])
    : new THREE.Mesh(new THREE.PlaneGeometry(...size), face);
  mesh.position.set(...position);
  if (flat && thickness === 0) mesh.rotation.x = -Math.PI / 2;
  group.add(mesh);
}

export function createSetPiece(spec) {
  const group = new THREE.Group();
  switch (spec.kind) {
    case 'report':
    case 'card':
      print(group, spec.size ?? [0.30, 0.22], [0, 0.002, 0], spec.lines, { flat: true, thickness: spec.kind === 'card' ? 0.003 : 0, background: spec.color ?? (spec.kind === 'card' ? '#f6cb73' : '#fbf4dd') });
      break;
    case 'sign':
      print(group, spec.size ?? [1.5, 0.55], [0, 0, 0], spec.lines, { background: spec.color ?? '#fbf4dd' });
      break;
    case 'counter':
      box(group, [3.1, 0.9, 0.67], [0, 0.45, 0], '#819ca0');
      box(group, [3.18, 0.07, 0.73], [0, 0.93, 0], '#314752');
      for (const x of [-1.02, 0, 1.02]) {
        box(group, [0.91, 0.7, 0.03], [x, 0.46, 0.34], '#b6c6be');
        box(group, [0.18, 0.024, 0.04], [x, 0.73, 0.38], '#485859');
      }
      break;
    case 'kettle': {
      const base = '#2e4249';
      cylinder(group, [0.09, 0.12], 0.19, [0, 0.095, 0], '#cf654a');
      cylinder(group, [0.08, 0.085], 0.025, [0, 0.202, 0], base);
      cylinder(group, [0.025, 0.039], 0.12, [-0.10, 0.13, 0], '#cf654a').rotation.z = 0.9;
      const handle = new THREE.Mesh(new THREE.TorusGeometry(0.078, 0.012, 8, 24), material(base));
      handle.position.set(0.095, 0.10, 0);
      group.add(handle);
      break;
    }
    case 'hospitalBed':
      box(group, [1.85, 0.16, 0.79], [0, 0.58, 0], '#e8f1ed');
      box(group, [1.18, 0.045, 0.77], [0.23, 0.68, 0], '#88c2bd');
      box(group, [0.38, 0.085, 0.57], [-0.62, 0.70, 0], '#f7f9f5');
      for (const x of [-0.76, 0.76]) {
        box(group, [0.09, 0.5, 0.66], [x, 0.25, 0], '#6e8992');
        box(group, [0.08, 0.41, 0.82], [x * 1.18, 0.69, 0], '#cddbdc');
      }
      break;
    case 'shelf':
      box(group, [1.7, 1.92, 0.08], [0, 0.96, -0.22], '#66787c');
      for (let row = 0; row < 4; row++) {
        const y = 0.31 + row * 0.43;
        box(group, [1.72, 0.06, 0.48], [0, y, 0], '#c9d3ce');
        for (let column = 0; column < 7; column++) {
          const color = ['#c95d42', '#e8b555', '#65a182', '#7794ba'][(column + row) % 4];
          box(group, [0.15, 0.22 + (column % 3) * 0.035, 0.21], [-0.69 + column * 0.23, y + 0.16, 0.01], color);
        }
      }
      break;
    case 'food':
      box(group, [0.16, 0.23, 0.07], [0, 0.116, 0], '#e3b85d');
      print(group, [0.145, 0.16], [0, 0.125, 0.036], ['FLOCONS'], { background: '#f8dc85' });
      break;
    case 'glass': {
      const glass = cylinder(group, [0.057, 0.045], 0.135, [0, 0.070, 0], '#e5fbff');
      glass.material.transparent = true;
      glass.material.opacity = 0.30;
      glass.material.depthWrite = false;
      cylinder(group, [0.049, 0.042], 0.082, [0, 0.045, 0], '#83cbe1');
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.057, 0.003, 8, 24), material('#e5fbff'));
      rim.rotation.x = Math.PI / 2;
      rim.position.y = 0.138;
      group.add(rim);
      break;
    }
    case 'river':
      box(group, [7, 0.025, 1.75], [0, 0.007, 0], '#4f98b0');
      for (let i = 0; i < 14; i++) {
        box(group, [0.29 + (i % 3) * 0.19, 0.002, 0.014], [(i % 7) * 0.85 - 2.6, 0.023, (i % 5) * 0.28 - 0.55], '#a6d4d8');
      }
      break;
    case 'tree': {
      cylinder(group, [0.11, 0.18], 1.6, [0, 0.8, 0], '#755946');
      for (const [x, y, z, radius] of [[0, 2.0, 0, 0.66], [-0.39, 1.66, 0, 0.47], [0.34, 1.72, 0.12, 0.54]]) {
        const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(radius, 1), material(y > 1.9 ? '#719766' : '#557d55'));
        crown.position.set(x, y, z);
        group.add(crown);
      }
      break;
    }
    case 'glb': {
      const model = createGlbPiece(spec);
      if (!model) return null;
      group.add(model);
      break;
    }
    case 'recipe': {
      const targetRecipe = spec.recipe || (spec.preset ? spec : null);
      if (!targetRecipe) return null;
      group.add(createPropFromRecipe(targetRecipe));
      break;
    }
    default: {
      if (spec.asset === 'prop_recipe' || spec.recipe || spec.preset) {
        const targetRecipe = spec.recipe || spec.params || (spec.preset ? spec : null);
        if (!targetRecipe) return null;
        group.add(createPropFromRecipe(targetRecipe));
        break;
      }
      return null;
    }
  }
  group.position.fromArray(spec.pos ?? [0, 0, 0]);
  group.rotation.y = spec.yaw ?? 0;
  return group;
}
