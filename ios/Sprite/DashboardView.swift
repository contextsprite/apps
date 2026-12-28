import MapKit
import SwiftUI

/// The Mind tab: what is on Sprite's mind, what waits for the person's
/// answer, and under it their day and what they keep on the box: notes,
/// workflows and views. A box from before Mind shows the last three.
/// One list with one left edge, the title's. Nothing here is about the
/// box or how it is set up; that lives under Box.
struct DashboardView: View {
    @EnvironmentObject var model: AppModel

    @State private var path: [Page] = []
    /// The thing on Sprite's mind that is open.
    @State private var openThing: String?
    @State private var thought: MindRow?

    private enum Page: String, Hashable {
        case tasks = "To do"
        case tracking = "Tracking"
        case goals = "Goals"
        case views = "Views"
        case earlier = "Earlier"
        case notes = "Notes"
        case workflows = "Workflows"
    }

    /// What waits for the person and is not among what is on Sprite's mind.
    private var waiting: Int {
        waitingCards.count + waitingNotices.count + model.waitingApprovals + model.waitingWorkflows
    }

    private var onMind: Set<String> {
        guard let mind = model.mind else { return [] }
        return Set((mind.things + mind.missing).map(\.id))
    }

    /// A card with a map says more than its line on Sprite's mind.
    private var waitingCards: [CardRow] {
        priority.filter { !onMind.contains($0.run) || !$0.route.isEmpty || !$0.marks.isEmpty }
    }

