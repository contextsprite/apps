import SwiftUI

/// A workflow's diagram. The box lays it out; this draws it. Pictures and
/// colour tell the kinds of state apart, not shapes, and only the logo's
/// colours are used, but for green and red where they mean yes and no.
/// It follows the device: paper in light mode, navy in dark.
struct FlowCanvas: View {
    let graph: FlowGraph
    /// Zoom with two fingers, drag to move, tap twice to see it all.
    /// Off, it is a still picture that fits its width.
    var interactive = true

    @Environment(\.colorScheme) private var scheme
    @State private var zoom: CGFloat = 1
    @State private var zoomBefore: CGFloat = 1
    @State private var moved: CGSize = .zero
    @State private var movedBefore: CGSize = .zero

    var body: some View {
        GeometryReader { geo in
            let fit = fitScale(geo.size)
            let canvas = Canvas { context, size in
                let scale = fit * zoom
                var context = context
                context.translateBy(x: (size.width - graph.width * scale) / 2 + moved.width, y: moved.height)
                context.scaleBy(x: scale, y: scale)
                draw(&context)
            }
            if interactive {
                canvas
                    .contentShape(Rectangle())
                    .gesture(
                        DragGesture()
                            .onChanged { moved = CGSize(width: movedBefore.width + $0.translation.width, height: movedBefore.height + $0.translation.height) }
                            .onEnded { _ in movedBefore = moved }
                            .simultaneously(with: MagnificationGesture()
                                .onChanged { zoom = min(max(zoomBefore * $0, 0.4), 5) }
                                .onEnded { _ in zoomBefore = zoom })
                    )
                    .onTapGesture(count: 2) {
                        withAnimation(.easeOut(duration: 0.2)) { zoom = 1; zoomBefore = 1; moved = .zero; movedBefore = .zero }
                    }
            } else {
                canvas
            }
        }
        .background(palette.paper)
        .accessibilityLabel("Diagram of the workflow")
    }

    /// The height the still picture needs at a width.
    static func height(of graph: FlowGraph, width: CGFloat) -> CGFloat {
        guard graph.width > 0 else { return 0 }
        return graph.height * min(width / graph.width, 1)
    }

    private func fitScale(_ size: CGSize) -> CGFloat {
        guard graph.width > 0, graph.height > 0 else { return 1 }
        let byWidth = min(size.width / graph.width, 1)
        // Moving about, it starts readable; still, it shows everything.
        return interactive ? max(byWidth, min(0.75, size.width / 420)) : byWidth
    }

    // MARK: Colours

    private struct Palette {
        let paper: Color, card: Color, ink: Color, muted: Color, rule: Color
        let waits: Color, acts: Color, yes: Color, no: Color
    }

    private var palette: Palette {
        scheme == .dark
            ? Palette(paper: .spriteNavy, card: Color.spriteCream.opacity(0.07), ink: .spriteCream, muted: Color.spriteCream.opacity(0.6), rule: Color.spriteCream.opacity(0.15),
                      waits: .spriteSky, acts: .spriteAmber, yes: Color(red: 0.44, green: 0.81, blue: 0.59), no: Color(red: 1, green: 0.54, blue: 0.5))
            : Palette(paper: .spriteCream, card: Color.spriteNavy.opacity(0.04), ink: .spriteNavy, muted: Color.spriteNavy.opacity(0.6), rule: Color.spriteNavy.opacity(0.15),
                      waits: .spriteNavy, acts: .spriteAmber, yes: Color(red: 0.18, green: 0.55, blue: 0.34), no: Color(red: 0.75, green: 0.22, blue: 0.17))
    }

    private func stateColour(_ kind: String) -> Color {
        switch kind {
        case "action": return palette.acts
        case "end": return palette.muted
        default: return palette.waits
        }
    }

    private func exitColour(_ kind: String) -> Color {
        switch kind {
        case "yes": return palette.yes
        case "no": return palette.no
        case "stale": return palette.muted
        case "timer", "always": return palette.acts
        default: return palette.waits
        }
    }

