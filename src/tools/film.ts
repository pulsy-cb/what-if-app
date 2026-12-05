import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Tool, ToolContext } from './types.js';

/**
 * The film studio's stages as agent tools. The work itself lives in studio-3d/film/*.mjs (plain node, also run by hand);
 * here each project folder is one episode: <projects>/<project id>/ holds source.json, tournage.json, studio.json...
 */
export function studioDir(): string {
  const here = path.dirname(new URL(import.meta.url).pathname);
  return path.resolve(process.env.WHATIF_STUDIO_DIR || path.join(here, '..', '..', 'studio-3d'));
}

/** a studio-3d/film module, with the episode folder pointed at this project */
async function film<T = any>(ctx: Pick<ToolContext, 'projectRoot'>, file: string): Promise<{ mod: T; slug: string }> {
  process.env.STUDIO_EPISODES_DIR = path.dirname(ctx.projectRoot);
  const mod = (await import(pathToFileURL(path.join(studioDir(), 'film', file)).href)) as T;
  return { mod, slug: path.basename(ctx.projectRoot) };
}

/** the stages the studio can run today; the others are shown but not owed yet */
export const FILM_STAGES_READY = ['source', 'script', 'cozy', 'motion', 'cast', 'dress', 'camera', 'face', 'vfx', 'sound', 'render'];

export type FilmStatus = { slug: string; done: string[]; stale: string[]; next: string | null; stages: string[]; ready: string[] };

export async function filmStatus(projectRoot: string): Promise<FilmStatus | null> {
  try {
    const { mod, slug } = await film<any>({ projectRoot }, 'episode.mjs');
    if (!mod.slugOk(slug)) return null;
    return { ...mod.status(slug), stages: mod.STAGES, ready: FILM_STAGES_READY };
  } catch {
    return null;
  }
}

const readJson = (file: string): any => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

const filmStatusTool: Tool = {
  name: 'film_status',
  description: 'Where this episode stands: the stages done, those out of date (to run again), and the next one.',
  policy: 'auto',
  schema: { type: 'object', properties: {}, additionalProperties: false },
  async run(_input, ctx) {
    const st = await filmStatus(ctx.projectRoot);
    if (!st) return { ok: false, summary: 'this project folder is not a film episode' };
    const src = readJson(path.join(ctx.projectRoot, 'source.json'));
    return {
      ok: true,
      summary:
        `done: ${st.done.join(' ') || '-'} | stale: ${st.stale.join(' ') || '-'} | next: ${st.next ?? '-'}` +
        (src ? `\nsource: « ${src.proposal?.title} » (${src.lang}, narrator ${src.pov} person, ${src.words?.length} words, ${src.voice?.duration?.toFixed(1)} s)` : ''),
      data: st,
    };
  },
};

const filmSource: Tool = {
  name: 'film_source',
  description:
    'Stage 1a: the episode source from the :8005 server: the chosen proposal text, its voice audio and the time of every word. ' +
    'A missing voice is made there (ElevenLabs, Léa or Hugo picked from the text — paid, reported as credits) and timed with Deepgram; ' +
    'Writes source.json and voice.mp3, and returns the word sheet "[index@seconds] word" grouped by beats, which the shots are cut on.',
  policy: 'auto',
  mutating: true,
  schema: {
    type: 'object',
    properties: { video: { type: 'string', description: 'the :8005 / YouTube video id' } },
    required: ['video'],
    additionalProperties: false,
  },
  async run(input: { video: string }, ctx) {
    const { mod, slug } = await film<any>(ctx, 'source.mjs');
    const src = await mod.importSource(slug, String(input.video).trim());
    return {
      ok: true,
      summary:
        `« ${src.proposal.title} » — ${src.lang}, narrator ${src.pov} person, ${src.words.length} words, ${src.voice.duration.toFixed(1)} s, ${src.beats.length} beats` +
        src.notes.map((n: string) => `\nnote: ${n}`).join('') +
        `\n\n${mod.wordSheet(src)}`,
      artifacts: [{ kind: 'audio', path: src.voice.file, mime: 'audio/mpeg', note: 'voice' }],
      credits: src.credits || 0,
    };
  },
};

