import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { validatePropRecipe, createPropFromRecipe } from './src/prop-recipe.js';
import { compileRoom } from './src/layout-solver.js';
import { createSetPiece } from './src/episode-set-pieces.js';

test('Prop recipe: validates shapes, expands mirror & repeat, rejects invalid input', () => {
  const rec = {
    name: 'trophy',
    parts: [
      { shape: 'cylinder', size: [0.16, 0.05, 0.16], pos: [0, 0.025, 0], color: '#1e293b' },
      { shape: 'lathe', profile: [[0.03, 0], [0.09, 0.12], [0.11, 0.22]], pos: [0, 0.05, 0], color: '#fbbf24' },
      { shape: 'torus', size: [0.08, 0.015, 0.08], pos: [0.09, 0.19, 0], mirror: 'x', color: '#fbbf24' },
      { shape: 'box', size: [0.02, 0.01, 0.02], pos: [-0.04, 0.01, 0.08], repeat: { count: 3, step: [0.04, 0, 0] }, color: '#f8fafc' },
    ],
  };
  const v = validatePropRecipe(rec);
  assert.equal(v.ok, true);
  assert.equal(v.partCount, 1 + 1 + 2 + 3);

  assert.throws(() => validatePropRecipe({ parts: [] }), /non-empty/);
  assert.throws(() => validatePropRecipe({ parts: [{ shape: 'cone', size: [1, 1, 1] }] }), /shape must be/);
  assert.throws(() => validatePropRecipe({
    parts: [{ shape: 'box', size: [0.1, 0.1, 0.1], repeat: { count: 25, step: [0.1, 0, 0] } }],
  }), /1\.\.24/);
});

test('Prop recipe: createPropFromRecipe grounds minY===0, centers XZ & works in compileRoom', () => {
  const recipe = {
    name: 'crystal_lamp',
    parts: [
      { shape: 'cylinder', size: [0.18, 0.04, 0.18], taper: 0.2, pos: [1.0, 2.0, -0.5], color: '#334155' },
      { shape: 'capsule', size: [0.08, 0.22, 0.08], pos: [1.0, 2.13, -0.5], color: '#38bdf8', emissive: '#0284c7' },
      { shape: 'extrude', points: [[-0.04, 0], [0.04, 0], [0, 0.07]], depth: 0.02, pos: [1.0, 2.27, -0.5], color: '#fde047' },
    ],
  };

  const grp = createPropFromRecipe(recipe);
  grp.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(grp);
  assert.ok(Math.abs(box.min.y) < 1e-4, `Expected grounded minY===0, got ${box.min.y}`);
  const cx = (box.min.x + box.max.x) * 0.5;
  const cz = (box.min.z + box.max.z) * 0.5;
  assert.ok(Math.abs(cx) < 1e-4 && Math.abs(cz) < 1e-4, `Expected centered XZ, got (${cx}, ${cz})`);

  // Works inside layout-solver.js compileRoom with onSurfaceOf + graspables
  const deskFactory = () => {
    const g = new THREE.Group();
    const m = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.75, 0.9), new THREE.MeshStandardMaterial());
    m.position.y = 0.375;
    g.add(m);
    return g;
  };
  const compiled = compileRoom(
    {
      name: 'prop_room',
      size: [5, 4],
      interactions: {
        graspables: [{ id: 'grab_lamp', propId: 'lamp1', surfaceId: 'desk1', maxEdgeDist: 0.30 }],
      },
      items: [
        { id: 'desk1', asset: 'desk', role: 'surface', x: 0, z: 0, rotY: 0 },
        { id: 'lamp1', asset: 'prop_recipe', params: recipe, onSurfaceOf: 'desk1', dx: 0, dz: 0 },
      ],
    },
    { desk: { mass_kg: 25 } },
    { desk: deskFactory, prop_recipe: createPropFromRecipe }
  );
  assert.equal(compiled.collisions.length, 0);
  assert.equal(compiled.audit.ok, true);
  assert.equal(compiled.interactions.ok, true);
  assert.ok(compiled.actionAnchors.graspables.grab_lamp.edgeDist <= 0.30);
});

test('Set pieces: createSetPiece supports kind="recipe"', () => {
  const piece = createSetPiece({
    kind: 'recipe',
    pos: [1, 0.75, -0.5],
    yaw: 0.5,
    recipe: {
      name: 'gold_key',
      parts: [
        { shape: 'ring', size: [0.06, 0.01, 0.06], pos: [0, 0.01, 0], color: '#facc15' },
        { shape: 'box', size: [0.015, 0.01, 0.08], pos: [0, 0.01, 0.06], color: '#facc15' },
      ],
    },
  });
  assert.ok(piece instanceof THREE.Group);
  assert.equal(piece.position.x, 1);
  assert.equal(piece.position.y, 0.75);
  assert.equal(piece.rotation.y, 0.5);
});
