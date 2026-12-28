// Burrow.app: menu-bar resident Control Center window plus the native burrow:// handler.
import AppKit
import WebKit

let controlCenter = URL(string: ProcessInfo.processInfo.environment["BURROW_CONTROL_CENTER_URL"]
    ?? (Bundle.main.object(forInfoDictionaryKey: "BurrowControlCenterURL") as? String)
    ?? "https://minidev.tailnet.ts.net")!
let home = FileManager.default.homeDirectoryForCurrentUser.path
let logURL = URL(fileURLWithPath: "\(home)/Library/Logs/Burrow.log")

/// The only burrow:// URLs we act on, mapped to fixed burrow-stream argv. Everything else is rejected.
func burrowStreamArgs(_ url: URL) -> [String]? {
    guard url.scheme?.lowercased() == "burrow" else { return nil }
    // ?end-on-leave=1: quitting Moonlight (Ctrl+Opt+Shift+Q) also ends the session on the PC.
    let endOnLeave = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?
        .contains { $0.name == "end-on-leave" && $0.value == "1" } == true ? ["--end-on-leave"] : []
    switch (url.host?.lowercased() ?? "", url.path) {
    case ("stream", "/minidev"): return ["minidev"] + endOnLeave
    case ("stream", "/dev"): return ["dev"] + endOnLeave
    case ("stop", "/dev"): return ["stop-dev"]
    default: return nil
    }
}

/// burrow://power/minidev: cut MiniDev's smart-plug power. Every caller gets the same confirm dialog first.
func isPowerCut(_ url: URL) -> Bool {
    url.scheme?.lowercased() == "burrow" && url.host?.lowercased() == "power" && url.path == "/minidev"
}

/// Voice Monkey creds for the MiniDev smart plug, written (mode 600) by build-burrow-app. Kept on the Mac so the plug
/// works while MiniDev is down. Read at use, never logged.
let plugEnvURL = URL(fileURLWithPath: "\(home)/.config/burrow/plug.env")
func plugCreds() -> (token: String, device: String)? {
    guard let text = try? String(contentsOf: plugEnvURL, encoding: .utf8) else { return nil }
    var vals: [String: String] = [:]
    for line in text.split(separator: "\n") {
        let kv = line.split(separator: "=", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
        if kv.count == 2 { vals[kv[0]] = kv[1] }
    }
    guard let t = vals["VOICEMONKEY_TOKEN"], !t.isEmpty, let d = vals["VOICEMONKEY_DEVICE"], !d.isEmpty else { return nil }
    return (t, d)
}

/// Pages that stay inside the app: the Control Center origin only (https, default port).
func isControlCenter(_ url: URL) -> Bool {
    url.scheme == "https" && url.host == controlCenter.host && (url.port == nil || url.port == 443)
}

/// The moonlight-web bridge's stream page on MiniDev (Tailscale Serve :3050), opened with window.open.
/// Only stream.html gets an in-app window; any other bridge URL (its home page link) opens in the default browser.
func isWebStream(_ url: URL) -> Bool {
    url.scheme == "https" && url.host == controlCenter.host && url.port == 3050 && url.path == "/stream.html"
}

/// Spawns a fixed executable with fixed argv (no shell), appending output to ~/Library/Logs/Burrow.log.
func spawn(_ path: String, _ args: [String], done: ((Int32) -> Void)? = nil) {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: path)
    p.arguments = args
    var env = ProcessInfo.processInfo.environment
    env["PATH"] = "\(home)/.local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
    p.environment = env
    // O_APPEND: every write lands at the current end, so two runs at once never overwrite each other's lines.
    let fd = open(logURL.path, O_WRONLY | O_APPEND | O_CREAT, 0o644)
    if fd >= 0 {
        let log = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        log.write("\(Date()) \(path) \(args.joined(separator: " "))\n".data(using: .utf8)!)
        p.standardOutput = log
        p.standardError = log
    }
    p.terminationHandler = { proc in DispatchQueue.main.async { done?(proc.terminationStatus) } }
    do { try p.run() } catch { done?(-1) }
}