const filmWords: Tool = {
  name: 'film_words',
  description: 'The word sheet of the episode voice again ("[index@seconds] word", by beat), from source.json.',
  policy: 'auto',
  schema: { type: 'object', properties: {}, additionalProperties: false },
  async run(_input, ctx) {
    const src = readJson(path.join(ctx.projectRoot, 'source.json'));
    if (!src) return { ok: false, summary: 'no source.json yet: run film_source first' };
    const { mod } = await film<any>(ctx, 'source.mjs');
    return { ok: true, summary: mod.wordSheet(src) };
  },
};

const filmCheckScript: Tool = {
  name: 'film_check_script',
  description:
    'Stage 1b: check tournage.json (the shooting script you wrote with write_file) against the voice and the What If rhythm rules. ' +
    'Returns every error to fix, or the timed shot list and writes shots.json when it passes.',
  policy: 'auto',
  mutating: true,
  schema: { type: 'object', properties: {}, additionalProperties: false },
  async run(_input, ctx) {
    const { mod, slug } = await film<any>(ctx, 'script.mjs');
    const r = mod.checkEpisode(slug);
    return { ok: r.ok, summary: mod.report(r) };
  },
};

const filmCozy: Tool = {
  name: 'film_cozy',
  description:
    'Stage 2: check plateau.json (the sets you laid out with write_file) against the script, then build them live in CozyClay\'s editor ' +
    '(headless): one scene per place with its ceiling, the world around it, its lights and the look of its time of day, every shot ' +
    'framed and keyed by the editor, <project>.cclayproject saved. Returns every error to fix, or what was built with its warnings, ' +
    'and two pictures to look at: out/cozy-plan.png (each place from above, cameras in blue) and out/cozy-shots.png (every shot as ' +
    'the editor renders it). Look at them before saying the sets are done.',
  policy: 'auto',
  mutating: true,
  schema: { type: 'object', properties: {}, additionalProperties: false },
  async run(_input, ctx) {
    const { mod, slug } = await film<any>(ctx, 'cozy.mjs');
    const r = await mod.buildCozy(slug);
    return {
      ok: r.ok,
      summary: mod.report(r),
      ...(r.ok
        ? {
            artifacts: [
              { kind: 'file', path: r.cozy.project, mime: 'application/json', note: 'CozyClay project' },
              ...(r.images || []).map((p: string) => ({ kind: 'image', path: p, mime: 'image/png', note: p.includes('plan') ? 'plans from above' : 'every shot, rendered by CozyClay' })),
            ],
          }
        : {}),
    };
  },
};

const filmMotion: Tool = {
  name: 'film_motion',
  description:
    'Stage 3: check jeu.json (the acting you wrote with write_file: per place, what each character does, keyed by shot) against ' +
    'the script and the sets, compile each place with CozyClay\'s motion engine, and when every place compiles install the motion ' +
    'in the project and picture the middle of every shot. Returns the errors, the engine\'s measures per place (feet sliding, a ' +
    'body inside furniture, a held prop slipping...) and pictures: out/motion-shots.png (every shot as it now plays) and the ' +
    'engine\'s sheets. Look at them. { manual: true } returns the engine\'s full manual instead (every verb and option).',
  policy: 'auto',
  mutating: true,
  schema: { type: 'object', properties: { manual: { type: 'boolean', description: 'only read the motion engine manual' } }, additionalProperties: false },
  async run(input, ctx) {
    if ((input as { manual?: boolean }).manual) {
      const { mod } = await film<any>(ctx, 'cozy-mcp.mjs');
      const cc = await mod.openCozy({ projectRoot: ctx.projectRoot });
      try { return { ok: true, summary: await cc.call('motion_manual', {}) }; } finally { cc.close(); }
    }
    const { mod, slug } = await film<any>(ctx, 'motion.mjs');
    const r = await mod.buildMotion(slug);
    return {
      ok: r.ok,
      summary: mod.report(r),
      artifacts: (r.images || []).slice(0, 3).map((p: string) => ({ kind: 'image', path: p, mime: 'image/png', note: p.includes('motion-shots') ? 'every shot as it plays' : 'the motion engine\'s sheet' })),
    };
  },
};

