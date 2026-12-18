import SwiftUI
import UniformTypeIdentifiers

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
    /// Files the box has taken, to go with what is said next.
    @State private var attached: [ChatFileRow] = []
    @State private var picking = false
    @State private var attaching = false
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
                        ChatBubble(message: ChatRow(seq: 0, at: 0, mine: true, text: sending, thinking: false, failed: false, doing: "", waits: [], files: attached))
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
        VStack(alignment: .leading, spacing: 6) {
            if sending == nil {
                ForEach(attached, id: \.id) { file in
                    HStack(spacing: 6) {
                        FileChip(file: file, mine: false)
                        Button("Remove", systemImage: "xmark.circle.fill") { attached.removeAll { $0.id == file.id } }
                            .labelStyle(.iconOnly)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            composerRow
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .fileImporter(isPresented: $picking, allowedContentTypes: [.pdf, .commaSeparatedText, .text]) { picked in
            if case .success(let url) = picked { attach(url) }
        }
    }

    private var canSend: Bool {
        sending == nil && !attaching && (!attached.isEmpty || !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    }

    private var composerRow: some View {
        HStack(alignment: .bottom, spacing: 8) {
            Button { picking = true } label: {
                Group {
                    if attaching { ProgressView() } else { Image(systemName: "paperclip").font(.system(size: 17, weight: .semibold)) }
                }
                .frame(width: 34, height: 38)
            }
            .disabled(attaching || sending != nil || attached.count >= 4)
            .accessibilityLabel("Attach a file")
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
            .opacity(canSend ? 1 : 0.4)
            .disabled(!canSend)
            .accessibilityLabel("Send")
        }
    }

    /// Hand the picked file to the box; it goes with what is said next.
    private func attach(_ url: URL) {
        attaching = true
        Task {
            defer { attaching = false }
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            do {
                let data = try Data(contentsOf: url)
                guard data.count <= 8 * 1024 * 1024 else {
                    problem = "That file is too large: at most 8 MB."
                    return
                }
                let name = url.lastPathComponent
                let kept = try await model.core { try $0.attach(name: name, data: data) }
                problem = nil
                attached.append(kept)
            } catch { problem = model.text(error) }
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
                let id = thread
                let kept = try await model.core { try $0.say(thread: id, text: text, files: files) }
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

/// A file that came with a message: its name and what it is.
struct FileChip: View {
    let file: ChatFileRow
    let mine: Bool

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
        .foregroundStyle(mine ? Color.spriteCream : Color.primary)
        .background(mine ? Color.spriteNavy : Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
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
                ForEach(message.files, id: \.id) { FileChip(file: $0, mine: message.mine) }
            }
            if !message.thinking && !message.text.isEmpty {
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
