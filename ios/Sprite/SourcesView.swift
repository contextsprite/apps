import SwiftUI

/// Sources, a page under Settings. A source is a plugin: some run on the
/// box, some will run on this phone. Listed here is every plugin this box
/// has, for this person: the ones set up, which can be switched off and
/// on, and the ones that can be added. It is shown inside the Settings
/// tab's navigation, so it brings none of its own.
struct PluginsView: View {
    @EnvironmentObject var model: AppModel

    private func accounts(_ plugin: ConnectorRow) -> [SourceRow] { model.sources.filter { $0.connector == plugin.id } }
    private func troubled(_ plugin: ConnectorRow) -> Bool { accounts(plugin).contains { $0.state == "trouble" } }
    /// The ones in trouble first: that is what a warning led here for.
    private var added: [ConnectorRow] {
        let all = model.plugins.filter { !accounts($0).isEmpty }
        return all.filter(troubled) + all.filter { !troubled($0) }
    }
    private var available: [ConnectorRow] { model.plugins.filter { accounts($0).isEmpty } }
    private var toGet: [PluginOfferRow] { model.offers.filter { $0.installed.isEmpty } }

    var body: some View {
        Group {
            List {
                if model.locked || model.offline {
                    Section {
                        Label(model.offline ? "Your box can't be reached, so this may be out of date." : "Your box is locked. Sources rest until it is unlocked.", systemImage: model.offline ? "wifi.slash" : "lock.fill")
                            .font(.footnote)
                    }
                }
                if !added.isEmpty {
                    Section("Yours") {
                        ForEach(added, id: \.id) { plugin in
                            NavigationLink(value: plugin.id) {
                                HStack(spacing: 12) {
                                    PluginLine(plugin: plugin, accounts: accounts(plugin))
                                    Spacer()
                                    Toggle("On", isOn: Binding(
                                        get: { accounts(plugin).contains { !$0.paused } },
                                        set: { on in Task { await model.setPlugin(plugin.id, on: on) } }
                                    )).labelsHidden()
                                }
                            }
                        }
                    }
                }
                if !available.isEmpty {
                    Section {
                        ForEach(available, id: \.id) { plugin in
                            NavigationLink(value: plugin.id) { PluginLine(plugin: plugin, accounts: []) }
                        }
                    } header: {
                        Text("On your box")
                    } footer: {
                        Text("Installed, not set up yet.")
                    }
                }
                if !toGet.isEmpty || !model.offersProblem.isEmpty {
                    Section {
                        ForEach(toGet, id: \.id) { offer in
                            HStack(spacing: 12) {
                                SymbolTile(symbol: ConnectorRow.symbol(for: offer.id), tint: .spriteSky, size: 40)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(offer.name).font(.headline)
                                    Text(offer.about).font(.footnote).foregroundStyle(.secondary).lineLimit(3)
                                    if !offer.uses.isEmpty {
                                        Label("Uses \(offer.uses.joined(separator: ", ")), which comes with it", systemImage: "link")
                                            .font(.footnote).foregroundStyle(.secondary)
                                    }
                                }
                                Spacer()
                                if model.installing.contains(offer.id) {
                                    ProgressView()
                                } else {
                                    Button("Get") { Task { await model.install(offer.id) } }
                                        .buttonStyle(.bordered).buttonBorderShape(.capsule)
                                        .disabled(model.locked || model.offline)
                                }
                            }
                        }
                    } header: {
                        Text("Get more")
                    } footer: {
                        Text(model.offersProblem.isEmpty
                            ? "Your box downloads a plugin, checks it is the file its index names, and keeps it. Getting one shares nothing: it does nothing until you set it up."
                            : "Your box couldn't read the list of plugins: \(model.offersProblem)")
                    }
                }
                Section {} footer: {
                    Text("A source brings something of yours into your box: mail, a calendar, and more as plugins are written. What a source brings in is encrypted with your key, and no assistant sees it until you share it.")
                }
            }
            .navigationTitle("Sources")
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: String.self) { PluginView(id: $0) }
            .refreshable { await model.loadOverview() }
            .task { await model.loadOverview() }
        }
    }
}

extension ConnectorRow {
    var symbol: String { Self.symbol(for: id) }

    static func symbol(for id: String) -> String {
        switch id {
        case "mail": return "envelope.fill"
        case "weather": return "cloud.sun.fill"
        case "calendar": return "calendar"
        case "location": return "location.fill"
        default: return "puzzlepiece.extension.fill"
        }
    }
}

