import SwiftUI

/// The Workflows tab. A workflow waits for something a source brings in,
/// such as arriving somewhere or a new email, and then does its steps one
/// after the other on the box.
struct WorkflowsView: View {
    @EnvironmentObject var model: AppModel
    @State private var adding: WorkflowDraft?

    var body: some View {
        NavigationStack {
            List {
                if model.locked || model.offline {
                    Section {
                        Label(model.offline ? "Your box can't be reached, so this may be out of date." : "Your box is locked. Workflows rest until it is unlocked.", systemImage: model.offline ? "wifi.slash" : "lock.fill")
                            .font(.footnote)
                    }
                }
                if !model.workflows.isEmpty {
                    Section {
                        ForEach(model.workflows, id: \.id) { workflow in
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
                    ForEach(starters, id: \.name) { starter in
                        Button { adding = starter } label: {
                            Label(starter.name, systemImage: starter.symbol)
                        }
                    }
                    Button { adding = WorkflowDraft(kind: model.itemKinds.first ?? "") } label: {
                        Label("Start from nothing", systemImage: "plus")
                    }
                } header: {
                    Text("New workflow")
                } footer: {
                    Text(model.itemKinds.isEmpty
                        ? "A workflow starts from something a source brings in. Set up a source first, such as Location or Mail."
                        : "A workflow waits for something a source brings in, then does its steps on your box: tell you, wait, write a note. It runs while your box is unlocked, whether or not this app is open.")
                }
            }
            .navigationTitle("Workflows")
            .navigationDestination(for: String.self) { WorkflowView(id: $0) }
            .sheet(item: $adding) { draft in
                NavigationStack { WorkflowEditor(id: nil, draft: draft) }.environmentObject(model)
            }
            .refreshable { await model.loadOverview() }
            .task { await model.loadOverview() }
        }
    }

    /// Ready-made beginnings for the sources this person has.
    private var starters: [WorkflowDraft] {
        var out: [WorkflowDraft] = []
        if model.itemKinds.contains("location") {
            let place = model.location.places.first?.name ?? ""
            var arrive = WorkflowDraft(kind: "location")
            arrive.name = "Tell me when I arrive"
            arrive.symbol = "location.fill"
            arrive.moment = "arrived"
            arrive.place = place
            arrive.steps = [StepDraft(what: "notify", title: "You're at {arrived}")]
            out.append(arrive)
            var visit = WorkflowDraft(kind: "location")
            visit.name = "Keep a note of my visits"
            visit.symbol = "note.text"
            visit.moment = "arrived"
            visit.place = place
            visit.steps = [StepDraft(what: "note", title: "Visit to {arrived}", text: "{title}")]
            out.append(visit)
        }
        if model.itemKinds.contains("email") {
            var mail = WorkflowDraft(kind: "email")
            mail.name = "Tell me about mail from someone"
            mail.symbol = "envelope.fill"
            mail.checks = [CheckDraft(field: "from", op: "contains", value: "")]
            mail.steps = [StepDraft(what: "notify", title: "Mail: {subject}")]
            out.append(mail)
        }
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
    @State private var editing: WorkflowDraft?
    @State private var removing = false

    var body: some View {
        List {
            if let workflow {
                Section {
                    Toggle("On", isOn: Binding(
                        get: { workflow.enabled },
                        set: { on in Task { await model.setWorkflow(id, on: on); await load() } }
                    ))
                } footer: {
                    Text(workflow.enabled ? "Running on your box." : "Off. Nothing starts it, and what it had under way was stopped.")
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
                    if let recipe = workflow.recipe {
                        Button("Change") { editing = WorkflowDraft(recipe) }
                    } else {
                        Text("This workflow has branches, which this app can show but not change yet.").font(.footnote).foregroundStyle(.secondary)
                    }
                    Button("Remove", role: .destructive) { removing = true }
                }
            } else {
                ProgressView()
            }
        }
        .navigationTitle(workflow?.name ?? "Workflow")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $editing, onDismiss: { Task { await load() } }) { draft in
            NavigationStack { WorkflowEditor(id: id, draft: draft) }.environmentObject(model)
        }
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

// MARK: Writing a workflow

struct CheckDraft: Identifiable, Hashable {
    let id = UUID()
    var field = ""
    var op = "is"
    var value = ""
}

struct StepDraft: Identifiable, Hashable {
    let id = UUID()
    var what = "notify"
    var title = ""
    var text = ""
    /// For a wait: how many of `unit`.
    var amount = 10
    /// Seconds in the unit: 60, 3600 or 86400.
    var unit = 60
}

/// A workflow while it is being written.
struct WorkflowDraft: Identifiable, Hashable {
    let id = UUID()
    var name = ""
    var symbol = "plus"
    var kind: String
    /// For a position: `arrived`, `left`, or empty for any position.
    var moment = "arrived"
    /// For arriving and leaving: the place's name; empty for anywhere.
    var place = ""
    /// For every other type.
    var checks: [CheckDraft] = []
    var steps: [StepDraft] = []

    init(kind: String) {
        self.kind = kind
    }

    init(_ recipe: Recipe) {
        name = recipe.name
        kind = recipe.kind
        moment = ""
        checks = recipe.checks.map { CheckDraft(field: $0.field, op: $0.op, value: $0.value) }
        // "Arrived is Gym" and "it has arrived" are what the place picker makes.
        if kind == "location", checks.count == 1, ["arrived", "left"].contains(checks[0].field), ["is", "has"].contains(checks[0].op) {
            moment = checks[0].field
            place = checks[0].op == "is" ? checks[0].value : ""
            checks = []
        }
        steps = recipe.steps.map { step in
            var draft = StepDraft(what: step.what, title: step.title, text: step.text)
            if step.what == "wait" {
                let unit = step.secs % 86_400 == 0 ? 86_400 : step.secs % 3600 == 0 ? 3600 : 60
                draft.unit = unit
                draft.amount = max(1, Int(step.secs) / unit)
            }
            return draft
        }
    }

    var recipe: Recipe {
        var all = checks.map { CheckRow(field: $0.field, op: $0.op, value: $0.value) }
        if kind == "location", !moment.isEmpty {
            all.insert(CheckRow(field: moment, op: place.isEmpty ? "has" : "is", value: place), at: 0)
        }
        return Recipe(
            name: name,
            kind: kind,
            checks: all,
            steps: steps.map { StepRow(what: $0.what, title: $0.title, text: $0.text, secs: $0.what == "wait" ? UInt64($0.amount * $0.unit) : 0) }
        )
    }

    var ready: Bool {
        let filled = { (s: String) in !s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        return filled(name) && !kind.isEmpty && !steps.isEmpty
            && steps.allSatisfy { $0.what == "wait" || filled($0.title) }
            && checks.allSatisfy { filled($0.field) && ($0.op == "has" || filled($0.value)) }
    }
}

/// The form a workflow is written in: when, then.
struct WorkflowEditor: View {
    /// The workflow being changed; nil for a new one.
    let id: String?
    @State var draft: WorkflowDraft
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var busy = false
    @State private var problem: String?

    private static let ops = [("is", "is"), ("is_not", "is not"), ("contains", "contains"), ("has", "is there"), ("above", "is above"), ("below", "is below")]

    var body: some View {
        Form {
            if let problem {
                Section { Label(problem, systemImage: "exclamationmark.triangle.fill").font(.footnote) }
            }
            Section { TextField("Name", text: $draft.name) }

            Section {
                Picker("A new", selection: $draft.kind) {
                    ForEach(kinds, id: \.self) { Text(AppModel.kindName($0)).tag($0) }
                }
                if draft.kind == "location" {
                    Picker("When I", selection: $draft.moment) {
                        Text("Arrive").tag("arrived")
                        Text("Leave").tag("left")
                        Text("Move at all").tag("")
                    }
                    if !draft.moment.isEmpty {
                        Picker("Where", selection: $draft.place) {
                            Text("Any place I named").tag("")
                            ForEach(placeNames, id: \.self) { Text($0).tag($0) }
                        }
                    }
                }
                ForEach($draft.checks) { $check in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            TextField("Field", text: $check.field)
                                .textInputAutocapitalization(.never).autocorrectionDisabled()
                            Menu {
                                ForEach(AppModel.fields(of: draft.kind), id: \.self) { field in
                                    Button(field) { check.field = field }
                                }
                            } label: { Image(systemName: "list.bullet") }
                        }
                        HStack {
                            Picker("", selection: $check.op) {
                                ForEach(Self.ops, id: \.0) { Text($0.1).tag($0.0) }
                            }.labelsHidden().fixedSize()
                            if check.op != "has" {
                                TextField("Value", text: $check.value)
                                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                            }
                        }
                    }
                }
                .onDelete { draft.checks.remove(atOffsets: $0) }
                Button { draft.checks.append(CheckDraft(field: AppModel.fields(of: draft.kind).first ?? "title", op: "contains")) } label: {
                    Label(draft.kind == "location" ? "Add another condition" : "Add a condition", systemImage: "line.3.horizontal.decrease")
                }
            } header: {
                Text("When")
            } footer: {
                Text(whenFooter)
            }

            Section {
                ForEach($draft.steps) { $step in
                    VStack(alignment: .leading, spacing: 6) {
                        Label(Self.stepName(step.what), systemImage: Self.stepSymbol(step.what)).font(.subheadline.weight(.semibold))
                        if step.what == "wait" {
                            HStack {
                                Stepper("\(step.amount)", value: $step.amount, in: 1...999)
                                Picker("", selection: $step.unit) {
                                    Text("minutes").tag(60)
                                    Text("hours").tag(3600)
                                    Text("days").tag(86_400)
                                }.labelsHidden().fixedSize()
                            }
                        } else {
                            TextField(step.what == "notify" ? "What to say" : "The note's title", text: $step.title)
                            TextField("More text, if you like", text: $step.text, axis: .vertical).lineLimit(1...4)
                        }
                    }
                }
                .onDelete { draft.steps.remove(atOffsets: $0) }
                .onMove { draft.steps.move(fromOffsets: $0, toOffset: $1) }
                Menu {
                    Button { draft.steps.append(StepDraft(what: "notify")) } label: { Label("Tell me", systemImage: "bell") }
                    Button { draft.steps.append(StepDraft(what: "note")) } label: { Label("Write a note", systemImage: "note.text") }
                    Button { draft.steps.append(StepDraft(what: "wait")) } label: { Label("Wait", systemImage: "clock") }
                } label: {
                    Label("Add a step", systemImage: "plus")
                }
            } header: {
                HStack {
                    Text("Then")
                    Spacer()
                    if draft.steps.count > 1 { EditButton().font(.footnote).textCase(nil) }
                }
            } footer: {
                Text("Steps happen in this order. In what a step says, {title} stands for the title of what started the workflow, and \(fieldHint) for its other details.")
            }
        }
        .navigationTitle(id == nil ? "New workflow" : "Change workflow")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button(busy ? "Saving…" : "Save") { save() }.disabled(!draft.ready || busy)
            }
        }
    }

    private var kinds: [String] {
        model.itemKinds.contains(draft.kind) || draft.kind.isEmpty ? model.itemKinds : model.itemKinds + [draft.kind]
    }

    private var placeNames: [String] {
        let names = model.location.places.map(\.name)
        return draft.place.isEmpty || names.contains(draft.place) ? names : names + [draft.place]
    }

    private var fieldHint: String {
        AppModel.fields(of: draft.kind).filter { $0 != "title" }.prefix(2).map { "{\($0)}" }.joined(separator: " or ")
    }

    private var whenFooter: String {
        switch draft.kind {
        case "location":
            return placeNames.isEmpty
                ? "Arriving and leaving go by the places you named. Name one first: Sources, Location, \"Name where I am now\"."
                : "Arriving and leaving go by the places you named under Sources, Location. A position this phone could only send an hour or more late starts nothing."
        case "email":
            return "Each new message that passes every condition starts the workflow. Mail older than an hour when your box first sees it starts nothing."
        default:
            return "Each new one that passes every condition starts the workflow."
        }
    }

    private static func stepName(_ what: String) -> String {
        switch what {
        case "notify": return "Tell me"
        case "note": return "Write a note"
        default: return "Wait"
        }
    }

    private static func stepSymbol(_ what: String) -> String {
        switch what {
        case "notify": return "bell.fill"
        case "note": return "note.text"
        default: return "clock.fill"
        }
    }

    private func save() {
        busy = true
        let (id, recipe) = (id, draft.recipe)
        let tells = recipe.steps.contains { $0.what == "notify" }
        Task {
            do {
                if let id {
                    _ = try await model.core { try $0.changeWorkflow(id: id, recipe: recipe) }
                } else {
                    _ = try await model.core { try $0.addWorkflow(recipe: recipe) }
                }
                // "Tell me" reaches this phone as a notification.
                if tells { await model.enableNotices() }
                await model.loadOverview()
                dismiss()
            } catch { problem = model.text(error) }
            busy = false
        }
    }
}
