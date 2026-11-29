#!/usr/bin/env python3
"""Mix voice audio.wav with cached library/sfx/*.mp3 clips defined in episode_3d.json."""
from __future__ import annotations

import argparse
import json
import pathlib
import shutil
import subprocess
import sys


def find_sfx_clip(clip_name: str, search_dirs: list[pathlib.Path]) -> pathlib.Path | None:
    clean = clip_name.strip().lower()
    for d in search_dirs:
        if not d.is_dir():
            continue
        exact = d / clean
        if exact.is_file():
            return exact
        for p in sorted(d.glob("*.mp3")):
            stem = p.stem.lower()
            if stem == clean or stem.startswith(clean + "-") or clean in stem:
                return p
    return None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--episode-dir", required=True)
    ap.add_argument("--repo-root", required=True)
    args = ap.parse_args()

    ep_dir = pathlib.Path(args.episode_dir).resolve()
    repo_root = pathlib.Path(args.repo_root).resolve()
    ep_json = json.loads((ep_dir / "episode_3d.json").read_text("utf-8"))
    sfx_events = ep_json.get("sfx") or []
    voice_wav = ep_dir / "audio.wav"
    out_wav = ep_dir / "audio_mixed.wav"

    if not voice_wav.is_file():
        print(json.dumps({"ok": True, "mixed": False, "reason": "no_voice_wav"}))
        return
    if not sfx_events:
        shutil.copy2(voice_wav, out_wav)
        print(json.dumps({"ok": True, "mixed": False, "out": str(out_wav), "clips": 0}))
        return

    search_dirs = [
        repo_root / "data" / "library" / "sfx",
        repo_root / "data" / "projects" / "bal-promo-natalie" / "library" / "sfx",
    ]
    for proj_sfx in sorted((repo_root / "data" / "projects").glob("*/library/sfx")):
        if proj_sfx not in search_dirs:
            search_dirs.append(proj_sfx)

    inputs = ["-i", str(voice_wav)]
    filter_parts = ["[0:a]aformat=sample_rates=44100:channel_layouts=stereo[v0]"]
    mix_labels = ["[v0]"]
    used = []

    idx = 1
    for ev in sfx_events:
        clip = str(ev.get("clip") or "").strip()
        if not clip:
            continue
        p = find_sfx_clip(clip, search_dirs)
        if not p:
            continue
        at_ms = max(0, round(float(ev.get("atSec") or 0) * 1000))
        vol = float(ev.get("vol") if ev.get("vol") is not None else 0.32)
        inputs += ["-i", str(p)]
        lbl = f"s{idx}"
        filter_parts.append(
            f"[{idx}:a]aformat=sample_rates=44100:channel_layouts=stereo,volume={vol:.3f},adelay={at_ms}|{at_ms}[{lbl}]"
        )
        mix_labels.append(f"[{lbl}]")
        used.append({"clip": clip, "file": p.name, "atSec": at_ms / 1000.0, "vol": vol})
        idx += 1

    if len(mix_labels) == 1:
        shutil.copy2(voice_wav, out_wav)
        print(json.dumps({"ok": True, "mixed": False, "out": str(out_wav), "clips": 0}))
        return

    filter_parts.append(
        "".join(mix_labels) + f"amix=inputs={len(mix_labels)}:duration=first:dropout_transition=2:normalize=0[out]"
    )
    cmd = ["ffmpeg", "-y", "-v", "error", *inputs, "-filter_complex", ";".join(filter_parts), "-map", "[out]", "-c:a", "pcm_s16le", str(out_wav)]
    subprocess.run(cmd, check=True)
    print(json.dumps({"ok": True, "mixed": True, "out": str(out_wav), "clips": used}))


if __name__ == "__main__":
    main()