/// A plugin in a list: its name and how its accounts are doing.
struct PluginLine: View {
    let plugin: ConnectorRow
    let accounts: [SourceRow]

    var body: some View {
        HStack(spacing: 12) {
            SymbolTile(symbol: bad ? "exclamationmark.triangle.fill" : plugin.symbol, tint: tint, size: 40)
            VStack(alignment: .leading, spacing: 2) {
                Text(plugin.name).font(.headline)
                if bad {
                    Text("Not working").font(.footnote.weight(.semibold))
                    Text(line).font(.footnote).foregroundStyle(.secondary)
                } else {
                    Text(line).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
                }
            }
        }
    }

    private var bad: Bool { accounts.contains { $0.state == "trouble" } }

    private var tint: Color {
        if accounts.isEmpty { return .spriteSky }
        if bad { return .spriteAmber }
        return accounts.allSatisfy(\.paused) ? .spriteSky : .spriteAmber
    }

    private var line: String {
        guard !accounts.isEmpty else { return plugin.about }
        if let bad = accounts.first(where: { $0.state == "trouble" }) { return accounts.count == 1 ? bad.error : "\(bad.name): \(bad.error)" }
        if accounts.allSatisfy(\.paused) { return "Off" }
        let items = accounts.reduce(0) { $0 + $1.items }
        let who = accounts.count == 1 ? accounts[0].name : "\(accounts.count) accounts"
        return accounts.contains { $0.state == "starting" } ? "\(who) · signing in…" : "\(who) · \(items) items"
    }
}

/// One plugin's page: what it is and may do, its accounts, switching it
/// off and on, and removing it.
struct PluginView: View {
    let id: String
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var adding = false
    @State private var confirmRemove = false
    @State private var askRoom = false
    @State private var problem: String?

    private var plugin: ConnectorRow? { model.plugins.first { $0.id == id } }
    private var accounts: [SourceRow] { model.sources.filter { $0.connector == id } }
    private var offer: PluginOfferRow? { model.offers.first { $0.id == id } }

