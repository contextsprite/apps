import SwiftUI

/// The Workflows tab. A workflow waits for something a source brings in,
/// such as arriving somewhere or a new email, and then does its steps on
/// the box. An assistant writes it; here the person reads it in words,
/// says yes, switches it off and on, and sees what its runs did.
struct WorkflowsView: View {
    @EnvironmentObject var model: AppModel

    private var waiting: [WorkflowRow] { model.workflows.filter(\.waiting) }
    private var mine: [WorkflowRow] { model.workflows.filter { !$0.waiting } }

    var body: some View {
        NavigationStack {
            List {
                if model.locked || model.offline {
                    Section {
                        Label(model.offline ? "Your box can't be reached, so this may be out of date." : "Your box is locked. Workflows rest until it is unlocked.", systemImage: model.offline ? "wifi.slash" : "lock.fill")
                            .font(.footnote)
                    }
                }
                if !waiting.isEmpty {
                    Section {
                        ForEach(waiting, id: \.id) { workflow in
                            NavigationLink(value: workflow.id) {
                                HStack(spacing: 12) {
                                    SymbolTile(symbol: "sparkles", tint: .spriteAmber, size: 40)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(workflow.name).font(.headline)
                                        Text(workflow.replaces.isEmpty ? "Written by \(workflow.writtenBy)" : "A change by \(workflow.writtenBy)")
                                            .font(.footnote).foregroundStyle(.secondary)
                                    }
                                }
                            }
                        }
                    } header: {
                        Text("Waiting for your yes")
                    } footer: {
                        Text("An assistant wrote these. They do nothing until you read them and switch them on.")
                    }
                }
                if !mine.isEmpty {
                    Section(waiting.isEmpty ? "" : "Yours") {
                        ForEach(mine, id: \.id) { workflow in
                            NavigationLink(value: workflow.id) {
                                HStack(spacing: 12) {
                                    SymbolTile(symbol: "arrow.triangle.branch", tint: workflow.enabled ? .spriteAmber : .spriteSky, size: 40)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(workflow.name).font(.headline)
                                        Text(workflow.status).font(.footnote).foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    Toggle("On", isOn: Binding(
                                        get: { workflow.enabled },
                                        set: { on in Task { await model.setWorkflow(workflow.id, on: on) } }
                                    )).labelsHidden()
                                }
                            }
                        }
                    }
                }
                Section {
                    ForEach(asks, id: \.self) { ask in
                        Label(ask, systemImage: "quote.opening").font(.callout)
                    }
                    if model.assistants.isEmpty {
                        Button { model.showAssistants = true } label: { Label("Connect an assistant", systemImage: "plus") }
                    }
                } header: {
                    Text("New workflow")
                } footer: {
                    Text(model.assistants.isEmpty
                        ? "Workflows are written by an assistant you connect to your box, in a conversation with you. Connect one first."
                        : "Ask \(assistantNames) in your own words. It writes the workflow from what your sources bring in, and it shows up here for you to read and switch on. It can only build on sources you share with it. Once on, a workflow runs on your box whether or not this app or the assistant is open.")
                }
            }
            .navigationTitle("Workflows")
            .navigationDestination(for: String.self) { WorkflowView(id: $0) }
            .refreshable { await model.loadOverview() }
            .task { await model.loadOverview() }
        }
    }

    private var assistantNames: String {
        let names = model.assistants.map(\.name)
        return names.count == 1 ? names[0] : "an assistant"
    }

    /// Things to say to an assistant, for the sources this person has.
    private var asks: [String] {
        var out: [String] = []
        let kinds = model.itemKinds
        if kinds.contains("location") {
            let place = model.location.places.first?.name ?? "the gym"
            out.append("When I arrive at \(place), tell me. If I'm still there two hours later, tell me again.")
        }
        if kinds.contains("email") { out.append("Whenever my landlord emails me, tell me and keep a note of what it was about.") }
        if out.isEmpty { out.append("When I arrive at the gym, tell me.") }
        return out
    }
}

extension WorkflowRow {
    var status: String {
        if !enabled { return "Off" }
        if runs == 0 { return "Hasn't run yet" }
        let ran = runs == 1 ? "Ran once" : "Ran \(runs) times"
        return active > 0 ? "\(ran) · \(active) under way" : ran
    }
}

extension StateLine {
    /// Pictures and colour tell the kinds of state apart, not shapes.
    var picture: (String, Color) {
        switch symbol {
        case "start": return ("bolt.fill", .spriteAmber)
        case "notify": return ("bell.fill", .spriteSky)
        case "note": return ("note.text", .spriteSky)
        case "wait": return ("clock.fill", .spriteCream)
        case "item": return ("tray.and.arrow.down.fill", .spriteCream)
        default: return ("circle.fill", .spriteSky)
        }
    }
}

/// One workflow: what it does, in words, and what its runs did.
struct WorkflowView: View {
    let id: String
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var workflow: WorkflowRow?
    @State private var removing = false

