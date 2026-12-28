import CryptoKit
import DesktopApp
import DesktopCore
import DesktopShell
import Foundation

/// The key this Mac signs in with as a household screen. The real one is made in the Secure Enclave and cannot
/// leave it: what is saved is of no use on another Mac. Another program on this Mac could sign with it, so it is kept
/// in the Keychain, where only this app reads it.
protocol ReaderKey {
    var saved: Data { get }
    /// SPKI, DER.
    var publicKey: Data { get }
    /// ECDSA with SHA-256, DER.
    func sign(_ message: Data) throws -> Data
}

struct EnclaveKey: ReaderKey {
    private let key: SecureEnclave.P256.Signing.PrivateKey
    init() throws { key = try .init() }
    init(saved: Data) throws { key = try .init(dataRepresentation: saved) }
    var saved: Data { key.dataRepresentation }
    var publicKey: Data { key.publicKey.derRepresentation }
    func sign(_ message: Data) throws -> Data { try key.signature(for: message).derRepresentation }
}

/// Pairs this Mac with the station as one of the household's screens, and signs it in as that screen.
/// An administrator approves it once with the code shown here, and can remove it at any time.
@MainActor final class ReaderPairing: ObservableObject {
    struct Paired: Codable, Equatable {
        let id: String
        let householdId: String
        let credentialId: String
    }
    enum State: Equatable {
        case unpaired
        case asking(code: String)
        case paired(String)
        /// The station no longer accepts the pairing. It is kept, as the station may accept it again.
        case refused(String)
    }
    struct Keys {
        var make: () throws -> ReaderKey = { try EnclaveKey() }
        var restore: (Data) throws -> ReaderKey = { try EnclaveKey(saved: $0) }
    }
    /// Where the pairing is kept.
    struct Vault {
        var read: (_ name: String) throws -> Data?
        var write: (_ name: String, Data) throws -> Void
        var delete: (_ name: String) throws -> Void

        static func keychain(_ service: String) -> Vault {
            Vault(read: { try OwnSecret(service: service, name: $0).read() }, write: { try OwnSecret(service: service, name: $0).write($1) },
                  delete: { try OwnSecret(service: service, name: $0).delete() })
        }
    }
    private struct Saved: Codable {
        let server: URL
        let key: Data
        var paired: Paired?
    }

    static let ask: TimeInterval = 3
    /// A session lasts five minutes.
    static let renew: TimeInterval = 120

    @Published private(set) var state = State.unpaired
    @Published private(set) var problem: String?
    /// The Mac became another screen, or stopped being one.
    var changed: () -> Void = {}

    private let client: SessionClient
    private let defaults: UserDefaults
    private let place: String
    private let keys: Keys
    private let vault: Vault
    private let pause: (TimeInterval) async throws -> Void
    private var server: URL?
    private var asking: Task<Void, Never>?

    init(client: SessionClient, defaults: UserDefaults, profile: String, vault: Vault, keys: Keys = Keys(),
         pause: @escaping (TimeInterval) async throws -> Void = { try await Task.sleep(for: .seconds($0)) }) {
        self.client = client
        self.defaults = defaults
        self.keys = keys
        self.pause = pause
        self.vault = vault
        place = Self.place(profile)
    }

    static func place(_ profile: String) -> String { "reader.station." + profile }

    /// The screen this Mac is now. Nil while it is an ordinary browser screen.
    var screen: String? {
        if case .paired(let id) = state { id } else { nil }
    }

    /// Follows the account's station. A pairing belongs to the station it was made with.
    func use(_ server: URL?) {
        stopAsking()
        self.server = server
        problem = nil
        state = saved?.paired.map { .paired($0.id) } ?? .unpaired
    }

    private var saved: Saved? {
        guard let saved = kept(place), saved.server == server else { return nil }
        return saved
    }

