import SwiftUI

/// A call with Sprite: on the phone it is the whole screen.
struct CallView: View {
    @ObservedObject private var call = CallModel.shared

    var body: some View {
        VStack(spacing: 0) {
            Text(call.title)
                .font(.headline)
                .lineLimit(1)
                .padding(.top, 12)
            Spacer()
            // A tap on Sprite stops the voice.
            Button { call.interrupt() } label: {
                SpriteFace(phase: call.phase, muted: call.muted).frame(width: 220, height: 220)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(call.phase == .speaking ? "Stop talking" : "Sprite")
            Text(call.state)
                .font(.title3.weight(.semibold))
                .padding(.top, 8)
                .accessibilityAddTraits(.updatesFrequently)
            Text(call.began, style: .timer)
                .font(.subheadline)
                .monospacedDigit()
                .foregroundStyle(.secondary)
                .padding(.top, 2)
            Text(call.caption)
                .font(.title3)
                .foregroundStyle(call.mine ? .primary : .secondary)
                .multilineTextAlignment(.center)
                .lineLimit(4)
                .frame(maxWidth: .infinity, minHeight: 110, alignment: .top)
                .padding(.top, 16)
            Spacer()
            HStack(spacing: 14) {
                Button { call.mute() } label: {
                    Text(call.muted ? "Unmute" : "Mute")
                        .font(.body.weight(.medium))
                        .frame(minWidth: 110, minHeight: 52)
                        .background(Color.primary.opacity(call.muted ? 0.9 : 0.1), in: Capsule())
                        .foregroundStyle(call.muted ? Color(.systemBackground) : .primary)
                }
                Button { call.end() } label: {
                    Text("End call")
                        .font(.body.weight(.semibold))
                        .frame(minWidth: 110, minHeight: 52)
                        .background(Color.red.opacity(0.85), in: Capsule())
                        .foregroundStyle(.white)
                }
            }
            .buttonStyle(.plain)
            .padding(.bottom, 28)
        }
        .padding(.horizontal, 24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(.systemBackground))
        .interactiveDismissDisabled()
    }
}

/// Sprite, drawn in its own colours on any ground, forty squares across: it
/// leans in to listen, looks up to think, and its mouth moves while it speaks.
struct SpriteFace: View {
    let phase: CallModel.Phase
    let muted: Bool
    @Environment(\.accessibilityReduceMotion) private var still

    private static let ink = Color(red: 0x14 / 255, green: 0x3C / 255, blue: 0x35 / 255)
    private static let mint = Color(red: 0x84 / 255, green: 0xE1 / 255, blue: 0xAF / 255)
    private static let light = Color(red: 0xBC / 255, green: 0xF7 / 255, blue: 0xCD / 255)
    private static let gold = Color(red: 0xFF / 255, green: 0xB8 / 255, blue: 0x51 / 255)

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 12, paused: still)) { time in
            Canvas { context, size in
                draw(&context, unit: min(size.width, size.height) / 40, t: still ? 0 : time.date.timeIntervalSinceReferenceDate)
            }
        }
        .accessibilityHidden(true)
    }

    private func draw(_ context: inout GraphicsContext, unit: CGFloat, t: Double) {
        let wave = sin(t * 3)
        let beat: CGFloat = wave > 0 ? 1 : 0
        let sit = phase == .connecting || (muted && phase == .listening)
        let listen = phase == .listening && !sit
        let think = phase == .thinking
        let talk = phase == .speaking
        let dx: CGFloat = listen ? 2 : 0
        let dy: CGFloat = sit ? 4 : think ? -2 + CGFloat((wave * 2).rounded()) : beat
        func box(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ colour: Color = SpriteFace.ink) {
            context.fill(Path(CGRect(x: (x + dx) * unit, y: (y + dy) * unit, width: w * unit, height: h * unit)), with: .color(colour))
        }
        let mint = SpriteFace.mint, light = SpriteFace.light, gold = SpriteFace.gold
        // The sprout.
        box(19, 7, 2, 6); box(13, 5, 5, 3); box(15, 7, 5, 2); box(14, 6, 3, 1, mint)
        box(21, 4 + beat, 6, 4); box(20, 7, 5, 2); box(22, 5 + beat, 4, 2, gold)
        // The feet.
        for x in [CGFloat(12), 23] {
            box(x, sit ? 27 : 29, 6, 4); box(x + 1, sit ? 28 : 30, 4, 2, mint)
        }
        // The body.
        box(12, 11, 16, 20); box(9, 13, 22, 16); box(7, 16, 26, 10)
        box(13, 12, 14, 18, mint); box(10, 14, 20, 14, mint); box(8, 17, 24, 8, mint)
        box(13, 13, 13, 2, light); box(10, 15, 4, 2, light)
        // The face.
        let fx: CGFloat = listen ? 2 : think ? -2 : 0
        let fy: CGFloat = think ? -2 : 0
        box(11 + fx, 16 + fy, 18, 9); box(10 + fx, 18 + fy, 20, 5)
        let blink = sit || t.truncatingRemainder(dividingBy: 4) > 3.83
        for eye in [CGFloat(14), 23] {
            box(eye + fx, (blink ? 20 : 18) + fy, 3, blink ? 1 : 4, light)
        }
        if talk { box(18, 22, 4, 1 + CGFloat((1 + sin(t * 16)).rounded()), gold) }
        // The hands.
        for side in [false, true] {
            let h: CGFloat = side && talk ? 15 + beat * 2 : listen ? 18 : 23
            box(side ? 30 : 4, h, 6, 6); box(side ? 31 : 5, h + 1, 4, 4, mint)
        }
        if think {
            for k in 0..<3 {
                box(29 + CGFloat(k) * 3, 10 - (Int(t * 4) % 3 == k ? 2 : 0), 2, 2)
            }
        }
    }
}
