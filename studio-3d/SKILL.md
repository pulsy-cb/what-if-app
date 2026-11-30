---
name: whatif-studio-3d
description: >-
  End-to-end 2.5D/3D Storytime video production (9:16 or 16:9, FR/EN) using live Polyfork 3,673+ free .mjs sets (2.5D Medium 1.85px outline), reusable room library (interior + exterior), VRoid :8787 VRM 1.0 characters (distinct faces/morphs, native MToon outline), Rapier3D physics, A* NavMesh, animated Kimodo interactions, 35+ binary .vrma + Mixamo animations, word-synced actor/camera beats, auto-SFX + voice ducking, and Modal GPU T4 rendering.
---

# What If 3D Studio (`whatif-studio-3d`) — Agent Playbook (20 MCP Tools)

## 1. MCP Server Registration (Isolated from 2D `whatif-studio` on port 3000)

```json
{
  "mcpServers": {
    "whatif-studio-3d": {
      "command": "node",
      "args": ["/home/azy/Musique/2d/what-if-app/.worktrees/3d-studio/studio-3d/mcp/server.mjs"],
      "env": {
        "VROID_STUDIO_URL": "http://127.0.0.1:8787",
        "WHATIF_NOUVEAU_URL": "http://127.0.0.1:8005"
      }
    }
  }
}
```

## 2. Production Workflow (2D-Parity Nervous Pacing)

1. **`studio3d_status`** — verify `:8787` VRoid API, `:8005` Nouveau API, Modal CLI, and cached assets.
2. **Rooms & Sets (`studio3d_list_rooms` / `studio3d_search_polyfork` / `studio3d_inspect_room` / `studio3d_save_room`)**:
   - Check `studio3d_list_rooms` (`classroom`, `bedroom`, `living_room`, `office`, `corridor`, `cafe`, `street` + `data/rooms-3d/`).
   - Search **3,673+ Polyfork `.mjs` assets** via `studio3d_search_polyfork`, build declarative rooms (`againstWall`, `nextTo`, `inFrontOf`, `onSurfaceOf`, `shell.type: "interior" | "exterior"`), inspect 4-view PNG via **`studio3d_inspect_room`**, and save via **`studio3d_save_room`**.
3. **Cast & Distinct Faces (`studio3d_vroid_catalog` / `studio3d_list_characters` / `studio3d_create_character` / `studio3d_create_character_variant`)**:
   - Always call **`studio3d_vroid_catalog`** (`faceSets`, `iris`, `eyebrow`, `eyelash`, `eyeline`, `mouth`, `face_skin`, `morphs`, `hairSets`, `clothingSets`) before creating characters so every character has a distinct `face` + `morphs` (never cloned faces!).
4. **Episode, Audio & Word Timings (`studio3d_create_episode` / `studio3d_shot_words`)**:
   - Create `data/episodes-3d/<slug>/` from `videoId`, `fromProject`, or `script`.
   - Call **`studio3d_shot_words`** to get exact `[i@sec|f<frame>]` word indices for cuts and `beats`.
5. **Staging Cards (`studio3d_stage_shots`)**:
   - Plan every cut BEFORE writing `episode_3d.json`: concrete `does` verbs, varied `cam` (`establishing|wide|medium|close|ots|deep|pov`) & `angle` (`level|low|high`), and `beatsCount >= 1` on every cut `> 3.0s`.
