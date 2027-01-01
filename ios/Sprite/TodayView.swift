import SwiftUI

/// The Today tab: what the person has to decide, their day, what is due,
/// and, folded away, what was done and told. What Sprite only thinks
/// about is on Mind; nothing is on both.
struct TodayView: View {
    @EnvironmentObject var model: AppModel
    @State private var path: [Place] = []
    /// What the person opened or closed.
    @State private var opened: [String: Bool] = [:]
    @State private var doneOpen = false
    @State private var toldOpen = false

    enum Place: Hashable {
        case tasks, goals, notes
        case workflow(String)
        case note(NoteLink)
    }

    var body: some View {
        NavigationStack(path: $path) {
            CalmPage(title: "Today", lead: lead) {
                decide
                day
                todo
                more
                folded
            }
            .refreshable { await reload() }
            .safeAreaInset(edge: .bottom) { ToastBar() }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu { ProblemButton(place: "Today") } label: { Label("More", systemImage: "ellipsis.circle") }
                }
            }
            .navigationDestination(for: Place.self) { place in
                switch place {
                case .tasks: TasksView()
                case .goals: GoalsView()
                case .notes: NotesListView()
                case .workflow(let id): WorkflowView(id: id)
                case .note(let note): NoteView(id: note.id, title: note.title)
                }
            }
            .task { await model.loadToday() }
            .onDisappear { model.leftToday() }
        }
        .shut(shut, notes: { path = [.notes] })
    }

    /// Notes work without the box; the rest does not.
    private var shut: Bool { (model.locked || model.offline) && !path.contains(.notes) }

    private var lead: String {
        let date = Date.now.formatted(.dateTime.weekday(.wide).day().month(.wide))
        guard model.todayLoaded else { return date }
        return date + ". " + (model.desk.count == 0 ? "Nothing to decide." : Desk.count(model.desk.count, "thing", "things") + " to decide.")
    }

    private func reload() async {
        await model.refresh()
        await model.loadOverview()
    }

    private func toggle(_ id: String, _ open: Bool) -> () -> Void { { opened[id] = !open } }

    // MARK: To decide

    @ViewBuilder
    private var decide: some View {
        let asks = model.desk.decide
        if !asks.isEmpty {
            CalmHeading("To decide")
            ForEach(Array(asks.enumerated()), id: \.element.id) { index, ask in
                if model.desk.working(ask) {
                    WorkingRow(title: ask.line)
                } else {
                    let open = opened[ask.id] ?? (model.desk.isHeld(ask.id) || (index == 0 && model.desk.nothingAnswered))
                    AskCard(ask: ask, asking: model.desk.waits(ask.id), came: model.desk.came(ask.id) ?? said(ask), retry: model.desk.sent(ask.id),
                            open: open, toggle: toggle(ask.id, open), openNote: { path.append(.note($0)) }, openWorkflow: { path.append(.workflow($0)) }) { word, picked in
                        try await model.answer(ask, word: word, picked: picked)
                    }
                }
            }
        }
    }

    /// What Sprite said about it since it was answered on another device.
    private func said(_ ask: Ask) -> Desk.Came? {
        ask.talk.state == "answered" ? Desk.Came(text: ask.talk.text) : nil
    }

    // MARK: The day

    @ViewBuilder
    private var day: some View {
        let cards = Desk.day(model.cards)
        if !cards.isEmpty {
            CalmHeading("Your day")
            ForEach(Array(cards.enumerated()), id: \.offset) { index, card in
                let key = "day:\(card.workflowId):\(card.name)"
                let open = opened[key] ?? (index == 0 && (card.urgent || card.parts.contains { !$0.lines.isEmpty }))
                CalmCard(title: card.name, line: Desk.line(of: card), when: ago(card.at), raised: false, open: open, toggle: toggle(key, open)) {
                    if !card.workflowId.isEmpty {
                        Button("Open the workflow", systemImage: "arrow.triangle.branch") { path.append(.workflow(card.workflowId)) }
                        Button("Turn off", systemImage: "power") { turnOff(card) }
                    }
                    ProblemButton(place: "card")
                } inside: {
                    ReportView(card: card)
                }
            }
        }
    }

    private func turnOff(_ card: CardRow) {
        let (id, name) = (card.workflowId, card.name)
        Task {
            await model.setWorkflow(id, on: false)
            model.say("\(name) is off") { await model.setWorkflow(id, on: true) }
        }
    }

    // MARK: To do

    @ViewBuilder
    private var todo: some View {
        let due = model.todo.filter { $0.isDue }
        CalmHeading("To do")
        if due.isEmpty { Text("Nothing is due today.").foregroundStyle(Color.calmQuiet).padding(.bottom, 4) }
        ForEach(due, id: \.id) { TaskRow(item: $0) }
        Button("All tasks") { path.append(.tasks) }.buttonStyle(CalmButton(tone: .quiet)).padding(.leading, -6)
    }

    @ViewBuilder
    private var more: some View {
        CalmHeading("More")
        if !model.goals.isEmpty {
            let off = model.goals.filter(\.offTrack).count
            row("Goals", detail: off > 0 ? "\(off) off track" : "\(model.goals.count) on track", alert: off > 0) { path.append(.goals) }
        }
        row("Notes", detail: model.notes.isEmpty ? "" : model.notes.count == 1 ? "1 note" : "\(model.notes.count) notes") { path.append(.notes) }
        row("The day on one page") { model.shownView = ViewLink(id: ViewLink.day, title: "Today") }
        ForEach(model.views, id: \.id) { view in
            row(view.title, detail: view.about) { model.shownView = ViewLink(id: view.id, title: view.title) }
                .contextMenu { Button("Delete", systemImage: "trash", role: .destructive) { remove(view) } }
        }
    }

    private func row(_ title: String, detail: String = "", alert: Bool = false, open: @escaping () -> Void) -> some View {
        Button(action: open) { CalmRow(title: title, detail: detail, alert: alert) }.buttonStyle(.plain)
    }

    private func remove(_ view: ViewRow) {
        let id = view.id
        model.views.removeAll { $0.id == id }
        Task {
            do { try await model.core { try $0.removeView(id: id) } } catch { model.show(error) }
        }
    }

    // MARK: What was

    @ViewBuilder
    private var folded: some View {
        let done = model.desk.done
        let told = model.told
        VStack(alignment: .leading, spacing: 0) {
            if !done.isEmpty {
                let news = model.desk.news
                CalmFold(title: "Done today (\(done.count))", news: news == 0 || doneOpen ? "" : news == 1 ? "1 new answer" : "\(news) new answers", open: $doneOpen) {
                    ForEach(done) { WasRow(was: $0) }
                }
                .onChange(of: doneOpen) { if doneOpen { model.lookedAtDone() } }
            }
            if !told.isEmpty {
                CalmFold(title: "What Sprite told you lately", open: $toldOpen) {
                    ForEach(told.prefix(8), id: \.seq) { ToldRow(notice: $0) }
                }
            }
        }
        .padding(.top, 30)
    }
}

