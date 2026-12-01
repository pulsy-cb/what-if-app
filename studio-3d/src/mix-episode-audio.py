#!/usr/bin/env python3
"""Mix voice audio.wav with explicit + auto-extracted SFX & room ambiences, with voice ducking."""
from __future__ import annotations

import argparse
import json
import math
import os
import pathlib
import shutil
import subprocess


SFX_ALIASES = {
    "room_tone": ["room_tone", "room", "ambient", "tone", "indoor", "study"],
    "ocean_ambience": ["ocean", "waves", "beach", "sea", "ambient", "room_tone"],
    "exterior_ambience": ["street", "city", "outdoor", "night", "ambient", "room_tone"],
    "whoosh_fast": ["whoosh_fast", "whoosh", "swoosh", "swipe", "transition"],
    "boom_impact": ["boom_impact", "boom", "impact", "thud", "hit"],
    "phone_notif": ["phone_notif", "notif", "ding", "chime", "pop"],
    "counter_tick": ["counter_tick", "tick", "click", "pop"],
    "gasp": ["gasp", "pop", "ding"],
    "pop": ["pop", "bulb_pop", "ding"],
    "sparkle": ["sparkle", "chime", "bulb_pop"],
    "crack": ["crack", "slap", "hit"],
    "step": ["step", "footstep", "tap", "soft_thud"],
    "land": ["land", "soft_thud", "paper_land", "thud"],
}


def build_search_dirs(repo_root: pathlib.Path) -> list[pathlib.Path]:
    dirs: list[pathlib.Path] = []
    seen: set[pathlib.Path] = set()

    def add_dir(p: pathlib.Path) -> None:
        rp = p.resolve()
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
    return dirs


def find_sfx_clip(clip_name: str, search_dirs: list[pathlib.Path]) -> pathlib.Path | None:
    clean = clip_name.strip().lower()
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


def _resolve_beat_time(beat: dict, cut_start: float, words: list[dict]) -> float:
    if "atWord" in beat and beat["atWord"] is not None:
        idx = int(beat["atWord"])
        if 0 <= idx < len(words):
            return float(words[idx].get("s", cut_start))
    if "atLocalSec" in beat and beat["atLocalSec"] is not None:
        return cut_start + float(beat["atLocalSec"])
    if "atSec" in beat and beat["atSec"] is not None:
        return float(beat["atSec"])
    return cut_start


