import SwiftUI

/// The app once paired: Dashboard, Notes, Workflows and Settings along the bottom.
struct MainView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        TabView(selection: $model.tab) {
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

/// The first tab: how the box is, what waits for the person, what the box
/// told them, a line each for sources and assistants, and what assistants
/// did lately.
struct DashboardView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Button { model.showBox = true } label: {
                        HStack(spacing: 12) {
                            SymbolTile(symbol: boxSymbol, tint: model.locked || model.offline ? .spriteAmber : .spriteSky, size: 44)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(model.offline ? "Your box is out of reach" : model.locked ? "Your box is locked" : "Your box is open").font(.headline)
                                Text(model.offline ? "Notes are saved on this device and sync later." : model.locked ? "It restarted. Tap to unlock it with this device." : "Unlocked with your key. Tap for updates and locking.")
                                    .font(.footnote).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                        }
                    }.foregroundStyle(.primary)
                }

                if model.waitingApprovals > 0 && !model.locked {
                    Section("Waiting for you") {
                        Button { model.showApprovals = true } label: {
                            HStack(spacing: 12) {
                                SymbolTile(symbol: "paperplane.fill", tint: .spriteAmber, size: 36)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(model.waitingApprovals == 1 ? "A message is waiting for your OK" : "\(model.waitingApprovals) messages are waiting for your OK").font(.headline)
                                    Text("An assistant wrote it. Nothing is sent until you say so.").font(.footnote).foregroundStyle(.secondary)
                                }
                            }
                        }.foregroundStyle(.primary)
                    }
                }

                if model.waitingWorkflows > 0 && !model.locked {
                    Section(model.waitingApprovals > 0 ? "" : "Waiting for you") {
                        Button { model.tab = 3 } label: {
                            HStack(spacing: 12) {
                                SymbolTile(symbol: "arrow.triangle.branch", tint: .spriteAmber, size: 36)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(model.waitingWorkflows == 1 ? "A workflow is waiting for your yes" : "\(model.waitingWorkflows) workflows are waiting for your yes").font(.headline)
                                    Text("An assistant wrote it. It does nothing until you switch it on.").font(.footnote).foregroundStyle(.secondary)
                                }
                            }
                        }.foregroundStyle(.primary)
                    }
                }

                if !model.notices.isEmpty {
                    Section("Your box told you") {
                        ForEach(model.notices, id: \.seq) { notice in
                            VStack(alignment: .leading, spacing: 8) {
                                Button { if !notice.workflowId.isEmpty { model.tab = 3 } } label: {
                                    HStack(alignment: .top, spacing: 12) {
                                        SymbolTile(symbol: answerable(notice) ? "questionmark.bubble.fill" : "bell.fill", tint: .spriteSky, size: 36)
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(notice.title).font(.headline)
                                            if !notice.text.isEmpty { Text(notice.text).font(.footnote).foregroundStyle(.secondary).lineLimit(3) }
                                            Text(Date(timeIntervalSince1970: TimeInterval(notice.at)), style: .relative).font(.caption).foregroundStyle(.secondary)
                                        }
                                    }
                                }.foregroundStyle(.primary)
                                // Only the latest thing a run said can still be answered.
                                if answerable(notice) { AnswerButtons(run: notice.run, choices: notice.choices) }
                            }
                        }
                    }
                }

                Section {
                    Button { model.openSettings(.sources) } label: {
                        SummaryLine(title: "Sources", symbol: "puzzlepiece.extension.fill", value: sourcesLine, trouble: model.sources.contains { $0.state == "trouble" })
                    }.foregroundStyle(.primary)
                    Button { model.showAssistants = true } label: {
                        SummaryLine(title: "Assistants", symbol: "sparkles", value: assistantsLine, trouble: false)
                    }.foregroundStyle(.primary)
                }

                if !model.activity.isEmpty {
                    Section {
                        ForEach(Array(model.activity.enumerated()), id: \.offset) { _, entry in
                            VStack(alignment: .leading, spacing: 2) {
                                Text("\(entry.agent) \(entry.did)").font(.subheadline)
                                HStack(spacing: 6) {
                                    Text(Date(timeIntervalSince1970: TimeInterval(entry.at)), style: .relative)
                                    if !entry.ok { Text("refused").foregroundStyle(Color.spriteAmber) }
                                }.font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    } header: {
                        Text("What assistants did lately")
                    }
                }
            }
            .navigationTitle("Sprite")
            .refreshable { await model.refresh(); await model.loadOverview() }
            .task { await model.refresh() }
        }
    }

    private var boxSymbol: String { model.offline ? "wifi.slash" : model.locked ? "lock.fill" : "lock.open.fill" }

    /// The names of what is connected, or that nothing is.
    private var sourcesLine: String {
        let names = model.plugins.filter { plugin in model.sources.contains { $0.connector == plugin.id } }.map(\.name)
        return names.isEmpty ? "None yet" : names.joined(separator: ", ")
    }

    private var assistantsLine: String {
        model.assistants.isEmpty ? "None yet" : model.assistants.map(\.name).joined(separator: ", ")
    }

    /// A notice still asks for an answer while it is the last one its run sent.
    private func answerable(_ notice: NoticeRow) -> Bool {
        !notice.choices.isEmpty && !notice.run.isEmpty && model.notices.first { $0.run == notice.run }?.seq == notice.seq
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