const filmCast: Tool = {
  name: 'film_cast',
  description:
    'Stage 4: check casting.json (the VRM of each character, written with write_file) and bring each VRM into the episode — one of ' +
    'the library, one already made in the VRoid Character Studio service, or one the service generates from a recipe, brought to ' +
    'the script\'s height — then picture the line-up: out/casting.png, everyone side by side at their height (look at it). ' +
    '{ library: true } lists the library (file, who it is); { catalog: { category, q, gender } } searches the service\'s parts ' +
    '(category: hairSets, clothingSets, tops, bottoms, onepiece, shoes, hat, glasses, neck, faceSets, iris, mouth...; q: words, ' +
    'French or English) for the ids a recipe uses.',
  policy: 'auto',
  mutating: true,
  schema: {
    type: 'object',
    properties: {
      library: { type: 'boolean', description: 'only list the library' },
      catalog: { type: 'object', properties: { category: { type: 'string' }, q: { type: 'string' }, gender: { type: 'string', enum: ['all', 'female', 'male', 'unisex'] } }, additionalProperties: false, description: 'only search the service catalog' },
    },
    additionalProperties: false,
  },
  async run(input, ctx) {
    const { mod, slug } = await film<any>(ctx, 'casting.mjs');
    const i = input as { library?: boolean; catalog?: { category?: string; q?: string; gender?: string } };
    if (i.library) {
      const lib = mod.library() as { file: string; label: string; gender: string; description: string }[];
      return { ok: true, summary: lib.map((c) => `${c.file} — ${c.label} (${c.gender}): ${c.description ?? ''}`).join('\n') || 'the library is empty' };
    }
    if (i.catalog) {
      const q = new URLSearchParams(Object.entries({ limit: '25', ...i.catalog }).filter(([, v]) => v) as [string, string][]);
      const res = await fetch(`${mod.vroidUrl()}/api/catalog?${q}`, { signal: AbortSignal.timeout(20_000) }).catch((e: Error) => { throw new Error(`the VRoid Character Studio service is not answering: ${e.message}`); });
      const d = (await res.json()) as { total?: number; items?: { id: string; label?: string; gender?: string; description?: string; nodeName?: string }[] };
      return { ok: res.ok, summary: `${d.total ?? 0} found\n` + (d.items || []).map((x) => `${x.id}${x.nodeName ? ` (${x.nodeName})` : ''} — ${x.label ?? ''} [${x.gender ?? ''}]: ${x.description ?? ''}`).join('\n') };
    }
    const r = await mod.buildCasting(slug);
    return {
      ok: r.ok,
      summary: mod.report(r),
      artifacts: (r.images || []).map((p: string) => ({ kind: 'image', path: p, mime: 'image/png', note: 'the line-up, everyone at their height' })),
    };
  },
};

const filmDress: Tool = {
  name: 'film_dress',
  description:
    'Stage 5: dress every place — each block of the CozyClay set becomes a real model of the catalogues (placed, measured, ' +
    'settled), the rooms get their floors, walls and doors, each character becomes the VRM of its role (cast.json) playing ' +
    'its CozyClay acting — with the choices of habillage.json (written with write_file: a model for a piece, words to search ' +
    'it by), then picture every shot dressed: out/dress-shots.png (look at it). Returns per place the pieces still drawn as ' +
    'CozyClay shapes and why. { candidates: { place, piece, words? } } lists the models that could stand for one piece, ' +
    'each placed and measured (deformation, scale), to choose from.',
  policy: 'auto',
  mutating: true,
  schema: {
    type: 'object',
    properties: {
      candidates: {
        type: 'object',
        properties: { place: { type: 'string' }, piece: { type: 'string' }, words: { type: 'array', items: { type: 'string' }, description: 'English search words when the piece\'s name says nothing useful' } },
        required: ['place', 'piece'],
        additionalProperties: false,
        description: 'only list the candidate models of one piece',
      },
    },
    additionalProperties: false,
  },
  async run(input, ctx) {
    const { mod, slug } = await film<any>(ctx, 'dress.mjs');
    const c = (input as { candidates?: { place: string; piece: string; words?: string[] } }).candidates;
    if (c) {
      const r = await mod.candidates(slug, { place: c.place, piece: c.piece, words: c.words?.length ? c.words : null });
      const pct = (v: number) => `${Math.round(v * 100)} %`;
      return {
        ok: true,
        summary: [`${c.piece} (box ${r.box.map((v: number) => v.toFixed(2)).join(' × ')} m) — ${r.candidates.length} candidate(s):`,
          ...r.candidates.map((x: any) => `${x.modelId} — "${x.title}" (${x.source}): deformation ${pct(x.deformation)}, scale ×${x.meanScale.toFixed(2)}${x.withinLimit ? '' : ' (over the limit: a pick needs maxDeformation + why)'}${x.notes?.length ? `; ${x.notes.join('; ')}` : ''}`)].join('\n'),
      };
    }
    const r = await mod.buildDress(slug);
    return {
      ok: r.ok,
      summary: mod.report(r),
      artifacts: (r.images || []).map((p: string) => ({ kind: 'image', path: p, mime: 'image/png', note: 'every shot dressed, at its middle' })),
    };
  },
};

