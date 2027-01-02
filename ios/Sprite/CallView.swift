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
            // For now: what the microphone side sees, until calls on the phone work.
            TimelineView(.periodic(from: .now, by: 0.5)) { _ in
                Text(call.readout())
                    .font(.caption2.monospaced())
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .padding(.top, 6)
            }
            // For now, with the readout: to hear whether the phone's own treatment of sound breaks the voice.
            Button(call.processed ? "Sound treatment: on" : "Sound treatment: off") { call.process() }
                .font(.caption)
                .buttonStyle(.bordered)
                .padding(.top, 6)
            Spacer()
            // A tap on Sprite stops the voice.
            Button { call.interrupt() } label: {
                SpriteCloud(phase: call.phase, muted: call.muted, mind: call.mind) { call.levels() }
                    .frame(width: 330, height: 330)
                    .padding(-24)
                    .contentShape(Circle())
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
