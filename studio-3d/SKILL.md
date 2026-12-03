---
name: whatif-studio-3d
description: >-
  End-to-end 2.5D/3D Storytime video production (9:16 or 16:9, FR/EN) using live Polyfork 3,673+ free .mjs sets (2.5D Medium 1.85px outline), reusable room library (interior + exterior), VRoid :8787 VRM 1.0 characters (distinct faces/morphs, native MToon outline), Rapier3D physics, A* NavMesh, animated Kimodo interactions, 35+ binary .vrma + Mixamo animations, word-synced actor/camera beats, auto-SFX + voice ducking, and Modal GPU T4 rendering.
---

# What If 3D Studio (`whatif-studio-3d`) — Agent Playbook (24 MCP Tools, 2D-Parity Pipeline)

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

## 2. Production Workflow (Exact 6-Phase 2D-Parity Pipeline)

Follow the exact same 6 phases as 2D `whatif-studio` (`create -> plan_shots -> episode_pin -> DIRECTOR.md -> stage_shots -> modular edit_shot -> board + reviewer -> Modal T4 master`):

### Phase 1 — Status, Episode & Audio (`studio3d_status` + `studio3d_create_episode`)
1. **`studio3d_status`** — verify `:8787` VRoid API, `:8005` Nouveau API, Modal CLI, and cached assets.
2. **`studio3d_create_episode`** — create `data/episodes-3d/<slug>/` from `videoId` (`prepareVoice: true`), `fromProject`, or `script`.

### Phase 2 — Direct the Cut & Pin Locks (`studio3d_plan_shots` + `studio3d_episode_pin` + `studio3d_shot_words`)
1. **`studio3d_shot_words`** — read exact `[i@sec|f<frame>]` word indices.
2. **`studio3d_plan_shots`** — direct the word-anchored cut (`fromWord`, `room`, `cam`, `angle`, `move`, `look`, `vfx`, `mood`, `time`, `defaultRoom`) BEFORE writing `DIRECTOR.md` or shots. Builds `plan.json` + modular `shots/C01..CN.json` skeletons and checks 9:16/16:9 rhythm (`>= 12 cuts/min` in 9:16). Use `append: true` for long episodes.
3. **`studio3d_episode_pin`** — lock language (`fr`/`en`), POV (`first`/`third`), narrator gender, `DIRECTOR.md`/staging readiness, resolved cast outfits/previews, and exact `[word@sec]` timings per planned cut.

### Phase 3 — Rooms (Kit-first), Cast (Distinct + Previews), `DIRECTOR.md` & Staging Cards
1. **Rooms & Sets — Kit-first (`studio3d_list_rooms` / `studio3d_list_kits` / `studio3d_get_kit` / `studio3d_search_polyfork` / `studio3d_inspect_room` / `studio3d_save_room`)**:
   - Check `studio3d_list_rooms` (`classroom`, `bedroom`, `living_room`, `office`, `corridor`, `cafe`, `street` + `data/rooms-3d/`) first.
   - If you need a new environment (neighborhood, waterfront, restaurant, hospital, school, etc.), **ALWAYS check `studio3d_list_kits` + `studio3d_get_kit` FIRST** to adapt one of the 58+ ready-made Polyfork kits (`japanese-suburban-city-street-baa482`, `neighborhood-pathways-kit-a992cf`, `coast-and-boardwalk-d883fd`, `nyc-city-kit-fbca88`, etc.) before assembling isolated props via `studio3d_search_polyfork`. Inspect 4-view PNG via **`studio3d_inspect_room`** and save via **`studio3d_save_room`**.
2. **Cast & Distinct Faces/Outfits (`studio3d_vroid_catalog` / `studio3d_list_characters` / `studio3d_create_character` / `studio3d_create_character_variant`)**:
   - Always call **`studio3d_vroid_catalog`** (`faceSets`, `iris`, `eyebrow`, `eyelash`, `eyeline`, `mouth`, `face_skin`, `morphs`, `hairSets`, `clothingSets`, `tops`, `bottoms`) before creating characters so every character has a distinct `face` + `morphs` **AND a distinct outfit/silhouette** (avoid sharing `clothingSet` or `resolvedState.outfit.activeSlots.tops` across characters unless `allowSharedUniform: true`).
   - Use top-level `recipe.makeup` (`preset: 'natural'|'kawaii'|'glam'|'gothic'|'sunkissed'`, `blush`, `lipstick`, `eyeshadow`, `freckles`, `beautyMark`) when appropriate; it is baked directly onto the VRM face texture.
   - Visually inspect the downloaded `previewFullPath` / `previewPortraitPath` returned by `studio3d_create_character`.
