import SwiftUI

/// What feeds this Sprite besides the person's own notes: connected sources
/// such as a mail account, how each is doing, and the way to add one.
struct SourcesView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var sources: [SourceRow] = []
    @State private var loaded = false
    @State private var problem: String?
    @State private var adding = false

    var body: some View {
        NavigationStack {
            List {
                if let problem {
                    Section { Label(problem, systemImage: "exclamationmark.triangle.fill").font(.footnote) }
                }
                if loaded && sources.isEmpty {
                    Section {
                        VStack(alignment: .leading, spacing: 12) {
                            SymbolTile(symbol: "tray.and.arrow.down.fill", tint: .spriteSky, size: 52)
                            Text("Nothing is connected").font(.title3.bold())
                            Text("Connect your mail and your box brings it in and keeps it, encrypted with your key. Your assistants see none of it until you share it with them.")
                                .font(.subheadline).foregroundStyle(.secondary)
                        }
                        .padding(.vertical, 8)
                    }
                }
                if !sources.isEmpty {
                    Section("Connected") {
                        ForEach(sources, id: \.id) { source in
                            NavigationLink(value: source.id) { SourceLine(source: source) }
                        }
                    }
                }
                Section {
                    Button { adding = true } label: { Label("Connect mail", systemImage: "plus") }
                        .buttonStyle(PrimaryButtonStyle())
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                }
            }
            .navigationTitle("Sources")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .navigationDestination(for: String.self) { SourceView(id: $0) }
            .navigationDestination(isPresented: $adding) { MailSetupView() }
            .task(id: adding) { await poll() }
            .refreshable { await load() }
        }
    }

    private func load() async {
        do {
            sources = try await model.core { try $0.sources() }
            problem = nil
        } catch { problem = model.text(error) }
        loaded = true
    }

    /// A source changes state on its own in its first seconds; keep looking.
    private func poll() async {
        while !Task.isCancelled {
            await load()
            try? await Task.sleep(for: .seconds(3))
        }
    }
}

struct SourceLine: View {
    let source: SourceRow

    var body: some View {
        HStack(spacing: 12) {
            SymbolTile(symbol: symbol, tint: tint, size: 36)
            VStack(alignment: .leading, spacing: 2) {
                Text(source.name).font(.headline)
                Text(line).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
            }
        }
    }

    private var symbol: String {
        switch source.state {
        case "paused": return "pause.fill"
        case "trouble": return "exclamationmark.triangle.fill"
        default: return "envelope.fill"
        }
    }

    private var tint: Color { source.state == "working" ? .spriteAmber : source.state == "trouble" ? .spriteCream : .spriteSky }

    private var line: String {
        switch source.state {
        case "paused": return "Paused · \(count)"
        case "trouble": return source.error
        case "working": return "Up to date · \(count)"
        default: return "Signing in…"
        }
    }

    private var count: String { source.items == 1 ? "1 message" : "\(source.items) messages" }
}

/// One source: how it is doing, what it has said, and pause, look now, remove.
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
                } footer: {
                    Text(source.state == "trouble"
                        ? "Your box keeps trying, a little less often each time. If the password was changed, remove this source and connect it again."
                        : "Your box holds a connection to the mail server open, so new mail arrives within seconds. Mail is never changed or deleted on the server.")
                }
                Section {
                    Button(source.paused ? "Resume" : "Pause") { act { try $0.pauseSource(id: id, paused: !source.paused) } }
                    if !source.paused {
                        Button("Look for new mail now") { act { try $0.refreshSource(id: id) } }
                    }
                    Button("Remove this source", role: .destructive) { confirmRemove = true }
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
        .navigationTitle(source?.name ?? "Source")
        .navigationBarTitleDisplayMode(.inline)
        .task { await poll() }
        .confirmationDialog("Remove this source?", isPresented: $confirmRemove, titleVisibility: .visible) {
            Button("Remove and delete its mail from the box", role: .destructive) {
                Task {
                    do {
                        try await model.core { try $0.removeSource(id: id) }
                        dismiss()
                    } catch { problem = model.text(error) }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Your box forgets the password and deletes the mail it brought in. Nothing changes at your mail provider, and your notes stay as they are.")
        }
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
                        Button("Open \(provider.name)'s app passwords") { openURL(url) }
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
