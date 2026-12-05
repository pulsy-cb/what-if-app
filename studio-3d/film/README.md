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
| 2 | décors construits, éclairés et cadrés dans l'éditeur CozyClay (agent `agents/decorateur.md`) | `node film/cozy.mjs <slug>` | `plateau.json` → `<slug>.cclayproject`, `cozy.json`, `out/cozy-plan.png`, `out/cozy-shots.png` |
| 3 | le jeu : mouvements par le moteur de CozyClay (agent `agents/acteur.md`) | `node film/motion.mjs <slug>` | `jeu.json` → mouvement dans le projet, `motion.json`, `out/motion-shots.png` |
| 4 | distribution VRM : bibliothèque, service VRoid ou recette, à la taille du script (agent `agents/casting.md`) | `node film/casting.mjs <slug>` | `casting.json` → `vrm/*.vrm`, `cast.json`, `out/casting.png` |
| 5 | habillage : vrais modèles à la place des blocs, VRM qui jouent le jeu, lumière de la scène (agent `agents/habilleur.md`) | `node film/dress.mjs <slug>` | `habillage.json` → `dressed/<lieu>.json`, `dressed/<lieu>.preview.json`, `dress.json`, `out/dress-shots.png` |
| 6 | caméra : chaque plan recadré sur le décor habillé (taille, côté, angle, mouvement du script), jamais dans un objet, Jev relit chaque image (agent `agents/cadreur.md`) | `node film/camera.mjs <slug>` | `cadrage.json` → `camera.json`, `out/camera-shots.png` |
| 7 | visages : émotions, bouche quand le personnage parle, clignements, regards (agent `agents/visage.md`) | `node film/face.mjs <slug>` | `visage.json` → `face.json`, `out/face-shots.png` |
| 8 | effets visuels : particules, effets de montage, contenu des écrans et téléphones (agent `agents/effets.md`) | `node film/vfx.mjs <slug>` | `effets.json` → `vfx.json`, `out/vfx-shots.png` |
| 9 | son : bruitages, ambiances, musique (bibliothèque partagée, Jev choisit, ElevenLabs quand rien ne va, plafonné) mixés sous la voix à -14 LUFS (agent `agents/bruiteur.md`) | `node film/sound.mjs <slug>` | `son.json` → `sound.json`, `out/mix.wav`, `out/mix.mp3` |
| 10 | rendu : chaque plan image par image sur des T4 Modal en parallèle, montage dans l'ordre du script (fondus), le mix dessous | `node film/render.mjs <slug>` | `render.json`, `out/<slug>.mp4` |

Les étapes 6 à 10 jouent le film assemblé (`film/assemble.mjs` : `cut/<lieu>.json` = l'habillage + les couches caméra,
visages, effets) dans `dressing/play.html`. Tout rendu de plus de ~45 s part sur Modal (`modal_t4_render.py`, modes
`dressing-stills` et `film-clips`), en logiciel ici seulement en repli (`FILM_PICTURES=local`, `FILM_RENDER=local`).
Jev (TypeSafe, `TYPE_SAFE_API_KEY`) donne des jugements typés rapides et peu chers là où une règle ne suffit pas : choix
d'un son, d'un modèle de décor par son titre, relecture des images ; `FILM_JEV=off` l'éteint (repli par règles).

`source.json` : le texte (avec ses indications de voix), les mots minutés `{ i, w, start, end, para, cue }`, les temps
forts (un par paragraphe) et la personne du narrateur.

`tournage.json` : la distribution (âge, taille en mètres, corpulence, allure), les lieux (lumière, ciel, tout ce que le
décor doit contenir), et les plans coupés sur les mots (`fromWord`), chacun avec son cadre, son mouvement, sa transition,
ce qu'on voit, ce que fait chaque corps et chaque main, chaque visage, les sons, les effets. Le vérificateur applique les
règles de rythme du studio What If (`src/tools/plan-shots.ts`) et écrit `shots.json` avec le minutage de chaque plan.

