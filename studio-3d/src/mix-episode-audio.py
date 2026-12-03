#!/usr/bin/env python3
"""Mix voice audio.wav with explicit + auto-extracted 3D scene SFX & contextual ambiences, with voice ducking and audio density QA."""
from __future__ import annotations

import argparse
import json
import math
import os
import pathlib
import re
import shutil
import subprocess
import unicodedata


SFX_ALIASES: dict[str, list[str]] = {
    # Ambiences (location + time aware)
    "room_tone": ["room_tone", "room", "ambient", "tone", "indoor", "study"],
    "amb_living_evening": ["amb_living_evening", "room_tone", "amb_restaurant"],
    "amb_dinner": ["amb_dinner", "amb_restaurant", "room_tone"],
    "amb_restaurant": ["amb_restaurant", "room_tone"],
    "amb_kitchen": ["amb_kitchen", "amb_restaurant", "room_tone"],
    "amb_night_bedroom": ["amb_night_bedroom", "amb_night_tension", "room_tone"],
    "amb_night_tension": ["amb_night_tension", "room_tone"],
    "amb_street": ["amb_street", "roof_wind", "exterior_ambience", "room_tone"],
    "amb_street_night": ["amb_street_night", "amb_night_tension", "roof_wind", "amb_street", "room_tone"],
    "amb_hospital": ["amb_hospital", "room_tone"],
    "amb_supermarket": ["amb_supermarket", "room_tone"],
    "amb_vehicle": ["amb_vehicle", "room_tone"],
    "amb_classroom": ["amb_classroom", "class_murmur", "room_tone"],
    "amb_office": ["amb_office", "room_tone", "class_murmur"],
    "ocean_ambience": ["ocean_ambience", "ocean", "waves", "beach", "sea", "roof_wind", "amb_street", "room_tone"],
    "exterior_ambience": ["amb_street", "roof_wind", "street", "city", "outdoor", "night", "ambient", "room_tone"],
    # Material / prop foley
    "clink": ["clink", "bulb_pop", "ding", "soft_thud"],
    "paper_land": ["paper_land", "paper_rustle", "soft_thud", "land"],
    "paper_rustle": ["paper_rustle", "paper_land", "soft_thud"],
    "copy_click": ["copy_click", "switch_off", "camera_shutter", "counter_tick", "pop"],
    "switch_off": ["switch_off", "copy_click", "soft_thud"],
    "cash_beep": ["cash_beep", "alarm_beep", "ding", "phone_notif"],
    "camera_shutter": ["camera_shutter", "copy_click", "switch_off"],
    "fabric_rustle": ["fabric_rustle", "paper_land", "soft_thud", "catch"],
    "wood_thud": ["wood_thud", "soft_thud", "land", "catch"],
    "soft_thud": ["soft_thud", "land", "catch"],
    "cookie_crunch": ["cookie_crunch", "crack", "soft_thud"],
    # Physical interactions & movement
    "chair_scrape": ["chair_scrape", "wood_thud", "soft_thud"],
    "catch": ["catch", "soft_thud", "paper_land"],
    "door_creak": ["door_creak", "door_open", "chair_scrape", "soft_thud"],
    "door_slam": ["door_slam", "door_close", "boom_impact", "land"],
    "step": ["step", "big_step", "footstep", "tap", "soft_thud"],
    "land": ["land", "soft_thud", "paper_land", "thud"],
    # Camera / transitions / impacts / risers
    "whoosh_fast": ["whoosh_fast", "whoosh_heavy", "fall_whoosh", "whoosh", "swoosh", "swipe", "transition"],
    "whoosh_heavy": ["whoosh_heavy", "whoosh_fast", "title_boom", "whoosh"],
    "boom_impact": ["boom_impact", "title_boom", "sub_drop", "slap_hit", "boom", "impact", "thud", "hit"],
    "title_boom": ["title_boom", "boom_impact", "sub_drop"],
    "sub_drop": ["sub_drop", "drone_hit", "boom_impact"],
    "gavel_hit": ["gavel_hit", "boom_impact", "slap_hit", "soft_thud"],
    "slap_hit": ["slap_hit", "boom_impact", "soft_thud"],
    "riser_tension": ["riser_tension", "power_hum", "whoosh_heavy"],
    "clock_back": ["clock_back", "rewind", "counter_tick"],
    # Overlays & character FX
    "phone_notif": ["phone_notif", "notif", "ding", "chime", "pop"],
    "msg_sent": ["msg_sent", "phone_notif", "pop"],
    "counter_tick": ["counter_tick", "tick", "click", "pop"],
    "gasp": ["gasp", "crowd_gasp", "pop", "ding"],
    "pop": ["pop", "bulb_pop", "paste_pop", "ding"],
    "sparkle": ["sparkle", "chime", "bulb_pop", "ding"],
    "crack": ["crack", "slap_hit", "shatter", "boom_impact"],
    "ding": ["ding", "phone_notif", "sparkle", "pop"],
    "buzzer": ["buzzer", "alarm_beep", "vinyl_stop", "boom_impact"],
    "vinyl_stop": ["vinyl_stop", "switch_off", "boom_impact"],
}

# Token sets for material-based prop foley inference (ASCII-folded lowercase)
CERAMIC_GLASS_TOKENS = frozenset({
    "plate", "assiette", "mug", "tasse", "cup", "glass", "verre", "bottle", "bouteille",
    "dish", "bowl", "bol", "ceramic", "ceramique", "porcelain", "porcelaine", "teapot",
    "theiere", "kettle", "bouilloire", "jar", "bocal", "wine", "vin", "carafe", "vase",
    "cutlery", "couverts", "fork", "fourchette", "knife", "couteau", "spoon", "cuillere",
    "goblet", "flute", "saucer", "soucoupe", "pot", "pan", "casserole", "coffee", "cafe",
    "medicine", "potion", "flask", "fiole",
})
PAPER_TOKENS = frozenset({
    "paper", "papier", "letter", "lettre", "card", "carte", "notebook", "carnet", "journal",
    "bill", "facture", "addition", "ticket", "recu", "receipt", "envelope", "enveloppe",
    "dossier", "folder", "book", "livre", "page", "sheet", "feuille", "banknote", "billet",
    "note", "menu", "newspaper", "report", "rapport", "document", "contract", "contrat",
    "form", "formulaire", "postit", "photo", "polaroid", "flyer", "brochure", "mail",
    "courrier", "check", "cheque", "diploma", "diplome", "exam", "copie", "map", "plan",
})
ELECTRONIC_TOKENS = frozenset({
    "phone", "smartphone", "telephone", "tel", "mobile", "iphone", "remote", "telecommande",
    "laptop", "pc", "computer", "ordinateur", "keyboard", "clavier", "mouse", "souris",
    "button", "bouton", "switch", "interrupteur", "tablet", "tablette", "ipad", "controller",
    "manette", "gamepad", "camera", "appareil", "terminal", "tpe", "scanner", "caisse",
    "register", "cash", "badge", "key", "keys", "cle", "cles", "watch", "montre", "mic",
    "micro", "console", "screen", "ecran", "tv", "monitor", "moniteur", "calculator",
    "calculatrice", "alarm", "reveil", "timer", "bell", "sonnette", "intercom", "interphone",
})
TERMINAL_TOKENS = frozenset({"terminal", "tpe", "scanner", "caisse", "register", "cash", "checkout", "pos"})
FABRIC_TOKENS = frozenset({
    "bag", "sac", "backpack", "cloth", "fabric", "tissu", "clothes", "vetement", "vetements",
    "jacket", "veste", "coat", "manteau", "shirt", "chemise", "towel", "serviette", "blanket",
    "couverture", "pillow", "oreiller", "curtain", "rideau", "plush", "teddy", "peluche",
    "scarf", "echarpe", "purse", "handbag", "sacoche", "groceries", "courses", "shopping",
    "hat", "chapeau", "cap", "casquette", "gloves", "gants", "sweater", "pull", "hoodie",
    "apron", "tablier", "napkin", "laundry", "linge", "sock", "shoe", "chaussure",
})
DOOR_TOKENS = frozenset({"door", "porte", "portail", "gate", "hatch", "trappe"})
WOOD_FURNITURE_TOKENS = frozenset({
    "drawer", "tiroir", "chair", "chaise", "wood", "bois", "wooden", "table", "desk", "bureau",
    "box", "boite", "gift", "cadeau", "briefcase", "valise", "suitcase", "chest", "coffre",
    "cabinet", "armoire", "shelf", "etagere", "crate", "tray", "plateau", "stool", "tabouret",
    "bench", "banc", "counter", "comptoir", "trophy", "trophee", "hammer", "marteau",
})
FOOD_TOKENS = frozenset({
    "cookie", "biscuit", "apple", "pomme", "bread", "pain", "snack", "chips", "food",
    "sandwich", "croissant", "cake", "gateau", "fruit", "burger", "pizza",
})

GRASP_ACTIONS = frozenset({
    "pick_thin_pinch", "carry_body", "drink_handle", "call_ear", "text_view", "film_camera",
    "type_discrete_keys", "play_two_hands", "press_button", "grab", "pick_up", "pickup",
    "take", "put_down", "place", "drop",
})
SIT_STAND_ACTIONS = frozenset({"sit", "sit_down", "stand_up"})
SEATED_ACTIONS = frozenset({"seat", "sit", "sit_down"})
STANDING_ACTIONS = frozenset({"stand", "stand_up", "walk", "walk_to", "walk_line", "walk_navmesh", "pacing", "phone_stand"})
WALK_ACTIONS = frozenset({"walk", "walk_navmesh", "walk_line", "walk_to", "pacing"})
HANDOVER_ACTIONS = frozenset({"handover", "pass", "give", "offer"})
WHIP_SNAP_MOVES = frozenset({"whip", "whip_pan", "snap", "snap_zoom", "punch", "crash_zoom", "swish"})
BRIGHT_LIGHTING = frozenset({"day", "afternoon", "golden", "overcast"})
DARK_LIGHTING = frozenset({"night", "dusk", "storm", "stage"})

