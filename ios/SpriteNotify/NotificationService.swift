import Foundation
import UserNotifications

/// Runs for about thirty seconds when a push for this app arrives, whether
/// or not the app is running. A push from the box's relay carries no
/// content, only its kind and a tag for the network the box was seen on.
/// For a restart, this answers the lease so the box unlocks without anyone
/// touching the phone, then rewrites the notification to say what happened.
/// For news, it asks the box for the words and shows those.
final class NotificationService: UNNotificationServiceExtension {
    private let lock = NSLock()
    private var handler: ((UNNotificationContent) -> Void)?
    private var content: UNMutableNotificationContent?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        handler = contentHandler
        content = request.content.mutableCopy() as? UNMutableNotificationContent
        let info = request.content.userInfo["sprite"] as? [String: Any]
        let kind = info?["kind"] as? String ?? ""
        let net = info?["net"] as? String ?? ""
        if kind == "news" {
            // The push names a notice by number; its words are on the box.
            let number = (info?["ref"] as? NSNumber)?.uint64Value ?? 0
            DispatchQueue.global(qos: .userInitiated).async {
                if number > 0, let notice = noticeText(secrets: KeychainSecrets(), number: number) {
                    self.lock.lock()
                    self.content?.title = notice.title
                    self.content?.body = notice.text
                    self.lock.unlock()
                }
                self.deliver()
            }
            return
        }
        guard kind == "restart" || kind == "checkin" else {
            deliver()
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            let started = Date()
            let secrets = KeychainSecrets()
            let outcome = answerLease(secrets: secrets, net: net)
            let (word, title, body) = Self.wording(kind: kind, outcome: outcome)
            LastWake(at: started, outcome: word, seconds: Date().timeIntervalSince(started)).save(secrets)
            self.lock.lock()
            if let title { self.content?.title = title }
            if let body { self.content?.body = body }
            self.lock.unlock()
            self.deliver()
        }
    }

    /// The system is about to stop this extension: show what there is.
    override func serviceExtensionTimeWillExpire() {
        deliver()
    }

    private func deliver() {
        lock.lock()
        let (handler, content) = (self.handler, self.content)
        self.handler = nil
        lock.unlock()
        if let handler, let content { handler(content) }
    }

    /// A word for the app's records, and the notification's new text. `nil`
    /// keeps the text the relay sent, which asks the person to open the app.
    private static func wording(kind: String, outcome: LeaseOutcome) -> (String, String?, String?) {
        switch outcome {
        case .unlocked:
            return ("unlocked", "Sprite", "Your box restarted and is unlocked again.")
        case .alreadyOpen:
            return ("open", "Sprite", kind == "restart" ? "Your box restarted and is unlocked again." : "Checked in with your box.")
        case .somewhereNew:
            return ("elsewhere", "Sprite started somewhere new", "Open Sprite to unlock it if that was you.")
        case .noLease:
            return ("none", nil, nil)
        case .offline:
            return ("offline", "Sprite restarted", "This phone can't reach your box right now. Open Sprite to unlock it.")
        }
    }
}