/** a later stage: run its builder, return its report and its pictures (or its film / its mix) */
function laterStage(o: { name: string; file: string; build: string; description: string; note: string; media?: (r: any) => { kind: 'image' | 'video' | 'audio'; path: string; mime: string; note: string }[]; schema?: Tool['schema'] }): Tool {
  return {
    name: o.name,
    description: o.description,
    policy: 'auto',
    mutating: true,
    schema: o.schema || { type: 'object', properties: {}, additionalProperties: false },
    async run(input, ctx) {
      const { mod, slug } = await film<any>(ctx, o.file);
      const r = await mod[o.build](slug, input || {});
      const pics = (r.images || []).map((p: string) => ({ kind: 'image' as const, path: p, mime: 'image/png', note: o.note }));
      return { ok: r.ok, summary: mod.report(r), artifacts: [...pics, ...(r.ok && o.media ? o.media(r) : [])] };
    },
  };
}

const filmCamera = laterStage({
  name: 'film_camera', file: 'camera.mjs', build: 'buildCamera', note: 'every shot framed, at its middle',
  description:
    'Stage 6: frame every shot again on the dressed set — from the script\'s size, view, angle, move and subject (and ' +
    'cadrage.json, written with write_file: per shot size, view, angle, move, subject, distanceK, focalMm, keep, why) — trying ' +
    'other sides and nearer/wider lenses until the subject is seen, never from inside a piece; CozyClay\'s camera is kept when ' +
    'it reads better. Then pictures every shot (out/camera-shots.png — look at it) and Jev screens each picture. Says per ' +
    'shot what share of the subject is seen and what hides it.',
});
const filmFace = laterStage({
  name: 'film_face', file: 'face.mjs', build: 'buildFace', note: 'every shot with its faces',
  description:
    'Stage 7: the faces — each character\'s expression from the script (face.is, amount), mouths that move when the ' +
    'character speaks, blinks, eyes on what they look at (visage.json, written with write_file, corrects a shot: is, amount, ' +
    'speaks, look). Pictures every shot (out/face-shots.png — look at it).',
});
const filmVfx = laterStage({
  name: 'film_vfx', file: 'vfx.mjs', build: 'buildVfx', note: 'every shot with its effects',
  description:
    'Stage 8: the visual effects — particles from the script\'s vfx (smoke, steam, fire, sparks, dust, rain, snow…), the ' +
    'editing effects from its fx (punch, shake, flash, glitch, vignette_pulse, freeze, blackout, zoom_punch, chromatic), and ' +
    'what the screens and phones of the inserts show (insert.show). effets.json (write_file) corrects a shot. Pictures every ' +
    'shot (out/vfx-shots.png — look at it).',
});
const filmSound = laterStage({
  name: 'film_sound', file: 'sound.mjs', build: 'buildSound', note: '',
  media: () => [{ kind: 'audio', path: 'out/mix.mp3', mime: 'audio/mpeg', note: 'the mix: voice, sounds, ambiences, music' }],
  description:
    'Stage 9: the sound — every sound the script asks for (sfx at its word), a hit for each editing effect, an ambience per ' +
    'place and a music bed, found in the sound library (Jev chooses; a keyword match without it) or made with ElevenLabs ' +
    'when nothing fits (capped, catalogued for the next episodes), then mixed under the voice at -14 LUFS: out/mix.wav. ' +
    'son.json (write_file) forces a sound, a gain, an offset, an ambience or no music. { force: true } chooses everything again.',
  schema: { type: 'object', properties: { force: { type: 'boolean', description: 'choose every sound again (son.json still wins)' } }, additionalProperties: false },
});
const filmRender = laterStage({
  name: 'film_render', file: 'render.mjs', build: 'buildRender', note: '',
  media: (r) => [{ kind: 'video', path: r.file, mime: 'video/mp4', note: 'the film' }],
  description:
    'Stage 10: the film — every shot drawn frame by frame with everything the stages made (set, actors, cameras, faces, ' +
    'effects) on Modal\'s GPUs, put end to end in the script\'s order with its transitions, the mix under it: out/<episode>.mp4.',
});

