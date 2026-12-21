# Burrow Build History & Hard-Won Gotchas

## TL;DR
- Burrow evolved from an initial two-PC WSL2 coding cloud into a full self-hosted platform across MiniDev, Dev, and MacBook with a Next.js 16 Control Center PWA, native Swift `Burrow.app`, zero-dependency `burrow-mcp` server, and CI guardrails.
- Every major component from Batch 1 through Batch 4B, Tandem, `x-mcp`, Dust 3D, and Nemotron decision model is deployed and verified live.
- Explicitly cut items (kept out on purpose to minimize surface area and RAM): Jellyfin, self-hosted GitHub Actions runner, Syncthing, TypeWhisper, Diun push alerts, Colima, and Sunshine on MacBook. (ComfyUI was later added on demand for Dust 3D only, and password-protected Moonlight Web Stream v3.0.2 replaced the old `:3032` container for Tandem/iOS.)
- Key architectural lessons and resolved bugs are recorded below so future changes never repeat them.

---

## Build Timeline

1. **Foundation (Unattended 2-Node WSL2 Cloud)**
   - Pivoted from a dedicated SBC to existing desktop hardware (`Dev` + `MiniDev`).
   - Built unattended boot (`S4U` scheduled tasks, `sshd`, Tailscale, WSL2 Ubuntu 24.04 with `networkingMode=mirrored`, Docker Engine + NVIDIA Container Toolkit).
   - Installed Coolify v4 + WSL2 `:2222` `ssh.socket` + 24/7 Cloudflare Tunnel, `devport`, Gaming/Coding Mode scripts, `sync-pcs`, and Synergy Ethernet LAN pinning.
2. **Batch 1 & 2 (Mac CLI + Sandboxes + Ops Timers)**
   - Replaced Docker Desktop with standalone Mac Docker CLI + Compose contexts (`minidev` default, `dev` on demand), `demo` reverse SSH tunnel, `wake-dev`, and `wake-minidev`.
   - Deployed SearXNG, Browserless v2 Chromium, on-demand XFCE Webtop behind Tailscale Serve HTTPS `:3021` (all three removed 2026-12-21, unused), plus weekly Docker cleanup and 15-min `ntfy` health alert timers.
3. **Batch 3 (Shared Data Hub + GPU + Backups)**
   - Deployed Postgres 17 + pgvector, Redis 7, Silo S3 (`pgsty/silo`), Mailpit, n8n (Redis, Silo S3, Mailpit, and n8n removed 2026-12-21, unused), Ollama GPU embeddings, LiteLLM gateway (Ollama and LiteLLM removed 2026-12-21, unused), and manual AES-256 `restic` SFTP backups (`backup-minidev`).
4. **Batch 4 (Control Center + Native Streaming + `Burrow.app` + `burrow-mcp`)**
   - Built 6-theme Next.js 16 Control Center PWA on host systemd after removing `tecnativa/docker-socket-proxy` for stronger command isolation.
   - Configured Dev zero-idle (`ApolloService` Manual, trigger-less WSL task, Gaming Mode stops Apollo + WSL2) and solved S5 Wake-on-LAN across WSL2 mirrored networking.
   - Replaced letterboxed Moonlight Web (`:3032`) with native Moonlight fullscreen via `burrow-stream` (`HEVC RExt 4:4:4`, 120 Hz, SudoVDA native Retina sizing) and built native Swift `/Applications/Burrow.app`.
   - Added Coolify GitHub App quick-deploy (`deploy-repo` + Deploy tab repo picker, write-only `.env` vars, edit/delete CRUD, fail-closed log masking).
   - Shipped zero-dependency Node 24 TypeScript `burrow-mcp` Streamable HTTP server (now 11 allowlisted tools and 19 unit tests) and isolated `x-mcp` (9 tools, SQLite spend ledger, 31 unit tests).
   - Added GitHub Actions CI (`ci.yml` + `react-doctor`), zero-dependency `.githooks/pre-commit`, boot-time `:3041` MCP bind fix, and `Burrow.app` v1.2 offline/502 retry backoff + 10 s load timeout + emergency plug cut.
5. **Tandem, Mobile, On-Demand AI & Power Controls**
   - Shipped Tandem UI (`/tandem`), Burrow iOS/iPadOS app v1.1, password-protected `moonlight-web-stream:v3.0.2` (`:3050`), Private Mode, screen lock/unlock + 1Password unlock, one-time auto-login, Restart/Shut down, Voice Monkey plug cut, Cap (`cap.<domain>`), Dust 3D on Dev ComfyUI (`:8188`), and Nemotron 3.5 Decision 8B (`/v1/systemone`).
   - Updated MiniDev RGB off task to use the `OpenRGB` service (`minidev-lights-off.ps1`) so GPU, RAM DIMMs, and board all stay dark after boot.

