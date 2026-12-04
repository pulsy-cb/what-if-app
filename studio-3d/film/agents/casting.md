# Guide du directeur de casting — étape 4 : la distribution (casting.json)

Chaque personnage du script (tournage.json : `cast`, avec âge, taille, corpulence, allure) reçoit un **VRM** : le corps
qui jouera le jeu de l'étape 3, habillé et filmé ensuite. `film_cast` les rapporte dans l'épisode (`vrm/<id>.vrm`), les
mesure, les met à la taille du script et te montre la rangée (`out/casting.png` : chacun à sa taille devant une toise, le
pointillé = la taille du script). Regarde-la : on doit reconnaître qui est qui, son âge et son allure, d'un coup d'œil.

## Le fichier

```json
{
  "cast": {
    "mathis": { "library": "cast2b8_mathis_final.vrm" },
    "pere":   { "service": "2b8j6z6kixcad_pere_6a1f2c" },
    "mere":   { "recipe": { "gender": "female", "proportions": { "humanProportions": 80, "heightScale": 100 },
                            "face": { "sculpt": { "preset": "mature_adult" }, "aging": { "preset": "middle_aged" } },
                            "hair": { "hairSet": "hairset-n00-004", "color": "#5a3825" },
                            "outfit": { "tops": "clothing-tops-n00-005", "bottoms": "...", "shoes": "..." } } }
  }
}
```

Trois façons, une par personnage :
- **`library`** : un VRM de la bibliothèque du studio — `film_cast { library: true }` la liste avec qui est chacun. Un
  personnage **récurrent** (Mathis, sa famille dans la série) reprend toujours le même : c'est son visage.
- **`service`** : un personnage déjà fait dans le service VRoid Character Studio (:8787), par son id.
- **`recipe`** : un nouveau, construit par le service. `film_cast { catalog: { category, q, gender } }` cherche les pièces
  (`hairSets`, `clothingSets`, `tops`, `bottoms`, `onepiece`, `shoes`, `hat`, `glasses`, `neck`, `faceSets`, `iris`…) par
  mots (« sweat à capuche », « tailleur », « cheveux gris courts ») et donne leurs ids.

## La recette — ce qui compte

- `gender` : `"male"` / `"female"`.
- **L'âge** se lit au visage : `face.sculpt.preset` (`young_adult` jusqu'à 25, `adult` 25–40, `mature_adult` 40–60,
  `elder` au-delà ; `maturity` 0–100 pour nuancer) et `face.aging.preset` (`subtle_adult`, `middle_aged`, `elder` : rides,
  cernes, `browGraying`) ; cheveux gris (`hair.color` `#9a9a9a`… `#d8d8d8`) après 55 ans ; `facialHair` (`stubble`,
  `short_beard`, `mustache`… et `grayAmount`).
- **La corpulence** : `proportions.humanProportions` (garde la **même valeur pour toute la distribution**, 70–85 : des
  proportions réalistes, pas l'anime), `bustWeight`, `headScale` (un enfant : grande tête, `heightScale` bas).
- **La taille** : ne la règle pas à la main — `film_cast` mesure et refait le VRM au bon `heightScale` (75–125). Ce qui
  reste devient l'échelle de l'habillage (un écart de plus de 15 % est signalé : choisis quelqu'un de plus proche).
- **La tenue** suit l'allure du script (`look.outfit`) et le lieu : `clothingSet` (une tenue complète) ou `tops` /
  `bottoms` / `onepiece` / `shoes` (+ `hat`, `glasses`, `neck`). Des couleurs qui distinguent les personnages d'un même
  plan, et qui ne se fondent pas dans le décor. **Donne toujours une tenue complète** (un `clothingSet` ou `onepiece`,
  sinon `tops` + `bottoms` + `shoes`) : une pièce omise reste celle par défaut du modèle (short, t-shirt blanc),
  qui trahit l'âge et l'allure — vérifie-le sur la rangée.
- **Bibliothèque ou recette ?** Les VRM de la bibliothèque ont souvent un visage jeune : pour un rôle de plus de 40 ans
  qui n'est pas un récurrent, préfère une recette ; les portraits en haut de la rangée servent à juger l'âge.
- `skin.tint`, `hair.hairSet` + `hair.color`, `face.eyeTint`, `makeup` (`natural` pour un adulte ordinaire).
- Un même rendu pour tous : ne change pas `style` d'un personnage à l'autre.

## Le retour de `film_cast`

`NOT CAST` + ce qui manque (quelqu'un sans VRM, un fichier hors bibliothèque, une recette sans `gender`). `OK` : chaque
VRM, sa taille mesurée pour celle du script, l'échelle qui reste ; la rangée. Si le service VRoid ne répond pas ou que son
navigateur a planté, dis-le à l'utilisateur (il doit relancer le service) : n'essaie pas de contourner.

Deux personnages d'un même épisode ne partagent jamais un VRM. Relancer `film_cast` ne refait que ce qui a changé.