STAMP_IMPACT_WORDS = (
    "a eviter", "erreur", "faux", "vrai", "verdict", "stop", "piege", "interdit",
    "danger", "refuse", "correct", "valide", "wrong", "error", "fail", "bad", "good",
    "solution", "contre-exemple", "attention", "alerte",
)
REVERSAL_KEYWORDS = (
    "retournement", "twist", "plot twist", "reversal", "turnaround", "pivot", "climax",
    "revelation", "en realite", "sauf que", "contre-exemple", "verdict", "chute",
    "but actually", "truth is", "en fait", "a eviter", "erreur",
)
RISER_CLIP_HINTS = (
    "riser", "swell", "buildup", "build_up", "tension", "power_hum", "heartbeat",
    "clock_back", "rewind", "whoosh_heavy", "whoosh_fast", "whoosh", "swoosh",
    "title_boom", "vinyl_stop", "drone", "sweep", "transition", "crescendo", "reverse",
)

MIN_AUDIO_COVERAGE = 0.50
HOOK_WINDOW_SEC = 1.0


def _norm_text(value: object) -> str:
    raw = str(value or "")
    folded = unicodedata.normalize("NFKD", raw)
    stripped = "".join(ch for ch in folded if not unicodedata.combining(ch))
    return stripped.lower().strip()


def _tokenize(value: object) -> set[str]:
    norm = _norm_text(value)
    if not norm:
        return set()
    return {tok for tok in re.split(r"[^a-z0-9]+", norm) if tok}


def build_search_dirs(repo_root: pathlib.Path) -> list[pathlib.Path]:
    dirs: list[pathlib.Path] = []
    seen: set[pathlib.Path] = set()

    def add_dir(p: pathlib.Path) -> None:
        try:
            rp = p.resolve()
        except OSError:
            return
        if rp.is_dir() and rp not in seen:
            seen.add(rp)
            dirs.append(rp)

    env_dir = os.environ.get("WHATIF_SFX_LIB_DIR", "").strip()
    if env_dir:
        add_dir(pathlib.Path(env_dir))
    skill_dir = os.environ.get("WHATIF_SKILL_DIR", "").strip()
    if skill_dir:
        add_dir(pathlib.Path(skill_dir) / "studio" / "library" / "sfx")

    data_roots: list[pathlib.Path] = []
    whatif_data = os.environ.get("WHATIF_DATA", "").strip()
    if whatif_data:
        data_roots.append(pathlib.Path(whatif_data))
    data_roots.append(repo_root / "data")

    for root in data_roots:
        add_dir(root / "library" / "sfx")
        projs_dir = root / "projects"
        if projs_dir.is_dir():
            for proj_sfx in sorted(projs_dir.glob("*/library/sfx")):
                add_dir(proj_sfx)

    # Sibling shared skill pack (mirrors scripts/generate-storytime-sfx-pack.py)
    add_dir(repo_root.parent / "what-if-animation" / "studio" / "library" / "sfx")
    return dirs


def find_sfx_clip(clip_name: str, search_dirs: list[pathlib.Path]) -> pathlib.Path | None:
    clean = clip_name.strip().lower()
    if not clean:
        return None
    candidates = [clean, *SFX_ALIASES.get(clean, [])]
    for cand in candidates:
        for d in search_dirs:
            if not d.is_dir():
                continue
            exact = d / cand
            if exact.is_file():
                return exact
            for p in sorted(p for p in d.iterdir() if p.is_file() and p.suffix.lower() in {".mp3", ".wav", ".ogg", ".flac"}):
                stem = p.stem.lower()
                if stem == cand or stem.startswith(cand + "-") or stem.startswith(cand + "_"):
                    return p
    return None


def _resolve_beat_time(beat: dict, cut_start: float, words: list[dict], default: float | None = None) -> float:
    if isinstance(beat, dict):
        if beat.get("atWord") is not None:
            try:
                idx = int(beat["atWord"])
                if 0 <= idx < len(words):
                    return float(words[idx].get("s", cut_start))
            except (TypeError, ValueError):
                pass
        if beat.get("atLocalSec") is not None:
            try:
                return cut_start + float(beat["atLocalSec"])
            except (TypeError, ValueError):
                pass
        if beat.get("atSec") is not None:
            try:
                return float(beat["atSec"])
            except (TypeError, ValueError):
                pass
        if beat.get("at") is not None:
            try:
                return float(beat["at"])
            except (TypeError, ValueError):
                pass
    return cut_start if default is None else default


def _lookup_prop_info(prop_id: str, cut: dict, scenes: dict | None, ep_json: dict) -> dict | None:
    if not prop_id:
        return None
    for piece in cut.get("pieces") or []:
        if isinstance(piece, dict) and str(piece.get("id") or "") == prop_id:
            return piece
    room_name = str(cut.get("room") or "")
    if isinstance(scenes, dict) and room_name in scenes and isinstance(scenes[room_name], dict):
        for item in scenes[room_name].get("items") or []:
            if isinstance(item, dict) and str(item.get("id") or "") == prop_id:
                return item
    for item in ep_json.get("props") or []:
        if isinstance(item, dict) and str(item.get("id") or "") == prop_id:
            return item
    return None


def infer_prop_foley(prop_id: str, prop_info: dict | None = None, mode: str = "grab", action: str = "") -> dict:
    """Infer foley clip & balanced volume from a prop's id, kind, preset, label, model, or material."""
    parts = [prop_id, action]
    if isinstance(prop_info, dict):
        for key in ("id", "label", "kind", "preset", "model", "material", "asset", "role", "title", "name", "category"):
            val = prop_info.get(key)
            if val is not None:
                parts.append(str(val))
    joined = " ".join(p for p in parts if p)
    tokens = _tokenize(joined)
    norm = _norm_text(joined)
    is_place = mode == "place"

    if tokens & DOOR_TOKENS:
        clip = "door_slam" if any(w in norm for w in ("slam", "claque", "bang", "shut")) else "door_creak"
        return {"clip": clip, "vol": 0.44 if clip == "door_slam" else 0.40, "material": "door"}

    if tokens & CERAMIC_GLASS_TOKENS or action == "drink_handle":
        return {"clip": "clink", "vol": 0.42 if is_place else 0.40, "material": "ceramic_glass"}

    if tokens & PAPER_TOKENS or action == "pick_thin_pinch":
        # If pick_thin_pinch is used on a non-paper electronic card/phone, let electronic check win only when explicitly phone/remote
        if not (tokens & {"phone", "smartphone", "remote", "laptop", "keyboard", "camera", "terminal", "tpe"}):
            return {"clip": "paper_land", "vol": 0.40 if is_place else 0.38, "material": "paper"}

    if tokens & ELECTRONIC_TOKENS or action in ("call_ear", "text_view", "film_camera", "type_discrete_keys", "press_button", "play_two_hands", "phone"):
        if tokens & TERMINAL_TOKENS:
            return {"clip": "cash_beep", "vol": 0.40, "material": "electronic_terminal"}
        if "camera" in tokens or action == "film_camera":
            return {"clip": "camera_shutter", "vol": 0.38, "material": "electronic_camera"}
        if "switch" in tokens or "interrupteur" in tokens:
            return {"clip": "switch_off", "vol": 0.38, "material": "electronic_switch"}
        return {"clip": "copy_click", "vol": 0.38 if is_place else 0.36, "material": "electronic"}

    if tokens & FABRIC_TOKENS:
        return {"clip": "fabric_rustle", "vol": 0.36, "material": "fabric"}

    if tokens & FOOD_TOKENS:
        if action == "eat_bite":
            return {"clip": "cookie_crunch", "vol": 0.38, "material": "food"}
        return {"clip": "soft_thud", "vol": 0.34, "material": "food"}

    if tokens & WOOD_FURNITURE_TOKENS:
        return {"clip": "wood_thud", "vol": 0.40 if is_place else 0.38, "material": "wood"}

    return {"clip": "land" if is_place else "soft_thud", "vol": 0.36 if is_place else 0.34, "material": "default"}