---

## Explicitly Cut Items

- Jellyfin
- Self-hosted GitHub Actions runner
- Syncthing
- TypeWhisper
- Diun container update push alerts
- Colima on MacBook (replaced by standalone Docker CLI targeting MiniDev)
- Sunshine on MacBook
- Unauthenticated Moonlight Web (`:3032`; replaced by password-protected `moonlight-web-stream:v3.0.2` on Serve `:3050`)

---

## Hard-Won Gotchas & Fixes

1. **WSL2 mirrored-network WoL broadcast drop**: Sending WoL from inside MiniDev WSL2 can drop broadcasts; `wake-dev.sh` binds Windows PowerShell `UdpClient` directly to MiniDev's physical LAN NIC.
2. **ASUS X870-F + Intel I226-V S5 WoL**: Requires BIOS `ErP Ready = Disabled`, `Power On By PCI-E = Enabled`, Windows `HiberbootEnabled = 0`, `Wake On Magic Packet From S5 = Enabled`, and `Energy Efficient Ethernet = Off`.
3. **`sync-pcs` waking Dev WSL2 during Gaming Mode**: Fixed by checking Dev `:2222` before targeting Dev and skipping when closed.
4. **Apollo apps opening on physical monitor**: Fixed with `dd_configuration_option = ensure_only_display` + `headless_mode = enabled` in `C:\Program Files\Apollo\config\sunshine.conf`.
5. **WSL2 mirrored-network port clash on boot (`burrow-mcp`)**: Tailscale Serve `:3040` on Windows shares the port space with WSL2; moving `burrow-mcp` to `127.0.0.1:3041` eliminated boot clashes.
6. **Coolify proxy `:443` clash**: On WSL2 mirrored networking, `:443` is already bound; removing `443` mappings in Coolify lets Traefik serve `*.<domain>` cleanly on `:80` behind Cloudflare Tunnel (`is_force_https_enabled: false` prevents redirect loops).
7. **MinIO archived in 2026**: Replaced with `pgsty/silo:latest` (drop-in S3 API + console). Silo removed 2026-12-21 (empty, unused).
8. **Nixpacks + Tailwind v4 ESM bug**: Nixpacks pinned Node 22.11, breaking Tailwind v4 ESM `require()`; switched default build pack to `railpack`.
9. **LiteLLM OOM at 512m** (LiteLLM removed 2026-12-21): Needed `1.5g` cap (~1.2 GB steady in single-worker mode) and `dangerously_permit_weak_or_unset_master_key: true` for keyless private tailnet use.
10. **Coolify API token pipe (`|`)**: Breaks unquoted `.env` sourcing; store `COOLIFY_API_TOKEN` single-quoted in `~/cloud/.env`.
11. **Agent CLIs on WSL2**: Use user-space standalone installs (`~/.local/bin`) instead of `npm install -g` under root-owned `/usr`, which breaks self-updates with `EACCES`.
12. **Root `.gitignore` `logs/` hid API routes**: Matched `control-center/app/api/*/logs/route.ts`; anchored to `/logs/`.
13. **Fresh-checkout typecheck**: `tsc --noEmit` alone fails on generated Next.js route types; `typecheck` runs `next typegen && tsc --noEmit`.
14. **WSL2 cannot curl its own Tailscale Serve ports**: `host-metrics.sh` reads `tailscaleCertExpiry` directly from Windows' Tailscale cert store under `/mnt/c/ProgramData/Tailscale/certs/`.
15. **MiniDev `emergency_ro` from `ext4.vhdx` filling Windows `C:` (2026-12-21)**: Rust `target/` caches across 25 worktrees (`~/.capy`, `~/.t3`, `~/dairi-wt`) reached 238.2 GB, inflating `ext4.vhdx` to 360.66 GB while 3 orphaned `swap.vhdx` folders (~12.9 GB) and `wsl-crashes` dumps (1.43 GB) piled up in `AppData\Local\Temp`. Windows `C:` dropped to 31.56 MB free, causing `/dev/sdd` to offline on write and remount `emergency_ro` (`Input/output error`, SSH `:2222` resetting on kex, `502`/`530` publicly). Fix: clean stale temp files, `wsl --shutdown`, reboot WSL2, delete verified Cargo `target/` dirs (`CACHEDIR.TAG` + sibling `Cargo.toml`), `sudo fstrim -v /`, stop Docker cleanly, `wsl --shutdown`, then `diskpart` `compact vdisk` (`ext4.vhdx` -> 102.31 GB, `C:` -> 280.65 GB free). Also noted `weston` (WSLg) occasionally segfaulting in `rdp-backend.so` and dropping dumps into `Temp\wsl-crashes`.
