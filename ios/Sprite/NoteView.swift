import SwiftUI
import UIKit

/// One note, to read and write: its title, and the text as it looks, with
/// headings, lists, boxes to tick and quotes.
struct NoteView: View {
    @EnvironmentObject var model: AppModel
    let id: String
    var title = ""
    /// Just made here: left empty, it is not kept on the lists.
    var fresh = false
    @State private var note: OpenNote?
    @State private var name = ""

    var body: some View {
        Group {
            if let note {
                VStack(spacing: 0) {
                    TextField("Title", text: $name, axis: .vertical)
                        .font(.title2.bold())
                        .padding(.horizontal, 16)
                        .padding(.top, 12)
                        .onChange(of: name) { _, typed in
                            // A title is one line.
                            if typed.contains("\n") { name = typed.replacingOccurrences(of: "\n", with: " ") }
                        }
                    NoteTextView(note: note, model: model, name: $name).ignoresSafeArea(.container, edges: .bottom)
                }
            } else {
                ProgressView()
            }
        }
        .onDisappear {
            guard fresh, let note else { return }
            let (id, model) = (id, model)
            Task {
                // What was typed last is on its way into the note.
                try? await Task.sleep(for: .seconds(1))
                if note.ownTitle().isEmpty, note.blocks().allSatisfy({ $0.text.isEmpty }) { await model.archive(note: id) }
            }
        }
        .navigationTitle(note == nil ? title : "")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            let id = id
            // One Sprite just wrote may not be on this phone yet.
            if !model.notes.contains(where: { $0.id == id }) { await model.refresh() }
            do {
                let open = try await model.core { try $0.openNote(id: id) }
                name = open.ownTitle()
                note = open
            } catch { model.show(error) }
        }
    }
}

/// The text of a note. Each block of the note is one line of the text view,
/// with nothing in the text that the person did not write: bullets and boxes
/// are drawn beside it. What is typed reaches the document as small edits,
/// and an edit from elsewhere leaves the caret where it was.
struct NoteTextView: UIViewRepresentable {
    let note: OpenNote
    let model: AppModel
    @Binding var name: String

    func makeCoordinator() -> Coordinator { Coordinator(note: note, model: model, name: $name) }

    func makeUIView(context: Context) -> NoteText {
        // The older layout engine: it says where each line is.
        let view = NoteText(usingTextLayoutManager: false)
        view.font = .preferredFont(forTextStyle: .body)
        view.backgroundColor = .clear
        view.textContainerInset = UIEdgeInsets(top: 12, left: 12, bottom: 24, right: 12)
        view.alwaysBounceVertical = true
        view.keyboardDismissMode = .interactive
        view.delegate = context.coordinator
        context.coordinator.attach(view)
        return view
    }

    func updateUIView(_ view: NoteText, context: Context) { context.coordinator.named(name) }

    static func dismantleUIView(_ view: NoteText, coordinator: Coordinator) { coordinator.detach() }

    @MainActor
    final class Coordinator: NSObject, UITextViewDelegate {
        private let note: OpenNote
        private let model: AppModel
        private let name: Binding<String>
        private weak var view: NoteText?
        private var observer: NSObjectProtocol?
        private var syncSoon: DispatchWorkItem?
        /// Counts the person's edits, so a redraw computed in the background
        /// is dropped if they typed in the meantime.
        private var typed = 0
        /// The title as the note has it, as far as the screen knows.
        private var title: String
        /// The rows as last drawn.
        private var rows: [BlockRow] = []

        /// Core calls for this note run here, in order, off the main thread.
        private let work = DispatchQueue(label: "sprite.note")
        /// The rows the text view shows, one per line. Touched only on `work`.
        /// Jobs run in the order the main thread queued them, so when a job
        /// runs this matches the view as it was when the job was queued.
        private nonisolated(unsafe) var shown: [BlockRow] = []

        init(note: OpenNote, model: AppModel, name: Binding<String>) {
            self.note = note
            self.model = model
            self.name = name
            title = note.ownTitle()
        }

