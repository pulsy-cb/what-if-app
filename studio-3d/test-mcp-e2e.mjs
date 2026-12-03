#!/usr/bin/env node
/**
 * End-to-End Smoke Test for the isolated `whatif-studio-3d` MCP stdio server + Modal T4 episode-board.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const STUDIO_DIR = path.dirname(fileURLToPath(import.meta.url));

// Manual smoke test: it needs the real 2D project "bal-promo-natalie" (narration + words.json)
// and Modal credentials. Without that fixture it skips instead of failing the suite.
const FIXTURE_WORDS = path.resolve(STUDIO_DIR, '..', 'data', 'projects', 'bal-promo-natalie', 'words.json');
if (!fs.existsSync(FIXTURE_WORDS)) {
  console.log(`SKIP test-mcp-e2e: fixture project missing (${FIXTURE_WORDS})`);
  process.exit(0);
}
const proc = spawn('node', [path.join(STUDIO_DIR, 'mcp', 'server.mjs')], {
  stdio: ['pipe', 'pipe', 'inherit'],
});

let nextId = 1;
const pending = new Map();
let buf = '';

proc.stdout.on('data', (chunk) => {
  buf += chunk.toString('utf8');
  let nl;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    const p = pending.get(msg.id);
    if (p) {
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
      else p.resolve(msg.result);
    }
  }
});

function rpc(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}

async function callTool(name, args = {}) {
  const res = await rpc('tools/call', { name, arguments: args });
  const parsed = JSON.parse(res.content[0].text);
  if (res.isError || !parsed.ok) {
    throw new Error(`Tool ${name} failed: ${JSON.stringify(parsed)}`);
  }
  return parsed;
}

try {
  const init = await rpc('initialize', { protocolVersion: '2024-11-05', clientInfo: { name: 'e2e-test', version: '1.0' } });
  console.log('1. initialize:', init.serverInfo);

  const list = await rpc('tools/list');
  console.log('2. tools/list count:', list.tools.length, list.tools.map((t) => t.name));
  // The tool catalog grows over time: assert the core tools exist instead of an exact count.
  const names = new Set(list.tools.map((t) => t.name));
  for (const required of ['studio3d_list_sfx', 'studio3d_save_room', 'studio3d_request_review', 'studio3d_stage_shots']) {
    if (!names.has(required)) throw new Error(`Missing tool ${required}`);
  }
  if (list.tools.length < 17) throw new Error(`Expected at least 17 tools, got ${list.tools.length}`);

  const sfx = await callTool('studio3d_list_sfx');
  console.log('2b. list_sfx count:', sfx.count);

  const cg = await callTool('studio3d_create_gesture', {
    spec: {
      name: 'test_hand_raise',
      duration: 1.5,
      loop: true,
      tracks: {
        rightUpperArm: [{ t: 0, eulerDeg: [-25, -15, 45] }, { t: 0.75, eulerDeg: [-45, -20, 65] }],
        rightLowerArm: [{ t: 0, eulerDeg: [0, 45, 0] }, { t: 0.75, eulerDeg: [0, 55, 0] }],
      },
    },
  });
  console.log('2c. create_gesture:', cg.id, cg.bytes, 'bytes');

  const st = await callTool('studio3d_status');
  console.log('3. status:', JSON.stringify(st.services), st.counts);

  const pf = await callTool('studio3d_search_polyfork', { query: 'hospital', limit: 5 });
  console.log('4. live search_polyfork("hospital"):', pf.source, 'total:', pf.totalAvailable, 'shown:', pf.shown);
  if (pf.shown < 1) throw new Error('Expected live polyfork search results for hospital');

  const lr = await callTool('studio3d_list_rooms');
  console.log('4b. list_rooms:', lr.count, lr.rooms.map((r) => `${r.name}(${r.type})`));
  if (lr.count < 7) throw new Error(`Expected at least 7 reusable rooms, got ${lr.count}`);

  const ir = await callTool('studio3d_inspect_room', { room: 'cafe' });
  console.log('4c. inspect_room("cafe"):', ir.inspectImagePath, 'elapsed:', ir.t4?.elapsed_s, 's');

  const ch = await callTool('studio3d_list_characters');
  console.log('5. list_characters:', ch.characters.map((c) => c.id));

  const gs = await callTool('studio3d_list_gestures');
  console.log('6. list_gestures:', gs.gestures.map((g) => g.id));

  const ep = await callTool('studio3d_create_episode', {
    slug: 'test-mcp-bal-promo',
    title: 'Bal de Promo (Test MCP 3D)',
    lang: 'fr',
    aspect: '9:16',
    fromProject: 'bal-promo-natalie',
    maxSec: 18.0,
  });
  console.log('7. create_episode:', ep.meta);

  const rm = await callTool('studio3d_compile_rooms', {
    slug: 'test-mcp-bal-promo',
    rooms: ['classroom', 'bedroom'],
  });
  console.log('8. compile_rooms:', Object.keys(rm.rooms), {
    classroomAudit: rm.rooms.classroom.auditOk,
    bedroomAudit: rm.rooms.bedroom.auditOk,
  });

  const bedChair = rm.rooms.bedroom.items.find((i) => i.id === 'office_chair');
  const bedItem = rm.rooms.bedroom.items.find((i) => i.id === 'bed');
  const chairYaw = Math.PI / 2 + 0.30;

  const episodeSpec = {
    slug: 'test-mcp-bal-promo',
    title: 'Bal de Promo · MCP 3D',
    lang: 'fr',
    aspect: '9:16',
    fps: 30,
    durationSec: 18.0,
    outlineMode: 'native',
    cast: [
      {
        id: 'lina',
        label: 'Lina',
        vrmFile: 'lyceenne_uniforme.vrm',
        emotionBeats: [
          { start: 0.0, end: 2.5, emotion: 'worried', intensity: 0.75 },
          { start: 5.5, end: 10.4, emotion: 'happy_star', intensity: 0.95 },
        ],
      },
      {
        id: 'harceleur',
        label: 'Harceleur',
        vrmFile: 'garcon_tshirt_blanc.vrm',
        emotionBeats: [{ start: 0.0, end: 5.0, emotion: 'angry', intensity: 0.92 }],
      },
      {
        id: 'maman',
        label: 'Maman',
        vrmFile: 'maman_natalie.vrm',
        emotionBeats: [
          { start: 3.8, end: 11.8, emotion: 'worried', intensity: 0.85 },
          { start: 11.8, end: 13.6, emotion: 'shock', intensity: 0.92 },
          { start: 13.6, end: 18.0, emotion: 'determined', intensity: 0.90 },
        ],
      },
    ],
    dialogueSpans: [
      { speaker: 'lina', start: 8.55, end: 10.18, loudness: 0.90 },
    ],
    cuts: [
      {
        id: 'C01',
        room: 'classroom',
        startSec: 0.0,
        endSec: 2.5,
        lighting: 'day',
        label: '1. Marche A* NavMesh (Narrateur)',
        subject: 'lina',
        camera: {
          from: { pos: [1.55, 1.85, 1.45], target: [-0.35, 1.05, -0.55], fov: 44 },
          to:   { pos: [1.35, 1.68, 1.35], target: [-0.10, 1.02, -0.15], fov: 42 },
        },
        props: [{ id: 'door', part: 'door-leaf', axis: 'y', fromDeg: 0, toDeg: 82 }],
        actors: [
          { id: 'lina', action: 'walk_navmesh', fromU: 0.0, toU: 0.85, lookAt: 'harceleur' },
          { id: 'harceleur', action: 'seat', seatItem: 'chair_fr', yaw: Math.PI, seatHeight: 0.42, lookAt: 'lina' },
        ],
      },
      {
        id: 'C02',
        room: 'classroom',
        startSec: 2.5,
        endSec: 5.5,
        lighting: 'day',
        label: '2. Harceleur · VRMA bras croisés',
        subject: 'harceleur',
        camera: {
          from: { pos: [0.25, 1.34, -0.95], target: [0.95, 1.08, 0.35], fov: 36 },
          to:   { pos: [0.38, 1.28, -0.78], target: [0.95, 1.12, 0.35], fov: 33 },
        },
        actors: [
          { id: 'lina', action: 'seat', seatItem: 'chair_fl', yaw: Math.PI, seatHeight: 0.42, lookAt: 'harceleur' },
          { id: 'harceleur', action: 'seat', seatItem: 'chair_fr', yaw: Math.PI, seatHeight: 0.42, gesture: 'crossed_arms_annoyed', lookAt: 'lina' },
        ],
      },
      {
        id: 'C03',
        room: 'bedroom',
        startSec: 5.5,
        endSec: 10.2,
        lighting: 'afternoon',
        label: '3. DIALOGUE LINA · Lip-Sync ACTIF',
        subject: 'lina',
        camera: {
          from: { pos: [-0.58, 1.38, 0.98], target: [0.18, 1.38, 0.25], fov: 28 },
          to:   { pos: [-0.46, 1.38, 0.86], target: [0.18, 1.39, 0.25], fov: 26 },
        },
        props: [{ id: 'laptop', part: 'lid', axis: 'x', rad: -1.8675, absoluteRot: true }],
        actors: [
          { id: 'maman', action: 'seat', seatItem: 'office_chair', yaw: chairYaw, chairYaw, seatHeight: 0.45, lookAt: 'lina' },
          { id: 'lina', action: 'stand', pos: [0.18, 0, 0.25], faceActor: 'maman', lookAt: 'maman' },
        ],
      },
      {
        id: 'C04',
        room: 'bedroom',
        startSec: 10.2,
        endSec: 13.4,
        lighting: 'afternoon',
        label: '4. Maman (:8787) · Smartphone call_ear',
        subject: 'maman',
        camera: {
          from: { pos: [0.68, 1.38, 0.32], target: [bedChair.center[0], 1.18, bedChair.center[2]], fov: 34 },
          to:   { pos: [0.54, 1.32, 0.44], target: [bedChair.center[0], 1.18, bedChair.center[2]], fov: 31 },
        },
        props: [{ id: 'laptop', part: 'lid', axis: 'x', rad: -1.8675, absoluteRot: true }],
        actors: [
          { id: 'maman', action: 'phone', seatItem: 'office_chair', yaw: chairYaw, chairYaw, seatHeight: 0.45, phoneAction: 'call_ear', switchAtFrac: 0.65, secondPhoneAction: 'text_view', lookAt: 'camera' },
        ],
      },
      {
        id: 'C05',
        room: 'bedroom',
        startSec: 13.4,
        endSec: 16.5,
        lighting: 'afternoon',
        label: '5. Insert 2D FR · Chat Slime',
        subject: 'insert2d',
        camera: {
          from: { pos: [0.35, 1.32, 0.56], target: [bedChair.center[0], 1.20, bedChair.center[2]], fov: 28 },
          to:   { pos: [0.35, 1.32, 0.56], target: [bedChair.center[0], 1.20, bedChair.center[2]], fov: 28 },
        },
        overlay: {
          type: 'chat',
          groupTitle: 'Groupe Bal de Promo',
          members: 'Chloé, Lucas, Enzo et 15 autres',
          messages: [
            { at: 13.45, sender: 'Lucas', text: "Vous êtes sûrs qu'elle va venir ?", tone: 'normal' },
            { at: 14.18, sender: 'Chloé', text: 'On prépare la « blague au slime » !', tone: 'alert' },
            { at: 15.20, sender: 'Enzo', text: "« Elle va pas s'y attendre » mdrr", tone: 'alert' },
          ],
        },
        actors: [
          { id: 'maman', action: 'seat', seatItem: 'office_chair', yaw: chairYaw, chairYaw, seatHeight: 0.45, gesture: 'shock_recoil', gestureLoop: false },
        ],
      },
      {
        id: 'C06',
        room: 'bedroom',
        startSec: 16.5,
        endSec: 18.0,
        lighting: 'night',
        nightMix: 1.0,
        physicsFrame: 200,
        label: '6. Nuit Douce · Maman déterminée',
        subject: 'maman',
        camera: {
          from: { pos: [-0.95, 1.50, 1.25], target: [0.55, 1.00, -0.22], fov: 38 },
          to:   { pos: [-0.80, 1.44, 1.05], target: [0.55, 1.02, -0.22], fov: 36 },
        },
        actors: [
          { id: 'maman', action: 'seat', pos: [bedItem.center[0] - 0.74, 0, bedItem.center[2] + 0.55], yaw: -Math.PI / 2 - 0.25, seatHeight: 0.50, lookAt: 'camera' },
        ],
      },
    ],
  };

  const wr = await callTool('studio3d_write_episode', { slug: 'test-mcp-bal-promo', episode: episodeSpec });
  console.log('9. write_episode:', wr);

  const bd = await callTool('studio3d_render_board', { slug: 'test-mcp-bal-promo' });
  console.log('10. render_board QA:', JSON.stringify(bd.qaSummary, null, 2));

  if (bd.qaSummary.passCount !== bd.qaSummary.total || bd.qaSummary.unauthorizedMouthFrames !== 0) {
    throw new Error(`Board QA failed: ${JSON.stringify(bd.qaSummary)}`);
  }

  const rv = await callTool('studio3d_request_review', { slug: 'test-mcp-bal-promo' });
  console.log('11. request_review HMAC:', { pass: rv.pass, blocking: rv.blocking, signature: rv.signature.slice(0, 16) + '...' });
  if (!rv.pass) throw new Error(`Reviewer failed: ${JSON.stringify(rv)}`);
  console.log('ALL E2E MCP + T4 TESTS PASSED!');
} finally {
  proc.kill();
}
