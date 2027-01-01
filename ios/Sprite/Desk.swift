import Foundation

/// Something that waits for the person, whatever on the box asks it: a
/// question, a matter of Sprite's own, an email to send, or a workflow.
struct Ask: Identifiable, Equatable {
    enum Kind: Equatable { case mind, missing, approval, workflow, run }

    struct Choice: Equatable {
        let word: String
        let label: String
    }

    struct Fact: Equatable {
        let name: String
        let value: String
    }

    let id: String
    let kind: Kind
    let line: String
    /// What it says under its name while it is closed.
    var under = ""
    var text = ""
    var next = ""
    var at: UInt64 = 0
    var choices: [Choice] = []
    var picks: [PickRow] = []
    var how: [MindStepRow] = []
    var note = ""
    var picture = ""
    /// Anything can be said about it.
    var own = false
    var facts: [Fact] = []
    /// What goes out or is done, word for word.
    var whole = ""
    var talk = CardTalkRow(thread: "", state: "", text: "", at: 0)

    static func choices(_ words: [String]) -> [Choice] {
        words.map { Choice(word: $0, label: $0.capitalizedFirst) }
    }
}

extension String {
    var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}

extension Ask {
    init(_ t: MindRow, missing: Bool = false) {
        self.init(id: t.id, kind: missing ? .missing : .mind, line: t.line)
        // With things to pick from below it, the list of them in the text goes.
        text = t.picks.isEmpty ? t.think : String(t.think.prefix { $0 != "\n" })
        under = (t.think.isEmpty ? t.next : t.think).firstLine
        next = t.next == "Waiting for you" ? "" : t.next
        at = t.at
        choices = Self.choices(t.choices)
        picks = t.picks
        how = t.how
        note = t.note
        picture = t.picture
        own = t.own
        talk = t.talk
    }

    init(_ a: ApprovalRow) {
        let mail = a.isMail
        self.init(id: "approval:" + a.id, kind: .approval, line: a.question)
        under = "\(a.askedBy) wants to \(mail ? "send an email" : "use \(a.sourceName)")"
        text = under + "."
        next = mail ? "This is the whole message. It goes out from your account only if you send it." : "It is done only if you allow it."
        at = a.askedAt
        choices = mail ? [.init(word: "yes", label: "Send it"), .init(word: "no", label: "Don\u{2019}t send")]
            : [.init(word: "yes", label: "Allow"), .init(word: "no", label: "Don\u{2019}t allow")]
        if mail {
            facts = [Fact(name: "From", value: a.sourceName), Fact(name: "To", value: a.to.joined(separator: ", ")), Fact(name: "Cc", value: a.cc.joined(separator: ", "))]
                .filter { !$0.value.isEmpty }
        }
        whole = mail ? a.body : a.inputJson
    }

    init(_ w: WorkflowRow) {
        self.init(id: "workflow:" + w.id, kind: .workflow, line: w.name)
        under = w.writtenBy.isEmpty ? "A new workflow" : "\(w.writtenBy) wrote this workflow"
        text = under + ". It is off until you say yes."
        choices = [.init(word: "yes", label: w.replaces.isEmpty ? "Switch it on" : "Switch it on in place of the old one"), .init(word: "no", label: "Decline")]
    }

    init(_ n: NoticeRow) {
        self.init(id: n.run, kind: .run, line: n.title)
        under = n.text.firstLine
        text = n.text
        at = n.at
        choices = Self.choices(n.choices)
        picture = n.picture
    }

    init(_ c: CardRow) {
        self.init(id: c.run, kind: .run, line: c.headline.isEmpty ? c.name : c.headline)
        under = c.headline.isEmpty ? c.text.firstLine : c.name
        text = c.text
        at = c.at
        choices = Self.choices(c.choices)
    }
}

private extension String {
    var firstLine: String { String(prefix { $0 != "\n" }) }
}

extension ApprovalRow {
    var isMail: Bool { action == "send" && !to.isEmpty }
    var question: String { isMail && !subject.isEmpty ? subject : about }

