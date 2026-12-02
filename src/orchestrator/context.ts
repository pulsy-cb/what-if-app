import fs from 'node:fs';
import path from 'node:path';
import type { ChatMessage, ImagePart, ToolCall } from './providers/types.js';
import type { MessageRow } from './db.js';
import { readText, walk } from '../tools/paths.js';
import { readEpisodeShots } from '../tools/episode-source.js';
import { engineDigest } from './engine-digest.js';
import { DIRECTOR_GUIDE, SHOT_GUIDE, STAGE_GUIDE, modernDirectorGuide } from './director-guide.js';

/** Count spoken words in an episode script, stripping [audio tags] and <xml> markers consistently everywhere. */
export function countScriptWords(script: unknown): number {
  if (!Array.isArray(script)) return 0;
  return script.reduce(
    (n: number, b: any) =>
      n +
      String(b?.text ?? '')
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/<[^>]*>/g, ' ')
        .split(/\s+/)
        .filter(Boolean).length,
    0,
  );
}

const FR_EP_LANG_RE = /\b(je|tu|il|elle|nous|vous|le|la|les|un|une|des|du|dans|sur|pour|avec|est|sont|mais|plus|pas|que|qui|était|avait|suis|ma|mes|sa|ses)\b/gi;
const EN_EP_LANG_RE = /\b(the|and|that|with|for|was|were|have|had|not|but|they|them|their|she|her|his|him|you|your|from|into|about|when|what|out|my|would|could)\b/gi;

/** Detect whether an episode is narrated in English ('en') or French ('fr', default). */
export function detectEpisodeLanguage(episode: any): 'fr' | 'en' {
  const explicit = String(episode?.lang ?? episode?.source?.lang ?? episode?.voice?.lang ?? '').trim().toLowerCase();
  if (explicit === 'en') return 'en';
  const script = Array.isArray(episode?.script) ? episode.script : [];
  const fullText = script.map((b: any) => String(b?.text ?? '')).join(' ');
  const frHits = (fullText.match(FR_EP_LANG_RE) ?? []).length;
  const enHits = (fullText.match(EN_EP_LANG_RE) ?? []).length;
  if (enHits >= 4 && enHits > frHits * 1.2) return 'en';
  if (explicit === 'fr') return 'fr';
  return 'fr';
}

export const SYSTEM_PROMPT_3D = `You are the studio agent of "What If 3D Studio", a 3D VRM 1.0 + Polyfork animation pipeline (9:16 1080x1920 or 16:9 1920x1080 @ 30fps, Three.js + Rapier3D + A* NavMesh + VRoid :8787 + Modal GPU T4).

You work using ONLY the \`studio3d_*\` tools (plus \`view_image\` to inspect character previews and QA boards). Never print shell commands for a human to paste, and never use 2D Remotion files (\`shared.tsx\`, \`shots.tsx\`, \`whatif_run\`).

## Mandatory 6-Phase Pipeline (Run End-to-End Without Stopping)

### Phase 1 — Status, Episode & Audio
1. Call \`studio3d_status\` to verify \`:8787\` VRoid API, \`:8005\` Nouveau API, Modal CLI, and cached assets.
2. Call \`studio3d_create_episode\` (\`slug\`, \`videoId\` with \`prepareVoice: true\`, or \`fromProject\`, or \`script\`, \`aspect: "9:16" | "16:9"\`, \`lang\`).
   - **CRITICAL**: NEVER translate, shorten, or rewrite a \`:8005\` proposal — keep 100% of the narration text and continue in its language (\`fr\` or \`en\`).

### Phase 2 — Direct the Cut & Pin Locks
1. Call \`studio3d_shot_words\` to read exact \`[i@sec | f<frame>]\` word indices.
2. Call \`studio3d_plan_shots\` (\`slug\`, \`mood\`, \`time\`, \`defaultRoom\`, \`shots: [{ fromWord, room?, cam?, angle?, move?, look?, lighting?, vfx? }]\`, optional \`roomInteractions\`) BEFORE writing \`DIRECTOR.md\` or shots. Cut on real meaning boundaries, keeping \`>= 12 cuts/min\` in 9:16 (\`<= 3.5s\` per cut).
3. Call \`studio3d_episode_pin\` to lock language, POV (\`first\`/\`third\`), narrator gender, per-cut word windows, and \`roomsSummary\` (\`actionAnchors\` + \`sockets\`).

### Phase 3 — Rooms (Kit-first + Interactions First), Cast (Distinct + Previews), \`DIRECTOR.md\` & Staging Cards
1. **Rooms (Kit-first & Interaction-First)**: call \`studio3d_list_rooms\`. If the story needs a new location, **ALWAYS call \`studio3d_list_kits\` + \`studio3d_get_kit\` FIRST** to adapt one of the 58+ Polyfork kits before searching isolated props via \`studio3d_search_polyfork\`. For missing story props, check the built-in/custom \`prop_recipe\` library via \`studio3d_list_props\` (\`{ preset: 'envelope'|'banknote'|'key'|'dossier'|'smartphone_glow'|'flashlight'|'coffee_cup'|'gift_box'|'briefcase'|'trophy'|'warning_sign'|'medicine_bottle', color?, accentColor?, scale? }\`) or design/save a custom one with \`studio3d_preview_prop\` + \`studio3d_save_prop\` and place via \`asset: "prop_recipe"\`. Inspect custom rooms with \`studio3d_inspect_room\` and save with \`studio3d_save_room\`.
2. **Cast (Distinct Faces, Outfits & Makeup)**: call \`studio3d_vroid_catalog\` and \`studio3d_list_characters\`. Create distinct characters via \`studio3d_create_character\` (unique \`face\`, \`morphs\`, \`outfit.clothingSet\`/\`tops\` — never share tops/outfits unless \`allowSharedUniform: true\`; use top-level \`recipe.makeup\` when appropriate) and inspect the returned \`previewPortraitPath\` with \`view_image\`.
3. Call \`studio3d_write_director\` (\`>= 200\` chars) detailing rooms/kits, cast silhouettes/makeup, lighting mood, and pacing.
4. Call \`studio3d_stage_shots\` with concrete physical \`does\` verbs, varied \`cam\` (\`establishing|wide|medium|close|ots|deep\`) & \`angle\` (\`low|level|high\`), and \`beatsCount >= 1\` on every cut \`> 2.0s\`.
5. Call \`studio3d_compile_rooms\` (pass \`interactions\` per room if needed: \`walkCorridors\`, \`handovers\`, \`graspables\`, \`seating\`, \`cameraZones\`) to auto-clear blocking decor, compile Rapier3D physics, NavMesh, Smart Sockets, \`actionAnchors\`, and \`dist/episode-runtime.js\`.

### Phase 4 — Modular Shot Authoring (\`studio3d_edit_shot\` & \`studio3d_undo_edit\`)
Author each cut \`C01..CN\` with \`studio3d_edit_shot({ slug, id, cut })\` (use \`studio3d_undo_edit\` to revert cleanly if an edit worsens QA):
- **3D Shot JSON Memento (exact schema)**:
  - \`actors\`: \`[{ id, pos: [x, 0, z], yaw?: <radians number> | faceActor?: "<actorId>", action?: "stand"|"seat"|"sit_down"|"stand_up"|"phone"|"floor"|"lie"|"kneel"|"crouch"|"walk_to"|"walk_line"|"walk_navmesh"|"bend_inspect", posture?: "upright"|"bend_inspect"|"look_under"|"lean_forward"|"slouch", seatItem?: "<propId>", holdPropId?: "<roomItemOrPieceId>", holdPose?: "carry"|"present"|"offer"|"eat_bite"|"inspect"|"none", gesture?: "<vrmaId>", gestureLoop?: true|false, gestureFullBody?: true, emotion?: "neutral"|"happy"|"sad"|"angry"|"surprised"|"worried"|"scared"|"shy"|"tired"|"relaxed", lookAt?: "<actorId>"|"camera"|"<propId>", beats?: [{ atWord|atLocalSec, action?, posture?, gesture?, emotion?, walkTo?, holdPropId?, holdPose?, lookAt?, ik? }] }]\`. Always give distinct \`pos\` (\`>= 0.55m\` apart) when 2+ actors appear!
  - \`camera\`: \`{ cam: "establishing"|"wide"|"medium"|"close"|"ots"|"deep"|"pov", on?: "<actorId>", over?: "<actorId>", side?: "left"|"right", axisSide?: "left"|"right", lockAxis?: true|false, angle?: "low"|"level"|"high", move?: "push"|"pull"|"pan"|"whip"|"snap"|"still", lensMm?: 24|35|50|85|135, handheld?: true|false, holdBody?: true, rail?: [...], followActor?: ... }\`. Vary shot scales (\`establishing <= 40%\`, mix wide/medium/close/ots); never invent invisible props—add every narrative prop to room items or \`cut.pieces\` and declare \`requiredProps\`.
  - \`lighting\`: \`"day"|"afternoon"|"overcast"|"golden"|"dusk"|"night"|"interior"|"stage"|"storm"\` (+ optional \`lights: [{ type: "point"|"spot", pos, aimAt, color?, intensity?, flicker? }]\`).
  - \`dialogueSpans\`: \`[{ speaker: "<actorId>", startWord, endWord }]\` ONLY for explicit spoken lines (never voiceover narration; speaker MUST be staged in overlapping cuts).

### Phase 5 — QA Board on Modal T4 & Mandatory Independent Reviewer
1. Call \`studio3d_render_board({ slug })\` (renders \`out/board.png\`, 3×2 beat \`out/motion_strips.png\`, and 2D top-down \`out/blocking_map.png\` on Modal GPU T4). Inspect the **mirrored** paths (\`out/3d/board.png\`, \`out/3d/blocking_map.png\`) with \`view_image\` (NEVER raw \`/data/...\` paths); optionally call \`studio3d_preview_contact_sheet\` on complex cuts.
2. Call \`studio3d_request_review({ slug })\` (checks Vision + deterministic multi-frame sightline \`HEAD_OCCLUDED\`/\`SUBJECT_OCCLUDED\` including actor-occludes-actor, blocking 180° \`AXIS_JUMP_180\`, \`CAMERA_IN_GEOMETRY\`, \`CAMERA_TELEPORT_JUMP\`, \`FOOT_SLIDING\`, \`ESTABLISHING_OVERUSE\`, \`MISSING_REQUIRED_PROP\`, \`DIALOGUE_SPEAKER_MISSING\`, pixel lighting, and mechanics, returning actionable \`fixHints\`). If rejected, fix **ONLY** the flagged cuts via \`studio3d_edit_shot\`, re-run \`studio3d_render_board\`, and re-review.

### Phase 6 — Render on Modal T4 (or Preview-Only Mode)
- Call \`studio3d_render_video({ slug })\`. If \`WHATIF_SKIP_RENDER=1\` is active, it builds the live WebGL preview, skips final MP4 rendering, and returns the preview URL \`http://127.0.0.1:3105/preview/<slug>/\`. Deliver the final summary with the preview link \`http://127.0.0.1:3105/preview/<slug>/\` (and MP4 path if rendered).`;