    var body: some View {
        List {
            if let problem {
                Section { Label(problem, systemImage: "exclamationmark.triangle.fill").font(.footnote) }
            }
            if let plugin {
                Section {
                    VStack(alignment: .leading, spacing: 10) {
                        SymbolTile(symbol: plugin.symbol, tint: .spriteAmber, size: 56)
                        Text(plugin.name).font(.title2.bold())
                        Text(plugin.about).font(.subheadline).foregroundStyle(.secondary)
                    }
                    .padding(.vertical, 6)
                    if !accounts.isEmpty {
                        Toggle("On", isOn: Binding(
                            get: { accounts.contains { !$0.paused } },
                            set: { on in Task { await model.setPlugin(id, on: on) } }
                        ))
                        if plugin.fedBy == "phone" || !plugin.settings.contains(where: \.required) {
                            // One switch for each source, so each shows its own setting.
                            ForEach(accounts, id: \.id) { account in
                                Toggle(accounts.count == 1 ? "Ask before sending to the model" : "\(account.name): ask before sending to the model", isOn: Binding(
                                    get: { account.privacy },
                                    set: { on in Task { await model.setSourcePrivacy(account.id, privacy: on) } }
                                ))
                            }
                        }
                    }
                } footer: {
                    if !accounts.isEmpty { Text("Off, it brings nothing in and does nothing. What it already brought in stays.") }
                }

                if plugin.fedBy == "phone" {
                    LocationSection(plugin: plugin, accounts: accounts, feeder: model.location)
                } else if !plugin.settings.contains(where: \.required) {
                    // Nothing to sign in to: it is either on your box for you, or not.
                    if accounts.isEmpty {
                        Section {
                            Button { if plugin.moreRoom.isEmpty { turnOn(room: false) } else { askRoom = true } } label: { Label("Turn on \(plugin.name)", systemImage: "power") }.actionRow()
                                // On the button, so the question opens beside it.
                                .confirmationDialog("Let \(plugin.name) use more room?", isPresented: $askRoom, titleVisibility: .visible) {
                                    Button("Allow and turn on") { turnOn(room: true) }
                                    Button("Cancel", role: .cancel) {}
                                } message: {
                                    Text("It asks for more than plugins usually get: \(plugin.moreRoom).")
                                }
                        } footer: {
                            Text(plugin.leaves.isEmpty ? "It needs no account." : "It needs no account. \(plugin.leaves)")
                        }
                    }
                } else {
                    Section(accounts.isEmpty ? "Set up" : "Accounts") {
                        ForEach(accounts, id: \.id) { account in
                            NavigationLink { SourceView(id: account.id) } label: { SourceLine(source: account) }
                        }
                        Button { adding = true } label: { Label(accounts.isEmpty ? "Connect an account" : "Add another account", systemImage: "plus") }.actionRow()
                    }
                }

                Section {
                    ForEach(permissions(plugin), id: \.self) { Label($0.text, systemImage: $0.symbol).font(.subheadline) }
                } header: {
                    Text("What it may do")
                } footer: {
                    Text("It runs on your box in a sandbox and can do nothing outside this list: no files, no other servers, no other plugin's data. Version \(plugin.version).")
                }

                if let offer, !offer.available.isEmpty, offer.available != offer.installed {
                    Section {
                        Button { Task { await model.install(id) } } label: {
                            HStack {
                                Label("Update to version \(offer.available)", systemImage: "arrow.down.circle")
                                if model.installing.contains(id) { Spacer(); ProgressView() }
                            }
                        }.actionRow().disabled(model.installing.contains(id))
                    } footer: {
                        Text("Your box has version \(offer.installed). Updating keeps your accounts and what they brought in.")
                    }
                }

                if !accounts.isEmpty {
                    Section {
                        Button("Remove \(plugin.name)", role: .destructive) { confirmRemove = true }.actionRow()
                            // On the button, so the question opens beside it and not at the top of the screen.
                            .confirmationDialog("Remove \(plugin.name)?", isPresented: $confirmRemove, titleVisibility: .visible) {
                                Button("Remove it and delete what it brought in", role: .destructive) { remove() }
                                Button("Cancel", role: .cancel) {}
                            } message: {
                                Text("Your box forgets the passwords and deletes what this source brought in. Nothing changes at your provider, and your notes stay as they are.")
                            }
                    }
                } else if offer?.removable == true {
                    Section {
                        Button("Remove from your box", role: .destructive) { uninstall() }.actionRow()
                    } footer: {
                        Text("You can get it again under Sources in Settings.")
                    }
                }
            } else {
                Text("Your box doesn't have this source any more.").foregroundStyle(.secondary)
            }
        }
        .navigationTitle(plugin?.name ?? "Source")
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(isPresented: $adding) {
            if id == "mail" { MailSetupView() } else if let plugin { PluginSetupView(plugin: plugin) }
        }
        .task(id: adding) { await model.loadOverview() }
    }

    struct Permission: Hashable {
        let symbol: String
        let text: String
    }

    /// The plugin's manifest, in sentences.
    private func permissions(_ plugin: ConnectorRow) -> [Permission] {
        var out: [Permission] = []
        let kinds = plugin.writes.map { ["event": "calendar events", "location": "where you are", "place": "places you name"][$0] ?? $0 }.joined(separator: ", ")
        if !kinds.isEmpty { out.append(Permission(symbol: "tray.and.arrow.down", text: "Brings in: \(kinds)")) }
        let servers = plugin.reaches.contains("*:443") ? "any public website, and nothing on your own network"
            : plugin.reaches.contains { $0.hasPrefix("home:") } ? "only the address you give, on your home network or your VPN"
            : plugin.reaches.contains { $0.contains("{") } ? "only the servers of the accounts you connect" : plugin.reaches.joined(separator: ", ")
        if plugin.fedBy == "phone" { out.append(Permission(symbol: "iphone", text: "Fed by your phone; it reaches no server")) }
        if !servers.isEmpty { out.append(Permission(symbol: "network", text: "Talks to \(servers)")) }
        for tool in plugin.tools {
            out.append(Permission(symbol: "sparkles", text: "Assistants you share it with can ask: \(tool)"))
        }
        for used in plugin.uses {
            out.append(Permission(symbol: "link", text: "Uses \(used): setting this up sets \(used) up too, and it works through it"))
        }
        let leaning = model.plugins.filter { other in other.uses.contains(plugin.name) && model.sources.contains { $0.connector == other.id } }.map(\.name)
        if !leaning.isEmpty {
            out.append(Permission(symbol: "link", text: "Used by \(leaning.joined(separator: ", ")): it stays while they are set up"))
        }
        if !plugin.leaves.isEmpty { out.append(Permission(symbol: "arrow.up.right", text: plugin.leaves)) }
        if !plugin.moreRoom.isEmpty { out.append(Permission(symbol: "externaldrive", text: "Asks for more room than usual: \(plugin.moreRoom)")) }
        for action in plugin.actions {
            out.append(Permission(symbol: "hand.raised", text: "\(action) Asks you each time."))
        }
        return out
    }

