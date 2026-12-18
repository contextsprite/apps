import SwiftUI

/// A thread to open from anywhere in the app.
struct ThreadLink: Hashable {
    let id: String
    let title: String
}

enum ChatPlace: Hashable {
    case threads
}

/// The first tab: the main conversation with the box, and from it the
/// threads, each a conversation about one thing.
struct ChatView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        NavigationStack(path: $model.chatPath) {
            Conversation(thread: "", title: "Sprite")
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        NavigationLink(value: ChatPlace.threads) {
                            Image(systemName: model.threads.contains { $0.unread } ? "bubble.left.and.bubble.right.fill" : "bubble.left.and.bubble.right")
                        }
                        .accessibilityLabel("Threads")
                    }
                }
                .navigationDestination(for: String.self) { WorkflowView(id: $0) }
                .navigationDestination(for: ChatPlace.self) { _ in ThreadsView() }
                .navigationDestination(for: ThreadLink.self) { Conversation(thread: $0.id, title: $0.title) }
        }
    }
}

/// The threads beside the main conversation: the ones the box opened to
/// tell something, and the ones the person opened.
struct ThreadsView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        List {
            if model.threads.isEmpty {
                Text("No threads yet.").foregroundStyle(.secondary)
            }
            ForEach(model.threads, id: \.id) { thread in
                NavigationLink(value: ThreadLink(id: thread.id, title: name(thread))) {
                    HStack(alignment: .top, spacing: 10) {
                        Circle().fill(thread.unread ? Color.spriteAmber : Color.clear).frame(width: 9, height: 9).padding(.top, 6)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(name(thread)).font(.headline).lineLimit(1)
                            if !thread.last.isEmpty { Text(thread.last).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
                            Text(Date(timeIntervalSince1970: TimeInterval(thread.at)).formatted(.relative(presentation: .named)))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
                .swipeActions { Button("Delete", role: .destructive) { delete(thread) } }
            }
        }
        .navigationTitle("Threads")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("New thread", systemImage: "square.and.pencil") { open() }
            }
        }
        .task { await model.loadThreads() }
        .refreshable { await model.loadThreads() }
    }

    private func name(_ thread: ThreadRow) -> String {
        thread.title.isEmpty ? "New thread" : thread.title
    }

    private func open() {
        Task {
            do {
                let made = try await model.core { try $0.newThread() }
                await model.loadThreads()
                model.chatPath.append(ThreadLink(id: made.id, title: "New thread"))
            } catch { model.show(error) }
        }
    }

    private func delete(_ thread: ThreadRow) {
        let id = thread.id
        model.threads.removeAll { $0.id == id }
        Task {
            do { try await model.core { try $0.forgetChat(thread: id) } } catch { model.show(error) }
            await model.loadThreads()
        }
    }
}

