# Burrow Architecture

## TL;DR
- **Users and actions**: MacBook, iPhone, iPad, and MCP agents operate MiniDev 24/7 over Tailscale and wake or toggle Dev only when burst compute or desktop streaming is needed. Signed in, the Control Center opens the Tandem UI at `/tandem`; `/?classic=1` keeps the old dashboard.
- **Boxes**: MacBook (controller + CLI + `Burrow.app` + native Moonlight), iPhone/iPad (Burrow app: Keychain credentials + emergency MiniDev smart-plug cut), MiniDev (24/7 Windows + WSL2 Docker + Coolify + Cloudflare Tunnel + Control Center PWA + `burrow-mcp`; supports Performance Mode which stops Docker, `cloudflared`, `t3code`, and Apollo while keeping Control Center, Tailscale MCP, and SSH live), Dev (boots into WSL2 Work Mode; Apollo starts on demand; Performance Mode returns it to zero idle; RTX 4070 Ti + restic backup disk).
- **Data flow**: Public traffic enters Cloudflare Tunnel to MiniDev Traefik (`*.<domain>`), `demo.<domain>`, `n8n.<domain>`, `mcp.<domain>`, and `x.<domain>`; private UI, SSH, Docker, APIs, and Moonlight streams stay strictly inside Tailscale (`100.64.0.0/10`) and home LAN.
- **Data model and endpoints**: Stateless Next.js Control Center (`:3030` -> Tailscale `:443`) and `burrow-mcp` (`:3041` -> Tailscale `:3040` + tunnel) execute an allowlisted set of scripts in `~/cloud/scripts/` and Coolify REST calls; Tandem polls `/api/overview` every 15 s and `/api/dev-state` (Dev power + lock) every 5 s while visible, and one-time auto-login flags are small files in `~/cloud/state/`; Postgres 17 + pgvector, Redis 7, and Silo S3 store app state. `x-mcp` (`:3043` -> tunnel) is a separate process for the X API with a local SQLite spend ledger.
- **Weak spots**: Single-node MiniDev holds all 24/7 services (mitigated by manual encrypted restic backups to Dev `D:`); Dev must never receive WSL2 commands when port `:2222` is closed; the smart-plug cut skips a clean shutdown, so database writes in progress can be lost.

---

## System Diagram

```mermaid
flowchart TD
    User["MacBook / iPhone / iPad / MCP Client"]
    Public["Public Internet"]
    CF["Cloudflare Edge + Tunnel"]

    subgraph LAN["Home Ethernet LAN + Tailscale 100.64.0.0/10"]
        subgraph MiniDev["MiniDev 24/7 (minidev.tailnet.ts.net)"]
            TS["Tailscale Serve HTTPS (:443, :3021, :3040)"]
            CC["Control Center PWA (Next.js 16, Tandem UI at /tandem, systemd :3030)"]
            MCP["burrow-mcp (MCP Streamable HTTP, systemd --user :3041)"]
            XMCP["x-mcp (X API v2 + spend guard, systemd --user :3043, SQLite ledger)"]
            Coolify["Coolify PaaS (:8000) + Traefik (:80)"]
            B2["Batch 2: SearXNG :8888, Browserless :3010, Webtop :3020"]
            B3["Batch 3: Postgres :5432, Redis :6379, S3 :9000, Mailpit :8025, n8n :5678, Ollama :11434, LiteLLM :4000"]
            WinMini["MiniDev Windows: Apollo :47989 + WoL NIC Sender"]
        end

        subgraph Dev["Dev On-Demand (dev.tailnet.ts.net)"]
            WinDev["Dev Windows: sshd :22, Synergy, Apollo :47989 (Manual, on demand), Performance/Work scripts"]
            WSLDev["Dev WSL2 :2222 (Work Mode only): Docker + RTX 4070 Ti + D:\\restic-minidev + llama.cpp :8081"]
        end
    end

    Public --> CF
    CF -->|"*.example.com"| Coolify
    CF -->|"n8n.example.com"| B3
    CF -->|"demo.example.com"| MiniDev
    CF -->|"mcp.example.com (Bearer token)"| MCP
    CF -->|"x.example.com (Bearer token; /x/callback for login)"| XMCP
    XMCP -->|"OAuth 2.0 user token, capped spend"| XAPI["api.x.com"]

    User -->|"Tailscale HTTPS"| TS
    TS --> CC
    TS -->|"Bearer token"| MCP
    TS --> B2
    User -->|"Docker CLI / SSH :2222"| MiniDev
    User -->|"Mac only: burrow:// + native Moonlight"| WinMini
    User -->|"Mac only: burrow:// + native Moonlight"| WinDev
    User -->|"iOS app + Burrow.app: Voice Monkey smart-plug power cut (emergency)"| MiniDev

    CC -->|"Allowlisted scripts"| MiniDev
    MCP -->|"Allowlisted scripts"| MiniDev
    CC -->|"dev-win :22: WoL, mode, Apollo, restart, one-time auto-login"| WinDev
    MiniDev -->|"restic SFTP :2222 (Work Mode)"| WSLDev
    MiniDev -->|"LiteLLM -> :8081 (Work Mode)"| WSLDev
```

---

## Stack Choices (and Runner-Ups)

