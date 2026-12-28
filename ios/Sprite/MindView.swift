import SwiftUI

extension Color {
    /// The Mind page is Sprite's own place: deep navy in light and dark mode.
    static let mindGround = Color(red: 0x1E / 255, green: 0x28 / 255, blue: 0x44 / 255)
    static let mindRaised = Color(red: 0x3B / 255, green: 0x49 / 255, blue: 0x70 / 255)
    static let mindQuiet = Color(red: 0xB4 / 255, green: 0xC0 / 255, blue: 0xDA / 255)
}

/// What is on Sprite's mind, as sections of the Mind page's list: first
/// what it needs from the person, with the answers to tap, then the rest,
/// short. All in one size: the order and the headings say what comes first.
/// A tap opens what Sprite makes of a thing.
struct MindSections: View {
    @EnvironmentObject var model: AppModel
    let mind: MindPage
    /// Runs a card on the page shows already, with a map.
    let shown: Set<String>
    /// The page has the heading "Needs you" already.
    let headed: Bool
    @Binding var open: String?
    /// The matter whose steps are shown on a page of their own.
    @Binding var path: MindRow?
    @State private var all = false

    private static let first = 3

    private var things: [MindRow] {
        mind.things.filter { !shown.contains($0.id) && $0.id != model.leaving?.thing.id }
    }

    var body: some View {
        let asking = things.filter(\.asks)
        let others = things.filter { !$0.asks }
        if !asking.isEmpty {
            Section {
                rows(asking)
            } header: {
                if !headed { MindHeader("Needs you") }
            }
        } else if !headed {
            Section {
                Text("Nothing needs you right now.").font(.headline).padding(.vertical, 6).mindRow()
            }
        }
        if !others.isEmpty {
            Section {
                rows(all ? others : Array(others.prefix(Self.first)))
                if !all && others.count > Self.first {
                    Button("\(others.count - Self.first) more") { withAnimation(.snappy) { all = true } }
                        .buttonStyle(.borderless)
                        .font(.subheadline.weight(.semibold)).tint(.spriteSky)
                        .frame(minHeight: 36)
                        .mindRow()
                }
            } header: { MindHeader("Keeping an eye on") }
        }
        if !mind.missing.isEmpty {
            Section {
                ForEach(mind.missing, id: \.id) { thing in
                    MissingRow(thing: thing).mindRow(line: true)
                }
            } header: { MindHeader("I'm missing") }
        }
        if !mind.thoughts.isEmpty {
            Section {
                ForEach(Array(mind.thoughts.prefix(4).enumerated()), id: \.offset) { _, thought in
                    ThoughtView(thought: thought).mindRow()
                }
            } header: { MindHeader("Going through my head") }
        }
        Section {
            NavigationLink {
                MattersView()
            } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text("What I think matters to you").font(.headline)
                    if !mind.guesses.isEmpty {
                        Text(mind.guesses.count == 1 ? "One thing I'd like you to check" : "\(mind.guesses.count) things I'd like you to check")
                            .font(.subheadline).foregroundStyle(Color.mindQuiet)
                    }
                }
                .padding(.vertical, 6)
            }
            .mindRow(line: true)
        }
    }

    private func rows(_ list: [MindRow]) -> some View {
        ForEach(list, id: \.id) { thing in
            MindThingView(thing: thing, open: open == thing.id) {
                withAnimation(.snappy) { open = open == thing.id ? nil : thing.id }
            } how: {
                path = thing
            }
            .mindRow(line: true)
            .swipeActions(edge: .trailing) {
                Button("Put away") { model.leave(mind: thing, later: false) }.tint(.mindRaised)
                Button("Tomorrow") { model.leave(mind: thing, later: true) }.tint(.spriteNavy)
            }
        }
    }
}

extension MindRow {
    /// Whether Sprite waits for the person's word on it. A matter from
    /// before questions had answers to tap says so only in what comes next.
    var asks: Bool {
        !choices.isEmpty || !picks.isEmpty || (own && next.localizedCaseInsensitiveContains("your answer"))
    }
}

/// Said for a few seconds after something left the page.
struct LeavingBar: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        if let leaving = model.leaving {
            HStack {
                Text(leaving.later ? "Back tomorrow" : "Put away").font(.subheadline)
                Spacer()
                Button("Undo") { withAnimation(.snappy) { model.undoLeaving() } }
                    .font(.subheadline.bold())
                    .frame(minHeight: 44)
            }
            .foregroundStyle(Color.spriteNavy)
            .tint(.spriteNavy)
            .padding(.horizontal, 16)
            .background(.white, in: RoundedRectangle(cornerRadius: 16))
            .padding(.horizontal, 16)
            .padding(.bottom, 8)
        }
    }
}

