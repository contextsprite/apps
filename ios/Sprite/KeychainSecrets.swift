import Foundation
import Security

/// The app's three secrets (device key, data key, household key) in the
/// Keychain: this device only, readable after the first unlock so a
/// background refresh can sync.
final class KeychainSecrets: SecretStore, @unchecked Sendable {
    private let service = "dev.mutahhir.sprite"

    private func query(_ name: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: name]
    }

    func get(name: String) -> Data? {
        var q = query(name)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        return SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess ? out as? Data : nil
    }

    func set(name: String, value: Data) {
        SecItemDelete(query(name) as CFDictionary)
        var q = query(name)
        q[kSecValueData as String] = value
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(q as CFDictionary, nil)
    }

    func remove(name: String) {
        SecItemDelete(query(name) as CFDictionary)
    }
}
