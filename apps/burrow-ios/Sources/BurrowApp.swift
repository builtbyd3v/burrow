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
    @State private var showPowerSheet = false

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            Color.burrowBg.ignoresSafeArea()

            ControlCenterWebView(store: store, controller: controller)
                .ignoresSafeArea(edges: .bottom)

            if let offlineMsg = controller.offlineError {
                OfflineView(
                    message: offlineMsg,
                    onRetry: { controller.reload(forceAuth: true) },
                    onPowerCycle: { showPowerSheet = true }
                )
                .transition(.opacity)
            }

            Button {
                showPowerSheet = true
            } label: {
                Image(systemName: "power")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Color.burrowFg)
                    .frame(width: 44, height: 44)
                    .background(Color.burrowSurface.opacity(0.94), in: Circle())
                    .overlay(Circle().stroke(Color.white.opacity(0.12), lineWidth: 1))
                    .shadow(color: .black.opacity(0.45), radius: 10, y: 4)
            }
            .accessibilityLabel("MiniDev Power Controls")
            .padding(.trailing, 18)
            .padding(.bottom, 18)
        }
        .sheet(isPresented: $showPowerSheet) {
            PowerSheet(store: store, onReload: {
                showPowerSheet = false
                controller.reload(forceAuth: true)
            })
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
            .preferredColorScheme(.dark)
        }
    }
}

private struct OfflineView: View {
    let message: String
    let onRetry: () -> Void
    let onPowerCycle: () -> Void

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
                    Button(action: onPowerCycle) {
                        Label("Power-Cycle", systemImage: "power")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Color.burrowFg)
                            .frame(maxWidth: .infinity)
                            .frame(height: 44)
                            .background(Color.burrowRaised, in: Capsule())
                            .overlay(Capsule().stroke(Color.burrowWarn.opacity(0.4), lineWidth: 1))
                    }
                }
                .padding(.top, 4)
            }
            .padding(24)
        }
    }
}

private struct PowerSheet: View {
    @ObservedObject var store: BurrowStore
    let onReload: () -> Void

    @State private var confirmCycle = false
    @State private var showConfig = false
    @State private var draftToken = ""
    @State private var draftDevice = ""
    @State private var savedBanner = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("MiniDev Smart Plug")
                            .font(.headline)
                            .foregroundStyle(Color.burrowFg)
                        Text("Runs directly from your iPhone via Voice Monkey + Alexa, even when MiniDev is powered off.")
                            .font(.footnote)
                            .foregroundStyle(Color.burrowMuted)

                        if !store.plugConfigured {
                            Text("Voice Monkey v3 token and trigger device ID are not configured yet.")
                                .font(.footnote)
                                .foregroundStyle(Color.burrowWarn)
                        }

