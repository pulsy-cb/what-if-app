"""Modal GPU T4 WebGL2 Renderer for What If 3D Studio (Polyfork 2.5D Medium + VRM + Rapier3D).

Usage:
    modal run modal_t4_render.py --mode probe
    modal run modal_t4_render.py --mode preview-chars
    modal run modal_t4_render.py --mode sheets
    modal run modal_t4_render.py --mode video --frames 540 --fps 30
"""

from __future__ import annotations

import base64
import functools
import http.server
import io
import json
import os
import pathlib
import re
import shutil
import socketserver
import subprocess
import tempfile
import threading
import time
import zipfile
from typing import Any

import modal

APP_NAME = "whatif-3d-render-t4"
app = modal.App(APP_NAME)

CHROMIUM_LIBS = (
    "ca-certificates",
    "curl",
    "ffmpeg",
    "fonts-dejavu-core",
    "fonts-liberation",
    "libasound2",
    "libatk-bridge2.0-0",
    "libatk1.0-0",
    "libcairo2",
    "libcups2",
    "libdbus-1-3",
    "libdrm2",
    "libegl1",
    "libgbm1",
    "libgl1",
    "libgles2",
    "libglvnd0",
    "libnspr4",
    "libnss3",
    "libpango-1.0-0",
    "libvulkan1",
    "libx11-6",
    "libx11-xcb1",
    "libxcb-dri3-0",
    "libxcb1",
    "libxcomposite1",
    "libxdamage1",
    "libxext6",
    "libxfixes3",
    "libxkbcommon0",
    "libxrandr2",
    "libxshmfence1",
    "mesa-vulkan-drivers",
)

image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install(*CHROMIUM_LIBS)
    .pip_install("playwright==1.51.0")
    .run_commands("playwright install chromium")
)


def _start_static_server(root_dir: str) -> tuple[socketserver.TCPServer, int]:
    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            pass

        def guess_type(self, path: str) -> str:
            if path.endswith(".mjs") or path.endswith(".js"):
                return "application/javascript; charset=utf-8"
            if path.endswith(".vrm") or path.endswith(".glb"):
                return "model/gltf-binary"
            if path.endswith(".json"):
                return "application/json; charset=utf-8"
            return super().guess_type(path)

    handler = functools.partial(QuietHandler, directory=root_dir)
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd, port


def _launch_gpu_browser(p: Any) -> tuple[Any, str, list[str]]:
    """Try hardware NVIDIA EGL/Vulkan flags on Modal T4 and verify UNMASKED_RENDERER_WEBGL."""
    candidates = [
        [
            "--headless=new",
            "--no-sandbox",
            "--disable-dev-shm-usage",
            "--use-gl=angle",
            "--use-angle=gl-egl",
            "--ignore-gpu-blocklist",
            "--enable-webgl",
            "--hide-scrollbars",
        ],
        [
            "--headless=new",
            "--no-sandbox",
            "--disable-dev-shm-usage",
            "--use-gl=angle",
            "--use-angle=vulkan",
            "--enable-features=Vulkan",
            "--ignore-gpu-blocklist",
            "--enable-webgl",
            "--hide-scrollbars",
        ],
        [
            "--headless=new",
            "--no-sandbox",
            "--disable-dev-shm-usage",
            "--use-gl=egl",
            "--ignore-gpu-blocklist",
            "--enable-webgl",
            "--hide-scrollbars",
        ],
    ]

    probe_js = """() => {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      if (!gl) return 'NO_WEBGL';
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const rend = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      const vend = ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
      return `${vend} | ${rend}`;
    }"""

    last_browser = None
    last_info = "UNKNOWN"
    last_args: list[str] = []

    for args in candidates:
        browser = None
        try:
            browser = p.chromium.launch(headless=True, args=args)
            page = browser.new_page()
            page.set_content("<html><body></body></html>")
            info = page.evaluate(probe_js)
            page.close()
            print(f"[T4 probe] args={args[3:6]} -> {info}", flush=True)
            if any(tok in info.upper() for tok in ("NVIDIA", "TESLA", "T4", "VULKAN")):
                if "SWIFTSHADER" not in info.upper() and "LLVMPIPE" not in info.upper():
                    return browser, info, args
            if last_browser is not None:
                last_browser.close()
            last_browser, last_info, last_args = browser, info, args
        except Exception as exc:
            print(f"[T4 probe] args={args[3:6]} failed: {exc}", flush=True)
            if browser is not None:
                try:
                    browser.close()
                except Exception:
                    pass

    if last_browser is not None:
        return last_browser, last_info, last_args
    raise RuntimeError("Could not launch Chromium with any WebGL2 configuration")


@app.function(image=image, gpu="T4", timeout=600, scaledown_window=180)
def probe_gpu() -> dict[str, Any]:
    from playwright.sync_api import sync_playwright

    smi = subprocess.check_output(
        ["nvidia-smi", "--query-gpu=name,memory.total,driver_version", "--format=csv,noheader"],
        text=True,
    ).strip()
    with sync_playwright() as p:
        browser, info, args = _launch_gpu_browser(p)
        browser.close()
    return {"nvidia_smi": smi, "webgl_renderer": info, "args": args}


