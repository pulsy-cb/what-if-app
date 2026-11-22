"""Build a rhythmic, clause-aligned shot list and default sound/fx design from the measured words.

The reference episodes cut every 1.2–1.8 s (>= 27 cuts/min, 10–15 shots for a 16–22 s episode),
never in the middle of a noun phrase ("Les | autres", "bout | à bout"), and always include:
- rooms populated with characters (`study`, `kitchen`, `classroom`, `stairwell`, `rooftop`, `bedroom`),
- a `title, wide` shot on the premise beat,
- `schematic` diagram shots on the science/turn beat,
- `fx` flashes/shakes and a `sound` score seeded from the studio's cached `library/sfx/` clips.

    python3 pipeline/shotlist.py <slug> [--shots N] [--project DIR]
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from pathlib import Path

FPS = 30
DIAGRAM = "schematic"
SIZES = [
    "wide",
    "medium",
    "close",
    "insert",
    "medium, low angle",
    "close",
    "wide",
    "medium",
    "close",
    "medium, high angle",
    "wide",
    "close",
    "medium",
    "wide",
]

KEYWORDS = {
    "living": [
        "salon", "canape", "fauteuil", "tele", "television", "sejour", "appartement", "maison",
        "tapis", "coussin", "table-basse", "entree", "porte-d-entree",
        "living-room", "couch", "sofa", "armchair", "tv", "apartment", "house", "home", "rug", "carpet",
    ],
    "classroom": [
        "prof", "professeur", "classe", "eleve", "eleves", "tableau", "ecole", "college", "lycee",
        "cours", "interro", "examen", "scolaire", "maitre", "craie",
        "teacher", "professor", "class", "classroom", "student", "students", "school", "high-school",
        "chalkboard", "blackboard", "whiteboard", "exam", "lesson", "principal",
    ],
    "kitchen": [
        "cuisine", "cuisiner", "tasse", "cafe", "manger", "couteau", "assiette", "four", "frigo",
        "cookie", "biscuit", "pizza", "repas", "petit-dejeuner", "recette", "evier", "poele",
        "kitchen", "cook", "cooking", "mug", "coffee", "eat", "eating", "dinner", "breakfast",
        "lunch", "knife", "plate", "oven", "fridge", "refrigerator", "sink", "stove",
    ],
    "restaurant": [
        "restaurant", "resto", "serveur", "serveuse", "menu", "addition", "ravioli", "raviolis",
        "tupperware", "soda", "plat", "date", "patron", "cheque", "pourboire", "commande",
        "commander", "boisson", "entree", "dessert", "bistrot", "brasserie", "diner",
        "waiter", "waitress", "server", "tip", "booth", "bartender",
    ],
    "hospital": [
        "hopital", "urgences", "urgence", "medecin", "docteur", "infirmier", "infirmiere",
        "patient", "patiente", "clinique", "chirurgien", "chirurgie", "ambulance", "civiere",
        "brancard", "perfusion", "moniteur", "blouse", "diagnostic", "ordonnance", "medical", "medicale",
        "hospital", "emergency", "doctor", "nurse", "clinic", "surgeon", "surgery", "stretcher",
        "gurney", "iv", "monitor", "gown", "diagnosis", "prescription", "icu", "ward", "wheelchair",
    ],
    "police-office": [
        "police", "policier", "policiere", "commissariat", "inspecteur", "agent", "interrogatoire",
        "plainte", "menottes", "garde-a-vue", "enquete", "brigade", "gendarme",
        "cop", "cops", "officer", "officers", "precinct", "detective", "interrogation",
        "handcuffs", "arrest", "arrested", "sheriff",
    ],
    "cell": [
        "cellule", "prison", "barreaux", "detenu", "gardien", "cachot", "penitencier",
        "cell", "jail", "bars", "inmate", "prisoner",
    ],
    "office": [
        "entreprise", "collegue", "patronne", "reunion", "open-space", "contrat", "licenciement",
        "salaire", "entretien", "rh", "manager", "directeur", "directrice", "imprimante",
        "office", "company", "coworker", "colleague", "boss", "meeting", "cubicle", "contract",
        "fired", "salary", "interview", "hr", "director", "printer",
    ],
    "shop": [
        "magasin", "boutique", "vendeur", "vendeuse", "vitrine", "achat",
        "store", "shop", "mall", "clerk",
    ],
    "supermarket": [
        "supermarche", "caisse", "caissier", "caissiere", "rayon", "rayons", "caddie", "panier", "surgeles",
        "etiquette", "code-barres", "cereales", "banane", "ps5",
        "supermarket", "grocery", "aisle", "cashier", "register", "cart", "basket", "checkout", "barcode",
    ],
    "bus": [
        "bus", "autobus", "arret", "passagers", "allee", "metro", "tram",
        "bus", "transit", "passengers", "subway",
    ],
    "courtroom": [
        "tribunal", "juge", "avocat", "proces", "verdict", "barre", "marteau", "audience", "temoin",
        "court", "courtroom", "judge", "lawyer", "lawsuit", "trial", "verdict", "gavel", "jury",
    ],
    "airplane": [
        "avion", "hotesse", "hublot", "vol", "atterrissage", "cabine", "passager", "pilote",
        "plane", "airplane", "flight", "attendant", "cabin", "landing", "marshal",
    ],
    "elevator": [
        "ascenseur", "etage", "etages", "bouton", "boutons", "sous-sol",
        "elevator", "lift", "floor", "basement",
    ],
    "salon": [
        "coiffeur", "coiffeuse", "coiffure", "manucure", "ongles", "estheticienne", "miroir", "ciseaux",
        "hairdresser", "stylist", "haircut", "manicure", "pedicure", "nails", "mirror", "scissors", "barbershop",
    ],
    "cafeteria": [
        "cantine", "cafeteria", "plateau", "self", "refectoire",
        "lunchroom", "tray", "canteen",
    ],
    "auditorium": [
        "amphi", "amphitheatre", "scene", "estrade", "public", "spectateurs", "discours", "conference", "tribunal", "juge", "avocat",
        "auditorium", "assembly", "gym", "bleachers", "stage", "spotlight", "microphone", "banner",
        "audience", "crowd", "speech", "court", "courtroom", "judge", "lawyer", "musical",
    ],
    "corridor": [
        "couloir", "hall", "palier", "ascenseur", "vestiaire", "casier", "casiers",
        "corridor", "hallway", "lobby", "elevator", "locker", "lockers", "bathroom", "restroom", "stall", "toilet",
    ],
    "vehicle": [
        "voiture", "auto", "volant", "conduire", "conduit", "conducteur", "passager", "parking",
        "siege", "bus", "train", "metro", "trajet", "embouteillage", "phare", "autoroute", "frein",
        "vitesse", "camion", "taxi", "habitacle", "pare-brise", "ceinture",
        "car", "drive", "drove", "driving", "driver", "passenger", "seatbelt", "steering",
        "highway", "freeway", "brake", "brakes", "truck", "cab", "uber", "windshield", "dashboard", "van",
    ],
    "street": [
        "rue", "trottoir", "carrefour", "passage", "passant", "passants", "lampadaire", "immeubles",
        "facade", "quartier", "ruelle", "avenue", "boulevard",
        "street", "sidewalk", "crosswalk", "alley", "neighborhood", "curb", "streetlight",
    ],
    "park": [
        "parc", "arbre", "foret", "jardin", "herbe", "banc", "nature", "sentier", "pelouse", "square",
        "park", "tree", "trees", "woods", "forest", "garden", "grass", "bench", "trail", "lawn", "yard", "backyard",
    ],
    "outdoor": [
        "dehors", "plage", "montagne", "chemin", "route", "ville", "sortir",
        "outside", "outdoors", "beach", "mountain", "road", "town", "city",
    ],
    "bedroom": [
        "chambre", "lit", "dormir", "dors", "reve", "nuit", "oreiller", "reveil", "matin",
        "casque", "micro", "muet", "mute", "jeu", "jouer", "gamer", "vocal", "console", "manette",
        "stream", "discord", "pyjama", "couette",
        "bedroom", "bed", "sleep", "sleeping", "slept", "dream", "pillow", "alarm",
        "headset", "headphones", "muted", "gaming", "controller", "pajamas", "blanket", "closet",
    ],
    "rooftop": [
        "toit", "ciel", "soleil", "nuage", "horizon", "immeuble", "etoile", "lune", "terrasse", "balcon",
        "roof", "rooftop", "sky", "sun", "clouds", "stars", "moon", "balcony", "terrace",
    ],
    "stairwell": [
        "escalier", "escaliers", "rampe", "etage",
        "stairs", "staircase", "stairwell", "railing", "upstairs", "downstairs",
    ],
    "hotel": [
        "hotel", "motel", "reception", "chambre-d-hotel", "valise", "couloir-d-hotel",
        "hotel", "motel", "suite", "bellhop", "keycard", "check-in",
    ],
    "subway": [
        "metro", "rame", "quai", "station", "gare", "wagon", "tunnel",
        "subway", "metro", "train", "platform", "station", "commuter",
    ],
    "cinema": [
        "cinema", "film", "salle-obscure", "popcorn", "projecteur", "sieges-rouges",
        "cinema", "theater", "theatre", "movie", "popcorn", "projector",
    ],
    "airport": [
        "aeroport", "terminal", "embarquement", "douane", "passeport", "piste", "bagages",
        "airport", "terminal", "boarding", "gate", "passport", "runway", "luggage", "tsa",
    ],
    "parking": [
        "parking", "sous-sol", "garage", "beton", "voitures-garees",
        "parking", "garage", "underground", "basement", "lot",
    ],
    "porch": [
        "palier", "sonnette", "interphone", "paillasson", "seuil", "porte-d-entree", "frappe",
        "porch", "doorstep", "doorbell", "front-door", "knocked", "knocking", "landing",
    ],
    "laundromat": [
        "laverie", "machine-a-laver", "lessive", "linge", "tambour",
        "laundromat", "laundry", "washer", "washing", "dryer", "detergent",
    ],
    "pharmacy": [
        "pharmacie", "pharmacien", "medicament", "medicaments", "ordonnance",
        "pharmacy", "pharmacist", "drugstore", "medicine", "prescription",
    ],
    "forest": [
        "foret", "bois", "sapin", "sapins", "clairiere", "sentier", "buisson", "camp",
        "forest", "woods", "pine", "trail", "camping", "cabin", "wilderness",
    ],
    "beach": [
        "plage", "mer", "ocean", "sable", "vagues", "parasol", "palmier", "maillot",
        "beach", "ocean", "sea", "sand", "waves", "umbrella", "palm", "shore",
    ],
    "desert": [
        "desert", "mojave", "canyon", "cactus", "dune", "dunes", "rochers", "sable-chaud",
        "desert", "mojave", "canyon", "cactus", "dune", "mesa", "arid",
    ],
    "gas-station": [
        "station-service", "essence", "pompe", "carburant", "plein",
        "gas-station", "fuel", "pump", "gasoline", "petrol",
    ],
    "pool": [
        "piscine", "bassin", "plongeoir", "transat", "nager", "baignade",
        "pool", "swimming", "poolside", "lifeguard", "lounger",
    ],
    "closet": [
        "placard", "armoire", "penderie", "dressing", "cintre", "cintres",
        "closet", "wardrobe", "cupboard",
    ],
    "bathroom": [
        "salle-de-bain", "bain", "douche", "lavabo", "miroir-bain", "toilettes", "wc", "baignoire",
        "bathroom", "restroom", "shower", "bathtub", "sink", "toilet",
    ],
    "study": [
        "bureau", "feuille", "fiche", "crayon", "cahier", "stylo", "papier", "dessin", "bande",
        "bandes", "colle", "decoupe", "ordinateur", "ecran", "clavier", "dossier", "travail",
        "desk", "notebook", "pencil", "pen", "paper", "drawing", "computer", "laptop", "keyboard", "folder", "homework",
    ],
    "schematic": [
        "geometrie", "theoreme", "nombre", "equation", "surface", "courbe", "angle",
        "orientable", "energie", "joules", "physique", "formule", "calcul", "pourcent", "statistique",
        "geometry", "theorem", "physics", "formula", "calculation", "percent", "statistics", "energy",
    ],
}

# Unambiguous place nouns capable of switching `set` on a single cutaway clause even when `defaultSet` is set
CLAUSE_LOCATION_WORDS = {
    "living": {"salon", "canape", "sejour", "living-room", "couch", "sofa"},
    "kitchen": {"cuisine", "frigo", "evier", "kitchen", "fridge", "refrigerator", "sink", "stove"},
    "bedroom": {"chambre", "lit", "oreiller", "couette", "bedroom", "bed", "pillow", "blanket"},
    "corridor": {"couloir", "palier", "hall", "vestiaire", "corridor", "hallway", "lobby", "lockers", "bathroom", "restroom", "stall"},
    "elevator": {"ascenseur", "elevator", "lift"},
    "stairwell": {"escalier", "escaliers", "stairs", "staircase", "stairwell"},
    "hospital": {"hopital", "urgences", "clinique", "ambulance", "civiere", "brancard", "hospital", "clinic", "stretcher", "gurney", "icu"},
    "police-office": {"commissariat", "interrogatoire", "garde-a-vue", "precinct", "interrogation"},
    "cell": {"cellule", "prison", "barreaux", "jail", "inmate"},
    "restaurant": {"restaurant", "resto", "bistrot", "brasserie", "diner"},
    "cafeteria": {"cantine", "cafeteria", "refectoire", "lunchroom", "canteen"},
    "supermarket": {"supermarche", "caddie", "caisse", "rayon", "surgeles", "supermarket", "grocery", "aisle", "checkout"},
    "shop": {"magasin", "boutique", "mall"},
    "bus": {"bus", "autobus"},
    "subway": {"metro", "subway", "rame", "quai", "gare", "platform"},
    "courtroom": {"tribunal", "proces", "juge", "courtroom", "trial", "judge"},
    "airplane": {"avion", "hotesse", "cabine", "airplane", "plane", "flight"},
    "airport": {"aeroport", "terminal", "embarquement", "airport", "boarding"},
    "hotel": {"hotel", "motel", "suite"},
    "cinema": {"cinema", "theater", "theatre", "popcorn"},
    "parking": {"parking", "garage", "sous-sol", "underground", "basement"},
    "porch": {"palier", "paillasson", "sonnette", "interphone", "porch", "doorstep", "doorbell"},
    "laundromat": {"laverie", "laundromat", "laundry"},
    "pharmacy": {"pharmacie", "pharmacien", "pharmacy", "drugstore"},
    "forest": {"foret", "bois", "clairiere", "forest", "woods"},
    "beach": {"plage", "ocean", "sable", "vagues", "beach", "shore"},
    "desert": {"desert", "mojave", "canyon", "cactus"},
    "gas-station": {"station-service", "essence", "pompe", "gas-station", "gasoline"},
    "pool": {"piscine", "bassin", "plongeoir", "pool", "poolside"},
    "closet": {"placard", "armoire", "penderie", "dressing", "closet", "wardrobe"},
    "bathroom": {"bain", "douche", "toilettes", "baignoire", "bathroom", "restroom", "shower"},
    "salon": {"coiffeur", "coiffeuse", "manucure", "hairdresser", "barbershop", "manicure"},
    "office": {"open-space", "reunion", "entreprise", "office", "cubicle"},
    "auditorium": {"amphi", "amphitheatre", "auditorium", "assembly", "bleachers", "gym", "stage"},
    "classroom": {"classe", "ecole", "lycee", "college", "classroom", "school", "high-school"},
    "vehicle": {"voiture", "volant", "habitacle", "autoroute", "train", "taxi", "car", "highway", "freeway", "windshield"},
    "street": {"rue", "trottoir", "ruelle", "avenue", "boulevard", "carrefour", "street", "sidewalk", "alley", "crosswalk"},
    "park": {"parc", "jardin", "banc", "pelouse", "park", "garden", "bench"},
    "rooftop": {"toit", "terrasse", "balcon", "rooftop", "balcony"},
}

# Words after which a cut is forbidden (determiners, prepositions, clitics, auxiliaries that bind to the next word)
NO_CUT_AFTER = {
    "le", "la", "les", "un", "une", "des", "du", "de", "d", "au", "aux",
    "ce", "cet", "cette", "ces", "mon", "ton", "son", "ma", "ta", "sa", "mes", "tes", "ses", "nos", "vos", "leurs",
    "je", "tu", "il", "elle", "on", "nous", "vous", "ils", "elles", "se", "s", "ne", "n", "y", "en",
    "a", "dans", "par", "pour", "en", "vers", "avec", "de", "sans", "sous", "sur", "chez", "entre",
    "et", "ou", "mais", "donc", "or", "ni", "car", "que", "qu", "qui", "dont", "ou", "si", "comme",
    "plus", "moins", "tres", "trop", "tout", "toute", "tous", "toutes", "meme", "autre", "autres",
    "demi", "semi", "non", "pas", "peu", "bien",
    "ai", "as", "ont", "avais", "avait", "avaient", "suis", "es", "est", "sommes", "etes", "sont",
    "etais", "etait", "etaient", "vais", "vas", "va", "allais", "allait", "allaient", "peux", "peut",
    "pouvais", "pouvait", "voulais", "voulait", "dois", "doit", "devait", "commence", "essayait", "essaye",
    # English determiners, subject pronouns, prepositions & auxiliaries
    "the", "an", "this", "that", "these", "those", "my", "your", "his", "her", "its", "our", "their",
    "every", "each", "any", "some", "no", "another",
    "i", "he", "she", "we", "they", "who", "which", "whose",
    "to", "of", "in", "on", "at", "by", "for", "with", "from", "into", "onto", "upon", "under", "over",
    "through", "between", "among", "without", "within", "during", "before", "after", "until", "till",
    "toward", "towards", "against", "about", "around", "and", "but", "if", "when", "while", "because", "although", "though",
    "am", "is", "are", "was", "were", "be", "been", "being", "have", "has", "had", "do", "does", "did",
    "will", "would", "shall", "should", "can", "could", "may", "might", "must", "not", "very", "too", "so",
    "didn't", "don't", "doesn't", "wasn't", "weren't", "couldn't", "wouldn't", "shouldn't",
    "haven't", "hasn't", "hadn't", "won't", "can't", "isn't", "aren't", "i'm", "i've", "i'd", "i'll",
    "she's", "he's", "they're", "we're", "you're", "it's", "that's", "there's",
}

# Multi-word conjunctions that must never be split across two shots ("même | si", "even | though", "in | front")
COMPOUND_CONNECTORS = {
    ("meme", "si"), ("parce", "que"), ("parce", "qu"), ("pendant", "que"), ("pendant", "qu"),
    ("alors", "que"), ("alors", "qu"), ("tandis", "que"), ("avant", "que"), ("avant", "de"),
    ("apres", "que"), ("apres", "avoir"), ("sans", "que"), ("bien", "que"), ("pour", "que"),
    ("afin", "que"), ("afin", "de"), ("des", "que"), ("jusqu", "a"), ("au", "lieu"),
    ("even", "though"), ("even", "if"), ("as", "if"), ("as", "though"), ("as", "soon"),
    ("so", "that"), ("in", "order"), ("in", "front"), ("next", "to"), ("out", "of"),
    ("instead", "of"), ("because", "of"), ("on", "the"), ("in", "the"), ("at", "the"),
    ("to", "the"), ("of", "the"), ("from", "the"), ("into", "the"), ("all", "of"),
}

# Semantic vocabulary for shot framing (replaces blind % len(SIZES) cycling)
SPEECH_REACTION_WORDS = {
    "dit", "demande", "demander", "repondu", "repond", "souri", "sourire", "pleurait", "pleurer", "pleure",
    "hurlait", "hurler", "hurle", "crie", "crier", "appele", "visage", "yeux", "regard", "regarde",
    "bouche", "larmes", "pardon", "desolee", "desole", "merci", "aide", "attends", "voyons", "pourquoi",
    "quoi", "comment", "chuchote", "soupire", "ri", "rire", "rougi", "blanchi", "grimace", "silence",
    "said", "asked", "replied", "answered", "told", "whispered", "shouted", "screamed", "yelled",
    "smiled", "smile", "cried", "crying", "tears", "laughed", "laughing", "stared", "looked",
    "eyes", "face", "mouth", "sorry", "please", "begged", "sighed", "gasped",
}

OBJECT_PROP_WORDS = {
    "bouteille", "fiole", "flacon", "poudre", "telephone", "portable", "ecran", "message", "texto",
    "cle", "cles", "serrure", "billet", "carte", "lettre", "note", "addition", "facture", "ticket",
    "plat", "assiette", "bol", "verre", "tasse", "sac", "boite", "tupperware", "bague", "alliance",
    "montre", "bouton", "fil", "cable", "couteau", "ciseaux", "stylo", "feuille", "photo", "etiquette",
    "ceinture", "doritos", "chips", "portefeuille", "monnaie", "enveloppe", "pilule", "comprime",
    "dossier", "ordonnance", "bracelet", "seringue", "moniteur", "scanner", "radio", "medicament",
    "virement", "compte", "euro", "euros", "dollar", "dollars", "reveil", "horloge", "poignee",
    "verrou", "tiroir", "valise", "cadeau", "carnet", "journal", "contrat", "signature", "sms",
    "notification", "clavier", "souris", "manette", "casque", "micro", "cafe", "sang", "cicatrice",
    "mains", "doigts", "poche",
    "phone", "screen", "messages", "text", "texting", "typed", "ringing", "key", "keys", "lock",
    "bill", "card", "letter", "receipt", "invoice", "check", "plate", "bowl", "glass", "cup", "mug",
    "bag", "box", "boxes", "bucket", "ring", "watch", "knife", "scissors", "pen", "paper", "wallet",
    "cash", "envelope", "pill", "pills", "folder", "file", "prescription", "syringe", "microphone",
    "clock", "handle", "drawer", "suitcase", "gift", "notebook", "diary", "contract", "keyboard",
    "blood", "scar", "hands", "fingers", "pocket",
}

WIDE_ACTION_WORDS = {
    "approchee", "approche", "bondi", "saute", "leve", "levee", "assis", "assise", "entre", "entree",
    "sorti", "sortie", "couru", "marche", "tire", "pousse", "arrache", "ensemble", "toutes", "canape",
    "salon", "piece", "rue", "porte", "couloir", "escalier", "tous", "devant", "autour",
    "walked", "ran", "running", "stood", "climbed", "entered", "left", "followed", "chasing",
    "poured", "pushed", "pulled", "gathered", "together", "everyone", "entire", "around", "stage",
}

DRAMATIC_LOW_HIGH_WORDS = {
    "hurlait", "geant", "monstre", "coince", "coincee", "piege", "impossible", "terreur", "panique",
    "etire", "dechire", "comprimait", "ecrase", "soudain", "explose", "effondre", "domine",
    "choc", "fige", "figee", "glace", "glacee", "tremble", "tremblait", "mensonge", "trahi",
    "urgence", "urgences", "critique", "danger", "alarme", "arrestation", " hurle", "crie",
    "screamed", "shouted", "trapped", "terror", "panic", "crushed", "suddenly", "exploded",
    "collapsed", "shock", "froze", "frozen", "shaking", "trembling", "betrayed", "revenge",
    "destroy", "destroyed", "humiliate", "humiliated", "spotlight", "chanting", "dead", "cancer",
}

MEMORY_LOOK_WORDS = {
    "souviens", "souvenir", "souvenirs", "epoque", "enfance", "autrefois", "jadis", "rappelle",
    "rappelais", "annees", "auparavant",
    "remember", "remembered", "memory", "memories", "childhood", "years", "earlier", "previously",
}

TIME_PLACE_STAMP_PHRASES = (
    "plus tard", "plus tot", "lendemain", "la veille", "heures du matin", "heures du soir",
    "ans plus", "mois plus", "semaines plus", "jours plus", "salle d", "aux urgences",
    "a l hopital", "au commissariat", "au tribunal",
    "later", "the next day", "that evening", "that night", "next morning", "weeks later",
    "months later", "years later", "days later", "in two weeks", "start monday",
)

# Pre-cached clips in studio/library/sfx/ (exact prompt + duration so wi.py clip_path resolves offline)
LIBRARY_CLIPS: dict[str, list] = {
    "music": [
        "playful quirky cartoon background music, pizzicato strings, glockenspiel and soft bass, light and curious, 110 bpm, no vocals",
        17.0,
    ],
    "room_tone": ["quiet indoor room tone in the evening, faint distant city hum, no voices", 12.5],
    "class_murmur": ["a quiet classroom murmur, kids whispering, chairs shuffling", 2.0],
    "roof_wind": ["a gentle evening breeze on a city rooftop, distant traffic", 7.0],
    "pop": ["a cartoon speech bubble pop, short and bright", 0.5],
    "sparkle": ["a short bright magical sparkle twinkle, cartoon", 0.8],
    "paper_land": ["a thick stack of paper sheets dropped flat on a wooden desk, a soft slap and rustle", 0.7],
    "select_draw": [
        "a quick digital selection sound, a soft rising electronic shimmer as a box is drawn on screen, short",
        0.6,
    ],
    "copy_click": ["a crisp satisfying computer copy click with a tiny soft digital chime, short", 0.5],
    "paste_pop": ["a bright magical pop as an object appears out of thin air, a soft shimmering whoosh into a pop", 0.7],
    "title_boom": ["a cinematic whoosh rising into a deep boom impact", 1.6],
    "counter_tick": ["a fast mechanical counter ticking up rapidly, digits rolling over, getting faster", 1.6],
    "power_hum": ["a deep electrical power grid hum swelling louder, transformers buzzing, rising", 3.0],
    "drone_hit": ["a dark ominous low drone hit, deep cinematic horror sting", 2.6],
    "power_down": ["a whole city losing power, a deep electrical power-down whine dropping in pitch into silence", 2.5],
    "switch_off": ["a heavy electrical breaker switching off with a dull clunk", 0.5],
    "bulb_pop": ["a small light bulb popping out, a tiny glass tink and fizz", 0.5],
    "step": ["a single sneaker footstep on a wooden stair, close", 0.5],
    "big_step": ["a cartoon exaggerated careful tiptoe step, light airy whoosh", 0.7],
    "ding": ["a correct answer ding, bright bell chime", 0.8],
    "buzzer": ["a game show wrong answer buzzer, short", 0.8],
    "shades": ["cool sunglasses sliding on with a swoosh and a bright metallic glint", 0.9],
    "clink": ["a ceramic coffee mug knocked by a hand on a wooden desk, short clink and scrape", 0.7],
    "shatter": ["a ceramic coffee mug smashing on a wooden floor, shards scattering and liquid splash", 1.3],
    "crack": ["glass cracking sharply, the crack spreading across a pane", 1.1],
    "fall_whoosh": ["a small object falling fast through the air, short soft whoosh", 0.6],
    "clock_back": ["a clock ticking very fast then spinning backwards, mechanical ratchet whirr", 1.6],
    "gasp": ["a short surprised intake of breath gasp", 0.6],
    "laugh": ["a small classroom of kids bursting out laughing", 1.6],
    "dizzy": ["cartoon dizzy birds tweeting in a circle after a bonk", 1.4],
    "catch": ["a hand catching a ceramic mug mid-air, soft slap and thud", 0.5],
    "land": ["a heavy body landing flat on a wooden floor, cartoon thud", 0.6],
    # --- Lot 1 Storytime SFX pack: transitions, impacts, smartphone/UI, real-world foley, ambiances & adaptive beds ---
    "whoosh_fast": ["a quick clean cinematic air whoosh transition, crisp and short", 0.5],
    "whoosh_heavy": ["a deep dramatic cinematic swoosh transition with subtle low end", 0.7],
    "riser_tension": ["a rising dark cinematic suspense swell building tension smoothly into silence", 2.2],
    "sub_drop": ["a deep cinematic sub-bass drop impact for a sudden chilling plot twist", 1.8],
    "boom_impact": ["a punchy short low-end cinematic hit for a sudden camera zoom or shock", 0.9],
    "slap_hit": ["a sharp realistic hand slap impact sound, crisp and dry", 0.5],
    "vinyl_stop": ["a quick abrupt vinyl record scratch halt for a sudden awkward freeze", 0.6],
    "heartbeat_loop": ["a tense muffled slow human heartbeat thumping steadily in quiet suspense", 4.0],
    "phone_vibrate": ["a short realistic smartphone vibrating twice on a wooden table", 0.8],
    "phone_notif": ["a crisp modern smartphone text message notification chime, clean two-tone ping", 0.6],
    "msg_sent": ["a soft clean smartphone outgoing message sent pop swoosh", 0.5],
    "camera_shutter": ["a crisp mechanical Polaroid camera shutter click with subtle flash whine", 0.7],
    "cctv_static": ["a faint security camera monitor static hum with subtle electronic click", 2.5],
    "cash_beep": ["a supermarket barcode scanner beep followed by a soft cash register click", 0.7],
    "heart_monitor": ["a hospital ECG heart rate monitor steady soft electronic beeps", 3.0],
    "alarm_beep": ["an urgent digital warning beep alarm, short clean pulses", 1.2],
    "door_creak": ["a slow eerie wooden door creaking open in a quiet room", 1.2],
    "door_slam": ["a heavy indoor wooden door slamming shut firmly", 0.8],
    "soft_thud": ["a small firm object like an apple dropping onto a classroom floor, short dull thud", 0.5],
    "car_brake": ["car tires screeching briefly to a halt followed by soft engine idle", 1.4],
    "siren_distant": ["a distant police siren wailing softly in a city street", 4.0],
    "crowd_gasp": ["a small group of people gasping softly in unison in shock", 1.0],
    "gavel_hit": ["a judge wooden gavel striking twice firmly in a quiet courtroom", 1.0],
    "chair_scrape": ["a wooden chair scraping briefly on a floor as someone stands up", 0.7],
    # Location-specific continuous ambiences (tiled seamlessly by sfx_run.py)
    "amb_restaurant": ["subtle warm restaurant room ambience, faint cutlery clinks and distant hushed murmur, no clear speech", 10.0],
    "amb_supermarket": ["quiet grocery store indoor ambience, faint refrigeration hum and soft distant cart roll, no voices", 10.0],
    "amb_vehicle": ["inside a moving city bus or car interior cabin hum, low road rumble and gentle rattle, no voices", 10.0],
    "amb_hospital": ["quiet hospital corridor ambience, soft ventilation hum and very faint distant monitor beep, no voices", 10.0],
    "amb_night_tension": ["eerie quiet night bedroom ambience, subtle low dark room air and faint suspense hum, no voices", 10.0],
    "amb_street": ["daytime urban sidewalk ambience, soft distant passing cars and light air breeze, no voices", 10.0],
    # 4 adaptive storytime underscore music beds (subtle, ducked under narration, cut before twist)
    "bed_tension": ["minimal dark suspense underscore music, subtle low pulsing cello and quiet atmospheric synth pad, no drums, no vocals", 18.0],
    "bed_mystery": ["intriguing storytelling mystery underscore music, soft muted plucked bass and delicate marimba pulse, subtle, no vocals", 18.0],
    "bed_warm": ["gentle emotional storytelling underscore music, warm soft felt piano chords, intimate heartwarming mood, no drums, no vocals", 18.0],
    "bed_quirky": ["light modern storytelling underscore music, subtle crisp pizzicato bass and soft rhythmic pulse, upbeat clever mood, no vocals", 18.0],
}


def norm(w: str) -> str:
    return re.sub(r"[^\w']", "", w.lower().replace("\u2019", "'"))


def bare_ascii(w: str) -> str:
    s = unicodedata.normalize("NFKD", norm(w))
    return "".join(c for c in s if not unicodedata.combining(c)).strip("'")


def load(path: Path, default=None):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return default


def title_words(ep: dict) -> set[str]:
    title = ep.get("title") or []
    text = " ".join(title) if isinstance(title, list) else str(title)
    return {bare_ascii(w) for w in re.findall(r"[\w'-]+", text) if len(bare_ascii(w)) > 3}


def strip_tts_tags(text: str) -> str:
    s = re.sub(r"\[[^\]]*\]", " ", text or "")
    s = re.sub(r"<[^>]*>", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def resolve_set_name(raw: str) -> str:
    """Turn either a clean recipe slug ('living', 'hospital') or a descriptive French sentence
    ('Un salon de banlieue à 4 h du matin...') into a canonical short set name."""
    s = (raw or "").strip().lower()
    if not s:
        return ""
    if re.fullmatch(r"[a-z0-9_-]{2,24}", s):
        return s
    raw_toks = re.findall(r"[\w'\u2019-]+", s)
    tokens = [bare_ascii(re.sub(r"^(?:[ldjnmstcq]|qu)['\u2019]", "", w)) for w in raw_toks]
    tokens = [t for t in tokens if t]
    if not tokens:
        return ""
    best_room = ""
    best_score = 0
    for room_name, kw_list in KEYWORDS.items():
        if room_name == DIAGRAM:
            continue
        kw_set = {bare_ascii(k) for k in kw_list}
        loc_set = {bare_ascii(k) for k in CLAUSE_LOCATION_WORDS.get(room_name, set())}
        score = sum(3 if tok in loc_set else (1 if tok in kw_set else 0) for tok in tokens)
        if score > best_score:
            best_score = score
            best_room = room_name
    return best_room if best_score > 0 else "living"


def beat_starts_in_words(ep: dict, words: list[dict]) -> tuple[dict[int, str], dict[int, str]]:
    """Map word indices where each script beat starts -> beat label, and every word index -> beat set (if specified)."""
    out: dict[int, str] = {}
    beat_sets: dict[int, str] = {}
    starts: list[tuple[int, str, str]] = []
    cursor = 0
    for b in ep.get("script") or []:
        if not isinstance(b, dict):
            continue
        btext = strip_tts_tags(str(b.get("text") or "").strip())
        blabel = str(b.get("beat") or "").strip()
        bset = resolve_set_name(str(b.get("set") or ""))
        bwords = [bare_ascii(x) for x in re.findall(r"[\w'\u2019-]+", btext) if bare_ascii(x)]
        if not bwords:
            continue
        first = bwords[0]
        for idx in range(cursor, min(len(words), cursor + 18)):
            if bare_ascii(str(words[idx].get("w", ""))) == first:
                out[idx] = blabel
                starts.append((idx, blabel, bset))
                cursor = idx + max(1, len(bwords) - 2)
                break
    for s_i, (w_idx, _lbl, bset) in enumerate(starts):
        next_idx = starts[s_i + 1][0] if s_i + 1 < len(starts) else len(words)
        if bset:
            for k in range(w_idx, next_idx):
                beat_sets[k] = bset
    return out, beat_sets


COMPANION_SETS: dict[str, str] = {
    "living": "kitchen",
    "kitchen": "living",
    "bedroom": "corridor",
    "study": "bedroom",
    "office": "corridor",
    "hospital": "corridor",
    "clinic": "corridor",
    "police-office": "corridor",
    "cell": "police-office",
    "restaurant": "street",
    "diner": "street",
    "cafeteria": "corridor",
    "shop": "street",
    "salon": "street",
    "auditorium": "corridor",
    "corridor": "street",
    "hallway": "street",
    "vehicle": "street",
    "street": "living",
    "park": "street",
    "outdoor": "rooftop",
    "rooftop": "outdoor",
    "classroom": "corridor",
    "stairwell": "outdoor",
}


def infer_story_sets(ep: dict, words: list[dict], root: Path, slug: str) -> tuple[str, str]:
    """Infer the coherent primary and secondary locations for this story (never forcing unrelated rooms like classroom)."""
    explicit = resolve_set_name(str(ep.get("defaultSet") or ep.get("set") or ""))
    if explicit and explicit != DIAGRAM:
        return explicit, COMPANION_SETS.get(explicit, explicit)

    # Also check if any beat in episode.json.script explicitly declares a set
    for b in ep.get("script") or []:
        if isinstance(b, dict):
            bs = resolve_set_name(str(b.get("set") or ""))
            if bs and bs != DIAGRAM:
                return bs, COMPANION_SETS.get(bs, bs)

    # Otherwise score all words in the episode script + topic + source.fr.md
    corpus_parts = [
        str(ep.get("topic") or ""),
        " ".join(str(b.get("text") or "") for b in (ep.get("script") or []) if isinstance(b, dict)),
    ]
    src_md = root / "out" / slug / "source.fr.md"
    if src_md.is_file():
        try:
            corpus_parts.append(src_md.read_text(encoding="utf-8")[:4000])
        except OSError:
            pass
    tokens = [bare_ascii(w) for w in re.findall(r"[\w'\u2019-]+", " ".join(corpus_parts)) if bare_ascii(w)]
    scores: dict[str, int] = {}
    for room_name, kw_list in KEYWORDS.items():
        if room_name == DIAGRAM:
            continue
        kw_set = {bare_ascii(k) for k in kw_list}
        scores[room_name] = sum(1 for tok in tokens if tok in kw_set)

    ranked = sorted(scores.items(), key=lambda kv: -kv[1])
    primary = ranked[0][0] if ranked and ranked[0][1] > 0 else "study"
    second = (
        ranked[1][0]
        if len(ranked) > 1 and ranked[1][1] > 1 and ranked[1][0] not in {"classroom", "kitchen"}
        else COMPANION_SETS.get(primary, primary)
    )
    return primary, second


def clean_french_spacing(text: str) -> str:
    """Fix spurious spaces around hyphens in French inversions ('a- t- elle' -> 'a-t-elle', 'ai- je' -> 'ai-je')."""
    s = re.sub(r"\b([A-Za-zÀ-ÖØ-öø-ÿ]+)-\s+t-\s+(il|elle|on|ils|elles)\b", r"\1-t-\2", text, flags=re.IGNORECASE)
    s = re.sub(
        r"\b([A-Za-zÀ-ÖØ-öø-ÿ]+)-\s+(je|tu|il|elle|on|nous|vous|ils|elles|ce|la|le|les|moi|toi|lui|leur|y|en)\b",
        r"\1-\2",
        s,
        flags=re.IGNORECASE,
    )
    return s


def boundary_score(words: list[dict], idx: int, beat_map: dict[int, str]) -> float:
    """Higher score = better place to start a new shot at word `idx` (cutting between idx-1 and idx)."""
    if idx <= 0 or idx >= len(words):
        return -1e9
    prev = words[idx - 1]
    curr = words[idx]
    prev_p = str(prev.get("p") or "")
    prev_w = bare_ascii(str(prev.get("w") or ""))
    curr_w = bare_ascii(str(curr.get("w") or ""))
    gap = max(0.0, float(curr.get("s", 0)) - float(prev.get("e", 0)))

    score = gap * 12.0
    if idx in beat_map:
        score += 50.0
    if any(c in prev_p for c in ".?!…"):
        score += 42.0
    elif any(c in prev_p for c in ":;—"):
        score += 26.0
    elif "," in prev_p:
        score += 16.0

    # Never cut right after a determiner, preposition, auxiliary, or inside "bout à bout" / "même si" / "even though"
    has_terminal_punct = any(c in prev_p for c in ".?!…:;—")
    if not has_terminal_punct and (prev_w in NO_CUT_AFTER or prev_p.endswith("-")):
        score -= 48.0
    if not has_terminal_punct and (prev_w, curr_w) in COMPOUND_CONNECTORS:
        score -= 60.0
    if idx + 1 < len(words) and curr_w == "a" and bare_ascii(str(words[idx + 1].get("w", ""))) == prev_w:
        score -= 45.0  # e.g. "bout | à bout"
    if (
        curr_w
        in {
            "et", "mais", "puis", "alors", "quand", "un", "une", "le", "la", "les", "tu", "il", "elle", "on",
            "and", "but", "then", "when", "so", "she", "he", "they", "we", "you", "the",
        }
        and (has_terminal_punct or prev_w not in NO_CUT_AFTER)
    ):
        score += 5.0
    return score


def choose_cuts(words: list[dict], k: int, beat_map: dict[int, str]) -> list[int]:
    """Global dynamic programming to partition `words` into `k` shots aligned on clause boundaries,
    with a faster cold-open hook in the opening 25% (up to 35 s) and tighter cuts on dramatic beats."""
    n = len(words)
    if k <= 1 or n < 4:
        return [0]
    k = min(k, n // 2)
    t_origin = float(words[0].get("s", 0))
    total_s = max(1.0, float(words[-1].get("e", 0)) - t_origin)
    ideal_dur = total_s / k
    hook_end = t_origin + (min(35.0, total_s * 0.25) if total_s >= 40.0 else 0.0)
    min_dur = 1.65 if total_s > 32.0 else 1.15
    max_dur = max(2.8, ideal_dur * 1.6)

    b_scores = [boundary_score(words, i, beat_map) for i in range(n)]
    dramatic_prefix = [0] * (n + 1)
    for idx_w, w in enumerate(words):
        dramatic_prefix[idx_w + 1] = dramatic_prefix[idx_w] + (
            1 if bare_ascii(str(w.get("w") or "")) in DRAMATIC_LOW_HIGH_WORDS else 0
        )

    def seg_score(i: int, j: int) -> float:
        if j - i < 2:
            return -1e6
        t0 = float(words[i].get("s", 0))
        t1 = float(words[j - 1].get("e", 0))
        dur = max(0.1, t1 - t0)
        in_hook = hook_end > t_origin and t0 < hook_end
        has_drama = (dramatic_prefix[j] - dramatic_prefix[i]) > 0
        local_ideal = ideal_dur * (0.74 if in_hook else (0.86 if has_drama else 1.06 if hook_end > t_origin else 1.0))
        local_min = 1.3 if in_hook else min_dur
        local_max = max(2.6, local_ideal * 1.55)
        pen = abs(dur - local_ideal) * 14.0
        if dur < local_min:
            pen += (local_min - dur) * 95.0
        elif dur > local_max:
            pen += (dur - local_max) * 55.0
        return (b_scores[i] if i > 0 else 0.0) - pen

    # dp[s][j]: best score for partitioning words[0:j] into `s` segments
    dp = [[-1e9] * (n + 1) for _ in range(k + 1)]
    parent = [[0] * (n + 1) for _ in range(k + 1)]
    for j in range(2, n + 1):
        dp[1][j] = seg_score(0, j)

    # A shot far longer than max_dur never wins, so only look back a few max_dur from each end: this keeps a 16-minute
    # episode (200+ shots, 2 700 words) to seconds instead of an O(k n^2) search that runs for many minutes.
    reach = max_dur * 4.0
    first = [0] * (n + 1)
    lo = 0
    for j in range(1, n + 1):
        end_t = float(words[j - 1].get("e", 0))
        while lo < j - 2 and end_t - float(words[lo].get("s", 0)) > reach:
            lo += 1
        first[j] = lo

    for s in range(2, k + 1):
        for j in range(2 * s, n + 1):
            best_v = -1e9
            best_i = 2 * (s - 1)
            for i in range(max(2 * (s - 1), first[j]), j - 1):
                v = dp[s - 1][i] + seg_score(i, j)
                if v > best_v:
                    best_v = v
                    best_i = i
            dp[s][j] = best_v
            parent[s][j] = best_i

    cuts = [0] * k
    cur = n
    for s in range(k, 1, -1):
        cur = parent[s][cur]
        cuts[s - 1] = cur
    return cuts


def infer_shot_size(
    chunk: list[dict],
    idx: int,
    total_shots: int,
    is_title: bool,
    room: str,
    prev_size: str,
    insert_count: int,
    since_insert: int = 99,
    opening_size: str = "",
) -> str:
    """Choose camera framing from the narrative semantics of the clause (never blind % len cycling)."""
    if is_title:
        return "title, wide"
    if room == DIAGRAM:
        return "schematic"
    # The first shot follows the opening type (see opening_plan), never a blind establishing wide shot.
    if idx == 0 and opening_size:
        return opening_size

    tokens = {bare_ascii(str(w.get("w") or "")) for w in chunk if bare_ascii(str(w.get("w") or ""))}
    raw_join = " ".join(str(w.get("w") or "") for w in chunk)
    puncts = "".join(str(w.get("p") or str(w.get("w") or "")) for w in chunk)
    has_question_or_exclaim = "?" in puncts or "!" in puncts
    speech_hits = len(tokens & SPEECH_REACTION_WORDS) + (2 if has_question_or_exclaim else 0)
    prop_hits = len(tokens & OBJECT_PROP_WORDS)
    has_concrete_number = bool(re.search(r"\b\d+(?:[.,]\d+)?\b|[€$%]", raw_join))
    wide_hits = len(tokens & WIDE_ACTION_WORDS)
    dramatic_hits = len(tokens & DRAMATIC_LOW_HIGH_WORDS)

    max_inserts = max(2, round(total_shots * 0.2))
    min_insert_gap = 3 if total_shots <= 20 else 4
    # 1. Insert: whenever a physical prop/phone/document or concrete number/time is mentioned (even if narrated with speech verbs),
    # spaced naturally so ~15-20% of shots break out into macro object/phone/tabletop inserts!
    if (
        (prop_hits > 0 or (has_concrete_number and prop_hits + speech_hits <= 2))
        and dramatic_hits < 2
        and prev_size != "insert"
        and since_insert >= min_insert_gap
        and insert_count < max_inserts
    ):
        return "insert"

    # 2. Dramatic angle: when strong physical/emotional tension words appear, and never back-to-back
    if dramatic_hits > 0 and "angle" not in prev_size:
        return "medium, low angle" if (idx % 2 == 0) else "medium, high angle"

    # 3. Close-up: spoken lines, questions/exclamations, facial reactions
    if speech_hits > 0 and prev_size != "close":
        return "close"

    # 4. Wide shot: physical movement, group action, room entry/exit
    if wide_hits > 0 and prev_size != "wide":
        return "wide"

    # 5. Natural cinematic alternation (wide -> medium -> close -> medium) without ever repeating the exact same framing twice
    fallback_order = ["medium", "close", "wide", "medium"]
    cand = fallback_order[idx % len(fallback_order)]
    if cand == prev_size:
        cand = "medium" if prev_size != "medium" else ("close" if speech_hits >= wide_hits else "wide")
    return cand


OPENING_OBJECT_WORDS = {
    "arrache", "colle", "pris", "prend", "attrape", "tient", "tenait", "pose", "glisse", "cache", "ouvre", "ouvert",
    "decoupe", "coupe", "vole", "volé", "echange", "remplace", "etiquette", "boite", "sac", "cle", "billet", "gateau",
    "grabbed", "took", "picked", "held", "holding", "stuck", "glued", "peeled", "swapped", "hid", "opened", "cut",
    "stole", "label", "box", "bag", "key", "cake", "bottle", "bouteille", "valise", "suitcase", "carte", "card",
    # calibrated on 29 real first sentences (2026-11-19): a hand on a detail is an insert too
    "souleve", "soulevait", "fouille", "fouillais", "fouillait", "mis", "mets", "coupais", "coupait", "tendu", "tend",
    "remarque", "assiette", "flacon", "portefeuille", "poches", "lifted", "searched", "noticed", "handed", "wallet",
}
OPENING_WRITTEN_WORDS = {
    "message", "messages", "sms", "texto", "ecrit", "ecrire", "note", "mot", "lettre", "serviette", "ecran", "telephone",
    "mail", "email", "notification", "affiche", "panneau", "post", "commentaire", "wrote", "written",
    "text", "texted", "letter", "napkin", "sign", "comment", "dm", "chat", "whiteboard",
}
OPENING_CONTRAST_WORDS = {
    "plus", "grand", "grande", "enorme", "geant", "geante", "minuscule", "immense", "fois", "million", "milliers",
    "bigger", "larger", "huge", "giant", "tiny", "times", "thousand", "million", "taller", "smaller", "entire", "tout",
}
OPENING_SHOCK_WORDS = {
    "lance", "jete", "gifle", "frappe", "pousse", "renverse", "ecrase", "crache", "tire", "mord", "arrose", "attaque",
    "threw", "thrown", "slapped", "hit", "pushed", "shoved", "smashed", "spat", "kicked", "bit", "punched", "dumped",
    "poured", "grabbed", "attacked", "tripped", "pousse", "bouscule", "reveille", "reveillait", "woke",
}
# The sentence explains a rule, a time span or a moral: whatever object it names, it is not an act (calibration 2026-11-19:
# "Chaque victoire ajoute…", "Etre prive de telephone sauve…", "Dix ans sans toucher sa vieille Xbox.")
OPENING_EXPLAIN_RE = re.compile(
    r"^(chaque|etre|quand|si|dans ce monde|il etait une fois|every|each|being|when|if|in this world|"
    r"(un|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|\d+) (ans|annees|jours|mois|semaines|years|days|months|weeks))\b"
)
OPENING_SIZE = {"objet": "insert", "ecrit": "insert", "contraste": "medium", "choc": "medium", "situation": "medium"}


def first_sentence(words: list[dict]) -> list[dict]:
    """Words of the narration's first sentence (up to the first . ! ? or 30 words)."""
    out: list[dict] = []
    for w in words[:30]:
        out.append(w)
        tail = str(w.get("p") or w.get("w") or "")
        if any(c in tail for c in ".!?"):
            break
    return out


