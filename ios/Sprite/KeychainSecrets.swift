import Foundation
import Security

/// The app's secrets (device key, data key, household key, lease) in the
/// Keychain: this device only, readable after the first unlock so that the
/// notification extension can answer for the app while the phone is locked.
///
/// The app and its extensions share one keychain group, and the Mac build
/// names the same one. A build that is not signed (the simulator, CI) has no
/// group and uses the app's own keychain.
///
/// A name starting with `synced.` is the one item that travels: it is kept
/// in iCloud Keychain, so the person's other Apple devices see it.
final class KeychainSecrets: SecretStore, @unchecked Sendable {
    private let service = "app.contextsprite"
    private let group: String?

    init() {
        let prefix = Bundle.main.object(forInfoDictionaryKey: "SpriteKeychainPrefix") as? String ?? ""
        group = prefix.isEmpty || prefix.hasPrefix("$") ? nil : prefix + "app.contextsprite.shared"
    }

    private func query(_ name: String, shared: Bool) -> [String: Any] {
        var q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: name]
        if name.hasPrefix("synced.") { q[kSecAttrSynchronizable as String] = true }
        if shared, let group { q[kSecAttrAccessGroup as String] = group }
        return q
    }

    private func read(_ name: String, shared: Bool) -> Data? {
        var q = query(name, shared: shared)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        return SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess ? out as? Data : nil
    }

    func get(name: String) -> Data? {
        if let value = read(name, shared: true) { return value }
        guard group != nil, let old = read(name, shared: false) else { return nil }
        // Saved by a version from before the shared group: move it there.
        set(name: name, value: old)
        return old
    }

    func set(name: String, value: Data) {
        // Without a group this removes the item wherever this app can see it.
        SecItemDelete(query(name, shared: false) as CFDictionary)
        var q = query(name, shared: true)
        q[kSecValueData as String] = value
        // An item that syncs cannot be "this device only".
        q[kSecAttrAccessible as String] = name.hasPrefix("synced.") ? kSecAttrAccessibleAfterFirstUnlock : kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        if SecItemAdd(q as CFDictionary, nil) != errSecSuccess, group != nil {
            q.removeValue(forKey: kSecAttrAccessGroup as String)
            SecItemAdd(q as CFDictionary, nil)
        }
    }

    func remove(name: String) {
        SecItemDelete(query(name, shared: false) as CFDictionary)
    }
}

/// What the notification extension did the last time it was woken, for the
/// app to show. It is not a secret; it lives here because the keychain group
/// is the one place both can reach.
struct LastWake: Codable {
    var at: Date
    /// `unlocked`, `open`, `elsewhere`, `none` or `offline`.
    var outcome: String
    var seconds: Double

    static let name = "last_wake"

    static func load(_ secrets: KeychainSecrets = KeychainSecrets()) -> LastWake? {
        secrets.get(name: name).flatMap { try? JSONDecoder().decode(LastWake.self, from: $0) }
    }

    func save(_ secrets: KeychainSecrets) {
        if let data = try? JSONEncoder().encode(self) { secrets.set(name: LastWake.name, value: data) }
    }
}
