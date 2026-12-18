import SwiftUI

/// A page under Settings that other screens can lead into.
enum SettingsPage: Hashable {
    case sources
    case audit
    case model
    case browser
    case rounds
    case decisions
    case contacts
}

/// The last tab: the box, what is connected to it, who may use it, and
/// what they were given. Each line leads to a page of its own.
struct SettingsView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        NavigationStack(path: $model.settingsPath) {
            List {
                Section {
                    Button { model.showBox = true } label: {
                        SummaryLine(title: "Your box", symbol: "lock.open.fill", value: boxLine, trouble: false)
                    }.foregroundStyle(.primary)
                }
                Section {
                    NavigationLink(value: SettingsPage.sources) {
                        line("Sources", symbol: "puzzlepiece.extension.fill", value: sourcesLine, trouble: model.sources.contains { $0.state == "trouble" })
                    }
                    Button { model.showAssistants = true } label: {
                        SummaryLine(title: "Assistants", symbol: "sparkles", value: assistantsLine, trouble: false)
                    }.foregroundStyle(.primary)
                    NavigationLink(value: SettingsPage.model) {
                        line("Model", symbol: "key.fill", value: modelLine, trouble: !(model.modelInfo?.trouble.isEmpty ?? true))
                    }
                }
                Section {
                    NavigationLink(value: SettingsPage.rounds) { Label("On its own", systemImage: "arrow.triangle.2.circlepath") }
                    NavigationLink(value: SettingsPage.contacts) { Label("Contacts", systemImage: "person.2.fill") }
                    NavigationLink(value: SettingsPage.browser) { Label("Browser", systemImage: "globe") }
                    NavigationLink(value: SettingsPage.audit) {
                        Label("What assistants were given", systemImage: "list.bullet.rectangle")
                    }
                }
            }
            .navigationTitle("Settings")
            .navigationDestination(for: SettingsPage.self) { page in
                switch page {
                case .sources: PluginsView()
                case .audit: AuditView()
                case .model: ModelView()
                case .browser: BrowserSettingsView(browser: model.browser)
                case .rounds: RoundsView()
                case .decisions: DecisionsView()
                case .contacts: ContactsView()
                }
            }
            .refreshable { await model.loadOverview() }
        }
    }

    /// A line that leads on by itself: the list draws its arrow.
    private func line(_ title: String, symbol: String, value: String, trouble: Bool) -> some View {
        HStack(spacing: 8) {
            Label(title, systemImage: symbol)
            Spacer()
            if trouble { Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Color.spriteAmber) }
            Text(value).foregroundStyle(.secondary).lineLimit(1)
        }
    }

    private var boxLine: String { model.offline ? "Out of reach" : model.locked ? "Locked" : "Open" }

    private var sourcesLine: String {
        let names = model.plugins.filter { plugin in model.sources.contains { $0.connector == plugin.id } }.map(\.name)
        return names.isEmpty ? "None yet" : names.joined(separator: ", ")
    }

    private var modelLine: String {
        guard let info = model.modelInfo else { return "" }
        return info.set ? "Unlocked" : "Add a key to unlock more"
    }

    private var assistantsLine: String {
        model.assistants.isEmpty ? "None yet" : model.assistants.map(\.name).joined(separator: ", ")
    }
}