/// A heading on the Mind page, in Sprite's voice.
struct MindHeader: View {
    let title: String

    init(_ title: String) { self.title = title }

    var body: some View {
        Text(title).font(.title3.bold()).foregroundStyle(.white).textCase(nil).padding(.top, 14)
    }
}

extension View {
    /// A row on the navy ground; `line`: with a line under it.
    func mindRow(line: Bool = false) -> some View {
        listRowBackground(Color.mindGround)
            .listRowSeparator(line ? .automatic : .hidden)
            .listRowSeparatorTint(.mindRaised)
    }
}

private struct MindThingView: View {
    @EnvironmentObject var model: AppModel
    let thing: MindRow
    let open: Bool
    let toggle: () -> Void
    let how: () -> Void

    /// With things to pick from below it, the list of them in the text goes.
    private var think: String {
        thing.picks.isEmpty ? thing.think : String(thing.think.prefix { $0 != "\n" })
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Button(action: toggle) {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text(AttributedString(sprite: thing.line))
                            .font(thing.asks ? .body.weight(.semibold) : .body)
                            .foregroundStyle(.white)
                            .multilineTextAlignment(.leading)
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.right")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(Color.mindQuiet)
                            .rotationEffect(.degrees(open ? 90 : 0))
                            .accessibilityHidden(true)
                    }
                    if thing.asks && !open && !think.isEmpty {
                        Text(AttributedString(sprite: think))
                            .font(.subheadline)
                            .foregroundStyle(Color.mindQuiet)
                            .multilineTextAlignment(.leading)
                            .lineLimit(2)
                    }
                }
                .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(thing.asks ? "Waiting for you" : "")
            .accessibilityHint(open ? "Close" : "Read more")
            if open && !think.isEmpty {
                Text(AttributedString(sprite: think)).font(.callout).foregroundStyle(Color.mindQuiet).textSelection(.enabled)
            }
            // Who rang is part of the question.
            if !thing.picture.isEmpty { PhotoThumb(id: thing.picture, side: 220) }
            if open && !thing.next.isEmpty && !thing.asks {
                Text(AttributedString(sprite: thing.next)).font(.subheadline.weight(.semibold)).foregroundStyle(Color.spriteSky)
            }
            if !thing.choices.isEmpty || !thing.picks.isEmpty {
                MindAnswers(thing: thing)
            } else if thing.asks {
                Button("Reply", action: how).buttonStyle(MindPill(main: true))
            }
            if open {
                HStack(spacing: 22) {
                    link("Tomorrow") { model.leave(mind: thing, later: true) }
                    link("Put away") { model.leave(mind: thing, later: false) }
                    if thing.own { link("How I got there", action: how) }
                }
            }
        }
        .padding(.vertical, 6)
    }

    // A button of its own style: any other would make all of the row lead there.
    private func link(_ title: String, action: @escaping () -> Void) -> some View {
        Button(title) { withAnimation(.snappy) { action() } }
            .buttonStyle(.borderless)
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(Color.spriteSky)
            .frame(minHeight: 36)
    }
}

/// The words a thing can be answered with, the first one the likeliest.
/// Of several things, such as parcels, the ones that hold are ticked first.
private struct MindAnswers: View {
    @EnvironmentObject var model: AppModel
    let thing: MindRow
    @State private var answering = false
    @State private var picked: Set<String> = []

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(thing.picks, id: \.id) { pick in
                let on = picked.contains(pick.id)
                Button {
                    if on { picked.remove(pick.id) } else { picked.insert(pick.id) }
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: on ? "checkmark.circle.fill" : "circle")
                            .font(.title3)
                            .foregroundStyle(on ? Color.spriteAmber : Color.mindQuiet)
                        Text(pick.name).foregroundStyle(.white).multilineTextAlignment(.leading)
                        Spacer(minLength: 0)
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
            if picked.isEmpty {
                // One under the other when they do not fit beside each other.
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) { buttons }
                    VStack(alignment: .leading, spacing: 8) { buttons }
                }
            } else {
                Button(picked.count == 1 ? "Only this one" : "These \(picked.count)") {
                    // In the order they stand in.
                    answer("picked", thing.picks.map(\.id).filter(picked.contains))
                }
                .buttonStyle(MindPill(main: true))
            }
        }
        .disabled(answering)
        .opacity(answering ? 0.5 : 1)
    }

    private var buttons: some View {
        ForEach(Array(thing.choices.enumerated()), id: \.offset) { index, word in
            Button(word.prefix(1).uppercased() + word.dropFirst()) { answer(word) }
                .buttonStyle(MindPill(main: index == 0 && thing.picks.isEmpty))
        }
    }

    private func answer(_ word: String, _ ids: [String] = []) {
        answering = true
        Task {
            _ = await model.answer(mind: thing, word: word, picked: ids)
            answering = false
        }
    }
}

