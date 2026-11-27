"""Import a nouveau video id as the source of an episode: English transcript -> French narration.

    python3 pipeline/source_import.py <slug> --video <video_id>
    python3 pipeline/source_import.py <slug> --video <video_id> --pick hook --apply

The translation is produced by nouveau (POST /translate/generate with scriptMode=narration), so the
proposal, the TTS and the episode all stay attached to the same video id in the nouveau UI.

Nothing is sent to the LLM of this app: this script only drives the local API. The agent reads
out/<slug>/source.fr.md, then writes the 15-25 s episode script itself.
"""

from __future__ import annotations

import re
import os
import sys
from typing import Any, Dict, List, Optional

import proj
from nouveau_client import (
    ELEVENLABS_MODEL,
    ELEVENLABS_SPEED,
    ELEVENLABS_VOICE,
    FISH_MODEL,
    FISH_VOICE,
    Nouveau,
    NouveauError,
    detect_narrator_voice,
    detect_text_language,
)

MAX_BLOCK_WORDS = 22


def clean_french_spacing(text: str) -> str:
    """Fix spurious spaces around hyphens in French subject-verb inversions ('a- t- elle' -> 'a-t-elle', 'ai- je' -> 'ai-je')."""
    s = re.sub(r"\b([A-Za-zÀ-ÖØ-öø-ÿ]+)-\s+t-\s+(il|elle|on|ils|elles)\b", r"\1-t-\2", text, flags=re.IGNORECASE)
    s = re.sub(
        r"\b([A-Za-zÀ-ÖØ-öø-ÿ]+)-\s+(je|tu|il|elle|on|nous|vous|ils|elles|ce|la|le|les|moi|toi|lui|leur|nous|vous|y|en)\b",
        r"\1-\2",
        s,
        flags=re.IGNORECASE,
    )
    return s


def sentences(text: str, lang: str = "fr") -> List[str]:
    cleaned = clean_french_spacing(text) if lang == "fr" else text
    parts = re.split(r"(?<=[.!?…])\s+", cleaned.replace("\n", " ").strip())
    return [p.strip() for p in parts if p.strip()]


def blocks(text: str, limit: int = MAX_BLOCK_WORDS, lang: str = "fr") -> List[Dict[str, Any]]:
    """Pack sentences into script blocks of at most `limit` words (mechanical first pass)."""
    out: List[Dict[str, Any]] = []
    cur: List[str] = []
    for s in sentences(text, lang=lang):
        if cur and len(" ".join(cur + [s]).split()) > limit:
            out.append({"text": " ".join(cur)})
            cur = []
        cur.append(s)
    if cur:
        out.append({"text": " ".join(cur)})
    return out


TITLE_FUNCTION_WORDS = {
    "UN", "UNE", "LE", "LA", "LES", "DE", "DES", "DU", "D'", "L'", "ET", "OU", "A", "À", "AU", "AUX", "DANS", "SUR",
    "SOUS", "PAR", "POUR", "AVEC", "SANS", "EN", "SE", "SA", "SON", "SES", "MON", "MA", "MES", "QUI", "QUE", "QU'",
    "CE", "CETTE", "IL", "ELLE", "FAIT", "THE", "A", "AN", "OF", "TO", "IN", "ON", "AT", "AND", "OR", "FOR", "WITH",
    "BY", "MY", "HIS", "HER", "IS", "WAS", "GETS",
}
_EMOJI_RE = re.compile("[\U0001F000-\U0001FAFF\u2600-\u27BF\uFE0F\u200D]")


