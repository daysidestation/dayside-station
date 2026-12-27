import DesktopCore
import Foundation
import Security

/// The saved sign-in. Without an Apple team in the signature macOS ties an item to the build that wrote it: another
/// build has to ask for the login password to read it, and cannot delete it at all. So each such build keeps an item of
/// its own, and SessionHandover fills the next build's.
package struct KeychainStore {
    package init(service: String) {
        self.service = service
        build = Self.ownBuild
        defaults = UserDefaults(suiteName: service) ?? .standard
    }
    let service: String
    /// Nil when the signature has an Apple team, which every update shares.
    private let build: String?
    private let defaults: UserDefaults
    private static let shared = "desktop-session"
    /// The item all builds once shared has been read, or was signed out of. It is not read again.
    private static let movedKey = "session.own-item"
    private static let queue = DispatchQueue(label: "dev.daysidestation.desktop.keychain", qos: .userInitiated)

    private func perform<T>(_ body: @escaping () throws -> T) async throws -> T {
        try await withCheckedThrowingContinuation { continuation in
            Self.queue.async { continuation.resume(with: Result(catching: body)) }
        }
    }

    package func load() async throws -> Session? { try await perform { try loadItem() } }
    package func save(_ session: Session) async throws { try await perform { try saveItem(session) } }
    package func clear() async throws { try await perform { try clearItem() } }

    private static let ownBuild: String? = {
        var me: SecCode?, file: SecStaticCode?, details: CFDictionary?
        guard SecCodeCopySelf([], &me) == errSecSuccess, let me,
              SecCodeCopyStaticCode(me, [], &file) == errSecSuccess, let file,
              SecCodeCopySigningInformation(file, SecCSFlags(rawValue: kSecCSSigningInformation), &details) == errSecSuccess,
              let details = details as? [String: Any], details[kSecCodeInfoTeamIdentifier as String] == nil,
              let hash = details[kSecCodeInfoUnique as String] as? Data else { return nil }
        return hash.map { String(format: "%02x", $0) }.joined()
    }()

    private func query(_ account: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service,
         kSecAttrAccount as String: account]
    }

    private var query: [String: Any] { query(build.map { Self.shared + "." + $0 } ?? Self.shared) }

    private func loadItem() throws -> Session? {
        if let own = try read(query) { return own }
        guard build != nil, !defaults.bool(forKey: Self.movedKey), let session = try read(query(Self.shared)) else { return nil }
        try saveItem(session)
        // Deleting it works only for the build that wrote it. Left behind, it is not read again.
        SecItemDelete(query(Self.shared) as CFDictionary)
        return session
    }

    private func read(_ query: [String: Any]) throws -> Session? {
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
        if build != nil { defaults.set(true, forKey: Self.movedKey) }
    }

    private func clearItem() throws {
        if build != nil { defaults.set(true, forKey: Self.movedKey) }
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