    private var waitingNotices: [NoticeRow] {
        told.filter { answerable($0) && !onMind.contains($0.run) }
    }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if waiting > 0 {
                    Section {
                        attentionRows
                    } header: {
                        HStack {
                            Text("Needs attention")
                            Text(waiting.formatted()).font(.caption.bold())
                                .padding(.horizontal, 7).frame(minHeight: 22)
                                .foregroundStyle(Color.spriteNavy)
                                .background(Color.spriteAmber, in: Capsule())
                        }
                        .textCase(nil)
                    }
                    .listRowBackground(ground)
                }
                if let mind = model.mind {
                    MindSections(mind: mind, shown: Set(waitingCards.map(\.run)), open: $openThing, path: $thought)
                }
                Section("Today") { today }.listRowBackground(ground)
                Section("Kept") { kept }.listRowBackground(ground)
            }
            // Plain, so every row starts where the title does.
            .listStyle(.plain)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        if !pluginTiles.isEmpty {
                            Section("Pinned tiles") {
                                ForEach(pluginTiles) { tile in
                                    Toggle(tile.title, isOn: pinBinding(tile.id))
                                }
                            }
                        }
                        ProblemButton(place: "Mind")
                    } label: {
                        Label("More", systemImage: "ellipsis.circle")
                    }
                }
            }
            .sheet(item: $selectedPlugin) { tile in
                NavigationStack {
                    List {
                        if let part = tile.part {
                            CardPartView(part: part)
                        } else {
                            Text(tile.summary).font(.title2)
                        }
                        Text(Date(timeIntervalSince1970: TimeInterval(tile.at)), format: .dateTime.day().month().hour().minute())
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                    .navigationTitle(tile.title)
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) {
                            Button("Done") { selectedPlugin = nil }
                        }
                    }
                }
            }
            .navigationTitle(model.mind == nil ? Date.now.formatted(.dateTime.weekday(.wide)) : "On my mind")
            .navigationBarTitleDisplayMode(model.mind == nil ? .large : .inline)
            .modifier(MindGround(on: model.mind != nil))
            .navigationDestination(item: $thought) { ThoughtPathView(id: $0.id, first: $0) }
            .navigationDestination(for: Page.self) { page in
                switch page {
                case .notes: NotesListView()
                case .workflows: WorkflowsView()
                default:
                    List { rows(page) }
                        .navigationTitle(page.rawValue)
                        .refreshable { await reload() }
                        .overlay {
                            if count(page) == 0 {
                                ContentUnavailableView("Nothing here right now", systemImage: "checkmark.circle")
                            }
                        }
                }
            }
            .refreshable { await reload() }
            .task { await model.refresh() }
        }
        .disabled(shut)
        .opacity(shut ? 0.3 : 1)
        .overlay {
            if model.offline {
                OutOfReachCard()
            } else if shut {
                VStack(spacing: 4) {
                Button { model.showBox = true } label: {
                    VStack(spacing: 10) {
                        Image(systemName: model.offline ? "wifi.slash" : "lock.fill")
                            .font(.system(size: 34, weight: .semibold))
                            .frame(width: 84, height: 84)
                            .background(Color.spriteAmber, in: Circle())
                            .foregroundStyle(Color.spriteNavy)
                        Text(model.offline ? "Your box is out of reach" : "Your box is locked").font(.headline)
                        Text(model.offline ? "Tap for more" : "Tap to unlock").font(.subheadline).foregroundStyle(.secondary)
                    }
                }
                .buttonStyle(SecondaryButtonStyle())
                // Notes are kept on this device too: they can be read and written meanwhile.
                Button("Open your notes") { path = [.notes] }
                    .buttonStyle(SecondaryButtonStyle())
                }
                .padding(.horizontal, 28)
            }
        }
    }

    private var ground: Color? { model.mind == nil ? nil : .mindGround }

    private func reload() async {
        await model.refresh()
        await model.loadOverview()
    }

    private func count(_ page: Page) -> Int {
        switch page {
        case .tasks: return due.count
        case .tracking: return tracking.count
        case .goals: return model.goals.count
        case .views: return otherViews.count
        case .earlier: return earlier.count
        case .notes: return model.notes.count
        case .workflows: return model.workflows.count
        }
    }

    @ViewBuilder
    private var attentionRows: some View {
        workflowRows(waitingCards)
        noticeRows(waitingNotices)
        ForEach(model.approvals.filter { $0.state == "waiting" }, id: \.id) { ask in
            Button { model.showApprovals = true } label: {
                WaitingLine(title: ask.subject.isEmpty ? ask.about : ask.subject,
                            text: ask.to.isEmpty ? "Review message" : "Review message to " + ask.to.joined(separator: ", "))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        ForEach(model.workflows.filter(\.waiting), id: \.id) { workflow in
            NavigationLink {
                WorkflowView(id: workflow.id)
            } label: {
                WaitingLine(title: workflow.name, text: "Review proposed workflow")
            }
            // Several tries at the same thing are cleared from here, without opening each.
            .swipeActions(edge: .trailing) {
                Button("Decline", role: .destructive) {
                    let id = workflow.id
                    Task {
                        do { try await model.core { try $0.removeWorkflow(id: id) } } catch { model.show(error) }
                        await model.loadOverview()
                    }
                }
            }
        }
    }

    private struct PluginTile: Identifiable {
        let id: String
        let title: String
        let icon: String
        let summary: String
        let at: UInt64
        let part: CardPart?
    }

    @State private var selectedPlugin: PluginTile?
    @AppStorage("dashboard.pins.v1") private var pinData = Data()

    private var pinned: Set<String> {
        (try? JSONDecoder().decode(Set<String>.self, from: pinData)) ?? ["weather"]
    }

    private func pinBinding(_ id: String) -> Binding<Bool> {
        Binding(get: { pinned.contains(id) }, set: { enabled in
            var next = pinned
            if enabled { next.insert(id) } else { next.remove(id) }
            if let data = try? JSONEncoder().encode(next) { pinData = data }
        })
    }

    // Source sections carry a display name. Resolve it to an active source
    // before offering a pin, and persist identifiers only, never report data.
    private var pluginTiles: [PluginTile] {
        var result: [PluginTile] = []
        // The weather is what this morning's report said: an older report's is not shown as today's.
        if let report = reportCard, report.headline.contains("°"),
           Calendar.current.isDateInToday(Date(timeIntervalSince1970: TimeInterval(report.at))),
           model.plugins.contains(where: { $0.id == "weather" }) {
            result.append(PluginTile(id: "weather", title: "Weather", icon: "cloud.sun.fill",
                                     summary: report.headline, at: report.at, part: nil))
        }
        var seen = Set<String>()
        for card in model.cards.sorted(by: { $0.at > $1.at }) {
            for part in card.parts where !part.source.isEmpty {
                guard let source = model.sources.first(where: { $0.name == part.source && !$0.paused }) else { continue }
                let id = source.id + ":" + part.title
                guard seen.insert(id).inserted else { continue }
                let summary = part.lines.first.map { [$0.title, $0.figure].filter { !$0.isEmpty }.joined(separator: " · ") } ?? part.empty
                result.append(PluginTile(id: id, title: part.title, icon: ConnectorRow.symbol(for: source.connector),
                                         summary: summary, at: card.at, part: part))
            }
        }
        return result
    }

    /// What the day holds: a row for each, with a few words of where it stands.
    @ViewBuilder
    private var today: some View {
        let overdue = due.filter { TimeInterval($0.dueAt) < Date.now.timeIntervalSince1970 }.count
        let behind = model.goals.filter { $0.state == "behind" || $0.state == "over" }.count
        ForEach(pluginTiles.filter { pinned.contains($0.id) }) { plugin in
            Button { selectedPlugin = plugin } label: {
                TodayRow(symbol: plugin.icon, title: plugin.title, detail: plugin.summary, opens: true)
            }
            .todayButton()
            .swipeActions { Button("Unpin", systemImage: "pin.slash") { pinBinding(plugin.id).wrappedValue = false } }
        }
        // The day page is the box's own, drawn from what it holds now.
        Button { model.shownView = ViewLink(id: ViewLink.day, title: "Today") } label: {
            TodayRow(symbol: "calendar", title: "Your day", detail: "", opens: true)
        }
        .todayButton()
        page(.tasks, "checklist", detail: overdue > 0 ? "\(overdue) overdue" : "\(due.count) due today", alert: overdue > 0)
        if count(.goals) > 0 {
            page(.goals, "target", detail: behind > 0 ? "\(behind) off track" : "\(model.goals.filter { $0.state == "met" }.count) of \(model.goals.count) met", alert: behind > 0)
        }
        if count(.tracking) > 0 {
            page(.tracking, "square.stack", detail: tracking.count == 1 ? (tracking.first?.name ?? "") : "\(tracking.count) workflows")
        }
        page(.earlier, "clock", detail: earlier.count == 1 ? "1 update" : "\(earlier.count) updates")
    }

    /// What the person keeps on the box, each a page of its own.
    @ViewBuilder
    private var kept: some View {
        page(.notes, "note.text", detail: model.notes.isEmpty ? "" : model.notes.count.formatted())
        page(.workflows, "arrow.triangle.branch", detail: workflowsLine, alert: model.waitingWorkflows > 0)
        if count(.views) > 0 {
            page(.views, "rectangle.on.rectangle", detail: otherViews.count.formatted())
        }
    }

    private var workflowsLine: String {
        if model.waitingWorkflows > 0 { return "\(model.waitingWorkflows) to review" }
        let ready = model.ready.filter { $0.missing.isEmpty && !$0.replaces }.count
        if ready > 0 { return "\(ready) ready to turn on" }
        let on = model.workflows.filter(\.enabled).count
        return on == 0 ? "" : "\(on) on"
    }

    /// A row that leads to a page; the list draws its arrow.
    private func page(_ page: Page, _ symbol: String, detail: String, alert: Bool = false) -> some View {
        NavigationLink(value: page) {
            TodayRow(symbol: symbol, title: page.rawValue, detail: detail, alert: alert)
        }
        // The line under it starts where its words do.
        .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] + TodayRow.indent }
    }

    @ViewBuilder
    private func rows(_ page: Page) -> some View {
        switch page {
        case .tasks:
            ForEach(due, id: \.id) { item in
                Button { done(item) } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "circle").font(.title2)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(item.title).font(.headline)
                            let at = Date(timeIntervalSince1970: TimeInterval(item.dueAt))
                            Text(at.formatted(.relative(presentation: .named)))
                                .font(.subheadline)
                                .foregroundStyle(at < Date() ? Color.red : Color.secondary)
                        }
                    }
                }
                .actionRow(neutral: true)
                .accessibilityHint("Mark as done")
            }
        case .tracking:
            workflowRows(tracking)
        case .goals:
            ForEach(model.goals, id: \.id) { goal in
                VStack(alignment: .leading, spacing: 6) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(goal.title).font(.headline)
                        Spacer()
                        Text(Self.count(goal)).font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                    }
                    if goal.target > 0 {
                        ProgressView(value: min(goal.value / goal.target, 1))
                            .tint(goal.state == "behind" || goal.state == "over" ? .red : goal.state == "met" ? .green : .accentColor)
                    }
                    Text(Self.words(goal)).font(.caption).foregroundStyle(.secondary)
                }
            }
        case .views:
            ForEach(otherViews, id: \.id) { view in
                Button { model.shownView = ViewLink(id: view.id, title: view.title) } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(view.title).font(.headline)
                        if !view.about.isEmpty { Text(view.about).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
                    }
                }
                .actionRow(neutral: true)
                .swipeActions { Button("Delete", role: .destructive) { remove(view) } }
            }
        case .earlier:
            noticeRows(earlier)
        case .notes, .workflows:
            // Pages of their own: see the destination above.
            EmptyView()
        }
    }

    private var earlier: [NoticeRow] { told.filter { !answerable($0) } }

    private func noticeRows(_ notices: [NoticeRow]) -> some View {
        ForEach(notices, id: \.seq) { notice in
            VStack(alignment: .leading, spacing: 8) {
                NavigationLink {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 16) {
                            Text(notice.title).font(.title.bold())
                            Text(Date(timeIntervalSince1970: TimeInterval(notice.at)), format: .dateTime.day().month(.wide).year().hour().minute())
                                .font(.subheadline).foregroundStyle(.secondary)
                            Text(notice.text).textSelection(.enabled)
                            if !notice.picture.isEmpty { PhotoThumb(id: notice.picture, side: 260) }
                            if answerable(notice) {
                                AnswerButtons(run: notice.run, choices: notice.choices) { await model.refresh() }
                            }
                            if notice.aboutUpdate {
                                Button("See updates") { model.showUpdates = true }.buttonStyle(.borderedProminent)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding()
                    }
                    .navigationTitle("Update")
                    .navigationBarTitleDisplayMode(.inline)
                } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(notice.title).font(.headline)
                        if !notice.text.isEmpty { Text(notice.text).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
                        Text(Date(timeIntervalSince1970: TimeInterval(notice.at)).formatted(.relative(presentation: .named))).font(.caption).foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                }
                // Only the latest thing a run said can still be answered.
                if answerable(notice) { AnswerButtons(run: notice.run, choices: notice.choices) { await model.refresh() } }
                if notice.judged { JudgeButtons(notice: notice) { judge(notice, $0) } }
                // The update itself is started from the list of updates.
                if notice.aboutUpdate {
                    Button("See updates") { model.showUpdates = true }.buttonStyle(.bordered).controlSize(.small)
                }
            }
            .swipeActions { Button("Done") { done(notice) }.tint(.spriteAmber) }
        }
    }

    // The morning report's card is not shown beside the day page, which
    // says the same from what the box holds now. The hub supplies display
    // names, not a report type.
    private var reportCard: CardRow? {
        model.cards.first { card in
            guard !card.urgent, card.choices.isEmpty, card.route.isEmpty, card.marks.isEmpty else { return false }
            let name = model.workflows.first { $0.id == card.workflowId }?.name.lowercased() ?? ""
            return name == "morning report" || name.hasPrefix("morning report (") ||
                name == "daily report" || card.name.lowercased() == "daily report"
        }
    }

    private var otherViews: [ViewRow] { model.views }
    private var remaining: [CardRow] {
        let reportID = reportCard?.workflowId
        return model.cards.filter { $0.workflowId != reportID }
    }
    private var priority: [CardRow] { model.attentionCards }
    private var tracking: [CardRow] { remaining.filter { !$0.urgent && $0.choices.isEmpty } }

    private func workflowRows(_ cards: [CardRow]) -> some View {
        ForEach(cards, id: \.workflowId) { card in
            VStack(alignment: .leading, spacing: 4) {
                Text(card.name).font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                CardView(card: card)
            }
        }
    }

    private var closed: Bool { model.locked || model.offline }
    /// Today is shut while the box is; the notes page, which works without it, is not.
    private var shut: Bool { model.offline || (closed && !path.contains(.notes)) }

    private var told: [NoticeRow] { model.dashboardNotices }

    private static func number(_ value: Double) -> String {
        value == value.rounded() ? String(Int(value)) : String(format: "%.2f", value)
    }

    private static func count(_ goal: GoalRow) -> String {
        "\(number(goal.value)) of \(number(goal.target))"
    }

    private static func words(_ goal: GoalRow) -> String {
        let period = goal.per == "day" ? "today" : "this \(goal.per)"
        switch goal.state {
        case "met": return "Met \(period)"
        case "behind": return "Behind \(period)"
        case "over": return "Over \(period)"
        case "on_track": return goal.atMost ? "Within it \(period)" : "On track \(period)"
        default: return "Not counted yet"
        }
    }

    /// What is overdue or due before today ends.
    private var due: [TodoRow] {
        guard let end = Calendar.current.dateInterval(of: .day, for: .now)?.end.timeIntervalSince1970 else { return [] }
        return model.todo.filter { $0.dueAt > 0 && TimeInterval($0.dueAt) < end }
    }

    /// The person did it: it leaves the list, and one that repeats comes back when it is next due.
    private func done(_ item: TodoRow) {
        let id = item.id
        model.todo.removeAll { $0.id == id }
        Task {
            do {
                try await model.core { try $0.todoDone(id: id) }
                if let list = try? await model.core({ try $0.todo() }) { model.todo = list }
            } catch { model.show(error) }
        }
    }

    private func remove(_ view: ViewRow) {
        let id = view.id
        model.views.removeAll { $0.id == id }
        Task {
            do { try await model.core { try $0.removeView(id: id) } } catch { model.show(error) }
        }
    }

    /// The person is done with a notice: it leaves the dashboard.
    private func done(_ notice: NoticeRow) {
        model.notices.removeAll { $0.seq == notice.seq }
        Task {
            do { try await model.core { try $0.noticeDone(seq: notice.seq) } } catch { model.show(error) }
            await model.refresh()
        }
    }

    /// The person says how useful a notice was. Not now and Less of this
    /// take it away: the one until tomorrow, the other for good.
    private func judge(_ notice: NoticeRow, _ word: String) {
        if word != "useful" { model.notices.removeAll { $0.seq == notice.seq } }
        Task {
            do { try await model.core { try $0.answerNotice(seq: notice.seq, answer: word) } } catch { model.show(error) }
            await model.refresh()
        }
    }

    private func answerable(_ notice: NoticeRow) -> Bool { model.canAnswer(notice) }
}

