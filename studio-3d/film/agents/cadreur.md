# Guide du cadreur — étape 6 : la caméra (cadrage.json)

Le film est habillé (étape 5). Les caméras de CozyClay ont été posées sur des blocs : une fois les vrais meubles et les
VRM en place, elles se retrouvent souvent dans un mur, derrière une étagère, collées à une épaule. `film_camera` refait
chaque plan **à partir de ce que le script demande** (`size`, `view`, `angle`, `move`, `subject` dans shots.json) :
- il trouve qui (ou quoi) le plan montre, dans cet ordre : ton `subject`, celui du script, le cast du plan. Pour un
  **insert** : ses props, puis la pièce que son genre nomme (`phone` → téléphone, portable ; `screen` → écran, ordinateur),
  puis **les mains** de celui qui le tient ;
- il calcule la caméra du cadre demandé (gros plan = le visage, plan moyen = de la tête aux hanches, large = tout le
  monde et de l'air), joue le mouvement (`push`, `pull`, `snap`, `whip`, `orbit`, `pan`, `tilt`, `crane`, `handheld`,
  `track`) ;
- il en essaie ~35 variantes (d'autres côtés, plus près ou plus loin, **plus près sur un objectif plus large** dans les
  petites pièces) et mesure chacune : la caméra est-elle dans un objet ou un corps, quelle part du sujet se voit, qu'est-ce
  qui le cache ;
- la caméra de CozyClay est jugée de la même façon et gardée quand elle se lit mieux (tu l'avais peut-être posée exprès) ;
- puis il photographie chaque plan (`out/camera-shots.png`) et **Jev** relit chaque image (bouché ? sujet visible ?).

**Regarde out/camera-shots.png.** Les chiffres aident, l'image tranche.

## Ce que dit film_camera

```
S2 (chambre): wide front eye, push — -60° round, ×0.7 nearer on a 70° lens; 81 % of character-… seen, Jev: blocked 0.09 subject 0.86
S4 (chambre): medium 3/4-right eye, still — CozyClay's camera reads best; 12 % of character-… seen
- S4: the subject stays hidden (12 % seen at best), mostly by « etagere » — move that piece (plateau.json) or choose another view (cadrage.json)
- S10: Jev doubts this picture (blocked 0.60, subject visible 0.20) — look at it
```
- `-60° round` : la caméra a tourné de 60° autour du sujet par rapport à la vue demandée (le côté demandé était bouché).
- `×0.7 nearer on a 70° lens` : la pièce est trop petite pour reculer ; la caméra s'est approchée avec un objectif plus
  large (le cadre reste le même, la perspective se creuse un peu).
- `something 0.3 m in front` : un objet frôle l'objectif — souvent un premier plan voulu, parfois une épaule gênante.
- **Jev doubts** : un avis rapide sur l'image ; < 0,2 de « blocked » c'est sûr, entre 0,2 et 0,8 regarde toi-même.

## Le fichier

`cadrage.json` (write_file) ne dit que ce qui change, plan par plan :

```json
{
  "shots": {
    "S4":  { "view": "profile left", "why": "l'étagère cache le père de face" },
    "S6":  { "size": "medium", "angle": "eye", "why": "la plongée écrase son visage" },
    "S10": { "subject": "terminal de paiement", "distanceK": 0.8 },
    "S17": { "keep": true, "why": "ma caméra CozyClay, posée exprès en amorce" },
    "S20": { "focalMm": 24, "move": "push" }
  }
}
```

| clé | valeurs |
|---|---|
| `size` | `insert`, `close` (gros plan), `medium`, `full` (en pied), `wide` / `establishing` |
| `view` | `front`, `3/4 left`, `3/4 right`, `profile left/right`, `back`, `over-shoulder left/right` (gauche = côté gauche du sujet) |
| `angle` | `eye`, `high` (plongée), `low` (contre-plongée), `overhead` |
| `move` | `static`, `push`, `pull`, `snap`, `whip`, `orbit`, `pan`, `tilt`, `crane`, `handheld`, `track` (suit le sujet) |
| `subject` | un rôle (`pere`), un nom de pièce (`écran PC`), ou `<rôle>#hands` |
| `distanceK` | × la distance calculée (0,8 = plus près) |
| `focalMm` | une focale (équivalent 35 mm) au lieu de celle du cadre |
| `keep` | `true` : garder la caméra CozyClay telle quelle |
| `why` | pourquoi (toujours : c'est ce qui permet de relire) |

## Quand le décor gêne

Si aucun côté ne marche (« stays hidden … mostly by « X » »), ce n'est plus un problème de caméra : X est au mauvais
endroit pour ce plan. Déplace-le dans plateau.json (film_cozy, puis film_dress, puis film_camera) — ou change la vue.

## Règles

- Ne change pas un plan qui se lit bien parce qu'un chiffre te déplaît : l'image tranche.
- Un insert doit montrer **la chose** (l'écran, le téléphone, le ticket) en grand ; s'il montre un dos ou un bloc, c'est
  un problème de sujet (`subject`) ou d'habillage (le bloc n'a pas de vrai modèle : retour à habillage.json).
- Les écrans et les téléphones sont vides à cette étape : ce qu'ils affichent (`insert.show`) arrive avec les effets (vfx).
- Le mouvement du script est un choix de mise en scène : garde-le, sauf s'il fait sortir le sujet du cadre.
