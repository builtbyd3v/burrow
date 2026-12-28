# Burrow

A self-hosted personal cloud spanning three machines: a **MacBook Pro** controller, an always-on 24/7 **MiniDev** server (Ryzen 9 5900X, RTX 3060 Ti), and an on-demand zero-idle **Dev** compute and gaming workstation (Ryzen 7 9800X3D, RTX 4070 Ti).

Zero open router ports. Private admin surfaces and streaming run strictly over **Tailscale**; public apps and webhooks terminate TLS at **Cloudflare Tunnel**.

## Highlights

- **Control Center PWA** (`control-center/`): Next.js 16 + React 19 + Tailwind v4 + Motion dashboard served over Tailscale HTTPS (`systemd`, `MemoryMax=512M`, Tandem UI at `/tandem`). Manages host/GPU metrics, Dev and MiniDev Work/Performance Mode switching, Start/End stream, Private Mode, screen lock/unlock, one-time auto-login, Restart/Shut down, emergency smart-plug power cut, Wake-on-LAN, Apollo streaming controls, container logs/restarts, restic backups, and full Coolify app lifecycle (deploy, edit settings, manage write-only env vars, delete).
- **Fail-closed log secret masking**: Coolify deploy logs drop hidden debug entries, scrub `--env 'KEY=value'` flags, and mask every env `value` and `real_value` of 6+ characters. If env values cannot be read or any value is hidden/empty, logs refuse to display rather than risk leaking a secret.
- **Native macOS companion app** (`apps/burrow-macos/`): Zero-dependency Swift + AppKit + `WKWebView` app (`Burrow.app` v1.2) with persistent menu bar controls, an allowlisted `burrow://` URL handler (`stream/minidev`, `stream/dev`, `stop/dev`), emergency MiniDev plug cut, automatic retry backoff on offline/502 responses, and a 10 s hung-load timeout. Paired with the Burrow iOS/iPadOS app (`apps/burrow-ios/`, v1.1).
- **Zero-dependency MCP servers** (`mcp-server/`, `x-mcp/`): Stateless MCP Streamable HTTP servers running TypeScript directly on Node 24 (`systemd --user`, `MemoryMax=128M`). Constant-time Bearer token auth, strict browser `Origin` allowlist, `execFile` without a shell. `burrow-mcp` exposes 10 allowlisted operational tools (`burrow_status`, `wake_dev`, `dev_mode`, `minidev_mode`, `dev_apollo`, `end_stream`, `deploy_repo`, `ci`, `containers`, `backup`) with 16 unit tests; `x-mcp` isolates X API v2 access behind 9 tools, a SQLite spend ledger, and 31 unit tests.
- **Native Retina 120 Hz desktop streaming + Web Stream**: Moonlight + Apollo + SudoVDA virtual displays sized to the active Mac display's native pixel resolution (`HEVC RExt 4:4:4`, 150 Mbps, V-Sync + frame pacing; measured ~3.3 ms VideoToolbox hardware decode, 0% frame drops), plus password-protected `moonlight-web-stream` v3.0.2 on Tailscale Serve `:3050` for Tandem/iOS browser streaming.
- **Dev workstation with two systems**: Work Mode is T3OS (Linux) for agents and builds, Performance Mode is Windows for games and streaming, without WSL and with all memory. The Control Center, `Burrow.app` and `burrow-mcp` restart it from one into the other, name what runs there first, and show the system that really answers. In Windows, `ApolloService` is `Manual` (starts on demand).
- **One-command private GitHub deploys (`deploy-repo`)**: Deploys any GitHub App repo to `https://<subdomain>.<domain>` via Coolify + Railpack, streams `.env` files over SSH stdin so secrets never land on disk or argv, and guards against overwriting another repo's subdomain.
- **Self-hosted platform services**: Coolify v4 PaaS, Postgres 17 + `pgvector`, optional Dev CUDA 12 `llama.cpp` server, and encrypted `restic` backups both ways between MiniDev and Dev T3OS.
- **Self-hosted GitHub Actions for every repo (`burrow-ci/`)**: A private GitHub App sends `workflow_job` webhooks (HMAC-checked) through the tunnel; for each `runs-on: [self-hosted, burrow]` job the dispatcher mints a one-time JIT runner and runs the job in a throwaway, non-root, capability-free container on a firewalled network (public internet only, no LAN, tailnet or host services), with no cache shared between jobs, fork-PR approval enforced on public repos, and a fail-closed isolation probe. Zero dependencies, no Actions minutes.
- **CI & local guardrails**: GitHub Actions runs shell syntax (`bash -n`), typecheck, ESLint, tests, Next.js build, and `react-doctor` on PRs; `.githooks/pre-commit` enforces local checks with zero dependencies.

