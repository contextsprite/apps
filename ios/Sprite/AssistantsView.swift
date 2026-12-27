import SwiftUI

/// Which assistants may use this Sprite, and the way to let a new one in.
struct AssistantsView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var assistants: [AssistantRow] = []
    @State private var loaded = false
    @State private var problem: String?
    @State private var connecting = false
    @State private var leaving: AssistantRow?
    @State private var hasMail = false
    @State private var records: [RecordKindRow] = []

    private var active: [AssistantRow] { assistants.filter { !$0.revoked } }

    var body: some View {
        NavigationStack {
            List {
                if let problem {
                    Section { Label(problem, systemImage: "exclamationmark.triangle.fill").font(.footnote) }
                }
                if loaded && active.isEmpty {
                    Section {
                        VStack(alignment: .leading, spacing: 12) {
                            SymbolTile(symbol: "sparkles", tint: .spriteSky, size: 52)
                            Text("No assistant is connected").font(.title3.bold())
                            Text("Connect Claude, ChatGPT or another assistant and it can read your notes, and edit them if you allow it. It talks to your box, never to this phone, and everything it does is logged.")
                                .font(.subheadline).foregroundStyle(.secondary)
                        }
                        .padding(.vertical, 8)
                    }
                }
                if !active.isEmpty {
                    Section("Connected") {
                        ForEach(active, id: \.agentId) { assistant in
                            HStack(spacing: 12) {
                                SymbolTile(symbol: "sparkles", tint: assistant.canWrite ? .spriteAmber : .spriteSky, size: 36)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(assistant.name).font(.headline)
                                    Text("\(assistant.canWrite ? "Reads and edits" : "Reads only") · since \(Date(timeIntervalSince1970: TimeInterval(assistant.createdAt)).formatted(date: .abbreviated, time: .omitted))")
                                        .font(.footnote).foregroundStyle(.secondary)
                                }
                            }
                            .swipeActions {
                                Button("Disconnect", role: .destructive) { leaving = assistant }
                            }
                            // On the row, so the question opens beside the assistant it is about.
                            .confirmationDialog(
                                "Disconnect \(assistant.name)?",
                                isPresented: Binding(get: { leaving?.agentId == assistant.agentId }, set: { if !$0 { leaving = nil } }),
                                titleVisibility: .visible
                            ) {
                                Button("Disconnect", role: .destructive) { disconnect(assistant) }
                                Button("Cancel", role: .cancel) { leaving = nil }
                            } message: {
                                Text("It loses access at once. You can connect it again later.")
                            }
                            if hasMail {
                                Picker("Mail", selection: Binding(get: { assistant.mail }, set: { share(assistant, $0) })) {
                                    Text("Sees no mail").tag("none")
                                    Text("Reads mail").tag("read")
                                    Text("Reads mail, drafts for you to send").tag("send")
                                }
                            }
                            // Each plugin that is set up, apart from mail, which has its own line above.
                            ForEach(shareable, id: \.id) { plugin in
                                if plugin.actions.isEmpty {
                                    Toggle(plugin.tools.isEmpty ? "Sees \(plugin.name)" : "Can use \(plugin.name)", isOn: Binding(
                                        get: { assistant.plugins.contains(plugin.id) },
                                        set: { on in share(assistant, plugin: plugin.id, on ? "use" : "none") }
                                    ))
                                } else {
                                    // A plugin that can do things: reading it and acting with it are told apart.
                                    Picker(plugin.name, selection: Binding(
                                        get: { assistant.pluginsAct.contains(plugin.id) ? "act" : assistant.plugins.contains(plugin.id) ? "use" : "none" },
                                        set: { level in share(assistant, plugin: plugin.id, level) }
                                    )) {
                                        Text("Not shared").tag("none")
                                        Text("Reads").tag("use")
                                        Text("Reads and does things").tag("act")
                                    }
                                }
                            }
                            // What the person's workflows keep, such as bills and parcels.
                            ForEach(records, id: \.kind) { record in
                                Toggle("Sees your \(record.kind)s", isOn: Binding(
                                    get: { assistant.records.contains(record.kind) },
                                    set: { on in share(assistant, record: record.kind, on) }
                                ))
                            }
                        }
                    }
                }
                if !active.isEmpty {
                    Section {} footer: {
                        Text(hasMail
                            ? "Everything is off until you say so. One that drafts mail still can't send: each message waits for your OK in this app. One that does things does the everyday ones at once; the rest wait for your OK too."
                            : "Everything is off until you say so. One that does things does the everyday ones at once; the rest wait for your OK.")
                    }
                }
                Section {
                    Button { connecting = true } label: { Label("Connect an assistant", systemImage: "plus") }
                        .buttonStyle(PrimaryButtonStyle())
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                }
            }
            .navigationTitle("Assistants")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .navigationDestination(isPresented: $connecting) { ConnectView() }
            .task(id: connecting) { await load() }
            .refreshable { await load() }
        }
        .onAppear { if model.approving { connecting = true } }
    }

    private func load() async {
        do {
            assistants = try await model.core { try $0.assistants() }
            hasMail = ((try? await model.core { try $0.sources() }) ?? []).contains { $0.connector == "mail" }
            records = (try? await model.core { try $0.recordKinds() }) ?? []
            problem = nil
        } catch { problem = model.text(error) }
        loaded = true
    }

    /// The plugins the person has set up, which an assistant could be
    /// given. Health is among them once a part of it is shared.
    private var shareable: [ConnectorRow] {
        model.plugins.filter { plugin in
            plugin.id != "mail" && model.sources.contains { $0.connector == plugin.id && (plugin.id != "health" || !$0.shared.isEmpty) }
        }
    }

    private func share(_ assistant: AssistantRow, plugin: String, _ level: String) {
        Task {
            do { try await model.core { try $0.setAssistantPluginLevel(agentId: assistant.agentId, plugin: plugin, level: level) } } catch { problem = model.text(error) }
            await load()
        }
    }

    private func share(_ assistant: AssistantRow, record: String, _ on: Bool) {
        Task {
            do { try await model.core { try $0.setAssistantRecord(agentId: assistant.agentId, kind: record, shared: on) } } catch { problem = model.text(error) }
            await load()
        }
    }

    private func share(_ assistant: AssistantRow, _ mail: String) {
        Task {
            do { try await model.core { try $0.setAssistantMail(agentId: assistant.agentId, mail: mail) } } catch { problem = model.text(error) }
            await load()
        }
    }

    private func disconnect(_ assistant: AssistantRow) {
        leaving = nil
        Task {
            do { try await model.core { try $0.revokeAssistant(agentId: assistant.agentId) } } catch { problem = model.text(error) }
            await load()
        }
    }
}