    /// What came of it, once answered.
    var outcome: String {
        let to = to.joined(separator: ", ")
        switch (state, isMail) {
        case ("done", true): return "Sent to \(to)."
        case ("done", false): return "Done."
        case ("declined", true): return "Not sent. You declined it."
        case ("declined", false): return "Not done. You declined it."
        case ("approved", true): return "Sending to \(to)\u{2026}"
        case ("approved", false): return "You allowed it. Under way\u{2026}"
        case (_, true): return "Not sent: \(result)"
        case (_, false): return "Not done: \(result)"
        }
    }
}

extension MindRow {
    /// Whether Sprite waits for the person's word on it. A matter from
    /// before questions had answers to tap says so only in what comes next.
    var asks: Bool {
        !choices.isEmpty || !picks.isEmpty || (own && next.lowercased().contains("your answer"))
    }
}

/// What the person has to decide and what was decided today. An answered
/// card says what came of it, then moves to what is done, unless more is
/// asked of them. It holds no clock: whoever looks says what time it is.
struct Desk {
    /// How long a card says what came of it before it moves.
    static let seen: TimeInterval = 1.8

    /// What the box said last.
    struct Page {
        var mind: MindPage?
        var done: [DoneRow] = []
        var approvals: [ApprovalRow] = []
        var workflows: [WorkflowRow] = []
        var cards: [CardRow] = []
        var notices: [NoticeRow] = []
        /// What is being put away: off the page while it can be undone.
        var leaving: String?
    }

    struct Came: Equatable {
        var said = ""
        var text = ""
        var failed = false
        var undo = false
        /// It goes on in a conversation: a box from before cards kept what is said.
        var thread = ""
    }

    struct Was: Identifiable, Equatable {
        let id: String
        let line: String
        var word = ""
        var text = ""
        let at: UInt64
        var undo = false
        var thread = ""
    }

    private struct Held {
        var now: Ask
        let word: String
        let picked: [String]
        let label: String
        let thread: String
        let at: Date
        var until: Date?
    }

    /// The cards, in the order they keep while the page is in view.
    private(set) var decide: [Ask] = []
    private(set) var done: [Was] = []
    /// When a card is due to move, so that someone looks again then.
    private(set) var nextLook: Date?
    /// The cards something is being typed in: they stay.
    var writing: Set<String> = []

    private var page = Page()
    private var asking: Set<String> = []
    private var held: [String: Held] = [:]
    private var order: [String] = []
    private var busy: Set<String> = []
    private var fresh: Set<String> = []

    var nothingAnswered: Bool { held.isEmpty }
    func isHeld(_ id: String) -> Bool { held[id] != nil }
    /// The box waits for a word on it.
    func waits(_ id: String) -> Bool { asking.contains(id) }
    /// What waits for the person and is not being worked on already.
    var open: [Ask] { decide.filter { waits($0.id) && !working($0) } }
    var count: Int { open.count }
    /// Answers from Sprite among what is done, not looked at yet.
    var news: Int { done.filter { fresh.contains($0.id) }.count }

    static func asks(_ page: Page) -> [Ask] {
        var out = (page.mind?.things ?? []).filter(\.asks).map { Ask($0) } + (page.mind?.missing ?? []).map { Ask($0, missing: true) }
        out += page.approvals.filter { $0.state == "waiting" }.map { Ask($0) }
        out += page.workflows.filter(\.waiting).map { Ask($0) }
        // A run asks once, in the latest words it used.
        for n in page.notices where !n.run.isEmpty && !n.choices.isEmpty {
            guard page.notices.first(where: { $0.run == n.run })?.seq == n.seq else { continue }
            if !out.contains(where: { $0.id == n.run }) { out.append(Ask(n)) }
        }
        for c in page.cards where !c.run.isEmpty && !c.choices.isEmpty && !out.contains(where: { $0.id == c.run }) { out.append(Ask(c)) }
        return out.filter { $0.id != page.leaving }
    }

    mutating func answered(_ ask: Ask, word: String, picked: [String], thread: String, now: Date) {
        let named = ask.picks.filter { picked.contains($0.id) }.map(\.name).joined(separator: ", ")
        let label = named.isEmpty ? ask.choices.first { $0.word == word }?.label ?? word.capitalizedFirst : named
        held[ask.id] = Held(now: ask, word: word, picked: picked, label: label, thread: thread, at: now)
    }

    /// The word a card was answered with, to send again.
    func sent(_ id: String) -> (word: String, picked: [String])? { held[id].map { ($0.word, $0.picked) } }

