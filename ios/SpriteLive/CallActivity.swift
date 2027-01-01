import Foundation

// What the app and its Live Activity both know of a call. The app starts and
// updates the activity; the buttons on it are answered in the app.
// A Mac has neither a lock screen of this kind nor an island.
#if !targetEnvironment(macCatalyst)
import ActivityKit
import AppIntents

struct CallActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        /// Listening, Thinking, Speaking, or that the microphone is off.
        var state: String
        var muted: Bool
    }

    /// The conversation the call is in.
    var title: String
    var began: Date
}

extension Notification.Name {
    static let spriteCallMute = Notification.Name("spriteCallMute")
    static let spriteCallEnd = Notification.Name("spriteCallEnd")
}

/// The microphone button on the Live Activity. Runs in the app.
struct CallMuteIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Mute or unmute"

    func perform() async throws -> some IntentResult {
        await MainActor.run { NotificationCenter.default.post(name: .spriteCallMute, object: nil) }
        return .result()
    }
}

/// The end button on the Live Activity. Runs in the app.
struct CallEndIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "End call"

    func perform() async throws -> some IntentResult {
        await MainActor.run { NotificationCenter.default.post(name: .spriteCallEnd, object: nil) }
        return .result()
    }
}
#endif