        func attach(_ view: NoteText) {
            self.view = view
            rows = note.blocks()
            let first = rows
            work.async { self.shown = first }
            view.text = Self.text(first)
            view.draw(rows: first)
            view.tick = { [weak self] line in self?.tick(line) }
            view.inputAccessoryView = bar()
            let id = note.id()
            observer = NotificationCenter.default.addObserver(forName: .spriteNotesChanged, object: nil, queue: .main) { [weak self] n in
                let mine = (n.object as? [String])?.contains(id) == true
                MainActor.assumeIsolated { if mine { self?.sync() } }
            }
            sync()
        }

        func detach() {
            if let observer { NotificationCenter.default.removeObserver(observer) }
            syncSoon?.cancel()
            sync()
        }

        /// The view's text for these rows. A line break inside a block, as in
        /// code, is a mark of its own there, as long as the break is.
        private nonisolated static func text(_ rows: [BlockRow]) -> String {
            rows.map { $0.text.replacingOccurrences(of: "\n", with: "\u{2028}") }.joined(separator: "\n")
        }

        // MARK: typing → the document

        func textViewDidChange(_ view: UITextView) { changed() }

        private func changed() {
            // Marked text is an input method composing a character (Pinyin,
            // Kana): the text is not final yet.
            guard let view, view.markedTextRange == nil else { return }
            typed += 1
            let then = typed
            let lines = (view.text ?? "").components(separatedBy: "\n").map { $0.replacingOccurrences(of: "\u{2028}", with: "\n") }
            let note = note
            work.async { [weak self] in
                // The core works out the small edits, and copes with a view
                // that is a moment behind the note.
                guard let self, let rows = try? note.applyLines(base: self.shown, lines: lines) else { return }
                self.shown = rows
                DispatchQueue.main.async { self.drawn(rows, then) }
            }
            syncLater()
        }

        private func drawn(_ rows: [BlockRow], _ then: Int) {
            guard let view, typed == then, view.markedTextRange == nil else { return }
            self.rows = rows
            view.draw(rows: rows)
        }

        private func syncLater() {
            syncSoon?.cancel()
            let item = DispatchWorkItem { [weak self] in self?.sync() }
            syncSoon = item
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6, execute: item)
        }

        func named(_ name: String) {
            let name = name.replacingOccurrences(of: "\n", with: " ")
            guard name != title else { return }
            title = name
            let note = note
            work.async { try? note.setTitle(title: name) }
            syncLater()
        }

        func textView(_ view: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
            guard view.markedTextRange == nil else { return true }
            let all = view.text as NSString
            let line = Self.line(of: range.location, in: all)
            guard rows.indices.contains(line) else { return true }
            let row = rows[line]
            let para = all.paragraphRange(for: NSRange(location: range.location, length: 0))
            let before = all.substring(with: NSRange(location: para.location, length: range.location - para.location))
            let empty = all.substring(with: para).trimmingCharacters(in: CharacterSet(charactersIn: "\n")).isEmpty

            if text == "\n" {
                // Return on an empty line of a list ends the list.
                if empty, row.kind != "paragraph" {
                    turn(line, "paragraph", 0)
                    return false
                }
                if row.kind == "code" {
                    // Code goes on in one block; a second empty line ends it.
                    if before.hasSuffix("\u{2028}"), range.length == 0, range.location == NSMaxRange(para) - (NSMaxRange(para) < all.length ? 1 : 0) {
                        put("\n", in: NSRange(location: range.location - 1, length: 1))
                    } else {
                        put("\u{2028}", in: range)
                    }
                    return false
                }
                return true
            }
            // Deleting back past the start of a list item takes its mark off first.
            if text.isEmpty, range.length == 1 {
                let below = line + 1
                let caret = view.selectedRange
                if caret.length == 0, caret.location == range.location + 1, all.character(at: range.location) == 10,
                   rows.indices.contains(below), rows[below].kind != "paragraph" {
                    let row = rows[below]
                    let deep = ["list_item", "task"].contains(row.kind) && row.level > 0
                    turn(below, deep ? row.kind : "paragraph", deep ? row.level - 1 : 0)
                    return false
                }
            }
            // "- " and the like, typed at the start of a plain line.
            if text == " ", range.length == 0, row.kind == "paragraph", let (kind, level) = Self.marks[before] {
                put("", in: NSRange(location: para.location, length: (before as NSString).length))
                turn(line, kind, level)
                return false
            }
            return true
        }