def extract_auto_sfx_events(ep_json: dict, words: list[dict]) -> tuple[list[dict], list[dict]]:
    """Return (spot_events, ambience_events) automatically derived from cuts, beats, vfx, charFx & overlays."""
    spots: list[dict] = []
    ambiences: list[dict] = []

    for cut in ep_json.get("cuts") or []:
        c_start = float(cut.get("startSec") or 0.0)
        c_end = float(cut.get("endSec") or c_start)
        c_dur = max(0.0, c_end - c_start)
        if c_dur <= 0.05:
            continue

        room = str(cut.get("room") or "").lower()
        if any(k in room for k in ("plage", "beach", "mer", "sea", "boat", "bateau")):
            amb_clip = "ocean_ambience"
        elif any(k in room for k in ("street", "rue", "porche", "exterior", "park", "jardin", "rooftop", "river")):
            amb_clip = "exterior_ambience"
        else:
            amb_clip = "room_tone"
        prev = ambiences[-1] if ambiences else None
        if prev and prev["room"] == room and abs(prev["startSec"] + prev["durSec"] - c_start) < 0.0001:
            prev["durSec"] += c_dur
        else:
            ambiences.append({"room": room, "clip": amb_clip, "startSec": c_start, "durSec": c_dur, "vol": 0.11})

        # VFX spot sounds
        for vfx in cut.get("vfx") or []:
            if isinstance(vfx, str):
                v_type = vfx
                v_t = c_start
            elif isinstance(vfx, dict):
                v_type = str(vfx.get("type") or "")
                timing = vfx.get("atSec", vfx.get("startSec"))
                v_t = float(timing if timing is not None else c_start)
            else:
                continue
            if v_type in ("impact_flash", "burst", "camera_shake"):
                spots.append({"atSec": v_t, "clip": "boom_impact" if v_type == "impact_flash" else "whoosh_fast", "vol": 0.28})
            elif v_type == "speed_lines":
                spots.append({"atSec": v_t, "clip": "whoosh_fast", "vol": 0.22})

        # Camera whip / beat cuts
        cam = cut.get("camera") or {}
        if cam.get("move") == "whip":
            spots.append({"atSec": c_start, "clip": "whoosh_fast", "vol": 0.20})
        for cb in cam.get("beats") or []:
            if not isinstance(cb, dict):
                continue
            bt = _resolve_beat_time(cb, c_start, words)
            if cb.get("shake"):
                spots.append({"atSec": bt, "clip": "boom_impact", "vol": 0.28})
            elif cb.get("cut") or cb.get("move") == "whip":
                spots.append({"atSec": bt, "clip": "whoosh_fast", "vol": 0.18})

        # Overlays
        ov_list = []
        if isinstance(cut.get("overlay"), dict):
            ov_list.append(cut["overlay"])
        if isinstance(cut.get("overlays"), list):
            ov_list.extend(ov for ov in cut["overlays"] if isinstance(ov, dict))
        for ov in ov_list:
            otype = str(ov.get("type") or "")
            ot = float(ov.get("atSec") if ov.get("atSec") is not None else c_start)
            if otype in ("notif", "chat", "story"):
                spots.append({"atSec": ot, "clip": "phone_notif", "vol": 0.22})
            elif otype in ("stamp", "tag"):
                spots.append({"atSec": ot, "clip": "counter_tick" if otype == "tag" else "whoosh_fast", "vol": 0.20})

        # Actors: charFx, footsteps, release
        for act in cut.get("actors") or []:
            action = str(act.get("action") or "")
            if action in ("walk_navmesh", "walk_line", "walk_to"):
                w_start = float(act.get("fromSec") if act.get("fromSec") is not None else c_start)
                w_dur = float(act.get("durSec") if act.get("durSec") is not None else c_dur)
                if act.get("plantFeet") and action != "walk_navmesh":
                    pos = act.get("pos") or [0, 0, 0]
                    start = act.get("from") or [pos[0], pos[2]]
                    end = act.get("walkTo") or act.get("to") or [0, 0.5]
                    if (
                        isinstance(start, (list, tuple)) and len(start) == 2 and all(isinstance(v, (int, float)) for v in start)
                        and isinstance(end, (list, tuple)) and len(end) == 2 and all(isinstance(v, (int, float)) for v in end)
                    ):
                        steps = max(2, math.ceil(math.dist(start, end) / 0.36))
                        for step in range(1, steps + 1):
                            # Invert the same final-step easing used by episode-runtime.js.
                            target = step / steps
                            low, high = 0.0, 1.0
                            for _ in range(20):
                                middle = (low + high) / 2
                                braking = max(0, (middle - 0.72) / 0.28)
                                if middle + 0.28 * braking**2 * (1 - braking) < target:
                                    low = middle
                                else:
                                    high = middle
                            t = w_start + max(0.25, w_dur) * high
                            if c_start <= t < c_end:
                                spots.append({"atSec": t, "clip": "step", "vol": 0.14})
                    else:
                        t = max(c_start, w_start + 0.15)
                        while t < min(c_end, w_start + w_dur - 0.1):
                            spots.append({"atSec": t, "clip": "step", "vol": 0.14})
                            t += 0.42
                else:
                    t = max(c_start, w_start + 0.15)
                    while t < min(c_end, w_start + w_dur - 0.1):
                        spots.append({"atSec": t, "clip": "step", "vol": 0.14})
                        t += 0.42
            if isinstance(act.get("release"), dict):
                rel = act["release"]
                rt = float(rel.get("atSec") if rel.get("atSec") is not None else (c_start + c_dur * 0.5))
                spots.append({"atSec": rt, "clip": "land", "vol": 0.22})
            for fx in act.get("charFx") or []:
                if not isinstance(fx, dict):
                    continue
                ft = float(fx.get("startSec") if fx.get("startSec") is not None else c_start)
                ftype = str(fx.get("type") or "")
                if ftype == "shock_excl":
                    spots.append({"atSec": ft, "clip": "gasp", "vol": 0.22})
                elif ftype == "sweat_drop":
                    spots.append({"atSec": ft, "clip": "pop", "vol": 0.18})
                elif ftype == "sparkles":
                    spots.append({"atSec": ft, "clip": "sparkle", "vol": 0.20})
                elif ftype == "anger_vein":
                    spots.append({"atSec": ft, "clip": "crack", "vol": 0.20})

    return spots, ambiences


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

    voice_wav = ep_dir / "audio.wav"
    out_wav = ep_dir / "audio_mixed.wav"
    if not voice_wav.is_file():
        print(json.dumps({"ok": True, "mixed": False, "reason": "no_voice_wav"}))
        return

    explicit_sfx = list(ep_json.get("sfx") or [])
    auto_spots, ambiences = extract_auto_sfx_events(ep_json, words)

    # Merge explicit SFX (priority) + auto spots (skip if within 0.25s of explicit)
    merged_spots = list(explicit_sfx)
    for sp in auto_spots:
        t = float(sp.get("atSec") or 0.0)
        if any(abs(t - float(ex.get("atSec") or 0.0)) < 0.25 for ex in explicit_sfx):
            continue
        merged_spots.append(sp)

    search_dirs = build_search_dirs(repo_root)
    inputs = ["-i", str(voice_wav)]
    filter_parts = ["[0:a]aformat=sample_rates=44100:channel_layouts=stereo,asplit=2[v_mix][v_sc]"]
    sfx_labels = []
    used = []
    missing = []

    idx = 1
    for ev in merged_spots:
        clip = str(ev.get("clip") or "").strip()
        if not clip:
            continue
        p = find_sfx_clip(clip, search_dirs)
        if not p:
            missing.append(clip)
            continue
        at_ms = max(0, round(float(ev.get("atSec") or 0) * 1000))
        vol = float(ev.get("vol") if ev.get("vol") is not None else 0.30)
        inputs += ["-i", str(p)]
        lbl = f"s{idx}"
        filter_parts.append(
            f"[{idx}:a]aformat=sample_rates=44100:channel_layouts=stereo,volume={vol:.3f},adelay={at_ms}|{at_ms}[{lbl}]"
        )
        sfx_labels.append(f"[{lbl}]")
        used.append({"clip": clip, "file": p.name, "atSec": at_ms / 1000.0, "vol": vol, "kind": "spot"})
        idx += 1

    # Continuous location ambiences (looped & trimmed to cut duration)
    for amb in ambiences:
        p = find_sfx_clip(amb["clip"], search_dirs)
        if not p:
            missing.append(amb["clip"])
            continue
        at_ms = max(0, round(float(amb["startSec"]) * 1000))
        dur = max(0.2, float(amb["durSec"]))
        vol = float(amb.get("vol") or 0.11)
        inputs += ["-stream_loop", "-1", "-i", str(p)]
        lbl = f"a{idx}"
        fade_out_s = max(0.0, dur - 0.12)
        filter_parts.append(
            f"[{idx}:a]atrim=0:{dur:.3f},asetpts=PTS-STARTPTS,aformat=sample_rates=44100:channel_layouts=stereo,"
            f"afade=t=in:st=0:d=0.08,afade=t=out:st={fade_out_s:.3f}:d=0.12,"
            f"volume={vol:.3f},adelay={at_ms}|{at_ms}[{lbl}]"
        )
        sfx_labels.append(f"[{lbl}]")
        used.append({"clip": amb["clip"], "file": p.name, "atSec": at_ms / 1000.0, "durSec": dur, "vol": vol, "kind": "ambience"})
        idx += 1

    if not sfx_labels:
        shutil.copy2(voice_wav, out_wav)
        print(json.dumps({"ok": True, "mixed": False, "out": str(out_wav), "clipsCount": 0, "missingClips": sorted(set(missing))}))
        return

    filter_parts.append(
        "".join(sfx_labels) + f"amix=inputs={len(sfx_labels)}:duration=longest:dropout_transition=1:normalize=0[sfx_bus]"
    )
    # Sidechain duck SFX+ambience bus under voice (~ -6 to -7 dB)
    filter_parts.append(
        "[sfx_bus][v_sc]sidechaincompress=threshold=0.025:ratio=4.5:attack=15:release=180[sfx_ducked]"
    )
    filter_parts.append(
        "[v_mix][sfx_ducked]amix=inputs=2:duration=first:dropout_transition=1:normalize=0[out]"
    )

    cmd = [
        "ffmpeg", "-y", "-v", "error", *inputs,
        "-filter_complex", ";".join(filter_parts),
        "-map", "[out]", "-c:a", "pcm_s16le", str(out_wav),
    ]
    subprocess.run(cmd, check=True)
    print(json.dumps({"ok": True, "mixed": True, "out": str(out_wav), "clipsCount": len(used), "clips": used, "missingClips": sorted(set(missing))}))


if __name__ == "__main__":
    main()
