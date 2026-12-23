/// Shared by the notification extension and the app. Only the extension
/// sees the decrypted source. Never infer a destination from display text.
enum NoticeDestination: String {
    case chat, box, updates, today

    static let key = "sprite-destination"

    static func news(source: String, hasRun: Bool) -> Self? {
        if source.hasPrefix("chat:") { return .chat }
        if source == "update" { return .updates }
        // Today lists workflow questions, proposal reviews and approvals.
        if hasRun || source.hasPrefix("agent:") || source.hasPrefix("workflow:") || source == "approval" {
            return .today
        }
        return nil
    }

    static func tapped(value: String?, thread: String?) -> Self? {
        // Older delivered chat notifications carry only the thread key.
        guard let value else { return thread == nil ? nil : .chat }
        return Self(rawValue: value)
    }
}