`plateau.json` : pour chaque lieu, la pièce (`room`) ou le sol (`ground`), les objets du décor (nom, élément du `set`
qu'ils construisent, centre au sol, taille réelle, hauteur, orientation, couleur) et la place de chaque personnage.
`film/cozy.mjs` le vérifie contre le script, puis le construit **dans l'éditeur de CozyClay, sans écran**
(`film/cozy-editor.mjs` : l'éditeur compilé une fois dans `studio-3d/.cozy-editor/`, ouvert dans Chromium/SwiftShader,
relié au serveur MCP de CozyClay sur son propre port 5199 : un éditeur ouvert sur 5184 n'est jamais touché). Une scène
par lieu, fermée et éclairée par `film/atmosphere.mjs` : plafond, dehors derrière les fenêtres, sol jusqu'à l'horizon et
entourage selon le lieu (ville, banlieue, parc, forêt, parking, plage, campagne), lumière de l'heure (la clé par la
fenêtre, ciel, brume), lampes / écrans / néons du décor en vraies lumières. Chaque plan est créé dans la timeline de
l'éditeur à sa durée (24 i/s, les plans d'un lieu bout à bout ; `cozy.json` dit où chaque plan tombe dans l'épisode),
cadré par `frame_shot` puis gardé dans la pièce et en vue dégagée, et posé par `shot.frame` exact ; chaque personnage à sa
taille (taille ÷ 1,7524 m). Puis une photo de chaque plan par l'éditeur (`out/cozy/S#.png`, planche `out/cozy-shots.png`,
plans vus de dessus `out/cozy-plan.png`) et ce que CozyClay y mesure (qui est caché par quoi, hors champ). CozyClay est cherché dans `~/Musique/2d/CozyClay` (`COZYCLAY_DIR`, monté en lecture seule dans le Docker).

Étape 3 : `jeu.json` dit ce que fait chacun, plan par plan (`"S21+8"`), dans la langue du moteur de mouvement de CozyClay
(lowvis : marcher, s'asseoir, mains, prendre, regarder…), les choses par leur nom au décor ; qui est assis au plateau
commence assis. `film/motion.mjs` rouvre le projet dans l'éditeur (par le pont hôte que CozyClay documente,
`window.cozyclayHost.projectFiles`), compile chaque lieu (`motion_compile` : mesures et planches), l'installe
(`motion_install`), sauvegarde, et photographie le milieu de chaque plan (`out/motion-shots.png`). Relancer l'étape 2
remet le jeu à refaire.

Étape 4 : `casting.json` donne à chaque personnage un VRM — de la bibliothèque (`data/characters`, son `catalog.json`), du
service VRoid Character Studio (`VROID_STUDIO_URL`, :8787) par son id, ou une recette que le service construit.
`film/casting.mjs` les copie dans `vrm/`, mesure la stature (les yeux × 1,07 : les cheveux ne comptent pas), refait un
VRM de recette au `heightScale` qui donne la taille du script, note l'échelle qui reste pour l'habillage (`cast.json`)
et rend la rangée `out/casting.png` (three-vrm, chacun à sa taille devant une toise, le pointillé = la taille voulue).

Étape 5 : CozyClay dessine tout en argile (un VRM importé y perd ses matériaux) et son moteur de jeu ne joue que sur son
X Bot. Le film habillé se fait donc hors de l'éditeur, avec la couche `dressing/` : chaque lieu du projet est relu
(décor, prises, plans, lumière), chaque bloc devient un modèle Polyfork / Poly Pizza (choisi par `habillage.json`, sinon
le meilleur sous 45 % de déformation), chaque personnage CozyClay le VRM de son rôle (`cast.json`, à son échelle) qui
joue la prise transposée sur ses os (three-vrm : cheveux et vêtements à ressorts). `film/dress.mjs` sert ensuite les
aperçus à `dressing/play.html` (le format du film, 9:16 compris) et photographie chaque plan à son milieu :
`out/dress-shots.png`. Un lieu dont le décor et les choix n'ont pas changé n'est pas rhabillé.
`node dressing/play.mjs episodes/<slug>/dressed/*.preview.json --characters episodes/<slug>/vrm` le joue dans un navigateur.

Pour une vue rapide de l'étape 2 sans l'éditeur : `node film/cozy-preview.mjs <slug>` → `out/cozy-preview.png`, chaque
plan vu par sa caméra (décor en boîtes, personnages en capsules à leur taille, assis s'ils ont un `on`, un nez rouge
du côté où ils regardent) et le plan de chaque lieu vu de dessus avec les caméras. Les caméras sont gardées dans la
pièce et en vue dégagée (avancées devant un meuble qui gêne, focale élargie d'autant ; signalé quand il faudrait
s'approcher à moins de 60 % : c'est le décor qu'il faut changer).
