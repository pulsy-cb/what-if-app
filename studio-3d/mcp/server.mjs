#!/usr/bin/env node
/**
 * Standalone Isolated MCP Stdio Server for What If 3D Studio (`whatif-studio-3d`).
 *
 * Strictly isolated from the 2D `whatif-studio` container (port 3000):
 *   - Uses local VRoid Character Studio API (http://127.0.0.1:8787)
 *   - Uses the configured Nouveau API and the existing 2D source and voice pipeline
 *   - Compiles Polyfork .mjs sets + Rapier3D physics + A* NavMesh + Smart Sockets
 *   - Renders QA boards & -14 LUFS mastered videos on Modal GPU T4 (modal_t4_render.py)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { searchPolyforkLive, listPolyforkKits, getPolyforkKit } from '../src/polyfork-registry.mjs';
import { seedRoomsLibrary, loadRoomRecipe, isPresetRoom, MIN_ROOM_ITEMS, listRoomPalettes } from '../src/rooms-presets.mjs';
import { auditEpisodeGradeVariety, LOOK_GRADE_NAMES } from '../src/color-grade.js';
import { buildEpisode } from '../build-episode.mjs';
import { validateEpisodeTimeline } from '../validate-episode.mjs';
import { planEpisodeShots, buildEpisodePin, writeDirectorDoc, editEpisodeShot, undoEpisodeEdit, auditEpisodePreRender, isCardPropSatisfied } from '../src/workflow-2d-parity.mjs';
import { validatePropRecipe } from '../src/prop-recipe.js';
import { ROOM_RECIPE_SCHEMA, PROP_RECIPE_SCHEMA } from '../src/recipe-schemas.mjs';
import { withCleanExecErrors } from '../src/exec-errors.mjs';
import { checkRoomRecipe, formatRoomRecipeIssues } from '../src/room-recipe-check.mjs';
import { applyVisionPersistence } from '../src/vision-persistence.mjs';
import { reviewLimitsFromEnv } from '../src/review-limits.mjs';
import { listPropsLibrary, loadPropRecipe, savePropRecipe, inlineCustomPropsInCut } from '../src/prop-library.mjs';
import { buildQaFixHint } from '../src/qa-hints.js';
import { searchPolyPizza, getPolyPizzaModel } from '../src/polypizza-registry.mjs';
import { auditCoverage, summarizeCoverage } from '../src/shot-coverage.js';
import { auditAudioDensity } from '../src/audio-qa.mjs';
import {
  WARDROBE_RULES,
  fetchWardrobeCatalog,
  buildWardrobeBrief,
  mapWishedOutfit,
  checkEpisodeWardrobe,
  extractCastSubstitutions,
  resolveTop,
  normalizeVroidRecipe,
} from '../src/vroid-wardrobe.mjs';
import { getGesturePolicy } from '../src/vrma-gestures.js';
import { normalizeDialogueSpans } from '../src/facial-driver.js';
import { createRenderSnapshot, episodeRenderFiles, hashRenderFiles } from '../episode-assets.mjs';
import { studioDir as STUDIO_DIR, repoRoot as REPO_ROOT, episodesDir as EPISODES_DIR, charactersDir as CHARS_DIR, roomsDir as ROOMS_LIB_DIR, propsDir as PROPS_DIR, gesturesDir as GESTURES_DIR, resolveInside } from '../paths.mjs';

const execFileAsync = withCleanExecErrors(promisify(execFile));

const DATA_DIR = process.env.WHATIF_DATA || path.join(REPO_ROOT, 'data');
const REVIEWS_3D_DIR = process.env.STUDIO3D_REVIEWS_DIR || path.join(DATA_DIR, '.reviews-3d');
const PROJECTS_2D_DIR = path.join(DATA_DIR, 'projects');
const POLYFORK_CATALOG_PATH = path.join(STUDIO_DIR, 'polyfork', 'catalog.json');
const REVIEW_HMAC_SECRET = process.env.WHATIF_3D_REVIEW_SECRET;
const PYTHON = process.env.WHATIF_3D_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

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

const parentReviewEnabled = process.env.WHATIF_3D_PARENT_REVIEW === '1';
const parentReviews = new Map();
let nextParentReview = 0;

function requestParentReview(requestId, prompt, images) {
  return new Promise((resolve, reject) => {
    const id = `studio3d-review-${++nextParentReview}`;
    const timer = setTimeout(() => {
      parentReviews.delete(id);
      reject(new Error('Project vision reviewer timed out'));
    }, 190_000);
    parentReviews.set(id, { resolve, reject, timer });
    sendJsonRpc({ jsonrpc: '2.0', id, method: 'studio3d/reviewVision', params: { requestId, prompt, images } });
  });
}

function readJsonSafe(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function normalizeVrmFile(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  const dirPrefix = CHARS_DIR.replace(/\\/g, '/').replace(/\/+$/, '') + '/';
  s = s.replace(/\\/g, '/');
  if (s.startsWith(dirPrefix)) s = s.slice(dirPrefix.length);
  else if (s.startsWith('/data/characters/')) s = s.slice('/data/characters/'.length);
  else if (s.startsWith('data/characters/')) s = s.slice('data/characters/'.length);
  return s;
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
  const files = new Map();
  for (const rel of ['out/board.png', 'out/motion_strips.png', 'out/action_evidence.png', 'out/qa_summary.json', 'out/review-audio.wav']) {
    const fp = path.join(epDir, rel);
    if (fs.existsSync(fp)) files.set(rel, fp);
  }
  return hashRenderFiles(files);
}

function signReviewVerdict(payload) {
  if (!REVIEW_HMAC_SECRET) throw new Error('Set WHATIF_3D_REVIEW_SECRET before reviewing or rendering a master');
  return crypto.createHmac('sha256', REVIEW_HMAC_SECRET).update(JSON.stringify(payload)).digest('hex');
}

function verifyReviewHmac(payload, signature) {
  if (typeof signature !== 'string' || !signature) return false;
  const expected = signReviewVerdict(payload);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function mixEpisodeAudio(epDir) {
  if (!fs.existsSync(path.join(epDir, 'audio.wav'))) return null;
  const { stdout } = await execFileAsync(
    PYTHON,
    [path.join(STUDIO_DIR, 'src', 'mix-episode-audio.py'), '--episode-dir', epDir, '--repo-root', REPO_ROOT],
    { cwd: STUDIO_DIR, timeout: 120000 },
  );
  return JSON.parse(stdout.trim());
}

async function prepareNouveauVoice(slug, videoId, epDir, lang, aspect) {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-3d-source-'));
  try {
    const sourceDir = path.join(project, 'src', 'episodes', slug);
    fs.mkdirSync(sourceDir, { recursive: true });
    const sourcePath = path.join(sourceDir, 'episode.json');
    fs.writeFileSync(sourcePath, JSON.stringify({ slug, lang, aspect, source: { videoId } }));
    const options = {
      cwd: project,
      env: { ...process.env, WHATIF_NOUVEAU_URL: NOUVEAU_API, PYTHONIOENCODING: 'utf-8' },
      timeout: 1200000,
      maxBuffer: 5 * 1024 * 1024,
    };
    const pipelineDir = path.join(STUDIO_DIR, '..', 'pipeline');
    await execFileAsync(PYTHON, [path.join(pipelineDir, 'source_import.py'), slug, '--video', videoId, '--apply'], options);
    const { stdout } = await execFileAsync(PYTHON, [path.join(pipelineDir, 'voice_fish.py'), slug, '--video', videoId], options);
    const line = stdout.split(/\r?\n/).findLast((text) => text.startsWith('RESULT_JSON:'));
    const voice = line && JSON.parse(line.slice('RESULT_JSON:'.length));
    if (!voice?.ok || !(voice.duration > 0)) throw new Error('2D pipeline did not provide aligned narration');
    const sourceEpisode = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
    const words = JSON.parse(fs.readFileSync(path.join(sourceDir, 'words.json'), 'utf8'));
    const audioPath = path.join(epDir, 'audio.wav');
    fs.copyFileSync(path.join(project, 'public', slug, 'voice.wav'), audioPath);
    return { sourceEpisode, words, audioPath, durationSec: voice.duration };
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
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
    name: 'studio3d_search_polypizza',
    description:
      'Search Poly Pizza (low-poly CC0/CC-BY GLB models) for a story object that Polyfork and the built-in props lack (a mug, a letter, a toy, a lamp). Returns title, category, triangles, licence, thumbnail URL. Real size is NOT in the search: call studio3d_get_polypizza on the best candidates.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'English keyword, e.g. "coffee mug", "envelope", "teddy bear".' },
        category: { type: 'string', description: 'Optional category name filter, e.g. "Furniture", "Food", "Objects".' },
        limit: { type: 'integer', description: 'Max results (default 12, max 32).' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_get_polypizza',
    description:
      'Download a Poly Pizza model (once, cached) and MEASURE it. Returns its native size (x, y, z), licence, attribution and the exact piece to paste into cut.pieces: { id, kind: "glb", model, height | length, pos }. Models come in arbitrary units, so always set height (metres, vertical) or length (metres, longest horizontal) to the real-world size of the object (mug 0.10, phone 0.15, chair 0.9).',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Poly Pizza model id from studio3d_search_polypizza.' } },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_list_kits',
    description:
      'Browse the 58+ ready-made Polyfork scene kits (neighborhoods, waterfronts, cafes, schools, hospitals, cities). ALWAYS check kits BEFORE building a custom room from isolated props.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional keyword filter (e.g. "street", "coast", "cafe", "school", "village").' },
        limit: { type: 'integer', description: 'Max results (default 40).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_get_kit',
    description:
      'Inspect all buildings, tiles, props, terrain, and composition metadata of a Polyfork kit so you can adapt a coherent ready-made environment.',
    inputSchema: {
      type: 'object',
      properties: {
        kitId: { type: 'string', description: 'Kit ID from studio3d_list_kits (e.g. "japanese-suburban-city-street-baa482", "coast-and-boardwalk-d883fd").' },
      },
      required: ['kitId'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_list_rooms',
    description:
      'List all ready-to-use audited 3D rooms in the shared library data/rooms-3d/ (classroom, bedroom, living_room, office, corridor, cafe, street + any agent-saved custom rooms) AND all curated location colour palettes (room.palette).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'studio3d_save_room',
    description:
      'Validate, auto-download any new Polyfork .mjs assets, audit (0 collisions, audit.ok=true), and save a custom room recipe into data/rooms-3d/<name>.json for reuse across future episodes.',
    inputSchema: {
      type: 'object',
      properties: {
        recipe: ROOM_RECIPE_SCHEMA,
        overwrite: { type: 'boolean', description: 'Replace an existing custom room of the same name (previous version is backed up). Built-in presets can never be overwritten.' },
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
    name: 'studio3d_wardrobe_brief',
    description:
      'Return a compact summary of the real VRoid wardrobe catalogue (:8787, cached with static fallback) and its hard rules (one layer per slot, fixed non-recolourable garment colours, no custom patterns/logos, beard via face.facialHair). Pass an optional `wish` string to map a wished outfit onto real catalogue IDs and list required substitutions.',
    inputSchema: {
      type: 'object',
      properties: {
        wish: {
          type: 'string',
          description: 'Optional wished outfit description (e.g. "cardigan terracotta sur t-shirt blanc, jean") to map onto real catalogue items and list substitutions.',
        },
        maxLabels: {
          type: 'integer',
          description: 'Optional max sample labels per category (default 14).',
        },
        refresh: {
          type: 'boolean',
          description: 'Force refresh from the VRoid API (:8787) instead of using the cache (default false).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_vroid_catalog',
    description:
      'Query the local VRoid Character Studio catalog (:8787/api/catalog) to browse faceSets, iris, eyebrow, eyelash, eyeline, mouth, face_skin, morphs (189 facial shape morphs!), hairSets, clothingSets, tops, bottoms, shoes, glasses, and skin/hair swatches so every character has a distinct face and style.',
    inputSchema: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          description:
            'Optional category filter (e.g. "faceSets", "iris", "eyebrow", "eyelash", "eyeline", "mouth", "face_skin", "morphs", "hairSets", "clothingSets", "tops", "bottoms", "shoes", "glasses", "hat").',
        },
        gender: { type: 'string', description: 'Optional gender filter ("female", "male", "unisex").' },
        query: { type: 'string', description: 'Optional case-insensitive search substring on id/label/description.' },
        limit: { type: 'integer', description: 'Max items returned per category (default 40).' },
      },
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
      'Generate a custom VRM 1.0 character via the local VRoid Character Studio API (:8787) with schemaVersion 2 support (adult/elder craniofacial sculpt, procedural aging/wrinkles, 2D facial hair, humanProportions) and native MToon outline (Option 1), download it to data/characters/<id>.vrm, and register it in catalog.json.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Clean snake_case/kebab-case character id (e.g. "prof_maths").' },
        label: { type: 'string', description: 'Human-readable label.' },
        description: { type: 'string', description: 'Short character appearance summary.' },
        substitutions: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional VRoid catalogue substitutions made relative to DIRECTOR.md (e.g. ["cardigan terracotta -> Sweat à capuche rouge (cardigan indisponible)"]).',
        },
        wardrobeNotes: {
          type: 'string',
          description: 'Optional short note summarizing wardrobe adaptation to VRoid catalogue.',
        },
        recipe: {
          type: 'object',
          description:
            'JSON body forwarded to POST http://127.0.0.1:8787/api/characters: schemaVersion (2), gender ("female"|"male"), proportions ({ genderWeight, bustWeight, heightScale, headScale, humanProportions: 0..100 }), skin, face ({ faceSet, iris, eyebrow, eyelash, eyeline, mouth, eyeTint, sculpt: { preset: "none"|"young_adult"|"adult"|"mature_adult"|"elder"|"custom", maturity, jawWidth, faceLength, chinProjection, cheekFullness, noseSize, eyeSize, browHeight }, aging: { preset: "none"|"subtle_adult"|"middle_aged"|"elder"|"custom", foreheadLines, glabellaLines, crowsFeet, underEyeCircles, nasolabialFolds, marionetteLines, cheekHollows, ageSpots, browGraying }, facialHair: { style: "none"|"stubble"|"short_beard"|"full_beard"|"goatee"|"van_dyke"|"mustache"|"sideburns"|"chinstrap", renderingMode: "texture2d", beardDensity, mustacheDensity } }), hair, outfit, morphs, style, and top-level makeup.',
        },
      },
      required: ['id', 'recipe'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_create_character_variant',
    description:
      'Create an outfit, hairstyle, makeup, aging/facialHair/sculpt, or morphology/height variant of the SAME existing :8787 character (preserves face/identity while changing clothes, hair, makeup, aging, or proportions).',
    inputSchema: {
      type: 'object',
      properties: {
        baseId: { type: 'string', description: 'Existing character id in catalog.json (e.g. "maman_natalie").' },
        variantId: { type: 'string', description: 'New variant id (e.g. "maman_natalie_soiree" or "pere_mature").' },
        label: { type: 'string', description: 'Human-readable variant label.' },
        substitutions: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional VRoid catalogue substitutions made relative to DIRECTOR.md.',
        },
        wardrobeNotes: {
          type: 'string',
          description: 'Optional short note summarizing wardrobe adaptation to VRoid catalogue.',
        },
        patch: {
          type: 'object',
          description: 'Partial recipe patch (outfit, hair, top-level makeup, face.sculpt, face.aging, face.facialHair, proportions: { heightScale, genderWeight, humanProportions }, morphs).',
        },
      },
      required: ['baseId', 'variantId', 'patch'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_update_cast',
    description:
      'Update episode_meta.json (and episode_3d.json if present) cast[] for an episode so newly created/refined VRM characters are bound cleanly. Merges by id by default (set merge: false to replace the full cast).',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        cast: {
          type: 'array',
          description: 'Array of { id, label?, vrmFile, substitutions?: string[], wardrobeNotes?: string } entries. Record any VRoid catalogue outfit substitutions so the Supervisor accepts documented adaptations.',
          items: { type: 'object' },
        },
        merge: {
          type: 'boolean',
          description: 'Merge into existing cast by id (default true). Set false only to replace the entire cast.',
        },
      },
      required: ['slug', 'cast'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_set_sfx',
    description:
      'Set narrative SFX events on episode_meta.json (and episode_3d.json if present) using clip names from studio3d_list_sfx.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        sfx: {
          type: 'array',
          description: 'Array of { clip, atSec?, atWord?, vol? } events.',
          items: { type: 'object' },
        },
      },
      required: ['slug', 'sfx'],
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
    name: 'studio3d_shot_words',
    description:
      'Return indexed spoken words ([i@sec | f<frame>]) per cut (or across the entire episode / time window) so actor beats, camera beats, and dialogueSpans align to exact words.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        cutIds: { type: 'array', items: { type: 'string' }, description: 'Optional cut IDs filter.' },
        startSec: { type: 'number', description: 'Optional start time in seconds.' },
        endSec: { type: 'number', description: 'Optional end time in seconds.' },
      },
      required: ['slug'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_stage_shots',
    description:
      'Validate and save declarative staging cards (data/episodes-3d/<slug>/staging_cards.json) before writing episode_3d.json. Enforces non-vague acting verbs, shot-size/angle variety, and beats on cuts > 3s.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        cards: {
          type: 'array',
          description: 'Array of staging cards: [{ id, see, subject, room, cam, angle, people: [{ who, does }], beatsCount }].',
          items: { type: 'object' },
        },
      },
      required: ['slug', 'cards'],
      additionalProperties: false,
    },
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
        videoId: { type: 'string', description: 'Optional :8005 video ID.' },
        prepareVoice: { type: 'boolean', description: 'With videoId, import the selected proposal and prepare aligned audio through the 2D pipeline.' },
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
        interactions: {
          type: 'object',
          description: 'Optional per-room interaction contracts ({ [roomName]: { walkCorridors, handovers, graspables, seating, cameraZones } }) to reserve action zones before decor placement.',
        },
        frames: { type: 'integer', description: 'Physics simulation frames (default 270).' },
      },
      required: ['slug'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_plan_shots',
    description:
      'Mirrors 2D whatif_plan_shots: direct the word-anchored cut (fromWord, room, cam, angle, move, look, vfx), build plan.json + modular shots/C01..CN.json skeletons, and check 9:16/16:9 rhythm.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        mood: { type: 'string', description: 'Atmosphere mood: horror | tension | warm | quirky | mystery.' },
        time: { type: 'string', description: 'Time of day: day | dusk | night.' },
        defaultRoom: { type: 'string', description: 'Default room name for cuts.' },
        title: { type: 'string', description: 'Optional episode title.' },
        cast: { type: 'array', description: 'Optional cast list [{ id, label, vrmFile, substitutions?: string[] }].', items: { type: 'object' } },
        dialogueSpans: { type: 'array', description: 'Optional dialogue spans.', items: { type: 'object' } },
        shots: {
          type: 'array',
          description: 'Array of planned cuts: [{ id?, fromWord, room?, cam?: "establishing"|"wide"|"medium"|"close"|"deep"|"ots"|"pov"|"detail"|"top"|"phone", angle?, side?, view?: "front"|"reverse"|"profile"|"back"|"three_quarter", zone?, move?, look?, lighting?, foreground?, transition?, vfx?, label? }].',
          items: { type: 'object' },
        },
        roomInteractions: {
          type: 'object',
          description: 'Optional per-room interaction contracts ({ [roomName]: { walkCorridors, handovers, graspables, seating, cameraZones } }) saved into plan.json for studio3d_compile_rooms.',
        },
        append: { type: 'boolean', description: 'Append window to existing plan.json (default false).' },
        finalize: { type: 'boolean', description: 'Assemble episode_3d.json immediately (default true).' },
      },
      required: ['slug', 'shots'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_episode_pin',
    description:
      'Mirrors 2D whatif_episode_pin: return language/POV/narrator locks, DIRECTOR.md/staging readiness, resolved cast outfits/previews, and exact [word@sec] timings per planned cut.',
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
    name: 'studio3d_write_director',
    description:
      'Write data/episodes-3d/<slug>/DIRECTOR.md (>= 200 chars) defining rooms/kits, cast silhouettes/makeup, lighting mood, and pacing before authoring shots.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        content: { type: 'string', description: 'Markdown content (>= 200 chars).' },
      },
      required: ['slug', 'content'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_list_props',
    description:
      'List built-in Storytime prop_recipe presets (12 VRM-scale props) and custom saved recipes in data/props-3d/. Use { preset: "<name>", color?, accentColor?, scale? } in rooms or cut.pieces.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional keyword filter (name, category, description).' },
        source: { type: 'string', enum: ['all', 'builtin', 'custom'], description: 'Filter source (default "all").' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_save_prop',
    description:
      'Validate and save a reusable custom prop_recipe JSON into data/props-3d/<name>.json so it can be referenced by preset name in rooms and cut.pieces.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Prop preset slug (2-48 chars: a-z, 0-9, -, _).' },
        recipe: PROP_RECIPE_SCHEMA,
        description: { type: 'string', description: 'Optional short description.' },
        category: { type: 'string', description: 'Optional category label (default "custom").' },
      },
      required: ['name', 'recipe'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_preview_prop',
    description:
      'Validate a fallback procedural JSON prop recipe and render a 3-angle close-up sheet (3/4, front, top) on Modal GPU T4 before using asset:"prop_recipe" in rooms or cut.pieces.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        name: { type: 'string', description: 'Prop name (e.g. "golden_trophy").' },
        recipe: PROP_RECIPE_SCHEMA,
      },
      required: ['slug', 'name', 'recipe'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_edit_shot',
    description:
      'Mirrors 2D whatif_edit_shot: update a single modular cut in shots/<id>.json, reassemble episode_3d.json, and validate atomically (requires DIRECTOR.md >= 200 chars).',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        id: { type: 'string', description: 'Cut ID (e.g. "C01").' },
        cut: { type: 'object', description: `Cut definition. Supports per-cut colour grading via look/grade (${LOOK_GRADE_NAMES.join(' | ')}), cam: establishing|wide|medium|close|deep|ots|pov|detail|top|phone, view: front|reverse|profile|back|three_quarter, zone (room sub-zone/furniture id), foreground/fg (doorframe|plant|shoulder|lamp|curtain|chair|auto|none), transition (whip|flash|fade|glitch|blackout), phoneShot (full-frame smartphone chat/notif), and camera.focus ({type: "prop", id} | {type: "point", point: [x,y,z]} | {type: "handover"}) for object inserts only (never put a point focus on the framed actor). Use contact: {intention, atLocalSec} (or atSec/atWord) to request before/contact/after review frames.` },
      },
      required: ['slug', 'id', 'cut'],
      additionalProperties: false,
    },
  },
  {
    name: 'studio3d_undo_edit',
    description:
      'Undo the latest (or specified editId) studio3d_edit_shot change, restoring shots/<id>.json and episode_3d.json atomically.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        editId: { type: 'string', description: 'Optional editId returned by studio3d_edit_shot (defaults to latest).' },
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
    name: 'studio3d_preview_contact_sheet',
    description:
      'Render 3x2 (or 4x2) beat-aware contact sheets (6 frames per cut) for 1-6 cuts on Modal GPU T4, returning PNG paths + deterministic sightline & lighting telemetry.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        cutIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional cut IDs (1-6). Defaults to longest cuts >= 1.5s.',
        },
        framesPerCut: {
          type: 'integer',
          description: 'Frames per cut (4-8, default 6 for 3x2 grid).',
        },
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
        frames: { type: 'integer', description: 'Preview frame limit (0 = full duration).' },
        preview: { type: 'boolean', description: 'Export a working preview separate from the reviewed master.' },
      },
      required: ['slug'],
      additionalProperties: false,
    },
  },
];

async function handleTool(name, args = {}, requestId) {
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
    const roomPresets = fs.existsSync(ROOMS_LIB_DIR)
      ? fs.readdirSync(ROOMS_LIB_DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).sort()
      : ['classroom', 'bedroom'];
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
        roomPresets,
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

  if (name === 'studio3d_search_polypizza') {
    const res = await searchPolyPizza({ query: args.query, category: args.category, limit: args.limit });
    return { ok: true, ...res };
  }

  if (name === 'studio3d_get_polypizza') {
    const m = await getPolyPizzaModel(String(args.id || '').trim());
    return {
      ok: true,
      ...m,
      usage: `{ "id": "<piece id>", "kind": "glb", "model": "${m.id}", "height": <real height in m>, "pos": [x, <surface y>, z], "yaw": 0 }`,
      note: 'Native size is in arbitrary model units; set height OR length to the real-world size. pos is the centre of the base (put y on the table top).',
    };
  }

  if (name === 'studio3d_list_kits') {
    const kits = await listPolyforkKits({ query: args.query, limit: args.limit || 40 });
    return { ok: true, ...kits };
  }

  if (name === 'studio3d_get_kit') {
    return await getPolyforkKit(args.kitId);
  }

  if (name === 'studio3d_list_rooms') {
    const repairedPresets = seedRoomsLibrary(ROOMS_LIB_DIR);
    const files = fs.readdirSync(ROOMS_LIB_DIR).filter((f) => f.endsWith('.json')).sort();
    const rooms = files.map((f) => {
      const r = readJsonSafe(path.join(ROOMS_LIB_DIR, f), {});
      const roomName = r.name || f.replace(/\.json$/, '');
      const itemCount = (r.items || []).length;
      const issues = checkRoomRecipe(r);
      if (itemCount < MIN_ROOM_ITEMS) issues.push(`only ${itemCount} item(s) — not a usable set`);
      return {
        name: roomName,
        builtin: isPresetRoom(roomName),
        usable: issues.length === 0,
        ...(issues.length ? { issues: issues.slice(0, 4) } : {}),
        type: r.shell?.type || 'interior',
        ...(r.palette ? { palette: r.palette } : r.shell?.palette ? { palette: r.shell.palette } : {}),
        size: r.size || null,
        itemCount,
        description: r.description || '',
      };
    });
    rooms.sort((a, b) => Number(b.usable) - Number(a.usable) || a.name.localeCompare(b.name));
    return {
      ok: true,
      roomsLibDir: ROOMS_LIB_DIR,
      count: rooms.length,
      note: 'Only reuse rooms with usable: true. Built-in presets are read-only: adapt one by saving it under a NEW name with a deliberate room.palette.',
      ...(repairedPresets.length ? { repairedPresets } : {}),
      palettes: listRoomPalettes(),
      rooms,
    };
  }

  if (name === 'studio3d_save_room') {
    const recipe = args.recipe;
    if (!recipe || typeof recipe !== 'object' || !CLEAN_SLUG_RE.test(String(recipe.name || ''))) {
      throw new Error('recipe.name must be a valid lowercase slug');
    }
    if (isPresetRoom(recipe.name)) {
      throw new Error(`"${recipe.name}" is a read-only built-in preset. Save your adapted version under a new name (e.g. "${recipe.name}_<episode>") and use that name in plan.json.`);
    }
    const recipeIssues = checkRoomRecipe(recipe);
    const itemCount = Array.isArray(recipe.items) ? recipe.items.length : 0;
    if (itemCount < MIN_ROOM_ITEMS) {
      recipeIssues.push(`only ${itemCount} item(s): a reusable set needs at least ${MIN_ROOM_ITEMS} placed objects — start from studio3d_get_kit or a usable studio3d_list_rooms recipe instead of probing with a near-empty room`);
    }
    if (recipeIssues.length) throw new Error(formatRoomRecipeIssues(recipe.name, recipeIssues));
    fs.mkdirSync(ROOMS_LIB_DIR, { recursive: true });
    const dest = path.join(ROOMS_LIB_DIR, `${recipe.name}.json`);
    const prev = fs.existsSync(dest) ? readJsonSafe(dest, {}) : null;
    const prevUsable = prev && checkRoomRecipe(prev).length === 0 && (prev.items || []).length >= MIN_ROOM_ITEMS;
    if (prevUsable && args.overwrite !== true) {
      throw new Error(`Room "${recipe.name}" already exists (${(prev.items || []).length} items: ${String(prev.description || '').slice(0, 80)}). Rooms are shared across episodes: pick a new name, or pass overwrite: true only to replace YOUR OWN room from this episode.`);
    }
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `studio3d-validate-${recipe.name}-`));
    let compiled;
    try {
      fs.writeFileSync(path.join(tmpDir, 'rooms.json'), JSON.stringify([recipe], null, 2));
      const { stdout } = await execFileAsync(
        'node',
        [path.join(STUDIO_DIR, 'src', 'compile-episode-rooms.mjs'), '--episode-dir', tmpDir, '--frames', '10'],
        { cwd: STUDIO_DIR, timeout: 120000 }
      );
      compiled = JSON.parse(stdout.trim());
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    if (fs.existsSync(dest)) {
      const backupDir = path.join(ROOMS_LIB_DIR, '.backup');
      fs.mkdirSync(backupDir, { recursive: true });
      fs.copyFileSync(dest, path.join(backupDir, `${recipe.name}.${new Date().toISOString().replace(/[:.]/g, '-')}.json`));
    }
    fs.writeFileSync(dest, JSON.stringify(recipe, null, 2));
    return { ok: true, savedPath: dest, audit: compiled };
  }

  if (name === 'studio3d_inspect_room') {
    seedRoomsLibrary(ROOMS_LIB_DIR);
    const recipe = loadRoomRecipe(args.room, ROOMS_LIB_DIR);
    const rName = recipe.name;
    if (args.room && typeof args.room === 'object') {
      const inspectIssues = checkRoomRecipe(recipe);
      if (inspectIssues.length) throw new Error(formatRoomRecipeIssues(rName, inspectIssues));
    }
    const inspectDir = path.join(EPISODES_DIR, `_inspect_${rName}`);
    fs.mkdirSync(inspectDir, { recursive: true });
    fs.writeFileSync(path.join(inspectDir, 'rooms.json'), JSON.stringify([recipe], null, 2));
    const { stdout: compOut } = await execFileAsync(
      'node',
      [path.join(STUDIO_DIR, 'src', 'compile-episode-rooms.mjs'), '--episode-dir', inspectDir, '--frames', '10'],
      { cwd: STUDIO_DIR, timeout: 120000 }
    );
    const compiled = JSON.parse(compOut.trim());
    await buildEpisode(inspectDir, { inspector: true });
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

  if (name === 'studio3d_wardrobe_brief') {
    const catalog = await fetchWardrobeCatalog({ apiUrl: VROID_API, force: args.refresh === true });
    const maxLabels = Math.max(3, Math.min(40, Number(args.maxLabels || 14)));
    const brief = buildWardrobeBrief(catalog, { maxLabels });
    const wish = typeof args.wish === 'string' ? args.wish.trim() : '';
    const mapped = wish ? { wish, ...mapWishedOutfit(wish, catalog) } : null;
    return {
      ok: true,
      ...brief,
      ...(catalog.error ? { apiFallbackReason: catalog.error } : {}),
      ...(mapped ? { mapped } : {}),
    };
  }

  if (name === 'studio3d_vroid_catalog') {
    const category = args.category ? String(args.category).trim() : '';
    const q = (args.query ?? args.q) ? String(args.query ?? args.q).trim() : '';
    const gender = args.gender ? String(args.gender).trim() : '';
    const limit = Math.max(1, Math.min(200, Number(args.limit || 40)));
    const wardrobeCats = new Set(['tops', 'bottoms', 'onepiece', 'clothingSets']);

    if (category) {
      const qs = new URLSearchParams({ category, limit: String(limit) });
      if (q) qs.set('query', q);
      if (gender) qs.set('gender', gender);
      const data = await fetchJson(`${VROID_API}/api/catalog?${qs.toString()}`, {}, 15000);
      return {
        ok: true,
        category,
        total: data?.total ?? (data?.items?.length || 0),
        items: data?.items || [],
        ...(wardrobeCats.has(category) ? { wardrobeRules: WARDROBE_RULES } : {}),
      };
    }

    const cat = await fetchJson(`${VROID_API}/api/catalog`, {}, 15000);
    return {
      ok: true,
      categories: cat?.categories || {},
      skinToneSwatches: cat?.skinToneSwatches || [],
      hairColorSwatches: cat?.hairColorSwatches || [],
      wardrobeRules: WARDROBE_RULES,
    };
  }

  if (name === 'studio3d_list_characters') {
    const catPath = path.join(CHARS_DIR, 'catalog.json');
    const cat = readJsonSafe(catPath, { version: '1.0.0', characters: [] });
    const rawList = Array.isArray(cat.characters) ? cat.characters : [];
    const valid = [];
    const prunedMissing = [];
    const seenFiles = new Set();
    for (const c of rawList) {
      const f = normalizeVrmFile(c?.file);
      const fp = f ? resolveInside(CHARS_DIR, f) : null;
      if (fp && fs.existsSync(fp) && fs.statSync(fp).isFile()) {
        valid.push({ ...c, file: f });
        seenFiles.add(f);
      } else if (c?.file || c?.id) {
        prunedMissing.push(c.file || c.id);
      }
    }
    if (fs.existsSync(CHARS_DIR)) {
      for (const f of fs.readdirSync(CHARS_DIR).filter((x) => x.endsWith('.vrm')).sort()) {
        if (!seenFiles.has(f)) {
          valid.push({ id: f.replace(/\.vrm$/i, ''), file: f, label: f.replace(/\.vrm$/i, '') });
          seenFiles.add(f);
        }
      }
    }
    if (prunedMissing.length) {
      try {
        fs.mkdirSync(CHARS_DIR, { recursive: true });
        fs.writeFileSync(catPath, JSON.stringify({ ...cat, characters: valid }, null, 2));
      } catch {}
    }
    const compact = [...valid].reverse().map((c) => ({
      id: c.id,
      label: c.label || c.id,
      file: c.file,
      gender: c.recipe?.gender || c.resolvedState?.gender || c.gender || null,
      description: c.description || null,
      top: c.resolvedState?.outfit?.activeSlots?.tops || c.recipe?.outfit?.clothingSet || null,
      hair: c.recipe?.hair?.hairSet || c.resolvedState?.hair?.hairSet || null,
      facialHair: c.recipe?.face?.facialHair || null,
      previewPortraitPath: c.previewPortraitPath || null,
    }));
    return { ok: true, charsDir: CHARS_DIR, total: compact.length, prunedMissing, characters: compact };
  }

  if (name === 'studio3d_create_character') {
    const id = String(args.id || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(id)) throw new Error(`Invalid character id: ${id}`);
    const { recipe, normalized: recipeNormalized } = normalizeVroidRecipe(args.recipe || {});
    delete recipe.outlineWidth;
    if (recipe.schemaVersion === undefined && (recipe.face?.sculpt || recipe.face?.aging || recipe.face?.facialHair)) {
      recipe.schemaVersion = 2;
    }
    recipe.style = {
      outlineWidth: 1.0,
      shadeStrength: 1.05,
      rimMultiplier: 0.95,
      ...(recipe.style || {}),
    };

    const faceWarnings = [];
    if (!recipe.hair?.hairSet && !recipe.hair?.slots) {
      faceWarnings.push('Missing recipe.hair.hairSet — pick an explicit hairstyle ID from studio3d_wardrobe_brief / studio3d_vroid_catalog (category: "hairSets") using the exact key hair.hairSet so characters do not all default to hairset-n00-002 / hairset-n00-001.');
    }
    if (!recipe.face || (!recipe.face.faceSet && !recipe.face.iris && !recipe.face.eyebrow && !recipe.face.eyeTint)) {
      faceWarnings.push('Missing recipe.face customization (faceSet, iris, eyeTint, eyebrow, mouth) — use studio3d_vroid_catalog so faces do not look identical.');
    }
    if (!recipe.morphs || Object.keys(recipe.morphs).length === 0) {
      faceWarnings.push('Missing recipe.morphs — add facial shape morphs (e.g. eyeSize, chinOutline, noseHeight, mouthWidth) from studio3d_vroid_catalog.');
    }

    const created = await fetchJson(`${VROID_API}/api/characters`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: id, formats: ['vrm'], previews: true, recipe }),
    }, 120000);
    const resolvedHair = created.resolvedState?.hair?.hairSet || null;
    if (recipe.hair?.hairSet && resolvedHair && resolvedHair !== recipe.hair.hairSet) {
      faceWarnings.push(`HAIR_NOT_APPLIED: requested hair.hairSet "${recipe.hair.hairSet}" but :8787 resolved "${resolvedHair}" — check valid IDs in studio3d_vroid_catalog({ category: "hairSets" }).`);
    }
    const charId = created.id || created.character_id;
    const rawVrmUrl = created.urls?.vrm || created.vrm_url || `/api/characters/${charId}/download.vrm`;
    const vrmUrl = rawVrmUrl.startsWith('http') ? rawVrmUrl : `${VROID_API}${rawVrmUrl}`;
    const buf = await fetchBuffer(vrmUrl, 120000);
    fs.mkdirSync(CHARS_DIR, { recursive: true });
    const fileName = `${id}.vrm`;
    const destPath = path.join(CHARS_DIR, fileName);
    fs.writeFileSync(destPath, buf);

    const catPath = path.join(CHARS_DIR, 'catalog.json');
    const cat = readJsonSafe(catPath, { version: '1.0.0', characters: [] });

    const resolvedTop = created.resolvedState?.outfit?.activeSlots?.tops || null;
    const resolvedSet = created.resolvedState?.outfit?.clothingSet || recipe.outfit?.clothingSet || null;
    for (const other of (cat.characters || [])) {
      if (other.id === id) continue;
      const otherTop = other.resolvedState?.outfit?.activeSlots?.tops || null;
      const otherSet = other.resolvedState?.outfit?.clothingSet || other.recipe?.outfit?.clothingSet || null;
      if ((resolvedTop && otherTop && resolvedTop === otherTop) || (resolvedSet && otherSet && resolvedSet === otherSet)) {
        faceWarnings.push(`CLONED_OUTFIT: shares "${resolvedTop || resolvedSet}" with existing character "${other.id}" — vary clothingSet/tops so cast members look distinct.`);
        break;
      }
    }

    const previewsDir = path.join(CHARS_DIR, 'previews');
    let previewFullPath = null;
    let previewPortraitPath = null;
    let previewFacePath = null;
    let previewFace34Path = null;
    try {
      fs.mkdirSync(previewsDir, { recursive: true });
      const rawFull = created.urls?.previewFull || `/api/characters/${charId}/preview_full.png`;
      const rawPort = created.urls?.previewPortrait || `/api/characters/${charId}/preview_portrait.png`;
      const fullBuf = await fetchBuffer(rawFull.startsWith('http') ? rawFull : `${VROID_API}${rawFull}`, 30000);
      previewFullPath = path.join(previewsDir, `${id}_full.png`);
      fs.writeFileSync(previewFullPath, fullBuf);
      const portBuf = await fetchBuffer(rawPort.startsWith('http') ? rawPort : `${VROID_API}${rawPort}`, 30000);
      previewPortraitPath = path.join(previewsDir, `${id}_portrait.png`);
      fs.writeFileSync(previewPortraitPath, portBuf);
      try {
        const faceBuf = await fetchBuffer(`${VROID_API}/api/characters/${charId}/preview_face.png`, 20000);
        previewFacePath = path.join(previewsDir, `${id}_face.png`);
        fs.writeFileSync(previewFacePath, faceBuf);
      } catch {}
      try {
        const face34Buf = await fetchBuffer(`${VROID_API}/api/characters/${charId}/preview_face_34.png`, 20000);
        previewFace34Path = path.join(previewsDir, `${id}_face_34.png`);
        fs.writeFileSync(previewFace34Path, face34Buf);
      } catch {}
    } catch {}

    const substitutions = extractCastSubstitutions(args);
    const entry = {
      id,
      file: fileName,
      label: args.label || id,
      gender: recipe.gender || 'fem',
      sourceCharId: charId,
      source: `${VROID_API}/api/characters/${charId}`,
      recipe,
      resolvedState: created.resolvedState || null,
      previewFullPath,
      previewPortraitPath,
      previewFacePath,
      previewFace34Path,
      description: args.description || `Generated via :8787 (${charId}), native MToon outline.`,
      ...(substitutions.length ? { substitutions } : {}),
    };
    cat.characters = [...(cat.characters || []).filter((c) => c.id !== id), entry];
    fs.writeFileSync(catPath, JSON.stringify(cat, null, 2));
    return {
      ok: true,
      id,
      file: fileName,
      bytes: buf.length,
      path: destPath,
      sourceCharId: charId,
      previewFullPath,
      previewPortraitPath,
      previewFacePath,
      previewFace34Path,
      resolvedOutfit: created.resolvedState?.outfit?.activeSlots || null,
      resolvedHair,
      ...(recipeNormalized.length ? { recipeNormalized } : {}),
      ...(substitutions.length ? { substitutions } : {}),
      faceCustomizationWarnings: faceWarnings,
      apiResponse: created,
    };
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

    const { recipe: cleanBaseRecipe } = normalizeVroidRecipe(baseRecipe);
    const { recipe: cleanPatch, normalized: patchNormalized } = normalizeVroidRecipe(args.patch || {});
    if (cleanPatch?.outfit?.clothingSet && cleanBaseRecipe.outfit) {
      for (const slot of ['tops', 'bottoms', 'onepiece']) {
        if (cleanPatch.outfit[slot] === undefined) delete cleanBaseRecipe.outfit[slot];
      }
    }
    const { recipe: mergedRecipe } = normalizeVroidRecipe(deepMerge(cleanBaseRecipe, cleanPatch));
    delete mergedRecipe.outlineWidth;
    if (mergedRecipe.schemaVersion === undefined && (mergedRecipe.face?.sculpt || mergedRecipe.face?.aging || mergedRecipe.face?.facialHair)) {
      mergedRecipe.schemaVersion = 2;
    }
    mergedRecipe.style = {
      outlineWidth: 1.0,
      shadeStrength: 1.05,
      rimMultiplier: 0.95,
      ...(mergedRecipe.style || {}),
    };
    const created = await fetchJson(`${VROID_API}/api/characters`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: variantId, formats: ['vrm'], previews: true, recipe: mergedRecipe }),
    }, 120000);
    const resolvedHair = created.resolvedState?.hair?.hairSet || null;
    const hairWarnings = [];
    if (mergedRecipe.hair?.hairSet && resolvedHair && resolvedHair !== mergedRecipe.hair.hairSet) {
      hairWarnings.push(`HAIR_NOT_APPLIED: requested hair.hairSet "${mergedRecipe.hair.hairSet}" but :8787 resolved "${resolvedHair}" — check valid IDs in studio3d_vroid_catalog({ category: "hairSets" }).`);
    }
    const charId = created.id || created.character_id;
    const rawVrmUrl = created.urls?.vrm || created.vrm_url || `/api/characters/${charId}/download.vrm`;
    const vrmUrl = rawVrmUrl.startsWith('http') ? rawVrmUrl : `${VROID_API}${rawVrmUrl}`;
    const buf = await fetchBuffer(vrmUrl, 120000);
    const fileName = `${variantId}.vrm`;
    const destPath = path.join(CHARS_DIR, fileName);
    fs.writeFileSync(destPath, buf);

    const previewsDir = path.join(CHARS_DIR, 'previews');
    let previewFullPath = null;
    let previewPortraitPath = null;
    let previewFacePath = null;
    let previewFace34Path = null;
    try {
      fs.mkdirSync(previewsDir, { recursive: true });
      const rawFull = created.urls?.previewFull || `/api/characters/${charId}/preview_full.png`;
      const rawPort = created.urls?.previewPortrait || `/api/characters/${charId}/preview_portrait.png`;
      const fullBuf = await fetchBuffer(rawFull.startsWith('http') ? rawFull : `${VROID_API}${rawFull}`, 30000);
      previewFullPath = path.join(previewsDir, `${variantId}_full.png`);
      fs.writeFileSync(previewFullPath, fullBuf);
      const portBuf = await fetchBuffer(rawPort.startsWith('http') ? rawPort : `${VROID_API}${rawPort}`, 30000);
      previewPortraitPath = path.join(previewsDir, `${variantId}_portrait.png`);
      fs.writeFileSync(previewPortraitPath, portBuf);
      try {
        const faceBuf = await fetchBuffer(`${VROID_API}/api/characters/${charId}/preview_face.png`, 20000);
        previewFacePath = path.join(previewsDir, `${variantId}_face.png`);
        fs.writeFileSync(previewFacePath, faceBuf);
      } catch {}
      try {
        const face34Buf = await fetchBuffer(`${VROID_API}/api/characters/${charId}/preview_face_34.png`, 20000);
        previewFace34Path = path.join(previewsDir, `${variantId}_face_34.png`);
        fs.writeFileSync(previewFace34Path, face34Buf);
      } catch {}
    } catch {}

    const substitutions = extractCastSubstitutions(args, baseEntry);
    const entry = {
      id: variantId,
      baseId,
      file: fileName,
      label: args.label || `${baseEntry.label || baseId} (${variantId})`,
      gender: mergedRecipe.gender || baseEntry.gender || 'fem',
      sourceCharId: charId,
      source: `${VROID_API}/api/characters/${charId}`,
      recipe: mergedRecipe,
      resolvedState: created.resolvedState || null,
      previewFullPath,
      previewPortraitPath,
      previewFacePath,
      previewFace34Path,
      description: `Variant of ${baseId} via :8787 (${charId})`,
      ...(substitutions.length ? { substitutions } : {}),
    };
    cat.characters = [...(cat.characters || []).filter((c) => c.id !== variantId), entry];
    fs.writeFileSync(catPath, JSON.stringify(cat, null, 2));
    return {
      ok: true,
      baseId,
      variantId,
      file: fileName,
      bytes: buf.length,
      path: destPath,
      sourceCharId: charId,
      previewFullPath,
      previewPortraitPath,
      previewFacePath,
      previewFace34Path,
      resolvedOutfit: created.resolvedState?.outfit?.activeSlots || null,
      resolvedHair,
      ...(patchNormalized.length ? { recipeNormalized: patchNormalized } : {}),
      ...(hairWarnings.length ? { hairWarnings } : {}),
      ...(substitutions.length ? { substitutions } : {}),
    };
  }

  if (name === 'studio3d_update_cast') {
    const slug = String(args.slug || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(slug)) throw new Error(`Invalid episode slug: ${slug}`);
    const epDir = path.join(EPISODES_DIR, slug);
    if (!fs.existsSync(epDir)) throw new Error(`Episode "${slug}" not found`);
    const rawCast = Array.isArray(args.cast) ? args.cast : [];
    if (!rawCast.length) throw new Error('cast array must be non-empty');
    const charsCatalog = readJsonSafe(path.join(CHARS_DIR, 'catalog.json'), { characters: [] });
    const charByFile = new Map((charsCatalog.characters || []).map((x) => [x.file, x]));
    const seenIds = new Set();
    const cleanCast = [];
    for (const c of rawCast) {
      const id = String(c?.id || '').trim();
      const vf = normalizeVrmFile(c?.vrmFile || c?.vrm);
      if (!id || !vf) throw new Error(`Invalid cast entry: ${JSON.stringify(c)}`);
      if (seenIds.has(id)) throw new Error(`Duplicate cast id: ${id}`);
      const vp = resolveInside(CHARS_DIR, vf);
      if (!vp || !fs.existsSync(vp) || !fs.statSync(vp).isFile()) {
        throw new Error(`VRM file not found: ${vf}`);
      }
      seenIds.add(id);
      const hasExplicitSubs = c.substitutions !== undefined || c.outfitSubstitutions !== undefined || c.wardrobeNotes !== undefined;
      const charEntry = charByFile.get(vf);
      const subs = hasExplicitSubs
        ? extractCastSubstitutions(c)
        : extractCastSubstitutions(charEntry);
      cleanCast.push({
        id,
        label: c.label ? String(c.label) : id,
        vrmFile: vf,
        ...(subs.length ? { substitutions: subs } : {}),
      });
    }
    const epMetaPath = path.join(epDir, 'episode_meta.json');
    const epMeta = readJsonSafe(epMetaPath, { slug });
    const shouldMerge = args.merge !== false;
    let finalCast = cleanCast;
    if (shouldMerge && Array.isArray(epMeta?.cast) && epMeta.cast.length) {
      const mergedMap = new Map();
      for (const prev of epMeta.cast) {
        if (prev?.id && prev?.vrmFile) mergedMap.set(prev.id, prev);
      }
      for (const next of cleanCast) {
        const prev = mergedMap.get(next.id);
        const keepPrevSubs = prev && prev.vrmFile === next.vrmFile && !next.substitutions?.length && prev.substitutions?.length;
        mergedMap.set(next.id, keepPrevSubs ? { ...next, substitutions: prev.substitutions } : next);
      }
      finalCast = [...mergedMap.values()];
    }
    fs.writeFileSync(epMetaPath, JSON.stringify({ ...epMeta, slug, cast: finalCast }, null, 2));
    const epPath = path.join(epDir, 'episode_3d.json');
    if (fs.existsSync(epPath)) {
      const ep = readJsonSafe(epPath, null);
      if (ep) fs.writeFileSync(epPath, JSON.stringify({ ...ep, cast: finalCast }, null, 2));
    }
    const wardrobeCatalog = await fetchWardrobeCatalog({ apiUrl: VROID_API });
    const wardrobe = checkEpisodeWardrobe(epDir, { charsDir: CHARS_DIR, catalog: wardrobeCatalog });
    return {
      ok: true,
      slug,
      merged: shouldMerge,
      cast: finalCast,
      ...(wardrobe.warnings.length ? { wardrobeWarnings: wardrobe.warnings } : {}),
    };
  }

  if (name === 'studio3d_set_sfx') {
    const slug = String(args.slug || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(slug)) throw new Error(`Invalid episode slug: ${slug}`);
    const epDir = path.join(EPISODES_DIR, slug);
    if (!fs.existsSync(epDir)) throw new Error(`Episode "${slug}" not found`);
    const rawSfx = Array.isArray(args.sfx) ? args.sfx : [];
    const words = readJsonSafe(path.join(epDir, 'words.json'), []);
    const cleanSfx = rawSfx.map((ev, idx) => {
      const clip = String(ev?.clip || '').trim();
      if (!clip) throw new Error(`sfx[${idx}]: clip is required`);
      let atSec = Number(ev?.atSec);
      if (!Number.isFinite(atSec) && ev?.atWord !== undefined) {
        const wi = Math.max(0, Math.min(words.length - 1, Math.trunc(Number(ev.atWord))));
        atSec = Number(words[wi]?.s ?? 0);
      }
      if (!Number.isFinite(atSec) || atSec < 0) {
        throw new Error(`sfx[${idx}]: valid atSec or atWord is required`);
      }
      const volRaw = ev?.vol !== undefined ? Number(ev.vol) : 0.35;
      const vol = Math.max(0.02, Math.min(1.0, Number.isFinite(volRaw) ? volRaw : 0.35));
      return {
        clip,
        atSec: +atSec.toFixed(3),
        ...(ev?.atWord !== undefined ? { atWord: Math.trunc(Number(ev.atWord)) } : {}),
        vol: +vol.toFixed(2),
      };
    });
    const epMetaPath = path.join(epDir, 'episode_meta.json');
    const epMeta = readJsonSafe(epMetaPath, { slug });
    fs.writeFileSync(epMetaPath, JSON.stringify({ ...epMeta, slug, sfx: cleanSfx }, null, 2));
    const epPath = path.join(epDir, 'episode_3d.json');
    let audioQa = null;
    if (fs.existsSync(epPath)) {
      const ep = readJsonSafe(epPath, null);
      if (ep) {
        const updatedEp = { ...ep, sfx: cleanSfx };
        fs.writeFileSync(epPath, JSON.stringify(updatedEp, null, 2));
        const scenesCompiled = readJsonSafe(path.join(epDir, 'scenes_compiled.json'), {});
        audioQa = auditAudioDensity(updatedEp, { words, scenes: scenesCompiled });
      }
    }
    return { ok: true, slug, count: cleanSfx.length, sfx: cleanSfx, ...(audioQa ? { audioQa } : {}) };
  }

  if (name === 'studio3d_list_gestures') {
    const files = fs.existsSync(GESTURES_DIR)
      ? fs.readdirSync(GESTURES_DIR).filter((f) => f.endsWith('.vrma')).sort()
      : [];
    return {
      ok: true,
      gesturesDir: GESTURES_DIR,
      gestures: files.map((f) => {
        const id = f.replace(/\.vrma$/, '');
        const policy = getGesturePolicy(id);
        return {
          id,
          file: f,
          bytes: fs.statSync(path.join(GESTURES_DIR, f)).size,
          mode: policy.mode,
          defaultLoop: policy.defaultLoop,
          fullBodyRecommended: !!policy.fullBodyRecommended,
        };
      }),
    };
  }

  if (name === 'studio3d_create_gesture') {
    const spec = args.spec && typeof args.spec === 'object'
      ? args.spec
      : {
          name: args.name,
          duration: args.duration,
          loop: args.loop,
          tracks: args.tracks || args.keyframes,
        };
    const { stdout } = await execFileAsync(
      'node',
      [path.join(STUDIO_DIR, 'src', 'create-gesture.mjs'), '--spec', JSON.stringify(spec)],
      { cwd: STUDIO_DIR, timeout: 30000 }
    );
    return JSON.parse(stdout.trim());
  }

  if (name === 'studio3d_list_sfx') {
    const dirSet = new Set();
    if (process.env.WHATIF_SFX_LIB_DIR && fs.existsSync(process.env.WHATIF_SFX_LIB_DIR)) {
      dirSet.add(path.resolve(process.env.WHATIF_SFX_LIB_DIR));
    }
    if (process.env.WHATIF_SKILL_DIR) {
      const skillSfx = path.join(process.env.WHATIF_SKILL_DIR, 'studio', 'library', 'sfx');
      if (fs.existsSync(skillSfx)) dirSet.add(path.resolve(skillSfx));
    }
    const siblingSkillSfx = path.join(path.dirname(REPO_ROOT), 'what-if-animation', 'studio', 'library', 'sfx');
    if (fs.existsSync(siblingSkillSfx)) dirSet.add(path.resolve(siblingSkillSfx));
    for (const root of [DATA_DIR, path.join(REPO_ROOT, 'data')]) {
      const libDir = path.join(root, 'library', 'sfx');
      if (fs.existsSync(libDir)) dirSet.add(path.resolve(libDir));
      const projsDir = path.join(root, 'projects');
      if (fs.existsSync(projsDir)) {
        for (const proj of fs.readdirSync(projsDir).sort()) {
          const pSfx = path.join(projsDir, proj, 'library', 'sfx');
          if (fs.existsSync(pSfx)) dirSet.add(path.resolve(pSfx));
        }
      }
    }
    const seen = new Map();
    for (const d of dirSet) {
      for (const f of fs.readdirSync(d).filter((x) => /\.(mp3|wav|ogg|flac)$/i.test(x)).sort()) {
        const clip = f.replace(/-[0-9a-f]{6,}\.(mp3|wav|ogg|flac)$/i, '').replace(/\.(mp3|wav|ogg|flac)$/i, '');
        if (!seen.has(clip)) seen.set(clip, { clip, file: f, dir: d });
      }
    }
    return { ok: true, count: seen.size, clips: [...seen.values()] };
  }

  if (name === 'studio3d_shot_words') {
    const slug = String(args.slug || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(slug)) throw new Error(`Invalid episode slug: ${slug}`);
    const epDir = path.join(EPISODES_DIR, slug);
    const words = readJsonSafe(path.join(epDir, 'words.json'), []);
    const ep = readJsonSafe(path.join(epDir, 'episode_3d.json'), null);
    const fps = ep?.fps || 30;
    const fmt = (w, i) => `[${i}@${Number(w.s).toFixed(2)}s|f${Math.round(Number(w.s) * fps)}] ${w.w}${w.p || ''}`;
    const hasStart = Number.isFinite(Number(args.startSec));
    const hasEnd = Number.isFinite(Number(args.endSec));
    const wStart = hasStart ? Number(args.startSec) : -Infinity;
    const wEnd = hasEnd ? Number(args.endSec) : Infinity;

    if (!ep || !Array.isArray(ep.cuts) || !ep.cuts.length || hasStart || hasEnd) {
      const filtered = [];
      words.forEach((w, i) => {
        const mid = (Number(w.s) + Number(w.e)) * 0.5;
        if (mid >= wStart && mid <= wEnd) filtered.push(fmt(w, i));
      });
      return {
        ok: true,
        slug,
        totalWords: words.length,
        words: filtered.join(' '),
      };
    }

    const filterIds = Array.isArray(args.cutIds) && args.cutIds.length ? new Set(args.cutIds) : null;
    const byCut = [];
    for (const c of ep.cuts) {
      if (filterIds && !filterIds.has(c.id)) continue;
      const inCut = [];
      words.forEach((w, i) => {
        const mid = (Number(w.s) + Number(w.e)) * 0.5;
        if (mid >= c.startSec && mid <= c.endSec) inCut.push(fmt(w, i));
      });
      byCut.push({
        id: c.id,
        startSec: c.startSec,
        endSec: c.endSec,
        durationSec: +(c.endSec - c.startSec).toFixed(2),
        words: inCut.join(' '),
      });
    }
    return { ok: true, slug, totalWords: words.length, cuts: byCut };
  }

  if (name === 'studio3d_stage_shots') {
    const slug = String(args.slug || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(slug)) throw new Error(`Invalid episode slug: ${slug}`);
    const epDir = path.join(EPISODES_DIR, slug);
    fs.mkdirSync(epDir, { recursive: true });
    const cards = Array.isArray(args.cards) ? args.cards : [];
    if (!cards.length) throw new Error('cards[] must be a non-empty array');

    const VAGUE_START = /^(reagit|reagissent|regarde|ecoute|attend|reste|parle|discute|observe|se tient|est la|est debout|est assise?|reacts?|looks?|listens?|stands?|waits?|talks?|watches|idle|rien|statique)\b/;
    const isVagueDoes = (raw) => {
      const s = String(raw || '').trim();
      if (s.length < 6) return true;
      const n = s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
      return VAGUE_START.test(n) && n.split(' ').length <= 4;
    };
    const VALID_STAGE_CAMS = new Set(['establishing', 'wide', 'medium', 'close', 'deep', 'ots', 'pov', 'detail', 'top', 'phone']);
    const VALID_STAGE_ANGLES = new Set(['low', 'level', 'high']);
    const VALID_STAGE_VIEWS = new Set(['front', 'reverse', 'profile', 'back', 'three_quarter']);
    const issues = [];
    const doesCount = new Map();
    let totalPeopleSlots = 0;

    for (let i = 0; i < cards.length; i++) {
      const c = cards[i];
      if (!c.id || !c.see || !c.subject) {
        issues.push(`${c.id || `#${i + 1}`}: missing id, see, or subject`);
      } else if (String(c.see).trim().length < 25) {
        issues.push(`${c.id}: see is too short (${String(c.see).trim().length} chars, >= 25 required): write a concrete visual description of what appears on screen`);
      }
      if (c.cam !== undefined && !VALID_STAGE_CAMS.has(String(c.cam))) {
        issues.push(`${c.id}: invalid cam "${c.cam}" (valid: establishing|wide|medium|close|deep|ots|pov|detail|top|phone)`);
      }
      if (c.angle !== undefined && !VALID_STAGE_ANGLES.has(String(c.angle))) {
        issues.push(`${c.id}: invalid angle "${c.angle}" (valid: low|level|high; never "eye" or "side")`);
      }
      if (c.view !== undefined && !VALID_STAGE_VIEWS.has(String(c.view))) {
        issues.push(`${c.id}: invalid view "${c.view}" (valid: front|reverse|profile|back|three_quarter)`);
      }
      if (i > 0) {
        const prev = cards[i - 1];
        if (c.cam && prev.cam && c.cam === prev.cam && (c.angle || 'level') === (prev.angle || 'level') && c.room === prev.room) {
          issues.push(`${c.id}: consecutive identical cam+angle (${c.cam}/${c.angle || 'level'}) in same room "${c.room}"`);
        }
      }
      if ((c.durationSec || 0) > 2.0 && (c.beatsCount || 0) < 1) {
        issues.push(`${c.id}: duration ${c.durationSec}s > 2.0s requires beatsCount >= 1`);
      }
      for (const p of (c.people || [])) {
        totalPeopleSlots++;
        const d = String(p.does || '').trim();
        if (isVagueDoes(d)) {
          issues.push(`${c.id} (${p.who || 'actor'}): vague or missing 'does' verb ("${d}") — describe concrete physical action`);
        }
        const key = `${p.who || 'actor'}::${d.toLowerCase()}`;
        doesCount.set(key, (doesCount.get(key) || 0) + 1);
      }
    }

    if (cards.length >= 4 && cards.every((c) => (c.angle || 'level') === 'level')) {
      issues.push('Flat camera height: vary angle across cuts (low / high / level) instead of keeping every cut at level');
    }

    if (cards.length >= 5) {
      const camHist = new Map();
      for (const c of cards) {
        const cam = String(c.cam || 'medium').toLowerCase();
        camHist.set(cam, (camHist.get(cam) || 0) + 1);
      }
      const estCnt = camHist.get('establishing') || 0;
      if (estCnt / cards.length > 0.5) {
        issues.push(`ESTABLISHING_OVERUSE: ${estCnt}/${cards.length} staging cards use "establishing" (>50%) — diversify with wide/medium/close/ots`);
      }
      for (const [cam, cnt] of camHist.entries()) {
        if (cam !== 'establishing' && cnt / cards.length > 0.7) {
          issues.push(`FRAMING_MONOTONY: ${cnt}/${cards.length} staging cards use "${cam}" (>70%) — vary shot sizes`);
        }
      }
    }

    if (totalPeopleSlots >= 6) {
      for (const [k, cnt] of doesCount.entries()) {
        if (cnt > Math.ceil(totalPeopleSlots / 3)) {
          issues.push(`Monotony: "${k}" repeated ${cnt}/${totalPeopleSlots} times (> 1/3)`);
        }
      }
    }

    const outPath = path.join(epDir, 'staging_cards.json');
    const prevStaging = readJsonSafe(outPath, null);
    if (issues.length > 0 && prevStaging?.cards?.length > 0 && (prevStaging?.issues || []).length === 0) {
      return { ok: false, path: outPath, preservedPreviousValid: true, cardsCount: cards.length, issues };
    }
    fs.writeFileSync(outPath, JSON.stringify({ slug, cards, issues, savedAt: new Date().toISOString() }, null, 2));
    return { ok: issues.length === 0, path: outPath, cardsCount: cards.length, issues };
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
    let title = args.title;
    let aspect = args.aspect;
    let script = args.script || '';
    let source = null;

    if (args.fromProject) {
      const projectSlug = String(args.fromProject).trim().toLowerCase();
      if (!CLEAN_SLUG_RE.test(projectSlug)) throw new Error(`Invalid 2D project slug: ${projectSlug}`);
      const projectRoots = [
        path.join(PROJECTS_2D_DIR, projectSlug),
        path.join(DATA_DIR, projectSlug, 'projet'),
        path.join(REPO_ROOT, 'data', 'projects', projectSlug),
        path.join(REPO_ROOT, 'data', projectSlug, 'projet'),
      ];
      const episodeIn = (root) => path.join(root, 'src', 'episodes', projectSlug);
      const projRoot = projectRoots.find((root) => fs.existsSync(path.join(episodeIn(root), 'words.json')));
      if (!projRoot) throw new Error(`words.json not found for 2D project "${projectSlug}"`);
      const sourceEpisodeDir = episodeIn(projRoot);
      const srcWords = path.join(sourceEpisodeDir, 'words.json');
      const srcAudio = path.join(projRoot, 'public', projectSlug, 'voice.wav');
      if (!fs.existsSync(srcAudio)) throw new Error(`voice.wav not found in ${srcAudio}`);
      const sourceEpisode = readJsonSafe(path.join(sourceEpisodeDir, 'episode.json'), {});
      const timeline = readJsonSafe(path.join(sourceEpisodeDir, 'timeline.json'), {});
      source = sourceEpisode.source || null;
      const timelineDuration = timeline.fps > 0 && timeline.total > 0 ? timeline.total / timeline.fps : null;
      const allWords = JSON.parse(fs.readFileSync(srcWords, 'utf8'));
      const maxSec = args.maxSec == null ? Infinity : Number(args.maxSec);
      if (args.maxSec != null && (!Number.isFinite(maxSec) || maxSec <= 0)) {
        throw new Error('maxSec must be a positive finite number');
      }
      const sourceDuration = timelineDuration ?? (allWords.length ? allWords.at(-1).e + 0.3 : 18.0);
      durationSec = Math.min(maxSec, sourceDuration);
      words = allWords.filter((w) => w.s < durationSec).map((w) => ({ ...w, e: Math.min(w.e, durationSec) }));
      lang = args.lang || sourceEpisode.lang || lang;
      title ||= timeline.title;
      aspect ||= sourceEpisode.aspect;
      fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify(words, null, 2));

      audioPath = path.join(epDir, 'audio.wav');
      if (maxSec < sourceDuration) {
        await execFileAsync('ffmpeg', ['-y', '-v', 'error', '-i', srcAudio, '-t', String(maxSec), '-c:a', 'pcm_s16le', audioPath]);
      } else {
        fs.copyFileSync(srcAudio, audioPath);
      }
      script = sourceEpisode.script || words.map((w) => `${w.w}${w.p || ''}`).join(' ');
      if (timelineDuration) fs.copyFileSync(path.join(sourceEpisodeDir, 'timeline.json'), path.join(epDir, 'source_timeline.json'));
    } else if (args.videoId) {
      const video = await fetchJson(`${NOUVEAU_API}/api/videos/${encodeURIComponent(args.videoId)}`);
      const info = { ok: true, title: video.title, video };
      fs.writeFileSync(path.join(epDir, 'source_nouveau.json'), JSON.stringify(info, null, 2));
      title ||= video.title;
      if (args.prepareVoice) {
        const prepared = await prepareNouveauVoice(slug, args.videoId, epDir, lang, aspect || '9:16');
        const sourceEpisode = prepared.sourceEpisode;
        source = sourceEpisode.source || null;
        lang = sourceEpisode.lang || lang;
        script = sourceEpisode.script || script;
        words = prepared.words;
        audioPath = prepared.audioPath;
        durationSec = prepared.durationSec;
      } else {
        script = video.translation_text || video.proposal || script;
      }
      fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify(words, null, 2));
    } else {
      fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify([], null, 2));
    }

    const meta = {
      slug,
      title: title || slug,
      lang,
      aspect: aspect || '9:16',
      durationSec,
      wordCount: words.length,
      hasAudio: !!audioPath,
      videoId: args.videoId || null,
      fromProject: args.fromProject || null,
      script,
      source,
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
    if (args.interactions && typeof args.interactions === 'object') {
      fs.writeFileSync(path.join(epDir, 'interactions.json'), JSON.stringify(args.interactions, null, 2));
    }
    const cliArgs = [path.join(STUDIO_DIR, 'src', 'compile-episode-rooms.mjs'), '--episode-dir', epDir];
    if (args.frames) cliArgs.push('--frames', String(args.frames));
    const { stdout } = await execFileAsync('node', cliArgs, { cwd: STUDIO_DIR, timeout: 120000 });
    const bundlePath = await buildEpisode(epDir);
    const wardrobeCatalog = await fetchWardrobeCatalog({ apiUrl: VROID_API });
    const wardrobe = checkEpisodeWardrobe(epDir, { charsDir: CHARS_DIR, catalog: wardrobeCatalog });
    return {
      ...JSON.parse(stdout.trim()),
      bundlePath,
      previewPath: `/preview/${slug}/`,
      ...(wardrobe.warnings.length ? { wardrobeWarnings: wardrobe.warnings } : {}),
    };
  }

  if (name === 'studio3d_plan_shots') {
    const slug = String(args.slug || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(slug)) throw new Error(`Invalid episode slug: ${slug}`);
    const epDir = path.join(EPISODES_DIR, slug);
    return planEpisodeShots(epDir, args);
  }

  if (name === 'studio3d_episode_pin') {
    const slug = String(args.slug || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(slug)) throw new Error(`Invalid episode slug: ${slug}`);
    const epDir = path.join(EPISODES_DIR, slug);
    const wardrobeCatalog = await fetchWardrobeCatalog({ apiUrl: VROID_API });
    return buildEpisodePin(epDir, { charsDir: CHARS_DIR, catalog: wardrobeCatalog });
  }

  if (name === 'studio3d_write_director') {
    const slug = String(args.slug || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(slug)) throw new Error(`Invalid episode slug: ${slug}`);
    const epDir = path.join(EPISODES_DIR, slug);
    return writeDirectorDoc(epDir, args.content);
  }

  if (name === 'studio3d_list_props') {
    return listPropsLibrary(PROPS_DIR, { query: args.query, source: args.source });
  }

  if (name === 'studio3d_save_prop') {
    return savePropRecipe(args.name, args.recipe, PROPS_DIR, {
      description: args.description,
      category: args.category,
    });
  }

  if (name === 'studio3d_preview_prop') {
    const slug = String(args.slug || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(slug)) throw new Error(`Invalid episode slug: ${slug}`);
    const propName = String(args.name || 'custom_prop').trim();
    const recipe = loadPropRecipe({ ...(args.recipe || {}), name: propName }, PROPS_DIR);
    const validated = validatePropRecipe(recipe);
    const epDir = path.join(EPISODES_DIR, slug);
    fs.mkdirSync(epDir, { recursive: true });
    await buildEpisode(epDir, { inspector: true });
    const tmpProp = path.join(epDir, `.prop-${Date.now()}.json`);
    fs.writeFileSync(tmpProp, JSON.stringify(recipe, null, 2));
    try {
      const { stdout } = await execFileAsync(
        'modal',
        ['run', 'modal_t4_render.py', '--mode', 'prop-preview', '--episode-dir', epDir, '--prop-file', tmpProp],
        { cwd: STUDIO_DIR, timeout: 240000, maxBuffer: 10 * 1024 * 1024 }
      );
      const marker = stdout.split('\n').find((l) => l.startsWith('PROP_PREVIEW_RESULT:'));
      const parsed = marker ? JSON.parse(marker.slice('PROP_PREVIEW_RESULT:'.length)) : {};
      return {
        ok: true,
        slug,
        name: propName,
        partCount: validated.partCount,
        imagePath: parsed.imagePath || null,
        meta: parsed.meta || null,
      };
    } finally {
      try { fs.unlinkSync(tmpProp); } catch {}
    }
  }

  if (name === 'studio3d_edit_shot') {
    const slug = String(args.slug || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(slug)) throw new Error(`Invalid episode slug: ${slug}`);
    const epDir = path.join(EPISODES_DIR, slug);
    const scenesPath = path.join(epDir, 'scenes_compiled.json');
    if (!fs.existsSync(scenesPath)) {
      throw new Error('scenes_compiled.json missing — call studio3d_compile_rooms first');
    }
    const scenes = JSON.parse(fs.readFileSync(scenesPath, 'utf8'));
    const words = readJsonSafe(path.join(epDir, 'words.json'), []);
    const epMetaPath = path.join(epDir, 'episode_meta.json');
    const epMeta = readJsonSafe(epMetaPath, null)
      || readJsonSafe(path.join(epDir, 'episode_3d.json'), {});
    const castList = Array.isArray(epMeta?.cast) ? epMeta.cast.map((c) => ({ ...c })) : [];
    const castUpdated = [];
    for (const a of (args.cut?.actors || [])) {
      const reqVrm = normalizeVrmFile(a?.vrmFile || a?.vrm);
      if (!a?.id || !reqVrm) continue;
      const vp = resolveInside(CHARS_DIR, reqVrm);
      if (!vp || !fs.existsSync(vp) || !fs.statSync(vp).isFile()) {
        throw new Error(`VRM file not found: ${reqVrm}`);
      }
      const existing = castList.find((c) => c.id === a.id);
      if (existing) {
        if (normalizeVrmFile(existing.vrmFile) !== reqVrm) {
          existing.vrmFile = reqVrm;
          castUpdated.push({ id: a.id, vrmFile: reqVrm });
        }
      } else {
        castList.push({ id: a.id, label: a.id, vrmFile: reqVrm });
        castUpdated.push({ id: a.id, vrmFile: reqVrm });
      }
    }
    if (castUpdated.length) {
      const { cuts: _omitCuts, ...metaSave } = epMeta;
      fs.writeFileSync(epMetaPath, JSON.stringify({ ...metaSave, cast: castList }, null, 2));
    }

    const castIds = new Set();
    for (const c of castList) {
      const vf = normalizeVrmFile(c.vrmFile);
      if (!c.id || !vf) throw new Error(`Invalid cast entry: ${JSON.stringify(c)}`);
      c.vrmFile = vf;
      const vp = resolveInside(CHARS_DIR, vf);
      if (!vp || !fs.existsSync(vp) || !fs.statSync(vp).isFile()) throw new Error(`VRM file not found: ${vf}`);
      castIds.add(c.id);
    }
    const preparedCut = inlineCustomPropsInCut(args.cut, PROPS_DIR);
    const res = editEpisodeShot(epDir, { id: args.id, cut: preparedCut, scenes, words, castIds });
    return castUpdated.length ? { ...res, castUpdated } : res;
  }

  if (name === 'studio3d_undo_edit') {
    const slug = String(args.slug || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(slug)) throw new Error(`Invalid episode slug: ${slug}`);
    const epDir = path.join(EPISODES_DIR, slug);
    const scenes = readJsonSafe(path.join(epDir, 'scenes_compiled.json'), null);
    const words = readJsonSafe(path.join(epDir, 'words.json'), []);
    const epMeta = readJsonSafe(path.join(epDir, 'episode_meta.json'), null)
      || readJsonSafe(path.join(epDir, 'episode_3d.json'), {});
    const castIds = scenes ? new Set((epMeta?.cast || []).map((c) => c.id).filter(Boolean)) : null;
    return undoEpisodeEdit(epDir, { editId: args.editId || null, scenes, words, castIds });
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
    const normalizedCast = [];
    for (const c of (ep.cast || [])) {
      const vf = normalizeVrmFile(c.vrmFile);
      if (!c.id || !vf) throw new Error(`Invalid cast entry: ${JSON.stringify(c)}`);
      const vp = resolveInside(CHARS_DIR, vf);
      if (!vp || !fs.existsSync(vp) || !fs.statSync(vp).isFile()) throw new Error(`VRM file not found: ${vf}`);
      if (castIds.has(c.id)) throw new Error(`Duplicate cast id: ${c.id}`);
      castIds.add(c.id);
      const subs = extractCastSubstitutions(c);
      const { outfitSubstitutions: _os, wardrobeNotes: _wn, ...restCast } = c;
      normalizedCast.push({
        ...restCast,
        vrmFile: vf,
        ...(subs.length ? { substitutions: subs } : {}),
      });
    }
    for (const sp of (ep.dialogueSpans || [])) {
      if (!castIds.has(sp.speaker)) throw new Error(`dialogueSpan speaker "${sp.speaker}" not in cast`);
    }
    const words = readJsonSafe(path.join(epDir, 'words.json'), []);
    const finalEp = {
      ...ep,
      slug,
      cast: normalizedCast,
      outlineMode: ep.outlineMode || 'native',
      cuts: (ep.cuts || []).map((c) => inlineCustomPropsInCut(c, PROPS_DIR)),
    };
    validateEpisodeTimeline(finalEp, scenes, words, castIds);
    const epPath = path.join(epDir, 'episode_3d.json');
    fs.writeFileSync(epPath, JSON.stringify(finalEp, null, 2));

    // Sync modular shots/*.json and episode_meta.json
    const shotsDir = path.join(epDir, 'shots');
    fs.mkdirSync(shotsDir, { recursive: true });
    for (const c of (finalEp.cuts || [])) {
      if (c.id) fs.writeFileSync(path.join(shotsDir, `${c.id}.json`), JSON.stringify(c, null, 2));
    }
    const { cuts: _cuts, ...metaOnly } = finalEp;
    fs.writeFileSync(path.join(epDir, 'episode_meta.json'), JSON.stringify(metaOnly, null, 2));

    const wardrobeCatalog = await fetchWardrobeCatalog({ apiUrl: VROID_API });
    const wardrobe = checkEpisodeWardrobe(epDir, { charsDir: CHARS_DIR, catalog: wardrobeCatalog });
    return {
      ok: true,
      episodePath: epPath,
      cuts: (finalEp.cuts || []).length,
      cast: [...castIds],
      dialogueSpans: (finalEp.dialogueSpans || []).length,
      ...(wardrobe.warnings.length ? { wardrobeWarnings: wardrobe.warnings } : {}),
    };
  }

  if (name === 'studio3d_render_board') {
    const slug = String(args.slug || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(slug)) throw new Error(`Invalid episode slug: ${slug}`);
    const epDir = path.join(EPISODES_DIR, slug);
    const epFile = path.join(epDir, 'episode_3d.json');
    if (!fs.existsSync(epFile)) {
      throw new Error('episode_3d.json missing — call studio3d_write_episode first');
    }
    const epCheck = readJsonSafe(epFile, {});
    if (
      (epCheck?.cast || []).length === 0 ||
      (epCheck?.cuts || []).every((c) => !(c.actors || []).length && !c.camera?.focus && c.subject !== 'insert2d')
    ) {
      throw new Error(
        'Episode has empty cast[] or 0 actors across all cuts — run studio3d_stage_shots and stage actors via studio3d_edit_shot (or studio3d_write_episode) before rendering the board'
      );
    }
    const scenesPath = path.join(epDir, 'scenes_compiled.json');
    if (args.skipPreAudit !== true && fs.existsSync(scenesPath)) {
      const preScenes = readJsonSafe(scenesPath, {});
      const preStaging = readJsonSafe(path.join(epDir, 'staging_cards.json'), null);
      const preWords = readJsonSafe(path.join(epDir, 'words.json'), []);
      const preAudit = auditEpisodePreRender(epCheck, preScenes, preStaging, preWords);
      if (!preAudit.ok) {
        throw new Error(
          `PRE_RENDER_AUDIT_FAILED (0 GPU cost — fix with studio3d_edit_shot before rendering board):\n- ${preAudit.blocking.join('\n- ')}`
        );
      }
    }
    await buildEpisode(epDir);
    const snapshot = createRenderSnapshot(epDir);
    try {
      const mix = await mixEpisodeAudio(snapshot.root);
      const { stdout } = await execFileAsync(
        'modal',
        ['run', 'modal_t4_render.py', '--mode', 'episode-board', '--episode-dir', snapshot.root],
        { cwd: STUDIO_DIR, timeout: 300000, maxBuffer: 10 * 1024 * 1024 }
      );
      if (hashRenderFiles(episodeRenderFiles(epDir)) !== snapshot.hash) throw new Error('Render inputs changed while making the board');
      const from = path.join(snapshot.root, 'out');
      const out = path.join(epDir, 'out');
      fs.mkdirSync(out, { recursive: true });
      const qa = { ...JSON.parse(fs.readFileSync(path.join(from, 'qa_summary.json'), 'utf8')), inputHash: snapshot.hash };
      qa.board_path = path.join(out, 'board.png');
      const msPath = path.join(out, 'motion_strips.png');
      const bmPath = path.join(out, 'blocking_map.png');
      fs.copyFileSync(path.join(from, 'board.png'), qa.board_path);
      if (fs.existsSync(path.join(from, 'motion_strips.png'))) {
        fs.copyFileSync(path.join(from, 'motion_strips.png'), msPath);
        qa.motion_strips_path = msPath;
      } else {
        fs.rmSync(msPath, { force: true });
      }
      if (fs.existsSync(path.join(from, 'blocking_map.png'))) {
        fs.copyFileSync(path.join(from, 'blocking_map.png'), bmPath);
        qa.blocking_map_path = bmPath;
      } else {
        fs.rmSync(bmPath, { force: true });
      }
      const actionPath = path.join(out, 'action_evidence.png');
      const stagedActionPath = path.join(from, 'action_evidence.png');
      if (fs.existsSync(stagedActionPath)) {
        fs.copyFileSync(stagedActionPath, actionPath);
        qa.action_evidence_path = actionPath;
      } else {
        fs.rmSync(actionPath, { force: true });
      }
      const reviewedAudio = path.join(out, 'review-audio.wav');
      if (mix?.out) fs.copyFileSync(mix.out, reviewedAudio);
      else fs.rmSync(reviewedAudio, { force: true });
      const mixReportSrc = path.join(snapshot.root, 'audio_mix_report.json');
      if (fs.existsSync(mixReportSrc)) {
        fs.copyFileSync(mixReportSrc, path.join(out, 'audio_mix_report.json'));
      }
      if (mix) qa.audioMix = { ...mix, out: reviewedAudio };
      // Coverage & audio density audits (spec-only): jump cuts, ignored framings, runs of fixed cameras, sound density.
      const coverageEp = readJsonSafe(path.join(epDir, 'episode_3d.json'), null);
      const coverageCards = readJsonSafe(path.join(epDir, 'staging_cards.json'), null)?.cards || [];
      const scenesBoard = readJsonSafe(path.join(epDir, 'scenes_compiled.json'), {});
      qa.coverage = auditCoverage(coverageEp?.cuts || [], { cards: coverageCards, words: readJsonSafe(path.join(epDir, 'words.json'), []), sfx: coverageEp?.sfx || [] });
      qa.coverageMetrics = summarizeCoverage(coverageEp?.cuts || [], { sfx: coverageEp?.sfx || [] });
      qa.audioQa = auditAudioDensity(coverageEp || {}, { words: readJsonSafe(path.join(epDir, 'words.json'), []), scenes: scenesBoard, mixReport: mix });
      const wardrobeCatalog = await fetchWardrobeCatalog({ apiUrl: VROID_API });
      const wardrobe = checkEpisodeWardrobe(epDir, { charsDir: CHARS_DIR, catalog: wardrobeCatalog });
      qa.wardrobe = { cast: wardrobe.cast, walls: wardrobe.walls, warnings: wardrobe.warnings };
      const coverageHint = (i) => `[${i.cutId || 'EP'}] ${i.code}: ${i.detail}. ${i.hint}`;
      qa.fixHints = [
        ...qa.coverage.filter((i) => i.severity === 'error').map(coverageHint),
        ...(qa.fixHints || []),
        ...qa.coverage.filter((i) => i.severity !== 'error').map(coverageHint),
        ...wardrobe.warnings.map((w) => `WARDROBE_CONTRAST: ${w}`),
        ...(qa.audioQa?.issues || []).map(coverageHint),
      ];
      fs.writeFileSync(path.join(out, 'qa_summary.json'), JSON.stringify(qa, null, 2));
      return {
        ok: true,
        qaSummary: qa,
        boardPath: qa.board_path,
        motionStripsPath: qa.motion_strips_path,
        actionEvidencePath: qa.action_evidence_path,
        blockingMapPath: qa.blocking_map_path,
        logTail: stdout.slice(-600),
      };
    } finally {
      snapshot.dispose();
    }
  }

  if (name === 'studio3d_preview_contact_sheet') {
    const slug = String(args.slug || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(slug)) throw new Error(`Invalid episode slug: ${slug}`);
    const epDir = path.join(EPISODES_DIR, slug);
    if (!fs.existsSync(path.join(epDir, 'episode_3d.json'))) {
      throw new Error('episode_3d.json missing — call studio3d_write_episode first');
    }
    const cutIds = Array.isArray(args.cutIds) ? args.cutIds.map((x) => String(x).trim()).filter(Boolean).slice(0, 6) : [];
    const framesPerCut = Math.max(4, Math.min(8, Number.isFinite(Number(args.framesPerCut)) ? Number(args.framesPerCut) : 6));
    await buildEpisode(epDir);
    const snapshot = createRenderSnapshot(epDir);
    try {
      const modalArgs = [
        'run', 'modal_t4_render.py', '--mode', 'episode-contact-sheet',
        '--episode-dir', snapshot.root, '--frames-per-cut', String(framesPerCut),
      ];
      if (cutIds.length) modalArgs.push('--cuts', cutIds.join(','));
      const { stdout } = await execFileAsync('modal', modalArgs, {
        cwd: STUDIO_DIR,
        timeout: 300000,
        maxBuffer: 10 * 1024 * 1024,
      });
      const marker = stdout.split('\n').find((l) => l.startsWith('CONTACT_SHEET_RESULT:'));
      const parsed = marker ? JSON.parse(marker.slice('CONTACT_SHEET_RESULT:'.length)) : {};
      const out = path.join(epDir, 'out');
      fs.mkdirSync(out, { recursive: true });
      const sheetPaths = [];
      const sheets = [];
      for (const src of parsed.files || []) {
        const fname = path.basename(src);
        const dest = path.join(out, fname);
        if (fs.existsSync(src)) fs.copyFileSync(src, dest);
        sheetPaths.push(dest);
        const cid = fname.replace(/^contact_/, '').replace(/\.png$/i, '');
        sheets.push({ cutId: cid, path: dest, ...(parsed.meta?.[cid] || {}) });
      }
      return { ok: true, slug, sheets, sheetPaths, logTail: stdout.slice(-400) };
    } finally {
      snapshot.dispose();
    }
  }

  if (name === 'studio3d_request_review') {
    const slug = String(args.slug || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(slug)) throw new Error(`Invalid episode slug: ${slug}`);
    const epDir = path.join(EPISODES_DIR, slug);
    const qa = readJsonSafe(path.join(epDir, 'out', 'qa_summary.json'), null);
    const ep = readJsonSafe(path.join(epDir, 'episode_3d.json'), null);
    const scenes = readJsonSafe(path.join(epDir, 'scenes_compiled.json'), null);
    const boardPath = path.join(epDir, 'out', 'board.png');
    const motionStripsPath = path.join(epDir, 'out', 'motion_strips.png');
    const blockingMapPath = path.join(epDir, 'out', 'blocking_map.png');
    const actionEvidencePath = path.join(epDir, 'out', 'action_evidence.png');
    if (!ep || !scenes || !qa || !fs.existsSync(boardPath)) {
      throw new Error('Missing episode_3d.json, scenes_compiled.json, or out/board.png — run studio3d_render_board first');
    }
    if (!REVIEW_HMAC_SECRET) throw new Error('Set WHATIF_3D_REVIEW_SECRET before requesting a review');
    const inputHash = hashRenderFiles(episodeRenderFiles(epDir));
    if (qa.inputHash !== inputHash) throw new Error('Board is stale; run studio3d_render_board again');
    const artifactHash = computeEpisodeArtifactHash(epDir);

    const blocking = [];
    const warnings = [];
    if ((qa.unauthorizedMouthFrames || 0) > 0) {
      blocking.push(`LIP_SYNC_LEAK: ${qa.unauthorizedMouthFrames} unauthorized narrator mouth frames`);
    }
    if (!Number.isInteger(qa.passCount) || qa.total !== (ep.cuts || []).length || qa.passCount < qa.total || qa.errors?.length) {
      blocking.push(`DIRECTOR_QA_FAILED: ${qa.passCount}/${qa.total} cuts passed`);
    }
    for (const [rName, rData] of Object.entries(scenes)) {
      if ((rData.collisions || []).length > 0) blocking.push(`ROOM_COLLISION in ${rName}`);
      if (rData.audit && !rData.audit.ok) blocking.push(`ROOM_AUDIT_FAIL in ${rName}`);
      for (const iss of (rData.interactions?.issues || [])) {
        if (iss.severity === 'error') {
          blocking.push(`ROOM_INTERACTION_FAIL (${rName}): ${iss.code} ${iss.detail || iss.id || ''}`.trim());
        } else {
          warnings.push(`ROOM_INTERACTION_WARN (${rName}): ${iss.code} ${iss.id || ''}`.trim());
        }
      }
    }

    for (const cq of (qa.cuts || [])) {
      for (const iss of (cq.issues || [])) {
        if (iss.startsWith('HEAD_OCCLUDED') || iss.startsWith('SUBJECT_OCCLUDED:error')) {
          blocking.push(`SIGHTLINE_BLOCKED (${cq.id}): ${iss}`);
        } else if (iss.startsWith('SUBJECT_OCCLUDED:warning')) {
          warnings.push(`SIGHTLINE_PARTIAL (${cq.id}): ${iss}`);
        } else if (iss.startsWith('TOO_DARK:error') || iss.startsWith('CLIPPED_HIGHLIGHTS:error')) {
          blocking.push(`EXPOSURE_FAIL (${cq.id}): ${iss}`);
        } else if (
          iss.startsWith('TOO_DARK:warning') ||
          iss.startsWith('CLIPPED_HIGHLIGHTS:warning') ||
          iss.startsWith('SUBJECT_DARK') ||
          iss.startsWith('LOW_SUBJECT_CONTRAST')
        ) {
          warnings.push(`LIGHTING_WARN (${cq.id}): ${iss}`);
        } else if (
          iss.startsWith('MONOCHROME_FRAME') ||
          iss.startsWith('LOW_COLOR_SATURATION') ||
          iss.startsWith('SUBJECT_BG_BLEND')
        ) {
          warnings.push(`COLOR_WARN (${cq.id}): ${iss}`);
        } else if (
          iss.startsWith('IK_REACH_GAP:error') ||
          iss.startsWith('FOOT_FLOATING:error') ||
          iss.startsWith('FOOT_SLIDING:error') ||
          iss.startsWith('ACTOR_PROP_PENETRATION:error') ||
          iss.startsWith('ACTOR_ACTOR_OVERLAP:error')
        ) {
          blocking.push(`MECHANICS_FAIL (${cq.id}): ${iss}`);
        } else if (
          iss.startsWith('CAMERA_IN_GEOMETRY') ||
          iss.startsWith('CAMERA_TELEPORT_JUMP') ||
          iss.startsWith('MISSING_PROP_ASSET') ||
          iss.startsWith('MISSING_GESTURE_ASSET')
        ) {
          blocking.push(`RUNTIME_FAIL (${cq.id}): ${iss}`);
        } else if (
          iss.startsWith('IK_REACH_GAP:warning') ||
          iss.startsWith('FOOT_FLOATING:warning') ||
          iss.startsWith('FOOT_SINKING') ||
          iss.startsWith('FOOT_SLIDING:warning') ||
          iss.startsWith('ACTOR_PROP_PENETRATION:warning') ||
          iss.startsWith('ACTOR_ACTOR_OVERLAP:warning')
        ) {
          warnings.push(`MECHANICS_WARN (${cq.id}): ${iss}`);
        }
      }
    }
    for (const j of (qa.axisJumps || [])) {
      blocking.push(
        `AXIS_JUMP_180 (${j.prevCutId} -> ${j.cutId}): camera crossed 180° axis between ${j.pair.join(' & ')} (${j.fromSide} -> ${j.toSide})`
      );
    }

    const cuts = ep.cuts || [];
    const actionCuts = cuts.filter((cut) => cut.contact || (cut.handover && !cut.handover.continueFrom));
    const actionEvidence = qa.actionEvidence || [];
    const hasActionSheet = fs.existsSync(actionEvidencePath);
    for (const cut of actionCuts) {
      if (!hasActionSheet || !actionEvidence.some((item) => item.cutId === cut.id && item.complete)) {
        blocking.push(`ACTION_EVIDENCE_MISSING (${cut.id}): show distinct before, contact and after frames; adjust timing or extend the action across a continuation cut`);
      }
    }
    const dirText = fs.existsSync(path.join(epDir, 'DIRECTOR.md'))
      ? fs.readFileSync(path.join(epDir, 'DIRECTOR.md'), 'utf8')
      : '';
    if (dirText.trim().length < 200) {
      blocking.push(`MISSING_DIRECTOR: DIRECTOR.md missing or < 200 chars (${dirText.trim().length})`);
    }
    const staging = readJsonSafe(path.join(epDir, 'staging_cards.json'), null);
    const minCards = Math.max(1, Math.ceil(cuts.length * 0.75));
    if (!staging || !Array.isArray(staging.cards) || staging.cards.length < minCards || (staging.issues || []).length > 0) {
      blocking.push(`MISSING_STAGING_CARDS: run studio3d_stage_shots cleanly (${staging?.cards?.length || 0}/${minCards} required cards) before requesting review`);
    }
    if ((ep.cast || []).length === 0) {
      blocking.push('EMPTY_CAST: episode cast[] is empty — characters must be created and staged');
    }
    const stagedCuts = cuts.filter((c) =>
      (c.actors || []).length > 0 ||
      Boolean(c.camera?.focus) ||
      ['detail', 'top', 'phone'].includes(c.camera?.cam || '') ||
      Boolean(c.phoneShot) ||
      (c.subject === 'insert2d' && ((c.pieces || []).length > 0 || Boolean(c.overlay?.type || c.overlay?.phoneScene || (c.overlays || []).length)))
    ).length;
    if (cuts.length > 0 && stagedCuts < Math.ceil(cuts.length * 0.75)) {
      blocking.push(`EMPTY_EPISODE_ACTORS: only ${stagedCuts}/${cuts.length} cuts have staged actors (>= 75% required) — populate cut.actors via studio3d_edit_shot`);
    }
    if (cuts.length >= 3) {
      const uniqueRooms = new Set(cuts.map((c) => c.room));
      const uniqueLight = new Set(cuts.map((c) => c.lighting || 'day'));
      if (uniqueRooms.size === 1 && uniqueLight.size === 1) {
        warnings.push('MONOTONY_RISK: all cuts share same room & lighting');
      }
    }
    const vrmFiles = new Set((ep.cast || []).map((c) => c.vrmFile));
    if ((ep.cast || []).length > 1 && vrmFiles.size < ep.cast.length) {
      blocking.push('CAST_DUPLICATE_VRM: two cast members share identical vrmFile');
    }

    // Structural anti-monotony & dynamism audits (2D-parity)
    const actorAppearances = new Map();
    const actorStaticStand = new Map();
    let totalActorSlots = 0;
    let cameraStareSlots = 0;
    let flatFrontYawSlots = 0;
    const explicitCamHeights = [];

    for (let i = 0; i < cuts.length; i++) {
      const c = cuts[i];
      const dur = Number(c.endSec || 0) - Number(c.startSec || 0);
      const actors = c.actors || [];
      const hasCamBeats = Array.isArray(c.camera?.beats) && c.camera.beats.length > 0;
      const hasActorBeats = actors.some((a) => Array.isArray(a.beats) && a.beats.length > 0);
      const hasWalk = actors.some((a) => ['walk_navmesh', 'walk_line', 'walk_to'].includes(a.action));
      const hasDuoAnim = !!(c.handover || c.duo);

      if (dur > 2.2 && actors.length > 0 && !c.overlay && !hasCamBeats && !hasActorBeats && !hasWalk && !hasDuoAnim) {
        blocking.push(`STATIC_LONG_CUT (${c.id}): ${dur.toFixed(2)}s cut with actors has no actor beats, no camera beats, no walk, and no duo/handover`);
      }

      if (Number.isFinite(c.camera?.from?.pos?.[1])) {
        explicitCamHeights.push(c.camera.from.pos[1]);
      }

      for (const a of actors) {
        totalActorSlots++;
        actorAppearances.set(a.id, (actorAppearances.get(a.id) || 0) + 1);
        const act = a.action || 'stand';
        if (act === 'stand' && !a.gesture && !(Array.isArray(a.beats) && a.beats.length)) {
          actorStaticStand.set(a.id, (actorStaticStand.get(a.id) || 0) + 1);
        }
        if (act === 'stand' && !a.faceActor && Math.abs(a.yaw ?? 0) < 0.08) {
          flatFrontYawSlots++;
        }
        if (a.lookAt === 'camera') cameraStareSlots++;
      }

      if (i > 0) {
        const prev = cuts[i - 1];
        const fp1 = c.camera?.from?.pos;
        const fp0 = prev.camera?.from?.pos;
        if (c.room === prev.room && fp1 && fp0) {
          const dist = Math.hypot(fp1[0] - fp0[0], fp1[1] - fp0[1], fp1[2] - fp0[2]);
          if (dist < 0.35 && Math.abs((c.camera?.from?.fov || 40) - (prev.camera?.from?.fov || 40)) < 4) {
            warnings.push(`DUPLICATE_FRAMING (${prev.id} -> ${c.id}): consecutive cuts in "${c.room}" have nearly identical camera (${dist.toFixed(2)}m apart)`);
          }
        } else if (c.room === prev.room && !fp1 && !fp0 && c.camera?.cam && prev.camera?.cam) {
          const sig1 = `${c.camera.cam}|${c.camera.angle || 'level'}|${c.camera.side || 'right'}|${c.camera.on || ''}`;
          const sig0 = `${prev.camera.cam}|${prev.camera.angle || 'level'}|${prev.camera.side || 'right'}|${prev.camera.on || ''}`;
          if (sig1 === sig0) {
            warnings.push(`DUPLICATE_FRAMING (${prev.id} -> ${c.id}): consecutive preset cuts in "${c.room}" share identical cam/angle/side/on (${sig1})`);
          }
        }
      }
    }

    for (const [aid, cnt] of actorAppearances.entries()) {
      const st = actorStaticStand.get(aid) || 0;
      if (cnt >= 3 && st / cnt > 0.4) {
        blocking.push(`MONOTONOUS_ACTING (${aid}): ${st}/${cnt} appearances (>40%) are static 'stand' with no gesture or beats`);
      }
    }
    if (totalActorSlots >= 4 && cameraStareSlots / totalActorSlots > 0.35) {
      warnings.push(`CAMERA_STARE_OVERUSE: ${cameraStareSlots}/${totalActorSlots} actor slots (>35%) stare directly at 'camera'`);
    }
    if (cuts.length >= 4 && explicitCamHeights.length >= 4) {
      const hSpan = Math.max(...explicitCamHeights) - Math.min(...explicitCamHeights);
      if (hSpan < 0.20) {
        warnings.push(`FLAT_CAMERA_HEIGHT: explicit camera heights span only ${hSpan.toFixed(2)}m across ${explicitCamHeights.length} cuts — vary low/eye/high angles`);
      }
    }
    if (totalActorSlots >= 4 && flatFrontYawSlots / totalActorSlots > 0.60) {
      warnings.push(`FLAT_FRONT_YAW: ${flatFrontYawSlots}/${totalActorSlots} actor slots (>60%) stand straight front-facing (yaw~0) — use 3/4 or faceActor`);
    }

    // Shot coverage: jump cuts and weak opening hooks block; repetition and energy warnings report fixes.
    for (const issue of auditCoverage(cuts, { cards: staging?.cards || [], words: readJsonSafe(path.join(epDir, 'words.json'), []), sfx: ep.sfx || [] })) {
      (issue.severity === 'error' ? blocking : warnings).push(`${issue.code} (${issue.cutId}): ${issue.detail} — ${issue.hint}`);
    }
    const reviewAudioReport = readJsonSafe(path.join(epDir, 'out', 'audio_mix_report.json'), null);
    const reviewAudioQa = auditAudioDensity(ep, { words: readJsonSafe(path.join(epDir, 'words.json'), []), scenes, mixReport: reviewAudioReport });
    for (const issue of reviewAudioQa.issues || []) {
      (issue.severity === 'error' ? blocking : warnings).push(
        `${issue.code}${issue.cutId ? ` (${issue.cutId})` : ''}: ${issue.detail} — ${issue.hint}`,
      );
    }
    // Informational episode-level grade variety check
    for (const issue of auditEpisodeGradeVariety(ep, { cards: staging?.cards || [] })) {
      warnings.push(`${issue.code} (${issue.cutId}): ${issue.detail} — ${issue.hint}`);
    }

    // Episode-wide framing variety check (catches e.g. 9/13 establishing overuse)
    if (cuts.length >= 5) {
      const presetCounts = new Map();
      let presetCuts = 0;
      for (const c of cuts) {
        if (!c.camera?.from && c.camera?.cam) {
          presetCuts++;
          presetCounts.set(c.camera.cam, (presetCounts.get(c.camera.cam) || 0) + 1);
        }
      }
      const estCount = presetCounts.get('establishing') || 0;
      if (estCount / cuts.length >= 0.60) {
        blocking.push(`ESTABLISHING_OVERUSE: ${estCount}/${cuts.length} cuts (${Math.round((estCount / cuts.length) * 100)}%) use "establishing" — vary wide/medium/close/ots framing`);
      } else if (presetCuts >= 5) {
        const [topCam, topCnt] = [...presetCounts.entries()].sort((a, b) => b[1] - a[1])[0] || ['', 0];
        if (topCnt / cuts.length >= 0.75) {
          blocking.push(`FRAMING_MONOTONY: ${topCnt}/${cuts.length} cuts use "${topCam}" — diversify shot scales`);
        }
      }
    }

    // Verify declared required narrative props (from staging cards or cut.requiredProps) actually exist
    const cardById = new Map((staging?.cards || []).map((card) => [card.id, card]));
    for (const c of cuts) {
      const roomItems = scenes[c.room]?.items || [];
      const roomItemIds = new Set(roomItems.map((it) => it.id));
      const pieceIds = new Set((c.pieces || []).map((p) => p.id));
      const card = cardById.get(c.id);
      const strictProps = [
        ...(Array.isArray(c.requiredProps) ? c.requiredProps : []),
        ...(Array.isArray(card?.requiredProps) ? card.requiredProps : []),
      ];
      for (const pid of new Set(strictProps.filter((x) => typeof x === 'string' && x.trim()))) {
        if (!roomItemIds.has(pid) && !pieceIds.has(pid)) {
          blocking.push(`MISSING_REQUIRED_PROP (${c.id}): planned prop "${pid}" not found in room "${c.room}" items or cut.pieces`);
        }
      }
      const cardHintProps = Array.isArray(card?.props) ? card.props : [];
      for (const pid of new Set(cardHintProps.filter((x) => typeof x === 'string' && x.trim()))) {
        if (!roomItemIds.has(pid) && !pieceIds.has(pid) && !isCardPropSatisfied(pid, c, roomItems, card)) {
          warnings.push(`MISSING_CARD_PROP (${c.id}): card prop "${pid}" not matched in room "${c.room}" items or cut.pieces`);
        }
      }
    }

    // Verify dialogueSpan speakers actually appear in cuts overlapping their speech window
    const epWords = readJsonSafe(path.join(epDir, 'words.json'), []);
    const allSpans = normalizeDialogueSpans([
      ...(ep.dialogueSpans || []),
      ...cuts.flatMap((c) => [...(c.dialogueSpans || []), ...(c.dialogue || [])]),
    ], epWords);
    for (const sp of allSpans) {
      const overlapping = cuts.filter((c) => Number(c.endSec) > sp.start && Number(c.startSec) < sp.end);
      if (overlapping.length > 0 && !overlapping.some((c) => (c.actors || []).some((a) => a.id === sp.speaker))) {
        blocking.push(`DIALOGUE_SPEAKER_MISSING (${overlapping[0].id}): dialogueSpan speaker "${sp.speaker}" (${sp.start.toFixed(2)}s-${sp.end.toFixed(2)}s) is not staged in any overlapping cut`);
      }
    }

    // Check cloned faces & outfits in cast catalog + wardrobe distinction vs other cast & walls
    const wardrobeCatalog = await fetchWardrobeCatalog({ apiUrl: VROID_API });
    const wardrobeCheck = checkEpisodeWardrobe(epDir, { charsDir: CHARS_DIR, catalog: wardrobeCatalog });
    for (const w of wardrobeCheck.warnings) {
      warnings.push(`WARDROBE_CONTRAST: ${w}`);
    }
    const castCat = readJsonSafe(path.join(CHARS_DIR, 'catalog.json'), { characters: [] });
    const catByFile = new Map((castCat.characters || []).map((x) => [x.file, x]));
    const faceSigs = new Map();
    const outfitSigs = new Map();
    for (const c of (ep.cast || [])) {
      const entry = catByFile.get(c.vrmFile);
      const faceSet = entry?.recipe?.face?.faceSet;
      const morphKeys = Object.keys(entry?.recipe?.morphs || {}).sort().join(',');
      if (faceSet) {
        const sig = `${faceSet}::${morphKeys}`;
        if (faceSigs.has(sig)) {
          // Blocking: identical faces made a whole family look like one person (f3e2vf9cr8m).
          blocking.push(`CLONED_FACES: "${c.id}" and "${faceSigs.get(sig)}" share identical faceSet & morphs — give each role a distinct face via studio3d_create_character_variant`);
        } else {
          faceSigs.set(sig, c.id);
        }
      }
      if (ep.allowSharedUniform !== true) {
        const top = entry?.resolvedState?.outfit?.activeSlots?.tops || entry?.recipe?.outfit?.clothingSet;
        if (top) {
          if (outfitSigs.has(top)) {
            // Blocking: four characters in the same white tee shipped as a validated episode (f3e2vf9cr8m).
            blocking.push(`CLONED_OUTFIT: "${c.id}" and "${outfitSigs.get(top)}" share identical top/outfit (${top}) — vary clothingSet/tops or set allowSharedUniform: true`);
          } else {
            outfitSigs.set(top, c.id);
          }
        }
      }
    }

    // Optional independent LLM Vision review (Gemini / OpenAI / Anthropic)
    let visionReviewUsed = false;
    let reviewerUsed;
    let shotFeedback = [];
    function recordVisionReview(parsed) {
      if (typeof parsed?.pass !== 'boolean' || !Array.isArray(parsed.blocking) || !Array.isArray(parsed.warnings)) {
        throw new Error('Vision reviewer returned an invalid verdict');
      }
      visionReviewUsed = true;
      if (!parsed.pass && !parsed.blocking.length) blocking.push('VISION: reviewer rejected the episode');
      blocking.push(...parsed.blocking.map((x) => `VISION: ${x}`));
      warnings.push(...parsed.warnings.map((x) => `VISION: ${x}`));
      if (Array.isArray(parsed.shotFeedback)) shotFeedback = parsed.shotFeedback;
    }
    const parseVisionJson = (raw) => {
      const cleaned = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
      try {
        return JSON.parse(cleaned);
      } catch {
        const start = cleaned.indexOf('{');
        const end = cleaned.lastIndexOf('}');
        if (start >= 0 && end > start) {
          return JSON.parse(cleaned.slice(start, end + 1));
        }
        throw new Error('Could not parse JSON from Vision reviewer response');
      }
    };
    const roundsPath = path.join(REVIEWS_3D_DIR, `${slug}.rounds.json`);
    // Re-reviews of an UNCHANGED board: never fewer than the crew's own round cap.
    const maxReviewRounds = Math.max(4, reviewLimitsFromEnv().maxRounds);
    const prevRounds = readJsonSafe(roundsPath, { inputHash: '', count: 0 });
    const roundCount = prevRounds.inputHash === inputHash ? (Number(prevRounds.count || 0) + 1) : 1;
    if (roundCount > maxReviewRounds) {
      throw new Error(`Review round limit (${maxReviewRounds}) reached for unchanged board inputHash — edit shots via studio3d_edit_shot and re-run studio3d_render_board before requesting review again`);
    }
    fs.mkdirSync(REVIEWS_3D_DIR, { recursive: true });
    fs.writeFileSync(roundsPath, JSON.stringify({ inputHash, count: roundCount, at: new Date().toISOString() }, null, 2));

    const epMetaData = readJsonSafe(path.join(epDir, 'meta.json'), {});
    const rawScript = epMetaData?.script;
    const narrationText = Array.isArray(rawScript)
      ? rawScript.map((s) => (typeof s === 'string' ? s : (s?.text || ''))).filter(Boolean).join(' ')
      : String(rawScript || '');
    const deterministicQa = {
      axisJumps: qa.axisJumps || [],
      limbContacts: (qa.diagnostics || []).filter(({ code }) =>
        code === 'LIMB_SELF_INTERSECTION' || code === 'LIMB_PROP_INTERSECTION'),
      cuts: (qa.cuts || []).map((cq) => ({
        id: cq.id,
        status: cq.status,
        issues: cq.issues || [],
      })),
    };
    const visionContext = {
      title: ep.title,
      cast: (ep.cast || []).map((c) => {
        const entry = catByFile.get(c.vrmFile);
        const top = resolveTop(entry, wardrobeCatalog);
        const substitutions = extractCastSubstitutions(c, entry);
        return {
          id: c.id,
          label: c.label || c.id,
          gender: entry?.recipe?.gender || null,
          top: entry?.resolvedState?.outfit?.activeSlots?.tops || entry?.recipe?.outfit?.clothingSet || null,
          ...(top.label ? { topLabel: top.label } : {}),
          ...(top.family ? { topFamily: top.family } : {}),
          hair: entry?.recipe?.hair?.hairSet || null,
          ...(substitutions.length ? { substitutions } : {}),
        };
      }),
      narrationExcerpt: narrationText.slice(0, 600),
      directorExcerpt: dirText.slice(0, 600),
      cuts: cuts.map((x) => ({
        id: x.id,
        dur: +(x.endSec - x.startSec).toFixed(2),
        room: x.room,
        cam: x.camera?.cam || 'medium',
        on: x.camera?.on || null,
        overlay: x.overlay?.type || null,
        pieces: (x.pieces || []).map((p) => ({ id: p.id, pos: p.pos || null })),
        intention: cardById.get(x.id)?.see || x.label,
        cameraFocus: x.camera?.focus,
        actors: (x.actors || []).map((a) => ({ id: a.id, pos: a.pos || null, action: a.action || 'stand', gesture: a.gesture || null })),
      })),
      deterministicQa,
      actionEvidence,
      sfxCount: Array.isArray(ep.sfx) ? ep.sfx.length : 0,
      audioQa: {
        ok: reviewAudioQa.ok,
        coveredCuts: reviewAudioQa.coveredCuts,
        totalCuts: reviewAudioQa.totalCuts,
        hasHookSound: reviewAudioQa.hasHookSound,
        issueCodes: (reviewAudioQa.issues || []).map((i) => i.code),
      },
    };
    const geminiKey = process.env.GEMINI_API_KEY || '';
    const openaiKey = process.env.WHATIF_REVIEW_API_KEY || process.env.OPENAI_API_KEY || '';
    const openaiBase = (process.env.WHATIF_REVIEW_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
    const prefProvider = (process.env.WHATIF_REVIEW_PROVIDER || '').toLowerCase();

    // Downscale & JPEG-encode review PNGs (bounding both width & height for tall contact sheets) so Vision APIs respond well within the 120s MCP timeout
    const encodeVisionImage = async (filePath, maxDim = 1280) => {
      try {
        const { stdout } = await execFileAsync(
          'ffmpeg',
          ['-y', '-loglevel', 'error', '-i', filePath, '-vf', `scale='min(${maxDim},iw)':'min(${maxDim},ih)':force_original_aspect_ratio=decrease`, '-q:v', '6', '-f', 'mjpeg', 'pipe:1'],
          { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024, timeout: 8000 }
        );
        if (stdout && stdout.length > 0) {
          return { mimeType: 'image/jpeg', data: stdout.toString('base64') };
        }
      } catch {
        // Fallback to original PNG if ffmpeg fails
      }
      return { mimeType: 'image/png', data: fs.readFileSync(filePath).toString('base64') };
    };

    const prevVerdictForDelta = readJsonSafe(path.join(REVIEWS_3D_DIR, `${slug}.verdict.json`), null);
    const deltaBlockingText = (prevVerdictForDelta?.blocking || []).join(' ');
    const deltaSection =
      prevVerdictForDelta && prevVerdictForDelta.pass === false && Array.isArray(prevVerdictForDelta.blocking) && prevVerdictForDelta.blocking.length > 0
        ? `\n\n[DELTA REVIEW — ROUND ${roundCount}] Prior blocking issues to verify:\n- ${prevVerdictForDelta.blocking.join('\n- ')}\nVerify whether these prior blocking issues are resolved and check ONLY for clear severe regressions on edited cuts. Do NOT invent new stylistic objections on cuts that already passed.`
        : '';

    const outDirPath = path.join(epDir, 'out');
    const boardMtimeMs = fs.statSync(boardPath).mtimeMs;
    const contactSheetEntries = fs.existsSync(outDirPath)
      ? fs.readdirSync(outDirPath)
          .map((fname) => {
            const m = /^contact_(C\d+)\.png$/i.exec(fname);
            if (!m) return null;
            const fullPath = path.join(outDirPath, fname);
            const mtimeMs = fs.statSync(fullPath).mtimeMs;
            if (mtimeMs < boardMtimeMs - 120_000) return null;
            return { cutId: m[1].toUpperCase(), path: fullPath, mtimeMs, inBlocking: deltaBlockingText.includes(m[1].toUpperCase()) };
          })
          .filter(Boolean)
          .sort((a, b) => (Number(b.inBlocking) - Number(a.inBlocking)) || (b.mtimeMs - a.mtimeMs))
          .slice(0, 2)
      : [];
    const selectedContactCutIds = contactSheetEntries.map((e) => e.cutId);
    if (selectedContactCutIds.length > 0) {
      visionContext.contactSheetsProvided = selectedContactCutIds;
    }

    const buildVisionPrompt = () =>
      `You are the Independent 3D Storytime Director Reviewer. Inspect the storyboard (board.png), motion contact sheets (if provided), 2D top-down blocking diagram (if provided), and deterministic QA telemetry. Deterministic QA already enforces cast presence, lip-sync, sightlines (including actor-occludes-actor), 180-degree axis continuity, camera-furniture clearance, foot sliding, collisions, and beat activity, and cast members are stylized anime VRoid avatars (adult/parent characters naturally have youthful anime faces and are distinguished by their outfit/hair in visionContext.cast). VRoid wardrobe constraints: outfits come from a closed catalogue with ONE layer per slot (no overshirt over shirt, no cardigan over tee), FIXED non-recolourable garment colours (only hair/skin/eyes take custom hex), and no custom patterns/prints/logos (beards are face.facialHair). Inspect and honour visionContext.cast[].substitutions: NEVER set pass=false or reject a character because their outfit is a declared VRoid catalogue substitution for an unfeasible DIRECTOR.md wish (layering, custom colour, pattern, cardigan/overshirt). Set pass=false (and populate blocking[]) for clear, objective defects directly visible in the rendered pixels OR blocking telemetry: an empty room with zero visible characters when actors are listed, blank/corrupted/unreadable dark frames, severe geometry/desk clipping, camera under furniture, springBone hair explosion, missing narrative props required by the action, the primary speaking/subject character out of frame or blocked behind another actor/object, or broken 180-degree continuity. Use limbContacts as timecoded leads. Treat clearly visible unintended limb penetration into furniture or another body part as blocking, and avoid rejecting intended contacts or a proxy warning alone. For each action in actionEvidence, inspect the dedicated before/contact/after images against the stated intention. Treat an unreadable decisive action (missing subject, concealed contact, or unclear ownership after transfer) as blocking. Give each correction with the displayed cut ID, time in seconds, and a concrete edit. Put other stylistic/editorial suggestions (wanting different lighting mood or minor framing polish) into warnings[] and shotFeedback[] while keeping pass=true when no objective defect is present. Return STRICT JSON ONLY: {"pass": boolean, "blocking": string[], "warnings": string[], "shotFeedback": string[]}. Episode context & QA: ${JSON.stringify(visionContext)}${deltaSection}`;

    const actionImage = hasActionSheet ? await encodeVisionImage(actionEvidencePath, 2048) : null;
    const contactImages = await Promise.all(contactSheetEntries.map((e) => encodeVisionImage(e.path, 1600)));

    if (parentReviewEnabled) {
      try {
        const board = await encodeVisionImage(boardPath, 1920);
        const images = [board];
        if (actionImage) images.push(actionImage);
        images.push(...contactImages);
        if (fs.existsSync(motionStripsPath)) {
          images.push(await encodeVisionImage(motionStripsPath, 1280));
        }
        const review = await requestParentReview(requestId, buildVisionPrompt(), images.map(({ mimeType, data }) => ({ mime: mimeType, data })));
        recordVisionReview(parseVisionJson(review.text));
        reviewerUsed = { provider: review.provider, model: review.model };
      } catch (error) {
        warnings.push(`VISION_REVIEW_FAILED: ${String(error.message || error).slice(0, 180)}`);
      }
    } else if ((prefProvider === 'gemini' || (!prefProvider && geminiKey)) && geminiKey) {
      try {
        const boardImg = await encodeVisionImage(boardPath, 1280);
        const parts = [
          { text: buildVisionPrompt() },
          { inlineData: { mimeType: boardImg.mimeType, data: boardImg.data } },
        ];
        if (actionImage) parts.push({ inlineData: actionImage });
        if (fs.existsSync(motionStripsPath)) {
          const msImg = await encodeVisionImage(motionStripsPath, 1024);
          parts.push({ inlineData: { mimeType: msImg.mimeType, data: msImg.data } });
        }
        if (fs.existsSync(blockingMapPath)) {
          const bmImg = await encodeVisionImage(blockingMapPath, 1024);
          parts.push({ inlineData: { mimeType: bmImg.mimeType, data: bmImg.data } });
        }
        const gResp = await fetchJson(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts }],
              generationConfig: {
                responseMimeType: 'application/json',
                thinkingConfig: { thinkingBudget: 1024 },
              },
            }),
          },
          60000
        );
        const rawTxt = gResp?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        recordVisionReview(parseVisionJson(rawTxt));
      } catch (err) {
        warnings.push(`VISION_REVIEW_SKIPPED: ${String(err.message || err).slice(0, 120)}`);
      }
    } else if ((prefProvider === 'openai' || (!prefProvider && !geminiKey && openaiKey)) && openaiKey) {
      const promptText = buildVisionPrompt();
      const isOfficialOpenAi = /^https:\/\/api\.openai\.com(\/|$)/i.test(openaiBase);
      const callOpenAiVision = async (includeExtras, timeoutMs, disableThinking = !isOfficialOpenAi) => {
        const boardImg = await encodeVisionImage(boardPath, 1280);
        const content = [
          { type: 'text', text: promptText },
          { type: 'image_url', image_url: { url: `data:${boardImg.mimeType};base64,${boardImg.data}`, detail: 'high' } },
        ];
        if (actionImage) {
          content.push({ type: 'image_url', image_url: { url: `data:${actionImage.mimeType};base64,${actionImage.data}`, detail: 'high' } });
        }
        if (includeExtras) {
          if (fs.existsSync(motionStripsPath)) {
            const msImg = await encodeVisionImage(motionStripsPath, 1024);
            content.push({ type: 'image_url', image_url: { url: `data:${msImg.mimeType};base64,${msImg.data}`, detail: 'low' } });
          }
          if (fs.existsSync(blockingMapPath)) {
            const bmImg = await encodeVisionImage(blockingMapPath, 1024);
            content.push({ type: 'image_url', image_url: { url: `data:${bmImg.mimeType};base64,${bmImg.data}`, detail: 'low' } });
          }
        }
        const reqBody = {
          model: process.env.WHATIF_REVIEW_MODEL || 'gpt-4o-mini',
          response_format: { type: 'json_object' },
          messages: [{ role: 'user', content }],
        };
        if (disableThinking) {
          reqBody.chat_template_kwargs = { enable_thinking: false };
        }
        const oResp = await fetchJson(
          `${openaiBase}/chat/completions`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openaiKey}` },
            body: JSON.stringify(reqBody),
          },
          timeoutMs
        );
        const rawTxt = oResp?.choices?.[0]?.message?.content || '';
        return parseVisionJson(rawTxt);
      };
      try {
        try {
          recordVisionReview(await callOpenAiVision(true, 55000, !isOfficialOpenAi));
        } catch (firstErr) {
          // Retry without supplemental motion strips and blocking map, retaining action evidence
          const retryDisableThinking = !isOfficialOpenAi && !String(firstErr?.message || '').includes('400');
          recordVisionReview(await callOpenAiVision(false, 50000, retryDisableThinking));
          warnings.push(`VISION_REVIEW_FALLBACK_WITHOUT_OPTIONAL_SHEETS: ${String(firstErr.message || firstErr).slice(0, 80)}`);
        }
      } catch (err) {
        warnings.push(`VISION_REVIEW_SKIPPED: ${String(err.message || err).slice(0, 120)}`);
      }
    }

    if (!visionReviewUsed) blocking.push('VISION_REVIEW_REQUIRED: configure a supported vision reviewer and retry');
    if (inputHash !== hashRenderFiles(episodeRenderFiles(epDir)) || artifactHash !== computeEpisodeArtifactHash(epDir)) {
      throw new Error('Episode or board changed during review; run the board and review again');
    }
    let acceptedWithLimitations = [];
    let persistentCuts = {};
    if (visionReviewUsed) {
      const historyPath = path.join(REVIEWS_3D_DIR, `${slug}.vision-history.json`);
      const persisted = applyVisionPersistence({
        blocking,
        warnings,
        history: readJsonSafe(historyPath, {}),
        inputHash,
        cutHashes: Object.fromEntries(cuts.map((c) => [c.id, crypto.createHash('sha256').update(JSON.stringify(c)).digest('hex').slice(0, 16)])),
        qaCuts: qa.cuts || [],
        // Derived from the round cap so a cut is accepted with limitations before the crew stops.
        limit: reviewLimitsFromEnv().persistLimit,
      });
      blocking.splice(0, blocking.length, ...persisted.blocking);
      warnings.splice(0, warnings.length, ...persisted.warnings);
      acceptedWithLimitations = persisted.accepted;
      persistentCuts = persisted.persistentCuts;
      fs.mkdirSync(REVIEWS_3D_DIR, { recursive: true });
      fs.writeFileSync(historyPath, JSON.stringify(persisted.history, null, 2));
    }
    const pass = blocking.length === 0;
    const payload = {
      slug,
      pass,
      blocking,
      warnings,
      acceptedWithLimitations,
      persistentCuts,
      shotFeedback,
      visionReviewUsed,
      ...(reviewerUsed ? { reviewer: reviewerUsed } : {}),
      inputHash,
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
    const fixHints = [...new Set([
      ...(qa.fixHints || []),
      ...(qa.cuts || []).flatMap((c) => c.fixHints || []),
      ...[...blocking, ...warnings].map((msg) => {
        const built = buildQaFixHint(msg);
        if (!built) return null;
        return `${built.cutId ? `[${built.cutId}] ` : ''}${built.code}: ${built.hint}`;
      }).filter(Boolean),
      ...(qa.axisJumps || []).map((j) => {
        const built = buildQaFixHint({ code: 'AXIS_JUMP_180', cutId: j.cutId });
        return built ? `[${j.cutId}] ${built.code}: ${built.hint}` : null;
      }).filter(Boolean),
    ])];
    return { ok: true, verdictPath, ...payload, fixHints, signature };
  }

  if (name === 'studio3d_render_video') {
    const slug = String(args.slug || '').trim().toLowerCase();
    if (!CLEAN_SLUG_RE.test(slug)) throw new Error('Invalid episode slug: ' + slug);
    if (args.force) throw new Error('Use preview:true to export a working preview');
    const preview = args.preview === true;
    if (!preview && args.frames) throw new Error('Frame overrides are only available for previews');
    const epDir = path.join(EPISODES_DIR, slug);
    const input = readJsonSafe(path.join(epDir, 'episode_3d.json'), null);
    if (input?.slug !== slug) throw new Error('Save this episode with studio3d_write_episode first');
    const skipRender = /^(1|true|yes|on)$/i.test(
      String(process.env.WHATIF_SKIP_RENDER || process.env.WHATIF_3D_SKIP_RENDER || '').trim()
    );
    if (skipRender && !preview) {
      const verdict = readJsonSafe(path.join(REVIEWS_3D_DIR, slug + '.verdict.json'), null);
      if (!verdict) throw new Error('Run studio3d_render_board and studio3d_request_review first');
      const { signature, ...payload } = verdict;
      if (!verifyReviewHmac(payload, signature) || verdict.slug !== slug) throw new Error('Reviewer verdict signature mismatch');
      if (!verdict.pass || !verdict.visionReviewUsed) throw new Error('Reviewer verdict failed: ' + JSON.stringify(verdict.blocking));
      await buildEpisode(epDir);
      return {
        ok: true,
        skipped: true,
        reason: 'WHATIF_SKIP_RENDER is active (preview-only mode)',
        previewUrl: `http://127.0.0.1:3105/preview/${slug}/`,
      };
    }
    if (preview) await buildEpisode(epDir);
    const snapshot = createRenderSnapshot(epDir);
    try {
      const out = path.join(epDir, 'out');
      const stagedOut = path.join(snapshot.root, 'out');
      fs.mkdirSync(stagedOut, { recursive: true });
      let audioArg;
      if (preview) {
        audioArg = (await mixEpisodeAudio(snapshot.root))?.out;
      } else {
        const verdict = readJsonSafe(path.join(REVIEWS_3D_DIR, slug + '.verdict.json'), null);
        if (!verdict) throw new Error('Run studio3d_render_board and studio3d_request_review first');
        const { signature, ...payload } = verdict;
        if (!verifyReviewHmac(payload, signature) || verdict.slug !== slug) throw new Error('Reviewer verdict signature mismatch');
        if (!verdict.pass || !verdict.visionReviewUsed) throw new Error('Reviewer verdict failed: ' + JSON.stringify(verdict.blocking));
        for (const name of ['board.png', 'motion_strips.png', 'action_evidence.png', 'qa_summary.json', 'review-audio.wav']) {
          const source = path.join(out, name);
          if (fs.existsSync(source)) fs.copyFileSync(source, path.join(stagedOut, name));
        }
        if (snapshot.hash !== verdict.inputHash || computeEpisodeArtifactHash(snapshot.root) !== verdict.artifactHash) {
          throw new Error('Render inputs or board changed after review; run the board and review again');
        }
        const stagedAudio = path.join(stagedOut, 'review-audio.wav');
        if (fs.existsSync(path.join(snapshot.root, 'audio.wav')) && !fs.existsSync(stagedAudio)) throw new Error('Reviewed audio is missing');
        if (fs.existsSync(stagedAudio)) audioArg = stagedAudio;
      }
      const kind = preview ? 'preview' : 'final';
      const mode = preview ? 'episode-preview' : 'episode-render';
      const previewFrames = preview ? Math.min(180, Math.max(1, Number(args.frames) || 180)) : 0;
      const cliArgs = ['run', 'modal_t4_render.py', '--mode', mode, '--episode-dir', snapshot.root, '--frames', String(previewFrames)];
      if (audioArg) cliArgs.push('--audio', audioArg);
      const { stdout } = await execFileAsync('modal', cliArgs, { cwd: STUDIO_DIR, timeout: 900000, maxBuffer: 10 * 1024 * 1024 });
      fs.mkdirSync(out, { recursive: true });
      const filename = slug + '-' + kind + '.mp4';
      const mp4Path = path.join(out, filename);
      const report = JSON.parse(fs.readFileSync(path.join(stagedOut, 'render_report.json'), 'utf8'));
      fs.copyFileSync(path.join(stagedOut, filename), mp4Path);
      report.mp4_path = mp4Path;
      fs.writeFileSync(path.join(out, preview ? 'preview_report.json' : 'render_report.json'), JSON.stringify(report, null, 2));
      return { ok: true, report, logTail: stdout.slice(-600) };
    } finally {
      snapshot.dispose();
    }
  }

  throw new Error(`Unknown tool: ${name}`);
}

async function handleJsonRpcMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;
  if (!method && parentReviews.has(id)) {
    const pending = parentReviews.get(id);
    parentReviews.delete(id);
    clearTimeout(pending.timer);
    if (msg.error) pending.reject(new Error(msg.error.message));
    else pending.resolve(msg.result);
    return;
  }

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
        const res = await handleTool(toolName, toolArgs, id);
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