def select_room_ambience(cut: dict, scenes: dict | None = None, ep_lighting: str | None = None) -> dict:
    """Select a location- and time-aware ambience profile with presence volume and optional EQ/synth fallback."""
    room_raw = str(cut.get("room") or "").strip()
    room_norm = _norm_text(room_raw)
    room_tokens = _tokenize(room_raw)
    label_norm = _norm_text(cut.get("label") or cut.get("see") or "")
    lighting = _norm_text(cut.get("lighting") or cut.get("time") or cut.get("timeOfDay") or ep_lighting or "")
    mood = _norm_text(cut.get("mood") or "")

    room_meta = scenes.get(room_raw) if isinstance(scenes, dict) and room_raw in scenes else None
    shell_type = _norm_text((room_meta or {}).get("shell", {}).get("type") if isinstance(room_meta, dict) else "")
    explicit_ext = bool(cut.get("exterior") is True or shell_type == "exterior")

    ext_keywords = (
        "street", "rue", "porche", "exterior", "exterieur", "park", "parc", "jardin", "garden",
        "rooftop", "toit", "river", "riviere", "plage", "beach", "mer", "sea", "ocean", "boat",
        "bateau", "cour", "balcon", "terrasse", "parking", "road", "route", "alley", "ruelle",
        "sidewalk", "trottoir", "outdoor", "dehors", "forest", "foret", "campagne", "quai",
    )
    is_exterior = explicit_ext or any(k in room_norm for k in ext_keywords)
    is_night = lighting in ("night", "dusk", "storm") or any(k in room_norm for k in ("night", "nuit")) or mood in ("tension", "suspense", "horror", "eerie")
    is_evening = lighting in ("golden", "dusk", "interior") or any(k in room_norm or k in label_norm for k in ("evening", "soir", "diner", "dinner", "souper"))

    if any(k in room_norm for k in ("plage", "beach", "mer", "sea", "ocean", "boat", "bateau", "port")):
        return {
            "room": room_raw.lower(),
            "profile": "ocean",
            "clip": "ocean_ambience",
            "vol": 0.22,
            "eqFilter": "",
            "synthFilter": "lowpass=f=700,highpass=f=80",
            "lighting": lighting or "day",
            "exterior": True,
        }

    if is_exterior:
        if is_night:
            return {
                "room": room_raw.lower(),
                "profile": "street_night",
                "clip": "amb_street_night",
                "vol": 0.21,
                "eqFilter": "lowpass=f=3200",
                "synthFilter": "lowpass=f=450,highpass=f=55",
                "lighting": lighting or "night",
                "exterior": True,
            }
        return {
            "room": room_raw.lower(),
            "profile": "street_day",
            "clip": "amb_street",
            "vol": 0.22,
            "eqFilter": "",
            "synthFilter": "lowpass=f=950,highpass=f=100",
            "lighting": lighting or "day",
            "exterior": True,
        }

    if any(k in room_norm for k in ("hospital", "hopital", "clinic", "clinique", "urgence", "infirmerie", "medecin")):
        return {
            "room": room_raw.lower(),
            "profile": "hospital",
            "clip": "amb_hospital",
            "vol": 0.21,
            "eqFilter": "",
            "synthFilter": "lowpass=f=500,highpass=f=90",
            "lighting": lighting or "interior",
            "exterior": False,
        }

    if any(k in room_norm for k in ("supermarket", "supermarche", "magasin", "store", "shop", "caisse", "checkout", "epicerie", "grocery", "mall", "boutique")):
        return {
            "room": room_raw.lower(),
            "profile": "supermarket",
            "clip": "amb_supermarket",
            "vol": 0.21,
            "eqFilter": "",
            "synthFilter": "lowpass=f=600,highpass=f=110",
            "lighting": lighting or "interior",
            "exterior": False,
        }

    if any(k in room_norm for k in ("car", "voiture", "bus", "train", "metro", "taxi", "vehicle", "vehicule", "cab", "avion", "plane")):
        return {
            "room": room_raw.lower(),
            "profile": "vehicle",
            "clip": "amb_vehicle",
            "vol": 0.22,
            "eqFilter": "",
            "synthFilter": "lowpass=f=320,highpass=f=45",
            "lighting": lighting or "interior",
            "exterior": False,
        }

    if any(k in room_norm for k in ("cafe", "coffee", "restaurant", "resto", "bistro", "bar", "cantine")):
        return {
            "room": room_raw.lower(),
            "profile": "cafe_restaurant",
            "clip": "amb_restaurant",
            "vol": 0.22 if is_evening or is_night else 0.21,
            "eqFilter": "lowpass=f=4600" if (is_evening or is_night) else "",
            "synthFilter": "lowpass=f=800,highpass=f=120",
            "lighting": lighting or "interior",
            "exterior": False,
        }

    if any(k in room_norm for k in ("dining", "salle_a_manger", "salle a manger", "dinner", "diner", "repas")) or (
        any(k in room_norm for k in ("living", "salon", "sejour")) and ("diner" in label_norm or "dinner" in label_norm or "repas" in label_norm)
    ):
        return {
            "room": room_raw.lower(),
            "profile": "dinner_evening" if (is_evening or is_night) else "dining_room",
            "clip": "amb_dinner",
            "vol": 0.20,
            "eqFilter": "lowpass=f=3000,highpass=f=80",
            "synthFilter": "lowpass=f=520,highpass=f=80",
            "lighting": lighting or "golden",
            "exterior": False,
        }

    if any(k in room_norm for k in ("kitchen", "cuisine", "pantry")):
        return {
            "room": room_raw.lower(),
            "profile": "kitchen",
            "clip": "amb_kitchen",
            "vol": 0.20,
            "eqFilter": "highpass=f=100,lowpass=f=4200",
            "synthFilter": "lowpass=f=560,highpass=f=90",
            "lighting": lighting or "interior",
            "exterior": False,
        }

    if any(k in room_norm for k in ("bedroom", "chambre", "dorm", "dortoir")):
        if is_night:
            return {
                "room": room_raw.lower(),
                "profile": "bedroom_night",
                "clip": "amb_night_bedroom",
                "vol": 0.20,
                "eqFilter": "lowpass=f=2800",
                "synthFilter": "lowpass=f=260,highpass=f=45",
                "lighting": lighting or "night",
                "exterior": False,
            }
        return {
            "room": room_raw.lower(),
            "profile": "bedroom_day",
            "clip": "room_tone",
            "vol": 0.18,
            "eqFilter": "",
            "synthFilter": "lowpass=f=420,highpass=f=65",
            "lighting": lighting or "day",
            "exterior": False,
        }

    if any(k in room_norm for k in ("classroom", "classe", "ecole", "school", "amphi", "lycee", "college")):
        return {
            "room": room_raw.lower(),
            "profile": "classroom",
            "clip": "amb_classroom",
            "vol": 0.19,
            "eqFilter": "lowpass=f=3400",
            "synthFilter": "lowpass=f=700,highpass=f=120",
            "lighting": lighting or "day",
            "exterior": False,
        }

    if any(k in room_norm for k in ("living", "salon", "sejour")):
        if is_evening or is_night:
            return {
                "room": room_raw.lower(),
                "profile": "living_evening",
                "clip": "amb_living_evening",
                "vol": 0.20,
                "eqFilter": "lowpass=f=3600",
                "synthFilter": "lowpass=f=400,highpass=f=60",
                "lighting": lighting or "golden",
                "exterior": False,
            }
        return {
            "room": room_raw.lower(),
            "profile": "living_day",
            "clip": "room_tone",
            "vol": 0.19,
            "eqFilter": "",
            "synthFilter": "lowpass=f=450,highpass=f=70",
            "lighting": lighting or "day",
            "exterior": False,
        }

    if any(k in room_norm for k in ("office", "bureau", "study", "studio", "corridor", "couloir", "hall", "library", "bibliotheque", "waiting", "attente")):
        if is_night:
            return {
                "room": room_raw.lower(),
                "profile": "office_night" if ("office" in room_tokens or "bureau" in room_tokens) else "corridor_night",
                "clip": "amb_night_tension",
                "vol": 0.19,
                "eqFilter": "lowpass=f=2800",
                "synthFilter": "lowpass=f=280,highpass=f=50",
                "lighting": lighting or "night",
                "exterior": False,
            }
        return {
            "room": room_raw.lower(),
            "profile": "office_indoor",
            "clip": "amb_office",
            "vol": 0.19,
            "eqFilter": "",
            "synthFilter": "lowpass=f=440,highpass=f=70",
            "lighting": lighting or "interior",
            "exterior": False,
        }

    if is_night:
        return {
            "room": room_raw.lower(),
            "profile": "indoor_night",
            "clip": "amb_night_tension",
            "vol": 0.19,
            "eqFilter": "lowpass=f=3000",
            "synthFilter": "lowpass=f=260,highpass=f=45",
            "lighting": lighting or "night",
            "exterior": False,
        }
    return {
        "room": room_raw.lower(),
        "profile": "indoor_room",
        "clip": "room_tone",
        "vol": 0.19,
        "eqFilter": "",
        "synthFilter": "lowpass=f=420,highpass=f=60",
        "lighting": lighting or "interior",
        "exterior": False,
    }


def _collect_overlays(cut: dict) -> list[dict]:
    ov_list: list[dict] = []
    if isinstance(cut.get("overlay"), dict):
        ov_list.append(cut["overlay"])
    if isinstance(cut.get("overlays"), list):
        ov_list.extend(ov for ov in cut["overlays"] if isinstance(ov, dict))
    return ov_list


def _overlay_text(ov: dict) -> str:
    parts = []
    for k in ("text", "sub", "title", "subtitle", "header", "badge", "banner", "label", "tone"):
        v = ov.get(k)
        if v:
            parts.append(str(v))
    return _norm_text(" ".join(parts))


