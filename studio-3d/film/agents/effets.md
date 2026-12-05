# Guide des effets — étape 8 : les effets (effets.json)

Le film a ses visages (étape 7). Le script liste par plan les `vfx` qui vivent dans l'image (fumée, vapeur…), les `fx` qui
frappent l'image (punch, flash…) et, pour un insert, ce que l'écran montre (`insert.show`). `film_vfx` règle chacun dans le
plateau (`vfx.json`) et le lecteur les dessine, image par image (rien ne dépend de l'horloge : le rendu Modal et l'aperçu
donnent la même image) :

**Particules** (`vfx: [{ kind, where }]`) : `smoke`, `exhale` (bouffée courte de la bouche), `steam` (monte d'une tasse
ou d'une casserole), `fire`, `sparks`, `dust`, `rain`, `snow` (autour de la caméra), `trail` (traînée derrière une main).
`where` est lu en français : « bouche du père », « main droite de Mathis », « tasse de tisane », « feu de camp »…
→ une **ancre** : un personnage et un os (bouche, tête, main, pied, torse), ou une pièce du plateau, ou, à défaut, l'air
autour des personnages.

**Effets d'image** (`fx: [{ kind }]`), posés au début du plan :
| effet | durée |
|---|---|
| `punch` | ~8 images : un coup de zoom qui retombe |
| `zoom_punch` | ~10 images : plus fort |
| `flash` | ~8 images : blanc qui s'éteint |
| `shake` | ~12 images : l'image tremble |
| `glitch`, `chromatic` | 6 et 8 images : tranches décalées, couleurs qui se séparent |
| `vignette_pulse` | tout le plan : 3 pulsations de bords noirs |
| `blackout` | les ~10 dernières images : noir |
| `freeze` | l'image du milieu tenue jusqu'à la fin du plan |

**Écrans** (`insert: { kind: screen|phone|object, show }`) : une interface dessinée sur la pièce (l'écran PC, le terminal), dans
la main de celui qui tient le téléphone (s'il n'y a pas de téléphone dans le plateau), ou plein cadre à défaut.
Mise en page choisie dans `show` par mots-clés (et **Jev** quand il est sûr) : `call` (appel), `chat`, `stream` (live avec
compteur), `social_video` (TikTok : un compteur « 12 k → 2,4 M » monte), `payment`, `message`, `notification`, `text`.
Les citations « … » sont gardées telles quelles. Accent : rouge pour refus/erreur, vert pour badge/modérateur/validé.

## Ce que dit film_vfx

```
screen S10: payment on « terminal_de_paiement » (object, #e5383b) « terminal de paiement » · « écran rouge PAIEMENT REFUSÉ »
screen S5: call on the phone in the hand of character-… (phone, #2ecc71) « appel Patron 02:14 »
steam S21: on « tasse_de_tisane » (top), frames 0–54
flash S10: frames 42–49
- S3: no screen to draw on in chambre — the interface fills the frame
```
- `on the whole frame` / `the interface fills the frame` : pas de pièce où dessiner. Souvent le bon repli, mais si le plateau a
  un écran sous un autre nom, dis-le avec `screen.piece`.
- Les effets de début de plan ne sont pas sur les images du milieu de `out/vfx-shots.png`. Pour les voir :
  `node film/vfx.mjs <slug> --frames S10+1,S18+3` (le plan, + n images après son début) → `out/vfx-frames/`.

## Le fichier

`effets.json` (write_file) remplace, plan par plan, ce que le script disait :

```json
{
  "shots": {
    "S10": { "screen": { "layout": "payment", "lines": ["PAIEMENT REFUSÉ", "Carte non acceptée"], "accent": "red" } },
    "S3":  { "fx": [{ "kind": "glitch" }, { "kind": "flash" }] },
    "S6":  { "vfx": [{ "kind": "steam", "where": "tasse sur le bureau" }] },
    "S5":  { "screen": false }
  }
}
```

| clé | valeurs |
|---|---|
| `screen` | `{ layout, lines, accent, piece }` (chaque clé facultative, fusionnée avec le choix automatique) ; `false` = pas d'écran |
| `screen.layout` | `call`, `chat`, `stream`, `social_video`, `payment`, `message`, `notification`, `text` |
| `screen.lines` | liste de textes (français, accents) ; une citation « … » est mise en avant |
| `screen.accent` | `#rrggbb` ou `red`, `green`, `blue`, `purple`, `pink`, `orange`, `yellow`, `gray` |
| `screen.piece` | nom exact d'une pièce du plateau où dessiner |
| `fx` | liste de `{ kind }` parmi les effets d'image : **remplace** ceux du script |
| `vfx` | liste de `{ kind, where }` : **remplace** ceux du script |
| `why` | pourquoi |

## Règles

- Un effet d'image est un choix de rythme : un par plan au plus, sinon ils se mangent. Ne rajoute pas de `shake` sur un plan calme.
- Pas de `rain` ni de `snow` dans un intérieur sans fenêtre : ils tombent dans la pièce.
- Les textes d'écran sont lisibles de loin : 2 ou 3 lignes courtes, pas un paragraphe.
- Un `where` précis (« tasse de tisane ») vaut mieux que « à gauche » : il est cherché dans les noms de pièces.
