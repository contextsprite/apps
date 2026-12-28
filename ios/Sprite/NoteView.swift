import SwiftUI
import UIKit

/// Spike S1's text-view prototype: one `UITextView` holding the note, one
/// line per block. It is not the WYSIWYG editor (that is slice 4); it is
/// here to prove two things on a real phone:
///
///  1. what is typed reaches the Loro document as small text edits, and
///  2. an edit that arrives from the box while the keyboard is up changes
///     the text without moving the caret or dropping the selection.
struct NoteView: View {
    @EnvironmentObject var model: AppModel
    let id: String
    var title = ""
    @State private var note: OpenNote?

    var body: some View {
        Group {
            if let note {
                NoteTextView(note: note, model: model).ignoresSafeArea(.keyboard, edges: .bottom)
            } else {
                ProgressView()
            }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            let id = id
            // One Sprite just wrote may not be on this phone yet.
            if !model.notes.contains(where: { $0.id == id }) { await model.refresh() }
            do { note = try await model.core { try $0.openNote(id: id) } } catch { model.show(error) }
        }
    }
}

struct NoteTextView: UIViewRepresentable {
    let note: OpenNote
    let model: AppModel

    func makeCoordinator() -> Coordinator { Coordinator(note: note, model: model) }

    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.font = .preferredFont(forTextStyle: .body)
        view.adjustsFontForContentSizeCategory = true
        view.textContainerInset = UIEdgeInsets(top: 16, left: 12, bottom: 16, right: 12)
        view.alwaysBounceVertical = true
        view.keyboardDismissMode = .interactive
        view.delegate = context.coordinator
        context.coordinator.attach(view)
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {}

    static func dismantleUIView(_ view: UITextView, coordinator: Coordinator) { coordinator.detach() }

    final class Coordinator: NSObject, UITextViewDelegate {
        private let note: OpenNote
        private let model: AppModel
        private weak var view: UITextView?
        private var observer: NSObjectProtocol?
        private var syncSoon: DispatchWorkItem?
        /// Counts the person's edits, so a redraw computed in the background
        /// is dropped if they typed in the meantime. Main thread only.
        private var typed = 0

        /// Core calls for this note run here, in order, off the main thread.
        private let work = DispatchQueue(label: "sprite.note")
        /// The rows the text view shows, one per line. Touched only on `work`.
        /// Jobs run in the order the main thread queued them, so when a job
        /// runs this matches the view as it was when the job was queued.
        private var shown: [BlockRow] = []

        init(note: OpenNote, model: AppModel) {
            self.note = note
            self.model = model
        }

        func attach(_ view: UITextView) {
            self.view = view
            let rows = note.blocks()
            view.text = rows.map(\.text).joined(separator: "\n")
            work.async { self.shown = rows }
            let id = note.id()
            observer = NotificationCenter.default.addObserver(forName: .spriteNotesChanged, object: nil, queue: .main) { [weak self] n in
                if (n.object as? [String])?.contains(id) == true { self?.sync() }
            }
            sync()
        }

        func detach() {
            if let observer { NotificationCenter.default.removeObserver(observer) }
            syncSoon?.cancel()
            sync()
        }

        // MARK: typing → the document

        func textViewDidChange(_ view: UITextView) {
            // Marked text is an input method composing a character (Pinyin,
            // Kana): the text is not final yet.
            guard view.markedTextRange == nil else { return }
            typed += 1
            let lines = (view.text ?? "").components(separatedBy: "\n")
            work.async { [self] in
                // The core works out the small edits, and copes with a view
                // that is a moment behind the note.
                if let rows = try? note.applyLines(base: shown, lines: lines) { shown = rows }
            }
            syncSoon?.cancel()
            let item = DispatchWorkItem { [weak self] in self?.sync() }
            syncSoon = item
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6, execute: item)
        }

        // MARK: the box → the text view, caret kept

        func sync() {
            guard let view, view.markedTextRange == nil else { return }
            let selection = view.selectedRange
            let typedThen = typed
            work.async { [self] in
                // Remember the selection as places in the document, not numbers.
                let start = place(of: selection.location).flatMap { try? note.anchor(block: $0.block, offset: $0.offset) }
                let end = place(of: selection.location + selection.length).flatMap { try? note.anchor(block: $0.block, offset: $0.offset) }
                do {
                    _ = try note.sync()
                    DispatchQueue.main.async { self.model.offline = false; self.model.locked = false }
                } catch SpriteError.Locked {
                    DispatchQueue.main.async { self.model.locked = true }
                } catch SpriteError.Offline {
                    DispatchQueue.main.async { self.model.offline = true }
                } catch {}
                let rows = note.blocks()
                guard rows != shown else { return }
                let text = rows.map(\.text).joined(separator: "\n")
                let from = start.flatMap { note.resolve(anchor: $0) }.flatMap { Self.offset(of: $0, in: rows) }
                let to = end.flatMap { note.resolve(anchor: $0) }.flatMap { Self.offset(of: $0, in: rows) }
                DispatchQueue.main.async { [self] in
                    guard let view = self.view else { return }
                    // The person typed since: leave the view alone. Their
                    // keystroke scheduled another sync, which redraws.
                    guard typed == typedThen, view.markedTextRange == nil else { return }
                    view.text = text
                    let a = from ?? min(selection.location, text.utf16.count)
                    view.selectedRange = NSRange(location: a, length: max(0, (to ?? a) - a))
                    // Queued before any later keystroke's job, so `shown`
                    // matches the view again by the time that job runs.
                    work.async { self.shown = rows }
                }
            }
        }

        /// A UTF-16 offset in the whole text → a block and an offset in it.
        private func place(of offset: Int) -> Caret? {
            var left = offset
            for block in shown {
                let len = block.text.utf16.count
                if left <= len { return Caret(block: block.id, offset: UInt32(left)) }
                left -= len + 1
            }
            return nil
        }

        private static func offset(of caret: Caret, in rows: [BlockRow]) -> Int? {
            var at = 0
            for block in rows {
                if block.id == caret.block { return at + Int(caret.offset) }
                at += block.text.utf16.count + 1
            }
            return nil
        }
    }
}