private struct MindPill: ButtonStyle {
    var main = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .lineLimit(1)
            .foregroundStyle(main ? Color.spriteNavy : .white)
            .padding(.horizontal, 16)
            .frame(minHeight: 44)
            .background(main ? Color.spriteAmber : Color.mindRaised, in: Capsule())
            .contentShape(Capsule())
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}

/// Something Sprite waits to be handed: it is sent in the conversation.
private struct MissingRow: View {
    @EnvironmentObject var model: AppModel
    let thing: MindRow

    var body: some View {
        HStack(spacing: 14) {
            VStack(alignment: .leading, spacing: 2) {
                Text(AttributedString(sprite: thing.line)).font(.callout.weight(.semibold))
                if !thing.think.isEmpty {
                    Text(AttributedString(sprite: thing.think)).font(.subheadline).foregroundStyle(Color.mindQuiet)
                }
            }
            Spacer(minLength: 0)
            Button("Send") {
                model.chatPath = NavigationPath()
                model.tab = 4
            }
            .buttonStyle(MindPill())
        }
        .padding(.vertical, 6)
        .swipeActions(edge: .trailing) {
            ForEach(thing.choices, id: \.self) { word in
                Button(word.prefix(1).uppercased() + word.dropFirst()) {
                    Task { await model.answer(mind: thing, word: word) }
                }
                .tint(.mindRaised)
            }
        }
    }
}

private struct ThoughtView: View {
    @EnvironmentObject var model: AppModel
    let thought: ThoughtRow

    private var when: String {
        let at = Date(timeIntervalSince1970: TimeInterval(thought.at))
        return Calendar.current.isDateInToday(at)
            ? at.formatted(.dateTime.hour().minute())
            : at.formatted(.dateTime.weekday(.wide).hour().minute())
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(when).font(.footnote).foregroundStyle(Color.mindQuiet)
            Text(AttributedString(sprite: thought.text)).font(.callout)
            if thought.thread.isEmpty {
                Text(thought.came).font(.subheadline.weight(.semibold)).foregroundStyle(Color.spriteSky)
            } else {
                Button(thought.came) { model.openThread(thought.thread, title: "Sprite") }
                    .buttonStyle(.borderless)
                    .font(.subheadline.weight(.semibold)).tint(.spriteSky)
            }
        }
        .padding(.vertical, 5)
    }
}

