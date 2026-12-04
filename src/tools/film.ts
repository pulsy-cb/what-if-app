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
export const FILM_STAGES_READY = ['source', 'script'];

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

export const filmTools: Tool[] = [filmStatusTool, filmSource, filmWords, filmCheckScript];

/** the agent's brief: the studio, then the director's guide (studio-3d/film/agents/realisateur.md) */
export function filmSystemPrompt(): string {
  let guide = '';
  try {
    guide = fs.readFileSync(path.join(studioDir(), 'film', 'agents', 'realisateur.md'), 'utf8');
  } catch {
    guide = '(studio-3d/film/agents/realisateur.md is missing)';
  }
  return `Tu es l'agent du studio What If 3D. Un projet = un épisode : une voix du serveur :8005, découpée en plans, jouée dans
CozyClay, habillée en VRM et en vrais décors, rendue en vidéo. Tu travailles avec tes outils, jamais en demandant à
l'utilisateur de lancer des commandes. Réponds en français.

## Les étapes (dans l'ordre ; film_status dit où on en est)
1. source : film_source { video } — si le projet a un identifiant de vidéo et pas encore de source.json. Il génère lui-même
   la voix si :8005 n'en a pas (payant : une seule fois) ; s'il refuse (erreur passagère de :8005, audio d'un autre texte), dis-le.
2. script : écris tournage.json (write_file) selon le guide ci-dessous, puis film_check_script ; corrige jusqu'à OK.
   Les étapes suivantes (CozyClay, mouvements, distribution VRM, habillage, caméra, visage, son, rendu) arrivent :
   quand le script passe, résume le découpage à l'utilisateur et arrête-toi.

Ne réécris jamais le texte de la voix. Quand une étape est « stale », refais-la avant la suivante.

${guide}`;
}
