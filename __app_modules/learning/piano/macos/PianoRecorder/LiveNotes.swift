import AppKit
import DesktopCore
import DesktopShell
import Foundation

/// What the station's screens are told while someone plays, in the words the piano has always used there.
struct LiveMessage: Codable, Equatable {
    struct Detail: Codable, Equatable {
        var event: String
        var note: Int?, noteName: String?, velocity: Int?
        var control: Int?, controlName: String?, value: Int?
        var pitch: Int?, program: Int?, channel: Int?
        var device: String?, duration: Double?, noteCount: Int?, deleted: Bool?
    }
    var topic = "midi"
    var source = "piano"
    let type: String
    let timestamp: String
    let sessionId: String
    let data: Detail

    private init(_ type: String, _ take: UUID, _ date: Date, _ data: Detail) {
        self.type = type
        timestamp = date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true))
        sessionId = take.uuidString.lowercased()
        self.data = data
    }

    init?(_ event: MidiEvent, in take: UUID, at date: Date) {
        let bytes = event.bytes.map(Int.init), channel = bytes[0] & 0x0F
        switch bytes[0] >> 4 {
        case 0x8, 0x9:
            self.init("note", take, date, .init(event: event.isPress ? "note_on" : "note_off", note: bytes[1], noteName: Self.name(bytes[1]),
                                                velocity: bytes[2], channel: channel))
        case 0xB:
            self.init("control", take, date, .init(event: "control_change", control: bytes[1], controlName: Self.controls[bytes[1]] ?? "cc\(bytes[1])",
                                                   value: bytes[2], channel: channel))
        case 0xC: self.init("control", take, date, .init(event: "program_change", program: bytes[1], channel: channel))
        case 0xE: self.init("control", take, date, .init(event: "pitchwheel", pitch: bytes[1] + bytes[2] * 128 - 8192, channel: channel))
        default: return nil
        }
    }

    static func began(_ take: Take, on device: String) -> LiveMessage {
        .init("session", take.id, take.started, .init(event: "session_start", device: device))
    }

    static func ended(_ take: Take, kept: Bool, at date: Date) -> LiveMessage {
        .init("session", take.id, date, .init(event: "session_end", duration: (take.duration * 100).rounded() / 100, noteCount: take.presses, deleted: !kept))
    }

    static func name(_ note: Int) -> String {
        ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"][note % 12] + "\(note / 12 - 1)"
    }
    private static let controls = [1: "modulation", 7: "volume", 10: "pan", 11: "expression", 64: "sustain", 65: "portamento", 66: "sostenuto",
                                   67: "soft_pedal", 91: "reverb", 93: "chorus"]

    /// What stays on at a screen until it hears otherwise: a held note or pedal. Nil for anything else.
    var held: String? {
        if let note = data.note { return "note \(data.channel ?? 0) \(note)" }
        if let control = data.control, (64...67).contains(control) { return "pedal \(data.channel ?? 0) \(control)" }
        return type == "session" ? "session" : nil
    }
    var lets: Bool { data.event == "note_off" || data.event == "session_end" || data.control != nil && (data.value ?? 0) < 64 }
}

/// The way from the recorder to the app: a socket file only this user can reach. With nobody at the other end a
/// message is gone, and the recorder never waits.
enum LiveWay {
    static func file(_ bundleID: String) -> URL {
        URL.cachesDirectory.appending(path: bundleID).appending(path: "piano/live")
    }

