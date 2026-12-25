# Burrow Machines & Hardware

## TL;DR
- **MacBook Pro**: daily driver running standalone Docker CLI (default context `minidev`), Moonlight 6.2.0, `/Applications/Burrow.app`, and `sync-pcs`.
- **MiniDev**: always-on 24/7 server (`minidev.tailnet.ts.net`), Gigabyte B550I AORUS PRO AX, Ryzen 9 5900X, 10 GB WSL2 RAM, RTX 3060 Ti 8 GB.
- **Dev**: on-demand heavy compute and gaming desktop (`dev.tailnet.ts.net`), ASUS ROG STRIX X870-F GAMING WIFI, Ryzen 7 9800X3D (8C/16T), 32 GB RAM (25 GB to WSL2), RTX 4070 Ti 12 GB, 1.9 TB `D:` drive. Optionally serves an OpenAI-compatible `llama.cpp` GPU server on `:8081` in Work Mode (Qwen and the Nemotron decision model, one at a time).
- **Wake-on-LAN works both ways**: `wake-dev` cold-boots Dev from MiniDev's Windows Ethernet NIC; `wake-minidev` wakes MiniDev from Dev Windows `:22` (plus a smart plug + BIOS `AC BACK = Always On` if both PCs are off).
- **MiniDev boots unattended**: `sshd`, Tailscale, WSL2 Ubuntu 24.04 (`networkingMode=mirrored`), Docker + NVIDIA GPU passthrough, and background agent services start before Windows login.
- **Dev boots into Work Mode**: `sshd`, `Tailscale`, `Synergy Core Daemon`, and WSL2 (boot trigger on `T3Code-WSL-Autostart`, no sign-in needed) start. `ApolloService` starts on demand. Switch to Performance Mode for zero idle.

---

## Machine Matrix

Replace the example hostnames, IPs, and MAC addresses in `.env.example` with your own values in `~/cloud/.env` (MiniDev) and `~/.config/burrow/config.env` (MacBook).

| Field | MacBook Pro | MiniDev | Dev (Main PC) |
|---|---|---|---|
| Motherboard | Apple Silicon | Gigabyte `B550I AORUS PRO AX` | ASUS `ROG STRIX X870-F GAMING WIFI` |
| CPU / WSL2 Threads | Apple Silicon | Ryzen 9 5900X (18 threads) | Ryzen 7 9800X3D (14 of 16 threads) |
| WSL2 RAM / GPU | Unified | 10 GB / RTX 3060 Ti 8 GB | 25 GB + 8 GB swap / RTX 4070 Ti 12 GB |
| Example LAN IP / MAC | `192.168.1.30` | `192.168.1.10` / `AA:BB:CC:DD:EE:01` | `192.168.1.20` / `AA:BB:CC:DD:EE:02` (Intel I226-V 2.5GbE) |
| Example Tailscale DNS | `macbook.tailnet.ts.net` | `minidev.tailnet.ts.net` | `dev.tailnet.ts.net` |
| Repo Checkout | `~/code/burrow` | `~/code/burrow` | `~/code/burrow` |

---

## SSH Aliases & Keys

- **MacBook `~/.ssh/config` aliases**:
  - `MiniDev`: `minidev` (LAN Win `:22`), `minidev-wsl`, `minidev-ts` (Tailscale Win `:22`), `minidev-ts-wsl`, `minidev-docker` (Tailscale WSL2 `:2222`, key-only).
  - `Dev`: `mainpc` (LAN Win `:22`), `mainpc-wsl`, `mainpc-ts` (Tailscale Win `:22`), `mainpc-ts-wsl`, `dev-docker` (Tailscale WSL2 `:2222`, key-only).
- **MiniDev `~/.ssh/config` aliases**:
  - `dev-win`: Dev Windows `:22` (dedicated key `~/.ssh/id_ed25519_backup`, safe in Performance Mode).
  - `dev-d`: Dev WSL2 `:2222` (same key, Work Mode only, used by `restic` and `swap-stack.sh`).
  - `minidev-win`: MiniDev Windows `:22` (`127.0.0.1`, same key, optional elevated bridge so `minidev-mode.sh` can stop/start `ApolloService`).
- **Auth policy**: key-only SSH on both WSL2 `:2222` hosts; password login is disabled.
- **SSH gotcha**: aliases that use `RemoteCommand` to enter WSL cannot accept an inline command argument. Use `ssh minidev-docker '<cmd>'` / `ssh dev-docker '<cmd>'` (direct WSL2 `sshd` on `:2222`) or heredocs.

