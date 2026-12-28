import SwiftUI

enum BoxPage: Hashable { case updates, backup }

/// "Your box": whether it is open, whether this phone may unlock it unasked
/// after a restart, updating it, locking it and forgetting it.
struct BoxView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    @State private var status: BoxStatus?
    @State private var update: UpdateInfo?
    @State private var machine: MachineRow?
    /// Nil from a box too old for backups, or for someone who did not set it up.
    @State private var backup: BackupRow?
    @State private var problem: String?
    @State private var confirmLock = false
    @State private var trying = false
    @State private var confirmForget = false
    @State private var lastWake = LastWake.load()

    var body: some View {
        NavigationStack(path: $model.boxPath) {
            List {
                if let problem {
                    Section { Label(problem, systemImage: "exclamationmark.triangle.fill").font(.footnote) }
                }
                Section {
                    HStack(spacing: 12) {
                        SymbolTile(symbol: model.locked ? "lock.fill" : "lock.open.fill", tint: model.locked ? .spriteAmber : .spriteSky, size: 44)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(model.offline ? "Out of reach" : model.locked ? "Locked" : "Unlocked").font(.headline)
                            Text(stateLine).font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                    if model.offline {
                        Button(trying ? "Trying" : "Try again") {
                            trying = true
                            Task { await model.reach(); await load(); trying = false }
                        }.actionRow().disabled(trying)
                    }
                    if model.locked && !model.offline && status?.needsKeys == true {
                        Text("Open Sprite on one of your other devices to unlock it. This device gets its key after that.")
                            .font(.footnote).foregroundStyle(.secondary)
                    } else if model.locked && !model.offline {
                        Button("Unlock with this device") { Task { await model.unlock(); await load() } }.actionRow()
                    }
                }

                #if !targetEnvironment(macCatalyst)
                Section {
                    Toggle("Unlock by itself after a restart", isOn: Binding(
                        get: { model.backgroundUnlock },
                        set: { on in Task { if on { await model.enableBackgroundUnlock() } else { await model.disableBackgroundUnlock() } } }
                    ))
                    .disabled(model.offline)
                    if model.notificationsDenied {
                        Button("Allow notifications in Settings") {
                            if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                        }.actionRow()
                    }
                    if let lastWake {
                        LabeledContent("Last time", value: wakeLine(lastWake))
                    }
                } header: {
                    Text("After a restart")
                } footer: {
                    Text(model.notificationsDenied
                        ? "Notifications for Sprite are off, so this phone can't be woken. Your box waits for you to open Sprite after a restart."
                        : "When your box restarts, it wakes this phone with a notification that carries no content, and the phone unlocks it. This works only while the box is on the network it is on now. Without it, the box waits for you to open Sprite.")
                }
                #endif

                Section {
                    LabeledContent("Version", value: update?.running ?? status?.version ?? "…")
                    NavigationLink(value: BoxPage.updates) {
                        LabeledContent("Updates", value: model.updateCount == 0 ? "Up to date" : "\(model.updateCount) ready")
                    }
                    .disabled(model.offline)
                } footer: {
                    if let update, !update.canUpdate {
                        Text("This box doesn't update itself. Whoever runs it updates its container image.")
                    }
                }

                if let backup {
                    Section {
                        NavigationLink(value: BoxPage.backup) {
                            LabeledContent("Backups", value: BackupView.short(backup))
                        }
                        .disabled(model.offline || model.locked)
                    }
                }

                if machine != nil { MachineSection(machine: machine) }

                Section {
                    Button("Lock now") { confirmLock = true }.actionRow().disabled(model.locked || model.offline)
                        // On the button, so the question opens beside it and not at the top of the screen.
                        .confirmationDialog("Lock your box now?", isPresented: $confirmLock, titleVisibility: .visible) {
                            Button("Lock now", role: .destructive) { lockNow() }
                            Button("Cancel", role: .cancel) {}
                        } message: {
                            Text("Your box forgets your key until you unlock it from this device. Assistants can't read anything meanwhile, and it won't unlock by itself.")
                        }
                    Button("Forget this box on this device", role: .destructive) { confirmForget = true }.actionRow()
                        // On the button, so the question opens beside it and not at the top of the screen.
                        .confirmationDialog("Forget this box?", isPresented: $confirmForget, titleVisibility: .visible) {
                            Button("Forget this box", role: .destructive) { Task { await model.forgetBox(); dismiss() } }
                            Button("Cancel", role: .cancel) {}
                        } message: {
                            Text("This removes the pairing, the keys and the notes saved on this device. If this is the only device with the key, nothing can open the box's data afterwards.")
                        }
                }
            }
            .navigationDestination(for: BoxPage.self) { page in
                switch page {
                case .updates: UpdatesList()
                case .backup: BackupView()
                }
            }
            .navigationTitle("Your box")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .task { await load() }
            .refreshable { await load() }
        }
    }

    private var stateLine: String {
        if model.offline { return "This device can't reach it right now." }
        if model.locked { return "It restarted and holds no key until a device unlocks it." }
        if let name = status?.personName, !name.isEmpty { return "Open for \(name)." }
        return "Open."
    }

    private func wakeLine(_ wake: LastWake) -> String {
        let when = wake.at.formatted(date: .abbreviated, time: .shortened)
        switch wake.outcome {
        case "unlocked": return "Unlocked it in \(String(format: "%.1f", wake.seconds)) s, \(when)"
        case "open": return "It was already open, \(when)"
        case "elsewhere": return "It was on another network, \(when)"
        case "offline": return "Couldn't reach it, \(when)"
        default: return "This phone had no lease, \(when)"
        }
    }

    private func load() async {
        lastWake = LastWake.load()
        do {
            status = try await model.core { try $0.status() }
            update = try await model.core { try $0.updateState() }
            model.boxUpdate = update
            problem = nil
            // An older box does not say what it runs on.
            machine = try? await model.core { try $0.machine() }
            backup = try? await model.core { try $0.backup() }
        } catch SpriteError.Offline {
            problem = nil
        } catch { problem = model.text(error) }
    }

    private func lockNow() {
        Task {
            do {
                try await model.core { try $0.lockNow() }
                model.locked = true
            } catch { problem = model.text(error) }
            await load()
        }
    }
}