        private static let marks: [String: (String, UInt8)] = [
            "-": ("list_item", 0), "*": ("list_item", 0), "•": ("list_item", 0),
            "[]": ("task", 0), "[ ]": ("task", 0),
            "#": ("heading", 1), "##": ("heading", 2), "###": ("heading", 3),
            ">": ("quote", 0), "```": ("code", 0),
        ]

        private static func line(of offset: Int, in text: NSString) -> Int {
            text.substring(to: min(offset, text.length)).utf16.reduce(0) { $0 + ($1 == 10 ? 1 : 0) }
        }

        /// Change the text as if it was typed.
        private func put(_ text: String, in range: NSRange, select: NSRange? = nil) {
            guard let view else { return }
            view.textStorage.replaceCharacters(in: range, with: NSAttributedString(string: text, attributes: view.typingAttributes))
            view.selectedRange = select ?? NSRange(location: range.location + (text as NSString).length, length: 0)
            // What was typed before can no longer be undone step by step.
            view.undoManager?.removeAllActions()
            changed()
        }

        // MARK: what a line is

        /// Do something to the block a line shows, then draw the note again.
        private func with(line: Int, _ act: @escaping (OpenNote, BlockRow) throws -> Void) {
            typed += 1
            let then = typed
            let note = note
            work.async { [weak self] in
                guard let self, self.shown.indices.contains(line) else { return }
                try? act(note, self.shown[line])
                DispatchQueue.main.async { if self.typed == then { self.sync() } }
            }
        }

        private func turn(_ line: Int, _ kind: String, _ level: UInt8) {
            with(line: line) { note, row in try note.setKind(block: row.id, kind: kind, level: level) }
        }

        private func tick(_ line: Int) {
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            with(line: line) { note, row in try note.setChecked(block: row.id, checked: !row.checked) }
        }

        /// The lines the selection touches.
        private var lines: ClosedRange<Int> {
            guard let view else { return 0 ... 0 }
            let all = view.text as NSString
            let from = Self.line(of: view.selectedRange.location, in: all)
            return from ... max(from, Self.line(of: NSMaxRange(view.selectedRange), in: all))
        }

        /// Make the chosen lines this kind, or plain when they all are it.
        private func become(_ kind: String, _ level: UInt8 = 0) {
            let chosen = lines.filter { rows.indices.contains($0) }
            let already = chosen.allSatisfy { rows[$0].kind == kind && (kind != "heading" || rows[$0].level == level) }
            for line in chosen { turn(line, already ? "paragraph" : kind, already ? 0 : level) }
        }

        private func shift(_ by: Int) {
            for line in lines {
                with(line: line) { note, row in
                    guard ["list_item", "task"].contains(row.kind) else { return }
                    try note.setKind(block: row.id, kind: row.kind, level: UInt8(min(4, max(0, Int(row.level) + by))))
                }
            }
        }

        private func move(down: Bool) {
            with(line: lines.lowerBound) { note, row in try note.moveLine(block: row.id, down: down) }
        }

        /// Put marks around the selection, or take them off.
        private func wrap(_ mark: String) {
            guard let view, !(view.text as NSString).substring(with: view.selectedRange).contains("\n") else { return }
            let all = view.text as NSString
            let range = view.selectedRange
            let long = (mark as NSString).length
            let inside = all.substring(with: range)
            let around = NSRange(location: range.location - long, length: range.length + 2 * long)
            if around.location >= 0, NSMaxRange(around) <= all.length, all.substring(with: around) == mark + inside + mark {
                put(inside, in: around, select: NSRange(location: around.location, length: range.length))
            } else {
                put(mark + inside + mark, in: range, select: NSRange(location: range.location + long, length: range.length))
            }
        }