def make_title_lines(raw_title: str, lang: str = "fr") -> List[str]:
    """Turn a proposal title into two short uppercase lines, used for the episode name only (no title card by default).

    Hashtags and emojis are removed, and no line ends on a function word ("DANS UN", "ET SE FAIT").
    """
    clean = _EMOJI_RE.sub(" ", raw_title or "")
    clean = re.sub(r"#\S+", " ", clean)
    clean = re.sub(r"\s+([.,;:!?])", r"\1", clean)
    clean = re.sub(r"\s+", " ", clean).strip(" .-|").upper()
    words = [w for w in clean.split() if re.search(r"\w", w)]
    if not words:
        return ["TRUE STORY", "…"] if lang == "en" else ["HISTOIRE VRAIE", "…"]

    def ends_weak(ws: List[str]) -> bool:
        return bool(ws) and ws[-1].strip(".,;:!?") in TITLE_FUNCTION_WORDS

    short = words[:7]
    while len(short) > 2 and ends_weak(short):
        short = short[:-1]
    if len(short) == 1:
        return [short[0], "…"]
    best = max(1, len(short) // 2)
    # pick the cut closest to the middle whose first line does not end on a function word
    for mid in sorted(range(1, len(short)), key=lambda m: abs(m - len(short) / 2)):
        if not ends_weak(short[:mid]):
            best = mid
            break
    return [" ".join(short[:best]), " ".join(short[best:])]


def usable(proposals: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """`source_transcript` and `transcript_fallback` are English transcripts: never valid French narration."""
    return [
        p
        for p in proposals
        if (p.get("prompt_type") or "") not in ("source_transcript", "transcript_fallback")
    ]


def pick(proposals: List[Dict[str, Any]], wanted: Optional[str]) -> Optional[Dict[str, Any]]:
    if not proposals:
        return None
    if not wanted:
        selected = [p for p in proposals if p.get("is_selected")]
        return selected[-1] if selected else None
    wanted = wanted.strip().lower()
    if wanted.isdigit():
        for p in proposals:
            if int(p.get("id") or 0) == int(wanted):
                return p
    for p in proposals:  # "classic" / "hook" live in prompt_type or title
        hay = f"{p.get('prompt_type') or ''} {p.get('title') or ''}".lower()
        if wanted in hay:
            return p
    return None


def main(argv: List[str]) -> int:
    if not argv or argv[0].startswith("-"):
        return int(bool(sys.stderr.write("usage: source_import.py <slug> --video <video_id> [--pick hook|classic|ID] [--apply]\n")))
    slug = argv[0]
    ep = proj.load_episode(slug)
    source = ep.get("source") or {}
    video_id = proj.arg(argv, "--video") or source.get("videoId")
    if not video_id:
        proj.result(ok=False, error="no video id: pass --video <video_id> or set source.videoId in episode.json")
        return 2

    want = proj.arg(argv, "--pick") or proj.arg(argv, "--proposal")
    script_mode = proj.arg(argv, "--script-mode", "elevenlabs") or "elevenlabs"
    # Try the requested model first, then fallback models on :8005 if a provider is temporarily out of quota
    primary_model = proj.arg(argv, "--model") or os.environ.get("WHATIF_NARRATION_MODEL") or "deepseek/deepseek-v4-flash-0731"
    fallback_models = [
        m
        for m in [primary_model, "deepseek/deepseek-v4-flash-0731", "agy/gemini-3.8-flash-medium", "gemma4:cloud"]
        if m
    ]
    model_candidates: List[str] = []
    for m in fallback_models:
        if m not in model_candidates:
            model_candidates.append(m)
    # By default, apply the chosen server translation proposal directly to episode.json.script so it is never shortened
    apply_script = "--no-apply" not in argv
    want_generate = "--generate" in argv
    dry = "--dry" in argv or "--dry-run" in argv
    nv = Nouveau()

    try:
        info = nv.video(str(video_id))
    except NouveauError as e:
        proj.result(ok=False, error=f"video {video_id} unavailable: {e}", url=nv.base)
        return 3

    title = str(info.get("title") or info.get("name") or video_id)
    duration = info.get("duration_seconds") or info.get("duration")

    # 0. What nouveau already has. A French proposal makes the English transcript useless: the transcript
    # only feeds translate/generate, and a video whose audio cannot be extracted would block here for nothing.
    proposals: List[Dict[str, Any]] = []
    try:
        proposals = list(nv.translations(str(video_id)).get("proposals") or [])
    except NouveauError as e:
        if e.status != 404:
            proj.result(
                ok=False,
                error=f"transient :8005 error while listing translations ({e}); refusing to trigger paid transcription/translation",
                videoId=video_id,
                transientError=True,
            )
            return 6
        print(f"[source] no translations on :8005 yet ({e})", file=sys.stderr)
    have_french = bool(usable(proposals)) and not want_generate

    # 1. English transcript (deepgram) — only run when the video has none yet.
    check: Dict[str, Any] = {}
    try:
        check = nv.transcript_check(str(video_id), lang="en")
    except NouveauError as e:
        if e.status != 404 and not have_french:
            proj.result(
                ok=False,
                error=f"transient :8005 error during transcript check ({e}); refusing to trigger paid transcription",
                videoId=video_id,
                transientError=True,
            )
            return 6
        print(f"[source] transcript check failed ({e}); continuing", file=sys.stderr)
    transcript_state = "exists" if check.get("exists") else "missing"
    if dry:
        pool_dry = usable(proposals)
        chosen_dry = pick(pool_dry, want) or (pick(pool_dry, "hook") if not want else None) or (pool_dry[0] if pool_dry else None)
        proj.result(
            ok=True,
            dry=True,
            videoId=video_id,
            title=title,
            transcript=transcript_state,
            haveFrench=have_french,
            wouldTranscribe=(transcript_state == "missing" and not have_french) or ("--transcribe" in argv),
            wouldTranslate=(not have_french) or want_generate,
            chosenId=chosen_dry.get("id") if isinstance(chosen_dry, dict) else None,
        )
        return 0
    if (transcript_state == "missing" and not have_french) or "--transcribe" in argv:
        try:
            nv.transcribe_video(str(video_id), lang="en", poll_sec=900)
            nv.save_transcript(str(video_id), lang="en")
            transcript_state = "transcribed"
        except NouveauError as e:
            if "404" in str(e):
                # a video id is case-sensitive: `4v9iyhecgpu` for `4v9iYHecGpU` came back as "no French proposal"
                # and sent the user looking at the wrong problem (2026-11-16)
                proj.result(
                    ok=False,
                    error=(
                        f"video id {video_id!r} is not on :8005 ({e}). Ids are case-sensitive (4v9iYHecGpU is not "
                        "4v9iyhecgpu): do NOT retry, ask the user for the exact id as :8005 shows it."
                    ),
                )
                return 4
            proj.result(
                ok=False,
                error=(
                    f"transcription failed: {e}. This video has no French proposal on :8005 either, so there is "
                    "no text to import. This is a :8005 problem (video without a readable audio track?): do NOT "
                    "retry, tell the user to fix the video on :8005 or add its French text there."
                ),
            )
            return 4

    # 2. French narration proposals — reuse what nouveau already has unless asked to regenerate.
    if not usable(proposals):
        want_generate = True
    if want_generate or not proposals:
        last_err: Optional[Exception] = None
        for cand_model in model_candidates:
            print(f"[source] asking nouveau for French narration proposals ({script_mode}, model={cand_model})", flush=True)
            try:
                fresh = list(nv.proposals(str(video_id), script_mode=script_mode, model=cand_model).get("proposals") or [])
                if fresh:
                    proposals = fresh + [p for p in proposals if p not in fresh]
                    last_err = None
                    break
            except NouveauError as e:
                last_err = e
                print(f"[source] translate/generate with {cand_model} failed ({e}); trying next model...", file=sys.stderr)
        if not usable(proposals) and last_err is not None:
            proj.result(
                ok=False,
                error=f"French translation failed across all candidate models ({last_err}); refusing to import English transcript as French script.",
                videoId=video_id,
            )
            return 5

    pool = usable(proposals)
    chosen = pick(pool, want)
    fell_back = False
    if chosen is None:
        # Realistic fallback ONLY when the requested kind is absent or no proposal has is_selected=True.
        # NEVER fall back to raw `proposals` (which may contain English `source_transcript`).
        if want:
            chosen = pick(pool, None) or (pool[0] if pool else None)
        else:
            chosen = pick(pool, "hook") or (pool[0] if pool else None)
        fell_back = chosen is not None
    if chosen is None:
        proj.result(ok=False, error="no French proposal available", videoId=video_id,
                    proposals=[{"id": p.get("id"), "prompt_type": p.get("prompt_type"), "title": p.get("title")} for p in proposals])
        return 6

    payload: Dict[str, Any] = {
        "ok": True,
        "videoId": video_id,
        "title": title,
        "durationSeconds": duration,
        "transcript": transcript_state,
        "scriptMode": script_mode,
        "pickedFallback": fell_back,
        "proposals": [
            {
                "id": p.get("id"),
                "prompt_type": p.get("prompt_type"),
                "title": p.get("title"),
                "words": len(str(p.get("translation") or "").split()),
                "excerpt": str(p.get("translation") or "")[:280],
            }
            for p in proposals
        ],
    }

    if chosen is not None:
        # Respect the exact user selection on :8005 without mutating server-side selection state.
        raw_translation = str(chosen.get("translation") or "").strip()
        detected_lang = detect_text_language(f"{chosen.get('title') or title}\n{raw_translation}")
        text = clean_french_spacing(raw_translation) if detected_lang == "fr" else raw_translation
        out = proj.out_dir(slug)
        (out / "source.fr.md").write_text(text + "\n", encoding="utf-8")
        voice_det = detect_narrator_voice(text, str(chosen.get("title") or title))
        detected_lang = str(voice_det.get("lang") or detected_lang or "fr")
        existing_tts: Dict[str, Any] = {}
        try:
            tts_chk = nv.tts_check(str(video_id))
            if tts_chk.get("exists") and tts_chk.get("file_exists") and tts_chk.get("path"):
                existing_tts = tts_chk
                raw_v = str(tts_chk.get("voice") or "").strip()
                srv_vid = raw_v.split(":", 1)[1] if ":" in raw_v else ""
                if raw_v == "upload":
                    print(
                        f"[source] existing uploaded audio found on :8005 ({tts_chk.get('path')}, "
                        f"duration={tts_chk.get('duration_seconds')}s) — voice step will reuse it automatically",
                        flush=True,
                    )
                elif srv_vid and srv_vid != voice_det["voiceId"]:
                    print(
                        f"[source] existing TTS on :8005 uses {raw_v}, which mismatches detected narrator "
                        f"{voice_det['voiceName']} ({voice_det['voiceId']}) — voice step will regenerate with {voice_det['voiceName']}",
                        flush=True,
                    )
                else:
                    print(
                        f"[source] existing TTS audio found on :8005 ({tts_chk.get('path')}, voice={tts_chk.get('voice')}, "
                        f"duration={tts_chk.get('duration_seconds')}s) — voice step will reuse it automatically",
                        flush=True,
                    )
        except NouveauError:
            pass
        print(
            f"[source] narrator analysis -> lang={detected_lang}, {voice_det['gender']} / pov={voice_det.get('pov', 'first')} "
            f"({voice_det['voiceName']} {voice_det['voiceId']}, F={voice_det['femaleScore']} M={voice_det['maleScore']})",
            flush=True,
        )
        source.update(
            {
                "provider": "nouveau",
                "videoId": video_id,
                "title": title,
                "lang": detected_lang,
                "url": info.get("url"),
                "durationSeconds": duration,
                "proposalId": chosen.get("id"),
                "promptType": chosen.get("prompt_type"),
                "model": chosen.get("model_name"),
                "chars": len(text),
                "words": len(text.split()),
                "narratorGender": voice_det["gender"],
                "narratorPov": voice_det.get("pov", "first"),
                "recommendedVoiceId": voice_det["voiceId"],
                "recommendedVoiceName": voice_det["voiceName"],
                "existingTts": existing_tts or None,
                "updatedAt": __import__("datetime").datetime.now().isoformat(timespec="seconds"),
            }
        )
        ep["source"] = source
        ep["lang"] = detected_lang
        voice_cfg = dict(ep.get("voice") or {})
        if not voice_cfg.get("locked") and voice_cfg.get("provider", "elevenlabs") != "fish":
            ep["voice"] = {
                **voice_cfg,
                "provider": "elevenlabs",
                "voiceId": voice_det["voiceId"],
                "voiceName": voice_det["voiceName"],
                "narratorGender": voice_det["gender"],
                "narratorPov": voice_det.get("pov", "first"),
                "lang": detected_lang,
                "modelId": voice_cfg.get("modelId") or ELEVENLABS_MODEL,
                "speakingRate": voice_cfg.get("speakingRate") or ELEVENLABS_SPEED,
            }
        elif not voice_cfg or (voice_cfg.get("provider") == "fish" and voice_cfg.get("voiceId") == FISH_VOICE):
            ep["voice"] = {
                "provider": "elevenlabs",
                "voiceId": voice_det["voiceId"],
                "voiceName": voice_det["voiceName"],
                "narratorGender": voice_det["gender"],
                "narratorPov": voice_det.get("pov", "first"),
                "lang": detected_lang,
                "modelId": ELEVENLABS_MODEL,
                "speakingRate": ELEVENLABS_SPEED,
            }
        if apply_script:
            ep["script"] = blocks(text, lang=detected_lang)
            source["appliedBlocks"] = len(ep["script"])
            chosen_title = str(chosen.get("title") or title).strip()
            if chosen_title:
                ep["topic"] = chosen_title
                cur_title = ep.get("title")
                if not cur_title or cur_title in (["ET SI TU POUVAIS", "… ?"], ["WHAT IF YOU COULD", "… ?"]):
                    ep["title"] = make_title_lines(chosen_title, lang=detected_lang)
            # Clear placeholder TODO science entries on imported narrative videos
            sci = ep.get("science")
            if isinstance(sci, list) and any("TODO" in str(s) for s in sci):
                ep["science"] = []
        proj.save_json(proj.ep_dir(slug) / "episode.json", ep)
        proj.save_json(out / "source.json", {**payload, "selected": source, "text": text, "lang": detected_lang, "narratorVoice": voice_det})
        payload["lang"] = detected_lang
        payload["scriptWords"] = source["words"]
        payload["applied"] = bool(apply_script)
        payload["blocks"] = len(ep.get("script") or [])
        payload["narratorVoice"] = voice_det
        if existing_tts:
            payload["existingTts"] = existing_tts
    else:
        proj.save_json(proj.out_dir(slug) / "source.json", payload)

    proj.result(**payload)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except NouveauError as exc:
        proj.result(ok=False, error=str(exc), url=exc.path)
        sys.exit(7)
