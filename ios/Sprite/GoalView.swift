import SwiftUI

extension GoalRow {
    static func number(_ value: Double) -> String {
        value == value.rounded() ? String(Int(value)) : String(format: "%.2f", value)
    }

    var offTrack: Bool { state == "behind" || state == "over" }

    var standing: String {
        let period = per == "day" ? "today" : "this \(per)"
        switch state {
        case "met": return "Met \(period)"
        case "behind": return "Behind \(period)"
        case "over": return "Over \(period)"
        case "on_track": return atMost ? "Within it \(period)" : "On track \(period)"
        default: return "Not counted yet"
        }
    }
}

/// A goal in short: its name, how far it is and how it stands.
struct GoalSummary: View {
    let goal: GoalRow

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(goal.title).font(.headline)
                Spacer()
                Text("\(GoalRow.number(goal.value)) of \(GoalRow.number(goal.target))")
                    .font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
            }
            GoalBar(goal: goal)
            Text(goal.standing).font(.caption).foregroundStyle(.secondary)
        }
    }
}

private struct GoalBar: View {
    let goal: GoalRow

    var body: some View {
        if goal.target > 0 {
            ProgressView(value: max(0, min(goal.value / goal.target, 1)))
                .tint(goal.offTrack ? .red : goal.state == "met" ? .green : .accentColor)
        }
    }
}

/// Why a goal stands as it does: what was counted, how it went before, and
/// what can be done about it.
struct GoalView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let first: GoalRow
    @State private var page: GoalPage?
    @State private var problem = ""
    @State private var busy = false
    @State private var changing = false
    @State private var stopping = false
    @State private var target = ""

    private var goal: GoalRow { page?.goal ?? first }

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 10) {
                    Text(goal.standing).font(.title2.bold()).foregroundStyle(goal.offTrack ? Color.red : .primary)
                    GoalBar(goal: goal)
                    if let page { Text(page.why) }
                }
                .padding(.vertical, 4)
                if !problem.isEmpty { Text(problem).foregroundStyle(.secondary) }
            }
            Section {
                Button(goal.offTrack ? "Help me get back on track" : "Talk about this goal", systemImage: "bubble.left.fill") { talk() }
                Button("Change the number", systemImage: "slider.horizontal.3") {
                    target = GoalRow.number(goal.target)
                    changing = true
                }
                Button("Stop this goal", systemImage: "xmark.circle", role: .destructive) { stopping = true }
            }
            .disabled(busy)
            if let page {
                Section("What counted") {
                    ForEach(Array(page.counted.enumerated()), id: \.offset) { _, one in
                        HStack(alignment: .firstTextBaseline) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(one.title)
                                if !one.day.isEmpty { Text(Self.day(one.day)).font(.caption).foregroundStyle(.secondary) }
                            }
                            Spacer()
                            if !one.figure.isEmpty { Text(one.figure).monospacedDigit() }
                        }
                    }
                    if page.counted.isEmpty {
                        Text(page.more ? "I can count this one, but not list what is in it." : "Nothing yet, from \(Self.day(page.from)) on.")
                            .foregroundStyle(.secondary)
                    } else if page.more {
                        Text("And more").foregroundStyle(.secondary)
                    }
                }
                if !page.before.isEmpty {
                    Section("Before") {
                        ForEach(page.before, id: \.from) { period in
                            HStack {
                                Image(systemName: period.held ? "checkmark.circle.fill" : "circle")
                                    .foregroundStyle(period.held ? Color.green : .secondary)
                                    .accessibilityLabel(period.held ? "Met" : "Not met")
                                Text(goal.per == "week" ? "Week of \(Self.day(period.from))" : goal.per == "month" ? Self.month(period.from) : Self.day(period.from))
                                Spacer()
                                Text("\(GoalRow.number(period.value)) of \(GoalRow.number(goal.target))")
                                    .monospacedDigit().foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
        }
        .navigationTitle(goal.title)
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .refreshable { await load() }
        .alert(goal.atMost ? "At most, per \(goal.per)" : "At least, per \(goal.per)", isPresented: $changing) {
            TextField("Number", text: $target).keyboardType(.decimalPad)
            Button("Save") { change() }
            Button("Cancel", role: .cancel) {}
        }
        .confirmationDialog("Stop this goal?", isPresented: $stopping, titleVisibility: .visible) {
            Button("Stop this goal", role: .destructive) { stop() }
        }
    }

    private func load() async {
        do {
            page = try await model.core { [id = first.id] in try $0.goal(id: id) }
            problem = ""
        } catch { problem = model.text(error) }
    }

    private func change() {
        guard let number = Double(target.replacingOccurrences(of: ",", with: ".")), number > 0 else {
            problem = "Give a number above zero."
            return
        }
        run {
            page = try await model.core { [id = first.id] in try $0.setGoal(id: id, target: number) }
            await model.refresh()
        }
    }

    private func stop() {
        run {
            try await model.core { [id = first.id] in try $0.stopGoal(id: id) }
            await model.refresh()
            dismiss()
        }
    }

    /// A conversation about it, begun with what stands here.
    private func talk() {
        let ask = goal.offTrack ? "What can I still do about it, and what can you do for me?" : "How am I doing, and what would help?"
        let words = "My goal \u{201C}\(goal.title)\u{201D}: \(page?.why ?? goal.standing) \(ask)"
        run {
            let thread = try await model.core { core in
                let made = try core.newThread()
                _ = try core.say(thread: made.id, text: words, files: [])
                return made
            }
            await model.loadThreads()
            model.openThread(thread.id, title: goal.title)
        }
    }

    private func run(_ work: @escaping () async throws -> Void) {
        busy = true
        Task {
            do { try await work(); problem = "" } catch { problem = model.text(error) }
            busy = false
        }
    }

    private static func date(_ text: String) -> Date? {
        try? Date(text, strategy: .iso8601.year().month().day().dateSeparator(.dash))
    }
    // The day is read as UTC, and so it is written.
    private static func day(_ text: String) -> String {
        date(text).map { $0.formatted(Date.FormatStyle(timeZone: .gmt).weekday(.abbreviated).day().month(.abbreviated)) } ?? text
    }
    private static func month(_ text: String) -> String {
        date(text).map { $0.formatted(Date.FormatStyle(timeZone: .gmt).month(.wide).year()) } ?? text
    }
}
