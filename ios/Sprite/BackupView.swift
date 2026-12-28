import SwiftUI

/// Copies of the box in the person's own cloud storage: switching them on,
/// how the last one went, and the recovery code, shown once.
struct BackupView: View {
    @EnvironmentObject var model: AppModel

    @State private var backup: BackupRow?
    @State private var keyId = ""
    @State private var key = ""
    @State private var working = false
    @State private var problem: String?
    @State private var code: ShownCode?
    @State private var confirmStop = false
    @State private var confirmNew = false
    /// Asking for the key again, for a new recovery code.
    @State private var again = false

    struct ShownCode: Identifiable {
        let code: String
        var id: String { code }
    }

    static func short(_ backup: BackupRow) -> String {
        if !backup.on { return "Off" }
        if backup.running { return "Backing up…" }
        if !backup.error.isEmpty { return "Needs a look" }
        return backup.lastOk > 0 ? ago(backup.lastOk) : "On"
    }

    private static func ago(_ at: UInt64) -> String {
        Date(timeIntervalSince1970: Double(at)).formatted(.relative(presentation: .named))
    }

    var body: some View {
        List {
            if let problem {
                Section { Label(problem, systemImage: "exclamationmark.triangle.fill").font(.footnote) }
            }
            if let backup {
                if backup.on && !again { state(backup) } else { start }
            } else if problem == nil {
                ProgressView()
            }
        }
        .navigationTitle("Backups")
        .navigationBarTitleDisplayMode(.inline)
        .task { await follow() }
        .refreshable { await load() }
        .sheet(item: $code) { shown in
            RecoveryCodeView(code: shown.code) { code = nil }
        }
    }

    @ViewBuilder
    private func state(_ backup: BackupRow) -> some View {
        if !backup.error.isEmpty {
            Section { Label(backup.error, systemImage: "exclamationmark.triangle.fill").font(.footnote) } header: { Text("The last try failed") }
        }
        Section {
            LabeledContent("Last backup", value: backup.lastOk > 0 ? Self.ago(backup.lastOk) : "None yet")
            if backup.lastSize > 0 {
                LabeledContent("Size", value: ByteCountFormatter.string(fromByteCount: Int64(backup.lastSize), countStyle: .file))
            }
            if backup.checked > 0 { LabeledContent("Last opened to check", value: Self.ago(backup.checked)) }
            if backup.copies > 0 { LabeledContent("Kept", value: "\(backup.copies)") }
            LabeledContent("Bucket", value: backup.bucket)
            Button { act { try $0.backupNow() } } label: {
                HStack {
                    Text(backup.running ? "Backing up…" : "Back up now")
                    if backup.running { Spacer(); ProgressView() }
                }
            }
            .actionRow()
            .disabled(backup.running || working)
        } footer: {
            Text("Your box makes one each night. It keeps the last 7 days, 4 weeks and 6 months.")
        }
        Section {
            Button("Make a new recovery code") { confirmNew = true }.actionRow().disabled(working)
                .confirmationDialog("Make a new recovery code?", isPresented: $confirmNew, titleVisibility: .visible) {
                    Button("Make a new code") { again = true }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("You enter the Backblaze key again. Backups made before still need the old code.")
                }
            Button("Stop backups", role: .destructive) { confirmStop = true }.actionRow().disabled(working)
                .confirmationDialog("Stop backups?", isPresented: $confirmStop, titleVisibility: .visible) {
                    Button("Stop backups", role: .destructive) { act { try $0.stopBackup() } }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("Those already made stay in your bucket.")
                }
        }
    }

    @ViewBuilder
    private var start: some View {
        Section {
            TextField("Key ID", text: $keyId)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
            SecureField("Application key", text: $key)
            Button { turnOn() } label: {
                HStack {
                    Text(again ? "Make a new recovery code" : "Turn on backups")
                    if working { Spacer(); ProgressView() }
                }
            }
            .actionRow()
            .disabled(working || keyId.isEmpty || key.isEmpty)
            if again { Button("Cancel") { again = false }.actionRow().disabled(working) }
        } header: {
            Text("Backblaze B2")
        } footer: {
            Text("Make a private bucket at Backblaze, and an application key for that bucket only, with Read and Write access. Backups are encrypted before they leave your box. Next you get a recovery code: it is the only way to open them if you lose your box and your devices.")
        }
    }

    /// While one is being made, look again every few seconds.
    private func follow() async {
        await load()
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(3))
            if backup?.running == true && code == nil { await load() }
        }
    }

    private func load() async {
        do {
            backup = try await model.core { try $0.backup() }
            problem = nil
        } catch { problem = model.text(error) }
    }

    private func act(_ body: @escaping @Sendable (Sprite) throws -> BackupRow) {
        working = true
        Task {
            do {
                backup = try await model.core(body)
                problem = nil
            } catch { problem = model.text(error) }
            working = false
        }
    }

    private func turnOn() {
        working = true
        let (id, secret) = (keyId, key)
        Task {
            do {
                let made = try await model.core { try $0.startBackup(keyId: id, key: secret) }
                (keyId, key, again) = ("", "", false)
                code = ShownCode(code: made)
                await load()
            } catch { problem = model.text(error) }
            working = false
        }
    }
}

/// The recovery code. It is shown this once, so leaving takes saying that
/// it was saved.
private struct RecoveryCodeView: View {
    let code: String
    let done: () -> Void
    @State private var saved = false
    @State private var copied = false

    /// Two lines of groups, so that it fits a small phone.
    private var lines: String {
        let groups = code.split(separator: "-").map(String.init)
        return [groups.prefix(4), groups.dropFirst(4)].map { $0.joined(separator: "-") }.joined(separator: "\n")
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text(lines).font(.title3.monospaced().weight(.semibold)).textSelection(.enabled)
                        .accessibilityLabel("Recovery code").accessibilityValue(code)
                    Button(copied ? "Copied" : "Copy") {
                        // Off this device it does not go, and it does not stay.
                        UIPasteboard.general.setItems([["public.utf8-plain-text": code]], options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(300)])
                        copied = true
                    }
                    .actionRow()
                } footer: {
                    Text("Save it in your password manager, with your Backblaze key. It is shown only now. If you lose your box and your devices, this code opens your backups, and nothing else does. Anyone with the code and the backups can read everything.")
                }
                Section { Toggle("I have saved it", isOn: $saved) }
            }
            .navigationTitle("Your recovery code")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { done() }.disabled(!saved) } }
        }
        .interactiveDismissDisabled()
    }
}
