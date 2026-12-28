import SwiftUI

/// The Health source's own part of its page: switching it on from this
/// phone, what it last sent, what of it is shared, and the days the box has.
struct HealthSection: View {
    let accounts: [SourceRow]
    @EnvironmentObject var model: AppModel
    @ObservedObject var feeder: HealthFeeder
    @State private var working = false
    @State private var problem: String?
    @State private var days: [FedRow] = []
    @State private var changing = false

    /// A part that can be shared, each by itself.
    private struct Part: Identifiable {
        let kind: String
        let name: String
        let about: String
        var id: String { kind }
    }

    private static let parts: [Part] = [
        Part(kind: HealthReader.activity, name: "Activity", about: "Steps, distance, energy and exercise minutes for each day"),
        Part(kind: HealthReader.workout, name: "Workouts", about: "What, when and how long"),
        Part(kind: HealthReader.sleep, name: "Sleep", about: "When you slept, how long and how deep"),
        Part(kind: HealthReader.heart, name: "Heart", about: "Resting heart rate and heart rate variability for each day"),
        Part(kind: HealthReader.weight, name: "Weight", about: "Your weight on the days you measured it"),
    ]

    var body: some View {
        if let problem = problem ?? feeder.problem {
            Section { Label(problem, systemImage: "exclamationmark.triangle.fill").font(.footnote) }
        }
        if !HealthFeeder.available {
            Section {
                Text("This device has no Apple Health. Turn Health on from your iPhone.").foregroundStyle(.secondary)
            }
        } else if accounts.isEmpty || !feeder.feeding {
            Section {
                Button { turnOn() } label: {
                    HStack {
                        Label(accounts.isEmpty ? "Turn on Health" : "Send from this phone", systemImage: "heart.fill")
                        if working { Spacer(); ProgressView() }
                    }
                }
                .actionRow()
                .disabled(working || accounts.contains(where: \.paused))
            } footer: {
                Text("This phone reads your steps, sleep, workouts, heart rate and weight from Apple Health, and sends a summary of each day to your box. It starts with the last 90 days. iOS asks which of these Sprite may read. Sprite never writes to Apple Health.")
            }
        } else {
            Section {
                LabeledContent("Last sent", value: feeder.lastAt > 0 ? Date(timeIntervalSince1970: feeder.lastAt).formatted(.relative(presentation: .named)) : "Nothing yet")
                Button { Task { await feeder.send(); await load() } } label: {
                    HStack {
                        Text("Send now")
                        if feeder.sending { Spacer(); ProgressView() }
                    }
                }
                .actionRow()
                .disabled(feeder.sending)
            } header: {
                Text("This phone")
            } footer: {
                if feeder.lastAt > 0 && feeder.lastCount == 0 {
                    Text("Nothing came from Apple Health. To check what Sprite may read, open Health, tap your picture, then Apps, then Sprite.")
                } else {
                    Text("It is sent about once an hour while your phone is unlocked. While your box is out of reach nothing is lost: the days are read again next time.")
                }
            }
            .task(id: feeder.lastAt) { await load() }
            if !days.isEmpty {
                Section("On your box") {
                    ForEach(days, id: \.id) { day in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(day.title).font(.headline)
                            Text(Self.words(day)).font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                }
            }
        }
        if let source = accounts.first {
            Section {
                ForEach(Self.parts) { part in
                    Toggle(isOn: Binding(get: { source.shared.contains(part.kind) }, set: { share(source, part.kind, $0) })) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(part.name)
                            Text(part.about).font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                }
                .disabled(changing || model.locked || model.offline)
            } header: {
                Text("Share")
            } footer: {
                Text("What is off stays on your box, and only you see it here. What you turn on can be read by Sprite's AI model, which may run in the cloud, by your workflows, and by the assistants you share Health with under Assistants. Turning it off again stops new reading; it doesn't take back what was read before.")
            }
        } else {
            Section {
                Label("Your health data stays on your box. Nothing reads it until you choose what to share.", systemImage: "lock.fill").font(.subheadline)
            }
        }
    }

    private func load() async { days = await feeder.latestDays() }

    private static func words(_ day: FedRow) -> String {
        let fields = (try? JSONSerialization.jsonObject(with: Data(day.fieldsJson.utf8))) as? [String: Any] ?? [:]
        func number(_ field: String) -> String? { (fields[field] as? NSNumber)?.doubleValue.formatted(.number.precision(.fractionLength(0...1))) }
        let parts = [
            number("steps").map { "\($0) steps" },
            number("exercise_min").map { "\($0) min exercise" },
            number("distance_km").map { "\($0) km" },
        ].compactMap { $0 }
        return parts.isEmpty ? "No steps" : parts.joined(separator: " · ")
    }

    private func share(_ source: SourceRow, _ kind: String, _ on: Bool) {
        var kinds = Set(source.shared)
        if on { kinds.insert(kind) } else { kinds.remove(kind) }
        let id = source.id, wanted = kinds.sorted()
        changing = true
        Task {
            do {
                _ = try await model.core { try $0.shareSource(id: id, kinds: wanted) }
                problem = nil
            } catch { problem = model.text(error) }
            await model.loadOverview()
            changing = false
        }
    }

    private func turnOn() {
        working = true
        Task {
            do {
                let source: String
                if let account = accounts.first {
                    source = account.id
                } else {
                    source = try await model.core { try $0.addSource(connector: "health", name: "", settings: [:]) }.id
                }
                try await feeder.start(source: source)
                problem = nil
            } catch { problem = model.text(error) }
            working = false
            await model.loadOverview()
        }
    }
}