private struct MindGround: ViewModifier {
    let on: Bool

    @ViewBuilder
    func body(content: Content) -> some View {
        if on { content.mindGround() } else { content }
    }
}

/// How useful something Sprite said by itself was. Sprite goes by it in
/// what it says next.
private struct JudgeButtons: View {
    let notice: NoticeRow
    let judge: (String) -> Void

    var body: some View {
        HStack(spacing: 8) {
            Button { judge("useful") } label: { Label("Useful", systemImage: notice.answer == "useful" ? "hand.thumbsup.fill" : "hand.thumbsup") }
                .disabled(notice.answer == "useful")
            Button("Not now") { judge("later") }
            Button("Less of this") { judge("less") }
        }
        .font(.footnote)
        .buttonStyle(.bordered)
        .controlSize(.small)
        .lineLimit(1)
    }
}

private struct WaitingLine: View {
    let title: String
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.headline)
            Text(text).font(.subheadline).foregroundStyle(.secondary)
        }
    }
}

/// One card: its main line, its text, its map, and the words to answer with.
struct CardView: View {
    let card: CardRow
    @State private var large = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if !card.headline.isEmpty {
                Text(card.headline).font(.title2.weight(.bold)).foregroundStyle(card.urgent ? Color.spriteAmber : .primary)
            }
            if !card.parts.isEmpty {
                ForEach(Array(card.parts.enumerated()), id: \.offset) { _, part in CardPartView(part: part) }
            } else if !card.text.isEmpty {
                CardText(text: card.text)
            }
            if !card.route.isEmpty || !card.marks.isEmpty {
                Button { large = true } label: {
                    RouteMap(card: card)
                        .frame(height: 190)
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                        .id(card.at)
                        .allowsHitTesting(false)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .accessibilityLabel("Open map for \(card.name)")
                .fullScreenCover(isPresented: $large) { LargeMap(card: card) }
            }
            if !card.choices.isEmpty && !card.run.isEmpty { AnswerButtons(run: card.run, choices: card.choices) }
            Text(Date(timeIntervalSince1970: TimeInterval(card.at)).formatted(.relative(presentation: .named))).font(.caption).foregroundStyle(.secondary)
        }
        .padding(.vertical, 4)
    }
}

