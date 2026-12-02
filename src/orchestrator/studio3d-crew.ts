import fs from 'node:fs';
import path from 'node:path';
import type { AgentDeps } from './agent.js';
import type { ChatMessage, ImagePart, Provider, ToolCall } from './providers/types.js';
import type { ToolContext, ToolResult } from '../tools/types.js';
import { activeEpisodeSlug3D, toolMessageContent } from './context.js';
import { pickImages } from './image-pick.js';

export type SpecialistRole =
  | 'showrunner'
  | 'casting'
  | 'art_dept'
  | 'director_of_photography'
  | 'sound_designer'
  | 'supervisor';

export type SpecialistConfig = {
  role: SpecialistRole;
  badge: string;
  maxSteps: number;
  allowedTools: string[];
  systemPrompt: string;
};

export type Episode3DState = {
  slug: string;
  epDir: string;
  hasAudioAndWords: boolean;
  hasDirectorAndPlan: boolean;
  hasValidCast: boolean;
  hasCompiledRooms: boolean;
  hasStagedEpisode: boolean;
  hasNarrativeSfx: boolean;
  hasBoard: boolean;
  hasPassedReview: boolean;
  hasFinalVideo: boolean;
  castCount: number;
  cutsCount: number;
  sfxCount: number;
};

const IMAGE_EXT = /\.(png|jpe?g|webp)$/i;

function episodes3DRoot(dataRoot: string): string {
  return path.resolve(process.env.STUDIO3D_EPISODES_DIR || path.join(dataRoot, 'episodes-3d'));
}