3. **`studio3d_write_director`** — write `data/episodes-3d/<slug>/DIRECTOR.md` (`>= 200` chars) defining rooms/kits, cast silhouettes/makeup, lighting mood, and pacing (mandatory before `studio3d_edit_shot`).
4. **`studio3d_stage_shots`** — plan every cut's concrete `does` verbs, varied `cam` (`establishing|wide|medium|close|ots|deep|pov|detail|top|phone`), `angle` (`level|low|high`), optional `view` (`front|three_quarter|profile|reverse|back`) & `zone`, and `beatsCount >= 1` on every cut `> 2.0s`. First cut `C01` must be `<= 2.0s` with a strong hook (`WEAK_HOOK`).
5. **`studio3d_compile_rooms`** — compiles rooms with Rapier3D + A* NavMesh + Smart Sockets and builds `dist/episode-runtime.js`.

### Phase 4 — Modular Shot Authoring (`studio3d_edit_shot` per cut `C01..CN`)
Author each cut individually with **`studio3d_edit_shot({ slug, id: "C01", cut: { ... } })`** (merges into `shots/C01.json` + `episode_3d.json` and validates atomically; `studio3d_write_episode` remains available for full-file writes and syncs `shots/*.json`):
- **Actor `beats`** (`actors[].beats: [{ atWord | atLocalSec | atSec, action, gesture, gestureFullBody, emotion, lookAt, walkTo, handL, handR, eyes, holdPropId, release }]`): chain reactions on exact words with automatic anticipation + overshoot + `beatRecoil`! Vary `yaw` (3/4 or `faceActor`) rather than keeping everyone front-facing.
- **Camera `beats`, Viewpoints, B-roll & Energy** (`camera: { cam, on, over, side, angle, view, zone, move, handheld, tilt, foreground, beats: [{ atWord | atSec, cut, durSec, cam, on, over, angle, view, zone, move, tilt, shake }] }`) or explicit `{ from, to }`.
  - **B-roll / characterless presets**: `cam: "detail"` (macro B-roll on `zone` / `focus` / room feature with subtle motion), `cam: "top"` (vertical overhead/tabletop shot, optional `height`), and `cam: "phone"` (full-frame smartphone shot over shallow-DOF 3D backdrop, paired with `cut.phoneShot` or `overlay: { type: "chat"|"notif"|"story" }`).
  - **Viewpoints & sub-zones**: `camera.view` supports `front | three_quarter | profile | reverse | back`; `camera.zone` resolves room sub-zones/furniture (`window`, `door`, `sofa`, `table`, `bed`, `desk`, `kitchen`, `clock`, `north`, `corner_nw`, or any item id).
  - **Foreground depth & transitions**: `cut.foreground` / `fg` supports `doorframe | plant | shoulder | lamp | curtain | chair | auto | none`; `cut.transition` supports `whip | whip-left | whip-right | flash | fade | glitch | blackout`.
  - **Hook, energy & move variety QA**: `WEAK_HOOK` (blocking — C01 must be `<= 2.0s` AND have tight/B-roll framing, kinetic VFX/transition/`snap`/`whip`, or hook title/overlay); `LOW_ENERGY_CUT` (every cut `> 1.5s` needs >= 1 camera/VFX/SFX/overlay/transition event); max **55%** on any single `move` including `still` (`STATIC_OVERUSE` / `CAMERA_MOVE_MONOTONY`), never **3 identical moves in a row** (`CAMERA_MOVE_STREAK`).
