# Burrow Roadmap & Shipped Milestones

## TL;DR
- **Milestone 1 (Zero-idle Dev)**: shipped and verified. Dev boots with only `sshd`, `Tailscale`, and `Synergy Core Daemon`; WSL2 and `ApolloService` start on demand.
- **Milestone 2 (Native Retina fullscreen streaming + `Burrow.app`)**: shipped and verified live (`HEVC RExt 4:4:4`, 120 Hz, ~3.3 ms VideoToolbox decode, 0% drops). Moonlight Web (`:3032`) removed; native Swift `Burrow.app` handles Control Center window, menu bar actions, `burrow://` links, and offline/502 retry backoff.
- **Milestone 3 (Repo-to-runtime deploy + CI)**: shipped. `deploy-control-center.sh` builds in the repo first before syncing live; GitHub Actions CI (`ci.yml`) and `.githooks/pre-commit` run typecheck, lint, tests, build, `bash -n`, and `react-doctor`.
- **Milestone 4 (Private GitHub quick-deploy + full app management)**: shipped. Coolify GitHub App, `deploy-repo` CLI, Control Center Deploy tab (searchable repo picker, Railpack default, write-only `.env` vars, fail-closed log secret masking, edit settings, delete env vars/apps).
- **Milestone 5 (`burrow-mcp` agent control plane)**: shipped. Zero-dependency Node 24 TypeScript Streamable HTTP MCP server with 7 allowlisted tools, constant-time Bearer auth, 14 unit tests, and boot-safe `:3041` local bind behind Serve `:3040` and Cloudflare Tunnel.

---

## Milestone 1: Zero-Idle Dev (done)

1. Dev boots with WSL2 off (`T3Code-WSL-Autostart` has no boot/logon triggers and stays Enabled for `t3-work-mode.ps1`).
2. `Synergy Core Daemon` stays `Automatic`.
3. `ApolloService` is `Manual`: starts on demand (`dev-apollo.sh start`, Control Center, or `stream-dev`) and stops on explicit Stop Apollo or Performance Mode (`t3-performance-mode.ps1`).
4. Verified: `ApolloService` `DEMAND_START`, stopped at rest; start opens `:47989` in ~4 s; stop closes it with zero residual `sunshine*.exe` processes.

## Milestone 2: Native Fullscreen Streaming & `Burrow.app` (done)

Problem solved: browser-based Moonlight Web letterboxed the remote desktop ([docs/assets/moonlight-web-letterbox.png](assets/moonlight-web-letterbox.png)) and added an unnecessary container.

Shipped:
- Removed `moonlight-web-stream`, `compose/batch4-control/`, and Tailscale Serve `:3032`.
- Overview machine cards carry live Apollo pills, `burrow://stream/<host>` Stream buttons, Apollo Settings links, and Dev Start/Stop Apollo controls.
- `burrow-stream` detects the active Mac display's native pixel dimensions and refresh rate via CoreGraphics and passes explicit quality flags (`--bitrate 150000 --video-codec HEVC --yuv444 --no-hdr --vsync --frame-pacing`). Verified live on MiniDev: ~3.3 ms VideoToolbox decode, 0% drops at 120 Hz.
- Native Swift/AppKit `Burrow.app` (`apps/burrow-macos/`) wraps Control Center in a persistent window, adds a menu bar controller, enforces a 3-route `burrow://` allowlist, retries cleanly on offline/HTTP 502, and times out hung loads after 10 s.

## Milestone 3: Repo-to-Runtime Deploy & CI (done)

1. `wake-dev` polls up to 90 s (handles AM5 cold boots after S5 WoL).
2. `scripts/minidev/deploy-control-center.sh [--dry-run]` installs and builds inside the repo first (so a failed build never touches live), syncs `control-center/` and `scripts/minidev/` to `~/cloud/`, restarts `home-control-center.service`, and waits for HTTP 200.
3. `.github/workflows/ci.yml` runs `bash -n`, `control-center` typecheck/lint/test/build, `mcp-server` typecheck/test, and `react-doctor` on PR diffs; `.githooks/pre-commit` mirrors the fast checks locally.

## Milestone 4: Private GitHub Quick-Deploy & CRUD (done)

1. Removed `:443` binding from `coolify-proxy` through Coolify (`SaveProxyConfiguration` + `StartProxy`) so Traefik binds `:80` cleanly on WSL2 mirrored networking.
2. `deploy-repo` CLI and Control Center Deploy tab create or redeploy GitHub App repos with Railpack by default, `.env` streaming over stdin/body, and same-repo subdomain conflict protection (exit 1 / HTTP 409).
3. Added Deploy tab Edit drawer (settings patch, write-only env key management, inline delete confirmation) and fail-closed log secret masking.

## Milestone 5: Burrow MCP Server (done)

1. Zero-dependency Node 24 TypeScript Streamable HTTP server (`mcp-server/`) exposing 7 allowlisted tools over Tailscale Serve `:3040` and Cloudflare Tunnel (`mcp.<domain>`).
2. Moved local listener from `:3040` to `:3041` to eliminate a boot-time port clash with Tailscale Serve on WSL2 mirrored networking.
3. Covered by 14 unit tests (`node --test`) verifying auth, origin checks, protocol negotiation, injection rejection, log capping, and Performance Mode backup guardrails.