/// Let one assistant in: give it the box's address, then approve it here
/// when it asks to sign in.
struct ConnectView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    enum Kind: String, CaseIterable { case claude = "Claude", chatgpt = "ChatGPT", other = "Other" }

    @State private var info: ConnectInfo?
    @State private var kind: Kind = .claude
    @State private var copied = false
    @State private var problem: String?
    @State private var answering = false
    @State private var connected: String?
    @State private var now = Date()

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                if let connected {
                    done(connected)
                } else if let info, info.mcpUrl.isEmpty {
                    noAddress
                } else if let info {
                    ForEach(info.requests, id: \.id) { request($0) }
                    if info.requests.isEmpty { steps(info) }
                } else if problem == nil {
                    HStack(spacing: 10) { ProgressView(); Text("Asking your box\u{2026}").font(.subheadline) }
                }
                if let problem {
                    Label(problem, systemImage: "exclamationmark.triangle.fill")
                        .font(.subheadline).padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.spriteAmber.opacity(0.22), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
            }
            .frame(maxWidth: 520, alignment: .leading)
            .padding(24)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle("Connect an assistant")
        .navigationBarTitleDisplayMode(.inline)
        .task { await watch() }
        .onDisappear { model.approving = false }
    }

    // MARK: Pieces

    private func steps(_ info: ConnectInfo) -> some View {
        VStack(alignment: .leading, spacing: 22) {
            Picker("Assistant", selection: $kind) {
                ForEach(Kind.allCases, id: \.self) { Text($0.rawValue) }
            }
            .pickerStyle(.segmented)

            step("1.circle.fill", "Copy your Sprite's address") {
                Text(info.mcpUrl).font(.footnote.monospaced()).textSelection(.enabled)
                    .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.spriteSky.opacity(0.18), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                Button {
                    UIPasteboard.general.string = info.mcpUrl
                    copied = true
                } label: { Label(copied ? "Copied" : "Copy address", systemImage: copied ? "checkmark" : "doc.on.doc") }
                    .buttonStyle(PrimaryButtonStyle())
            }

            step("2.circle.fill", "Add it in \(kind == .other ? "your assistant" : kind.rawValue)") {
                Text(howTo).font(.subheadline).foregroundStyle(.secondary)
                if let site {
                    Button { openURL(site) } label: { Label("Open \(kind.rawValue)", systemImage: "arrow.up.forward.app") }
                        .buttonStyle(SecondaryButtonStyle())
                }
            }

            step("3.circle.fill", "Approve it here") {
                Text("When it asks to sign in, the request appears on this screen with a code to compare. Nothing gets in without your answer.")
                    .font(.subheadline).foregroundStyle(.secondary)
                if info.openUntil > UInt64(now.timeIntervalSince1970) {
                    HStack(spacing: 10) {
                        ProgressView()
                        Text("Waiting for an assistant. Open for \(minutesLeft(info)) more.").font(.subheadline)
                    }
                } else {
                    Text("The ten minutes ran out.").font(.subheadline)
                    Button("Open for another ten minutes") { Task { await open() } }.buttonStyle(SecondaryButtonStyle())
                }
            }
        }
    }

    private func request(_ ask: ConnectAsk) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Label("\(ask.clientName) wants to connect", systemImage: "sparkles").font(.title3.bold())
            VStack(alignment: .leading, spacing: 4) {
                Text("Sign-in returns to").font(.footnote).foregroundStyle(Color.spriteSky)
                Text(ask.returnsTo).font(.body.monospaced().weight(.semibold))
            }
            VStack(alignment: .leading, spacing: 4) {
                Text("Code on the sign-in page").font(.footnote).foregroundStyle(Color.spriteSky)
                Text(ask.code).font(.system(size: 34, weight: .semibold, design: .monospaced)).kerning(6).foregroundStyle(Color.spriteAmber)
            }
            Text("Allow it only if you started this and both match. The name is the assistant's own claim; the site it returns to is not.")
                .font(.footnote)
            Button("Allow to read and edit") { answer(ask, approve: true, write: true) }.buttonStyle(PrimaryButtonStyle())
            Button("Allow to read only") { answer(ask, approve: true, write: false) }
                .buttonStyle(SecondaryButtonStyle()).foregroundStyle(Color.spriteCream)
            Button("Don't allow") { answer(ask, approve: false, write: false) }
                .buttonStyle(SecondaryButtonStyle()).foregroundStyle(Color.spriteSky)
        }
        .disabled(answering)
        .foregroundStyle(Color.spriteCream)
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.spriteNavy, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    }

    private func done(_ name: String) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            SymbolTile(symbol: "checkmark", tint: .spriteAmber, size: 64)
            Text("\(name) is connected").font(.largeTitle.bold())
            Text("Go back to it and finish there. You can see what it reads and changes, and disconnect it, under Assistants.")
                .font(.title3).foregroundStyle(.secondary)
            Button("Done") { dismiss() }.buttonStyle(PrimaryButtonStyle())
        }
    }

    private var noAddress: some View {
        VStack(alignment: .leading, spacing: 16) {
            SymbolTile(symbol: "globe", tint: .spriteSky, size: 56)
            Text("Your box has no public address").font(.title2.bold())
            Text("Claude and ChatGPT run on their makers' servers, so those servers need a way to reach your box. Whoever set up the box can give it a public address; after that, this screen walks you through connecting.")
                .font(.body).foregroundStyle(.secondary)
        }
    }

    private func step<Content: View>(_ symbol: String, _ title: String, @ViewBuilder content: () -> Content) -> some View {
        HStack(alignment: .top, spacing: 14) {
            SymbolTile(symbol: symbol, tint: .spriteAmber)
            VStack(alignment: .leading, spacing: 10) {
                Text(title).font(.headline).padding(.top, 10)
                content()
            }
        }
    }

    private var howTo: String {
        switch kind {
        case .claude: return "In Claude, open Settings, then Connectors. Choose Add custom connector, name it Sprite, paste the address and connect."
        case .chatgpt: return "In ChatGPT, open Settings, then Connectors. Create a connector, paste the address as its MCP server URL and connect. ChatGPT may ask you to turn on developer mode first."
        case .other: return "Any assistant that supports remote MCP servers with OAuth sign-in works. Give it the address as the server URL."
        }
    }

    private var site: URL? {
        switch kind {
        case .claude: return URL(string: "https://claude.ai/settings/connectors")
        case .chatgpt: return URL(string: "https://chatgpt.com/#settings/Connectors")
        case .other: return nil
        }
    }

    private func minutesLeft(_ info: ConnectInfo) -> String {
        let seconds = max(0, Int(info.openUntil) - Int(now.timeIntervalSince1970))
        let minutes = (seconds + 59) / 60
        return minutes == 1 ? "1 minute" : "\(minutes) minutes"
    }

    // MARK: Talking to the box

    /// Open the window, then keep looking for an assistant that asks.
    private func watch() async {
        await open()
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(2))
            now = Date()
            guard connected == nil, !answering, let current = info, !current.mcpUrl.isEmpty else { continue }
            if let fresh = try? await model.core({ try $0.connectState() }) { info = fresh }
        }
    }

    private func open() async {
        do {
            let state = try await model.core { try $0.connectState() }
            // Without a public address there is nothing to open.
            if state.mcpUrl.isEmpty {
                info = state
            } else {
                info = try await model.core { try $0.connectOpen() }
            }
            problem = nil
        } catch { problem = model.text(error) }
    }

    private func answer(_ ask: ConnectAsk, approve: Bool, write: Bool) {
        answering = true
        Task {
            do {
                try await model.core { try $0.connectAnswer(id: ask.id, approve: approve, write: write) }
                if approve { connected = ask.clientName } else { await open() }
                problem = nil
            } catch { problem = model.text(error) }
            answering = false
        }
    }
}
