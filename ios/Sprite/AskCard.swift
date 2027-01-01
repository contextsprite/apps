import SwiftUI

/// A note to open from a card.
struct NoteLink: Hashable {
    let id: String
    let title: String
}

/// A thing on Today or Mind. What is answered on it is sent from it, and
/// what comes of it is shown in it: it becomes a conversation only when
/// the person says so.
struct AskCard: View {
    @EnvironmentObject var model: AppModel
    let ask: Ask
    /// The box waits for a word on it.
    var asking = true
    var raised = true
    /// What came of the last answer, and that answer, to send again.
    var came: Desk.Came?
    var retry: (word: String, picked: [String])?
    var other = "Something else\u{2026}"
    let open: Bool
    let toggle: () -> Void
    let openNote: (NoteLink) -> Void
    /// Shows a workflow that waits for a yes.
    var openWorkflow: ((String) -> Void)?
    let send: (String, [String]) async throws -> Void

    @State private var sending = false
    @State private var wrong = ""
    @State private var tried: (word: String, picked: [String])?
    @State private var picked: Set<String> = []
    @State private var writing = false
    @State private var words = ""
    @State private var how = false
    @FocusState private var typing: Bool

    private var line: String {
        guard let came, !asking else { return ask.under }
        return came.text.isEmpty ? came.said : String(came.text.prefix { $0 != "\n" })
    }

    private var thread: String { came?.thread.isEmpty == false ? came?.thread ?? "" : ask.talk.thread }

