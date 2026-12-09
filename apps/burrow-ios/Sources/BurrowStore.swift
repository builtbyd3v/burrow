import Foundation
import Security
import WebKit

struct LocalSecrets: Decodable {
    let controlCenterURL: String?
    let password: String?
    let voiceMonkeyToken: String?
    let voiceMonkeyDevice: String?
}

enum Keychain {
    private static let service = "burrow.ios.secrets"

    static func get(_ account: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data,
              let value = String(data: data, encoding: .utf8),
              !value.isEmpty else { return nil }
        return value
    }

    static func set(_ value: String, for account: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(query as CFDictionary)
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let data = trimmed.data(using: .utf8) else { return }
        var attrs = query
        attrs[kSecValueData as String] = data
        attrs[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(attrs as CFDictionary, nil)
    }
}

@MainActor
final class BurrowStore: ObservableObject {
    static let sessionCookieName = "hc_session"

    let controlCenterURL: URL
    private let bundledPassword: String?

    @Published var voiceMonkeyToken: String
    @Published var voiceMonkeyDevice: String
    @Published var plugBusy = false
    @Published var plugResult: (ok: Bool, message: String)?

    var plugConfigured: Bool {
        !voiceMonkeyToken.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !voiceMonkeyDevice.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    init() {
        let bundled = Self.loadBundledSecrets()
        let rawURL = bundled?.controlCenterURL
            ?? (Bundle.main.object(forInfoDictionaryKey: "BurrowControlCenterURL") as? String)
            ?? "https://minidev.tailnet.ts.net"
        self.controlCenterURL = URL(string: rawURL) ?? URL(string: "https://minidev.tailnet.ts.net")!

        if let pw = bundled?.password, !pw.isEmpty {
            Keychain.set(pw, for: "control_center_password")
        }
        self.bundledPassword = Keychain.get("control_center_password") ?? bundled?.password

        if let t = bundled?.voiceMonkeyToken, !t.isEmpty {
            Keychain.set(t, for: "vm_token")
        }
        if let d = bundled?.voiceMonkeyDevice, !d.isEmpty {
            Keychain.set(d, for: "vm_device")
        }
        self.voiceMonkeyToken = Keychain.get("vm_token") ?? ""
        self.voiceMonkeyDevice = Keychain.get("vm_device") ?? ""
    }

    private static func loadBundledSecrets() -> LocalSecrets? {
        guard let url = Bundle.main.url(forResource: "local-secrets", withExtension: "json"),
              let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(LocalSecrets.self, from: data)
    }

    func saveVoiceMonkey(token: String, device: String) {
        let t = token.trimmingCharacters(in: .whitespacesAndNewlines)
        let d = device.trimmingCharacters(in: .whitespacesAndNewlines)
        Keychain.set(t, for: "vm_token")
        Keychain.set(d, for: "vm_device")
        voiceMonkeyToken = t
        voiceMonkeyDevice = d
        plugResult = nil
    }

    func isControlCenter(_ url: URL) -> Bool {
        url.scheme == "https" && url.host == controlCenterURL.host && (url.port == nil || url.port == 443)
    }

    /// Mints a fresh hc_session cookie via /api/auth/login when missing or near expiry.
    func ensureSession(in cookieStore: WKHTTPCookieStore, force: Bool = false) async {
        guard let password = bundledPassword, !password.isEmpty else { return }

        if !force {
            let cookies = await cookieStore.allCookies()
            let freshThreshold = Date().addingTimeInterval(60 * 60 * 24)
            let hasValid = cookies.contains { c in
                c.name == Self.sessionCookieName
                    && c.domain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: ".")) == controlCenterURL.host?.lowercased()
                    && (c.expiresDate ?? .distantFuture) > freshThreshold
            }
            if hasValid { return }
        }

        let loginURL = controlCenterURL.appendingPathComponent("api/auth/login")
        var req = URLRequest(url: loginURL, timeoutInterval: 8)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["password": password])

        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = 8
        cfg.httpCookieAcceptPolicy = .never
        let session = URLSession(configuration: cfg)
        defer { session.invalidateAndCancel() }

        guard let (_, resp) = try? await session.data(for: req),
              let http = resp as? HTTPURLResponse,
              http.statusCode == 200 else { return }

        var headers: [String: String] = [:]
        for (k, v) in http.allHeaderFields {
            if let ks = k as? String, let vs = v as? String {
                headers[ks] = vs
            }
        }
        let minted = HTTPCookie.cookies(withResponseHeaderFields: headers, for: loginURL)
        for cookie in minted where cookie.name == Self.sessionCookieName {
            await cookieStore.setCookie(cookie)
        }
    }

    /// Fires Voice Monkey v3 Routine Trigger directly from iPhone (works when MiniDev is offline).
    func triggerPlugCycle() async {
        let token = voiceMonkeyToken.trimmingCharacters(in: .whitespacesAndNewlines)
        let device = voiceMonkeyDevice.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !token.isEmpty, !device.isEmpty else {
            plugResult = (false, "Add your Voice Monkey v3 token and device ID first.")
            return
        }

        plugBusy = true
        plugResult = nil
        defer { plugBusy = false }

        var req = URLRequest(url: URL(string: "https://api-v3.voicemonkey.io/trigger")!, timeoutInterval: 12)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["device": device])

        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse else {
                plugResult = (false, "No response from Voice Monkey.")
                return
            }
            if (200...299).contains(http.statusCode) {
                plugResult = (true, "Power-cycle sent. MiniDev will reboot in ~15 s.")
            } else {
                let err = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
                plugResult = (false, err ?? "Voice Monkey returned HTTP \(http.statusCode).")
            }
        } catch {
            plugResult = (false, error.localizedDescription)
        }
    }
}
