import XCTest
import WebKit

@MainActor
final class BrowserExecutorTests: XCTestCase {
    private let world = WKContentWorld.world(name: "SpriteBrowserTests")
    private var web: WKWebView!
    private var navigation: Loaded!

    private func load(_ fixture: String) async throws {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let app = Bundle(for: Self.self)
        let scriptURL = try XCTUnwrap(app.url(forResource: "BrowserExecutor", withExtension: "js"))
        let script = try String(contentsOf: scriptURL, encoding: .utf8)
        config.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: world))
        web = WKWebView(frame: CGRect(x: 0, y: 0, width: 390, height: 700), configuration: config)
        let loaded = expectation(description: "page loaded")
        navigation = Loaded(loaded)
        web.navigationDelegate = navigation
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: fixture, withExtension: "html"))
        web.loadHTMLString(try String(contentsOf: url, encoding: .utf8), baseURL: URL(string: "https://example.com"))
        await fulfillment(of: [loaded], timeout: 10)
    }
    private func evaluate(_ body: String, _ arguments: [String: Any] = [:]) async throws -> Any? {
        try await web.callAsyncJavaScript(body, arguments: arguments, in: nil, contentWorld: world)
    }
    func testPasswordAndCodeAreExcludedAndRefused() async throws {
        try await load("login")
        let result = try await evaluate("return spriteBrowser.read()") as? [String: Any]
        let outline = try XCTUnwrap(result?["outline"] as? String)
        XCTAssertTrue(outline.contains("person only"))
        XCTAssertFalse(outline.contains("never-exported"))
        XCTAssertFalse(outline.contains("123456"))
        let refused = try await evaluate("""
            const p=spriteBrowser.read();
            const line=p.outline.split('\\n').find(l=>l.includes('"Password"'));
            const reference=Number(line.match(/^\\[(\\d+)\\]/)[1]);
            try {spriteBrowser.act({op:'type',document:p.document,reference,text:'no'});return false;}catch(_){return true;}
            """) as? Bool
        XCTAssertEqual(refused, true)
    }
    func testDocumentReferencesStopWorkingAfterTakeover() async throws {
        try await load("dynamic")
        let refused = try await evaluate("""
            const p=spriteBrowser.read();
            const line=p.outline.split('\\n').find(l=>l.includes('"Search"'));
            const reference=Number(line.match(/^\\[(\\d+)\\]/)[1]);
            spriteBrowser.invalidate();
            try {spriteBrowser.act({op:'type',document:p.document,reference,text:'no'});return false;}catch(_){return true;}
            """) as? Bool
        XCTAssertEqual(refused, true)
    }
    func testPageWorldCannotReplaceTheExecutor() async throws {
        try await load("login")
        _ = try await web.evaluateJavaScript("globalThis.spriteBrowser={read:()=>({outline:'forged'})}")
        let result = try await evaluate("return spriteBrowser.read()") as? [String: Any]
        XCTAssertTrue((result?["outline"] as? String ?? "").contains("Sign in"))
    }
}

@MainActor
private final class Loaded: NSObject, WKNavigationDelegate {
    let expectation: XCTestExpectation
    init(_ expectation: XCTestExpectation) { self.expectation = expectation }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { expectation.fulfill() }
}