        private func bar() -> UIToolbar {
            let bar = UIToolbar(frame: CGRect(x: 0, y: 0, width: 390, height: 44))
            func button(_ symbol: String, _ name: String, _ act: @escaping () -> Void) -> UIBarButtonItem {
                let one = UIBarButtonItem(title: name, image: UIImage(systemName: symbol), primaryAction: UIAction(title: name, image: UIImage(systemName: symbol)) { _ in act() })
                one.accessibilityLabel = name
                return one
            }
            func entry(_ name: String, _ symbol: String, _ act: @escaping () -> Void) -> UIAction {
                UIAction(title: name, image: UIImage(systemName: symbol)) { _ in act() }
            }
            let style = UIBarButtonItem(title: "Style", image: UIImage(systemName: "textformat"), menu: UIMenu(children: [
                entry("Title", "textformat.size.larger") { [weak self] in self?.become("heading", 1) },
                entry("Heading", "textformat.size") { [weak self] in self?.become("heading", 2) },
                entry("Small heading", "textformat.size.smaller") { [weak self] in self?.become("heading", 3) },
                entry("Text", "text.alignleft") { [weak self] in self?.become("paragraph") },
                entry("Quote", "text.quote") { [weak self] in self?.become("quote") },
                entry("Code", "curlybraces") { [weak self] in self?.become("code") },
                UIMenu(options: .displayInline, children: [
                    entry("Move line up", "arrow.up") { [weak self] in self?.move(down: false) },
                    entry("Move line down", "arrow.down") { [weak self] in self?.move(down: true) },
                ]),
            ]))
            style.accessibilityLabel = "Style"
            bar.items = [
                style, .flexibleSpace(),
                button("checklist", "To do") { [weak self] in self?.become("task") }, .flexibleSpace(),
                button("list.bullet", "List") { [weak self] in self?.become("list_item") }, .flexibleSpace(),
                button("decrease.indent", "Less deep") { [weak self] in self?.shift(-1) }, .flexibleSpace(),
                button("increase.indent", "Deeper") { [weak self] in self?.shift(1) }, .flexibleSpace(),
                button("bold", "Bold") { [weak self] in self?.wrap("**") }, .flexibleSpace(),
                button("keyboard.chevron.compact.down", "Done") { [weak self] in self?.view?.resignFirstResponder() },
            ]
            bar.sizeToFit()
            return bar
        }

        // MARK: the box → the text view, caret kept

        func sync() {
            guard let view, view.markedTextRange == nil else { return }
            let selection = view.selectedRange
            let typedThen = typed
            let note = note
            let model = model
            work.async { [weak self] in
                guard let self else { return }
                // Remember the selection as places in the document, not numbers.
                let start = Self.place(of: selection.location, in: self.shown).flatMap { try? note.anchor(block: $0.block, offset: $0.offset) }
                let end = Self.place(of: selection.location + selection.length, in: self.shown).flatMap { try? note.anchor(block: $0.block, offset: $0.offset) }
                self.show(selection, start, end, typedThen)
                do {
                    _ = try note.sync()
                    DispatchQueue.main.async { model.offline = false; model.locked = false }
                } catch SpriteError.Locked {
                    DispatchQueue.main.async { model.locked = true }
                } catch SpriteError.Offline {
                    DispatchQueue.main.async { model.offline = true }
                } catch {}
                self.show(selection, start, end, typedThen)
            }
        }

        /// Draw the note as it is now, if it is not what is shown. On `work`.
        private nonisolated func show(_ selection: NSRange, _ start: Data?, _ end: Data?, _ typedThen: Int) {
            let title = note.ownTitle()
            let rows = note.blocks()
            let from = start.flatMap { note.resolve(anchor: $0) }.flatMap { Self.offset(of: $0, in: rows) }
            let to = end.flatMap { note.resolve(anchor: $0) }.flatMap { Self.offset(of: $0, in: rows) }
            DispatchQueue.main.async { [self] in
                // The person typed since: leave the view alone. Their
                // keystroke scheduled another sync, which redraws.
                guard let view, typed == typedThen, view.markedTextRange == nil else { return }
                if title != self.title, name.wrappedValue == self.title {
                    self.title = title
                    name.wrappedValue = title
                }
                guard rows != self.rows else { return }
                let text = Self.text(rows)
                if view.text != text {
                    view.text = text
                    let a = from ?? min(selection.location, text.utf16.count)
                    view.selectedRange = NSRange(location: a, length: max(0, (to ?? a) - a))
                    view.redraw()
                }
                self.rows = rows
                view.draw(rows: rows)
                // Queued before any later keystroke's job, so `shown`
                // matches the view again by the time that job runs.
                work.async { self.shown = rows }
            }
        }

