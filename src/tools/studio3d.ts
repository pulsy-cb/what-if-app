import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ImagePart, Provider } from '../orchestrator/providers/types.js';
import type { Artifact, JsonSchema, Tool, ToolContext, ToolResult } from './types.js';
import { PROP_RECIPE_SCHEMA, ROOM_RECIPE_SCHEMA } from './studio3d-schemas.js';

type PendingReq = {
  resolve: (val: any) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
  reviewer?: Provider;
  signal?: AbortSignal;
};

class Studio3DMcpClient {
  private child: ChildProcessWithoutNullStreams | null = null;
  private buffer = '';
  private stderrTail = '';
  private nextId = 1;
  private pending = new Map<number, PendingReq>();
  private initPromise: Promise<void> | null = null;

  private resolveServerPath(): string {
    const candidates = [
      process.env.STUDIO3D_MCP_SERVER || '',
      '/app/studio-3d/mcp/server.mjs',
      path.resolve(process.cwd(), 'studio-3d/mcp/server.mjs'),
    ].filter(Boolean);
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
    throw new Error(`studio-3d/mcp/server.mjs not found (tried: ${candidates.join(', ')})`);
  }

  private ensureStarted(): Promise<void> {
    if (this.child && !this.child.killed && this.initPromise) return this.initPromise;

    const serverPath = this.resolveServerPath();
    const studioDir = path.resolve(path.dirname(serverPath), '..');
    const repoRoot = process.env.WHATIF_3D_REPO_ROOT || path.resolve(studioDir, '..');

    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      WHATIF_3D_PARENT_REVIEW: '1',
      WHATIF_3D_REPO_ROOT: repoRoot,
      STUDIO3D_EPISODES_DIR: process.env.STUDIO3D_EPISODES_DIR || '/data/episodes-3d',
      STUDIO3D_CHARS_DIR: process.env.STUDIO3D_CHARS_DIR || '/data/characters',
      STUDIO3D_ROOMS_DIR: process.env.STUDIO3D_ROOMS_DIR || '/data/rooms-3d',
      STUDIO3D_PROPS_DIR: process.env.STUDIO3D_PROPS_DIR || '/data/props-3d',
    };
    if (!childEnv.MODAL_TOKEN_ID?.trim()) delete childEnv.MODAL_TOKEN_ID;
    if (!childEnv.MODAL_TOKEN_SECRET?.trim()) delete childEnv.MODAL_TOKEN_SECRET;
    if (fs.existsSync('/home/node/.modal.toml') && !fs.existsSync(path.join(childEnv.HOME || '', '.modal.toml'))) {
      childEnv.HOME = '/home/node';
    }

    const child = spawn('node', [serverPath], {
      cwd: studioDir,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: childEnv,
    });
    this.child = child;
    this.buffer = '';

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      let idx: number;
      while ((idx = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (!line) continue;
        let msg: any;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.method === 'studio3d/reviewVision') {
          const pending = this.pending.get(msg.params?.requestId);
          void this.reviewVision(child, msg, pending);
          continue;
        }
        if (msg.id !== undefined && this.pending.has(msg.id)) {
          const req = this.pending.get(msg.id)!;
          this.pending.delete(msg.id);
          clearTimeout(req.timer);
          if (msg.error) {
            req.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          } else {
            req.resolve(msg.result);
          }
        }
      }
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-4096);
    });

    const rejectAll = (msg: string) => {
      for (const [, req] of this.pending) {
        clearTimeout(req.timer);
        req.reject(new Error(msg));
      }
      this.pending.clear();
      if (this.child === child) {
        this.child = null;
        this.initPromise = null;
      }
    };

    child.on('error', (err) => {
      rejectAll(`studio-3d MCP error: ${err?.message || err}`);
    });
    child.stdin.on('error', (err) => {
      rejectAll(`studio-3d MCP stdin error: ${err?.message || err}`);
    });
    child.on('exit', (code) => {
      const tail = this.stderrTail.trim();
      rejectAll(`studio-3d MCP server exited (${code ?? 'signal'})${tail ? `: ${tail.slice(-400)}` : ''}`);
    });

    this.initPromise = this.sendRpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'whatif-orchestrator', version: '1.0.0' },
    }, 15_000).then(() => undefined).catch((err) => {
      try { child.kill(); } catch {}
      if (this.child === child) {
        this.child = null;
        this.initPromise = null;
      }
      throw err;
    });

    return this.initPromise;
  }

  private async reviewVision(child: ChildProcessWithoutNullStreams, msg: any, pending?: PendingReq): Promise<void> {
    const { prompt, images } = msg.params || {};
    const respond = (payload: object) => {
      if (!child.killed && child.stdin.writable) child.stdin.write(JSON.stringify({
        jsonrpc: '2.0', id: msg.id, ...payload,
      }) + '\n');
    };
    try {
      if (!pending?.reviewer || typeof prompt !== 'string' || !Array.isArray(images) || !images.length ||
          !images.every((part: ImagePart) => typeof part?.data === 'string' && /^image\/(png|jpeg)$/.test(part.mime))) {
        throw new Error('No eligible project vision reviewer or review images');
      }
      const result = await pending.reviewer.chat({
        messages: [{ role: 'user', content: prompt, images }],
        tools: [],
        requireImages: true,
        signal: AbortSignal.any([AbortSignal.timeout(180_000), ...(pending.signal ? [pending.signal] : [])]),
      });
      if (!result.text.trim()) throw new Error('The selected reviewer returned an empty verdict');
      respond({ result: { text: result.text, provider: pending.reviewer.id, model: pending.reviewer.model } });
    } catch (error) {
      // Avoid copying upstream response bodies or credentials into the agent context.
      const message = error instanceof Error && error.message === 'The selected reviewer must accept images'
        ? error.message
        : 'Project vision reviewer failed. Verify the selected model, credentials and image support.';
      respond({ error: { code: -32000, message } });
    }
  }

  private sendRpc(method: string, params: unknown, timeoutMs: number, signal?: AbortSignal, reviewer?: Provider): Promise<any> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        return reject(new Error(`studio-3d ${method} aborted`));
      }
      if (!this.child || this.child.killed) {
        return reject(new Error('studio-3d MCP child is not running'));
      }
      const id = this.nextId++;
      const onAbort = () => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          clearTimeout(timer);
          reject(new Error(`studio-3d tool call aborted (${method})`));
        }
      };
      const timer = setTimeout(() => {
        if (signal) signal.removeEventListener('abort', onAbort);
        this.pending.delete(id);
        const tail = this.stderrTail.trim();
        reject(new Error(`studio-3d MCP timeout after ${Math.round(timeoutMs / 1000)}s on ${method}${tail ? ` | ${tail.slice(-300)}` : ''}`));
      }, timeoutMs);
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      this.pending.set(id, {
        resolve: (v) => {
          if (signal) signal.removeEventListener('abort', onAbort);
          resolve(v);
        },
        reject: (e) => {
          if (signal) signal.removeEventListener('abort', onAbort);
          reject(e);
        },
        timer,
        reviewer,
        signal,
      });
      const line = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
      try {
        this.child.stdin.write(line);
      } catch (err: any) {
        this.pending.delete(id);
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
        reject(new Error(`studio-3d MCP write failed: ${err?.message || err}`));
      }
    });
  }

  async callTool(name: string, args: Record<string, unknown>, timeoutMs = 900_000, signal?: AbortSignal, reviewer?: Provider): Promise<any> {
    await this.ensureStarted();
    return this.sendRpc('tools/call', { name, arguments: args }, timeoutMs, signal, reviewer);
  }

  close(): void {
    for (const [, req] of this.pending) {
      clearTimeout(req.timer);
      req.reject(new Error('studio-3d MCP client closed'));
    }
    this.pending.clear();
    if (this.child) {
      try { this.child.kill(); } catch {}
      this.child = null;
      this.initPromise = null;
    }
  }
}

