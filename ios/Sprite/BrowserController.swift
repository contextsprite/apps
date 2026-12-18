import SwiftUI
import WebKit

struct BrowserAction: Codable {
    var op: String
    var url: String?
    var document: String?
    var reference: UInt32?
    var text: String?
    var value: String?
    var direction: String?
    var amount: UInt32?
    var seconds: UInt32?
}
struct BrowserCommand: Codable {
    var id: String
    var session: String
    var executor: String
    var device: String
    var model: String
    var why: String
    var confirm: Bool
    var action: BrowserAction
}
struct BrowserEnvelope: Codable {
    var step: BrowserCommand
    var delivery: String
    var expires_at: UInt64
}
struct BrowserResult: Codable {
    var id: String
    var session: String
    var delivery: String
    var ok = false
    var execution = "not_executed"
    var code = ""
    var error = ""
    var url = ""
    var title = ""
    var document = ""
    var outline = ""
    var truncated = false
    var dialogs: [String] = []
    var shot: String? = nil
}
struct BrowserQuestion: Identifiable {
    let id = UUID()
    let why: String
    let action: String
}

/// The phone executes only while visible. The journal is written before an
/// action so a crash cannot turn a repeated delivery into another click.
@MainActor
final class BrowserController: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate {
    @Published var showing = false
    @Published var session = ""
    @Published var paused = false
    @Published var why = ""
    @Published var address = ""
    @Published var problem = ""
    @Published var blockedHost: String?
    @Published var question: BrowserQuestion?
    @Published var sites: [String] = []
    private(set) var web: WKWebView!
    private let sprite: Sprite
    private let world = WKContentWorld.world(name: "SpriteBrowser")
    private var running: Task<Void, Never>?
    private var active = false
    private var surfaceVisible = false
    private var generation = 0
    private var confirmation: CheckedContinuation<Bool, Never>?
    private var outcomes: [String: BrowserResult] = [:]
    private var journal: URL?
    private var profile = ""
    private var notices: [String] = []
    private var navigationError = ""
    private var navigationVersion = 0
    private var boundary: BrowserEnvelope?
    private var lifecycle: (String, String)?
    private var lifecycleTask: Task<Void, Never>?

    init(sprite: Sprite) { self.sprite = sprite; super.init() }

    /// Separate workers keep a browser poll from blocking chat or its own reply.
    func call<T>(_ body: @escaping (Sprite) throws -> T) async throws -> T {
        let core = sprite
        return try await withCheckedThrowingContinuation { done in
            DispatchQueue.global(qos: .userInitiated).async {
                done.resume(with: Result { try body(core) })
            }
        }
    }