/// How Sprite got to a matter, step by step, and where to set it straight.
struct ThoughtPathView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    let id: String
    let first: MindRow
    @State private var words = ""
    @State private var sending = false

    private var thing: MindRow { model.mind?.things.first { $0.id == id } ?? first }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                Text(AttributedString(sprite: thing.line)).font(.title.bold())
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(thing.how.enumerated()), id: \.offset) { index, step in
                        HStack(alignment: .top, spacing: 14) {
                            VStack(spacing: 6) {
                                Circle()
                                    .fill(index == thing.how.count - 1 ? Color.spriteAmber : .spriteSky)
                                    .frame(width: 12, height: 12)
                                    .padding(.top, 4)
                                if index < thing.how.count - 1 {
                                    Rectangle().fill(Color.mindRaised).frame(width: 2).frame(maxHeight: .infinity)
                                }
                            }
                            .accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 4) {
                                Text(step.step).font(.subheadline.weight(.semibold)).foregroundStyle(Color.spriteSky)
                                Text(AttributedString(sprite: step.text))
                            }
                            .padding(.bottom, 22)
                        }
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityElement(children: .combine)
                    }
                    if thing.how.isEmpty || !thing.note.isEmpty { Text(AttributedString(sprite: thing.think)) }
                }
                if !thing.choices.isEmpty { MindAnswers(thing: thing) }
                if !thing.note.isEmpty {
                    NavigationLink("Open the note") { NoteView(id: thing.note, title: thing.line) }
                        .font(.subheadline.weight(.semibold)).tint(.spriteSky)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(20)
        }
        .safeAreaInset(edge: .bottom) {
            HStack(spacing: 8) {
                TextField("Set me straight", text: $words, axis: .vertical)
                    .lineLimit(1 ... 4)
                    .padding(.horizontal, 18).padding(.vertical, 12)
                    .background(Color.spriteNavy, in: RoundedRectangle(cornerRadius: 24))
                    .overlay(RoundedRectangle(cornerRadius: 24).strokeBorder(Color.mindQuiet.opacity(0.6)))
                Button(action: send) {
                    Image(systemName: "arrow.up").font(.headline).foregroundStyle(Color.spriteNavy)
                        .frame(width: 44, height: 44).background(Color.spriteAmber, in: Circle())
                }
                .accessibilityLabel("Send")
                .disabled(sending || said.isEmpty)
                .opacity(said.isEmpty ? 0.4 : 1)
            }
            .padding(.horizontal, 16).padding(.vertical, 10)
            .background(Color.mindGround)
        }
        .mindGround()
        .toolbar {
            Button("Put away") {
                Task {
                    await model.putAway(mind: id)
                    dismiss()
                }
            }
        }
    }

    private var said: String { words.trimmingCharacters(in: .whitespacesAndNewlines) }

    private func send() {
        sending = true
        let word = said
        Task {
            if await model.answer(mind: thing, word: word) { words = "" }
            sending = false
        }
    }
}

/// What Sprite goes by: its guesses to confirm, and what it was told.
private struct MattersView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        let mind = model.mind ?? MindPage(things: [], missing: [], thoughts: [], guesses: [], told: [], how: "", model: false)
        List {
            if !mind.guesses.isEmpty {
                Section {
                    ForEach(mind.guesses, id: \.id) { guess in
                        VStack(alignment: .leading, spacing: 8) {
                            Text(AttributedString(sprite: guess.text)).font(.headline)
                            Text(AttributedString(sprite: guess.why)).font(.subheadline).foregroundStyle(Color.mindQuiet)
                            HStack(spacing: 8) {
                                Button("That's right") { answer(guess, "yes") }.buttonStyle(MindPill(main: true))
                                Button("No") { answer(guess, "no") }.buttonStyle(MindPill())
                            }
                        }
                        .padding(.vertical, 8)
                        .mindRow(line: true)
                    }
                } header: { MindHeader("I worked this out. Is it right?") }
            }
            Section {
                if mind.told.isEmpty {
                    Text("Nothing yet. Say it in our chat, like \u{201C}nothing after ten at night\u{201D}.")
                        .foregroundStyle(Color.mindQuiet)
                        .mindRow()
                }
                ForEach(mind.told, id: \.id) { rule in
                    Text(AttributedString(sprite: rule.text)).padding(.vertical, 6).mindRow(line: true)
                        .swipeActions { Button("Forget", role: .destructive) { Task { await model.putAway(mind: rule.id) } } }
                }
                if !mind.how.isEmpty {
                    NavigationLink("Write in it yourself") { NoteView(id: mind.how, title: "How I like things") }
                        .font(.subheadline.weight(.semibold)).foregroundStyle(Color.spriteSky)
                        .mindRow(line: true)
                }
            } header: { MindHeader("I go by this") }
            Section {
                ForEach(["How you feel", "What others at home are doing"], id: \.self) { line in
                    Text(line).padding(.vertical, 6).mindRow(line: true)
                }
            } header: { MindHeader("I leave these alone") }
        }
        .listStyle(.plain)
        .navigationTitle("What I think matters to you")
        .navigationBarTitleDisplayMode(.inline)
        .mindGround()
    }

    private func answer(_ guess: MindNoteRow, _ word: String) {
        Task { await model.answer(guess: guess.id, word: word) }
    }
}

extension View {
    /// The navy ground of the Mind page, with light words in every mode.
    func mindGround() -> some View {
        scrollContentBackground(.hidden)
            .background(Color.mindGround.ignoresSafeArea())
            .toolbarBackground(Color.mindGround, for: .navigationBar)
            .toolbarColorScheme(.dark, for: .navigationBar)
            .environment(\.colorScheme, .dark)
            .tint(.spriteSky)
    }
}