extension TodoRow {
    var day: Date { Date(timeIntervalSince1970: TimeInterval(dueAt)) }
    /// It is overdue, or due before today ends.
    var isDue: Bool {
        guard dueAt > 0, let end = Calendar.current.dateInterval(of: .day, for: .now)?.end else { return false }
        return day < end
    }
    var isLate: Bool { dueAt > 0 && day < Calendar.current.startOfDay(for: .now) }
}

/// Something to do: a tap says it is done.
struct TaskRow: View {
    @EnvironmentObject var model: AppModel
    let item: TodoRow
    /// Say which day it is for, where the page is not about one.
    var dated = false
    @State private var ticked = false

    var body: some View {
        Button(action: done) {
            HStack(spacing: 14) {
                Image(systemName: ticked ? "checkmark.circle.fill" : "circle").font(.title2)
                    .foregroundStyle(ticked ? Color.spriteAmber : Color.calmQuiet)
                Text(item.title).strikethrough(ticked).foregroundStyle(ticked ? Color.calmQuiet : Color.primary).multilineTextAlignment(.leading)
                Spacer(minLength: 8)
                if item.isLate {
                    Text("Overdue").font(.footnote.weight(.semibold)).foregroundStyle(Color.calmWrong)
                } else if dated, item.dueAt > 0 {
                    Text(item.day.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated))).font(.footnote).foregroundStyle(Color.calmQuiet)
                }
            }
            .padding(.vertical, 6)
            .frame(minHeight: 48)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(ticked)
        .accessibilityHint("Mark as done")
    }

    /// One that repeats comes back when it is next due.
    private func done() {
        withAnimation(.snappy) { ticked = true }
        let id = item.id
        Task {
            do {
                try await model.core { try $0.todoDone(id: id) }
                if let list = try? await model.core({ try $0.todo() }) { withAnimation(.snappy) { model.todo = list } }
            } catch { model.show(error) }
            ticked = false
        }
    }
}

