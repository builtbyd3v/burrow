# Burrow

A self-hosted personal cloud spanning three machines: a **MacBook Pro** controller, an always-on 24/7 **MiniDev** server (Ryzen 9 5900X, RTX 3060 Ti), and an on-demand zero-idle **Dev** compute and gaming workstation (Ryzen 7 9800X3D, RTX 4070 Ti).

Zero open router ports. Private admin surfaces and streaming run strictly over **Tailscale**; public apps and webhooks terminate TLS at **Cloudflare Tunnel**.

## Highlights

- **Control Center PWA** (`control-center/`): Next.js 16 + React 19 + Tailwind v4 + Motion dashboard served over Tailscale HTTPS (`systemd`, `MemoryMax=512M`, 6 themes). Manages host/GPU metrics, Dev and MiniDev Work/Performance Mode switching, Start/End stream, Wake-on-LAN, Apollo streaming controls, container logs/restarts, restic backups, and full Coolify app lifecycle (deploy, edit settings, manage write-only env vars, delete).
- **Fail-closed log secret masking**: Coolify deploy logs drop hidden debug entries, scrub `--env 'KEY=value'` flags, and mask every env `value` and `real_value` of 6+ characters. If env values cannot be read or any value is hidden/empty, logs refuse to display rather than risk leaking a secret.
- **Native macOS companion app** (`apps/burrow-macos/`): Zero-dependency Swift + AppKit + `WKWebView` app (`Burrow.app`) with persistent menu bar controls, an allowlisted `burrow://` URL handler (`stream/minidev`, `stream/dev`, `stop/dev`), automatic retry backoff on offline/502 responses, and a 10 s hung-load timeout.
- **Zero-dependency MCP server** (`mcp-server/`): Stateless MCP Streamable HTTP server running TypeScript directly on Node 24 (`systemd --user`, `MemoryMax=128M`). Constant-time Bearer token auth, strict browser `Origin` allowlist, `execFile` without a shell, 7 allowlisted operational tools (`burrow_status`, `wake_dev`, `dev_mode`, `dev_apollo`, `deploy_repo`, `containers`, `backup`), and 14 unit tests.
- **Native Retina 120 Hz desktop streaming**: Moonlight + Apollo + SudoVDA virtual displays sized to the active Mac display's native pixel resolution (`HEVC RExt 4:4:4`, 150 Mbps, V-Sync + frame pacing; measured ~3.3 ms VideoToolbox hardware decode, 0% frame drops).
- **Zero-idle Dev workstation**: Boots with only `sshd`, Tailscale, and Synergy active. WSL2 starts only in Work Mode (`:2222`); Performance Mode stops Apollo and shuts down WSL2 (`wsl --shutdown`) for 0% background overhead. Every script probes `:2222` before touching Dev WSL2 so background jobs never wake WSL2 mid-game.
- **One-command private GitHub deploys (`deploy-repo`)**: Deploys any GitHub App repo to `https://<subdomain>.<domain>` via Coolify + Railpack, streams `.env` files over SSH stdin so secrets never land on disk or argv, and guards against overwriting another repo's subdomain.
- **Self-hosted platform services**: Coolify v4 PaaS, Postgres 17 + `pgvector`, Redis 7 (AOF + LRU), Silo S3 (`pgsty/silo`), Mailpit SMTP sandbox, n8n workflows, SearXNG private metasearch, Browserless v2 Chromium (CDP + REST), on-demand XFCE Webtop, Ollama GPU embeddings, LiteLLM gateway, optional Dev CUDA 12 `llama.cpp` server, and encrypted `restic` SFTP backups.
- **CI & local guardrails**: GitHub Actions runs shell syntax (`bash -n`), typecheck, ESLint, tests, Next.js build, and `react-doctor` on PRs; `.githooks/pre-commit` enforces local checks with zero dependencies.

## Architecture Overview

See [docs/architecture.md](docs/architecture.md) for the full Mermaid diagram, stack tradeoffs, and security boundaries.

| Layer | Choice | Key Properties |
|---|---|---|
| Private mesh | Tailscale + Tailscale Serve | Trusted `ts.net` HTTPS, WireGuard ACLs, zero router port forwards |
| Public ingress | Cloudflare Tunnel (`cloudflared`) | 4 routes: `demo`, `n8n`, `mcp`, and wildcard `*.<domain>` -> Traefik `:80` |
| PaaS | Coolify v4 + Traefik v3.7 | Private GitHub App deploys with Railpack default and `is_force_https_enabled: false` |
| Control plane | Next.js 16 PWA + `burrow-mcp` | Host-side `execFile` allowlist; no exposed Docker socket proxy |
| Remote screens | Apollo 0.4.6 + Moonlight 6.2 | SudoVDA virtual display (`ensure_only_display`), `burrow://` launcher |
| Backups & alerts | `restic` over SFTP + `systemd` timers | Encrypted snapshots to Dev `D:`, weekly Docker prune, 15-min `ntfy` health checks |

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
- `x-mcp/`: Zero-dependency X API v2 MCP server with a SQLite spend guard (deployed to `~/cloud/x-mcp`, user unit `x-mcp.service`, tunnel `x.<domain>`).
- `apps/burrow-macos/`: Native Swift/AppKit source, `Info.plist`, and icon generator for `Burrow.app`.
- `compose/`: Docker Compose stacks for `batch2-sandboxes`, `batch3-hub` (MiniDev), and `dev-llm` (optional Dev GPU `llama.cpp` server).
- `scripts/minidev/`: Operational shell scripts deployed to `~/cloud/scripts/` (`dev-status.sh`, `dev-mode.sh`, `dev-apollo.sh`, `wake-dev.sh`, `host-metrics.sh`, `deploy-repo.sh`, `deploy-control-center.sh`, `swap-stack.sh`, `backup-minidev.sh`, `health-alert.sh`, `docker-weekly-cleanup.sh`, `coolify-token.sh`, `batch2-setup.sh`).
- `scripts/mac/`: MacBook CLI helpers (`devport`, `demo`, `wake-dev`, `wake-minidev`, `backup-minidev`, `swap-work`, `sync-env`, `sync-pcs`, `burrow-stream`, `stream-dev`, `stream-minidev`, `deploy-repo`, `build-burrow-app`).
- `scripts/windows/`: Windows PowerShell scripts for Dev (`t3-work-mode.ps1`, `t3-performance-mode.ps1`, `apollo-configure.ps1`).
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
backup-minidev                                # manual encrypted restic backup from MiniDev to Dev D:
swap-work push minidev <repo>                 # push WIP snapshot to wip/<branch> on MiniDev
scripts/mac/build-burrow-app                  # build and install /Applications/Burrow.app
```

## Deploy (MiniDev)

```bash
scripts/minidev/deploy-control-center.sh --dry-run   # preview sync
scripts/minidev/deploy-control-center.sh             # build in repo, sync to ~/cloud, restart, verify HTTP 200
mcp-server/deploy.sh                                 # test, sync to ~/cloud/burrow-mcp, restart, Serve :3040
x-mcp/deploy.sh                                      # test, sync to ~/cloud/x-mcp, restart, wait for /health
```

Deploys never touch `~/cloud/.env` or the running Docker Compose stacks.
