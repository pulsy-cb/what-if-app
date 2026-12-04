---
name: whatif-studio
description: >-
  What If Studio 3D: turn a :8005 video id into a film episode (voice cut into shots, played in CozyClay, dressed with
  VRM characters and real sets, rendered). Use it whenever the user asks to create, continue or check a What If 3D
  episode from a :8005 video id, through the whatif-studio MCP server.
---

# What If Studio 3D — par MCP

Un projet = un épisode. Les mêmes outils que l'agent du studio (page web `http://127.0.0.1:3030`) ; chaque appel est
journalisé dans le fil « MCP · journal » du projet.

1. `studio_create_project { name, video, aspect: "9:16" | "16:9" }` — crée le projet et importe tout de suite la source
   :8005 (texte choisi, voix, minutage de chaque mot — la voix manquante y est générée, Léa ou Hugo selon le texte, puis minutée) ; la réponse contient la feuille de mots `[index@secondes] mot`.
2. Écris `tournage.json` avec `write_file { project, path: "tournage.json", content }` selon le guide du réalisateur
   (`studio-3d/film/agents/realisateur.md` : distribution avec taille et corpulence, lieux avec tout ce que le décor
   contient, plans coupés sur les mots avec cadre, mouvement, gestes des mains, visages, sons, effets).
3. `film_check_script { project }` — corrige jusqu'à `OK` (rythme What If : accroche < 2,45 s, variété des cadres et
   des mouvements, pas de coupe après « le / la / un », du son sur 40 % des plans).
4. Écris `plateau.json` (`write_file`) selon le guide du décorateur (`studio-3d/film/agents/decorateur.md` : pour
   chaque lieu la pièce ou le sol, chaque objet du décor avec sa taille réelle et l'élément du `set` qu'il construit,
   la place de chaque personnage), puis `film_cozy { project }` — corrige jusqu'à `OK` ; le projet CozyClay
   `<projet>.cclayproject` est construit dans l'éditeur CozyClay (plafonds, entourage, lumières, ambiance), chaque plan
   cadré et minuté ; regarde `out/cozy-plan.png` et `out/cozy-shots.png`.
5. Écris `jeu.json` selon le guide de l'acteur (`studio-3d/film/agents/acteur.md` : ce que fait chacun, plan par plan),
   puis `film_motion { project }` (`{ manual: true }` = le manuel du moteur) — corrige jusqu'à `OK` et un jeu qui se lit
   dans `out/motion-shots.png`.
6. Écris `casting.json` selon le guide du directeur de casting (`studio-3d/film/agents/casting.md` : un VRM par
   personnage — bibliothèque, service VRoid, ou recette), puis `film_cast { project }` (`{ library: true }` la
   bibliothèque, `{ catalog: {...} }` les pièces du service) — regarde `out/casting.png`.
7. `film_dress { project }` habille chaque lieu (vrais modèles, VRM qui jouent) — regarde `out/dress-shots.png`, puis
   écris `habillage.json` selon le guide de l'habilleur (`studio-3d/film/agents/habilleur.md` : un modèle pour une
   pièce restée en bloc, des mots pour la chercher ; `{ candidates: { place, piece } }` les modèles possibles) et relance.
8. `film_status { project }` / `studio_projects` — où en est chaque épisode (étapes faites, à refaire, suivante).

Ne réécris jamais le texte de la voix. Les étapes suivantes (caméra,
visages, son, rendu) arrivent dans le studio une par une.
