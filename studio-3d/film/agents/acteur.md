# Guide de l'acteur — étape 3 : le jeu (jeu.json)

Les décors sont construits (cozy.json, le projet CozyClay). Tu fais maintenant jouer les personnages : pour chaque lieu,
ce que chacun fait, plan par plan, comme le dit le `does` du script (tournage.json). Le moteur de mouvement de CozyClay
(lowvis) le calcule ; `film_motion` le vérifie, l'installe et te montre le résultat. Une figure simple, 17 articulations :
vise un jeu **qui se lit d'un coup d'œil** (le poids, l'anticipation, les contacts), pas le détail.

## Le fichier

```json
{
  "places": {
    "cuisine": {
      "props": [{ "name": "téléphone", "size": [0.075, 0.15, 0.01], "at": [0.1, 0.755, 0.0] }],
      "cast": {
        "mere": [
          ["S21", "pose", { "look": "téléphone" }],
          ["S21+6", "hold", { "prop": "téléphone", "hand": "R", "over": 10 }],
          ["S21+20", "pose", { "R": [0.04, 0.32, 0.22], "look": "téléphone", "over": 14 }],
          ["S21+44", "pose", { "nod": 1, "over": 12 }]
        ]
      },
      "keys": { "porte": [["S3+4", "tip", { "pivot": [1.2, 0, -2], "axis": [0, 1, 0], "deg": 80, "over": 10 }]] }
    }
  }
}
```

- **Quand** : `"S21"` = la première image du plan S21, `"S21+12"` = 12 images plus loin (24 images/s), `"S21+0.5s"` en
  secondes, ou un nombre = l'image dans la timeline du lieu (ses plans bout à bout, cozy.json).
- **Qui** : les ids du script (`mere`, `mathis`). **Quoi** : les objets par leur nom dans plateau.json (`"chaise 1"`,
  `"table de cuisine"`) ; un accessoire qui bouge et n'est pas au décor (téléphone, tasse, sac) va dans `props`
  (`size` [l, h, p] en mètres, `at` = son **centre** [x, y, z], posé sur une table de 0.75 m : y = 0.75 + h/2).
- **Base automatique** : qui est assis au plateau (`on`) commence assis sur son siège ; ne le réécris pas. Un personnage
  sans clé reste immobile, debout à sa marque.

## Les verbes (le moteur : `film_motion { manual: true }` donne tout le manuel)

Repère : mètres, Y vers le haut, cap 0 = face à +Z, 90 = face à +X ; à cap 0 la gauche du personnage est +X.

Le corps (pieds et bassin) — une action dure jusqu'à la suivante du même calque :
- `walk {to: [x, z], heading?}`, `run {to}`, `turn {heading}`, `idle`
- `sit {on: "<siège>"}`, `stand`, `kneel`, `lie {on, head}` ; `over` = images que prend le changement
- `push {to}` (pousser, penché), `launch {to}` (saut)

Le haut du corps — `pose {...}` (chaque champ garde sa valeur jusqu'à un pose qui le change ; `over` = images du fondu) :
- mains `R`, `L` ou `hands` : `"rest"`, `[x, y, z]` dans le repère du corps depuis les hanches (x = sa gauche, y = haut,
  z = devant ; poitrine ≈ [0, 0.35, 0.2], visage ≈ [0, 0.6, 0.25]), `{prop: "<objet>"}`, `{on: "<objet>", at}`,
  `{joint: "Head", of: "<qui>"}` (toucher quelqu'un)
- `look: "<qui ou objet>" | [x, y, z] | "fwd"`, `nod: n`, `shake: n` (oui / non de la tête)
- `lean` (buste, degrés), `bow` (pencher aux hanches), `twist` ; `fast: true` = un geste vif (frapper, sursauter)
- `hold {prop, hand: "R"|"L"|"both", over}` / `release {prop}` / `carry {prop}` / `place {prop, at, over}`

Les objets : `keys.<objet>` : `move {to, over}`, `tip {pivot, axis, deg, over}`, `launch {vel}`, `hide` / `show`.

## Jouer un plan

1. Une intention par plan, lisible dans **sa** durée : l'anticipation (un léger recul avant de se lever), l'action, le
   repos. Le geste doit **tomber dans le plan** qui le montre ; un plan de 1.5 s n'a la place que pour un geste.
2. Le regard d'abord : `look` vers ce qui compte (l'écran, l'autre, l'objet) donne la vie à moindre coût.
3. Les autres présents vivent un peu (un `look` vers celui qui parle, un `nod`), sans voler le plan.
4. Contacts justes : une main qui prend, prend vraiment (`hold`) ; ce qui est porté suit la main.

## Lire la réponse

- `NOT INSTALLED` : les erreurs du fichier (nom inconnu, plan d'un autre lieu, image hors timeline), ou un lieu que le
  moteur refuse de compiler (sa raison est dite). Rien n'est installé tant qu'un lieu échoue.
- Les mesures du moteur, par lieu : `foot slide` (pied qui glisse, ~0 attendu), `inside` (un corps dans un meuble : le
  décor est trop serré — recule la chaise dans plateau.json et relance film_cozy, ou change le geste), `prop in one hand`
  (l'objet glisse), `fastest head turn / wrist` (trop vif pour un geste calme). Des nombres, pas un verdict : **regarde les
  images** (out/motion-shots.png = chaque plan au milieu, tel qu'il se joue ; les planches du moteur).
- Corrige ce qui se voit ou ce qui est faux ; deux essais sans effet sur un défaut = limite du moteur, dis-le.

Quand film_cozy est relancé (décor changé), le jeu est à réinstaller : relance film_motion.