def opening_plan(words: list[dict], bounds: list[int], ep: dict) -> dict:
    """Choose the opening type from what the first sentence does (simple FR/EN word lists).

    objet: someone handles an object -> insert on hands/object; ecrit: a message or screen -> readable
    phoneShot/tabletopShot/screenShot; contraste: a disproportion -> a shot showing both terms; choc: someone acts on
    someone -> medium shot on both at the gesture; situation: the sentence explains -> medium shot, flagged weak.
    """
    sent = first_sentence(words)
    text = " ".join(str(w.get("w") or "") for w in sent)
    tokens = {bare_ascii(str(w.get("w") or "")) for w in sent if bare_ascii(str(w.get("w") or ""))}
    flat = " ".join(bare_ascii(str(w.get("w") or "")) for w in sent)
    if "pris la tete" in flat or "took the lead" in flat:  # an idiom, not a hand on an object
        tokens -= {"pris", "took"}
    explains = bool(OPENING_EXPLAIN_RE.match(flat))
    shock = tokens & OPENING_SHOCK_WORDS
    written = tokens & OPENING_WRITTEN_WORDS
    obj = tokens & OPENING_OBJECT_WORDS
    contrast = tokens & OPENING_CONTRAST_WORDS
    has_number = bool(re.search(r"\d", text))
    two_people = bool(tokens & {"m", "me", "moi", "lui", "elle", "il", "eleve", "prof", "me", "him", "her", "my", "mon", "ma"})
    # "le plus chic" is a superlative, not a comparison: a disproportion needs "plus … que" / "-er than" or a number
    compares = bool(re.search(r"\bplus \w+( \w+)? que\b|\b\w+er than\b|\bfois\b|\btimes\b", flat))
    if explains:
        kind, why = "situation", "the first sentence states a rule, a span of time or a moral: weak opening (see the text check)"
    elif shock and two_people:
        kind, why = "choc", f"someone acts on someone ({', '.join(sorted(shock))})"
    elif written:
        kind, why = "ecrit", f"a written message or screen ({', '.join(sorted(written))})"
    elif obj:
        kind, why = "objet", f"the person handles an object ({', '.join(sorted(obj))})"
    elif contrast and (compares or has_number):
        kind, why = "contraste", f"a disproportion ({', '.join(sorted(contrast))})"
    elif shock:
        kind, why = "choc", f"a sudden gesture ({', '.join(sorted(shock))})"
    else:
        kind, why = "situation", "the first sentence explains or describes: weak opening (see the text check)"
    plan = {"type": kind, "why": why, "sentence": text.strip()}
    if kind == "situation":
        plan["weak"] = True
    return plan


