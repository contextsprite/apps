import SwiftUI

/// A count of tokens in few characters: "940", "12.4k", "3.1M".
func tokenCount(_ n: UInt64) -> String {
    switch n {
    case ..<1000: return "\(n)"
    case ..<1_000_000: return String(format: "%.1fk", Double(n) / 1000)
    default: return String(format: "%.1fM", Double(n) / 1_000_000)
    }
}

/// A length of time in few characters: "0.8 s", "42 s", "3 min".
private func took(_ ms: UInt64) -> String {
    let seconds = Double(ms) / 1000
    if seconds < 10 { return String(format: "%.1f s", seconds) }
    if seconds < 120 { return "\(Int(seconds)) s" }
    return "\(Int(seconds / 60)) min"
}

/// What the box's model was used for: the last 30 days in all, by kind
/// of work and by day.
struct ModelUseView: View {
    @EnvironmentObject var model: AppModel
    @State private var rows: [ModelUseRow] = []
    @State private var loaded = false

    /// Rows added up under one name.
    private struct Sum: Identifiable {
        let id: String
        var detail: String
        var calls: UInt64 = 0
        var failed: UInt64 = 0
        var tokensIn: UInt64 = 0
        var tokensOut: UInt64 = 0
        var cached: UInt64 = 0
    }

    private func sums(name: (ModelUseRow) -> String, detail: (ModelUseRow) -> String) -> [Sum] {
        var order: [String] = []
        var found: [String: Sum] = [:]
        var details: [String: [String]] = [:]
        for row in rows {
            let key = name(row)
            if found[key] == nil {
                order.append(key)
                found[key] = Sum(id: key, detail: "")
            }
            found[key]?.calls += row.calls
            found[key]?.failed += row.failed
            found[key]?.tokensIn += row.tokensIn
            found[key]?.tokensOut += row.tokensOut
            found[key]?.cached += row.cached
            let said = detail(row)
            if !said.isEmpty && !(details[key] ?? []).contains(said) { details[key, default: []].append(said) }
        }
        return order.compactMap { key in
            var sum = found[key]
            sum?.detail = (details[key] ?? []).joined(separator: ", ")
            return sum
        }
    }

    /// A kind of work by name; a workflow by its own name when it is still there.
    private func work(_ row: ModelUseRow) -> String {
        if row.workflow.isEmpty { return row.what }
        return model.workflows.first { $0.id == row.workflow }?.name ?? row.what
    }

    private var all: Sum? { sums(name: { _ in "all" }, detail: { _ in "" }).first }
    private var byWork: [Sum] {
        sums(name: work, detail: { ModelView.name($0.model) }).sorted { $0.tokensIn + $0.tokensOut > $1.tokensIn + $1.tokensOut }
    }
    private var byDay: [Sum] { sums(name: { $0.day }, detail: { _ in "" }) }

    var body: some View {
        List {
            if loaded && rows.isEmpty {
                Text("Nothing yet.").foregroundStyle(.secondary)
            }
            if let all {
                Section("Last 30 days") {
                    LabeledContent("Requests", value: "\(all.calls)")
                    if all.failed > 0 { LabeledContent("Went wrong", value: "\(all.failed)") }
                    LabeledContent("Tokens read", value: tokenCount(all.tokensIn))
                    if all.cached > 0 { LabeledContent("Of those, from cache", value: tokenCount(all.cached)) }
                    LabeledContent("Tokens written", value: tokenCount(all.tokensOut))
                }
                Section("By kind of work") {
                    ForEach(byWork) { sum in line(sum.id, detail: sum.detail, sum: sum) }
                }
                Section("By day") {
                    ForEach(byDay) { sum in line(Self.day(sum.id), detail: "", sum: sum) }
                }
            }
            if loaded {
                Section {
                    NavigationLink(value: SettingsPage.modelCalls) { Text("Latest requests") }
                }
            }
        }
        .navigationTitle("Model use")
        .navigationBarTitleDisplayMode(.inline)
        .overlay { if !loaded { ProgressView() } }
        .refreshable { await load() }
        .task { await load() }
    }

    private func line(_ title: String, detail: String, sum: Sum) -> some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                let under = [sum.calls == 1 ? "1 request" : "\(sum.calls) requests", detail].filter { !$0.isEmpty }
                Text(under.joined(separator: " · ")).font(.footnote).foregroundStyle(.secondary)
            }
            Spacer()
            Text(tokenCount(sum.tokensIn + sum.tokensOut)).monospacedDigit().foregroundStyle(.secondary)
        }
    }

    /// "2026-12-22" as "22 Dec".
    private static func day(_ text: String) -> String {
        let parse = DateFormatter()
        parse.dateFormat = "yyyy-MM-dd"
        parse.timeZone = TimeZone(identifier: "UTC")
        parse.locale = Locale(identifier: "en_US_POSIX")
        guard let date = parse.date(from: text) else { return text }
        var style = Date.FormatStyle.dateTime.day().month(.abbreviated)
        style.timeZone = TimeZone(identifier: "UTC") ?? .current
        return date.formatted(style)
    }

    private func load() async {
        if let list = try? await model.core({ try $0.modelUse(days: 30) }) { rows = list }
        loaded = true
    }
}

