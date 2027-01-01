/// Shared by the notification extension and the app. Only the extension
/// sees the decrypted source. Never infer a destination from display text.
enum NoticeDestination: String {
    case chat, box, updates, today, devices

    static let key = "sprite-destination"

    /// What a run is called when it asks about a device that waits to join.
    static let deviceRun = "device:"

    static func news(source: String, hasRun: Bool, run: String = "") -> Self? {
        // "Allow a new device?" is answered under Devices.
        if run.hasPrefix(deviceRun) { return .devices }
        if source.hasPrefix("chat:") { return .chat }
        if source == "update" { return .updates }
        // Backups are a page under Your box.
        if source == "backup" { return .box }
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
