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
    switch (url.host?.lowercased() ?? "", url.path) {
    case ("stream", "/minidev"): return ["minidev"]
    case ("stream", "/dev"): return ["dev"]
    case ("stop", "/dev"): return ["stop-dev"]
    default: return nil
    }
}

/// Pages that stay inside the app: the Control Center origin only (https, default port).
func isControlCenter(_ url: URL) -> Bool {
    url.scheme == "https" && url.host == controlCenter.host && (url.port == nil || url.port == 443)
}

/// Spawns a fixed executable with fixed argv (no shell), appending output to ~/Library/Logs/Burrow.log.
func spawn(_ path: String, _ args: [String], done: ((Int32) -> Void)? = nil) {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: path)
    p.arguments = args
    var env = ProcessInfo.processInfo.environment
    env["PATH"] = "\(home)/.local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
    p.environment = env
    if !FileManager.default.fileExists(atPath: logURL.path) { FileManager.default.createFile(atPath: logURL.path, contents: nil) }
    if let log = try? FileHandle(forWritingTo: logURL) {
        log.seekToEndOfFile()
        log.write("\(Date()) \(path) \(args.joined(separator: " "))\n".data(using: .utf8)!)
        p.standardOutput = log
        p.standardError = log
    }
    p.terminationHandler = { proc in DispatchQueue.main.async { done?(proc.terminationStatus) } }
    do { try p.run() } catch { done?(-1) }
}

func notify(_ text: String) {
    // Text travels as argv, never as AppleScript source.
    spawn("/usr/bin/osascript", ["-e", "on run argv", "-e", "display notification (item 1 of argv) with title \"Burrow\"", "-e", "end run", text])
}

func runBurrowStream(_ args: [String]) { spawn("\(home)/.local/bin/burrow-stream", args) }

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    var window: NSWindow!
    var webView: WKWebView!
    var statusItem: NSStatusItem!
    var openedForURL = false
    var retryTimer: Timer?

    func applicationDidFinishLaunching(_ note: Notification) {
        buildMainMenu()
        buildStatusItem()
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()   // persistent cookies: the Control Center session survives relaunch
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
    @objc func codingMode() { switchMode(host: "Dev", script: "~/cloud/scripts/dev-mode.sh", mode: "coding", warning: "Coding Mode ends any running game on Dev and starts WSL2.") }
    @objc func gamingMode() { switchMode(host: "Dev", script: "~/cloud/scripts/dev-mode.sh", mode: "gaming", warning: "Gaming Mode stops WSL2, Docker and Apollo on Dev.") }
    @objc func minidevCodingMode() { switchMode(host: "MiniDev", script: "~/cloud/scripts/minidev-mode.sh", mode: "coding", warning: "Coding Mode restarts Docker, Coolify, cloudflared, t3code and Apollo on MiniDev.") }
    @objc func minidevStreamingMode() { switchMode(host: "MiniDev", script: "~/cloud/scripts/minidev-mode.sh", mode: "streaming", warning: "Streaming Mode stops Docker, Coolify, cloudflared, t3code and Apollo on MiniDev to free RAM for OBS. Control Center and SSH stay up.") }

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

    func handleBurrow(_ url: URL) {
        guard let args = burrowStreamArgs(url) else { NSSound.beep(); notify("Ignored unknown link: \(url.absoluteString)"); return }
        runBurrowStream(args)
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
        // Sub-frame loads (embeds) are left alone unless they try a burrow:// link.
        if action.targetFrame?.isMainFrame == false && url.scheme?.lowercased() != "burrow" { return decisionHandler(.allow) }
        decisionHandler(route(url, mainFrame: action.targetFrame?.isMainFrame == true) ? .allow : .cancel)
    }

    // target=_blank and window.open: never a second window.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, route(url, mainFrame: action.targetFrame?.isMainFrame == true) { webView.load(action.request) }
        return nil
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
        if let u = webView.url, isControlCenter(u) { retryTimer?.invalidate(); retryTimer = nil }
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
        </style><main><h1>Burrow is offline</h1>
        <p>Check that Tailscale is connected and MiniDev has finished booting. Retrying every 5 s.</p>
        <code>\(msg)</code><a href="\(controlCenter.absoluteString)">Retry now</a></main>
        """
        webView.loadHTMLString(html, baseURL: nil)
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

    func buildStatusItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        let icon = NSImage(systemSymbolName: "server.rack", accessibilityDescription: "Burrow")
        icon?.isTemplate = true
        statusItem.button?.image = icon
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
        add("MiniDev Coding Mode", #selector(minidevCodingMode))
        add("MiniDev Streaming Mode", #selector(minidevStreamingMode))
        m.addItem(.separator())
        add("Wake Dev", #selector(wakeDev))
        add("Dev Coding Mode", #selector(codingMode))
        add("Dev Gaming Mode", #selector(gamingMode))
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
