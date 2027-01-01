import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

enum ChatPlace: Hashable {
    case list
}

/// The Sprite tab: one conversation, and from it the others. There is no
/// standing one: a new one is empty, and is kept from the first thing
/// said in it.
struct ChatView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        NavigationStack(path: $model.chatPath) {
            Conversation(open: model.chat)
                .id(model.chat.key)
                .navigationDestination(for: String.self) { WorkflowView(id: $0) }
                .navigationDestination(for: ChatPlace.self) { _ in ConversationsView() }
        }
    }
}

/// The conversations: the person's own first, then those Sprite began,
/// and the archived ones when asked for.
struct ConversationsView: View {
    @EnvironmentObject var model: AppModel
    @State private var find = ""
    @State private var found: [ThreadRow]?
    @State private var allIts = false
    @State private var old = false
    @State private var deleting: ThreadRow?

    var body: some View {
        let list = Conversations(all: found ?? model.threads)
        List {
            if found != nil {
                rows(list.all)
            } else {
                rows(list.mine)
                let its = list.its(whole: allIts), more = list.its(whole: true).count - its.count
                if !its.isEmpty {
                    Section {
                        rows(its)
                        if more > 0 { quiet("Show \(more) more") { allIts = true } }
                    } header: { heading("Started by Sprite") }
                }
                if !list.archived.isEmpty {
                    Section {
                        if old { rows(list.archived) } else { quiet("Show archived (\(list.archived.count))") { old = true } }
                    } header: { if old { heading("Archived") } }
                }
            }
        }
        .listStyle(.plain)
        .calmList()
        .overlay {
            if list.all.isEmpty {
                if found != nil { ContentUnavailableView.search(text: find) } else { ContentUnavailableView("No conversations yet", systemImage: "bubble.left") }
            }
        }
        .navigationTitle("Conversations")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $find, placement: .navigationBarDrawer(displayMode: .always), prompt: "Find in conversations")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("New conversation", systemImage: "square.and.pencil") { model.freshConversation() }
            }
        }
        .safeAreaInset(edge: .bottom) { ToastBar() }
        .confirmationDialog("Delete \u{201C}\(deleting?.name ?? "")\u{201D}?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { thread in
            Button("Delete", role: .destructive) {
                Task {
                    await model.delete(conversation: thread.id)
                    await search()
                }
            }
        }
        .task { await model.loadThreads() }
        .task(id: find) {
            // Not a question to the box for every letter.
            if !find.isEmpty { try? await Task.sleep(for: .milliseconds(300)) }
            if !Task.isCancelled { await search() }
        }
        .refreshable { await model.loadThreads() }
    }

    private func search() async {
        let words = find.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty else { found = nil; return }
        do {
            let list = try await model.core { try $0.conversations(find: words) }
            if !Task.isCancelled { found = list }
        } catch { model.show(error) }
    }

    private func heading(_ title: String) -> some View {
        Text(title).font(.footnote.weight(.bold)).textCase(.uppercase).tracking(0.9).foregroundStyle(Color.primary.opacity(0.86))
    }

    private func quiet(_ title: String, run: @escaping () -> Void) -> some View {
        Button(title) { withAnimation(.snappy) { run() } }
            .foregroundStyle(Color.calmQuiet)
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
    }

    private func rows(_ threads: [ThreadRow]) -> some View {
        ForEach(threads, id: \.id) { thread in
            Button { model.openThread(thread.id, title: thread.name) } label: {
                HStack(spacing: 10) {
                    Text(thread.name).lineLimit(1)
                    Spacer(minLength: 8)
                    if thread.unread { Circle().fill(Color.spriteAmber).frame(width: 8, height: 8).accessibilityLabel("New answer") }
                    Text(ago(thread.at)).font(.footnote).foregroundStyle(Color.calmQuiet)
                }
                .frame(minHeight: 36)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
            .swipeActions(edge: .trailing) {
                Button("Delete", role: .destructive) { deleting = thread }
                Button(thread.archived ? "Bring back" : "Archive") {
                    Task {
                        await model.archive(conversation: thread.id, !thread.archived)
                        await search()
                    }
                }
            }
        }
    }
}

