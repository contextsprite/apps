import SwiftUI

/// The app once paired: Dashboard, Sources, Notes and Workflows along the bottom.
struct MainView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        TabView(selection: $model.tab) {
            DashboardView()
                .tabItem { Label("Dashboard", systemImage: "square.grid.2x2.fill") }
                .badge(model.waitingApprovals + model.waitingWorkflows)
                .tag(0)
            PluginsView()
                .tabItem { Label("Sources", systemImage: "puzzlepiece.extension.fill") }
                .badge(model.sources.filter { $0.state == "trouble" }.count)
                .tag(1)
            NotesListView()
                .tabItem { Label("Notes", systemImage: "note.text") }
                .tag(2)
            WorkflowsView()
                .tabItem { Label("Workflows", systemImage: "arrow.triangle.branch") }
                .badge(model.waitingWorkflows)
                .tag(3)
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

/// The first tab: how the box is, what waits for the person, what is
/// connected, who may read it, and what assistants did lately.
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
                            Button { if !notice.workflowId.isEmpty { model.tab = 3 } } label: {
                                HStack(alignment: .top, spacing: 12) {
                                    SymbolTile(symbol: "bell.fill", tint: .spriteSky, size: 36)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(notice.title).font(.headline)
                                        if !notice.text.isEmpty { Text(notice.text).font(.footnote).foregroundStyle(.secondary).lineLimit(3) }
                                        Text(Date(timeIntervalSince1970: TimeInterval(notice.at)), style: .relative).font(.caption).foregroundStyle(.secondary)
                                    }
                                }
                            }.foregroundStyle(.primary)
                        }
                    }
                }

                Section("Sources") {
                    if model.sources.isEmpty {
                        Button { model.tab = 1 } label: { Label("Nothing is connected yet. Add a source.", systemImage: "puzzlepiece.extension") }
                    }
                    ForEach(model.sources, id: \.id) { source in
                        Button { model.tab = 1 } label: { SourceLine(source: source) }.foregroundStyle(.primary)
                    }
                }

                Section("Assistants") {
                    ForEach(model.assistants, id: \.agentId) { assistant in
                        Button { model.showAssistants = true } label: {
                            HStack(spacing: 12) {
                                SymbolTile(symbol: "sparkles", tint: assistant.canWrite ? .spriteAmber : .spriteSky, size: 36)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(assistant.name).font(.headline)
                                    Text(may(assistant)).font(.footnote).foregroundStyle(.secondary)
                                }
                            }
                        }.foregroundStyle(.primary)
                    }
                    Button { model.showAssistants = true } label: {
                        Label(model.assistants.isEmpty ? "Connect an assistant" : "Manage assistants", systemImage: model.assistants.isEmpty ? "plus" : "slider.horizontal.3")
                    }
                }

                if !model.activity.isEmpty {
                    Section {
                        ForEach(Array(model.activity.enumerated()), id: \.offset) { _, entry in
                            VStack(alignment: .leading, spacing: 2) {
                                Text("\(entry.agent) \(did(entry))").font(.subheadline)
                                HStack(spacing: 6) {
                                    Text(Date(timeIntervalSince1970: TimeInterval(entry.at)), style: .relative)
                                    if !entry.ok { Text("refused").foregroundStyle(Color.spriteAmber) }
                                }.font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    } header: {
                        Text("What assistants did lately")
                    } footer: {
                        Text("Every read and change by an assistant is logged on your box, next to the data.")
                    }
                }
            }
            .navigationTitle("Sprite")
            .refreshable { await model.refresh(); await model.loadOverview() }
            .task { await model.refresh() }
        }
    }

    private var boxSymbol: String { model.offline ? "wifi.slash" : model.locked ? "lock.fill" : "lock.open.fill" }

    private func may(_ assistant: AssistantRow) -> String {
        var parts = [assistant.canWrite ? "Reads and edits notes" : "Reads notes"]
        switch assistant.mail {
        case "read": parts.append("reads mail")
        case "send": parts.append("reads mail, drafts for you to send")
        default: break
        }
        let names = model.plugins.filter { assistant.plugins.contains($0.id) }.map { $0.name.lowercased() }
        if !names.isEmpty { parts.append("uses " + names.joined(separator: ", ")) }
        return parts.joined(separator: " · ")
    }

    /// An access-log line in words.
    private func did(_ entry: AccessRow) -> String {
        let detail = entry.detail.isEmpty ? "" : ": \(entry.detail)"
        switch entry.tool {
        case "search": return "searched" + (entry.detail.isEmpty ? "" : " (\(entry.detail.replacingOccurrences(of: "query: ", with: "")))")
        case "get": return "read an item"
        case "save": return "saved" + detail
        case "update": return "edited a note"
        case "send_email": return "asked to send an email" + detail.replacingOccurrences(of: ": to ", with: " to ")
        case "schema": return "looked at what is here"
        case "sources": return "looked at your sources"
        case "refresh": return "asked a source to look for new items"
        case "request_status": return "checked on a request"
        default: return "used \(entry.tool)"
        }
    }
}