6. **Compile Episode Rooms (`studio3d_compile_rooms`)** — compiles rooms with Rapier3D + A* NavMesh + Smart Sockets and builds `dist/episode-runtime.js`.
7. **Direct Episode (`studio3d_write_episode`)** — write declarative `episode_3d.json`:
   - **Actor `beats`** (`actors[].beats: [{ atWord | atLocalSec | atSec, action, gesture, gestureFullBody, emotion, lookAt, walkTo, handL, handR, eyes, holdPropId, release }]`): chain reactions on exact words!
   - **Camera `beats` & Presets** (`camera: { cam, on, angle, move, tilt, beats: [{ atWord | atSec, cut, durSec, cam, on, angle, tilt, shake }] }`) or explicit `{ from, to }`.
   - **35+ `.vrma` Gestures & Mixamo External** (`studio3d_list_gestures`, `studio3d_create_gesture`, or drop `.vrma`/`.glb` in `studio-3d/gestures/external/`).
   - **19 Emotions**: `neutral`, `happy`, `laugh`, `smug`, `cool`, `determined`, `shock`, `scared`, `terrified`, `worried`, `sad`, `cry`, `angry`, `furious`, `disgust`, `shy`, `oops`, `dizzy`, `tired`.
   - **Postures & Duo**: `stand`, `seat`, `floor`, `lie`, `kneel`, `crouch`, `walk_navmesh`, `walk_line`, `walk_to`, `cut.duo: { a, b, action: 'handshake'|'hug'|'push'|'whisper' }`, animated `cut.handover`.
   - **VFX & Overlays**: `charFx` (physical decals + clean 2D screen-space `shock_excl`, `sweat_drop`, `anger_vein`, `gloom_shadow`, `dizzy`, `focus`, `thought`), `vfx` (`burst`, `speed_lines`, `impact_flash`, `dramatic_vignette`, `whip_blur`, `camera_shake`), `overlays` (`notif`, `chat`, `story`, `title_card`, `stamp`, `tag` with animated counter), `look` (`vibrant|drama|memory|tension|revelation|nightmare|rewind`), automatic DOF on `close`/`ots`/`deep`.
   - **Strict Dialogue-Only Lip-Sync**: `dialogueSpans` ONLY for explicit spoken lines (`speaker === actor.id`).
8. **QA Board + Motion Strips on Modal T4 (`studio3d_render_board`)** — renders `out/board.png` + `out/motion_strips.png` (4-frame strips for cuts `>= 2.0s`).
9. **Independent Reviewer (`studio3d_request_review`)** — checks the current board and requires a successful vision review from a configured Gemini or OpenAI provider before the master. Configure a stable server-side `WHATIF_3D_REVIEW_SECRET` and the corresponding provider key. The signed verdict binds the board, mix and render inputs.
10. **Auto-SFX + Ducking + `-14 LUFS` Master (`studio3d_render_video`)** — renders the reviewed episode from an isolated snapshot into `out/<slug>-final.mp4`. Use `preview: true` for `out/<slug>-preview.mp4`. The preview accepts a frame limit.

### Local playback and paths

From `studio-3d`, install with `npm ci` and start the preview server with `node server.mjs`. After compiling rooms and saving the episode, open `http://127.0.0.1:3105/preview/<slug>/`. It plays the narration and lets you scrub the scene one frame at a time. Use the cloud preview or master to listen to the full mix.

For an MP4 with the full mix, run `npm run render:preview -- <slug> --chrome <chrome-executable>`. Set `WHATIF_3D_CHROME` to omit the Chrome argument. This uses local Chromium and FFmpeg. If the job stops, rerun the same command to reuse complete frames from the same snapshot. Use `--frames <count>` for a short test.

The checkout is the default root. Set `WHATIF_3D_REPO_ROOT` for an external data root, and optionally `STUDIO3D_CHARS_DIR` or `STUDIO3D_EPISODES_DIR`. The bundle lives in the episode's own `dist/` directory. To rebuild an existing episode bundle, run `npm run build:episode -- --episode-dir <absolute-folder>`.

For an existing 2D production, use `fromProject` to import its voice, word timings and source timeline. For a Nouveau episode, set `WHATIF_NOUVEAU_URL` and call `studio3d_create_episode` with `videoId` and `prepareVoice: true` to use the existing 2D import and narration scripts. This runs the configured TTS/ASR when a matching take cannot be reused. The voice scripts need Python with NumPy and FFmpeg. Set `WHATIF_3D_PYTHON` to select an interpreter. A script supplied alone creates an episode workspace and needs a separately voiced source before planning word-anchored cuts.

For a continuous handover, declare the donor, recipient and timing in the first cut, then set `handover: { "continueFrom": "S1" }` on following cuts with both participants active. Set `releaseDonor: true` in the original transfer to let the donor return to the authored pose once the paper has changed hands.

`walk_to` plans a route on the compiled room grid. The `from` and `walkTo` points accept `[x, z]` or an object such as `{ "anchor": "desk_fl", "offset": [0.5, 0.8] }`. The offset must put the actor in a free cell next to the furniture. Use `walk_line` to author a straight trajectory explicitly.
