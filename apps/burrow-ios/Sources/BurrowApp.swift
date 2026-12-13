import SwiftUI
import UIKit
import WebKit

private extension Color {
    static let burrowBg = Color(red: 10 / 255, green: 10 / 255, blue: 10 / 255)
    static let burrowSurface = Color(red: 20 / 255, green: 21 / 255, blue: 24 / 255)
    static let burrowRaised = Color(red: 29 / 255, green: 32 / 255, blue: 39 / 255)
    static let burrowFg = Color(red: 236 / 255, green: 236 / 255, blue: 238 / 255)
    static let burrowMuted = Color(red: 139 / 255, green: 143 / 255, blue: 152 / 255)
    static let burrowAccent = Color(red: 79 / 255, green: 159 / 255, blue: 232 / 255)
    static let burrowOnAccent = Color(red: 6 / 255, green: 18 / 255, blue: 31 / 255)
    static let burrowOk = Color(red: 95 / 255, green: 196 / 255, blue: 138 / 255)
    static let burrowWarn = Color(red: 227 / 255, green: 179 / 255, blue: 65 / 255)
    static let burrowBad = Color(red: 239 / 255, green: 100 / 255, blue: 97 / 255)
}

/// The Control Center stays portrait on iPhone; only the web stream view turns landscape.
final class OrientationDelegate: NSObject, UIApplicationDelegate {
    static var landscape = false
    func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        if UIDevice.current.userInterfaceIdiom == .pad { return .all }
        return Self.landscape ? .landscape : .portrait
    }
}

@main
struct BurrowApp: App {
    @UIApplicationDelegateAdaptor(OrientationDelegate.self) private var orientation
    @StateObject private var store = BurrowStore()

    var body: some Scene {
        WindowGroup {
            RootView(store: store)
                .preferredColorScheme(.dark)
        }
    }
}

struct RootView: View {
    @ObservedObject var store: BurrowStore
    @StateObject private var controller = WebController()
    @State private var showSetup = false

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            Color.burrowBg.ignoresSafeArea()

            // Inside the safe area, so the page footer and the plug share one coordinate space.
            ControlCenterWebView(store: store, controller: controller)

            if let offlineMsg = controller.offlineError {
                OfflineView(message: offlineMsg, onRetry: { controller.reload(forceAuth: true) }, onSetup: { showSetup = true })
                    .transition(.opacity)
            }

            // Above the offline view on purpose: the plug is the way back when MiniDev is down.
            PlugButton(store: store, onSetup: { showSetup = true })
                .padding(.trailing, 18)
                .padding(.bottom, 18)
        }
        .fullScreenCover(isPresented: $showSetup) {
            PlugSetupView(store: store)
                .preferredColorScheme(.dark)
        }
    }
}

private struct OfflineView: View {
    let message: String
    let onRetry: () -> Void
    let onSetup: () -> Void

    var body: some View {
        ZStack {
            Color.burrowBg.ignoresSafeArea()
            VStack(alignment: .leading, spacing: 14) {
                Text("Burrow is offline")
                    .font(.system(size: 24, weight: .semibold))
                    .foregroundStyle(Color.burrowFg)
                Text("Check that Tailscale is connected on your iPhone and MiniDev is powered on. Retrying every 8 s.")
                    .font(.subheadline)
                    .foregroundStyle(Color.burrowMuted)
                Text(message)
                    .font(.system(.caption, design: .monospaced))
                    .foregroundStyle(Color.burrowMuted)
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.burrowSurface, in: RoundedRectangle(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.white.opacity(0.08), lineWidth: 1))

                HStack(spacing: 10) {
                    Button(action: onRetry) {
                        Text("Retry now")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Color.burrowOnAccent)
                            .frame(maxWidth: .infinity)
                            .frame(height: 44)
                            .background(Color.burrowAccent, in: Capsule())
                    }
                    Button(action: onSetup) {
                        Label("Plug Setup", systemImage: "gearshape")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(Color.burrowFg)
                            .frame(height: 44)
                            .padding(.horizontal, 16)
                            .background(Color.burrowRaised, in: Capsule())
                    }
                }
                .padding(.top, 4)
            }
            .padding(24)
        }
    }
}