/// A card's words. Lines that begin with a dash are a list: each is a row,
/// with what follows its last comma at the end, as "Rent, by Friday".
/// Anything else is a sentence.
struct CardText: View {
    let text: String

    private struct Row: Identifiable {
        let id: Int
        let item: Bool
        let title: String
        let detail: String
    }

    private var rows: [Row] {
        text.split(separator: "\n").enumerated().compactMap { index, raw in
            let line = raw.trimmingCharacters(in: .whitespaces)
            guard !line.isEmpty else { return nil }
            guard line.hasPrefix("- ") || line.hasPrefix("• ") else {
                return Row(id: index, item: false, title: line, detail: "")
            }
            let words = String(line.dropFirst(2))
            guard let comma = words.range(of: ", ", options: .backwards) else {
                return Row(id: index, item: true, title: words, detail: "")
            }
            return Row(id: index, item: true, title: String(words[..<comma.lowerBound]), detail: String(words[comma.upperBound...]))
        }
    }

    var body: some View {
        let rows = self.rows
        VStack(alignment: .leading, spacing: 0) {
            ForEach(rows) { row in
                if row.item {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text(row.title).font(.subheadline)
                        Spacer(minLength: 8)
                        if !row.detail.isEmpty {
                            Text(row.detail).font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                    .padding(.vertical, 8)
                    .accessibilityElement(children: .combine)
                    if row.id != rows.last?.id { Divider() }
                } else {
                    Text(row.title).font(.subheadline).foregroundStyle(.secondary).padding(.vertical, 2)
                }
            }
        }
    }
}

/// A part of a card that is a page: its heading, then a line for each
/// thing, with the time or day in front and a figure at the end.
struct CardPartView: View {
    let part: CardPart

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(part.title.uppercased())
                .font(.caption.weight(.semibold))
                .tracking(0.8)
                .foregroundStyle(Color.spriteAmber)
            CardLinesView(part: part)
        }
        .padding(.top, 6)
    }
}

