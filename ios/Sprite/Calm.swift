import SwiftUI

// The look the pages share, the same as on the desktop: a plain ground, a
// name that reads as one, small headings, and cards that are one line
// until they are opened.

extension Color {
    static let calmGround = Color(light: 0xFFFFFF, dark: 0x181A20)
    /// A card, a bubble, a field.
    static let calmSurface = Color(light: 0xF3F4F7, dark: 0x21242C)
    static let calmQuiet = Color(light: 0x5F6575, dark: 0xA5A6AD)
    static let calmWrong = Color(light: 0xAD2A20, dark: 0xFF9D91)

    init(light: Int, dark: Int) {
        self.init(uiColor: UIColor { traits in
            let hex = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
        })
    }
}

/// A page: its name, how things stand in a sentence, and its groups.
struct CalmPage<Content: View>: View {
    let title: String
    let lead: String
    @ViewBuilder var content: Content

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                if !lead.isEmpty {
                    Text(lead).foregroundStyle(Color.calmQuiet).fixedSize(horizontal: false, vertical: true)
                }
                content
            }
            .frame(maxWidth: 620, alignment: .leading)
            .padding(.horizontal, 20)
            .padding(.bottom, 40)
            .frame(maxWidth: .infinity)
        }
        .background(Color.calmGround.ignoresSafeArea())
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.large)
    }
}

/// A heading over a group of things.
struct CalmHeading: View {
    let title: String

    init(_ title: String) { self.title = title }

    var body: some View {
        Text(title)
            .font(.footnote.weight(.bold))
            .textCase(.uppercase)
            .tracking(0.9)
            .foregroundStyle(Color.primary.opacity(0.86))
            .padding(.top, 34)
            .padding(.bottom, 10)
            .accessibilityAddTraits(.isHeader)
    }
}

/// A row that leads on: what it is, a few words under it, and an arrow.
struct CalmRow: View {
    let title: String
    var detail = ""
    var alert = false
    var trailing = ""

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).foregroundStyle(Color.primary)
                if !detail.isEmpty {
                    Text(detail).font(.subheadline).foregroundStyle(alert ? Color.calmWrong : Color.calmQuiet).lineLimit(2)
                }
            }
            .multilineTextAlignment(.leading)
            Spacer(minLength: 8)
            if !trailing.isEmpty { Text(trailing).font(.footnote).foregroundStyle(Color.calmQuiet) }
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Color.calmQuiet).accessibilityHidden(true)
        }
        .padding(.vertical, 8)
        .frame(minHeight: 48)
        .contentShape(Rectangle())
    }
}

/// A card: one line until it is opened. What can be done beside answering
/// is behind the menu at its top right.
struct CalmCard<Actions: View, Inside: View>: View {
    let title: String
    var line = ""
    var when = ""
    /// It stands on a surface of its own while it is closed, too.
    var raised = true
    let open: Bool
    let toggle: () -> Void
    @ViewBuilder var actions: Actions
    @ViewBuilder var inside: Inside

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: open ? .top : .center, spacing: 4) {
                Button { withAnimation(.snappy) { toggle() } } label: { heading }
                    .buttonStyle(.plain)
                    .accessibilityValue(open ? "Open" : "Closed")
                if open, Actions.self != EmptyView.self {
                    Menu { actions } label: {
                        Image(systemName: "ellipsis")
                            .font(.body.weight(.semibold))
                            .foregroundStyle(Color.calmQuiet)
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                    }
                    .accessibilityLabel("More")
                    .padding(.top, 6)
                    .padding(.trailing, -12)
                }
            }
            if open {
                VStack(alignment: .leading, spacing: 0) { inside }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.top, 8)
                    .padding(.bottom, 20)
            }
        }
        .padding(.horizontal, raised || open ? 18 : 0)
        .background(raised || open ? Color.calmSurface : Color.clear, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .padding(.bottom, raised || open ? 10 : 0)
    }

    private var heading: some View {
        HStack(alignment: open ? .firstTextBaseline : .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(AttributedString(sprite: title)).font(open ? .title2.weight(.semibold) : .body)
                if !open, !line.isEmpty {
                    Text(AttributedString(sprite: line)).font(.subheadline).foregroundStyle(Color.calmQuiet).lineLimit(2)
                }
            }
            .multilineTextAlignment(.leading)
            Spacer(minLength: 4)
            if !when.isEmpty { Text(when).font(.footnote).foregroundStyle(Color.calmQuiet).lineLimit(1).fixedSize() }
            if !open {
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Color.calmQuiet).accessibilityHidden(true)
            }
        }
        .padding(.top, open ? 16 : 10)
        .padding(.bottom, open ? 0 : 10)
        .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
        .contentShape(Rectangle())
    }
}

/// A part that is folded away.
struct CalmFold<Content: View>: View {
    let title: String
    var news = ""
    @Binding var open: Bool
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button { withAnimation(.snappy) { open.toggle() } } label: {
                HStack(spacing: 10) {
                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).rotationEffect(.degrees(open ? 90 : 0))
                    Text(title)
                    if !news.isEmpty { Text(news).font(.footnote.weight(.semibold)).foregroundStyle(Color.primary) }
                    Spacer(minLength: 0)
                }
                .foregroundStyle(Color.calmQuiet)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(open ? "Open" : "Closed")
            if open { content }
        }
    }
}

/// The buttons of a card: one that stands out, the others plain, and a
/// quiet one for what is seldom wanted.
struct CalmButton: ButtonStyle {
    enum Tone { case main, plain, quiet }

