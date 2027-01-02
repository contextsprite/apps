import AVFoundation
import SwiftUI
#if !targetEnvironment(macCatalyst)
import ActivityKit
#endif

/// The call that is on, if one is. One at a time: while a call is on no
/// other can be started here, and the box ends this one if another is
/// started elsewhere.
@MainActor
final class CallModel: ObservableObject {
    static let shared = CallModel()

    enum Phase {
        case connecting, listening, thinking, speaking
    }

    @Published private(set) var on = false
    /// The conversation it is in, and what that is called.
    @Published private(set) var thread = ""
    @Published private(set) var title = ""
    @Published private(set) var phase = Phase.connecting
    @Published private(set) var muted = false
    /// What was last said, and whether the person said it.
    @Published private(set) var caption = ""
    @Published private(set) var mine = false
    @Published private(set) var began = Date.now
    /// What is on Sprite's mind about what the person said last, for the cloud to lean toward.
    @Published private(set) var mind = CallMind()
    /// Why the last call did not start or ended badly, until it is shown.
    @Published var problem: String? {
        didSet {
            // Said for a while, then put away.
            fading?.cancel()
            guard problem != nil else { return }
            fading = Task { [weak self] in
                try? await Task.sleep(for: .seconds(20))
                if !Task.isCancelled { self?.problem = nil }
            }
        }
    }
    private var fading: Task<Void, Never>?

    private var starting = false
    private var call: Call?
    private var audio: CallAudio?
    private var why: String?
    /// The conversation was made for this call, and whether anything was said in it.
    private var fresh = false
    private var said = false
    private weak var app: AppModel?
    private var watching: [NSObjectProtocol] = []

    /// How it stands, in a word or two.
    var state: String {
        if muted && (phase == .listening || phase == .connecting) { return "Microphone off" }
        switch phase {
        case .connecting: return "Connecting"
        case .listening: return "Listening"
        case .thinking: return "Thinking"
        case .speaking: return "Speaking"
        }
    }

