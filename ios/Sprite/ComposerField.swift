import SwiftUI
import UIKit

/// Where a message is typed. A text view of UIKit's, because SwiftUI's
/// field cannot take a pasted picture: here Paste is offered when there
/// is a picture to paste, and hands it over to be attached. It grows
/// with what is typed, up to six lines, and then scrolls.
struct ComposerField: UIViewRepresentable {
    @Binding var text: String
    /// Whether the keyboard is up for this field; setting it puts it up or away.
    @Binding var writing: Bool
    /// Whether its page is the one in front. Behind another, it does not
    /// take the keyboard back when that page is left.
    var live = true
    /// Pictures that were pasted.
    var pasted: ([UIImage]) -> Void

    static let lines: CGFloat = 6
    /// How tall one line of it is: the height of the buttons beside it.
    static let row: CGFloat = 44

    /// Room above and below the words so that one line is as tall as the
    /// buttons, whatever the text size: the last line's middle is then
    /// the buttons' middle.
    private static func inset(_ view: UITextView) {
        let line = view.font?.lineHeight ?? 22
        let room = max(4, (row - line) / 2)
        if view.textContainerInset.top != room {
            view.textContainerInset = UIEdgeInsets(top: room, left: 0, bottom: room, right: 0)
            view.invalidateIntrinsicContentSize()
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> PastingTextView {
        let view = PastingTextView()
        view.delegate = context.coordinator
        view.font = .preferredFont(forTextStyle: .body)
        view.adjustsFontForContentSizeCategory = true
        view.backgroundColor = .clear
        Self.inset(view)
        view.textContainer.lineFragmentPadding = 0
        view.isScrollEnabled = false
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        view.pasted = pasted
        view.accessibilityLabel = "Message"
        return view
    }

    func updateUIView(_ view: PastingTextView, context: Context) {
        context.coordinator.parent = self
        view.pasted = pasted
        Self.inset(view)
        if view.text != text {
            view.text = text
            view.invalidateIntrinsicContentSize()
        }
        // Not while SwiftUI is updating: becoming first responder changes state.
        if writing && !view.isFirstResponder {
            DispatchQueue.main.async { if view.window != nil { view.becomeFirstResponder() } }
        } else if !writing && view.isFirstResponder {
            DispatchQueue.main.async { view.resignFirstResponder() }
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView view: PastingTextView, context: Context) -> CGSize? {
        guard let width = proposal.width, width.isFinite, width > 0 else { return nil }
        let wanted = view.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
        let line = view.font?.lineHeight ?? 22
        let most = (line * Self.lines).rounded(.up) + view.textContainerInset.top + view.textContainerInset.bottom
        let scrolls = wanted > most
        if view.isScrollEnabled != scrolls { view.isScrollEnabled = scrolls }
        return CGSize(width: width, height: min(wanted, most))
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: ComposerField

        init(_ parent: ComposerField) { self.parent = parent }

        func textViewDidChange(_ textView: UITextView) {
            parent.text = textView.text
            textView.invalidateIntrinsicContentSize()
        }

        func textViewShouldBeginEditing(_ textView: UITextView) -> Bool { parent.live }

        func textViewDidBeginEditing(_ textView: UITextView) {
            if !parent.writing { parent.writing = true }
        }

        func textViewDidEndEditing(_ textView: UITextView) {
            if parent.writing { parent.writing = false }
        }
    }
}

/// A text view that takes pictures from the pasteboard as well as text.
final class PastingTextView: UITextView {
    var pasted: (([UIImage]) -> Void)?

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        let board = UIPasteboard.general
        if action == #selector(paste(_:)) && board.hasImages && !board.hasStrings { return true }
        return super.canPerformAction(action, withSender: sender)
    }

    override func paste(_ sender: Any?) {
        let board = UIPasteboard.general
        // Pictures are attached; text, also text that comes with a picture
        // of itself as from a spreadsheet, is pasted as text, as ever.
        if !board.hasStrings, board.hasImages, let images = board.images, !images.isEmpty {
            pasted?(images)
        } else {
            super.paste(sender)
        }
    }
}
