import SwiftUI
import WebKit

/// A view to open from anywhere in the app.
struct ViewLink: Identifiable, Hashable {
    let id: String
    let title: String

    /// The day page, which every box has.
    static let day = "day"
}

/// A view from the box, shown as a sheet: a page drawn from the person's
/// data. It is shown where it can reach nothing: no network, nothing
/// kept, no way to another page.
struct ViewSheet: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let link: ViewLink
    @State private var page: String?
    @State private var problem: String?

    var body: some View {
        NavigationStack {
            Group {
                if let page {
                    SealedPage(html: page).ignoresSafeArea(edges: .bottom)
                } else if let problem {
                    ContentUnavailableView("This view could not be drawn", systemImage: "exclamationmark.triangle", description: Text(problem))
                } else {
                    ProgressView()
                }
            }
            .navigationTitle(link.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("Done") { dismiss() } }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Draw again", systemImage: "arrow.clockwise") { Task { await load() } }
                }
            }
            .task { await load() }
        }
    }

    private func load() async {
        let id = link.id
        do {
            page = try await model.core { try $0.viewPage(id: id) }
            problem = nil
        } catch {
            page = nil
            // A box from before the day page does not know it.
            let said = model.text(error)
            problem = id == ViewLink.day && said.localizedCaseInsensitiveContains("no such view")
                ? "Your box needs an update to show this page. Update it under Box, Your box."
                : said
        }
    }
}

/// A web view that shows one document and can load nothing else.
struct SealedPage: UIViewRepresentable {
    let html: String

    func makeCoordinator() -> Sealed { Sealed() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = context.coordinator
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        context.coordinator.show(html, in: web)
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {
        context.coordinator.show(html, in: web)
    }

    final class Sealed: NSObject, WKNavigationDelegate {
        private var shown: String?
        /// Every request the page could make is refused, whatever its own policy says.
        private static let nothing = #"[{"trigger":{"url-filter":".*"},"action":{"type":"block"}}]"#

        func show(_ html: String, in web: WKWebView) {
            guard html != shown else { return }
            shown = html
            WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "sprite-sealed", encodedContentRuleList: Self.nothing) { rules, _ in
                // Without the rules nothing is shown at all.
                guard let rules else { return }
                DispatchQueue.main.async {
                    web.configuration.userContentController.removeAllContentRuleLists()
                    web.configuration.userContentController.add(rules)
                    web.loadHTMLString(html, baseURL: nil)
                }
            }
        }

        /// Only the document itself: a link or a script cannot take the view anywhere.
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            let own = action.navigationType == .other && (action.request.url?.absoluteString == "about:blank")
            decisionHandler(own ? .allow : .cancel)
        }
    }
}