    static func address<T>(_ file: URL, _ use: (UnsafePointer<sockaddr>, socklen_t) -> T) -> T? {
        var address = sockaddr_un()
        let path = Array(file.path.utf8)
        guard path.count < MemoryLayout.size(ofValue: address.sun_path) else { return nil }
        address.sun_family = sa_family_t(AF_UNIX)
        withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: path) }
        return withUnsafePointer(to: &address) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { use($0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }
    }

    /// The recorder's end.
    final class Out {
        private let file: URL
        private let handle = socket(AF_UNIX, SOCK_DGRAM, 0)
        init(file: URL) { self.file = file; _ = fcntl(handle, F_SETFL, O_NONBLOCK) }
        deinit { Darwin.close(handle) }

        func send(_ message: LiveMessage) {
            guard let data = try? JSONEncoder().encode(message) else { return }
            _ = data.withUnsafeBytes { bytes in LiveWay.address(file) { sendto(handle, bytes.baseAddress, bytes.count, 0, $0, $1) } }
        }
    }

    /// The app's end.
    @MainActor final class In {
        private let source: DispatchSourceRead
        private let file: URL

        init?(file: URL, hear: @escaping @MainActor (LiveMessage) -> Void) {
            let handle = socket(AF_UNIX, SOCK_DGRAM, 0)
            guard handle >= 0 else { return nil }
            _ = fcntl(handle, F_SETFL, O_NONBLOCK)
            var room: Int32 = 1 << 18
            setsockopt(handle, SOL_SOCKET, SO_RCVBUF, &room, socklen_t(MemoryLayout<Int32>.size))
            let folder = file.deletingLastPathComponent()
            try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            // Left by the app that ran before.
            unlink(file.path)
            guard LiveWay.address(file, { bind(handle, $0, $1) }) == 0 else { Darwin.close(handle); return nil }
            self.file = file
            source = DispatchSource.makeReadSource(fileDescriptor: handle, queue: .main)
            source.setEventHandler {
                var bytes = [UInt8](repeating: 0, count: 2048)
                while case let count = recv(handle, &bytes, bytes.count, 0), count > 0 {
                    if let message = try? JSONDecoder().decode(LiveMessage.self, from: Data(bytes[..<count])) {
                        MainActor.assumeIsolated { hear(message) }
                    }
                }
            }
            source.setCancelHandler { Darwin.close(handle) }
            source.resume()
        }

        func close() { source.cancel(); unlink(file.path) }
    }
}

/// Passes what is played on to the station, signed in as this Mac's own screen and never as a person. Only what is
/// played now: a note that could not be sent is not sent later.
@MainActor final class LiveNotes: ObservableObject, LiveListener {
    enum State: Equatable { case off, connecting, unpaired, sending, unavailable }
    struct Environment {
        var signIn: @MainActor () async throws -> (server: URL, credential: String)? = { try await ThisScreen.signIn() }
        var connect: @MainActor (URL, String, LiveListener) -> LiveConnection = { LiveSocket(server: $0, credential: $1, listener: $2) }
        var pause: (TimeInterval) async throws -> Void = { try await Task.sleep(for: .seconds($0)) }
    }
    /// More than this waiting to leave means the network is stuck.
    static let crowd = 40
    static let otherSender = "Something else is already sending the piano’s notes, so this is off. Turn that off first."

    @Published private(set) var state = State.off
    /// Blinks with what is played, whether or not it is sent.
    @Published private(set) var isLit = false
    /// Someone is in the middle of a take.
    @Published private(set) var isPlaying = false
    /// When a note last came from the piano, and when the station last repeated one of them to its screens.
    private(set) var heard = Date.distantPast, repeated = Date.distantPast
    private var blink: Task<Void, Never>?
    @Published private(set) var problem: String?
    private let defaults: UserDefaults
    private let file: URL
    private let environment: Environment
    private var way: LiveWay.In?
    private var connection: LiveConnection?
    private var isOpen = false
    private var attempt: Task<Void, Never>?
    private var schedule = ReconnectSchedule()
    /// What the screens hold on to, and what they still have to be told to let go.
    private var holding = Set<String>()
    private var owed: [String: LiveMessage] = [:]
    /// This Mac's own sessions, to know them when the station repeats them.
    private var own: [String] = []

    init(defaults: UserDefaults, file: URL, environment: Environment = Environment()) {
        self.defaults = defaults
        self.file = file
        self.environment = environment
    }

    static let setting = "piano.live"
    var isOn: Bool { defaults.bool(forKey: Self.setting) }

    func turn(_ on: Bool) {
        defaults.set(on, forKey: Self.setting)
        problem = nil
        Diagnostics.app.notice(on ? "piano.live_on" : "piano.live_off")
        if on { start() } else { stop() }
    }

    /// Hears the recorder from here on. Nothing leaves this Mac by it.
    func listen() {
        guard way == nil else { return }
        way = LiveWay.In(file: file) { [weak self] in self?.hear($0) }
        if way == nil { Diagnostics.app.error("piano.live_unavailable") }
    }

    /// Sends again at every start of the app and every sign-in, if it was on.
    func start() {
        stop()
        guard isOn else { return }
        guard way != nil else { state = .unavailable; return }
        connect()
    }

    private func hear(_ message: LiveMessage) {
        isPlaying = message.data.event != "session_end"
        if message.type != "session" { heard = .now; light() }
        pass(message)
    }