extension ThreadRow {
    var name: String { title.isEmpty ? "New conversation" : title }
}

/// One conversation with the box. What the
/// person says is kept on the box; its model answers there, and the
/// answer shows up here.
struct Conversation: View {
    @EnvironmentObject var model: AppModel
    let open: AppModel.OpenChat
    /// It lies over the page it was opened from, and is closed to go back there.
    var over = false
    @State private var messages: [ChatRow] = []
    @State private var hasModel = true
    @State private var loaded = false
    @State private var draft = ""
    /// What the person just sent, shown at once while the box takes it.
    @State private var sending: String?
    /// Files the box has taken, to go with what is said next.
    @State private var attached: [ChatFileRow] = []
    /// How many files are on their way to the box.
    @State private var attaching = 0
    @State private var pickingFiles = false
    @State private var pickingPhotos = false
    @State private var picked: [PhotosPickerItem] = []
    @State private var camera = false
    @State private var problem: String?
    @State private var forgetting = false
    /// Whether the keyboard is up for the message field.
    @State private var writing = false
    /// Whether this conversation is the page in front.
    @State private var shown = true
    @StateObject private var recorder = VoiceRecorder()
    @ObservedObject private var call = CallModel.shared
    /// A voice note is being written down.
    @State private var hearing = false

    /// The most files that go with one message; the box takes no more.
    private static let most = 4