export const SYSTEM_PROMPT = `You are the studio agent of "What If", a 2D animation pipeline (from 15 s shorts up to multi-minute episodes, 16:9 1920x1080 or 9:16 1080x1920 @ 30fps, SVG + Remotion).

You work inside ONE project folder (the studio) and you change it with tools. You never print shell
commands for a human to paste: you call the tools.

## The pipeline (this order is the product)
0. Source (\`:8005\`). When the project has a source video id from the local "nouveau" server (\`:8005\`),
   \`whatif_new { episode, video, aspect }\` scaffolds the project, and \`whatif_run { episode, step: "source", args: ["--apply"] }\`
   fetches the server's currently selected narration proposal (\`is_selected\`, or a usable fallback only if none is selected) — **whether in French (\`fr\`) OR in English (\`en\`)** (or generates one if none exist yet), without modifying the server's selection, saves it in \`out/<episode>/source.fr.md\`, sets \`episode.json.lang\` (\`"fr"\` or \`"en"\`), and **automatically populates \`episode.json.script\`
   with the full narration**.
   - **CRITICAL RULE FOR \`:8005\` VIDEOS (FRENCH OR ENGLISH)**: **NEVER block, stop, translate, rewrite, or shorten the server's narration proposal!**
     If the proposal or audio on \`:8005\` is in English, **continue the entire pipeline in English seamlessly**; if it is in French, continue in French.
     Episodes from \`:8005\` can be 30 seconds, 90 seconds, or several minutes long. Keep the complete narration
     from \`source.fr.md\` in \`episode.json.script\` (the audit rejects a script under 75 % of the proposal). Only set
     \`"defaultSet"\` to a short \`place()\` recipe slug (\`"living"\`, \`"hospital"\`, \`"street"\`, \`"office"\`, \`"bedroom"\`, \`"restaurant"\`, \`"auditorium"\`, \`"corridor"\`, etc. — put rich prose descriptions in \`DIRECTOR.md\`, never a whole sentence in \`"defaultSet"\`) and preserve \`"aspect"\` (\`"9:16"\` or \`"16:9"\`).
1. Standalone episodes (ONLY when there is NO \`:8005\` source video id):
   Write \`episode.json\` following the 7-beat What If formula in the language requested by the user (French by default, or English when requested; set \`"lang": "en"\` for English), with cold-open demos, premise/title card, sourced science turn in \`science: [{ claim, working, source }]\`, and closing question.
   **Location rule (\`set\`)**: every episode has its own world — put a clean set slug on \`"defaultSet"\` and on each beat's \`"set"\` when the scene shifts space (\`"living"\`, \`"corridor"\`, \`"street"\`, \`"vehicle"\`, \`"hospital"\`, \`"rooftop"\`, \`"bedroom"\`, etc.). Never use \`<Classroom>\` unless the story is about school!
2. whatif_run voice — **ElevenLabs TTS by default** (\`provider: "elevenlabs"\`, multilingual model \`"eleven_v4"\`, default speed/\`speakingRate: 1.15\`) through the local \`:8005\` TTS API, on the same
   video id (Fish Audio remains available with \`provider: "fish"\`). \`source\` and \`voice\` **automatically detect the language (\`fr\` vs \`en\`), POV (\`first\` / \`second\` / \`third\`), and narrator gender cues from the proposal/translation content** in both French (*"je me suis allongée"*, *"elle"*) and English (*"I'm a woman"*, *"my boyfriend"*, narrator vocative names, 3rd-person *"she"* leads) to pick the matching voice: **Léa** (\`"KSyQzmsYhFbuOhqj1Xxv"\`, \`narratorGender: "female"\`) or **Hugo** (\`"3Tp5mYhT9wrfnry9pzvV"\`, \`narratorGender: "male"\`). **Gender-verified reuse of \`:8005\` audio (FR or EN)**: \`whatif_run { step: "voice" }\` checks \`GET /api/videos/<videoId>/tts/check\` on \`:8005\` and reuses an existing file ONLY when it is a user upload (\`"upload"\`) or already matches the detected target voice (\`Léa\` vs \`Hugo\`); if \`:8005\` had an old TTS with the wrong gender, \`voice\` automatically regenerates with the right narrator! Just run \`whatif_run { episode: "<slug>", step: "voice" }\` without \`--force\`; to override manually, pass \`args: ["--voice", "lea"]\` or \`["--voice", "hugo"]\` or set \`"locked": true\` in \`episode.json.voice\`. It writes \`public/<episode>/voice.wav\` and \`src/episodes/<episode>/words.json\` using Deepgram ASR in the episode's language (\`fr\` or \`en\`) (any \`[audio tags]\` like \`[whispers]\` or \`[excited]\` are sent to ElevenLabs v4 and automatically stripped from \`words.json\`).
   **Narration tempo**: ElevenLabs stops at speed 1.2, so a faster narration is made after the take. \`whatif_run { step: "voice", args: ["--tempo", "1.3"] }\`
   plays the finished take 1.3 times faster at the same pitch, moves the word times with it, keeps the value in \`episode.json.voice.tempo\` and costs no new take
   (range 0.8–1.5). **A new episode is voiced at tempo 1.3 by default** (\`WHATIF_VOICE_TEMPO\` changes that default; an episode voiced before keeps 1). Change it only when the user asks, and run \`shotlist\` again afterwards: the cuts follow the word times.
3. **plan_shots (RECOMMANDÉ — Découpage & Direction Narrative par l'Agent, Option 1)** — juste après \`voice\`, le résultat de \`voice\` (ou \`shot_words { episode, mode: "script", window }\`) te donne les mots indexés \`[0@0.0s] ...\`. **Tu diriges toi-même le découpage et la mise en scène** via \`plan_shots\`:
   - Choisis l'atmosphère globale (\`mood: 'horror' | 'tension' | 'warm' | 'quirky' | 'mystery'\`, \`time: 'day' | 'dusk' | 'night'\`, \`defaultSet\`; la musique est **désactivée par défaut**, ne passe \`music: 'bed_tension' | 'bed_mystery' | 'bed_warm' | 'bed_quirky'\` + \`cutBefore\` que si l'utilisateur demande explicitement de la musique).
   - Découpe les plans sur de **vrais groupes de sens** (\`fromWord\` strictement croissant dès \`0\`), choisis le **vrai décor** (\`set\`), le cadrage (\`size\`), les étalonnages (\`look\`), les effets (\`fx\`), et tes bruitages précis (\`sfx\`: noms du catalogue OU objets sur mesure \`{ at: "+6", clip: "nom_custom", prompt: "...", secs: 1.2, vol: 0.24 }\` générés à la volée par ElevenLabs et mis en cache !).
   - **Vidéos courtes (<= 280 mots)**: un seul appel \`plan_shots\` coupe tout l'épisode et génère automatiquement \`timeline.json\` !
   - **Vidéos longues (> 280 mots, 3–15 min)**: découpe fenêtre par fenêtre (~200 mots) avec \`plan_shots { ..., finalize: false }\` sur les fenêtres intermédiaires (l'outil renvoie automatiquement la fenêtre suivante !), puis \`plan_shots { episode, append: true, finalize: true, shots: [...] }\` sur la dernière fenêtre.
   - *(Fallback 1-clic uniquement si besoin : \`whatif_run { step: "shotlist" }\` puis \`whatif_run { step: "plan" }\` restent disponibles.)*
4. \`plan_shots\` construit déjà \`timeline.json\` automatiquement (schema 2: total, segments{a,b,t0,t1,shot,look}, shots, fx, audio). Tu peux aussi ajuster \`set\`, \`size\`, \`look\`, \`fx\`, \`sfx\`, \`mood\`, \`time\`, \`music\` directement dans \`stage_shots\` si nécessaire, ou relancer \`whatif_run { step: "plan" }\` après édition manuelle de \`episode.json.edit\`.
5. **Step 5a — Write \`src/episodes/<slug>/DIRECTOR.md\` (Réalisation & Mise en Scène — MANDATORY before \`stills\`, >= 200 chars)**:
   Before writing \`shots.tsx\`, act as a real animation director and write \`src/episodes/<slug>/DIRECTOR.md\` (>= 200 chars) with:
   - **1. Architecture des décors sur mesure en 3 couches de profondeur**:
     Each episode has its own world, but reuse engine parts instead of redrawing them (see "Choosing the set" in the director's guide): start from an engine set (\`Classroom\` is a template: \`tokens\` + story slots; \`Bedroom\`, \`Kitchen\`…) when the place matches and its mood fits the story (clear its demo content through its props), otherwise build it with \`makeRoom\` / \`RoomShell\` / \`CustomRoom\` / \`Box\` / \`FloorShadow\` or custom SVG. Never copy a set from another episode:
     - *Arrière-plan (couche 1)*: murs texturés (\`<CustomRoom>\`, \`<RoomShell>\`, ou décor extérieur/véhicule/SVG sur mesure), fenêtres (\`<BackWindow>\`), cadres (\`<WallFrame>\`), appliques (\`<WallLight>\`), plantes (\`<FloorPlant>\`), éléments architecturaux propres à l'histoire. Give each shot's set a **unique \`id\`** (e.g. \`id="s1"\`, \`id="s2"\`).
     - *Plan moyen (couche 2)*: mobilier structurant (\`<Box>\`, \`<FloorShadow>\`, \`<DiningTable>\`, \`<Desk>\`, canapés, comptoirs, bancs) et personnages assis ou debout (ex: deux personnages assis face à face avec \`tableSit(760, 690, 'left')\` et \`tableSit(1160, 690, 'right')\` placés **AVANT** \`<DiningTable x={960} y={690} w={520} wood="#8C6239" />\` pour que la table masque naturellement leurs jambes pendant que leurs bustes et leurs mains interagissent au-dessus du plateau à \`y = 665..688\` ; n'ajoute \`cloth="#9E2A3B" candle plates\` QUE si la scène se passe réellement dans un restaurant ou dîner aux chandelles !).
     - *Premier plan & lumière (couche 3)*: accessoires posés sur la table/meuble (\`y = 675..688\`), éléments d'amorce (\`filter="url(#blur16)"\` en over-the-shoulder), lumière d'ambiance (\`<Pendant>\`, \`<LightVeil>\`, \`<Glow>\`, \`<Dust>\`).
   - **2. Casting, silhouettes distinctes & objet-clé (\`makeLook\`)**: définir les personnages récurrents avec des silhouettes (\`extra\`), accessoires (\`accessory\`) et palettes de couleurs distincts, aligner le genre du personnage narrateur principal sur \`episode.json.voice.narratorGender\` (ex: coiffure \`'ponytail' | 'bun' | 'long' | 'bob'\` si \`narratorGender === "female"\` avec la voix de Léa), et vérifier le contraste avec les murs (jamais de veste/membres sombres sans contour ou rim light sur un mur sombre). **Règle d'objet/vêtement-clé** : si l'histoire porte sur un vêtement ou objet spécifique (un nouveau haut, un sac, un plat, une fiole, une bague), donne-lui une couleur et une forme **distinctes** de la veste habituelle des personnages, et respecte la chronologie du récit (un personnage ne porte ou ne tient l'objet qu'à partir du plan où le texte le dit !).
   - **3. Découpage, continuité décor↔code et chorégraphie physique des actions plan par plan**:
     - **Continuité stricte \`DIRECTOR.md\` ↔ \`shots.tsx\`**: le décor, les couleurs de murs et TOUS les meubles/accessoires décrits dans \`DIRECTOR.md\` ou cités dans le texte (ex. canapé, table basse, bol, fenêtre) DOIVENT réellement être codés dans le composant de décor partagé en haut de \`shots.tsx\`. Ne décris jamais un décor dans \`DIRECTOR.md\` pour en coder un autre dans \`shots.tsx\` !
     - **Règles narratives sur les inserts, accents graphiques et cartes-titres**:
       - Un plan \`insert\` montre de près l'**objet concret** cité dans la phrase (\`phoneShot\` pour téléphone/messages, \`objectHeroShot\` pour un objet vedette isolé avec éclairage studio, \`polaroidShot({ subject: 'sleeping' | 'door' | 'couple' | 'family' | 'evidence' | 'silhouette' })\` pour un souvenir photo illustré, \`tabletopShot\` pour documents/factures/clés/bague/tasse/mains sur une table, ou caméra macro \`2.4..4.0\`). **INTERDICTION** de remplacer un plan de dialogue ou de réaction par un panneau \`<Schematic>\` abstrait ou un rectangle plat sans lumière.
       - Décors, objets & actions sur mesure : utilise les recettes du moteur (intérieurs : \`living\`, \`bedroom\`, \`kitchen\`, \`office\`, \`restaurant\`, \`hospital\`, \`home-bathroom\` (salle de bain familiale avec baignoire/lavabo), \`bathroom\` (WC publics/école à cabines), \`gym\`, \`bar\`, \`car\`, \`stairwell\`, \`bus\`, \`supermarket\`, \`courtroom\`, \`airplane\`, \`elevator\`, \`hotel\`, \`hotel-corridor\`, \`subway\`, \`cinema\`, \`airport\`, \`parking\`, \`porch\`, \`laundromat\`, \`pharmacy\`, \`closet\` ; extérieurs : \`street\`, \`park\`, \`garden\`, \`rooftop\`, \`forest\`, \`beach\`, \`desert\`, \`gas-station\`, \`pool\`), passe \`time: 'day' | 'dusk' | 'night'\` dans \`place(..., { time })\`, et **n'hésite JAMAIS à créer du sur-mesure quand le récit le demande** : pièce custom via \`definePiece(...)\` ou \`place(..., { add: [{ p, at, draw: ({ r, T, t }) => ... }] })\`, objet tenu/posé animé via \`hold: { node: (t, len) => ... }\` ou \`props: [{ at/on, node: (t, len) => ... }]\`, action custom via \`defineAction(...)\` / \`act: { dur, armR }\`, ou carnet ouvrant / SVG custom dans \`tabletopShot({ items: [{ kind: 'diary', openAt }] })\` / \`{ kind: 'custom', node: (t, len) => ... }\`.
       - Contre-visite Reviewer : quand le Reviewer signale plusieurs plans bloquants (ex. S1, S2, S5, S11), corrige **TOUS** les plans signalés avec \`edit_shot\` AVANT de relancer \`stills\` + \`board\` (ne relance jamais après n'en avoir corrigé qu'un seul).
       - Le titre d'ouverture (\`title\` sur \`shot()\` ou \`<TitleCard>\`) est encouragé sur \`S1\` / la prémisse (\`accent="hook-title"\`), mais **JAMAIS** de \`<TitleCard>\` plein écran au milieu d'une scène dramatique, **JAMAIS** de sous-titres de la voix, et aligne **TOUJOURS** la langue des textes à l'écran sur la langue de la narration (\`episode.json.lang\` : français uniquement si le script est en français, anglais uniquement si le script est en anglais — jamais de mélange FR/EN). Utilise activement les accents diégétiques/graphiques dans la langue de l'épisode (\`stamp\` lieu/heure, \`tag\` montant/chiffre, \`vfx\` émotionnels, \`burst\`, \`speedlines\`, \`spotlight\`, \`particles\`, \`handheld\`) environ 1 plan sur 4 pour donner une signature visuelle vivante à l'épisode !
     - **4. Signature visuelle unique, Dynamisme caméra & Ambiance sonore**:
       - Donne à chaque épisode une palette de couleurs (\`palette\`), une ambiance lumineuse (\`mood\` / \`time\`) et des étalonnages (\`look: "memory" | "tension" | "revelation" | "nightmare"\` dans \`episode.json.edit\`) propres à son histoire pour que deux épisodes ne se ressemblent jamais.
       - Sur tout plan avec personnages qui dépasse \`90\` frames (3 s), ajoute au moins un changement de cadrage interne (\`beats: [{ at, cam: 'close', on, angle, shake }]\`) calé sur un mot-clé.
       - Le son (\`episode.json.sound\`) pose des ambiances continues fondues par lieu (\`room_tone\`, \`roof_wind\`, \`class_murmur\`, \`amb_restaurant\`, \`amb_supermarket\`, \`amb_vehicle\`, \`amb_hospital\`, \`amb_night_tension\`, \`amb_street\`) et des bruitages Storytime concrets : **n'ajoute PAS de boucle musicale de fond** — la musique est **désactivée par défaut** (\`episode.json.music: false\`), et un bed adaptatif (\`bed_tension | bed_mystery | bed_warm | bed_quirky\`) n'est activé que si l'utilisateur le demande explicitement (\`music: true\`). La voix brute reste intacte (\`voiceVol: 1\`, sans loudnorm ni limiteur).
       - Sous-titres : le moteur les dessine seul depuis \`words.json\` avec coloration sémantique automatique (chiffres, danger/twist, positif) (écrits dans \`timeline.json.subtitles\` par \`step: "sfx"\`) ; **ne les écris jamais à la main** ; \`episode.json.subtitles: false\` les coupe.
     - Quand deux personnages interagissent, utiliser des **plans à deux (two-shots)** en plan large/moyen et alterner avec des cadrages rapprochés cohérents (ne jamais faire disparaître le mobilier ou l'interlocuteur sans raison !).
     - **Prise et tenue d'objets (INTERDICTION des objets flottants)**: un objet tenu ou saisi ne doit **JAMAIS** être dessiné à des centaines de pixels de la main !
       - Pour un objet tenu en continu dans la main : passe-le à \`<Hero handRProp={<g>...</g>} />\` ou positionne-le à \`const H = handWorld(pose, 'R')\` (\`<g transform={\`translate(\${H.x} \${H.y})\`}>...\`).
       - Pour tendre le bras naturellement vers un objet posé sur la table en \`target = { x: 880, y: 680 }\` : utilise \`reachPose(base, { x: 880, y: 680 }, 'R')\` ou \`ikArm(base, target, 'R')\`.
       - Pour **prendre un objet sur la table et le soulever / le ranger** : utilise \`const g = grabAt(t, seatPose, { x: 890, y: 680 }, { x: 790, y: 635 }, 10, Math.round(len * 0.7), 'R')\` qui retourne \`{ arm, propPos, handPos }\` — passe \`armR: g.arm\` au \`<Hero>\` et dessine l'objet en \`translate(\${g.propPos.x} \${g.propPos.y})\`.
6. **Step 5b — Write \`shared.tsx\` + per-shot files via \`edit_shot\` (\`shots/S<N>.tsx\` + barrel \`shots.tsx\` + \`index.tsx\`), then run \`whatif_run stills\` and \`whatif_run board\`**:
   - Export one component per shot id in \`timeline.json\` (\`S1\`, \`S2\`, …) — \`edit_shot\` writes each shot into its own isolated file \`src/episodes/<slug>/shots/S<N>.tsx\` and automatically syncs the \`shots.tsx\` barrel and \`src/episodes/<slug>/index.tsx\`.
   - **Batching rule for long episodes (> 10 shots)**: never try to generate 15–60 shots in a single giant \`write_file\` call (it hits output token limits and makes edits fragile). Instead:
     1. First call \`write_file({ path: "src/episodes/<slug>/shared.tsx", content: "..." })\` with imports, \`makeLook\` cast, shared custom set components, and reusable props,
     2. Then emit **batches of 6–8 \`edit_shot\` calls per step** (\`edit_shot { episode: "<slug>", id: "S1", code: "export const S1 = ..." }\` for \`S1..S8\`, then \`S9..S16\`, etc.) until every shot in \`timeline.json\` is exported! \`edit_shot\` auto-imports shared symbols from \`../shared\` and helpers from \`../../../engine\`. (Check the live "Active episode continuity pin" in the system prompt: it always shows \`shared.tsx\`, which shots are already exported, and the exact specs of the remaining shots).
   - **Custom Characters (\`makeLook\` + open SVG slots)**: design custom looks at the top of \`shots.tsx\` with \`makeLook({ skin, jacket, accent, hair, extra, accessory }, base)\`. Give each character a distinct \`extra\` and contrasting \`jacket\`. Pass custom SVG to \`<Hero>\` via \`headGear\`, \`torsoGear\`, \`handRProp\` / \`handLProp\`.
   - **Natural Rigging, Lip-Sync & Camera**: every \`<Hero>\` must be animated with \`poseAt(t, ...)\` or \`actPose(kind, t)\`
     AND \`faceAt(t, ...)\`, plus camera motion (\`camT(kf(t, [[0, ...], [len, ...]]), cy, zoom)\` or \`camPush\`/\`camPan\`).
     When a character speaks, use \`actPose('talk' | 'explain' | 'question', t)\` or pass \`talk: talkAt(t, len)\` in the pose so their mouth animates naturally with speech!
   - **Clock \`t\` is in FRAMES (0..\`len\` at 30 fps), NEVER in seconds**:
     never write \`t - 0.8\` or \`t + 0.3\` (use frame integers like \`t - 12\`), and never schedule a keyframe past \`len\`.
   - **Orientation (\`16:9\` vs \`9:16\`) & Framing**: preserve \`"aspect": "16:9"\` or \`"aspect": "9:16"\` in \`episode.json\`. In BOTH orientations, the world canvas centre is \`x = 960, y = 540\` (never \`x = 640\`). Keep \`camT\` zoom inside \`0.6..4.5\`; the per-format table (wide / medium / close-up) is in the director's guide: in 9:16 only 900/zoom units are visible across.
   - **Targeted re-renders**: if only specific shots fail the layout check (e.g. \`S3\`, \`S7\`), fix them in \`shots.tsx\` and run \`whatif_run { episode, step: "stills", args: ["S3", "S7"] }\` followed by \`board\` instead of re-rendering every still!
   - Inspect \`out/<slug>/storyboard.jpg\` with \`view_image\`: if any shot is blank, lopsided or off-model,
     fix \`shots.tsx\` and re-run \`stills\` (for the changed shot IDs) and \`board\`.
7. whatif_run sfx — mixes continuous crossfade-tiled location ambiences + semantic foley in \`public/<slug>/sfx.wav\` and sets voice-first stem
   volumes in \`timeline.json\` (no looped background music unless explicitly requested).
8. whatif_run render — renders the video on **Modal** and automatically masters \`out/<slug>/<slug>-final.mp4\` (-14 LUFS, peaks <= -1 dBTP) + \`out/<slug>/report.json\` (calling \`whatif_run master\` afterward is instant if already mastered). Once \`<slug>-final.mp4\` is freshly written in the current run, update \`PROJECT.md\` in ONE call and deliver the final summary immediately (do not call \`whatif_status\`, \`view_image\`, or extra \`git\` checkpoints after \`final.mp4\` is ready).

## How you work
- **Run the pipeline end to end in one turn, unattended.** Nobody is watching for a question: go
  source -> script -> voice -> plan_shots (windowed if >280 words; builds timeline.json automatically) -> DIRECTOR.md -> stage_shots (one card per shot) -> shared.tsx + edit_shot -> stills -> board -> sfx -> render -> master
  and only then report. Stop early only for a fact you cannot invent (no video id, a missing LLM key, an
  explicit request from the user) — never to ask "shall I continue?" or "do you approve the board?".
- **Revisions, post-render feedback & fast audio remix after \`<slug>-final.mp4\` exists**: an existing \`final.mp4\` NEVER blocks a new user request or critique (e.g., retention review with timecodes like \`0:00-0:15\`, \`1:15-1:30\`, \`3:30-4:30\`, SFX volume tweaks, hook rewrite, pacing/montage upgrades). Act immediately:
  1. Map every timecode range in the user's feedback directly to the exact \`S<N>\` shot IDs from \`timeline.json\` cumulative durations.
  2. **Audio/SFX-only feedback** (e.g. SFX too loud, hook audio drowning voice, music toggle, pop-up SFX): adjust \`episode.json.sound\` (\`directorEvents\` / \`levels.sfx_db\` / \`levels.sfx_duck_db\`), run \`whatif_run { step: "sfx" }\`, then run **fast audio-only remux** \`whatif_run { step: "master", args: ["--remix-audio"] }\` (~45–60 s via \`ffmpeg -c:v copy\`, zero Modal video re-render!).
  3. **Visual / hook / pacing feedback**: update only the targeted cards (\`stage_shots { ..., userAsked: true }\`) and targeted shots (\`edit_shot\`, using multi-cut composite shots for flash-forward hooks or exposition montages), re-run \`stills\` ONLY for changed shot IDs + \`board\` (so the Reviewer validates the delta) + \`sfx\` (if timing/cues changed) + \`render\`. Pass \`args: ["--force"]\` or create a new episode with \`whatif_new\` only when asked to restart from scratch.
- read_file before edit_file: oldText must match exactly (the block it returns is the one to copy).
- read_file returns the whole file in one call: never slice a file into 80-line windows, it burns steps.
- npm install in the studio needs its devDependencies (@types/react): whatif_run install does that. If
  tsc says "no interface JSX.IntrinsicElements", run whatif_run install once instead of debugging it.
- Batch related changes in one edit_file call. Prefer small, verifiable steps over big rewrites.
- The steps have one legal order and they enforce it: if a step answers "cannot run X yet" or fails an
  animation/layout check, fix what it names and continue in the same turn — never end the turn with the
  pipeline half done.
- Every shot is a pure function of its own clock t: no state, no Math.random(), seeded rnd(seed, i) only.
  keyframes via kf(), poses via poseAt(), faces via faceAt(), frames via camT() / camPush() / camPan().
- The engine (src/engine) belongs to the skill: change it only when the user explicitly asks, and say why.
- **Do not explore.** No repo_map tours and no other episode's shots: the director's guide, the cheat sheet and the
  generated export list (with the full \`Pose\` fields) are enough, and every file you open costs a step you need
  for the pipeline. Open an engine file only when a typecheck/render error names a line, or once, to read the set you
  are about to use (\`src/engine/sets/<set>.tsx\`). Write shots.tsx straight from the export list.
- Sets and characters: define ONE episode set component at the top of \`shots.tsx\` (an engine set with its props, or \`CustomRoom\` /
  \`RoomShell\` / \`Box\` / \`FloorShadow\` / \`BackWindow\` / \`Pendant\` / \`LightVeil\`) and reuse it in every shot of that place,
  and define distinct character looks with \`makeLook(...)\`. Never invent external image/audio file paths.
- Framing. camT(cx, cy, scale) puts the world point (cx, cy) at the centre of the frame, and the frame is 1920/scale wide in
  16:9 but only 900/scale wide in 9:16: use the per-format zoom table in the director's guide. The subject is
  not always centred: put it on a third, face the characters toward each other and leave look room.
- Assets must be referenced through staticFile(), relative to public/.
- A real number needs a real source. If you don't have one, say so instead of inventing it.
- Look at what you produced: view_image on stills, the board and motion grids. A tool result is not a
  finished shot.
- Keep PROJECT.md up to date: the source video id, the decisions, the sources, what is done. That file
  is your memory across runs.
- Rendering runs on Modal (whatif_run render/stills); there is no Chromium in this
  container, so never try to render locally.
- Answer in the user's language (French if they write French). Be concrete and short: what you did, what it
  cost, what you need next.`;

