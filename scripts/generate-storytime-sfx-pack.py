#!/usr/bin/env python3
"""Pre-generate and cache all Storytime SFX, location ambiances, and 4 adaptive music beds
into the shared skill library (`../what-if-animation/studio/library/sfx/`) once via ElevenLabs,
so every future episode reuses them offline at 0 credits.
"""
from __future__ import annotations

import hashlib
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "pipeline"))

from shotlist import LIBRARY_CLIPS  # noqa: E402
from sfx_run import generate_missing_elevenlabs_clip  # noqa: E402


def load_dotenv_key() -> str:
    if os.environ.get("ELEVENLABS_API_KEY"):
        return os.environ["ELEVENLABS_API_KEY"].strip()
    env_file = ROOT / ".env"
    if env_file.is_file():
        for line in env_file.read_text(encoding="utf-8", errors="ignore").splitlines():
            s = line.strip()
            if s.startswith("ELEVENLABS_API_KEY="):
                return s.split("=", 1)[1].strip().strip('"').strip("'")
    return ""


def main() -> int:
    lib_dir = Path(os.environ.get("WHATIF_SKILL_DIR") or (ROOT.parent / "what-if-animation")) / "studio" / "library" / "sfx"
    lib_dir.mkdir(parents=True, exist_ok=True)
    api_key = load_dotenv_key()
    if not api_key:
        print("[sfx-pack] ERROR: ELEVENLABS_API_KEY not found in env or .env", file=sys.stderr)
        return 2

    have, created, failed = 0, 0, 0
    for name, spec in LIBRARY_CLIPS.items():
        prompt, secs = str(spec[0]), float(spec[1])
        h = hashlib.sha1(f"{prompt}|{secs}".encode()).hexdigest()[:8]
        exact = lib_dir / f"{name}-{h}.mp3"
        existing = exact if exact.is_file() else next(iter(sorted(lib_dir.glob(f"{name}-*.mp3"))), None)
        if existing is not None:
            have += 1
            continue
        print(f"[sfx-pack] generating {name} ({secs}s)...", flush=True)
        out = generate_missing_elevenlabs_clip(lib_dir, name, prompt, secs, api_key)
        if out is not None:
            created += 1
            print(f"  -> cached {out.name}", flush=True)
        else:
            failed += 1
            print(f"  -> FAILED {name}", file=sys.stderr, flush=True)

    print(f"[sfx-pack] done: {have} already cached, {created} newly generated, {failed} failed (total={len(LIBRARY_CLIPS)})")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