function reviews3DRoot(dataRoot: string): string {
  return path.resolve(process.env.STUDIO3D_REVIEWS_DIR || path.join(dataRoot, '.reviews-3d'));
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export function inspectEpisode3DState(slug: string, dataRoot: string): Episode3DState {
  const epDir = path.join(episodes3DRoot(dataRoot), slug);
  const charsDir = path.join(dataRoot, 'characters');
  const revDir = reviews3DRoot(dataRoot);

  const hasAudioAndWords =
    fs.existsSync(path.join(epDir, 'audio.wav')) && fs.existsSync(path.join(epDir, 'words.json'));
  const dirText = fs.existsSync(path.join(epDir, 'DIRECTOR.md'))
    ? fs.readFileSync(path.join(epDir, 'DIRECTOR.md'), 'utf8')
    : '';
  const staging = readJsonSafe<{ cards?: unknown[] } | null>(path.join(epDir, 'staging_cards.json'), null);
  const hasDirectorAndPlan =
    dirText.trim().length >= 200 &&
    fs.existsSync(path.join(epDir, 'plan.json')) &&
    Array.isArray(staging?.cards) &&
    staging.cards.length > 0;

  const meta = readJsonSafe<{ cast?: Array<{ id?: string; vrmFile?: string }>; sfx?: unknown[] } | null>(
    path.join(epDir, 'episode_meta.json'),
    null,
  );
  const ep = readJsonSafe<{
    cast?: Array<{ id?: string; vrmFile?: string }>;
    sfx?: unknown[];
    cuts?: Array<{ actors?: unknown[]; camera?: { focus?: unknown }; subject?: string }>;
  } | null>(path.join(epDir, 'episode_3d.json'), null);

  const castList = (meta?.cast?.length ? meta.cast : ep?.cast) ?? [];
  const hasValidCast =
    castList.length > 0 &&
    castList.every((c) => Boolean(c?.id && c?.vrmFile && fs.existsSync(path.join(charsDir, path.basename(c.vrmFile)))));

  const hasCompiledRooms = fs.existsSync(path.join(epDir, 'scenes_compiled.json'));
  const cuts = ep?.cuts ?? [];
  const stagedCuts = cuts.filter(
    (c) => (c.actors?.length ?? 0) > 0 || Boolean(c.camera?.focus) || c.subject === 'insert2d',
  ).length;
  const hasStagedEpisode = cuts.length > 0 && stagedCuts >= Math.ceil(cuts.length * 0.75);

  const sfxList = (meta?.sfx?.length ? meta.sfx : ep?.sfx) ?? [];
  const hasNarrativeSfx = sfxList.length >= 2;
  const hasBoard = fs.existsSync(path.join(epDir, 'out', 'board.png'));
  const verdict = readJsonSafe<{ pass?: boolean } | null>(path.join(revDir, `${slug}.verdict.json`), null);
  const hasPassedReview = verdict?.pass === true && hasBoard;
  const hasFinalVideo = fs.existsSync(path.join(epDir, 'out', `${slug}-final.mp4`));

  return {
    slug,
    epDir,
    hasAudioAndWords,
    hasDirectorAndPlan,
    hasValidCast,
    hasCompiledRooms,
    hasStagedEpisode,
    hasNarrativeSfx,
    hasBoard,
    hasPassedReview,
    hasFinalVideo,
    castCount: castList.length,
    cutsCount: cuts.length,
    sfxCount: sfxList.length,
  };
}

export function classifyReviewSpecialists(verdict: {
  blocking?: string[];
  warnings?: string[];
  shotFeedback?: string[];
}): Array<Exclude<SpecialistRole, 'showrunner' | 'supervisor'>> {
  const blockingText = (verdict.blocking ?? []).join('\n').toLowerCase();
  const fullText = [...(verdict.blocking ?? []), ...(verdict.shotFeedback ?? [])].join('\n').toLowerCase();
  const roles: Array<Exclude<SpecialistRole, 'showrunner' | 'supervisor'>> = [];

  if (
    /\b(cloned_outfit|cloned_faces|empty_cast|unknown actor|sailor|uniform|marin|outfit|costume|tenue|habit|vêtement|vetement|visage|beard|barbe|age|âge)\b/.test(
      fullText,
    ) ||
    /add .* to the cast/.test(blockingText)
  ) {
    roles.push('casting');
  }
  if (/\b(missing_required_prop|missing_prop_asset|unknown room)\b/.test(blockingText)) {
    roles.push('art_dept');
  }
  if (
    /\bc\d{2}\b/.test(fullText) ||
    /\b(static_long_cut|monotonous_acting|sightline_blocked|subject_occluded|head_occluded|actor_prop_penetration|axis_jump_180|duplicate_framing|subject_at_edge|camera|framing|cadrage|insert|chat|terminal|badge|groceries|courses|frame|shot|absent)\b/.test(
      fullText,
    )
  ) {
    roles.push('director_of_photography');
  }
  if (/\b(sfx|audio|sound|son|bruitage|room_tone)\b/.test(blockingText)) {
    roles.push('sound_designer');
  }
  if (!roles.length) roles.push('director_of_photography');
  return [...new Set(roles)];
}

export function classifyReviewFeedback(verdict: {
  blocking?: string[];
  warnings?: string[];
  shotFeedback?: string[];
}): Exclude<SpecialistRole, 'showrunner' | 'supervisor'> {
  return classifyReviewSpecialists(verdict)[0]!;
}

export function classifyUserIntent3D(
  userText: string,
  state: Episode3DState | null,
): 'single_turn' | 'full_crew' | Exclude<SpecialistRole, 'showrunner' | 'supervisor'> {
  const trimmed = userText.trim();
  const isQuestion =
    /\?\s*$/.test(trimmed) &&
    !/\b(continue|lance|fais|crée|creer|génère|genere|run|render|corrige|modifie|refais|reprends|remplace|change|retouche|épisode|episode|vidéo|video|projet)\b/i.test(
      trimmed,
    );
  if (isQuestion && (!state || state.hasFinalVideo)) return 'single_turn';

  if (state?.hasStagedEpisode && state.hasBoard) {
    const low = trimmed.toLowerCase();
    if (/\b(sfx|son|bruitage|audio|musique)\b/.test(low) && !/\b(plan|caméra|camera|cadrage|cast|tenue|prop)\b/.test(low)) {
      return 'sound_designer';
    }
    if (
      /\b(cast|personnage|perso|père|pere|mère|mere|tenue|costume|uniforme|visage|barbe|âge|age|cheveux|coiffure|vrm)\b/.test(
        low,
      ) &&
      !/\b(plan|caméra|camera|cadrage|coupe|C\d+)\b/i.test(trimmed)
    ) {
      return 'casting';
    }
    if (/\b(décor|decor|salle|chambre|café|cafe|prop|objet|accessoire|insert|écran|ecran)\b/.test(low)) {
      return 'art_dept';
    }
    if (/\b(cadrage|caméra|camera|plan|coupe|geste|posture|marche|axe|C\d+)\b/i.test(trimmed)) {
      return 'director_of_photography';
    }
  }
  return 'full_crew';
}

export const SPECIALISTS: Record<SpecialistRole, SpecialistConfig> = {
  showrunner: {
    role: 'showrunner',
    badge: 'Showrunner',
    maxSteps: 14,
    allowedTools: [
      'studio3d_status',
      'studio3d_create_episode',
      'studio3d_shot_words',
      'studio3d_plan_shots',
      'studio3d_episode_pin',
      'studio3d_write_director',
      'studio3d_stage_shots',
    ],
    systemPrompt: `Tu es le SHOWRUNNER / RÉALISATEUR 3D. Ton unique mission :
1. Créer ou vérifier l'épisode (studio3d_create_episode si besoin) et lire les timings mots (studio3d_shot_words).
2. Découper l'histoire sur le sens (studio3d_plan_shots, >= 12 coupes/min en 9:16, <= 3.5s/coupe), puis appeler studio3d_episode_pin.
3. Écrire DIRECTOR.md (>= 200 car.) via studio3d_write_director et les fiches via studio3d_stage_shots.
4. Produire en réponse finale un BRIEF STRUCTURÉ pour l'équipe avec :
   - [CAST] : chaque rôle (id, âge exact, barbe/rides éventuelles, coupe, tenue claire).
   - [DÉCORS & PROPS] : salles nécessaires, props 3D physiques vs écrans/UI à faire en insert 2D (overlay type: notif|chat|story|stamp|tag).
   - [SFX] : 3 à 5 moments sonores précis (ex: bip refusé, raccrochage, notification).
N'édite PAS les coupes et ne crée PAS les personnages toi-même.`,
  },
  casting: {
    role: 'casting',
    badge: 'Casting & Lookdev',
    maxSteps: 18,
    allowedTools: [
      'studio3d_vroid_catalog',
      'studio3d_list_characters',
      'studio3d_create_character',
      'studio3d_create_character_variant',
      'studio3d_update_cast',
      'view_image',
    ],
    systemPrompt: `Tu es le DIRECTEUR CASTING & LOOKDEV 3D. Ton unique mission :
1. Consulter studio3d_vroid_catalog et studio3d_list_characters pour créer ou affiner des personnages distincts via :8787 (CharacterRecipe v2).
2. Pour tout ADULTE / PARENT : utilise OBLIGATOIREMENT schemaVersion: 2 avec face.sculpt (preset: "adult"|"mature_adult"|"elder"), face.aging (foreheadLines, nasolabialFolds, crowsFeet, browGraying), face.facialHair (pour les hommes : stubble, short_beard, mustache...) et proportions.humanProportions (70-90).
3. Les aperçus (previewFullPath, previewFacePath) sont automatiquement joints après studio3d_create_character / studio3d_create_character_variant — pas besoin d'appeler view_image en boucle sur les mêmes fichiers. Si une tenue ou un visage ne colle pas au rôle (uniforme marin, visage trop jeune), corrige-le via create_character_variant.
4. Aucun doublon de haut/tenue entre personnages (sauf uniforme imposé).
5. Dès que les personnages sont satisfaisants, lie obligatoirement le cast final à l'épisode avec studio3d_update_cast({ slug, cast: [{ id, label, vrmFile }] }) en utilisant les IDs de rôles attendus (ex. mathis, pere, mere).`,
  },
  art_dept: {
    role: 'art_dept',
    badge: 'Art Dept & Inserts',
    maxSteps: 14,
    allowedTools: [
      'studio3d_list_rooms',
      'studio3d_list_kits',
      'studio3d_get_kit',
      'studio3d_search_polyfork',
      'studio3d_save_room',
      'studio3d_inspect_room',
      'studio3d_compile_rooms',
      'studio3d_list_props',
      'studio3d_preview_prop',
      'studio3d_save_prop',
      'studio3d_episode_pin',
      'view_image',
    ],
    systemPrompt: `Tu es le CHEF DÉCORATEUR (ART DEPT 3D & INSERTS 2D). Ton unique mission :
1. Choisir/adapter les salles (studio3d_list_rooms, studio3d_list_kits / get_kit) et compiler impérativement les décors avec studio3d_compile_rooms.
2. Pour les objets physiques tenus ou posés, vérifie studio3d_list_props ou crée un prop propre (studio3d_preview_prop + view_image sur l'aperçu pour vérifier qu'il est lisible, puis studio3d_save_prop).
3. RÈGLE D'OR : ne bricole JAMAIS un écran, un chat, une notif ou un texte en 3 cubes prop_recipe ! Pour tout écran/chat/badge/terminal à texte lisible, recommande explicitement dans ton handoff un overlay 2D (overlay: { type: "chat"|"notif"|"story"|"stamp"|"tag", ... } ou subject: "insert2d").
4. Termine en résumant : salles compilées + IDs d'ancres/sièges + props validés + specs d'overlays 2D pour le Chef Opérateur.`,
  },
  director_of_photography: {
    role: 'director_of_photography',
    badge: 'Caméra & Acting',
    maxSteps: 32,
    allowedTools: [
      'studio3d_episode_pin',
      'studio3d_shot_words',
      'studio3d_list_gestures',
      'studio3d_create_gesture',
      'studio3d_list_props',
      'studio3d_edit_shot',
      'studio3d_undo_edit',
      'studio3d_render_board',
      'studio3d_preview_contact_sheet',
      'view_image',
    ],
    systemPrompt: `Tu es le CHEF OPÉRATEUR & ANIMATEUR 3D. Ton unique mission :
1. Lire les ancres/timings via studio3d_episode_pin et studio3d_shot_words, et les gestes via studio3d_list_gestures.
2. Écrire chaque coupe C01..CN avec studio3d_edit_shot :
   - Varie les échelles (wide, medium, close, ots) et angles (low, level, high) — jamais 60%+ de "establishing".
   - Maintiens la continuité d'axe 180° (même camera.side par scène/paire).
   - Cale les beats sur atWord (mots exacts) plutôt que des secondes arbitraires ; active listening: true / lookAt sur l'interlocuteur.
   - Règle téléphone : action "phone" sans seatItem garde l'acteur debout ; n'ajoute JAMAIS holdPropId en plus de action: "phone".
   - Lip-sync strict : dialogueSpans uniquement sur les répliques parlées (0 parole en voix off).
   - Utilise overlay / insert2d pour les écrans/chats/badges texte.
3. Appelle studio3d_render_board({ slug }), inspecte visuellement out/3d/board.png + out/3d/blocking_map.png avec view_image, et corrige les éventuels défauts manifestes avant de rendre la main.`,
  },
  sound_designer: {
    role: 'sound_designer',
    badge: 'Sound Designer',
    maxSteps: 6,
    allowedTools: ['studio3d_list_sfx', 'studio3d_shot_words', 'studio3d_episode_pin', 'studio3d_set_sfx'],
    systemPrompt: `Tu es le SOUND DESIGNER 3D. Ton unique mission :
1. Appeler studio3d_list_sfx et studio3d_shot_words({ slug }) (plus studio3d_episode_pin si besoin).
2. Choisir 3 à 6 événements SFX narratifs pertinents (transitions, notifications, chocs, pas, pops) calés sur les mots exacts (atWord) ou atSec avec un volume équilibré (0.25 à 0.55).
3. Enregistrer le mix via studio3d_set_sfx({ slug, sfx: [...] }).`,
  },
  supervisor: {
    role: 'supervisor',
    badge: 'Superviseur',
    maxSteps: 6,
    allowedTools: ['studio3d_render_board', 'studio3d_request_review', 'studio3d_render_video', 'view_image'],
    systemPrompt: `Tu es le SUPERVISEUR FINAL. Appelle studio3d_request_review({ slug }) puis si pass=true appelle studio3d_render_video({ slug, preview: false, frames: 0 }).`,
  },
};

function loadImageParts(projectRoot: string, relPaths: string[]): ImagePart[] {
  const parts: ImagePart[] = [];
  for (const rel of relPaths.slice(0, 4)) {
    const abs = path.isAbsolute(rel) ? rel : path.join(projectRoot, rel);
    if (!fs.existsSync(abs)) continue;
    const ext = path.extname(abs).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    try {
      parts.push({ mime, data: fs.readFileSync(abs).toString('base64') });
    } catch {
      /* ignore unreadable artifact */
    }
  }
  return parts;
}

function trimLocalMessages(messages: ChatMessage[], maxChars: number): ChatMessage[] {
  const totalLen = () =>
    messages.reduce((acc, m) => acc + (typeof m.content === 'string' ? m.content.length : 0), 0);
  if (totalLen() <= maxChars || messages.length <= 4) return messages;
  const out = [...messages];
  // Keep system (0) and initial brief (1), drop oldest middle turns while keeping tool_call/tool pairs aligned
  let idx = 2;
  while (totalLen() > maxChars && out.length > 4 && idx < out.length - 2) {
    const cur = out[idx]!;
    if (cur.role === 'assistant' && cur.toolCalls?.length) {
      let end = idx + 1;
      while (end < out.length - 1 && out[end]!.role === 'tool') end++;
      out.splice(idx, end - idx);
    } else {
      out.splice(idx, 1);
    }
  }
  return out;
}

export async function runSpecialist(opts: {
  spec: SpecialistConfig;
  brief: string;
  initialImages?: string[];
  deps: AgentDeps;
  threadId: string;
  ctx: ToolContext;
  provider: Provider;
  signal: AbortSignal;
}): Promise<{
  text: string;
  steps: number;
  producedImages: string[];
  slugDetected: string | null;
  aborted: boolean;
  loopBroken: boolean;
}> {
  const { spec, brief, initialImages = [], deps, threadId, ctx, provider, signal } = opts;
  const { db, bus, config, registry } = deps;
  const allowedSet = new Set(spec.allowedTools);
  const toolSchemas = registry.schemasFor(spec.allowedTools);

  const initImgs = loadImageParts(ctx.projectRoot, initialImages);
  const localMessages: ChatMessage[] = [
    { role: 'system', content: spec.systemPrompt },
    { role: 'user', content: brief, ...(initImgs.length ? { images: initImgs } : {}) },
  ];

  bus.emit(threadId, 'notice', { text: `[${spec.badge}] Démarrage de l'étape (${spec.role})...` });

  let lastText = '';
  const allProducedImages: string[] = [];
  const seenImages = new Set<string>();
  let slugDetected: string | null = null;
  let emptyTurns = 0;
  let lastFailSig = '';
  let consecutiveFails = 0;
  let readOnlyStreak = 0;
  let steps = 0;

  for (let step = 0; step < spec.maxSteps; step++) {
    if (signal.aborted) {
      return { text: lastText, steps, producedImages: allProducedImages, slugDetected, aborted: true, loopBroken: false };
    }
    steps = step + 1;
    bus.emit(threadId, 'thinking', { step: steps, role: spec.role, badge: spec.badge });

    const bounded = trimLocalMessages(localMessages, Math.min(config.contextChars, 120_000));
    const res = await provider.chat({
      messages: bounded,
      tools: toolSchemas,
      signal,
      onText: (delta) => bus.emit(threadId, 'assistant_delta', { text: delta, role: spec.role }),
    });

    if (!res.toolCalls.length && (res.truncatedToolCall || res.finishReason === 'length' || !res.text.trim())) {
      emptyTurns++;
      const note = res.truncatedToolCall
        ? `[${spec.badge}] L'appel "${res.truncatedToolCall}" a été tronqué. Fais des appels plus petits et ciblés.`
        : `[${spec.badge}] Réponse vide ou coupée : exécute directement le prochain outil autorisé.`;
      localMessages.push({ role: 'user', content: note });
      if (emptyTurns <= 2) continue;
      break;
    }

    emptyTurns = 0;
    const taggedText = res.text.trim() ? `[${spec.badge}] ${res.text.trim()}` : '';
    if (res.text.trim()) lastText = res.text.trim();

    const assistantId = db.addMessage(
      threadId,
      'assistant',
      taggedText,
      res.toolCalls.length ? { toolCalls: res.toolCalls, specialist: spec.role } : { specialist: spec.role },
    );
    bus.emit(threadId, 'assistant_message', { id: assistantId, text: taggedText, toolCalls: res.toolCalls });
    localMessages.push({
      role: 'assistant',
      content: res.text,
      ...(res.toolCalls.length ? { toolCalls: res.toolCalls } : {}),
    });

    if (!res.toolCalls.length) {
      break;
    }

    const stepImages: string[] = [];
    let stepHadMutation = false;
    for (const call of res.toolCalls) {
      if (typeof call.args?.slug === 'string' && call.args.slug.trim()) {
        slugDetected = call.args.slug.trim().toLowerCase();
      }
      if (allowedSet.has(call.name) && registry.get(call.name)?.mutating) {
        stepHadMutation = true;
      }
      bus.emit(threadId, 'tool_call', {
        id: call.id,
        name: call.name,
        input: call.args,
        policy: 'auto',
        mustAsk: false,
        specialist: spec.role,
      });

      const started = Date.now();
      let result: ToolResult;
      if (!allowedSet.has(call.name)) {
        result = {
          ok: false,
          summary: `Outil "${call.name}" non autorisé pour le rôle ${spec.badge}. Utilise uniquement : ${spec.allowedTools.join(', ')}`,
        };
      } else {
        result = await registry.run(call.name, call.args, ctx);
      }
      const durationMs = Date.now() - started;

      const content = toolMessageContent(result);
      db.addMessage(threadId, 'tool', content, {
        toolCallId: call.id,
        name: call.name,
        ok: result.ok,
        artifacts: result.artifacts ?? [],
        credits: result.credits ?? 0,
        specialist: spec.role,
      });
      bus.emit(threadId, 'tool_result', {
        id: call.id,
        name: call.name,
        ok: result.ok,
        summary: result.summary,
        artifacts: result.artifacts ?? [],
        credits: result.credits ?? 0,
        durationMs,
        specialist: spec.role,
      });
      localMessages.push({
        role: 'tool',
        toolCallId: call.id,
        name: call.name,
        content,
      });

      if (!result.ok) {
        const sig = `${call.name}:${JSON.stringify(call.args)}:${result.summary.slice(0, 120)}`;
        if (sig === lastFailSig) consecutiveFails++;
        else {
          lastFailSig = sig;
          consecutiveFails = 1;
        }
      } else {
        lastFailSig = '';
        consecutiveFails = 0;
      }

      for (const a of result.artifacts ?? []) {
        if (a.kind === 'image' && IMAGE_EXT.test(a.path)) {
          stepImages.push(a.path);
          allProducedImages.push(a.path);
        }
      }
    }

    if (stepImages.length) {
      const freshImages = pickImages(stepImages, [], 4).filter((img) => !seenImages.has(img));
      for (const img of freshImages) seenImages.add(img);
      if (freshImages.length) {
        const imgParts = loadImageParts(ctx.projectRoot, freshImages);
        db.addMessage(threadId, 'user', `[${spec.badge}] Artefacts produits : ${freshImages.join(', ')}`, { images: freshImages });
        bus.emit(threadId, 'artifacts', { images: freshImages });
        localMessages.push({
          role: 'user',
          content: `Aperçus visuels joints (${freshImages.join(', ')}). Analyse-les puis passe directement à l'action suivante (ne rappelle pas view_image sur les mêmes fichiers).`,
          ...(imgParts.length ? { images: imgParts } : {}),
        });
      }
    }

    if (stepHadMutation) {
      readOnlyStreak = 0;
    } else {
      readOnlyStreak++;
      if (readOnlyStreak === 3) {
        const mutTools = spec.allowedTools.filter((n) => Boolean(registry.get(n)?.mutating));
        if (mutTools.length) {
          localMessages.push({
            role: 'user',
            content: `[${spec.badge}] Tu viens d'enchaîner 3 étapes de lecture seule. Arrête de relire/réinspecter et exécute immédiatement l'outil d'écriture requis (${mutTools.join(', ')}).`,
          });
        }
      } else if (readOnlyStreak >= 6) {
        const warnRo = `[${spec.badge}] Arrêt anticipé : ${readOnlyStreak} étapes consécutives en lecture seule sans progression.`;
        bus.emit(threadId, 'notice', { text: warnRo });
        return { text: lastText || warnRo, steps, producedImages: allProducedImages, slugDetected, aborted: false, loopBroken: true };
      }
    }

    if (consecutiveFails >= 3) {
      const warn = `[${spec.badge}] Arrêt anticipé : même erreur répétée 3 fois (${lastFailSig.slice(0, 140)}).`;
      bus.emit(threadId, 'notice', { text: warn });
      return { text: lastText || warn, steps, producedImages: allProducedImages, slugDetected, aborted: false, loopBroken: true };
    }
  }

  return { text: lastText, steps, producedImages: allProducedImages, slugDetected, aborted: false, loopBroken: false };
}

export async function runStudio3DCrew(opts: {
  deps: AgentDeps;
  threadId: string;
  ctx: ToolContext;
  provider: Provider;
  signal: AbortSignal;
  finishTurn: (steps: number, aborted: boolean, limitReached?: boolean) => void;
}): Promise<boolean> {
  const { deps, threadId, ctx, provider, signal, finishTurn } = opts;
  const { db, bus, config, registry } = deps;

  const history = db.listMessages(threadId);
  const lastUser = [...history].reverse().find((m) => m.role === 'user' && !m.content.startsWith('[orchestrateur]'));
  const userText = lastUser?.content ?? '';
  let slug = activeEpisodeSlug3D(ctx.projectRoot, history);
  const initialState = slug ? inspectEpisode3DState(slug, ctx.dataRoot) : null;
  const intent = classifyUserIntent3D(userText, initialState);

  if (intent === 'single_turn') {
    return false;
  }

  let totalSteps = 0;
  const updateSlug = (candidate: string | null) => {
    if (candidate) slug = candidate;
    if (!slug) slug = activeEpisodeSlug3D(ctx.projectRoot, db.listMessages(threadId));
  };

  let showrunnerBrief = '';
  let castingBrief = '';
  let artBrief = '';

  if (intent === 'full_crew') {
    // 1. Showrunner / Réalisateur
    if (!initialState || !initialState.hasAudioAndWords || !initialState.hasDirectorAndPlan) {
      const r1 = await runSpecialist({
        spec: SPECIALISTS.showrunner,
        brief: `Demande utilisateur :\n${userText}\n${slug ? `Slug existant : ${slug}` : ''}\nExécute toute l'étape Showrunner et rends le brief structuré ([CAST], [DÉCORS & PROPS], [SFX]).`,
        deps,
        threadId,
        ctx,
        provider,
        signal,
      });
      totalSteps += r1.steps;
      updateSlug(r1.slugDetected);
      showrunnerBrief = r1.text;
      if (r1.aborted || signal.aborted) {
        finishTurn(totalSteps, true);
        return true;
      }
    }

    if (!slug) {
      const msg = '[Showrunner] Impossible de poursuivre : aucun slug d’épisode 3D créé ou détecté.';
      const id = db.addMessage(threadId, 'assistant', msg);
      bus.emit(threadId, 'assistant_message', { id, text: msg });
      finishTurn(totalSteps, false);
      return true;
    }

    const afterShow = inspectEpisode3DState(slug, ctx.dataRoot);

    // 2. Directeur Casting & Lookdev
    if (!afterShow.hasValidCast) {
      const stagingDoc = readJsonSafe<{ cards?: Array<{ who?: string[] }> } | null>(
        path.join(afterShow.epDir, 'staging_cards.json'),
        null,
      );
      const roleIds = [...new Set((stagingDoc?.cards ?? []).flatMap((c) => c.who ?? []).filter(Boolean))];
      const roleHint = roleIds.length
        ? `\nRôles exacts attendus dans staging_cards.json : ${roleIds.join(', ')} — utilise ces IDs exacts dans studio3d_update_cast.`
        : '';
      const r2 = await runSpecialist({
        spec: SPECIALISTS.casting,
        brief: `Épisode "${slug}".\nBrief Showrunner :\n${showrunnerBrief || '(consulte DIRECTOR.md via les outils)'}${roleHint}\n\nCrée ou réutilise les personnages avec CharacterRecipe v2, vérifie les aperçus auto-joints, puis lie OBLIGATOIREMENT le cast avec studio3d_update_cast({ slug: "${slug}", cast: [...] }).`,
        deps,
        threadId,
        ctx,
        provider,
        signal,
      });
      totalSteps += r2.steps;
      castingBrief = r2.text;
      if (r2.aborted || signal.aborted) {
        finishTurn(totalSteps, true);
        return true;
      }

      // Recovery pass if casting exhausted steps before calling studio3d_update_cast
      const checkCast = inspectEpisode3DState(slug, ctx.dataRoot);
      if (!checkCast.hasValidCast) {
        const r2Rec = await runSpecialist({
          spec: { ...SPECIALISTS.casting, maxSteps: 6 },
          brief: `RÉCUPÉRATION CASTING pour "${slug}" : les VRM sont déjà dans studio3d_list_characters${roleHint}. Appelle IMMÉDIATEMENT studio3d_list_characters puis studio3d_update_cast({ slug: "${slug}", cast: [...] }) sans appeler view_image.`,
          deps,
          threadId,
          ctx,
          provider,
          signal,
        });
        totalSteps += r2Rec.steps;
        if (r2Rec.aborted || signal.aborted) {
          finishTurn(totalSteps, true);
          return true;
        }
      }
    }

    // 3. Art Dept (Décors, Props 3D & Inserts 2D)
    const afterCast = inspectEpisode3DState(slug, ctx.dataRoot);
    if (!afterCast.hasValidCast) {
      const msg = `[Casting & Lookdev] Impossible de poursuivre : aucun cast valide lié à "${slug}" après récupération.`;
      const id = db.addMessage(threadId, 'assistant', msg, { specialist: 'casting' });
      bus.emit(threadId, 'assistant_message', { id, text: msg });
      finishTurn(totalSteps, false);
      return true;
    }
    if (!afterCast.hasCompiledRooms) {
      const r3 = await runSpecialist({
        spec: SPECIALISTS.art_dept,
        brief: `Épisode "${slug}".\nBrief Showrunner :\n${showrunnerBrief || '(consulte studio3d_episode_pin)'}\n\nPrépare et compile les salles (studio3d_compile_rooms), prévisualise les props 3D physiques nécessaires, et précise les overlays 2D pour les écrans/chats/badges.`,
        deps,
        threadId,
        ctx,
        provider,
        signal,
      });
      totalSteps += r3.steps;
      artBrief = r3.text;
      if (r3.aborted || signal.aborted) {
        finishTurn(totalSteps, true);
        return true;
      }
    }

    // 4. Chef Opérateur & Animateur
    const afterArt = inspectEpisode3DState(slug, ctx.dataRoot);
    if (!afterArt.hasStagedEpisode || !afterArt.hasBoard) {
      const r4 = await runSpecialist({
        spec: SPECIALISTS.director_of_photography,
        brief: `Épisode "${slug}".\nBrief Showrunner :\n${showrunnerBrief}\nNotes Casting :\n${castingBrief}\nNotes Art Dept :\n${artBrief}\n\nAuteurise chaque coupe C01..CN (studio3d_edit_shot), vérifie le lip-sync strict sur dialogueSpans, puis rends et inspecte le board (studio3d_render_board).`,
        deps,
        threadId,
        ctx,
        provider,
        signal,
      });
      totalSteps += r4.steps;
      if (r4.aborted || signal.aborted) {
        finishTurn(totalSteps, true);
        return true;
      }
    }

    // 5. Sound Designer
    const afterDop = inspectEpisode3DState(slug, ctx.dataRoot);
    if (!afterDop.hasNarrativeSfx) {
      const r5 = await runSpecialist({
        spec: SPECIALISTS.sound_designer,
        brief: `Épisode "${slug}".\nBrief Showrunner :\n${showrunnerBrief}\n\nConsulte studio3d_list_sfx et studio3d_shot_words, puis configure 3 à 6 SFX narratifs calés sur les mots via studio3d_set_sfx.`,
        deps,
        threadId,
        ctx,
        provider,
        signal,
      });
      totalSteps += r5.steps;
      if (r5.aborted || signal.aborted) {
        finishTurn(totalSteps, true);
        return true;
      }
    }
  } else if (slug) {
    // Targeted follow-up edit on existing episode
    const targetSpec = SPECIALISTS[intent];
    const rTarget = await runSpecialist({
      spec: targetSpec,
      brief: `Modification ciblée demandée par l'utilisateur sur "${slug}" :\n${userText}\n\nApplique uniquement les corrections nécessaires dans ton périmètre.`,
      deps,
      threadId,
      ctx,
      provider,
      signal,
    });
    totalSteps += rTarget.steps;
    if (rTarget.aborted || signal.aborted) {
      finishTurn(totalSteps, true);
      return true;
    }
    if (intent !== 'director_of_photography') {
      await registry.run('studio3d_render_board', { slug }, ctx);
    }
  }

  if (!slug) {
    return false;
  }

  // 6. Superviseur & Boucle de routage ciblé
  const maxRounds = Math.min(Math.max(1, config.reviewMaxRounds || 3), 3);
  const revDir = reviews3DRoot(ctx.dataRoot);
  const epDir = path.join(episodes3DRoot(ctx.dataRoot), slug);

  let prevRoundCasting = false;
  for (let round = 1; round <= maxRounds; round++) {
    if (signal.aborted) {
      finishTurn(totalSteps, true);
      return true;
    }

    const st = inspectEpisode3DState(slug, ctx.dataRoot);
    if (!st.hasBoard) {
      bus.emit(threadId, 'notice', { text: `[Superviseur] Rendu du board avant audit (round ${round}/${maxRounds})...` });
      const bRes = await registry.run('studio3d_render_board', { slug }, ctx);
      if (!bRes.ok) {
        const msg = `[Superviseur] Échec de studio3d_render_board : ${bRes.summary}`;
        const id = db.addMessage(threadId, 'assistant', msg);
        bus.emit(threadId, 'assistant_message', { id, text: msg });
        finishTurn(totalSteps, false);
        return true;
      }
    }

    bus.emit(threadId, 'notice', { text: `[Superviseur] Audit visuel & QA indépendant (round ${round}/${maxRounds})...` });
    const revCallId = `sup_rev_${round}_${Date.now()}`;
    bus.emit(threadId, 'tool_call', {
      id: revCallId,
      name: 'studio3d_request_review',
      input: { slug },
      policy: 'auto',
      mustAsk: false,
      specialist: 'supervisor',
    });
    const revStart = Date.now();
    const revRes = await registry.run('studio3d_request_review', { slug }, ctx);
    bus.emit(threadId, 'tool_result', {
      id: revCallId,
      name: 'studio3d_request_review',
      ok: revRes.ok,
      summary: revRes.summary,
      artifacts: revRes.artifacts ?? [],
      credits: 0,
      durationMs: Date.now() - revStart,
      specialist: 'supervisor',
    });

    const verdict = readJsonSafe<{
      pass?: boolean;
      blocking?: string[];
      warnings?: string[];
      shotFeedback?: string[];
    } | null>(path.join(revDir, `${slug}.verdict.json`), null);

    if (revRes.ok && verdict?.pass) {
      bus.emit(threadId, 'notice', { text: '[Superviseur] Audit validé ✓ — Lancement du rendu vidéo final...' });
      const rndCallId = `sup_rnd_${Date.now()}`;
      bus.emit(threadId, 'tool_call', {
        id: rndCallId,
        name: 'studio3d_render_video',
        input: { slug, preview: false, frames: 0 },
        policy: 'auto',
        mustAsk: false,
        specialist: 'supervisor',
      });
      const rndStart = Date.now();
      const rndRes = await registry.run('studio3d_render_video', { slug, preview: false, frames: 0 }, ctx);
      bus.emit(threadId, 'tool_result', {
        id: rndCallId,
        name: 'studio3d_render_video',
        ok: rndRes.ok,
        summary: rndRes.summary,
        artifacts: rndRes.artifacts ?? [],
        credits: 0,
        durationMs: Date.now() - rndStart,
        specialist: 'supervisor',
      });

      const finalMp4 = path.join(epDir, 'out', `${slug}-final.mp4`);
      const finalMsg = rndRes.ok
        ? `[Superviseur] Épisode "${slug}" validé et rendu avec succès !\n- Preview : http://127.0.0.1:3105/preview/${slug}/\n- MP4 final : ${finalMp4}`
        : `[Superviseur] Audit validé mais le rendu final a échoué : ${rndRes.summary}`;
      const id = db.addMessage(threadId, 'assistant', finalMsg, { specialist: 'supervisor' });
      bus.emit(threadId, 'assistant_message', { id, text: finalMsg });
      finishTurn(totalSteps, false);
      return true;
    }

    if (round >= maxRounds) {
      const reasonList = (verdict?.blocking ?? [revRes.summary]).slice(0, 6).join('\n- ');
      const stopMsg = `[Superviseur] Limite de ${maxRounds} tours de revue atteinte sans validation complète pour "${slug}".\nPoints restants :\n- ${reasonList}`;
      const id = db.addMessage(threadId, 'assistant', stopMsg, { specialist: 'supervisor' });
      bus.emit(threadId, 'assistant_message', { id, text: stopMsg });
      finishTurn(totalSteps, false, true);
      return true;
    }

    let targetRoles = classifyReviewSpecialists(verdict ?? { blocking: [revRes.summary] });
    if (prevRoundCasting && targetRoles.includes('casting') && targetRoles.length > 1) {
      targetRoles = targetRoles.filter((r) => r !== 'casting');
    }
    prevRoundCasting = targetRoles.includes('casting');

    const epMetaNow = readJsonSafe<{ cast?: Array<{ id?: string; vrmFile?: string }> } | null>(
      path.join(epDir, 'episode_meta.json'),
      null,
    );
    const castSummary = (epMetaNow?.cast ?? []).map((c) => `${c.id} (${c.vrmFile})`).join(', ');
    const qaSummary = readJsonSafe<{ fixHints?: string[] } | null>(path.join(epDir, 'out', 'qa_summary.json'), null);

    let needsBoardRerender = false;
    for (const targetRole of targetRoles) {
      if (signal.aborted) {
        finishTurn(totalSteps, true);
        return true;
      }
      const targetSpec = SPECIALISTS[targetRole];
      const fixBrief = [
        `Le Superviseur a refusé le round ${round} sur "${slug}". Tu es le spécialiste responsable (${targetSpec.badge}).`,
        castSummary ? `Cast actuel lié dans episode_meta.json : ${castSummary}.` : '',
        `Bloquants :\n- ${(verdict?.blocking ?? [revRes.summary]).join('\n- ')}`,
        verdict?.shotFeedback?.length ? `Retours plans :\n- ${verdict.shotFeedback.join('\n- ')}` : '',
        qaSummary?.fixHints?.length ? `Hints QA :\n- ${qaSummary.fixHints.slice(0, 8).join('\n- ')}` : '',
        targetRole === 'casting'
          ? `Corrige ou ajoute uniquement le(s) personnage(s) manquant(s)/défectueux via studio3d_update_cast (les rôles existants sont préservés par défaut).`
          : targetRole !== 'sound_designer'
            ? `Corrige ces points dans ton périmètre (plans/props/décors) puis laisse le Superviseur relancer la revue.`
            : `Corrige le mix audio via studio3d_set_sfx.`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const fixRes = await runSpecialist({
        spec: targetSpec,
        brief: fixBrief,
        initialImages: fs.existsSync(path.join(epDir, 'out', 'board.png')) ? [path.join(epDir, 'out', 'board.png')] : [],
        deps,
        threadId,
        ctx,
        provider,
        signal,
      });
      totalSteps += fixRes.steps;
      if (fixRes.aborted || signal.aborted) {
        finishTurn(totalSteps, true);
        return true;
      }
      if (targetRole !== 'sound_designer') needsBoardRerender = true;
    }

    // Re-render board once after casting / art_dept / dop fixes before next review round
    if (needsBoardRerender) {
      await registry.run('studio3d_render_board', { slug }, ctx);
    }
  }

  finishTurn(totalSteps, false);
  return true;
}