/// MiniDev smart plug: the one emergency power control. Voice Monkey is called from the phone, so it works while
/// MiniDev is offline. Hold for 2 s to fire; lifting early aborts. A tap only shows the warning. No sheet, no menu.
@MainActor
private struct PlugButton: View {
    @ObservedObject var store: BurrowStore
    let onSetup: () -> Void
    @State private var pressing = false
    @State private var pressStart = Date.distantPast
    @State private var progress: CGFloat = 0
    @State private var note: String?
    @State private var noteTask: Task<Void, Never>?

    private static let hold = 2.0
    private static let warning = "Hold 2 s to cut MiniDev power. Database writes in progress can be lost. Release to cancel."
    private static let notSetUp = "Plug not set up: no Voice Monkey token and device ID in this iPhone's Keychain."

    var body: some View {
        HStack(alignment: .bottom, spacing: 10) {   // bottom: the plug never moves when the warning appears
            if let text = pressing ? (store.plugConfigured ? Self.warning : Self.notSetUp) : note {
                Text(text)
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(Color.burrowFg)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(Color.burrowSurface.opacity(0.96), in: RoundedRectangle(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.burrowWarn.opacity(0.5), lineWidth: 1))
                    .frame(maxWidth: 240, alignment: .trailing)
                    .accessibilityHidden(true)   // VoiceOver hears the hint and announcements instead
                    .transition(.opacity)
            }
            if !store.plugConfigured {
                Button(action: onSetup) {
                    Image(systemName: "gearshape")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Color.burrowFg)
                        .frame(width: 44, height: 44)
                        .background(Color.burrowSurface.opacity(0.94), in: Circle())
                        .overlay(Circle().stroke(Color.white.opacity(0.12), lineWidth: 1))
                        .shadow(color: .black.opacity(0.45), radius: 10, y: 4)
                }
                .accessibilityLabel("Plug Setup")
            } else {
                emergencySwitch
            }
        }
        .animation(.easeOut(duration: 0.15), value: pressing)
        .animation(.easeOut(duration: 0.15), value: note)
    }

    private var emergencySwitch: some View {
        ZStack {
            Circle().fill(Color.burrowSurface.opacity(0.94))
            Circle().stroke(Color.burrowWarn.opacity(0.45), lineWidth: 1)
            Circle()
                .trim(from: 0, to: progress)
                .stroke(Color.burrowBad, style: StrokeStyle(lineWidth: 3, lineCap: .round))
                .rotationEffect(.degrees(-90))
            if store.plugBusy {
                ProgressView().tint(Color.burrowFg)
            } else {
                Image(systemName: "power")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Color.burrowFg)
            }
        }
        .frame(width: 44, height: 44)
        .shadow(color: .black.opacity(0.45), radius: 10, y: 4)
        .contentShape(Circle())
        .onLongPressGesture(minimumDuration: Self.hold, maximumDistance: 30, perform: { fire() }, onPressingChanged: { pressed($0) })
        .allowsHitTesting(!store.plugBusy)
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isButton)
        .accessibilityLabel("Emergency MiniDev power cut")
        .accessibilityValue(store.plugBusy ? "Sending" : (store.plugConfigured ? "" : "Not set up"))
        .accessibilityHint("Double-tap and hold for 2 seconds. Cuts MiniDev power; database writes in progress can be lost. Lift to cancel.")
        .accessibilityAction(named: "Plug Setup", onSetup)   // opens settings only; never fires the plug
    }

    private func pressed(_ down: Bool) {
        pressing = down
        if down {
            pressStart = Date()
            noteTask?.cancel()
            note = nil
            guard store.plugConfigured else { return }
            announce("Keep holding to cut MiniDev power. Lift to cancel.")
            withAnimation(.linear(duration: Self.hold)) { progress = 1 }
            return
        }
        withAnimation(.easeOut(duration: 0.2)) { progress = 0 }
        // A full hold is fire()'s to report, whichever of the two callbacks SwiftUI sends first.
        guard Date().timeIntervalSince(pressStart) < Self.hold - 0.1 else { return }
        show(store.plugConfigured ? "Not sent. " + Self.warning : Self.notSetUp)
        announce(store.plugConfigured ? "Cancelled. MiniDev power was not cut." : Self.notSetUp)
    }

    private func fire() {
        guard store.plugConfigured else { return show(Self.notSetUp) }
        UINotificationFeedbackGenerator().notificationOccurred(.warning)
        Task {
            await store.triggerPlugCycle()
            let message = store.plugResult?.message ?? "No response from Voice Monkey."
            show(message)
            announce(message)
        }
    }

    private func show(_ text: String) {
        note = text
        noteTask?.cancel()
        noteTask = Task {
            try? await Task.sleep(nanoseconds: 6_000_000_000)
            guard !Task.isCancelled else { return }
            note = nil
        }
    }

    private func announce(_ text: String) {
        UIAccessibility.post(notification: .announcement, argument: text)
    }
}

