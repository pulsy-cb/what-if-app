import fs from 'node:fs';
import path from 'node:path';
import type { AgentDeps } from './agent.js';
import type { ChatMessage, ImagePart, Provider, ToolCall } from './providers/types.js';
import type { ToolContext, ToolResult } from '../tools/types.js';
import { activeEpisodeSlug3D, toolMessageContent } from './context.js';
import { pickImages } from './image-pick.js';
import { resolveReviewLimits } from './config.js';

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

const PREREQ_TOOLS = ['studio3d_create_episode', 'studio3d_plan_shots', 'studio3d_write_director', 'studio3d_stage_shots'];

function describeMissingPrereqs(state: Episode3DState): string[] {
  const missing: string[] = [];
  if (!state.hasAudioAndWords) missing.push('la voix (audio.wav + words.json horodaté)');
  if (!state.hasDirectorAndPlan) missing.push('le plan (DIRECTOR.md, plan.json, staging_cards.json)');
  return missing;
}

/**
 * Root cause among a chain of prerequisite tools: for each tool keep only its LATEST call,
 * then return the most upstream tool (order of `tools`) whose latest call failed, as
 * "<tool>: <error>". A failed create_episode is reported instead of the plan_shots
 * "words.json missing" symptom it causes; a tool that later succeeded is ignored.
 */
export function lastToolFailure(messages: Array<{ role: string; content: string; payload: string | null }>, tools: string[]): string {
  const latest = new Map<string, { ok: boolean; content: string }>();
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== 'tool' || !m.payload) continue;
    let payload: { name?: string; ok?: boolean } | null = null;
    try {
      payload = JSON.parse(m.payload);
    } catch {
      continue;
    }
    if (!payload?.name || !tools.includes(payload.name) || latest.has(payload.name)) continue;
    latest.set(payload.name, { ok: payload.ok !== false, content: m.content });
  }
  for (const tool of tools) {
    const entry = latest.get(tool);
    if (!entry || entry.ok) continue;
    let detail = entry.content.replace(/^ERROR\s*/, '').trim();
    try {
      const parsed = JSON.parse(detail);
      if (parsed && typeof parsed.error === 'string') detail = parsed.error;
    } catch {
      /* plain text */
    }
    return `${tool}: ${detail.split('\n').filter(Boolean).slice(0, 3).join(' ').slice(0, 400)}`;
  }
  return '';
}