    var tone: Tone = .plain
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(tone == .main ? .callout.weight(.semibold) : .callout)
            .multilineTextAlignment(.leading)
            .foregroundStyle(tone == .main ? Color.spriteNavy : tone == .plain ? Color.primary : Color.calmQuiet)
            .padding(.horizontal, tone == .quiet ? 6 : 16)
            .padding(.vertical, 8)
            .frame(minHeight: 44)
            .background(ground, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .contentShape(Rectangle())
            .opacity(!enabled ? 0.4 : configuration.isPressed ? 0.6 : 1)
    }

    private var ground: Color {
        switch tone {
        case .main: return .spriteAmber
        case .plain: return Color.primary.opacity(0.09)
        case .quiet: return .clear
        }
    }
}

/// Buttons beside each other, and on a next line when there is no room.
struct Wrap: Layout {
    var gap: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        place(subviews, in: proposal.width ?? .infinity).size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (view, spot) in zip(subviews, place(subviews, in: bounds.width).spots) {
            view.place(at: CGPoint(x: bounds.minX + spot.minX, y: bounds.minY + spot.minY), proposal: ProposedViewSize(spot.size))
        }
    }

    private func place(_ subviews: Subviews, in width: CGFloat) -> (size: CGSize, spots: [CGRect]) {
        var spots: [CGRect] = []
        var (x, y, row, widest): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        for view in subviews {
            var size = view.sizeThatFits(.unspecified)
            // Words longer than the card go on, on a second line.
            if size.width > width { size = view.sizeThatFits(ProposedViewSize(width: width, height: nil)) }
            if x > 0, x + size.width > width {
                x = 0
                y += row + gap
                row = 0
            }
            spots.append(CGRect(origin: CGPoint(x: x, y: y), size: size))
            x += size.width + gap
            row = max(row, size.height)
            widest = max(widest, x - gap)
        }
        return (CGSize(width: widest, height: y + row), spots)
    }
}

/// A few words that go away by themselves, with a way back.
struct ToastBar: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        if let leaving = model.leaving {
            bar(leaving.later ? "Back tomorrow" : "Put away") { withAnimation(.snappy) { model.undoLeaving() } }
        } else if let toast = model.toast {
            bar(toast.text, undo: toast.undo == nil ? nil : { takeBack(toast) })
            .task(id: toast.id) {
                try? await Task.sleep(for: .seconds(6))
                if !Task.isCancelled, model.toast?.id == toast.id { model.toast = nil }
            }
        }
    }

    private func takeBack(_ toast: AppModel.Toast) {
        model.toast = nil
        Task { await toast.undo?() }
    }

    private func bar(_ text: String, undo: (() -> Void)?) -> some View {
        HStack {
            Text(text).font(.subheadline).lineLimit(2)
            Spacer()
            if let undo {
                Button("Undo", action: undo).font(.subheadline.bold()).frame(minWidth: 44, minHeight: 44)
            }
        }
        .foregroundStyle(Color.calmGround)
        .tint(Color.calmGround)
        .padding(.horizontal, 16)
        .frame(minHeight: 48)
        .background(Color.primary, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .padding(.horizontal, 16)
        .padding(.bottom, 8)
    }
}

/// When something was, in as few letters as will do.
func ago(_ at: UInt64) -> String {
    let then = Date(timeIntervalSince1970: TimeInterval(at))
    let gone = Date.now.timeIntervalSince(then)
    if at == 0 { return "" }
    if gone < 60 { return "Just now" }
    if gone < 3600 { return "\(Int(gone / 60)) min" }
    if Calendar.current.isDateInToday(then) { return then.formatted(date: .omitted, time: .shortened) }
    if Calendar.current.isDateInYesterday(then) { return "Yesterday" }
    if gone < 6 * 86400 { return then.formatted(.dateTime.weekday(.abbreviated)) }
    return then.formatted(.dateTime.day().month(.abbreviated))
}

extension View {
    /// A list on the plain ground; its rows take `calmRows`.
    func calmList() -> some View {
        scrollContentBackground(.hidden).background(Color.calmGround.ignoresSafeArea())
    }

    func calmRows() -> some View { listRowBackground(Color.calmSurface) }

    /// Nothing here can be used while the box is locked or out of reach.
    func shut(_ shut: Bool, notes: (() -> Void)? = nil) -> some View { modifier(Shut(shut: shut, notes: notes)) }
}

private struct Shut: ViewModifier {
    @EnvironmentObject var model: AppModel
    let shut: Bool
    /// Notes are kept on this device too: they can be read and written meanwhile.
    let notes: (() -> Void)?

    func body(content: Content) -> some View {
        content
            .disabled(shut)
            .opacity(shut ? 0.15 : 1)
            .overlay {
                if shut {
                    VStack(spacing: 4) {
                        if model.offline {
                            OutOfReachCard()
                        } else {
                            Button { model.showBox = true } label: {
                                VStack(spacing: 10) {
                                    Image(systemName: "lock.fill")
                                        .font(.system(size: 34, weight: .semibold))
                                        .frame(width: 84, height: 84)
                                        .background(Color.spriteAmber, in: Circle())
                                        .foregroundStyle(Color.spriteNavy)
                                    Text("Your box is locked").font(.headline)
                                    Text("Tap to unlock").font(.subheadline).foregroundStyle(.secondary)
                                }
                            }
                            .buttonStyle(SecondaryButtonStyle())
                        }
                        if let notes { Button("Open your notes", action: notes).buttonStyle(SecondaryButtonStyle()) }
                    }
                    .padding(.horizontal, 28)
                }
            }
    }
}