## Wake-on-LAN & BIOS Settings

- **Dev (`ROG STRIX X870-F GAMING WIFI`, verified S5 cold boot)**:
  - BIOS `Advanced -> APM Configuration`: `ErP Ready = Disabled`, `Power On By PCI-E = Enabled`.
  - Windows Intel I226-V: `Wake on Magic Packet = Enabled`, `Wake On Magic Packet From S5 = Enabled`, `Energy Efficient Ethernet = Off`, `HiberbootEnabled = 0` (Fast Startup disabled).
  - Sender: `scripts/minidev/wake-dev.sh` runs Windows PowerShell bound to MiniDev's physical LAN NIC and sends 102-byte magic packets to `<broadcast>:9`, `255.255.255.255:9`, and `<broadcast>:7` (avoids WSL2 mirrored-network broadcast drops). AM5 cold boot can exceed 60 s, so `wake-dev` waits up to 90 s (the Mac `wake-dev` 150 s: a measured S5 wake took 92 s to Windows SSH). The Mac `wake-dev` retries reaching MiniDev for 60 s, over Tailscale and then the LAN address (`BURROW_MINIDEV_LAN`, else the `minidev` ssh alias), so a click during MiniDev boot or a Tailscale outage still sends the packet.
- **MiniDev (`B550I AORUS PRO AX`)**:
  - BIOS `AC BACK = Always On`, plugged into a smart plug for hard cold-boot recovery if both PCs are off.
  - `wake-minidev` sends WoL from Dev Windows `:22` (safe in Performance Mode).

## Windows Services, Tasks & Hardware Notes

- **Dev Windows services**:
  - `sshd` (`Automatic`), `Tailscale` (`Automatic`), `Synergy Core Daemon` (`Automatic`), `ApolloService` (`Manual`, stopped at boot; started by `dev-apollo.sh start` and stopped by `dev-apollo.sh stop` or Performance Mode).
  - Scheduled task: `T3Code-WSL-Autostart` (S4U, Highest, **At startup** trigger since 2026-12-09, kept Enabled). Also started by `t3-work-mode.ps1` (`Start-ScheduledTask`). `t3-performance-mode.ps1` stops it, stops `ApolloService`, and runs `wsl --shutdown`.
- **MiniDev headless ergonomics**:
  - WSL2 boot order: `T3Code-WSL-Autostart` (At startup and At logon triggers) runs `C:\ProgramData\wsl-autostart.ps1` (`scripts/windows/wsl-autostart.ps1`), which waits up to 45 s for `ApolloService` to listen on `:47989` and `:48010` before starting WSL2 so mirrored networking's 4,096-port ephemeral block cannot collide with Apollo.
  - RGB off: OpenRGB + PawnIO. The OpenRGB service (LocalSystem, SDK `:6742`) owns the hardware. GPU set to `Off` and saved to the card's firmware; both Corsair Vengeance RGB Pro DIMMs set to `Color Shift` with two black colors (auto-saves to the DIMMs); board D_LED ARGB zone resized to 100 so the header gets data. The SYSTEM task `RGB Lights Off` (registered by `scripts/windows/minidev-lights-off.ps1`; its action runs `OpenRGB.exe` directly) reapplies all three through the service 1 min after boot (board Static black has no save). Set 2026-12-17.
- **Dev `.wslconfig`**:
  - `memory=25GB`, `processors=14`, `swap=8GB`, `networkingMode=mirrored`, `vmIdleTimeout=-1`, `autoMemoryReclaim=gradual`. MiniDev stays at 10 GB.
- **Synergy 3**:
  - Both PCs pinned to Ethernet LAN with local user permissions granted on `C:\ProgramData\Synergy` via `icacls` so non-SYSTEM `synergy-service.exe` can follow primary switches.
- **Firewall rules on both PCs**:
  - `Dev Ports (Tailscale + LAN)`: inbound TCP strictly from `100.64.0.0/10` and `192.168.0.0/16`.
  - `Apollo Streaming (Tailscale + LAN)`: TCP `47984,47989,47990,48010` and UDP `47998-48000,48002,48010` from Tailscale + LAN only (`scripts/windows/apollo-configure.ps1` strips the installer's open rules).
