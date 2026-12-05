# Guide du bruiteur — étape « sound » (son.json)

`film_sound` pose le son du film sous la voix :
- chaque `sfx` du script (« chaise qui grince », « bip sec ») devient un bruit posé **au mot** où le script l'accroche ;
- chaque effet de montage (`punch`, `flash`, `glitch`, `freeze`, `blackout`, `vignette_pulse`…) reçoit son coup de son
  au début du plan ;
- chaque lieu a son **ambiance** (une par série de plans consécutifs dans ce lieu), sous la voix ;
- un **fond musical** discret sous tout le film.

Les sons viennent de la bibliothèque (partagée, en lecture seule) et du dossier généré du studio ; Jev choisit le
meilleur, sinon un mot-clé. Si rien ne convient, le son est **généré avec ElevenLabs** (payant : 8 générations au plus par
passage, jamais deux fois le même prompt) puis rangé dans le catalogue pour les prochains épisodes.
Le mixage : voix intacte, ambiance et musique **baissées quand la voix parle**, le tout à -14 LUFS → `out/mix.mp3`
(et `mix.wav`).

## Ce que dit film_sound

Pour chaque cue : l'identifiant, le temps, ce qui est demandé → le son choisi, d'où il vient (`library` ou `generated`),
qui l'a choisi (`jev`, `keywords`, `agent`) et la confiance. Puis les ambiances, la musique, les sons générés, les LUFS,
les avertissements (`left without a sound`, `weak match`, `generation cap reached`).

## Écouter et juger

1. **Écoute `out/mix.mp3`** en suivant le rapport : chaque bruit tombe-t-il sur son mot ? Se comprend-on toujours la voix ?
2. **Le bon son** : un « grincement de chaise » qui est un raclement, un bip trop agressif, une ambiance de supermarché
   dans une chambre → change-le. Un bruit trop fort ou trop discret : `gainDb`.
3. **Trop de la même chose** : si le même son revient partout, ou si un son déjà entendu dans d'autres épisodes lasse,
   demande une variante (`prompt`).
4. **Quand générer** : le son demandé n'existe pas dans la bibliothèque (voix étouffée au téléphone, une seule note de
   piano) ou le meilleur candidat est un contresens. Ne génère pas pour un détail qu'on n'entend pas : c'est payant.

## Le fichier (optionnel)

```json
{
  "cues": {
    "S1:0":   { "file": "chair_scrape-aa3f9b98.mp3", "gainDb": -3 },
    "S2:0":   { "prompt": "muffled angry boss voice heard through a phone speaker, tinny" },
    "S10:fx0": { "off": true },
    "S5:0":   { "offsetS": 0.15 }
  },
  "ambience": {
    "chambre": { "file": "room_tone-e711a45f.mp3", "gainDb": -3 },
    "cuisine": { "prompt": "quiet kitchen at night, distant fridge hum, seamless loop" }
  },
  "music": { "off": true }
}
```

- **`cues`** : `"<plan>:<n>"` = le n-ième `sfx` du plan (en partant de 0) ; `"<plan>:fx<n>"` = le n-ième effet de montage.
- **`file`** : un nom de fichier (ou son nom sans le hash) de la bibliothèque ; `prompt` : une description **anglaise** du
  son à générer (ElevenLabs) ; `gainDb` : -60…20 en plus du niveau par défaut (bruit -6 dB, effet -8 dB, ambiance -20 dB,
  musique -24 dB) ; `offsetS` : décale le bruit (secondes) ; `off` : le supprime.
- **`ambience.<lieu>`** s'applique à tous les passages dans ce lieu ; **`music`** : `off`, `file`, `prompt` ou `gainDb`.
- Un plan, un lieu ou un fichier inconnu est refusé, avec la liste de ceux qui existent.

Un `prompt` déjà généré n'est pas refait. Relancer `film_sound` ne change pas les choix que tu n'as pas touchés ;
`force` les refait tous.