/// The lines of a card's part: the time or day in front, a figure at the end.
struct CardLinesView: View {
    let part: CardPart

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if part.lines.isEmpty {
                Text(part.empty).font(.subheadline).foregroundStyle(.secondary)
            }
            ForEach(Array(part.lines.enumerated()), id: \.offset) { _, line in
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    if !line.lead.isEmpty {
                        Text(line.lead)
                            .font(.footnote.monospacedDigit())
                            .foregroundStyle(.secondary)
                            .frame(minWidth: 44, alignment: .leading)
                    }
                    VStack(alignment: .leading, spacing: 1) {
                        Text(line.title).font(.subheadline)
                        if !line.detail.isEmpty { Text(line.detail).font(.caption).foregroundStyle(.secondary) }
                    }
                    Spacer(minLength: 8)
                    if !line.figure.isEmpty {
                        Text(line.figure).font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                    }
                }
            }
        }
    }
}

/// A route and the places marked on it, on Apple's map with its traffic.
/// The small one on a card stays still; opened, it can be moved and zoomed.
struct RouteMap: UIViewRepresentable {
    let card: CardRow
    var moves = false

    func makeCoordinator() -> Lines { Lines() }

    func makeUIView(context: Context) -> MKMapView {
        let map = MKMapView()
        map.delegate = context.coordinator
        map.showsTraffic = true
        map.isScrollEnabled = moves
        map.isZoomEnabled = moves
        map.isRotateEnabled = false
        map.isPitchEnabled = false
        // Still, a tap goes to the card, which opens the large map.
        map.isUserInteractionEnabled = moves
        draw(on: map)
        return map
    }

