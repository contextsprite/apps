import SwiftUI

/// The app once paired: Dashboard, Notes, Workflows and Settings along the bottom.
struct MainView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.scenePhase) private var phase

    var body: some View {
        TabView(selection: $model.tab) {
            ChatView()
                .tabItem { Label("Sprite", systemImage: "bubble.left.and.bubble.right.fill") }
                .tag(4)
            DashboardView()
                .tabItem { Label("Dashboard", systemImage: "square.grid.2x2.fill") }
                .badge(model.waitingApprovals + model.waitingWorkflows)
                .tag(0)
            NotesListView()
                .tabItem { Label("Notes", systemImage: "note.text") }
                .tag(2)
            WorkflowsView()
                .tabItem { Label("Workflows", systemImage: "arrow.triangle.branch") }
                .badge(model.waitingWorkflows)
                .tag(3)
            SettingsView()
                .tabItem { Label("Settings", systemImage: "gearshape.fill") }
                .badge(model.sources.filter { $0.state == "trouble" }.count)
                .tag(1)
        }
        .sheet(isPresented: $model.showAssistants) { AssistantsView().environmentObject(model) }
        .sheet(isPresented: $model.showBox) { BoxView().environmentObject(model) }
        .sheet(isPresented: $model.showApprovals) { ApprovalsView().environmentObject(model) }
        .modifier(BrowserPresentation(browser: model.browser))
        .sheet(item: $model.shownView) { ViewSheet(link: $0) }
        .onChange(of: phase) { model.browser.foreground(phase == .active) }
        .onAppear { model.browser.foreground(phase == .active) }
        .onDisappear { model.browser.foreground(false) }
        .task { await watch() }
    }

    /// Sources change state on their own; keep the overview fresh while the app is open.
    private func watch() async {
        while !Task.isCancelled {
            await model.loadOverview()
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
        content.sheet(isPresented: $browser.showing) {
            BrowserView(browser: browser)
        }
    }
}
