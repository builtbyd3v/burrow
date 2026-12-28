# Burrow Services Catalog

## TL;DR
- **Core PaaS**: Coolify v4.7.13 (`:8000` Tailscale-only) + `cloudflared-minidev.service` routing `*.<domain>`, `demo.<domain>`, `mcp.<domain>` (Burrow MCP on `127.0.0.1:3041`), and `x.<domain>` (X MCP on `127.0.0.1:3043`). `*.<domain>` lands on `coolify-proxy` (Traefik v3.7) at `127.0.0.1:80`; `deploy-repo <owner/repo> <subdomain>` deploys any GitHub App repo there.
- **Ops timers (bootstrap `scripts/minidev/batch2-setup.sh`)**: weekly Docker cleanup and 15-min health alert systemd timers.
- **Batch 3 (Hub + GPU + Backups on MiniDev)**: Postgres 17 + pgvector (`:5432`) and daily encrypted `restic` backups both ways between MiniDev and Dev T3OS.
- **Removed 2026-12-21 (unused)**: LiteLLM, Ollama, n8n (and its `n8n.<domain>` route and database), Webtop (and Serve `:3021`), tiktok-unfav, Browserless, Mailpit, SearXNG, Silo S3, and the standalone Redis. Coolify keeps its own `coolify-redis`.
- **Batch 4 (Control Center + `Burrow.app` + `burrow-mcp`)**: Next.js 16 Control Center PWA (`https://minidev.tailnet.ts.net`; signed in, `/` opens Tandem at `/tandem`), Apollo 0.4.6 on both PCs (Dev: `Manual`, on demand), native Moonlight 6.2.0 fullscreen via `burrow://stream/<host>` (Mac only), `moonlight-web-stream` v3.0.2 (`:3050` HTTPS), native Swift `/Applications/Burrow.app` 1.2 and the Burrow iPhone/iPad app 1.1, and zero-dependency `burrow-mcp` + `x-mcp`.
- **Credentials**: All passwords, API tokens, and `NTFY_TOPIC` live exclusively in `MiniDev:~/cloud/.env` (`chmod 600`). See [.env.example](../.env.example).

---

## Complete Port & Endpoint Map (MiniDev)

| Service | Endpoint / Port | Exposure | Memory Cap | Runtime / Location |
|---|---|---|---|---|
| Control Center PWA | `https://minidev.tailnet.ts.net` (`127.0.0.1:3030` -> Serve `:443`) | Tailscale HTTPS | 512M | systemd `home-control-center.service` (`~/cloud/control-center`) |
| Burrow MCP | `https://mcp.example.com/mcp` (tunnel) and `https://minidev.tailnet.ts.net:3040/mcp` (Serve `:3040`), both -> `127.0.0.1:3041`, `GET /health` | Public + Bearer token | 128M | systemd user unit `burrow-mcp.service` (`~/cloud/burrow-mcp`) |
| X MCP | `https://x.example.com/mcp` (tunnel) -> `127.0.0.1:3043`, `GET /health`, `GET /x/callback` (one-time login) | Public + Bearer token | 128M | systemd user unit `x-mcp.service` (`~/cloud/x-mcp`) |
| burrow-ci (self-hosted GitHub Actions) | `https://hooks.example.com/webhook` (tunnel) -> `127.0.0.1:3044`, `GET /health`, `GET /setup/<one-time token>` (App creation, then 404) | Public + HMAC-signed webhooks | 256M (jobs: 3g each, max 2) | systemd user unit `burrow-ci.service` (`~/cloud/burrow-ci`), see burrow-ci below |
| Coolify Dashboard | `http://minidev.tailnet.ts.net:8000` | Tailscale / LAN | - | Coolify v4.7.13 (`host.docker.internal:2222`) |
| Coolify Proxy (Traefik v3.7) | `*.example.com` -> tunnel -> `:80` (also `:8080`) | Public (Cloudflare) | - | Config in Coolify DB + `/data/coolify/proxy/docker-compose.yml`. No `:443` binding (taken on WSL2 mirrored networking) |
| Cap (self-hosted screen recorder) | `https://cap.example.com`, `https://cap-s3.example.com` (via Traefik `:80`) | Public (Cloudflare) | - | Live `~/cloud/cap/docker-compose.yml` (`cap-web`, `media-server`, `mysql`, `minio`) |
| Postgres 17 + pgvector | `minidev.tailnet.ts.net:5432` (DB `postgres`) | Tailscale / LAN | 512m | `compose/batch3-hub/docker-compose.yml` |
| Public Demo Tunnel | `https://demo.example.com` (`127.0.0.1:18080`) | Public (Cloudflare) | - | Reverse SSH tunnel filled on demand by Mac `demo <port>` |
| Apollo (MiniDev & Dev) | `https://<host>:47990` (stream `:47989`) | Tailscale / LAN | - | Apollo 0.4.6 + SudoVDA (`headless_mode = enabled`, `dd_configuration_option = ensure_only_display`). Dev `ApolloService` is `Manual` |
| Moonlight Web Stream v3.0.2 | `https://minidev.tailnet.ts.net:3050` (`127.0.0.1:3051` -> Serve `:3050`), WebRTC UDP `40000-40100` | Tailscale HTTPS, password login (admin user = Apollo username, password in `~/cloud/secrets/web-pass`). The Serve identity header is off: Serve adds it to cross-site requests and the stream WebSocket checks no Origin | 512m | `compose/web-stream/docker-compose.yml` (live `~/cloud/web-stream/`, volume `web-stream-server` holds pairing certs). Both PCs are paired. Re-pair: `POST /api/pair` on the bridge, then `dev-apollo.sh pin <host> <PIN>`, then give the `Burrow web` client full permissions (Apollo `POST /api/clients/update`, `perm` like the Mac client); new clients only get view + list, and launch fails with `403 Permission denied` |

---

## Native Retina 120 Hz Desktop Streaming