@app.function(image=image, gpu="T4", timeout=600, scaledown_window=180)
def render_sheets_remote(
    bundle_zip: bytes,
    entry_html: str,
    sheet_calls: list[tuple[str, str]],
) -> dict[str, Any]:
    from playwright.sync_api import sync_playwright

    t0 = time.time()
    tmp = tempfile.mkdtemp(prefix="studio3d_")
    try:
        with zipfile.ZipFile(io.BytesIO(bundle_zip), "r") as zf:
            zf.extractall(tmp)
        httpd, port = _start_static_server(tmp)
        try:
            with sync_playwright() as p:
                browser, webgl_info, _ = _launch_gpu_browser(p)
                try:
                    page = browser.new_page(viewport={"width": 1080, "height": 1920})
                    errors: list[str] = []
                    page.on("pageerror", lambda e: errors.append(str(e)))
                    page.on("console", lambda m: print(f"[browser:{m.type}] {m.text}", flush=True) if m.type in ("error", "warning") else None)

                    page.goto(f"http://127.0.0.1:{port}/{entry_html}", wait_until="networkidle", timeout=90000)
                    page.wait_for_function("() => window.__READY__ === true || window.__INIT_ERR__", timeout=90000)
                    init_err = page.evaluate("() => window.__INIT_ERR__ || null")
                    if init_err:
                        raise RuntimeError(f"Page init error: {init_err}")

                    out_files: dict[str, bytes] = {}
                    qa_summary = page.evaluate("() => window.__QA_SUMMARY__ || null")
                    char_meta = page.evaluate("() => window.__CHAR_META__ || null")

                    for filename, js_expr in sheet_calls:
                        t_s = time.time()
                        data_url = page.evaluate(js_expr)
                        if not data_url:
                            continue
                        png_bytes = base64.b64decode(data_url.split(",", 1)[1])
                        out_files[filename] = png_bytes
                        print(f"[T4 sheet] {filename} ({len(png_bytes)//1024} KB) in {time.time()-t_s:.2f}s", flush=True)

                    if qa_summary is None:
                        qa_summary = page.evaluate("() => window.__QA_SUMMARY__ || null")
                    contact_meta = page.evaluate("() => window.__CONTACT_SHEETS_META__ || null")
                    prop_meta = page.evaluate("() => window.__PROP_META__ || null")

                    return {
                        "files": out_files,
                        "webgl_renderer": webgl_info,
                        "elapsed_s": round(time.time() - t0, 2),
                        "qa_summary": qa_summary,
                        "char_meta": char_meta,
                        "contact_meta": contact_meta,
                        "action_evidence": page.evaluate("() => window.__ACTION_EVIDENCE__ || null"),
                        "prop_meta": prop_meta,
                        "errors": errors,
                    }
                finally:
                    browser.close()
        finally:
            httpd.shutdown()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


