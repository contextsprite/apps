import SwiftUI

/// A page on the Box tab.
enum BoxPlace: Hashable {
    case sources, workflows, people
    case source(String)
    case workflow(String)
}

/// The Box tab: what comes in, what the box does by itself, and what it
/// knows. How it is set up is under Settings.
struct BoxHomeView: View {
    @EnvironmentObject var model: AppModel
    private static let few = 4

    var body: some View {
        NavigationStack(path: $model.boxPages) {
            CalmPage(title: "Box", lead: lead) {
                if model.offline || model.locked {
                    Button { model.showBox = true } label: { Text(model.offline ? "Your box" : "Unlock it") }
                        .buttonStyle(CalmButton(tone: .main)).padding(.top, 20)
                }
                Group {
                    if !model.offline { troubled }
                    sources
                    workflows
                    CalmHeading("Records")
                    row("People and companies", detail: "Who you deal with, and what is still open", to: .people)
                }
                .disabled(model.offline)
                .opacity(model.offline ? 0.4 : 1)
            }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Settings", systemImage: "gearshape") { model.showSettings = true }
                }
            }
            .navigationDestination(for: BoxPlace.self) { place in
                switch place {
                case .sources: PluginsView()
                case .workflows: WorkflowsView()
                case .people: PeopleView()
                case .source(let id): PluginView(id: id)
                case .workflow(let id): WorkflowView(id: id)
                }
            }
            // A page further in would show what cannot be used.
            .onChange(of: model.offline) { if model.offline { model.boxPages = [] } }
            .refreshable { await model.loadOverview() }
        }
    }

    private var lead: String {
        if model.offline { return "Your box is out of reach. Check that it is on, and that this device is on its network." }
        if model.locked { return "Locked. Sources and workflows rest until it is unlocked." }
        return model.troubles == 0 ? "Open. Everything is working." : "Open. " + Desk.count(model.troubles, "thing needs", "things need") + " a look."
    }

    private func row(_ title: String, detail: String = "", alert: Bool = false, to place: BoxPlace) -> some View {
        NavigationLink(value: place) { CalmRow(title: title, detail: detail, alert: alert) }.buttonStyle(.plain)
    }

    private func rest(_ title: String, to place: BoxPlace) -> some View {
        NavigationLink(value: place) { Text(title) }.buttonStyle(CalmButton(tone: .quiet)).padding(.leading, -6)
    }

    // MARK: What does not work

    @ViewBuilder
    private var troubled: some View {
        let bad = model.sources.filter { $0.state == "trouble" }
        let trouble = model.modelInfo?.trouble ?? ""
        if !bad.isEmpty || !trouble.isEmpty {
            CalmHeading("Needs a look")
            ForEach(bad, id: \.id) { source in
                row(kind(source), detail: source.error.isEmpty ? "It is not working." : source.error, alert: true, to: .source(source.connector))
            }
            if !trouble.isEmpty {
                Button { model.openSettings(.model) } label: { CalmRow(title: "Model", detail: "The last time it was asked: \(trouble).", alert: true) }.buttonStyle(.plain)
            }
        }
    }

    private func kind(_ source: SourceRow) -> String { model.plugins.first { $0.id == source.connector }?.name ?? source.name }

    // MARK: Sources

    /// A source goes by its kind, with its own name below: many carry the
    /// name of the person.
    private func working(_ plugin: ConnectorRow) -> [SourceRow] { model.sources.filter { $0.connector == plugin.id && $0.state != "trouble" } }

    @ViewBuilder
    private var sources: some View {
        CalmHeading("Sources")
        if model.sources.isEmpty { Text("Nothing comes in yet.").foregroundStyle(Color.calmQuiet) }
        ForEach(model.plugins.filter { !working($0).isEmpty }.prefix(Self.few), id: \.id) { plugin in
            row(plugin.name, detail: standing(plugin, working(plugin)), to: .source(plugin.id))
        }
        rest(model.sources.isEmpty ? "Add a source" : "All sources", to: .sources)
    }

    private func standing(_ plugin: ConnectorRow, _ sources: [SourceRow]) -> String {
        let names = sources.map(\.name).filter { !$0.isEmpty && $0 != plugin.name }.joined(separator: ", ")
        let last = sources.map(\.lastOk).max() ?? 0
        let when = sources.allSatisfy(\.paused) ? "Off" : sources.contains { $0.state == "starting" } ? "Signing in" : last == 0 ? "" : "Updated \(Date(timeIntervalSince1970: TimeInterval(last)).formatted(.relative(presentation: .named)))"
        return [names, when].filter { !$0.isEmpty }.joined(separator: ". ")
    }

    // MARK: Workflows

    @ViewBuilder
    private var workflows: some View {
        let on = model.workflows.filter { !$0.waiting }.sorted { $0.enabled && !$1.enabled }
        let ready = model.ready.filter { $0.missing.isEmpty && !$0.replaces }.count
        CalmHeading("Workflows")
        if on.isEmpty { Text("None yet.").foregroundStyle(Color.calmQuiet) }
        ForEach(on.prefix(Self.few), id: \.id) { workflow in
            HStack(spacing: 12) {
                row(workflow.name, detail: workflow.status, to: .workflow(workflow.id))
                Toggle(workflow.name, isOn: Binding(get: { workflow.enabled }, set: { now in Task { await model.setWorkflow(workflow.id, on: now) } })).labelsHidden()
            }
        }
        rest("All workflows" + (ready == 0 ? "" : ", \(ready) ready to turn on"), to: .workflows)
    }
}