- **Launchers**: `stream-minidev`, `stream-dev`, or `burrow://stream/<minidev|dev>` (handled by `/Applications/Burrow.app`).
- **Dynamic display sizing**: `burrow-stream` queries CoreGraphics (`NSScreen.main` + `CGDisplayCopyAllDisplayModes`) for the active Mac display's native pixel dimensions and refresh rate, then launches Moonlight fullscreen so Apollo's SudoVDA creates an exact-match virtual display with zero letterboxing.
- **Explicit quality flags**: `--bitrate 150000 --video-codec HEVC --yuv444 --no-hdr --vsync --frame-pacing` (overrides: `--bitrate`, `--codec HEVC|AV1|H.264|auto`, `--no-yuv444`).
- **Measured live performance**: HEVC RExt 4:4:4 at 120 Hz, VideoToolbox hardware decode ~3.3 ms, 0% dropped frames.
- **Concurrency & lifecycle**: PID-guarded lock directory prevents duplicate launches; `stream-dev` wakes Dev and starts `ApolloService` on demand; `burrow-stream stop-dev` (or Performance Mode) returns Dev to zero idle.

## Optional Dev GPU Inference (`compose/dev-llm`, Work Mode only)

- **Endpoint**: `http://dev.tailnet.ts.net:8081/v1` (OpenAI-compatible API, `/health`). Binds Dev's Tailscale IP only (`network_mode: host`), so the home LAN gets nothing.
- **Runtime**: `ghcr.io/ggml-org/llama.cpp:server-cuda` (CUDA 12, avoiding `server-cuda13` `sm_89` MMQ regression), `restart: unless-stopped`.
- **Tuning flags**: `-c 65536 -np 1 -fa on -ctk q8_0 -ctv q8_0 -t 8 -tb 14 -b 2048 -ub 2048`. Keeps `--fit on` (auto-places MoE layers across VRAM and system RAM with ~1 GiB VRAM headroom) and `--lazy-mode auto` (streams cold tables from NVMe on demand).
- **Lifecycle**: Starts automatically when WSL2 on Dev starts (it no longer starts by itself) (`/health` returns 200 in ~17 s) and stops with WSL2.
- **Model file**: set `LLM_MODEL_DIR`, `LLM_MODEL_FILE`, and `LLM_MODEL_ALIAS` in `.env`. No model is bundled.

## Control Center UI (Tandem)

<img src="assets/tandem-pc-name.png" width="472" alt="Select the MiniDev name to open its controls. The padlock shows the current screen state.">

- **Routes**: signed out, `/` shows the sign-in page and `/tandem` redirects (307) to `/`. Signed in, `/` redirects to `/tandem`. A broken Tandem asset answers `503` with `Tandem is unavailable.`
- **Delivery**: `GET /tandem` builds the page per request from `control-center/tandem/` (`shell.html`, `utilities.js`, `computers.js`) with a nonce CSP and `Cache-Control: private, no-store`. Frames are limited to the MiniDev bridge (`:3050`).
- **Polling**: `/api/overview` every 15 s while the page is visible, plus on tab return, back/forward restore, and reconnect. Between those, `GET /api/dev-state` every 5 s refreshes only Dev's power and lock state (`dev-status.sh` + `boot-signin.sh status dev`: about 0.4 s with Dev up, 2 s with Dev unreachable). After the page was hidden or covered for more than 20 s, Dev's card says **Checking…** until fresh data lands, so an old lock or power state never shows as current. A `401` sends you back to sign-in. Open container logs in Services poll every 4 s.
- **Screen controls** show a green open padlock for an unlocked screen and a blue closed padlock for a locked screen. A tap shows progress in place. The padlock changes when `/api/screen` confirms the Windows state. Tandem discards older overview replies so they cannot undo the update.
- **Per-device layout and Home**: `Burrow.app` sets `window.burrowDevice = 'mac'`, the iOS app sets `phone` or `tablet`, and a browser falls back to its viewport and pointer. The Home view (Tandem, MiniDev, or Dev) and **End stream when I leave** are stored per browser or app (`localStorage`), not synced.

## Stream State & End Stream

- Tandem: Home has **Stream** per PC (**View** and **End** while live). Each PC page has a **System** tab (Mode, Power, **Auto-login**) and a **Streaming** tab (**Web stream**/**View**, **End**, **Private mode**, **End stream when I leave** on the Mac layout only, Dev's Apollo **Start**/**Stop**, Apollo **Settings**, Bridge **Open**). Only inside `Burrow.app` on the Mac does the Streaming tab add **Moonlight** (`burrow://`). MiniDev streams in Work Mode, Dev in Performance Mode (Windows). The stream view embeds the bridge's `stream.html?hostId=&appId=` (Desktop app), one stream at a time; the native apps open it in an in-app window. A PC that is not streaming gets its Desktop session first: `POST /api/stream/launch` -> `dev-apollo.sh launch <host>` (Apollo admin API; starts Dev's ApolloService if needed). `GET /api/web-stream` returns the current bridge host and app ids.