export const filmTools: Tool[] = [filmStatusTool, filmSource, filmWords, filmCheckScript, filmCozy, filmMotion, filmCast, filmDress, filmCamera, filmFace, filmVfx, filmSound, filmRender];

/** the guide of the stage at hand (studio-3d/film/agents/*.md): the director's until the script passes, then the set designer's */
const GUIDES: Record<string, string> = { source: 'realisateur.md', script: 'realisateur.md', cozy: 'decorateur.md', motion: 'acteur.md', cast: 'casting.md', dress: 'habilleur.md', camera: 'cadreur.md', face: 'visage.md', vfx: 'effets.md', sound: 'bruiteur.md' };
function guideFor(next: string | null | undefined): string {
  const file = GUIDES[next ?? ''];
  if (!file) return '';
  try {
    return fs.readFileSync(path.join(studioDir(), 'film', 'agents', file), 'utf8');
  } catch {
    return `(studio-3d/film/agents/${file} is missing)`;
  }
}

/** the agent's brief: the studio, then the guide of the stage the episode is at */
export function filmSystemPrompt(next?: string | null): string {
  const guide = guideFor(next);
  return `Tu es l'agent du studio What If 3D. Un projet = un épisode : une voix du serveur :8005, découpée en plans, jouée dans
CozyClay, habillée en VRM et en vrais décors, rendue en vidéo. Tu travailles avec tes outils, jamais en demandant à
l'utilisateur de lancer des commandes. Réponds en français.

## Les étapes (dans l'ordre ; film_status dit où on en est)
1. source : film_source { video } — si le projet a un identifiant de vidéo et pas encore de source.json. Il génère lui-même
   la voix si :8005 n'en a pas (payant : une seule fois) ; s'il refuse (erreur passagère de :8005, audio d'un autre texte), dis-le.
2. script : écris tournage.json (write_file) selon le guide du réalisateur, puis film_check_script ; corrige jusqu'à OK.
3. cozy : écris plateau.json (write_file) selon le guide du décorateur, puis film_cozy ; regarde les deux images qu'il rend
   (plan vu de dessus, planche des plans) et corrige plateau.json jusqu'à OK sans avertissement qui se voit à l'image.
4. motion : écris jeu.json (write_file) selon le guide de l'acteur, puis film_motion ; regarde out/motion-shots.png et les
   planches du moteur, corrige jeu.json (ou plateau.json + film_cozy quand c'est le décor qui gêne) jusqu'à ce que le jeu se lise.
5. cast : écris casting.json (write_file) selon le guide du directeur de casting, puis film_cast ; regarde out/casting.png
   et corrige jusqu'à ce que chacun ressemble à son rôle (âge, allure, tenue) et ait sa taille.
6. dress : film_dress habille chaque lieu (vrais modèles, VRM qui jouent) ; regarde out/dress-shots.png, puis écris
   habillage.json (write_file) selon le guide de l'habilleur pour les pièces restées en blocs ou mal choisies, et relance.
7. camera : film_camera recadre chaque plan sur le décor habillé ; regarde out/camera-shots.png, corrige avec cadrage.json
   (write_file) selon le guide du cadreur les plans bouchés ou mal cadrés (ou déplace la pièce qui gêne), et relance.
8. face : film_face donne les visages (émotion, bouche, regard) ; regarde out/face-shots.png, corrige avec visage.json.
9. vfx : film_vfx ajoute les effets (particules, effets de montage, contenu des écrans et téléphones) ; regarde
   out/vfx-shots.png, corrige avec effets.json.
10. sound : film_sound fait le mix (bruitages, ambiances, musique sous la voix) ; lis le rapport, corrige avec son.json les
   sons mal choisis ou manquants.
11. render : film_render rend le film (sur Modal) : out/<épisode>.mp4. Résume l'épisode à l'utilisateur et arrête-toi.

Ne réécris jamais le texte de la voix. Quand une étape est « stale », refais-la avant la suivante.

${guide}`;
}