    static func symbol(_ kind: String) -> String {
        switch kind {
        case "wait", "time", "timer", "stale": return "clock"
        case "poll", "stay": return "arrow.triangle.2.circlepath"
        case "gate": return "questionmark.circle"
        case "think": return "sparkle"
        case "action", "call", "do", "start": return "bolt"
        case "end": return "checkmark.circle"
        case "yes": return "checkmark"
        case "no": return "xmark"
        case "item": return "tray.and.arrow.down"
        case "reply": return "bubble.left"
        case "check": return "magnifyingglass"
        case "tell": return "bell"
        case "note": return "doc.text"
        case "set": return "equal"
        case "always": return "arrow.down"
        default: return "circle"
        }
    }

    // MARK: Drawing

    /// A picture in the 16-point square whose top left corner is given.
    private func icon(_ context: inout GraphicsContext, _ kind: String, x: Double, y: Double, colour: Color) {
        var image = context.resolve(Image(systemName: Self.symbol(kind)))
        image.shading = .color(colour)
        let size = image.size
        let scale = min(15 / max(size.width, 1), 15 / max(size.height, 1))
        let (w, h) = (size.width * scale, size.height * scale)
        context.draw(image, in: CGRect(x: x + (16 - w) / 2, y: y + (16 - h) / 2, width: w, height: h))
    }

    private func words(_ context: inout GraphicsContext, _ text: String, x: Double, y: Double, size: CGFloat, weight: Font.Weight = .regular, colour: Color) {
        context.draw(Text(text).font(.system(size: size, weight: weight, design: .rounded)).foregroundColor(colour), at: CGPoint(x: x, y: y), anchor: .leading)
    }

    private func arrowhead(_ context: inout GraphicsContext, at end: CGPoint, from: CGPoint, colour: Color) {
        let (dx, dy) = (end.x - from.x, end.y - from.y)
        let length = max((dx * dx + dy * dy).squareRoot(), 0.001)
        let (ux, uy) = (dx / length, dy / length)
        let back = CGPoint(x: end.x - ux * 9, y: end.y - uy * 9)
        var head = Path()
        head.move(to: end)
        head.addLine(to: CGPoint(x: back.x - uy * 4.5, y: back.y + ux * 4.5))
        head.addLine(to: CGPoint(x: back.x + uy * 4.5, y: back.y - ux * 4.5))
        head.closeSubpath()
        context.fill(head, with: .color(colour))
    }