    private init() {
        #if !targetEnvironment(macCatalyst)
        // The buttons on the Live Activity.
        let center = NotificationCenter.default
        watching.append(center.addObserver(forName: .spriteCallMute, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.mute() }
        })
        watching.append(center.addObserver(forName: .spriteCallEnd, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.end() }
        })
        #endif
    }

    /// Start a call in a conversation. With none yet, one is made for it
    /// and `kept` is told which; it is not kept if nothing gets said.
    func start(_ model: AppModel, thread open: String?, title: String, kept: @escaping (String) -> Void) async {
        guard !on, !starting else { return }
        starting = true
        defer { starting = false }
        problem = nil
        guard await AVCaptureDevice.requestAccess(for: .audio) else {
            problem = "Sprite may not use the microphone. Allow it in Settings, under Sprite."
            return
        }
        let thread: String
        if let open {
            thread = open
        } else {
            do {
                thread = try await model.core { try $0.newThread() }.id
            } catch {
                problem = model.text(error)
                return
            }
            kept(thread)
        }
        app = model
        fresh = open == nil
        said = false
        on = true
        self.thread = thread
        self.title = title
        phase = .connecting
        muted = false
        processed = true
        caption = ""
        mine = false
        mind = CallMind(turn: mind.turn + 1)
        began = .now
        why = nil
        let audio = CallAudio()
        let ears = Ears(audio: audio)
        do {
            let call = try await model.coreWaiting { try $0.call(thread: thread, listener: ears) }
            // Ended while it was being set up.
            guard on else {
                call.end()
                return
            }
            audio.send = { [call] sound in call.sound(pcm: sound) }
            try audio.start()
            self.call = call
            self.audio = audio
            UIApplication.shared.isIdleTimerDisabled = true
            showActivity()
        } catch {
            audio.stop()
            finish()
            problem = (error as? VoiceTrouble)?.errorDescription ?? model.text(error)
        }
    }

    func mute() {
        guard on, let call else { return }
        muted.toggle()
        call.mute(on: muted)
        updateActivity()
    }

    /// How loud what is heard and what is said are just now, for Sprite to show.
    func levels() -> (heard: Double, spoken: Double) {
        audio?.levels() ?? (0, 0)
    }

    /// How the microphone side stands, while calls on the phone are being put right.
    func readout() -> String {
        audio?.readout() ?? ""
    }

    /// For now: the phone's own treatment of sound in a call, off or on.
    @Published private(set) var processed = true

    func process() {
        guard on, let audio else { return }
        processed.toggle()
        audio.process(processed)
    }

    /// Stop the voice at once.
    func interrupt() {
        guard on, let call, phase == .speaking else { return }
        audio?.cut()
        call.interrupt()
        phase = .listening
        caption = ""
        updateActivity()
    }

    func end() {
        guard on else { return }
        call?.end()
        finish()
    }

    /// What the box told of the call.
    fileprivate func told(_ event: CallEvent) {
        guard on else { return }
        switch event {
        case .ready:
            if phase == .connecting { phase = .listening }
            began = .now
        case .listening: phase = .listening
        case .thinking: phase = .thinking
        case .speaking: phase = .speaking
        case .heard(let text, let last):
            caption = text
            mine = true
            if last {
                said = true
                mind = CallMind(turn: mind.turn + 1)
            }
        case .said(let text):
            caption = text
            mine = false
        case .cut:
            phase = .listening
            caption = ""
        case .lower:
            break
        case .shape(let shape):
            mind.shapes.append(shape)
            return
        case .failed(let why):
            self.why = why
        case .ended:
            let why = self.why
            finish()
            problem = why
            return
        }
        updateActivity()
    }

    /// The call is over: the microphone, the speaker and the activity go with it.
    private func finish() {
        audio?.stop()
        audio = nil
        call = nil
        on = false
        UIApplication.shared.isIdleTimerDisabled = false
        endActivity()
        // A conversation made for the call, with nothing said in it, is not kept.
        if fresh, !said, let app {
            let id = thread
            Task {
                _ = try? await app.core { try $0.forgetChat(thread: id) }
                if app.chat.thread == id { app.freshConversation() }
            }
        }
        fresh = false
    }

    // MARK: - On the lock screen and in the Dynamic Island

    #if !targetEnvironment(macCatalyst)
    private var activity: Activity<CallActivityAttributes>?

    private var shownState: CallActivityAttributes.ContentState {
        .init(state: state, muted: muted)
    }

    private func showActivity() {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        let attributes = CallActivityAttributes(title: title.isEmpty ? "Sprite" : title, began: began)
        activity = try? Activity<CallActivityAttributes>.request(attributes: attributes, content: .init(state: shownState, staleDate: nil))
    }

    private func updateActivity() {
        guard let activity else { return }
        let state = shownState
        Task { await activity.update(.init(state: state, staleDate: nil)) }
    }

    private func endActivity() {
        guard let activity else { return }
        self.activity = nil
        Task { await activity.end(nil, dismissalPolicy: .immediate) }
    }
    #else
    private func showActivity() {}
    private func updateActivity() {}
    private func endActivity() {}
    #endif
}

/// The shapes the box sent for one thing the person said. Each thing said
/// is a new turn, and the shapes of the one before are let go of.
struct CallMind {
    var turn = 0
    var shapes: [CallShape] = []
}

/// The core's side of the call. Both are called from the call's own thread:
/// the voice goes straight to the speaker, the rest to the main thread.
private final class Ears: CallListener, @unchecked Sendable {
    private let audio: CallAudio

    init(audio: CallAudio) {
        self.audio = audio
    }

    func event(event: CallEvent) {
        if case .cut = event { audio.cut() }
        if case .lower(let on) = event { audio.lower(on) }
        // GPT's voice comes at the pace of speech; Mistral's comes faster and is not held back.
        if case .ready(let provider, _) = event { audio.pace(provider == "OpenAI") }
        Task { @MainActor in CallModel.shared.told(event) }
    }

    func sound(pcm: Data) {
        audio.play(pcm)
    }
}