    func updateUIView(_ map: MKMapView, context: Context) {}

    private func draw(on map: MKMapView) {
        let line = card.route.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) }
        var rect = MKMapRect.null
        if line.count > 1 {
            let route = MKPolyline(coordinates: line, count: line.count)
            map.addOverlay(route, level: .aboveRoads)
            rect = route.boundingMapRect
            map.addAnnotation(Pin(at: line[0], title: card.routeFrom.isEmpty ? "Start" : card.routeFrom, kind: "start"))
        }
        if let last = line.last {
            map.addAnnotation(Pin(at: last, title: card.routeTo.isEmpty ? "There" : card.routeTo, kind: "end"))
        }
        for mark in card.marks {
            map.addAnnotation(Pin(at: CLLocationCoordinate2D(latitude: mark.lat, longitude: mark.lon), title: mark.label, kind: mark.kind.isEmpty ? "place" : mark.kind))
        }
        for pin in map.annotations {
            let point = MKMapPoint(pin.coordinate)
            rect = rect.union(MKMapRect(x: point.x, y: point.y, width: 0, height: 0))
        }
        guard !rect.isNull else { return }
        // A single place still needs some map around it: about a kilometre.
        let room = max(rect.width, rect.height) * 0.05 + 4000
        map.setVisibleMapRect(rect.insetBy(dx: -room, dy: -room), edgePadding: UIEdgeInsets(top: 44, left: 24, bottom: 24, right: 24), animated: false)
    }

    final class Pin: NSObject, MKAnnotation {
        let coordinate: CLLocationCoordinate2D
        let title: String?
        let kind: String
        init(at: CLLocationCoordinate2D, title: String, kind: String) {
            coordinate = at
            self.title = title
            self.kind = kind
        }
    }

    final class Lines: NSObject, MKMapViewDelegate {
        func mapView(_ mapView: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
            guard let route = overlay as? MKPolyline else { return MKOverlayRenderer(overlay: overlay) }
            let line = MKPolylineRenderer(polyline: route)
            line.strokeColor = .systemBlue
            line.lineWidth = 6
            line.lineCap = .round
            line.lineJoin = .round
            return line
        }

        func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
            guard let pin = annotation as? Pin else { return nil }
            let view = MKMarkerAnnotationView(annotation: pin, reuseIdentifier: nil)
            view.displayPriority = .required
            switch pin.kind {
            case "start":
                view.markerTintColor = UIColor(Color.spriteNavy)
                view.glyphImage = UIImage(systemName: "circle.fill")
            case "end":
                view.markerTintColor = UIColor(Color.spriteAmber)
            case "place":
                view.markerTintColor = UIColor(Color.spriteSky)
            default:
                view.markerTintColor = .systemRed
                view.glyphImage = UIImage(systemName: Self.symbol(pin.kind))
            }
            return view
        }

        static func symbol(_ kind: String) -> String {
            switch kind {
            case "accident": return "exclamationmark.triangle.fill"
            case "closure", "road closed": return "xmark.octagon.fill"
            case "slow": return "tortoise.fill"
            default: return "exclamationmark.circle.fill"
            }
        }
    }
}

