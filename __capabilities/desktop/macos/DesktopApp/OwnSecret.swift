import Foundation
import Security

/// A Keychain item only this app's own build reads. Without an Apple team in the signature macOS ties an item to the
/// build that wrote it: another build has to ask for the login password to read it, and cannot delete it at all. So
/// each such build keeps an item of its own, and SessionHandover fills the next build's.
package struct OwnSecret {
    private let service: String
    private let account: String

    package init(service: String, name: String) {
        self.service = service
        account = Self.build.map { name + "." + $0 } ?? name
    }
    /// The item every build shared before each had its own.
    init(service: String, shared name: String) { self.service = service; account = name }

    /// Nil when the signature has an Apple team, which every update shares.
    static let build: String? = {
        var me: SecCode?, file: SecStaticCode?, details: CFDictionary?
        guard SecCodeCopySelf([], &me) == errSecSuccess, let me,
              SecCodeCopyStaticCode(me, [], &file) == errSecSuccess, let file,
              SecCodeCopySigningInformation(file, SecCSFlags(rawValue: kSecCSSigningInformation), &details) == errSecSuccess,
              let details = details as? [String: Any], details[kSecCodeInfoTeamIdentifier as String] == nil,
              let hash = details[kSecCodeInfoUnique as String] as? Data else { return nil }
        return hash.map { String(format: "%02x", $0) }.joined()
    }()

    private var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
    }

    package func read() throws -> Data? {
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query.merging([kSecReturnData as String: true]) { _, new in new } as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        try check(status)
        guard let data = result as? Data else { throw CocoaError(.fileReadCorruptFile) }
        return data
    }

    package func write(_ data: Data) throws {
        let attributes = [kSecValueData as String: data]
        let status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            try check(SecItemAdd(query.merging(attributes) { _, new in new } as CFDictionary, nil))
        } else {
            try check(status)
        }
    }

    package func delete() throws {
        let status = SecItemDelete(query as CFDictionary)
        if status != errSecItemNotFound { try check(status) }
    }

    private func check(_ status: OSStatus) throws {
        guard status == errSecSuccess else {
            throw NSError(domain: NSOSStatusErrorDomain, code: Int(status), userInfo: [
                NSLocalizedDescriptionKey: SecCopyErrorMessageString(status, nil) as String? ?? "Keychain error"
            ])
        }
    }
}