def _is_reversal_cut(cut: dict, prev_cut: dict | None, ep_lighting: str | None = None) -> tuple[bool, str]:
    if cut.get("reversal") is True or cut.get("isReversal") is True or cut.get("pivot") is True:
        return True, "explicit_reversal"
    beat = _norm_text(cut.get("beat") or cut.get("beatType") or cut.get("role") or "")
    if beat in ("reversal", "twist", "turnaround", "pivot", "climax", "reveal", "counter_example", "counterexample", "verdict"):
        return True, f"beat:{beat}"
    mood = _norm_text(cut.get("mood") or "")
    if mood in ("twist", "reversal", "shock", "climax"):
        return True, f"mood:{mood}"
    for ov in _collect_overlays(cut):
        otype = _norm_text(ov.get("type") or "")
        otext = _overlay_text(ov)
        if otype in ("stamp", "verdict"):
            return True, f"overlay:{otype}"
        if any(kw in otext for kw in STAMP_IMPACT_WORDS):
            return True, "overlay_contrast"
    text = _norm_text(" ".join(str(cut.get(k) or "") for k in ("label", "see", "note", "intent")))
    if any(kw in text for kw in REVERSAL_KEYWORDS):
        return True, "label_reversal"
    if prev_cut is not None:
        l_prev = _norm_text(prev_cut.get("lighting") or ep_lighting or "")
        l_curr = _norm_text(cut.get("lighting") or ep_lighting or "")
        if (l_prev in BRIGHT_LIGHTING and l_curr in DARK_LIGHTING) or (l_prev in DARK_LIGHTING and l_curr in BRIGHT_LIGHTING):
            return True, f"lighting_shift:{l_prev}->{l_curr}"
    return False, ""


def _actor_is_seated(act: dict) -> bool:
    action = _norm_text(act.get("action") or "")
    if action in SEATED_ACTIONS:
        return True
    if action == "stand_up":
        return False
    if act.get("seatItem") and action not in STANDING_ACTIONS:
        return True
    return False


def _near_door_item(pos: object, room_items: list[dict], radius: float = 0.95) -> dict | None:
    if not (isinstance(pos, (list, tuple)) and len(pos) >= 2):
        return None
    try:
        px = float(pos[0])
        pz = float(pos[2] if len(pos) >= 3 else pos[1])
    except (TypeError, ValueError):
        return None
    for item in room_items:
        if not isinstance(item, dict):
            continue
        desc = " ".join(str(item.get(k) or "") for k in ("id", "role", "asset", "label", "kind"))
        if not (_tokenize(desc) & DOOR_TOKENS):
            continue
        cx = item.get("centerX")
        cz = item.get("centerZ")
        if cx is None or cz is None:
            ipos = item.get("pos")
            if isinstance(ipos, (list, tuple)) and len(ipos) >= 3:
                cx, cz = ipos[0], ipos[2]
        if cx is not None and cz is not None:
            try:
                if math.hypot(px - float(cx), pz - float(cz)) <= radius:
                    return item
            except (TypeError, ValueError):
                pass
    return None


def _emit_walk_footsteps(
    spots: list[dict],
    act: dict,
    c_start: float,
    c_end: float,
    w_start: float,
    w_dur: float,
    cut_id: str,
    vol: float = 0.28,
) -> None:
    action = _norm_text(act.get("action") or "")
    if act.get("plantFeet") and action != "walk_navmesh":
        pos = act.get("pos") or [0, 0, 0]
        start = act.get("from") or [pos[0], pos[2] if len(pos) > 2 else 0]
        end = act.get("walkTo") or act.get("to") or [0, 0.5]
        if (
            isinstance(start, (list, tuple)) and len(start) >= 2 and all(isinstance(v, (int, float)) for v in start[:2])
            and isinstance(end, (list, tuple)) and len(end) >= 2 and all(isinstance(v, (int, float)) for v in end[:2])
        ):
            s2 = [start[0], start[2] if len(start) >= 3 else start[1]]
            e2 = [end[0], end[2] if len(end) >= 3 else end[1]]
            steps = max(2, min(14, math.ceil(math.dist(s2, e2) / 0.36)))
            for step_i in range(1, steps + 1):
                target = step_i / steps
                low, high = 0.0, 1.0
                for _ in range(20):
                    middle = (low + high) / 2
                    braking = max(0.0, (middle - 0.72) / 0.28)
                    if middle + 0.28 * braking**2 * (1 - braking) < target:
                        low = middle
                    else:
                        high = middle
                t = w_start + max(0.25, w_dur) * high
                if c_start <= t < c_end:
                    spots.append({"atSec": round(t, 3), "clip": "step", "vol": vol, "cutId": cut_id, "reason": "footstep"})
            return

    t = max(c_start, w_start + 0.14)
    limit = min(c_end - 0.05, w_start + max(0.3, w_dur) - 0.08)
    count = 0
    while t < limit and count < 14:
        spots.append({"atSec": round(t, 3), "clip": "step", "vol": vol, "cutId": cut_id, "reason": "footstep"})
        t += 0.42
        count += 1


