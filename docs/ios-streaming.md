# iPhone and iPad Streaming

## TL;DR
- Every path runs over **Tailscale**. Nothing here is exposed to the public internet.
- **MiniDev and Dev**: the Burrow app opens Tandem and plays the web stream full screen inside the app, one stream at a time. The free **Moonlight** iOS app also works, paired once with each host's **Apollo** server.
- **Dev** idles at zero: it streams only from Windows, so wake it and switch it to Performance. Tandem's **Stream** starts Apollo for you; for the Moonlight app, start Apollo in Tandem or with the `burrow-mcp` tools.
- **MacBook**: use the built-in macOS **Screen Sharing** (VNC) with a free VNC client such as **RealVNC Viewer**.
- Tandem's **Moonlight** button (a `burrow://stream/...` link) shows only inside `Burrow.app` on the Mac. On iOS, open the Moonlight app directly.

---

## 1. One-time setup on the iPhone or iPad

1. Install **Tailscale** from the App Store. Sign in to the same tailnet as MiniDev and Dev.
2. Install **Moonlight Game Streaming** (free) from the App Store.
3. Optional: in Safari, open `https://minidev.tailnet.ts.net`, then Share -> **Add to Home Screen**. This gives you the Control Center PWA.
4. Optional: install the Burrow app from the Mac with `build-burrow-ios`. To upgrade it without bundling credentials, run `build-burrow-ios --no-secrets`: the app keeps the password and plug credentials already in the device Keychain. A first install built this way has none: sign in, then add the plug under **Plug Setup**.

## 2. Pair Moonlight with MiniDev (once)

1. In Moonlight, tap **+** and enter `minidev.tailnet.ts.net`.
2. Tap the new MiniDev tile. Moonlight shows a 4-digit PIN.
3. On any tailnet device, open Apollo Settings at `https://minidev.tailnet.ts.net:47990`. Sign in, open the **PIN** pairing page, and enter the PIN with a device name such as `iPhone`.
4. Apollo sets permissions per paired client. If the phone can watch but not control (no touch or keys) or cannot launch Desktop, open Apollo's paired-clients list, edit the `iPhone` entry, and grant the missing permissions.
5. Back in Moonlight, tap MiniDev, then **Desktop**.

## 3. Pair Moonlight with Dev (once)

Dev keeps `ApolloService` on `Manual`, so Apollo is off until you start it.

1. Open Tandem (Burrow app or PWA) and select **Dev**.
2. If Dev is off, tap **Wake Dev** and wait about 2 minutes: it starts T3OS. Then tap **Performance** twice: Dev restarts into Windows, the only system that streams. This ends everything that runs in T3OS.
3. Open Dev's **Streaming** tab. Next to **Apollo**, tap **Start**. Wait until it shows `Running`.
4. In Moonlight, tap **+** and enter `dev.tailnet.ts.net`. Tap the tile to get a PIN.
5. Enter the PIN at `https://dev.tailnet.ts.net:47990` (PIN page). Fix the client permissions as in step 2.4.

## 4. Stream (every time)

- **MiniDev**: in Tandem, tap **Stream** on MiniDev (**View** if a session is already live). Or open Moonlight, tap MiniDev, then **Desktop**.
- **Dev**: in Tandem, switch Dev to Performance if needed, then tap **Stream**: it starts Apollo and the Desktop session. For the Moonlight app, start Apollo first (section 3), then open Moonlight -> Dev -> **Desktop**.
- **One stream at a time**: Tandem shows one stream view. Leave it before you open the other PC.
- **Pause vs end**: leaving the stream view or Moonlight (on the Mac, Ctrl+Opt+Shift+Q) keeps the session running on the PC, so you resume fast. To end it for good, tap **End** next to that PC's **View** button, or **End stream** in the stream view (Apollo restarts in about 7 s). On the Mac only, turn on **End stream when I leave** in the PC's **Streaming** tab to end the session when you leave the view or close the app.
- **When you finish with Dev**: end the stream, then tap **Stop** next to **Apollo** in Dev's **Streaming** tab so Dev idles at zero.
- **Agent alternative**: an MCP client with the token can call `dev_mode` with `performance`, then `dev_apollo` with `{"action":"start"}` (see [docs/services.md](services.md)).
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
| Dev tile is grey | Dev is off, in T3OS, or Apollo is stopped. Switch Dev to Performance, then Start Apollo. |
| Video works, but taps or keys do nothing | Give that client input permissions in Apollo Settings (`:47990`). |
| VNC to the Mac times out | The Mac is asleep or off Tailscale. Wake it and keep it on power. |
