import DesktopCore
import DesktopShell
import Foundation
import Security

/// Passes the saved sign-in, and what else a feature keeps in the Keychain, from the installed app to the build that
/// replaces it.
/// macOS ties a Keychain item to the exact build that wrote it when the signer has no Apple team, so without this
/// every update asks for the login password. The installer runs `--hand-over <new app>` on the installed app.
package enum SessionHandover {
    /// What goes along with the sign-in, by the name of its item.
    @MainActor private static var names: [String] = []
    @MainActor package static func include(_ name: String) { names.append(name) }

    private struct Parcel: Codable { var session: Session?; let secrets: [String: Data] }

    struct Refused: LocalizedError {
        let errorDescription: String?
        init(_ reason: String) { errorDescription = reason }
    }

    @MainActor static func install() {
        InstallerCommand.contribute("--hand-over") { arguments, _, bundleID in
            guard let path = arguments.first else { throw Refused("Name the app that takes over.") }
            return try await give(to: URL(fileURLWithPath: path), bundleID, names)
        }
        InstallerCommand.contribute("--take-over") { _, _, bundleID in
            guard let data = try FileHandle.standardInput.readToEnd() else { throw Refused("Nothing was handed over.") }
            // A build from before this gives the sign-in alone.
            let parcel = try (try? JSONDecoder().decode(Parcel.self, from: data))
                ?? Parcel(session: JSONDecoder().decode(Session.self, from: data), secrets: [:])
            for (name, secret) in parcel.secrets where names.contains(name) { try OwnSecret(service: bundleID, name: name).write(secret) }
            if let session = parcel.session { try await KeychainStore(service: bundleID).save(session) }
            return "taken"
        }
    }

    private static func give(to app: URL, _ bundleID: String, _ names: [String]) async throws -> String {
        let requirement = try ownRequirement()
        var file: SecStaticCode?
        guard SecStaticCodeCreateWithPath(app as CFURL, [], &file) == errSecSuccess, let file,
              SecStaticCodeCheckValidity(file, SecCSFlags(rawValue: kSecCSStrictValidate | kSecCSCheckAllArchitectures),
                                         requirement) == errSecSuccess,
              let program = Bundle(url: app)?.executableURL else { throw Refused("That app is not signed by this app's signer.") }
        let store = KeychainStore(service: bundleID)
        var secrets: [String: Data] = [:]
        for name in names { secrets[name] = try OwnSecret(service: bundleID, name: name).read() }
        let parcel = Parcel(session: try await store.load(), secrets: secrets)
        guard parcel.session != nil || !secrets.isEmpty else { return "nothing to hand over" }
        let secret = try JSONEncoder().encode(parcel)

        let process = Process(), input = Pipe(), output = Pipe()
        process.executableURL = program
        process.arguments = ["--take-over"]
        process.standardInput = input
        process.standardOutput = output
        try process.run()
        // The file could have been swapped since the check, so the running program is checked too, before it gets anything.
        guard isSigned(process.processIdentifier, by: requirement) else {
            process.terminate()
            throw Refused("The running app is not signed by this app's signer.")
        }
        do {
            try input.fileHandleForWriting.write(contentsOf: secret)
            try input.fileHandleForWriting.close()
            process.waitUntilExit()
            guard process.terminationStatus == 0 else { throw Refused("The new app did not take the sign-in.") }
        } catch {
            if process.isRunning { process.terminate() }
            throw error
        }
        // The new build has an item of its own now. macOS sometimes refuses to delete the old one; the hand-over still stands.
        do {
            for name in secrets.keys { try OwnSecret(service: bundleID, name: name).delete() }
            try await store.clear()
        } catch {
            Diagnostics.app.error("session.handover_leftover", ["reason": Diagnostics.failure(error)])
            return "handed over; this build's own copy could not be removed"
        }
        return "handed over"
    }

    /// What identifies this app's signer. An ad hoc build is only itself, so it hands over to nobody else.
    private static func ownRequirement() throws -> SecRequirement {
        var me: SecCode?, file: SecStaticCode?, requirement: SecRequirement?
        guard SecCodeCopySelf([], &me) == errSecSuccess, let me,
              SecCodeCopyStaticCode(me, [], &file) == errSecSuccess, let file,
              SecCodeCopyDesignatedRequirement(file, [], &requirement) == errSecSuccess, let requirement
        else { throw Refused("This app could not read its own signature.") }
        return requirement
    }

    private static func isSigned(_ pid: pid_t, by requirement: SecRequirement) -> Bool {
        var code: SecCode?
        let attributes = [kSecGuestAttributePid: pid] as CFDictionary
        return SecCodeCopyGuestWithAttributes(nil, attributes, [], &code) == errSecSuccess
            && code.map { SecCodeCheckValidity($0, [], requirement) == errSecSuccess } == true
    }
}