## Architecture Overview

See [docs/architecture.md](docs/architecture.md) for the full Mermaid diagram, stack tradeoffs, and security boundaries.

| Layer | Choice | Key Properties |
|---|---|---|
| Private mesh | Tailscale + Tailscale Serve | Trusted `ts.net` HTTPS, WireGuard ACLs, zero router port forwards |
| Public ingress | Cloudflare Tunnel (`cloudflared`) | 5 routes: `demo`, `mcp`, `x`, `hooks`, and wildcard `*.<domain>` -> Traefik `:80` |
| PaaS | Coolify v4 + Traefik v3.7 | Private GitHub App deploys with Railpack default and `is_force_https_enabled: false` |
| Control plane | Next.js 16 PWA + `burrow-mcp` + `x-mcp` | Host-side `execFile` allowlist; no exposed Docker socket proxy |
| Remote screens | Apollo 0.4.6 + Moonlight 6.2 + Web Stream v3.0.2 | SudoVDA virtual display (`ensure_only_display`), `burrow://` launcher, Serve `:3050` bridge |
| Backups & alerts | `restic` both ways + `systemd` timers | Encrypted snapshots between MiniDev and Dev T3OS, weekly Docker prune, 15-min `ntfy` health checks |

## Documentation Map

| File | Contents |
|---|---|
| [.env.example](.env.example) | Configuration and secret template for MiniDev (`~/cloud/.env`) and Mac (`~/.config/burrow/config.env`) |
| [docs/architecture.md](docs/architecture.md) | System diagram, stack choices, runner-ups, and security boundaries |
| [docs/machines.md](docs/machines.md) | Hardware profiles, BIOS Wake-on-LAN settings, SSH layout, Windows services, firewall rules |
| [docs/services.md](docs/services.md) | Full service catalog, ports, memory caps, `deploy-repo`, `burrow-mcp`, timers, and backups |
| [docs/ios-streaming.md](docs/ios-streaming.md) | Streaming MiniDev, Dev (Moonlight + Apollo), and MacBook (VNC) from iPhone or iPad |
| [docs/roadmap.md](docs/roadmap.md) | Completed milestones and verification status |
| [docs/history-and-threads.md](docs/history-and-threads.md) | Build timeline, explicit cuts, and hard-won systems gotchas |

## Repository Layout

