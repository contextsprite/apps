import SwiftUI

/// The paired app and its foreground requests for attention.
struct MainView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.scenePhase) private var phase

    @State private var previousIDs: Set<String>?
    @State private var bannerIDs: Set<String> = []
    @State private var tapID = UUID()
    @State private var leftAt: Date?

    var body: some View {
        TabView(selection: $model.tab) {
            // What to act on, what Sprite is thinking about, the
            // conversation, and the box itself.
            TodayView().id(model.dashboardID)
                .tabItem { Label("Today", systemImage: "checklist") }
                .badge(model.desk.count)
                .tag(0)
            MindView()
                .tabItem { Label("Mind", systemImage: "brain.head.profile") }
                .tag(2)
            ChatView().outOfReach()
                .tabItem { Label("Sprite", systemImage: "bubble.left.fill") }
                .tag(4)
            BoxHomeView()
                .tabItem { Label("Box", systemImage: "shippingbox.fill") }
                .badge(model.troubles)
                .tag(1)
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            let visible = model.desk.open.filter { bannerIDs.contains($0.id) }
            if phase == .active, model.tab != 0, !model.locked, !model.offline, let first = visible.first {
                AttentionBanner(title: visible.count == 1 ? first.line : "\(visible.count) new things to decide") {
                    bannerIDs.removeAll()
                    // Return to the top even if the page was left deep in a detail.
                    model.dashboardID = UUID()
                    model.tab = 0
                } dismiss: {
                    bannerIDs.removeAll()
                }
            }
        }
        .modifier(BrowserPresentation(browser: model.browser))
        .modifier(SharedSheets(browser: model.browser, layer: .app))
        .sheet(isPresented: $model.showSettings, onDismiss: { model.settingsClosed() }) { SettingsView().environmentObject(model) }
        .modifier(TalkSheets(over: false))
        // Only over a page: Settings, when it is asked for, comes instead.
        .sheet(item: $model.over, onDismiss: { Task { await model.loadToday() } }) { TalkSheet(open: $0).environmentObject(model) }
        .onChange(of: phase) {
            model.browser.foreground(phase == .active)
            if phase == .background { leftAt = .now }
            if phase == .active, let left = leftAt {
                leftAt = nil
                model.backAfter(Date.now.timeIntervalSince(left))
            }
        }
        .onAppear { model.browser.foreground(phase == .active) }
        .onDisappear { model.browser.foreground(false) }
        .onReceive(NotificationCenter.default.publisher(for: .spriteTapped)) { _ in
            tapID = UUID()
        }
        .task { await model.startChat() }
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
                let current = Set(model.desk.open.map(\.id))
                if let previous = previousIDs {
                    bannerIDs.formIntersection(current)
                    let new = current.subtracting(previous)
                    bannerIDs.formUnion(new)
                    // The banner is not where VoiceOver is looking: say it.
                    if let first = model.desk.open.first(where: { new.contains($0.id) }) {
                        AccessibilityNotification.Announcement("To decide: \(first.line)").post()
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
    }
}

/// What a page of the app can lie under.
enum Layer { case app, over, settings }

/// What an answer in a conversation opens. The conversation is a page of its
/// own or lies over another one, and only the one in front can show these.
struct TalkSheets: ViewModifier {
    @EnvironmentObject var model: AppModel
    let over: Bool

    private var front: Bool { (model.over != nil) == over }

    func body(content: Content) -> some View {
        content
            .sheet(isPresented: Binding(get: { front && model.showApprovals }, set: { if front { model.showApprovals = $0 } })) { ApprovalsView().environmentObject(model) }
            .sheet(item: Binding(get: { front ? model.shownView : nil }, set: { if front { model.shownView = $0 } })) { ViewSheet(link: $0) }
    }
}

/// A conversation opened from a card, over the page the card is on.
struct TalkSheet: View {
    @EnvironmentObject var model: AppModel
    let open: AppModel.OpenChat

    var body: some View {
        NavigationStack {
            Conversation(open: open, over: true)
                .navigationDestination(for: String.self) { WorkflowView(id: $0) }
        }
        .modifier(SharedSheets(browser: model.browser, layer: .over))
        .modifier(TalkSheets(over: true))
    }
}

/// The sheets that can come up over the app, over a conversation that lies
/// over it, and over Settings. Two views cannot each show the same one, so
/// only the one in front does.
struct SharedSheets: ViewModifier {
    @EnvironmentObject var model: AppModel
    @ObservedObject var browser: BrowserController
    let layer: Layer

    private var front: Bool { layer == (model.showSettings ? .settings : model.over != nil ? .over : .app) }

    private func here(_ shown: ReferenceWritableKeyPath<AppModel, Bool>) -> Binding<Bool> {
        Binding(get: { front && model[keyPath: shown] }, set: { if front { model[keyPath: shown] = $0 } })
    }

    func body(content: Content) -> some View {
        content
            // What went wrong, wherever in the app it did.
            .alert("Sprite", isPresented: Binding(get: { front && model.message != nil }, set: { _ in }), presenting: model.message) { _ in
                Button("OK") { model.message = nil }
            } message: { Text($0) }
            .sheet(isPresented: here(\.showAssistants)) { AssistantsView().environmentObject(model) }
            .sheet(isPresented: here(\.showBox), onDismiss: { model.boxPath = [] }) { BoxView().environmentObject(model) }
            .sheet(isPresented: here(\.showUpdates)) { UpdatesView().environmentObject(model) }
            .sheet(item: Binding(get: { front ? model.reporting : nil }, set: { if front { model.reporting = $0 } })) { ProblemSheet(draft: $0).environmentObject(model) }
            .sheet(isPresented: Binding(get: { front && browser.showing }, set: { if front { browser.showing = $0 } })) { BrowserView(browser: browser) }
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
                        Text("To decide").font(.caption.weight(.medium))
                        Text(title).font(.subheadline.bold()).lineLimit(2)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.leading, 14)
                .padding(.vertical, 10)
                .contentShape(Rectangle())
            }
            .accessibilityHint("Open Today")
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