- **Networking (Tailscale + Cloudflare Tunnel)**: Tailscale provides zero-config WireGuard private mesh and trusted `ts.net` TLS; Cloudflare Tunnel exposes public subdomains with zero open router ports. Runner-up: raw WireGuard + Caddy reverse proxy on a VPS.
- **PaaS (Coolify v4 on MiniDev WSL2)**: Self-hosted Git-to-Docker deploys on custom subdomains with zero monthly fee. Runner-up: Dokku or raw Docker Compose over SSH.
- **Control Center UI (Next.js 16 App Router + Tailwind v4 + Motion on host systemd)**: Runs directly on MiniDev with a fixed `execFile` allowlist instead of exposing the Docker socket over TCP. Signed-in `/` redirects to Tandem (`/tandem`), a route-served HTML shell with a per-request nonce CSP; `/?classic=1` keeps the React dashboard as a fallback. Runner-up: Homarr or Portainer (too generic, no Dev Performance/Work toggle or WoL).
- **Agent Interface (Zero-dependency Node 24 TypeScript MCP server)**: Implements MCP Streamable HTTP directly on `node:http` with constant-time Bearer token comparison, origin checking, and strict argument validation. Runner-up: Express/SDK wrapper (extra dependencies for 8 small allowlisted tools).
- **Mac Companion App (Native Swift/AppKit + `WKWebView`)**: Compiles with `swiftc` and zero external packages into a menu-bar resident app and `burrow://` protocol handler with offline/502 retry backoff. Version 1.1 tells the page it runs on a Mac (`window.burrowDevice`), which is the only place Tandem shows its Moonlight button. Version 1.2 adds the emergency MiniDev plug cut (menu bar and offline page), called from the Mac with creds in `~/.config/burrow/plug.env`. The iPhone/iPad app (SwiftUI + `WKWebView`) sets its own device type for the layout and keeps the Control Center password and plug credentials in the Keychain; `build-burrow-ios --no-secrets` upgrades it in place without bundling credentials. Runner-up: Electron or Tauri (heavier footprint for a single-origin wrapper).
- **Remote Desktop (Apollo + native Moonlight fullscreen)**: Hardware-encoded NVENC streaming with SudoVDA virtual displays sized to the Mac's Retina resolution (`120 Hz`, `HEVC RExt 4:4:4`), launched by `burrow://stream/<host>` or `stream-<host>`. Runner-up: Moonlight Web in the browser (removed: letterboxed viewport, extra container), Parsec (closed source), or RDP (poor GPU latency).
- **Object Storage (`pgsty/silo`)**: Drop-in S3 API and console replacement after official MinIO container images were archived in 2026. Runner-up: Garage (less familiar console).
- **Backups (`restic` over SFTP to Dev `D:`)**: Deduplicated AES-256 encrypted snapshots triggered manually when Dev is in Work Mode. Runner-up: BorgBackup.

## Security Boundaries

1. **Zero public exposure for internal tools**: SearXNG, Browserless, Webtop, Postgres, Redis, S3, Mailpit, Ollama, LiteLLM, Coolify (`:8000`), Apollo (`:47989/:47990`), and Control Center (`:443`) are reachable strictly over Tailscale (`100.64.0.0/10`) and home LAN (`192.168.0.0/16`). Dev's `llama.cpp` server (`:8081`) binds strictly to Dev's Tailscale IP, so even the home LAN cannot reach it.
2. **Public routes on `cloudflared` (only 5)**: `demo.<domain>` (`127.0.0.1:18080`, active only while `demo` runs), `n8n.<domain>` (`127.0.0.1:5678`, owner login required), `mcp.<domain>` (`127.0.0.1:3041`, constant-time Bearer token required on `/mcp`), `x.<domain>` (`127.0.0.1:3043`, Bearer token on `/mcp`; `/x/callback` accepts only a pending login state), and `*.<domain>` -> Coolify Traefik (`:80`).
3. **Secrets stay off git**: All runtime passwords, API tokens, and private `ntfy.sh` topic live solely in `MiniDev:~/cloud/.env` (`chmod 600`). An off-box copy of `RESTIC_PASSWORD` lives at MacBook `~/.config/home-cloud/restic-password.txt` (`chmod 600`).
4. **Fail-closed secret handling in UI and MCP**: `burrow-mcp` loads only `BURROW_MCP_TOKEN` and non-secret host keys from `.env`, keeping database and PaaS passwords out of its process memory. Control Center's Deploy tab sends env var key names only (never values) to the browser, streams `.env` inputs over body/stdin, and refuses to render build logs if env values cannot be read for masking.
5. **No Docker socket proxy**: `tecnativa/docker-socket-proxy` was removed because `POST=1` + `CONTAINERS=1` permitted arbitrary container creation. Control Center and `burrow-mcp` run on the host and invoke fixed scripts and `docker start|stop|restart|logs` with `execFile` (no shell).
6. **Dev Performance Mode guardrail**: Every script and agent probes `dev:2222` before targeting Dev WSL2. Closed `:2222` means Dev is off or in Performance Mode; `wsl.exe` is never invoked remotely during Performance Mode.
7. **Dev idle cost**: `ApolloService` is `Manual`; `T3Code-WSL-Autostart` has a boot trigger, so Dev boots into Work Mode. Control Center and scripts start Apollo with `Start-Service` over Windows SSH `:22` (elevated session, no UAC) and probe state with TCP only (`:22`, `:47989`), so Apollo checks never spawn a process on Dev. While Tandem is visible, its metrics (15 s) and lock-state (5 s) checks each run one short PowerShell over Windows SSH; a hidden or covered page sends none. Exception: an armed one-time auto-login for Dev adds one SSH boot-time check every 30 s while Dev answers on `:22`, until it fires or is turned off.
8. **X content stays out of `burrow-mcp`**: posts are untrusted text that can carry prompt injection, so `x-mcp` runs as its own process with no tools beyond X and no access to `dev_mode` or `deploy_repo`. It reads only `X_*` keys and `BURROW_DOMAIN` from `.env`; X tokens live in `~/cloud/x-mcp/tokens.json` (mode 600, rotated atomically).