    private func kept(_ name: String) -> Saved? {
        do {
            if let data = try vault.read(name) { return try? JSONDecoder().decode(Saved.self, from: data) }
            // An older version kept it among the settings, which any program can read. It moves once, and works on.
            guard let old = defaults.data(forKey: name) else { return nil }
            try vault.write(name, old)
            defaults.removeObject(forKey: name)
            Diagnostics.app.notice("reader.pairing_moved", [:])
            return try? JSONDecoder().decode(Saved.self, from: old)
        } catch {
            Diagnostics.app.error("reader.pairing_unreadable", ["reason": Diagnostics.failure(error)])
            return nil
        }
    }

    private func keep(_ saved: Saved, as name: String) throws { try vault.write(name, try JSONEncoder().encode(saved)) }

    // MARK: Pairing

    /// The page in Admin where the code is approved, with this Mac, the code and the Media area filled in.
    /// They follow the #, so the browser does not send them to a server as part of the address.
    func approval(of code: String, name: String) -> URL? {
        func plain(_ text: String) -> String { text.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "" }
        return server.flatMap {
            ServerOrigin.link("/admin/household/screens#code=\(plain(code))&name=\(plain(name))&areas=media", at: $0)
        }
    }

    /// Shows a code and asks until an administrator has approved it.
    func startAsking() {
        guard let server, screen == nil else { return }
        stopAsking()
        problem = nil
        asking = Task { [weak self, pause] in
            while !Task.isCancelled {
                guard let self, await self.askOnce(server) else { return }
                do { try await pause(Self.ask) } catch { return }
            }
        }
    }

    func stopAsking() {
        asking?.cancel()
        asking = nil
        if case .asking = state { state = saved?.paired.map { .refused($0.id) } ?? .unpaired }
    }

    /// False when there is nothing more to ask.
    func askOnce(_ server: URL) async -> Bool {
        struct Answer: Decodable { let code: String?; let paired: Paired? }
        do {
            if adoptInstalled() { return false }
            // A key that was refused is not used again. One that is still waiting keeps its code.
            var offer: Saved
            if let saved, saved.paired == nil { offer = saved } else {
                offer = Saved(server: server, key: try keys.make().saved, paired: nil)
            }
            let key = try keys.restore(offer.key)
            let answer: Answer = try await post("pair", ["publicKey": key.publicKey.base64EncodedString()], server)
            guard !Task.isCancelled, self.server == server else { return false }
            if adoptInstalled() { return false }
            problem = nil
            if let paired = answer.paired {
                offer.paired = paired
                try keep(offer, as: place)
                state = .paired(paired.id)
                Diagnostics.app.notice("reader.paired", [:])
                changed()
                return false
            }
            guard let code = answer.code else { throw URLError(.badServerResponse) }
            // The old pairing stays in place until there is a code to show for the new one.
            try keep(offer, as: place)
            state = .asking(code: code)
            return true
        } catch {
            guard !Task.isCancelled, self.server == server else { return false }
            problem = ConnectionFailure.message(error)
            return ConnectionFailure.canRetry(error)
        }
    }

    /// An installer paired this Mac while a code was showing. Its pairing is taken, never written over.
    private func adoptInstalled() -> Bool {
        if case .refused = state { return false }
        guard let paired = saved?.paired else { return false }
        problem = nil
        state = .paired(paired.id)
        changed()
        return true
    }

    // MARK: Pairing by an installer

    struct InstallerError: LocalizedError {
        let errorDescription: String?
    }

    /// `--station check|offer|accept`: pairs this Mac with nobody at the screen. The installer takes the public
    /// key to the station, which it can already run commands on. The same three steps pair a TV or a tablet.
    static func installer(_ arguments: [String], profile: Profile, bundleID: String) async throws -> String {
        guard let server = profile.serverURL else {
            throw InstallerError(errorDescription: "Set serverURL in the app profile and build again.")
        }
        let pairing = ReaderPairing(client: SessionClient(), defaults: .standard, profile: profile.id, vault: .keychain(bundleID))
        pairing.use(server)
        let answer = try await pairing.install(arguments)
        return String(decoding: try JSONEncoder().encode(answer), as: UTF8.self)
    }