/// The latest requests to the model, one a line.
struct ModelCallsView: View {
    @EnvironmentObject var model: AppModel
    @State private var calls: [ModelCallRow] = []
    @State private var loaded = false

    var body: some View {
        List {
            if loaded && calls.isEmpty {
                Text("Nothing yet.").foregroundStyle(.secondary)
            }
            ForEach(calls, id: \.id) { call in
                NavigationLink(value: SettingsPage.modelCall(call.id)) {
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            if !call.ok { Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Color.spriteAmber) }
                            Text(Self.work(call, in: model)).font(.subheadline)
                            Spacer()
                            Text(tokenCount(call.tokensIn + call.tokensOut)).font(.subheadline).monospacedDigit().foregroundStyle(.secondary)
                        }
                        HStack(spacing: 6) {
                            Text(Date(timeIntervalSince1970: TimeInterval(call.at)).formatted(date: .abbreviated, time: .shortened))
                            Text("·"); Text(ModelView.name(call.model))
                            Text("·"); Text(took(call.tookMs))
                        }.font(.caption).foregroundStyle(.secondary)
                    }
                    .padding(.vertical, 2)
                }
            }
        }
        .navigationTitle("Latest requests")
        .navigationBarTitleDisplayMode(.inline)
        .overlay { if !loaded { ProgressView() } }
        .refreshable { await load() }
        .task { await load() }
    }

    static func work(_ call: ModelCallRow, in model: AppModel) -> String {
        if call.workflow.isEmpty { return call.what }
        return model.workflows.first { $0.id == call.workflow }?.name ?? call.what
    }

    private func load() async {
        if let list = try? await model.core({ try $0.modelCalls(limit: 200) }) { calls = list }
        loaded = true
    }
}

/// One request to the model: how it went and what the model answered.
struct ModelCallView: View {
    @EnvironmentObject var model: AppModel
    let id: UInt64
    @State private var detail: ModelCallDetail?
    @State private var problem: String?

    var body: some View {
        List {
            if let problem {
                Section { Label(problem, systemImage: "exclamationmark.triangle.fill").font(.footnote) }
            }
            if let detail {
                let call = detail.call
                Section {
                    LabeledContent("For", value: ModelCallsView.work(call, in: model))
                    LabeledContent("When", value: Date(timeIntervalSince1970: TimeInterval(call.at)).formatted(date: .abbreviated, time: .standard))
                    LabeledContent("Model", value: ModelView.name(call.model))
                    LabeledContent("Took", value: took(call.tookMs))
                    LabeledContent("Tokens read", value: tokenCount(call.tokensIn))
                    if call.cached > 0 { LabeledContent("Of those, from cache", value: tokenCount(call.cached)) }
                    LabeledContent("Tokens written", value: tokenCount(call.tokensOut))
                    if !call.stop.isEmpty { LabeledContent("Ended", value: call.stop) }
                }
                if !call.error.isEmpty {
                    Section("What went wrong") { Text(call.error).font(.footnote) }
                }
                if !call.tools.isEmpty {
                    Section("Asked for") { Text(call.tools.joined(separator: ", ")).font(.footnote) }
                }
                if !detail.answer.isEmpty {
                    Section("Answer") { Text(detail.answer).font(.footnote).textSelection(.enabled) }
                }
            }
        }
        .navigationTitle("Request")
        .navigationBarTitleDisplayMode(.inline)
        .overlay { if detail == nil && problem == nil { ProgressView() } }
        .task {
            let id = id
            do { detail = try await model.core { try $0.modelCall(id: id) } } catch { problem = model.text(error) }
        }
    }
}

/// The machine the box runs on, as a section of "Your box".
struct MachineSection: View {
    let machine: MachineRow?

    var body: some View {
        Section("Machine") {
            if let machine {
                if !machine.name.isEmpty { LabeledContent("Runs on", value: machine.name) }
                LabeledContent("Processors", value: "\(machine.cores)")
                LabeledContent("Memory", value: "\(Self.size(machine.memoryFreeMb)) free of \(Self.size(machine.memoryMb))")
                if machine.diskMb > 0 {
                    LabeledContent("Disk", value: "\(Self.size(machine.diskFreeMb)) free of \(Self.size(machine.diskMb))")
                }
                ForEach(Array(machine.accelerators.enumerated()), id: \.offset) { _, card in
                    LabeledContent("Graphics", value: card.memoryMb > 0 ? "\(card.name), \(Self.size(card.memoryMb))" : card.name)
                }
                LabeledContent("Models of its own", value: Self.local(machine.localModels))
            } else {
                LabeledContent("Runs on", value: "…")
            }
        }
    }

    /// MB as "512 MB", "7.8 GB", "932 GB".
    private static func size(_ mb: UInt64) -> String {
        if mb < 1024 { return "\(mb) MB" }
        let gb = Double(mb) / 1024
        return gb < 100 ? String(format: "%.1f GB", gb) : "\(Int(gb)) GB"
    }

    private static func local(_ word: String) -> String {
        switch word {
        case "large": return "Large ones"
        case "small": return "Small ones"
        default: return "None"
        }
    }
}