def opening_variety_note(root: Path, kind: str) -> str:
    """Note (never a refusal) when the 3 latest sibling projects all opened with this same type."""
    try:
        siblings = [p for p in root.parent.iterdir() if p.is_dir() and p.resolve() != root]
    except OSError:
        return ""
    found: list[tuple[float, str]] = []
    for proj in siblings:
        try:
            ep_files = list((proj / "src" / "episodes").glob("*/episode.json"))
        except OSError:
            continue
        for ep_file in ep_files:
            try:
                data = json.loads(ep_file.read_text(encoding="utf-8"))
                t = str(((data or {}).get("opening") or {}).get("type") or "")
                if t:
                    found.append((ep_file.stat().st_mtime, t))
            except (OSError, ValueError, AttributeError):
                continue
    last = [t for _m, t in sorted(found, reverse=True)[:3]]
    if len(last) == 3 and all(t == kind for t in last):
        return f"the 3 latest projects also opened on '{kind}': if another type fits the first sentence, consider it"
    return ""


def infer_clause_accent(
    chunk: list[dict],
    idx: int,
    total_shots: int,
    is_title: bool,
    size: str,
    has_non_todo_title: bool,
) -> tuple[str, str, int]:
    """Return (accent_hint, look_name, drama_score) for a shot's clause."""
    tokens = {bare_ascii(str(w.get("w") or "")) for w in chunk if bare_ascii(str(w.get("w") or ""))}
    clause_ascii = " ".join(bare_ascii(str(w.get("w") or "")) for w in chunk)
    raw_join = " ".join(str(w.get("w") or "") for w in chunk)
    puncts = "".join(str(w.get("p") or str(w.get("w") or "")) for w in chunk)

    dramatic_hits = len(tokens & DRAMATIC_LOW_HIGH_WORDS)
    exclaim = 1 if "!" in puncts else 0
    question = 1 if "?" in puncts else 0
    drama_score = dramatic_hits * 3 + exclaim * 2 + question

    is_time_place = any(p in clause_ascii for p in TIME_PLACE_STAMP_PHRASES) or bool(
        re.search(r"\b\d{1,2}\s*h(?:\s*\d{2})?\b", raw_join.lower())
    )
    is_memory = bool(tokens & MEMORY_LOOK_WORDS) or "plus tot" in clause_ascii or "quand j etais" in clause_ascii
    has_amount = bool(re.search(r"\b\d{2,}\b|[€$%]", raw_join))

    look = ""
    if is_memory and 0 < idx < total_shots - 1:
        look = "memory"
    elif dramatic_hits >= 2 or (dramatic_hits >= 1 and exclaim):
        look = "tension"

    accent = ""
    if is_title:
        accent = "title-card"
    elif idx == 0 and has_non_todo_title:
        accent = "hook-title"
    elif is_time_place:
        accent = "stamp"
    elif has_amount:
        accent = "tag"
    elif dramatic_hits >= 1 and size != "insert":
        accent = "vfx:shock" if exclaim or "choc" in tokens or "soudain" in tokens else "vfx:sweat"
    elif question and "close" in size:
        accent = "vfx:focus"

    return accent, look, drama_score