def extract_auto_sfx_events(
    ep_json: dict,
    words: list[dict],
    scenes: dict | None = None,
) -> tuple[list[dict], list[dict]]:
    """Return (spot_events, ambience_events) automatically derived from 3D scene actions, props, transitions, VFX & overlays."""
    spots: list[dict] = []
    ambiences: list[dict] = []

    cuts = ep_json.get("cuts") or []
    ep_lighting = ep_json.get("lighting")
    prev_cut: dict | None = None
    prev_actor_state: dict[str, dict] = {}
    prev_prop_holders: dict[str, str] = {}

    for cut in cuts:
        c_start = float(cut.get("startSec") or 0.0)
        c_end = float(cut.get("endSec") or c_start)
        c_dur = max(0.0, c_end - c_start)
        cut_id = str(cut.get("id") or "")
        if c_dur <= 0.05:
            continue

        room = str(cut.get("room") or "")
        room_items = (scenes.get(room) or {}).get("items") or [] if isinstance(scenes, dict) else []

        # 1. Contextual location + time ambience
        amb = select_room_ambience(cut, scenes=scenes, ep_lighting=ep_lighting)
        prev_amb = ambiences[-1] if ambiences else None
        if (
            prev_amb
            and prev_amb["profile"] == amb["profile"]
            and prev_amb["clip"] == amb["clip"]
            and abs(prev_amb["startSec"] + prev_amb["durSec"] - c_start) < 0.01
        ):
            prev_amb["durSec"] = round(prev_amb["durSec"] + c_dur, 4)
        else:
            ambiences.append({
                **amb,
                "startSec": round(c_start, 4),
                "durSec": round(c_dur, 4),
            })

        # 2. VFX spot sounds
        has_start_impact = False
        for vfx in cut.get("vfx") or []:
            if isinstance(vfx, str):
                v_type = _norm_text(vfx)
                v_t = c_start
            elif isinstance(vfx, dict):
                v_type = _norm_text(vfx.get("type") or "")
                v_t = _resolve_beat_time(vfx, c_start, words, default=float(vfx.get("startSec")) if vfx.get("startSec") is not None else c_start)
            else:
                continue
            if v_type in ("impact_flash", "burst", "camera_shake"):
                spots.append({"atSec": round(v_t, 3), "clip": "boom_impact", "vol": 0.46 if v_type == "impact_flash" else 0.42, "cutId": cut_id, "reason": f"vfx:{v_type}"})
                if abs(v_t - c_start) < 0.25:
                    has_start_impact = True
            elif v_type in ("speed_lines", "whip_blur"):
                spots.append({"atSec": round(v_t, 3), "clip": "whoosh_fast", "vol": 0.38, "cutId": cut_id, "reason": f"vfx:{v_type}"})
            elif v_type == "flashback_glow":
                spots.append({"atSec": round(v_t, 3), "clip": "clock_back", "vol": 0.34, "cutId": cut_id, "reason": "vfx:flashback_glow"})
            elif v_type == "dramatic_vignette":
                spots.append({"atSec": round(v_t, 3), "clip": "sub_drop", "vol": 0.40, "cutId": cut_id, "reason": "vfx:dramatic_vignette"})
                if abs(v_t - c_start) < 0.25:
                    has_start_impact = True
            elif v_type in ("confetti", "petals"):
                spots.append({"atSec": round(v_t, 3), "clip": "sparkle", "vol": 0.34, "cutId": cut_id, "reason": f"vfx:{v_type}"})
            elif "door" in v_type:
                clip = "door_slam" if "slam" in v_type else "door_creak"
                spots.append({"atSec": round(v_t, 3), "clip": clip, "vol": 0.44 if clip == "door_slam" else 0.40, "cutId": cut_id, "reason": f"vfx:{v_type}"})

        # 3. Camera whip / snap / punch / transitions & camera beats
        cam = cut.get("camera") or {}
        cam_move = _norm_text(cam.get("move") or "")
        cam_ease = _norm_text(cam.get("ease") or "")
        if cam_move in WHIP_SNAP_MOVES or cam_ease in ("whip", "snap"):
            is_heavy = cam_move in ("crash_zoom", "punch")
            spots.append({
                "atSec": round(c_start, 3),
                "clip": "whoosh_heavy" if is_heavy else "whoosh_fast",
                "vol": 0.42 if is_heavy else 0.38,
                "cutId": cut_id,
                "reason": f"camera:{cam_move or cam_ease}",
            })

        trans = cut.get("transition")
        trans_type = _norm_text(trans.get("type") if isinstance(trans, dict) else trans)
        if trans_type in ("whip", "whip_blur", "swish", "snap", "zoom", "flash", "whoosh"):
            spots.append({"atSec": round(c_start, 3), "clip": "whoosh_fast", "vol": 0.38, "cutId": cut_id, "reason": f"transition:{trans_type}"})

        for cb in cam.get("beats") or []:
            if not isinstance(cb, dict):
                continue
            bt = _resolve_beat_time(cb, c_start, words)
            cb_move = _norm_text(cb.get("move") or "")
            if cb.get("shake"):
                spots.append({"atSec": round(bt, 3), "clip": "boom_impact", "vol": 0.44, "cutId": cut_id, "reason": "camera_beat:shake"})
            elif cb.get("cut") or cb_move in WHIP_SNAP_MOVES:
                spots.append({"atSec": round(bt, 3), "clip": "whoosh_fast", "vol": 0.34, "cutId": cut_id, "reason": "camera_beat:whip_or_cut"})

        # 4. Overlays (stamps, verdicts, counters, banners, notifs, chats, title cards)
        for ov in _collect_overlays(cut):
            otype = _norm_text(ov.get("type") or "")
            ot = _resolve_beat_time(ov, c_start, words, default=c_start)
            otext = _overlay_text(ov)
            if otype in ("notif", "story", "phone_photo"):
                spots.append({"atSec": round(ot, 3), "clip": "phone_notif", "vol": 0.40, "cutId": cut_id, "reason": f"overlay:{otype}"})
            elif otype == "chat":
                msgs = [m for m in (ov.get("messages") or []) if isinstance(m, dict)]
                if msgs:
                    emitted_chat = 0
                    last_mt = -999.0
                    for m_idx, msg in enumerate(msgs):
                        mt = _resolve_beat_time(msg, c_start, words, default=ot + m_idx * 0.7)
                        if mt - last_mt >= 0.65 and c_start - 0.05 <= mt < c_end and emitted_chat < 3:
                            spots.append({
                                "atSec": round(max(c_start, mt), 3),
                                "clip": "phone_notif" if emitted_chat == 0 else "msg_sent",
                                "vol": 0.38 if emitted_chat == 0 else 0.34,
                                "cutId": cut_id,
                                "reason": "overlay:chat",
                            })
                            last_mt = mt
                            emitted_chat += 1
                else:
                    spots.append({"atSec": round(ot, 3), "clip": "phone_notif", "vol": 0.38, "cutId": cut_id, "reason": "overlay:chat"})
            elif otype == "verdict":
                spots.append({"atSec": round(ot, 3), "clip": "gavel_hit", "vol": 0.46, "cutId": cut_id, "reason": "overlay:verdict"})
                if abs(ot - c_start) < 0.25:
                    has_start_impact = True
            elif otype in ("stamp", "banner") or any(kw in otext for kw in STAMP_IMPACT_WORDS):
                spots.append({"atSec": round(ot, 3), "clip": "boom_impact", "vol": 0.46, "cutId": cut_id, "reason": f"overlay:{otype or 'stamp'}"})
                if abs(ot - c_start) < 0.25:
                    has_start_impact = True
            elif otype == "counter":
                spots.append({"atSec": round(ot, 3), "clip": "counter_tick", "vol": 0.38, "cutId": cut_id, "reason": "overlay:counter"})
            elif otype == "title_card":
                spots.append({"atSec": round(ot, 3), "clip": "title_boom", "vol": 0.44, "cutId": cut_id, "reason": "overlay:title_card"})
                if abs(ot - c_start) < 0.25:
                    has_start_impact = True
            elif otype == "tag":
                spots.append({"atSec": round(ot, 3), "clip": "counter_tick", "vol": 0.34, "cutId": cut_id, "reason": "overlay:tag"})

        # 5. Reversal / turnaround cut impact sting
        is_rev, rev_reason = _is_reversal_cut(cut, prev_cut, ep_lighting=ep_lighting)
        if is_rev and not has_start_impact:
            spots.append({"atSec": round(c_start, 3), "clip": "sub_drop", "vol": 0.44, "cutId": cut_id, "reason": f"reversal:{rev_reason}"})

        # 6. Cut-level handover & door/contact events
        handover = cut.get("handover")
        if isinstance(handover, dict) and not handover.get("continueFrom"):
            ht = _resolve_beat_time(handover, c_start, words, default=c_start + c_dur * 0.45)
            spots.append({"atSec": round(ht, 3), "clip": "catch", "vol": 0.38, "cutId": cut_id, "reason": "handover"})

        contact = cut.get("contact")
        if isinstance(contact, dict):
            ct = _resolve_beat_time(contact, c_start, words, default=c_start + c_dur * 0.45)
            c_intent = _norm_text(contact.get("intention") or "")
            if _tokenize(c_intent) & DOOR_TOKENS:
                clip = "door_slam" if any(w in c_intent for w in ("slam", "claque", "bang")) else "door_creak"
                spots.append({"atSec": round(ct, 3), "clip": clip, "vol": 0.44 if clip == "door_slam" else 0.40, "cutId": cut_id, "reason": "contact:door"})

        cut_action = _norm_text(cut.get("action") or "")
        if _tokenize(cut_action) & DOOR_TOKENS:
            clip = "door_slam" if any(w in cut_action for w in ("slam", "claque", "bang")) else "door_creak"
            spots.append({"atSec": round(c_start + 0.08, 3), "clip": clip, "vol": 0.44 if clip == "door_slam" else 0.40, "cutId": cut_id, "reason": "cut_door"})

        # 7. Actor events: grasp/place, sit/stand, handover, door, footsteps, charFx, beats
        curr_actor_state: dict[str, dict] = {}
        curr_prop_holders: dict[str, str] = {}
        actors_list = [a for a in (cut.get("actors") or []) if isinstance(a, dict)]

        for act in actors_list:
            aid = str(act.get("id") or "")
            action = _norm_text(act.get("action") or "")
            prev_st = prev_actor_state.get(aid)
            same_room_prev = bool(prev_st and prev_st.get("room") == room)

            hold_prop = str(act.get("holdPropId") or (act.get("heldPiece") or {}).get("id") or "").strip()
            if hold_prop:
                curr_prop_holders[hold_prop] = aid

            # 7a. Cross-cut prop transfer (prop changed holder between actors)
            if hold_prop and hold_prop in prev_prop_holders and prev_prop_holders[hold_prop] != aid:
                spots.append({"atSec": round(c_start + 0.10, 3), "clip": "catch", "vol": 0.36, "cutId": cut_id, "reason": f"handover_transfer:{hold_prop}"})

            # 7b. Grasp / pick up / holdPropId
            if hold_prop:
                prev_held = prev_st.get("holdPropId") if same_room_prev else None
                if prev_held != hold_prop or action in GRASP_ACTIONS:
                    p_info = _lookup_prop_info(hold_prop, cut, scenes, ep_json)
                    foley = infer_prop_foley(hold_prop, p_info, mode="grab", action=action)
                    grab_offset = min(0.30, c_dur * 0.25) if action in GRASP_ACTIONS else min(0.14, c_dur * 0.15)
                    spots.append({
                        "atSec": round(c_start + grab_offset, 3),
                        "clip": foley["clip"],
                        "vol": foley["vol"],
                        "cutId": cut_id,
                        "reason": f"grasp:{hold_prop}:{foley['material']}",
                    })
            elif action == "phone":
                if not (same_room_prev and prev_st.get("action") == "phone"):
                    spots.append({"atSec": round(c_start + 0.15, 3), "clip": "copy_click", "vol": 0.36, "cutId": cut_id, "reason": "phone_use"})
            elif action in ("type_discrete_keys", "press_button"):
                spots.append({"atSec": round(c_start + 0.20, 3), "clip": "copy_click", "vol": 0.36, "cutId": cut_id, "reason": f"action:{action}"})
            elif same_room_prev and prev_st.get("holdPropId") and not prev_st.get("released"):
                old_prop = prev_st["holdPropId"]
                # If not transferred to another actor in this cut, actor put it down
                if not any(str(other.get("holdPropId") or "") == old_prop for other in actors_list):
                    p_info = _lookup_prop_info(old_prop, cut, scenes, ep_json)
                    foley = infer_prop_foley(old_prop, p_info, mode="place")
                    spots.append({
                        "atSec": round(c_start + 0.08, 3),
                        "clip": foley["clip"],
                        "vol": foley["vol"],
                        "cutId": cut_id,
                        "reason": f"put_down:{old_prop}:{foley['material']}",
                    })

            # 7c. IK carryProp / prop target contact
            ik = act.get("ik")
            if isinstance(ik, dict):
                reach_in = float(ik.get("reachInSec") if ik.get("reachInSec") is not None else min(0.35, c_dur * 0.30))
                for limb in ("rightArm", "leftArm"):
                    ls = ik.get(limb)
                    if not isinstance(ls, dict):
                        continue
                    carry_prop = str(ls.get("carryProp") or "").strip()
                    tgt = ls.get("target")
                    tgt_prop = tgt.strip() if isinstance(tgt, str) else ""
                    chosen_prop = tgt_prop if (tgt_prop and (_tokenize(tgt_prop) & (TERMINAL_TOKENS | DOOR_TOKENS))) else (carry_prop or tgt_prop)
                    if chosen_prop:
                        p_info = _lookup_prop_info(chosen_prop, cut, scenes, ep_json)
                        foley = infer_prop_foley(chosen_prop, p_info, mode="grab")
                        spots.append({
                            "atSec": round(c_start + reach_in, 3),
                            "clip": foley["clip"],
                            "vol": foley["vol"],
                            "cutId": cut_id,
                            "reason": f"ik:{chosen_prop}:{foley['material']}",
                        })

            # 7d. Explicit releaseAt / release (put down)
            released_here = False
            rel = act.get("releaseAt") if isinstance(act.get("releaseAt"), dict) else (act.get("release") if isinstance(act.get("release"), dict) else None)
            if isinstance(rel, dict):
                released_here = True
                rt = _resolve_beat_time(rel, c_start, words, default=c_start + c_dur * 0.55)
                rel_prop = str(rel.get("propId") or hold_prop or "").strip()
                p_info = _lookup_prop_info(rel_prop, cut, scenes, ep_json) if rel_prop else None
                foley = infer_prop_foley(rel_prop, p_info, mode="place") if rel_prop else {"clip": "land", "vol": 0.36, "material": "default"}
                spots.append({
                    "atSec": round(rt, 3),
                    "clip": foley["clip"],
                    "vol": foley["vol"],
                    "cutId": cut_id,
                    "reason": f"release:{rel_prop or 'prop'}:{foley['material']}",
                })

            # 7e. Sit down / stand up & posture transitions
            curr_seated = _actor_is_seated(act)
            if action in SIT_STAND_ACTIONS:
                spots.append({
                    "atSec": round(c_start + min(0.22, c_dur * 0.2), 3),
                    "clip": "chair_scrape",
                    "vol": 0.38,
                    "cutId": cut_id,
                    "reason": f"posture:{action}",
                })
            elif same_room_prev and prev_st is not None and prev_st.get("seated") != curr_seated:
                spots.append({
                    "atSec": round(c_start + 0.08, 3),
                    "clip": "chair_scrape",
                    "vol": 0.36,
                    "cutId": cut_id,
                    "reason": "posture_transition",
                })

            # 7f. Actor-level handover / pass action
            if action in HANDOVER_ACTIONS or (_norm_text(act.get("holdPose") or "") == "offer" and len(actors_list) >= 2):
                spots.append({
                    "atSec": round(c_start + min(0.30, c_dur * 0.3), 3),
                    "clip": "catch",
                    "vol": 0.36,
                    "cutId": cut_id,
                    "reason": "actor_handover",
                })

            # 7g. Door interaction by actor action, walkTo anchor, or proximity
            walk_to = act.get("walkTo")
            walk_to_is_door = isinstance(walk_to, str) and bool(_tokenize(walk_to) & DOOR_TOKENS)
            if _tokenize(action) & DOOR_TOKENS:
                clip = "door_slam" if any(w in action for w in ("slam", "claque", "bang")) else "door_creak"
                spots.append({"atSec": round(c_start + 0.15, 3), "clip": clip, "vol": 0.44 if clip == "door_slam" else 0.40, "cutId": cut_id, "reason": f"actor_door:{action}"})
            elif walk_to_is_door:
                spots.append({"atSec": round(c_start + max(0.25, c_dur * 0.7), 3), "clip": "door_creak", "vol": 0.40, "cutId": cut_id, "reason": f"walk_to_door:{walk_to}"})
            elif action in WALK_ACTIONS and room_items:
                if _near_door_item(act.get("pos"), room_items) or _near_door_item(walk_to, room_items):
                    spots.append({"atSec": round(c_start + min(0.35, c_dur * 0.25), 3), "clip": "door_creak", "vol": 0.38, "cutId": cut_id, "reason": "door_proximity"})

            # 7h. Footsteps (explicit walks + cross-cut repositioning)
            if action in WALK_ACTIONS:
                w_start = float(act.get("fromSec") if act.get("fromSec") is not None else c_start)
                w_dur = float(act.get("durSec") if act.get("durSec") is not None else c_dur)
                _emit_walk_footsteps(spots, act, c_start, c_end, w_start, w_dur, cut_id, vol=0.28)
            elif same_room_prev and prev_st is not None and not curr_seated and not prev_st.get("seated"):
                p0 = prev_st.get("pos")
                p1 = act.get("pos")
                if (
                    isinstance(p0, (list, tuple)) and len(p0) >= 3
                    and isinstance(p1, (list, tuple)) and len(p1) >= 3
                ):
                    try:
                        dist = math.hypot(float(p1[0]) - float(p0[0]), float(p1[2]) - float(p0[2]))
                        if dist >= 1.2:
                            spots.append({"atSec": round(c_start + 0.08, 3), "clip": "step", "vol": 0.24, "cutId": cut_id, "reason": "arrival_step"})
                            if c_dur > 0.6:
                                spots.append({"atSec": round(c_start + 0.48, 3), "clip": "step", "vol": 0.24, "cutId": cut_id, "reason": "arrival_step"})
                    except (TypeError, ValueError):
                        pass

            # 7i. Actor beats (grasp, release, sit/stand, walk, door, handover)
            beat_seated = curr_seated
            beat_prop = hold_prop
            for beat in act.get("beats") or []:
                if not isinstance(beat, dict):
                    continue
                bt = _resolve_beat_time(beat, c_start, words)
                b_act = _norm_text(beat.get("action") or "")
                b_prop = str(beat.get("holdPropId") or "").strip()

                if b_prop and b_prop != beat_prop:
                    p_info = _lookup_prop_info(b_prop, cut, scenes, ep_json)
                    foley = infer_prop_foley(b_prop, p_info, mode="grab", action=b_act)
                    spots.append({"atSec": round(bt, 3), "clip": foley["clip"], "vol": foley["vol"], "cutId": cut_id, "reason": f"beat_grasp:{b_prop}"})
                    beat_prop = b_prop
                elif b_act in GRASP_ACTIONS:
                    target_p = b_prop or beat_prop
                    p_info = _lookup_prop_info(target_p, cut, scenes, ep_json) if target_p else None
                    foley = infer_prop_foley(target_p, p_info, mode="grab", action=b_act)
                    spots.append({"atSec": round(bt, 3), "clip": foley["clip"], "vol": foley["vol"], "cutId": cut_id, "reason": f"beat_action:{b_act}"})

                b_rel = beat.get("releaseAt") if isinstance(beat.get("releaseAt"), dict) else (beat.get("release") if isinstance(beat.get("release"), dict) else None)
                if isinstance(b_rel, dict):
                    released_here = True
                    rt = _resolve_beat_time(b_rel, c_start, words, default=bt)
                    p_info = _lookup_prop_info(beat_prop, cut, scenes, ep_json) if beat_prop else None
                    foley = infer_prop_foley(beat_prop, p_info, mode="place") if beat_prop else {"clip": "land", "vol": 0.36, "material": "default"}
                    spots.append({"atSec": round(rt, 3), "clip": foley["clip"], "vol": foley["vol"], "cutId": cut_id, "reason": "beat_release"})

                if b_act in SIT_STAND_ACTIONS:
                    spots.append({"atSec": round(bt, 3), "clip": "chair_scrape", "vol": 0.38, "cutId": cut_id, "reason": f"beat_posture:{b_act}"})
                    beat_seated = b_act != "stand_up"
                elif b_act in SEATED_ACTIONS and not beat_seated:
                    spots.append({"atSec": round(bt, 3), "clip": "chair_scrape", "vol": 0.36, "cutId": cut_id, "reason": "beat_sit"})
                    beat_seated = True
                elif b_act in STANDING_ACTIONS and beat_seated:
                    spots.append({"atSec": round(bt, 3), "clip": "chair_scrape", "vol": 0.36, "cutId": cut_id, "reason": "beat_stand"})
                    beat_seated = False

                if b_act in HANDOVER_ACTIONS:
                    spots.append({"atSec": round(bt, 3), "clip": "catch", "vol": 0.36, "cutId": cut_id, "reason": "beat_handover"})

                if _tokenize(b_act) & DOOR_TOKENS:
                    clip = "door_slam" if any(w in b_act for w in ("slam", "claque", "bang")) else "door_creak"
                    spots.append({"atSec": round(bt, 3), "clip": clip, "vol": 0.44 if clip == "door_slam" else 0.40, "cutId": cut_id, "reason": f"beat_door:{b_act}"})

                if b_act in WALK_ACTIONS or beat.get("walkTo") is not None:
                    rem_dur = max(0.3, c_end - bt)
                    _emit_walk_footsteps(spots, {**act, **beat}, c_start, c_end, bt, rem_dur, cut_id, vol=0.28)

            # 7j. Character FX
            for fx in act.get("charFx") or []:
                if not isinstance(fx, dict):
                    continue
                ft = _resolve_beat_time(fx, c_start, words, default=float(fx.get("startSec")) if fx.get("startSec") is not None else c_start)
                ftype = _norm_text(fx.get("type") or "")
                if ftype == "shock_excl":
                    spots.append({"atSec": round(ft, 3), "clip": "gasp", "vol": 0.40, "cutId": cut_id, "reason": "charFx:shock_excl"})
                elif ftype == "sweat_drop":
                    spots.append({"atSec": round(ft, 3), "clip": "pop", "vol": 0.34, "cutId": cut_id, "reason": "charFx:sweat_drop"})
                elif ftype == "sparkles":
                    spots.append({"atSec": round(ft, 3), "clip": "sparkle", "vol": 0.36, "cutId": cut_id, "reason": "charFx:sparkles"})
                elif ftype == "anger_vein":
                    spots.append({"atSec": round(ft, 3), "clip": "crack", "vol": 0.38, "cutId": cut_id, "reason": "charFx:anger_vein"})

            if aid:
                curr_actor_state[aid] = {
                    "room": room,
                    "seated": beat_seated,
                    "holdPropId": "" if released_here else beat_prop,
                    "pos": act.get("pos"),
                    "action": action,
                    "released": released_here,
                }

        prev_cut = cut
        prev_actor_state = curr_actor_state
        prev_prop_holders = curr_prop_holders

    return spots, ambiences


