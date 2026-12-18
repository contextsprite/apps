import SwiftUI

/// How the box works by itself: how often it looks at what came in, how
/// many times a day at most, and in which hours.
struct RoundsView: View {
    @EnvironmentObject var model: AppModel
    @State private var loaded: RoundsRow?
    @State private var on = true
    @State private var everyHours = 4
    @State private var mostADay = 8
    @State private var fromHour = 7
    @State private var toHour = 22
    @State private var mail = true
    @State private var looking = false
    @State private var problem: String?

    /// What the controls say now, to tell a change from what the box has.
    private var chosen: [Int] { [on ? 1 : 0, everyHours, mostADay, fromHour, toHour, mail ? 1 : 0] }

    var body: some View {
        Form {
            if let loaded {
                if !loaded.hasModel {
                    Section {
                        Button("Add a model key") { model.openSettings(.model) }.actionRow()
                    }
                }
                Section {
                    Toggle("Look by itself", isOn: $on)
                }
                if on {
                    Section("How often") {
                        Stepper("Every \(everyHours) h", value: $everyHours, in: 1...24)
                        Stepper("At most \(mostADay) a day", value: $mostADay, in: 1...48)
                        Toggle("Soon after mail arrives", isOn: $mail)
                    }
                    Section("Hours") {
                        Stepper("From \(fromHour):00", value: $fromHour, in: 0...23)
                        Stepper("Until \(toHour):00", value: $toHour, in: 1...24)
                    }
                }
                Section {
                    LabeledContent("Last 24 hours", value: "\(loaded.today)")
                    if loaded.lastAt > 0 {
                        LabeledContent("Last looked", value: Date(timeIntervalSince1970: TimeInterval(loaded.lastAt)).formatted(.relative(presentation: .named)))
                    }
                    Button(looking ? "Looking" : "Look now") { look() }.actionRow()
                        .disabled(looking || !loaded.hasModel)
                    NavigationLink(value: SettingsPage.decisions) { Text("What it did") }
                }
                if let problem {
                    Section { Label(problem, systemImage: "exclamationmark.triangle.fill").font(.footnote) }
                }
            }
        }
        .navigationTitle("On its own")
        .navigationBarTitleDisplayMode(.inline)
        .overlay { if loaded == nil { ProgressView() } }
        .task { await load() }
        .onChange(of: chosen) { save() }
    }

    private func show(_ row: RoundsRow) {
        on = row.on
        everyHours = Int(row.everyHours)
        mostADay = Int(row.mostADay)
        fromHour = Int(row.fromHour)
        toHour = Int(row.toHour)
        mail = row.wake.contains("email")
        loaded = row
    }

    private func load() async {
        do { show(try await model.core { try $0.rounds() }) } catch { problem = model.text(error) }
    }

    /// Keep a change on the box, unless the controls only show what it has.
    private func save() {
        guard let loaded else { return }
        let same = on == loaded.on && everyHours == Int(loaded.everyHours) && mostADay == Int(loaded.mostADay)
            && fromHour == Int(loaded.fromHour) && toHour == Int(loaded.toHour) && mail == loaded.wake.contains("email")
        if same { return }
        let wake = loaded.wake.filter { $0 != "email" } + (mail ? ["email"] : [])
        let (on, every, most, from, to) = (on, UInt32(everyHours), UInt32(mostADay), UInt32(fromHour), UInt32(toHour))
        Task {
            do {
                let kept = try await model.core { try $0.setRounds(on: on, everyHours: every, mostADay: most, fromHour: from, toHour: to, wake: wake) }
                problem = nil
                self.loaded = kept
            } catch { problem = model.text(error) }
        }
    }

    private func look() {
        looking = true
        Task {
            do {
                let made = try await model.coreWaiting { try $0.roundNow() }
                problem = nil
                await load()
                if !made.thread.isEmpty { await model.loadThreads() }
            } catch { problem = model.text(error) }
            looking = false
        }
    }
}

/// What the box did by itself: each time it looked, what had come in,
/// what it made of it, and whether it told the person.
struct DecisionsView: View {
    @EnvironmentObject var model: AppModel
    @State private var entries: [DecisionRow] = []
    @State private var loaded = false

    var body: some View {
        List {
            if entries.isEmpty && loaded {
                Text("Nothing yet.").foregroundStyle(.secondary)
            }
            ForEach(entries, id: \.id) { entry in
                VStack(alignment: .leading, spacing: 5) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        if entry.failed { Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Color.spriteAmber) }
                        Text(entry.said).font(.subheadline)
                    }
                    if !entry.steps.isEmpty {
                        Text(entry.steps.joined(separator: " · ")).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
                    }
                    HStack(spacing: 6) {
                        Text(Date(timeIntervalSince1970: TimeInterval(entry.at)).formatted(date: .abbreviated, time: .shortened))
                        Text("·"); Text(entry.found)
                        Text("·"); Text(why(entry.why))
                    }.font(.caption).foregroundStyle(.secondary)
                    if !entry.thread.isEmpty, let thread = model.threads.first(where: { $0.id == entry.thread }) {
                        Button("Open what it told you") { model.openThread(thread.id, title: thread.title) }.actionRow()
                            .font(.footnote)
                    }
                }
                .padding(.vertical, 2)
            }
        }
        .navigationTitle("What it did")
        .navigationBarTitleDisplayMode(.inline)
        .overlay { if !loaded { ProgressView() } }
        .refreshable { await load() }
        .task { await load() }
    }

    private func why(_ word: String) -> String {
        switch word {
        case "time": return "on the hour"
        case "news": return "something came in"
        default: return "you asked"
        }
    }

    private func load() async {
        if let list = try? await model.core({ try $0.decisions() }) { entries = list }
        await model.loadThreads()
        loaded = true
    }
}
