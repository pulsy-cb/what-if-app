# Guide de l'habilleur — étape 5 : l'habillage (habillage.json)

Le film existe en blocs dans CozyClay : les décors de l'étape 2, le jeu de l'étape 3, les plans. `film_dress` en fait le
film tel qu'on le verra :
- chaque pièce du décor (un bloc nommé dans plateau.json : `bureau`, `chaise 1`, `immeuble 4`) devient un **vrai modèle**
  des catalogues (Polyfork, Poly Pizza), mis à la taille du bloc, tourné du bon côté, posé sur ce qui le porte ;
- les pièces ont leur sol, leurs murs, leurs portes ; la lumière est celle de la scène ;
- chaque personnage devient **son VRM** (cast.json), à la taille du script, et joue le jeu de l'étape 3.

Puis il photographie chaque plan à son milieu : `out/dress-shots.png`. **Regarde-la** : c'est le film, sans les mouvements.

## Ce que dit film_dress

Par lieu : combien de pièces sont de vrais modèles, et celles **restées en blocs CozyClay** (une forme colorée, sans
détail) avec la raison :
- `no candidate` : rien trouvé sous ce nom → cherche avec d'autres mots ;
- `deformation 61 % over the 15 % limit` : le meilleur modèle devrait être étiré de 61 % pour remplir le bloc (un lit trop
  court, une étagère trop haute) → choisis-en un autre, ou accepte l'étirement s'il ne se voit pas ;
- `mean scale 0.52 outside 0.75–1.3` : le modèle est deux fois plus petit que le bloc → ce n'est pas le bon objet.

Un lieu déjà habillé dont le décor et tes choix n'ont pas changé n'est pas refait (les images, si).

## Le fichier

```json
{
  "places": {
    "chambre": {
      "picks":  { "tour_pc": "pp:PvSjEbz11k",
                  "lit": { "model": "double-bed-4f21a0", "maxDeformation": 0.35, "why": "couvert par la couette, l'étirement ne se voit pas" } },
      "search": { "ring_light": ["ring", "light", "lamp"], "micro_sur_pied": ["microphone", "stand"] }
    }
  },
  "auto": 0.45
}
```

- **`picks`** : la pièce (son id tel que film_dress le donne : `tour_pc`, `chaise_2`) → l'id d'un modèle. Les ids viennent
  de `film_dress { candidates: { place, piece } }` (`office-desk-021eb3` pour Polyfork, `pp:…` pour Poly Pizza) : chaque candidat est vraiment placé et mesuré (déformation, échelle).
  Au-delà de 15 % de déformation, donne `maxDeformation` **et** `why`.
- **`search`** : des mots **anglais** pour une pièce dont le nom ne dit rien aux catalogues (`ring_light`, `tour_pc`) ;
  `film_dress { candidates: { place, piece, words } }` les essaie d'abord.
- **`auto`** : ce que l'habillage automatique accepte (0.45 = 45 % de déformation) pour les pièces que tu n'as pas
  choisies ; `false` = rien d'automatique.

## Regarder les images

1. **Ce qui se voit d'abord** : une pièce au premier plan restée en bloc (un pavé noir devant la caméra) gâche le plan ;
   un immeuble flou au loin, non. Commence par ce qui est près de la caméra et de ceux qui jouent.
2. **Le bon objet** : une étagère de bibliothèque n'est pas une étagère de magasin ; un lit d'hôpital n'est pas un lit
   d'ado. Le titre du modèle le dit : choisis ce que le script décrit.
3. **Les personnages** : chacun à sa place, à sa taille, en train de faire ce que dit le plan. Un VRM qui traverse un
   meuble ou une caméra bouchée par un décor : c'est plateau.json (recule le meuble, film_cozy) ou le jeu (film_motion),
   pas l'habillage. Un personnage figé (`stand still`) : son lieu n'a pas de jeu installé (étape 3). Une tenue ou un âge
   qui ne va pas : casting.json (étape 4).
4. Deux essais sans mieux sur une pièce : garde le meilleur, dis-le dans ton résumé.
