import DesktopCore
import Foundation

/// Makes this Mac a screen of the household while the app runs and an account is signed in.
///
/// The app itself listens for commands, so nothing depends on a hidden page staying awake. When a
/// document arrives the reader window loads the station's screen page under the same identity, and
/// that page is the screen until the window closes. The app says nothing in between, so the two
/// never answer the same command.
@MainActor final class ReaderReceiver: LiveListener {
    struct Environment {
        var connect: (Session, ReaderReceiver) -> LiveConnection
        /// Starts a report of this screen to the station's screen list.
        var announce: (Session, ReaderIdentity) -> Void
        /// Runs the action after the delay. The returned closure cancels it.
        var after: (TimeInterval, @escaping @MainActor () -> Void) -> () -> Void
        var now: () -> Date
        var log: (String, [String: String]) -> Void
    }

    /// What this screen takes. Reading is listed whether or not a document is open, as on a browser
    /// screen: a sender offers a document only to a screen that lists it. With none open the app
    /// refuses the command, and with one open the page takes it.
    static let capabilities: [String: [String]] = [
        "transport": [], "queue": [], "config": [], "input": [], "load": ["display"],
        "reading": ["turn", "goTo", "zoom", "fit", "pan", "view", "layout", "close"],
    ]
    static let beat: TimeInterval = 5
    /// How long the page may take to show the document, and how often it is asked for again.
    static let patience: TimeInterval = 20
    static let reloads = 2

    private(set) var identity: ReaderIdentity
    private let environment: Environment
    /// Shows the document. False when there is nowhere to show it.
    var open: (ReaderDocument) -> Bool = { _ in false }
    /// Closes the reader window.
    var close: () -> Void = {}
    /// Loads the page again.
    var reload: () -> Void = {}

    var readGames: ((Session) async throws -> [String])?
    private(set) var gameRequest: Task<Void, Never>?
    private var games: [String] = []

    private func refreshGames(_ session: Session) {
        guard let readGames else { return }
        gameRequest?.cancel()
        gameRequest = Task { [weak self] in
            guard let words = try? await readGames(session), !Task.isCancelled, let self,
                  self.session == session, self.games != words else { return }
            self.games = words
            if self.isOpen && !self.pageHasScreen { self.send(self.presence(online: true)) }
        }
    }

    private var session: Session?
    private var connection: LiveConnection?
    private var isOpen = false
    private var pageHasScreen = false
    private var resting = false
    private var schedule = ReconnectSchedule()
    private var cancelRetry: (() -> Void)?
    private var cancelBeat: (() -> Void)?
    private var cancelEcho: (() -> Void)?
    private var cancelOpening: (() -> Void)?
    private var beats = 0
    private var seen: [String: Date] = [:]

    init(identity: ReaderIdentity, environment: Environment) {
        self.identity = identity
        self.environment = environment
    }

    // MARK: Session

    func start(session: Session) {
        guard self.session != session else { return }
        if self.session != nil { stop() }
        self.session = session
        schedule.reset()
        connect()
    }

    /// This Mac is another screen from now on. The old one says it is gone first.
    func become(_ identity: ReaderIdentity) {
        guard identity != self.identity else { return }
        let session = self.session
        stop()
        self.identity = identity
        if let session { start(session: session) }
    }

    /// Sign-out: says the screen is gone, closes the reader and leaves nothing running.
    func stop() {
        guard session != nil else { return }
        if isOpen { send(presence(online: false)) }
        drop()
        cancelRetry?(); cancelRetry = nil
        cancelEcho?(); cancelEcho = nil
        gameRequest?.cancel()
        games = []
        session = nil
        resting = false
        pageHasScreen = false
        cancelOpening?(); cancelOpening = nil
        seen.removeAll()
        environment.log("reader.stopped", [:])
        close()
    }

    /// The Mac is going to sleep: says so, so a send fails at once and not after a wait.
    func rest() {
        guard session != nil, !resting else { return }
        resting = true
        cancelRetry?(); cancelRetry = nil
        cancelEcho?(); cancelEcho = nil
        if isOpen { send(presence(online: false)) }
        drop()
    }

    /// The Mac moved to another network. A sleeping Mac looks at the network now and then, and
    /// must not look like a screen that can open something.
    func networkChanged() {
        if !resting { wake() }
    }

    /// The old socket may be dead without saying so, and any wait is out of date. Reach the station now.
    func wake() {
        guard session != nil else { return }
        resting = false
        cancelRetry?(); cancelRetry = nil
        drop()
        schedule.reset()
        connect()
    }

    private func connect() {
        guard let session else { return }
        connection = environment.connect(session, self)
        environment.announce(session, identity)
        refreshGames(session)
    }

    private func drop() {
        cancelBeat?(); cancelBeat = nil
        connection?.close()
        connection = nil
        isOpen = false
    }

    // MARK: Connection events

    func connectionOpened(_ source: LiveConnection) {
        guard source === connection, session != nil else { return }
        isOpen = true
        schedule.reset()
        send(["type": "bus_command", "action": "subscribe", "topics": ["screen:" + identity.id]])
        if !pageHasScreen {
            send(presence(online: true))
            send(state(reason: "initial"))
        }
        beats = 0
        nextBeat()
        environment.log("reader.announced", [:])
    }

    func connectionLost(_ source: LiveConnection) {
        guard source === connection, session != nil else { return }
        drop()
        let wait = schedule.next()
        environment.log("reader.disconnected", ["retry_s": String(Int(wait))])
        cancelRetry = environment.after(wait) { [weak self] in
            self?.cancelRetry = nil
            self?.connect()
        }
    }