const mcpClient = new Studio3DMcpClient();

export function closeStudio3DMcpClient(): void {
  mcpClient.close();
}

function stripNoiseLines(txt: string): string {
  return txt.replace(/(?:THREE\.BufferGeometry\.toNonIndexed\(\): BufferGeometry is already non-indexed\.\r?\n?)+/g, '');
}

function makeTool(
  name: string,
  description: string,
  schema: JsonSchema,
  { timeoutMs = 300_000, mutating = true }: { timeoutMs?: number; mutating?: boolean } = {},
): Tool {
  return {
    name,
    description,
    schema,
    policy: 'auto',
    mutating,
    async run(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
      let res: any;
      try {
        const reviewer = name === 'studio3d_request_review' ? ctx.reviewProvider?.() : null;
        if (name === 'studio3d_request_review' && (!reviewer || reviewer.id === 'mock')) {
          return { ok: false, summary: 'Select an enabled vision reviewer for this project before requesting 3D review.' };
        }
        res = await mcpClient.callTool(name, args ?? {}, timeoutMs, ctx.signal, reviewer ?? undefined);
      } catch (err: any) {
        return { ok: false, summary: String(err?.message || err) };
      }
      const rawJoined = Array.isArray(res?.content)
        ? res.content.map((c: any) => String(c?.text ?? '')).filter(Boolean).join('\n')
        : JSON.stringify(res ?? {});
      const rawText = stripNoiseLines(rawJoined);
      if (res?.isError) {
        const errSummary = rawText.length > 12_000 ? '...\n' + rawText.slice(-11_800) : rawText;
        return { ok: false, summary: errSummary };
      }
      let parsed: any = undefined;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = rawText;
      }

      const artifacts: Artifact[] = [];
      const mirroredPaths: string[] = [];
      const seenSrc = new Set<string>();
      const mirrorImageFile = (srcPath: unknown) => {
        if (typeof srcPath !== 'string' || !srcPath) return;
        const resolved = path.resolve(srcPath);
        if (seenSrc.has(resolved)) return;
        seenSrc.add(resolved);
        const ext = path.extname(srcPath).toLowerCase();
        if (ext !== '.png' && ext !== '.jpg' && ext !== '.jpeg') return;
        try {
          if (!fs.existsSync(srcPath)) return;
          const rel = `out/3d/${path.basename(srcPath)}`;
          const destPath = path.join(ctx.projectRoot, rel);
          fs.mkdirSync(path.dirname(destPath), { recursive: true });
          fs.copyFileSync(srcPath, destPath);
          const mime = ext === '.png' ? 'image/png' : 'image/jpeg';
          artifacts.push({ kind: 'image', path: rel, mime });
          mirroredPaths.push(rel);
        } catch {
          /* ignore non-fatal mirror failure */
        }
      };

      if (parsed && typeof parsed === 'object' && ctx?.projectRoot) {
        const imgKeys = ['board_path', 'boardPath', 'motion_strips_path', 'motionStripsPath', 'actionEvidencePath', 'blocking_map_path', 'blockingMapPath', 'previewFullPath', 'previewPortraitPath', 'previewFacePath', 'previewFace34Path', 'inspect_path', 'inspectImagePath', 'imagePath'];
        for (const k of imgKeys) {
          mirrorImageFile(parsed[k]);
        }
        if (Array.isArray(parsed.sheetPaths)) {
          for (const p of parsed.sheetPaths) mirrorImageFile(p);
        }
        if (Array.isArray(parsed.sheets)) {
          for (const s of parsed.sheets) mirrorImageFile(s?.path);
        }
      }

      const suffix = mirroredPaths.length
        ? `\n[mirrored for view_image: ${mirroredPaths.join(', ')}]`
        : '';
      const baseSummary = rawText.length > 11_800 ? rawText.slice(0, 11_700) + '\n...[truncated]' : rawText;
      return {
        ok: true,
        summary: baseSummary + suffix,
        data: parsed,
        ...(artifacts.length ? { artifacts } : {}),
      };
    },
  };
}