/// One conversation with the box: the main one, or a thread. What the
/// person says is kept on the box; its model answers there, and the
/// answer shows up here.
struct Conversation: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    /// Empty: the main conversation.
    let thread: String
    let title: String
    @State private var messages: [ChatRow] = []
    @State private var hasModel = true
    @State private var loaded = false
    @State private var draft = ""
    /// What the person just sent, shown at once while the box takes it.
    @State private var sending: String?
    @State private var problem: String?
    @State private var forgetting = false
    @FocusState private var writing: Bool

    var body: some View {
            VStack(spacing: 0) {
                if loaded && !hasModel {
                    needsKey
                } else if loaded && messages.isEmpty && sending == nil {
                    empty
                } else {
                    conversation
                }
                if let problem {
                    Label(problem, systemImage: "exclamationmark.triangle.fill")
                        .font(.footnote)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 16).padding(.top, 6)
                }
                if hasModel { composer }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(thread.isEmpty ? "Start over" : "Delete", systemImage: thread.isEmpty ? "eraser" : "trash") { forgetting = true }
                        .disabled(thread.isEmpty && messages.isEmpty)
                        // On the button, so the question opens beside it.
                        .confirmationDialog(thread.isEmpty ? "Forget this conversation?" : "Delete this thread?", isPresented: $forgetting, titleVisibility: .visible) {
                            Button(thread.isEmpty ? "Forget it" : "Delete", role: .destructive) { forget() }
                        }
                }
            }
            .toolbar {
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("Done", systemImage: "keyboard.chevron.compact.down") { writing = false }
                }
            }
            .task { await follow() }
    }

    private var conversation: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: 10) {
                    ForEach(messages, id: \.seq) { message in
                        ChatBubble(message: message).id(message.seq)
                    }
                    if let sending {
                        ChatBubble(message: ChatRow(seq: 0, at: 0, mine: true, text: sending, thinking: false, failed: false, doing: "", waits: []))
                            .opacity(0.6)
                    }
                    Color.clear.frame(height: 1).id("end")
                }
                .padding(.horizontal, 14).padding(.vertical, 12)
                // The whole of the conversation takes a tap, the gaps between messages too.
                .frame(maxWidth: .infinity)
                .contentShape(Rectangle())
            }
            .scrollDismissesKeyboard(.immediately)
            // A tap anywhere in the conversation puts the keyboard away, on a
            // message as well: beside whatever else the tap does there.
            .simultaneousGesture(TapGesture().onEnded { writing = false })
            .onChange(of: messages) { withAnimation { proxy.scrollTo("end", anchor: .bottom) } }
            .onChange(of: sending) { withAnimation { proxy.scrollTo("end", anchor: .bottom) } }
            .onChange(of: writing) { if writing { withAnimation { proxy.scrollTo("end", anchor: .bottom) } } }
            .onAppear { proxy.scrollTo("end", anchor: .bottom) }
        }
    }

    private var empty: some View {
        VStack(spacing: 10) {
            Spacer()
            SymbolTile(symbol: "sparkles", size: 52)
            Text("Ask Sprite anything").font(.title3.bold())
            Text("What's on today? Remind me to call the dentist. Tell me when my parcel is close.")
                .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
            Spacer()
        }
        .padding(28)
        .frame(maxWidth: .infinity)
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
        .frame(maxWidth: .infinity)
    }

    private var composer: some View {
        HStack(alignment: .bottom, spacing: 8) {
            TextField("Message", text: $draft, axis: .vertical)
                .lineLimit(1...6)
                .focused($writing)
                .padding(.horizontal, 14).padding(.vertical, 10)
                .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            Button { send() } label: {
                Image(systemName: "paperplane.fill")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Color.spriteNavy)
                    .frame(width: 38, height: 38)
                    .background(Color.spriteAmber, in: Circle())
            }
            .opacity(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 0.4 : 1)
            .disabled(sending != nil || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .accessibilityLabel("Send")
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
    }

    private func send() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, sending == nil else { return }
        // Shown and cleared at once: the box's word that it is kept follows.
        sending = text
        draft = ""
        Task {
            do {
                let id = thread
                let kept = try await model.core { try $0.say(thread: id, text: text) }
                problem = nil
                messages.append(contentsOf: kept.filter { new in !messages.contains { $0.seq == new.seq } })
            } catch {
                problem = model.text(error)
                if draft.isEmpty { draft = text }
            }
            sending = nil
        }
    }

    private func forget() {
        Task {
            do {
                let id = thread
                try await model.core { try $0.forgetChat(thread: id) }
                messages = []
                if !id.isEmpty {
                    await model.loadThreads()
                    dismiss()
                }
            } catch { problem = model.text(error) }
        }
    }

    /// Read the conversation; gives where to wait from for what comes next.
    private func load() async -> UInt64? {
        let id = thread
        guard let page = try? await model.core({ try $0.chat(thread: id, before: 0) }) else { return nil }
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
                try? await Task.sleep(for: .seconds(3))
            }
        }
    }
}

/// One message: the person's on the right, the box's on the left with
/// what it is doing, or what its answer left waiting for a yes.
struct ChatBubble: View {
    @EnvironmentObject var model: AppModel
    let message: ChatRow

    var body: some View {
        VStack(alignment: message.mine ? .trailing : .leading, spacing: 6) {
            if message.thinking {
                HStack(spacing: 8) {
                    ProgressView()
                    Text(message.doing.isEmpty ? "Thinking" : message.doing).foregroundStyle(.secondary)
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
                .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            } else {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    if message.failed { Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Color.spriteAmber) }
                    Text(words).textSelection(.enabled)
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
                .foregroundStyle(message.mine ? Color.spriteCream : Color.primary)
                .background(
                    message.mine ? Color.spriteNavy : Color(.secondarySystemBackground),
                    in: RoundedRectangle(cornerRadius: 18, style: .continuous)
                )
            }
            ForEach(message.waits, id: \.id) { wait in
                if wait.kind == "workflow" {
                    if let workflow = model.workflows.first(where: { $0.id == wait.id }) {
                        NavigationLink(value: wait.id) {
                            Label(workflow.enabled ? "\(workflow.name) is on" : "Read \(workflow.name)", systemImage: "arrow.triangle.branch")
                        }
                        .buttonStyle(.bordered)
                    }
                } else if wait.kind == "view" {
                    if let view = model.views.first(where: { $0.id == wait.id }) {
                        Button { model.shownView = ViewLink(id: view.id, title: view.title) } label: {
                            Label("Open \(view.title)", systemImage: "rectangle.on.rectangle")
                        }
                        .buttonStyle(.bordered)
                    }
                } else if model.approvals.contains(where: { $0.id == wait.id && $0.state == "waiting" }) {
                    Button { model.showApprovals = true } label: {
                        Label("See what waits for your yes", systemImage: "paperplane.fill")
                    }
                    .buttonStyle(.bordered)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: message.mine ? .trailing : .leading)
        .padding(message.mine ? .leading : .trailing, 44)
    }

    /// The box writes simple Markdown; the person's own words are shown as typed.
    private var words: AttributedString {
        if !message.mine,
           let rich = try? AttributedString(
               markdown: message.text,
               options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)
           ) {
            return rich
        }
        return AttributedString(message.text)
    }
}
