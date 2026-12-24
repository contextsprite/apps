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
    case calendar
    case modelUse
    case modelCalls
    case modelCall(UInt64)
    case problems
    case devices
}

/// The last tab, Box: the box, what is connected to it, who may use it,
/// and what they were given. Each line leads to a page of its own.
struct SettingsView: View {
    @EnvironmentObject var model: AppModel
    /// The version the box says it runs; none until it has answered.
    @State private var boxVersion: String?
    @State private var trying = false

    var body: some View {
        NavigationStack(path: $model.settingsPath) {
            List {
                if model.offline {
                    Section {
                        Label("Your box is out of reach", systemImage: "wifi.slash").font(.headline)
                        Button(trying ? "Trying" : "Try again") {
                            trying = true
                            Task { await model.reach(); trying = false }
                        }.actionRow().disabled(trying)
                    } footer: {
                        Text("Check that it is on, and that this device is on its network.")
                    }
                }
                if !model.offline && !problems.isEmpty {
                    Section("Needs a look") {
                        ForEach(problems, id: \.id) { problem in
                            Button { open(problem) } label: {
                                HStack(alignment: .top, spacing: 12) {
                                    Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Color.spriteAmber)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(problem.title).font(.headline).foregroundStyle(Color.primary)
                                        Text(problem.text).font(.footnote).foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                                }
                                .padding(.horizontal, 16).padding(.vertical, 10)
                            }.actionRow(neutral: true)
                        }
                    }
                }
                Section {
                    Button { model.showBox = true } label: {
                        SummaryLine(title: "Your box", symbol: "lock.open.fill", value: boxLine, trouble: false)
                    }.actionRow(neutral: true)
                    Button { model.showUpdates = true } label: {
                        SummaryLine(title: "Updates", symbol: "arrow.down.circle.fill", value: updatesLine, trouble: false)
                    }.actionRow(neutral: true).disabled(model.offline)
                }
                Section {
                    NavigationLink(value: SettingsPage.sources) {
                        line("Sources", symbol: "puzzlepiece.extension.fill", value: sourcesLine, trouble: model.sources.contains { $0.state == "trouble" })
                    }
                    Button { model.showAssistants = true } label: {
                        SummaryLine(title: "Assistants", symbol: "sparkles", value: assistantsLine, trouble: false)
                    }.actionRow(neutral: true)
                    NavigationLink(value: SettingsPage.model) {
                        line("Model", symbol: "key.fill", value: modelLine, trouble: !(model.modelInfo?.trouble.isEmpty ?? true))
                    }
                    NavigationLink(value: SettingsPage.devices) { Label("Devices", systemImage: "iphone.gen3") }
                }
                .disabled(model.offline)
                Section {
                    NavigationLink(value: SettingsPage.rounds) { Label("On its own", systemImage: "arrow.triangle.2.circlepath") }
                    NavigationLink(value: SettingsPage.contacts) { Label("Contacts", systemImage: "person.2.fill") }
                    NavigationLink(value: SettingsPage.calendar) { Label("Calendar", systemImage: "calendar") }
                    NavigationLink(value: SettingsPage.browser) { Label("Browser", systemImage: "globe") }
                    NavigationLink(value: SettingsPage.audit) {
                        Label("What assistants were given", systemImage: "list.bullet.rectangle")
                    }
                    ProblemButton(place: "Box")
                } footer: {
                    Text(versionsLine).frame(maxWidth: .infinity, alignment: .center).padding(.top, 12)
                }
                .disabled(model.offline)
            }
            .task { boxVersion = try? await model.core { try $0.status().version } }
            // A page further in would show what cannot be used: back to the list.
            .onChange(of: model.offline) { if model.offline { model.settingsPath = NavigationPath() } }
            .navigationTitle("Box")
            .navigationDestination(for: SettingsPage.self) { page in
                switch page {
                case .sources: PluginsView()
                case .audit: AuditView()
                case .model: ModelView()
                case .browser: BrowserSettingsView(browser: model.browser)
                case .rounds: RoundsView()
                case .decisions: DecisionsView()
                case .contacts: ContactsView()
                case .calendar: CalendarSettingsView()
                case .modelUse: ModelUseView()
                case .modelCalls: ModelCallsView()
                case .modelCall(let id): ModelCallView(id: id)
                case .problems: ProblemsView()
                case .devices: DevicesView()
                }
            }
            .refreshable { await model.loadOverview() }
        }
    }

    /// Something on the box that is not working, said where the warning is.
    private struct Problem {
        let id: String
        let title: String
        let text: String
        /// The plugin whose page it is on; empty for the model.
        let plugin: String
    }

    private var problems: [Problem] {
        var out = model.sources.filter { $0.state == "trouble" }.map { source in
            let kind = model.plugins.first { $0.id == source.connector }?.name ?? "A source"
            let name = source.name.isEmpty || source.name == kind ? kind : "\(kind), \(source.name)"
            return Problem(id: source.id, title: name, text: source.error.isEmpty ? "It is not working." : source.error, plugin: source.connector)
        }
        if let trouble = model.modelInfo?.trouble, !trouble.isEmpty {
            out.append(Problem(id: "model", title: "Model", text: "The last time it was asked: \(trouble).", plugin: ""))
        }
        return out
    }

    private func open(_ problem: Problem) {
        var path = NavigationPath()
        if problem.plugin.isEmpty {
            path.append(SettingsPage.model)
        } else {
            path.append(SettingsPage.sources)
            path.append(problem.plugin)
        }
        model.settingsPath = path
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

    /// Which app this is and which version the box runs.
    private var versionsLine: String {
        let info = Bundle.main.infoDictionary
        let app = "\(info?["CFBundleShortVersionString"] as? String ?? "") (\(info?["CFBundleVersion"] as? String ?? ""))"
        guard let boxVersion, !boxVersion.isEmpty else { return "App \(app)" }
        return "App \(app) · Box \(boxVersion)"
    }

    private var boxLine: String { model.offline ? "Out of reach" : model.locked ? "Locked" : "Open" }

    private var updatesLine: String { model.updateCount == 0 ? "Up to date" : "\(model.updateCount) ready" }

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
