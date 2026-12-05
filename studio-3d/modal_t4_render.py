"""Modal GPU T4 WebGL2 renderer for the dressed CozyClay previews (dressing/play.html).

Usage:
    modal run modal_t4_render.py --mode probe
    modal run modal_t4_render.py --mode dressing-preview --preview X.json --out Y.mp4
    modal run modal_t4_render.py --mode dressing-stills --job job.json      (stills of several places, one T4 each)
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


@app.function(image=image, gpu="T4", timeout=900, scaledown_window=120)
def render_stills_remote(bundle_zip: bytes, frames: list[int], long: int = 1280) -> dict[str, Any]:
    """Some frames of a dressing preview (dressing/play.html), each as a JPEG: the stills a stage checks its shots with."""
    from playwright.sync_api import sync_playwright

    t0 = time.time()
    tmp = tempfile.mkdtemp(prefix="studio3d_stills_")
    try:
        with zipfile.ZipFile(io.BytesIO(bundle_zip), "r") as zf:
            zf.extractall(tmp)
        httpd, port = _start_static_server(tmp)
        try:
            with sync_playwright() as p:
                browser, webgl_info, _ = _launch_gpu_browser(p)
                try:
                    page = browser.new_page(viewport={"width": 1400, "height": 1400})
                    errors: list[str] = []
                    page.on("pageerror", lambda e: errors.append(str(e)))
                    page.goto(f"http://127.0.0.1:{port}/play.html?long={int(long)}", wait_until="networkidle", timeout=120000)
                    page.wait_for_function("() => window.__READY__ === true", timeout=300000)
                    jpgs = []
                    for f in frames:
                        data_url = page.evaluate("(f) => window.__frame(f)", int(f))
                        jpgs.append(base64.b64decode(data_url.split(",", 1)[1]))
                    return {"jpgs": jpgs, "webgl_renderer": webgl_info, "total_s": round(time.time() - t0, 2), "errors": errors}
                finally:
                    browser.close()
        finally:
            httpd.shutdown()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


@app.function(image=image, gpu="T4", timeout=1800, scaledown_window=60)
def render_clips_remote(bundle_zip: bytes, segments: list[list[int]], long: int = 1920, fps: int = 24) -> dict[str, Any]:
    """Frame ranges of a film place (dressing/play.html, the assembled cut), each encoded as its own silent H.264 clip."""
    from playwright.sync_api import sync_playwright

    t0 = time.time()
    tmp = tempfile.mkdtemp(prefix="studio3d_clips_")
    try:
        with zipfile.ZipFile(io.BytesIO(bundle_zip), "r") as zf:
            zf.extractall(tmp)
        httpd, port = _start_static_server(tmp)
        try:
            with sync_playwright() as p:
                browser, webgl_info, _ = _launch_gpu_browser(p)
                try:
                    page = browser.new_page(viewport={"width": 2000, "height": 2000})
                    errors: list[str] = []
                    page.on("pageerror", lambda e: errors.append(str(e)))
                    page.goto(f"http://127.0.0.1:{port}/play.html?long={int(long)}&t=0", wait_until="networkidle", timeout=120000)
                    page.wait_for_function("() => window.__READY__ === true", timeout=300000)
                    clips: list[bytes] = []
                    t_render = time.time()
                    n_done = 0
                    for a, b in segments:
                        out_mp4 = os.path.join(tmp, f"clip_{a}_{b}.mp4")
                        ff = subprocess.Popen([
                            "ffmpeg", "-y", "-v", "error", "-f", "image2pipe", "-vcodec", "mjpeg", "-r", str(fps), "-i", "-",
                            "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18",
                            "-preset", "fast", "-r", str(fps), out_mp4,
                        ], stdin=subprocess.PIPE, stderr=subprocess.PIPE)
                        assert ff.stdin is not None
                        for f in range(int(a), int(b) + 1):
                            data_url = page.evaluate("(f) => window.__frame(f)", f)
                            ff.stdin.write(base64.b64decode(data_url.split(",", 1)[1]))
                            n_done += 1
                        ff.stdin.close()
                        ff.wait(timeout=300)
                        if ff.returncode != 0:
                            raise RuntimeError(f"ffmpeg failed: {(ff.stderr.read() if ff.stderr else b'').decode('utf-8', 'ignore')[-600:]}")
                        clips.append(pathlib.Path(out_mp4).read_bytes())
                    el = time.time() - t_render
                    return {"clips": clips, "webgl_renderer": webgl_info, "frames": n_done, "render_s": round(el, 2),
                            "fps_achieved": round(n_done / max(el, 0.01), 2), "total_s": round(time.time() - t0, 2), "errors": errors}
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


@app.local_entrypoint()
def main(mode: str = "probe", frames: int = 0, audio: str = "", preview: str = "", out: str = "", job: str = "") -> None:
    studio_dir = pathlib.Path(__file__).resolve().parent
    repo_root = pathlib.Path(os.environ.get("WHATIF_3D_REPO_ROOT") or studio_dir.parent).resolve()
    chars_dir = pathlib.Path(os.environ.get("STUDIO3D_CHARS_DIR") or repo_root / "data" / "characters")

    if mode == "dressing-preview":
        # the dressed room + CozyClay takes + cuts (dressing/play.html), every frame, on the T4
        pv = pathlib.Path(preview).resolve()
        z = _zip_dressing_preview(studio_dir, chars_dir, pv)
        info = json.loads(pv.read_text("utf-8"))
        n = frames or int(info["frameCount"])
        print(f"Uploading dressing preview bundle ({len(z)/1e6:.1f} MB), {n} frames at {info['fps']} fps...", flush=True)
        wav = pathlib.Path(audio).read_bytes() if audio else None
        res = render_video_remote.remote(z, "play.html", total_frames=n, fps=int(info["fps"]), audio_wav=wav, render_fn="window.__frame")
        dest = pathlib.Path(out or pv.with_suffix(".mp4")).resolve()
        dest.write_bytes(res["mp4"])
        print("WebGL:", res["webgl_renderer"], "| render", res["render_s"], "s |", res["fps_achieved"], "fps | total", res["total_s"], "s | errors:", res["errors"][:3])
        print(dest)
        return

    if mode == "dressing-stills":
        # stills of several previews (one per place), each place on its own T4, in parallel.
        # job.json: { "charsDir": <dir of the VRMs>, "long": 1280, "places": [{ "preview": <file>, "frames": [..], "files": [..] }] }
        spec = json.loads(pathlib.Path(job).read_text("utf-8"))
        cdir = pathlib.Path(spec.get("charsDir") or chars_dir).resolve()
        places = spec["places"]
        bundles = [_zip_dressing_preview(studio_dir, cdir, pathlib.Path(pl["preview"]).resolve()) for pl in places]
        print(f"Uploading {len(bundles)} preview bundle(s) ({sum(len(b) for b in bundles)/1e6:.1f} MB), {sum(len(pl['frames']) for pl in places)} stills...", flush=True)
        args = [(b, [int(f) for f in pl["frames"]], int(spec.get("long") or 1280)) for b, pl in zip(bundles, places)]
        for pl, res in zip(places, render_stills_remote.starmap(args)):
            for f, jpg in zip(pl["files"], res["jpgs"]):
                pathlib.Path(f).write_bytes(jpg)
            print("STILLS", pathlib.Path(pl["preview"]).name, len(res["jpgs"]), "| WebGL:", res["webgl_renderer"], "| total", res["total_s"], "s | errors:", res["errors"][:3], flush=True)
        return

    if mode == "film-clips":
        # the film's shots as clips, several T4s side by side (a few shots each).
        # job.json: { "charsDir", "long", "fps", "jobs": [{ "preview": <cut/place.json>, "segments": [[from, to]..], "files": [<clip.mp4>..] }] }
        spec = json.loads(pathlib.Path(job).read_text("utf-8"))
        cdir = pathlib.Path(spec.get("charsDir") or chars_dir).resolve()
        jobs = spec["jobs"]
        cache: dict[str, bytes] = {}
        for jb in jobs:
            if jb["preview"] not in cache:
                cache[jb["preview"]] = _zip_dressing_preview(studio_dir, cdir, pathlib.Path(jb["preview"]).resolve())
        print(f"Uploading {len(cache)} place bundle(s) ({sum(len(b) for b in cache.values())/1e6:.1f} MB), {len(jobs)} T4 job(s), {sum(b - a + 1 for jb in jobs for a, b in jb['segments'])} frames...", flush=True)
        args = [(cache[jb["preview"]], [[int(a), int(b)] for a, b in jb["segments"]], int(spec.get("long") or 1920), int(spec.get("fps") or 24)) for jb in jobs]
        for jb, res in zip(jobs, render_clips_remote.starmap(args)):
            for f, clip in zip(jb["files"], res["clips"]):
                pathlib.Path(f).write_bytes(clip)
            print("CLIPS", pathlib.Path(jb["preview"]).name, len(res["clips"]), "|", res["frames"], "frames,", res["fps_achieved"], "fps | WebGL:", res["webgl_renderer"], "| total", res["total_s"], "s | errors:", res["errors"][:3], flush=True)
        return

    if mode == "probe":
        res = probe_gpu.remote()
        print("GPU PROBE RESULT:", json.dumps(res, indent=2))
        return
    raise SystemExit(f"unknown mode {mode!r}: dressing-preview | dressing-stills | film-clips | probe")