    func connectionReceived(_ source: LiveConnection, text: String) {
        guard source === connection, isOpen, !pageHasScreen,
              let command = ReaderCommand.parse(text, screen: identity.id) else { return }
        let now = environment.now()
        seen = seen.filter { now.timeIntervalSince($0.value) < 600 }
        guard seen[command.commandId] == nil else { return }
        seen[command.commandId] = now
        if command.isStale(at: now) {
            environment.log("reader.command_stale", [:])
            return
        }
        switch command.action {
        case .open(let document):
            if show(document) {
                acknowledge(command, now: now)
            } else {
                acknowledge(command, now: now, code: "COMMAND_FAILED", error: "The Mac has no display to read on")
            }
        case .reading:
            environment.log("reader.command_refused", [:])
            acknowledge(command, now: now, code: "NO_DOCUMENT", error: "No document is open on this screen")
        case .unsupported(let word):
            environment.log("reader.command_refused", [:])
            acknowledge(command, now: now, code: "UNSUPPORTED", error: "This screen does not take \"\(word)\"")
        }
    }

    /// Opens a document, sent here or picked in this app: either way the page is the screen until it closes.
    func show(_ document: ReaderDocument) -> Bool {
        guard session != nil, open(document) else {
            environment.log("reader.open_failed", [:])
            return false
        }
        pageHasScreen = true
        awaitDocument(reloadsLeft: Self.reloads)
        environment.log("reader.document_requested", [:])
        return true
    }

    // MARK: The page

    /// The reader window closed, so the app answers for the screen again. The page says the
    /// screen is gone as it unloads, which can arrive after the first frame here, so say it twice.
    func pageReleased() {
        guard pageHasScreen else { return }
        pageHasScreen = false
        cancelOpening?(); cancelOpening = nil
        guard isOpen else { return }
        send(presence(online: true))
        send(state(reason: "change"))
        cancelEcho?()
        cancelEcho = environment.after(2) { [weak self] in
            guard let self, self.isOpen, !self.pageHasScreen else { return }
            self.cancelEcho = nil
            self.send(self.presence(online: true))
        }
    }

    /// A message from the page's `reader` handler: `open` when a document shows, `close` when it goes.
    func pageMessage(_ body: Any) {
        switch (body as? [String: Any])?["type"] as? String {
        case "open":
            cancelOpening?(); cancelOpening = nil
            environment.log("reader.document_opened", [:])
        case "close":
            environment.log("reader.document_closed", [:])
            close()
        default: environment.log("reader.message_ignored", [:])
        }
    }

    /// A page asked for while the station restarts can load in part and wait forever. The app says
    /// nothing while the page has the screen, so ask again, then close and take the screen back.
    private func awaitDocument(reloadsLeft: Int) {
        cancelOpening?()
        cancelOpening = environment.after(Self.patience) { [weak self] in
            guard let self, self.pageHasScreen else { return }
            self.cancelOpening = nil
            if reloadsLeft > 0 {
                self.environment.log("reader.page_reloaded", [:])
                self.reload()
                self.awaitDocument(reloadsLeft: reloadsLeft - 1)
            } else {
                self.environment.log("reader.page_gave_up", [:])
                self.close()
            }
        }
    }

    // MARK: Frames

    private func nextBeat() {
        cancelBeat = environment.after(Self.beat) { [weak self] in
            guard let self, self.isOpen else { return }
            self.beats += 1
            if !self.pageHasScreen {
                self.send(self.state(reason: "heartbeat"))
                if self.beats % 2 == 0 { self.send(self.presence(online: true)) }
            }
            if self.beats % 12 == 0, let session = self.session {
                self.environment.announce(session, self.identity)
                if self.games.isEmpty || self.beats % 120 == 0 { self.refreshGames(session) }
            }
            self.nextBeat()
        }
    }

    private func acknowledge(_ command: ReaderCommand, now: Date, code: String? = nil, error: String? = nil) {
        var frame: [String: Any] = ["topic": "device-ack", "deviceId": identity.id, "commandId": command.commandId,
                                    "ok": code == nil, "appliedAt": Self.stamp(now)]
        frame["code"] = code
        frame["error"] = error
        send(frame)
    }

    private func presence(online: Bool) -> [String: Any] {
        var frame: [String: Any] = ["topic": "command-handler-presence:" + identity.id, "deviceId": identity.id,
                                    "online": online, "ts": Self.stamp(environment.now())]
        if online {
            var words = Self.capabilities
            words["games"] = games
            frame["capabilities"] = words
        }
        return frame
    }

    private func state(reason: String) -> [String: Any] {
        let now = Self.stamp(environment.now())
        return ["topic": "device-state", "deviceId": identity.id, "reason": reason, "ts": now, "snapshot": [
            "sessionId": identity.token, "state": "idle", "currentItem": NSNull(), "position": 0,
            "queue": ["items": [Any](), "currentIndex": -1, "upNextCount": 0] as [String: Any],
            "config": ["shuffle": false, "repeat": "off", "shader": NSNull(), "volume": 50, "volumeKnown": false, "playbackRate": 1.0] as [String: Any],
            "meta": ["ownerId": identity.id, "updatedAt": now],
        ] as [String: Any]]
    }

    private func send(_ frame: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: frame) else { return }
        connection?.send(String(decoding: data, as: UTF8.self))
    }

    private static func stamp(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: date)
    }
}