    var body: some View {
        CalmCard(title: ask.line, line: line, when: ago(ask.at), raised: raised, open: open, toggle: toggle) {
            if !ask.how.isEmpty {
                Button(how ? "Hide how I got here" : "How I got here", systemImage: "point.topleft.down.to.point.bottomright.curvepath") { withAnimation(.snappy) { how.toggle() } }
            }
            if !ask.note.isEmpty {
                Button("Open note", systemImage: "note.text") { openNote(NoteLink(id: ask.note, title: ask.line)) }
            }
            if !thread.isEmpty {
                Button("Continue in chat", systemImage: "bubble.left") { Task { await model.continueInChat(thread, title: ask.line) } }
            }
            if ask.kind == .mind || ask.kind == .missing, asking || ask.own {
                if asking { Button("Remind me tomorrow", systemImage: "clock") { model.leave(ask, later: true) } }
                Button(asking ? "Put away" : "Stop thinking about this", systemImage: "tray.and.arrow.down") { model.leave(ask, later: false) }
            }
            ProblemButton(place: "card")
        } inside: {
            VStack(alignment: .leading, spacing: 12) {
                if !ask.text.isEmpty { Text(AttributedString(sprite: ask.text)).textSelection(.enabled) }
                if let card = model.cards.first(where: { $0.run == ask.id && $0.hasMap }) { CardMap(card: card) }
                if !ask.facts.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(ask.facts, id: \.name) { fact in
                            HStack(alignment: .firstTextBaseline, spacing: 12) {
                                Text(fact.name).foregroundStyle(Color.calmQuiet).frame(width: 48, alignment: .leading)
                                Text(fact.value).textSelection(.enabled)
                            }
                        }
                    }
                    .font(.subheadline)
                }
                if !ask.whole.isEmpty {
                    Text(ask.whole).textSelection(.enabled)
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.calmGround, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
                if !ask.picture.isEmpty { PhotoThumb(id: ask.picture, side: 220) }
                if !ask.next.isEmpty { Text(AttributedString(sprite: ask.next)).font(.subheadline).foregroundStyle(Color.calmQuiet) }
                if how { steps }
                if let came { result(came) }
            }
            answers.padding(.top, 18)
        }
        .onChange(of: writing) { model.writing(on: ask.id, writing) }
        .onDisappear { if writing { model.writing(on: ask.id, false) } }
    }

    /// How Sprite got to it, step by step.
    private var steps: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("How I got here").font(.subheadline.weight(.semibold))
            ForEach(Array(ask.how.enumerated()), id: \.offset) { _, step in
                VStack(alignment: .leading, spacing: 1) {
                    Text(step.step).foregroundStyle(Color.calmQuiet)
                    Text(AttributedString(sprite: step.text))
                }
                .font(.subheadline)
                .accessibilityElement(children: .combine)
            }
        }
        .padding(.top, 6)
    }

    private func result(_ came: Desk.Came) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Divider()
            if !came.said.isEmpty { Text(came.said).font(.subheadline).foregroundStyle(Color.calmQuiet) }
            if !came.text.isEmpty {
                Text(AttributedString(sprite: came.text)).foregroundStyle(came.failed ? Color.calmWrong : Color.primary).textSelection(.enabled)
            }
            Wrap {
                if came.failed, let retry { Button("Try again") { go(retry.word, retry.picked) }.buttonStyle(CalmButton(tone: .main)) }
                if came.undo { Button("Undo") { Task { await model.undo(ask.id) } }.buttonStyle(CalmButton()) }
                if !came.thread.isEmpty { Button("Open the conversation") { model.openThread(came.thread, title: ask.line) }.buttonStyle(CalmButton()) }
            }
        }
        .padding(.top, 4)
    }

    // MARK: Answering

    @ViewBuilder
    private var answers: some View {
        if sending {
            HStack(spacing: 10) {
                ProgressView()
                Text("Sending\u{2026}").foregroundStyle(Color.calmQuiet)
            }
            .frame(minHeight: 44)
        } else if !wrong.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                Text("Your answer did not get through: \(wrong)").font(.subheadline).foregroundStyle(Color.calmWrong)
                Wrap {
                    if let tried { Button("Try again") { go(tried.word, tried.picked) }.buttonStyle(CalmButton(tone: .main)) }
                    Button("Cancel") { wrong = "" }.buttonStyle(CalmButton(tone: .quiet))
                }
            }
        } else if writing {
            VStack(alignment: .leading, spacing: 10) {
                TextField("Tell Sprite in your own words", text: $words, axis: .vertical)
                    .lineLimit(2 ... 8)
                    .focused($typing)
                    .padding(14)
                    .background(Color.calmGround, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                Wrap {
                    Button("Send") { go(said, []) }.buttonStyle(CalmButton(tone: .main)).disabled(said.isEmpty)
                    Button("Cancel") { withAnimation(.snappy) { stopWriting() } }.buttonStyle(CalmButton(tone: .quiet))
                }
            }
            .onAppear { typing = true }
        } else {
            VStack(alignment: .leading, spacing: 12) {
                if asking && !ask.picks.isEmpty { picks }
                Wrap { buttons }
            }
        }
    }

    private var said: String { words.trimmingCharacters(in: .whitespacesAndNewlines) }

    private func stopWriting() {
        typing = false
        writing = false
        words = ""
    }

    private var picks: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(ask.picks, id: \.id) { pick in
                let on = picked.contains(pick.id)
                Button {
                    if on { picked.remove(pick.id) } else { picked.insert(pick.id) }
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: on ? "checkmark.circle.fill" : "circle").font(.title3)
                            .foregroundStyle(on ? Color.accentColor : Color.calmQuiet)
                        Text(pick.name).multilineTextAlignment(.leading)
                        Spacer(minLength: 0)
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }

    @ViewBuilder
    private var buttons: some View {
        if asking {
            if !picked.isEmpty {
                // In the order they stand in.
                let ids = ask.picks.map(\.id).filter(picked.contains)
                Button(ids.count == 1 ? "Only this one" : "These \(ids.count)") { go("picked", ids) }.buttonStyle(CalmButton(tone: .main))
            } else {
                if ask.kind == .missing {
                    Button("Send it now") { model.freshConversation() }.buttonStyle(CalmButton(tone: .main))
                }
                ForEach(Array(ask.choices.enumerated()), id: \.offset) { index, choice in
                    Button(choice.label) { go(choice.word, []) }
                        .buttonStyle(CalmButton(tone: index == 0 && ask.picks.isEmpty && ask.kind != .missing ? .main : .plain))
                }
            }
            if ask.kind == .workflow, let openWorkflow {
                Button("See what it does") { openWorkflow(String(ask.id.dropFirst("workflow:".count))) }.buttonStyle(CalmButton(tone: .quiet))
            }
        }
        if ask.own, ask.talk.state != "working" {
            Button(asking || came == nil ? other : "Say something else\u{2026}") { withAnimation(.snappy) { writing = true } }
                .buttonStyle(CalmButton(tone: asking && ask.choices.isEmpty && ask.picks.isEmpty ? .main : .quiet))
        }
    }

    private func go(_ word: String, _ ids: [String]) {
        sending = true
        wrong = ""
        tried = (word, ids)
        Task {
            do {
                try await send(word, ids)
                picked = []
                stopWriting()
            } catch { wrong = model.text(error) }
            sending = false
        }
    }
}

/// Work that takes longer is one line, until there is something to say.
struct WorkingRow: View {
    let title: String

    var body: some View {
        HStack(spacing: 12) {
            Text(AttributedString(sprite: title)).lineLimit(2)
            Spacer(minLength: 8)
            ProgressView().controlSize(.small)
            Text("Working on it").font(.footnote).foregroundStyle(Color.calmQuiet)
        }
        .padding(.horizontal, 18)
        .frame(minHeight: 52)
        .background(Color.calmSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .padding(.bottom, 10)
        .accessibilityElement(children: .combine)
    }
}