/// Full-page Voice Monkey setup, reached on purpose (gear, offline screen, or the plug's "Plug Setup" action).
/// Saving never fires the plug. Builds made with --no-secrets use the existing Keychain entries.
private struct PlugSetupView: View {
    @ObservedObject var store: BurrowStore
    @Environment(\.dismiss) private var dismiss
    @State private var draftToken = ""
    @State private var draftDevice = ""

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text("The MiniDev smart plug runs from this iPhone through Voice Monkey and Alexa, even when MiniDev is off.")
                        .font(.footnote)
                        .foregroundStyle(Color.burrowMuted)
                    SecureField("API Token (app.voicemonkey.io/tokens)", text: $draftToken)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .padding(12)
                        .background(Color.burrowSurface, in: RoundedRectangle(cornerRadius: 12))
                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.white.opacity(0.08), lineWidth: 1))
                    TextField("Routine Trigger Device ID", text: $draftDevice)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .padding(12)
                        .background(Color.burrowSurface, in: RoundedRectangle(cornerRadius: 12))
                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.white.opacity(0.08), lineWidth: 1))
                    Button {
                        store.saveVoiceMonkey(token: draftToken, device: draftDevice)
                        dismiss()
                    } label: {
                        Text("Save to Keychain")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Color.burrowOnAccent)
                            .frame(maxWidth: .infinity)
                            .frame(height: 44)
                            .background(Color.burrowAccent, in: Capsule())
                    }
                    .padding(.top, 4)
                }
                .padding(18)
            }
            .background(Color.burrowBg.ignoresSafeArea())
            .navigationTitle("Plug Setup")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
            }
            .onAppear {
                draftToken = store.voiceMonkeyToken
                draftDevice = store.voiceMonkeyDevice
            }
        }
    }
}

@MainActor
final class WebController: ObservableObject {
    @Published var offlineError: String?
    weak var webView: WKWebView?
    weak var store: BurrowStore?
    private var retryTask: Task<Void, Never>?

    func start(webView: WKWebView, store: BurrowStore) {
        self.webView = webView
        self.store = store
        reload(forceAuth: false)
    }

    func reload(forceAuth: Bool) {
        retryTask?.cancel()
        retryTask = nil
        guard let webView, let store else { return }
        Task {
            await store.ensureSession(in: webView.configuration.websiteDataStore.httpCookieStore, force: forceAuth)
            webView.load(URLRequest(url: store.controlCenterURL, timeoutInterval: 10))
        }
    }

    func markOnline() {
        retryTask?.cancel()
        retryTask = nil
        offlineError = nil
    }

    func markOffline(_ message: String) {
        offlineError = message
        retryTask?.cancel()
        retryTask = Task {
            try? await Task.sleep(nanoseconds: 8_000_000_000)
            guard !Task.isCancelled else { return }
            self.reload(forceAuth: false)
        }
    }
}

private struct ControlCenterWebView: UIViewRepresentable {
    let store: BurrowStore
    let controller: WebController

    func makeCoordinator() -> Coordinator { Coordinator(store: store, controller: controller) }

    func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .default()
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []   // the web stream's video starts without a second tap
        // The page reads window.burrowDevice to fit the layout and hide Mac-only controls.
        let device = UIDevice.current.userInterfaceIdiom == .pad ? "tablet" : "phone"
        cfg.userContentController.addUserScript(WKUserScript(source: "window.burrowDevice = '\(device)';",
                                                             injectionTime: .atDocumentStart, forMainFrameOnly: true))

        let wv = WKWebView(frame: .zero, configuration: cfg)
        let bg = UIColor(red: 10 / 255, green: 10 / 255, blue: 10 / 255, alpha: 1)
        wv.isOpaque = false
        wv.backgroundColor = bg
        wv.scrollView.backgroundColor = bg
        wv.allowsBackForwardNavigationGestures = true
        wv.navigationDelegate = context.coordinator
        wv.uiDelegate = context.coordinator