    private func uninstall() {
        Task {
            do {
                try await model.core { try $0.uninstallPlugin(id: id) }
                await model.loadOverview()
                dismiss()
            } catch { problem = model.text(error) }
        }
    }

    private func turnOn(room: Bool) {
        Task {
            do {
                _ = try await model.core { room ? try $0.addSourceWithRoom(connector: id, name: "", settings: [:]) : try $0.addSource(connector: id, name: "", settings: [:]) }
                problem = nil
            } catch { problem = model.text(error) }
            await model.loadOverview()
        }
    }

    private func share(_ change: @escaping @Sendable (Sprite) throws -> Void) {
        Task {
            do {
                try await model.core(change)
                problem = nil
            } catch { problem = model.text(error) }
            await model.loadOverview()
        }
    }

    private func remove() {
        Task {
            do {
                for account in accounts { try await model.core { try $0.removeSource(id: account.id) } }
                if id == "location" { model.location.stop() }
                await model.loadOverview()
                dismiss()
            } catch { problem = model.text(error) }
        }
    }
}

/// One account of a source, in a list.
struct SourceLine: View {
    let source: SourceRow

    var body: some View {
        HStack(spacing: 12) {
            SymbolTile(symbol: symbol, tint: tint, size: 36)
            VStack(alignment: .leading, spacing: 2) {
                Text(source.name).font(.headline)
                if source.state == "trouble" {
                    Text("Not working").font(.footnote.weight(.semibold))
                    Text(line).font(.footnote).foregroundStyle(.secondary)
                } else {
                    Text(line).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
                }
            }
        }
    }

    private var symbol: String {
        switch source.state {
        case "paused": return "pause.fill"
        case "trouble": return "exclamationmark.triangle.fill"
        case _ where source.connector == "mail": return "envelope.fill"
        case _ where source.connector == "calendar": return "calendar"
        case _ where source.connector == "weather": return "cloud.sun.fill"
        case _ where source.connector == "location": return "location.fill"
        default: return "puzzlepiece.extension.fill"
        }
    }

    private var tint: Color { source.state == "paused" || source.state == "starting" ? .spriteSky : .spriteAmber }

    private var line: String {
        switch source.state {
        case "paused": return "Off · \(count)"
        case "trouble": return source.error.isEmpty ? "It gave no reason." : source.error
        case "working": return "Up to date · \(count)"
        default: return "Starting…"
        }
    }

    private var count: String { source.items == 1 ? "1 item" : "\(source.items) items" }
}

/// One account: how it is doing, what it has said, and look now, remove.
struct SourceView: View {
    let id: String
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var source: SourceRow?
    @State private var problem: String?
    @State private var confirmRemove = false

    var body: some View {
        List {
            if let problem {
                Section { Label(problem, systemImage: "exclamationmark.triangle.fill").font(.footnote) }
            }
            if let source {
                Section {
                    SourceLine(source: source)
                    if source.lastOk > 0 {
                        LabeledContent("Last worked", value: Date(timeIntervalSince1970: TimeInterval(source.lastOk)).formatted(date: .abbreviated, time: .shortened))
                    }
                    Toggle("On", isOn: Binding(get: { !source.paused }, set: { on in act { try $0.pauseSource(id: id, paused: !on) } }))
                    Toggle("Ask before sending to the model", isOn: Binding(get: { source.privacy }, set: { on in act { try $0.setSourcePrivacy(id: id, privacy: on) } }))
                } footer: {
                    Text(source.state == "trouble"
                        ? "Your box keeps trying, a little less often each time. If the password was changed, remove this account and connect it again."
                        : "Your box holds a connection to the server open, so new items arrive within seconds. Nothing is ever changed or deleted on the server.")
                }
                Section {
                    if !source.paused {
                        Button("Look for new items now") { act { try $0.refreshSource(id: id) } }.actionRow()
                    }
                    Button("Remove this account", role: .destructive) { confirmRemove = true }.actionRow()
                        // On the button, so the question opens beside it and not at the top of the screen.
                        .confirmationDialog("Remove this account?", isPresented: $confirmRemove, titleVisibility: .visible) {
                            Button("Remove and delete what it brought in", role: .destructive) {
                                Task {
                                    do {
                                        try await model.core { try $0.removeSource(id: id) }
                                        await model.loadOverview()
                                        dismiss()
                                    } catch { problem = model.text(error) }
                                }
                            }
                            Button("Cancel", role: .cancel) {}
                        } message: {
                            Text("Your box forgets the password and deletes what this account brought in. Nothing changes at your provider, and your notes stay as they are.")
                        }
                }
                if !source.log.isEmpty {
                    Section("What it has been doing") {
                        ForEach(Array(source.log.enumerated()), id: \.offset) { Text($0.element).font(.footnote.monospaced()) }
                    }
                }
            } else if problem == nil {
                ProgressView()
            }
        }
        .navigationTitle(source?.name ?? "Account")
        .navigationBarTitleDisplayMode(.inline)
        .task { await poll() }
    }