    mutating func letGo(_ id: String) { held[id] = nil }

    /// The page is out of sight: nothing has to keep its place.
    mutating func left() {
        held = [:]
        order = []
        writing = []
    }

    mutating func lookedAtDone() { fresh = [] }

    func working(_ ask: Ask) -> Bool {
        ask.talk.state == "working" || page.done.first { $0.id == ask.id }?.talk.state == "working"
    }

    /// What came of an answer given here; nil when none was.
    func came(_ id: String) -> Came? {
        guard let h = held[id] else { return nil }
        var out = Came(said: "You: " + h.label)
        switch h.now.kind {
        case .approval:
            if let a = page.approvals.first(where: { "approval:" + $0.id == id }), a.state != "waiting" { out.text = a.outcome }
            return out
        case .workflow:
            out.text = h.word == "yes" ? "It is on." : "Declined."
            return out
        default: break
        }
        let was = page.done.first { $0.id == id }
        let last = h.now.talk.thread.isEmpty ? was?.talk : h.now.talk
        if let last, !last.thread.isEmpty {
            out.text = last.text
            out.failed = last.state == "failed"
            return out
        }
        if !h.thread.isEmpty {
            out.text = "This goes on in a conversation."
            out.thread = h.thread
            return out
        }
        out.text = was?.said ?? ""
        out.undo = was?.undo ?? false
        return out
    }

    /// Take in what the box says now.
    mutating func look(at page: Page, now: Date) {
        self.page = page
        note(page)
        var cards = Self.asks(page)
        asking = Set(cards.map(\.id))
        nextLook = nil
        for id in held.keys.sorted(by: { held[$0]!.at < held[$1]!.at }) {
            // A matter answered here is still on its mind: show it as it is now.
            if let live = page.mind?.things.first(where: { $0.id == id }) { held[id]?.now = Ask(live) }
            guard !asking.contains(id), id != page.leaving else {
                held[id]?.until = nil
                continue
            }
            if !settled(id, now: now), let ask = held[id]?.now { cards.append(ask) }
        }
        // And one answered on another device that is being worked on.
        for t in page.mind?.things ?? [] where t.talk.state == "working" && t.id != page.leaving && !cards.contains(where: { $0.id == t.id }) {
            cards.append(Ask(t))
        }
        // Nothing moves under their hand: what was here keeps its place.
        for card in cards where !order.contains(card.id) { order.append(card.id) }
        let place = Dictionary(uniqueKeysWithValues: order.enumerated().map { ($1, $0) })
        decide = cards.sorted { place[$0.id]! < place[$1.id]! }
        done = past(now: now)
    }

    private mutating func settled(_ id: String, now: Date) -> Bool {
        guard let h = held[id], let came = came(id) else { return true }
        if working(h.now) || came.failed || !came.thread.isEmpty {
            held[id]?.until = nil
            return false
        }
        let until = h.until ?? now.addingTimeInterval(Self.seen)
        held[id]?.until = until
        if writing.contains(id) { return false }
        if now >= until { return true }
        nextLook = min(nextLook ?? until, until)
        return false
    }

    private mutating func note(_ page: Page) {
        for (id, state) in (page.mind?.things ?? []).map({ ($0.id, $0.talk.state) }) + page.done.map({ ($0.id, $0.talk.state) }) {
            if state == "working" { busy.insert(id) } else if busy.remove(id) != nil, state == "answered" { fresh.insert(id) }
        }
    }

    /// What was done today: as the box lists it, what was let go out, and
    /// what was answered here that the box has no list for.
    private func past(now: Date) -> [Was] {
        let here = Set(decide.map(\.id)).union(asking)
        var out = page.done.filter { !here.contains($0.id) }.map { d in
            let text = d.talk.state == "working" ? "Working on it" : d.talk.text.isEmpty ? d.said : d.talk.text
            return Was(id: d.id, line: d.line, word: held[d.id]?.label ?? d.word.capitalizedFirst, text: text, at: d.at, undo: d.undo, thread: d.talk.thread)
        }
        let today = UInt64(max(0, Calendar.current.startOfDay(for: now).timeIntervalSince1970))
        for a in page.approvals where a.state != "waiting" {
            let id = "approval:" + a.id
            if !here.contains(id), isHeld(id) || a.askedAt >= today { out.append(Was(id: id, line: a.question, text: a.outcome, at: a.askedAt)) }
        }
        for (id, h) in held where !here.contains(id) && !out.contains(where: { $0.id == id }) {
            out.append(Was(id: id, line: h.now.line, word: h.label, text: came(id)?.text ?? "", at: UInt64(h.at.timeIntervalSince1970), thread: h.now.talk.thread))
        }
        return out.sorted { ($0.at, $0.id) > ($1.at, $1.id) }
    }
}

