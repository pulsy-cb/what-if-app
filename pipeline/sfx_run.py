"""Resilient Step 7 (SFX + music bed): runs the skill's ElevenLabs generator when possible, and
transparently falls back to the studio's 40 cached `library/sfx/` clips when ElevenLabs is unavailable
or a custom prompt is not yet in cache. Always writes `public/<slug>/sfx.wav`, `public/<slug>/music.wav`,
and updates `src/episodes/<slug>/timeline.json` before `render`.

    python3 pipeline/sfx_run.py <slug> [--dry]
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
import urllib.request
import wave
from pathlib import Path
from typing import Any

import numpy as np

from shotlist import LIBRARY_CLIPS, build_default_sound

SR = 44100


def load_json(p: Path, default: Any = None) -> Any:
    try:
        return json.loads(p.read_text(encoding="utf-8")) if p.is_file() else default
    except Exception:
        return default


def save_json(p: Path, data: Any) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")


def norm(w: str) -> str:
    return re.sub(r"[^\w']", "", w.lower().replace("\u2019", "'"))


CUE_RE = re.compile(r"^(?P<base>[^+\-#]+?)(?:#(?P<nth>\d+))?(?P<off>[+-]\d+)?$")


def resolve_cue(cue: Any, words: list[dict], fps: int, segments: list[dict], shot_ids: list[str]) -> int:
    s = str(cue).strip()
    if s.startswith("w:"):
        s = s[2:]
    if s.startswith("f:"):
        return max(0, int(round(float(s[2:]))))
    if s.startswith("s:"):
        return max(0, int(round(float(s[2:]) * fps)))
    m = CUE_RE.match(s)
    if not m:
        return 0
    base, nth, off = m["base"], int(m["nth"] or 1), int(m["off"] or 0)
    if base.lower() == "end" and segments:
        return max(0, int(segments[-1].get("b", 0)) + off)
    if base in shot_ids:
        segs = [seg for seg in segments if seg.get("shot") == base]
        if segs:
            idx = min(len(segs) - 1, max(0, nth - 1))
            return max(0, int(segs[idx]["a"]) + off)
    target = norm(base)
    seen = 0
    for w in words:
        if norm(str(w.get("w", ""))) == target:
            seen += 1
            if seen == nth:
                return max(0, int(round(float(w.get("s", 0)) * fps)) + off)
    if s and s not in {"0", "f:0", "s:0"}:
        print(f"[sfx] warning: unresolved cue '{cue}' -> f:0", file=sys.stderr)
    return 0


PLACE_ALIASES = {
    "study": "office", "school": "classroom", "class": "classroom", "road": "street", "yard": "garden",
    "metro": "subway", "gare": "subway", "aeroport": "airport", "foret": "forest", "bois": "forest",
    "plage": "beach", "mer": "beach", "piscine": "pool", "laverie": "laundromat", "pharmacie": "pharmacy",
    "station": "gas-station", "palier": "porch", "garage": "parking", "motel": "hotel",
    "placard": "closet", "armoire": "closet", "dressing": "closet", "wardrobe": "closet",
    "toilettes": "bathroom", "douche": "bathroom",
}
QUIET_FOLEY = {"pop", "paper_land", "soft_thud", "clink", "counter_tick", "gasp", "sparkle", "step", "phone_notif", "whoosh_fast"}
GLASSY = {"glass", "bottle", "mug", "cup", "keys", "key", "plate", "tray", "bucket", "ring", "pills"}
PAPER_PROPS = {"paper", "crumpled", "book", "folder", "letter", "bill", "envelope", "document", "card", "cash"}
VFX_CLIP = {
    "shock": ("gasp", 0.22),
    "focus": ("whoosh_fast", 0.16),
    "question": ("pop", 0.14),
    "anger": ("crack", 0.18),
    "sweat": ("gasp", 0.14),
    "idea": ("ding", 0.18),
    "sparkle": ("sparkle", 0.16),
}


def _iter_shot_sources(ep_dir: Path) -> list[tuple[str, str]]:
    """Return [(shot_id, code), ...] from modular shots/S*.tsx, falling back to monolithic shots.tsx."""
    shot_files = sorted((ep_dir / "shots").glob("S*.tsx")) if (ep_dir / "shots").is_dir() else []
    if shot_files:
        out: list[tuple[str, str]] = []
        for f in shot_files:
            try:
                out.append((f.stem, f.read_text(encoding="utf-8")))
            except OSError:
                continue
        return out
    mono = ep_dir / "shots.tsx"
    if not mono.is_file():
        return []
    try:
        src = mono.read_text(encoding="utf-8")
    except OSError:
        return []
    matches = list(re.finditer(r"^export\s+const\s+(S\d+)\b", src, re.M))
    out = []
    for i, m in enumerate(matches):
        start = m.start()
        end = matches[i + 1].start() if i + 1 < len(matches) else len(src)
        out.append((m[1], src[start:end]))
    return out


def real_places(ep_dir: Path) -> dict[str, str]:
    """Where each shot really is: the place its code uses, not the guess of the shot list.

    The shot list wrote `study` on shots that the code set in the classroom, and the ambience followed the guess."""
    shared_chunks: list[str] = []
    for cand in (ep_dir / "shared.tsx", ep_dir / "shots.tsx"):
        try:
            if cand.is_file():
                shared_chunks.append(cand.read_text(encoding="utf-8"))
        except OSError:
            pass
    if not shared_chunks:
        return {}
    shared = "\n".join(shared_chunks)
    recipes = {
        m[1]: PLACE_ALIASES.get(m[3], m[3])
        for m in re.finditer(r"(?:export\s+)?const\s+(\w+)\s*=\s*place\(\s*(['\"])([\w-]+)\2", shared)
    }
    out: dict[str, str] = {}
    for sid, code in _iter_shot_sources(ep_dir):
        m = re.search(r"\bplace:\s*(\w+)", code)
        if m and m[1] in recipes:
            out[sid] = recipes[m[1]]
    return out


def code_events(ep_dir: Path, lens: dict[str, int]) -> dict[str, list[list]]:
    """The sounds the picture asks for, read in the code of each shot and set on the frame of the effect.

    The sound used to be decided from the shot list, before any shot was written: 701 shots of 891 had no sound at all
    while their code held 171 vfx, 89 tags, 82 walks and 22 bursts (26 episodes, 2026-11-16)."""
    out: dict[str, list[list]] = {}
    for sid, code in _iter_shot_sources(ep_dir):
        n = max(8, int(lens.get(sid, 60)))
        evs: list[list] = []

        def add(at: int, clip: str, gain: float, align: str = "onset") -> None:
            at = max(0, min(n - 3, int(at)))
            if not any(e[1] == clip and abs(int(str(e[0]).split("+")[1]) - at) < 6 for e in evs):
                evs.append([f"{sid}+{at}", clip, gain] + ([align] if align != "onset" else []))

        m = re.search(r"\bburst:\s*\{[^{}]*?\bat:\s*(\d+)", code)
        if m:
            add(int(m[1]), "title_boom", 0.34, "peak")
        m = re.search(r"\btag:\s*\{([^{}]*)\}", code)
        if m:
            at = re.search(r"\bat:\s*(\d+)", m[1])
            add(int(at[1]) if at else 4, "counter_tick", 0.18)
        m = re.search(r"\bstamp:\s*\{([^{}]*)\}", code)
        if m:
            at = re.search(r"\bat:\s*(\d+)", m[1])
            add(int(at[1]) if at else 2, "pop", 0.16)
        for obj in re.findall(r"\{[^{}]*\}", code):
            at = re.search(r"\bat:\s*(\d+)", obj)
            kind = re.search(r"\bkind:\s*(['\"])([\w-]+)\1", obj)
            if at and kind and kind[2] in VFX_CLIP:
                add(int(at[1]), VFX_CLIP[kind[2]][0], VFX_CLIP[kind[2]][1])
            if at and re.search(r"\bact:\s*(['\"])(slam|bang)\1", obj):
                add(int(at[1]) + 6, "door_slam", 0.24)
            if at and re.search(r"\bact:\s*(['\"])(slap|punch|push)\1", obj):
                add(int(at[1]) + 5, "slap_hit", 0.28)
            if at and re.search(r"\bshake:\s*[1-9]", obj):
                add(int(at[1]), "boom_impact", 0.24)
            if at and re.search(r"\bcut:\s*true\b", obj):
                add(int(at[1]), "whoosh_fast", 0.16)
        if re.search(r"^\s*\{?[^\n]*\bact:\s*(['\"])(slam|bang)\1", code, re.M) and not any(e[1] == "door_slam" for e in evs):
            add(6, "door_slam", 0.24)
        if re.search(r"^\s*\{?[^\n]*\bact:\s*(['\"])(slap|punch|push)\1", code, re.M) and not any(e[1] == "slap_hit" for e in evs):
            add(6, "slap_hit", 0.28)
        if re.search(r"\bmove:\s*(['\"])whip\1", code):
            add(1, "whoosh_fast", 0.18)
        what = re.search(r"\bhold:\s*(?:\{\s*what:\s*)?(['\"])([\w-]+)\1", code)
        held_name = what[2] if what else ""
        glassy = held_name in GLASSY
        papery = held_name in PAPER_PROPS
        m = re.search(r"\brelease:\s*\{([^{}]*)\}", code)
        if m:
            at = re.search(r"\bat:\s*(\d+)", m[1])
            thrown = re.search(r"how:\s*(['\"])(throw|drop)\1", m[1])
            dur = re.search(r"\bdur:\s*(\d+)", m[1])
            land_at = (int(at[1]) if at else 20) + (int(dur[1]) if dur else 14 if thrown else 0)
            clip_land = "shatter" if (glassy and thrown) else "clink" if glassy else "paper_land" if papery else "soft_thud"
            add(land_at, clip_land, 0.24)
        if re.search(r"\bwalkTo:", code):
            for k in (3, 16):
                if k < n - 6:
                    add(k, "step", 0.16)
        if "phoneShot(" in code:
            msg_ats: list[int] = []
            m_block = re.search(r"\bmessages:\s*\[([\s\S]*?)\]", code)
            if m_block:
                msg_ats = [int(x) for x in re.findall(r"\bat:\s*(\d+)", m_block[1])]
            if not msg_ats:
                msg_ats = [int(x) for x in re.findall(r"\bfrom:\s*['\"]?(?:in|out|other|me|them)['\"]?[^{}]*?\bat:\s*(\d+)", code)]
            notif_m = re.search(r"\bnotify:\s*\{[^{}]*?\bat:\s*(\d+)", code)
            if msg_ats:
                for idx_m, ma in enumerate(msg_ats[:4]):
                    if ma > 0 or idx_m == 0:
                        add(max(2, ma), "phone_notif" if idx_m == 0 else "pop", 0.19 if idx_m == 0 else 0.17)
            elif re.search(r"\bnotif|alert|banner|notification", code, re.I):
                add(4, "phone_vibrate", 0.22)
            else:
                add(6, "phone_notif", 0.20)
            if notif_m:
                add(int(notif_m[1]), "phone_notif", 0.18)
        if "polaroidShot(" in code:
            add(5, "camera_shutter", 0.24)
        if "screenShot(" in code:
            add(2, "alarm_beep" if re.search(r"alert|alerte|warning|danger", code, re.I) else "cctv_static", 0.20)
        if "objectHeroShot(" in code:
            add(2, "whoosh_fast", 0.20)
        if "tabletopShot(" in code:
            if re.search(r"kind:\s*(['\"])(mug|glass|keys|ring|pills)\1", code):
                add(3, "clink", 0.22)
            elif re.search(r"kind:\s*(['\"])(document|bill|envelope|cash|card|badge|photo)\1", code):
                add(3, "paper_land", 0.20)
            else:
                add(3, "soft_thud", 0.20)
        if evs:
            # A short shot carries one sound, the one that matters most; under three seconds, two. Short formats ran at
            # 32 to 39 sounds a minute, one every 1.7 s (2026-11-17), and the ear stops telling them apart.
            room = 1 if n < 45 else 2 if n < 90 else 4
            when = lambda e: int(str(e[0]).split("+")[1])
            out[sid] = sorted(sorted(evs, key=lambda e: (-float(e[2]), when(e)))[:room], key=when)
    return out


def auto_sound(ep: dict, tl: dict, ep_dir: Path, shots: list[dict], title_idx: int) -> dict:
    """Agent-first sound design: location ambiences from real places + Agent's explicit directorEvents/directorClips
    + physical code_events from shots/S*.tsx; falls back to Python regex foley only on non-director shots."""
    places = real_places(ep_dir)
    located = [{**s, "set": places.get(str(s.get("id")), s.get("set", ""))} for s in shots]
    mood = str(ep.get("mood") or "mystery").lower()
    prev = ep.get("sound") if isinstance(ep.get("sound"), dict) else {}
    director_events = [e for e in (prev.get("directorEvents") or []) if isinstance(e, list) and len(e) >= 3]
    director_shots = {str(sid).upper() for sid in (prev.get("directorShots") or []) if sid}
    director_clips = {
        str(k): v for k, v in (prev.get("directorClips") or {}).items() if isinstance(v, list) and len(v) >= 1
    }
    is_agent_directed = str(ep.get("plannedBy") or "").lower() == "agent" and (len(director_events) > 0 or len(director_shots) > 0)

    snd = build_default_sound(located, title_idx, ep.get("edit") or [], ep.get("fx") or [], mood=mood)
    lens = {str(s.get("shot")): int(s.get("b", 0)) - int(s.get("a", 0)) for s in (tl.get("segments") or []) if s.get("shot")}
    for s in tl.get("shots") or []:
        lens.setdefault(str(s.get("id")), int(s.get("len") or 60))
    from_code = code_events(ep_dir, lens)

    # Separate continuous ambience beds (len >= 5 with an `until` cue) from Python note-regex spot foley
    ambience_events = [e for e in snd["events"] if isinstance(e, list) and len(e) >= 5]
    default_spot_events = [e for e in snd["events"] if isinstance(e, list) and len(e) < 5]

    if is_agent_directed:
        # Agent-directed episode: keep continuous location ambiences + structural FX/transition accents ONLY where
        # the Agent didn't already direct that shot, and drop generic Python note-regex foley guesses completely
        # whenever directorEvents cover the episode (or on every shot in director_shots).
        full_director_coverage = len(director_events) >= max(2, len(shots) // 4)
        structural_clips = {"title_boom", "clock_back", "sub_drop", "boom_impact"}
        kept_spots: list[list] = []
        for e in default_spot_events:
            base_sid = str(e[0]).split("+")[0].split("-")[0].upper()
            if base_sid in director_shots:
                continue
            if full_director_coverage and str(e[1]) not in structural_clips:
                continue
            if base_sid in {k.upper() for k in from_code} and e[1] in QUIET_FOLEY:
                continue
            kept_spots.append(e)
        base_events = ambience_events + kept_spots
    else:
        kept_spots = []
        for e in default_spot_events:
            base_sid = str(e[0]).split("+")[0].split("-")[0].upper()
            if base_sid in director_shots:
                continue
            if str(e[0]).split("+")[0] in from_code and e[1] in QUIET_FOLEY:
                continue
            kept_spots.append(e)
        base_events = ambience_events + kept_spots

    # Deduplicate physical code_events against Agent's explicit directorEvents on the same shot + clip,
    # and suppress code_events completely on shots where the director explicitly forced silence (`sfx: []`).
    director_shot_clips = {
        (str(e[0]).split("+")[0].split("-")[0].upper(), str(e[1])) for e in director_events
    }
    shots_with_director_events = {
        str(e[0]).split("+")[0].split("-")[0].upper() for e in director_events
    }
    silent_director_shots = director_shots - shots_with_director_events
    shot_order = [str(s.get("id")) for s in shots]
    added_code = [
        e
        for sid in sorted(from_code, key=lambda k: shot_order.index(k) if k in shot_order else 1e9)
        if str(sid).upper() not in silent_director_shots
        for e in from_code[sid]
        if (str(sid).upper(), str(e[1])) not in director_shot_clips
    ]

    snd["events"] = base_events + director_events + added_code

    # Ensure every clip referenced by directorEvents, added_code, or custom directorClips is registered in snd["clips"]
    for cname, spec in director_clips.items():
        snd["clips"][cname] = spec
    for e in director_events + added_code:
        cname = str(e[1])
        if cname not in snd["clips"]:
            if cname in director_clips:
                snd["clips"][cname] = director_clips[cname]
            elif cname in LIBRARY_CLIPS:
                snd["clips"][cname] = LIBRARY_CLIPS[cname]
            else:
                snd["clips"][cname] = [cname.replace("_", " "), 1.2]

    # Preserve Agent's director metadata across re-runs of sfx_run.py
    if director_events:
        snd["directorEvents"] = director_events
    if director_shots:
        snd["directorShots"] = sorted(director_shots)
    if director_clips:
        snd["directorClips"] = director_clips

    if ep.get("music") is not True:
        snd.pop("music", None)
    return snd


def build_subtitles(words: list[dict], fps: int, total: int, max_words: int = 2, max_chars: int = 14) -> list[dict]:
    """Narration cues for the engine: 1 to 2 words each (always a single line), cut after punctuation, a pause,
    or when adding the next word would exceed max_chars, in global frames. Bracketed delivery tags ([tense]) are never shown."""
    toks = []
    for w in words or []:
        if not isinstance(w, dict):
            continue
        text = re.sub(r"\[[^\]]*\]", "", str(w.get("w") or "")).strip()
        if not text or text.startswith("[") or text.endswith("]"):
            continue
        p = str(w.get("p") or "").strip()
        # Strip French guillemets glued directly to punctuation (`dit:«`, `cacher.»`, `téléphone:«`) for clean subtitle typography
        p = p.replace("«", "").replace("»", "").strip()
        text = text.replace("«", "").replace("»", "").strip()
        if not text:
            continue
        if p and not text.endswith(p):
            text += p
        toks.append({"w": text, "s": float(w.get("s") or 0.0), "e": float(w.get("e") or 0.0)})
    cues: list[list[dict]] = []
    cur: list[dict] = []
    for i, t in enumerate(toks):
        cur.append(t)
        nxt = toks[i + 1] if i + 1 < len(toks) else None
        punct = bool(re.search(r"[.,;:!?\u2026]$", t["w"]))
        pause = nxt is not None and nxt["s"] - t["e"] > 0.35
        cur_len = sum(len(x["w"]) for x in cur) + max(0, len(cur) - 1)
        too_wide = nxt is not None and (cur_len + 1 + len(nxt["w"]) > max_chars)
        if nxt is None or len(cur) >= max_words or punct or pause or too_wide:
            cues.append(cur)
            cur = []
    out = []
    for c in cues:
        a = max(0, int(round(c[0]["s"] * fps)))
        b = min(total, int(round(c[-1]["e"] * fps)) + 4)
        if b <= a:
            continue
        ws = []
        for j, t in enumerate(c):
            wa = max(a, int(round(t["s"] * fps)))
            wb = int(round(c[j + 1]["s"] * fps)) if j + 1 < len(c) else b
            ws.append({"w": t["w"], "a": wa, "b": max(wa + 1, wb)})
        out.append({"a": a, "b": b, "words": ws})
    for k in range(len(out) - 1):
        out[k]["b"] = min(out[k]["b"], out[k + 1]["a"])
    return out


def duck_under_words(x: np.ndarray, words: list[dict], depth_db: float = -7.5) -> np.ndarray:
    """A music bed goes down while someone speaks and comes back in the silences (0.35 s and more)."""
    if not len(x) or not words:
        return x
    env = np.ones(len(x))
    low = 10 ** (depth_db / 20.0)
    spans: list[list[float]] = []
    for w in words:
        try:
            s, e = float(w.get("s", 0)), float(w.get("e", w.get("s", 0)))
        except (TypeError, ValueError):
            continue
        if spans and s - spans[-1][1] < 0.35:
            spans[-1][1] = max(spans[-1][1], e)
        else:
            spans.append([s, e])
    ramp = int(0.12 * SR)
    for s, e in spans:
        a, b = max(0, int(s * SR) - ramp), min(len(x), int(e * SR) + ramp)
        if b - a <= 2 * ramp:
            continue
        env[a + ramp : b - ramp] = low
        env[a : a + ramp] = np.minimum(env[a : a + ramp], np.linspace(1.0, low, ramp))
        env[b - ramp : b] = np.minimum(env[b - ramp : b], np.linspace(low, 1.0, ramp))
    return x * env


def decode(path: Path) -> np.ndarray:
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(path), "-f", "f32le", "-ac", "1", "-ar", str(SR), "-"],
        capture_output=True,
        check=True,
    ).stdout
    return np.frombuffer(raw, dtype=np.float32).astype(np.float64)


def write_wav(path: Path, x: np.ndarray, peak: float | None = None) -> None:
    if peak is not None and len(x):
        m = float(np.abs(x).max())
        if m > 1e-9:
            x = x / m * peak
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes())


def loudness(path: Path) -> tuple[float, float]:
    r = subprocess.run(
        ["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-af", "ebur128=peak=true", "-f", "null", "-"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="ignore",
    )
    txt = r.stderr
    summ = txt[txt.rfind("Summary:") :]
    i = re.search(r"I:\s+(-?[\d.]+|-inf) LUFS", summ)
    p = re.search(r"Peak:\s+(-?[\d.]+|-inf) dBFS", summ)
    f = lambda m: float(m.group(1)) if m and m.group(1) != "-inf" else float("-inf")
    return f(i), f(p)


def _candidate_lib_dirs(lib_dir: Path) -> list[Path]:
    dirs = [lib_dir]
    sfx_env = os.environ.get("WHATIF_SFX_LIB_DIR")
    if sfx_env:
        p = Path(sfx_env)
        if p not in dirs:
            dirs.append(p)
    skill_env = os.environ.get("WHATIF_SKILL_DIR")
    if skill_env:
        p = Path(skill_env) / "studio" / "library" / "sfx"
        if p not in dirs:
            dirs.append(p)
    return [d for d in dirs if d.is_dir()]


def find_library_clip(lib_dir: Path, name: str, prompt: str, secs: float, allow_fuzzy: bool = True) -> Path | None:
    search_dirs = _candidate_lib_dirs(lib_dir)
    h = hashlib.sha1(f"{prompt}|{secs}".encode()).hexdigest()[:8]
    for d in search_dirs:
        exact = d / f"{name}-{h}.mp3"
        if exact.is_file():
            return exact
    # Prefix match on clip name ONLY when prompt is empty or matches the built-in LIBRARY_CLIPS prompt
    builtin = LIBRARY_CLIPS.get(name)
    if not prompt or (builtin and prompt.strip() == str(builtin[0]).strip()):
        for d in search_dirs:
            prefix_matches = sorted(d.glob(f"{name}-*.mp3"))
            if prefix_matches:
                return prefix_matches[0]
    if not allow_fuzzy:
        return None
    # Keyword match against cached library names (offline fallback when ElevenLabs is unavailable)
    lower = f"{name} {prompt}".lower()
    synonyms = {
        "bed_tension": ["bed_tension", "suspense", "horror underscore"],
        "bed_mystery": ["bed_mystery", "mystery underscore"],
        "bed_warm": ["bed_warm", "warm underscore", "felt piano"],
        "bed_quirky": ["bed_quirky", "quirky underscore"],
        "music": ["music", "bed", "loop", "bgm"],
        "amb_restaurant": ["amb_restaurant", "restaurant", "cutlery", "cafeteria"],
        "amb_supermarket": ["amb_supermarket", "supermarket", "grocery", "store"],
        "amb_vehicle": ["amb_vehicle", "bus", "vehicle", "cabin", "engine"],
        "amb_hospital": ["amb_hospital", "hospital"],
        "amb_night_tension": ["amb_night_tension", "night room", "eerie"],
        "amb_street": ["amb_street", "sidewalk", "traffic"],
        "room_tone": ["room", "ambient", "tone", "indoor", "study", "corridor"],
        "class_murmur": ["class", "school", "murmur", "whisper", "crowd"],
        "roof_wind": ["wind", "roof", "breeze", "city", "outdoor", "street", "park"],
        "sub_drop": ["sub_drop", "sub-bass", "drop impact"],
        "boom_impact": ["boom_impact", "punchy", "zoom impact"],
        "title_boom": ["title", "boom", "impact"],
        "whoosh_fast": ["whoosh_fast", "whoosh", "swoosh", "swipe", "transition"],
        "whoosh_heavy": ["whoosh_heavy", "heavy whoosh"],
        "riser_tension": ["riser", "swell", "crescendo"],
        "fall_whoosh": ["fall", "drop whoosh"],
        "slap_hit": ["slap", "hit", "punch"],
        "vinyl_stop": ["vinyl", "scratch", "record"],
        "heartbeat_loop": ["heartbeat", "heart beat"],
        "phone_vibrate": ["vibrate", "buzz"],
        "phone_notif": ["phone_notif", "notification", "notif", "ping"],
        "msg_sent": ["msg_sent", "outgoing"],
        "camera_shutter": ["shutter", "polaroid", "camera", "photo"],
        "cctv_static": ["cctv", "static", "surveillance"],
        "cash_beep": ["cash", "barcode", "scanner", "register"],
        "heart_monitor": ["ecg", "heart_monitor"],
        "alarm_beep": ["alarm", "warning beep"],
        "door_creak": ["creak", "wardrobe", "closet"],
        "door_slam": ["door_slam", "slam", "bang"],
        "soft_thud": ["soft_thud", "thud", "apple", "drop"],
        "car_brake": ["brake", "tire", "screech"],
        "siren_distant": ["siren", "police"],
        "crowd_gasp": ["crowd_gasp"],
        "gavel_hit": ["gavel", "courtroom", "judge"],
        "chair_scrape": ["chair", "scrape"],
        "paper_land": ["paper", "sheet", "page", "card", "cut", "rustle", "letter", "dossier", "envelope"],
        "select_draw": ["draw", "write", "pen", "line", "select", "chalk"],
        "copy_click": ["click", "tap", "button", "keyboard"],
        "paste_pop": ["paste", "appear", "twist", "fold", "glue"],
        "counter_tick": ["tick", "count", "number", "calc"],
        "clock_back": ["clock", "flashback", "memory", "time"],
        "power_hum": ["hum", "drone", "energy", "monitor"],
        "drone_hit": ["dark", "turn", "ominous", "sting", "tension"],
        "switch_off": ["switch", "off", "end", "stop", "door"],
        "clink": ["clink", "mug", "cup", "glass", "key", "ring", "coin"],
        "shatter": ["shatter", "smash", "break"],
        "crack": ["crack", "snap"],
        "gasp": ["gasp", "breath", "shock", "startle"],
        "laugh": ["laugh", "giggle"],
        "step": ["step", "footstep", "walk", "shoe"],
        "buzzer": ["buzzer", "wrong", "error"],
        "ding": ["ding", "bell", "correct", "check"],
        "sparkle": ["sparkle", "magic", "chime", "shine"],
        "pop": ["pop", "bubble", "notify", "message"],
    }
    for lib_name, words_list in synonyms.items():
        if any(w in lower for w in words_list):
            for d in search_dirs:
                cands = sorted(d.glob(f"{lib_name}-*.mp3"))
                if cands:
                    return cands[0]
    for d in search_dirs:
        cands = sorted(d.glob("pop-*.mp3"))
        if cands:
            return cands[0]
    return None


def generate_missing_elevenlabs_clip(lib_dir: Path, name: str, prompt: str, secs: float, api_key: str) -> Path | None:
    """Generate a genuinely new custom SFX clip via ElevenLabs and cache it in `library/sfx/`."""
    h = hashlib.sha1(f"{prompt}|{secs}".encode()).hexdigest()[:8]
    out_path = lib_dir / f"{name}-{h}.mp3"
    if out_path.is_file():
        return out_path
    body = json.dumps(
        {"text": prompt, "duration_seconds": max(0.5, min(22.0, float(secs))), "prompt_influence": 0.45}
    ).encode("utf-8")
    req = urllib.request.Request(
        "https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128",
        data=body,
        headers={"xi-api-key": api_key, "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            audio_bytes = resp.read()
        if len(audio_bytes) > 256:
            lib_dir.mkdir(parents=True, exist_ok=True)
            out_path.write_bytes(audio_bytes)
            return out_path
    except Exception as exc:
        print(f"[sfx] ElevenLabs generation skipped for '{name}': {exc}", file=sys.stderr)
    return None


def onset(x: np.ndarray, mode: str) -> int:
    a = np.abs(x)
    win = max(1, int(0.01 * SR))
    sm = np.convolve(a, np.ones(win) / win, mode="same")
    if not len(sm) or float(sm.max()) <= 0:
        return 0
    return int(np.argmax(sm)) if mode == "peak" else int(np.argmax(sm > 0.2 * sm.max()))


def tile_crossfade(x: np.ndarray, target_len: int) -> np.ndarray:
    """Seamlessly tile an ambient clip across `target_len` samples using a smooth crossfade (no 12.5s drop-off!)."""
    if target_len <= 0 or len(x) == 0:
        return np.zeros(max(0, target_len))
    if len(x) >= target_len:
        return x[:target_len].copy()

    # Trim tiny edge fades (up to 0.12s) if clip is long enough so loop seams never dip in energy
    trim = min(int(0.12 * SR), len(x) // 10)
    core = x[trim : len(x) - trim].copy() if len(x) - 2 * trim >= int(0.8 * SR) else x.copy()
    xf = min(int(0.35 * SR), len(core) // 4)
    if xf < 64:
        reps = (target_len + len(core) - 1) // len(core)
        return np.tile(core, reps)[:target_len].copy()

    out = np.zeros(target_len)
    first_n = min(target_len, len(core))
    out[:first_n] = core[:first_n]
    pos = first_n
    theta = np.linspace(0.0, np.pi * 0.5, xf)
    fade_out = np.cos(theta)
    fade_in = np.sin(theta)
    while pos < target_len:
        ov_start = pos - xf
        out[ov_start:pos] = out[ov_start:pos] * fade_out + core[:xf] * fade_in
        rem_core = core[xf:]
        take = min(target_len - pos, len(rem_core))
        if take > 0:
            out[pos : pos + take] = rem_core[:take]
            pos += take
        else:
            break
    return out


def put(buf: np.ndarray, frame: int, x: np.ndarray, gain: float, fps: int, align: str = "onset", cut: int | None = None) -> None:
    is_ambient = cut is not None and len(x) >= int(1.8 * SR)
    i = int(frame / fps * SR) - (0 if is_ambient else onset(x, align))
    if i < 0:
        x = x[-i:]
        i = 0
    if cut is not None:
        n = max(0, min(len(buf) - i, int(cut / fps * SR) - i))
        if n <= 0:
            return
        if len(x) >= int(1.8 * SR) and n > len(x):
            x = tile_crossfade(x, n)
        else:
            x = x[:n].copy()
        fi = min(len(x) // 4, int(0.06 * SR)) if is_ambient else 0
        if fi > 0:
            x[:fi] *= np.linspace(0.0, 1.0, fi)
        fo = min(len(x), int(0.12 * SR if is_ambient else 0.08 * SR))
        if fo > 0:
            x[-fo:] *= np.linspace(1.0, 0.0, fo)
    j = min(len(buf), i + len(x))
    if j > i:
        buf[i:j] += x[: j - i] * gain


def main(argv: list[str]) -> int:
    if not argv:
        print("usage: sfx_run.py <slug> [--dry]", file=sys.stderr)
        return 2
    slug = argv[0]
    dry = "--dry" in argv
    studio = Path.cwd()
    ep_path = studio / "src" / "episodes" / slug / "episode.json"
    tl_path = studio / "src" / "episodes" / slug / "timeline.json"
    words_path = studio / "src" / "episodes" / slug / "words.json"
    lib_dir = studio / "library" / "sfx"

    ep = load_json(ep_path)
    tl = load_json(tl_path)
    words = load_json(words_path, []) or []
    if not isinstance(ep, dict) or not isinstance(tl, dict):
        print(f"RESULT_JSON:{json.dumps({'ok': False, 'error': 'missing episode.json or timeline.json'})}")
        return 2

    shots = ep.get("shots") or tl.get("shots") or []
    title_idx = next(
        (i for i, s in enumerate(shots) if "title" in str(s.get("size", "")).lower() or "title" in str(s.get("note", "")).lower()),
        -1,
    )
    default_snd = build_default_sound(shots, title_idx, ep.get("edit") or [], ep.get("fx") or []) if shots else {}
    prev = ep.get("sound") or {}
    if shots and (not prev.get("clips") or prev.get("auto") is True):
        # the studio's sound is rebuilt at every run from the code of the shots; what the agent added in `extra` is kept
        snd = auto_sound(ep, tl, ep_path.parent, shots, title_idx)
        extra = [e for e in (prev.get("extra") or []) if isinstance(e, list) and len(e) >= 3]
        if extra:
            snd["extra"] = extra
            snd["events"] = snd["events"] + extra
            for e in extra:
                snd["clips"].setdefault(str(e[1]), LIBRARY_CLIPS.get(str(e[1]), [str(e[1]), 1.0]))
        for k, v in (prev.get("clips") or {}).items():
            snd["clips"].setdefault(k, v)
        if ep.get("music") is True and prev.get("music"):
            snd["music"] = prev["music"]
            mclip = str(prev["music"].get("clip") or "")
            if mclip and mclip in LIBRARY_CLIPS:
                snd["clips"].setdefault(mclip, LIBRARY_CLIPS[mclip])
        if prev.get("levels"):
            snd["levels"] = prev["levels"]
        ep["sound"] = snd
        save_json(ep_path, ep)
        hits = sum(1 for e in snd["events"] if len(e) < 5)
        dir_hits = len(snd.get("directorEvents") or [])
        print(f"[sfx] sound built from the shots: {len(snd['events']) - hits} ambience bed(s), {hits} sound(s) ({dir_hits} directed by agent), {len(extra)} extra")
    elif not prev.get("clips"):
        ep["sound"] = default_snd
        save_json(ep_path, ep)
        print(f"[sfx] seeded default sound section in episode.json ({len(ep['sound'].get('clips', {}))} cached clips)")
    else:
        snd = ep["sound"]
        # If the agent wrote cues as clip keys (e.g. "S1", "S1+30") without `events`, synthesize `events`
        if not snd.get("events"):
            evs: list[list] = []
            shot_set = {str(s.get("id")) for s in shots}
            for k in snd.get("clips") or {}:
                base = str(k).split("+")[0].split("-")[0].split("#")[0]
                if base in shot_set or str(k).startswith(("f:", "s:")):
                    evs.append([str(k), str(k), 0.24])
            snd["events"] = evs if evs else default_snd.get("events", [])
            for k, v in (default_snd.get("clips") or {}).items():
                snd["clips"].setdefault(k, v)
        save_json(ep_path, ep)

    # Mix with our seamless crossfade-tiling & voice-first mixer (calling ElevenLabs ONLY for genuinely uncached custom clips)
    S = ep["sound"]
    fps = int(tl.get("fps") or 30)
    segments = tl.get("segments") or []
    shot_ids = [str(s.get("id")) for s in (tl.get("shots") or [])]
    dur = float(tl.get("total") or 480) / fps + 0.4
    cue_fn = lambda c: resolve_cue(c, words, fps, segments, shot_ids)
    api_key = (os.environ.get("ELEVENLABS_API_KEY") or "").strip()
    generated_count = 0

    clips: dict[str, np.ndarray] = {}
    resolved_files: dict[str, str] = {}
    for name, spec in (S.get("clips") or {}).items():
        prompt = str(spec[0]) if isinstance(spec, list) and spec else str(name)
        secs = float(spec[1]) if isinstance(spec, list) and len(spec) > 1 else 1.0
        p = find_library_clip(lib_dir, name, prompt, secs, allow_fuzzy=False)
        if p is None and api_key and not dry:
            p = generate_missing_elevenlabs_clip(lib_dir, name, prompt, secs, api_key)
            if p is not None:
                generated_count += 1
        if p is None:
            p = find_library_clip(lib_dir, name, prompt, secs, allow_fuzzy=True)
            if p is not None:
                swapped = p.name.rsplit("-", 1)[0]
                print(f"[sfx] '{name}' is not in the library and was not generated: '{swapped}' plays in its place")
        if p is None:
            print(f"[sfx] '{name}' has no clip at all: it stays silent")
            continue
        x = decode(p)
        m = float(np.abs(x).max()) if len(x) else 0.0
        clips[name] = x / max(1e-9, m)
        resolved_files[name] = p.name

    print(f"[sfx] resolved {len(clips)}/{len(S.get('clips') or {})} clips ({generated_count} new via ElevenLabs): {', '.join(sorted(clips))}")
    if dry:
        print(f"RESULT_JSON:{json.dumps({'ok': True, 'dry': True, 'clips': resolved_files})}")
        return 0

    sfx = np.zeros(int(dur * SR))
    for ev in S.get("events") or []:
        if not isinstance(ev, list) or len(ev) < 3:
            continue
        c, name, gain = ev[0], str(ev[1]), float(ev[2])
        if name not in clips:
            continue
        align = str(ev[3]) if len(ev) > 3 and ev[3] else "onset"
        until = cue_fn(ev[4]) if len(ev) > 4 and ev[4] else None
        # Lot 9 mix punch: keep continuous room/location ambiences subtle while boosting spot SFX (+5 dB) so they cut cleanly next to voice
        eff_gain = gain * 0.72 if until is not None else min(0.54, gain * 1.75)
        put(sfx, cue_fn(c), clips[name], eff_gain, fps, align, until)

    for r in S.get("repeats") or []:
        cname = str(r.get("clip") or "")
        if cname not in clips:
            continue
        base = clips[cname]
        g0, g1 = r.get("gain") or [0.2, 0.2]
        p0, p1 = r.get("pitch") or [1.0, 1.0]
        start = cue_fn(r.get("at", "f:0"))
        for i in range(int(r.get("n") or 1)):
            k = float(p0) + (float(p1) - float(p0)) * ((i * 37) % 11) / 10.0
            shifted = np.interp(np.arange(0, len(base), max(0.25, k)), np.arange(len(base)), base)
            gain = float(g0) + (float(g1) - float(g0)) * ((i * 53) % 7) / 6.0
            put(sfx, start + int(r.get("every") or 2) * i, shifted, gain, fps)

    music = np.zeros(int(dur * SR))
    # music is an option per episode, off by default: only `episode.json.music: true` lays the bed
    M = (S.get("music") if isinstance(S.get("music"), dict) else {"clip": "music"}) if ep.get("music") is True else None
    has_music = False
    if isinstance(M, dict) and M.get("clip"):
        m_clip_name = str(M.get("clip"))
        if m_clip_name not in clips:
            m_spec = LIBRARY_CLIPS.get(m_clip_name) or LIBRARY_CLIPS.get("music")
            p = find_library_clip(lib_dir, m_clip_name, m_spec[0], m_spec[1], allow_fuzzy=False) if m_spec else None
            if p is None and m_clip_name != "music" and "music" in LIBRARY_CLIPS:
                p = find_library_clip(lib_dir, "music", LIBRARY_CLIPS["music"][0], LIBRARY_CLIPS["music"][1], allow_fuzzy=False)
            if p is not None:
                x = decode(p)
                clips[m_clip_name] = x / max(1e-9, float(np.abs(x).max()))
        if m_clip_name in clips:
            has_music = True
            m = clips[m_clip_name]
            m0 = int(cue_fn(M["from"]) / fps * SR) if M.get("from") else 0
            end = min(len(music), int(cue_fn(M["until"]) / fps * SR)) if M.get("until") else len(music)
            if end > m0:
                span = tile_crossfade(m, end - m0)
                duck_db = float(M.get("duck_db", -4.2))
                span = duck_under_words(np.concatenate([np.zeros(m0), span]), words, depth_db=duck_db)[m0:]
                fo = min(len(span), int(0.08 * SR))
                if fo > 0:
                    span[-fo:] *= np.linspace(1.0, 0.0, fo)
                music[m0:end] = span

    pub = studio / "public" / slug
    pub.mkdir(parents=True, exist_ok=True)
    # One scale for every episode: a gain of 0.52 (the title impact) is full scale. The whole track used to be brought to
    # its own peak, so the same room tone came out 3.7 dB louder in an episode without a title impact.
    sfx = sfx * (0.98 / 0.52)
    # Gentle speech-aware ducking on the SFX stem so dense hook/montage impacts never drown out the narrator's voice,
    # while leaving pauses and non-speech spans punchy (no-op when words is empty).
    L = {"sfx_lu": -8.5, "music_lu": -9.5, "sfx_db": 0.0, "sfx_duck_db": -5.5}
    L.update(S.get("levels") or {})
    if words and float(L.get("sfx_duck_db", -5.5)) < 0.0:
        sfx = duck_under_words(sfx, words, depth_db=float(L.get("sfx_duck_db", -5.5)))
    # Gentle soft-clipper above 0.85 so overlapping impacts stay punchy instead of pulling down the entire SFX track
    over = np.abs(sfx) > 0.85
    if np.any(over):
        sfx[over] = np.sign(sfx[over]) * (0.85 + 0.13 * np.tanh((np.abs(sfx[over]) - 0.85) / 0.18))
    peak = float(np.abs(sfx).max()) if len(sfx) else 0.0
    if peak > 0.98:
        sfx = sfx * (0.98 / peak)
    write_wav(pub / "sfx.wav", sfx)
    music_wav_path = pub / "music.wav"
    if has_music:
        write_wav(music_wav_path, music, 0.98)
    elif music_wav_path.is_file():
        music_wav_path.unlink()

    voice_file = next((pub / f"voice.{ext}" for ext in ("wav", "mp3") if (pub / f"voice.{ext}").is_file()), None)
    v_lufs, v_peak = loudness(voice_file) if voice_file else (-16.0, -1.0)
    if not np.isfinite(v_lufs):
        v_lufs = -16.0
    if not np.isfinite(v_peak):
        v_peak = -1.0
    s_lufs, _ = loudness(pub / "sfx.wav")
    if not np.isfinite(s_lufs):
        s_lufs = -28.0
    m_lufs, _ = loudness(music_wav_path) if has_music else (float("-inf"), 0.0)
    if has_music and not np.isfinite(m_lufs):
        m_lufs = -22.0

    # Keep raw narrator voice completely untouched (voiceVol = 1.0).
    # Place SFX (and optional music) under the narrator's measured loudness, then check the decoded
    # combined waveform for clipping and attenuate ONLY SFX/music if needed (never touch voiceVol).
    target_sfx_lufs = v_lufs + float(L.get("sfx_lu", -8.5)) + float(L.get("sfx_db", 0.0))
    sfx_gain_db = max(-22.0, min(-4.5, target_sfx_lufs - s_lufs))
    sfx_vol = round(10 ** (sfx_gain_db / 20.0), 4)
    vols: dict[str, float] = {"voice": 1.0, "sfx": sfx_vol}
    if has_music:
        music_gain_db = min(-6.0, v_lufs + float(L["music_lu"]) - m_lufs)
        vols["music"] = round(10 ** (music_gain_db / 20.0), 4)

    voice_saturates = False
    if voice_file is not None:
        try:
            voice_pcm = decode(voice_file)
            v_dec_peak = float(np.abs(voice_pcm).max()) if len(voice_pcm) else 0.0
            if v_peak > -0.1 or v_dec_peak >= 0.995:
                voice_saturates = True
                print(
                    f"[sfx] WARNING: raw voice track alone saturates/clips "
                    f"(peak={v_dec_peak:.4f}, true_peak={v_peak:.2f} dBFS) — keeping voiceVol=1.0 untouched",
                    file=sys.stderr,
                )
            else:
                non_voice = sfx * vols["sfx"]
                if has_music:
                    m_len = min(len(non_voice), len(music))
                    non_voice = non_voice.copy()
                    non_voice[:m_len] += music[:m_len] * vols["music"]
                n_mix = min(len(voice_pcm), len(non_voice))
                if n_mix > 0:
                    mix_peak = float(np.abs(voice_pcm[:n_mix] + non_voice[:n_mix]).max())
                    if mix_peak > 0.95:
                        # Attenuate ONLY sfx/music so voice + sfx (+ music) stays cleanly below clipping
                        scale = 1.0
                        for cand in (0.75, 0.55, 0.4, 0.25, 0.15, 0.08, 0.03, 0.0):
                            if float(np.abs(voice_pcm[:n_mix] + non_voice[:n_mix] * cand).max()) <= 0.95:
                                scale = cand
                                break
                        else:
                            scale = 0.0
                        vols["sfx"] = round(vols["sfx"] * scale, 4)
                        if has_music:
                            vols["music"] = round(vols["music"] * scale, 4)
                        print(
                            f"[sfx] combined mix peak {mix_peak:.3f} > 0.95: attenuated SFX/music only (x{scale:.2f}), voiceVol stays 1.0"
                        )
        except Exception as exc:
            print(f"[sfx] voice peak check skipped ({exc})", file=sys.stderr)

    audio = dict(tl.get("audio") or {})
    if voice_file:
        audio["voice"] = f"{slug}/{voice_file.name}"
    audio["sfx"] = f"{slug}/sfx.wav"
    audio["voiceVol"] = vols["voice"]
    audio["sfxVol"] = vols["sfx"]
    if has_music:
        audio["music"] = f"{slug}/music.wav"
        audio["musicVol"] = vols["music"]
    else:
        audio.pop("music", None)
        audio.pop("musicVol", None)
    tl["audio"] = audio
    # narration subtitles drawn by the engine, on by default; `episode.json.subtitles: false` turns them off
    if ep.get("subtitles") is False:
        tl.pop("subtitles", None)
    else:
        tl["subtitles"] = build_subtitles(words, fps, int(tl.get("total") or 0))
    save_json(tl_path, tl)

    print(f"[sfx] voice {v_lufs:.1f} LUFS, sfx {s_lufs:.1f} LUFS, music {m_lufs:.1f} LUFS -> volumes {vols}")
    print(
        "RESULT_JSON:"
        + json.dumps(
            {
                "ok": True,
                "mode": "elevenlabs_plus_cache" if generated_count > 0 else "library_cache",
                "slug": slug,
                "sfxWav": f"public/{slug}/sfx.wav",
                "musicWav": f"public/{slug}/music.wav" if has_music else None,
                "volumes": vols,
                "voiceSaturates": voice_saturates,
            }
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