    private func poll() async {
        while !Task.isCancelled {
            do {
                source = try await model.core { try $0.source(id: id) }
                problem = nil
            } catch { problem = model.text(error) }
            try? await Task.sleep(for: .seconds(3))
        }
    }

    private func act(_ body: @escaping @Sendable (Sprite) throws -> SourceRow) {
        Task {
            do {
                source = try await model.core(body)
                problem = nil
            } catch { problem = model.text(error) }
            await model.loadOverview()
        }
    }
}
/// Set up a plugin by filling in what its manifest asks for.
struct PluginSetupView: View {
    let plugin: ConnectorRow
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var values: [String: String] = [:]
    @State private var busy = false
    @State private var askRoom = false
    @State private var problem: String?

    private var asked: [SettingRow] { plugin.settings.filter(\.required) }
    private var ready: Bool { asked.allSatisfy { !(values[$0.name] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty } }

    var body: some View {
        Form {
            if let problem {
                Section { Label(problem, systemImage: "exclamationmark.triangle.fill").font(.footnote) }
            }
            Section {
                TextField(plugin.id == "calendar" ? "Name, such as Home or Work" : "Name", text: $name)
            }
            Section {
                ForEach(asked, id: \.name) { field in
                    let text = Binding(get: { values[field.name] ?? "" }, set: { values[field.name] = $0 })
                    Group {
                        if field.secret && plugin.id != "calendar" {
                            SecureField(field.label, text: text)
                        } else {
                            TextField(field.label, text: text, axis: .vertical).lineLimit(1...4)
                        }
                    }
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                }
                if plugin.id == "calendar" {
                    PasteButton(payloadType: String.self) { found in
                        if let link = found.first { values["url"] = link.trimmingCharacters(in: .whitespacesAndNewlines) }
                    }
                }
                // How to get what is asked for, in the plugin's own words.
                ForEach(asked.filter { !$0.help.isEmpty }, id: \.name) { field in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(asked.count > 1 ? "\(field.label): \(field.help)" : field.help).font(.footnote).foregroundStyle(.secondary)
                        if let page = URL(string: field.link), let host = page.host() {
                            Link(destination: page) { Label("Open \(host)", systemImage: "arrow.up.right.square").font(.footnote) }
                        }
                    }
                }
            } footer: {
                if plugin.id == "calendar" {
                    Text("Google Calendar, on the web: Settings, pick the calendar, \"Secret address in iCal format\". iCloud: share the calendar as a public calendar and copy its link. Anyone who has the link can read the calendar, so your box keeps it as a secret and only ever reads from it.")
                } else {
                    Text("Kept on your box, encrypted with your key.")
                }
            }
            Section {
                Button { if plugin.moreRoom.isEmpty { connect(room: false) } else { askRoom = true } } label: {
                    HStack {
                        Text(busy ? "Setting up…" : "Connect")
                        if busy { Spacer(); ProgressView() }
                    }
                }.actionRow().disabled(!ready || busy)
                // On the button, so the question opens beside it.
                .confirmationDialog("Let \(plugin.name) use more room?", isPresented: $askRoom, titleVisibility: .visible) {
                    Button("Allow and connect") { connect(room: true) }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("It asks for more than plugins usually get: \(plugin.moreRoom).")
                }
            }
        }
        .navigationTitle(plugin.name)
        .navigationBarTitleDisplayMode(.inline)
    }