MOOD_KEYWORDS: dict[str, set[str]] = {
    "horror": {
        "nuit", "minuit", "sombre", "noir", "ombre", "sang", "cadavre", "fantome", "effroi", "terreur",
        "horreur", "endormi", "endormie", "armoire", "placard", "couteau", "inconnu", "intrus", "tueur",
        "meurtrier", "cauchemar", "respirer", "photographie", "espion", "piege",
        "night", "midnight", "dark", "shadow", "blood", "ghost", "terror", "horror", "asleep", "breathing",
        "creepy", "stalker", "closet", "knife", "stranger", "intruder", "killer", "nightmare",
    },
    "tension": {
        "police", "prison", "mensonge", "trahison", "trahi", "gifle", "gifler", "proces", "tribunal", "vole",
        "vol", "dettes", "menace", "cancer", "urgences", "cardiaque", "effondre", "accident", "alarme", "arrestation",
        "slap", "slapped", "lawsuit", "court", "police", "arrest", "betrayed", "lied", "steal", "stolen", "heart", "emergency", "threat",
    },
    "warm": {
        "maman", "mere", "papa", "pere", "famille", "ami", "amie", "amis", "pote", "souvenir", "enfance",
        "lecon", "pomme", "harcelement", "pardon", "merci", "sauve", "sauver", "sourire", "amour", "jumeau", "jumelle",
        "mom", "mother", "dad", "father", "family", "friend", "memory", "lesson", "apple", "kind", "saved", "smile", "love", "twin",
    },
    "quirky": {
        "banane", "ps5", "antiseche", "pouces", "tupperware", "ravioli", "raviolis", "radin", "astuce", "blague",
        "malin", "crush", "wifi", "jeu", "jeux", "console", "mortal",
        "banana", "cheat", "inches", "cheap", "trick", "prank", "funny", "clever", "game", "gaming",
    },
}

