import DesktopCore
import Foundation

/// The saved sign-in.
package struct KeychainStore {
    static let name = "desktop-session"
    package init(service: String) {
        own = OwnSecret(service: service, name: Self.name)
        shared = OwnSecret(service: service, shared: Self.name)
        defaults = UserDefaults(suiteName: service) ?? .standard
    }
    private let own: OwnSecret
    private let shared: OwnSecret
    private let defaults: UserDefaults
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

    private func loadItem() throws -> Session? {
        if let own = try read(own) { return own }
        guard OwnSecret.build != nil, !defaults.bool(forKey: Self.movedKey), let session = try read(shared) else { return nil }
        try saveItem(session)
        // Deleting it works only for the build that wrote it. Left behind, it is not read again.
        try? shared.delete()
        return session
    }

    private func read(_ item: OwnSecret) throws -> Session? {
        try item.read().map { try JSONDecoder().decode(Session.self, from: $0) }
    }

    private func saveItem(_ session: Session) throws {
        try own.write(try JSONEncoder().encode(session))
        if OwnSecret.build != nil { defaults.set(true, forKey: Self.movedKey) }
    }

    private func clearItem() throws {
        if OwnSecret.build != nil { defaults.set(true, forKey: Self.movedKey) }
        try own.delete()
    }
}