/// A card's map, large: it can be moved and zoomed.
struct LargeMap: View {
    let card: CardRow
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            RouteMap(card: card, moves: true)
                .ignoresSafeArea(edges: .bottom)
                .navigationTitle(card.name)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }
}

private extension View {
    /// A Today row that is a button: it keeps the list's own margins, so it
    /// lines up with the rows that are links, and takes a tap across its width.
    func todayButton() -> some View {
        buttonStyle(.plain)
            .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] + TodayRow.indent }
    }
}

/// One line of Today: a symbol in a column of its own, so every title
/// starts at the same place, the title, and a few words at the end.
private struct TodayRow: View {
    /// Where a row's words start, from its leading edge.
    static let indent: CGFloat = 40

    let symbol: String
    let title: String
    let detail: String
    var alert = false
    /// For a row that is a button: draw the arrow a link gets by itself.
    var opens = false

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: symbol)
                .font(.body.weight(.medium))
                .foregroundStyle(Color.accentColor)
                .frame(width: 28, alignment: .center)
                .accessibilityHidden(true)
            Text(title).foregroundStyle(.primary)
            Spacer(minLength: 8)
            if !detail.isEmpty {
                Text(detail)
                    .font(.subheadline.weight(alert ? .semibold : .regular))
                    .foregroundStyle(alert ? Color.red : Color.secondary)
                    .lineLimit(1)
            }
            if opens {
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
            }
        }
        .frame(minHeight: 32)
        .contentShape(Rectangle())
    }
}