        /// A UTF-16 offset in the whole text → a block and an offset in it.
        private nonisolated static func place(of offset: Int, in rows: [BlockRow]) -> Caret? {
            var left = offset
            for block in rows {
                let len = block.text.utf16.count
                if left <= len { return Caret(block: block.id, offset: UInt32(left)) }
                left -= len + 1
            }
            return nil
        }

        private nonisolated static func offset(of caret: Caret, in rows: [BlockRow]) -> Int? {
            var at = 0
            for block in rows {
                if block.id == caret.block { return at + Int(caret.offset) }
                at += block.text.utf16.count + 1
            }
            return nil
        }
    }
}

/// A text view that shows each line as what it is, and draws the bullets and
/// boxes beside the lines of a list.
final class NoteText: UITextView {
    /// The box of this line was tapped.
    var tick: (Int) -> Void = { _ in }
    private var rows: [BlockRow] = []
    private var beside: [UIView] = []
    private var width: CGFloat = 0
    private var size: UIContentSizeCategory?

    /// Forget how the lines were drawn: the whole text is new.
    func redraw() { rows = [] }

    /// Draw the lines as these. Only those that changed are touched.
    func draw(rows new: [BlockRow]) {
        let lines = (text ?? "").components(separatedBy: "\n")
        guard lines.count == new.count || (new.isEmpty && lines == [""]) else { return }
        var top = 0
        while top < rows.count, top < new.count, rows[top] == new[top] { top += 1 }
        var bottom = 0
        while bottom < rows.count - top, bottom < new.count - top, rows[rows.count - 1 - bottom] == new[new.count - 1 - bottom] { bottom += 1 }
        var at = lines[..<top].reduce(0) { $0 + $1.utf16.count + 1 }
        textStorage.beginEditing()
        for i in top ..< max(top, new.count - bottom) {
            let long = lines[i].utf16.count
            let range = NSRange(location: at, length: min(long + 1, textStorage.length - at))
            if range.length > 0 {
                textStorage.setAttributes(Self.look(new[i]), range: range)
                if new[i].kind != "code" { Self.inline(textStorage, NSRange(location: at, length: long)) }
            }
            at += long + 1
        }
        textStorage.endEditing()
        rows = new
        // An empty last line looks like what will be typed there.
        let caret = (text as NSString).substring(to: min(selectedRange.location, textStorage.length)).utf16.reduce(0) { $0 + ($1 == 10 ? 1 : 0) }
        if new.indices.contains(caret) { typingAttributes = Self.look(new[caret]) }
        width = 0
        setNeedsLayout()
    }

    private static let step: CGFloat = 26

    private static func look(_ row: BlockRow) -> [NSAttributedString.Key: Any] {
        let para = NSMutableParagraphStyle()
        para.paragraphSpacing = 6
        var font = UIFont.preferredFont(forTextStyle: .body)
        var color = UIColor.label
        var out: [NSAttributedString.Key: Any] = [:]
        switch row.kind {
        case "heading":
            let style: UIFont.TextStyle = row.level <= 1 ? .title2 : row.level == 2 ? .title3 : .headline
            let plain = UIFont.preferredFont(forTextStyle: style)
            font = plain.fontDescriptor.withSymbolicTraits(.traitBold).map { UIFont(descriptor: $0, size: 0) } ?? plain
            para.paragraphSpacingBefore = 10
        case "list_item", "task":
            para.firstLineHeadIndent = step * CGFloat(row.level + 1)
            para.headIndent = para.firstLineHeadIndent
            if row.kind == "task", row.checked {
                color = .secondaryLabel
                out[.strikethroughStyle] = NSUnderlineStyle.single.rawValue
            }
        case "quote":
            para.firstLineHeadIndent = 14
            para.headIndent = 14
            color = .secondaryLabel
        case "code":
            font = UIFontMetrics(forTextStyle: .body).scaledFont(for: .monospacedSystemFont(ofSize: 15, weight: .regular))
            para.firstLineHeadIndent = 14
            para.headIndent = 14
        default: break
        }
        out[.font] = font
        out[.foregroundColor] = color
        out[.paragraphStyle] = para
        return out
    }

    private static let bold = try? NSRegularExpression(pattern: "(\\*\\*)(?=\\S)(.+?)(?<=\\S)(\\*\\*)")
    private static let mono = try? NSRegularExpression(pattern: "(`)([^`]+)(`)")