def dedupe_sfx_events(explicit_sfx: list[dict], auto_spots: list[dict]) -> list[dict]:
    """Merge explicit SFX (priority) + auto-derived spots with per-clip cooldown & timestamp dedup."""
    merged: list[dict] = []
    for ex in explicit_sfx:
        if not isinstance(ex, dict) or not str(ex.get("clip") or "").strip():
            continue
        merged.append({**ex, "source": "explicit"})

    # Prioritize stronger/more specific auto events when timestamps tie
    sorted_auto = sorted(
        (sp for sp in auto_spots if isinstance(sp, dict) and str(sp.get("clip") or "").strip()),
        key=lambda sp: (float(sp.get("atSec") or 0.0), -float(sp.get("vol") or 0.3)),
    )

    accepted_auto: list[dict] = []
    for sp in sorted_auto:
        t = float(sp.get("atSec") or 0.0)
        clip = str(sp.get("clip") or "").strip().lower()
        # Explicit SFX take priority: skip same clip within 0.35s, or any auto clip at the same instant (<0.10s)
        if any(
            abs(t - float(ex.get("atSec") or 0.0)) < (0.35 if str(ex.get("clip") or "").strip().lower() == clip else 0.10)
            for ex in merged
        ):
            continue
        # Cooldown for identical clip
        same_cooldown = 0.28 if clip == "step" else 0.45
        if any(str(a.get("clip") or "").strip().lower() == clip and abs(t - float(a.get("atSec") or 0.0)) < same_cooldown for a in accepted_auto):
            continue
        # Avoid stacking unrelated auto clips at the exact same instant (keep higher vol)
        if any(abs(t - float(a.get("atSec") or 0.0)) < 0.06 for a in accepted_auto):
            continue
        accepted_auto.append({**sp, "source": "auto"})

    merged.extend(accepted_auto)
    merged.sort(key=lambda ev: float(ev.get("atSec") or 0.0))
    return merged


