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
                    // A route to show: a picture of it on the map. Drawn
                    // before the words are set, since it can take a moment.
                    let picture = notice.route.count > 1
                        ? RoutePicture.attachment(route: notice.route, marks: notice.marks)
                        : Self.photo(notice.picture, name: notice.pictureName)
                    self.lock.lock()
                    if let picture { self.content?.attachments = [picture] }
                    self.content?.title = notice.title
                    self.content?.body = notice.text
                    if let destination = NoticeDestination.news(source: notice.source, hasRun: !notice.run.isEmpty, run: notice.run) {
                        self.content?.userInfo[NoticeDestination.key] = destination.rawValue
                    }
                    if notice.fromChat { self.content?.userInfo["sprite-chat"] = notice.thread }
                    if !notice.run.isEmpty && !notice.choices.isEmpty {
                        // The words to answer with become buttons; the app
                        // gives the run the one that was tapped.
                        self.content?.userInfo["sprite-run"] = notice.run
                        self.content?.categoryIdentifier = Self.category(for: notice.choices, unlockFirst: notice.run.hasPrefix(NoticeDestination.deviceRun))
                    }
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
        content?.userInfo[NoticeDestination.key] = NoticeDestination.box.rawValue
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

    /// The picture that came with a notice, such as who rang. The system
    /// moves the file into its own store when the notification is shown.
    private static func photo(_ data: Data, name: String) -> UNNotificationAttachment? {
        let ending = (name as NSString).pathExtension.lowercased()
        guard !data.isEmpty, ["jpg", "jpeg", "png", "gif"].contains(ending) else { return nil }
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathExtension(ending)
        guard (try? data.write(to: file)) != nil else { return nil }
        return try? UNNotificationAttachment(identifier: "picture", url: file)
    }

    /// A notification category whose buttons are these words, registered
    /// before the notification is shown. Returns its name. Letting a new
    /// device in asks for the phone to be unlocked first: whoever picks up
    /// a locked phone must not be able to say yes. Refusing does not.
    private static func category(for choices: [String], unlockFirst: Bool) -> String {
        let name = (unlockFirst ? "sprite-unlock-" : "sprite-answer-") + choices.joined(separator: "-")
        let actions = choices.prefix(4).map { word in
            let no = word == "no" || word == "refuse"
            var options: UNNotificationActionOptions = no ? [.destructive] : []
            if unlockFirst && !no { options.insert(.authenticationRequired) }
            return UNNotificationAction(identifier: word, title: word.prefix(1).uppercased() + word.dropFirst(), options: options)
        }
        let center = UNUserNotificationCenter.current()
        let done = DispatchSemaphore(value: 0)
        center.getNotificationCategories { known in
            var all = known.filter { $0.identifier != name }
            all.insert(UNNotificationCategory(identifier: name, actions: actions, intentIdentifiers: []))
            center.setNotificationCategories(all)
            done.signal()
        }
        _ = done.wait(timeout: .now() + 2)
        return name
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
