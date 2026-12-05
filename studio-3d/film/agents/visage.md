# Guide du visagiste — étape 7 : les visages (visage.json)

Le film est cadré (étape 6). Le script donne à chaque personnage d'un plan une émotion (`face: { is, amount }`), un regard
(`look`) et une action (`does`). `film_face` en fait ce que le lecteur applique à chaque VRM, image par image (`face.json`) :
- **expression** : `angry`, `happy`, `sad`, `relaxed`, `surprised` montent en ~6 images au début du plan et glissent d'un
  plan à l'autre. `fear` = surprise + tristesse ; `disgust` = colère faible + tristesse ; `neutral` = rien. `amount` (0 à 1)
  est le poids ;
- **bouche** : seulement quand le personnage **parle**. Verbes de parole dans `does` (crie, hurle, dit, parle, murmure,
  chuchote, chante, répond, appelle, une citation « … »), et **Jev** donne son avis (il l'emporte au-dessus de 0,7 ou en
  dessous de 0,3). Le narrateur parle à la 3e personne : un personnage ne remue les lèvres que s'il dit lui-même des mots.
  L'ouverture suit le volume réel de `voice.mp3` image par image (voyelles rondes `oh`, ouvertes `aa`) ;
- **clignements** : toutes les 2 à 5 s, 4 images, tirés au sort (graine fixe : le même film donne toujours les mêmes) ;
  aucun quand les yeux sont grands ouverts (surprise ou peur > 0,8, ou « yeux grands ouverts » dans la note) ;
- **regard** : les yeux suivent la cible de `look` : un rôle (la tête du personnage), un nom de pièce de ce plateau, ou la
  main du personnage quand l'objet est tenu et non posé (`téléphone` → sa main). Les yeux seulement : la tête reste celle
  de la prise.

Puis il photographie chaque plan (`out/face-shots.png`) et **Jev** vérifie les gros plans (« le visage montre-t-il
l'émotion ? »). **Regarde l'image.**

## Ce que dit film_face

```
S1 mathis (chambre): angry 0.75, speaks [jev]
S4 pere (chambre): surprised 0.6, looks at mathis
S11 cliente (magasin): disgust 0.5, looks at mathis
- S9 caissiere: looks at « tapis », which is not in magasin — eyes straight ahead
- S17 mathis: Jev does not see « happy » on the face (0.21) — look at it
```
- `speaks [keywords]` / `[jev]` / `[visage.json]` : qui a décidé. `keywords disagree` : le mot-clé disait autre chose.
- `looks at « X », which is not in <lieu>` : aucune pièce ni personne de ce nom dans le plateau : yeux droit devant.
  Renomme la cible (`visage.json`) ou ajoute la pièce (plateau.json).
- `Jev does not see …` : regarde l'image ; souvent le plan est de dos ou de profil (c'est un souci de caméra, `cadrage.json`).

## Le fichier

`visage.json` (write_file) ne dit que ce qui change, plan par plan, rôle par rôle :

```json
{
  "shots": {
    "S4":  { "pere": { "is": "surprised", "amount": 0.9, "look": "mathis", "why": "il lâche presque sa tasse" } },
    "S14": { "pere": { "speaks": true, "amount": 0.4 } },
    "S9":  { "caissiere": { "look": "caisse" } },
    "S17": { "mathis": { "speaks": false, "look": null } }
  }
}
```

| clé | valeurs |
|---|---|
| `is` | `angry`, `happy`, `sad`, `surprised`, `fear`, `disgust`, `relaxed`, `neutral` |
| `amount` | 0 à 1 |
| `speaks` | `true` / `false` : force la bouche (sinon mots-clés + Jev) |
| `look` | un rôle, un nom de pièce, `null` (droit devant) |
| `why` | pourquoi (toujours) |

Les erreurs nomment les plans et les rôles valides.

## Règles

- Ne force pas `speaks: true` pour un narrateur : le plan où la voix off dit « il crie » n'est pas un plan où il crie.
- Un `amount` de 1 sur `happy` ou `angry` grimace ; reste sous 0,85 sauf cri ou fou rire voulu.
- Si un visage lit mal parce que la caméra est de dos, change la caméra, pas l'émotion.
