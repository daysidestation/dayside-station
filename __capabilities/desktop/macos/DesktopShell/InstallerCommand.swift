import Foundation

/// A command an installer gives the app's program in place of starting the app, such as `--station check`.
/// It answers with one line and ends. What it prints must hold no secret.
@MainActor package enum InstallerCommand {
    package typealias Run = (_ arguments: [String], _ profile: Profile, _ bundleID: String) async throws -> String
    private static var commands: [String: Run] = [:]

    package static func contribute(_ name: String, run: @escaping Run) {
        precondition(commands[name] == nil)
        commands[name] = run
    }

    /// Whether this start is for a command and never becomes the app. Known before any command is contributed, so a
    /// module can ask while it installs.
    package static func isAsked(in arguments: [String]) -> Bool { arguments.first?.hasPrefix("--") ?? false }

    /// Nil when the arguments name no command, and the app starts as usual.
    package static func named(in arguments: [String]) -> ((Profile, String) async throws -> String)? {
        guard let name = arguments.first, let run = commands[name] else { return nil }
        return { profile, bundleID in try await run(Array(arguments.dropFirst()), profile, bundleID) }
    }
}
