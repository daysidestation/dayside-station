import DesktopCore
import Foundation
import Security

package struct KeychainStore {
    package init(service: String) { self.service = service }
    let service: String
    private static let queue = DispatchQueue(label: "dev.daysidestation.desktop.keychain", qos: .userInitiated)

    private func perform<T>(_ body: @escaping () throws -> T) async throws -> T {
        try await withCheckedThrowingContinuation { continuation in
            Self.queue.async { continuation.resume(with: Result(catching: body)) }
        }
    }

    package func load() async throws -> Session? { try await perform { try loadItem() } }
    package func save(_ session: Session) async throws { try await perform { try saveItem(session) } }
    package func clear() async throws { try await perform { try clearItem() } }

    private var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service,
         kSecAttrAccount as String: "desktop-session"]
    }

    private func loadItem() throws -> Session? {
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query.merging([kSecReturnData as String: true]) { _, new in new } as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        try check(status)
        guard let data = result as? Data else { throw CocoaError(.fileReadCorruptFile) }
        return try JSONDecoder().decode(Session.self, from: data)
    }

    private func saveItem(_ session: Session) throws {
        let data = try JSONEncoder().encode(session)
        let attributes = [kSecValueData as String: data]
        let status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            try check(SecItemAdd(query.merging(attributes) { _, new in new } as CFDictionary, nil))
        } else {
            try check(status)
        }
    }

    private func clearItem() throws {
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
