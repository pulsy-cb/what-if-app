#!/usr/bin/env node
/**
 * Standalone Isolated MCP Stdio Server for What If 3D Studio (`whatif-studio-3d`).
 *
 * Strictly isolated from the 2D `whatif-studio` container (port 3000):
 *   - Uses local VRoid Character Studio API (http://127.0.0.1:8787)
 *   - Uses local Nouveau :8005 API (http://127.0.0.1:8005) via existing pipeline/nouveau_client.py
 *   - Compiles Polyfork .mjs sets + Rapier3D physics + A* NavMesh + Smart Sockets
 *   - Renders QA boards & -14 LUFS mastered videos on Modal GPU T4 (modal_t4_render.py)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { searchPolyforkLive } from '../src/polyfork-registry.mjs';
import { seedRoomsLibrary, loadRoomRecipe } from '../src/rooms-presets.mjs';

const execFileAsync = promisify(execFile);

const MCP_DIR = path.dirname(fileURLToPath(import.meta.url));
const STUDIO_DIR = path.resolve(MCP_DIR, '..');
const WORKTREE_ROOT = path.resolve(STUDIO_DIR, '..');
const REPO_ROOT = path.resolve(WORKTREE_ROOT, '..', '..'); // /home/azy/Musique/2d/what-if-app
const CHARS_DIR = path.join(REPO_ROOT, 'data', 'characters');
const EPISODES_DIR = path.join(REPO_ROOT, 'data', 'episodes-3d');
const ROOMS_LIB_DIR = path.join(REPO_ROOT, 'data', 'rooms-3d');
const REVIEWS_3D_DIR = path.join(REPO_ROOT, 'data', '.reviews-3d');
const PROJECTS_2D_DIR = path.join(REPO_ROOT, 'data', 'projects');
const GESTURES_DIR = path.join(STUDIO_DIR, 'gestures');
const POLYFORK_CATALOG_PATH = path.join(STUDIO_DIR, 'polyfork', 'catalog.json');
const REVIEW_HMAC_SECRET = process.env.WHATIF_3D_REVIEW_SECRET || 'whatif-studio-3d-hmac-key-v1';

const VROID_API = (process.env.VROID_STUDIO_URL || 'http://127.0.0.1:8787').replace(/\/$/, '');
const NOUVEAU_API = (process.env.WHATIF_NOUVEAU_URL || 'http://127.0.0.1:8005').replace(/\/$/, '');

const SERVER_NAME = 'whatif-studio-3d';
const SERVER_VERSION = '1.0.0';
const CLEAN_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

let responseFraming = 'newline';

function sendJsonRpc(msg) {
  const json = JSON.stringify(msg);
  if (responseFraming === 'content-length') {
    const byteLen = Buffer.byteLength(json, 'utf8');
    process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
  } else {
    process.stdout.write(`${json}\n`);
  }
}

function readJsonSafe(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

async function fetchJson(url, opts = {}, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { ...opts, signal: ctrl.signal });
    const text = await resp.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = text; }
    if (!resp.ok) throw new Error(`HTTP ${resp.status} from ${url}: ${text.slice(0, 300)}`);
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchBuffer(url, timeoutMs = 60000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { signal: ctrl.signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status} downloading ${url}`);
    return Buffer.from(await resp.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

function getLocalFactoryIds() {
  try {
    const src = fs.readFileSync(path.join(STUDIO_DIR, 'src', 'factories.js'), 'utf8');
    return [...src.matchAll(/'([a-z0-9-]+)':\s*create/g)].map((m) => m[1]);
  } catch {
    return [];
  }
}

function computeEpisodeArtifactHash(epDir) {
  const h = crypto.createHash('sha256');
  for (const rel of ['episode_3d.json', 'scenes_compiled.json', path.join('out', 'board.png')]) {
    const fp = path.join(epDir, rel);
    if (fs.existsSync(fp)) {
      h.update(rel);
      h.update(fs.readFileSync(fp));
    }
  }
  return h.digest('hex');
}

function signReviewVerdict(payload) {
  return crypto.createHmac('sha256', REVIEW_HMAC_SECRET).update(JSON.stringify(payload)).digest('hex');
}

function deepMerge(base, patch) {
  const out = { ...(base || {}) };
  for (const [k, v] of Object.entries(patch || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
      out[k] = deepMerge(out[k], v);
    } else {
      out[k] = v;
    }
  }
  return out;
}
function formatIndexedWords(words, limit = 120) {
  return words
    .slice(0, limit)
    .map((w, i) => `[${i}@${Number(w.s).toFixed(2)}s] ${w.w}${w.p || ''}`)
    .join(' ');
}

const TOOLS = [
  {
    name: 'studio3d_status',
    description:
      'Check health of the isolated 3D Studio stack: VRoid Character API (:8787), Nouveau TTS/ASR API (:8005), Modal GPU T4 CLI, cached VRM characters, .vrma gestures, and Polyfork room presets.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'studio3d_search_polyfork',
    description:
      'Search the LIVE polyfork.dev catalog (3,673+ free .mjs 3D assets, sizes, pivots, kits) with automatic local cache fallback, and list reusable rooms in data/rooms-3d/.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keyword to match title, id, class, or kit (e.g. "sofa", "hospital", "cafe").' },
        assetClass: { type: 'string', description: 'Optional class filter (e.g. prop, building, vehicle).' },
        kit: { type: 'string', description: 'Optional kit filter (e.g. open-plan-b2ebd3, modern-restaurant-cafe-01ea4c).' },
        freeOnly: { type: 'boolean', description: 'Only return free assets (default true).' },
        limit: { type: 'integer', description: 'Max results (default 25).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_list_rooms',
    description:
      'List all ready-to-use audited 3D rooms in the shared library data/rooms-3d/ (classroom, bedroom, living_room, office, corridor, cafe, street + any agent-saved custom rooms).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'studio3d_save_room',
    description:
      'Validate, auto-download any new Polyfork .mjs assets, audit (0 collisions, audit.ok=true), and save a custom room recipe into data/rooms-3d/<name>.json for reuse across future episodes.',
    inputSchema: {
      type: 'object',
      properties: {
        recipe: { type: 'object', description: 'Declarative Polyfork room recipe ({ name, description, size, shell, items }).' },
      },
      required: ['recipe'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_inspect_room',
    description:
      'Compile a room (by library/preset name or inline custom recipe, auto-fetching any new Polyfork .mjs assets) and render a 4-view visual inspection PNG (top-down + A* NavMesh + Smart Sockets, isometric, front, side) on Modal GPU T4.',
    inputSchema: {
      type: 'object',
      properties: {
        room: { description: 'Room name in data/rooms-3d/ (e.g. "cafe", "street") OR an inline custom recipe object.' },
      },
      required: ['room'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_list_characters',
    description:
      'List all available VRM 1.0 characters in data/characters/catalog.json with id, file, heightM, gender, description, and supported expressions.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'studio3d_create_character',
    description:
      'Generate a custom VRM 1.0 character via the local VRoid Character Studio API (:8787) with native MToon outline (Option 1) and no sunglasses by default, download it to data/characters/<id>.vrm, and register it in catalog.json.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Clean snake_case/kebab-case character id (e.g. "prof_maths").' },
        label: { type: 'string', description: 'Human-readable label.' },
        description: { type: 'string', description: 'Short character appearance summary.' },
        recipe: {
          type: 'object',
          description: 'JSON body forwarded to POST http://127.0.0.1:8787/api/characters (gender, hair, outfit, colors, etc.).',
        },
      },
      required: ['id', 'recipe'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_create_character_variant',
    description:
      'Create an outfit, hairstyle, makeup, or morphology/weight/height variant of the SAME existing :8787 character (preserves face/identity while changing clothes, hair, makeup, or proportions/morphs).',
    inputSchema: {
      type: 'object',
      properties: {
        baseId: { type: 'string', description: 'Existing character id in catalog.json (e.g. "maman_natalie").' },
        variantId: { type: 'string', description: 'New variant id (e.g. "maman_natalie_soiree" or "lina_pyjama").' },
        label: { type: 'string', description: 'Human-readable variant label.' },
        patch: {
          type: 'object',
          description: 'Partial recipe patch (outfit, hair, face makeup, proportions: {heightScale, bodyWidth/genderWeight}, morphs).',
        },
      },
      required: ['baseId', 'variantId', 'patch'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_list_gestures',
    description: 'List all available binary .vrma upper-body gesture clips in studio-3d/gestures/.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'studio3d_create_gesture',
    description:
      'Create a new reusable binary .vrma upper-body gesture clip with automatic anatomical joint clamping from declarative bone Euler keyframes.',
    inputSchema: {
      type: 'object',
      properties: {
        spec: {
          type: 'object',
          description: '{ name, duration, loop, tracks: { rightUpperArm: [{ t, eulerDeg: [x,y,z] }], ... } }',
        },
      },
      required: ['spec'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_list_sfx',
    description: 'List all cached Storytime SFX clips and ambience beds available for episode_3d.json `sfx` events.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'studio3d_create_episode',
    description:
      'Create or update an episode workspace in data/episodes-3d/<slug>/ from a standalone script, an existing 2D project (fromProject), or a :8005 video ID (videoId). Returns indexed spoken words [i@t] for cut and strict dialogue-span planning.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug (lowercase, e.g. "mon-episode-3d").' },
        title: { type: 'string', description: 'Episode title.' },
        lang: { type: 'string', enum: ['fr', 'en'], description: 'Episode language (default "fr").' },
        aspect: { type: 'string', enum: ['9:16', '16:9'], description: 'Aspect ratio (default "9:16").' },
        fromProject: { type: 'string', description: 'Import words.json & voice.wav from data/projects/<fromProject>.' },
        maxSec: { type: 'number', description: 'Optional trim duration in seconds when importing audio/words.' },
        videoId: { type: 'string', description: 'Optional :8005 video ID to fetch proposal/audio/words via Nouveau API.' },
        script: { type: 'string', description: 'Standalone script text (when not importing fromProject/videoId).' },
      },
      required: ['slug'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_compile_rooms',
    description:
      'Compile Polyfork rooms + mesh-exact Rapier3D physics + A* NavMesh + Smart Sockets into data/episodes-3d/<slug>/scenes_compiled.json. Returns exact item coordinates, sockets, NavMesh path, and collision/audit verification.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        rooms: {
          type: 'array',
          description: 'Array of preset names ("classroom", "bedroom") or custom Polyfork room recipe objects.',
          items: {},
        },
        frames: { type: 'integer', description: 'Physics simulation frames (default 270).' },
      },
      required: ['slug'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_write_episode',
    description:
      'Validate and save data/episodes-3d/<slug>/episode_3d.json. Verifies all cast VRMs exist, rooms exist in scenes_compiled.json, gestures exist, and dialogueSpans reference valid cast IDs (strict dialogue-only lip-sync).',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        episode: { type: 'object', description: 'Complete declarative episode_3d.json object.' },
      },
      required: ['slug', 'episode'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_render_board',
    description:
      'Bundle the 3D episode and render its QA Contact Sheet (out/board.png) on Modal GPU T4. Returns Kimodo Director QA passCount/total, per-cut issues, strict lip-sync leak count (unauthorizedMouthFrames), and host path to board.png.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
      },
      required: ['slug'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_request_review',
    description:
      'Run the Independent Reviewer audit on the current 3D episode (checks board QA, 0 narrator lip-sync leaks, 0 room collisions, cast diversity, set variety) and store an HMAC-SHA256 signed authoritative verdict outside the episode.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
      },
      required: ['slug'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_render_video',
    description:
      'Verify the signed Independent Reviewer HMAC verdict, mix SFX + voice audio, and render the full 3D episode MP4 (-14 LUFS mastered) on Modal GPU T4 into data/episodes-3d/<slug>/out/<slug>-final.mp4.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        frames: { type: 'integer', description: 'Optional frame count override (0 = auto from durationSec * fps).' },
        force: { type: 'boolean', description: 'Bypass Reviewer/QA gate if true (default false).' },
      },
      required: ['slug'],
      additionalProperties: false,
    },
  },
];

async function handleTool(name, args = {}) {
  if (name === 'studio3d_status') {
    const [vroidOk, nouveauOk, modalOk] = await Promise.all([
      fetchJson(`${VROID_API}/api/health`, {}, 3000).then(() => true).catch(() =>
        fetchJson(`${VROID_API}/openapi.json`, {}, 3000).then(() => true).catch(() => false)
      ),
      fetchJson(`${NOUVEAU_API}/api/health`, {}, 3000).then(() => true).catch(() => false),
      execFileAsync('modal', ['--version'], { timeout: 5000 }).then(() => true).catch(() => false),
    ]);
    const chars = readJsonSafe(path.join(CHARS_DIR, 'catalog.json'), { characters: [] });
    const gestures = fs.existsSync(GESTURES_DIR)
      ? fs.readdirSync(GESTURES_DIR).filter((f) => f.endsWith('.vrma'))
      : [];
    return {
      ok: true,
      services: {
        vroidCharacterApi: { url: VROID_API, up: vroidOk },
        nouveauApi: { url: NOUVEAU_API, up: nouveauOk },
        modalCli: { ready: modalOk },
      },
      defaults: {
        outlineMode: 'native (Option 1: native MToon on VRM, 2.5D Medium 1.85px on Polyfork rooms)',
        lipSyncPolicy: 'strict dialogueSpans only (0 narrator mouth leaks)',
        colorPipeline: 'HalfFloat linear -> NeutralToneMapping -> sRGB',
      },
      counts: {
        characters: (chars.characters || []).length,
        gestures: gestures.length,
        polyforkFactories: getLocalFactoryIds().length,
        roomPresets: ['classroom', 'bedroom'],
      },
      paths: { studioDir: STUDIO_DIR, charsDir: CHARS_DIR, episodesDir: EPISODES_DIR },
    };
  }

  if (name === 'studio3d_search_polyfork') {
    seedRoomsLibrary(ROOMS_LIB_DIR);
    const live = await searchPolyforkLive({
      query: args.query,
      kit: args.kit,
      assetClass: args.assetClass,
      freeOnly: args.freeOnly !== false,
      limit: args.limit || 25,
    });
    const availRooms = fs.readdirSync(ROOMS_LIB_DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).sort();
    return {
      ok: true,
      ...live,
      availableRooms: availRooms,
    };
  }

  if (name === 'studio3d_list_rooms') {
    seedRoomsLibrary(ROOMS_LIB_DIR);
    const files = fs.readdirSync(ROOMS_LIB_DIR).filter((f) => f.endsWith('.json')).sort();
    const rooms = files.map((f) => {
      const r = readJsonSafe(path.join(ROOMS_LIB_DIR, f), {});
      return {
        name: r.name || f.replace(/\.json$/, ''),
        type: r.shell?.type || 'interior',
        size: r.size || null,
        itemCount: (r.items || []).length,
        description: r.description || '',
      };
    });
    return { ok: true, roomsLibDir: ROOMS_LIB_DIR, count: rooms.length, rooms };
  }

  if (name === 'studio3d_save_room') {
    const recipe = args.recipe;
    if (!recipe || typeof recipe !== 'object' || !CLEAN_SLUG_RE.test(String(recipe.name || ''))) {
      throw new Error('recipe.name must be a valid lowercase slug');
    }
    const tmpDir = path.join(EPISODES_DIR, `_validate_${recipe.name}`);
    fs.mkdirSync(tmpDir, { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'rooms.json'), JSON.stringify([recipe], null, 2));
    const { stdout } = await execFileAsync(
      'node',
      [path.join(STUDIO_DIR, 'src', 'compile-episode-rooms.mjs'), '--episode-dir', tmpDir, '--frames', '10'],
      { cwd: STUDIO_DIR, timeout: 120000 }
    );
    const compiled = JSON.parse(stdout.trim());
    fs.mkdirSync(ROOMS_LIB_DIR, { recursive: true });
    const dest = path.join(ROOMS_LIB_DIR, `${recipe.name}.json`);
    fs.writeFileSync(dest, JSON.stringify(recipe, null, 2));
    return { ok: true, savedPath: dest, audit: compiled };
  }

  if (name === 'studio3d_inspect_room') {
    seedRoomsLibrary(ROOMS_LIB_DIR);
    const recipe = loadRoomRecipe(args.room, ROOMS_LIB_DIR);
    const rName = recipe.name;
    const inspectDir = path.join(EPISODES_DIR, `_inspect_${rName}`);
    fs.mkdirSync(inspectDir, { recursive: true });
    fs.writeFileSync(path.join(inspectDir, 'rooms.json'), JSON.stringify([recipe], null, 2));
    const { stdout: compOut } = await execFileAsync(
      'node',
      [path.join(STUDIO_DIR, 'src', 'compile-episode-rooms.mjs'), '--episode-dir', inspectDir, '--frames', '10'],
      { cwd: STUDIO_DIR, timeout: 120000 }
    );
    const compiled = JSON.parse(compOut.trim());
    await execFileAsync('npm', ['run', 'build:inspector'], { cwd: STUDIO_DIR, timeout: 60000 });
    const { stdout: modOut } = await execFileAsync(
      'modal',
      ['run', 'modal_t4_render.py', '--mode', 'room-inspect', '--episode-dir', inspectDir, '--room-name', rName],
      { cwd: STUDIO_DIR, timeout: 240000, maxBuffer: 10 * 1024 * 1024 }
    );
    const m = /ROOM_INSPECT_RESULT:(\{.*\})/.exec(modOut);
    const inspectRes = m ? JSON.parse(m[1]) : { files: [path.join(inspectDir, 'out', `inspect-${rName}.png`)] };
    return {
      ok: true,
      room: rName,
      inspectImagePath: inspectRes.files?.[0] || path.join(inspectDir, 'out', `inspect-${rName}.png`),
      polyforkDownloaded: compiled.polyforkDownloaded,
      roomSummary: compiled.rooms?.[rName] || null,
      t4: inspectRes,
    };
  }

  if (name === 'studio3d_list_characters') {
    const cat = readJsonSafe(path.join(CHARS_DIR, 'catalog.json'), { characters: [] });
    return { ok: true, charsDir: CHARS_DIR, characters: cat.characters || [] };
  }

  if (name === 'studio3d_create_character') {
    const id = String(args.id || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(id)) throw new Error(`Invalid character id: ${id}`);
    const recipe = { ...(args.recipe || {}) };
    if (recipe.outlineWidth === undefined) recipe.outlineWidth = 1;
    const created = await fetchJson(`${VROID_API}/api/characters`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(recipe),
    }, 120000);
    const charId = created.id || created.character_id;
    const vrmUrl = created.vrm_url
      ? (created.vrm_url.startsWith('http') ? created.vrm_url : `${VROID_API}${created.vrm_url}`)
      : `${VROID_API}/api/characters/${charId}/model.vrm`;
    const buf = await fetchBuffer(vrmUrl, 120000);
    fs.mkdirSync(CHARS_DIR, { recursive: true });
    const fileName = `${id}.vrm`;
    const destPath = path.join(CHARS_DIR, fileName);
    fs.writeFileSync(destPath, buf);

    const catPath = path.join(CHARS_DIR, 'catalog.json');
    const cat = readJsonSafe(catPath, { version: '1.0.0', characters: [] });
    const entry = {
      id,
      file: fileName,
      label: args.label || id,
      gender: recipe.gender || 'fem',
      sourceCharId: charId,
      source: `${VROID_API}/api/characters/${charId}`,
      recipe,
      description: args.description || `Generated via :8787 (${charId}), native MToon outline.`,
    };
    cat.characters = [...(cat.characters || []).filter((c) => c.id !== id), entry];
    fs.writeFileSync(catPath, JSON.stringify(cat, null, 2));
    return { ok: true, id, file: fileName, bytes: buf.length, path: destPath, sourceCharId: charId, apiResponse: created };
  }

  if (name === 'studio3d_create_character_variant') {
    const baseId = String(args.baseId || '').trim().toLowerCase();
    const variantId = String(args.variantId || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(variantId)) throw new Error(`Invalid variantId: ${variantId}`);
    const catPath = path.join(CHARS_DIR, 'catalog.json');
    const cat = readJsonSafe(catPath, { version: '1.0.0', characters: [] });
    const baseEntry = (cat.characters || []).find((c) => c.id === baseId);
    if (!baseEntry) throw new Error(`Base character "${baseId}" not found in catalog.json`);

    let baseRecipe = baseEntry.recipe;
    if (!baseRecipe && baseEntry.source) {
      try {
        const fetched = await fetchJson(baseEntry.source, {}, 10000);
        baseRecipe = fetched.recipe || null;
      } catch {}
    }
    if (!baseRecipe) {
      throw new Error(`Base character "${baseId}" has no stored :8787 recipe (use a character created via :8787)`);
    }

    const mergedRecipe = deepMerge(baseRecipe, args.patch || {});
    if (mergedRecipe.outlineWidth === undefined) mergedRecipe.outlineWidth = 1;
    const created = await fetchJson(`${VROID_API}/api/characters`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: variantId, recipe: mergedRecipe }),
    }, 120000);
    const charId = created.id || created.character_id;
    const vrmUrl = created.vrm_url
      ? (created.vrm_url.startsWith('http') ? created.vrm_url : `${VROID_API}${created.vrm_url}`)
      : `${VROID_API}/api/characters/${charId}/model.vrm`;
    const buf = await fetchBuffer(vrmUrl, 120000);
    const fileName = `${variantId}.vrm`;
    const destPath = path.join(CHARS_DIR, fileName);
    fs.writeFileSync(destPath, buf);

    const entry = {
      id: variantId,
      baseId,
      file: fileName,
      label: args.label || `${baseEntry.label || baseId} (${variantId})`,
      gender: mergedRecipe.gender || baseEntry.gender || 'fem',
      sourceCharId: charId,
      source: `${VROID_API}/api/characters/${charId}`,
      recipe: mergedRecipe,
      description: `Variant of ${baseId} via :8787 (${charId})`,
    };
    cat.characters = [...(cat.characters || []).filter((c) => c.id !== variantId), entry];
    fs.writeFileSync(catPath, JSON.stringify(cat, null, 2));
    return { ok: true, baseId, variantId, file: fileName, bytes: buf.length, path: destPath, sourceCharId: charId };
  }

  if (name === 'studio3d_list_gestures') {
    const files = fs.existsSync(GESTURES_DIR)
      ? fs.readdirSync(GESTURES_DIR).filter((f) => f.endsWith('.vrma')).sort()
      : [];
    return {
      ok: true,
      gesturesDir: GESTURES_DIR,
      gestures: files.map((f) => ({
        id: f.replace(/\.vrma$/, ''),
        file: f,
        bytes: fs.statSync(path.join(GESTURES_DIR, f)).size,
      })),
    };
  }

  if (name === 'studio3d_create_gesture') {
    const { stdout } = await execFileAsync(
      'node',
      [path.join(STUDIO_DIR, 'src', 'create-gesture.mjs'), '--spec', JSON.stringify(args.spec || {})],
      { cwd: STUDIO_DIR, timeout: 30000 }
    );
    return JSON.parse(stdout.trim());
  }

  if (name === 'studio3d_list_sfx') {
    const dirs = [
      path.join(REPO_ROOT, 'data', 'library', 'sfx'),
      path.join(PROJECTS_2D_DIR, 'bal-promo-natalie', 'library', 'sfx'),
    ];
    const seen = new Map();
    for (const d of dirs) {
      if (!fs.existsSync(d)) continue;
      for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.mp3')).sort()) {
        const clip = f.replace(/-[0-9a-f]{6,}\.mp3$/i, '').replace(/\.mp3$/i, '');
        if (!seen.has(clip)) seen.set(clip, { clip, file: f, dir: d });
      }
    }
    return { ok: true, count: seen.size, clips: [...seen.values()] };
  }

  if (name === 'studio3d_create_episode') {
    const slug = String(args.slug || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(slug)) throw new Error(`Invalid episode slug: ${slug}`);
    const epDir = path.join(EPISODES_DIR, slug);
    fs.mkdirSync(epDir, { recursive: true });

    let words = [];
    let audioPath = null;
    let durationSec = 18.0;
    let lang = args.lang || 'fr';
    let script = args.script || '';

    if (args.fromProject) {
      const projRoot = path.join(PROJECTS_2D_DIR, args.fromProject);
      const srcWords = path.join(projRoot, 'src', 'episodes', args.fromProject, 'words.json');
      const srcAudio = path.join(projRoot, 'public', args.fromProject, 'voice.wav');
      if (!fs.existsSync(srcWords)) throw new Error(`words.json not found in ${srcWords}`);
      const allWords = JSON.parse(fs.readFileSync(srcWords, 'utf8'));
      const maxSec = args.maxSec ? Number(args.maxSec) : Infinity;
      words = allWords.filter((w) => w.s < maxSec);
      durationSec = Number.isFinite(maxSec) ? maxSec : (words.length ? +(words[words.length - 1].e + 0.3).toFixed(2) : 18.0);
      fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify(words, null, 2));

      if (fs.existsSync(srcAudio)) {
        audioPath = path.join(epDir, 'audio.wav');
        if (Number.isFinite(maxSec)) {
          await execFileAsync('ffmpeg', ['-y', '-v', 'error', '-i', srcAudio, '-t', String(maxSec), '-c:a', 'pcm_s16le', audioPath]);
        } else {
          fs.copyFileSync(srcAudio, audioPath);
        }
      }
      script = words.map((w) => `${w.w}${w.p || ''}`).join(' ');
    } else if (args.videoId) {
      const pyCode = `
import json, sys
sys.path.insert(0, ${JSON.stringify(path.join(WORKTREE_ROOT, 'pipeline'))})
from nouveau_client import Nouveau
nv = Nouveau(${JSON.stringify(NOUVEAU_API)})
vid = nv.video(${JSON.stringify(args.videoId)})
print(json.dumps({"ok": True, "title": vid.get("title"), "video": vid}))
`;
      const { stdout } = await execFileAsync('python3', ['-c', pyCode], { timeout: 30000 });
      const info = JSON.parse(stdout.trim());
      fs.writeFileSync(path.join(epDir, 'source_nouveau.json'), JSON.stringify(info, null, 2));
      script = info.video?.translation_text || info.video?.proposal || script;
      fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify([], null, 2));
    } else {
      fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify([], null, 2));
    }

    const meta = {
      slug,
      title: args.title || slug,
      lang,
      aspect: args.aspect || '9:16',
      durationSec,
      wordCount: words.length,
      hasAudio: !!audioPath,
      videoId: args.videoId || null,
      fromProject: args.fromProject || null,
    };
    fs.writeFileSync(path.join(epDir, 'meta.json'), JSON.stringify(meta, null, 2));
    return {
      ok: true,
      episodeDir: epDir,
      meta,
      indexedWordsPreview: formatIndexedWords(words, 120),
    };
  }

  if (name === 'studio3d_compile_rooms') {
    const slug = String(args.slug || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(slug)) throw new Error(`Invalid episode slug: ${slug}`);
    const epDir = path.join(EPISODES_DIR, slug);
    fs.mkdirSync(epDir, { recursive: true });
    if (Array.isArray(args.rooms) && args.rooms.length) {
      fs.writeFileSync(path.join(epDir, 'rooms.json'), JSON.stringify(args.rooms, null, 2));
    }
    const cliArgs = [path.join(STUDIO_DIR, 'src', 'compile-episode-rooms.mjs'), '--episode-dir', epDir];
    if (args.frames) cliArgs.push('--frames', String(args.frames));
    const { stdout } = await execFileAsync('node', cliArgs, { cwd: STUDIO_DIR, timeout: 120000 });
    await execFileAsync('npm', ['run', 'build:episode'], { cwd: STUDIO_DIR, timeout: 60000 });
    return JSON.parse(stdout.trim());
  }

  if (name === 'studio3d_write_episode') {
    const slug = String(args.slug || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(slug)) throw new Error(`Invalid episode slug: ${slug}`);
    const epDir = path.join(EPISODES_DIR, slug);
    const ep = args.episode;
    if (!ep || typeof ep !== 'object') throw new Error('episode object is required');

    const scenesPath = path.join(epDir, 'scenes_compiled.json');
    if (!fs.existsSync(scenesPath)) {
      throw new Error('scenes_compiled.json missing — call studio3d_compile_rooms first');
    }
    const scenes = JSON.parse(fs.readFileSync(scenesPath, 'utf8'));
    const castIds = new Set();
    for (const c of (ep.cast || [])) {
      if (!c.id || !c.vrmFile) throw new Error(`Invalid cast entry: ${JSON.stringify(c)}`);
      const vp = path.join(CHARS_DIR, c.vrmFile);
      if (!fs.existsSync(vp)) throw new Error(`VRM file not found: ${c.vrmFile}`);
      castIds.add(c.id);
    }
    for (const sp of (ep.dialogueSpans || [])) {
      if (!castIds.has(sp.speaker)) throw new Error(`dialogueSpan speaker "${sp.speaker}" not in cast`);
    }
    for (const cut of (ep.cuts || [])) {
      if (!scenes[cut.room]) throw new Error(`Cut ${cut.id} references unknown room "${cut.room}"`);
      for (const a of (cut.actors || [])) {
        if (!castIds.has(a.id)) throw new Error(`Cut ${cut.id} references unknown actor "${a.id}"`);
        if (a.gesture && !fs.existsSync(path.join(GESTURES_DIR, `${a.gesture}.vrma`))) {
          throw new Error(`Cut ${cut.id} references unknown gesture "${a.gesture}"`);
        }
      }
    }
    const finalEp = { ...ep, slug, outlineMode: ep.outlineMode || 'native' };
    const epPath = path.join(epDir, 'episode_3d.json');
    fs.writeFileSync(epPath, JSON.stringify(finalEp, null, 2));
    return {
      ok: true,
      episodePath: epPath,
      cuts: (finalEp.cuts || []).length,
      cast: [...castIds],
      dialogueSpans: (finalEp.dialogueSpans || []).length,
    };
  }

  if (name === 'studio3d_render_board') {
    const slug = String(args.slug || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(slug)) throw new Error(`Invalid episode slug: ${slug}`);
    const epDir = path.join(EPISODES_DIR, slug);
    if (!fs.existsSync(path.join(epDir, 'episode_3d.json'))) {
      throw new Error('episode_3d.json missing — call studio3d_write_episode first');
    }
    if (!fs.existsSync(path.join(STUDIO_DIR, 'dist', 'episode-runtime.js'))) {
      await execFileAsync('npm', ['run', 'build:episode'], { cwd: STUDIO_DIR, timeout: 60000 });
    }
    const { stdout } = await execFileAsync(
      'modal',
      ['run', 'modal_t4_render.py', '--mode', 'episode-board', '--episode-dir', epDir],
      { cwd: STUDIO_DIR, timeout: 300000, maxBuffer: 10 * 1024 * 1024 }
    );
    const qaPath = path.join(epDir, 'out', 'qa_summary.json');
    const qa = readJsonSafe(qaPath, {});
    return { ok: true, qaSummary: qa, boardPath: path.join(epDir, 'out', 'board.png'), logTail: stdout.slice(-600) };
  }

  if (name === 'studio3d_request_review') {
    const slug = String(args.slug || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(slug)) throw new Error(`Invalid episode slug: ${slug}`);
    const epDir = path.join(EPISODES_DIR, slug);
    const qa = readJsonSafe(path.join(epDir, 'out', 'qa_summary.json'), null);
    const ep = readJsonSafe(path.join(epDir, 'episode_3d.json'), null);
    const scenes = readJsonSafe(path.join(epDir, 'scenes_compiled.json'), null);
    if (!ep || !scenes || !qa || !fs.existsSync(path.join(epDir, 'out', 'board.png'))) {
      throw new Error('Missing episode_3d.json, scenes_compiled.json, or out/board.png — run studio3d_render_board first');
    }

    const blocking = [];
    const warnings = [];
    if ((qa.unauthorizedMouthFrames || 0) > 0) {
      blocking.push(`LIP_SYNC_LEAK: ${qa.unauthorizedMouthFrames} unauthorized narrator mouth frames`);
    }
    if ((qa.passCount ?? 0) < (qa.total ?? 1)) {
      blocking.push(`DIRECTOR_QA_FAILED: ${qa.passCount}/${qa.total} cuts passed`);
    }
    for (const [rName, rData] of Object.entries(scenes)) {
      if ((rData.collisions || []).length > 0) blocking.push(`ROOM_COLLISION in ${rName}`);
      if (rData.audit && !rData.audit.ok) blocking.push(`ROOM_AUDIT_FAIL in ${rName}`);
    }
    if ((ep.cuts || []).length >= 3) {
      const uniqueRooms = new Set(ep.cuts.map((c) => c.room));
      const uniqueLight = new Set(ep.cuts.map((c) => c.lighting || 'day'));
      if (uniqueRooms.size === 1 && uniqueLight.size === 1) {
        warnings.push('MONOTONY_RISK: all cuts share same room & lighting');
      }
    }
    const vrmFiles = new Set((ep.cast || []).map((c) => c.vrmFile));
    if ((ep.cast || []).length > 1 && vrmFiles.size < ep.cast.length) {
      blocking.push('CAST_DUPLICATE_VRM: two cast members share identical vrmFile');
    }

    const pass = blocking.length === 0;
    const artifactHash = computeEpisodeArtifactHash(epDir);
    const payload = {
      slug,
      pass,
      blocking,
      warnings,
      artifactHash,
      qaPassCount: qa.passCount,
      qaTotal: qa.total,
      unauthorizedMouthFrames: qa.unauthorizedMouthFrames || 0,
      reviewedAt: new Date().toISOString(),
    };
    const signature = signReviewVerdict(payload);
    fs.mkdirSync(REVIEWS_3D_DIR, { recursive: true });
    const verdictPath = path.join(REVIEWS_3D_DIR, `${slug}.verdict.json`);
    fs.writeFileSync(verdictPath, JSON.stringify({ ...payload, signature }, null, 2));
    return { ok: true, verdictPath, ...payload, signature };
  }

  if (name === 'studio3d_render_video') {
    const slug = String(args.slug || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(slug)) throw new Error(`Invalid episode slug: ${slug}`);
    const epDir = path.join(EPISODES_DIR, slug);
    const qaPath = path.join(epDir, 'out', 'qa_summary.json');
    if (!args.force) {
      const verdictPath = path.join(REVIEWS_3D_DIR, `${slug}.verdict.json`);
      const verdict = readJsonSafe(verdictPath, null);
      if (!verdict) {
        throw new Error('Reviewer gate blocked: run studio3d_request_review first (or pass force=true)');
      }
      const { signature, ...payload } = verdict;
      if (signReviewVerdict(payload) !== signature) {
        throw new Error('Reviewer verdict HMAC signature mismatch');
      }
      if (!verdict.pass) {
        throw new Error(`Reviewer verdict failed: ${JSON.stringify(verdict.blocking)}`);
      }
      if (computeEpisodeArtifactHash(epDir) !== verdict.artifactHash) {
        throw new Error('Episode files modified after review — re-run studio3d_render_board + studio3d_request_review');
      }
      const qa = readJsonSafe(qaPath, null);
      if (!qa || (qa.unauthorizedMouthFrames || 0) > 0 || qa.passCount < qa.total) {
        throw new Error('QA board check failed');
      }
    }

    // Mix voice + SFX if episode_3d.json specifies sfx[]
    let audioArg = '';
    const epJson = readJsonSafe(path.join(epDir, 'episode_3d.json'), {});
    if (fs.existsSync(path.join(epDir, 'audio.wav'))) {
      if ((epJson.sfx || []).length > 0) {
        const { stdout: mixOut } = await execFileAsync(
          'python3',
          [path.join(STUDIO_DIR, 'src', 'mix-episode-audio.py'), '--episode-dir', epDir, '--repo-root', REPO_ROOT],
          { cwd: STUDIO_DIR, timeout: 60000 }
        );
        const mixRes = JSON.parse(mixOut.trim());
        if (mixRes.out) audioArg = mixRes.out;
      } else {
        audioArg = path.join(epDir, 'audio.wav');
      }
    }

    const cliArgs = ['run', 'modal_t4_render.py', '--mode', 'episode-render', '--episode-dir', epDir, '--frames', String(args.frames || 0)];
    if (audioArg) cliArgs.push('--audio', audioArg);
    const { stdout } = await execFileAsync('modal', cliArgs, {
      cwd: STUDIO_DIR,
      timeout: 900000,
      maxBuffer: 10 * 1024 * 1024,
    });
    const report = readJsonSafe(path.join(epDir, 'out', 'render_report.json'), {});
    return { ok: true, report, logTail: stdout.slice(-600) };
  }

  throw new Error(`Unknown tool: ${name}`);
}

async function handleJsonRpcMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;

  try {
    if (method === 'initialize') {
      const clientProto = String(params?.protocolVersion ?? '2024-11-05');
      const supported = ['2025-06-18', '2025-03-26', '2024-11-05'];
      const protocolVersion = supported.includes(clientProto) ? clientProto : '2024-11-05';
      if (!isNotification) {
        sendJsonRpc({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
          },
        });
      }
      return;
    }
    if (method === 'ping') {
      if (!isNotification) sendJsonRpc({ jsonrpc: '2.0', id, result: {} });
      return;
    }
    if (method === 'tools/list') {
      if (!isNotification) sendJsonRpc({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      return;
    }
    if (method === 'tools/call') {
      const toolName = String(params?.name ?? '');
      const toolArgs = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
      try {
        const res = await handleTool(toolName, toolArgs);
        if (!isNotification) {
          sendJsonRpc({
            jsonrpc: '2.0',
            id,
            result: { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }], isError: false },
          });
        }
      } catch (toolErr) {
        if (!isNotification) {
          sendJsonRpc({
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify({ ok: false, error: toolErr instanceof Error ? toolErr.message : String(toolErr) }, null, 2) }],
              isError: true,
            },
          });
        }
      }
      return;
    }
    if (method === 'resources/list') {
      if (!isNotification) sendJsonRpc({ jsonrpc: '2.0', id, result: { resources: [] } });
      return;
    }
    if (method === 'prompts/list') {
      if (!isNotification) sendJsonRpc({ jsonrpc: '2.0', id, result: { prompts: [] } });
      return;
    }
    if (!isNotification) {
      sendJsonRpc({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${String(method)}` } });
    }
  } catch (err) {
    if (!isNotification) {
      sendJsonRpc({ jsonrpc: '2.0', id, error: { code: -32603, message: err instanceof Error ? err.message : String(err) } });
    }
  }
}

let buffer = Buffer.alloc(0);
function drainBuffer() {
  while (buffer.length > 0) {
    let start = 0;
    while (start < buffer.length && (buffer[start] === 0x0d || buffer[start] === 0x0a || buffer[start] === 0x20 || buffer[start] === 0x09)) {
      start++;
    }
    if (start > 0) buffer = buffer.subarray(start);
    if (!buffer.length) return;

    if (buffer.subarray(0, 15).toString('ascii').toLowerCase().startsWith('content-length:')) {
      const headerEnd = buffer.indexOf('\r\n\r\n');
      const altEnd = headerEnd < 0 ? buffer.indexOf('\n\n') : -1;
      const sepIdx = headerEnd >= 0 ? headerEnd : altEnd;
      const sepLen = headerEnd >= 0 ? 4 : 2;
      if (sepIdx < 0) return;
      const m = /content-length:\s*(\d+)/i.exec(buffer.subarray(0, sepIdx).toString('ascii'));
      if (!m) { buffer = buffer.subarray(sepIdx + sepLen); continue; }
      const len = Number(m[1]);
      if (buffer.length < sepIdx + sepLen + len) return;
      const bodyStr = buffer.subarray(sepIdx + sepLen, sepIdx + sepLen + len).toString('utf8');
      buffer = buffer.subarray(sepIdx + sepLen + len);
      responseFraming = 'content-length';
      try { void handleJsonRpcMessage(JSON.parse(bodyStr)); } catch {}
      continue;
    }

    const nl = buffer.indexOf(0x0a);
    if (nl < 0) return;
    const line = buffer.subarray(0, nl).toString('utf8').trim();
    buffer = buffer.subarray(nl + 1);
    if (!line) continue;
    responseFraming = 'newline';
    try { void handleJsonRpcMessage(JSON.parse(line)); } catch {}
  }
}

process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  drainBuffer();
});
process.stdin.resume();