    struct Installed: Codable, Equatable {
        var paired: Bool?
        var publicKey: String?
    }

    func install(_ arguments: [String]) async throws -> Installed {
        guard let server else { throw URLError(.badURL) }
        switch (arguments.first, arguments.count) {
        case ("check", 2):
            // A pairing with another name does not count: the household calls this Mac something else now.
            guard let paired = saved?.paired, paired.id == arguments[1] else { return Installed(paired: false) }
            do { return Installed(paired: try await signIn() != nil) }
            catch let error as APIError where error.status == 401 { return Installed(paired: false) }
        case ("offer", 1):
            // Kept beside the pairing in use, which goes on working. An interrupted install offers the same key.
            let offer: Saved
            if let waiting = offered, waiting.server == server { offer = waiting } else {
                offer = Saved(server: server, key: try keys.make().saved, paired: nil)
                try keep(offer, as: place + ".offered")
            }
            return Installed(publicKey: try keys.restore(offer.key).publicKey.base64EncodedString())
        case ("accept", 4):
            let paired = Paired(id: arguments[1], householdId: arguments[2], credentialId: arguments[3])
            guard var offer = offered, offer.server == server, Self.names(paired.credentialId, paired.id) else {
                throw InstallerError(errorDescription: "Offer a key first, and accept it for the same screen.")
            }
            offer.paired = paired
            _ = try await credential(offer, paired, server)
            try keep(offer, as: place)
            try? vault.delete(place + ".offered")
            state = .paired(paired.id)
            changed()
            return Installed(paired: true)
        default:
            throw InstallerError(errorDescription: "Usage: --station check ID | offer | accept ID HOUSEHOLD CREDENTIAL")
        }
    }

    /// Whether a pairing was made for this screen. One that was removed and paired again has a number after its name.
    static func names(_ credentialId: String, _ id: String) -> Bool {
        let name = "screen." + id
        return credentialId == name || credentialId.hasPrefix(name + ".")
            && Int(credentialId.dropFirst(name.count + 1)) != nil
    }

    private var offered: Saved? { kept(place + ".offered") }

    // MARK: Signing in

    /// The station's session for this screen. Nil when this Mac is not paired.
    func signIn() async throws -> String? {
        guard let server, let saved, let paired = saved.paired else { return nil }
        do {
            let session = try await credential(saved, paired, server)
            accepted(paired, on: server)
            return session
        } catch let error as APIError where error.status == 401 {
            refused(paired, on: server)
            throw error
        }
    }

    private func credential(_ saved: Saved, _ paired: Paired, _ server: URL) async throws -> String {
        struct Challenge: Decodable { let challenge: String }
        struct Session: Decodable { let credential: String }
        let question: Challenge = try await post("challenge", ["credentialId": paired.credentialId], server)
        // Sign only a challenge made for this screen.
        guard question.challenge.hasPrefix("dayside.station.session.v1~\(paired.householdId)~\(paired.credentialId)~")
        else { throw URLError(.badServerResponse) }
        let proof = try keys.restore(saved.key).sign(Data(question.challenge.utf8))
        let session: Session = try await post("session", ["challenge": question.challenge,
                                                          "signature": proof.base64EncodedString()], server)
        return session.credential
    }

    private func accepted(_ paired: Paired, on server: URL) {
        guard self.server == server, state == .refused(paired.id) else { return }
        state = .paired(paired.id)
        changed()
    }

    private func refused(_ paired: Paired, on server: URL) {
        guard self.server == server, state == .paired(paired.id) else { return }
        state = .refused(paired.id)
        Diagnostics.app.notice("reader.pairing_refused", [:])
        changed()
    }

    private func post<T: Decodable>(_ action: String, _ body: [String: String], _ server: URL) async throws -> T {
        try await client.request(server, "/api/v1/device/station/" + action, method: "POST",
                                 body: try JSONEncoder().encode(body), contentType: "application/json")
    }
}
