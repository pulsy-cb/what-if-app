---
name: whatif-studio-3d
description: >-
  End-to-end 2.5D/3D Storytime video production (9:16 or 16:9, FR/EN) using live Polyfork 3,673+ free .mjs sets (2.5D Medium 1.85px outline), reusable room library (interior + exterior), VRM 1.0 characters (native MToon outline only via :8787), Rapier3D physics, A* NavMesh, Kimodo interactions/Director QA, strict dialogue-only lip-sync, binary .vrma gestures, and Modal GPU T4 rendering.
---

# What If 3D Studio (`whatif-studio-3d`) — Agent Playbook (13 MCP Tools)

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

## 2. Production Workflow (Zero Hardcoded JS)

1. **`studio3d_status`** — verify `:8787` VRoid API, `:8005` Nouveau API, Modal CLI, and cached assets.
2. **Rooms & Sets (`studio3d_list_rooms` / `studio3d_search_polyfork` / `studio3d_inspect_room` / `studio3d_save_room`)**:
   - First check `studio3d_list_rooms` (`classroom`, `bedroom`, `living_room`, `office`, `corridor`, `cafe`, `street` + any previously saved custom rooms in `data/rooms-3d/`).
   - For a **brand-new custom set**, search the **3,673+ free Polyfork `.mjs` assets** via `studio3d_search_polyfork` (supports `query`, `kit`, `assetClass`).
   - Author a declarative room recipe using `againstWall`, `nextTo`, `inFrontOf`, `onSurfaceOf` (raycast-exact), and `shell.type: "interior" | "exterior"`. Any new Polyfork `.mjs` IDs are **downloaded & wired automatically**!
   - Call **`studio3d_inspect_room`** to visually inspect the 4-view PNG (top-down + A* NavMesh + Smart Sockets, isometric, front, side) before placing VRM actors. Save validated custom rooms via **`studio3d_save_room`** so future episodes reuse them instantly!
3. **Cast (`studio3d_list_characters` / `studio3d_create_character`)** — reuse existing VRM 1.0 actors or generate custom ones via `:8787` (always native MToon `outlineWidth: 1`, no sunglasses unless needed).
4. **Episode & Audio (`studio3d_create_episode`)** — create `data/episodes-3d/<slug>/` from `videoId` (`:8005`), `fromProject`, or standalone `script`. Read returned `[i@t]` indexed words.
5. **Compile Episode Rooms (`studio3d_compile_rooms`)** — compiles all selected/custom rooms with Rapier3D + A* NavMesh + Smart Sockets and automatically builds `dist/episode-runtime.js`.
6. **Direct Episode (`studio3d_write_episode`)** — write declarative `episode_3d.json`:
   - **Option 1 Outline**: `"outlineMode": "native"` (VRM uses native MToon outline; Polyfork sets keep `2.5D Medium 1.85px`).
   - **Strict Dialogue-Only Lip-Sync**: populate `dialogueSpans` **ONLY** for explicit character spoken lines (`speaker === actor.id`). Zero narrator mouth leaks!
   - **Lighting**: `"day"`, `"afternoon"`, `"night"` (calibrated linear→HalfFloat→NeutralToneMapping→sRGB).
   - **Actions**: `stand`, `seat`, `walk_navmesh`, `walk_line`, `phone` (`call_ear` → `text_view`), binary `.vrma` `gesture` clips, and 2D overlays (`notif`, `chat`, `title_card`).
7. **QA Board on Modal T4 (`studio3d_render_board`)** — renders `out/board.png` (~8s) and checks `passCount === total` & `unauthorizedMouthFrames === 0`.
8. **Final Render & `-14 LUFS` Master (`studio3d_render_video`)** — renders H.264 + AAC `-14 LUFS` mastered `out/<slug>-final.mp4` on NVIDIA Tesla T4.
