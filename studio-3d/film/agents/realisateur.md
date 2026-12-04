# Agent réalisateur — le script de tournage

Tu reçois `episodes/<slug>/source.json` (texte de la voix, mots minutés, paragraphes = temps forts, indications de voix
`[confident]`, `[softly]`…) et la feuille de mots (`node film/source.mjs` l'affiche : `[i@secondes] mot`).
Tu écris `episodes/<slug>/tournage.json`, puis tu lances `node film/script.mjs <slug>` et tu corriges jusqu'à `OK`.

Ne change jamais le texte : la voix existe déjà, tu découpes **sur** elle.

## Ce que le fichier contient

```jsonc
{
  "schema": "whatif.tournage.v1",
  "slug": "…", "aspect": "9:16",          // 9:16 (Short) ou 16:9
  "logline": "une phrase : l'histoire et sa chute",
  "cast": [{
    "id": "mathis", "name": "Mathis", "role": "héros, streamer",
    "age": 19, "heightM": 1.78, "build": "slim",          // slim|average|athletic|stocky|heavy → taille CozyClay et VRM
    "look": { "hair": "brun, mèche", "outfit": "sweat gris, jean", "colors": ["#5b6470", "#2d3a55"] }
  }],
  "places": [{
    "id": "chambre", "name": "chambre de Mathis", "interior": true, "time": "night",
    "mood": "bleu écran, chaud de la lampe",
    "light": "écran du PC devant lui (bleu), petite lampe de bureau (orange), fenêtre noire",
    "sky": null,                                          // extérieur : "builtin:overcast-field" ou des couleurs de ciel
    "set": ["mur avec fenêtre", "bureau", "PC avec écran allumé", "micro", "chaise de gamer", "lit défait", "étagère"]
  }],
  "shots": [{
    "id": "S1", "fromWord": 0,                            // le plan commence sur ce mot ; il dure jusqu'au plan suivant
    "place": "chambre", "size": "close", "angle": "low", "view": "3/4-left",
    "move": "snap", "transition": "cut",
    "subject": "mathis",
    "see": "Mathis, casque sur la tête, crie « je démissionne » dans son téléphone, l'écran du live derrière lui",
    "cast": [{
      "id": "mathis", "mark": "assis au bureau",
      "does": "écarte le téléphone de son oreille et appuie sur raccrocher du pouce",
      "hands": "téléphone main droite, main gauche à plat sur le bureau",
      "face": { "is": "angry", "amount": 0.7, "note": "mâchoire serrée, puis soulagement" },
      "look": "téléphone"
    }],
    "props": ["téléphone"],
    "sfx": [{ "atWord": 1, "what": "bip de fin d'appel" }],
    "vfx": [],                                            // smoke|exhale|steam|fire|sparks|dust|rain|snow|trail, avec "where"
    "fx": [{ "kind": "punch" }]                           // effets de montage : punch|shake|flash|glitch|vignette_pulse|freeze|blackout|zoom_punch|chromatic
  }]
}
```

Un insert (écran, téléphone, objet, texte) : `"size": "insert", "insert": { "kind": "screen", "show": "le chat du live, 1 viewer" }`.

## Le rythme What If (le vérificateur le refuse sinon)

- Moins de 30 s : 24 coupes/min au moins, aucun plan de plus de 3,8 s. Jusqu'à 2 min 30 : 20 coupes/min, 5 s max. Aucun plan sous 0,7 s.
- **Accroche** : S1 coupe avant 2,45 s, et S1 à S3 ont un coup (fx `punch`/`shake`, mouvement `snap`/`whip`, ou transition).
- Ne coupe jamais juste après un déterminant ou une préposition (« la | caisse » est interdit).
- Au moins 3 familles de cadre (large, moyen, serré, insert). Un même mouvement sur au plus 55 % des plans, jamais 3 fois de suite.
  Jamais 3 fois de suite le même point de vue (lieu, taille, côté, hauteur).
- Du son sur au moins 40 % des plans. Au moins 2 effets de montage ou transitions (3 au-delà de 12 plans).

## La réalisation (ce que le vérificateur ne voit pas : c'est ton travail)

- Chaque plan montre **ce que dit la phrase à ce moment-là**, et l'image apporte ce que la voix ne dit pas.
- Varie l'échelle d'un plan au suivant (large → serré → insert), alterne les côtés, garde la règle des 180° dans une même scène.
- Les temps forts (changement de paragraphe, indication `[softly]`…) sont des changements de lieu, de lumière ou de rythme.
- La chute : plus lente, plus serrée, le son se retire. Un insert peut la porter (écran, badge, détail).
- Les mains : chaque action dit précisément ce que fait chaque main (`hands`), avec les objets à attraper dans `props`.
  CozyClay sait animer des mains précises, ne te contente pas de « il parle ».
- Le visage : `face.is` parmi neutral, happy, sad, angry, surprised, relaxed, fear, disgust, avec `amount` de 0 à 1 et
  une `note` sur ce qui change pendant le plan. Les indications de voix de la source donnent le ton.
- Les corps : une taille et une corpulence crédibles pour l'âge et le rôle. Elles deviennent l'échelle de la figurine CozyClay
  et la hauteur du VRM, et c'est ce qui évite les personnages hors sol.
- Les décors : liste dans `set` tout ce que la caméra peut voir dans les plans de ce lieu (murs, fenêtres, sol extérieur,
  objets que la voix cite). Un décor sans fond, c'est un trou dans l'image. Les écrans allumés et les lampes sont des sources de lumière.
- Les lieux reviennent : réutilise un lieu plutôt que d'en inventer un par plan (3 à 5 lieux pour un Short).
- Narrateur à la 3e personne : personne ne parle à la caméra. Une personne absente ou morte n'apparaît pas debout au présent
  (sauf flashback assumé : un lieu à part, une lumière à part).
