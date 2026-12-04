# Le studio, étape par étape

**Dans la page web** (`docker compose up -d`, puis `http://127.0.0.1:3030`) : « ＋ Nouveau », l'ID vidéo :8005 et le
format ; la source est importée à la création, l'agent écrit et vérifie le script. Chaque projet montre ses étapes
(faites, à refaire, la suivante) dans la liste et en haut de la conversation. Les mêmes outils existent par MCP
(`studio_create_project`, `film_*`) pour un agent externe.

**À la main** : les commandes ci-dessous, sur `studio-3d/episodes/<slug>/`.

Un épisode = un dossier `studio-3d/episodes/<slug>/` (non versionné) et son registre `studio.json` : chaque étape y note
quand elle a tourné, ce qu'elle a écrit et l'empreinte de ce qu'elle a lu. Relancer une étape rend les suivantes
« périmées », on reprend donc toujours là où on s'est arrêté.

| # | étape | commande | écrit |
|---|---|---|---|
| 1a | source :8005 (voix générée et minutée si absente) | `node film/source.mjs <slug> --video <id>` | `source.json`, `voice.mp3` |
| 1b | script de tournage (agent `agents/realisateur.md`, puis vérification) | `node film/script.mjs <slug>` | `tournage.json` → `shots.json` |
| 2 | décors CozyClay par son MCP (agent `agents/decorateur.md`, puis construction) | `node film/cozy.mjs <slug>` | `plateau.json` → `<slug>.cclayproject`, `cozy.json` |
| 3 | mouvements (CozyClay ouvert) | à venir | |
| 4 | distribution VRM (taille, corpulence) | à venir | |
| 5 | habillage + trous visuels | `dressing/` | |
| 6 | caméra et mouvements adaptés | `dressing/` | |
| 7 | visage, émotions, bouche | à venir | |
| 8 | effets et bruitages | à venir | |
| 9 | rendu, montage, mixage | `modal_t4_render.py` | |

`source.json` : le texte (avec ses indications de voix), les mots minutés `{ i, w, start, end, para, cue }`, les temps
forts (un par paragraphe) et la personne du narrateur.

`tournage.json` : la distribution (âge, taille en mètres, corpulence, allure), les lieux (lumière, ciel, tout ce que le
décor doit contenir), et les plans coupés sur les mots (`fromWord`), chacun avec son cadre, son mouvement, sa transition,
ce qu'on voit, ce que fait chaque corps et chaque main, chaque visage, les sons, les effets. Le vérificateur applique les
règles de rythme du studio What If (`src/tools/plan-shots.ts`) et écrit `shots.json` avec le minutage de chaque plan.

`plateau.json` : pour chaque lieu, la pièce (`room`) ou le sol (`ground`), les objets du décor (nom, élément du `set`
qu'ils construisent, centre au sol, taille réelle, hauteur, orientation, couleur) et la place de chaque personnage.
`film/cozy.mjs` le vérifie contre le script, puis le construit **par le serveur MCP de CozyClay** (sans éditeur, sur son
propre port 5199 : un éditeur ouvert sur 5184 n'est jamais touché) : une scène par lieu, chaque plan cadré par
`frame_shot` (ramené dans la pièce si CozyClay le met derrière un mur, focale élargie d'autant). Il ajoute ensuite ce que
le MCP ne sait pas écrire : la taille de chaque personnage (taille ÷ 1,7524 m, la figure de CozyClay à l'échelle 1) et
les plans minutés sur la voix (24 i/s, les plans d'un lieu bout à bout ; `cozy.json` dit où chaque plan tombe dans
l'épisode). CozyClay est cherché dans `~/Musique/2d/CozyClay` (`COZYCLAY_DIR`, monté en lecture seule dans le Docker).

Pour **regarder** l'étape 2 sans ouvrir CozyClay : `node film/cozy-preview.mjs <slug>` → `out/cozy-preview.png`, chaque
plan vu par sa caméra (décor en boîtes, personnages en capsules à leur taille, assis s'ils ont un `on`, un nez rouge
du côté où ils regardent) et le plan de chaque lieu vu de dessus avec les caméras. Les caméras sont gardées dans la
pièce et en vue dégagée (avancées devant un meuble qui gêne, focale élargie d'autant ; signalé quand il faudrait
s'approcher à moins de 60 % : c'est le décor qu'il faut changer).