- `dev-apollo.sh status [minidev]` prints `streaming` when Apollo has an app open (checked through Apollo's admin API `GET /api/apps` -> `current_app`), else `running`, `stopped`, or `offline`. The Streams card shows a green Streaming label per PC and a red End stream while streaming.
- `dev-apollo.sh end <host>` calls `POST /api/apps/close` (Apollo restores the physical monitors), falls back to `Restart-Service ApolloService`, then runs `burrow-private.ps1 wake` to wake sleeping monitors.
- Apollo admin login lives in `~/cloud/secrets/apollo-user` and `apollo-pass` (mode 600, same on both PCs). Apollo keeps one admin session (15 days): the cookie is cached in `~/cloud/state/apollo-<ip>.jar` and status re-logs in at most every 10 min, so logging into the Apollo web UI yourself is not undone every poll.

## Dev Modes: Performance = Windows, Work = T3OS

- A mode is the system that answers, never the last button. `dev-status.sh` reads the SSH greeting on `:22` of `BURROW_DEV_HOST` (Windows) and `BURROW_DEV_T3OS_HOST` (T3OS), without a login: `OpenSSH_for_Windows` = `performance`, `Ubuntu` = `work`, nothing = `offline` (off or unreachable).
- `dev-mode.sh <performance|work>` restarts Dev into the other system and notes the request in `~/cloud/state/dev-switch`. Until the wanted system answers, the state is `restarting`. `switchFailed` turns true when nothing answers for 5 min, or when the old system still answers after 3 min. The mode that is on already, and a Dev that is off, change nothing. `--dry-run` says what would end and what runs there (agents, builds, file copies, games).
- **To Windows**: `scripts/t3os/to-windows` (installed as `/usr/local/bin/to-windows`) sets the firmware's BootNext to Windows, one time, and restarts.
- **To T3OS**: `burrow-restart.ps1 t3os` sets the one-time `bootsequence` of `{fwbootmgr}` to the Ubuntu entry and restarts, so it works even after Windows Update changed the boot order. It closes every program (`/f`).
- **Restart** keeps the running system: T3OS is first in the boot order, so Windows restarts through `burrow-restart.ps1 windows`. A restart from the Start menu or by Windows Update lands in T3OS; switch back to Performance to let an update finish.
- **Wake Dev** starts T3OS.
- **Windows setup**: `burrow-performance-setup.ps1 status|apply|undo` disables the WSL start task, installs the cooling task, turns the lights on at start and makes the 1440p screen primary. `undo` puts the saved settings back. It deletes no WSL data.
- **Cooling**: `burrow-cooling.ps1 run|install|uninstall` sets the pump and all fans to 100% through liquidctl, at Windows start and again 3 min after sign-in, when `BurrowTrayCleanup` has closed NZXT CAM. While CAM is open it changes nothing. Log: `C:\ProgramData\Burrow\cooling.log`. T3OS runs `fan-mode.service` (`scripts/t3os/fan-mode`): `fan-mode auto|full|quiet|status` (status also `--json`), default Auto, saved in `/var/lib/fan-mode/mode`. Auto and Quiet follow the hottest of CPU (k10temp), coolant (kraken2023elite) and RAM (two spd5118), with 100% at RAM 48 C, coolant 45 C or CPU 88 C, pump never under 60%, up at once and down slowly. A missing or odd sensor, a failed write, or the service stopping or crashing sets every channel to 100%. The Control Center shows Auto/Full/Quiet and **Lights off** next to Work/Performance when Dev runs T3OS (`dev-t3os.sh`, `/api/dev/fan`, `/api/dev/lights-off`). `lights-off.service` runs `/usr/local/sbin/lights-off` (OpenRGB controllers and Kraken LCD).

## Private Mode (Dev & MiniDev)

- Each PC's **Streaming** tab (and the stream view) has a **Private** switch. API `POST /api/private {host, action: on|off}` runs `~/cloud/scripts/private-mode.sh <dev|minidev> <on|off>`, which calls `C:\Users\Dev\burrow-private.ps1` over `ssh dev-win` / `ssh minidev-win` and caches the state in `~/cloud/state/private-<host>` (read by `/api/overview`, no SSH on the poll).
- On: writes `C:\ProgramData\Burrow\private.on` and starts task `BurrowPrivateGuard` (at logon, interactive, highest). The guard installs low-level keyboard and mouse hooks that drop physical input but pass injected input (Moonlight, Synergy), and blanks the monitors every 60 s unless a stream is active (UDP 47998-48000).
- Off: removes the flag, unregisters the task, kills the guard process, and wakes the monitors. Off is instant; on asks for confirmation.
- `status` is on only while the guard process runs. A failed on rolls back (no flag, no task). Desk escape when SSH is down: hold Ctrl+Alt+Shift and press F12.

## Screen Sign-In & Lock (Dev & MiniDev)

- Control Center `POST /api/screen {host, action: unlock|lock}` locks or unlocks a Windows screen on demand. The live `screen` value (`locked`, `unlocked`, `starting`) comes from `host-metrics.sh` and `dev-metrics.sh`.
- Both PCs share one Windows Hello PIN, stored at `~/cloud/secrets/win-pin` (mode 600). It travels only over ssh stdin, never argv or logs. `lock` needs no PIN.
- `~/cloud/scripts/boot-signin.sh`: `unlock <host> [--dry-run]` signs in now; `lock <host> [--dry-run]` locks the signed-in session; `status <host>` prints the screen state. Hosts: `dev`, `minidev`.
- `burrow-signin.ps1 -Action unlock|lock|status` lives on both PCs (`scp burrow-signin.ps1 <host>:burrow-signin.ps1`, hosts `dev-win` / `minidev-win`). `status` prints `locked`, `unlocked`, or `starting`. `unlock` runs a one-shot SYSTEM task that starts a worker in the console session and types the PIN on the Winlogon desktop with `SendInput`, following Win11's switch from the Default desktop (lock curtain) to Winlogon (PIN box). `lock` runs a one-shot `BurrowLock` task as the signed-in user that calls `LockWorkStation`, and fails if the screen is not locked within 5 s. After a typed sign-in, `unlock` also starts the detached `BurrowOnePassword` task (`op-unlock` starts it alone): for up to 2 min a SYSTEM worker on the Default desktop waits for 1Password's `Lock Screen` window plus the Windows Hello prompt (`CredentialUIBroker`, `Windows Security`), types the same PIN once if it can focus that prompt, then sends `WM_CLOSE` to the 1Password window so the app stays in the tray. If the lock screen stays up 10 s with no Hello prompt (1Password skipped its own request on MiniDev, 2026-12-15), it clicks the lock screen's Windows Hello button through UI Automation, again at 40 s; that types nothing. It types nothing if 1Password is already unlocked or no prompt appears, and logs only outcomes to `signin.log` (a timeout names what it saw: lock screen, foreground window, buttons found).
- `burrow-display.ps1 portrait|landscape [-DryRun]` (Dev, `C:\Users\Dev\`): sets the primary display through the CCD API (`SetDisplayConfig`). `burrow-performance-setup.ps1` makes the 1440p screen primary once. It changes nothing unless exactly one portrait and one landscape display are active (Apollo's virtual display makes it skip), runs itself in the signed-in session from SSH, skips with nobody signed in, and never fails its caller. Log: `C:\ProgramData\Burrow\display.log`.
- `burrow-tray-cleanup.ps1 run|dry-run|install|uninstall` (Dev): `install` registers `BurrowTrayCleanup`, a SYSTEM task 2 min after any sign-in that force-closes NZXT CAM and the Riot Vanguard tray (`vgtray.exe`) if they open anyway. It matches full exe paths in signed-in sessions only, so `CAMService` and `vgc` (session 0) keep running. Log: `C:\ProgramData\Burrow\tray-cleanup.log`.
- `burrow-lights.ps1 off|on [-Profile test]` and `burrow-rgb-restore.ps1 install|uninstall` (Dev, Windows): turns all Dev hardware lighting off or restores it (all 7 OpenRGB controllers (RAM `ENE DRAM` via PawnIO 2.2.0, RTX 4070 Ti, X870-F board Aura, and 3 NZXT RGB & Fan controllers) set to `Direct` `#000000` via the `OpenRGB` service on `:6742`, plus NZXT Kraken Elite `VID_1E71&PID_300C` LCD brightness set to `0%` over Win32 HID while preserving orientation and saving prior brightness to `C:\ProgramData\Burrow\kraken-brightness.txt`). `on` restores OpenRGB profile `test` and the saved Kraken LCD brightness. `burrow-rgb-restore.ps1 install` registers `BurrowRgbRestore`, a SYSTEM task 1 min after boot (before sign-in) that runs `burrow-lights.ps1 on`, since Windows is Performance Mode. T3OS cannot switch the lights. On MiniDev, `dev-lights.sh on|off|status` caches the state in `~/cloud/state/lights-dev` for `POST /api/dev/lights` (Tandem **System** tab **Hardware lights** switch, classic Dev card, and Mac `Burrow.app` menu bar **Dev Lights On/Off**). Log: `C:\ProgramData\Burrow\lights.log`.
- `minidev-lights-off.ps1 install|uninstall` (MiniDev): registers `RGB Lights Off`, a SYSTEM task 1 min after boot that runs `OpenRGB.exe` as a client of the `OpenRGB` service with per-device args: DIMMs `--device 0/1 --mode "Color Shift" --color 000000,000000`, GPU `--device "GeForce" --mode off`, board `--device "B550I AORUS" --mode static --color 000000`. It replaced a `--noautoconnect --mode static` task that ran its own SMBus detection beside the service and only matched the board (GPU and DIMMs have no `Static` mode).
- Dev startup: the Riot Vanguard tray is turned off in Task Manager startup (`vgc` keeps running). NZXT CAM stays on at startup: the Kraken LCD shows its custom GIF only after the CAM app pushes it at sign-in (`CAMService` alone shows the default liquid temperature), and `BurrowTrayCleanup` closes CAM 2 min later. Roblox and the removed WarpOss build no longer have Run entries. Cleanup 2026-12-14 (log `C:\ProgramData\Burrow\cleanup.log` on each PC): Dev lost Guardian Browser, PostgreSQL 17 (default databases only), Warp and the `warp`/`warposs` URL handlers, and .NET Desktop Runtime 7.0.20 and 8.0.6. Python 3.13 stays because two venvs use it. MiniDev lost Cluely's leftovers, Discord at startup, and the Xbox overlays, Bing Search, Power Automate, Dev Home, HP Printer Control and Quick Assist Store apps.
- Live detection, no polling cost: `host-metrics.sh` reads MiniDev's Windows process list through `tasklist.exe` (LogonUI = `locked`, Explorer = `unlocked`, neither = `starting`, no answer = `null`). `dev-metrics.sh` adds one line to its existing SSH call (LogonUI process, else a signed-in user).

## Restart, Power Cut & One-Time Auto-Login (Dev & MiniDev)

<img src="assets/minidev-power.png" width="430" alt="MiniDev on Mac shows Restart and Shut down above a separate warning and Power cut button.">

- **Restart** (System tab, hold 1.2 s): `POST /api/restart {host}` -> `restart-pc.sh <host>` runs a normal Windows restart (`shutdown /r /t 0`, never forced), so an open app can block or cancel it. MiniDev stops Docker first (a failed stop aborts) and schedules a Docker start after 300 s in case the restart does not happen. Dev needs Windows SSH `:22`.
- **Shut down** (hold 1.2 s): `POST /api/shutdown {host}` -> `shutdown-pc.sh <host>` (`shutdown /s /t 5`; MiniDev stops Docker first).
- **Emergency power cut (MiniDev only)**: a Voice Monkey smart-plug cycle, separate from Restart. It skips the Windows shutdown, so database writes in progress can be lost. On the Mac and in browsers, **Power cut** (hold 1.2 s) calls `POST /api/minidev/plug` on MiniDev and shows only when `VOICEMONKEY_TOKEN` and `VOICEMONKEY_DEVICE` are set. On iPhone and iPad, the app draws its own plug button (hold 2 s, release to cancel) that calls Voice Monkey from the device with Keychain credentials, so it works while MiniDev is down. **Plug Setup** saves credentials and never fires the plug. `Burrow.app` on the Mac does the same without MiniDev: **Cut MiniDev Power…** in the menu bar and a **Cut MiniDev power** button on its offline page, both behind a confirm dialog, read the creds that `build-burrow-app` copies to `~/.config/burrow/plug.env` (mode 600).
- **One-time auto-login** (System tab, **Auto-login on next boot**): off by default; arming needs a second tap. `POST /api/auto-login {host, enabled}` -> `auto-login.sh arm|disarm <host>` records the current Windows boot time. After a new Windows boot with a locked screen, it consumes the flag and runs one `boot-signin.sh unlock`. `/api/overview` reads only the flag file (no probe).
- **Auto-login limits**: one attempt, no retry; a failed unlock still uses up the flag. A boot first seen more than 15 min late counts as missed. Dev is checked every 30 s, only while MiniDev's Control Center runs; MiniDev is checked only when its Control Center starts (about 5 min of retries). A WSL, service, or Control Center restart is not a boot, and an already unlocked screen is left as is. The PC then stays signed in at the desk until you lock it.

## Private GitHub Repo Quick-Deploy (`deploy-repo` & Control Center Deploy Tab)

- `deploy-repo <owner/repo> <subdomain> [--branch main] [--port 3000] [--project <name>] [--build-pack railpack|nixpacks|dockerfile] [--env-file <path|->] [--dry-run]`: creates a Coolify app from the installed GitHub App (`POST /api/v1/applications/private-github-app`, `instant_deploy: false`) at `https://<subdomain>.<domain>`. Redeploys automatically when the same repo already owns that subdomain; refuses (exit 1 / HTTP 409) when a different repo owns it.
- **Build pack**: `railpack` is the default (CLI and Deploy tab). Nixpacks pinned Node 22.11, which broke Tailwind v4 ESM `require()`; Railpack uses current Node LTS.
- **Write-only `.env` handling**: `--env-file` (or the Deploy tab `.env` textarea) parses `KEY=value` lines (`#` comments, `export `, quotes supported) and applies them via `PATCH /api/v1/applications/{uuid}/envs/bulk` before triggering `POST /api/v1/deploy`. Values travel on stdin or JSON body, never in argv, URLs, or error messages.
- **Fail-closed build log masking**: the Deploy tab Logs drawer shows the last 80 visible build lines when the latest deployment failed or no container logs exist; otherwise container logs plus latest build status. Hidden Coolify debug entries are dropped, `--env 'K=V'` values are masked, and every env `value` and `real_value` of 6+ chars is replaced with `***`. If env values cannot be fetched or any value is hidden/empty, logs stay hidden rather than risk exposure.
- **Full CRUD in Deploy tab**: Edit drawer loads `GET /api/coolify/{uuid}` (settings and env key names only, never values), patches only changed fields (`PATCH /api/v1/applications/{uuid}`), deletes individual env keys and preview twins (`DELETE /api/coolify/{uuid}/envs/{envUuid}`), and deletes apps with inline confirmation (`DELETE /api/v1/applications/{uuid}?delete_configurations=true&delete_volumes=true&docker_cleanup=true`).
- **Reserved subdomains**: `demo`, `www`, `mcp`, `x`, `hooks` (routed above the wildcard in `cloudflared`).
- **HTTPS loop prevention**: Apps are created with `is_force_https_enabled: false` because Cloudflare terminates public HTTPS and forwards HTTP to Traefik `:80`.

## Burrow MCP (`burrow-mcp`)

- **Transport**: Zero-dependency Node 24 TypeScript MCP Streamable HTTP server (stateless, JSON responses). `POST /mcp` accepts one JSON-RPC 2.0 message (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`). `GET`/`DELETE /mcp` return 405. Protocol versions `2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05`.
- **Security**: `Authorization: Bearer <BURROW_MCP_TOKEN>` (32+ bytes, constant-time `timingSafeEqual`; 401 otherwise). Binds `127.0.0.1:3041` (separate from Tailscale Serve `:3040` to avoid WSL2 mirrored-network port clashes at boot). Enforces browser `Origin` allowlist (403 otherwise). Reads only `BURROW_MCP_TOKEN` and non-secret `BURROW_*` host keys from `.env`. `/health` is the only route without a token.
- **Allowlisted tools (10)**: `burrow_status`, `wake_dev`, `dev_mode` (`performance|work`; restarts Dev only with `confirm: true`, else says what would end), `minidev_mode` (`work|performance`), `dev_apollo` (`status|start|stop`), `end_stream` (`dev|minidev`), `deploy_repo` (`list|check|deploy`, owner-scoped, reserved subdomains blocked), `ci` (burrow-ci `status|jobs|logs|scan|enable`; `enable` pushes only with `confirm: true`), `containers` (`list`, `logs` capped at 200 lines with ANSI stripped), `backup` (`status`, `run` via transient `systemd-run --user` unit and gated on Dev T3OS `:22`).
- **Client config**:
  ```json
  {
    "mcpServers": {
      "burrow": {
        "type": "http",
        "url": "https://mcp.example.com/mcp",
        "headers": { "Authorization": "Bearer ${BURROW_MCP_TOKEN}" }
      }
    }
  }
  ```
- **Deploy & tests**: `mcp-server/deploy.sh` runs all `node --test` assertions, syncs to `~/cloud/burrow-mcp`, restarts `burrow-mcp.service`, waits for `/health`, and configures Tailscale Serve `:3040`.

## burrow-ci (self-hosted GitHub Actions for every repo)

- **Use it**: any workflow job with `runs-on: [self-hosted, burrow]`, in any public or private repo of the owner. No per-repo setup: the `burrow-ci` GitHub App is installed on all repositories, so a new repo works on its first push. Self-hosted jobs use no GitHub Actions minutes.
- **Flow**: GitHub sends `workflow_job` webhooks to `https://hooks.<domain>/webhook` (cloudflared -> `127.0.0.1:3044`, `X-Hub-Signature-256` HMAC checked). For a queued job whose labels are all in `self-hosted, Linux, X64, burrow`, the dispatcher asks GitHub for a one-time JIT runner config for that repo (`POST /repos/{repo}/actions/runners/generate-jitconfig`) and starts one `docker run --rm` container that runs one `burrow` job of that repo (GitHub picks which one, not always the job that triggered it) and is deleted after it. A sweep every 10 min picks up jobs whose webhook was missed. Max 2 jobs at once (`BURROW_CI_MAX_JOBS`); later jobs wait in order. A runner with no job is stopped after 15 min (60 min while its repo still has a queued job), only when GitHub answers that it is not busy; with no clear answer it stays until the 6 h cap. Runner ids and states survive a dispatcher restart. A replayed webhook body is dropped (last 1000, in memory).
- **Job container jail**: user `runner` (uid 1001, no sudo), hostname `runner`, runner name `burrow-<random>`, all capabilities dropped, `no-new-privileges`, 4096 pids, 3g RAM without swap, 6 CPUs, no Docker socket, no host mounts. Network `burrow-ci` (bridge `burrow-ci0`, no inter-container traffic, IPv4 only, DNS 1.1.1.1, no host search domains). `burrow-ci-firewall.service` (root, reapplied on every Docker start) rejects everything from `burrow-ci0` to this host (INPUT) and to private, Tailscale/CGNAT `100.64.0.0/10`, link-local/metadata, loopback, multicast and reserved ranges (DOCKER-USER). Public internet only.
- **Fail closed**: before jobs start (and every 10 min), a probe container on the same network must fail to reach a canary port on every host IPv4 and real service ports of other containers, and must reach `1.1.1.1:443`. Otherwise no job starts (`burrow-ci status` shows the leak).
- **Public repos**: the dispatcher sets and re-checks the fork PR policy `all_external_contributors` (`PUT /repos/{repo}/actions/permissions/fork-pr-contributor-approval`) on every public repo, on install, repo creation and visibility change, every 6 h, and before each public-repo job. Outside contributors' fork PRs wait for the owner's approval.
- **No shared cache**: job containers mount no volume. Package-manager caches (npm, pnpm, yarn, pip, Go, corepack) and the work dir live in the container and go with it, so no job can leave code for a later job. For faster installs, use `actions/setup-node` with `cache: npm` (or `actions/cache`): GitHub scopes those caches by branch, so a PR cannot write a cache that `main` reads. Every job write counts against the 15 GB disk cap, checked every 15 s; past it the job is stopped (`BURROW_CI_JOB_DISK_GB`).
- **Image** (`burrow-ci-runner:latest`, ~2.3 GB): Ubuntu 24.04, actions/runner, Node 24 (default) and 22 in `/opt/hostedtoolcache` (`actions/setup-node` finds them offline), npm, pnpm and yarn via corepack, Python 3, git, git-lfs, gh, build-essential. Rebuilt Saturdays 03:30 by `burrow-ci-build.timer` (before Sunday's image prune) and on demand when missing. Not supported: `services:`, `container:` and Docker-based actions (no Docker), `sudo apt-get`.
- **CLI** (`~/.local/bin/burrow-ci`, also the Burrow MCP `ci` tool): `status`, `jobs [n]`, `logs <runner|job id> [--github]`, `scan` (which repos have workflows and what would move), `enable <repo>` (diff only; `--yes` pushes a branch and opens a PR), `setup` (one-time App creation link), `policy`, `selftest`, `build`. Add `--json` for machine output.
- **Files**: App credentials `~/cloud/secrets/burrow-ci-app.json` (600, written once by the setup callback); state, history and runner logs (kept 14 days) in `~/cloud/state/burrow-ci/`.
- **Deploy & tests**: `burrow-ci/deploy.sh` runs the `node --test` suite, installs the firewall first, syncs to `~/cloud/burrow-ci`, builds the image if missing, (re)starts the units, adds the tunnel route above the wildcard (backup + `cloudflared tunnel ingress validate` before the restart), and waits for `/health` locally and through the tunnel.

## X MCP (`x-mcp`)

- **Why separate**: posts are untrusted text (prompt injection), so X tools never share a process with `burrow-mcp`'s `dev_mode` or `deploy_repo`. Same zero-dependency transport (copied from `mcp-server/src/mcp.ts`), its own token `X_MCP_TOKEN`.
- **Tools (9)**: `search_recent`, `get_tweet`, `get_user`, `get_user_tweets`, `get_home_timeline`, `get_bookmarks`, `post_tweet`, `delete_tweet` (`destructiveHint`), `spend_report` (free, local). Reads carry `readOnlyHint`. No expansions, lean fields.
- **Spend guard** (`x-mcp/src/guard.ts`): rates from the X pay-per-use pricing page in one `RATES` object (post read $0.005, user read $0.010, owned read $0.001, post $0.015, post with URL $0.20, delete counted at $0.010). Before each request it reserves the worst case (`max_results` x rate) in SQLite and refuses past a cap; after it, it settles the real count. Caps in `.env`: `X_DAILY_READ_CAP_USD` (1.00), `X_DAILY_POST_CAP` (10 posts + deletes), `X_TOTAL_CAP_USD` (90, lifetime), `X_MAX_RESULTS_DEFAULT` (10), `X_MAX_RESULTS_HARD` (25). Days reset at 00:00 UTC. `post_tweet` refuses links and bare domains unless `allow_url: true`.
- **X auth**: OAuth 2.0 Authorization Code + PKCE (bookmarks need it; OAuth 1.0a token exchange does not grant `bookmark.read`). Scopes `tweet.read tweet.write users.read bookmark.read offline.access`. Login: `cd ~/cloud/x-mcp && npm run login` prints the authorize URL; X redirects to `https://x.<domain>/x/callback`. Tokens in `~/cloud/x-mcp/tokens.json` (mode 600), refreshed single-flight and written atomically. Ledger: `~/cloud/x-mcp/ledger.db`.
- **Client config**: claude.ai, Duet, Desktop and mobile: Settings > Connectors > custom, URL `https://x.example.com/mcp`, header `Authorization: Bearer <X_MCP_TOKEN>`. Claude Code: `{"type": "http", "url": "https://x.example.com/mcp", "headers": {"Authorization": "Bearer ${X_MCP_TOKEN}"}}`.
- **Deploy & tests**: `x-mcp/deploy.sh` runs the `node --test` suite (31 tests), requires `X_MCP_TOKEN` and warns when `X_CLIENT_ID` is missing in `.env` (never writes or prints it; the server reads `.env` only at start, so rerun it after adding X keys), syncs `src/` to `~/cloud/x-mcp`, restarts `x-mcp.service`, and waits for `/health`.

## iPhone & iPad Control MCP (MacBook Pro)

- **Host**: `iphone-control` on the MacBook Pro (`brew install derrors/tap/iphone-control`), viewer listening on `127.0.0.1:8201` (`IPHONE_CONTROL_VIEWER_PORT=8201`, TLS on, `IPHONE_CONTROL_VIEWER_LAN=1`). Tailscale Serve exposes `:8200 -> https+insecure://127.0.0.1:8201` at `https://macbook-pro.tailnet.ts.net:8200/mcp` with a live 60 fps viewer (Tailscale-only).
- **Security**: Bearer token seeded mode 600 at `~/.config/burrow/iphone-token`. It is never in the repo or in `sync-pcs`.
- **Clients**: `~/.claude/hooks/iphone-mcp-setup.sh` (synced by `sync-pcs`) registers it for Claude Code, Codex, and Antigravity (including T3 Code Antigravity provider dirs).
- **Devices**: Native iOS/iPadOS 27+ control over Wi-Fi, after a one-time USB `iphone-control wifi on` per device. `IPHONE_CONTROL_DEV_TOOLS` and auto-unlock are off by default.

## Systemd Units & Timers (MiniDev)

- `cloudflared-minidev.service`: 24/7 Cloudflare Tunnel (`/etc/cloudflared/config.yml`).
- `home-control-center.service`: Next.js 16 Control Center on `127.0.0.1:3030` (`MemoryMax=512M`, `EnvironmentFile=~/cloud/.env`).
- `burrow-mcp.service` (user unit, `Linger=yes`): Burrow MCP server on `127.0.0.1:3041` (`MemoryMax=128M`).
- `x-mcp.service` (user unit): X MCP server on `127.0.0.1:3043` (`MemoryMax=128M`, `UMask=0077`).
- `burrow-ci.service` (user unit): CI dispatcher on `127.0.0.1:3044` (`MemoryMax=256M`, `UMask=0077`); `burrow-ci-build.timer` (user) rebuilds the runner image Saturdays 03:30; `burrow-ci-firewall.service` (system, `PartOf=docker.service`) jails the job network.
- Non-Burrow user units `capy-dock.service` and `t3code.service` (`:3773`).
- `home-cloud-cleanup.timer`: Sundays at `04:00`, prunes unused Docker images and build cache older than 7 days (never touches volumes or running containers).
- `home-cloud-health.timer`: Every 15 minutes, checks Windows `/mnt/c` usage (>=85%) and `cloudflared-minidev` status (in Performance Mode only the tunnel check is skipped; the disk check still runs), sending rate-limited `ntfy` alerts (max once per 12 h) and optional `HEALTHCHECKS_PING_URL` heartbeat.

## Tailscale Serve Ports (MiniDev)

- `:443` -> `http://127.0.0.1:3030` (Control Center PWA)
- `:3040` -> `http://127.0.0.1:3041` (Burrow MCP)
- `:3050` -> `http://127.0.0.1:3051` (Moonlight Web Stream, password login)
- `:3100` -> `http://127.0.0.1:3098` (configured in Serve; backend runs on demand)
- **Important**: Never run `tailscale serve reset` on MiniDev; remove individual ports with `tailscale serve --https=<port> off`. WSL2 cannot curl its own Tailscale Serve ports locally; test Serve URLs from MacBook or phone.

## Backups, Disk Hygiene & Multi-Agent Config Sync

- **Daily restic backups both ways**: `minidev-backup.timer` (systemd user unit, hourly at `:15`, `Persistent=true`) starts `minidev-backup.service`, which runs `backup-minidev.sh --auto` and then `backup-dev-t3os.sh --auto`. `backup-minidev.sh` skips with exit 2 when Dev T3OS `:22` is closed, MiniDev is in Performance Mode, or its lock is held; `backup-dev-t3os.sh` skips with exit 2 when Dev is off or in Windows or its lock is held. `SuccessExitStatus=2` keeps those skips clean. `backup-minidev` on the MacBook starts the MiniDev -> Dev run by hand.
  - **MiniDev -> Dev T3OS (`backup-minidev.sh`)**: one successful backup a day from 03:00, retried hourly until it works. `~/cloud`, Coolify `.env`, SSH keys and backups, `pg_dumpall` of `home-postgres` and `coolify-db`, a `mysqldump` of Cap's database, and Cap's MinIO volume `cap_cap-minio-data`. Cap stays up. Excludes logs, `node_modules`, `.next`, and `.minio.sys/tmp`. AES-256 encrypted over SFTP (`dev-t3os`) to `/home/dev/backups/restic-minidev` on Dev T3OS; 14 daily + 4 weekly snapshots. The run uses the lowest CPU and IO priority and stops overlapping runs with a lock. **Limit**: MinIO files are copied live, after the database dump; an upload replaced or deleted during the copy can be incomplete in that one snapshot.
  - **Dev T3OS -> MiniDev (`backup-dev-t3os.sh`)**: MiniDev pulls one tar stream over SSH (`dev-t3os`) into `~/backups/restic-dev`, so Dev holds no key or password. Excludes caches, toolchains, worktrees, `node_modules`, build output, `~/backups`, Capy drive/artifacts, and sockets. Before the tar, each non-empty `~/.t3/userdata/**/*.sqlite` is copied cleanly to `~/.local/state/backup-sqlite` with the SQLite backup API. The snapshot starts tagged `unchecked`; only a full read sets `full` (7 daily + 4 weekly, pruned). A broken read exits 1, leaves the snapshot `unchecked`, and leaves the last-ok file unchanged. With `--auto`, skips with `not due` (exit 0) when the last good backup is under 20 hours old.
  - **Status**: the last line of `~/cloud/logs/backup.log` is the last real MiniDev -> Dev result (`backup OK: N snapshots in ...`, or `backup FAILED ... last OK: <time>`), and `~/cloud/state/backup-last-ok` holds its last success. `~/cloud/state/backup-dev-last-ok` holds the last Dev -> MiniDev success; its output is in `journalctl --user -u minidev-backup`. Timer skips are only in the journal.
  - **Install** (needs `Linger=yes`, passwordless `sudo`, `restic`, `jq`, `nc`, `flock`, and `RESTIC_PASSWORD` in `~/cloud/.env`): copy `backup-minidev.sh` and `backup-dev-t3os.sh` to `~/cloud/scripts/` (`chmod 755`), copy `minidev-backup.{service,timer}` to `~/.config/systemd/user/`, then `systemctl --user daemon-reload && systemctl --user enable --now minidev-backup.timer`. MiniDev's `~/.ssh/config` needs the `dev-t3os` alias (`BURROW_DEV_T3OS_HOST`, default `dev-t3os.tailnet.ts.net`) with key `~/.ssh/id_ed25519_backup` and `known_hosts`.
  - **Test**: `scripts/minidev/test/backup.sh` runs `backup-minidev.sh`, the timer and the restore below in a throwaway container (needs Docker with `--privileged`), then the fake ssh/restic cases for `backup-dev-t3os.sh`. `scripts/minidev/test/backup-dev.sh` runs those fake cases alone (no Docker, no real Dev or restic).

- **Disk hygiene (`ext4.vhdx` compaction)**: Deleting files inside WSL2 does not shrink `ext4.vhdx` on Windows `C:`. After pruning large caches (for example, Rust `target/` dirs across `~/.capy` and `~/.t3` worktrees), run `sudo fstrim -v /`, stop Docker cleanly, run `wsl --shutdown`, and compact `ext4.vhdx` with Windows `diskpart` (`attach vdisk readonly` -> `compact vdisk` -> `detach vdisk`). Stale WSL2 `swap.vhdx` folders and `wsl-crashes` dumps also accumulate in `C:\Users\<user>\AppData\Local\Temp\`.
- **Config sync (`sync-pcs`)**: MacBook `launchd` job syncs agent instructions, skills, hooks, MCP configs, and CLI versions to MiniDev and Dev every hour and on file changes. Checks Dev `:2222` first so background sync never wakes Dev WSL2 during Performance Mode.

### Restore from backup

#### MiniDev -> Dev T3OS (restore MiniDev)

Run on MiniDev with Dev in Work Mode (T3OS). On a rebuilt MiniDev, first restore the `dev-t3os` SSH alias and key (`~/.ssh/id_ed25519_backup`), and take `RESTIC_PASSWORD` from the MacBook copy (`~/.config/home-cloud/restic-password.txt`).

1. Stop the timer, so a half restored state is not backed up: `systemctl --user stop minidev-backup.timer`.
2. Restore a snapshot to a staging folder. It contains secrets, so delete it when you finish.

   ```bash
   set -a; . ~/cloud/.env; set +a   # rebuilt machine: set RESTIC_PASSWORD by hand
   r() { sudo restic -r sftp:dev-t3os:/home/dev/backups/restic-minidev --password-file /dev/stdin -o "sftp.command=ssh -F $HOME/.ssh/config -i $HOME/.ssh/id_ed25519_backup -o UserKnownHostsFile=$HOME/.ssh/known_hosts -o BatchMode=yes dev-t3os -s sftp" "$@" <<< "$RESTIC_PASSWORD"; }
   r snapshots
   R=/var/tmp/restore
   r restore latest --target $R   # or a snapshot ID
   ```

3. Copy back only what you lost. Files sit under `$R` at their original path.

   ```bash
   sudo rsync -a $R$HOME/cloud/ ~/cloud/              # compose files, .env files, dumps
   sudo rsync -a $R/data/coolify/ /data/coolify/      # Coolify .env (APP_KEY), SSH keys, backups
   ```

4. Cap (down until the last command). This replaces the current database and uploads.

   ```bash
   cd ~/cloud/cap
   docker compose stop
   docker compose create        # makes the volumes on a rebuilt machine
   sudo rsync -a --delete $R/var/lib/docker/volumes/cap_cap-minio-data/_data/ "$(docker volume inspect -f '{{.Mountpoint}}' cap_cap-minio-data)/"
   docker compose start mysql
   until docker exec cap-mysql-1 sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqladmin -uroot -h127.0.0.1 ping'; do sleep 2; done
   sudo cat $R$HOME/cloud/backups/cap-mysql.sql | docker exec -i cap-mysql-1 sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot'
   docker compose up -d
   ```

5. Postgres: load a dump into an **empty** server (new volume). The message `role "postgres" already exists` is normal.

   ```bash
   sudo cat $R$HOME/cloud/backups/home-postgres.sql | docker exec -i home-postgres psql -U postgres
   sudo cat $R$HOME/cloud/backups/coolify-db.sql | docker exec -i coolify-db psql -U coolify -d postgres   # DB_USERNAME from Coolify .env
   ```

6. Check Cap plays a recording, then `sudo rm -rf $R` and `systemctl --user start minidev-backup.timer`.

#### Dev T3OS -> MiniDev (restore Dev)

Run on MiniDev. The snapshot is one tar stream of `home/dev`, `etc`, `usr/local`, and `root` from Dev T3OS; caches, toolchains, worktrees, `node_modules`, build output, `~/backups`, and Capy drive/artifacts are not in it.

1. Extract a snapshot to a staging folder. It contains secrets, so delete it when you finish.

   ```bash
   set -a; . ~/cloud/.env; set +a
   export RESTIC_REPOSITORY=$HOME/backups/restic-dev
   restic snapshots
   D=/var/tmp/restore-dev
   mkdir -p $D
   restic dump latest /dev-t3os.tar | tar x -C $D   # or a snapshot ID
   ```

2. Copy back only what you lost to Dev T3OS over SSH (`dev-t3os`), for example:

   ```bash
   tar -C $D -cf - home/dev | ssh dev-t3os 'tar -C / -xf -'
   tar -C $D -cf - usr/local | ssh dev-t3os 'sudo tar -C / -xf -'
   ```

   For a full rebuild, boot T3OS, make sure `ssh dev-t3os` works, and stream the tar into `/` (this overwrites `/etc`, `/usr/local`, `/root`, and `/home/dev`; review the staging copy first):

   ```bash
   restic dump latest /dev-t3os.tar | ssh dev-t3os 'sudo tar x -C /'
   ```

3. SQLite files in `~/.t3/userdata` were copied cleanly to `~/.local/state/backup-sqlite` before the tar (file names replace `/` with `_`). If a live SQLite file was mid-write, restore the clean copy from there.

4. Delete the staging folder: `sudo rm -rf $D`.