- **35+ `.vrma` Gestures & Mixamo External** (`studio3d_list_gestures`, `studio3d_create_gesture`, or drop `.vrma`/`.glb` in `studio-3d/gestures/external/`).
- **Emotions**: `neutral`, `happy`, `laugh`, `smug`, `cool`, `determined`, `shock`, `scared`, `terrified`, `worried`, `sad`, `cry`, `angry`, `furious`, `disgust`, `shy`, `oops`, `dizzy`, `tired`, `cat_smile`, `playful`, `wink_l`, `wink_r`.
- **Postures, Transitions & Held Props**: `stand`, `seat`, `sit_down` (smooth stand->seat), `stand_up` (smooth seat->stand), `floor`, `lie`, `kneel`, `crouch`, `walk_navmesh`, `walk_line`, `walk_to` (grounded planted feet + distance-calibrated stride by default), composable `posture: 'upright'|'bend_inspect'|'look_under'|'lean_forward'|'slouch'` (works while seated OR standing!), `holdPropId` (binds room props OR `cut.pieces`) with `holdPose: 'carry'|'present'|'offer'|'eat_bite'|'inspect'|'none'`, `cut.requiredProps`, `cut.duo: { a, b, action: 'handshake'|'hug'|'push'|'whisper' }`, animated `cut.handover`.
- **Gesture Lifecycle**: one-shot gestures (`shrug`, `question_palms`, `nod_yes`, `shock_recoil`, `bow_apology`, `sit_down`, `stand_up`, `slam_table`, etc.) automatically play once (and return smoothly to idle for `oneshot_return` gestures) instead of looping infinitely; beat gesture switches crossfade smoothly. Override with `gestureLoop: true|false` when needed.
- **VFX & Overlays**: `charFx` (physical decals + clean 2D screen-space `shock_excl`, `sweat_drop`, `anger_vein`, `gloom_shadow`, `dizzy`, `focus`, `thought`), `vfx` (`burst`, `speed_lines`, `impact_flash`, `dramatic_vignette`, `whip_blur`, `camera_shake`), `overlays` (`notif`, `chat`, `story`, `title_card`, `stamp`, `tag` with animated counter), `look` (`vibrant|drama|memory|tension|revelation|nightmare|rewind`), automatic DOF on `close`/`ots`/`deep`, and 2D-style karaoke subtitles (semantic gold/red/green word highlight).
- **Strict Dialogue-Only Lip-Sync**: `dialogueSpans` ONLY for explicit spoken lines (`speaker === actor.id`, speaker must be staged in overlapping cuts).

### Phase 5 — QA Board on Modal GPU T4 & Mandatory Independent Reviewer
1. **`studio3d_render_board`** — **Modal GPU T4 is the default render engine** (do not use slow local CPU SwiftShader for boards or full videos). Renders `out/board.png` + `out/motion_strips.png` (4-frame strips for cuts `>= 2.0s`).
2. **`studio3d_request_review`** — checks the current board and requires a successful vision review from a configured Gemini or OpenAI provider before the master. Configure a stable server-side `WHATIF_3D_REVIEW_SECRET` and the corresponding provider key. The signed verdict binds the board, mix and render inputs. If rejected, fix **ONLY** the flagged cuts via `studio3d_edit_shot`, re-render `studio3d_render_board`, and re-review.

### Phase 6 — Auto-SFX + Ducking + `-14 LUFS` Master on Modal GPU T4
- **`studio3d_render_video`** (`modal run modal_t4_render.py --mode episode-preview --episode-dir ...`) — renders the reviewed episode from an isolated snapshot into `out/<slug>-final.mp4` (`-14 LUFS`). Use `preview: true` for `out/<slug>-preview.mp4` (`--frames 0` auto-computes from `episode_3d.json`).

### Local playback and paths

From `studio-3d`, install with `npm ci` and start the preview server with `node server.mjs`. After compiling rooms and saving the episode, open `http://127.0.0.1:3105/preview/<slug>/`. It plays the narration and lets you scrub the scene one frame at a time. Use the cloud preview or master to listen to the full mix.

For an MP4 with the full mix, run `npm run render:preview -- <slug> --chrome <chrome-executable>`. Set `WHATIF_3D_CHROME` to omit the Chrome argument. This uses local Chromium and FFmpeg. If the job stops, rerun the same command to reuse complete frames from the same snapshot. Use `--frames <count>` for a short test.

The checkout is the default root. Set `WHATIF_3D_REPO_ROOT` for an external data root, and optionally `STUDIO3D_CHARS_DIR` or `STUDIO3D_EPISODES_DIR`. The bundle lives in the episode's own `dist/` directory. To rebuild an existing episode bundle, run `npm run build:episode -- --episode-dir <absolute-folder>`.

For an existing 2D production, use `fromProject` to import its voice, word timings and source timeline. For a Nouveau episode, set `WHATIF_NOUVEAU_URL` and call `studio3d_create_episode` with `videoId` and `prepareVoice: true` to use the existing 2D import and narration scripts. This runs the configured TTS/ASR when a matching take cannot be reused. The voice scripts need Python with NumPy and FFmpeg. Set `WHATIF_3D_PYTHON` to select an interpreter. A script supplied alone creates an episode workspace and needs a separately voiced source before planning word-anchored cuts.

For a continuous handover, declare the donor, recipient and timing in the first cut, then set `handover: { "continueFrom": "S1" }` on following cuts with both participants active. Set `releaseDonor: true` in the original transfer to let the donor return to the authored pose once the paper has changed hands.