@app.function(image=image, gpu="T4", timeout=600, scaledown_window=180)
def render_video_remote(
    bundle_zip: bytes,
    entry_html: str,
    total_frames: int = 540,
    fps: int = 30,
    audio_wav: bytes | None = None,
    render_fn: str = "window.renderVideoFrame",
    master_lufs: bool = False,
) -> dict[str, Any]:
    from playwright.sync_api import sync_playwright

    t0 = time.time()
    tmp = tempfile.mkdtemp(prefix="studio3d_vid_")
    try:
        with zipfile.ZipFile(io.BytesIO(bundle_zip), "r") as zf:
            zf.extractall(tmp)
        audio_path = None
        if audio_wav:
            audio_path = os.path.join(tmp, "audio.wav")
            with open(audio_path, "wb") as af:
                af.write(audio_wav)
        out_mp4 = os.path.join(tmp, "out.mp4")

        httpd, port = _start_static_server(tmp)
        try:
            with sync_playwright() as p:
                browser, webgl_info, _ = _launch_gpu_browser(p)
                try:
                    page = browser.new_page(viewport={"width": 1080, "height": 1920})
                    errors: list[str] = []
                    page.on("pageerror", lambda e: errors.append(str(e)))
                    page.goto(f"http://127.0.0.1:{port}/{entry_html}", wait_until="networkidle", timeout=90000)
                    page.wait_for_function("() => window.__READY__ === true || window.__INIT_ERR__", timeout=90000)
                    init_err = page.evaluate("() => window.__INIT_ERR__ || null")
                    if init_err:
                        raise RuntimeError(f"Page init error: {init_err}")

                    ff_cmd = [
                        "ffmpeg",
                        "-y", "-v", "error",
                        "-f", "image2pipe",
                        "-vcodec", "mjpeg",
                        "-r", str(fps),
                        "-i", "-",
                    ]
                    if audio_path:
                        ff_cmd += ["-i", audio_path, "-map", "0:v", "-map", "1:a"]
                        if master_lufs:
                            ff_cmd += ["-af", "loudnorm=I=-14:TP=-1.5:LRA=11,apad"]
                        else:
                            ff_cmd += ["-af", "apad"]
                        ff_cmd += ["-c:a", "aac", "-b:a", "192k", "-shortest"]
                    ff_cmd += [
                        "-c:v", "libx264",
                        "-pix_fmt", "yuv420p",
                        "-crf", "18",
                        "-preset", "fast",
                        "-movflags", "+faststart",
                        out_mp4,
                    ]
                    ff = subprocess.Popen(ff_cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
                    assert ff.stdin is not None

                    t_render = time.time()
                    for idx in range(total_frames):
                        data_url = page.evaluate(
                            f"(i) => {{ const r = {render_fn}(i); return typeof r === 'string' ? r : document.getElementById('out').toDataURL('image/jpeg', 0.94); }}",
                            idx,
                        )
                        jpg = base64.b64decode(data_url.split(",", 1)[1])
                        ff.stdin.write(jpg)
                        if (idx + 1) % 100 == 0 or idx == total_frames - 1:
                            el = time.time() - t_render
                            print(f"[T4 video] Frame {idx+1}/{total_frames} ({el:.1f}s, {(idx+1)/max(el,0.01):.1f} fps)", flush=True)

                    ff.stdin.close()
                    ff.wait(timeout=120)
                    stderr_bytes = ff.stderr.read() if ff.stderr else b""
                    if ff.returncode != 0:
                        raise RuntimeError(f"ffmpeg failed: {stderr_bytes.decode('utf-8', 'ignore')[-800:]}")

                    render_sec = time.time() - t_render
                    mp4_bytes = pathlib.Path(out_mp4).read_bytes()
                    media = None
                    measured_lufs = None
                    if render_fn == "window.renderEpisodeFrame":
                        media = json.loads(subprocess.check_output([
                            "ffprobe", "-v", "error", "-show_entries",
                            "stream=codec_type,width,height,avg_frame_rate,nb_frames:format=duration",
                            "-of", "json", out_mp4,
                        ]))
                        video = next(s for s in media["streams"] if s["codec_type"] == "video")
                        if int(video["nb_frames"]) != total_frames:
                            raise RuntimeError(f"Expected {total_frames} frames, encoded {video['nb_frames']}")
                        if abs(float(media["format"]["duration"]) - total_frames / fps) > max(1 / fps, 0.05):
                            raise RuntimeError("Encoded duration differs from the episode timeline")
                        if audio_path:
                            if not any(s["codec_type"] == "audio" for s in media["streams"]):
                                raise RuntimeError("Encoded episode is missing its audio stream")
                            levels = subprocess.run([
                                "ffmpeg", "-nostats", "-i", out_mp4, "-vn", "-af", "ebur128",
                                "-f", "null", "-",
                            ], capture_output=True, text=True, check=True)
                            match = re.search(r"Integrated loudness:\s+I:\s+([-\d.]+) LUFS", levels.stderr)
                            if match:
                                measured_lufs = float(match.group(1))
                    return {
                        "mp4": mp4_bytes,
                        "webgl_renderer": webgl_info,
                        "render_s": round(render_sec, 2),
                        "total_s": round(time.time() - t0, 2),
                        "fps_achieved": round(total_frames / max(render_sec, 0.01), 2),
                        "errors": errors,
                        "media": media,
                        "measured_lufs": measured_lufs,
                    }
                finally:
                    browser.close()
        finally:
            httpd.shutdown()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def _zip_dressing_preview(studio_dir: pathlib.Path, chars_dir: pathlib.Path, preview_path: pathlib.Path) -> bytes:
    """The dressing preview (dressing/play.html) with exactly what it loads, at the URLs it asks for."""
    preview = json.loads(preview_path.read_text("utf-8"))
    dressed = preview["dressed"]
    ids = {p["chosen"]["model"]["id"] for p in dressed.get("placements", []) if p.get("chosen")}
    def walk(v: Any) -> None:  # every Polyfork asset the dressed room names ({ asset: { id } })
        if isinstance(v, dict):
            a = v.get("asset")
            if isinstance(a, dict) and isinstance(a.get("id"), str):
                ids.add(a["id"])
            for x in v.values():
                walk(x)
        elif isinstance(v, list):
            for x in v:
                walk(x)
    walk(dressed.get("room") or {})
    three = studio_dir / "node_modules" / "three"
    pp_dir = studio_dir / "polypizza" / "models"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED, compresslevel=4) as zf:
        zf.write(studio_dir / "dressing" / "play.html", "play.html")
        zf.write(studio_dir / "dressing" / "dressed.js", "dressed.js")
        zf.write(studio_dir / "dressing" / "hdr-maps.js", "hdr-maps.js")
        zf.write(preview_path, "preview.json")
        for f in (three / "build").glob("*.js"):
            zf.write(f, f"three/build/{f.name}")
        for sub in ("controls", "loaders", "utils", "libs"):
            for f in (three / "examples" / "jsm" / sub).rglob("*.js"):
                zf.write(f, f"three/examples/jsm/{f.relative_to(three / 'examples' / 'jsm').as_posix()}")
        zf.write(studio_dir / "node_modules" / "@pixiv" / "three-vrm" / "lib" / "three-vrm.module.js", "vrm/three-vrm.module.js")
        for i in sorted(ids):
            if i.startswith("pp:"):
                zf.write(pp_dir / f"{i[3:]}.glb", f"polypizza/{i[3:]}.glb")
            elif (studio_dir / "polyfork" / f"{i}.mjs").exists():
                zf.write(studio_dir / "polyfork" / f"{i}.mjs", f"polyfork/{i}.mjs")
        for c in preview["characters"]:
            if c.get("vrm"):
                zf.write(chars_dir / c["vrm"], f"characters/{c['vrm']}")
    return buf.getvalue()