export function inspectEpisode3DState(slug: string, dataRoot: string): Episode3DState {
  const epDir = path.join(episodes3DRoot(dataRoot), slug);
  const charsDir = path.join(dataRoot, 'characters');
  const revDir = reviews3DRoot(dataRoot);

  const wordsDoc = readJsonSafe<unknown>(path.join(epDir, 'words.json'), null);
  const hasAudioAndWords =
    fs.existsSync(path.join(epDir, 'audio.wav')) && Array.isArray(wordsDoc) && wordsDoc.length > 0;
  const dirText = fs.existsSync(path.join(epDir, 'DIRECTOR.md'))
    ? fs.readFileSync(path.join(epDir, 'DIRECTOR.md'), 'utf8')
    : '';
  const staging = readJsonSafe<{ cards?: Array<{ who?: string[]; people?: Array<{ who?: string }> }> } | null>(
    path.join(epDir, 'staging_cards.json'),
    null,
  );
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
    cuts?: Array<{ room?: string; actors?: unknown[]; camera?: { focus?: unknown; cam?: string }; subject?: string; phoneShot?: unknown }>;
  } | null>(path.join(epDir, 'episode_3d.json'), null);
  const planDoc = readJsonSafe<{ cuts?: Array<{ room?: string }> } | null>(path.join(epDir, 'plan.json'), null);

  const castList = (meta?.cast?.length ? meta.cast : ep?.cast) ?? [];
  const roleFreq = new Map<string, number>();
  for (const card of staging?.cards ?? []) {
    const cardRoles = new Set<string>([
      ...(card.who ?? []),
      ...(card.people ?? []).map((p) => String(p?.who ?? '').trim()).filter(Boolean),
    ]);
    for (const r of cardRoles) {
      roleFreq.set(r, (roleFreq.get(r) ?? 0) + 1);
    }
  }
  const boundIds = new Set(castList.map((c) => c?.id).filter(Boolean));
  const missingRoles = [...roleFreq.entries()]
    .filter(([r, cnt]) => cnt >= 2 && !boundIds.has(r))
    .map(([r]) => r);

  const hasValidCast =
    castList.length > 0 &&
    missingRoles.length === 0 &&
    castList.every((c) => Boolean(c?.id && c?.vrmFile && fs.existsSync(path.join(charsDir, path.basename(c.vrmFile)))));

  const scenesCompiled = readJsonSafe<Record<string, unknown> | null>(path.join(epDir, 'scenes_compiled.json'), null);
  const neededRooms = [
    ...new Set(
      [...(ep?.cuts ?? []), ...(planDoc?.cuts ?? [])].map((c) => String(c?.room ?? '').trim()).filter(Boolean),
    ),
  ];
  const compiledRoomSet = new Set(Object.keys(scenesCompiled ?? {}));
  const missingRooms = neededRooms.filter((r) => !compiledRoomSet.has(r));
  const hasCompiledRooms = Boolean(scenesCompiled) && missingRooms.length === 0;
  const cuts = ep?.cuts ?? [];
  const stagedCuts = cuts.filter(
    (c) =>
      (c.actors?.length ?? 0) > 0 ||
      Boolean(c.camera?.focus) ||
      ['detail', 'top', 'phone'].includes(c.camera?.cam ?? '') ||
      Boolean(c.phoneShot) ||
      c.subject === 'insert2d',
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
    /\b(cloned_outfit|cloned_faces|wardrobe_contrast|empty_cast|unknown actor|sailor|uniform|marin|outfit|costume|tenue|habit|vêtement|vetement|visage|beard|barbe|age|âge)\b/.test(
      fullText,
    ) ||
    /add .* to the cast/.test(blockingText)
  ) {
    roles.push('casting');
  }
  if (
    /\b(missing_required_prop|missing_prop_asset|unknown room|terminal|groceries|courses|checkout|caisse|belt|tapis|furniture|meuble|palette|monochrome_frame|subject_bg_blend)\b/.test(
      fullText,
    ) ||
    /missing .* prop|looks like a caf|décor|decor\b/.test(fullText)
  ) {
    roles.push('art_dept');
  }
  if (
    /\bc\d{2}\b/.test(fullText) ||
    /\b(static_long_cut|monotonous_acting|sightline_blocked|subject_occluded|head_occluded|actor_prop_penetration|axis_jump_180|duplicate_framing|subject_at_edge|weak_hook|low_energy_cut|camera_move_monotony|camera_move_streak|static_overuse|faceless_staging_gap|camera|framing|cadrage|insert|chat|terminal|badge|groceries|courses|frame|shot|absent|color_warn|low_color_saturation|flat_color_grading|étalonnage|etalonnage)\b/.test(
      fullText,
    )
  ) {
    roles.push('director_of_photography');
  }
  if (/\b(sfx|audio|sound|son|bruitage|room_tone|ambience|ambiance|low_audio_density|no_hook_sound|missing_reversal_riser)\b/.test(blockingText)) {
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
      'studio3d_wardrobe_brief',
      'studio3d_create_episode',
      'studio3d_shot_words',
      'studio3d_plan_shots',
      'studio3d_episode_pin',
      'studio3d_write_director',
      'studio3d_stage_shots',
    ],
    systemPrompt: `Tu es le SHOWRUNNER / RÉALISATEUR 3D. Ton unique mission :
1. Créer ou vérifier l'épisode (studio3d_create_episode si besoin), lire les timings mots (studio3d_shot_words), et consulter studio3d_wardrobe_brief AVANT d'écrire les tenues dans DIRECTOR.md.
2. Découper l'histoire sur le sens (studio3d_plan_shots, >= 12 coupes/min en 9:16, <= 3.5s/coupe), puis appeler studio3d_episode_pin.
   - IMPORTANT : utilise UNIQUEMENT les valeurs valides du moteur 3D :
     * cam : establishing | wide | medium | close | deep | ots | pov | detail | top | phone (detail = B-roll macro sur un objet/détail de décor, top = plongée verticale sur table/lit/bureau, phone = plan smartphone plein cadre).
     * angle : low | level | high (JAMAIS "eye" ou "side").
     * view (optionnel) : front | three_quarter | profile | reverse | back · zone (optionnel) : "window"|"door"|"sofa"|"table"|"bed"|"desk"|"kitchen" ou id de meuble.
     * HOOK OBLIGATOIRE (C01) : C01 DOIT durer <= 2.0 s ET démarrer fort (cam "close"|"detail"|"top"|"pov"|"phone", ou move "snap"|"whip", ou VFX d'impact, ou titre/stamp — sinon QA bloquante WEAK_HOOK).
     * lighting : renseigne le bon éclairage PAR SCÈNE (ex: "night" pour chambre la nuit, "interior" ou "day" pour magasin, "golden" pour salon chaleureux).
3. Écrire DIRECTOR.md (>= 200 car.) via studio3d_write_director et les fiches visuelles détaillées via studio3d_stage_shots :
   - TENUES RÉALISTES VROID (d'après studio3d_wardrobe_brief) : UNE SEULE couche par emplacement (JAMAIS de cardigan sur t-shirt ni de surchemise ouverte sur chemise), décris chaque costume comme une silhouette + une couleur dominante PRISES DANS LE CATALOGUE (couleurs fixes non recolorables, pas de motif/rayures/logo/imprimé inventé ; la barbe se règle côté visage face.facialHair). Choisis des couleurs de hauts CONTRASTÉES entre personnages ET contre les murs du décor (évite blanc/beige/gris partout).
   - Chaque fiche DOIT avoir un "see" concret >= 25 car. décrivant ce qu'on VOIT (pas la phrase de voix off), un "subject", "people: [{ who, does }]" avec des IDs snake_case cohérents et stables (ex: mathis, pere, mere), et les props physiques ("props: [...]") ou inserts ("overlayType" / "focusProp").
4. Produire en réponse finale un BRIEF STRUCTURÉ pour l'équipe avec :
   - [CAST] : chaque rôle (id exact identique aux fiches, âge exact, barbe/rides éventuelles, coupe, tenue faisable du catalogue VRoid en silhouette + couleur dominante contrastée).
   - [DÉCORS & PROPS] : salles nécessaires, props 3D physiques vs écrans/UI à faire en overlay 2D (notif|chat|story|title_card|stamp|tag).
   - [SFX] : les moments sonores clés (accroche dès la 1re seconde, foley narratif majeur, montée/riser avant retournement ou climax, impacts sur les verdicts/twists, ambiance du lieu et du moment).
N'édite PAS les coupes et ne crée PAS les personnages toi-même.`,
  },
  casting: {
    role: 'casting',
    badge: 'Casting & Lookdev',
    maxSteps: 18,
    allowedTools: [
      'studio3d_episode_pin',
      'studio3d_wardrobe_brief',
      'studio3d_vroid_catalog',
      'studio3d_list_characters',
      'studio3d_create_character',
      'studio3d_create_character_variant',
      'studio3d_update_cast',
      'view_image',
    ],
    systemPrompt: `Tu es le DIRECTEUR CASTING & LOOKDEV 3D. Ton unique mission :
1. Appelle studio3d_episode_pin({ slug }) pour revoir DIRECTOR.md, les rôles exacts de staging_cards.json et la couleur des murs (roomsSummary[].wallColor), puis appelle studio3d_wardrobe_brief (avec wish: "<tenue souhaitée>" si une tenue de DIRECTOR.md doit être traduite vers le vrai catalogue VRoid).
2. Consulter studio3d_vroid_catalog et studio3d_list_characters pour créer ou affiner des personnages distincts via :8787 (CharacterRecipe v2).
3. Pour tout ADULTE / PARENT : utilise OBLIGATOIREMENT schemaVersion: 2 avec face.sculpt (preset: "adult"|"mature_adult"|"elder"), face.aging (foreheadLines, nasolabialFolds, crowsFeet, browGraying), face.facialHair (pour les hommes : stubble, short_beard, mustache...) et proportions.humanProportions (70-90).
4. Coiffures distinctes OBLIGATOIRES : renseigne toujours la clé EXACTE hair: { hairSet: "<id>", color: "#rrggbb" } (JAMAIS hairSetId ni set). Pour les HOMMES, ne laisse JAMAIS la coupe par défaut (hairset-n00-002) et n'attribue JAMAIS le même hairSet à deux hommes d'un même épisode : pioche des coupes différentes dans le pool male + unisex (ex. hairset-n00-014, 015, 017, 018, 020, 025, 027, 029, 030, 033, 034, 037) avec des couleurs de cheveux distinctes.
5. Les aperçus (previewFullPath, previewFacePath) sont automatiquement joints après studio3d_create_character / studio3d_create_character_variant — pas besoin d'appeler view_image en boucle sur les mêmes fichiers. Si une tenue, une coiffure ou un visage ne colle pas au rôle (uniforme marin, coupe dupliquée, visage trop jeune), corrige-le via create_character_variant.
6. Contraste visuel obligatoire : aucun doublon de coiffure (hairSet) entre personnages du même genre, aucun doublon de haut/tenue ni de famille de couleur dominante de haut entre personnages (sauf uniforme imposé), ET choisis des hauts qui contrastent avec wallColor des décors (évite blanc/beige/gris partout). Corrige tout wardrobeWarnings renvoyé par studio3d_update_cast.
7. Dès que les personnages sont satisfaisants, lie obligatoirement TOUS les rôles récurrents de l'épisode avec studio3d_update_cast({ slug, cast: [{ id, label, vrmFile, substitutions?: ["<souhait> -> <pièce catalogue> (<raison>)"] }] }) en utilisant les IDs exacts de staging_cards.json et en déclarant dans substitutions toute adaptation au catalogue VRoid afin que le Superviseur l'accepte.`,
  },
  art_dept: {
    role: 'art_dept',
    badge: 'Art Dept & Inserts',
    maxSteps: 22,
    allowedTools: [
      'studio3d_episode_pin',
      'studio3d_list_rooms',
      'studio3d_list_kits',
      'studio3d_get_kit',
      'studio3d_search_polyfork',
      'studio3d_search_polypizza',
      'studio3d_get_polypizza',
      'studio3d_save_room',
      'studio3d_inspect_room',
      'studio3d_compile_rooms',
      'studio3d_list_props',
      'studio3d_preview_prop',
      'studio3d_save_prop',
      'view_image',
    ],
    systemPrompt: `Tu es le CHEF DÉCORATEUR (ART DEPT 3D & INSERTS 2D). Ton unique mission :
1. Appelle d'abord studio3d_episode_pin({ slug }) pour lire DIRECTOR.md et staging_cards.json (tous les lieux, props physiques et inserts attendus).
2. Choisis/adapte les salles (studio3d_list_rooms, studio3d_list_kits / get_kit). Si un lieu du récit a besoin d'un habillage spécifique absent du preset (ex: caisse de magasin discount avec terminal/tapis, bureau de streamer avec micro/écran), modifie ou crée la salle avec studio3d_save_room, puis compile impérativement les décors avec studio3d_compile_rooms.
   - PALETTE COULEUR PAR LIEU : évite les décors beige-sur-marron génériques ! Assigne une palette délibérée et adaptée à l'histoire à chaque lieu via recipe.palette (ou { preset: "<preset>", palette: "<nom>" } dans studio3d_compile_rooms). Choisis parmi les palettes listées par studio3d_list_rooms ("mediterranean_terracotta", "nordic_slate", "sage_walnut", "petrol_ochre", "burgundy_charcoal", "lavender_cream", "urban_concrete_mustard", "coastal_indigo", "bistro_forest", "sunrise_apricot") ou un objet explicite { wallColor, floorColor, accentColor, fabricColor, trimColor } qui teinte murs, sol et tissus/canapés/tapis tout en créant un contraste franc avec les tenues du cast (évite MONOCHROME_FRAME et SUBJECT_BG_BLEND).
3. Pour chaque prop physique cité dans DIRECTOR.md / staging_cards (terminal de paiement, sac/articles de courses, etc.), vérifie studio3d_list_props, puis Polyfork (studio3d_search_polyfork) et Poly Pizza (studio3d_search_polypizza → studio3d_get_polypizza : modèle low-poly CC0/CC-BY téléchargé et mesuré, à recommander au Chef Opérateur sous forme de pièce { kind: "glb", model, height }) ; ne crée un prop propre qu'en dernier recours (studio3d_preview_prop + view_image sur l'aperçu, puis studio3d_save_prop) avec ses dimensions et nom exact.
   GRAMMAIRE DES SALLES (studio3d_save_room) — chaque item = { id unique, asset, role?, + UN SEUL mode de placement } :
     * againstWall: "north"|"south"|"east"|"west" (+ align, offset, margin, mountY pour les fixations murales)
     * nextTo: "<id précédent>" (+ side: "left"|"right", gap) · inFrontOf: "<id précédent>" (+ gap, facing) · onSurfaceOf: "<id table/comptoir>" (+ dx, dz)
     * ou placement libre x / z en mètres (la pièce va de -largeur/2 à +largeur/2 ; le mur nord est en -Z).
     * Il n'existe PAS de clé pos / center / position / at pour les items de salle. rotY est en RADIANS (1.5708 = 90°).
     * Les références (nextTo/inFrontOf/onSurfaceOf) doivent pointer vers un item placé AVANT dans items[].
     * Pars d'une recette existante (studio3d_get_kit ou studio3d_list_rooms) plutôt que d'une salle vide.
     * Les presets intégrés (bedroom, corridor, cafe…) sont en LECTURE SEULE : pour les adapter, sauvegarde sous un NOUVEAU nom. Ne réutilise que les salles marquées usable: true dans studio3d_list_rooms. Ne sauvegarde jamais une salle de test : minimum 3 objets placés.
   GRAMMAIRE DES PROPS (preview_prop / save_prop) — parts: [{ shape, size: [x, y, z] en mètres, pos, rot en DEGRÉS, color "#rrggbb" }]. Pas de radius / height / scale : une sphère de rayon r = size [2r, 2r, 2r].
4. RÈGLE D'OR : ne bricole JAMAIS un écran, un chat, une notif ou un texte en 3 cubes prop_recipe ! Pour tout écran/chat/badge/texte lisible, recommande explicitement un overlay 2D typé (overlay: { type: "notif"|"chat"|"story"|"title_card"|"stamp"|"tag", ... }).
5. Termine en résumant : salles compilées + IDs d'ancres/sièges/items + props validés + specs d'overlays 2D pour le Chef Opérateur.`,
  },
  director_of_photography: {
    role: 'director_of_photography',
    badge: 'Caméra & Acting',
    maxSteps: 36,
    allowedTools: [
      'studio3d_episode_pin',
      'studio3d_shot_words',
      'studio3d_list_gestures',
      'studio3d_create_gesture',
      'studio3d_list_props',
      'studio3d_search_polypizza',
      'studio3d_get_polypizza',
      'studio3d_edit_shot',
      'studio3d_undo_edit',
      'studio3d_render_board',
      'studio3d_preview_contact_sheet',
      'view_image',
    ],
    systemPrompt: `Tu es le CHEF OPÉRATEUR & ANIMATEUR 3D. Ton unique mission :
1. Appelle d'abord studio3d_episode_pin({ slug }), studio3d_shot_words({ slug }), studio3d_list_gestures et studio3d_list_props :
   - pin.shots[] te donne pour CHAQUE coupe sa fiche (see, subject, people, props, overlayType, focusProp) et pin.roomsSummary te donne les coordonnées exactes [x, y, z] de chaque meuble/siège/surface !
2. Écris chaque coupe C01..CN par lots de 4 à 6 appels studio3d_edit_shot par tour en respectant STRICTEMENT le schéma du moteur :
   - camera : { cam: "establishing"|"wide"|"medium"|"close"|"deep"|"ots"|"pov"|"detail"|"top"|"phone", on?: "<actorId du sujet>", over?: "<autreActorId pour ots>", side: "left"|"right", angle: "low"|"level"|"high", view?: "front"|"three_quarter"|"profile"|"reverse"|"back", zone?: "<sous-zone ou id meuble>", move: "push"|"pull"|"pan"|"whip"|"snap"|"still", focus?: { type: "prop", id: "<propId>", offset?: [x,y,z] } | { type: "point", point: [x,y,z], offset: [x,y,z] } (focus = INSERT objet uniquement ; jamais pour cadrer un personnage : utiliser cam/on/side/angle/view), beats?: [{ atWord, cam?, on?, angle?, view?, zone?, move?, shake? }] }. (JAMAIS camera.shot ni camera.target !)
     * Plans B-roll sans personnage & téléphone plein cadre :
       - cam: "detail" (+ zone: "clock"|"door"|"window"|"<id>" ou focus) : plan détail B-roll sur un objet/élément du décor avec mouvement caméra subtil (fonctionne même avec actors: []).
       - cam: "top" (+ zone: "table"|"desk"|"bed"|"<id>" ou focus, height?) : plongée verticale à 90° (tabletop 3D, mains/objets sur une table ou lit, fonctionne avec ou sans acteurs).
       - cam: "phone" + phoneShot: { groupTitle|name, members?, time?, battery?, theme?: "light"|"dark", messages: [{ at, sender?, from?: "me", text, tone? }], notify?, typing? } (ou overlay: { type: "chat"|"notif"|"story" }) : téléphone plein cadre net sur fond 3D flouté (DOF fort).
       - Les coupes B-roll courtes (detail/top/phone <= 2.5 s) sont traitées comme B-roll intentionnel (pas un trou de mise en scène), mais ne dépasse pas un court montage sans revenir sur un visage (FACELESS_RUN).
     * Points de vue, sous-zones & premier plan flou :
       - camera.view : "front" (face), "three_quarter" (3/4 classique), "profile" (profil 90° gauche/droite selon side), "reverse" (contrechamp réel depuis le partenaire ou opposé 180°), "back" (de dos vers le décor).
       - camera.zone : "window", "door", "sofa", "table", "bed", "desk", "kitchen", "north", "corner_nw" ou tout id de meuble/pièce pour isoler un coin différent de la pièce.
       - foreground (ou fg, sur le cut ou camera) : "doorframe" | "plant" | "shoulder" | "lamp" | "curtain" | "chair" | "auto" | "none" (amorce 2.5D floutée avec parallaxe — ~1 plan sur 4, jamais 2 d'affilée).
     * HOOK OBLIGATOIRE (C01 — QA bloquante WEAK_HOOK) : C01 DOIT durer <= 2.0 s ET contenir au moins un élément d'accroche : cadrage serré ("close"|"detail"|"top"|"pov"|"phone"), mouvement cinétique ("snap"|"whip"), VFX d'impact ("impact_flash"|"burst"|"speed_lines"|"camera_shake"), B-roll/focus sur un objet clé, ou titre/stamp d'accroche. Jamais un plan large lent de dos sans effet !
     * ÉNERGIE PAR PLAN & VARIÉTÉ DES MOUVEMENTS :
       - Toute coupe > 1.5 s DOIT avoir au moins 1 événement : mouvement caméra non statique ("push"|"pull"|"pan"|"snap"|"whip"), camera.beats/rail/zoom, VFX, SFX/audio, overlay/phoneShot, ou transition (sinon QA LOW_ENERGY_CUT).
       - Variété des mouvements : AUCUN move (y compris "still" !) ne doit dépasser 55 % des coupes (STATIC_OVERUSE / CAMERA_MOVE_MONOTONY) et JAMAIS 3 coupes d'affilée avec le même move (CAMERA_MOVE_STREAK). Alterne activement push, pull, pan, snap, whip et still !
     * VFX & TRANSITIONS (utilise les 24+ effets disponibles sur les pics narratifs — QA NO_VFX_USED / NO_TRANSITIONS_USED) :
       - cut.vfx[] 3D : "rain", "snow", "petals", "confetti", "sparkles", "dark_aura", "dust_motes", "custom_particles".
       - cut.vfx[] 2D écran : "burst", "speed_lines", "impact_flash", "dramatic_vignette", "flashback_glow", "whip_blur", "camera_shake".
       - actors[].charFx[] 2D tête : "shock_excl", "question_mark", "sparkles", "sweat_drop", "anger_vein", "gloom_shadow", "dizzy", "focus", "thought" · 3D décal : "blush", "tears", "smudge", "stain", "splatter", "bandage", "bruise".
       - cut.transition : "whip" | "whip-left" | "whip-right" | "flash" | "fade" | "glitch" | "blackout" (ou { type, durSec? }).
   - actors : [{ id, pos: [x, 0, z], yaw?: <rad> | faceActor?: "<id>", action?: "stand"|"seat"|"sit_down"|"stand_up"|"phone"|"walk_to"|"bend_inspect", seatItem?: "<id>", holdPropId?: "<id>", holdPose?: "carry"|"present"|"offer"|"inspect", gesture?: "<vrmaId>", emotion?: "...", lookAt?: "<id>"|"camera", listening?: true, beats?: [{ atWord, action?, gesture?, emotion?, walkTo?, lookAt? }] }].
     * Cadrage de groupe : un plan wide/establishing/deep cadre automatiquement TOUS les acteurs de la coupe (la caméra se place en travers de leur ligne, jamais derrière l'un d'eux). Pour un plan à deux en medium : camera.group: true. Pour ne cadrer que certains : camera.group: ["mere", "pere"]. Pour un plan simple volontaire sur camera.on : camera.group: false. N'ajoute PAS dans un wide un acteur qui ne doit pas être vu : la QA refuse une tête coupée (ACTOR_CUT_OFF). En 9:16, si la pièce ne permet pas de tous les cadrer, le moteur garde le plan sur camera.on et la QA suggère GROUP_SPLIT_SUGGESTED : DÉCOUPE alors la scène (camera.beats avec cut: true vers chaque personnage, champ/contrechamp, plan de réaction) plutôt que de tasser tout le monde.
     * Couverture / découpage : pin.coverage[] te propose pour chaque coupe { cam, on, over?, focus?, angle, move, why } (fiche de mise en scène d'abord, puis grammaire : plan d'installation à chaque nouveau lieu, champ/contrechamp "ots" entre deux personnes, resserrement vers le gros plan au moment fort, inserts sur les objets). Pars de cette proposition. Respecte le cam/angle des fiches : NE REMPLACE PAS un "ots" ou un "close" de la fiche par un "wide" (QA CARD_FRAMING_IGNORED) ; si ce cadrage échoue en QA, garde l'échelle et change le côté, l'angle ou la place des acteurs. Deux coupes consécutives au même cadrage (même cam, sujet, angle, côté, mouvement) = faux raccord bloquant (JUMP_CUT). Pas plus de 3 caméras "still" d'affilée sans camera.beats (STATIC_CAMERA_RUN) ; montre les visages en "close"/"ots" sur les réactions clés, pas seulement des inserts d'objets (NO_FACE_CLOSEUP). Jamais plus de 2 plans d'affilée sans visage lisible (inserts d'objets, POV seul, caméra placée dans le dos) : intercale une réaction en "close" sur un visage (FACELESS_RUN). Un overlay ou un panneau ne répète pas ce que disent les sous-titres ni le texte du plan précédent : il porte ce que la voix ne dit pas (nom, heure, chiffre, expéditeur) (DUPLICATED_TEXT). Garde pour chaque personnage le camera.side proposé par pin.coverage dans une même scène (règle des 180°, champ et contrechamp se regardent) ; il peut changer d'une scène à l'autre. pin.coverageIssues liste ce qui se répète déjà, avec la correction exacte.
     * Utilise les coordonnées des meubles de roomsSummary (ne plante PAS tout le monde à [0, 0, 0] !).
     * Toute coupe > 2.2s avec acteurs DOIT avoir actors[].beats, camera.beats ou walk_to.
     * Moins de 40% de "stand" statique sans geste/beat par personnage.
     * Téléphone : action "phone" sans seatItem garde debout ; JAMAIS holdPropId avec action "phone".
     * Saisir / tenir un objet RÉEL du décor : action "call_ear" | "text_view" | "film_camera" (téléphone), "drink_handle" (tasse), "pick_thin_pinch" (feuille, carnet, carte posée), "carry_body" (objet porté devant soi), "type_discrete_keys" (clavier), "play_two_hands" (manette), "press_button" + holdPropId: "<id de la piece ou du meuble>". La main va chercher l'objet LÀ OÙ IL EST posé, le saisit puis le garde ; place l'acteur à moins de 0.5 m de l'objet, face à lui (sinon QA INTERACTION_INFEASIBLE, ou HELD_OBJECT_DRIFT si la main n'arrive pas jusqu'à l'objet ou s'il flotte à côté d'elle — bloquant). Si la saisie elle-même n'a pas besoin d'être vue, commence le plan avec l'objet déjà en main : action "stand" + holdPropId + holdPose "carry"/"inspect". Pour le poser : releaseAt: { atWord }. Le plan suivant avec le même acteur, la même action et le même holdPropId continue la prise sans la rejouer.
     * Donner un objet à quelqu'un (téléphone confisqué, lettre tendue) : cut.handover = { donor: "<id>", receiver: "<id>", propId: "<piece>", atWord: <index du mot> } — n'imite JAMAIS un passage avec deux ik.rightArm vers le même point. Cadre-le avec camera.focus: { type: "handover" }.
     * Contact main→objet exact (ex: carte sur terminal) : utilise ik: { rightArm: { target: "<propId>", carryProp: "<heldPropId>", carryGrip: "pinch" } } (pinch = carte/ticket/clé/billet ; palm = téléphone/tasse/bouteille ; ne devine JAMAIS carryOffset/carryRot), dimensionne l'objet à l'échelle réelle (carte bancaire = 0.086 × 0.054 m), cadre la main ET l'objet cible ensemble (camera.focus sur la cible, cam "close"), et retarde l'overlay de réaction avec atSec après le contact.
   - Objet d'histoire absent de la bibliothèque (tasse précise, lettre, jouet, lampe…) : AVANT de bricoler une prop_recipe, cherche dans Poly Pizza : studio3d_search_polypizza({ query: "<mot anglais>" }) puis studio3d_get_polypizza({ id }) sur le meilleur candidat (il télécharge, mesure et te donne la pièce prête). Pièce : { id, kind: "glb", model: "<id>", height: <taille réelle en mètres> (ou length), pos: [x, <y de la surface>, z], yaw? } — les modèles ont des unités arbitraires, donne TOUJOURS la taille réelle (tasse 0.10, téléphone 0.15, chaise 0.9). Un glb peut être saisi comme n'importe quelle pièce (holdPropId).
   - Étalonnage / look PAR PLAN (cut.look ou alias cut.grade) : ne laisse pas tout l'épisode dans un seul look plat ! Utilise les 7 étalonnages réels du moteur selon les temps narratifs : "vibrant" (défaut lumineux), "tension" (contre-exemples "À éviter", conflit, suspense), "memory" (flashbacks, souvenirs, "avant"), "drama" (pics émotionnels, confrontations), "revelation" (solutions, déclics, payoffs), "nightmare" (angoisse/cauchemar), "rewind" (récap/retour). Chaque coupe s'étalonne indépendamment sans contaminer la suivante ; corrige tout avertissement QA couleur (MONOCHROME_FRAME, LOW_COLOR_SATURATION, SUBJECT_BG_BLEND) via cut.look, l'angle contre le mur d'accent ou un rim light coloré dans cut.lights.
   - pieces : [{ id, kind: "recipe", preset: "<nom>", pos: [x, y, z], yaw?: 0 }] (JAMAIS "position" !). Place les props sur les vraies surfaces (ex: pos du counter [x, topY, z]) et cadre-les avec camera.focus: { type: "prop", id } ou caméra proche. Pour afficher du texte lisible sur un écran 3D (laptop/moniteur), ajoute une piece { id, kind: "sign", size: [w, h], pos, yaw, color: "#dbeafe", lines: ["EN DIRECT", "..."] }.
   - overlay : OBLIGATOIREMENT typé ({ type: "notif", header, title, subtitle, badge } | { type: "chat", groupTitle, members, messages: [{ at, sender, text, tone }] } | { type: "stamp", text, sub, tone } | { type: "tag", text, sub, mark } | { type: "title_card", title, subtitle }). Un objet { text } nu sans "type" est refusé !
   - dialogueSpans : [{ speaker: "<actorId>", startWord, endWord }] UNIQUEMENT sur les répliques parlées explicites (JAMAIS "actor", toujours "speaker" ; 0 lip-sync sur la voix off).
3. Appelle studio3d_render_board({ slug }), inspecte out/3d/board.png + out/3d/blocking_map.png avec view_image, et corrige tout défaut manifeste avant de rendre la main.`,
  },
  sound_designer: {
    role: 'sound_designer',
    badge: 'Sound Designer',
    maxSteps: 8,
    allowedTools: ['studio3d_list_sfx', 'studio3d_shot_words', 'studio3d_episode_pin', 'studio3d_set_sfx'],
    systemPrompt: `Tu es le SOUND DESIGNER 3D. Ton unique mission :
1. Appeler studio3d_list_sfx et studio3d_shot_words({ slug }) (plus studio3d_episode_pin si besoin pour lire les coupes, lieux, éclairages et retournements).
2. S'appuyer sur le foley 3D déjà déduit automatiquement par le mixeur (saisies/poses d'objets selon leur matériau, chaises, passages d'objets, portes, pas, mouvements caméra whip/snap, tampons/overlays et ambiances contextuelles par lieu/heure avec ducking sous la voix) et y ajouter un sound design narratif riche et intentionnel (aucun plafond bas artificiel) :
   - Accroche d'ouverture : au moins un événement SFX dans la première seconde (0.0–1.0 s) pour éviter NO_HOOK_SOUND.
   - Montées / risers : placer une montée sonore (riser_tension, whoosh_heavy, power_hum, heartbeat_loop) 1 à 2 s avant chaque retournement, contre-exemple, tampon/verdict ou climax pour éviter MISSING_REVERSAL_RISER.
   - Densité sonore : viser >= 50 % des coupes sonorisées (bruitages narratifs, ponctuations sur twists/tampons, transitions, réactions, volumes équilibrés 0.30 à 0.55) pour éviter LOW_AUDIO_DENSITY.
   - Ambiance cohérente : compléter si un lieu ou moment précis mérite une signature particulière.
3. Enregistrer le mix via studio3d_set_sfx({ slug, sfx: [...] }), vérifier le retour audioQa (couverture >= 50 %, hook <= 1 s, riser avant retournement) et compléter immédiatement les coupes silencieuses si un avertissement subsiste.`,
  },
  supervisor: {
    role: 'supervisor',
    badge: 'Superviseur',
    maxSteps: 6,
    allowedTools: ['studio3d_render_board', 'studio3d_request_review', 'studio3d_render_video', 'view_image'],
    systemPrompt: `Tu es le SUPERVISEUR FINAL. Appelle studio3d_request_review({ slug }) puis si pass=true appelle studio3d_render_video({ slug, preview: false, frames: 0 }). Juge les costumes d'après ce qui est réellement faisable dans le catalogue VRoid (une seule couche par emplacement, couleurs fixes non recolorables, sans motif inventé) et respecte les substitutions déclarées dans cast[].substitutions.`,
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

/**
 * Reference reads whose LATEST result is never trimmed. Dropping them made specialists
 * re-read the same 12k-char episode pin over and over (182 episode_pin calls across the
 * recent runs): trim → re-read → context grows → trim.
 */
const PINNED_READS = new Set(['studio3d_episode_pin', 'studio3d_shot_words']);

/** Read-only tools whose result is reused verbatim until any write succeeds in this crew run. */
const CACHEABLE_READS = new Set([
  'studio3d_episode_pin',
  'studio3d_shot_words',
  'studio3d_list_props',
  'studio3d_list_kits',
  'studio3d_get_kit',
  'studio3d_search_polyfork',
  'studio3d_search_polypizza',
  'studio3d_wardrobe_brief',
  'studio3d_vroid_catalog',
  'studio3d_list_characters',
  'studio3d_list_gestures',
  'studio3d_list_rooms',
  'studio3d_list_sfx',
]);

/** Failures of one tool (any arguments) without a success of that tool before the stage stops. */
export const MAX_FAILS_PER_TOOL = 5;

const readCaches = new Map<string, Map<string, string>>();
function readCacheFor(threadId: string): Map<string, string> {
  let cache = readCaches.get(threadId);
  if (!cache) {
    cache = new Map();
    readCaches.set(threadId, cache);
  }
  return cache;
}
export function resetCrewReadCache(threadId: string): void {
  readCaches.delete(threadId);
}

export function trimLocalMessages(messages: ChatMessage[], maxChars: number): ChatMessage[] {
  const totalLen = (list: ChatMessage[]) =>
    list.reduce((acc, m) => acc + (typeof m.content === 'string' ? m.content.length : 0), 0);
  if (totalLen(messages) <= maxChars || messages.length <= 4) return messages;
  const out = [...messages];
  const isLatestPinned = (msg: ChatMessage, at: number) =>
    msg.role === 'tool' &&
    Boolean(msg.name && PINNED_READS.has(msg.name)) &&
    !out.slice(at + 1).some((later) => later.role === 'tool' && later.name === msg.name);
  // Keep system (0) and initial brief (1), drop oldest middle turns while keeping tool_call/tool pairs aligned
  let idx = 2;
  while (totalLen(out) > maxChars && out.length > 4 && idx < out.length - 2) {
    const cur = out[idx]!;
    if (cur.role === 'assistant' && cur.toolCalls?.length) {
      let end = idx + 1;
      while (end < out.length - 1 && out[end]!.role === 'tool') end++;
      let keepsPinned = false;
      for (let k = idx + 1; k < end; k++) if (isLatestPinned(out[k]!, k)) keepsPinned = true;
      if (keepsPinned) {
        idx = end;
        continue;
      }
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
  const failsByTool = new Map<string, { count: number; last: string }>();
  const readCache = readCacheFor(threadId);
  const cacheHitsByKey = new Map<string, number>();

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
    let stepAttemptedMutation = false;
    for (const call of res.toolCalls) {
      if (typeof call.args?.slug === 'string' && call.args.slug.trim()) {
        slugDetected = call.args.slug.trim().toLowerCase();
      }
      const isMutating = allowedSet.has(call.name) && Boolean(registry.get(call.name)?.mutating);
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
      const cacheKey = CACHEABLE_READS.has(call.name) ? `${call.name}:${JSON.stringify(call.args ?? {})}` : '';
      const cached = cacheKey ? readCache.get(cacheKey) : undefined;
      if (!allowedSet.has(call.name)) {
        result = {
          ok: false,
          summary: `Outil "${call.name}" non autorisé pour le rôle ${spec.badge}. Utilise uniquement : ${spec.allowedTools.join(', ')}`,
        };
      } else if (cached !== undefined) {
        const hits = (cacheHitsByKey.get(cacheKey) ?? 0) + 1;
        cacheHitsByKey.set(cacheKey, hits);
        result = {
          ok: true,
          summary: `[Résultat déjà lu, inchangé depuis (aucune écriture réussie entre-temps) — ${hits === 1 ? 'réutilise-le' : 'ne le relis plus, passe à l\'action'}]\n${cached}`,
        };
      } else {
        result = await registry.run(call.name, call.args, ctx);
        if (cacheKey && result.ok && !(result.artifacts ?? []).length) readCache.set(cacheKey, result.summary);
      }
      if (isMutating) stepAttemptedMutation = true;
      if (isMutating && result.ok) {
        stepHadMutation = true;
        readCache.clear();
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
        const prevFails = failsByTool.get(call.name)?.count ?? 0;
        failsByTool.set(call.name, { count: prevFails + 1, last: result.summary.split('\n').slice(0, 4).join(' ').slice(0, 300) });
      } else {
        failsByTool.delete(call.name);
      }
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

    // A successful write is progress; a failed write is neutral (the per-tool breaker
    // handles write loops), so a legitimate fix-and-retry cycle is not cut short.
    if (stepHadMutation) {
      readOnlyStreak = 0;
    } else if (stepAttemptedMutation) {
      /* neutral */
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

    const stuckTool = [...failsByTool.entries()].find(([, f]) => f.count >= MAX_FAILS_PER_TOOL);
    if (stuckTool) {
      const [toolName, info] = stuckTool;
      const warn = `[${spec.badge}] Arrêt anticipé : ${toolName} a échoué ${info.count} fois sans aucun succès (dernière erreur : ${info.last}).`;
      bus.emit(threadId, 'notice', { text: warn });
      const id = db.addMessage(threadId, 'assistant', warn, { specialist: spec.role });
      bus.emit(threadId, 'assistant_message', { id, text: warn });
      return { text: lastText ? `${lastText}\n\n${warn}` : warn, steps, producedImages: allProducedImages, slugDetected, aborted: false, loopBroken: true };
    }

    if (consecutiveFails >= 3) {
      const warn = `[${spec.badge}] Arrêt anticipé : même erreur répétée 3 fois (${lastFailSig.slice(0, 140)}).`;
      bus.emit(threadId, 'notice', { text: warn });
      return { text: lastText || warn, steps, producedImages: allProducedImages, slugDetected, aborted: false, loopBroken: true };
    }
  }

  return { text: lastText, steps, producedImages: allProducedImages, slugDetected, aborted: false, loopBroken: false };
}

type CrewBriefs = {
  showrunnerBrief?: string;
  castingBrief?: string;
  artBrief?: string;
};

function loadCrewBriefs(epDir: string): CrewBriefs {
  return readJsonSafe<CrewBriefs>(path.join(epDir, 'crew_briefs.json'), {});
}

function saveCrewBriefs(epDir: string, patch: CrewBriefs): CrewBriefs {
  const cur = loadCrewBriefs(epDir);
  const next = { ...cur, ...patch };
  try {
    fs.mkdirSync(epDir, { recursive: true });
    fs.writeFileSync(path.join(epDir, 'crew_briefs.json'), JSON.stringify(next, null, 2));
  } catch {
    /* ignore non-fatal brief persistence */
  }
  return next;
}

export async function reviewStageCards3D(opts: {
  reviewProvider: Provider | null | undefined;
  epDir: string;
  signal: AbortSignal;
}): Promise<Array<{ shot: string; problem: string; fix: string }>> {
  const { reviewProvider, epDir, signal } = opts;
  if (!reviewProvider || reviewProvider.id === 'mock') return [];
  const marker = path.join(epDir, 'cards-review-3d.json');
  if (fs.existsSync(marker)) return [];

  const staging = readJsonSafe<{ cards?: unknown[] } | null>(path.join(epDir, 'staging_cards.json'), null);
  if (!staging?.cards?.length) return [];
  const directorText = fs.existsSync(path.join(epDir, 'DIRECTOR.md'))
    ? fs.readFileSync(path.join(epDir, 'DIRECTOR.md'), 'utf8')
    : '';
  const words = readJsonSafe<Array<{ w?: string }>>(path.join(epDir, 'words.json'), []);
  const scriptText = words.map((w) => String(w?.w ?? '')).filter(Boolean).join(' ').slice(0, 6000);

  const system = `Tu es réalisateur d'animation 3D. On te donne la narration, DIRECTOR.md et les fiches staging_cards.json AVANT de créer les personnages et les plans. Signale uniquement ce qui donnerait une mauvaise vidéo 3D :
- une fiche au "see" trop vague ou qui répète la voix off ;
- un objet narratif important (terminal, courses, téléphone, badge...) absent des props/focusProp/overlayType ;
- un écran/chat/notif non marqué en overlayType ;
- une série monotone (même cam/angle/personnage statique) ;
- un changement de lieu ou d'éclairage incohérent (ex: magasin de jour resté en lighting "night") ;
- un personnage important du récit absent de people[].who ou incohérent entre coupes.
Réponds en JSON strict : {"issues":[{"shot":"C09","problem":"...","fix":"..."}]} (8 remarques max, ou {"issues":[]} si bon).`;

  const user = `## Narration\n${scriptText}\n\n## DIRECTOR.md\n${directorText.slice(0, 3000)}\n\n## staging_cards.json\n${JSON.stringify(staging.cards).slice(0, 18000)}`;
  let issues: Array<{ shot: string; problem: string; fix: string }> = [];
  try {
    const res = await reviewProvider.chat({
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      tools: [],
      signal: AbortSignal.any([AbortSignal.timeout(90_000), signal]),
    });
    const m = res.text.match(/\{[\s\S]*\}/);
    const parsed = m ? (JSON.parse(m[0]) as { issues?: unknown[] }) : null;
    if (Array.isArray(parsed?.issues)) {
      issues = parsed.issues
        .filter((i: any) => i && typeof i.problem === 'string' && i.problem.trim())
        .slice(0, 8)
        .map((i: any) => ({
          shot: String(i.shot ?? '?'),
          problem: String(i.problem),
          fix: String(i.fix ?? ''),
        }));
    }
  } catch {
    return [];
  }
  try {
    fs.writeFileSync(marker, JSON.stringify({ model: reviewProvider.model, issues, createdAt: new Date().toISOString() }, null, 2));
  } catch {
    /* ignore */
  }
  return issues;
}

function isBoardFreshForEpisode(epDir: string): boolean {
  const qaPath = path.join(epDir, 'out', 'qa_summary.json');
  const boardPath = path.join(epDir, 'out', 'board.png');
  if (!fs.existsSync(qaPath) || !fs.existsSync(boardPath)) return false;
  try {
    const boardMtime = fs.statSync(qaPath).mtimeMs;
    const sources = ['episode_3d.json', 'scenes_compiled.json', 'episode_meta.json'];
    return sources.every((f) => {
      const p = path.join(epDir, f);
      return !fs.existsSync(p) || fs.statSync(p).mtimeMs <= boardMtime + 50;
    });
  } catch {
    return false;
  }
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

  resetCrewReadCache(threadId);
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

  let briefs = slug ? loadCrewBriefs(path.join(episodes3DRoot(ctx.dataRoot), slug)) : {};
  let showrunnerBrief = briefs.showrunnerBrief ?? '';
  let castingBrief = briefs.castingBrief ?? '';
  let artBrief = briefs.artBrief ?? '';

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
      if (slug && showrunnerBrief) {
        briefs = saveCrewBriefs(path.join(episodes3DRoot(ctx.dataRoot), slug), { showrunnerBrief });
      }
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

    // 1a. Hard gate: nothing downstream can work without narration timings and a shot plan.
    // Before this gate a failed studio3d_create_episode (source/voice) let Casting, Art Dept and
    // DoP run for 12+ minutes before dying on "words.json missing" (run zeqhrkq02lg).
    let preState = inspectEpisode3DState(slug, ctx.dataRoot);
    if (!preState.hasAudioAndWords || !preState.hasDirectorAndPlan) {
      const missing = describeMissingPrereqs(preState);
      const cause = lastToolFailure(db.listMessages(threadId), PREREQ_TOOLS);
      bus.emit(threadId, 'notice', {
        text: `[Superviseur] Prérequis manquants après le Showrunner (${missing.join(', ')}) — une tentative de récupération ciblée...`,
      });
      const rRec = await runSpecialist({
        spec: { ...SPECIALISTS.showrunner, maxSteps: 8 },
        brief: [
          `RÉCUPÉRATION SHOWRUNNER pour "${slug}" : il manque ${missing.join(', ')}.`,
          cause ? `Dernier échec : ${cause}` : '',
          `Relance uniquement les étapes manquantes (studio3d_create_episode pour l'audio et words.json, puis studio3d_plan_shots, studio3d_write_director, studio3d_stage_shots). Si studio3d_create_episode échoue encore pour une raison externe (service :8005, Modal, clé), arrête-toi et explique la cause exacte : n'invente pas de contournement.`,
        ]
          .filter(Boolean)
          .join('\n'),
        deps,
        threadId,
        ctx,
        provider,
        signal,
      });
      totalSteps += rRec.steps;
      if (rRec.aborted || signal.aborted) {
        finishTurn(totalSteps, true);
        return true;
      }
      preState = inspectEpisode3DState(slug, ctx.dataRoot);
      if (!preState.hasAudioAndWords || !preState.hasDirectorAndPlan) {
        const stillMissing = describeMissingPrereqs(preState);
        const lastCause = lastToolFailure(db.listMessages(threadId), PREREQ_TOOLS);
        const msg = [
          `[Superviseur] Arrêt avant le casting : "${slug}" n'a toujours pas ${stillMissing.join(', ')}.`,
          lastCause ? `Cause : ${lastCause}` : '',
          `Casting, décors et caméra n'ont pas été lancés pour ne pas travailler dans le vide. Corrige la cause (service de voix :8005, source, clés), puis relance.`,
        ]
          .filter(Boolean)
          .join('\n');
        const id = db.addMessage(threadId, 'assistant', msg, { specialist: 'supervisor' });
        bus.emit(threadId, 'assistant_message', { id, text: msg });
        finishTurn(totalSteps, false);
        return true;
      }
    }

    const afterShowInitial = inspectEpisode3DState(slug, ctx.dataRoot);

    // 1b. Pre-production Storyboard Card Review (2D reviewStageCards parity)
    const cardIssues = await reviewStageCards3D({
      reviewProvider: ctx.reviewProvider?.() ?? deps.reviewProvider?.(),
      epDir: afterShowInitial.epDir,
      signal,
    });
    if (cardIssues.length > 0) {
      bus.emit(threadId, 'notice', {
        text: `[Superviseur] Relecture des fiches (avant 3D) : ${cardIssues.length} amélioration(s) détectée(s), affinage par le Showrunner...`,
      });
      const cardFixBrief = [
        `Relecture pré-production de "${slug}" : corrige uniquement ces fiches/plans avant de lancer le Casting et les décors :`,
        ...cardIssues.map((i) => `- [${i.shot}] ${i.problem}${i.fix ? ` -> ${i.fix}` : ''}`),
        `Appelle studio3d_stage_shots (et studio3d_plan_shots si les coupes/lighting doivent changer) puis résume ton brief mis à jour.`,
      ].join('\n');
      const r1b = await runSpecialist({
        spec: { ...SPECIALISTS.showrunner, maxSteps: 6 },
        brief: cardFixBrief,
        deps,
        threadId,
        ctx,
        provider,
        signal,
      });
      totalSteps += r1b.steps;
      if (r1b.text) {
        showrunnerBrief = `${showrunnerBrief}\n\n[Mise à jour post-relecture fiches]\n${r1b.text}`.trim();
        briefs = saveCrewBriefs(afterShowInitial.epDir, { showrunnerBrief });
      }
      if (r1b.aborted || signal.aborted) {
        finishTurn(totalSteps, true);
        return true;
      }
    }

    const afterShow = inspectEpisode3DState(slug, ctx.dataRoot);

    // 2. Directeur Casting & Lookdev
    if (!afterShow.hasValidCast) {
      const stagingDoc = readJsonSafe<{ cards?: Array<{ who?: string[]; people?: Array<{ who?: string }> }> } | null>(
        path.join(afterShow.epDir, 'staging_cards.json'),
        null,
      );
      const roleIds = [
        ...new Set(
          (stagingDoc?.cards ?? [])
            .flatMap((c) => [...(c.who ?? []), ...(c.people ?? []).map((p) => String(p?.who ?? '').trim())])
            .filter(Boolean),
        ),
      ];
      const roleHint = roleIds.length
        ? `\nRôles exacts attendus dans staging_cards.json : ${roleIds.join(', ')} — utilise ces IDs exacts dans studio3d_update_cast.`
        : '';
      const r2 = await runSpecialist({
        spec: SPECIALISTS.casting,
        brief: `Épisode "${slug}".\nBrief Showrunner :\n${showrunnerBrief || '(appelle studio3d_episode_pin pour lire DIRECTOR.md et staging_cards.json)'}${roleHint}\n\nAppelle studio3d_wardrobe_brief pour vérifier le catalogue VRoid réel, crée ou réutilise des personnages aux hauts contrastés entre eux et contre les murs (CharacterRecipe v2), vérifie les aperçus auto-joints, puis lie OBLIGATOIREMENT tous les rôles récurrents avec studio3d_update_cast({ slug: "${slug}", cast: [{ id, label, vrmFile, substitutions?: [...] }] }) en déclarant toute substitution au catalogue VRoid.`,
        deps,
        threadId,
        ctx,
        provider,
        signal,
      });
      totalSteps += r2.steps;
      castingBrief = r2.text;
      if (castingBrief) briefs = saveCrewBriefs(afterShow.epDir, { castingBrief });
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
      const planForRooms = readJsonSafe<{ cuts?: Array<{ room?: string }> } | null>(
        path.join(afterCast.epDir, 'plan.json'),
        null,
      );
      const neededRooms = [...new Set((planForRooms?.cuts ?? []).map((c) => c.room).filter((r): r is string => Boolean(r)))];
      const compiledNow = new Set(
        Object.keys(readJsonSafe<Record<string, unknown>>(path.join(afterCast.epDir, 'scenes_compiled.json'), {})),
      );
      const missingNow = neededRooms.filter((r) => !compiledNow.has(r));
      const roomHint = missingNow.length
        ? `\nSalles EXACTES requises par plan.json (actuellement manquantes : ${missingNow.join(', ')}). Crée/sauvegarde chacune via studio3d_save_room puis compile TOUTES les salles (${neededRooms.join(', ')}) avec studio3d_compile_rooms.`
        : '';

      const r3 = await runSpecialist({
        spec: SPECIALISTS.art_dept,
        brief: `Épisode "${slug}".\nBrief Showrunner :\n${showrunnerBrief || '(appelle studio3d_episode_pin)'}${roomHint}\n\nAppelle studio3d_episode_pin({ slug: "${slug}" }), prépare/adapte les salles et props physiques manquants (save_prop / save_room), compile impérativement toutes les salles requises (studio3d_compile_rooms), et précise les overlays 2D typés pour les écrans/chats/badges.`,
        deps,
        threadId,
        ctx,
        provider,
        signal,
      });
      totalSteps += r3.steps;
      artBrief = r3.text;
      if (artBrief) briefs = saveCrewBriefs(afterCast.epDir, { artBrief });
      if (r3.aborted || signal.aborted) {
        finishTurn(totalSteps, true);
        return true;
      }

      const checkRooms = inspectEpisode3DState(slug, ctx.dataRoot);
      if (!checkRooms.hasCompiledRooms) {
        const compiledRec = new Set(
          Object.keys(readJsonSafe<Record<string, unknown>>(path.join(checkRooms.epDir, 'scenes_compiled.json'), {})),
        );
        const stillMissing = neededRooms.filter((r) => !compiledRec.has(r));
        const r3Rec = await runSpecialist({
          spec: { ...SPECIALISTS.art_dept, maxSteps: 10 },
          brief: `RÉCUPÉRATION ART DEPT pour "${slug}" : les salles suivantes de plan.json ne sont toujours pas compilées dans scenes_compiled.json : ${stillMissing.join(', ')}.\nSauvegarde-les immédiatement avec studio3d_save_room (tu peux partir des recettes de studio3d_list_rooms comme cafe ou living_room en changeant name: "<nom_manquant>") puis appelle studio3d_compile_rooms({ slug: "${slug}", rooms: ${JSON.stringify(neededRooms)} }).`,
          deps,
          threadId,
          ctx,
          provider,
          signal,
        });
        totalSteps += r3Rec.steps;
        if (r3Rec.aborted || signal.aborted) {
          finishTurn(totalSteps, true);
          return true;
        }
      }
    }

    // 4. Chef Opérateur & Animateur
    const afterArt = inspectEpisode3DState(slug, ctx.dataRoot);
    if (!afterArt.hasCompiledRooms) {
      const msg = `[Art Dept & Inserts] Impossible de poursuivre : certaines salles de plan.json ne sont pas compilées dans scenes_compiled.json.`;
      const id = db.addMessage(threadId, 'assistant', msg, { specialist: 'art_dept' });
      bus.emit(threadId, 'assistant_message', { id, text: msg });
      finishTurn(totalSteps, false);
      return true;
    }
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
        brief: `Épisode "${slug}".\nBrief Showrunner :\n${showrunnerBrief}\n\nConsulte studio3d_list_sfx, studio3d_shot_words et studio3d_episode_pin. Le mixeur déduit déjà le foley 3D des actions/objets et les ambiances de lieu/heure : ajoute tes sons signature via studio3d_set_sfx (accroche dans la 1re seconde, risers avant retournements/climax, impacts/ponctuations pour couvrir >= 50 % des coupes sans plafond arbitraire) et vérifie audioQa.`,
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
  // Round cap from WHATIF_REVIEW_MAX_ROUNDS (was clamped to 3 whatever .env said); the Vision
  // persistence limit used by the 3D server is derived from the same env and stays below it.
  const { maxRounds, persistLimit } = resolveReviewLimits({
    maxRounds: config.reviewMaxRounds,
    persistLimit: process.env.WHATIF_3D_VISION_PERSIST_LIMIT,
  });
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
      let bRes = await registry.run('studio3d_render_board', { slug }, ctx);
      if (!bRes.ok && bRes.summary.includes('PRE_RENDER_AUDIT_FAILED')) {
        bus.emit(threadId, 'notice', {
          text: `[Superviseur] Pré-audit local bloquant (0 GPU) — routage vers [Caméra & Acting]...`,
        });
        const preFixRes = await runSpecialist({
          spec: { ...SPECIALISTS.director_of_photography, maxSteps: 16 },
          brief: `Correction pré-rendu obligatoire sur "${slug}" avant de pouvoir rendre le board :\n${bRes.summary}\n\nCorrige UNIQUEMENT les coupes concernées via studio3d_edit_shot puis appelle studio3d_render_board({ slug: "${slug}" }).`,
          deps,
          threadId,
          ctx,
          provider,
          signal,
        });
        totalSteps += preFixRes.steps;
        if (preFixRes.aborted || signal.aborted) {
          finishTurn(totalSteps, true);
          return true;
        }
        if (!inspectEpisode3DState(slug, ctx.dataRoot).hasBoard) {
          bRes = await registry.run('studio3d_render_board', { slug }, ctx);
        } else {
          bRes = { ok: true, summary: 'board rendered by DoP' };
        }
      }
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
      acceptedWithLimitations?: Array<{ cuts: string[]; attempts: number; issue: string }>;
      persistentCuts?: Record<string, number>;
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
      const accepted = verdict.acceptedWithLimitations ?? [];
      const acceptedNote = accepted.length
        ? `\n- Plans acceptés avec réserve après plusieurs corrections infructueuses (à revoir à la main si besoin) :\n${accepted
            .map((a) => `  • ${a.cuts.join(', ')} (${a.attempts} tentatives) : ${a.issue.slice(0, 220)}`)
            .join('\n')}`
        : '';
      const finalMsg = rndRes.ok
        ? `[Superviseur] Épisode "${slug}" validé et rendu avec succès !\n- Preview : http://127.0.0.1:3105/preview/${slug}/\n- MP4 final : ${finalMp4}${acceptedNote}`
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

    const epMetaNow = readJsonSafe<{ cast?: Array<{ id?: string; vrmFile?: string; substitutions?: string[] }> } | null>(
      path.join(epDir, 'episode_meta.json'),
      null,
    );
    const castSummary = (epMetaNow?.cast ?? [])
      .map((c) => `${c.id} (${c.vrmFile}${c.substitutions?.length ? `; substitutions: ${c.substitutions.join('; ')}` : ''})`)
      .join(', ');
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
        qaSummary?.fixHints?.length
          ? `Hints QA (quand un hint donne « champ valeur → valeur », c'est la mesure du rendu : applique exactement cette valeur au lieu d'estimer) :\n- ${qaSummary.fixHints.slice(0, 8).join('\n- ')}`
          : '',
        Object.keys(verdict?.persistentCuts ?? {}).length
          ? `PLANS REFUSÉS À RÉPÉTITION : ${Object.entries(verdict!.persistentCuts!)
              .map(([cut, n]) => `${cut} (${n} fois)`)
              .join(', ')}. Ta correction précédente n'a pas suffi : NE REFAIS PAS la même retouche. Change d'approche sur ces plans (insert serré main + objet avec ik.carryGrip, objet à l'échelle réelle, caméra close focalisée sur la cible, ou overlay 2D typé pour l'information). ${persistLimit > 0 ? `Au ${persistLimit}e refus (si la QA déterministe le valide), le plan sera accepté avec réserve et signalé à l'utilisateur.` : ''}`
          : '',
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

    // Re-render board once after casting / art_dept / dop fixes only if sources are newer than qa_summary
    if (needsBoardRerender && !isBoardFreshForEpisode(epDir)) {
      await registry.run('studio3d_render_board', { slug }, ctx);
    }
  }

  finishTurn(totalSteps, false);
  return true;
}