/// Runs one fixed script on MiniDev and hands back its exit code and what it said.
func sshMiniDev(_ command: [String], done: @escaping (Int32, String) -> Void) {
    let p = Process(), pipe = Pipe()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/ssh")
    p.arguments = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "minidev-docker"] + command
    p.standardOutput = pipe
    p.standardError = pipe
    DispatchQueue.global().async {
        var said = ""
        do {
            try p.run()
            said = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
            p.waitUntilExit()
        } catch { DispatchQueue.main.async { done(-1, "") }; return }
        let text = said.trimmingCharacters(in: .whitespacesAndNewlines)
        DispatchQueue.main.async { done(p.terminationStatus, text) }
    }
}

func notify(_ text: String) {
    // Text travels as argv, never as AppleScript source.
    spawn("/usr/bin/osascript", ["-e", "on run argv", "-e", "display notification (item 1 of argv) with title \"Burrow\"", "-e", "end run", text])
}

func runBurrowStream(_ args: [String]) {
    let target = args.first ?? ""
    let streaming = target == "dev" || target == "minidev"
    // Starting Apollo can take 10-25 s: say so at once, so a silent wait does not invite a second click.
    if streaming { notify("Connecting to \(target == "dev" ? "Dev" : "MiniDev")... the stream opens in up to 30 s.") }
    spawn("\(home)/.local/bin/burrow-stream", args)   // burrow-stream notifies its own failures
    if streaming { bringMoonlightForward(tries: 45) }
}