    var body: some View {
        content
            .background(Color.calmGround.ignoresSafeArea())
            // The message field sits in the bottom safe area: it rides the
            // keyboard, and the conversation scrolls behind it.
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if hasModel { composer }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if over {
                    ToolbarItem(placement: .topBarLeading) { more }
                    ToolbarItem(placement: .topBarTrailing) { Button("Done") { model.over = nil }.fontWeight(.semibold) }
                } else {
                    ToolbarItem(placement: .topBarLeading) { others }
                    ToolbarItemGroup(placement: .topBarTrailing) {
                        handset
                        if thread != nil { more }
                        Button("New conversation", systemImage: "square.and.pencil") { model.freshConversation() }
                            .disabled(thread == nil)
                    }
                }
            }
            // Words not sent yet are not lost to a swipe.
            .interactiveDismissDisabled(over && hasWords)
            // Asked on the page, not on the menu, which is gone by the time it shows.
            .confirmationDialog("Delete \u{201C}\(title)\u{201D}?", isPresented: $forgetting, titleVisibility: .visible) {
                Button("Delete", role: .destructive) { if let thread { Task { await model.delete(conversation: thread) } } }
            }
            .photosPicker(isPresented: $pickingPhotos, selection: $picked, maxSelectionCount: max(1, Self.most - attached.count - attaching), matching: .images)
            .onChange(of: picked) { attachPicked() }
            .fileImporter(isPresented: $pickingFiles, allowedContentTypes: [.pdf, .commaSeparatedText, .text, .image], allowsMultipleSelection: true) { result in
                if case .success(let urls) = result { for url in urls { attach(url) } }
            }
            // A call in this conversation is the whole screen.
            .fullScreenCover(isPresented: Binding(get: { call.on && call.thread == thread }, set: { _ in })) {
                CallView()
            }
            .fullScreenCover(isPresented: $camera) {
                CameraPicker { image in
                    camera = false
                    if let image { attach(photos: [image]) }
                }
                .ignoresSafeArea()
            }
            .task(id: thread) { await follow() }
            .onChange(of: hasWords) { if !over { model.drafting = hasWords } }
            .onAppear {
                shown = true
                if !over { model.drafting = hasWords }
            }
            .safeAreaInset(edge: .top, spacing: 0) { if model.toast != nil { ToastBar().padding(.top, 8) } }
            .onDisappear { shown = false; writing = false; recorder.cancel() }
    }

    /// Nil: a new one, not kept yet.
    private var thread: String? { model.chat.key == open.key ? model.chat.thread : open.thread }

    /// Its name as the box has it now: it gives a new one a proper title
    /// after the first answer.
    private var title: String {
        guard let thread else { return "New conversation" }
        if let known = model.threads.first(where: { $0.id == thread }), !known.title.isEmpty { return known.title }
        return open.title.isEmpty ? "New conversation" : open.title
    }

    private var archived: Bool { model.threads.first { $0.id == thread }?.archived ?? false }

    private var hasWords: Bool { !draft.isEmpty || !attached.isEmpty || attaching > 0 || sending != nil }

    /// The way to the other conversations.
    private var others: some View {
        NavigationLink(value: ChatPlace.list) {
            Image(systemName: "line.3.horizontal")
                .overlay(alignment: .topTrailing) {
                    if Conversations(all: model.threads).unread {
                        Circle().fill(Color.spriteAmber).frame(width: 8, height: 8).offset(x: 5, y: -4)
                    }
                }
        }
        // The keyboard is put away before the page changes. Left up, it
        // comes back with this page and stands over the message field.
        .simultaneousGesture(TapGesture().onEnded { putAway() })
        .accessibilityLabel("Conversations")
    }

    /// Talk with Sprite out loud, in this conversation. One call at a time.
    /// A new conversation is kept for it, unless nothing gets said.
    @ViewBuilder
    private var handset: some View {
        if hasModel {
            Button {
                hideKeyboard()
                let key = open.key
                Task {
                    await call.start(model, thread: thread, title: title) { made in
                        if model.chat.key == key { model.chat.thread = made }
                    }
                }
            } label: {
                Image(systemName: "phone")
            }
            .disabled(call.on)
            .accessibilityLabel("Talk with Sprite")
        }
    }

    private var more: some View {
        Menu {
            if over { Button("Continue in the Sprite tab", systemImage: "bubble.left") { Task { await model.keepOver() } } }
            // What is said on a card is no conversation of its own, and goes with the card.
            if !over || model.threads.contains(where: { $0.id == thread }) {
                Button(archived ? "Bring back" : "Archive", systemImage: archived ? "tray.and.arrow.up" : "archivebox") {
                    if let thread { Task { await model.archive(conversation: thread, !archived) } }
                }
                Button("Delete\u{2026}", systemImage: "trash", role: .destructive) { forgetting = true }
            }
            ProblemButton(place: "Sprite")
        } label: {
            Image(systemName: "ellipsis.circle")
        }
        .accessibilityLabel("More")
    }

    /// The answer the box is working on now, if any.
    private var answering: ChatRow? { messages.last { $0.thinking } }

    /// Said while an answer was being worked on: it waits on the box for its turn.
    private func queued(_ message: ChatRow) -> Bool {
        guard message.mine, let answering else { return false }
        return message.seq > answering.seq
    }

    /// Stop the answer being worked on; what waits is answered next.
    private func stop() {
        Task {
            guard let id = thread else { return }
            do { try await model.core { try $0.chatStop(thread: id) } } catch { problem = model.text(error) }
            _ = await load()
        }
    }

    private func putAway() {
        writing = false
        hideKeyboard()
    }

    @ViewBuilder
    private var content: some View {
        if loaded && !hasModel {
            needsKey
        } else if (loaded || thread == nil) && messages.isEmpty && sending == nil {
            empty
        } else {
            conversation
        }
    }

    private var conversation: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: 14) {
                    ForEach(messages, id: \.seq) { message in
                        // On an answer that is whole, not on what the person said.
                        let answer = !message.mine && !message.thinking
                        VStack(alignment: .leading, spacing: 0) {
                            ChatBubble(message: message, queued: queued(message)) { stop() }
                            // Holding the words selects them, so the menu is also under the answer.
                            if answer {
                                Menu {
                                    ProblemButton(place: "chat", about: .answer(thread: thread ?? "", seq: message.seq))
                                } label: {
                                    Image(systemName: "ellipsis").font(.footnote).foregroundStyle(.secondary)
                                        .frame(width: 44, height: 30, alignment: .leading)
                                        .contentShape(Rectangle())
                                }
                                .accessibilityLabel("More")
                            }
                        }
                        .id(message.seq)
                        .contextMenu {
                            if answer {
                                ProblemButton(place: "chat", about: .answer(thread: thread ?? "", seq: message.seq))
                            }
                        }
                    }
                    if let sending {
                        ChatBubble(message: ChatRow(seq: 0, at: 0, mine: true, text: sending, thinking: false, failed: false, stopped: false, doing: "", waits: [], files: attached, cards: []))
                            .opacity(0.6)
                    }
                    Color.clear.frame(height: 1).id("end")
                }
                .padding(.horizontal, 16).padding(.vertical, 12)
                // The whole of the conversation takes a tap, the gaps between messages too.
                .frame(maxWidth: .infinity)
                .contentShape(Rectangle())
            }
            // The end stays in sight as the keyboard comes and goes.
            .defaultScrollAnchor(.bottom)
            // Dragging the conversation down takes the keyboard with the finger.
            .scrollDismissesKeyboard(.interactively)
            // A tap anywhere in the conversation puts the keyboard away, on a
            // message as well: beside whatever else the tap does there.
            .simultaneousGesture(TapGesture().onEnded { writing = false })
            .onChange(of: messages) { withAnimation { proxy.scrollTo("end", anchor: .bottom) } }
            .onChange(of: sending) { withAnimation { proxy.scrollTo("end", anchor: .bottom) } }
            .onChange(of: writing) { if writing { withAnimation { proxy.scrollTo("end", anchor: .bottom) } } }
        }
    }

    private var empty: some View {
        VStack(spacing: 10) {
            Spacer()
            Text("What can I do?").font(.title2.bold())
            Text("Ask, or tell me something to remember.")
                .foregroundStyle(Color.calmQuiet).multilineTextAlignment(.center)
            Spacer()
        }
        .padding(28)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .contentShape(Rectangle())
        .onTapGesture { writing.toggle() }
    }

    private var needsKey: some View {
        VStack(spacing: 12) {
            Spacer()
            SymbolTile(symbol: "key.fill", size: 52)
            Text("Sprite needs a model key to talk").font(.title3.bold())
            Button("Add a key") { model.openSettings(.model) }
                .buttonStyle(PrimaryButtonStyle())
                .frame(maxWidth: 240)
            Spacer()
        }
        .padding(28)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    // MARK: The message field

    /// One rounded field holds everything: what goes along on top, then
    /// the plus, the words, and send. With nothing typed, send is a
    /// microphone.
    private var composer: some View {
        VStack(alignment: .leading, spacing: 6) {
            // Why a call ended is the call's to keep: a conversation made for a call
            // that never began is put away, and this screen's own words with it.
            if let problem = problem ?? call.problem {
                Label(problem, systemImage: "exclamationmark.triangle.fill")
                    .font(.footnote)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
            VStack(alignment: .leading, spacing: 0) {
                if sending == nil && (!attached.isEmpty || attaching > 0) { attachments }
                if recorder.recording || hearing { recordingRow } else { writingRow }
            }
            .composerGlass()
        }
        // No bar behind it: the field floats over the conversation, which
        // scrolls on underneath.
        .padding(.horizontal, 12).padding(.vertical, 8)
    }

    private var hasRoom: Bool { attached.count + attaching < Self.most }

    private var canSend: Bool {
        sending == nil && attaching == 0 && (!attached.isEmpty || !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    }

    private var writingRow: some View {
        HStack(alignment: .bottom, spacing: 0) {
            Menu {
                Button("Photo library", systemImage: "photo.on.rectangle") { pickingPhotos = true }
                if CameraPicker.available {
                    Button("Take a photo", systemImage: "camera") { camera = true }
                }
                Button("File", systemImage: "doc") { pickingFiles = true }
            } label: {
                Image(systemName: "plus")
                    .font(.system(size: 18, weight: .semibold))
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .disabled(sending != nil || !hasRoom)
            .accessibilityLabel("Add a photo or a file")
            ZStack(alignment: .leading) {
                if draft.isEmpty {
                    Text("Message").foregroundStyle(.tertiary).allowsHitTesting(false)
                }
                ComposerField(text: $draft, writing: $writing, live: shown) { attach(photos: $0) }
            }
            .frame(minHeight: 44)
            if answering != nil && !canSend && sending == nil {
                Button { stop() } label: {
                    Image(systemName: "stop.fill")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Color.spriteCream)
                        .frame(width: 32, height: 32)
                        .background(Color.spriteNavy, in: Circle())
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel("Stop")
            } else if canSend || !hasRoom || sending != nil {
                Button { send() } label: {
                    Image(systemName: "paperplane.fill")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Color.spriteNavy)
                        .frame(width: 32, height: 32)
                        .background(Color.spriteAmber, in: Circle())
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .opacity(canSend ? 1 : 0.4)
                .disabled(!canSend)
                .accessibilityLabel("Send")
            } else {
                Button { record() } label: {
                    Image(systemName: "mic")
                        .font(.system(size: 18, weight: .semibold))
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .disabled(attaching > 0)
                .accessibilityLabel("Record a voice note")
            }
        }
    }

    /// While a voice note is recorded: how long it is, and the two ways out.
    private var recordingRow: some View {
        HStack(spacing: 0) {
            Button { recorder.cancel() } label: {
                Image(systemName: "trash")
                    .font(.system(size: 17, weight: .semibold))
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .disabled(hearing)
            .accessibilityLabel("Throw the recording away")
            if hearing {
                ProgressView().padding(.trailing, 8)
                Text("Writing it down").foregroundStyle(.secondary)
            } else {
                Circle().fill(Color.red).frame(width: 9, height: 9).padding(.trailing, 8)
                Text(recorder.began, style: .timer).monospacedDigit()
            }
            Spacer(minLength: 0)
            Button { finishRecording() } label: {
                Image(systemName: "stop.fill")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Color.spriteNavy)
                    .frame(width: 32, height: 32)
                    .background(Color.spriteAmber, in: Circle())
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .disabled(hearing)
            .accessibilityLabel("Stop recording")
        }
        .frame(minHeight: 44)
    }

    /// What goes along with the next message, each with a way to take it off.
    private var attachments: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: 8) {
                ForEach(attached, id: \.id) { file in
                    Group {
                        if file.kind == "photo" {
                            PhotoThumb(id: file.id, side: 64)
                        } else if file.kind == "voice note" {
                            VoiceChip(file: file).frame(maxWidth: 240)
                        } else {
                            FileChip(file: file)
                        }
                    }
                    .overlay(alignment: .topTrailing) {
                        Button("Remove", systemImage: "xmark.circle.fill") { attached.removeAll { $0.id == file.id } }
                            .labelStyle(.iconOnly)
                            .font(.system(size: 20))
                            .symbolRenderingMode(.palette)
                            .foregroundStyle(Color.white, Color.black.opacity(0.55))
                            .offset(x: 6, y: -6)
                    }
                }
                if attaching > 0 { ProgressView().frame(width: 44, height: 64) }
            }
            .padding(.horizontal, 12).padding(.top, 12).padding(.bottom, 2)
        }
    }

    // MARK: Handing things over

    /// Hand the box one file; it goes with what is said next.
    private func attach(name: String, data: Data, heard: String = "") async {
        guard attached.count < Self.most else {
            problem = "At most \(Self.most) files with one message."
            return
        }
        guard data.count <= 8 * 1024 * 1024 else {
            problem = "That file is too large: at most 8 MB."
            return
        }
        do {
            let kept = try await model.core { try $0.attach(name: name, data: data, heard: heard) }
            // Kept here too, so it shows and plays without asking the box.
            MediaStore.shared.keep(data, for: kept.id)
            problem = nil
            if attached.count < Self.most { attached.append(kept) }
        } catch { problem = model.text(error) }
    }

    /// Photos from the camera, the library or the pasteboard, made small first.
    private func attach(photos: [UIImage]) {
        let room = Self.most - attached.count - attaching
        guard room > 0 else {
            problem = "At most \(Self.most) files with one message."
            return
        }
        let taken = Array(photos.prefix(room))
        attaching += taken.count
        Task {
            for photo in taken {
                if let data = Photo.small(photo) { await attach(name: "Photo.jpg", data: data) }
                attaching -= 1
            }
        }
    }

    /// The photos chosen in the library.
    private func attachPicked() {
        let items = picked
        guard !items.isEmpty else { return }
        picked = []
        attaching += items.count
        Task {
            for item in items {
                if let data = try? await item.loadTransferable(type: Data.self), let image = UIImage(data: data), let small = Photo.small(image) {
                    await attach(name: "Photo.jpg", data: small)
                } else {
                    problem = "That photo could not be read."
                }
                attaching -= 1
            }
        }
    }

    /// A file chosen in Files. A picture among them goes as a photo.
    private func attach(_ url: URL) {
        attaching += 1
        Task {
            defer { attaching -= 1 }
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url) else {
                problem = "That file could not be read."
                return
            }
            let picture = UTType(filenameExtension: url.pathExtension)?.conforms(to: .image) ?? false
            if picture, let image = UIImage(data: data), let small = Photo.small(image) {
                await attach(name: "Photo.jpg", data: small)
            } else {
                await attach(name: url.lastPathComponent, data: data)
            }
        }
    }

    private func record() {
        writing = false
        Task {
            do {
                try await recorder.start()
                problem = nil
            } catch { problem = error.localizedDescription }
        }
    }

    /// Stop recording, write down what was said, and attach both.
    private func finishRecording() {
        guard let url = recorder.stop() else { return }
        hearing = true
        attaching += 1
        Task {
            defer {
                hearing = false
                attaching -= 1
                try? FileManager.default.removeItem(at: url)
            }
            let heard = await Heard.words(in: url)
            guard !heard.isEmpty, let data = try? Data(contentsOf: url) else {
                problem = VoiceTrouble.noWords.localizedDescription
                return
            }
            await attach(name: "Voice note.m4a", data: data, heard: heard)
        }
    }

    private func send() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard canSend else { return }
        let files = attached.map(\.id)
        // Shown and cleared at once: the box's word that it is kept follows.
        sending = text
        draft = ""
        Task {
            do {
                let kept = try await say(text, files)
                problem = nil
                attached = []
                messages.append(contentsOf: kept.filter { new in !messages.contains { $0.seq == new.seq } })
            } catch {
                problem = model.text(error)
                if draft.isEmpty { draft = text }
            }
            sending = nil
        }
    }

    /// Say it here. A new conversation is made for it first, and is not
    /// kept when it could not be said.
    private func say(_ text: String, _ files: [String]) async throws -> [ChatRow] {
        if let id = thread { return try await model.core { try $0.say(thread: id, text: text, files: files) } }
        let made = try await model.core { try $0.newThread() }
        do {
            let kept = try await model.core { try $0.say(thread: made.id, text: text, files: files) }
            // The page now follows it, and reads its name with it.
            if model.chat.key == open.key { model.chat.thread = made.id }
            return kept
        } catch {
            _ = try? await model.core { try $0.forgetChat(thread: made.id) }
            throw error
        }
    }

    /// Read the conversation; gives where to wait from for what comes next.
    private func load() async -> UInt64? {
        guard let id = thread else {
            // Nothing to read yet: only whether the box can answer.
            guard let info = try? await model.core({ try $0.model() }) else {
                await model.reach()
                return nil
            }
            hasModel = info.set
            loaded = true
            return 0
        }
        guard let page = try? await model.core({ try $0.chat(thread: id, before: 0) }) else {
            await model.reach()
            return nil
        }
        if model.offline { await model.reach() }
        if page.messages != messages { messages = page.messages }
        await model.loadThreads()
        hasModel = page.hasModel
        loaded = true
        return page.seq
    }

    /// Read the conversation, then wait with the box for whatever comes next.
    private func follow() async {
        var since: UInt64?
        while !Task.isCancelled {
            guard let from = since else {
                since = await load()
                if since == nil { try? await Task.sleep(for: .seconds(3)) }
                continue
            }
            // In a new one nothing comes until something is said.
            if thread == nil {
                if hasModel { return }
                // A key may be added meanwhile.
                try? await Task.sleep(for: .seconds(3))
                since = nil
                continue
            }
            do {
                let news = try await model.coreWaiting { try $0.chatWait(since: from, seconds: 25) }
                since = news.seq
                if news.changed {
                    _ = await load()
                    // What an answer left waiting shows by its name.
                    await model.loadOverview()
                }
            } catch {
                // The box could not be reached: start over once it can.
                since = nil
                await model.reach()
                try? await Task.sleep(for: .seconds(3))
            }
        }
    }
}