    private func prepare() async throws {
        let identity = try await call { try $0.browserProfile() }
        guard web == nil || identity != profile else { return }
        if identity != profile {
            outcomes = [:]; session = ""; showing = false; generation += 1
            lifecycle = nil; lifecycleTask?.cancel(); lifecycleTask = nil
            paused = false; answer(false); web?.stopLoading()
        }
        profile = identity
        let key = "browser-profile-" + identity
        let identifier = UserDefaults.standard.string(forKey: key).flatMap(UUID.init(uuidString:)) ?? UUID()
        UserDefaults.standard.set(identifier.uuidString, forKey: key)
        let config = WKWebViewConfiguration()
        config.websiteDataStore = WKWebsiteDataStore(forIdentifier: identifier)
        guard let file = Bundle.main.url(forResource: "BrowserExecutor", withExtension: "js") else { throw failure("the browser script is missing") }
        let source = try String(contentsOf: file, encoding: .utf8)
        config.userContentController.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: world))
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Browser", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        journal = folder.appendingPathComponent(identifier.uuidString + ".json")
        if let journal, FileManager.default.fileExists(atPath: journal.path) {
            outcomes = try JSONDecoder().decode([String: BrowserResult].self, from: Data(contentsOf: journal))
        }
    }

    private func save(_ result: BrowserResult) throws {
        outcomes[result.delivery] = result
        // Expired deliveries cannot execute; keep ample room for reconnects.
        if outcomes.count > 500 { for key in outcomes.keys.filter({ $0 != result.delivery }).sorted().prefix(outcomes.count - 500) { outcomes.removeValue(forKey: key) } }
        guard let journal else { throw failure("browser storage is unavailable") }
        try JSONEncoder().encode(outcomes).write(to: journal, options: [.atomic, .completeFileProtection])
    }

    func foreground(_ value: Bool) {
        active = value
        if !value {
            generation += 1
            web?.stopLoading()
            answer(false)
            if !session.isEmpty { scheduleLifecycle("ended"); session = ""; showing = false }
            // A blocking core poll may finish later. Its generation check prevents execution.
            running?.cancel()
        } else if running == nil {
            running = Task { await listen() }
        }
    }

    private func listen() async {
        defer {
            running = nil
            if active { running = Task { await listen() } }
        }
        while active && !Task.isCancelled {
            do {
                try await prepare()
                if paused && session.isEmpty && showing {
                    try await Task.sleep(for: .milliseconds(300)); continue
                }
                if let task = lifecycleTask { await task.value }
                if let pending = lifecycle {
                    try await call { try $0.browserSession(session: pending.0, state: pending.1) }
                    lifecycle = nil
                }
                let before = generation
                guard let row = try await call({ try $0.browserNext(seconds: 5) }) else { continue }
                let d = try JSONDecoder().decode(BrowserEnvelope.self, from: Data(row.command.utf8))
                if let previous = outcomes[d.delivery] {
                    try await send(previous)
                    continue
                }
                guard active, !Task.isCancelled, before == generation else {
                    var r = result(d); r.code = "backgrounded"; r.error = "the Sprite app is not open"
                    try save(r); try? await send(r); continue
                }
                await execute(d)
            } catch {
                problem = error.localizedDescription
                try? await Task.sleep(for: .seconds(2))
            }
        }
    }

    private func result(_ d: BrowserEnvelope) -> BrowserResult {
        BrowserResult(id: d.step.id, session: d.step.session, delivery: d.delivery)
    }
    private func send(_ result: BrowserResult) async throws {
        let json = String(decoding: try JSONEncoder().encode(result), as: UTF8.self)
        try await call { try $0.browserDone(result: json) }
    }
    private func failure(_ text: String) -> NSError { NSError(domain: "SpriteBrowser", code: 1, userInfo: [NSLocalizedDescriptionKey: text]) }
    private func check(_ d: BrowserEnvelope, _ token: Int) throws {
        guard active && token == generation && !Task.isCancelled else { throw failure("the browser stopped") }
        guard !paused else { throw failure("the person took over") }
        guard Date().timeIntervalSince1970 < Double(d.expires_at) else { throw failure("this step expired") }
    }
    private func js(_ body: String, _ arguments: [String: Any] = [:]) async throws -> Any? {
        try await web.callAsyncJavaScript(body, arguments: arguments, in: nil, contentWorld: world)
    }
    private func command(_ a: BrowserAction) throws -> [String: Any] {
        try JSONSerialization.jsonObject(with: JSONEncoder().encode(a)) as! [String: Any]
    }

    private func execute(_ d: BrowserEnvelope) async {
        var r = result(d)
        let token = generation
        boundary = d
        notices = []; navigationError = ""; problem = ""
        defer { boundary = nil }
        do {
            try check(d, token)
            guard d.step.executor == "in_app" else { throw failure("this step belongs to another browser") }
            guard session.isEmpty || session == d.step.session else { throw failure("another browser session is active") }
            session = d.step.session; showing = true; why = d.step.why
            let visibleUntil = Date().addingTimeInterval(5)
            while !surfaceVisible {
                try check(d, token)
                guard Date() < visibleUntil else { throw failure("open the browser to continue") }
                try await Task.sleep(for: .milliseconds(50))
            }
            sites = try await call { try $0.browserSites() }
            try check(d, token)
            let a = d.step.action
            let approvedPage = navigationVersion
            var c = try command(a)
            if !["open", "close"].contains(a.op) { try permit(web.url) }
            if ["tap", "type", "select"].contains(a.op) {
                let details = try await js("return spriteBrowser.inspect(command)", ["command": c]) as? [String: Any]
                c["expected"] = details?["signature"]
                if d.step.confirm {
                    let label = details?["label"] as? String ?? "this element"
                    let detail = a.op == "type" ? "Type \(a.text ?? "") into \(label)" : "\(a.op.capitalized) \(label)"
                    guard await ask(d.step.why, detail) else { throw failure("the person did not approve this step") }
                }
            } else if d.step.confirm {
                guard await ask(d.step.why, a.op.capitalized + " " + (a.url ?? "")) else { throw failure("the person did not approve this step") }
            }
            try check(d, token)
            if d.step.confirm && approvedPage != navigationVersion { throw failure("the page changed; read it again") }
            // Settings may have changed while a confirmation was visible.
            sites = try await call { try $0.browserSites() }
            try check(d, token)
            if !["open", "close"].contains(a.op) { try permit(web.url) }
            var marker = r; marker.execution = "unknown"; marker.code = "interrupted"; marker.error = "the action may have happened; read the page before retrying"
            try save(marker)
            r.execution = "unknown"
            switch a.op {
            case "open":
                guard let url = a.url.flatMap(URL.init(string:)) else { throw failure("invalid website address") }
                try permit(url); web.load(URLRequest(url: url)); try await settle(d, token)
            case "read": break
            case "tap", "type", "select", "scroll":
                _ = try await js("return spriteBrowser.act(command)", ["command": c])
                try await Task.sleep(for: .milliseconds(200)); try await settle(d, token)
            case "back":
                guard web.canGoBack, let url = web.backForwardList.backItem?.url else { throw failure("there is no previous page") }
                try permit(url); web.goBack(); try await settle(d, token)
            case "wait":
                guard let seconds = a.seconds, seconds <= 10 else { throw failure("wait is at most 10 seconds") }
                try await Task.sleep(for: .seconds(seconds))
            case "close":
                web.stopLoading(); showing = false; session = ""
            default: throw failure("unsupported browser action")
            }
            try check(d, token)
            if !navigationError.isEmpty { throw failure(navigationError) }
            r.execution = "executed"
            if a.op != "close" {
                try permit(web.url)
                let seen = try await js("return spriteBrowser.read()") as? [String: Any] ?? [:]
                try check(d, token)
                r.document = seen["document"] as? String ?? ""
                r.outline = seen["outline"] as? String ?? ""
                r.truncated = seen["truncated"] as? Bool ?? false
                r.title = String((web.title ?? "").prefix(250))
                r.url = cleanURL(web.url)
                address = r.url
            }
            r.ok = true
        } catch {
            r.code = paused && session.isEmpty ? "closed" : paused ? "taken_over" : token != generation ? "backgrounded" : "refused"
            // JavaScript exceptions may quote page text. Keep those out of logs.
            let native = error as NSError
            let scriptError = native.userInfo["WKJavaScriptExceptionMessage"] as? String ?? ""
            let known = ["this field is for the person to fill in", "the page changed; read it again", "the element changed; read the page again", "this element is disabled", "this field is read only", "this field is not supported", "this selection is not supported", "this option is unavailable or ambiguous"]
            r.error = native.domain == "SpriteBrowser" ? error.localizedDescription : known.first(where: { scriptError == $0 || scriptError == "Error: " + $0 }) ?? "the browser could not complete this step"
            if token != generation || paused { r.outline = ""; r.title = ""; r.url = "" }
            problem = r.error
        }
        r.dialogs = notices
        do {
            try save(r)
            if token == generation { try await send(r) }
            // Takeover and close already settle the step through the lifecycle endpoint.
        } catch { problem = "The browser result has not reached the box." }
    }

    private func settle(_ d: BrowserEnvelope, _ token: Int) async throws {
        let until = Date().addingTimeInterval(15)
        while web.isLoading {
            try check(d, token)
            if Date() >= until { web.stopLoading(); throw failure("the page did not finish loading") }
            try await Task.sleep(for: .milliseconds(100))
        }
    }
    private func ask(_ why: String, _ action: String) async -> Bool {
        let id = UUID()
        question = BrowserQuestion(why: why, action: action)
        confirmationID = id
        return await withCheckedContinuation { pending in
            confirmation = pending
            Task { try? await Task.sleep(for: .seconds(150)); if self.confirmationID == id { self.answer(false) } }
        }
    }
    private var confirmationID: UUID?
    func answer(_ yes: Bool) { let pending = confirmation; confirmation = nil; confirmationID = nil; question = nil; pending?.resume(returning: yes) }

    private func scheduleLifecycle(_ state: String) {
        guard !session.isEmpty else { return }
        let id = session
        lifecycle = (id, state)
        let previous = lifecycleTask
        lifecycleTask = Task {
            if let previous { await previous.value }
            do {
                try await call { try $0.browserSession(session: id, state: state) }
                if lifecycle?.0 == id && lifecycle?.1 == state { lifecycle = nil }
            } catch { problem = "The browser change has not reached the box." }
        }
    }
    func takeOver() {
        paused = true; generation += 1; answer(false); web?.stopLoading()
        Task { _ = try? await js("spriteBrowser.invalidate()") }
        scheduleLifecycle("paused")
    }
    func handBack() async {
        guard active else { return }
        if let lifecycleTask { await lifecycleTask.value }
        do {
            sites = try await call { try $0.browserSites() }
            try permit(web.url)
            _ = try await js("spriteBrowser.invalidate()")
            let id = session
            try await call { try $0.browserSession(session: id, state: "active") }
            lifecycle = nil; paused = false; problem = ""
        } catch { problem = error.localizedDescription }
    }
    func surface(_ visible: Bool) { surfaceVisible = visible }
    func close() {
        generation += 1; answer(false); web?.stopLoading(); scheduleLifecycle("ended")
        session = ""; showing = false; paused = false
    }
    func openManual() async {
        do { try await prepare(); sites = try await call { try $0.browserSites() }; paused = true; showing = true }
        catch { problem = error.localizedDescription }
    }
    func browse(_ input: String) {
        do { let url = URL(string: input.contains("://") ? input : "https://" + input); try permit(url); web.load(URLRequest(url: url!)) }
        catch { problem = error.localizedDescription }
    }
    func allowBlocked() async {
        guard let host = blockedHost else { return }
        do { let current = try await call { try $0.browserSites() }; sites = try await call { try $0.setBrowserSites(hosts: current + [host]) }; blockedHost = nil }
        catch { problem = error.localizedDescription }
    }
    func clearData() async {
        close()
        do { try await prepare() } catch { problem = error.localizedDescription; return }
        guard let web else { return }
        web.loadHTMLString("", baseURL: nil)
        await web.configuration.websiteDataStore.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
        outcomes = [:]
        if let journal { try? JSONEncoder().encode(outcomes).write(to: journal, options: [.atomic, .completeFileProtection]) }
    }
    private func cleanURL(_ url: URL?) -> String {
        guard let url, var c = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return "" }
        c.query = nil; c.fragment = nil; c.user = nil; c.password = nil
        return c.url?.absoluteString ?? ""
    }
    private func permit(_ url: URL?) throws {
        guard let url, url.scheme?.lowercased() == "https", let raw = url.host, url.user == nil, url.password == nil, url.port == nil || url.port == 443 else { throw failure("use an HTTPS website on its standard port") }
        let host = raw.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
        guard sites.contains(host) else { blockedHost = host; throw failure("Sprite cannot use \(host) yet") }
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.shouldPerformDownload { navigationError = "downloads are not supported"; decisionHandler(.cancel); return }
        if action.targetFrame?.isMainFrame == true || action.targetFrame == nil {
            do { try permit(action.request.url) }
            catch { navigationError = error.localizedDescription; problem = navigationError; decisionHandler(.cancel); return }
        }
        decisionHandler(.allow)
    }
    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if !response.canShowMIMEType || (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased().contains("attachment") == true {
            navigationError = "downloads are not supported"; decisionHandler(.cancel); return
        }
        if response.isForMainFrame {
            do { try permit(response.response.url) }
            catch { navigationError = error.localizedDescription; decisionHandler(.cancel); return }
        }
        decisionHandler(.allow)
    }
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { navigationVersion += 1 }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { address = cleanURL(webView.url) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { navigationError = "the page could not load" }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { if navigationError.isEmpty { navigationError = "the page could not load" } }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { takeOver(); problem = "The browser stopped. Reload the page." }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        do { try permit(navigationAction.request.url); webView.load(navigationAction.request) }
        catch { navigationError = error.localizedDescription }
        return nil
    }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) { if notices.count < 20 { notices.append("alert dismissed") }; completionHandler() }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) { if notices.count < 20 { notices.append("confirm cancelled") }; completionHandler(false) }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) { if notices.count < 20 { notices.append("prompt cancelled") }; completionHandler(nil) }
}