- `control-center/`: Next.js 16 Control Center PWA (deployed to `~/cloud/control-center`).
- `mcp-server/`: Zero-dependency Burrow MCP server (Node 24 native TypeScript, deployed to `~/cloud/burrow-mcp`, user unit `burrow-mcp.service`).
- `burrow-ci/`: Self-hosted GitHub Actions dispatcher, runner image, and network jail (deployed to `~/cloud/burrow-ci`, user unit `burrow-ci.service`, tunnel `hooks.<domain>`, CLI `burrow-ci`).
- `x-mcp/`: Zero-dependency X API v2 MCP server with a SQLite spend guard (deployed to `~/cloud/x-mcp`, user unit `x-mcp.service`, tunnel `x.<domain>`).
- `apps/burrow-macos/` & `apps/burrow-ios/`: Native Swift/AppKit macOS app (`Burrow.app` v1.2) and SwiftUI iPhone/iPad app (v1.1).
- `compose/`: Docker Compose stacks for `batch3-hub`, `web-stream` (MiniDev), and `dev-llm` (optional Dev GPU `llama.cpp` server).
- `scripts/minidev/`: Operational shell scripts deployed to `~/cloud/scripts/` (`auto-login.sh`, `backup-dev-t3os.sh`, `backup-minidev.sh`, `batch2-setup.sh`, `boot-signin.sh`, `coolify-token.sh`, `deploy-control-center.sh`, `deploy-repo.sh`, `dev-apollo.sh`, `dev-lights.sh`, `dev-metrics.sh`, `dev-mode.sh`, `dev-status.sh`, `dev-t3os.sh`, `docker-weekly-cleanup.sh`, `health-alert.sh`, `host-metrics.sh`, `minidev-mode.sh`, `private-mode.sh`, `restart-pc.sh`, `shutdown-pc.sh`, `swap-stack.sh`, `wake-dev.sh`).
- `scripts/mac/`: MacBook CLI helpers (`backup-minidev`, `build-burrow-app`, `build-burrow-ios`, `burrow-stream`, `demo`, `deploy-repo`, `devport`, `opencode-plugin-links`, `stream-dev`, `stream-minidev`, `swap-work`, `sync-env`, `sync-pcs`, `update-cap-fork`, `wake-dev`, `wake-minidev`).
- `scripts/windows/`: Windows PowerShell scripts (`apollo-configure.ps1`, `burrow-cooling.ps1`, `burrow-display.ps1`, `burrow-lights.ps1`, `burrow-performance-setup.ps1`, `burrow-private.ps1`, `burrow-restart.ps1`, `burrow-rgb-restore.ps1`, `burrow-signin.ps1`, `burrow-tray-cleanup.ps1`, `minidev-lights-off.ps1`, `wsl-autostart.ps1`).
- `scripts/t3os/`: `to-windows`, the one-time restart from T3OS into Windows on Dev; `fan-mode` and `fan-mode.service`, Auto/Full/Quiet fan modes; `lights-off` and `lights-off.service`, all hardware lights off.
- `.github/workflows/ci.yml` & `.githooks/pre-commit`: CI workflow and zero-dependency pre-commit checks.

## Configuration & Setup

1. Copy [.env.example](.env.example) to `~/cloud/.env` (`chmod 600`) on MiniDev and fill in your Tailscale hostnames, domain, LAN IPs/MACs, and runtime secrets.
2. Copy the host/network block from [.env.example](.env.example) to `~/.config/burrow/config.env` on the MacBook so every CLI helper and `build-burrow-app` picks up your targets.
3. Enable local pre-commit checks once per clone:
   ```bash
   git config core.hooksPath .githooks
   ```

## Quick Commands (MacBook)

```bash
docker ps                                     # targets MiniDev by default (context: minidev)
demo 3000                                     # publish Mac localhost:3000 to https://demo.<domain>
devport minidev 3000 5173                     # forward remote ports to Mac localhost (LAN or Tailscale)
wake-dev                                      # cold-boot Dev via WoL from MiniDev Windows NIC (waits up to 90s)
stream-minidev / stream-dev                   # native Moonlight fullscreen desktop (120 Hz HEVC 4:4:4)
burrow-stream stop-dev                        # stop Dev Apollo after streaming
deploy-repo owner/repo myapp --env-file .env  # private GitHub repo -> https://myapp.<domain> via Coolify
deploy-repo --check | --list                  # Coolify API + proxy + GitHub App preflight | deployed apps
wake-minidev                                  # wake MiniDev from Dev Windows :22 (safe in Performance Mode)
backup-minidev                                # manual encrypted restic backup from MiniDev to Dev T3OS
swap-work push minidev <repo>                 # push WIP snapshot to wip/<branch> on MiniDev
scripts/mac/build-burrow-app                  # build and install /Applications/Burrow.app
```

## Deploy (MiniDev)

```bash
scripts/minidev/deploy-control-center.sh --dry-run   # preview sync
scripts/minidev/deploy-control-center.sh             # build in repo, sync to ~/cloud, restart, verify HTTP 200
mcp-server/deploy.sh                                 # test, sync to ~/cloud/burrow-mcp, restart, Serve :3040
x-mcp/deploy.sh                                      # test, sync to ~/cloud/x-mcp, restart, wait for /health
burrow-ci/deploy.sh                                  # test, firewall, sync to ~/cloud/burrow-ci, restart, tunnel route, /health
```

Deploys never touch `~/cloud/.env` or the running Docker Compose stacks.