    /// Short and always followed by dark, so that fast playing still blinks.
    private func light() {
        guard blink == nil else { return }
        isLit = true
        blink = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(90))
            self?.isLit = false
            try? await Task.sleep(for: .milliseconds(60))
            self?.blink = nil
        }
    }

    func stop() {
        attempt?.cancel(); attempt = nil
        // Nothing stays on at a screen when this stops.
        if isOpen { settle() }
        connection?.close(); connection = nil
        isOpen = false
        holding = []; owed = [:]
        schedule.reset()
        state = .off
    }

    /// The old socket may be dead without saying so.
    func wake() {
        guard state != .off, state != .unavailable else { return }
        schedule.reset()
        connect()
    }

    private func connect(after wait: TimeInterval = 0) {
        attempt?.cancel()
        connection?.close(); connection = nil
        isOpen = false
        if state != .unpaired { state = .connecting }
        attempt = Task { [weak self, environment] in
            if wait > 0 { do { try await environment.pause(wait) } catch { return } }
            var found: (server: URL, credential: String)?, next = State.connecting
            do {
                found = try await environment.signIn()
                if found == nil { next = .unpaired }
            } catch {}
            guard let self, !Task.isCancelled else { return }
            self.state = next
            // Not paired, or the station could not be reached. Both can change.
            guard let found else { return self.connect(after: self.schedule.next()) }
            self.connection = environment.connect(found.server, found.credential, self)
        }
    }

    func connectionOpened(_ source: LiveConnection) {
        guard source === connection else { return }
        isOpen = true
        schedule.reset()
        state = .sending
        source.send(#"{"type":"bus_command","action":"subscribe","topics":["midi"]}"#)
        payOwed()
        Diagnostics.app.notice("piano.live_connected")
    }

    func connectionLost(_ source: LiveConnection) {
        guard source === connection else { return }
        connect(after: schedule.next())
    }

    /// Hears its own notes back. Anybody else's mean that every note would show twice.
    func connectionReceived(_ source: LiveConnection, text: String) {
        struct Heard: Decodable { let topic: String?; let source: String?; let sessionId: String? }
        guard source === connection, let heard = try? JSONDecoder().decode(Heard.self, from: Data(text.utf8)),
              heard.topic == "midi", heard.source == "piano" else { return }
        if own.contains(heard.sessionId ?? "") { repeated = .now; return }
        turn(false)
        problem = Self.otherSender
        Diagnostics.app.error("piano.live_other_sender")
    }

    func pass(_ message: LiveMessage) {
        if !own.contains(message.sessionId) { own = own.suffix(7) + [message.sessionId] }
        guard isOpen, let connection, connection.unsent < Self.crowd else {
            if let key = message.held, holding.contains(key) { owed[key] = message.lets ? message : nil }
            return
        }
        payOwed()
        send(message)
    }

    private func send(_ message: LiveMessage) {
        guard let text = try? String(decoding: JSONEncoder().encode(message), as: UTF8.self) else { return }
        connection?.send(text)
        if let key = message.held { if message.lets { holding.remove(key) } else { holding.insert(key) } }
    }

    private func payOwed() {
        let messages = owed.sorted { $0.key < $1.key }.map(\.value)
        owed = [:]
        for message in messages { send(message) }
    }

    /// Lets go of every note and pedal the screens still hold.
    private func settle() {
        payOwed()
        guard let take = own.last.flatMap(UUID.init(uuidString:)) else { return }
        for key in holding.sorted() {
            let parts = key.split(separator: " ")
            guard parts.count == 3, let channel = UInt8(parts[1]), let number = UInt8(parts[2]),
                  let event = MidiEvent(time: 0, bytes: [(parts[0] == "note" ? 0x80 : 0xB0) | channel, number, 0]),
                  let message = LiveMessage(event, in: take, at: .now) else { continue }
            send(message)
        }
    }

    enum Carrying: Equatable { case off, unpaired, connecting, ready, sending, lost }

    /// `sending` only when the station has repeated what was just played, which is what the screens hear.
    func carrying(at now: Date = .now) -> Carrying {
        switch state {
        case .off, .unavailable: return .off
        case .unpaired: return .unpaired
        case .connecting: return .connecting
        case .sending:
            guard now.timeIntervalSince(heard) < 4 else { return .ready }
            if heard.timeIntervalSince(repeated) < 2 { return .sending }
            return .lost
        }
    }

    /// One line on how it is going.
    var line: String {
        switch state {
        case .off: "The household’s screens can follow what is played here"
        case .connecting: "Connecting to the station…"
        case .unpaired: "Pair this Mac with the station first, in Reading Monitor"
        case .sending: "The screens follow what is played here"
        case .unavailable: "This Mac could not make a way to the piano listener."
        }
    }
}