/// A file that came with a message: its name and what it is.
struct FileChip: View {
    let file: ChatFileRow

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: file.kind == "PDF" ? "doc.richtext" : file.kind == "CSV" ? "tablecells" : "doc.text")
            VStack(alignment: .leading, spacing: 1) {
                Text(file.name).font(.subheadline.weight(.medium)).lineLimit(1).truncationMode(.middle)
                Text("\(file.kind), \(ByteCountFormatter.string(fromByteCount: Int64(file.size), countStyle: .file))")
                    .font(.caption).opacity(0.7)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(Color.calmSurface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

/// One message: the person's on the right in a bubble, the box's on the
/// left as plain words, with what it is doing while it works, or what
/// its answer left waiting for a yes.
struct ChatBubble: View {
    @EnvironmentObject var model: AppModel
    let message: ChatRow
    /// It waits on the box behind an answer still being worked on.
    var queued = false
    /// Stops that answer, so this one is answered now.
    var sendNow: () -> Void = {}

    var body: some View {
        VStack(alignment: message.mine ? .trailing : .leading, spacing: 8) {
            if message.stopped {
                Label("Stopped", systemImage: "stop.circle").font(.footnote).foregroundStyle(.secondary)
            }
            if message.thinking {
                HStack(spacing: 10) {
                    ProgressView()
                    Text(message.doing.isEmpty ? "Thinking" : message.doing).foregroundStyle(.secondary)
                }
                .frame(minHeight: 28)
            } else {
                ForEach(message.files, id: \.id) { file in
                    if file.kind == "photo" {
                        PhotoThumb(id: file.id)
                    } else if file.kind == "voice note" {
                        VoiceChip(file: file)
                    } else {
                        FileChip(file: file)
                    }
                }
            }
            if !message.thinking && !message.text.isEmpty {
                if message.mine {
                    Text(words).textSelection(.enabled)
                        .padding(.horizontal, 14).padding(.vertical, 10)
                        .background(Color.calmSurface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                } else {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        if message.failed { Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Color.spriteAmber) }
                        Text(words).textSelection(.enabled)
                    }
                }
            }
            if queued {
                HStack(spacing: 10) {
                    Label("Queued", systemImage: "clock").font(.footnote).foregroundStyle(.secondary)
                    Button("Send now") { sendNow() }.font(.footnote.weight(.semibold))
                }
            }
            ForEach(Array(message.cards.enumerated()), id: \.offset) { _, card in
                ChatCardView(card: card)
            }
            ForEach(message.waits, id: \.id) { wait in
                if wait.kind == "workflow" {
                    if let workflow = model.workflows.first(where: { $0.id == wait.id }) {
                        NavigationLink(value: wait.id) {
                            Label(workflow.enabled ? "\(workflow.name) is on" : "Read \(workflow.name)", systemImage: "arrow.triangle.branch")
                        }
                        .buttonStyle(.bordered)
                        // The keyboard would come back with the conversation otherwise.
                        .simultaneousGesture(TapGesture().onEnded { hideKeyboard() })
                    }
                } else if wait.kind == "view" {
                    if let view = model.views.first(where: { $0.id == wait.id }) {
                        Button { hideKeyboard(); model.shownView = ViewLink(id: view.id, title: view.title) } label: {
                            Label("Open \(view.title)", systemImage: "rectangle.on.rectangle")
                        }
                        .buttonStyle(.bordered)
                    }
                } else if model.approvals.contains(where: { $0.id == wait.id && $0.state == "waiting" }) {
                    Button { hideKeyboard(); model.showApprovals = true } label: {
                        Label("See what waits for your yes", systemImage: "paperplane.fill")
                    }
                    .buttonStyle(.bordered)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: message.mine ? .trailing : .leading)
        .padding(message.mine ? .leading : .trailing, message.mine ? 44 : 20)
    }

    /// The box writes simple Markdown; the person's own words are shown as typed.
    private var words: AttributedString {
        message.mine ? AttributedString(message.text) : AttributedString(sprite: message.text)
    }
}

extension AttributedString {
    /// The simple Markdown Sprite writes: bold, italics, code and links,
    /// a list with bullets, a heading as a bold line, and a quote as plain lines.
    init(sprite text: String) {
        var out = AttributedString()
        // A quote loses its marks; the line of a code fence or a rule is not shown.
        let lines = text.components(separatedBy: "\n")
            .map { $0.replacingOccurrences(of: "^( {0,3}> ?)+", with: "", options: .regularExpression) }
            .filter { $0.range(of: "^ *(`{3,}[^`]*|-{3,}|\\*{3,}|_{3,}) *$", options: .regularExpression) == nil }
        for (index, line) in lines.enumerated() {
            if index > 0 { out += AttributedString("\n") }
            let indent = String(line.prefix { $0 == " " })
            var rest = String(line.dropFirst(indent.count))
            var heading = false
            if let mark = rest.range(of: "^#{1,6} +", options: .regularExpression) {
                rest.removeSubrange(mark)
                heading = true
            } else if let mark = rest.range(of: "^[-*+] +", options: .regularExpression) {
                rest.replaceSubrange(mark, with: "\u{2022} ")
            }
            // An address written out can be tapped, and keeps its underscores.
            rest = rest.replacingOccurrences(
                of: "(?<![\\w(<\\[\"'`])https?://[^\\s<>`]*[^\\s<>`.,;:!?)\\]\"'*]", with: "<$0>", options: .regularExpression)
            let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
            var words = (try? AttributedString(markdown: rest, options: options)) ?? AttributedString(rest)
            if heading { words.inlinePresentationIntent = .stronglyEmphasized }
            out += AttributedString(indent) + words
        }
        self = out
    }
}

/// A few things the box laid out under its answer: what it is, a main
/// line, then its parts as a dashboard card shows them.
struct ChatCardView: View {
    let card: ChatCardRow

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(card.title).font(.footnote).foregroundStyle(Color.calmQuiet)
            if !card.headline.isEmpty {
                Text(card.headline).font(.title3.weight(.semibold))
            }
            if !card.text.isEmpty {
                Text(card.text).font(.subheadline).foregroundStyle(.secondary)
            }
            ForEach(Array(card.parts.enumerated()), id: \.offset) { _, part in
                if part.title.isEmpty {
                    // One list with no heading of its own: the lines alone.
                    CardLinesView(part: part).padding(.top, 6)
                } else {
                    CardPartView(part: part)
                }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.calmSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .textSelection(.enabled)
    }
}

private extension View {
    /// The message field's own surface: glass where the system has it,
    /// its blurred material before that.
    @ViewBuilder
    func composerGlass() -> some View {
        let shape = RoundedRectangle(cornerRadius: 22, style: .continuous)
        #if compiler(>=6.2)
        if #available(iOS 26.0, macCatalyst 26.0, *) {
            glassEffect(.regular, in: shape)
        } else {
            background(.regularMaterial, in: shape)
        }
        #else
        background(.regularMaterial, in: shape)
        #endif
    }
}

/// Put the keyboard away before leaving a page: one that is up when a
/// page is left comes back with it.
@MainActor func hideKeyboard() {
    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
}