def _zip_bundle(studio_dir: pathlib.Path, chars_dir: pathlib.Path, extra_files: list[str]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED, compresslevel=4) as zf:
        for rel in extra_files:
            p = studio_dir / rel
            if p.is_file():
                zf.write(p, rel)
        if chars_dir.is_dir():
            for vrm in sorted(chars_dir.glob("*.vrm")):
                zf.write(vrm, f"characters/{vrm.name}")
            cat = chars_dir / "catalog.json"
            if cat.is_file():
                zf.write(cat, "characters/catalog.json")
        gest_dir = studio_dir / "gestures"
        if gest_dir.is_dir():
            for vrma in sorted(gest_dir.glob("*.vrma")):
                zf.write(vrma, f"gestures/{vrma.name}")
        data_dir = studio_dir / "data"
        if data_dir.is_dir():
            for jf in sorted(data_dir.glob("*.json")):
                zf.write(jf, f"data/{jf.name}")
    return buf.getvalue()


def _zip_episode_bundle(studio_dir: pathlib.Path, chars_dir: pathlib.Path, episode_dir: pathlib.Path) -> bytes:
    ep_json = json.loads((episode_dir / "episode_3d.json").read_text("utf-8"))
    needed_vrms = {c["vrmFile"] for c in ep_json.get("cast", []) if c.get("vrmFile")}
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED, compresslevel=4) as zf:
        html = episode_dir / "episode.html"
        zf.write(html if html.is_file() else studio_dir / "episode.html", "episode.html")
        zf.write(episode_dir / "dist" / "episode-runtime.js", "dist/episode-runtime.js")
        for fname in ("episode_3d.json", "scenes_compiled.json", "words.json"):
            ep_file = episode_dir / fname
            if ep_file.is_file():
                zf.write(ep_file, f"episode/{fname}")
        if html.is_file():
            chars_dir = episode_dir / "characters"
        for vrm_name in sorted(needed_vrms):
            vp = (chars_dir / vrm_name).resolve()
            if not vp.is_relative_to(chars_dir.resolve()):
                raise ValueError(f"Invalid VRM path: {vrm_name}")
            zf.write(vp, f"characters/{vrm_name}")
        gest_dir = episode_dir / "gestures" if html.is_file() else pathlib.Path(
            os.environ.get("STUDIO3D_GESTURES_DIR") or studio_dir / "gestures"
        )
        for asset in sorted(gest_dir.rglob("*")):
            if asset.is_file():
                zf.write(asset, f"gestures/{asset.relative_to(gest_dir).as_posix()}")
        props_dir = episode_dir / "props3d"
        if props_dir.is_dir():
            for asset in sorted(props_dir.rglob("*")):
                if asset.is_file():
                    zf.write(asset, f"props3d/{asset.relative_to(props_dir).as_posix()}")
        else:
            models_dir = (studio_dir / "polypizza" / "models").resolve()
            needed_glbs = {
                str(p["model"])
                for c in ep_json.get("cuts", [])
                for p in (c.get("pieces") or [])
                if isinstance(p, dict) and p.get("kind") == "glb" and p.get("model")
            }
            for model_id in sorted(needed_glbs):
                gp = (models_dir / f"{model_id}.glb").resolve()
                if not gp.is_relative_to(models_dir):
                    raise ValueError(f"Invalid GLB model path: {model_id}")
                if not gp.is_file():
                    raise FileNotFoundError(f"Missing Poly Pizza GLB model: {gp}")
                zf.write(gp, f"props3d/{model_id}.glb")
    return buf.getvalue()


def _zip_inspect_bundle(studio_dir: pathlib.Path, episode_dir: pathlib.Path) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED, compresslevel=4) as zf:
        zf.write(studio_dir / "room-inspector.html", "room-inspector.html")
        zf.write(episode_dir / "dist" / "room-inspector.js", "dist/room-inspector.js")
        sc = episode_dir / "scenes_compiled.json"
        if sc.is_file():
            zf.write(sc, "inspect/scenes_compiled.json")
    return buf.getvalue()


