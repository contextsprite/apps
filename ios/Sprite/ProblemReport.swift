import SwiftUI

/// Something the person is about to say went wrong: where in the app,
/// and what it is about.
struct ProblemDraft: Identifiable {
    let id = UUID()
    /// `chat`, `workflow`, or the name of a screen.
    let place: String
    var about: ProblemAbout = .nothing
}

extension ProblemKind {
    static let all: [ProblemKind] = [.wrongAnswer, .missingInformation, .refusedOrStuck, .slower, .other]

    var title: String {
        switch self {
        case .wrongAnswer: return "Wrong answer"
        case .missingInformation: return "Missing information"
        case .refusedOrStuck: return "Refused or stuck"
        case .slower: return "Slower"
        case .other: return "Other"
        }
    }
}

/// The one way into the sheet, wherever it is offered.
struct ProblemButton: View {
    @EnvironmentObject var model: AppModel
    let place: String
    var about: ProblemAbout = .nothing

    var body: some View {
        Button("This broke for me", systemImage: "exclamationmark.bubble") {
            model.reporting = ProblemDraft(place: place, about: about)
        }
    }
}

/// "This broke for me": what kind of thing went wrong, a sentence if the
/// person has one, and Send.
struct ProblemSheet: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let draft: ProblemDraft
    @State private var kind: ProblemKind?
    @State private var said = ""
    @State private var sending = false
    @State private var problem = ""

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(ProblemKind.all, id: \.self) { choice in
                        Button { kind = choice } label: {
                            HStack {
                                Text(choice.title).foregroundStyle(Color.primary)
                                Spacer()
                                if kind == choice { Image(systemName: "checkmark").fontWeight(.semibold) }
                            }
                            .contentShape(Rectangle())
                        }
                        .accessibilityAddTraits(kind == choice ? .isSelected : [])
                    }
                }
                Section {
                    TextField("What happened (optional)", text: $said, axis: .vertical).lineLimit(2...5)
                }
                if !problem.isEmpty {
                    Section {
                        Label(problem, systemImage: "exclamationmark.triangle.fill").font(.footnote).foregroundStyle(Color.spriteAmber)
                    }
                }
            }
            .navigationTitle("This broke for me")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Send") { send() }.disabled(kind == nil || sending)
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func send() {
        guard let kind else { return }
        sending = true
        problem = ""
        let place = draft.place
        let about = draft.about
        let words = said
        Task {
            do {
                _ = try await model.core { try $0.reportProblem(place: place, about: about, kind: kind, said: words) }
                dismiss()
            } catch { problem = model.text(error) }
            sending = false
        }
    }
}

/// What the person reported as broken, newest first.
struct ProblemsView: View {
    @EnvironmentObject var model: AppModel
    @State private var reports: [ProblemRow] = []
    @State private var loaded = false
    /// The runs the reports are about that are still there, by id.
    @State private var runs: [String: FoundRun] = [:]

    var body: some View {
        List {
            if loaded && reports.isEmpty {
                Text("Nothing reported yet.").foregroundStyle(.secondary)
            }
            ForEach(reports, id: \.id) { report in
                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        if !report.seen {
                            Circle().fill(Color.spriteAmber).frame(width: 8, height: 8).accessibilityLabel("Not looked at")
                        }
                        Text(report.kind.title).font(.subheadline.weight(.medium))
                        Spacer()
                        Text(Date(timeIntervalSince1970: TimeInterval(report.at)).formatted(date: .abbreviated, time: .shortened))
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    if !report.said.isEmpty { Text(report.said).font(.subheadline) }
                    Text(report.experiments.isEmpty ? "No experiments on" : "On: " + report.experiments.joined(separator: ", "))
                        .font(.caption).foregroundStyle(.secondary)
                    link(report)
                }
                .padding(.vertical, 2)
                .swipeActions {
                    if !report.seen {
                        Button("Looked at", systemImage: "checkmark") { seen(report.id) }
                    }
                }
            }
        }
        .navigationTitle("Reports")
        .navigationBarTitleDisplayMode(.inline)
        .overlay { if !loaded { ProgressView() } }
        .refreshable { await load() }
        .task { await load() }
    }

    /// The way back to what the report is about, when it is still there;
    /// otherwise where it was made.
    @ViewBuilder private func link(_ report: ProblemRow) -> some View {
        switch report.about {
        case .answer(let thread, _):
            if thread.isEmpty {
                Button("Open the conversation") {
                    model.chatPath = NavigationPath()
                    model.tab = 4
                }.font(.caption).buttonStyle(.borderless)
            } else if let found = model.threads.first(where: { $0.id == thread }) {
                Button("Open the thread") { model.openThread(found.id, title: found.title) }.font(.caption).buttonStyle(.borderless)
            } else {
                Text("The thread is gone").font(.caption).foregroundStyle(.secondary)
            }
        case .run(let id):
            if let found = runs[id] {
                NavigationLink { RunView(run: found.run) } label: { Text("\(found.workflow), the run").font(.caption) }
            } else {
                Text("The run is gone").font(.caption).foregroundStyle(.secondary)
            }
        case .call(let id):
            NavigationLink(value: SettingsPage.modelCall(id)) { Text("The request").font(.caption) }
        case .nothing:
            Text("From \(report.place)").font(.caption).foregroundStyle(.secondary)
        }
    }

    private func seen(_ id: UInt64) {
        Task {
            do {
                try await model.core { try $0.problemSeen(id: id) }
                await load()
            } catch { model.show(error) }
        }
    }

    private func load() async {
        guard let list = try? await model.core({ try $0.problems(limit: 200) }) else {
            loaded = true
            return
        }
        // What the links lead to is read before the list is shown, so that
        // nothing still there is said to be gone.
        await model.loadThreads()
        let found = await findRuns(in: list)
        runs = found
        reports = list
        loaded = true
    }

    /// The runs the reports are about, by id. The list of workflows comes
    /// without their runs, so each workflow is read by its id until every
    /// run asked for is found.
    private func findRuns(in list: [ProblemRow]) async -> [String: FoundRun] {
        var wanted = Set<String>()
        for report in list {
            if case .run(let id) = report.about { wanted.insert(id) }
        }
        var found: [String: FoundRun] = [:]
        guard !wanted.isEmpty,
              let workflows = try? await model.core({ try $0.workflows() }) else { return found }
        for workflow in workflows where workflow.runs > 0 {
            if wanted.isEmpty { break }
            let id = workflow.id
            guard let whole = try? await model.core({ try $0.workflow(id: id) }) else { continue }
            for run in whole.recent where wanted.contains(run.id) {
                found[run.id] = FoundRun(workflow: whole.name, run: run)
                wanted.remove(run.id)
            }
        }
        return found
    }
}

/// A run a report is about, and the name of the workflow it is a run of.
private struct FoundRun {
    let workflow: String
    let run: RunRow
}
