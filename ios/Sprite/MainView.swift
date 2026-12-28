import SwiftUI

/// The paired app and its foreground requests for attention.
struct MainView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.scenePhase) private var phase

    @State private var previousIDs: Set<String>?
    @State private var bannerIDs: Set<String> = []
    @State private var tapID = UUID()

    var body: some View {
        TabView(selection: $model.tab) {
            // Three places: the conversation, what is on Sprite's mind, and
            // the box itself. Notes and Workflows are pages under Mind.
            ChatView().outOfReach()
                .tabItem { Label("Sprite", systemImage: "bubble.left.fill") }
                .tag(4)
            DashboardView().id(model.dashboardID)
                .tabItem { Label("Mind", systemImage: "brain.head.profile") }
                .badge(model.attentionItems.count)
                .tag(0)
            SettingsView()
                .tabItem { Label("Box", systemImage: "lock.fill") }
                .badge(model.sources.filter { $0.state == "trouble" }.count + ((model.modelInfo?.trouble.isEmpty ?? true) ? 0 : 1))
                .tag(1)
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            let visible = model.attentionItems.filter { bannerIDs.contains($0.id) }
            if phase == .active, !model.locked, !model.offline, let first = visible.first {
                AttentionBanner(title: visible.count == 1 ? first.title : "\(visible.count) new items need attention") {
                    bannerIDs.removeAll()
                    // Return to the top even if the dashboard was left deep in a detail page.
                    model.dashboardID = UUID()
                    model.tab = 0
                } dismiss: {
                    bannerIDs.removeAll()
                }
            }
        }
        // What went wrong, wherever in the app it did.
        .alert("Sprite", isPresented: .constant(model.message != nil), presenting: model.message) { _ in
            Button("OK") { model.message = nil }
        } message: { Text($0) }
        .sheet(isPresented: $model.showAssistants) { AssistantsView().environmentObject(model) }
        .sheet(isPresented: $model.showBox, onDismiss: { model.boxPath = [] }) { BoxView().environmentObject(model) }
        .sheet(isPresented: $model.showUpdates) { UpdatesView().environmentObject(model) }
        .sheet(isPresented: $model.showApprovals) { ApprovalsView().environmentObject(model) }
        .sheet(item: $model.reporting) { ProblemSheet(draft: $0).environmentObject(model) }
        .modifier(BrowserPresentation(browser: model.browser))
        .sheet(item: $model.shownView) { ViewSheet(link: $0) }
        .onChange(of: phase) { model.browser.foreground(phase == .active) }
        .onAppear { model.browser.foreground(phase == .active) }
        .onDisappear { model.browser.foreground(false) }
        .onReceive(NotificationCenter.default.publisher(for: .spriteTapped)) { _ in
            tapID = UUID()
        }
        .task(id: phase == .active ? tapID : nil) {
            previousIDs = nil
            bannerIDs.removeAll()
            if phase == .active { await watch() }
        }
    }

    /// Sources change state on their own; keep the overview fresh while the app is open.
    private func watch() async {
        while !Task.isCancelled {
            await model.routePendingTap()
            await model.loadOverview()
            guard !Task.isCancelled, phase == .active else { return }
            if !model.offline && !model.locked {
                // First successful foreground snapshot establishes the baseline.
                // Compare completed polls so a notice and its card arrive together.
                let current = Set(model.attentionItems.map(\.id))
                if let previous = previousIDs {
                    bannerIDs.formIntersection(current)
                    let new = current.subtracting(previous)
                    bannerIDs.formUnion(new)
                    // The banner is not where VoiceOver is looking: say it.
                    if let first = model.attentionItems.first(where: { new.contains($0.id) }) {
                        AccessibilityNotification.Announcement("Needs attention: \(first.title)").post()
                    }
                }
                previousIDs = current
            }
            try? await Task.sleep(for: .seconds(5))
        }
    }
}

/// One line that stands for a whole page: its name, and in a few words
/// what is there.
struct SummaryLine: View {
    let title: String
    let symbol: String
    let value: String
    let trouble: Bool

    var body: some View {
        HStack(spacing: 8) {
            Label(title, systemImage: symbol)
            Spacer()
            if trouble { Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Color.spriteAmber) }
            Text(value).foregroundStyle(.secondary).lineLimit(1)
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
        }
    }
}

struct BrowserPresentation: ViewModifier {
    @ObservedObject var browser: BrowserController
    func body(content: Content) -> some View {
        content
            .background { BrowserBehind(browser: browser) }
            .overlay(alignment: .top) { BrowserBar(browser: browser).animation(.snappy, value: browser.working) }
            .sheet(isPresented: $browser.showing) {
                BrowserView(browser: browser)
            }
    }
}


/// The same eligibility rules drive the dashboard, tab count and foreground banner.
extension AppModel {
    var dashboardNotices: [NoticeRow] {
        let represented = Set(cards.map(\.run).filter { !$0.isEmpty })
        return notices.filter { !represented.contains($0.run) }
    }

    func canAnswer(_ notice: NoticeRow) -> Bool {
        !notice.choices.isEmpty && !notice.run.isEmpty &&
            notices.first { $0.run == notice.run }?.seq == notice.seq
    }

    var attentionCards: [CardRow] {
        cards.filter { $0.urgent || !$0.choices.isEmpty }
    }

    struct AttentionItem {
        let id: String
        let title: String
    }

    var attentionItems: [AttentionItem] {
        var items = approvals.filter { $0.state == "waiting" }.map {
            AttentionItem(id: "approval:\($0.id)", title: "A message needs your approval")
        }
        for workflow in workflows where workflow.waiting {
            items.append(AttentionItem(id: "proposal:\(workflow.id)", title: "Review workflow · \(workflow.name)"))
        }
        for card in attentionCards {
            let key = card.run.isEmpty ? card.workflowId : card.run
            // The same run can ask a second question between two polls: each
            // question is a notice of its own. A card that is only drawn again,
            // such as a map with newer traffic, is not a new question.
            let asked = notices.first { $0.run == card.run }.map { String($0.seq) } ?? card.choices.joined(separator: ",")
            let question = card.choices.isEmpty ? "" : ":\(asked)"
            items.append(AttentionItem(id: "card:\(key)\(question)", title: card.name))
        }
        for notice in dashboardNotices where canAnswer(notice) {
            items.append(AttentionItem(id: "notice:\(notice.seq)", title: notice.title))
        }
        return items
    }
}

private struct AttentionBanner: View {
    let title: String
    let open: () -> Void
    let dismiss: () -> Void

    var body: some View {
        HStack(spacing: 0) {
            Button(action: open) {
                HStack(spacing: 10) {
                    Image(systemName: "bell.fill").foregroundStyle(Color.spriteAmber)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Needs attention").font(.caption.weight(.medium))
                        Text(title).font(.subheadline.bold()).lineLimit(2)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.leading, 14)
                .padding(.vertical, 10)
                .contentShape(Rectangle())
            }
            .accessibilityHint("Open Mind")
            Button(action: dismiss) {
                Image(systemName: "xmark")
                    .frame(width: 48, height: 48)
                    .contentShape(Rectangle())
            }
            .accessibilityLabel("Dismiss notification")
        }
        .buttonStyle(.borderless)
        .tint(Color.spriteCream)
        .foregroundStyle(Color.spriteCream)
        .background(Color.spriteNavy, in: RoundedRectangle(cornerRadius: 16))
        .padding(.horizontal, 12)
        .padding(.vertical, 4)
    }
}