    var body: some View {
        List {
            if let workflow {
                if workflow.waiting {
                    Section {
                        Label(waitingLine(workflow), systemImage: "sparkles")
                    }
                } else {
                    Section {
                        Toggle("On", isOn: Binding(
                            get: { workflow.enabled },
                            set: { on in Task { await model.setWorkflow(id, on: on); await load() } }
                        ))
                    } footer: {
                        Text(workflow.enabled ? "Running on your box." : "Off. Nothing starts it, and what it had under way was stopped.")
                    }
                }
                Section("What it does") {
                    ForEach(Array(workflow.lines.enumerated()), id: \.offset) { _, line in
                        HStack(alignment: .top, spacing: 12) {
                            SymbolTile(symbol: line.picture.0, tint: line.picture.1, size: 32)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(line.text)
                                if !line.leads.isEmpty { Text(line.leads).font(.footnote).foregroundStyle(.secondary) }
                            }
                        }
                    }
                }
                if workflow.lookedAt > 0 {
                    Section {
                        if workflow.wouldStart.isEmpty {
                            Text("Nothing among your latest \(workflow.lookedAt).").foregroundStyle(.secondary)
                        }
                        ForEach(workflow.wouldStart, id: \.self) { Text($0) }
                    } header: {
                        Text("What would have started it")
                    } footer: {
                        Text("\(workflow.wouldStartCount) of the latest \(workflow.lookedAt) that came in. Only what comes in from now on starts it.")
                    }
                }
                if workflow.waiting {
                    Section {
                        Button { answer(yes: true, tells: workflow.lines.contains { $0.symbol == "notify" }) } label: {
                            Label(workflow.replaces.isEmpty ? "Switch it on" : "Switch it on in place of the old one", systemImage: "checkmark.circle.fill")
                        }
                        Button(role: .destructive) { answer(yes: false, tells: false) } label: { Label("Decline", systemImage: "xmark.circle") }
                    } footer: {
                        Text("If it isn't what you meant, decline it and tell \(workflow.writtenBy) what to change.")
                    }
                } else {
                    Section {
                        if workflow.recent.isEmpty {
                            Text("Nothing has started it yet.").foregroundStyle(.secondary)
                        }
                        ForEach(workflow.recent, id: \.id) { run in
                            NavigationLink { RunView(run: run) } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(run.startedBy)
                                    HStack(spacing: 6) {
                                        Text(Date(timeIntervalSince1970: TimeInterval(run.startedAt)).formatted(date: .abbreviated, time: .shortened))
                                        Text("·")
                                        Text(run.state).foregroundStyle(run.outcome == "failed" ? Color.spriteAmber : .secondary)
                                    }.font(.caption).foregroundStyle(.secondary)
                                }
                            }
                        }
                    } header: {
                        Text("Runs")
                    } footer: {
                        Text("Each thing that starts the workflow gets a run of its own. Your box keeps the last 200.")
                    }
                    Section {
                        Button("Remove", role: .destructive) { removing = true }
                    } footer: {
                        Text("To change what it does, ask an assistant. The change shows up here for your yes, and this one keeps running until then.")
                    }
                }
            } else {
                ProgressView()
            }
        }
        .navigationTitle(workflow?.name ?? "Workflow")
        .navigationBarTitleDisplayMode(.inline)
        .confirmationDialog("Remove this workflow and the record of its runs?", isPresented: $removing, titleVisibility: .visible) {
            Button("Remove", role: .destructive) {
                Task {
                    do {
                        try await model.core { try $0.removeWorkflow(id: id) }
                        await model.loadOverview()
                        dismiss()
                    } catch { model.show(error) }
                }
            }
        }
        .refreshable { await load() }
        .task {
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(for: .seconds(5))
            }
        }
    }

    private func waitingLine(_ workflow: WorkflowRow) -> String {
        let place = workflow.replaces.isEmpty ? "" : " to take the place of " + replacedName
        return workflow.writtenBy + " wrote this" + place + ". It is off until you say yes."
    }

    private var replacedName: String {
        guard let old = workflow?.replaces else { return "" }
        return model.workflows.first { $0.id == old }.map { "\"\($0.name)\"" } ?? "another workflow"
    }

    /// The person's yes or no to a workflow an assistant wrote.
    private func answer(yes: Bool, tells: Bool) {
        Task {
            do {
                if yes {
                    _ = try await model.core { try $0.enableWorkflow(id: id, enabled: true) }
                    // "Tell me" reaches this phone as a notification.
                    if tells { await model.enableNotices() }
                    await load()
                } else {
                    try await model.core { try $0.removeWorkflow(id: id) }
                    dismiss()
                }
                await model.loadOverview()
            } catch { model.show(error) }
        }
    }

    private func load() async {
        if let found = try? await model.core({ try $0.workflow(id: id) }) { workflow = found }
    }
}

extension RunRow {
    /// Where the run stands, in a word or two.
    var state: String {
        switch outcome {
        case "done": return "Done"
        case "stopped": return "Stopped"
        case "failed": return "Went wrong"
        default:
            guard wakeAt > 0 else { return "Waiting" }
            let until = Date(timeIntervalSince1970: TimeInterval(wakeAt))
            return "Waiting until \(until.formatted(date: .omitted, time: .shortened))"
        }
    }
}

/// What one run did, step by step.
struct RunView: View {
    let run: RunRow

    var body: some View {
        List {
            Section {
                ForEach(Array(run.steps.enumerated()), id: \.offset) { _, step in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(step.text)
                        Text(Date(timeIntervalSince1970: TimeInterval(step.at)).formatted(date: .abbreviated, time: .standard))
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
            } footer: {
                Text(run.state)
            }
        }
        .navigationTitle(run.startedBy)
        .navigationBarTitleDisplayMode(.inline)
    }
}