NIGHT_KEYWORDS = {
    "nuit", "minuit", "soir", "hier-soir", "3h", "3h17", "4h", "2h", "endormi", "endormie", "dormir", "reveille",
    "reveiller", "cauchemar", "sombre", "obscurite", "lampe", "torche",
    "night", "midnight", "evening", "tonight", "asleep", "sleeping", "3am", "4am", "2am", "nightmare", "darkness", "flashlight",
}

DUSK_KEYWORDS = {
    "coucher", "crepuscule", "fin-d-apres-midi", "rentre", "diner", "restaurant", "resto",
    "sunset", "dusk", "dinner", "restaurant", "late",
}


def detect_story_mood(ep: dict, words: list[dict]) -> str:
    """Classify the overall narrative mood ('horror' | 'tension' | 'warm' | 'quirky' | 'mystery') from script & title."""
    explicit = str(ep.get("mood") or "").strip().lower()
    if explicit in {"horror", "tension", "warm", "quirky", "mystery"}:
        return explicit
    title = " ".join(ep.get("title") or []) if isinstance(ep.get("title"), list) else str(ep.get("title") or "")
    script_txt = " ".join(str(b.get("text") or "") for b in (ep.get("script") or []) if isinstance(b, dict))
    words_txt = " ".join(str(w.get("w") or "") for w in (words or []))
    raw = f"{title} {words_txt or script_txt}"
    tokens = [bare_ascii(t) for t in re.findall(r"[\w'-]+", raw) if bare_ascii(t)]
    scores = {m: sum(1 for tok in tokens if tok in kws) for m, kws in MOOD_KEYWORDS.items()}
    best_mood, best_score = max(scores.items(), key=lambda kv: kv[1])
    if best_score >= 2:
        return best_mood
    return "mystery"


