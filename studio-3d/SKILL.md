---
name: whatif-studio-3d
description: >-
  End-to-end 2.5D/3D Storytime video production (9:16 or 16:9, FR/EN) using Polyfork .mjs sets (2.5D Medium 1.85px outline), VRM 1.0 characters (native MToon outline only, generated via :8787 or cached), Rapier3D physics, A* NavMesh, Kimodo interactions/Director QA, strict dialogue-only lip-sync, binary .vrma gestures, and Modal GPU T4 rendering.
---

# What If 3D Studio (`whatif-studio-3d`) — Agent Playbook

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

1. **`studio3d_status`** — verify `:8787` VRoid API, `:8005` Nouveau API, Modal CLI, and available assets.
2. **Cast (`studio3d_list_characters` / `studio3d_create_character`)** — reuse existing VRM 1.0 actors or generate new ones via `:8787` (always native MToon outline `outlineWidth: 1`, no sunglasses unless needed).
3. **Episode & Audio (`studio3d_create_episode`)** — create `data/episodes-3d/<slug>/` from `videoId` (`:8005`), `fromProject`, or standalone `script`. Read returned `[i@t]` indexed words.
4. **Sets & Physics (`studio3d_search_polyfork` → `studio3d_compile_rooms`)** — compile `classroom`, `bedroom`, or custom Polyfork recipes with Rapier3D + A* NavMesh + Smart Sockets. Use the returned exact item coordinates for camera targets & seating.
5. **Direct Episode (`studio3d_write_episode`)** — write declarative `episode_3d.json`:
   - **Option 1 Outline**: always keep `"outlineMode": "native"` (VRM uses native MToon outline; Polyfork rooms keep `2.5D Medium 1.85px`).
   - **Strict Dialogue-Only Lip-Sync**: populate `dialogueSpans` **ONLY** for explicit character spoken lines (`speaker === actor.id`). During narrator voice-over, every character's mouth remains strictly `0.000`.
   - **Lighting**: `"day"` (bright daylight), `"afternoon"` (warm golden afternoon), `"night"` (luminous cozy anime evening with bedside/floor lamps).
   - **Actions**: `stand`, `seat`, `walk_navmesh`, `walk_line`, `phone` (`call_ear` → `text_view`), plus binary `.vrma` upper-body `gesture` clips (`crossed_arms_annoyed`, `head_shake_no`, `excited_wave`, `shock_recoil`) and 2D overlays (`notif`, `chat`, `title_card`).
6. **QA Board on Modal T4 (`studio3d_render_board`)** — renders `out/board.png` in ~8s and verifies `passCount === total` and `unauthorizedMouthFrames === 0`. Inspect `board.png` visually before rendering video.
7. **Final Render & `-14 LUFS` Master (`studio3d_render_video`)** — renders H.264 + AAC `-14 LUFS` mastered `out/<slug>-final.mp4` on NVIDIA Tesla T4 (~10–13 fps).
