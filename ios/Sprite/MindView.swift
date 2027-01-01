import SwiftUI

/// The Mind tab: what Sprite is thinking about. Nothing here waits for the
/// person: what does is on Today. Each thing can be opened, asked about
/// and let go.
struct MindView: View {
    @EnvironmentObject var model: AppModel
    @State private var path: [Place] = []
    @State private var opened: [String: Bool] = [:]
    @State private var all = false
    private static let few = 3

    enum Place: Hashable {
        case rules
        case note(NoteLink)
    }

    var body: some View {
        NavigationStack(path: $path) {
            CalmPage(title: "Mind", lead: lead) {
                if let mind = model.mind { page(mind) }
            }
            .refreshable { await model.loadToday() }
            .safeAreaInset(edge: .bottom) { ToastBar() }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu { ProblemButton(place: "Mind") } label: { Label("More", systemImage: "ellipsis.circle") }
                }
            }
            .navigationDestination(for: Place.self) { place in
                switch place {
                case .rules: RulesView(openNote: { path.append(.note($0)) })
                case .note(let note): NoteView(id: note.id, title: note.title)
                }
            }
            .task { await model.loadToday() }
        }
        .shut(model.locked || model.offline)
    }

    private var quiet: [MindRow] { (model.mind?.things ?? []).filter { !$0.asks && $0.id != model.leaving?.thing.id } }

    private var lead: String {
        guard model.mind != nil else { return model.todayLoaded ? "Your box needs an update before it can show what it thinks about." : "" }
        let asks = model.desk.count
        return (quiet.isEmpty ? "Nothing in particular on my mind." : Desk.count(quiet.count, "thing", "things") + " on my mind.")
            + (asks == 0 ? "" : " " + Desk.count(asks, "question is", "questions are") + " waiting for you on Today.")
    }

    @ViewBuilder
    private func page(_ mind: MindPage) -> some View {
        let big = quiet.filter { $0.weight >= 3 }
        let small = quiet.filter { $0.weight < 3 }
        if !big.isEmpty {
            CalmHeading("Thinking about")
            ForEach(Array(big.enumerated()), id: \.element.id) { index, thing in card(thing, raised: true, first: index == 0) }
        }
        if !small.isEmpty {
            CalmHeading("Keeping an eye on")
            ForEach(all ? small : Array(small.prefix(Self.few)), id: \.id) { card($0, raised: false, first: false) }
            if small.count > Self.few {
                Button(all ? "Show fewer" : "Show \(small.count - Self.few) more") { withAnimation(.snappy) { all.toggle() } }
                    .buttonStyle(CalmButton(tone: .quiet)).padding(.leading, -6)
            }
        }
        if !mind.guesses.isEmpty {
            CalmHeading("I may have noticed")
            ForEach(mind.guesses, id: \.id) { GuessCard(guess: $0) }
        }
        if !mind.thoughts.isEmpty {
            CalmHeading("Lately")
            ForEach(Array(mind.thoughts.prefix(6).enumerated()), id: \.offset) { _, thought in
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    Text(ago(thought.at)).font(.footnote).foregroundStyle(Color.calmQuiet).frame(width: 74, alignment: .leading)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(AttributedString(sprite: thought.text))
                        if !thought.thread.isEmpty {
                            Button(thought.came.isEmpty ? "Open the conversation" : thought.came) { model.openThread(thought.thread, title: "Sprite") }
                                .buttonStyle(CalmButton(tone: .quiet)).padding(.leading, -6)
                        }
                    }
                }
                .padding(.vertical, 6)
            }
        }
        CalmHeading("More")
        Button { path.append(.rules) } label: {
            CalmRow(title: "What I go by", detail: mind.told.isEmpty ? "" : Desk.count(mind.told.count, "thing", "things") + " you told me")
        }
        .buttonStyle(.plain)
        if !mind.model {
            Button { model.openSettings(.model) } label: {
                CalmRow(title: "Add a model key", detail: "Without one, Sprite does not think by itself.")
            }
            .buttonStyle(.plain)
        }
    }

    @ViewBuilder
    private func card(_ thing: MindRow, raised: Bool, first: Bool) -> some View {
        let ask = Ask(thing)
        let open = opened[thing.id] ?? first
        let said = model.toldOnMind[thing.id]
        AskCard(ask: ask, asking: false, raised: raised, came: came(thing, said), retry: said.map { (word: $0, picked: []) }, other: "Tell me more about this\u{2026}",
                open: open, toggle: { opened[thing.id] = !open }, openNote: { path.append(.note($0)) }) { word, _ in
            try await model.tell(ask, word)
        }
    }

    private func came(_ thing: MindRow, _ said: String?) -> Desk.Came? {
        let you = said.map { "You: " + $0 } ?? ""
        switch thing.talk.state {
        case "answered": return Desk.Came(said: you, text: thing.talk.text)
        case "failed": return Desk.Came(said: you, text: thing.talk.text, failed: true)
        case "working": return Desk.Came(said: you, text: "Working on it\u{2026}")
        default: return nil
        }
    }
}

/// Something Sprite worked out about the person, and asks whether it is right.
private struct GuessCard: View {
    @EnvironmentObject var model: AppModel
    let guess: MindNoteRow
    @State private var open = false
    @State private var sending = false

    var body: some View {
        CalmCard(title: guess.text, line: guess.why, raised: false, open: open, toggle: { open.toggle() }) {
            EmptyView()
        } inside: {
            VStack(alignment: .leading, spacing: 16) {
                if !guess.why.isEmpty { Text(AttributedString(sprite: guess.why)) }
                Wrap {
                    Button("That\u{2019}s right") { answer("yes") }.buttonStyle(CalmButton())
                    Button("Not really") { answer("no") }.buttonStyle(CalmButton())
                }
                .disabled(sending)
            }
        }
    }

    private func answer(_ word: String) {
        sending = true
        Task {
            await model.answer(guess: guess.id, word: word)
            sending = false
        }
    }
}

/// What the person told Sprite about how they like things.
private struct RulesView: View {
    @EnvironmentObject var model: AppModel
    let openNote: (NoteLink) -> Void

    var body: some View {
        let told = model.mind?.told ?? []
        let how = model.mind?.how ?? ""
        CalmPage(title: "What I go by", lead: told.isEmpty ? "Nothing yet. Say it in a conversation, like \u{201C}Nothing after ten at night\u{201D}." : "What you told me about how you like things.") {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(told, id: \.id) { rule in
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text(AttributedString(sprite: rule.text))
                        Spacer(minLength: 8)
                        Button("Forget") { Task { await model.putAway(mind: rule.id) } }.buttonStyle(CalmButton(tone: .quiet))
                    }
                }
                if !how.isEmpty {
                    Button("Write it yourself") { openNote(NoteLink(id: how, title: "How I like things")) }.buttonStyle(CalmButton()).padding(.top, 16)
                }
            }
            .padding(.top, 20)
        }
    }
}
