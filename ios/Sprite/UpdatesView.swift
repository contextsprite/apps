import SwiftUI

/// Everything that has a newer version, in one list: the box itself and
/// its plugins. Each can be updated alone, or all of them at once.
struct UpdatesView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            UpdatesList()
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }
}

/// The list itself, for a sheet of its own or a page under "Your box".
struct UpdatesList: View {
    @EnvironmentObject var model: AppModel

    @State private var role: String?
    @State private var looking = false
    /// Set once this screen has asked the box to look, so "up to date" is
    /// said about now and not about the last look.
    @State private var looked = false
    /// The box version being installed, while the box swaps to it.
    @State private var installingBox: String?
    /// While "Update everything" works through the list.
    @State private var all = false
    @State private var problem: String?

    private var box: UpdateInfo? { model.boxUpdate }
    private var boxVersion: String? {
        guard let box, box.canUpdate else { return nil }
        return box.available
    }
    private var mayUpdateBox: Bool { role == "admin" }
    private var plugins: [PluginOfferRow] { model.pluginUpdates }
    private var busy: Bool { all || installingBox != nil || !model.installing.isEmpty }
    /// How many of them this person can start.
    private var count: Int { plugins.count + (boxVersion != nil && mayUpdateBox ? 1 : 0) }

    var body: some View {
        List {
            if let problem {
                Section { Label(problem, systemImage: "exclamationmark.triangle.fill").font(.footnote) }
            }

            if boxVersion == nil && plugins.isEmpty && installingBox == nil {
                Section {
                    Label {
                        Text(looked ? "Everything is up to date" : "Nothing to update")
                    } icon: {
                        Image(systemName: "checkmark.circle.fill").foregroundStyle(.green)
                    }
                    Button(looking ? "Looking…" : "Look again") { Task { await look() } }.actionRow().disabled(looking)
                }
            }

            if count > 1 {
                Section {
                    Button { updateAll() } label: {
                        HStack {
                            Text("Update everything").fontWeight(.semibold)
                            if all { Spacer(); ProgressView() }
                        }
                    }.actionRow().disabled(busy)
                }
            }

            if let version = installingBox ?? boxVersion {
                Section {
                    row(name: "Sprite", from: box?.running ?? "", to: version, working: installingBox != nil, enabled: mayUpdateBox) {
                        Task { await installBox(version) }
                    }
                } header: {
                    Text("Your box")
                } footer: {
                    if installingBox != nil {
                        Text("Nobody gets locked out.")
                    } else if !mayUpdateBox && role != nil {
                        Text("The person who set this box up can update it.")
                    }
                }
            }

            if !plugins.isEmpty {
                Section {
                    ForEach(plugins, id: \.id) { plugin in
                        row(name: plugin.name, from: plugin.installed, to: plugin.available, working: model.installing.contains(plugin.id), enabled: true) {
                            Task { await model.install(plugin.id) }
                        }
                    }
                } header: {
                    Text("Plugins")
                }
            }

            if let box, !box.lastResult.isEmpty, installingBox == nil {
                Section {
                    Label(lastLine(box), systemImage: box.lastResult == "installed" ? "checkmark.circle" : "arrow.uturn.backward.circle")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
        }
        .navigationTitle("Updates")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            role = try? await model.core { try $0.status().role }
            await look()
        }
        .refreshable { await look() }
    }

    /// One thing with a newer version: its name, from which version to
    /// which, and a button that starts it.
    private func row(name: String, from: String, to: String, working: Bool, enabled: Bool, start: @escaping () -> Void) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(name)
                Text(from.isEmpty ? to : "\(from) → \(to)").font(.footnote).foregroundStyle(.secondary).monospacedDigit()
            }
            Spacer()
            if working {
                ProgressView()
            } else if enabled {
                Button("Update", action: start).buttonStyle(.bordered).controlSize(.small).disabled(busy)
            }
        }
    }

    private func lastLine(_ update: UpdateInfo) -> String {
        switch update.lastResult {
        case "installed": return "Your box was updated to \(update.lastVersion)."
        case "rolled_back": return "The update to \(update.lastVersion) didn't come up. The version before it was put back and nothing was lost."
        default: return update.lastReason.isEmpty ? "The last update was refused." : update.lastReason
        }
    }

    /// Have the box look for a newer version of itself now, and read the
    /// list of plugins again.
    private func look() async {
        looking = true
        do {
            model.boxUpdate = try await model.core { try $0.updateCheck() }
            problem = nil
        } catch SpriteError.Offline {
            problem = nil
        } catch {
            // A box that doesn't update itself still has plugins to update.
            if let state = try? await model.core({ try $0.updateState() }) { model.boxUpdate = state } else { problem = model.text(error) }
        }
        await model.loadOverview()
        looked = true
        looking = false
    }

    /// The box first: a newer plugin can need something only the newer
    /// box has. If the box did not get there, the plugins are left alone.
    private func updateAll() {
        all = true
        Task {
            defer { all = false }
            if let version = boxVersion, mayUpdateBox {
                await installBox(version)
                guard let box, box.lastVersion == version, box.lastResult == "installed" else { return }
            }
            for plugin in plugins { await model.install(plugin.id) }
        }
    }

    /// Start the box's update, then ask it how it went until it says.
    private func installBox(_ version: String) async {
        installingBox = version
        problem = nil
        do {
            _ = try await model.core { try $0.updateInstall() }
        } catch {
            problem = model.text(error)
            installingBox = nil
            return
        }
        for _ in 0..<90 {
            try? await Task.sleep(for: .seconds(1))
            if let state = try? await model.core({ try $0.updateState() }), state.lastVersion == version {
                model.boxUpdate = state
                break
            }
        }
        installingBox = nil
        await model.loadOverview()
    }
}
