import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { withCleanExecErrors } from '../studio-3d/src/exec-errors.mjs';
import { checkRoomRecipe } from '../studio-3d/src/room-recipe-check.mjs';
import { ROOM_PRESETS } from '../studio-3d/src/rooms-presets.mjs';
import { closeStudio3DMcpClient, studio3dTools } from '../dist/tools/studio3d.js';

const exec = withCleanExecErrors(promisify(execFile));
const STUDIO = path.resolve('studio-3d');

function tmp(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('exec errors: layout collisions name both items and drop the Node stack trace', async (t) => {
  const dir = tmp(t, 'collide-');
  fs.writeFileSync(path.join(dir, 'rooms.json'), JSON.stringify([{
    name: 'probe', size: [5.4, 4.6], shell: { type: 'interior' },
    items: [{ id: 'sofa', asset: 'sofa-9c0e7e', x: 0, z: 0 }, { id: 'sofa_2', asset: 'sofa-9c0e7e', x: 0.2, z: 0 }],
  }]));
  await assert.rejects(
    exec('node', [path.join(STUDIO, 'src/compile-episode-rooms.mjs'), '--episode-dir', dir, '--frames', '10'], { cwd: STUDIO }),
    (err) => {
      assert.match(err.message, /sofa \(sofa-9c0e7e\) at x=.* overlaps sofa_2 \(sofa-9c0e7e\)/);
      assert.match(err.message, /Fix: /);
      assert.doesNotMatch(err.message, /^\s+at /m);
      assert.doesNotMatch(err.message, /file:\/\/|\n\n\n/);
      assert.ok(err.stderr, 'raw stderr is still attached for callers that need it');
      return true;
    },
  );
});

test('exec errors: a Python RESULT_JSON failure on stdout is surfaced (source_import.py pattern)', async (t) => {
  const dir = tmp(t, 'pyfail-');
  const script = path.join(dir, 'source_import.py');
  fs.writeFileSync(script, [
    'import json, sys',
    'print("[source] asking nouveau", flush=True)',
    'print("RESULT_JSON:" + json.dumps({"ok": False, "error": "no French proposal for video zeqhrkq02lg on :8005"}))',
    'sys.exit(7)',
  ].join('\n'));
  await assert.rejects(exec('python3', [script]), (err) => {
    assert.match(err.message, /source_import\.py failed \(exit 7\): no French proposal for video zeqhrkq02lg on :8005/);
    return true;
  });
});

test('exec errors: a timeout says so instead of an empty "Command failed"', async () => {
  await assert.rejects(exec('node', ['-e', 'setTimeout(() => {}, 10000)'], { timeout: 200 }), /timed out/);
});

test('room pre-check: the real failed recipe gets one named, actionable issue per mistake', () => {
  const issues = checkRoomRecipe({
    name: 'salon', size: [5.4, 4.6], shell: { type: 'interior' },
    items: [
      { asset: 'sofa-9c0e7e', center: [-1.6, 0, -1.75], rotY: 0 },
      { id: 'radiator', asset: 'column-radiator-18af7e', x: -2.4, z: 0.8, rotY: 90 },
      { id: 'mug', asset: 'prop_recipe', params: { preset: 'coffee_cup' }, onSurfaceOf: 'table' },
      { id: 'table', asset: 'side-table-2ea5c0', x: 9, z: 0 },
      { id: 'table', asset: 'side-table-2ea5c0', againstWall: 'north', nextTo: 'radiator' },
    ],
  });
  const text = issues.join('\n');
  assert.match(text, /items\[0\]: missing id/);
  assert.match(text, /"center" is ignored by the solver/);
  assert.match(text, /rotY 90 looks like degrees .*\(use 1\.5708\)/);
  assert.match(text, /onSurfaceOf "table" is placed later/);
  assert.match(text, /x=9 is outside the room/);
  assert.match(text, /duplicate id "table"/);
  assert.match(text, /againstWall \+ nextTo — pick exactly one placement mode/);
});

test('room pre-check: every built-in preset passes (no regression)', () => {
  for (const [name, recipe] of Object.entries(ROOM_PRESETS)) {
    assert.deepEqual(checkRoomRecipe(recipe), [], name);
  }
});

test('save_room (MCP): a malformed recipe is rejected before compiling and nothing is written', async (t) => {
  const root = tmp(t, 'saveroom-');
  const env = {
    STUDIO3D_MCP_SERVER: path.resolve('studio-3d/mcp/server.mjs'),
    STUDIO3D_EPISODES_DIR: path.join(root, 'episodes'),
    STUDIO3D_ROOMS_DIR: path.join(root, 'rooms'),
    STUDIO3D_CHARS_DIR: path.join(root, 'chars'),
    STUDIO3D_PROPS_DIR: path.join(root, 'props'),
  };
  const old = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => {
    closeStudio3DMcpClient();
    for (const [k, v] of Object.entries(old)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  });
  const tool = studio3dTools.find((x) => x.name === 'studio3d_save_room');
  const res = await tool.run({
    recipe: { name: 'salon_probe', size: [5.4, 4.6], shell: { type: 'interior' }, items: [{ asset: 'sofa-9c0e7e', pos: [0, 0, 0] }] },
  }, { projectRoot: root, dataRoot: root });
  assert.equal(res.ok, false);
  assert.match(res.summary, /rejected before compiling/);
  assert.match(res.summary, /missing id/);
  assert.equal(fs.existsSync(path.join(root, 'rooms', 'salon_probe.json')), false);
});