def detect_story_time(ep: dict, words: list[dict]) -> str:
    """Detect whether the story happens at night, dusk, or daytime ('night' | 'dusk' | 'day')."""
    explicit = str(ep.get("time") or "").strip().lower()
    if explicit in {"night", "dusk", "day"}:
        return explicit
    script_txt = " ".join(str(b.get("text") or "") for b in (ep.get("script") or []) if isinstance(b, dict))
    words_txt = " ".join(str(w.get("w") or "") for w in (words or []))
    raw = words_txt or script_txt
    lower = raw.lower()
    tokens = {bare_ascii(t) for t in re.findall(r"[\w'-]+", raw) if bare_ascii(t)}
    if re.search(r"\b(?:[0-4]\s*h(?:\s*\d{2})?|2[23]\s*h|minuit|hier\s+soir)\b", lower) or len(tokens & NIGHT_KEYWORDS) >= 2:
        return "night"
    if len(tokens & DUSK_KEYWORDS) >= 2 or "diner" in tokens or "restaurant" in tokens or "resto" in tokens:
        return "dusk"
    return "day"


def _ambience_clip_for_set(set_name: str, mood: str = "mystery") -> str:
    s = str(set_name or "").lower()
    if s in {"restaurant", "cafeteria", "diner", "bar", "reception"}:
        return "amb_restaurant"
    if s in {"shop", "supermarket", "pharmacy", "airport"}:
        return "amb_supermarket"
    if s in {"vehicle", "bus", "airplane", "subway", "car"}:
        return "amb_vehicle"
    if s in {"hospital", "clinic"}:
        return "amb_hospital"
    if s in {"street", "gas-station"}:
        return "amb_street"
    if s in {"outdoor", "rooftop", "park", "garden", "schoolyard", "beach", "desert", "pool"}:
        return "roof_wind"
    if s in {"forest", "parking"}:
        return "amb_night_tension" if mood in {"horror", "tension"} else "roof_wind"
    if mood == "horror" and s in {"bedroom", "corridor", "stairwell", "cell", "living", "hotel", "hotel-corridor", "porch", "elevator", "closet"}:
        return "amb_night_tension"
    return "room_tone"


def _music_bed_for_mood(mood: str) -> str:
    return {
        "horror": "bed_tension",
        "tension": "bed_tension",
        "warm": "bed_warm",
        "quirky": "bed_quirky",
        "mystery": "bed_mystery",
    }.get(mood, "bed_mystery")


def build_default_sound(
    shots: list[dict],
    title_idx: int,
    edit: list[dict] | None = None,
    fx_list: list[dict] | None = None,
    mood: str = "mystery",
) -> dict:
    """Build a storytime-aware sound design: location ambiences, semantic foley, transition whooshes, mood-matched ending & underscore bed."""
    bed_clip = _music_bed_for_mood(mood)
    used_clips = {"room_tone", "whoosh_fast", "boom_impact", bed_clip}
    events: list[list] = []
    last_id = shots[-1]["id"]

    # 1. Continuous location-matched ambience beds (crossfade-tiled by sfx_run.py until each `until` cue)
    i = 0
    while i < len(shots):
        amb = _ambience_clip_for_set(shots[i].get("set", ""), mood)
        j = i + 1
        while j < len(shots) and _ambience_clip_for_set(shots[j].get("set", ""), mood) == amb:
            j += 1
        start_cue = shots[i]["id"]
        end_cue = shots[j]["id"] if j < len(shots) else "end"
        used_clips.add(amb)
        events.append([start_cue, amb, 0.13, "onset", end_cue])
        m = i
        while m < j:
            if str(shots[m].get("set", "")) != "classroom":
                m += 1
                continue
            n = m
            while n < j and str(shots[n].get("set", "")) == "classroom":
                n += 1
            used_clips.add("class_murmur")
            events.append([shots[m]["id"], "class_murmur", 0.11, "onset", shots[n]["id"] if n < len(shots) else "end"])
            m = n
        i = j

    look_by_shot = {str(e.get("shot")): str(e.get("look") or "") for e in (edit or []) if isinstance(e, dict)}
    fx_by_shot: dict[str, list[str]] = {}
    for f in (fx_list or []):
        if isinstance(f, dict) and f.get("at"):
            base_sid = str(f["at"]).split("+")[0].split("-")[0]
            fx_by_shot.setdefault(base_sid, []).append(str(f.get("kind") or ""))

    # 2. Semantic foley, transition whooshes & dramatic accents (no paper_land spam or robotic switch_off)
    prev_look = ""
    prev_set = ""
    last_whoosh_idx = -10
    for idx, s in enumerate(shots):
        sid = s["id"]
        cur_set = str(s.get("set") or "")
        size = str(s.get("size") or "").lower()
        accent = str(s.get("accent") or "").lower()
        note_tokens = {bare_ascii(w) for w in re.findall(r"[\w'-]+", f"{s.get('note') or ''} {s.get('beat') or ''}")}
        cur_look = look_by_shot.get(sid, "")
        shot_fxs = fx_by_shot.get(sid, [])

        # Hook attack on S1: crisp whoosh or title_boom so the first second grabs attention
        if idx == title_idx or accent == "hook-title":
            used_clips.add("title_boom")
            events.append([sid, "title_boom", 0.46, "peak"])
        elif idx == 0:
            events.append([f"{sid}+2", "whoosh_fast", 0.22])
            last_whoosh_idx = 0
        elif idx == len(shots) - 1:
            # Mood-matched ending impact (never force an electrical breaker switch_off on warm/funny stories!)
            if mood in {"horror", "tension"}:
                used_clips.add("sub_drop")
                events.append([sid, "sub_drop", 0.34])
            elif mood == "warm":
                used_clips.add("sparkle")
                events.append([f"{sid}+4", "sparkle", 0.18])
            elif mood == "quirky":
                used_clips.add("ding")
                events.append([f"{sid}+4", "ding", 0.22])
            else:
                used_clips.add("boom_impact")
                events.append([sid, "boom_impact", 0.28])
        elif cur_look == "memory" and prev_look != "memory":
            used_clips.add("clock_back")
            events.append([sid, "clock_back", 0.22])
        elif any(k in {"glitch", "freeze", "blackout"} for k in shot_fxs):
            used_clips.add("sub_drop")
            events.append([sid, "sub_drop", 0.30])
        elif any(k in {"flash", "shake", "punch"} for k in shot_fxs):
            used_clips.add("boom_impact")
            events.append([sid, "boom_impact", 0.28])
            if "vfx:shock" in accent:
                used_clips.add("gasp")
                events.append([f"{sid}+4", "gasp", 0.20])
        elif s.get("set") == DIAGRAM:
            used_clips.update(["counter_tick", "power_hum"])
            events.append([f"{sid}+2", "counter_tick", 0.18])
            events.append([f"{sid}+6", "power_hum", 0.12, "onset", shots[min(idx + 1, len(shots) - 1)]["id"]])
        # Specific storytime actions beat generic fallbacks
        elif note_tokens & {"gifle", "gifler", "giflee", "claque", "frappe", "coup", "slap", "slapped", "punch", "hit"}:
            used_clips.add("slap_hit")
            events.append([f"{sid}+6", "slap_hit", 0.30])
        elif note_tokens & {"photo", "polaroid", "appareil", "cliche", "flash", "photographiait", "camera"}:
            used_clips.add("camera_shutter")
            events.append([f"{sid}+4", "camera_shutter", 0.24])
        elif note_tokens & {"caisse", "scanner", "code-barres", "etiquette", "prix", "supermarche", "barcode", "checkout", "register"}:
            used_clips.add("cash_beep")
            events.append([f"{sid}+4", "cash_beep", 0.22])
        elif note_tokens & {"tribunal", "juge", "verdict", "proces", "gavel", "judge", "court", "courtroom"}:
            used_clips.add("gavel_hit")
            events.append([f"{sid}+4", "gavel_hit", 0.24])
        elif note_tokens & {"sirene", "police", "policier", "policiers", "arrestation", "menottes", "siren", "arrested"}:
            used_clips.add("siren_distant")
            events.append([f"{sid}+2", "siren_distant", 0.18])
        elif note_tokens & {"frein", "freins", "freine", "pneu", "pneus", "crissent", "brake", "brakes", "screech", "collision"}:
            used_clips.add("car_brake")
            events.append([f"{sid}+4", "car_brake", 0.24])
        elif note_tokens & {"porte", "armoire", "panneau", "poignee", "grince", "door", "closet", "wardrobe", "creak"}:
            clip = "door_slam" if (note_tokens & {"claque", "ferme", "slam", "slammed"}) else "door_creak"
            used_clips.add(clip)
            events.append([f"{sid}+5", clip, 0.24])
        elif note_tokens & {"coeur", "cardiaque", "respirer", "respiration", "battement", "heart", "heartbeat", "breathing"}:
            clip = "heart_monitor" if cur_set == "hospital" else "heartbeat_loop"
            used_clips.add(clip)
            events.append([f"{sid}+2", clip, 0.22, "onset", shots[min(idx + 1, len(shots) - 1)]["id"]])
        elif "insert" in size:
            if note_tokens & {"telephone", "portable", "message", "texto", "sms", "notification", "ecran", "phone", "messages", "text", "texting", "typed", "screen", "ringing"}:
                used_clips.add("phone_notif")
                events.append([f"{sid}+4", "phone_notif", 0.22])
            elif note_tokens & {"facture", "dossier", "lettre", "enveloppe", "billet", "carte", "feuille", "contrat", "ordonnance", "bill", "folder", "file", "letter", "envelope", "card", "paper", "contract", "receipt", "prescription"}:
                used_clips.add("paper_land")
                events.append([f"{sid}+3", "paper_land", 0.22])
            elif note_tokens & {"verre", "tasse", "cafe", "bouteille", "cle", "cles", "bague", "alliance", "pilule", "glass", "cup", "mug", "coffee", "bottle", "key", "keys", "ring", "pill", "pills"}:
                used_clips.add("clink")
                events.append([f"{sid}+4", "clink", 0.22])
            else:
                # Non-paper object insert: subtle whoosh or soft thud, NEVER paper_land!
                used_clips.add("soft_thud")
                events.append([f"{sid}+4", "soft_thud", 0.20])
        elif accent == "tag":
            used_clips.add("counter_tick")
            events.append([f"{sid}+4", "counter_tick", 0.18])
        elif accent == "stamp":
            used_clips.add("whoosh_fast")
            events.append([f"{sid}+2", "whoosh_fast", 0.16])
            last_whoosh_idx = idx
        elif accent == "vfx:shock":
            used_clips.add("gasp")
            events.append([f"{sid}+4", "gasp", 0.20])
        elif accent == "vfx:focus":
            used_clips.add("sparkle")
            events.append([f"{sid}+5", "sparkle", 0.16])
        elif note_tokens & {"marche", "entre", "sorti", "escalier", "couloir", "approche", "couru", "walked", "entered", "left", "stairs", "hallway", "corridor", "ran", "running", "followed"}:
            used_clips.add("step")
            events.append([f"{sid}+4", "step", 0.18])
        elif prev_set and cur_set != prev_set and (idx - last_whoosh_idx) >= 3:
            # Subtle transition whoosh on scene/location switches (spaced out so it never feels spammy)
            events.append([sid, "whoosh_fast", 0.16])
            last_whoosh_idx = idx

        prev_look = cur_look
        prev_set = cur_set

    # Cut underscore music ~0.4s before the final twist shot on dramatic/mystery stories so sudden silence amplifies the climax!
    music_spec: dict = {"clip": bed_clip}
    if len(shots) >= 4 and mood in {"horror", "tension", "mystery"}:
        music_spec["until"] = f"{last_id}-12"

    return {
        "clips": {k: LIBRARY_CLIPS[k] for k in sorted(used_clips) if k in LIBRARY_CLIPS},
        "events": events,
        "repeats": [],
        "music": music_spec,
        "levels": {"sfx_lu": -4.5, "music_lu": -9.5, "sfx_db": 1.5},
        # built by the studio: sfx_run.py rebuilds it from the code of the shots at every run. Your own sounds go in
        # "extra": [["S4+12", "clink", 0.24]], which is kept.
        "auto": True,
    }


