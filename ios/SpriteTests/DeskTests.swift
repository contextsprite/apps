import XCTest

/// What Today asks, what moves to what is done, and how conversations are listed.
final class DeskTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func row(_ id: String, line: String = "A thing", next: String = "", choices: [String] = [], own: Bool = false,
                     picks: [PickRow] = [], talk: CardTalkRow = .init(thread: "", state: "", text: "", at: 0)) -> MindRow {
        MindRow(id: id, line: line, think: "", next: next, weight: 3, at: 1, choices: choices, how: [], picture: "", picks: picks, own: own, note: "", talk: talk)
    }

    private func mind(_ things: [MindRow], missing: [MindRow] = []) -> MindPage {
        MindPage(things: things, missing: missing, thoughts: [], guesses: [], told: [], how: "", model: true)
    }

    private func talk(_ state: String, _ text: String = "") -> CardTalkRow { CardTalkRow(thread: "t1", state: state, text: text, at: 5) }

    private func done(_ id: String, said: String = "", undo: Bool = true, talk: CardTalkRow = .init(thread: "", state: "", text: "", at: 0)) -> DoneRow {
        DoneRow(id: id, at: 1_799_999_000, line: "A thing", word: "yes", said: said, undo: undo, talk: talk)
    }

    private func approval(_ id: String, state: String, action: String = "send", at: UInt64 = 1_799_999_900) -> ApprovalRow {
        ApprovalRow(id: id, sourceName: "Mail", action: action, about: "Send a message", askedBy: "Sprite", askedAt: at, state: state, result: "no route",
                    to: ["a@example.org"], cc: [], subject: "Tuesday", body: "Hello", inputJson: "{}")
    }

    private func notice(_ seq: UInt64, run: String, choices: [String]) -> NoticeRow {
        NoticeRow(seq: seq, at: seq, title: "Question \(seq)", text: "", workflowId: "w", run: run, choices: choices, aboutUpdate: false, picture: "", judged: false, answer: "")
    }

    private func card(_ name: String, headline: String = "", text: String = "", run: String = "", choices: [String] = [], parts: [CardPart] = []) -> CardRow {
        CardRow(workflowId: "w-" + name, name: name, headline: headline, text: text, urgent: false, at: 1, run: run, choices: choices, route: [], routeFrom: "", routeTo: "", marks: [], parts: parts)
    }

    private func thread(_ id: String, at: UInt64 = 1, by: Bool = false, unread: Bool = false, archived: Bool = false, card: String = "") -> ThreadRow {
        ThreadRow(id: id, title: id, bySprite: by, at: at, last: "", unread: unread, archived: archived, card: card)
    }

    private func desk(_ page: Desk.Page) -> Desk {
        var desk = Desk()
        desk.look(at: page, now: now)
        return desk
    }

    // MARK: What asks

    func testOnlyWhatAsksIsOnToday() {
        let page = Desk.Page(mind: mind([row("run_1", choices: ["yes", "no"]), row("mnd_1", next: "I keep looking", own: true),
                                         row("mnd_2", next: "Waiting for your answer", own: true)], missing: [row("run_2", choices: ["sent"])]))
        XCTAssertEqual(desk(page).decide.map(\.id), ["run_1", "mnd_2", "run_2"])
    }

    func testARunIsAskedOnce() {
        let page = Desk.Page(mind: mind([row("run_1", choices: ["yes"])]), cards: [card("Leave", run: "run_1", choices: ["yes"])],
                             notices: [notice(9, run: "run_1", choices: ["yes"]), notice(8, run: "device:d", choices: ["allow", "refuse"]), notice(7, run: "device:d", choices: ["allow"])])
        let asks = desk(page).decide
        XCTAssertEqual(asks.map(\.id), ["run_1", "device:d"])
        XCTAssertEqual(asks[1].line, "Question 8")
        XCTAssertEqual(asks[1].choices.map(\.label), ["Allow", "Refuse"])
    }

    func testAnEmailIsShownWholeAndHasItsOwnWords() {
        let ask = desk(.init(approvals: [approval("a", state: "waiting"), approval("b", state: "waiting", action: "pay")])).decide
        XCTAssertEqual(ask[0].choices.map(\.label), ["Send it", "Don\u{2019}t send"])
        XCTAssertEqual(ask[0].whole, "Hello")
        XCTAssertEqual(ask[1].choices.map(\.label), ["Allow", "Don\u{2019}t allow"])
        XCTAssertEqual(ask[1].whole, "{}")
    }

    func testWhatIsLeavingIsGoneAtOnce() {
        XCTAssertEqual(desk(.init(mind: mind([row("run_1", choices: ["yes"])]), leaving: "run_1")).decide, [])
    }

    // MARK: After an answer

    func testAnAnsweredCardSaysWhatCameOfItAndThenMoves() {
        var desk = self.desk(.init(mind: mind([row("run_1", choices: ["yes"]), row("run_2", choices: ["yes"])])))
        desk.answered(desk.decide[0], word: "yes", picked: [], thread: "", now: now)
        let after = Desk.Page(mind: mind([row("run_2", choices: ["yes"])]), done: [done("run_1", said: "Confirmed.")])
        desk.look(at: after, now: now)
        XCTAssertEqual(desk.decide.map(\.id), ["run_1", "run_2"], "it keeps its place")
        XCTAssertEqual(desk.came("run_1")?.text, "Confirmed.")
        XCTAssertEqual(desk.came("run_1")?.undo, true)
        XCTAssertEqual(desk.done, [])
        XCTAssertEqual(desk.nextLook, now.addingTimeInterval(Desk.seen))
        desk.look(at: after, now: now.addingTimeInterval(Desk.seen))
        XCTAssertEqual(desk.decide.map(\.id), ["run_2"])
        XCTAssertEqual(desk.done.map(\.id), ["run_1"])
        XCTAssertNil(desk.nextLook)
    }

    func testACardBeingWrittenInDoesNotMove() {
        var desk = self.desk(.init(mind: mind([row("run_1", choices: ["yes"])])))
        desk.answered(desk.decide[0], word: "yes", picked: [], thread: "", now: now)
        desk.writing = ["run_1"]
        for after in [0, 9.0] { desk.look(at: .init(mind: mind([])), now: now.addingTimeInterval(after)) }
        XCTAssertEqual(desk.decide.map(\.id), ["run_1"])
    }

    func testAFailedAnswerStaysAndALongOneIsUnderWay() {
        var desk = self.desk(.init(mind: mind([row("mnd_1", choices: ["yes"], own: true)])))
        desk.answered(desk.decide[0], word: "yes", picked: [], thread: "t1", now: now)
        desk.look(at: .init(mind: mind([row("mnd_1", own: true, talk: talk("working"))])), now: now.addingTimeInterval(60))
        XCTAssertTrue(desk.working(desk.decide[0]))
        XCTAssertEqual(desk.count, 0)
        desk.look(at: .init(mind: mind([row("mnd_1", own: true, talk: talk("failed", "No model"))])), now: now.addingTimeInterval(90))
        XCTAssertEqual(desk.came("mnd_1")?.failed, true)
        XCTAssertEqual(desk.decide.map(\.id), ["mnd_1"])
    }

    func testAFollowUpIsAskedOnTheSameCard() {
        var desk = self.desk(.init(mind: mind([row("run_1", choices: ["yes"])])))
        desk.answered(desk.decide[0], word: "yes", picked: [], thread: "", now: now)
        desk.look(at: .init(mind: mind([row("run_1", line: "Which one?", choices: ["first"])])), now: now.addingTimeInterval(60))
        XCTAssertEqual(desk.decide.map(\.line), ["Which one?"])
        XCTAssertTrue(desk.waits("run_1"))
    }

    func testAnOlderBoxGoesOnInAConversation() {
        var desk = self.desk(.init(mind: mind([row("mnd_1", choices: ["yes"], own: true)])))
        desk.answered(desk.decide[0], word: "yes", picked: [], thread: "t9", now: now)
        desk.look(at: .init(mind: mind([])), now: now.addingTimeInterval(60))
        XCTAssertEqual(desk.came("mnd_1")?.thread, "t9")
        XCTAssertEqual(desk.decide.map(\.id), ["mnd_1"])
    }

    func testWhatWasPickedIsNamed() {
        var desk = self.desk(.init(mind: mind([row("run_1", choices: ["none"], picks: [PickRow(id: "1", name: "Shoes"), PickRow(id: "2", name: "Coffee")])])))
        desk.answered(desk.decide[0], word: "picked", picked: ["1", "2"], thread: "", now: now)
        XCTAssertEqual(desk.came("run_1")?.said, "You: Shoes, Coffee")
    }

    func testANewAnswerIsCountedUntilLookedAt() {
        var desk = self.desk(.init(mind: mind([]), done: [done("run_1", talk: talk("working"))]))
        desk.look(at: .init(mind: mind([]), done: [done("run_1", talk: talk("answered", "Found it."))]), now: now)
        XCTAssertEqual(desk.news, 1)
        desk.lookedAtDone()
        XCTAssertEqual(desk.news, 0)
    }

    func testAnEmailSentTodayIsAmongWhatIsDone() {
        let page = Desk.Page(approvals: [approval("a", state: "done"), approval("b", state: "done", at: 5)])
        XCTAssertEqual(desk(page).done.map(\.text), ["Sent to a@example.org."])
    }

    func testLeavingThePageLetsGoOfWhatWasAnswered() {
        var desk = self.desk(.init(mind: mind([row("run_1", choices: ["yes"])])))
        desk.answered(desk.decide[0], word: "yes", picked: [], thread: "", now: now)
        desk.left()
        desk.look(at: .init(mind: mind([])), now: now)
        XCTAssertEqual(desk.decide, [])
    }

    // MARK: The day

    func testAReportInPlainWordsIsReadAsParts() {
        let parts = Desk.parts(of: card("Report", text: "Today\n- Dentist\n- Choir\n\nMoney\nNothing was paid.\n\nAll is well."))
        XCTAssertEqual(parts.map(\.title), ["Today", "Money", ""])
        XCTAssertEqual(parts[0].lines.map(\.title), ["Dentist", "Choir"])
        XCTAssertEqual(parts[1].empty, "Nothing was paid.")
        XCTAssertEqual(parts[2].empty, "All is well.")
    }

    func testWhatTheBoxDoesNotKnowIsNotShown() {
        let part = CardPart(title: "Today", lines: [CardLine(lead: "", title: "Dentist", detail: "", figure: "")], empty: "", source: "")
        XCTAssertEqual(Desk.line(of: card("R", headline: "?°, ? and dry", parts: [part])), "Today: 1")
        XCTAssertEqual(Desk.line(of: card("R", headline: "Is it on time?", parts: [part])), "Is it on time?")
    }

    func testTheReportWithADayInItComesFirstAndQuestionsAreNotThere() {
        let part = CardPart(title: "Today", lines: [CardLine(lead: "", title: "Dentist", detail: "", figure: "")], empty: "", source: "")
        let day = Desk.day([card("Money", text: "Less"), card("Asks", run: "r", choices: ["yes"]), card("Report", parts: [part])])
        XCTAssertEqual(day.map(\.name), ["Report", "Money"])
    }

    func testCounts() {
        XCTAssertEqual(Desk.count(0, "thing", "things"), "No things")
        XCTAssertEqual(Desk.count(1, "thing", "things"), "One thing")
        XCTAssertEqual(Desk.count(12, "thing", "things"), "12 things")
    }

    // MARK: Conversations

    func testTheirOwnConversationsComeFirst() {
        let list = Conversations(all: [thread("s1", by: true), thread("m1"), thread("s2", by: true), thread("s3", by: true), thread("s4", by: true), thread("s5", by: true, unread: true),
                                       thread("old", archived: true), thread("k", card: "run_1")])
        XCTAssertEqual(list.mine.map(\.id), ["m1"])
        XCTAssertEqual(list.its(whole: false).map(\.id), ["s1", "s2", "s3", "s5"])
        XCTAssertEqual(list.its(whole: true).count, 5)
        XCTAssertEqual(list.archived.map(\.id), ["old"])
        XCTAssertTrue(list.unread)
    }

    func testOnlyAFreshOneOfTheirOwnIsOpenedAgain() {
        let t = UInt64(now.timeIntervalSince1970)
        XCTAssertNil(Conversations(all: [thread("s", at: t, by: true), thread("m", at: t - 1900)]).fresh(now: now))
        XCTAssertEqual(Conversations(all: [thread("s", at: t, by: true), thread("m", at: t - 600)]).fresh(now: now)?.id, "m")
    }
}
