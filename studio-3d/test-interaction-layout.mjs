import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { compileRoom } from './src/layout-solver.js';

function boxFactory(w, h, d) {
  return () => {
    const g = new THREE.Group();
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial()
    );
    mesh.position.y = h * 0.5;
    g.add(mesh);
    return g;
  };
}

const FACTORIES = {
  wide_table: boxFactory(1.4, 0.75, 1.2),
  narrow_table: boxFactory(1.2, 0.75, 0.55),
  chair: boxFactory(0.5, 0.85, 0.5),
  mug: boxFactory(0.09, 0.11, 0.09),
  plant_decor: boxFactory(0.45, 1.2, 0.45),
  tall_shelf: boxFactory(0.8, 1.9, 0.4),
  footstool: boxFactory(0.45, 0.35, 0.45),
};

const CATALOG = {
  wide_table: { mass_kg: 30 },
  narrow_table: { mass_kg: 18 },
  chair: { mass_kg: 6 },
  mug: { mass_kg: 0.4 },
  plant_decor: { mass_kg: 5 },
  tall_shelf: { mass_kg: 40 },
  footstool: { mass_kg: 3 },
};

test('Interaction-First: walkCorridor relocates blocking decorative plant and clears NavMesh', () => {
  const recipe = {
    name: 'corridor_room',
    size: [6, 5],
    interactions: {
      walkCorridors: [{ id: 'main_walk', from: [-2.0, 0], to: [2.0, 0], width: 0.9 }],
    },
    items: [
      { id: 'plant1', asset: 'plant_decor', x: 0.0, z: 0.0, rotY: 0 },
    ],
  };

  const compiled = compileRoom(recipe, CATALOG, FACTORIES);
  assert.equal(compiled.collisions.length, 0);
  assert.equal(compiled.audit.ok, true);
  assert.equal(compiled.interactions.ok, true);
  assert.equal(compiled.interactions.relocated.length, 1);
  assert.equal(compiled.interactions.relocated[0].propId, 'plant1');
  assert.equal(compiled.actionAnchors.corridors.main_walk.clear, true);
  assert.ok(compiled.actionAnchors.corridors.main_walk.path.length > 0);
  assert.ok(Math.abs(compiled.byId.plant1.centerZ) >= 0.45);
});

test('Interaction-First: graspable prop on deep table is clamped within 0.30m of edge', () => {
  const recipe = {
    name: 'grasp_room',
    size: [6, 5],
    interactions: {
      graspables: [{ id: 'grab_mug', propId: 'mug1', surfaceId: 'table1', edge: 'front', maxEdgeDist: 0.30 }],
    },
    items: [
      { id: 'table1', asset: 'wide_table', role: 'surface', x: 0, z: 0, rotY: 0 },
      { id: 'mug1', asset: 'mug', onSurfaceOf: 'table1', dx: 0, dz: 0 },
    ],
  };

  const compiled = compileRoom(recipe, CATALOG, FACTORIES);
  assert.equal(compiled.interactions.ok, true);
  assert.equal(compiled.interactions.issues.length, 0);
  const anchor = compiled.actionAnchors.graspables.grab_mug;
  assert.ok(anchor.edgeDist <= 0.30, `Expected edgeDist <= 0.30, got ${anchor.edgeDist}`);
  assert.equal(anchor.standPos.length, 2);
  assert.ok(Number.isFinite(anchor.standYaw));
});

test('Interaction-First: handover checks table depth (narrow passes, wide warns)', () => {
  const narrowRecipe = {
    name: 'narrow_handover',
    size: [6, 5],
    interactions: {
      handovers: [{ id: 'pass_note', tableId: 'table1', maxTableDepth: 0.65 }],
    },
    items: [
      { id: 'table1', asset: 'narrow_table', role: 'surface', x: 0, z: 0, rotY: 0 },
    ],
  };
  const narrow = compileRoom(narrowRecipe, CATALOG, FACTORIES);
  assert.equal(narrow.interactions.ok, true);
  assert.equal(narrow.interactions.issues.length, 0);
  const ho = narrow.actionAnchors.handovers.pass_note;
  assert.ok(ho.actorAPos[1] < 0 && ho.actorBPos[1] > 0);

  const wideRecipe = {
    name: 'wide_handover',
    size: [6, 5],
    interactions: {
      handovers: [{ id: 'pass_note', tableId: 'table1', maxTableDepth: 0.65 }],
    },
    items: [
      { id: 'table1', asset: 'wide_table', role: 'surface', x: 0, z: 0, rotY: 0 },
    ],
  };
  const wide = compileRoom(wideRecipe, CATALOG, FACTORIES);
  assert.equal(wide.interactions.ok, true);
  assert.ok(wide.interactions.issues.some((i) => i.code === 'HANDOVER_TABLE_TOO_DEEP' && i.severity === 'warning'));
});

test('Interaction-First: cameraZone relocates tall occluder, ignores low footstool under ray', () => {
  const recipe = {
    name: 'cam_room',
    size: [6, 6],
    interactions: {
      cameraZones: [{ id: 'hero_cam', pos: [0, 1.5, 2.2], lookAt: [0, 1.35, -1.5] }],
    },
    items: [
      { id: 'shelf_decor', asset: 'tall_shelf', x: 0, z: 0.2, rotY: 0 },
      { id: 'stool_low', asset: 'footstool', x: 0, z: 1.0, rotY: 0 },
    ],
  };

  const compiled = compileRoom(recipe, CATALOG, FACTORIES);
  assert.equal(compiled.collisions.length, 0);
  assert.equal(compiled.actionAnchors.cameraZones.hero_cam.clear, true);
  assert.ok(compiled.interactions.relocated.some((r) => r.propId === 'shelf_decor'));
  assert.ok(!compiled.interactions.relocated.some((r) => r.propId === 'stool_low'));
});

test('Interaction-First: backward compatible when interactions are omitted', () => {
  const recipe = {
    name: 'plain_room',
    size: [5, 4],
    items: [
      { id: 'chair1', asset: 'chair', role: 'seat', x: 0, z: 0, rotY: 0 },
    ],
  };
  const compiled = compileRoom(recipe, CATALOG, FACTORIES);
  assert.equal(compiled.interactions.ok, true);
  assert.equal(compiled.interactions.checkedCount, 0);
  assert.equal(compiled.interactions.issues.length, 0);
});
