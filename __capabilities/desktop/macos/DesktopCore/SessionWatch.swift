import Foundation

/// Tells features that hold no sign-in screen of their own when the account session starts or ends.
@MainActor public enum SessionWatch {
    public private(set) static var current: Session?
    private static var watchers: [(Session?) -> Void] = []

    /// Calls the watcher now with the current session, and again on every change.
    public static func watch(_ watcher: @escaping (Session?) -> Void) {
        watchers.append(watcher)
        watcher(current)
    }

    /// Called by the owner of the session when it signs in or out.
    public static func update(_ session: Session?) {
        guard session != current else { return }
        current = session
        for watcher in watchers { watcher(session) }
    }
}
