# Review Verdict Trust Boundary & Agy Production Security Model

Date: 2026-11-27  
Base commit: `5d5bb59`

## 1. Problem Statement & Closed Bypass Vectors

Prior to this change, the Independent Reviewer gate had six structural weaknesses and blocked Host `agy` production when strict dual-role MCP separation was enabled:

1. **Editable, unsigned verdict inside `projectRoot`**: `out/<slug>/review.json` lived in the author-writable project tree and had no cryptographic signature.
2. **Fail-open verification**:
   - `src/mcp/service.ts` returned `true` whenever `review.json` omitted `evidenceHash` or `evidenceFiles`.
   - `src/tools/whatif.ts` (`reviewRefusal`) allowed `render` whenever `out/<slug>/review.json` did not exist and never checked cryptographic hashes, HMAC signatures, or role separation.
3. **Unauthenticated CLI `--role reviewer` escalation**: `src/mcp/docker-exec.ts` trusted the `--role reviewer` CLI flag without verifying `WHATIF_MCP_REVIEWER_TOKEN` / `.mcp-reviewer-token`, letting any caller able to run `docker-exec.js` claim the reviewer role.
4. **Incomplete evidence coverage**: `computeReviewEvidence` previously missed `src/episodes/<slug>/index.tsx`, extra helper modules in `src/episodes/<slug>/`, `src/engine/**`, `src/studio.config.ts`, `src/Root.tsx`, `package.json`, `tsconfig.json`, `remotion.config.*`, `public/**` assets, and `out/<slug>/(board|sheets|opening)/**`.
5. **TOCTOU between verdict verification and render**: `whatif_run(render)` checked hashes against mutable `projectRoot`, then ran `shotsAudit`, auto-`sfx`, and `modal_render.py`/`npx remotion render` directly against mutable `projectRoot` with no per-episode lock.
6. **Unsandboxed author code execution in `shotsAudit`**: `shotsAudit()` executed author-written TSX in `node:vm` inside a child Node process without Node's Permission Model, meaning a `node:vm` escape could read any same-UID file on disk (e.g. `dataRoot/.mcp-reviewer-token`).
7. **Host `agy` production deadlock**: With dual-role separation enabled (`WHATIF_ALLOW_SHARED_MCP_REVIEW` unset), a coding `agy` session connected to `whatif-studio` (`coding-mcp`) had no legitimate way to trigger an independent review without either weakening role separation or exposing `.mcp-reviewer-token` to the coding agent itself.

---

## 2. Implemented Security Boundary

### 2.1 Server-Private, HMAC-Signed Authoritative Verdict Store
- Implemented in `src/orchestrator/review-verdicts.ts` (`ReviewVerdictStore`).
- Authoritative verdicts and one-time review pack challenges are stored **outside `projectRoot`** in `WHATIF_REVIEW_STATE_DIR` (default `<dataRoot>/.review-state`, directory mode `0700`, SQLite `verdicts.db` mode `0600`, `journal_mode=DELETE`).
- Every authoritative verdict row is authenticated with **HMAC-SHA256** (`hmac_sha256` column + canonical payload serialization) using a server-only key (`WHATIF_REVIEW_VERDICT_SECRET` env var, or auto-generated 256-bit `<reviewStateDir>/.verdict-key` mode `0600`).
- Pack tokens are persisted **hashed only** (`sha256(packToken)`), and `consumePackAndSaveVerdict()` executes inside a single `BEGIN IMMEDIATE` SQLite transaction so concurrent replay/race on the same `packToken` is strictly one-shot.
- `out/<slug>/review.json` is downgraded to a **non-authoritative UI mirror**. Missing or forged `review.json` cannot authorize render; tampering with `review.json` so it diverges from the authoritative verdict fails closed.

### 2.2 Complete Cryptographic Evidence Binding (Fail Closed)
- `computeRenderContentEvidence(projectRoot, slug)` hashes every renderable file (rejecting symlink escapes):
  - all files under `src/` (including `src/episodes/<slug>/**`, `src/engine/**`, `src/studio.config.ts`, `src/Root.tsx`, `src/index.ts`, and sibling episode files imported by `src/episodes/index.ts`),
  - all files under `public/` (voice/sfx/music/images/fonts),
  - root build manifests (`package.json`, `package-lock.json`, `tsconfig.json`, `remotion.config.*`).