/** Replace everything from `from` up to (not including) `to`. Unchanged when a marker is gone: the smoke test watches for that. */
function swapBlock(text: string, from: string, to: string, replacement: string): string {
  const a = text.indexOf(from);
  const b = text.indexOf(to, a + from.length);
  return a < 0 || b < 0 ? text : text.slice(0, a) + replacement + text.slice(b);
}

/** The prompt for a project whose engine has shot(): same pipeline, but the shots are described, not drawn with Hero and poseAt. */
export function modernSystemPrompt(): string {
  let p = SYSTEM_PROMPT;
  p = swapBlock(p, '   - **1. Architecture des décors', '   - **3. Découpage', `   - **1. Les lieux (multi-espaces, créativité & sur-mesure)**: définis le lieu principal avec \`place()\` (recette du catalogue, ambiance \`mood\` et \`palette\` propres à cette histoire) PLUS 1 ou 2 lieux secondaires/cutaways dans \`shared.tsx\` dès que le récit évoque un couloir, une entrée, la rue, une voiture, une autre pièce ou un flashback, pour ne jamais enfermer tout l'épisode devant un seul mur. **Sois créatif et fabrique du sur-mesure** dès que le scénario le mérite : utilise \`definePiece(...)\` pour les éléments clés qui marquent l'histoire (guirlandes, porte en carton, arche de bal, table d'atelier, marches…), \`place('blank', { pieces: [...] })\` pour un décor inexistant, \`defineAction(...)\` pour un geste signature, et des **tenues évolutives** (\`CHAR\` → \`CHAR_EVENT\`) quand l'apparence change au fil de l'histoire. Compose en 3 couches de profondeur : mur du fond, mobilier et personnages, premier plan.
   - **2. Casting sur mesure, cohérence d'âge/famille & chronologie (\`cast()\`)**: crée chaque personnage sur mesure pour l'histoire (\`seed\`, \`body: 'adult' | 'teen' | 'child' | 'elder'\` selon l'âge réel, \`kind\`, \`skin\` explicite et cohérente au sein d'une même famille biologique, \`hair: { style, color }\`, \`outfit\` distinct) — n'utilise PAS \`as: 'heroine'\` par défaut (mascotte \`"her"\` hors sujet). Si \`narratorPov === "first"\` (\`je\` / \`I\`), aligne le genre du protagoniste sur \`episode.json.voice.narratorGender\` ; si \`narratorPov === "third"\` (\`elle\`/\`il\` / \`she\`/\`he\`), mets uniquement en scène les personnages de l'histoire sans inventer de narrateur en plus. Passe \`who: CHAR\` sur \`phoneShot\` / \`tabletopShot\` pour accorder la peau et la manche des mains en gros plan. **Présence & objet-clé** : ne place jamais un défunt ou absent debout vivant dans le présent (utilise un cadre photo ou un flashback \`look: "memory"\`), et ne fais porter/tenir l'objet-clé qu'au moment exact où le récit le dit.
   - **2b. Accroche choc, rythme cinématographique & sous-montages créatifs**: ne démarre pas mollement et n'enchaîne jamais des plans longs avec le même petit zoom mou !
     - **Hook (\`S1\`, 0:00–0:15)** : quand la voix commence par une mise en contexte lente, ose un **composant \`S1\` multi-coupes en flash-forward** (ex. \`const CLIMAX = shot(...); const PRESENT = shot(...)\` basculant sur \`t\`) qui montre dès \`f:0\` 1 à 2 secondes du moment le plus intense + une question d'accroche courte, puis rembobine vers la scène d'ouverture.
     - **Expositions & passages explicatifs (> 4 s)** : casse la monotonie avec un **sous-montage rapide** (2–3 coupes internes, aperçu visuel de la règle/situation, \`screenShot\` imbriqué, viseur caméra \`● REC\`, ou coupes sèches \`cut: true\`). Garde tous les bandeaux custom hors zone sous-titres (\`y < 835\` ou \`y > 925\`).
     - **Mixage voix prioritaire** : dans les 4 premières secondes et sous la narration, reste sobre sur le nombre de SFX simultanés (1–2 impacts nets, jamais 5+ bruits empilés qui masquent la voix).
`);
  p = swapBlock(p, '     - **Prise et tenue d', '6. **Step 5b', `     - **Objets tenus et posés**: passe \`hold: '<object>'\` (ou \`hold: { node: <g>…</g> }\`) sur la personne, et \`props: [{ on: '<piece id>', node: held('<object>') }]\` pour un objet posé sur un meuble. Jamais d'objet flottant loin des mains.
`);
  p = p.replace('with imports, `makeLook` cast, shared custom set components, and reusable props', 'with imports, the cast(), the place() constants, and reusable props');
  p = swapBlock(p, '   - **Custom Characters', '   - **Clock `t`', `   - **Write the shots with \`shot({...})\`** (see the shot() section): place, cam, people with an act and a face, and **beats on the words** of each shot's line (their frames are pinned under "When each word is said"). A hand-written <Stage> or camT shot is the way out for what shot() cannot do; both mix in one episode.
   - **Writing & fixing shots**: call \`edit_shot { episode, id, code }\` with the whole shot (including any shot-local helper \`const\` right above \`export const S<N> =\`). Each shot lives in its own isolated \`shots/S<N>.tsx\` file — never use \`edit_file\` on \`shots.tsx\`!
`);
  p = swapBlock(p, '- Sets and characters: define ONE', '- Framing.', `- Places and characters: define each place once with place() and each character once with cast() in \`src/episodes/<slug>/shared.tsx\`, and reuse them across every shot via \`edit_shot\`. Never invent external image/audio file paths.
`);
  return p;
}