/// Everything still to do.
private struct TasksView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        let due = model.todo.filter(\.isDue)
        let later = model.todo.filter { $0.dueAt > 0 && !$0.isDue }.sorted { $0.dueAt < $1.dueAt }
        let whenever = model.todo.filter { $0.dueAt == 0 }
        CalmPage(title: "Tasks", lead: model.todo.isEmpty ? "Nothing to do. Ask Sprite to remind you of something." : "") {
            group("Today", due)
            group("Later", later)
            group("No day in particular", whenever)
        }
        .refreshable { await model.loadOverview() }
    }

    @ViewBuilder
    private func group(_ title: String, _ items: [TodoRow]) -> some View {
        if !items.isEmpty {
            CalmHeading(title)
            ForEach(items, id: \.id) { TaskRow(item: $0, dated: true) }
        }
    }
}

private struct GoalsView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        List {
            ForEach(model.goals, id: \.id) { goal in
                NavigationLink { GoalView(first: goal) } label: { GoalSummary(goal: goal) }
            }
            .calmRows()
        }
        .calmList()
        .navigationTitle("Goals")
        .refreshable { await model.loadOverview() }
    }
}

/// What a workflow made for the person to read: its parts, the long ones
/// short at first.
private struct ReportView: View {
    let card: CardRow
    @State private var whole: Set<Int> = []
    private static let few = 4

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            CardMap(card: card)
            ForEach(Array(Desk.parts(of: card).enumerated()), id: \.offset) { index, part in
                let all = whole.contains(index) || part.lines.count <= Self.few + 1
                VStack(alignment: .leading, spacing: 4) {
                    if part.title.isEmpty, part.lines.isEmpty {
                        Text(part.empty)
                    } else {
                        CardPartView(part: all ? part : CardPart(title: part.title, lines: Array(part.lines.prefix(Self.few)), empty: part.empty, source: part.source))
                    }
                    if !all {
                        Button("Show \(part.lines.count - Self.few) more") { withAnimation(.snappy) { _ = whole.insert(index) } }
                            .buttonStyle(CalmButton(tone: .quiet)).padding(.leading, -6)
                    }
                }
            }
        }
    }
}

private struct WasRow: View {
    @EnvironmentObject var model: AppModel
    let was: Desk.Was

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .firstTextBaseline) {
                Text(AttributedString(sprite: was.line))
                Spacer(minLength: 8)
                Text(ago(was.at)).font(.footnote).foregroundStyle(Color.calmQuiet)
            }
            if !was.word.isEmpty { Text("You: \(was.word)").font(.subheadline).foregroundStyle(Color.calmQuiet) }
            if !was.text.isEmpty { Text(AttributedString(sprite: was.text)).font(.subheadline).textSelection(.enabled) }
            HStack(spacing: 12) {
                if !was.thread.isEmpty {
                    Button("Continue in chat") { Task { await model.continueInChat(was.thread, title: was.line) } }.buttonStyle(CalmButton(tone: .quiet))
                }
                if was.undo { Button("Undo") { Task { await model.undo(was.id) } }.buttonStyle(CalmButton(tone: .quiet)) }
            }
            .padding(.leading, -6)
        }
        .padding(.vertical, 8)
    }
}

/// Something Sprite told. How useful it was goes into what it says next.
private struct ToldRow: View {
    @EnvironmentObject var model: AppModel
    let notice: NoticeRow

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline) {
                Text(notice.title)
                Spacer(minLength: 8)
                Text(ago(notice.at)).font(.footnote).foregroundStyle(Color.calmQuiet)
            }
            if !notice.text.isEmpty { Text(AttributedString(sprite: notice.text)).font(.subheadline).foregroundStyle(Color.calmQuiet).textSelection(.enabled) }
            if !notice.picture.isEmpty { PhotoThumb(id: notice.picture, side: 180) }
            Wrap(gap: 4) {
                if notice.aboutUpdate { Button("See updates") { model.showUpdates = true }.buttonStyle(CalmButton(tone: .quiet)) }
                if notice.judged {
                    Button(notice.answer == "useful" ? "You found this useful" : "Useful") { judge("useful") }.buttonStyle(CalmButton(tone: .quiet)).disabled(notice.answer == "useful")
                    Button("Less of this") { judge("less") }.buttonStyle(CalmButton(tone: .quiet))
                }
                Button("Put away", action: done).buttonStyle(CalmButton(tone: .quiet))
            }
            .padding(.leading, -6)
        }
        .padding(.vertical, 8)
    }

    private func done() {
        let seq = notice.seq
        withAnimation(.snappy) { model.notices.removeAll { $0.seq == seq } }
        Task {
            do { try await model.core { try $0.noticeDone(seq: seq) } } catch { model.show(error) }
            await model.loadToday()
        }
    }

    private func judge(_ word: String) {
        let seq = notice.seq
        if word == "less" { withAnimation(.snappy) { model.notices.removeAll { $0.seq == seq } } }
        Task {
            do { try await model.core { try $0.answerNotice(seq: seq, answer: word) } } catch { model.show(error) }
            await model.loadToday()
        }
    }
}