@app.local_entrypoint()
def main(
    mode: str = "probe",
    frames: int = 0,
    fps: int = 30,
    audio: str = "",
    episode_dir: str = "",
    room_name: str = "all",
    cuts: str = "",
    frames_per_cut: int = 6,
    prop_file: str = "",
    preview: str = "",
    out: str = "",
) -> None:
    studio_dir = pathlib.Path(__file__).resolve().parent
    repo_root = pathlib.Path(os.environ.get("WHATIF_3D_REPO_ROOT") or studio_dir.parent).resolve()
    chars_dir = pathlib.Path(os.environ.get("STUDIO3D_CHARS_DIR") or repo_root / "data" / "characters")
    dest_dir = repo_root / "data" / "demos-nouveau-style" / "phase2-vrm-polyfork-t4"
    art_dir = pathlib.Path("/home/azy/.gemini/antigravity-cli/brain/da63624f-5ea6-4877-bdf0-6d46357ad32d")
    if not mode.startswith("episode-") and mode not in ("room-inspect", "prop-preview"):
        dest_dir.mkdir(parents=True, exist_ok=True)

    if mode == "dressing-preview":
        # the dressed room + CozyClay takes + cuts (dressing/play.html), every frame, on the T4
        pv = pathlib.Path(preview).resolve()
        z = _zip_dressing_preview(studio_dir, chars_dir, pv)
        info = json.loads(pv.read_text("utf-8"))
        n = frames or int(info["frameCount"])
        print(f"Uploading dressing preview bundle ({len(z)/1e6:.1f} MB), {n} frames at {info['fps']} fps...", flush=True)
        res = render_video_remote.remote(z, "play.html", total_frames=n, fps=int(info["fps"]), render_fn="window.__frame")
        dest = pathlib.Path(out or pv.with_suffix(".mp4")).resolve()
        dest.write_bytes(res["mp4"])
        print("WebGL:", res["webgl_renderer"], "| render", res["render_s"], "s |", res["fps_achieved"], "fps | total", res["total_s"], "s | errors:", res["errors"][:3])
        print(dest)
        return

    if mode == "phase4-showcase":
        dest_p4 = repo_root / "data" / "demos-nouveau-style" / "phase4-studio-3d-complet"
        dest_p4.mkdir(parents=True, exist_ok=True)
        ep_audit = repo_root / "data" / "episodes-3d" / "_rooms-library-audit"
        z = _zip_bundle(studio_dir, chars_dir, ["phase4-showcase.html", "dist/phase4-showcase.js"])
        buf = io.BytesIO(z)
        with zipfile.ZipFile(buf, "a", zipfile.ZIP_DEFLATED, compresslevel=4) as zf:
            zf.write(ep_audit / "scenes_compiled.json", "inspect/scenes_compiled.json")
        print(f"Uploading phase4-showcase bundle ({len(buf.getvalue())/1e6:.2f} MB) to Modal T4...", flush=True)
        res = render_sheets_remote.remote(
            buf.getvalue(),
            "phase4-showcase.html",
            [("02-vitrine-phase4-vfx-fx-decors-morphologie.png", "() => window.renderPhase4Showcase()")],
        )
        print("WebGL renderer:", res["webgl_renderer"], "| elapsed:", res["elapsed_s"], "s")
        for fname, b in res["files"].items():
            (dest_p4 / fname).write_bytes(b)
            (art_dir / fname).write_bytes(b)
            print("Saved:", dest_p4 / fname)
        return

    if mode == "interaction-sheet":
        dest_i = repo_root / "data" / "demos-nouveau-style" / "phase4-calibration-interactions"
        dest_i.mkdir(parents=True, exist_ok=True)
        z = _zip_bundle(studio_dir, chars_dir, ["interaction-sheet.html", "dist/interaction-sheet.js"])
        print(f"Uploading interaction-sheet bundle ({len(z)/1e6:.2f} MB) to Modal T4...", flush=True)
        res = render_sheets_remote.remote(
            z,
            "interaction-sheet.html",
            [("01-planche-calibration-interactions-vrm.png", "() => window.renderInteractionCalibrationSheet()")],
        )
        print("WebGL renderer:", res["webgl_renderer"], "| elapsed:", res["elapsed_s"], "s")
        if res.get("qa_summary"):
            print("INTERACTION REPORT:", json.dumps(res["qa_summary"], indent=2))
        if res.get("errors"):
            print("PAGE ERRORS:", res["errors"])
        for fname, b in res["files"].items():
            (dest_i / fname).write_bytes(b)
            (art_dir / fname).write_bytes(b)
            print("Saved:", dest_i / fname)
        return

    if mode == "prop-preview":
        if not episode_dir or not prop_file:
            raise ValueError("--episode-dir and --prop-file are required for mode=prop-preview")
        ep_path = pathlib.Path(episode_dir).resolve()
        out_dir = ep_path / "out"
        out_dir.mkdir(parents=True, exist_ok=True)
        recipe = json.loads(pathlib.Path(prop_file).read_text(encoding="utf-8"))
        prop_name = re.sub(r"[^a-zA-Z0-9_-]+", "_", str(recipe.get("name") or "prop")).strip("_").lower() or "prop"
        z = _zip_inspect_bundle(studio_dir, ep_path)
        fname = f"prop-{prop_name}.png"
        calls = [(fname, f"() => window.renderProp3Views({json.dumps(recipe)})")]
        print(f"Uploading prop-preview bundle ({len(z)/1e6:.2f} MB) to Modal T4...", flush=True)
        res = render_sheets_remote.remote(z, "room-inspector.html", calls)
        saved = []
        for fn, b in res["files"].items():
            p = out_dir / fn
            p.write_bytes(b)
            saved.append(str(p))
        print("PROP_PREVIEW_RESULT:" + json.dumps({
            "ok": True,
            "imagePath": saved[0] if saved else None,
            "meta": res.get("prop_meta") or {},
            "webgl_renderer": res["webgl_renderer"],
            "elapsed_s": res["elapsed_s"],
            "errors": res.get("errors") or [],
        }), flush=True)
        return

    if mode == "room-inspect":
        if not episode_dir:
            raise ValueError("--episode-dir is required for mode=room-inspect")
        ep_path = pathlib.Path(episode_dir).resolve()
        out_dir = ep_path / "out"
        out_dir.mkdir(parents=True, exist_ok=True)
        z = _zip_inspect_bundle(studio_dir, ep_path)
        calls: list[tuple[str, str]] = []
        if room_name == "all":
            calls.append(("rooms-showcase.png", "() => window.renderRoomsShowcaseSheet()"))
        else:
            for rn in [x.strip() for x in room_name.split(",") if x.strip()]:
                if rn == "all":
                    calls.append(("rooms-showcase.png", "() => window.renderRoomsShowcaseSheet()"))
                else:
                    calls.append((f"inspect-{rn}.png", f"() => window.renderRoom4Views({json.dumps(rn)})"))
        print(f"Uploading room-inspect bundle ({len(z)/1e6:.2f} MB) to Modal T4 ({len(calls)} sheets)...", flush=True)
        res = render_sheets_remote.remote(z, "room-inspector.html", calls)
        saved = []
        for fname, b in res["files"].items():
            p = out_dir / fname
            p.write_bytes(b)
            saved.append(str(p))
        print("ROOM_INSPECT_RESULT:" + json.dumps({
            "ok": True,
            "webgl_renderer": res["webgl_renderer"],
            "elapsed_s": res["elapsed_s"],
            "files": saved,
            "errors": res.get("errors") or [],
        }), flush=True)
        return

    if mode == "episode-contact-sheet":
        if not episode_dir:
            raise ValueError("--episode-dir is required for mode=episode-contact-sheet")
        ep_path = pathlib.Path(episode_dir).resolve()
        out_dir = ep_path / "out"
        out_dir.mkdir(parents=True, exist_ok=True)
        cut_ids = [c.strip() for c in cuts.split(",") if c.strip()]
        if not cut_ids:
            ep_data = json.loads((ep_path / "episode_3d.json").read_text(encoding="utf-8"))
            all_cuts = ep_data.get("cuts") or []
            long_cuts = sorted(
                [c for c in all_cuts if float(c.get("endSec", 0)) - float(c.get("startSec", 0)) >= 1.5],
                key=lambda c: float(c.get("endSec", 0)) - float(c.get("startSec", 0)),
                reverse=True,
            )
            chosen = (long_cuts[:4] if long_cuts else all_cuts[:3])
            cut_ids = [c["id"] for c in chosen if c.get("id")]
        if not cut_ids:
            raise ValueError("No cuts found for episode-contact-sheet")
        z = _zip_episode_bundle(studio_dir, chars_dir, ep_path)
        n_frames = max(4, min(8, int(frames_per_cut)))
        calls = [
            (f"contact_{cid}.png", f"() => window.renderCutContactSheet({json.dumps(cid)}, {n_frames})")
            for cid in cut_ids[:6]
        ]
        print(f"Uploading contact-sheet bundle ({len(z)/1e6:.2f} MB) to Modal T4 ({len(calls)} cuts)...", flush=True)
        res = render_sheets_remote.remote(z, "episode.html", calls)
        saved = []
        for fname, b in res["files"].items():
            p = out_dir / fname
            p.write_bytes(b)
            saved.append(str(p))
        print("CONTACT_SHEET_RESULT:" + json.dumps({
            "ok": True,
            "webgl_renderer": res["webgl_renderer"],
            "elapsed_s": res["elapsed_s"],
            "files": saved,
            "meta": res.get("contact_meta") or {},
            "errors": res.get("errors") or [],
        }), flush=True)
        return

    if mode == "episode-board":
        if not episode_dir:
            raise ValueError("--episode-dir is required for mode=episode-board")
        ep_path = pathlib.Path(episode_dir).resolve()
        out_dir = ep_path / "out"
        out_dir.mkdir(parents=True, exist_ok=True)
        z = _zip_episode_bundle(studio_dir, chars_dir, ep_path)
        print(f"Uploading episode board bundle ({len(z)/1e6:.2f} MB) to Modal T4...", flush=True)
        res = render_sheets_remote.remote(
            z,
            "episode.html",
            [
                ("board.png", "() => window.renderEpisodeBoard()"),
                ("motion_strips.png", "() => window.renderEpisodeMotionStrips ? window.renderEpisodeMotionStrips() : null"),
                ("action_evidence.png", "() => window.renderEpisodeActionEvidence()"),
                ("blocking_map.png", "() => window.renderEpisodeBlockingMap ? window.renderEpisodeBlockingMap() : null"),
            ],
        )
        board_path = out_dir / "board.png"
        board_path.write_bytes(res["files"]["board.png"])
        motion_strips_path = out_dir / "motion_strips.png"
        if "motion_strips.png" in res["files"]:
            motion_strips_path.write_bytes(res["files"]["motion_strips.png"])
        blocking_map_path = out_dir / "blocking_map.png"
        if "blocking_map.png" in res["files"]:
            blocking_map_path.write_bytes(res["files"]["blocking_map.png"])
        qa = res.get("qa_summary") or {}
        if "action_evidence.png" in res["files"]:
            (out_dir / "action_evidence.png").write_bytes(res["files"]["action_evidence.png"])
        qa["actionEvidence"] = res.get("action_evidence") or []
        qa["webgl_renderer"] = res["webgl_renderer"]
        qa["elapsed_s"] = res["elapsed_s"]
        qa["board_path"] = str(board_path)
        if motion_strips_path.is_file():
            qa["motion_strips_path"] = str(motion_strips_path)
        if blocking_map_path.is_file():
            qa["blocking_map_path"] = str(blocking_map_path)
        qa["errors"] = res.get("errors") or []
        (out_dir / "qa_summary.json").write_text(json.dumps(qa, indent=2), encoding="utf-8")
        print("EPISODE_BOARD_RESULT:" + json.dumps(qa), flush=True)
        return

    if mode in ("episode-render", "episode-preview"):
        if not episode_dir:
            raise ValueError("--episode-dir is required for mode=episode-render")
        ep_path = pathlib.Path(episode_dir).resolve()
        ep_json = json.loads((ep_path / "episode_3d.json").read_text("utf-8"))
        slug = ep_json.get("slug") or ep_path.name
        ep_fps = int(ep_json.get("fps") or fps)
        ep_frames = frames if frames > 0 else max(1, round(float(ep_json.get("durationSec") or 18.0) * ep_fps))
        out_dir = ep_path / "out"
        out_dir.mkdir(parents=True, exist_ok=True)
        z = _zip_episode_bundle(studio_dir, chars_dir, ep_path)
        audio_candidate = pathlib.Path(audio) if audio else (ep_path / "audio.wav")
        audio_bytes = audio_candidate.read_bytes() if audio_candidate.is_file() else None
        print(f"Uploading episode video bundle ({len(z)/1e6:.2f} MB) to Modal T4 ({ep_frames} frames @ {ep_fps}fps)...", flush=True)
        res = render_video_remote.remote(
            z,
            "episode.html",
            ep_frames,
            ep_fps,
            audio_bytes,
            "window.renderEpisodeFrame",
            True,
        )
        kind = "preview" if mode == "episode-preview" else "final"
        mp4_path = out_dir / f"{slug}-{kind}.mp4"
        mp4_path.write_bytes(res["mp4"])
        report = {
            "slug": slug,
            "mp4_path": str(mp4_path),
            "frames": ep_frames,
            "fps": ep_fps,
            "duration_s": round(ep_frames / ep_fps, 2),
            "has_audio": audio_bytes is not None,
            "target_lufs": -14 if audio_bytes is not None else None,
            "mastered_lufs": res["measured_lufs"],
            "media": res["media"],
            "webgl_renderer": res["webgl_renderer"],
            "render_s": res["render_s"],
            "fps_achieved": res["fps_achieved"],
            "total_s": res["total_s"],
            "errors": res.get("errors") or [],
        }
        (out_dir / "render_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
        print("EPISODE_RENDER_RESULT:" + json.dumps(report), flush=True)
        return

    if mode == "probe":
        res = probe_gpu.remote()
        print("GPU PROBE RESULT:", json.dumps(res, indent=2))
        return

    if mode == "preview-chars":
        z = _zip_bundle(studio_dir, chars_dir, ["preview-chars.html", "dist/preview-chars.js"])
        print(f"Uploading preview bundle ({len(z)/1e6:.2f} MB) to Modal T4...")
        res = render_sheets_remote.remote(
            z,
            "preview-chars.html",
            [("00-catalogue-personnages-vrm.png", "() => window.renderCharactersCatalog()")],
        )
        print("WebGL renderer:", res["webgl_renderer"], "| elapsed:", res["elapsed_s"], "s")
        if res.get("char_meta"):
            print("CHAR_META:", json.dumps(res["char_meta"], indent=2))
        for fname, b in res["files"].items():
            (dest_dir / fname).write_bytes(b)
            (art_dir / fname).write_bytes(b)
            print("Saved:", dest_dir / fname)
        return

    if mode == "outline-preview":
        z = _zip_bundle(
            studio_dir,
            chars_dir,
            ["preview-server-outline.html", "dist/preview-server-outline.js", "polyfork/scenes_compiled.json"],
        )
        print(f"Uploading outline-preview bundle ({len(z)/1e6:.2f} MB) to Modal T4...")
        res = render_sheets_remote.remote(
            z,
            "preview-server-outline.html",
            [("04-comparatif-outline-serveur-vrm.png", "() => window.renderOutlineComparison()")],
        )
        print("WebGL renderer:", res["webgl_renderer"], "| elapsed:", res["elapsed_s"], "s")
        if res.get("char_meta"):
            print("OUTLINE META:", json.dumps(res["char_meta"], indent=2))
        if res.get("errors"):
            print("PAGE ERRORS:", res["errors"])
        for fname, b in res["files"].items():
            (dest_dir / fname).write_bytes(b)
            (art_dir / fname).write_bytes(b)
            print("Saved:", dest_dir / fname)
        return

    if mode == "jalon2-sheets":
        dest_j2 = repo_root / "data" / "demos-nouveau-style" / "phase2-jalon2-storytime-t4"
        dest_j2.mkdir(parents=True, exist_ok=True)
        z = _zip_bundle(studio_dir, chars_dir, ["index.html", "dist/bundle.js", "polyfork/scenes_compiled.json"])
        print(f"Uploading Jalon 2 studio bundle ({len(z)/1e6:.2f} MB) to Modal T4...")
        res = render_sheets_remote.remote(
            z,
            "index.html",
            [
                ("01-jalon2-verifications-cles.png", "() => window.renderJalon2ChecksSheet()"),
                ("02-jalon2-planche-11-plans-qa.png", "() => window.renderJalon2MontageSheet()"),
            ],
        )
        print("WebGL renderer:", res["webgl_renderer"], "| elapsed:", res["elapsed_s"], "s")
        if res.get("qa_summary"):
            print("QA & AUDIT SUMMARY:", json.dumps(res["qa_summary"], indent=2))
        if res.get("errors"):
            print("PAGE ERRORS:", res["errors"])
        for fname, b in res["files"].items():
            (dest_j2 / fname).write_bytes(b)
            (art_dir / fname).write_bytes(b)
            print("Saved:", dest_j2 / fname)
        return

    if mode == "jalon2-video":
        v_frames = frames if frames > 0 else 540
        dest_j2 = repo_root / "data" / "demos-nouveau-style" / "phase2-jalon2-storytime-t4"
        dest_j2.mkdir(parents=True, exist_ok=True)
        z = _zip_bundle(studio_dir, chars_dir, ["index.html", "dist/bundle.js", "polyfork/scenes_compiled.json"])
        audio_bytes = pathlib.Path(audio).read_bytes() if audio and pathlib.Path(audio).is_file() else None
        print(f"Uploading Jalon 2 video bundle ({len(z)/1e6:.2f} MB) to Modal T4 ({v_frames} frames @ {fps}fps)...")
        res = render_video_remote.remote(z, "index.html", v_frames, fps, audio_bytes)
        print(
            f"WebGL renderer: {res['webgl_renderer']} | render: {res['render_s']}s ({res['fps_achieved']} fps) | total: {res['total_s']}s"
        )
        if res.get("errors"):
            print("PAGE ERRORS:", res["errors"])
        out_name = "03-demo-jalon2-bal-promo-vrm-t4-9x16.mp4"
        (dest_j2 / out_name).write_bytes(res["mp4"])
        (art_dir / out_name).write_bytes(res["mp4"])
        print("Saved:", dest_j2 / out_name)
        return

    if mode == "sheets":
        z = _zip_bundle(studio_dir, chars_dir, ["index.html", "dist/bundle.js", "polyfork/scenes_compiled.json"])
        print(f"Uploading studio bundle ({len(z)/1e6:.2f} MB) to Modal T4...")
        res = render_sheets_remote.remote(
            z,
            "index.html",
            [
                ("01-integration-vrm-decor-25d-medium.png", "() => window.renderIntegrationSheet()"),
                ("02-planche-montage-10-plans-qa.png", "() => window.renderMontageQaSheet()"),
            ],
        )
        print("WebGL renderer:", res["webgl_renderer"], "| elapsed:", res["elapsed_s"], "s")
        if res.get("qa_summary"):
            print("QA SUMMARY:", json.dumps(res["qa_summary"], indent=2))
        if res.get("errors"):
            print("PAGE ERRORS:", res["errors"])
        for fname, b in res["files"].items():
            (dest_dir / fname).write_bytes(b)
            (art_dir / fname).write_bytes(b)
            print("Saved:", dest_dir / fname)
        return

    if mode == "video":
        v_frames = frames if frames > 0 else 540
        z = _zip_bundle(studio_dir, chars_dir, ["index.html", "dist/bundle.js", "polyfork/scenes_compiled.json"])
        audio_bytes = pathlib.Path(audio).read_bytes() if audio and pathlib.Path(audio).is_file() else None
        print(f"Uploading video bundle ({len(z)/1e6:.2f} MB) to Modal T4 ({v_frames} frames @ {fps}fps)...")
        res = render_video_remote.remote(z, "index.html", v_frames, fps, audio_bytes)
        print(
            f"WebGL renderer: {res['webgl_renderer']} | render: {res['render_s']}s ({res['fps_achieved']} fps) | total: {res['total_s']}s"
        )
        if res.get("errors"):
            print("PAGE ERRORS:", res["errors"])
        out_name = "03-demo-phase2-vrm-polyfork-t4-9x16.mp4"
        (dest_dir / out_name).write_bytes(res["mp4"])
        (art_dir / out_name).write_bytes(res["mp4"])
        print("Saved:", dest_dir / out_name)
        return

    raise ValueError(f"Unknown mode: {mode}")
