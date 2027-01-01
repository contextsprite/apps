import SwiftUI

/// The Workflows page, under Box. A workflow waits for something a source brings in,
/// such as arriving somewhere or a new email, and then does its steps on
/// the box. An assistant writes it; here the person reads it in words,
/// says yes, switches it off and on, and sees what its runs did.
struct WorkflowsView: View {
    @EnvironmentObject var model: AppModel

    private var waiting: [WorkflowRow] { model.workflows.filter(\.waiting) }
    private var mine: [WorkflowRow] { model.workflows.filter { !$0.waiting } }

    var body: some View {
        List {
            Group {
                if model.locked || model.offline {
                    Section {
                        Label(model.offline ? "Your box can't be reached, so this may be out of date." : "Your box is locked. Workflows rest until it is unlocked.", systemImage: model.offline ? "wifi.slash" : "lock.fill")
                            .font(.footnote)
                    }
                }
                if !waiting.isEmpty {
                    Section {
                        ForEach(waiting, id: \.id) { workflow in
                            NavigationLink {
                                WorkflowView(id: workflow.id)
                            } label: {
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
                            NavigationLink {
                                WorkflowView(id: workflow.id)
                            } label: {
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
                if !model.ready.isEmpty { ReadySection() }
                Section {
                    ForEach(asks, id: \.self) { ask in
                        Label(ask, systemImage: "quote.opening").font(.callout)
                    }
                    if model.assistants.isEmpty {
                        Button { model.showAssistants = true } label: { Label("Connect an assistant", systemImage: "plus") }.actionRow()
                    }
                } header: {
                    Text("New workflow")
                } footer: {
                    Text(model.assistants.isEmpty
                        ? "Workflows are written by an assistant you connect to your box, in a conversation with you. Connect one first."
                        : "Ask \(assistantNames) in your own words. It writes the workflow from what your sources bring in, and it shows up here for you to read and switch on. It can only build on sources you share with it. Once on, a workflow runs on your box whether or not this app or the assistant is open.")
                }
            }
            .calmRows()
        }
        .calmList()
        .navigationTitle("Workflows")
        .refreshable { await model.loadOverview() }
        .task { await model.loadOverview() }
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

/// What the box can do for the person and does not yet.
private struct ReadySection: View {
    @EnvironmentObject var model: AppModel
    @State private var busy: Set<String> = []

    /// New ones only: replacing the person's own is asked one by one.
    private var now: [String] { model.ready.filter { $0.missing.isEmpty && !$0.replaces }.map(\.id) }

    var body: some View {
        Section("Ready for you") {
            if now.count > 1 {
                Button("Turn on all \(now.count)") { turnOn(now) }
                    .actionRow()
                    .disabled(!busy.isEmpty)
            }
            ForEach(model.ready, id: \.id) { one in
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(one.name).font(.headline)
                        Text(one.about).font(.subheadline).foregroundStyle(.secondary)
                        if !one.missing.isEmpty {
                            Text("\(one.missing) first").font(.footnote.weight(.semibold))
                        } else if one.replaces {
                            Text("Another version of yours").font(.footnote.weight(.semibold))
                        }
                    }
                    Spacer(minLength: 0)
                    if one.missing.isEmpty {
                        Button(one.replaces ? "Replace" : "Turn on") { turnOn([one.id]) }
                            .buttonStyle(.bordered)
                            .disabled(!busy.isEmpty)
                    }
                }
            }
        }
    }

    private func turnOn(_ ids: [String]) {
        busy = Set(ids)
        Task {
            await model.turnOn(ready: ids)
            busy = []
        }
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

extension FlowLine {
    /// Pictures and colour tell the kinds of line apart.
    var tint: Color {
        switch kind {
        case "start", "action", "always", "timer": return .spriteAmber
        case "yes": return .green
        case "no": return .red
        default: return .spriteSky
        }
    }
}

/// The words a person can answer a run with, as buttons.
struct AnswerButtons: View {
    let run: String
    let choices: [String]
    @EnvironmentObject var model: AppModel
    var after: () async -> Void = {}
    @State private var answering = false

    var body: some View {
        if run.hasPrefix(NoticeDestination.deviceRun) {
            // "Allow a new device?" has the app's own two buttons, one under
            // the other, as on the Devices screen. Each has a style of its
            // own, so in a list row each answers only a tap on itself.
            VStack(spacing: 4) {
                ForEach(choices, id: \.self) { word in
                    if word == "allow" {
                        Button(title(word)) { answer(word) }.buttonStyle(PrimaryButtonStyle())
                    } else {
                        Button(title(word), role: word == "refuse" ? .destructive : nil) { answer(word) }
                            .buttonStyle(SecondaryButtonStyle())
                    }
                }
            }
            .disabled(answering)
        } else {
            HStack(spacing: 10) {
                ForEach(choices, id: \.self) { word in
                    Button(title(word)) { answer(word) }
                        .buttonStyle(.bordered)
                        .tint(word == "no" || word == "refuse" ? .red : word == "yes" || word == "allow" ? .green : .accentColor)
                }
            }
        }
    }

    private func title(_ word: String) -> String { word.prefix(1).uppercased() + word.dropFirst() }

    private func answer(_ word: String) {
        answering = true
        Task {
            await model.reply(run: run, word: word)
            await after()
            answering = false
        }
    }
}

/// One workflow: its diagram, what it does in words, and what its runs did.
struct WorkflowView: View {
    let id: String
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var workflow: WorkflowRow?
    @State private var removing = false
    /// Its steps are written out too, for whoever asks.
    @State private var told = false
    @State private var width: CGFloat = 340

    var body: some View {
        List {
            Group {
                if let workflow {
                    if workflow.waiting {
                        Section {
                            Label(waitingLine(workflow), systemImage: "sparkles")
                        }
                    }
                    diagram(workflow)
                    if !workflow.waiting {
                        Section {
                            Toggle("On", isOn: Binding(
                                get: { workflow.enabled },
                                set: { on in Task { await model.setWorkflow(id, on: on); await load() } }
                            ))
                        } footer: {
                            Text(workflow.enabled ? "Running on your box." : "Off. Nothing starts it, and what it had under way was stopped.")
                        }
                        if workflow.enabled && workflow.onDemand {
                            Section {
                                Button {
                                    Task {
                                        do {
                                            _ = try await model.core { try $0.runWorkflow(id: id) }
                                            // The box starts it within a moment; then the run shows below.
                                            try? await Task.sleep(for: .seconds(1))
                                            await load()
                                        } catch { model.show(error) }
                                    }
                                } label: {
                                    Label("Run now", systemImage: "play.circle")
                                }.actionRow()
                            }
                        }
                    }
                    if !workflow.needsModel.isEmpty {
                        Section {
                            ForEach(workflow.needsModel, id: \.self) { Label($0, systemImage: "sparkle") }
                        } header: {
                            Text("Needs a model")
                        } footer: {
                            if model.modelInfo?.set ?? false {
                                Text("These steps take judgement that plain rules cannot give. Your box asks its model for them.")
                            } else {
                                VStack(alignment: .leading, spacing: 6) {
                                    Text("These steps take judgement that plain rules cannot give. Add a model key to unlock them.")
                                    // In a footer, not a row of its own: it keeps the footer's edge and gets room to be tapped.
                                    Button("Add a model key") { unlockModel() }
                                        .font(.footnote.weight(.semibold))
                                        .frame(minHeight: 44, alignment: .leading)
                                        .contentShape(Rectangle())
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
                            Button { answer(yes: true) } label: {
                                Label(workflow.replaces.isEmpty ? "Switch it on" : "Switch it on in place of the old one", systemImage: "checkmark.circle.fill")
                            }.actionRow()
                            .disabled(!workflow.needsModel.isEmpty && !(model.modelInfo?.set ?? false))
                            Button(role: .destructive) { answer(yes: false) } label: { Label("Decline", systemImage: "xmark.circle") }.actionRow()
                        } footer: {
                            Text((workflow.needsYes.isEmpty ? "" : "It waits because \(workflow.needsYes.joined(separator: ", and ")). ") + "If it isn't what you meant, decline it and tell \(workflow.writtenBy) what to change.")
                        }
                    } else {
                        Section {
                            if workflow.recent.isEmpty {
                                Text("Nothing has started it yet.").foregroundStyle(.secondary)
                            }
                            ForEach(workflow.recent, id: \.id) { run in
                                VStack(alignment: .leading, spacing: 8) {
                                    NavigationLink { RunView(run: run) } label: {
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(run.question.isEmpty ? run.startedBy : run.question)
                                            HStack(spacing: 6) {
                                                Text(Date(timeIntervalSince1970: TimeInterval(run.startedAt)).formatted(date: .abbreviated, time: .shortened))
                                                Text("·")
                                                Text(run.standing).foregroundStyle(run.outcome == "failed" ? Color.spriteAmber : .secondary)
                                            }.font(.caption).foregroundStyle(.secondary)
                                        }
                                    }
                                    if run.endedAt == 0 && !run.choices.isEmpty {
                                        AnswerButtons(run: run.id, choices: run.choices) { await load() }
                                    }
                                }
                                .contextMenu { ProblemButton(place: "workflow", about: .run(id: run.id)) }
                            }
                        } header: {
                            Text("Runs")
                        } footer: {
                            Text("Your box keeps the last 200. This is version \(workflow.version); a run follows the version it started under.")
                        }
                        Section {
                            Button("Remove", role: .destructive) { removing = true }.actionRow()
                                // On the button, so the question opens beside it and not at the top of the screen.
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
                        } footer: {
                            Text("To change what it does, ask an assistant. The change shows up here for your yes, and this one keeps running until then.")
                        }
                    }
                } else {
                    ProgressView()
                }
            }
            .calmRows()
        }
        .calmList()
        .navigationTitle(workflow?.name ?? "Workflow")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task {
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(for: .seconds(5))
            }
        }
    }

    /// What it does, drawn first: the steps in words are folded away.
    @ViewBuilder
    private func diagram(_ workflow: WorkflowRow) -> some View {
        if !workflow.graph.nodes.isEmpty {
            Section {
                NavigationLink { FlowScreen(name: workflow.name, graph: workflow.graph) } label: {
                    FlowCanvas(graph: workflow.graph, interactive: false)
                        .frame(height: min(FlowCanvas.height(of: workflow.graph, width: width), 460))
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .background(GeometryReader { geo in
                            Color.clear.onAppear { width = geo.size.width }.onChange(of: geo.size.width) { _, now in width = now }
                        })
                }
            } footer: {
                Text("Tap to open it. There you can zoom with two fingers and drag to move about." + (workflow.active > 0 ? " The number on a state is how many runs are there now." : ""))
            }
        }
        Section {
            DisclosureGroup("Steps in words", isExpanded: $told) {
                ForEach(Array(workflow.lines.enumerated()), id: \.offset) { _, line in
                    if line.depth == 0 {
                        Label { Text(line.text).font(.headline) } icon: {
                            Image(systemName: FlowCanvas.symbol(line.kind)).foregroundStyle(line.tint)
                        }
                    } else {
                        Label { Text(line.text).font(.callout) } icon: {
                            Image(systemName: FlowCanvas.symbol(line.kind)).font(.footnote).foregroundStyle(.secondary)
                        }
                        .padding(.leading, 24)
                    }
                }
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

    /// Leave for the page where a model key is added.
    private func unlockModel() {
        dismiss()
        model.openSettings(.model)
    }

    /// The person's yes or no to a workflow an assistant wrote.
    private func answer(yes: Bool) {
        Task {
            do {
                if yes {
                    _ = try await model.core { try $0.enableWorkflow(id: id, enabled: true) }
                    // What it tells and asks reaches this phone as notifications.
                    await model.enableNotices()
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
    /// Where the run stands, in a few words.
    var standing: String {
        switch outcome {
        case "done": return "Done"
        case "stopped": return "Stopped"
        case "failed": return "Went wrong"
        default:
            if !question.isEmpty { return "Waiting for your answer" }
            guard wakeAt > 0 else { return state.isEmpty ? "Under way" : "In “\(state)”" }
            let until = Date(timeIntervalSince1970: TimeInterval(wakeAt))
            let day = Calendar.current.isDateInToday(until) ? Date.FormatStyle.DateStyle.omitted : .abbreviated
            return "In “\(state)” until \(until.formatted(date: day, time: .shortened))"
        }
    }
}

/// What one run did, step by step, and what it remembers.
struct RunView: View {
    let run: RunRow

    var body: some View {
        List {
            if run.endedAt == 0 && !run.choices.isEmpty {
                Section {
                    if !run.question.isEmpty { Text(run.question).font(.headline) }
                    AnswerButtons(run: run.id, choices: run.choices)
                } footer: {
                    Text("Your answer moves this run on.")
                }
            }
            Section {
                ForEach(Array(run.steps.enumerated()), id: \.offset) { _, step in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(step.text)
                        Text(Date(timeIntervalSince1970: TimeInterval(step.at)).formatted(date: .abbreviated, time: .standard))
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
            } header: {
                Text("What happened")
            } footer: {
                Text(run.standing)
            }
            if !run.vars.isEmpty {
                Section("What it remembers") {
                    ForEach(run.vars, id: \.name) { item in
                        LabeledContent(item.name.prefix(1).uppercased() + item.name.dropFirst(), value: item.value)
                    }
                }
            }
        }
        .navigationTitle(run.startedBy)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    ProblemButton(place: "workflow", about: .run(id: run.id))
                } label: {
                    Image(systemName: "ellipsis.circle")
                }
                .accessibilityLabel("More")
            }
        }
    }
}