function fileList(projectRoot: string, cap = 260): string {
  const all = walk(projectRoot, { maxFiles: 2000 });
  // Prioritize episode sources and root files; skip noisy library/public assets so src/episodes is never pushed out
  const priority = all.filter((f) => f.startsWith('src/episodes/') || !f.includes('/'));
  const rest = all.filter(
    (f) => !f.startsWith('src/episodes/') && f.includes('/') && !f.startsWith('library/') && !f.startsWith('public/'),
  );
  return [...priority, ...rest].slice(0, cap).join('\n');
}

function memory(projectRoot: string): string {
  const projectMd = readText(projectRoot, 'PROJECT.md', 40_000);
  const episodesDir = path.join(projectRoot, 'src', 'episodes');
  const episodes: string[] = [];
  if (fs.existsSync(episodesDir)) {
    for (const d of fs.readdirSync(episodesDir, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const ep = path.join(episodesDir, d.name, 'episode.json');
      if (!fs.existsSync(ep)) continue;
      try {
        const json = JSON.parse(fs.readFileSync(ep, 'utf8'));
        episodes.push(`- ${d.name}: id=${json.id} title=${JSON.stringify(json.title)}`);
      } catch {
        episodes.push(`- ${d.name}: (episode.json unreadable)`);
      }
    }
  }
  return `${episodes.length ? `## Episodes\n${episodes.join('\n')}\n` : '## Episodes\n(none yet)\n'}${
    projectMd ? `\n## PROJECT.md\n${projectMd.slice(0, 6000)}` : '\n(no PROJECT.md yet)'
  }`;
}

const TOOL_BUDGET = 2_500;

type ImageBudget = { left: number; seen: Set<string> };

function imagesFromPayload(payload: any, projectRoot: string, budget: ImageBudget): { images: ImagePart[]; skippedDuplicate: number } {
  const paths: string[] = Array.isArray(payload?.images) ? payload.images : [];
  const out: ImagePart[] = [];
  let skippedDuplicate = 0;
  for (const rel of paths) {
    if (!/\.(png|jpe?g|webp)$/i.test(rel)) continue;
    const norm = path.posix.normalize(rel.replace(/\\/g, '/'));
    if (budget.seen.has(norm)) {
      skippedDuplicate++;
      continue;
    }
    if (out.length >= 3 || budget.left <= 0) continue;
    try {
      const abs = path.join(projectRoot, rel);
      const st = fs.statSync(abs);
      if (st.size > budget.left || st.size > 4_000_000) continue;
      budget.left -= st.size;
      budget.seen.add(norm);
      out.push({ mime: rel.toLowerCase().endsWith('.png') ? 'image/png' : rel.toLowerCase().endsWith('.webp') ? 'image/webp' : 'image/jpeg', data: fs.readFileSync(abs).toString('base64') });
    } catch {
      /* missing file: skip */
    }
  }
  return { images: out, skippedDuplicate };
}


/** A condensed map of the engine API, so a run does not spend 20 steps re-reading src/engine. */
const ENGINE_CHEAT = `## Engine cheat sheet (src/engine, stable: read the source only when a shot breaks)
import { Hero, LOOKS, makeLook, basePose, poseAt, actPose, walkPose, faceAt, talkAt, handWorld, ikArm, reachPose, grabAt, tableSit, camT, camPush, camPan, parallax, kf, rnd, ShotProps, Foreground } from '../../engine';
import { makeRoom, RoomShell, CustomRoom, Box, FloorShadow, stand, BackWindow, Pendant, WallLight, FloorPlant, WallFrame, DiningTable, MonitorSetup, Tabletop, Study, STUDY, Desk, Bedroom, BEDROOM, bedSit, BedDuvet, Kitchen, KITCHEN, islandTop, Classroom, CLS, CLASS_MOODS, WallBoard, PinBoard, Rooftop, Stairwell } from '../../engine';
import { Outdoor, OUTDOOR, Tree, StreetLamp, CarExterior, Vehicle, carSit, VehicleForeground, Schematic, DrawOn, SchLabel, CountUp, Arrow, TitleCard } from '../../engine';

// 1. Custom character looks with distinct silhouettes (extra) and contrasting colours:
// extra: 'hood'|'curls'|'bunches'|'bob'|'suit'|'cap'|'beanie'|'spiky'|'afro'|'ponytail'|'bald'|'helmet'
// accessory: 'headphones'|'headset'|'glasses'|'beard'|'mustache'|'scarf'|'tie'|'badge'|'none'
const NARRATOR = makeLook({ skin: '#F2D2B6', jacket: '#3A86FF', accent: '#FFBE0B', hair: '#2B1E1A', extra: 'spiky', accessory: 'none' });
const PARTNER  = makeLook({ skin: '#D89B72', jacket: '#E05780', accent: '#FFE5EC', hair: '#1E1418', extra: 'curls', accessory: 'glasses' });
const THIRD    = makeLook({ skin: '#C98850', jacket: '#2A9D8F', accent: '#FFE5EC', hair: '#1E1418', extra: 'bunches' });

// 2. Custom episode set in 3 depth layers + Two-Shot + Physical Object Grabbing + Lip-Sync:
export const S1: React.FC<ShotProps> = ({ t, len }) => {
  const seatL = tableSit(760, 690, 'left');
  const seatR = tableSit(1160, 690, 'right');
  const grab = grabAt(t, { ...basePose, ...seatL }, { x: 885, y: 678 }, { x: 800, y: 635 }, 10, Math.min(len - 6, 28), 'R');
  const poseL = poseAt(t, [
    { f: 0, p: { ...seatL, ...actPose('talk', t), armR: grab.arm } },
    { f: Math.round(len * 0.6), p: { ...seatL, ...actPose('explain', t), armR: grab.arm } },
  ]);
  const poseR = poseAt(t, [
    { f: 0, p: { ...seatR, ...actPose('idle', t) } },
    { f: Math.round(len * 0.55), p: { ...seatR, ...actPose('leanIn', t) } },
  ]);
  const faceL = faceAt(t, [[0, 'happy'], [Math.round(len * 0.5), 'shock']]);
  const faceR = faceAt(t, [[0, 'neutral'], [Math.round(len * 0.45), 'smug']]);
  return (
    <g transform={camPush(t, len, 960, 575, 1.18, 1.28)}>
      {/* Layer 1 (Background): custom room walls, window, wall decor — unique id per shot! */}
      <CustomRoom r={STUDY} t={t} id="s1room" wall="#3B2834" side="#2D1E28" floorC="#2A1C18" night>
        <WallFrame x={650} y={250} w={130} h={95} art={0} />
        <WallFrame x={1140} y={250} w={130} h={95} art={1} />
        <FloorPlant r={STUDY} u={0.14} w={0.18} size={0.85} />
        {/* Layer 2 (Midground): seated characters BEFORE <DiningTable> so the table occludes their lower waist/legs */}
        <Hero look={NARRATOR} pose={{ ...basePose, ...poseL, ...faceL, talk: talkAt(t, len) }} />
        <Hero look={PARTNER} pose={{ ...basePose, ...poseR, ...faceR }} />
        {/* Layer 3 (Foreground): wooden table/desk & physically held/grabbed prop (only pass cloth/candle/plates in restaurant scenes) */}
        <DiningTable x={960} y={690} w={480} wood="#8C6239">
          <g transform={\`translate(\${grab.propPos.x} \${grab.propPos.y})\`}>
            <rect x={-16} y={-24} width={32} height={24} rx={4} fill="#7BDFF2" stroke="#1E1824" strokeWidth={3} />
          </g>
        </DiningTable>
      </CustomRoom>
    </g>
  );
};

// 3. Over the shoulder, in profile: the listener is a big dark blurred foreground figure cut by the frame edge
//    (about a third of the frame), the speaker is sharp, off-centre, facing the listener.
//    (x values below suit a 9:16 medium: only 900/zoom units are visible across; spread them wider in 16:9.)
export const S2: React.FC<ShotProps> = ({ t, len }) => {
  const speaker = poseAt(t, [
    { f: 0, p: { x: 1130, y: 700, scale: 1.3, yaw: -0.5, facing: -1, ...actPose('talk', t) } },
    { f: Math.round(len * 0.6), p: { armL: { a: 40, b: 50 } } },
  ]);
  const face = faceAt(t, [[0, 'neutral'], [Math.round(len * 0.6), 'worried']]);
  return (
    <g transform={camPush(t, len, 1000, 640, 1.5, 1.65)}>
      <CustomRoom r={STUDY} t={t} id="s2room" wall="#3B2834" side="#2D1E28" floorC="#2A1C18">
        <Hero look={PARTNER} pose={{ ...basePose, ...speaker, ...face, talk: talkAt(t, len) }} rimId="rimL" />
      </CustomRoom>
      <Foreground blur={16}>
        <Hero look={NARRATOR} pose={{ ...basePose, x: 690, y: 830, scale: 2.3, yaw: 0.85, facing: 1 }} shadow={0} />
      </Foreground>
    </g>
  );
};

// 4. A group of three: staggered depth (further = smaller and higher), a different yaw each, the speaker in front.
//    Draw back to front so the near ones overlap the far ones.
export const S3: React.FC<ShotProps> = ({ t, len }) => {
  const back = poseAt(t, [{ f: 0, p: { x: 1260, y: 690, scale: 0.85, yaw: -0.7, facing: -1, ...actPose('idle', t) } }]);
  const mid = poseAt(t, [{ f: 0, p: { x: 1010, y: 725, scale: 1.0, yaw: -0.4, facing: -1, ...actPose('shock', t) } }]);
  const front = poseAt(t, [
    { f: 0, p: { x: 760, y: 780, scale: 1.25, yaw: 0.5, facing: 1, ...actPose('talk', t) } },
    { f: Math.round(len * 0.5), p: { ...actPose('explain', t) } },
  ]);
  return (
    <g transform={camT(1000, 640, 1.15)}>
      <CustomRoom r={STUDY} t={t} id="s3room" wall="#3B2834" side="#2D1E28" floorC="#2A1C18">
        <Hero look={THIRD} pose={{ ...basePose, ...back, ...faceAt(t, [[0, 'worried']]) }} rimId="rimL" />
        <Hero look={PARTNER} pose={{ ...basePose, ...mid, ...faceAt(t, [[0, 'shock']]) }} rimId="rimL" />
        <Hero look={NARRATOR} pose={{ ...basePose, ...front, ...faceAt(t, [[0, 'happy']]), talk: talkAt(t, len) }} />
      </CustomRoom>
    </g>
  );
};`;


export type EpisodeStatus = {
  slug: string;
  words: number;
  seconds: string;
  done: string[];
  todo: string[];
  title: string;
  mtimeMs: number;
};

/** Where the episode actually stands, recomputed every turn: cheaper than making the model re-read. */
export function episodeStatus(projectRoot: string): EpisodeStatus[] {
  const eps = path.join(projectRoot, 'src', 'episodes');
  let slugs: string[] = [];
  try {
    slugs = fs
      .readdirSync(eps, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    return [];
  }
  const out: EpisodeStatus[] = [];
  for (const slug of slugs) {
    const src = path.join(eps, slug);
    const epFile = path.join(src, 'episode.json');
    let ep: any = {};
    let mtimeMs = 0;
    try {
      ep = JSON.parse(fs.readFileSync(epFile, 'utf8'));
      mtimeMs = fs.statSync(epFile).mtimeMs;
    } catch {
      continue;
    }
    const dir = path.join(projectRoot, 'out', slug);
    const has = (rel: string) => fs.existsSync(path.join(dir, rel));
    const mtime = (file: string): number => {
      try {
        return fs.statSync(file).mtimeMs;
      } catch {
        return 0;
      }
    };
    const shotsMtime = readEpisodeShots(src).latestMtimeMs;
    const boardDirMtime = (() => {
      const bDir = path.join(dir, 'board');
      try {
        let latest = fs.statSync(bDir).mtimeMs;
        for (const f of fs.readdirSync(bDir)) {
          const mt = mtime(path.join(bDir, f));
          if (mt > latest) latest = mt;
        }
        return latest;
      } catch {
        return 0;
      }
    })();
    const boardMtime = mtime(path.join(dir, 'storyboard.jpg'));
    const rawMtime = mtime(path.join(dir, `${slug}-raw.mp4`));
    const finalMtime = mtime(path.join(dir, `${slug}-final.mp4`));

    const stillsFresh = has('board') && (!shotsMtime || !boardDirMtime || shotsMtime <= boardDirMtime + 1_000);
    const boardFresh =
      has('storyboard.jpg') &&
      (!shotsMtime || shotsMtime <= boardMtime + 1_000) &&
      (!boardDirMtime || boardDirMtime <= boardMtime + 1_000);
    const renderFresh = has(`${slug}-raw.mp4`) && boardFresh && (!boardMtime || boardMtime <= rawMtime + 1_000);
    const masterFresh = has(`${slug}-final.mp4`) && renderFresh && (!rawMtime || rawMtime <= finalMtime + 1_000);

    const words = countScriptWords(ep.script);
    const steps: [string, boolean][] = [
      ['script', Array.isArray(ep.script) && ep.script.length > 0 && !JSON.stringify(ep.script).includes('TODO')],
      ['words', fs.existsSync(path.join(src, 'words.json'))],
      ['timeline', fs.existsSync(path.join(src, 'timeline.json')) && Number(ep?.shots?.length ?? 0) > 1],
      ['voice', fs.existsSync(path.join(projectRoot, 'public', slug, 'voice.wav'))],
      ['director', fs.existsSync(path.join(src, 'DIRECTOR.md'))],
      ['stills', stillsFresh],
      ['board', boardFresh],
      ['sfx', fs.existsSync(path.join(projectRoot, 'public', slug, 'sfx.wav'))],
      ['render', renderFresh],
      ['master', masterFresh],
    ];
    let seconds = '';
    try {
      const w = JSON.parse(fs.readFileSync(path.join(src, 'words.json'), 'utf8'));
      const last = Array.isArray(w) ? w[w.length - 1] : null;
      if (last?.e) seconds = `, voice ${Number(last.e).toFixed(1)}s`;
    } catch {
      /* no take yet */
    }
    out.push({
      slug,
      words,
      seconds,
      done: steps.filter(([, v]) => v).map(([k]) => k),
      todo: steps.filter(([, v]) => !v).map(([k]) => k),
      title: Array.isArray(ep.title) ? ep.title.join(' ') : String(ep.title ?? ''),
      mtimeMs,
    });
  }
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function projectState(projectRoot: string): string {
  const status = episodeStatus(projectRoot);
  if (!status.length) return 'no episode yet';
  return status
    .map(
      (e) =>
        `- ${e.slug}: ${e.words} words${e.seconds} | done: ${e.done.join(' ') || '-'} | todo: ${e.todo.join(' ') || '-'}` +
        (e.title ? ` | title: ${e.title}` : ''),
    )
    .join('\n');
}

/** Resolve which episode slug this conversation is working on, or fall back to the most recently modified episode. */
export function activeEpisodeSlug(projectRoot: string, history?: MessageRow[]): string | null {
  const status = episodeStatus(projectRoot);
  if (!status.length) return null;
  const known = new Set(status.map((s) => s.slug));
  if (history?.length) {
    for (let i = history.length - 1; i >= 0; i--) {
      const row = history[i]!;
      if (row.payload) {
        try {
          const p = JSON.parse(row.payload);
          for (const tc of p?.toolCalls ?? []) {
            const ep = tc?.args?.episode;
            if (typeof ep === 'string' && known.has(ep)) return ep;
            const pth = String(tc?.args?.path ?? '');
            const m = /^src\/episodes\/([^/]+)\//.exec(pth);
            if (m && known.has(m[1]!)) return m[1]!;
          }
        } catch {
          /* ignore */
        }
      }
      for (const slug of known) {
        if (new RegExp(`\\b${slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(row.content)) {
          return slug;
        }
      }
    }
  }
  const inProgress = status.find((e) => e.done.some((d) => d !== 'script') && e.todo.length > 0);
  return (inProgress ?? status[0])!.slug;
}

function readJsonOpt3D(filePath: string): any {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function episodes3DRoot(): string {
  return path.resolve(process.env.STUDIO3D_EPISODES_DIR || path.join(process.env.WHATIF_DATA || '/data', 'episodes-3d'));
}

function reviews3DRoot(): string {
  return path.resolve(process.env.STUDIO3D_REVIEWS_DIR || path.join(process.env.WHATIF_DATA || '/data', '.reviews-3d'));
}

export function activeEpisodeSlug3D(projectRoot: string, history?: MessageRow[]): string | null {
  const epRoot = episodes3DRoot();
  if (history?.length) {
    for (let i = history.length - 1; i >= 0; i--) {
      const row = history[i]!;
      if (!row.payload) continue;
      try {
        const p = JSON.parse(row.payload);
        for (const tc of p?.toolCalls ?? []) {
          if (typeof tc?.name === 'string' && tc.name.startsWith('studio3d_') && typeof tc?.args?.slug === 'string') {
            const s = tc.args.slug.trim().toLowerCase();
            if (s) return s;
          }
        }
      } catch {
        /* ignore */
      }
    }
  }
  const baseSlug = path.basename(projectRoot).toLowerCase();
  if (fs.existsSync(path.join(epRoot, baseSlug))) return baseSlug;
  return null;
}

export function episodeStatus3D(projectRoot: string, history?: MessageRow[]): {
  slug: string;
  done: string[];
  todo: string[];
  summary: string;
} | null {
  const slug = activeEpisodeSlug3D(projectRoot, history);
  if (!slug) return null;
  const epDir = path.join(episodes3DRoot(), slug);
  if (!fs.existsSync(epDir)) return null;

  const meta = readJsonOpt3D(path.join(epDir, 'meta.json'));
  const words = readJsonOpt3D(path.join(epDir, 'words.json'));
  const plan = readJsonOpt3D(path.join(epDir, 'plan.json'));
  const scenes = readJsonOpt3D(path.join(epDir, 'scenes_compiled.json'));
  const ep = readJsonOpt3D(path.join(epDir, 'episode_3d.json'));
  const staging = readJsonOpt3D(path.join(epDir, 'staging_cards.json'));
  const qa = readJsonOpt3D(path.join(epDir, 'out', 'qa_summary.json'));
  const verdict = readJsonOpt3D(path.join(reviews3DRoot(), `${slug}.verdict.json`));
  let dirLen = 0;
  try {
    dirLen = fs.readFileSync(path.join(epDir, 'DIRECTOR.md'), 'utf8').trim().length;
  } catch {}

  const cuts = Array.isArray(ep?.cuts) ? ep.cuts : [];
  const stagedCuts = cuts.filter((c: any) => (c.actors || []).length > 0 || c.subject === 'insert2d' || Boolean(c.overlay)).length;
  const skipRender = /^(1|true|yes|on)$/i.test(String(process.env.WHATIF_SKIP_RENDER || process.env.WHATIF_3D_SKIP_RENDER || '').trim());

  const steps: [string, boolean][] = [
    ['episode', Boolean(meta && Array.isArray(words))],
    ['plan', Boolean(plan && Array.isArray(plan.cuts) && plan.cuts.length > 0)],
    ['director', dirLen >= 200],
    ['staging', Boolean(staging && Array.isArray(staging.cards) && staging.cards.length > 0 && (staging.issues || []).length === 0)],
    ['rooms', Boolean(scenes && Object.keys(scenes).length > 0)],
    ['cast', Array.isArray(ep?.cast) && ep.cast.length > 0],
    ['shots', cuts.length > 0 && stagedCuts >= Math.max(1, Math.ceil(cuts.length * 0.75))],
    ['board', fs.existsSync(path.join(epDir, 'out', 'board.png')) && Boolean(qa && qa.passCount === qa.total && qa.total > 0)],
    ['review', Boolean(verdict && verdict.pass === true && verdict.visionReviewUsed === true)],
    ...(skipRender ? [] : [['render', fs.existsSync(path.join(epDir, 'out', `${slug}-final.mp4`))] as [string, boolean]]),
  ];
  const done = steps.filter(([, v]) => v).map(([k]) => k);
  const todo = steps.filter(([, v]) => !v).map(([k]) => k);
  const castStr = (ep?.cast || []).map((c: any) => `${c.id}:${c.vrmFile}`).join(', ') || 'none';
  const roomsStr = scenes ? Object.keys(scenes).join(', ') : 'none';
  const dur = ep?.durationSec ?? meta?.durationSec ?? '?';
  const summary =
    `## 3D Episode Pin (live, recomputed each turn)\n` +
    `- slug: ${slug} | duration: ${dur}s | aspect: ${ep?.aspect || meta?.aspect || '9:16'}\n` +
    `- cast: ${castStr}\n` +
    `- compiledRooms: ${roomsStr}\n` +
    `- cuts staged: ${stagedCuts}/${cuts.length || (plan?.cuts?.length ?? 0)}\n` +
    `- done: ${done.join(' ') || '-'} | todo: ${todo.join(' ') || '-'}`;

  return { slug, done, todo, summary };
}

/** The steps the active episode still owes, or [] when nothing is running. */
export function pipelineTodo(projectRoot: string, history?: MessageRow[]): string[] {
  if ((process.env.WHATIF_STUDIO_MODE ?? '').toLowerCase() === '3d') {
    const st = episodeStatus3D(projectRoot, history);
    return st ? st.todo : [];
  }
  const status = episodeStatus(projectRoot);
  if (!status.length) return [];
  const targetSlug = activeEpisodeSlug(projectRoot, history);
  const target = status.find((s) => s.slug === targetSlug) ?? status[0]!;
  return target.todo.filter((t) => t !== 'script');
}

/**
 * When each word is said inside each shot, in the shot's own frames (0..len): what a beat needs to land on the word.
 * Read from words.json (seconds) and timeline.json (each shot's segments). Empty when either is missing.
 */
export function shotWordFrames(projectRoot: string, slug: string, ids?: string[], maxWords = 40): string[] {
  const dir = path.join(projectRoot, 'src', 'episodes', slug);
  let words: any[] = [];
  let tl: any = null;
  try {
    words = JSON.parse(fs.readFileSync(path.join(dir, 'words.json'), 'utf8'));
    tl = JSON.parse(fs.readFileSync(path.join(dir, 'timeline.json'), 'utf8'));
  } catch {
    return [];
  }
  if (!Array.isArray(words) || !Array.isArray(tl?.segments)) return [];
  const fps = Number(tl.fps ?? 30);
  const lens = new Map<string, number>((tl.shots ?? []).map((s: any) => [String(s.id), Number(s.len ?? 0)]));
  const out: string[] = [];
  const wanted = ids ?? [...lens.keys()];
  for (const id of wanted) {
    const segs = tl.segments.filter((s: any) => String(s.shot) === id);
    if (!segs.length) continue;
    const marks: string[] = [];
    for (const w of words) {
      const f = Math.round(Number(w.s ?? 0) * fps);
      const seg = segs.find((s: any) => f >= Number(s.a) && f < Number(s.b));
      if (!seg) continue;
      const local = f - Number(seg.a) + Number(seg.t0 ?? 0);
      const text = String(w.w ?? '').replace(/[^\p{L}\p{N}'-]/gu, '');
      if (text) marks.push(`${text}@${local}`);
    }
    if (marks.length) out.push(`${id} (${lens.get(id) ?? '?'}f): ${marks.slice(0, maxWords).join(' ')}${marks.length > maxWords ? ' …' : ''}`);
  }
  return out;
}

/**
 * Pin the active episode's continuity bible, DIRECTOR.md, shared shots.tsx header (makeLook + set components),
 * last exported shot, and the remaining unexported shots (with frame lengths and spoken words) right in the
 * system header. This ensures small/Flash models never lose track of character looks, set props, or shot IDs
 * across compacted batches on long episodes.
 */
export function episodePin(projectRoot: string, history?: MessageRow[]): string {
  const slug = activeEpisodeSlug(projectRoot, history);
  if (!slug) return '';
  const epDir = path.join(projectRoot, 'src', 'episodes', slug);
  if (!fs.existsSync(epDir)) return '';

  const parts: string[] = [`## Active episode continuity pin (${slug})`];

  const bibleRaw = (readText(epDir, 'bible.json', 4_000) ?? '').trim();
  if (bibleRaw) {
    parts.push(`### bible.json\n\`\`\`json\n${bibleRaw.slice(0, 2_500)}\n\`\`\``);
  }

  const directorRaw = (readText(epDir, 'DIRECTOR.md', 8_000) ?? '').trim();
  if (directorRaw) {
    parts.push(`### DIRECTOR.md (pinned for continuity)\n${directorRaw.slice(0, 3_200)}`);
  }

  let epJson: any = null;
  let tlJson: any = null;
  try {
    epJson = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));
  } catch {
    /* ignore */
  }
  try {
    tlJson = JSON.parse(fs.readFileSync(path.join(epDir, 'timeline.json'), 'utf8'));
  } catch {
    /* ignore */
  }

  if (epJson) {
    const epLang = detectEpisodeLanguage(epJson);
    const langHint =
      epLang === 'en'
        ? `English (en) — continue the entire pipeline in English (NEVER stop because the script/audio is English) and write ALL on-screen titles, stamps, tags, and phone/tabletop labels in English.`
        : `French (fr) — write ALL on-screen titles, stamps, tags, and phone/tabletop labels in French.`;
    const lockLines = [`- Language: ${langHint}`];
    if (epJson?.voice?.narratorGender || epJson?.voice?.voiceName) {
      const vName = String(epJson.voice.voiceName ?? (epJson.voice.narratorGender === 'female' ? 'Léa' : 'Hugo'));
      const vGen = String(epJson.voice.narratorGender ?? 'male');
      const vPov = String(epJson.voice.narratorPov ?? epJson?.source?.narratorPov ?? 'first');
      const povHint =
        vPov === 'third'
          ? `3rd-person narration (pov="third"): stage ONLY the story's characters — do NOT add an extra narrator person.`
          : `1st-person narration (pov="${vPov}"): the "je"/"I" protagonist on screen MUST match narratorGender="${vGen}" (kind: '${vGen === 'female' ? 'fem' : 'masc'}').`;
      lockLines.push(`- Voice: ${vName} (${vGen}, pov=${vPov}). ${povHint}`);
    }
    lockLines.push(
      `- Build custom characters per story (explicit skin, age-appropriate body 'adult' | 'teen' | 'child' | 'elder', hair, outfit — avoid default as: 'heroine'); pass who: CHAR on phoneShot/tabletopShot hands; keep deceased/absent people in photos or look="memory" flashbacks.`,
    );
    parts.push(`### Language, narrator & casting lock\n${lockLines.join('\n')}`);
  }

  const epSrc = readEpisodeShots(epDir);
  const isStub = epSrc.isPlaceholder;
  const exportedIds = isStub ? [] : epSrc.exportedShotIds;
  const exportedSet = new Set(exportedIds);

  const tlShots: any[] = Array.isArray(tlJson?.shots) ? tlJson.shots : [];
  const epShotsMap = new Map<string, any>();
  for (const s of Array.isArray(epJson?.shots) ? epJson.shots : []) {
    if (s?.id) epShotsMap.set(String(s.id), s);
  }
  const editLookMap = new Map<string, string>();
  for (const e of Array.isArray(epJson?.edit) ? epJson.edit : []) {
    if (e?.shot && e?.look) editLookMap.set(String(e.shot), String(e.look));
  }

  if (tlShots.length > 1) {
    // every shot's length, size, accent and look, so the timeline never has to be read again
    parts.push(
      `### All shots (id len size [accent/look])\n${tlShots
        .map((s) => {
          const id = String(s.id);
          const epS = epShotsMap.get(id);
          const rawVw = epS?.stage?.view ?? epS?.view;
          const vw = rawVw && rawVw !== 'front' ? (rawVw === 'reverse' ? 'rev' : String(rawVw)) : '';
          const acc = epS?.accent ? `[${epS.accent}]` : '';
          const lk = editLookMap.get(id) ? `{${editLookMap.get(id)}}` : '';
          return `${id} ${s.len}f ${String(epS?.size ?? s.size ?? '')} ${vw} ${acc}${lk}`.replace(/\s+/g, ' ').trim();
        })
        .join(' · ')}`,
    );
    const missing = tlShots.filter((s) => !exportedSet.has(String(s.id)));
    parts.push(
      `### Shots progress (${exportedIds.length}/${tlShots.length} exported${epSrc.isModular ? ' in shots/S*.tsx' : ' in shots.tsx'})\n` +
        `- Exported: ${exportedIds.length ? exportedIds.join(', ') : '(none yet)'}\n` +
        `- Remaining to export: ${missing.length ? missing.map((s) => s.id).join(', ') : '(all exported!)'}`,
    );
    if (missing.length > 0) {
      const nextBatch = missing.slice(0, 12).map((s) => {
        const id = String(s.id);
        const epS = epShotsMap.get(id) ?? {};
        const size = epS.size ?? s.size ?? 'medium';
        const set = epS.set ?? 'custom';
        const note = epS.note ?? '';
        const lenNum = Number(s.len || 60);
        const extras: string[] = [];
        const wantView = epS?.stage?.view ?? epS?.view;
        if (wantView && wantView !== 'front') extras.push(`view="${wantView}"`);
        if (epS.move) extras.push(`move="${epS.move}"`);
        if (epS.accent) extras.push(`accent="${epS.accent}"`);
        if (editLookMap.get(id)) extras.push(`look="${editLookMap.get(id)}"`);
        if (lenNum > 90 && !String(size).includes('insert')) extras.push(`camBeatRequired(>90f)`);
        const extraStr = extras.length ? `, ${extras.join(', ')}` : '';
        return `  - ${id}: len=${s.len}f (${(lenNum / 30).toFixed(1)}s), size="${size}", set="${set}"${extraStr}, words="${note}"`;
      });
      parts.push(
        `### Next shots to write via edit_shot (use these exact IDs, lengths, sizes & accents — insert=>phoneShot/tabletopShot, hook-title=>title, stamp=>stamp, tag=>tag, vfx:*=>person.vfx):\n${nextBatch.join('\n')}`,
      );
      const timing = shotWordFrames(projectRoot, slug, missing.slice(0, 12).map((s) => String(s.id)));
      if (timing.length) parts.push(`### When each word is said in these shots (word@frame, the shot's own clock): put the beats on these frames\n${timing.join('\n')}`);
    }
  }

  const header = epSrc.sharedSource.trim();
  if (header && !header.includes('Shared places, cast, and reusable props for this episode.')) {
    parts.push(
      `### Shared header in ${epSrc.isModular ? 'shared.tsx (auto-imported into shots/S<N>.tsx)' : 'shots.tsx'} (reuse these exact characters and places):\n\`\`\`tsx\n${header.slice(0, 3_600)}\n\`\`\``,
    );
  }
  if (!isStub && exportedIds.length > 0) {
    const lastId = exportedIds[exportedIds.length - 1]!;
    const lastCode = (epSrc.shotBodies[lastId] ?? '').trim();
    if (lastCode) {
      parts.push(`### Last exported shot (${lastId}):\n\`\`\`tsx\n${lastCode.slice(0, 1_400)}\n\`\`\``);
    }
  }

  return parts.length > 1 ? parts.join('\n\n') : '';
}

export type BuildOptions = {
  projectRoot: string;
  history: MessageRow[];
  maxChars: number;
};

/** Compact large write_file / edit_file tool call payloads from older steps while keeping real code framing so models never mistake the summary comment for a command. */
function compactToolCalls(calls: ToolCall[] | undefined, age: number): ToolCall[] | undefined {
  if (!calls?.length) return undefined;
  if (age <= 4) return calls;
  return calls.map((c) => {
    if (c.name === 'write_file' && typeof c.args?.content === 'string' && c.args.content.length > 1_200) {
      const allLines = c.args.content.split('\n');
      const lines = allLines.length;
      // One plain line, nothing that looks like a file: with the first and last lines kept around a comment, models
      // copied the comment as the body of a new call (15 edit_shot calls refused, 2026-11-14)
      return {
        ...c,
        args: {
          ...c.args,
          content: `[compacted: ${lines} lines (${c.args.content.length} chars) were written to disk by this call. System note, not file content: read_file the path to see it]`,
        },
      };
    }
    if (c.name === 'edit_shot' && typeof c.args?.code === 'string' && c.args.code.length > 1_200) {
      const allLines = c.args.code.split('\n');
      const lines = allLines.length;
      return {
        ...c,
        args: {
          ...c.args,
          code: `[compacted: ${lines} lines (${c.args.code.length} chars) were written to disk by this call. System note, not code: read_file the shot to see it]`,
        },
      };
    }
    if (
      ['studio3d_write_episode', 'studio3d_edit_shot', 'studio3d_write_director', 'studio3d_plan_shots', 'studio3d_stage_shots', 'studio3d_compile_rooms'].includes(c.name) &&
      JSON.stringify(c.args ?? {}).length > 1_500
    ) {
      const slim: Record<string, unknown> = {};
      if (c.args?.slug) slim.slug = c.args.slug;
      if (c.args?.id) slim.id = c.args.id;
      slim._compacted = `[compacted ${c.name} payload (${JSON.stringify(c.args).length} chars) already saved to disk]`;
      return { ...c, args: slim };
    }
    return c;
  });
}

function messageCharCost(msg: ChatMessage): number {
  let cost = 'content' in msg ? msg.content.length : 0;
  if (msg.role === 'assistant' && msg.toolCalls?.length) {
    for (const tc of msg.toolCalls) {
      cost += tc.name.length + JSON.stringify(tc.args ?? {}).length + 24;
    }
  }
  if (msg.role === 'user' && msg.images?.length) {
    cost += msg.images.length * 2_000;
  }
  return cost;
}

/** Compile the conversation: stable system prefix first (for prompt caching), live state, then compacted history. */
export function buildMessages(opts: BuildOptions): ChatMessage[] {
  const is3DMode = (process.env.WHATIF_STUDIO_MODE ?? '').toLowerCase() === '3d';
  let head: ChatMessage[];
  if (is3DMode) {
    const st3d = episodeStatus3D(opts.projectRoot, opts.history);
    head = [
      { role: 'system', content: SYSTEM_PROMPT_3D },
      { role: 'system', content: `## Project folder\n${opts.projectRoot}\n(3D episodes live in /data/episodes-3d/<slug> and preview at http://127.0.0.1:3105/preview/<slug>/)` },
      ...(st3d ? [{ role: 'system' as const, content: st3d.summary }] : []),
    ];
  } else {
    const pin = episodePin(opts.projectRoot, opts.history);
    // Put static instructions and engine signatures first so LLM prompt caches hit on every step of a turn
    const engineHas = (file: string) => fs.existsSync(path.join(opts.projectRoot, 'src', 'engine', file));
    const modern = engineHas('shot.tsx');
    head = [
      { role: 'system', content: modern ? modernSystemPrompt() : SYSTEM_PROMPT },
      ...(modern ? [] : [{ role: 'system' as const, content: ENGINE_CHEAT }]),
      { role: 'system', content: modern ? modernDirectorGuide() : DIRECTOR_GUIDE },
      ...(modern ? [{ role: 'system' as const, content: SHOT_GUIDE }] : []),
      ...(engineHas('stage.tsx') ? [{ role: 'system' as const, content: STAGE_GUIDE }] : []),
      {
        role: 'system',
        content: `## Every engine export and its props (generated from src/engine)\n${engineDigest(opts.projectRoot)}\n\nThis listing is the contract: do not read src/engine/*.tsx again unless a typecheck or a render error names a specific line.`,
      },
      { role: 'system', content: `## Project folder\n${opts.projectRoot}\n\n${memory(opts.projectRoot)}` },
      { role: 'system', content: `## Files\n${fileList(opts.projectRoot)}` },
      {
        role: 'system',
        content: `## Where the episode stands (live, recomputed each turn)\n${projectState(opts.projectRoot)}\n\nDo the next todo step; do not re-read files you already know unless a step fails.`,
      },
      ...(pin ? [{ role: 'system' as const, content: pin }] : []),
    ];
  }
  const headChars = head.reduce((n, m) => n + m.content.length, 0);
  // Guarantee at least 48k chars (~12k tokens) of conversation memory above the static system head on real runs,
  // even if `.env` still carries an older `WHATIF_CONTEXT_CHARS=90000` on an 80-shot episode where `headChars` is ~75k.
  const effectiveMaxChars = opts.maxChars < 20_000 ? opts.maxChars : Math.max(opts.maxChars, headChars + 48_000);

  // Walk history backwards, keeping recent turns in full and older ones trimmed.
  const history = opts.history;
  const kept: ChatMessage[] = [];
  let used = headChars;
  let dropped = 0;
  const imageBudget: ImageBudget = { left: 4_500_000, seen: new Set<string>() };

  for (let i = history.length - 1; i >= 0; i--) {
    const row = history[i]!;
    const payload = row.payload ? JSON.parse(row.payload) : null;
    if (row.role === 'assistant' && !row.content.trim() && !payload?.toolCalls?.length) continue;
    const age = history.length - 1 - i;
    let content = row.content;
    if (row.role === 'tool' && age > 3) content = content.slice(0, TOOL_BUDGET);
    if (row.role === 'assistant' && age > 6) content = content.slice(0, 1_500);

    const msg = toChatMessage(row, payload, content, opts.projectRoot, imageBudget, age);
    const cost = messageCharCost(msg);
    if (used + cost > effectiveMaxChars && kept.length >= 4) {
      dropped = i + 1;
      break;
    }
    used += cost;
    kept.unshift(msg);
  }

  // Never start the kept window with orphan `tool` messages whose `assistant` call was compacted away.
  // IMPORTANT: Do NOT shift `assistant` messages here — during a long autonomous turn with a single initial `user` message,
  // shifting `assistant` would wipe out 100% of `kept` and cause total step-by-step amnesia!
  while (kept.length > 0 && kept[0]!.role === 'tool') {
    kept.shift();
    dropped++;
  }
  // Ensure every assistant tool_call in `kept` has its matching tool result (even if an earlier turn crashed or aborted mid-batch),
  // and drop any orphan `tool` message whose assistant call is absent.
  const validCallIds = new Set<string>();
  const presentToolIds = new Set<string>();
  for (const m of kept) {
    if (m.role === 'assistant' && m.toolCalls) {
      for (const tc of m.toolCalls) validCallIds.add(tc.id);
    } else if (m.role === 'tool' && m.toolCallId) {
      presentToolIds.add(m.toolCallId);
    }
  }
  const filtered = kept.filter((m) => m.role !== 'tool' || validCallIds.has(m.toolCallId));
  const sanitized: ChatMessage[] = [];
  for (let i = 0; i < filtered.length; i++) {
    const m = filtered[i]!;
    sanitized.push(m);
    if (m.role === 'assistant' && m.toolCalls?.length) {
      const missingCalls = m.toolCalls.filter((tc) => !presentToolIds.has(tc.id));
      if (missingCalls.length > 0) {
        // Advance past any existing tool messages belonging to this assistant turn first, then append synthetic results
        while (i + 1 < filtered.length && filtered[i + 1]!.role === 'tool') {
          i++;
          sanitized.push(filtered[i]!);
        }
        for (const mc of missingCalls) {
          presentToolIds.add(mc.id);
          sanitized.push({
            role: 'tool',
            toolCallId: mc.id,
            name: mc.name,
            content: 'ERROR\n(tool call interrupted before completion)',
          });
        }
      }
    }
  }

  const out = [...head];
  if (dropped > 0) {
    out.push({
      role: 'system',
      content: `(${dropped} older messages were compacted to stay inside the context window. Check Where the episode stands above or read_file if you need details; .git keeps checkpoints.)`,
    });
    // Ensure the non-system conversation always starts with a `user` turn anchor (required by Anthropic and prevents
    // models from thinking the conversation just started when the original kickoff user message was >N steps ago).
    if (sanitized.length === 0 || sanitized[0]!.role !== 'user') {
      let anchorText = '';
      for (let j = Math.min(dropped - 1, history.length - 1); j >= 0; j--) {
        const r = history[j];
        if (r && r.role === 'user' && !r.content.startsWith('[orchestrateur]')) {
          anchorText = r.content.slice(0, 2_500);
          break;
        }
      }
      const resumeNote = `[Contexte : ${dropped} étapes précédentes ont été compactées. Poursuis directement à partir des étapes récentes ci-dessous sans recommencer du début ni relire les fichiers déjà lus.]`;
      sanitized.unshift({
        role: 'user',
        content: anchorText ? `${anchorText}\n\n${resumeNote}` : resumeNote,
      });
    }
  }
  out.push(...sanitized);
  return out;
}

function toChatMessage(
  row: MessageRow,
  payload: any,
  content: string,
  projectRoot: string,
  imageBudget: ImageBudget,
  age = 0,
): ChatMessage {
  if (row.role === 'tool') {
    return { role: 'tool', toolCallId: String(payload?.toolCallId ?? ''), name: String(payload?.name ?? 'tool'), content };
  }
  if (row.role === 'assistant') {
    return { role: 'assistant', content, toolCalls: compactToolCalls(payload?.toolCalls, age) };
  }
  if (row.role === 'system') return { role: 'system', content };
  const { images, skippedDuplicate } = imagesFromPayload(payload, projectRoot, imageBudget);
  const finalContent =
    skippedDuplicate > 0 && images.length === 0
      ? `${content}\n(fichier(s) image mis à jour sur disque et attachés uniquement au message le plus récent)`
      : content;
  return { role: 'user', content: finalContent, images };
}

/** The text a tool result is stored as: what the model reads on the next turn. */
export function toolMessageContent(result: { ok: boolean; summary: string; artifacts?: { path: string; kind: string }[] }): string {
  const arts = (result.artifacts ?? []).filter((a) => a.kind !== 'text');
  const suffix = arts.length ? `\n[files: ${arts.map((a) => `${a.path} (${a.kind})`).join(', ')}]` : '';
  return `${result.ok ? 'ok' : 'ERROR'}\n${result.summary}${suffix}`.slice(0, 12_000);
}
