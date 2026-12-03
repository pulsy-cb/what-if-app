import test from 'node:test';
import assert from 'node:assert/strict';
import * as mjs from '../studio-3d/src/recipe-schemas.mjs';
import * as ts from '../dist/tools/studio3d-schemas.js';
import { validateSchema } from '../dist/tools/types.js';
import { studio3dTools } from '../dist/tools/studio3d.js';
import { ROOM_PRESETS } from '../studio-3d/src/rooms-presets.mjs';
import { PROP_PRESETS } from '../studio-3d/src/prop-presets.js';

const toolSchema = (name) => {
  const tool = studio3dTools.find((t) => t.name === name);
  assert.ok(tool, `${name} is registered`);
  return tool.schema;
};

test('recipe schemas: TS mirror is identical to studio-3d source (run scripts/sync-recipe-schemas.mjs)', () => {
  for (const name of ['ROOM_ITEM_SCHEMA', 'ROOM_RECIPE_SCHEMA', 'PROP_PART_SCHEMA', 'PROP_RECIPE_SCHEMA']) {
    assert.deepEqual(ts[name], mjs[name], `${name} drifted`);
  }
});

test('recipe schemas: save_room / save_prop / preview_prop expose typed recipes, not a bare object', () => {
  assert.deepEqual(toolSchema('studio3d_save_room').properties.recipe, mjs.ROOM_RECIPE_SCHEMA);
  assert.deepEqual(toolSchema('studio3d_save_prop').properties.recipe, mjs.PROP_RECIPE_SCHEMA);
  assert.deepEqual(toolSchema('studio3d_preview_prop').properties.recipe, mjs.PROP_RECIPE_SCHEMA);
});

test('recipe schemas: every built-in room preset is valid (no regression)', () => {
  for (const [name, recipe] of Object.entries(ROOM_PRESETS)) {
    assert.deepEqual(validateSchema(mjs.ROOM_RECIPE_SCHEMA, recipe), [], `preset ${name}`);
  }
});

test('recipe schemas: every built-in prop preset is valid (no regression)', () => {
  for (const [name, recipe] of Object.entries(PROP_PRESETS)) {
    assert.deepEqual(validateSchema(mjs.PROP_RECIPE_SCHEMA, recipe), [], `prop preset ${name}`);
  }
});

// Recipes copied from failed studio3d_save_room calls in data/app.db (DeepSeek, subq-savant, gpt-6.1).
test('recipe schemas: guessed placement keys from real failed runs are rejected by name', () => {
  const save = toolSchema('studio3d_save_room');
  const failed = {
    recipe: {
      name: 'salon',
      description: 'Salon modeste',
      shell: { type: 'interior' },
      size: [5.4, 4.6],
      items: [
        { asset: 'sofa-9c0e7e', center: [-1.6, 0, -1.75], rotY: 0 },
        { id: 'lamp', asset: 'arc-floor-lamp-fa0b5f', pos: [1.9, 0, 1.4] },
        { id: 'table', asset: 'side-table-2ea5c0', position: [0, 0, 0] },
      ],
    },
  };
  const errors = validateSchema(save, failed);
  assert.ok(errors.includes('$.recipe.items[0].id: required'), errors.join('\n'));
  assert.ok(errors.includes('$.recipe.items[0].center: unexpected property'), errors.join('\n'));
  assert.ok(errors.includes('$.recipe.items[1].pos: unexpected property'), errors.join('\n'));
  assert.ok(errors.includes('$.recipe.items[2].position: unexpected property'), errors.join('\n'));
});

test('recipe schemas: a correctly typed room recipe passes', () => {
  const ok = {
    recipe: {
      name: 'salon_ok',
      size: [5.4, 4.6],
      shell: { type: 'interior' },
      items: [
        { id: 'sofa', asset: 'sofa-9c0e7e', role: 'seat', againstWall: 'north', align: 'center' },
        { id: 'lamp', asset: 'arc-floor-lamp-fa0b5f', x: 1.9, z: 1.4, rotY: Math.PI / 2 },
      ],
    },
  };
  assert.deepEqual(validateSchema(toolSchema('studio3d_save_room'), ok), []);
});

test('recipe schemas: Three.js-style prop parts (radius/height/scale) are rejected', () => {
  const failed = {
    slug: 'zanwntpolke3d',
    name: 'watermelon_slice',
    recipe: {
      name: 'watermelon_slice',
      parts: [{ color: '#22c55e', height: 0.05, position: [0, 0.025, 0], radius: 0.07, shape: 'cylinder', scale: [1, 1, 0.62] }],
    },
  };
  const errors = validateSchema(toolSchema('studio3d_preview_prop'), failed);
  for (const key of ['height', 'radius', 'scale']) {
    assert.ok(errors.includes(`$.recipe.parts[0].${key}: unexpected property`), errors.join('\n'));
  }
  const badShape = validateSchema(toolSchema('studio3d_preview_prop'), {
    slug: 's',
    name: 'n',
    recipe: { parts: [{ shape: 'cube', size: [0.1, 0.1, 0.1] }] },
  });
  assert.ok(badShape.some((e) => e.startsWith('$.recipe.parts[0].shape: must be one of')), badShape.join('\n'));
});
