# iPhone and iPad Streaming

## TL;DR
- Every path runs over **Tailscale**. Nothing here is exposed to the public internet.
- **MiniDev and Dev**: use the free **Moonlight** iOS app, paired once with each host's **Apollo** server.
- **Dev** idles at zero: wake it and start Apollo first. The Control Center PWA or the `burrow-mcp` tools can do both from the phone.
- **MacBook**: use the built-in macOS **Screen Sharing** (VNC) with a free VNC client such as **RealVNC Viewer**.
- `burrow://stream/...` links (the Overview **Stream** buttons) open only on the Mac. On iOS, open Moonlight directly.

---

## 1. One-time setup on the iPhone or iPad

1. Install **Tailscale** from the App Store. Sign in to the same tailnet as MiniDev and Dev.
2. Install **Moonlight Game Streaming** (free) from the App Store.
3. Optional: in Safari, open `https://minidev.tailnet.ts.net`, then Share -> **Add to Home Screen**. This gives you the Control Center PWA.

## 2. Pair Moonlight with MiniDev (once)

1. In Moonlight, tap **+** and enter `minidev.tailnet.ts.net`.
2. Tap the new MiniDev tile. Moonlight shows a 4-digit PIN.
3. On any tailnet device, open Apollo Settings at `https://minidev.tailnet.ts.net:47990`. Sign in, open the **PIN** pairing page, and enter the PIN with a device name such as `iPhone`.
4. Apollo sets permissions per paired client. If the phone can watch but not control (no touch or keys) or cannot launch Desktop, open Apollo's paired-clients list, edit the `iPhone` entry, and grant the missing permissions.
5. Back in Moonlight, tap MiniDev, then **Desktop**.

## 3. Pair Moonlight with Dev (once)

Dev keeps `ApolloService` on `Manual`, so Apollo is off until you start it.

1. Open the Control Center PWA, **Overview** tab, **Dev 4070 Ti** card.
2. If Dev shows `offline`, tap **Wake Dev**. Wait about 90 s until the card shows `performance` or `work`. Apollo runs on Windows, so either mode works.
3. Tap **Start Apollo**. Wait until the pill shows `Apollo running`.
4. In Moonlight, tap **+** and enter `dev.tailnet.ts.net`. Tap the tile to get a PIN.
5. Enter the PIN at `https://dev.tailnet.ts.net:47990` (PIN page). Fix the client permissions as in step 2.4.

## 4. Stream (every time)

- **MiniDev**: open Moonlight, tap MiniDev, then **Desktop**.
- **Dev**: in the PWA, Wake Dev if needed, then Start Apollo, then open Moonlight -> Dev -> **Desktop**.
- **Pause vs end**: leaving Moonlight (on the Mac, Ctrl+Opt+Shift+Q) keeps the session running on the PC, so you resume fast. To end it for good, tap **End stream** on that PC's card (Apollo restarts in about 7 s). On the Mac, tick **End on leave** before **Start stream** to end the session automatically when you leave.
- **When you finish with Dev**: tap **Stop Apollo** on the Dev card so Dev idles at zero. Performance Mode also stops it.
- **Agent alternative**: an MCP client with the token can call `wake_dev`, then `dev_apollo` with `{"action":"start"}` (see [docs/services.md](services.md)).
- **Input**: Moonlight's settings have a touch mode option (direct touch or trackpad-style mouse). A Bluetooth keyboard and mouse also work.

## 5. MacBook from the iPhone or iPad (VNC)

macOS has a built-in VNC server. Apollo and Moonlight are not used here.

1. On the Mac: **System Settings -> General -> Sharing -> Screen Sharing**: turn it on. Under its (i) options, allow your user account.
2. On the Mac, stop it from sleeping while you are away: **System Settings -> Battery -> Options** -> "Prevent automatic sleeping on power adapter when the display is off". Keep the Mac on power.
3. On the iPhone, install a VNC client: **RealVNC Viewer** (free). Jump Desktop and Remoter also speak VNC.
4. Add a connection to your MacBook's Tailscale IP or MagicDNS name on VNC port `5900`.
5. Sign in with your **macOS user name and password**. VNC passwords are not needed.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Moonlight cannot find a host | Turn Tailscale on in the iOS app. Add the host by its `*.ts.net` name; LAN auto-discovery does not cross Tailscale. |
| Dev tile is grey | Dev is off or Apollo is stopped. Wake Dev, then Start Apollo. |
| Video works, but taps or keys do nothing | Give that client input permissions in Apollo Settings (`:47990`). |
| VNC to the Mac times out | The Mac is asleep or off Tailscale. Wake it and keep it on power. |
