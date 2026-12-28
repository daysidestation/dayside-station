import DesktopCore
import Foundation

/// One sitting at the piano, without its notes: what the station's Lifelog is told.
struct PlayedSession: Codable, Equatable, Identifiable {
    /// What a person last said about it, until the station has heard.
    struct Answer: Codable, Equatable { let username: String; let mine: Bool }

    let id: UUID
    let started: Date
    let lastPlayed: Date
    let notes: Int
    let instrument: String?
    var isSent = false
    /// The station will never take it, so it is not sent again.
    var isRefused = false
    /// Who said it was theirs, as the station has it. Nobody, until a person says so.
    var player: String?
    var answer: Answer?

    init?(_ take: Take, instrument: String?) {
        guard take.presses > 0 else { return nil }
        id = take.id
        started = take.started
        lastPlayed = take.started.addingTimeInterval(take.duration)
        notes = take.presses
        self.instrument = instrument
    }

    func isMine(_ username: String) -> Bool {
        if let answer, answer.username == username { return answer.mine }
        return player == username
    }
}

/// Sessions on this Mac's disk. The recorder adds them, with nobody signed in; the app sends them and marks them.
struct SessionNotes {
    let folder: URL
    /// Sent ones that stay, to be shown and claimed.
    var kept = 20

    private func file(_ id: UUID) -> URL { folder.appending(path: "\(id.uuidString).json") }

    /// A take saved a second time is the same session, and what is known about it stays.
    func add(_ session: PlayedSession) throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        do { try JSONEncoder().encode(session).write(to: file(session.id), options: .withoutOverwriting) }
        catch let error as CocoaError where error.code == .fileWriteFileExists {}
    }

    func update(_ session: PlayedSession) throws { try JSONEncoder().encode(session).write(to: file(session.id), options: .atomic) }

    /// Newest first.
    func all() -> [PlayedSession] {
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        return files.filter { $0.pathExtension == "json" }
            .compactMap { try? JSONDecoder().decode(PlayedSession.self, from: Data(contentsOf: $0)) }
            .sorted { $0.started > $1.started }
    }

    func tidy() {
        for session in all().dropFirst(kept) where (session.isSent || session.isRefused) && session.answer == nil {
            try? FileManager.default.removeItem(at: file(session.id))
        }
    }
}

/// Sends sessions to the station while someone is signed in, and tries again later when it cannot.
@MainActor final class PlayedSessions: ObservableObject {
    /// Method, path and body, to the player the station then has.
    typealias Send = (Session, String, String, Data) async throws -> String?

    @Published private(set) var recent: [PlayedSession] = []
    @Published private(set) var username: String?
    @Published private(set) var problem: String?
    private let notes: SessionNotes
    private let send: Send
    private var account: Session?
    private var isSending = false
    private var failures = 0
    private var next = Date.distantPast
    private var timer: Timer?

    init(notes: SessionNotes, send: Send? = nil) {
        self.notes = notes
        self.send = send ?? Self.station()
        look()
    }

    func start() {
        timer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in await self?.sendWaiting() }
        }
    }

    func sessionChanged(_ session: Session?) {
        account = session
        username = session?.account.username
        failures = 0
        next = .distantPast
        Task { await sendWaiting() }
    }

    func look() {
        let all = notes.all()
        if all != recent { recent = all }
    }

    /// Said by the signed-in person, about themselves. It is kept, and sent when the station can be reached.
    func say(_ mine: Bool, _ id: UUID) async {
        guard let username, var session = notes.all().first(where: { $0.id == id }) else { return }
        session.answer = .init(username: username, mine: mine)
        problem = nil
        do { try notes.update(session) } catch { problem = "This Mac's disk did not take the answer."; return }
        look()
        next = .distantPast
        await sendWaiting()
    }

    func sendWaiting(now: Date = .now) async {
        guard let account, !isSending, now >= next else { return }
        isSending = true
        defer { isSending = false; notes.tidy(); look() }
        // Oldest first, and one failure ends the round.
        for waiting in notes.all().reversed() where !waiting.isRefused {
            guard account == self.account else { return }
            var session = waiting
            let path = "/api/v1/piano/sessions/\(session.id.uuidString.lowercased())"
            do {
                if !session.isSent {
                    session.player = try await send(account, "PUT", path, try Self.summary(session))
                    session.isSent = true
                    session = try save(session)
                }
                if let answer = session.answer, answer.username == account.account.username {
                    session.player = try await send(account, "PUT", path + "/player", try JSONEncoder().encode(["mine": answer.mine]))
                    try save(session, heard: answer)
                }
                failures = 0
            } catch let error as APIError where [400, 409].contains(error.status) {
                if session.isSent {
                    problem = error.status == 409 ? "Someone else said they played this." : error.localizedDescription
                } else { session.isRefused = true }
                _ = try? save(session, heard: session.answer)
                Diagnostics.app.error("piano.session_refused", ["status": "\(error.status)"])
            } catch {
                failures += 1
                // Half a minute, then longer each time, up to an hour.
                next = now.addingTimeInterval(min(3600, 30 * pow(2, Double(failures - 1))))
                Diagnostics.app.error("piano.session_not_sent", ["reason": Diagnostics.failure(error)])
                return
            }
        }
    }

    /// The answer on the disk is the newest, and stays unless it is the one the station just heard.
    @discardableResult private func save(_ session: PlayedSession, heard: PlayedSession.Answer? = nil) throws -> PlayedSession {
        var session = session
        let newest = notes.all().first { $0.id == session.id }?.answer
        session.answer = newest == heard ? nil : newest
        try notes.update(session)
        return session
    }

    private static func summary(_ session: PlayedSession) throws -> Data {
        struct Body: Encodable { let started, lastPlayed: String; let notes: Int; let instrument: String? }
        let time = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
        return try JSONEncoder().encode(Body(started: session.started.formatted(time), lastPlayed: session.lastPlayed.formatted(time),
                                             notes: session.notes, instrument: session.instrument))
    }

    private static func station() -> Send {
        struct Reply: Decodable { struct Kept: Decodable { let player: String? }; let sitting: Kept }
        let client = SessionClient()
        return { account, method, path, body in
            let reply: Reply = try await client.request(account.server, path, method: method, token: account.token, body: body,
                                                        contentType: "application/json", timeout: 20)
            return reply.sitting.player
        }
    }
}