    private func connect(room: Bool) {
        busy = true
        let (id, label, settings) = (plugin.id, name.trimmingCharacters(in: .whitespacesAndNewlines), values)
        Task {
            do {
                _ = try await model.core { room ? try $0.addSourceWithRoom(connector: id, name: label, settings: settings) : try $0.addSource(connector: id, name: label, settings: settings) }
                await model.loadOverview()
                dismiss()
            } catch { problem = model.text(error) }
            busy = false
        }
    }
}

/// Connect a mail account with an app password.
struct MailSetupView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    struct Provider: Hashable {
        let name: String
        let imap: String
        let smtp: String
        /// Where this provider hands out app passwords.
        let passwords: String
        let how: String
    }

    static let providers = [
        Provider(name: "Gmail", imap: "imap.gmail.com", smtp: "smtp.gmail.com", passwords: "https://myaccount.google.com/apppasswords",
                 how: "Google gives app passwords to accounts with 2-Step Verification on. Make one called Sprite and paste its 16 letters here."),
        Provider(name: "Fastmail", imap: "imap.fastmail.com", smtp: "smtp.fastmail.com", passwords: "https://app.fastmail.com/settings/security/apps",
                 how: "In Fastmail's settings, under Privacy & Security, make an app password with access to Mail (IMAP and SMTP)."),
        Provider(name: "Yahoo", imap: "imap.mail.yahoo.com", smtp: "smtp.mail.yahoo.com", passwords: "https://login.yahoo.com/account/security",
                 how: "In Yahoo's account security page, choose Generate app password and name it Sprite."),
        Provider(name: "Other", imap: "", smtp: "", passwords: "",
                 how: "Any provider with IMAP, and SMTP over TLS on port 465, works. Use an app password if your provider offers one."),
    ]

    @State private var provider = providers[0]
    @State private var address = ""
    @State private var password = ""
    @State private var name = ""
    @State private var imap = ""
    @State private var smtp = ""
    @State private var busy = false
    @State private var problem: String?

    var body: some View {
        Form {
            Section {
                Picker("Provider", selection: $provider) {
                    ForEach(Self.providers, id: \.self) { Text($0.name) }
                }
                TextField("Email address", text: $address)
                    .textContentType(.emailAddress).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                SecureField("App password", text: $password)
                TextField("Your name, for mail you send", text: $name).textContentType(.name)
            } footer: {
                VStack(alignment: .leading, spacing: 8) {
                    Text(provider.how)
                    if let url = URL(string: provider.passwords), !provider.passwords.isEmpty {
                        Button("Open \(provider.name)'s app passwords") { openURL(url) }.actionRow()
                    }
                }
            }
            if provider.name == "Other" {
                Section("Servers") {
                    TextField("Incoming (IMAP), port 993", text: $imap).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                    TextField("Outgoing (SMTP), port 465", text: $smtp).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                }
            }
            if let problem {
                Section { Label(problem, systemImage: "exclamationmark.triangle.fill").font(.footnote) }
            }
            Section {
                Button(busy ? "Connecting…" : "Connect") { connect() }
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(busy || !ready)
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
            } footer: {
                Text("The password goes to your box over its own encrypted connection and is kept only there, inside your encrypted store. Your box brings in your newest 200 messages, then new mail as it arrives. It never changes or deletes mail on the server. Assistants see no mail until you share it under Assistants.")
            }
        }
        .navigationTitle("Connect mail")
        .navigationBarTitleDisplayMode(.inline)
    }

    private var ready: Bool {
        address.contains("@") && !password.isEmpty && (provider.name != "Other" || (!imap.isEmpty && !smtp.isEmpty))
    }

    private func connect() {
        busy = true
        problem = nil
        let other = provider.name == "Other"
        let settings = [
            "user": address.trimmingCharacters(in: .whitespaces),
            // Google shows its app passwords in groups of four; the spaces are not part of it.
            "password": provider.name == "Gmail" ? password.replacingOccurrences(of: " ", with: "") : password,
            "name": name.trimmingCharacters(in: .whitespaces),
            "imap_host": (other ? imap : provider.imap).trimmingCharacters(in: .whitespaces),
            "smtp_host": (other ? smtp : provider.smtp).trimmingCharacters(in: .whitespaces),
        ]
        Task {
            do {
                _ = try await model.core { try $0.addSource(connector: "mail", name: "", settings: settings) }
                dismiss()
            } catch { problem = model.text(error) }
            busy = false
        }
    }
}