    /// Bold and code inside a line; their marks stay, but faint.
    private static func inline(_ text: NSTextStorage, _ range: NSRange) {
        for (find, trait) in [(bold, UIFontDescriptor.SymbolicTraits.traitBold), (mono, .traitMonoSpace)] {
            find?.enumerateMatches(in: text.string, range: range) { match, _, _ in
                guard let match else { return }
                let inside = match.range(at: 2)
                if let font = text.attribute(.font, at: inside.location, effectiveRange: nil) as? UIFont,
                   let with = font.fontDescriptor.withSymbolicTraits(font.fontDescriptor.symbolicTraits.union(trait)) {
                    text.addAttribute(.font, value: UIFont(descriptor: with, size: 0), range: inside)
                }
                for mark in [match.range(at: 1), match.range(at: 3)] {
                    text.addAttribute(.foregroundColor, value: UIColor.tertiaryLabel, range: mark)
                }
            }
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        // Text of another size: every line is drawn again.
        if size != traitCollection.preferredContentSizeCategory {
            let first = size == nil
            size = traitCollection.preferredContentSizeCategory
            if !first {
                let now = rows
                rows = []
                draw(rows: now)
            }
        }
        guard width != bounds.width else { return }
        width = bounds.width
        marks()
    }

    /// Where the first line of a paragraph is drawn.
    private func place(at offset: Int) -> CGRect {
        layoutManager.ensureLayout(for: textContainer)
        let rect = offset < textStorage.length
            ? layoutManager.lineFragmentUsedRect(forGlyphAt: layoutManager.glyphIndexForCharacter(at: offset), effectiveRange: nil)
            : layoutManager.extraLineFragmentUsedRect
        return rect.offsetBy(dx: textContainerInset.left, dy: textContainerInset.top)
    }

    private func marks() {
        beside.forEach { $0.removeFromSuperview() }
        beside = []
        var at = 0
        for (line, row) in rows.enumerated() {
            defer { at += row.text.utf16.count + 1 }
            guard ["list_item", "task", "quote"].contains(row.kind) else { continue }
            let rect = place(at: at)
            let left = textContainerInset.left + textContainer.lineFragmentPadding
            let mark: UIView
            if row.kind == "quote" {
                let end = at + row.text.utf16.count
                let last = end > at ? layoutManager.lineFragmentUsedRect(forGlyphAt: layoutManager.glyphIndexForCharacter(at: end - 1), effectiveRange: nil).offsetBy(dx: 0, dy: textContainerInset.top) : rect
                mark = UIView(frame: CGRect(x: left, y: rect.minY, width: 3, height: max(rect.height, last.maxY - rect.minY)))
                mark.backgroundColor = .tertiaryLabel
                mark.layer.cornerRadius = 1.5
                mark.isUserInteractionEnabled = false
            } else {
                let x = left + Self.step * CGFloat(row.level)
                if row.kind == "task" {
                    let box = UIButton(type: .system, primaryAction: UIAction { [weak self] _ in self?.tick(line) })
                    box.setImage(UIImage(systemName: row.checked ? "checkmark.circle.fill" : "circle"), for: .normal)
                    box.setPreferredSymbolConfiguration(UIImage.SymbolConfiguration(textStyle: .body), forImageIn: .normal)
                    box.accessibilityLabel = row.text.isEmpty ? "To do" : row.text
                    box.accessibilityValue = row.checked ? "Done" : "Not done"
                    // As wide as a finger, over the margin.
                    box.frame = CGRect(x: x - 12, y: rect.midY - 20, width: 44, height: 40)
                    mark = box
                } else {
                    let dot = UIView(frame: CGRect(x: x + 9, y: rect.midY - 2.5, width: 5, height: 5))
                    dot.backgroundColor = row.level % 2 == 0 ? .label : .clear
                    dot.layer.borderColor = UIColor.label.resolvedColor(with: traitCollection).cgColor
                    dot.layer.borderWidth = 1
                    dot.layer.cornerRadius = 2.5
                    dot.isUserInteractionEnabled = false
                    mark = dot
                }
            }
            addSubview(mark)
            beside.append(mark)
        }
    }
}
