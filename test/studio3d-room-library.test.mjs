import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOM_PRESETS, seedRoomsLibrary, loadRoomRecipe } from '../studio-3d/src/rooms-presets.mjs';
import { closeStudio3DMcpClient, studio3dTools } from '../dist/tools/studio3d.js';

const goodRoom = (name, extra = {}) => ({
  name,
  description: 'Salon de test réaliste',
  size: [5.4, 4.6],
  shell: { type: 'interior' },
  items: [
    { id: 'sofa', asset: 'sofa-9c0e7e', role: 'seat', againstWall: 'north', align: 'center' },
    { id: 'lamp', asset: 'arc-floor-lamp-fa0b5f', x: 2.0, z: 1.5 },
    { id: 'side_table', asset: 'side-table-2ea5c0', x: -2.0, z: 1.2 },
  ],
  ...extra,
});

test('seedRoomsLibrary repairs corrupted built-in presets and backs up the damaged file', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rooms-lib-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(seedRoomsLibrary(dir), [], 'fresh seed repairs nothing');
  // Reproduce data/rooms-3d/corridor.json after an agent overwrote it (0 items).
  fs.writeFileSync(path.join(dir, 'corridor.json'), JSON.stringify({ name: 'corridor', size: [5.4, 4.6], shell: { type: 'interior' }, items: [] }));
  fs.writeFileSync(path.join(dir, 'my_room.json'), JSON.stringify(goodRoom('my_room')));
  assert.deepEqual(seedRoomsLibrary(dir), ['corridor']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'corridor.json'), 'utf8')), ROOM_PRESETS.corridor);
  const backups = fs.readdirSync(path.join(dir, '.backup'));
  assert.equal(backups.length, 1);
  assert.match(backups[0], /^corridor\..*\.json$/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'my_room.json'), 'utf8')), goodRoom('my_room'), 'custom rooms untouched');
  assert.deepEqual(seedRoomsLibrary(dir), [], 'idempotent');
});

test('loadRoomRecipe always serves built-in presets from code', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rooms-lib-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'bedroom.json'), JSON.stringify({ name: 'bedroom', items: [{ id: 'x', asset: 'bed-6e10e8' }] }));
  assert.equal(loadRoomRecipe('bedroom', dir).items.length, ROOM_PRESETS.bedroom.items.length);
});

test('save_room / list_rooms protect the shared library (MCP)', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rooms-mcp-'));
  const rooms = path.join(root, 'rooms');
  const env = {
    STUDIO3D_MCP_SERVER: path.resolve('studio-3d/mcp/server.mjs'),
    STUDIO3D_EPISODES_DIR: path.join(root, 'episodes'),
    STUDIO3D_ROOMS_DIR: rooms,
    STUDIO3D_CHARS_DIR: path.join(root, 'chars'),
    STUDIO3D_PROPS_DIR: path.join(root, 'props'),
  };
  const old = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => {
    closeStudio3DMcpClient();
    for (const [k, v] of Object.entries(old)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const call = (name, args) => studio3dTools.find((x) => x.name === name).run(args, { projectRoot: root, dataRoot: root });

  await t.test('a built-in preset cannot be overwritten', async () => {
    const res = await call('studio3d_save_room', { recipe: goodRoom('bedroom'), overwrite: true });
    assert.equal(res.ok, false);
    assert.match(res.summary, /read-only built-in preset/);
  });

  await t.test('a near-empty probe room is refused', async () => {
    const res = await call('studio3d_save_room', { recipe: { ...goodRoom('probe'), items: goodRoom('probe').items.slice(0, 1) } });
    assert.equal(res.ok, false);
    assert.match(res.summary, /only 1 item\(s\)/);
    assert.equal(fs.existsSync(path.join(rooms, 'probe.json')), false);
  });

  await t.test('a valid room is compiled, saved, and leaves no _validate_ dir behind', async () => {
    const res = await call('studio3d_save_room', { recipe: goodRoom('salon_famille') });
    assert.equal(res.ok, true, res.summary);
    assert.ok(fs.existsSync(path.join(rooms, 'salon_famille.json')));
    const episodes = fs.existsSync(env.STUDIO3D_EPISODES_DIR) ? fs.readdirSync(env.STUDIO3D_EPISODES_DIR) : [];
    assert.deepEqual(episodes.filter((d) => d.startsWith('_validate_')), []);
  });

  await t.test('another episode cannot silently overwrite a usable room', async () => {
    const res = await call('studio3d_save_room', { recipe: goodRoom('salon_famille', { description: 'autre épisode' }) });
    assert.equal(res.ok, false);
    assert.match(res.summary, /already exists/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(rooms, 'salon_famille.json'), 'utf8')).description, 'Salon de test réaliste');
  });

  await t.test('overwrite: true replaces it and keeps a backup', async () => {
    const res = await call('studio3d_save_room', { recipe: goodRoom('salon_famille', { description: 'v2' }), overwrite: true });
    assert.equal(res.ok, true, res.summary);
    assert.equal(JSON.parse(fs.readFileSync(path.join(rooms, 'salon_famille.json'), 'utf8')).description, 'v2');
    assert.ok(fs.readdirSync(path.join(rooms, '.backup')).some((f) => f.startsWith('salon_famille.')));
  });

  await t.test('a broken existing room may be replaced without the flag', async () => {
    fs.writeFileSync(path.join(rooms, 'salon.json'), JSON.stringify({ name: 'salon', description: 'Test minimal : un canapé au centre.', size: [5.4, 4.6], shell: { type: 'interior' }, items: [{ asset: 'sofa-9c0e7e', center: [0, 0, 0] }] }));
    const res = await call('studio3d_save_room', { recipe: goodRoom('salon') });
    assert.equal(res.ok, true, res.summary);
  });

  await t.test('list_rooms flags unusable rooms and repairs presets', async () => {
    fs.writeFileSync(path.join(rooms, 'magasin.json'), JSON.stringify({ name: 'magasin', size: [6, 5], shell: { type: 'interior' }, items: [{ id: 'caisse', asset: 'x', pos: [0, 0, 0] }] }));
    fs.writeFileSync(path.join(rooms, 'corridor.json'), JSON.stringify({ name: 'corridor', size: [5.4, 4.6], shell: { type: 'interior' }, items: [] }));
    const res = await call('studio3d_list_rooms', {});
    assert.equal(res.ok, true, res.summary);
    const data = JSON.parse(res.summary.slice(res.summary.indexOf('{')));
    assert.deepEqual(data.repairedPresets, ['corridor']);
    const byName = Object.fromEntries(data.rooms.map((r) => [r.name, r]));
    assert.equal(byName.magasin.usable, false);
    assert.ok(byName.magasin.issues.some((i) => /"pos" is ignored/.test(i)));
    assert.equal(byName.corridor.usable, true);
    assert.equal(byName.corridor.builtin, true);
    assert.equal(byName.salon_famille.usable, true);
    const firstUnusable = data.rooms.findIndex((r) => !r.usable);
    assert.ok(data.rooms.slice(firstUnusable).every((r) => !r.usable), 'usable rooms are listed first');
  });
});
