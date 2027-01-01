import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

/// A call with Sprite while the app is not in front: on the lock screen and
/// in the Dynamic Island, with how it stands, how long it has gone on, and
/// the microphone and end buttons.
@main
struct SpriteLiveBundle: WidgetBundle {
    var body: some Widget {
        CallLiveActivity()
    }
}

private let mint = Color(red: 0x84 / 255, green: 0xE1 / 255, blue: 0xAF / 255)
private let danger = Color(red: 0xFF / 255, green: 0x9D / 255, blue: 0x91 / 255)

struct CallLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: CallActivityAttributes.self) { context in
            // The lock screen, and the banner on phones without an island.
            HStack(spacing: 12) {
                mark(context.state).font(.title2)
                VStack(alignment: .leading, spacing: 2) {
                    Text(context.state.state).font(.headline)
                    HStack(spacing: 4) {
                        clock(context.attributes.began)
                        Text("· \(context.attributes.title)").lineLimit(1)
                    }
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                }
                Spacer(minLength: 8)
                buttons(context.state)
            }
            .padding(16)
            .activityBackgroundTint(Color.black.opacity(0.75))
            .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    mark(context.state).font(.title2).padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.center) {
                    VStack(spacing: 2) {
                        Text(context.state.state).font(.headline)
                        Text(context.attributes.title).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    clock(context.attributes.began).font(.subheadline).padding(.trailing, 4)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    buttons(context.state).padding(.top, 6)
                }
            } compactLeading: {
                mark(context.state)
            } compactTrailing: {
                clock(context.attributes.began).frame(maxWidth: 48)
            } minimal: {
                mark(context.state)
            }
            .keylineTint(mint)
        }
    }

    private func mark(_ state: CallActivityAttributes.ContentState) -> some View {
        Image(systemName: state.muted ? "mic.slash.fill" : "waveform")
            .foregroundStyle(state.muted ? Color.secondary : mint)
    }

    /// How long the call has gone on; the system keeps it counting.
    private func clock(_ began: Date) -> some View {
        Text(timerInterval: began...Date.distantFuture, countsDown: false)
            .monospacedDigit()
            .multilineTextAlignment(.trailing)
    }

    private func buttons(_ state: CallActivityAttributes.ContentState) -> some View {
        HStack(spacing: 10) {
            Button(intent: CallMuteIntent()) {
                Label(state.muted ? "Unmute" : "Mute", systemImage: state.muted ? "mic.slash.fill" : "mic.fill")
                    .labelStyle(.iconOnly)
                    .frame(width: 44, height: 36)
            }
            .tint(state.muted ? .white : .gray)
            Button(intent: CallEndIntent()) {
                Label("End call", systemImage: "phone.down.fill")
                    .labelStyle(.iconOnly)
                    .frame(width: 44, height: 36)
            }
            .tint(danger)
        }
        .buttonStyle(.borderedProminent)
        .buttonBorderShape(.capsule)
    }
}
