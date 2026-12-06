import Foundation
import SwiftUI

/// The app's one long-lived object. Every call into the core blocks on disk
/// or the network, so all of them run on `work`, never on the main thread.
@MainActor
final class AppModel: ObservableObject {
    @Published var paired = false
    /// True from a successful claim until setup's last screen is dismissed.
    @Published var justPaired = false
    @Published var notes: [NoteRow] = []
    @Published var locked = false
    @Published var offline = false
    @Published var message: String?
    @Published var pendingLink: String?
    /// True while the Assistants sheet should be up; a `sprite://approve`
    /// link from a sign-in page sets it.
    @Published var showAssistants = false
    /// Set by that link too: go straight to the screen where requests appear.
    @Published var approving = false

    let sprite: Sprite
    private let work = DispatchQueue(label: "sprite.core", qos: .userInitiated)
    private var watching = false

    init() {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("sprite")
        // The core cannot start without its folder; nothing useful can run if this fails.
        sprite = try! Sprite.open(dir: dir.path, secrets: KeychainSecrets())
        paired = sprite.isPaired()
        notes = sprite.notes()
        if paired { startWatching() }
    }

    /// Run a core call off the main thread.
    func core<T: Sendable>(_ body: @escaping @Sendable (Sprite) throws -> T) async throws -> T {
        let sprite = self.sprite
        return try await withCheckedThrowingContinuation { done in
            work.async { done.resume(with: Result { try body(sprite) }) }
        }
    }

    func claim(link: String, name: String) async throws {
        let device = UIDevice.current.name
        try await core { try $0.claimWithLink(link: link, addr: nil, personName: name, deviceName: device) }
        await didPair()
    }

    func claim(addr: String, code: String, name: String) async throws {
        let device = UIDevice.current.name
        try await core { try $0.claimWithCode(addr: addr, code: code, personName: name, deviceName: device) }
        await didPair()
    }

    private func didPair() async {
        justPaired = true
        paired = true
        await refresh()
        startWatching()
    }

    func newNote(_ text: String) async -> String? {
        do {
            let id = try await core { try $0.createNote(text: text) }
            notes = sprite.notes()
            await refresh()
            return id
        } catch { show(error); return nil }
    }

    /// Sync with the box. Offline and locked are states, not errors: notes
    /// stay usable and sync later.
    func refresh() async {
        do {
            _ = try await core { try $0.sync() }
            offline = false
            locked = false
        } catch SpriteError.Locked {
            locked = true
        } catch SpriteError.Offline {
            offline = true
        } catch { show(error) }
        notes = sprite.notes()
    }

    func unlock() async {
        do {
            try await core { try $0.unlock() }
            locked = false
            await refresh()
        } catch { show(error) }
    }

    /// While the app is open, wait on the box's change feed so an agent's
    /// edit shows up without pulling to refresh.
    private func startWatching() {
        guard !watching else { return }
        watching = true
        let sprite = self.sprite
        Task.detached(priority: .utility) { [weak self] in
            while true {
                do {
                    let changed = try sprite.waitForChanges(seconds: 50)
                    if !changed.isEmpty {
                        await MainActor.run {
                            self?.notes = sprite.notes()
                            NotificationCenter.default.post(name: .spriteNotesChanged, object: changed)
                        }
                    }
                } catch {
                    try? await Task.sleep(for: .seconds(5))
                }
            }
        }
    }

    func show(_ error: Error) {
        message = text(error)
    }

    func text(_ error: Error) -> String {
        (error as? SpriteError)?.text ?? error.localizedDescription
    }

    /// A `sprite://` link opened from outside the app.
    func open(_ url: URL) {
        if url.host == "approve" {
            guard paired else { return }
            approving = true
            showAssistants = true
        } else {
            pendingLink = url.absoluteString
        }
    }
}

extension Notification.Name {
    /// Posted with the ids of notes the box changed.
    static let spriteNotesChanged = Notification.Name("spriteNotesChanged")
}

extension SpriteError {
    /// What to show the person. (The generated `errorDescription` is a debug dump.)
    var text: String {
        switch self {
        case .Offline: return "Sprite can't be reached right now. Your notes are saved on this phone."
        case .Locked: return "Sprite is locked."
        case .NotPaired: return "This phone isn't paired with a Sprite yet."
        case .Refused(let reason), .Invalid(let reason): return reason
        case .Storage(let reason): return "Sprite's storage on this phone failed: \(reason)"
        }
    }
}