/// Moonlight runs as our child process, so macOS may open its window behind the active app. Pull it forward once it starts.
func bringMoonlightForward(tries: Int) {
    if let app = NSRunningApplication.runningApplications(withBundleIdentifier: "com.moonlight-stream.Moonlight").first {
        NSApp.yieldActivation(to: app)   // macOS 14+: activate() is honored only when the active app yields
        app.activate()
        return
    }
    guard tries > 0 else { return }
    DispatchQueue.main.asyncAfter(deadline: .now() + 1) { bringMoonlightForward(tries: tries - 1) }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    var window: NSWindow!
    var webView: WKWebView!
    var statusItem: NSStatusItem!
    var openedForURL = false
    var retryTimer: Timer?
    var streamWindows: [NSWindow] = []
    var offlineShown = false   // our offline page is up: its plug link may ask for the power cut

    func applicationDidFinishLaunching(_ note: Notification) {
        buildMainMenu()
        buildStatusItem()
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()   // persistent cookies: the Control Center session survives relaunch
        config.preferences.isElementFullscreenEnabled = true   // the web stream's fullscreen button
        // The page reads window.burrowDevice to show Mac-only controls (burrow:// Moonlight launch).
        config.userContentController.addUserScript(WKUserScript(source: "window.burrowDevice = 'mac';",
                                                                injectionTime: .atDocumentStart, forMainFrameOnly: true))
        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 860),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "Burrow"
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.contentView = webView
        window.setFrameAutosaveName("BurrowMain")
        if !window.setFrameUsingName("BurrowMain") { window.center() }
        loadControlCenter()
        if !openedForURL { showWindow() }
    }

    // Dock click or `open -a Burrow` while running: bring back the one window.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showWindow(); return false
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    // burrow:// links from any other app or browser.
    func application(_ application: NSApplication, open urls: [URL]) {
        if window == nil { openedForURL = true }
        urls.forEach(handleBurrow)
    }

    // Cmd+W and the close button hide the window; Cmd+Q quits.
    func windowShouldClose(_ sender: NSWindow) -> Bool { sender.orderOut(nil); return false }

    @objc func showWindow() {
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        if retryTimer != nil { loadControlCenter() }
    }
    @objc func reload() {
        // During a load, `url` is the pending one, but reload() would reload the offline page.
        if !webView.isLoading, let u = webView.url, isControlCenter(u) { webView.reload() } else { loadControlCenter() }
    }
    func loadControlCenter() {
        retryTimer?.invalidate(); retryTimer = nil
        webView.load(URLRequest(url: controlCenter, timeoutInterval: 10))   // default is 60 s of white window
    }
    @objc func streamMiniDev() { runBurrowStream(["minidev"]) }
    @objc func streamDev() { runBurrowStream(["dev"]) }
    @objc func stopDevApollo() { runBurrowStream(["stop-dev"]) }
    @objc func wakeDev() {
        notify("Waking Dev...")
        spawn("\(home)/.local/bin/wake-dev", []) { notify($0 == 0 ? "Dev is up." : "Dev did not wake. See ~/Library/Logs/Burrow.log") }
    }
    @objc func workMode() { switchDev("work") }
    @objc func performanceMode() { switchDev("performance") }
    /// Dev's modes are its two systems. MiniDev knows which one answers and what runs there, so it writes the question;
    /// the switch only starts the restart, and the Control Center follows it.
    func switchDev(_ mode: String) {
        let script = "~/cloud/scripts/dev-mode.sh"
        sshMiniDev([script, mode, "--dry-run"]) { status, question in
            guard status == 0, !question.hasPrefix("Dev already") else {
                notify(question.isEmpty ? "MiniDev did not answer. See ~/Library/Logs/Burrow.log" : question)
                return
            }
            let alert = NSAlert()
            alert.messageText = "Restart Dev into \(mode == "work" ? "T3OS (Work)" : "Windows (Performance)")?"
            alert.informativeText = question
            alert.addButton(withTitle: "Restart")
            alert.addButton(withTitle: "Cancel")
            NSApp.activate(ignoringOtherApps: true)
            guard alert.runModal() == .alertFirstButtonReturn else { return }
            sshMiniDev([script, mode]) { _, answer in
                notify(answer.isEmpty ? "No answer from MiniDev. Check Dev in the Control Center." : answer)
            }
        }
    }
    @objc func devLightsOn() { setDevLights("on") }
    @objc func devLightsOff() { setDevLights("off") }
    func setDevLights(_ state: String) {
        notify("Turning Dev lights \(state)...")
        spawn("/usr/bin/ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "minidev-docker", "~/cloud/scripts/dev-lights.sh", state]) {
            notify($0 == 0 ? "Dev lights \(state)." : "Dev lights failed. See ~/Library/Logs/Burrow.log")
        }
    }
    @objc func minidevWorkMode() { switchMode(host: "MiniDev", script: "~/cloud/scripts/minidev-mode.sh", mode: "work", warning: "Work Mode restarts Docker, Coolify, cloudflared, t3code and Apollo on MiniDev.") }
    @objc func minidevPerformanceMode() { switchMode(host: "MiniDev", script: "~/cloud/scripts/minidev-mode.sh", mode: "performance", warning: "Performance Mode stops Docker, Coolify, cloudflared, t3code and Apollo on MiniDev to free RAM for OBS. Control Center and SSH stay up.") }

    func switchMode(host: String, script: String, mode: String, warning: String) {
        let alert = NSAlert()
        alert.messageText = "Switch \(host) to \(mode.capitalized) Mode?"
        alert.informativeText = warning
        alert.addButton(withTitle: "Switch")
        alert.addButton(withTitle: "Cancel")
        NSApp.activate(ignoringOtherApps: true)
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        notify("Switching \(host) to \(mode.capitalized) Mode...")
        spawn("/usr/bin/ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "minidev-docker", script, mode]) {
            notify($0 == 0 ? "\(host) is in \(mode.capitalized) Mode." : "\(host) mode switch failed. See ~/Library/Logs/Burrow.log")
        }
    }

    // Same warning as the iPhone plug. No default button, so Return cannot fire it; Escape cancels.
    @objc func confirmPowerCut() {
        guard let creds = plugCreds() else {
            notify("Plug not set up. Run build-burrow-app while MiniDev is reachable.")
            return
        }
        let alert = NSAlert()
        alert.alertStyle = .critical
        alert.messageText = "Cut MiniDev power?"
        alert.informativeText = "The smart plug cuts power and MiniDev boots again in about 10 s. This skips the Windows shutdown, so database writes in progress can be lost."
        let cut = alert.addButton(withTitle: "Cut Power")
        cut.hasDestructiveAction = true
        cut.keyEquivalent = ""
        alert.addButton(withTitle: "Cancel")
        NSApp.activate(ignoringOtherApps: true)
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        powerCut(creds)
    }

    /// Calls Voice Monkey straight from the Mac, so it works while MiniDev is down. Same request as /api/minidev/plug.
    func powerCut(_ c: (token: String, device: String)) {
        notify("Cutting MiniDev power...")
        var req = URLRequest(url: URL(string: "https://api-v3.voicemonkey.io/trigger")!, timeoutInterval: 12)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("Bearer \(c.token)", forHTTPHeaderField: "Authorization")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["device": c.device])
        URLSession.shared.dataTask(with: req) { data, resp, err in
            let reply = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
            let msg: String
            if let err { msg = "Power cut failed: \(err.localizedDescription)" }
            else if (200...299).contains(status) && reply?["success"] as? Bool != false { msg = "Power cut sent. MiniDev boots again in about 10 s." }
            else { msg = "Power cut failed: \(reply?["error"] as? String ?? "Voice Monkey HTTP \(status)")" }
            DispatchQueue.main.async { notify(msg) }
        }.resume()
    }

    func handleBurrow(_ url: URL) {
        if isPowerCut(url) { confirmPowerCut(); return }
        guard let args = burrowStreamArgs(url) else { NSSound.beep(); notify("Ignored unknown link: \(url.absoluteString)"); return }
        runBurrowStream(args)
    }

    private func fromControlCenter(_ action: WKNavigationAction) -> Bool {
        guard let frame = action.sourceFrame as WKFrameInfo?, frame.isMainFrame,
              let source = frame.request.url else { return false }
        return isControlCenter(source)
    }

    // One routing rule for every navigation: burrow:// -> native, Control Center -> in app, the rest -> default browser.
    // A web page may trigger burrow:// only from a main-frame navigation; only http(s) leaves the app.
    func route(_ url: URL, mainFrame: Bool) -> Bool {
        let scheme = url.scheme?.lowercased() ?? ""
        if scheme == "burrow" { if mainFrame { handleBurrow(url) }; return false }
        if isControlCenter(url) || ["about", "blob", "data"].contains(scheme) { return true }
        if ["http", "https"].contains(scheme) { NSWorkspace.shared.open(url) }
        return false
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        // The offline page is not the Control Center, so its plug link gets its own narrow pass.
        if offlineShown && isPowerCut(url) && action.targetFrame?.isMainFrame == true {
            DispatchQueue.main.async { self.confirmPowerCut() }   // no modal inside a WebKit policy callback
            return decisionHandler(.cancel)
        }
        // Sub-frame loads (embeds) are left alone unless they try a burrow:// link.
        if action.targetFrame?.isMainFrame == false && url.scheme?.lowercased() != "burrow" { return decisionHandler(.allow) }
        decisionHandler(route(url, mainFrame: action.targetFrame?.isMainFrame == true && fromControlCenter(action)) ? .allow : .cancel)
    }

    // target=_blank and window.open: never a second window, except the web stream, which gets its own Burrow window.
    // WebKit's configuration shares cookies, so the web stream login carries over instead of a browser login page.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let url = action.request.url else { return nil }
        if isWebStream(url) { return openStreamWindow(configuration) }
        // A target=_blank burrow:// link has no target frame; accept it only when the main frame opened it.
        if url.scheme?.lowercased() == "burrow" {
            if fromControlCenter(action) { handleBurrow(url) }
            return nil
        }
        if route(url, mainFrame: action.targetFrame?.isMainFrame == true) { webView.load(action.request) }
        return nil
    }

    func openStreamWindow(_ configuration: WKWebViewConfiguration) -> WKWebView {
        let wv = WKWebView(frame: .zero, configuration: configuration)
        let win = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1600, height: 900),
                           styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        win.title = "Burrow Web Stream"
        win.isReleasedWhenClosed = false
        win.collectionBehavior = [.fullScreenPrimary]
        win.contentView = wv
        win.center()
        win.makeKeyAndOrderFront(nil)
        streamWindows.append(win)
        // Closing the window ends the page (and its stream connection), then drops our reference.
        NotificationCenter.default.addObserver(forName: NSWindow.willCloseNotification, object: win, queue: .main) { [weak self] _ in
            wv.loadHTMLString("", baseURL: nil)
            self?.streamWindows.removeAll { $0 === win }
        }
        return wv
    }

    // Tailscale Serve answers an empty 502 while the Control Center is still starting. WebKit counts that as a success.
    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard response.isForMainFrame, let status = (response.response as? HTTPURLResponse)?.statusCode,
              (502...504).contains(status) else { return decisionHandler(.allow) }
        decisionHandler(.cancel)
        showOffline(NSError(domain: "Burrow", code: status,
                            userInfo: [NSLocalizedDescriptionKey: "MiniDev answered HTTP \(status). The Control Center is not up yet."]))
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if let u = webView.url, isControlCenter(u) { retryTimer?.invalidate(); retryTimer = nil; offlineShown = false }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        showOffline(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        showOffline(error)
    }

    func showOffline(_ error: Error) {
        let ns = error as NSError
        if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled { return }
        if ns.domain == "WebKitErrorDomain" && ns.code == 102 { return }   // frame load interrupted (e.g. external link)
        let msg = error.localizedDescription
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
        let html = """
        <!doctype html><meta charset="utf-8"><style>
        body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0a0a;color:#e5e5e5;font:14px/1.5 -apple-system,sans-serif}
        main{max-width:380px;padding:24px}h1{margin:0 0 8px;font-size:20px;font-weight:600}
        p{margin:0 0 16px;color:#a3a3a3}code{display:block;margin-bottom:16px;padding:10px 12px;border-radius:8px;background:#171717;color:#d4d4d4;font-size:12px}
        a{display:inline-block;padding:8px 14px;border-radius:8px;background:#fff;color:#0a0a0a;text-decoration:none;font-weight:500}
        a.cut{margin-left:8px;background:#171717;color:#ef6461;box-shadow:inset 0 0 0 1px #3a1d1d}
        </style><main><h1>Burrow is offline</h1>
        <p>Check that Tailscale is connected and MiniDev has finished booting. Retrying every 5 s.</p>
        <code>\(msg)</code><a href="\(controlCenter.absoluteString)">Retry now</a>\(plugCreds() == nil ? "" : "<a class=\"cut\" href=\"burrow://power/minidev\">Cut MiniDev power</a>")</main>
        """
        webView.loadHTMLString(html, baseURL: nil)
        offlineShown = true
        retryTimer?.invalidate()
        retryTimer = Timer.scheduledTimer(withTimeInterval: 5, repeats: false) { [weak self] _ in self?.loadControlCenter() }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = NSAlert(); a.messageText = message; a.runModal(); completionHandler()
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = NSAlert(); a.messageText = message
        a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel")
        completionHandler(a.runModal() == .alertFirstButtonReturn)
    }

    private func burrowMenuIcon() -> NSImage {
        let image = NSImage(size: NSSize(width: 18, height: 18), flipped: false) { rect in
            guard let ctx = NSGraphicsContext.current?.cgContext else { return false }
            let s: CGFloat = 15.5 / 469.4
            func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
                CGPoint(x: rect.midX + (x - 256.0) * s, y: rect.midY + (261.0 - y) * s)
            }
            let p = CGMutablePath()
            p.move(to: pt(70, 100.4))
            p.addLine(to: pt(348.4, 28.1))
            p.addCurve(to: pt(416, 80.3), control1: pt(382.6, 19.2), control2: pt(416, 45))
            p.addLine(to: pt(416, 161.3))
            p.addCurve(to: pt(396.7, 202.7), control1: pt(416, 177.3), control2: pt(408.9, 192.4))
            p.addLine(to: pt(389.3, 208.9))
            p.addCurve(to: pt(392.8, 219.2), control1: pt(385.3, 212.3), control2: pt(387.5, 218.9))
            p.addCurve(to: pt(448, 277.5), control1: pt(423.7, 220.8), control2: pt(448, 246.5))
            p.addLine(to: pt(448, 351.8))
            p.addCurve(to: pt(403.1, 409.8), control1: pt(448, 379.1), control2: pt(429.5, 403))
            p.addLine(to: pt(74, 495.4))
            p.addCurve(to: pt(64, 487.7), control1: pt(68.9, 496.7), control2: pt(64, 492.9))
            p.addLine(to: pt(64, 108.2))
            p.addCurve(to: pt(70, 100.4), control1: pt(64, 104.5), control2: pt(66.5, 101.4))
            p.closeSubpath()

            p.move(to: pt(163, 160.3))
            p.addLine(to: pt(295, 125.9))
            p.addCurve(to: pt(320, 145.3), control1: pt(307.6, 122.7), control2: pt(320, 132.2))
            p.addLine(to: pt(320, 170))
            p.addCurve(to: pt(305, 189.3), control1: pt(320, 179.1), control2: pt(313.8, 187))
            p.addLine(to: pt(165, 225.7))
            p.addCurve(to: pt(160, 221.9), control1: pt(162.5, 226.4), control2: pt(160, 224.5))
            p.addLine(to: pt(160, 164.1))
            p.addCurve(to: pt(163, 160.3), control1: pt(160, 162.3), control2: pt(161.2, 160.7))
            p.closeSubpath()

            p.move(to: pt(163, 322.3))
            p.addLine(to: pt(327, 279.6))
            p.addCurve(to: pt(352, 299), control1: pt(339.6, 276.3), control2: pt(352, 285.9))
            p.addLine(to: pt(352, 323.7))
            p.addCurve(to: pt(337, 343), control1: pt(352, 332.8), control2: pt(345.8, 340.7))
            p.addLine(to: pt(165, 387.7))
            p.addCurve(to: pt(160, 383.9), control1: pt(162.5, 388.4), control2: pt(160, 386.5))
            p.addLine(to: pt(160, 326.1))
            p.addCurve(to: pt(163, 322.3), control1: pt(160, 324.3), control2: pt(161.2, 322.7))
            p.closeSubpath()

            ctx.addPath(p)
            ctx.setFillColor(NSColor.black.cgColor)
            ctx.fillPath(using: .evenOdd)
            return true
        }
        image.isTemplate = true
        image.accessibilityDescription = "Burrow"
        return image
    }

    func buildStatusItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusItem.button?.image = burrowMenuIcon()
        let m = NSMenu()
        func add(_ title: String, _ sel: Selector, _ key: String = "") {
            let i = NSMenuItem(title: title, action: sel, keyEquivalent: key); i.target = self; m.addItem(i)
        }
        add("Open Control Center", #selector(showWindow))
        m.addItem(.separator())
        add("Stream MiniDev (Fullscreen)", #selector(streamMiniDev))
        add("Stream Dev (Fullscreen)", #selector(streamDev))
        add("Stop Dev Apollo", #selector(stopDevApollo))
        m.addItem(.separator())
        add("MiniDev Work Mode", #selector(minidevWorkMode))
        add("MiniDev Performance Mode", #selector(minidevPerformanceMode))
        add("Cut MiniDev Power…", #selector(confirmPowerCut))
        m.addItem(.separator())
        add("Wake Dev", #selector(wakeDev))
        add("Dev Work Mode (T3OS)", #selector(workMode))
        add("Dev Performance Mode (Windows)", #selector(performanceMode))
        add("Dev Lights On", #selector(devLightsOn))
        add("Dev Lights Off", #selector(devLightsOff))
        m.addItem(.separator())
        m.addItem(NSMenuItem(title: "Quit Burrow", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
        statusItem.menu = m
    }

    func buildMainMenu() {
        let main = NSMenu()
        func menu(_ title: String, _ items: [NSMenuItem]) {
            let host = NSMenuItem(); let sub = NSMenu(title: title)
            items.forEach(sub.addItem); host.submenu = sub; main.addItem(host)
        }
        func item(_ t: String, _ s: Selector?, _ k: String, _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let i = NSMenuItem(title: t, action: s, keyEquivalent: k); i.keyEquivalentModifierMask = mods; return i
        }
        let reloadItem = item("Reload", #selector(reload), "r"); reloadItem.target = self
        menu("Burrow", [item("Hide Burrow", #selector(NSApplication.hide(_:)), "h"), .separator(),
                        item("Quit Burrow", #selector(NSApplication.terminate(_:)), "q")])
        menu("File", [item("Close Window", #selector(NSWindow.performClose(_:)), "w"), reloadItem])
        menu("Edit", [item("Undo", Selector(("undo:")), "z"), item("Redo", Selector(("redo:")), "z", [.command, .shift]),
                      .separator(), item("Cut", #selector(NSText.cut(_:)), "x"), item("Copy", #selector(NSText.copy(_:)), "c"),
                      item("Paste", #selector(NSText.paste(_:)), "v"), item("Select All", #selector(NSText.selectAll(_:)), "a")])
        menu("Window", [item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
                        item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control])])
        NSApp.mainMenu = main
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
