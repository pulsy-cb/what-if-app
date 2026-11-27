"""Fast Step 8 (`master`): keeps the narrator's raw voice level intact (no loudnorm, no alimiter on voice),
checks decoded audio peak & EBU R128 loudness, attenuates ONLY SFX/music when combined stems clip while
voice alone is clean, warns and fails when voice alone saturates, and skips redundant re-mastering when
`<slug>-final.mp4` is already up to date with `<slug>-raw.mp4`.

    python3 pipeline/master_run.py <slug> [--skip-render] [--remix-audio] [--force] [--concurrency 6]
"""

from __future__ import annotations

import array
import json
import math
import os
import re
import subprocess
import sys
import time
from pathlib import Path
from typing import Any


VOICE_CLIP_TP_DBTP = -0.1
VOICE_CLIP_PEAK = 0.995
SAFE_MIX_TARGET_PEAK = 0.93


def load_json(p: Path, default: Any = None) -> Any:
    try:
        return json.loads(p.read_text(encoding="utf-8")) if p.is_file() else default
    except Exception:
        return default


def save_json(p: Path, data: Any) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")


def measure_ebur128_audio_only(path: Path) -> tuple[float, float]:
    """Single audio-only (`-vn`) EBU R128 pass returning (integrated_lufs, true_peak_dbtp)."""
    r = subprocess.run(
        ["ffmpeg", "-hide_banner", "-nostats", "-vn", "-i", str(path), "-af", "ebur128=peak=true", "-f", "null", "-"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="ignore",
    )
    txt = r.stderr or ""
    summ = txt[txt.rfind("Summary:") :]
    i_m = re.search(r"I:\s+(-?[\d.]+|-inf)\s+LUFS", summ)
    tp_m = re.search(r"Peak:\s+(-?[\d.]+|-inf)\s+dB(?:TP|FS)", summ)
    to_f = lambda m: float(m.group(1)) if m and m.group(1) != "-inf" else float("-inf")
    return to_f(i_m), to_f(tp_m)


def measure_pcm_stats(path: Path) -> tuple[float, float]:
    """Decode audio stream to float32 PCM (`-vn`) and return (max_abs_peak, rms_dbfs)."""
    r = subprocess.run(
        ["ffmpeg", "-v", "error", "-vn", "-i", str(path), "-f", "f32le", "-ac", "1", "-ar", "48000", "-"],
        capture_output=True,
    )
    raw_bytes = r.stdout or b""
    usable_len = len(raw_bytes) - (len(raw_bytes) % 4)
    if usable_len <= 0:
        return 0.0, float("-inf")
    samples = array.array("f")
    samples.frombytes(raw_bytes[:usable_len])
    if sys.byteorder != "little":
        samples.byteswap()
    peak = 0.0
    sum_sq = 0.0
    for s in samples:
        a = -s if s < 0.0 else s
        if a > peak:
            peak = a
        sum_sq += s * s
    rms = math.sqrt(sum_sq / len(samples)) if samples else 0.0
    rms_db = 20.0 * math.log10(rms) if rms > 1e-9 else float("-inf")
    return peak, rms_db


def probe_duration(path: Path) -> float:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()
    return float(out or 0.0)


def remix_audio_into_raw(studio: Path, slug: str, raw: Path, tmp_remux: Path, sfx_scale: float = 1.0) -> bool:
    """Fast audio-only remix (`-c:v copy`): mixes voice/sfx/music stems from `timeline.json`
    onto the existing rendered video track without re-rendering frames on Modal.
    `sfx_scale` attenuates ONLY non-voice stems (sfx/music); voice stays intact at voiceVol (1.0)."""
    tl = load_json(studio / "src" / "episodes" / slug / "timeline.json") or {}
    audio = tl.get("audio") if isinstance(tl.get("audio"), dict) else {}
    pub = studio / "public"
    stems: list[tuple[str, Path, float]] = []
    for key, vol_key, default_vol in (
        ("voice", "voiceVol", 1.0),
        ("sfx", "sfxVol", 0.35),
        ("music", "musicVol", 0.15),
    ):
        rel = audio.get(key)
        if not rel:
            continue
        p = pub / str(rel)
        if p.is_file() and p.stat().st_size > 44:
            vol = 1.0 if key == "voice" else max(0.0, float(audio.get(vol_key, default_vol)) * sfx_scale)
            stems.append((key, p, vol))
    if not stems:
        return False

    cmd = ["ffmpeg", "-y", "-v", "error", "-i", str(raw)]
    for _, p, _ in stems:
        cmd += ["-i", str(p)]

    filters: list[str] = []
    labels: list[str] = []
    for idx, (_, _, vol) in enumerate(stems, start=1):
        lbl = f"a{idx}"
        filters.append(f"[{idx}:a]aresample=48000,aformat=channel_layouts=stereo,volume={vol:.4f}[{lbl}]")
        labels.append(f"[{lbl}]")
    if len(labels) == 1:
        filters.append(f"{labels[0]}apad[amixout]")
    else:
        filters.append(
            f"{''.join(labels)}amix=inputs={len(labels)}:duration=longest:dropout_transition=0:normalize=0,apad[amixout]"
        )

    cmd += [
        "-filter_complex", ";".join(filters),
        "-map", "0:v:0",
        "-map", "[amixout]",
        "-c:v", "copy",
        "-c:a", "pcm_s16le",
        "-ar", "48000",
        "-shortest",
        str(tmp_remux),
    ]
    try:
        subprocess.run(cmd, check=True)
        return tmp_remux.is_file() and tmp_remux.stat().st_size > 1024
    except subprocess.CalledProcessError:
        return False


def main(argv: list[str]) -> int:
    if not argv:
        print("usage: master_run.py <slug> [--skip-render] [--remix-audio] [--force] [--concurrency N]", file=sys.stderr)
        return 2

    slug = argv[0]
    args = argv[1:]
    skip_render = "--skip-render" in args
    remix_audio = "--remix-audio" in args
    force = "--force" in args
    force_render = "--force-render" in args
    conc = args[args.index("--concurrency") + 1] if "--concurrency" in args and args.index("--concurrency") + 1 < len(args) else None

    studio = Path.cwd()
    ep_dir = studio / "src" / "episodes" / slug
    od = studio / "out" / slug
    od.mkdir(parents=True, exist_ok=True)
    ep = load_json(ep_dir / "episode.json")
    if not isinstance(ep, dict):
        print(f"No episode.json at {ep_dir / 'episode.json'}", file=sys.stderr)
        return 2

    raw = od / f"{slug}-raw.mp4"
    final = od / f"{slug}-final.mp4"
    rep_path = od / "report.json"

    if not skip_render and (force_render or not (raw.is_file() and raw.stat().st_size > 0)):
        t0 = time.time()
        npx = "npx.cmd" if sys.platform == "win32" else "npx"
        cmd = [npx, "remotion", "render", "src/index.ts", str(ep["id"]), str(raw), "--log", "error"]
        if conc:
            cmd += ["--concurrency", conc]
        print(" ".join(cmd))
        subprocess.run(cmd, cwd=str(studio), check=True)
        print(f"rendered in {time.time() - t0:.0f} s")

    if not raw.is_file():
        print(f"No raw render at {raw}", file=sys.stderr)
        return 2

    # Detect whether any audio stem (sfx.wav / voice.wav / music.wav) is newer than raw.mp4 or final.mp4
    pub_ep = studio / "public" / slug
    stem_files = [
        p for p in (pub_ep / "voice.wav", pub_ep / "voice.mp3", pub_ep / "sfx.wav", pub_ep / "music.wav")
        if p.is_file()
    ]
    newest_stem_mtime = max((p.stat().st_mtime for p in stem_files), default=0.0)
    raw_mtime = raw.stat().st_mtime
    audio_newer_than_raw = newest_stem_mtime > raw_mtime + 1.0
    need_remix = remix_audio or (skip_render and audio_newer_than_raw)

    # Fast idempotent cache: if render already mastered raw.mp4 and neither raw nor audio stems changed, return immediately
    if (
        not force
        and not remix_audio
        and final.is_file()
        and rep_path.is_file()
        and final.stat().st_size > 1024
        and final.stat().st_mtime >= raw_mtime
        and final.stat().st_mtime >= newest_stem_mtime
    ):
        cached = load_json(rep_path)
        if isinstance(cached, dict) and cached.get("file"):
            print(json.dumps({k: v for k, v in cached.items() if k != "cost_lines"}, indent=1))
            print("loudness OK (cached)")
            print(f"RESULT_JSON:{json.dumps({'ok': True, 'cached': True, 'file': str(final), 'lufs': cached.get('lufs'), 'true_peak_dbtp': cached.get('true_peak_dbtp')})}")
            return 0

    src_video = raw
    tmp_remux = od / f".{slug}-remux.tmp.mkv"
    if need_remix:
        t_rmx = time.time()
        if remix_audio_into_raw(studio, slug, raw, tmp_remux):
            src_video = tmp_remux
            print(f"[master] fast audio-only remix (-c:v copy) built in {time.time() - t_rmx:.1f} s")
        else:
            msg = f"ERROR: audio-only remix failed for {slug} (missing/invalid stems or ffmpeg failure); refusing to fall back to stale raw.mp4 audio."
            print(msg, file=sys.stderr)
            print(f"RESULT_JSON:{json.dumps({'ok': False, 'error': 'remix_audio_failed', 'file': str(final)})}")
            return 5

    # 1. Inspect raw voice stem alone (if present) — never alter voice volume, warn & fail if voice alone saturates
    voice_file = next((pub_ep / f"voice.{ext}" for ext in ("wav", "mp3") if (pub_ep / f"voice.{ext}").is_file()), None)
    if voice_file is not None:
        v_lufs, v_tp = measure_ebur128_audio_only(voice_file)
        v_peak, v_rms_db = measure_pcm_stats(voice_file)
        if v_tp > VOICE_CLIP_TP_DBTP or v_peak >= VOICE_CLIP_PEAK:
            msg = (
                f"ERROR: raw voice track alone saturates/clips ({voice_file.name}: "
                f"peak={v_peak:.4f}, true_peak={v_tp:.2f} dBTP, lufs={v_lufs:.1f}). "
                "Refusing to apply hidden gain/limiter on voice — fix the voice source first."
            )
            print(msg, file=sys.stderr)
            rep_err = {
                "episode": ep.get("id", slug),
                "file": str(final),
                "lufs": round(v_lufs, 2) if v_lufs > -90 else -99.0,
                "true_peak_dbtp": round(v_tp, 2) if v_tp > -90 else -99.0,
                "voice_rms_dbfs": round(v_rms_db, 2) if v_rms_db > -90 else -99.0,
                "voice_saturated": True,
                "ok": False,
            }
            save_json(rep_path, rep_err)
            print(f"RESULT_JSON:{json.dumps({'ok': False, 'error': 'voice_saturated', 'file': str(final), 'lufs': rep_err['lufs'], 'true_peak_dbtp': rep_err['true_peak_dbtp']})}")
            if tmp_remux.exists():
                try:
                    tmp_remux.unlink()
                except OSError:
                    pass
            return 4

    # 2. Check combined mix saturation. If combined mix clips while voice alone is clean,
    # attenuate ONLY SFX/music stems (leaving voice intact at 1.0) and remix.
    sfx_attenuation = 1.0
    src_lufs, src_tp = measure_ebur128_audio_only(src_video)
    src_peak, _ = measure_pcm_stats(src_video)
    tl_now = load_json(ep_dir / "timeline.json") or {}
    audio_cfg = tl_now.get("audio") if isinstance(tl_now.get("audio"), dict) else {}
    has_non_voice_stems = any(
        bool(audio_cfg.get(k)) and (studio / "public" / str(audio_cfg.get(k))).is_file()
        for k in ("sfx", "music")
    )

    if src_tp > VOICE_CLIP_TP_DBTP or src_peak >= VOICE_CLIP_PEAK:
        recovered = False
        if voice_file is not None and has_non_voice_stems:
            for cand_scale in (0.6, 0.4, 0.25, 0.15, 0.08, 0.03, 0.0):
                tmp_try_rmx = od / f".{slug}-remux-att.tmp.mkv"
                try:
                    if not remix_audio_into_raw(studio, slug, raw, tmp_try_rmx, sfx_scale=cand_scale):
                        continue
                    c_lufs, c_tp = measure_ebur128_audio_only(tmp_try_rmx)
                    c_peak, _ = measure_pcm_stats(tmp_try_rmx)
                    if c_tp <= VOICE_CLIP_TP_DBTP and c_peak < VOICE_CLIP_PEAK:
                        os.replace(tmp_try_rmx, tmp_remux)
                        src_video = tmp_remux
                        sfx_attenuation = cand_scale
                        src_lufs, src_tp, src_peak = c_lufs, c_tp, c_peak
                        recovered = True
                        print(
                            f"[master] mix clipped: attenuated SFX/music only (scale={cand_scale:.2f}, voice intact at 1.0) "
                            f"-> {c_lufs:.1f} LUFS / {c_tp:.2f} dBTP"
                        )
                        break
                finally:
                    if tmp_try_rmx.exists():
                        try:
                            tmp_try_rmx.unlink()
                        except OSError:
                            pass
        if not recovered:
            msg = (
                f"ERROR: audio track saturates/clips (peak={src_peak:.4f}, true_peak={src_tp:.2f} dBTP) "
                "and cannot be recovered by SFX-only attenuation (voice itself clips or no separate stems)."
            )
            print(msg, file=sys.stderr)
            rep_err = {
                "episode": ep.get("id", slug),
                "file": str(final),
                "lufs": round(src_lufs, 2) if src_lufs > -90 else -99.0,
                "true_peak_dbtp": round(src_tp, 2) if src_tp > -90 else -99.0,
                "voice_saturated": True,
                "ok": False,
            }
            save_json(rep_path, rep_err)
            print(f"RESULT_JSON:{json.dumps({'ok': False, 'error': 'voice_saturated', 'file': str(final), 'lufs': rep_err['lufs'], 'true_peak_dbtp': rep_err['true_peak_dbtp']})}")
            if tmp_remux.exists():
                try:
                    tmp_remux.unlink()
                except OSError:
                    pass
            return 4

    # 3. Direct transparent encode (NO loudnorm, NO alimiter, NO gain change on voice)
    tmp_final = final.with_name(f".{slug}-final.tmp.mp4")
    try:
        subprocess.run(
            [
                "ffmpeg", "-y", "-v", "error", "-i", str(src_video),
                "-c:v", "copy", "-ar", "48000", "-c:a", "aac", "-b:a", "256k",
                "-movflags", "+faststart", str(tmp_final),
            ],
            check=True,
        )
        os.replace(tmp_final, final)
    except subprocess.CalledProcessError:
        print(f"master failed on {raw}", file=sys.stderr)
        return 1
    finally:
        if tmp_final.exists():
            try:
                tmp_final.unlink()
            except OSError:
                pass
        if tmp_remux.exists():
            try:
                tmp_remux.unlink()
            except OSError:
                pass

    lufs, true_peak = measure_ebur128_audio_only(final)
    final_peak, final_rms_db = measure_pcm_stats(final)
    dur = probe_duration(final)
    tl = load_json(ep_dir / "timeline.json", {}) or {}
    costs = load_json(od / "costs.json", []) or []
    segs = tl.get("segments") or []
    total_f = float(tl.get("total") or 1)
    fps = float(tl.get("fps") or 30)
    cuts_per_min = round(max(0, len(segs) - 1) / max(0.01, total_f / fps) * 60.0, 1) if segs else 0.0

    has_audible_track = lufs > -70.0
    report = {
        "episode": ep.get("id", slug),
        "file": str(final),
        "seconds": round(dur, 2),
        "lufs": round(lufs, 2) if lufs > -90 else -99.0,
        "true_peak_dbtp": round(true_peak, 2) if true_peak > -90 else -99.0,
        "rms_dbfs": round(final_rms_db, 2) if final_rms_db > -90 else -99.0,
        "decoded_peak": round(final_peak, 4),
        "voice_preserved": True,
        "sfx_attenuation": round(sfx_attenuation, 4),
        "silent": not has_audible_track,
        "segments": len(segs),
        "cuts_per_min": cuts_per_min,
        "elevenlabs_credits": sum(int(c.get("credits", 0)) for c in costs if isinstance(c, dict)),
        "cost_lines": costs,
    }
    save_json(rep_path, report)
    print(json.dumps({k: v for k, v in report.items() if k != "cost_lines"}, indent=1))
    if not has_audible_track:
        print("WARNING: output audio track is silent (-inf LUFS)!", file=sys.stderr)
    else:
        print(f"audio OK (voice preserved intact: {lufs:.1f} LUFS / {true_peak:.2f} dBTP, sfx_attenuation={sfx_attenuation:.2f})")
    print(f"RESULT_JSON:{json.dumps({'ok': has_audible_track, 'cached': False, 'file': str(final), 'lufs': report['lufs'], 'true_peak_dbtp': report['true_peak_dbtp'], 'voice_preserved': True, 'sfx_attenuation': report['sfx_attenuation']})}")
    return 0 if has_audible_track else 3


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