    private func draw(_ context: inout GraphicsContext) {
        let p = palette

        // The start box, and its arrow to the first state.
        let start = CGRect(x: graph.startX, y: graph.startY, width: graph.startW, height: graph.startH)
        if let first = graph.nodes.first {
            let from = CGPoint(x: start.midX, y: start.maxY)
            let to = CGPoint(x: first.x + first.w / 2, y: first.y)
            let middle = (from.y + to.y) / 2
            var line = Path()
            line.move(to: from)
            line.addCurve(to: to, control1: CGPoint(x: from.x, y: middle), control2: CGPoint(x: to.x, y: middle))
            context.stroke(line, with: .color(p.acts), lineWidth: 1.5)
            arrowhead(&context, at: to, from: CGPoint(x: to.x, y: middle), colour: p.acts)
        }
        let startShape = Path(roundedRect: start, cornerRadius: 12)
        context.fill(startShape, with: .color(p.card))
        context.stroke(startShape, with: .color(p.acts), lineWidth: 1.6)
        icon(&context, "start", x: start.minX + 16, y: start.minY + 12, colour: p.acts)
        words(&context, "STARTS", x: start.minX + 40, y: start.minY + 20, size: 10, weight: .heavy, colour: p.muted)
        for (i, line) in graph.start.enumerated() {
            let text = i == 0 && line.hasPrefix("Starts ") ? String(line.dropFirst(7)) : line
            words(&context, text, x: start.minX + 40, y: start.minY + 40 + 16 * Double(i), size: 12, colour: p.ink)
        }

        // Arrows under the boxes.
        for edge in graph.edges where edge.points.count >= 4 {
            let colour = exitColour(edge.kind)
            let points = edge.points.map { CGPoint(x: $0.x, y: $0.y) }
            var line = Path()
            line.move(to: points[0])
            var i = 1
            while i + 2 < points.count {
                line.addCurve(to: points[i + 2], control1: points[i], control2: points[i + 1])
                i += 3
            }
            let style = StrokeStyle(lineWidth: 1.5, lineCap: .round, dash: edge.kind == "stale" ? [5, 4] : [])
            context.stroke(line, with: .color(colour), style: style)
            let end = points[points.count - 1]
            let before = points[points.count - 2]
            arrowhead(&context, at: end, from: before, colour: colour)
            if edge.stub {
                let cx = end.x + (end.x >= before.x ? 11 : -11)
                let mark = Path(ellipseIn: CGRect(x: cx - 10, y: end.y - 10, width: 20, height: 20))
                context.fill(mark, with: .color(p.paper))
                context.stroke(mark, with: .color(p.muted), lineWidth: 1.5)
                icon(&context, "yes", x: cx - 8, y: end.y - 8, colour: p.muted)
            }
        }

        // The states. Columns: the picture at 16, the words at 40. Rows: every 16.
        for node in graph.nodes {
            let colour = stateColour(node.kind)
            let box = Path(roundedRect: CGRect(x: node.x, y: node.y, width: node.w, height: node.h), cornerRadius: 12)
            context.fill(box, with: .color(p.paper))
            context.fill(box, with: .color(p.card))
            context.stroke(box, with: .color(colour), lineWidth: node.live > 0 ? 3 : 2)
            icon(&context, node.kind, x: node.x + 16, y: node.y + 16, colour: colour)
            words(&context, node.title, x: node.x + 40, y: node.y + 24, size: 14, weight: .bold, colour: p.ink)
            words(&context, node.waits, x: node.x + 40, y: node.y + 44, size: 11, colour: p.muted)
            if !node.lines.isEmpty {
                var rule = Path()
                rule.move(to: CGPoint(x: node.x + 16, y: node.y + 64))
                rule.addLine(to: CGPoint(x: node.x + node.w - 16, y: node.y + 64))
                context.stroke(rule, with: .color(p.rule), lineWidth: 1)
                for (i, line) in node.lines.enumerated() {
                    let top = node.y + 76 + 16 * Double(i)
                    if !line.kind.isEmpty { icon(&context, line.kind, x: node.x + 16, y: top - 1, colour: p.muted) }
                    words(&context, line.text, x: node.x + 40, y: top + 7, size: 11.5, colour: p.ink)
                }
            }
            if node.live > 0 {
                let badge = CGRect(x: node.x + node.w - 11, y: node.y - 11, width: 22, height: 22)
                context.fill(Path(ellipseIn: badge), with: .color(.spriteAmber))
                context.draw(Text("\(node.live)").font(.system(size: 11, weight: .heavy, design: .rounded)).foregroundColor(.spriteNavy), at: CGPoint(x: badge.midX, y: badge.midY))
            }
        }

        // Labels on top.
        for edge in graph.edges {
            let colour = exitColour(edge.kind)
            let rect = CGRect(x: edge.lx - edge.lw / 2, y: edge.ly - edge.lh / 2, width: edge.lw, height: edge.lh)
            let pill = Path(roundedRect: rect, cornerRadius: 8)
            context.fill(pill, with: .color(p.paper))
            context.stroke(pill, with: .color(colour), lineWidth: 1)
            for (i, line) in edge.label.enumerated() {
                let row: Double = rect.minY + 8 + 16 * Double(i)
                let done = line.hasPrefix("⚡ ")
                if i == 0 {
                    icon(&context, edge.kind, x: rect.minX + 8, y: row, colour: colour)
                } else if done {
                    icon(&context, "do", x: rect.minX + 8, y: row, colour: p.acts)
                }
                words(&context, done ? String(line.dropFirst(2)) : line, x: rect.minX + 32, y: row + 8, size: 10.5, colour: p.ink)
            }
        }
    }
}

/// The diagram on a screen of its own, to move about in.
struct FlowScreen: View {
    let name: String
    let graph: FlowGraph

    var body: some View {
        FlowCanvas(graph: graph)
            .ignoresSafeArea(edges: .bottom)
            .navigationTitle(name)
            .navigationBarTitleDisplayMode(.inline)
    }
}