- `computeBoardEvidence(projectRoot, slug)` hashes all visually reviewed board artifacts:
  - `out/<slug>/storyboard.jpg`, `out/<slug>/board/**`, `out/<slug>/sheets/**`, `out/<slug>/opening/**`.
- `evidenceHash = sha256("v2\nrender:<renderContentHash>\nboard:<boardEvidenceHash>\n")`.
- Any mutation to code, `episode.json`, `timeline.json` (including `subtitles`), `public/` assets, or board/sheet/opening images invalidates the verdict before render.
- **Controlled post-review SFX exception**: server-executed `whatif_run(sfx)` (and auto-`sfx` inside `whatif_run(render)`) captures a pre-SFX snapshot and calls `rebindAfterServerSfx()`, which re-signs the existing valid verdict **only** when zero board files changed and the entire project delta is strictly limited to `public/<slug>/sfx.wav`, `public/<slug>/music.wav`, `episode.json.sound`, and `timeline.json.(audio|subtitles)`. Any other change fails closed.

### 2.3 Zero-TOCTOU Rendering & Concurrency Controls
- **Per-(project, episode) exclusive lock** (`acquireEpisodeLock` / `withEpisodeLock`): coordinates in-process async calls and sibling OS processes (`O_CREAT | O_EXCL` lockfile under `<reviewStateDir>/.locks` with stale-PID recovery). Concurrent mutations (`whatif_edit_shot`, `whatif_write_file`, `whatif_stage_shots`, `whatif_plan_shots`), reviews, and renders on the same episode fail immediately with `CONFLICT`.
- **Mid-review mutation detection**: `reviewEpisodeBoard()` computes `preEvidence` before invoking the reviewer model and `postEvidence` immediately afterward; if any file changed during the review, it refuses to pass (`ok: false, blocking: true`).
- **Immutable Render Staging Snapshot** (`prepareVerifiedRenderSnapshot()`):
  1. Verifies the HMAC-signed verdict against `projectRoot`.
  2. Copies every verified renderable file (`src/`, `public/`, root manifests) into a private directory outside `projectRoot` (`<tmpdir>/whatif-render-snapshots/snap-*`, dir `0700`, files `0444`).
  3. **Recomputes `renderContentHash` directly on the staging snapshot** and re-verifies it against the signed verdict.
  4. Executes `modal_render.py` / `npx remotion render` AND auto-`master_run.py` strictly with `cwd = stagingDir`, never reading mutable `projectRoot`.
  5. Copies only final outputs (`<slug>-raw.mp4`, `<slug>-final.mp4`, `report.json`) back to `projectRoot/out/<slug>/` (never overwriting `review.json`) and deletes `stagingDir` in `finally`.

### 2.4 Reviewer Secret & Privilege Boundaries
- **Unblocking `agy` without exposing secrets**: `whatif_request_review` is exposed to `coding-mcp` (with zero caller-controlled verdict arguments). The server runs its own fresh-context Independent Reviewer (`resolveReviewProvider`) under the episode lock and persists the signed verdict itself. Coding agents never need—and never receive—`.mcp-reviewer-token`, `WHATIF_MCP_REVIEWER_TOKEN`, or `WHATIF_REVIEW_VERDICT_SECRET`.
- **Authenticated `docker-exec.js --role reviewer`**: `src/mcp/docker-exec.ts` no longer trusts `--role reviewer` on argv; it requires and `timingSafeEqual`-verifies the reviewer token (passed via stdin JSON `authToken` or `WHATIF_MCP_REVIEWER_TOKEN`, distinct from coding token).
- **Tool & API guards**: `fs.ts`, `paths.ts`, `shell-policy.ts`, `shell.ts` (`git restore`), and `/api/file` all deny access to `.review-state`, `.verdict-key`, `verdicts.db*`, `.locks`, `.render-staging`, `.mcp-token`, `.mcp-reviewer-token`, and `.auth-token`.
- **Subprocess env allowlisting**: `agy.ts` strips `WHATIF_REVIEW_VERDICT_SECRET`, `WHATIF_REVIEW_STATE_DIR`, `WHATIF_MCP_REVIEWER_TOKEN`, `WHATIF_MCP_TOKEN`, `WHATIF_AUTH_TOKEN`, and API keys; `stepSubprocessEnv` strictly allowlists per-step vars.
- **Sandboxed `shotsAudit()` SSR child**: spawns Node with `--permission` (Node >= 22.13) / `--experimental-permission` (Node 22.5–22.12), granting `--allow-fs-read` solely to `projectRoot` and `node_modules` (no write, no child-process, no worker, no access to `dataRoot`/`.review-state`/`/proc`).

