import AppIntents
import Foundation

/// The app's one core, for the screens and for what runs without them,
/// such as a question asked through Siri.
enum Core {
    static let shared: Sprite = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("sprite")
        // The core cannot start without its folder; nothing useful can run if this fails.
        return try! Sprite.open(dir: dir.path, secrets: KeychainSecrets())
    }()
}

/// "Ask Sprite": a question, said or typed, that the person's box answers
/// from what it holds. Siri speaks the answer.
struct AskSprite: AppIntent {
    static let title: LocalizedStringResource = "Ask Sprite"
    static let description = IntentDescription("Ask your box a question. It answers from what it holds.")
    static let openAppWhenRun = false

    @Parameter(title: "Question", requestValueDialog: "What do you want to know?")
    var question: String

    func perform() async throws -> some IntentResult & ProvidesDialog & ReturnsValue<String> {
        let asked = question
        let answer: String = await withCheckedContinuation { done in
            DispatchQueue.global(qos: .userInitiated).async {
                do {
                    guard Core.shared.isPaired() else { return done.resume(returning: "Sprite is not set up on this phone yet.") }
                    done.resume(returning: try Core.shared.ask(question: asked))
                } catch {
                    done.resume(returning: (error as? SpriteError)?.text ?? "Your box could not be reached.")
                }
            }
        }
        return .result(value: answer, dialog: IntentDialog(stringLiteral: answer))
    }
}

/// What Siri listens for without any setting up.
struct SpriteShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: AskSprite(),
            phrases: ["Ask \(.applicationName)", "Ask \(.applicationName) something", "A question for \(.applicationName)"],
            shortTitle: "Ask Sprite",
            systemImageName: "sparkles"
        )
    }
}
