import SwiftUI

/// A page under Settings that other screens can lead into.
enum SettingsPage: Hashable {
    case audit
    case model
    case voice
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

/// Settings, a sheet over the app: the box itself, its model, who may use
/// it, and what they were given. Each line leads to a page of its own.
struct SettingsView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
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
                Section {
                    Button { model.showBox = true } label: {
                        SummaryLine(title: "Your box", symbol: "lock.open", value: boxLine, trouble: false)
                    }.actionRow(neutral: true)
                    Button { model.showUpdates = true } label: {
                        SummaryLine(title: "Updates", symbol: "arrow.down.circle", value: updatesLine, trouble: false)
                    }.actionRow(neutral: true).disabled(model.offline)
                    NavigationLink(value: SettingsPage.devices) { Label("Devices", systemImage: "iphone.gen3") }.disabled(model.offline)
                }
                Section {
                    NavigationLink(value: SettingsPage.model) {
                        line("Model", symbol: "key", value: modelLine, trouble: !(model.modelInfo?.trouble.isEmpty ?? true))
                    }
                    if let voice = model.voiceInfo {
                        NavigationLink(value: SettingsPage.voice) {
                            line("Voice on calls", symbol: "waveform", value: voice.provider == "openai" ? "OpenAI" : "Mistral", trouble: false)
                        }
                    }
                    NavigationLink(value: SettingsPage.rounds) { Label("On its own", systemImage: "arrow.triangle.2.circlepath") }
                    Button { model.showAssistants = true } label: {
                        SummaryLine(title: "Assistants", symbol: "sparkles", value: assistantsLine, trouble: false)
                    }.actionRow(neutral: true)
                    NavigationLink(value: SettingsPage.audit) {
                        Label("What assistants were given", systemImage: "list.bullet.rectangle")
                    }
                }
                .disabled(model.offline)
                Section {
                    NavigationLink(value: SettingsPage.contacts) { Label("Contacts", systemImage: "person.2") }
                    NavigationLink(value: SettingsPage.calendar) { Label("Calendar", systemImage: "calendar") }
                    NavigationLink(value: SettingsPage.browser) { Label("Browser", systemImage: "globe") }
                    ProblemButton(place: "Settings")
                } footer: {
                    Text(versionsLine).frame(maxWidth: .infinity, alignment: .center).padding(.top, 12)
                }
                .disabled(model.offline)
            }
            .task { boxVersion = try? await model.core { try $0.status().version } }
            // A page further in would show what cannot be used: back to the list.
            .onChange(of: model.offline) { if model.offline { model.settingsPath = NavigationPath() } }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .navigationDestination(for: SettingsPage.self) { page in
                switch page {
                case .audit: AuditView()
                case .model: ModelView()
                case .voice: VoiceView()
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
        .modifier(SharedSheets(browser: model.browser, layer: .settings))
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

    private var modelLine: String {
        guard let info = model.modelInfo else { return "" }
        return info.set ? "Unlocked" : "Add a key to unlock more"
    }

    private var assistantsLine: String {
        model.assistants.isEmpty ? "None yet" : model.assistants.map(\.name).joined(separator: ", ")
    }
}