export const studio3dTools: Tool[] = [
  makeTool(
    'studio3d_status',
    'Check health of the 3D Studio stack: VRoid Character API (:8787), Nouveau TTS/ASR API (:8005), Modal GPU T4 CLI, cached VRM characters, .vrma gestures, and Polyfork rooms.',
    { type: 'object', properties: {}, additionalProperties: false },
    { timeoutMs: 30_000, mutating: false },
  ),
  makeTool(
    'studio3d_list_kits',
    'Browse the 58+ ready-made Polyfork scene kits (neighborhoods, waterfronts, cafes, schools, hospitals, cities). ALWAYS check kits BEFORE building a custom room from isolated props.',
    {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional keyword filter (e.g. "street", "coast", "cafe", "school", "village").' },
        limit: { type: 'integer', description: 'Max results (default 40).' },
      },
      additionalProperties: false,
    },
    { timeoutMs: 30_000, mutating: false },
  ),
  makeTool(
    'studio3d_get_kit',
    'Inspect all buildings, tiles, props, terrain, and composition metadata of a Polyfork kit so you can adapt a coherent ready-made environment.',
    {
      type: 'object',
      properties: {
        kitId: { type: 'string', description: 'Kit ID from studio3d_list_kits (e.g. "japanese-suburban-city-street-baa482", "coast-and-boardwalk-d883fd").' },
      },
      required: ['kitId'],
      additionalProperties: false,
    },
    { timeoutMs: 30_000, mutating: false },
  ),
  makeTool(
    'studio3d_search_polyfork',
    'Search the LIVE polyfork.dev catalog (3,673+ free .mjs 3D assets, sizes, pivots, kits) with automatic local cache fallback.',
    {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keyword to match title, id, class, or kit.' },
        assetClass: { type: 'string', description: 'Optional class filter (prop, building, vehicle).' },
        kit: { type: 'string', description: 'Optional kit filter.' },
        freeOnly: { type: 'boolean', description: 'Only return free assets (default true).' },
        limit: { type: 'integer', description: 'Max results (default 25).' },
      },
      additionalProperties: false,
    },
    { timeoutMs: 30_000, mutating: false },
  ),
  makeTool(
    'studio3d_search_polypizza',
    'Search Poly Pizza (low-poly CC0/CC-BY GLB models) for a story object that Polyfork and the built-in props lack (a mug, a letter, a toy, a lamp). Returns title, category, triangles, licence, thumbnail URL. Real size is NOT in the search: call studio3d_get_polypizza on the best candidates.',
    {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'English keyword, e.g. "coffee mug", "envelope", "teddy bear".' },
        category: { type: 'string', description: 'Optional category name filter, e.g. "Furniture", "Food", "Objects".' },
        limit: { type: 'integer', description: 'Max results (default 12, max 32).' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    { timeoutMs: 30_000, mutating: false },
  ),
  makeTool(
    'studio3d_get_polypizza',
    'Download a Poly Pizza model (once, cached) and MEASURE it. Returns its native size, licence, attribution and the exact piece to paste into cut.pieces: { id, kind: "glb", model, height | length, pos }. Models come in arbitrary units: always set height (metres, vertical) or length (metres, longest horizontal) to the real-world size of the object.',
    {
      type: 'object',
      properties: { id: { type: 'string', description: 'Poly Pizza model id from studio3d_search_polypizza.' } },
      required: ['id'],
      additionalProperties: false,
    },
    { timeoutMs: 90_000 },
  ),
  makeTool(
    'studio3d_list_rooms',
    'List all ready-to-use audited 3D rooms in data/rooms-3d/ (classroom, bedroom, living_room, office, corridor, cafe, street + custom rooms) AND all curated location colour palettes (room.palette).',
    { type: 'object', properties: {}, additionalProperties: false },
    { timeoutMs: 30_000, mutating: false },
  ),
  makeTool(
    'studio3d_save_room',
    'Validate, auto-download any new Polyfork .mjs assets, audit (0 collisions), and save a custom room recipe into data/rooms-3d/<name>.json. Supports room.palette (named preset from studio3d_list_rooms or { wallColor, floorColor, accentColor, fabricColor, trimColor }). Every item needs a unique id and an asset, and exactly one placement mode (againstWall | nextTo | inFrontOf | onSurfaceOf | free x/z); rotY is in radians. Start from studio3d_list_rooms / studio3d_get_kit recipes rather than from scratch.',
    {
      type: 'object',
      properties: {
        recipe: ROOM_RECIPE_SCHEMA,
        overwrite: { type: 'boolean', description: 'Replace an existing custom room of the same name (previous version is backed up). Built-in presets can never be overwritten.' },
      },
      required: ['recipe'],
      additionalProperties: false,
    },
    { timeoutMs: 120_000 },
  ),
  makeTool(
    'studio3d_inspect_room',
    'Render a 4-view orthographic+perspective PNG inspection sheet of any compiled room on Modal GPU T4.',
    {
      type: 'object',
      properties: {
        room: { description: 'Room name (e.g. "classroom", "cafe", or custom name) OR inline custom recipe object.' },
      },
      required: ['room'],
      additionalProperties: false,
    },
    { timeoutMs: 300_000, mutating: false },
  ),
  makeTool(
    'studio3d_wardrobe_brief',
    'Return a compact summary of the real VRoid wardrobe catalogue (:8787, cached with static fallback) and its hard rules (one layer per slot, fixed non-recolourable garment colours, no custom patterns/logos, beard via face.facialHair). Pass an optional `wish` string to map a wished outfit onto real catalogue picks and list required substitutions.',
    {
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
    { timeoutMs: 20_000, mutating: false },
  ),
  makeTool(
    'studio3d_vroid_catalog',
    'Query the local VRoid Character Studio catalog (:8787/api/catalog) to browse faceSets, iris, eyebrow, eyelash, eyeline, mouth, face_skin, morphs, hairSets, clothingSets, tops, bottoms, shoes, and skin/hair swatches.',
    {
      type: 'object',
      properties: {
        category: { type: 'string', description: 'Optional category filter (faceSets, iris, eyebrow, eyelash, eyeline, mouth, face_skin, morphs, hairSets, clothingSets, tops, bottoms, shoes, glasses, hat).' },
        gender: { type: 'string', description: 'Optional gender filter ("female", "male", "unisex").' },
        query: { type: 'string', description: 'Optional FR/EN keyword search.' },
        limit: { type: 'integer', description: 'Max items (default 40).' },
      },
      additionalProperties: false,
    },
    { timeoutMs: 30_000, mutating: false },
  ),
  makeTool(
    'studio3d_list_characters',
    'List all available VRM 1.0 characters in data/characters/catalog.json.',
    { type: 'object', properties: {}, additionalProperties: false },
    { timeoutMs: 20_000, mutating: false },
  ),
  makeTool(
    'studio3d_create_character',
    'Generate a custom VRM 1.0 character via :8787 with distinct face/morphs, outfit, and optional top-level makeup, download .vrm + previews, and register in catalog.json.',
    {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Clean snake_case/kebab-case character id.' },
        label: { type: 'string', description: 'Human-readable label.' },
        description: { type: 'string', description: 'Short appearance summary.' },
        substitutions: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional VRoid catalogue substitutions made relative to DIRECTOR.md (e.g. ["cardigan terracotta -> Sweat à capuche rouge (cardigan indisponible)"]).',
        },
        wardrobeNotes: {
          type: 'string',
          description: 'Optional short note summarizing wardrobe adaptation to VRoid catalogue.',
        },
        recipe: { type: 'object', description: 'JSON recipe for POST :8787/api/characters (gender, proportions, skin, face: { faceSet, ... }, hair: { hairSet: "hairset-n00-...", color: "#rrggbb" } — exact key hairSet, outfit: { tops, bottoms, onepiece, shoes, ... }, morphs, style, top-level makeup).' },
      },
      required: ['id', 'recipe'],
      additionalProperties: false,
    },
    { timeoutMs: 180_000 },
  ),
  makeTool(
    'studio3d_create_character_variant',
    'Create an outfit, hairstyle, makeup, or morphology variant of an existing :8787 character.',
    {
      type: 'object',
      properties: {
        baseId: { type: 'string', description: 'Existing character id in catalog.json.' },
        variantId: { type: 'string', description: 'New variant id.' },
        label: { type: 'string', description: 'Variant label.' },
        substitutions: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional VRoid catalogue substitutions made relative to DIRECTOR.md.',
        },
        wardrobeNotes: {
          type: 'string',
          description: 'Optional short note summarizing wardrobe adaptation to VRoid catalogue.',
        },
        patch: { type: 'object', description: 'Partial recipe patch (outfit: { tops, bottoms, ... }, hair: { hairSet: "hairset-n00-...", color: "#rrggbb" }, top-level makeup, face, proportions, morphs).' },
      },
      required: ['baseId', 'variantId', 'patch'],
      additionalProperties: false,
    },
    { timeoutMs: 180_000 },
  ),
  makeTool(
    'studio3d_list_gestures',
    'List all available binary .vrma and Mixamo gestures in studio-3d/gestures/ with lifecycle policy (loop vs oneshot_return/oneshot_hold).',
    { type: 'object', properties: {}, additionalProperties: false },
    { timeoutMs: 20_000, mutating: false },
  ),
  makeTool(
    'studio3d_create_gesture',
    'Author and save a new binary .vrma upper-body gesture clip from declarative bone Euler keyframes.',
    {
      type: 'object',
      properties: {
        spec: {
          type: 'object',
          description: '{ name, duration?, loop?, tracks: { rightUpperArm: [{ t, eulerDeg: [x,y,z] }], ... } }',
        },
      },
      required: ['spec'],
      additionalProperties: false,
    },
    { timeoutMs: 30_000 },
  ),
  makeTool(
    'studio3d_list_sfx',
    'List available storytime SFX clips.',
    { type: 'object', properties: {}, additionalProperties: false },
    { timeoutMs: 20_000, mutating: false },
  ),
  makeTool(
    'studio3d_create_episode',
    'Create a 3D episode workspace in data/episodes-3d/<slug>/ from a :8005 videoId (with prepareVoice: true), fromProject, or a standalone script.',
    {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Clean episode slug.' },
        videoId: { type: 'string', description: 'Optional :8005 video ID.' },
        prepareVoice: { type: 'boolean', description: 'Run TTS + ASR automatically if needed (default false).' },
        fromProject: { type: 'string', description: 'Optional existing 2D project slug.' },
        maxSec: { type: 'number', description: 'Optional duration cap in seconds.' },
        title: { type: 'string', description: 'Episode title.' },
        aspect: { type: 'string', enum: ['9:16', '16:9'], description: 'Aspect ratio (default 9:16).' },
        lang: { type: 'string', enum: ['fr', 'en'], description: 'Narration language.' },
        script: { type: 'string', description: 'Optional standalone narration text.' },
      },
      required: ['slug'],
      additionalProperties: false,
    },
    { timeoutMs: 900_000 },
  ),
  makeTool(
    'studio3d_shot_words',
    'Return indexed spoken words ([i@sec | f<frame>]) per cut, across the episode, or within a time window.',
    {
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
    { timeoutMs: 20_000, mutating: false },
  ),
  makeTool(
    'studio3d_plan_shots',
    'Mirrors 2D whatif_plan_shots: direct the word-anchored cut (fromWord, room, cam: establishing|wide|medium|close|deep|ots|pov|detail|top|phone, angle: low|level|high, view: front|reverse|profile|back|three_quarter, zone, move, look, lighting, foreground, transition, vfx), build plan.json + modular shots/C01..CN.json skeletons, and check 9:16/16:9 rhythm.',
    {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        mood: { type: 'string', description: 'Atmosphere mood: horror | tension | warm | quirky | mystery.' },
        time: { type: 'string', description: 'Time of day: day | dusk | night.' },
        defaultRoom: { type: 'string', description: 'Default room name for cuts.' },
        title: { type: 'string', description: 'Optional episode title.' },
        cast: { type: 'array', description: 'Optional cast list [{ id, label, vrmFile, substitutions?: string[] }].', items: { type: 'object' } },
        dialogueSpans: { type: 'array', description: 'Optional dialogue spans [{ speaker, startWord, endWord }].', items: { type: 'object' } },
        shots: { type: 'array', description: 'Array of planned cuts: [{ id?, fromWord, room?, cam?: "establishing"|"wide"|"medium"|"close"|"deep"|"ots"|"pov"|"detail"|"top"|"phone", angle?: "low"|"level"|"high", side?, view?: "front"|"reverse"|"profile"|"back"|"three_quarter", zone?, move?, look?: "vibrant"|"drama"|"memory"|"tension"|"revelation"|"nightmare"|"rewind", grade?, lighting?, foreground?, fg?, transition?, vfx?, label? }].', items: { type: 'object' } },
        roomInteractions: { type: 'object', description: 'Optional per-room interaction contracts ({ [roomName]: { walkCorridors, handovers, graspables, seating, cameraZones } }).' },
        append: { type: 'boolean', description: 'Append window to existing plan.json.' },
        finalize: { type: 'boolean', description: 'Assemble episode_3d.json immediately (default true).' },
      },
      required: ['slug', 'shots'],
      additionalProperties: false,
    },
    { timeoutMs: 30_000 },
  ),
  makeTool(
    'studio3d_episode_pin',
    'Mirrors 2D whatif_episode_pin: return language/POV/narrator locks, DIRECTOR.md/staging readiness, resolved cast outfits/previews, and exact [word@sec] timings per planned cut.',
    {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
      },
      required: ['slug'],
      additionalProperties: false,
    },
    { timeoutMs: 20_000, mutating: false },
  ),
  makeTool(
    'studio3d_write_director',
    'Write data/episodes-3d/<slug>/DIRECTOR.md (>= 200 chars) defining rooms/kits, cast silhouettes/makeup, lighting mood, and pacing before authoring shots.',
    {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        content: { type: 'string', description: 'Markdown content (>= 200 chars).' },
      },
      required: ['slug', 'content'],
      additionalProperties: false,
    },
    { timeoutMs: 20_000 },
  ),
  makeTool(
    'studio3d_stage_shots',
    'Validate staging cards BEFORE editing shots: concrete visual see (>= 25 chars), cam in establishing|wide|medium|close|deep|ots|pov|detail|top|phone, angle in low|level|high, optional view (front|reverse|profile|back|three_quarter), zone, props/focusProp/overlayType/change, and beatsCount >= 1 on cuts > 2.0s.',
    {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        cards: { type: 'array', description: 'Array of staging cards: [{ id, see, subject, room, cam: "establishing"|"wide"|"medium"|"close"|"deep"|"ots"|"pov"|"detail"|"top"|"phone", angle: "low"|"level"|"high", view?: "front"|"reverse"|"profile"|"back"|"three_quarter", zone?: string, durationSec, beatsCount, props?: string[], focusProp?: string, overlayType?: "notif"|"chat"|"story"|"title_card"|"stamp"|"tag", change?: string, people: [{ who, does }] }].', items: { type: 'object' } },
      },
      required: ['slug', 'cards'],
      additionalProperties: false,
    },
    { timeoutMs: 30_000 },
  ),
  makeTool(
    'studio3d_compile_rooms',
    'Compile Polyfork rooms + mesh-exact Rapier3D physics + A* NavMesh + Smart Sockets into scenes_compiled.json and build dist/episode-runtime.js.',
    {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        rooms: { type: 'array', description: 'Array of preset names or custom Polyfork room recipe objects.', items: {} },
        interactions: { type: 'object', description: 'Optional per-room interaction contracts ({ [roomName]: { walkCorridors, handovers, graspables, seating, cameraZones } }).' },
        frames: { type: 'integer', description: 'Physics simulation frames (default 270).' },
      },
      required: ['slug'],
      additionalProperties: false,
    },
    { timeoutMs: 180_000 },
  ),
  makeTool(
    'studio3d_list_props',
    'List built-in Storytime prop_recipe presets (12 VRM-scale props) and custom saved recipes in data/props-3d/. Use { preset: "<name>", color?, accentColor?, scale? } in rooms or cut.pieces.',
    {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional keyword filter (name, category, description).' },
        source: { type: 'string', enum: ['all', 'builtin', 'custom'], description: 'Filter source (default "all").' },
      },
      additionalProperties: false,
    },
    { timeoutMs: 15_000, mutating: false },
  ),
  makeTool(
    'studio3d_save_prop',
    'Validate and save a reusable custom prop_recipe JSON into data/props-3d/<name>.json so it can be referenced by preset name in rooms and cut.pieces.',
    {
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
    { timeoutMs: 15_000 },
  ),
  makeTool(
    'studio3d_preview_prop',
    'Validate a fallback procedural JSON prop recipe and render a 3-angle close-up sheet (3/4, front, top) on Modal GPU T4.',
    {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        name: { type: 'string', description: 'Prop name.' },
        recipe: PROP_RECIPE_SCHEMA,
      },
      required: ['slug', 'name', 'recipe'],
      additionalProperties: false,
    },
    { timeoutMs: 240_000, mutating: false },
  ),
  makeTool(
    'studio3d_edit_shot',
    'Mirrors 2D whatif_edit_shot: update a single modular cut in shots/<id>.json, reassemble episode_3d.json, and validate atomically (requires DIRECTOR.md >= 200 chars). Strict schema: camera uses cam/on/over/side/angle/move/focus (NEVER camera.shot or camera.target); pieces use pos (NEVER position); beats go in actors[i].beats or camera.beats (NEVER top-level cut.beats); overlay requires type; dialogueSpans requires speaker.',
    {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        id: { type: 'string', description: 'Cut ID (e.g. "C01").' },
        cut: {
          type: 'object',
          description: 'Cut definition matching strict 3D engine schema.',
          properties: {
            room: { type: 'string' },
            lighting: { type: 'string', enum: ['day', 'afternoon', 'overcast', 'golden', 'dusk', 'night', 'interior', 'stage', 'storm'] },
            look: { type: 'string', enum: ['vibrant', 'drama', 'memory', 'tension', 'revelation', 'nightmare', 'rewind'], description: 'Per-cut colour grade overriding episode default (vibrant | drama | memory | tension | revelation | nightmare | rewind).' },
            grade: { type: 'string', enum: ['vibrant', 'drama', 'memory', 'tension', 'revelation', 'nightmare', 'rewind'], description: 'Alias of cut.look for per-cut colour grading.' },
            subject: { type: 'string' },
            requiredProps: { type: 'array', items: { type: 'string' } },
            camera: {
              type: 'object',
              properties: {
                cam: { type: 'string', enum: ['establishing', 'wide', 'medium', 'close', 'deep', 'ots', 'pov', 'detail', 'top', 'phone'] },
                on: { type: 'string', description: 'Actor ID to frame.' },
                over: { type: 'string', description: 'Foreground shoulder actor ID for ots.' },
                side: { type: 'string', enum: ['left', 'right'] },
                angle: { type: 'string', enum: ['low', 'level', 'high'] },
                view: { type: 'string', enum: ['front', 'reverse', 'profile', 'back', 'three_quarter'], description: 'Explicit camera viewpoint relative to actor facing: front, three_quarter, profile (90 deg side), reverse (counter-shot / opposite 180 deg), back (behind actor).' },
                zone: { type: 'string', description: 'Named room sub-zone or furniture/piece id ("window", "door", "sofa", "table", "bed", "desk", "kitchen", "clock", "north", "corner_nw", or any room item id).' },
                move: { type: 'string', enum: ['push', 'pull', 'pan', 'whip', 'snap', 'still'] },
                lensMm: { type: 'number' },
                height: { type: 'number', description: 'Optional overhead camera height in metres for cam: "top".' },
                foreground: { type: 'string', enum: ['doorframe', 'plant', 'shoulder', 'lamp', 'curtain', 'chair', 'auto', 'none'], description: 'Soft-blurred 2.5D foreground depth silhouette with parallax.' },
                fg: { type: 'string', enum: ['doorframe', 'plant', 'shoulder', 'lamp', 'curtain', 'chair', 'auto', 'none'], description: 'Alias of foreground.' },
                focus: { type: 'object', description: 'Object inserts only (frame people with cam/on/side/angle/view): { type: "prop", id, offset? } | { type: "point", point: [x,y,z], offset? } | { type: "handover", offset? }' },
                group: {
                  description:
                    'Group framing. wide/establishing/deep frame EVERY actor of the cut automatically; true forces it on medium (two-shot); an array of actor ids frames only those people; false keeps a single framing on camera.on. QA fails a group shot that cuts a head off (ACTOR_CUT_OFF).',
                },
                subjects: { type: 'array', items: { type: 'string' }, description: 'Explicit actor/prop ids the camera must hold together (overrides group).' },
                beats: { type: 'array', items: { type: 'object' } },
              },
            },
            foreground: { type: 'string', enum: ['doorframe', 'plant', 'shoulder', 'lamp', 'curtain', 'chair', 'auto', 'none'], description: 'Soft-blurred 2.5D foreground depth silhouette with parallax.' },
            fg: { type: 'string', enum: ['doorframe', 'plant', 'shoulder', 'lamp', 'curtain', 'chair', 'auto', 'none'], description: 'Shorthand alias for foreground.' },
            transition: { description: 'Cut-entry kinetic transition: "whip"|"whip-left"|"whip-right"|"flash"|"fade"|"glitch"|"blackout" or { type, durSec?, color? }.' },
            vfx: { type: 'array', items: { type: 'object' }, description: '3D/2D VFX array: [{ type: "burst"|"speed_lines"|"impact_flash"|"dramatic_vignette"|"flashback_glow"|"whip_blur"|"camera_shake"|"rain"|"snow"|"petals"|"confetti"|"sparkles"|"dark_aura"|"dust_motes", startSec?, endSec?, intensity?, color? }].' },
            phoneShot: { type: 'object', description: 'Full-frame smartphone view over shallow-DOF 3D backdrop (pair with cam: "phone"): { groupTitle|name, members?, time?, battery?, theme?: "light"|"dark", messages?: [{ at, sender?, from?: "me", text, tone?: "normal"|"alert"|"warn" }], notify?: { at, header?, text }, typing?: { at, durSec? }, phoneScene? }.' },
            actors: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  pos: { type: 'array', items: { type: 'number' }, description: '[x, 0, z] floor coordinates' },
                  yaw: { type: 'number' },
                  faceActor: { type: 'string' },
                  action: {
                    type: 'string',
                    enum: [
                      'stand', 'seat', 'sit_down', 'stand_up', 'phone', 'floor', 'lie', 'kneel', 'crouch', 'walk_to', 'walk_line', 'walk_navmesh', 'bend_inspect',
                      // Calibrated hand-object interactions (kimodo state machine: reach -> grasp -> hold/use -> release)
                      'phone_stand', 'call_ear', 'text_view', 'film_camera', 'drink_handle', 'carry_body', 'pick_thin_pinch', 'type_discrete_keys', 'play_two_hands', 'press_button',
                    ],
                    description:
                      'Interaction actions (call_ear, text_view, film_camera, drink_handle, carry_body, pick_thin_pinch, type_discrete_keys, play_two_hands, press_button) reach the REAL prop named by holdPropId where it rests, grasp it and hold it for the rest of the cut. Stand the actor within ~0.5 m of the prop (QA fails INTERACTION_INFEASIBLE otherwise). The next cut with the same actor, action and holdPropId continues the hold without re-grasping.',
                  },
                  seatItem: { type: 'string' },
                  holdPropId: { type: 'string', description: 'Prop id (cut piece or room item) the actor holds / interacts with.' },
                  releaseAt: { type: 'object', description: 'When an interaction action lets go: { atWord } | { atSec } | { atLocalSec }. Omit to keep holding.' },
                  holdPose: { type: 'string', enum: ['carry', 'present', 'offer', 'eat_bite', 'inspect', 'none'] },
                  gesture: { type: 'string' },
                  gestureSync: {
                    type: 'boolean',
                    description: 'Gestures started on the same word by several actors are staggered automatically (the speaker leads, the others react 0.1-0.3 s later). Set true only for a deliberate unison (dance, salute, toast).',
                  },
                  emotion: { type: 'string' },
                  lookAt: { type: 'string' },
                  listening: { type: 'boolean' },
                  ik: {
                    type: 'object',
                    description: '{ rightArm?: { target: string|[x,y,z], carryProp?: string, carryGrip?: "pinch"|"palm" }, leftArm?: { target, carryProp?, carryGrip? }, reachInSec?: number }. carryGrip places the held object correctly in the hand: "pinch" = flat card/ticket/key/banknote between thumb and index; "palm" = phone/mug/bottle in a closed hand. Prefer carryGrip over raw carryOffset/carryRot.',
                  },
                  beats: { type: 'array', items: { type: 'object' } },
                },
              },
            },
            handover: {
              type: 'object',
              description:
                'Animated object transfer between two actors of the cut: { donor, receiver, propId, atWord | atSec | atLocalSec, durSec? }. The donor offers, both hands hold, the receiver takes and keeps it. Use camera.focus: { type: "handover" } for the insert. A later cut can continue it with { continueFrom: "<cutId>" }.',
            },
            pieces: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  kind: { type: 'string' },
                  preset: { type: 'string' },
                  pos: { type: 'array', items: { type: 'number' }, description: '[x, y, z] position' },
                  yaw: { type: 'number' },
                  size: { type: 'array', items: { type: 'number' }, description: '[w, h] for sign/card' },
                  color: { type: 'string' },
                  lines: { type: 'array', items: { type: 'string' }, description: 'Text lines for sign/card' },
                  recipe: { type: 'object' },
                  model: { type: 'string', description: 'kind "glb": Poly Pizza model id (studio3d_get_polypizza downloads it first).' },
                  height: { type: 'number', description: 'kind "glb": real-world height in metres (give height OR length: model units are arbitrary).' },
                  length: { type: 'number', description: 'kind "glb": real-world longest horizontal size in metres.' },
                },
              },
            },
            overlay: {
              type: 'object',
              description: '{ type: "notif"|"chat"|"story"|"phone_photo"|"title_card"|"stamp"|"tag", ... }',
            },
            dialogueSpans: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  speaker: { type: 'string' },
                  startWord: { type: 'integer' },
                  endWord: { type: 'integer' },
                },
              },
            },
          },
        },
      },
      required: ['slug', 'id', 'cut'],
      additionalProperties: false,
    },
    { timeoutMs: 30_000 },
  ),
  makeTool(
    'studio3d_undo_edit',
    'Undo the latest (or specified editId) studio3d_edit_shot change, restoring shots/<id>.json and episode_3d.json.',
    {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        editId: { type: 'string', description: 'Optional editId returned by studio3d_edit_shot.' },
      },
      required: ['slug'],
      additionalProperties: false,
    },
    { timeoutMs: 20_000 },
  ),
  makeTool(
    'studio3d_write_episode',
    'Validate and save a complete episode_3d.json (also syncs modular shots/*.json and episode_meta.json). Episode default look and per-cut cut.look/cut.grade accept: vibrant | drama | memory | tension | revelation | nightmare | rewind.',
    {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        episode: { type: 'object', description: 'Complete declarative episode_3d.json object (supports episode.look and per-cut cut.look / cut.grade).' },
      },
      required: ['slug', 'episode'],
      additionalProperties: false,
    },
    { timeoutMs: 30_000 },
  ),
  makeTool(
    'studio3d_render_board',
    'Bundle the 3D episode and render its QA Contact Sheet (out/board.png) + motion_strips.png on Modal GPU T4.',
    {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
      },
      required: ['slug'],
      additionalProperties: false,
    },
    { timeoutMs: 900_000 },
  ),
  makeTool(
    'studio3d_preview_contact_sheet',
    'Render 3x2 (or 4x2) beat-aware contact sheets (6 frames per cut) on Modal GPU T4 with sightline & lighting telemetry to inspect complex cuts.',
    {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        cutIds: { type: 'array', items: { type: 'string' }, description: 'Optional cut IDs (1-6).' },
        framesPerCut: { type: 'integer', description: 'Frames per cut (4-8, default 6).' },
      },
      required: ['slug'],
      additionalProperties: false,
    },
    { timeoutMs: 300_000, mutating: false },
  ),
  makeTool(
    'studio3d_request_review',
    'Run the Independent Reviewer (structural audits + LLM Vision review on board.png & motion_strips.png) and sign the HMAC verdict.',
    {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
      },
      required: ['slug'],
      additionalProperties: false,
    },
    { timeoutMs: 210_000, mutating: false },
  ),
  makeTool(
    'studio3d_update_cast',
    'Update episode_meta.json (and episode_3d.json if present) cast[] for an episode so newly created/refined VRM characters are bound cleanly (merges by id by default).',
    {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        cast: {
          type: 'array',
          items: { type: 'object' },
          description: 'Array of { id, label?, vrmFile, substitutions?: string[], wardrobeNotes?: string } entries. Record any VRoid catalogue outfit substitutions so the Supervisor accepts documented adaptations.',
        },
        merge: { type: 'boolean', description: 'Merge into existing cast by id (default true).' },
      },
      required: ['slug', 'cast'],
      additionalProperties: false,
    },
    { timeoutMs: 30_000 },
  ),
  makeTool(
    'studio3d_set_sfx',
    'Set narrative SFX events on episode_meta.json (and episode_3d.json if present) using clip names from studio3d_list_sfx.',
    {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        sfx: { type: 'array', items: { type: 'object' }, description: 'Array of { clip, atSec?, atWord?, vol? } events.' },
      },
      required: ['slug', 'sfx'],
      additionalProperties: false,
    },
    { timeoutMs: 30_000 },
  ),
  makeTool(
    'studio3d_render_video',
    'Render the reviewed 3D episode on Modal GPU T4 with auto-SFX + -14 LUFS mastering into out/<slug>-final.mp4 (or skipped if WHATIF_SKIP_RENDER=1).',
    {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug.' },
        preview: { type: 'boolean', description: 'Render fast unreviewed preview MP4.' },
        frames: { type: 'integer', description: 'Optional frame limit for preview.' },
      },
      required: ['slug'],
      additionalProperties: false,
    },
    { timeoutMs: 900_000 },
  ),
];