        let refresh = UIRefreshControl()
        refresh.tintColor = UIColor(red: 79 / 255, green: 159 / 255, blue: 232 / 255, alpha: 1)
        refresh.addTarget(context.coordinator, action: #selector(Coordinator.handleRefresh(_:)), for: .valueChanged)
        wv.scrollView.refreshControl = refresh

        controller.start(webView: wv, store: store)
        return wv
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let store: BurrowStore
        let controller: WebController

        init(store: BurrowStore, controller: WebController) {
            self.store = store
            self.controller = controller
        }

        @objc func handleRefresh(_ sender: UIRefreshControl) {
            controller.reload(forceAuth: false)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { sender.endRefreshing() }
        }

        @MainActor
        private func route(_ url: URL) -> Bool {
            let scheme = url.scheme?.lowercased() ?? ""
            if store.isControlCenter(url) || ["about", "blob", "data"].contains(scheme) { return true }
            if ["http", "https"].contains(scheme) { UIApplication.shared.open(url) }
            return false
        }

        @MainActor
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url else { return decisionHandler(.cancel) }
            if action.targetFrame?.isMainFrame == false { return decisionHandler(.allow) }
            decisionHandler(route(url) ? .allow : .cancel)
        }

        // window.open: the bridge's stream page (MiniDev :3050/stream.html) gets a full-screen in-app view that shares
        // cookies, so its login carries over. Everything else (Bridge home, Apollo, services) loads in place or goes to Safari.
        @MainActor
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            guard let url = action.request.url else { return nil }
            if url.scheme == "https" && url.host == store.controlCenterURL.host && url.port == 3050,
               url.path == "/stream.html", var top = webView.window?.rootViewController {
                while let next = top.presentedViewController { top = next }
                let stream = WebStreamController(configuration: configuration)
                top.present(stream, animated: true)
                return stream.webView
            }
            if route(url) { webView.load(action.request) }
            return nil
        }

        @MainActor
        func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                     decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
            guard response.isForMainFrame,
                  let status = (response.response as? HTTPURLResponse)?.statusCode,
                  (502...504).contains(status) else { return decisionHandler(.allow) }
            decisionHandler(.cancel)
            controller.markOffline("MiniDev answered HTTP \(status). Control Center is still starting.")
        }

        @MainActor
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            webView.scrollView.refreshControl?.endRefreshing()
            if let u = webView.url, store.isControlCenter(u) {
                controller.markOnline()
            }
        }

        @MainActor
        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            handleError(error)
        }

        @MainActor
        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            handleError(error)
        }

        @MainActor
        private func handleError(_ error: Error) {
            let ns = error as NSError
            if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled { return }
            if ns.domain == "WebKitErrorDomain" && ns.code == 102 { return }
            controller.markOffline(error.localizedDescription)
        }
    }
}

/// Full-screen web stream page opened by the bridge's window.open. Close ends the page, and with it the stream.
final class WebStreamController: UIViewController {
    let webView: WKWebView

    init(configuration: WKWebViewConfiguration) {
        webView = WKWebView(frame: .zero, configuration: configuration)
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen
    }

    required init?(coder: NSCoder) { nil }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        let close = UIButton(type: .close, primaryAction: UIAction { [weak self] _ in
            self?.webView.loadHTMLString("", baseURL: nil)
            self?.rotate(landscape: false)
            self?.dismiss(animated: true)
        })
        close.overrideUserInterfaceStyle = .dark
        close.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(close)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),   // landscape: clear of the Dynamic Island
            webView.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            close.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 8),
            close.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -12),
        ])
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        rotate(landscape: true)
    }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        OrientationDelegate.landscape ? .landscape : .portrait
    }

    override var prefersHomeIndicatorAutoHidden: Bool { true }

    private func rotate(landscape: Bool) {
        guard UIDevice.current.userInterfaceIdiom == .phone, let scene = view.window?.windowScene else { return }
        OrientationDelegate.landscape = landscape
        setNeedsUpdateOfSupportedInterfaceOrientations()
        presentingViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: landscape ? .landscapeRight : .portrait))
    }
}