def _is_riser_or_buildup_clip(clip_name: str) -> bool:
    norm = _norm_text(clip_name)
    return any(hint in norm for hint in RISER_CLIP_HINTS)


def audit_audio_density(
    ep_json: dict,
    words: list[dict] | None = None,
    merged_spots: list[dict] | None = None,
    ambiences: list[dict] | None = None,
    scenes: dict | None = None,
) -> dict:
    """Audit audio density: >=50% cut coverage, hook sound in first 1.0s, and riser before reversals/climax."""
    words = words or []
    cuts = [c for c in (ep_json.get("cuts") or []) if float(c.get("endSec") or 0.0) - float(c.get("startSec") or 0.0) > 0.05]
    if merged_spots is None:
        explicit = list(ep_json.get("sfx") or [])
        auto_spots, auto_ambs = extract_auto_sfx_events(ep_json, words, scenes=scenes)
        merged_spots = dedupe_sfx_events(explicit, auto_spots)
        if ambiences is None:
            ambiences = auto_ambs

    audible = [
        ev for ev in (merged_spots or [])
        if str(ev.get("clip") or "").strip() and float(ev.get("vol") if ev.get("vol") is not None else 0.30) > 0.02
    ]

    issues: list[dict] = []
    if not cuts:
        return {
            "ok": True,
            "totalCuts": 0,
            "coveredCuts": 0,
            "coverageRatio": 1.0,
            "silentCuts": [],
            "hasHookSound": False,
            "reversalCuts": [],
            "issues": [],
            "ambienceCount": len(ambiences or []),
            "spotCount": len(audible),
        }

    # 1. Coverage check (>= 50% of cuts)
    silent_cuts: list[str] = []
    covered_cuts = 0
    for idx, cut in enumerate(cuts):
        c_start = float(cut.get("startSec") or 0.0)
        c_end = float(cut.get("endSec") or c_start)
        cid = str(cut.get("id") or f"C{idx + 1:02d}")
        is_last = idx == len(cuts) - 1
        has_sfx = any(
            (c_start - 0.05) <= float(ev.get("atSec") or 0.0) <= (c_end if is_last else c_end - 0.001)
            for ev in audible
        )
        if has_sfx:
            covered_cuts += 1
        else:
            silent_cuts.append(cid)

    total_cuts = len(cuts)
    coverage_ratio = covered_cuts / total_cuts
    if coverage_ratio < MIN_AUDIO_COVERAGE:
        pct = round(coverage_ratio * 100, 1)
        sample_silent = ", ".join(silent_cuts[:6])
        issues.append({
            "code": "LOW_AUDIO_DENSITY",
            "severity": "warning",
            "cutId": silent_cuts[0] if silent_cuts else None,
            "silentCuts": silent_cuts,
            "measure": {
                "coveredCuts": covered_cuts,
                "totalCuts": total_cuts,
                "coveragePct": pct,
                "minPct": int(MIN_AUDIO_COVERAGE * 100),
            },
            "detail": f"Seulement {covered_cuts}/{total_cuts} coupes ({pct}%) ont un SFX audible (minimum 50 %) ; coupes silencieuses : {sample_silent}",
            "hint": f"Ajoute des bruitages narratifs ou transitions sur les coupes silencieuses ({sample_silent}) via studio3d_set_sfx (ex. whoosh_fast, clink, paper_land, chair_scrape, boom_impact) pour dépasser 50 % de couverture.",
        })

    # 2. First-second hook sound check (0.0 .. 1.0s)
    first_start = float(cuts[0].get("startSec") or 0.0)
    hook_end = first_start + HOOK_WINDOW_SEC
    has_hook_sound = any(first_start - 0.05 <= float(ev.get("atSec") or 0.0) <= hook_end for ev in audible)
    first_event_sec = min((float(ev.get("atSec") or 0.0) for ev in audible), default=None)
    if not has_hook_sound:
        first_cid = str(cuts[0].get("id") or "C01")
        issues.append({
            "code": "NO_HOOK_SOUND",
            "severity": "warning",
            "cutId": first_cid,
            "measure": {
                "firstEventSec": round(first_event_sec, 3) if first_event_sec is not None else None,
                "hookWindowSec": HOOK_WINDOW_SEC,
            },
            "detail": f"Aucun événement SFX dans la première seconde (0.0–{HOOK_WINDOW_SEC:.1f}s) sur {first_cid}",
            "hint": f"Ajoute un son d'accroche dès l'ouverture (atSec <= 0.8s sur {first_cid}, ex. whoosh_fast, boom_impact, phone_notif, clink ou door_creak via studio3d_set_sfx) pour capter l'attention immédiatement.",
        })

    # 3. Riser / build-up before reversal / pivot / stamp / climax cut
    ep_lighting = ep_json.get("lighting")
    reversal_cuts: list[dict] = []
    for idx in range(1, len(cuts)):
        is_rev, reason = _is_reversal_cut(cuts[idx], cuts[idx - 1], ep_lighting=ep_lighting)
        if is_rev:
            reversal_cuts.append({"cut": cuts[idx], "index": idx, "reason": reason})

    # For episodes >= 5 cuts without explicit reversal markers, check late climax cut
    if not reversal_cuts and total_cuts >= 5:
        climax_candidate = None
        for idx in range(total_cuts // 2, total_cuts):
            c = cuts[idx]
            cam_c = _norm_text((c.get("camera") or {}).get("cam") or "")
            has_intense_vfx = any(
                _norm_text(v.get("type") if isinstance(v, dict) else v) in ("impact_flash", "burst", "camera_shake", "dramatic_vignette")
                for v in (c.get("vfx") or [])
            )
            if has_intense_vfx or cam_c == "close":
                climax_candidate = {"cut": c, "index": idx, "reason": "late_climax"}
                break
        if climax_candidate is None:
            c_idx = max(2, round((total_cuts - 1) * 0.7))
            climax_candidate = {"cut": cuts[c_idx], "index": c_idx, "reason": "episode_climax"}
        reversal_cuts.append(climax_candidate)

    for rev in reversal_cuts:
        rc = rev["cut"]
        rc_id = str(rc.get("id") or f"C{rev['index'] + 1:02d}")
        t_rev = float(rc.get("startSec") or 0.0)
        win_start = max(0.0, t_rev - 2.6)
        win_end = t_rev + 0.15
        has_riser = any(
            win_start <= float(ev.get("atSec") or 0.0) <= win_end and _is_riser_or_buildup_clip(str(ev.get("clip") or ""))
            for ev in audible
        )
        if not has_riser:
            suggested_t = round(max(0.0, t_rev - 1.5), 2)
            issues.append({
                "code": "MISSING_REVERSAL_RISER",
                "severity": "warning",
                "cutId": rc_id,
                "measure": {
                    "reversalCutId": rc_id,
                    "reversalAtSec": round(t_rev, 3),
                    "windowStartSec": round(win_start, 3),
                    "reason": rev["reason"],
                },
                "detail": f"Aucune montée sonore / riser avant le retournement ou temps fort {rc_id} ({t_rev:.2f}s)",
                "hint": f"Ajoute une montée sonore (ex. riser_tension ou whoosh_heavy vers {suggested_t:.2f}s, juste avant {rc_id}) via studio3d_set_sfx pour annoncer le retournement.",
            })
            break  # One clear warning per episode avoids noisy duplicates

    return {
        "ok": len(issues) == 0,
        "totalCuts": total_cuts,
        "coveredCuts": covered_cuts,
        "coverageRatio": round(coverage_ratio, 3),
        "silentCuts": silent_cuts,
        "hasHookSound": has_hook_sound,
        "reversalCuts": [str(r["cut"].get("id") or "") for r in reversal_cuts],
        "issues": issues,
        "ambienceCount": len(ambiences or []),
        "spotCount": len(audible),
    }


def build_ffmpeg_mix_plan(
    voice_wav: pathlib.Path,
    merged_spots: list[dict],
    ambiences: list[dict],
    search_dirs: list[pathlib.Path],
) -> dict:
    """Build ffmpeg inputs, filter_complex graph (separate spot & ambience voice-ducked buses), and metadata."""
    inputs: list[str] = ["-i", str(voice_wav)]
    filter_parts: list[str] = ["[0:a]aformat=sample_rates=44100:channel_layouts=stereo,asplit=3[v_mix][v_sc_spot][v_sc_amb]"]
    spot_labels: list[str] = []
    amb_labels: list[str] = []
    used: list[dict] = []
    missing: list[str] = []
    synthesized_ambiences: list[str] = []

    idx = 1
    for ev in merged_spots:
        clip = str(ev.get("clip") or "").strip()
        if not clip:
            continue
        p = find_sfx_clip(clip, search_dirs)
        if not p:
            missing.append(clip)
            continue
        at_ms = max(0, round(float(ev.get("atSec") or 0.0) * 1000))
        vol = float(ev.get("vol") if ev.get("vol") is not None else 0.36)
        vol = max(0.02, min(1.0, vol))
        inputs += ["-i", str(p)]
        lbl = f"s{idx}"
        filter_parts.append(
            f"[{idx}:a]aformat=sample_rates=44100:channel_layouts=stereo,volume={vol:.3f},adelay={at_ms}|{at_ms}[{lbl}]"
        )
        spot_labels.append(f"[{lbl}]")
        used.append({
            "clip": clip,
            "file": p.name,
            "atSec": round(at_ms / 1000.0, 3),
            "vol": round(vol, 3),
            "kind": "spot",
            "source": ev.get("source", "auto"),
            **({"reason": ev["reason"]} if ev.get("reason") else {}),
        })
        idx += 1

    # Continuous location- & time-aware ambiences (looped file or procedural ffmpeg synthesis fallback)
    for amb in ambiences:
        at_ms = max(0, round(float(amb["startSec"]) * 1000))
        dur = max(0.2, float(amb["durSec"]))
        vol = max(0.05, min(0.45, float(amb.get("vol") or 0.19)))
        fade_in = min(0.18, dur * 0.2)
        fade_out = min(0.22, dur * 0.25)
        fade_out_st = max(0.0, dur - fade_out)
        eq_filter = str(amb.get("eqFilter") or "").strip()
        eq_chain = f"{eq_filter}," if eq_filter else ""

        p = find_sfx_clip(amb["clip"], search_dirs)
        lbl = f"a{idx}"
        if p:
            inputs += ["-stream_loop", "-1", "-i", str(p)]
            filter_parts.append(
                f"[{idx}:a]atrim=0:{dur:.3f},asetpts=PTS-STARTPTS,aformat=sample_rates=44100:channel_layouts=stereo,"
                f"{eq_chain}afade=t=in:st=0:d={fade_in:.3f},afade=t=out:st={fade_out_st:.3f}:d={fade_out:.3f},"
                f"volume={vol:.3f},adelay={at_ms}|{at_ms}[{lbl}]"
            )
            used.append({
                "clip": amb["clip"],
                "profile": amb.get("profile", "indoor_room"),
                "file": p.name,
                "atSec": round(at_ms / 1000.0, 3),
                "durSec": round(dur, 3),
                "vol": round(vol, 3),
                "kind": "ambience",
                "synthesized": False,
            })
        else:
            # Graceful procedural ffmpeg room/exterior noise bed — mixing NEVER crashes
            synth_filter = str(amb.get("synthFilter") or "lowpass=f=420,highpass=f=60")
            inputs += ["-f", "lavfi", "-i", f"anoisesrc=color=pink:amplitude=0.045:sample_rate=44100:duration={dur:.3f}"]
            filter_parts.append(
                f"[{idx}:a]aformat=sample_rates=44100:channel_layouts=stereo,{synth_filter},"
                f"afade=t=in:st=0:d={fade_in:.3f},afade=t=out:st={fade_out_st:.3f}:d={fade_out:.3f},"
                f"volume={vol:.3f},adelay={at_ms}|{at_ms}[{lbl}]"
            )
            synthesized_ambiences.append(amb["clip"])
            used.append({
                "clip": amb["clip"],
                "profile": amb.get("profile", "indoor_room"),
                "file": "<synthesized>",
                "atSec": round(at_ms / 1000.0, 3),
                "durSec": round(dur, 3),
                "vol": round(vol, 3),
                "kind": "ambience",
                "synthesized": True,
            })
        amb_labels.append(f"[{lbl}]")
        idx += 1

    mix_inputs = ["[v_mix]"]
    if spot_labels:
        if len(spot_labels) == 1:
            filter_parts.append(f"{spot_labels[0]}anull[spot_bus]")
        else:
            filter_parts.append(
                "".join(spot_labels) + f"amix=inputs={len(spot_labels)}:duration=longest:dropout_transition=1:normalize=0[spot_bus]"
            )
        # Light sidechain ducking on spot SFX so foley/impacts stay punchy without fighting speech
        filter_parts.append(
            "[spot_bus][v_sc_spot]sidechaincompress=threshold=0.03:ratio=2.5:attack=10:release=140[spot_ducked]"
        )
        mix_inputs.append("[spot_ducked]")
    else:
        filter_parts.append("[v_sc_spot]anullsink")

    if amb_labels:
        if len(amb_labels) == 1:
            filter_parts.append(f"{amb_labels[0]}anull[amb_bus]")
        else:
            filter_parts.append(
                "".join(amb_labels) + f"amix=inputs={len(amb_labels)}:duration=longest:dropout_transition=1:normalize=0[amb_bus]"
            )
        # Deeper smooth voice ducking on continuous ambiences: audible (~0.18-0.24) in pauses, ducks cleanly under speech
        filter_parts.append(
            "[amb_bus][v_sc_amb]sidechaincompress=threshold=0.02:ratio=6.0:attack=25:release=280[amb_ducked]"
        )
        mix_inputs.append("[amb_ducked]")
    else:
        filter_parts.append("[v_sc_amb]anullsink")

    if len(mix_inputs) > 1:
        filter_parts.append(
            "".join(mix_inputs)
            + f"amix=inputs={len(mix_inputs)}:duration=first:dropout_transition=1:normalize=0,alimiter=limit=0.95:attack=5:release=50[out]"
        )

    return {
        "inputs": inputs,
        "filterParts": filter_parts,
        "hasMixLayers": len(mix_inputs) > 1,
        "used": used,
        "missing": sorted(set(missing)),
        "synthesizedAmbiences": sorted(set(synthesized_ambiences)),
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--episode-dir", required=True)
    ap.add_argument("--repo-root", required=True)
    args = ap.parse_args()

    ep_dir = pathlib.Path(args.episode_dir).resolve()
    repo_root = pathlib.Path(args.repo_root).resolve()
    ep_json = json.loads((ep_dir / "episode_3d.json").read_text("utf-8"))
    words_path = ep_dir / "words.json"
    words = json.loads(words_path.read_text("utf-8")) if words_path.is_file() else []
    scenes_path = ep_dir / "scenes_compiled.json"
    scenes = json.loads(scenes_path.read_text("utf-8")) if scenes_path.is_file() else {}

    explicit_sfx = list(ep_json.get("sfx") or [])
    auto_spots, ambiences = extract_auto_sfx_events(ep_json, words, scenes=scenes)
    merged_spots = dedupe_sfx_events(explicit_sfx, auto_spots)
    audio_qa = audit_audio_density(ep_json, words, merged_spots, ambiences, scenes=scenes)

    voice_wav = ep_dir / "audio.wav"
    out_wav = ep_dir / "audio_mixed.wav"
    report_path = ep_dir / "audio_mix_report.json"

    if not voice_wav.is_file():
        report = {
            "ok": True,
            "mixed": False,
            "reason": "no_voice_wav",
            "ambiences": ambiences,
            "audioQa": audio_qa,
        }
        report_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
        print(json.dumps(report))
        return

    search_dirs = build_search_dirs(repo_root)
    plan = build_ffmpeg_mix_plan(voice_wav, merged_spots, ambiences, search_dirs)

    if not plan["hasMixLayers"]:
        shutil.copy2(voice_wav, out_wav)
        report = {
            "ok": True,
            "mixed": False,
            "out": str(out_wav),
            "reportPath": str(report_path),
            "clipsCount": 0,
            "ambiences": ambiences,
            "missingClips": plan["missing"],
            "synthesizedAmbiences": plan["synthesizedAmbiences"],
            "audioQa": audio_qa,
        }
        report_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
        print(json.dumps(report))
        return

    cmd = [
        "ffmpeg", "-y", "-v", "error", *plan["inputs"],
        "-filter_complex", ";".join(plan["filterParts"]),
        "-map", "[out]", "-c:a", "pcm_s16le", str(out_wav),
    ]
    subprocess.run(cmd, check=True)
    report = {
        "ok": True,
        "mixed": True,
        "out": str(out_wav),
        "reportPath": str(report_path),
        "clipsCount": len(plan["used"]),
        "clips": plan["used"],
        "ambiences": ambiences,
        "missingClips": plan["missing"],
        "synthesizedAmbiences": plan["synthesizedAmbiences"],
        "audioQa": audio_qa,
    }
    report_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(report))


if __name__ == "__main__":
    main()