`walk_to` plans a route on the compiled room grid. The `from` and `walkTo` points accept `[x, z]` or an object such as `{ "anchor": "desk_fl", "offset": [0.5, 0.8] }`. The offset must put the actor in a free cell next to the furniture. Use `walk_line` to author a straight trajectory explicitly.

## Wave-1 Deterministic Vision & QA Signals

`studio3d_render_board` and `studio3d_request_review` automatically run deterministic geometric & pixel checks before/alongside LLM Vision:
- **Multi-Frame Sightline, Camera Clearance, Foot Sliding & Blocking 180°-Rule (`sightline-qa.js`, `motion-qa.js`)**:
  - `HEAD_OCCLUDED` / `SUBJECT_OCCLUDED` (error when head is blocked or >= 50% of actor points are occluded by furniture OR foreground actors; warning at 25–49%) — sampled across `[8%, 25%, 50%, 78%, 92%]` + beat times.
  - `AXIS_JUMP_180` (**blocking error**) — flags consecutive cuts in the same room that cross the 180° action line between the same two actors (preset cameras auto-lock axis continuity unless `camera.lockAxis: false`).
  - `CAMERA_IN_GEOMETRY` / `CAMERA_TELEPORT_JUMP` (**blocking error**) — flags camera clipping inside/under furniture or inside an actor, and abrupt unintended intra-cut camera teleports.
  - `FOOT_SLIDING` (warn > 7.5 cm, error > 14.5 cm stance slip) — checks walking cuts across frames.
  - `ESTABLISHING_OVERUSE` / `FRAMING_MONOTONY` / `MISSING_REQUIRED_PROP` / `DIALOGUE_SPEAKER_MISSING` (**blocking error** in `studio3d_request_review`).
- **Real-Pixel Lighting & Contrast (`lighting-qa.js`)**:
  - `TOO_DARK` (error if `meanLuma < 0.14` or `crushedPct > 55%`; warning if `meanLuma < 0.20` outside `night` lighting).
  - `CLIPPED_HIGHLIGHTS` (error > 35% clipped pixels, warning > 18%).
  - `SUBJECT_DARK` / `LOW_SUBJECT_CONTRAST` (warning when actor blends into background luma).
- **3×2 Beat Contact Sheets (`studio3d_preview_contact_sheet`)**:
  - Use `studio3d_preview_contact_sheet` on complex cuts (walks, handovers, multi-beat acting) to inspect 6 beat-sampled frames in a 3×2 grid with exact sightline & lighting metrics before or during review fixes.

## Interactions First (Interaction-First Room Layout)

When a script involves walking, sitting, grasping props on tables, or handovers between two actors:
1. Declare `roomInteractions` in `studio3d_plan_shots` (or `interactions` in `studio3d_compile_rooms`) per room:
   - `walkCorridors`: `[{ id, from, to, width? }]` (`from`/`to` accept `[x, z]` or `{ anchor: itemId, offset: [dx, dz] }`)
   - `handovers`: `[{ id, tableId?, maxTableDepth?, standGap? }]`
   - `graspables`: `[{ id, propId, surfaceId?, edge?, maxEdgeDist? }]` (automatically clamps prop placement within 0.30 m of the reachable table edge)
   - `seating`: `[{ id, seatId? }]`
   - `cameraZones`: `[{ id, pos: [x,y,z], lookAt: [x,y,z], clearanceRadius? }]`
2. `studio3d_compile_rooms` automatically relocates conflicting decorative props out of `walkCorridors` and `cameraZones`, verifies reach/depth, and returns `actionAnchors` (also exposed in `studio3d_episode_pin` under `roomsSummary`) so `studio3d_edit_shot` can snap actors and cameras directly to verified coordinates.

## Wave-2 Cinema Camera & Undo

- **Cinema optics (`lensMm`)**: specify `camera.lensMm` (e.g. `24`, `35`, `50`, `85`, `135`) on presets, explicit `from`/`to`, or `rail` waypoints; automatically converts to `9:16` / `16:9` vertical FOV.
- **Curved multi-point rails (`camera.rail`)**: array of `>= 2` waypoints `[{ pos: [x,y,z], target?: [x,y,z], lensMm?, tilt?, t? }]` interpolated via Catmull-Rom spline and clamped inside interior room walls.
- **Follow actor (`camera.followActor`)**: string actorId or `{ actor, offset?: [dx,dy,dz], stiffness?, lookHeight?, lensMm? }` using a deterministic critically damped spring + room-bounds clamp.
- **Multi-subject framing (`camera.subjects`)**: array of `>= 2` actor/prop IDs on a preset camera to automatically pull back and center all subjects in frame.
- **Body-hold auto-reframing (`camera.holdBody`)**: keeps posed joints inside the frame (auto-enabled on `rail`/`followActor` with a target actor; set `holdBody: true` on any cut where an actor crouches or reaches high).
- **Transactional undo (`studio3d_undo_edit`)**: reverts the latest (or `editId`) `studio3d_edit_shot` if a camera or acting tweak worsens QA.