// MARK: The day

extension Desk {
    static func count(_ n: Int, _ one: String, _ many: String) -> String {
        let words = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"]
        return (words.indices.contains(n) ? words[n] : String(n)) + " " + (n == 1 ? one : many)
    }

    /// One row for each report, the first with a day laid out in it on
    /// top. What asks is a card above already.
    static func day(_ cards: [CardRow]) -> [CardRow] {
        let shown = cards.filter { $0.run.isEmpty || $0.choices.isEmpty }
        guard let main = shown.firstIndex(where: \.urgent) ?? shown.firstIndex(where: { $0.parts.contains { !$0.lines.isEmpty } }) else { return shown }
        return [shown[main]] + shown[..<main] + shown[(main + 1)...]
    }

    /// The parts of a report. With parts, its text is the same once more,
    /// for older apps; without, what stands above a list is its name.
    static func parts(of card: CardRow) -> [CardPart] {
        guard card.parts.isEmpty else { return card.parts }
        var out: [CardPart] = []
        var inside = false
        for raw in card.text.components(separatedBy: "\n") {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.isEmpty {
                inside = false
                continue
            }
            if !inside { out.append(CardPart(title: "", lines: [], empty: "", source: "")) }
            inside = true
            let last = out.count - 1
            if line.hasPrefix("- ") || line.hasPrefix("\u{2022} ") {
                if out[last].title.isEmpty, !out[last].empty.isEmpty {
                    out[last].title = out[last].empty
                    out[last].empty = ""
                }
                out[last].lines.append(CardLine(lead: "", title: String(line.dropFirst(2)), detail: "", figure: ""))
            } else if out[last].title.isEmpty, !out[last].empty.isEmpty {
                out[last].title = out[last].empty
                out[last].empty = line
            } else {
                out[last].empty += (out[last].empty.isEmpty ? "" : "\n") + line
            }
        }
        return out
    }

    /// What a report says in a line. The box writes "?" for what it could
    /// not find out, and nobody is helped by that.
    static func line(of card: CardRow) -> String {
        let unknown = card.headline.range(of: "(^|[\\s(])\\?(?=[\\s,\u{00B0}%)])", options: .regularExpression) != nil
        if !card.headline.isEmpty, !unknown { return card.headline }
        let listed = card.parts.filter { !$0.lines.isEmpty }.prefix(2).map { "\($0.title): \($0.lines.count)" }
        if !listed.isEmpty { return listed.joined(separator: ", ") }
        return card.parts.first?.empty ?? card.text.firstLine
    }
}

// MARK: Conversations

/// The conversations as they are listed: the person's own first. What
/// Sprite began, such as by an answer on a card, stands apart, so that it
/// never pushes theirs down.
struct Conversations {
    /// How many of those Sprite began show at first; unread ones always do.
    static let few = 3
    /// One this fresh is opened again when the app starts.
    static let justNow: TimeInterval = 1800

    let all: [ThreadRow]
    /// What goes on on a card is not a conversation.
    init(all: [ThreadRow]) { self.all = all.filter(\.card.isEmpty) }

    var mine: [ThreadRow] { all.filter { !$0.archived && !$0.bySprite } }
    var archived: [ThreadRow] { all.filter(\.archived) }
    var unread: Bool { all.contains { $0.unread && !$0.archived } }

    func its(whole: Bool) -> [ThreadRow] {
        let its = all.filter { !$0.archived && $0.bySprite }
        return whole ? its : its.enumerated().filter { $0.offset < Self.few || $0.element.unread }.map(\.element)
    }

    func fresh(now: Date) -> ThreadRow? {
        mine.first.flatMap { now.timeIntervalSince1970 - TimeInterval($0.at) < Self.justNow ? $0 : nil }
    }
}