EVOKE_EVERY = 6


def add_evocations(shots: list[dict]) -> int:
    """No more than five shots on a character in a row: the sixth shows what the line talks about instead.

    An episode of 43 shots held one man, his phone and his living room from the first shot to the last, with five
    inserts in all (custom-shortlist-086, 2026-11-19): every shot was right and the whole was one picture. The sets
    written here are no guide (that episode had two on paper and one on screen), so the rule counts shots, not rooms."""
    def on_character(s: dict) -> bool:
        size = str(s.get("size") or "")
        return not any(k in size for k in ("insert", "title", "establishing", "schematic"))

    if len(shots) < 12:
        return 0
    made = 0
    run = 0
    for i, s in enumerate(shots):
        if not on_character(s):
            run = 0
            continue
        run += 1
        if run >= EVOKE_EVERY and 0 < i < len(shots) - 1 and not s.get("accent"):
            s["size"] = "insert"
            s["evoke"] = True
            s["view"] = "front"
            if s.get("move") not in ("push", "still"):
                s["move"] = "push"
            s["note"] = f"evocation: show what this line talks about, not the person saying it — {s.get('note', '')}".strip()
            made += 1
            run = 0
    return made


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("slug")
    ap.add_argument("--project", default=".")
    ap.add_argument("--shots", type=int, default=0, help="force the number of shots")
    args = ap.parse_args()

    root = Path(args.project).resolve()
    ep_path = root / "src" / "episodes" / args.slug / "episode.json"
    words = load(root / "src" / "episodes" / args.slug / "words.json")
    ep = load(ep_path)
    if not isinstance(ep, dict):
        print(f"no episode.json at {ep_path}", file=sys.stderr)
        return 2
    if not isinstance(words, list) or len(words) < 8:
        print("no words.json: run voice first (the shot list is cut on the measured words)", file=sys.stderr)
        return 3

    words = [w for w in words if isinstance(w, dict) and norm(str(w.get("w", "")))]
    if len(words) < 8:
        print("words.json has no usable words", file=sys.stderr)
        return 3
    total_frames = round(float(words[-1].get("e", 0)) * FPS) or (len(words) * 12)
    seconds = total_frames / FPS

    # Dynamic 3-gear pace: fast cold-open hook (~1.8-2.2 s/shot) + brisk narrative rhythm (~2.2 s for shorts/9:16, ~3.1 s for long 16:9 instead of 4.5 s).
    vertical = str(ep.get("aspect", "")).strip() == "9:16"
    if args.shots:
        k = args.shots
    elif seconds <= 36:
        k = max(9, min(20, round(seconds / 1.8), len(words) // 3))
    elif seconds <= 150 or vertical:
        k = max(12, min(round(seconds / 2.2), len(words) // 3))
    else:
        k = max(48, min(round(seconds / 3.1), len(words) // 4))

    keys = title_words(ep)
    beat_map, beat_sets = beat_starts_in_words(ep, words)
    primary_set, secondary_set = infer_story_sets(ep, words, root, args.slug)
    bounds = choose_cuts(words, k, beat_map)
    sci_list = ep.get("science") or []
    has_science = bool(sci_list) and not any("todo" in str(s).lower() for s in sci_list)

    shots: list[dict] = []
    edit: list[dict] = []
    previous_set = ""
    run = 0
    title_idx = -1
    has_source_video = bool((ep.get("source") or {}).get("videoId"))

    # Find which chunk best matches the premise / title card (beat 2 or "et si..." phrase in the opening third)
    best_title_score = 0
    max_title_pos = max(3, len(bounds) // 3)
    for i in range(len(bounds)):
        if i < 1 or i > max_title_pos:
            continue
        start = bounds[i]
        end = bounds[i + 1] if i + 1 < len(bounds) else len(words)
        chunk = words[start:end]
        b_label = next((beat_map[idx] for idx in range(start, end) if idx in beat_map), "")
        chunk_ascii = " ".join(bare_ascii(str(w["w"])) for w in chunk)
        overlap = len({bare_ascii(str(w["w"])) for w in chunk} & keys)
        is_whatif_phrase = "et si " in f"{chunk_ascii} " or "what if " in f"{chunk_ascii} "
        t_score = (
            (15 if ("2" in b_label or "premise" in b_label.lower() or "title" in b_label.lower()) else 0)
            + (25 if is_whatif_phrase else 0)
            + overlap * 3
        )
        if t_score > best_title_score:
            best_title_score = t_score
            title_idx = i
    # For standalone 7-beat What If episodes, ensure a title card exists near the start; for narrative :8005 stories,
    # never force a random title card in the middle of the story unless there is an explicit What If premise!
    if has_source_video and best_title_score < 18:
        title_idx = -1
    elif not has_source_video and title_idx < 0 and len(bounds) >= 4:
        title_idx = min(3, len(bounds) - 2)

    opening = opening_plan(words, bounds, ep)
    variety = opening_variety_note(root, opening["type"])
    if variety:
        opening["note"] = variety
    ep["opening"] = opening
    opening_size = OPENING_SIZE.get(opening["type"], "medium")

    raw_title = ep.get("title") or []
    title_str = " ".join(raw_title) if isinstance(raw_title, list) else str(raw_title)
    has_non_todo_title = bool(title_str.strip()) and "todo" not in title_str.lower() and "… ?" not in title_str

    wi_prev = 0
    prev_size = ""
    prev_view = "front"
    front_run_in_room = 0
    prev_moves: list[str] = []
    insert_count = 0
    since_insert = 99
    look_counts: dict[str, int] = {"memory": 0, "tension": 0}
    max_look_each = max(2, len(bounds) // 10)
    drama_candidates: list[tuple[int, int]] = []  # (drama_score, shot_idx)

    for i in range(len(bounds)):
        start = bounds[i]
        end = bounds[i + 1] if i + 1 < len(bounds) else len(words)
        chunk = words[start:end]
        if not chunk:
            continue
        text = [str(w["w"]).strip() for w in chunk]
        clause_tokens = [bare_ascii(t) for t in text if bare_ascii(t)]
        span = max(18, round(float(chunk[-1].get("e", 0)) * FPS) - round(float(chunk[0].get("s", 0)) * FPS))
        raw_label = " ".join(text[:12])
        label = clean_french_spacing(raw_label) if str(ep.get("lang") or "fr").lower() != "en" else raw_label
        b_label = next((beat_map[idx] for idx in range(start, end) if idx in beat_map), "")
        explicit_beat_set = next((beat_sets[idx] for idx in range(start, end) if idx in beat_sets), "")

        is_title = i == title_idx
        is_turn = has_science and ("4" in b_label or "turn" in b_label.lower() or "cost" in b_label.lower())
        has_digits = has_science and any(re.search(r"\d", t) for t in text)
        if is_title:
            room = explicit_beat_set or (primary_set if primary_set != DIAGRAM else "rooftop")
        elif is_turn or (has_digits and i > max(0, title_idx) and previous_set != DIAGRAM):
            room = DIAGRAM
        elif explicit_beat_set:
            room = explicit_beat_set
        else:
            has_explicit_default = bool(str(ep.get("defaultSet") or ep.get("set") or "").strip())
            # 1. Explicit cutaway location noun in this clause switches set cleanly even when defaultSet is set
            loc_hits = {
                r_name: sum(1 for tok in clause_tokens if tok in {bare_ascii(k) for k in loc_words})
                for r_name, loc_words in CLAUSE_LOCATION_WORDS.items()
            }
            loc_ranked = sorted(loc_hits.items(), key=lambda kv: -kv[1])
            best_loc = next((name for name, sc in loc_ranked if sc >= 1), "")
            if best_loc:
                room = best_loc
            else:
                min_hits = 2 if has_explicit_default else 1
                hits = {
                    room_name: sum(1 for tok in clause_tokens if tok in {bare_ascii(k) for k in words_of})
                    for room_name, words_of in KEYWORDS.items()
                }
                ranked = sorted(hits.items(), key=lambda kv: -kv[1])
                best = next(
                    (name for name, score in ranked if score >= min_hits and (name != DIAGRAM or (has_science and run < 2))),
                    "",
                )
                if best:
                    room = best
                elif set(clause_tokens) & MEMORY_LOOK_WORDS and secondary_set != primary_set:
                    # Flashback / memory clause cuts away from the main room so visual memory beats feel distinct
                    room = secondary_set
                elif previous_set and previous_set != DIAGRAM and (
                    (not has_explicit_default and run < 3)
                    or (has_explicit_default and (run < 8 or not (set(clause_tokens) & {"entre", "sorti", "sortie", "porte", "couloir", "dehors", "entered", "left", "door", "hallway", "corridor", "outside"})))
                ):
                    room = previous_set
                else:
                    # Stay faithful to the story's world (primary_set / secondary_set) — never teleport into classroom/kitchen
                    room = secondary_set if (previous_set == primary_set and run >= 3) else primary_set
        same_room = room == previous_set
        run = run + 1 if same_room else 1
        previous_set = room

        size = infer_shot_size(chunk, i, len(bounds), is_title, room, prev_size, insert_count, since_insert, opening_size)
        prev_size = size
        if size == "insert":
            insert_count += 1
            since_insert = 0
        else:
            since_insert += 1
        if is_title and not label.lower().startswith("title"):
            label = f"title card: {label}"

        accent_hint, look_name, drama_score = infer_clause_accent(
            chunk, i, len(bounds), is_title, size, has_non_todo_title and title_idx < 0 and ep.get("titleCard") is True
        )
        if drama_score >= 3 and 1 <= i < len(bounds) - 1:
            drama_candidates.append((drama_score, i))

        # Alternate champ / contrechamp (`reverse`) + 3/4 & side perspectives so multi-shot scenes never stare at 1 flat wall
        speech_or_react = bool(set(clause_tokens) & SPEECH_REACTION_WORDS) or any(
            c in "".join(str(w.get("p") or "") for w in chunk) for c in "?!"
        )
        crossing_clause = bool(set(clause_tokens) & {"marche", "entre", "sorti", "sortie", "approche", "couloir", "escalier", "porte", "traverse", "avance", "couru", "walked", "entered", "left", "approached", "hallway", "corridor", "stairs", "door", "crossed", "ran", "running", "followed"})
        is_char_shot = room != DIAGRAM and not is_title and "insert" not in size and "establishing" not in size
        if not is_char_shot or not same_room:
            shot_view = "3/4-left" if (is_char_shot and i % 3 == 2) else "front"
            front_run_in_room = 1 if is_char_shot else 0
        # No automatic `reverse`, `left` or `right`: given mechanically they put the framed person's back to the camera
        # in 54 shots out of 252, and side views stack two people on one column (audit 2026-11-16). The diagonal views
        # open another wall and keep the faces; a real reverse shot stays a director's choice on the card.
        elif ("close" in size or "medium" in size) and prev_view == "front" and (speech_or_react or crossing_clause or front_run_in_room >= 2):
            shot_view = "3/4-left" if i % 2 == 0 else "3/4-right"
            front_run_in_room = 0
        elif "wide" in size and prev_view == "front":
            shot_view = "3/4-right" if i % 2 == 0 else "3/4-left"
            front_run_in_room += 1
        else:
            shot_view = "front"
            front_run_in_room += 1
        prev_view = shot_view

        # Vary camera motion (`push`, `pull`, `pan`, `track`, `whip`, `still`) from shot semantics; never repeat 3 times in a row
        if is_title or "insert" in size:
            cand_moves = ["push", "still"]
        elif crossing_clause:
            cand_moves = ["track", "pan", "push"]
        elif drama_score >= 4 and i > 1:
            cand_moves = ["whip", "push", "still"]
        elif "wide" in size or "establishing" in size:
            cand_moves = ["pan", "track", "pull", "push"] if i % 2 == 0 else ["pull", "pan", "still"]
        elif "close" in size:
            cand_moves = ["push", "still", "pull"] if (drama_score >= 2 or i % 2 == 0) else ["still", "push", "pull"]
        else:
            order = ["still", "pan", "push", "pull", "track"]
            rot = i % len(order)
            cand_moves = order[rot:] + order[:rot]
        shot_move = next(
            (m for m in cand_moves if not (len(prev_moves) >= 2 and prev_moves[-1] == m and prev_moves[-2] == m)),
            cand_moves[0],
        )
        prev_moves.append(shot_move)

        shot_entry: dict = {
            "id": f"S{i + 1}",
            "size": size,
            "set": room,
            "view": shot_view,
            "move": shot_move,
            "key": max(10, min(max(10, span - 4), round(span * 0.55))),
            "note": label,
            # the staging card: filled by the agent (stage_shots) before the shot is coded
            "stage": None,
        }
        if accent_hint:
            shot_entry["accent"] = accent_hint
        shots.append(shot_entry)

        if i == 0:
            edit_entry: dict = {"shot": shots[-1]["id"], "at": "f:0"}
            wi_prev = 1
        else:
            # Resolve the exact occurrence index (`word` or `word#nth`) starting from wi_prev, matching plan.py
            target_word = norm(str(chunk[0]["w"]))
            occ = 0
            for idx in range(wi_prev, start + 1):
                if norm(str(words[idx]["w"])) == target_word:
                    occ += 1
            cue = target_word if occ <= 1 else f"{target_word}#{occ}"
            edit_entry = {"shot": shots[-1]["id"], "at": cue}
            wi_prev = start + 1

        if look_name and look_counts.get(look_name, 0) < max_look_each:
            edit_entry["look"] = look_name
            look_counts[look_name] = look_counts.get(look_name, 0) + 1
        edit.append(edit_entry)

    evoked = add_evocations(shots)
    story_mood = detect_story_mood(ep, words)
    story_time = detect_story_time(ep, words)
    ep["mood"] = story_mood
    ep["time"] = story_time
    # Tight 0.25s tail (instead of plan.py's 0.9s dead air) keeps Short retention strong right to the last frame
    ep.setdefault("tail", 0.25)
    # Adaptive subtle underscore bed on by default for new episodes (explicit `"music": false` turns it off)
    ep.setdefault("music", True)
    ep["shots"] = shots
    ep["edit"] = edit
    last_id = shots[-1]["id"]
    fx_list: list[dict] = []

    # 1. Hook punch-in on S1 (0-3s visual grab) or title flash
    if 0 <= title_idx < len(shots):
        fx_list.append({"at": shots[title_idx]["id"], "kind": "flash", "color": "#FFF3DC", "o": 0.42})
    else:
        fx_list.append({"at": f"{shots[0]['id']}+2", "kind": "punch", "len": 10, "amp": 1.11})

    # 2. Scene-cut transitions (whip / dip-black / flash-cut) on location changes & memory flashbacks (capped to stay snappy)
    prev_s_set = shots[0].get("set", "")
    prev_s_look = edit[0].get("look", "") if edit else ""
    trans_count = 0
    for idx in range(1, len(shots) - 1):
        sid = shots[idx]["id"]
        cur_set = shots[idx].get("set", "")
        cur_look = edit[idx].get("look", "") if idx < len(edit) else ""
        if cur_look == "memory" and prev_s_look != "memory":
            fx_list.append({"at": sid, "kind": "flash", "color": "#FFF3DC", "o": 0.55})
            trans_count += 1
        elif cur_set != prev_s_set and trans_count < 4:
            tr_kind = "fade" if story_mood in {"horror", "warm"} else ("whip-left" if idx % 2 == 0 else "whip-right")
            fx_list.append({"at": sid, "kind": tr_kind, "len": 5})
            trans_count += 1
        prev_s_set = cur_set
        prev_s_look = cur_look

    # 3. Mid-episode dramatic fx on up to 3 strongest twists, spaced across the story
    min_fx_gap = max(3, len(shots) // 5)
    picked_fx_indices: list[int] = []
    for _score, s_idx in sorted(drama_candidates, key=lambda kv: (-kv[0], kv[1])):
        if len(picked_fx_indices) >= 3:
            break
        if s_idx == title_idx or any(abs(s_idx - p) < min_fx_gap for p in picked_fx_indices):
            continue
        picked_fx_indices.append(s_idx)
    for s_idx in sorted(picked_fx_indices):
        sid = shots[s_idx]["id"]
        if story_mood == "horror":
            fx_list.append({"at": sid, "kind": "glitch", "len": 7, "amp": 10})
            fx_list.append({"at": sid, "kind": "vignette_pulse", "len": 28, "o": 0.52})
        else:
            fx_list.append({"at": sid, "kind": "punch", "len": 10, "amp": 1.12})
            fx_list.append({"at": sid, "kind": "shake", "len": 6, "amp": 7})

    # 4. Mood-aware climax/ending fx (no more blood-red flash on heartwarming/funny episodes!)
    if story_mood == "horror":
        fx_list.extend([
            {"at": last_id, "kind": "punch", "len": 12, "amp": 1.15},
            {"at": last_id, "kind": "glitch", "len": 8, "amp": 12},
            {"at": last_id, "kind": "vignette_pulse", "len": 36, "o": 0.62},
        ])
    elif story_mood == "tension":
        fx_list.extend([
            {"at": last_id, "kind": "punch", "len": 10, "amp": 1.13},
            {"at": last_id, "kind": "flash", "color": "#FF4455", "o": 0.34},
            {"at": last_id, "kind": "shake", "len": 7, "amp": 9},
        ])
    elif story_mood == "warm":
        fx_list.append({"at": last_id, "kind": "punch", "len": 12, "amp": 1.07})
    else:
        fx_list.extend([
            {"at": last_id, "kind": "punch", "len": 10, "amp": 1.12},
            {"at": last_id, "kind": "flash", "color": "#FFF3DC", "o": 0.28},
        ])

    # Auto-assign narrative `nightmare` / `tension` look on night/horror climaxes when none set yet
    if story_mood == "horror" and len(edit) >= 4:
        for idx in (len(edit) - 2, len(edit) - 1):
            if not edit[idx].get("look"):
                edit[idx]["look"] = "nightmare"
    elif story_mood == "tension" and len(edit) >= 4 and not edit[-1].get("look"):
        edit[-1]["look"] = "tension"
    elif story_mood == "warm" and len(edit) >= 4 and not edit[-1].get("look"):
        edit[-1]["look"] = "revelation"

    ep["fx"] = fx_list
    ep["sound"] = build_default_sound(shots, title_idx, edit, fx_list, mood=story_mood)

    ep_path.write_text(json.dumps(ep, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")

    cuts_per_min = max(0, len(shots) - 1) / max(1.0, seconds) * 60.0
    print(
        f"{len(shots)} shot(s) for {seconds:.1f}s ({seconds / max(1, len(shots)):.2f}s avg, {cuts_per_min:.0f} cuts/min)"
    )
    print(f"opening: {opening['type']} ({opening['why']})" + (" [weak opening]" if opening.get("weak") else ""))
    if opening.get("note"):
        print(f"  note: {opening['note']}")
    if evoked:
        print(f"{evoked} evocation shot(s): after five shots on a character, the next one shows what the line talks about")
    for s, e in zip(shots, edit):
        print(f"  {s['id']:<4} {e['at']:<18} {s['size']:<18} {s['set']:<10} (key f:{s['key']}) {s['note']}")
    print("RESULT_JSON:" + json.dumps({"ok": True, "shots": len(shots), "seconds": round(seconds, 2), "cutsPerMin": round(cuts_per_min, 1)}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