## Wave-2b Cinema Lighting & Practical Lights

- **9 lighting presets (`cut.lighting`)**: `day`, `afternoon`, `overcast`, `golden` (low raking sun), `dusk` (twilight backlight), `night`, `interior`, `stage` (theatrical spot), `storm` (with lightning key flicker). Each moves the 3D key light, adjusts exposure, and enables depth fog where appropriate.
- **Per-cut lighting overrides (`cut.lightingOverride`)**: optional `{ exposure, keyPos, keyIntensity, keyColor, fogEnabled, fogNear, fogFar, fogColor }`.
- **Animated practical lights (`cut.lights`, max 6 per cut)**: `{ type: 'point'|'spot', pos: [x,y,z] | { actor, offset?: [right, up, fwd] }, aimAt?: [x,y,z] | actorId | propId, color?, altColor?, intensity?, distance?, angle?, penumbra?, flicker?: 'candle'|'neon'|'phone'|'police'|'lightning'|0..1, onAtSec?, offAtSec? }`.

## Wave-3 VRM 2-Bone IK & Mechanical QA

- **Declarative limb IK (`actor.ik` or beat `.ik`)**:
  - `leftArm`, `rightArm`, `leftLeg`, `rightLeg`: `{ target: [x,y,z] | propId | { actor, bone?, offset? }, offset?, poleHint?, weight?, carryProp?, carryOffset?, carryRot? }`
  - `groundFeet: true` plants standing/crouching feet cleanly onto the floor; `reachInSec` ramps IK weight smoothly from cut start.
- **Mechanical QA signals (`studio3d_render_board` & `studio3d_request_review`)**:
  - `IK_REACH_GAP` (warn > 8 cm, error > 25 cm), `FOOT_FLOATING` / `FOOT_SINKING`, `ACTOR_PROP_PENETRATION` (warn > 9 cm, error > 18 cm overlap with solid furniture).

## Wave-4 Fallback Procedural Props (`prop_recipe`)

- **Polyfork-first**: always prefer Polyfork kits & catalog assets first. When a specific story prop does not exist in Polyfork:
  1. Check the 12 built-in VRM-scale presets or custom saved props via `studio3d_list_props` (`envelope`, `banknote`, `key`, `dossier`, `smartphone_glow`, `flashlight`, `coffee_cup`, `gift_box`, `briefcase`, `trophy`, `warning_sign`, `medicine_bottle`) and reference them in 1 line with `{ preset: "banknote", color?: "#...", accentColor?: "#...", scale?: 1.2 }`.
  2. Or author a declarative JSON recipe (`parts`: `box`, `cylinder` with `taper`, `sphere`/`blob`, `capsule`, `torus`/`ring`, `lathe`, `extrude`, plus `repeat` and `mirror: "x"|"z"`), inspect it via `studio3d_preview_prop`, and optionally save it for reuse via `studio3d_save_prop`.
  3. Use `{ id: "my_prop", asset: "prop_recipe", params: recipeOrPreset, onSurfaceOf: "desk" }` in rooms, or `{ id: "my_piece", kind: "recipe", preset: "key" }` / `{ id: "my_piece", kind: "recipe", recipe }` in `cut.pieces`.

## Block D — QA Fix Hints, Slow-Motion & Top-Down Blocking Map

- **QA `fixHints`**: `window.__QA_SUMMARY__.fixHints` and `studio3d_request_review` attach actionable 1-sentence repair instructions per flagged cut.
- **Dramatic Slow-Motion (`cut.speedEnvelope`)**: `{ fromSec|fromFrac, toSec|toFrac, scale: 0.05..3.0, rampSec? }` (or array) warps 3D actor animation, Rapier3D physics, camera motion, and 3D VFX while keeping voice audio, lip-sync, and subtitles 100% synced to real wall-clock `tSec`.
- **2D Top-Down Blocking Map (`out/blocking_map.png`)**: generated automatically by `studio3d_render_board` per room with furniture footprints, actor positions/gaze arrows, and cut camera FOV cones, and passed to the Independent Vision Reviewer.