                        if confirmCycle {
                            VStack(alignment: .leading, spacing: 10) {
                                Text("Cut MiniDev power for 10 s and reboot?")
                                    .font(.subheadline.weight(.medium))
                                    .foregroundStyle(Color.burrowFg)
                                HStack(spacing: 10) {
                                    Button {
                                        Task {
                                            await store.triggerPlugCycle()
                                            confirmCycle = false
                                        }
                                    } label: {
                                        Text(store.plugBusy ? "Sending…" : "Confirm Cycle")
                                            .font(.subheadline.weight(.semibold))
                                            .foregroundStyle(Color.burrowOnAccent)
                                            .frame(maxWidth: .infinity)
                                            .frame(height: 40)
                                            .background(Color.burrowWarn, in: Capsule())
                                    }
                                    .disabled(store.plugBusy)

                                    Button {
                                        confirmCycle = false
                                    } label: {
                                        Text("Cancel")
                                            .font(.subheadline.weight(.medium))
                                            .foregroundStyle(Color.burrowMuted)
                                            .frame(height: 40)
                                            .padding(.horizontal, 18)
                                            .background(Color.burrowRaised, in: Capsule())
                                    }
                                    .disabled(store.plugBusy)
                                }
                            }
                            .padding(14)
                            .background(Color.burrowRaised, in: RoundedRectangle(cornerRadius: 14))
                            .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.burrowWarn.opacity(0.4), lineWidth: 1))
                        } else {
                            Button {
                                if store.plugConfigured {
                                    confirmCycle = true
                                } else {
                                    showConfig = true
                                }
                            } label: {
                                Label("Power-Cycle MiniDev", systemImage: "power")
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(store.plugConfigured ? Color.burrowOnAccent : Color.burrowMuted)
                                    .frame(maxWidth: .infinity)
                                    .frame(height: 44)
                                    .background(store.plugConfigured ? Color.burrowWarn : Color.burrowRaised, in: Capsule())
                            }
                            .disabled(store.plugBusy)
                        }

                        if let result = store.plugResult {
                            HStack(spacing: 8) {
                                Image(systemName: result.ok ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                                    .foregroundStyle(result.ok ? Color.burrowOk : Color.burrowBad)
                                Text(result.message)
                                    .font(.footnote.weight(.medium))
                                    .foregroundStyle(result.ok ? Color.burrowOk : Color.burrowBad)
                            }
                            .padding(.top, 2)
                        }
                    }
                    .padding(16)
                    .background(Color.burrowSurface, in: RoundedRectangle(cornerRadius: 16))
                    .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.white.opacity(0.08), lineWidth: 1))

                    HStack(spacing: 10) {
                        Button(action: onReload) {
                            Label("Reload Dashboard", systemImage: "arrow.clockwise")
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(Color.burrowFg)
                                .frame(maxWidth: .infinity)
                                .frame(height: 42)
                                .background(Color.burrowSurface, in: Capsule())
                                .overlay(Capsule().stroke(Color.white.opacity(0.1), lineWidth: 1))
                        }
                        Button {
                            withAnimation(.easeOut(duration: 0.2)) { showConfig.toggle() }
                        } label: {
                            Label("Plug Setup", systemImage: "slider.horizontal.3")
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(Color.burrowMuted)
                                .frame(height: 42)
                                .padding(.horizontal, 16)
                                .background(Color.burrowSurface, in: Capsule())
                                .overlay(Capsule().stroke(Color.white.opacity(0.1), lineWidth: 1))
                        }
                    }

                    if showConfig {
                        VStack(alignment: .leading, spacing: 10) {
                            Text("Voice Monkey v3 Credentials")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(Color.burrowFg)
                            SecureField("API Token (app.voicemonkey.io/tokens)", text: $draftToken)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .padding(12)
                                .background(Color.burrowBg, in: RoundedRectangle(cornerRadius: 12))
                                .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.white.opacity(0.08), lineWidth: 1))
                            TextField("Routine Trigger Device ID", text: $draftDevice)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .padding(12)
                                .background(Color.burrowBg, in: RoundedRectangle(cornerRadius: 12))
                                .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.white.opacity(0.08), lineWidth: 1))
                            Button {
                                store.saveVoiceMonkey(token: draftToken, device: draftDevice)
                                savedBanner = true
                                showConfig = false
                            } label: {
                                Text("Save to Keychain")
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(Color.burrowOnAccent)
                                    .frame(maxWidth: .infinity)
                                    .frame(height: 42)
                                    .background(Color.burrowAccent, in: Capsule())
                            }
                        }
                        .padding(16)
                        .background(Color.burrowSurface, in: RoundedRectangle(cornerRadius: 16))
                        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.white.opacity(0.08), lineWidth: 1))
                    }

                    if savedBanner {
                        Text("Saved Voice Monkey credentials to iOS Keychain.")
                            .font(.footnote)
                            .foregroundStyle(Color.burrowOk)
                    }
                }
                .padding(18)
            }
            .background(Color.burrowBg.ignoresSafeArea())
            .navigationTitle("Burrow")
            .navigationBarTitleDisplayMode(.inline)
            .onAppear {
                draftToken = store.voiceMonkeyToken
                draftDevice = store.voiceMonkeyDevice
                if !store.plugConfigured { showConfig = true }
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

        // window.open: the web stream (MiniDev :3050) gets a full-screen in-app view that shares cookies, so its login
        // carries over. Everything else loads in place or goes to Safari.
        @MainActor
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            guard let url = action.request.url else { return nil }
            if url.scheme == "https" && url.host == store.controlCenterURL.host && url.port == 3050,
               var top = webView.window?.rootViewController {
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