---

## 3. Process Topology & Honest Local Trust Limits

We do **not** claim OS isolation between processes that share the same OS user account and filesystem mount. Exact trust boundaries by deployment topology:

| Deployment Topology | Author Process Principal | Studio Server Principal | Real Isolation of Reviewer Secret & Verdict Key? |
|---|---|---|---|
| **A. Hardened Docker (Recommended for production)** | Host `agy` (`uid=1000`, sees `./data/projects/*` only) or Web UI (`agy` provider without host secrets) | Container `studio` with `WHATIF_REVIEW_STATE_DIR=/var/lib/whatif-review-state` on a **container-private named volume** (NOT inside `./data`) and `WHATIF_REVIEW_VERDICT_SECRET` / `WHATIF_MCP_REVIEWER_TOKEN` injected as **server-only env vars** + `WHATIF_RENDER=modal` | **Yes (real boundary)** against host `agy` and MCP clients: neither `.verdict-key`, `verdicts.db`, nor `WHATIF_MCP_REVIEWER_TOKEN` exists on the host `./data` bind mount or in `agy` child envs. |
| **B. Current single-UID Docker with `/data` bind mount** (if `WHATIF_REVIEW_STATE_DIR` stays inside `./data/.review-state`) | Host `agy` running as host `uid=1000` (`azy`) with full access to `./data` | Container `studio` running as `uid=1000` (`node`) writing `./data/.review-state` and `./data/.mcp-reviewer-token` | **Partial (application-layer only, NOT OS-isolated)**: Studio's own tools (`read_file`, `write_file`, `shell`, MCP, `/api/file`, `shotsAudit --permission`) block access, **but** a host-side `agy` process running with unrestricted host shell/fs tools under the same host UID `1000` can read files mounted under `./data` on the host filesystem. Moving `WHATIF_REVIEW_STATE_DIR` to a container-private volume and setting `WHATIF_REVIEW_VERDICT_SECRET` + `WHATIF_MCP_REVIEWER_TOKEN` in container-only env closes this completely. |
| **C. Same-host single-UID local dev** (Author + Studio server + `WHATIF_RENDER=local` all under the same OS user) | Same OS UID (`azy`) | Same OS UID (`azy`) | **No OS-level isolation**: Any process executing arbitrary code under the same OS UID (e.g., unrestricted host shell, or `WHATIF_RENDER=local` executing author-written Remotion/Node code outside `--permission`) shares OS DAC privileges with the server and can read same-UID `0600` files or `/proc/<pid>/environ`. In this mode, `ReviewVerdictStore` still prevents accidental/tool-mediated bypasses, race conditions, and TOCTOU, but is **not** a kernel security boundary against arbitrary same-UID code execution. |

### Residual Vectors Explicitly Noted
1. **Local Remotion render (`WHATIF_RENDER=local`)**: Runs Chromium + Node bundler on author-supplied TSX inside the same host/container UID. Production deployments should keep `WHATIF_RENDER=modal` (remote isolated execution) and never expose `WHATIF_REVIEW_VERDICT_SECRET` or `WHATIF_MCP_REVIEWER_TOKEN` to `modal_render.py` or `remotion`.
2. **Host-side `agy` with unrestricted local shell tools**: If the operator runs `agy` locally on the same machine as the Docker host with access to the Docker daemon (`docker exec`) or to the host bind mount `./data`, that operator account is already root-equivalent over the container. To enforce a hard boundary against a coding agent, run the coding agent without Docker daemon access and keep `WHATIF_REVIEW_STATE_DIR` + secrets outside any directory mounted into the coding agent's workspace.
3. **Web UI `agy` provider running inside the Studio container**: Because `agy.ts` strips secret env vars and invokes `agy` with `cwd = projectRoot`, it prevents accidental env disclosure; however, if `agy` itself is permitted arbitrary local shell execution under the container's `node` UID, full OS isolation requires running the Studio server's verdict signer/store under a separate service UID or sidecar (or restricting `agy` inside the container to non-shell/sandboxed execution).
4. **Owner Invite Security (`5d5bb59`)**: Untouched and preserved intact (CLI-only issuance, hash-only `0600` store, non-consuming GET/HEAD preview, strict Origin/CSRF/proxy checks, `HttpOnly; SameSite=Strict` cookie).
