import CoreMIDI
import DesktopCore
import Foundation
@testable import MidiBridge
@testable import PianoRecorder

/// Checks for the piano recorder. They play on a made-up keyboard and save in a folder of their own.
enum PianoChecks {
    @MainActor static func run() async throws {
        checkTakes()
        try checkStore()
        try checkJob()
        try await checkSessions()
        try await checkRecorder()
        try await checkRenderer()
    }

    private static let day = Date(timeIntervalSince1970: 1_798_400_000)
    private static func event(_ time: Double, _ bytes: UInt8...) -> MidiEvent { MidiEvent(time: time, bytes: bytes)! }

    static func checkTakes() {
        precondition(MidiEvent(time: 0, bytes: [0xFE]) == nil && MidiEvent(time: 0, bytes: [0x90, 60]) == nil)
        precondition(!event(0, 0x90, 60, 0).isPress && event(0, 0x93, 60, 1).isPress)
        // 30 seconds of silence end a take, and one that lasts 30 seconds is kept.
        var rules = TakeRecorder()
        precondition(rules.add(event(100, 0x90, 60, 80), at: day) == nil && rules.finish(at: 129.99) == nil)
        _ = rules.add(event(129.99, 0x80, 60, 0), at: day)
        let short = rules.finish(at: 159.99)!
        precondition(!rules.keeps(short) && short.presses == 1 && rules.take == nil)
        _ = rules.add(event(0, 0x90, 60, 80), at: day)
        _ = rules.add(event(15, 0x90, 60, 0), at: day)
        _ = rules.add(event(30, 0x80, 60, 0), at: day)
        let late = rules.add(event(90, 0x90, 61, 80), at: day.addingTimeInterval(90))!
        precondition(rules.keeps(late) && late.duration == 30 && rules.take?.events.count == 1)
        // Cut off with a note and the pedal held: both are let go.
        _ = rules.add(event(91, 0xB2, 64, 127), at: day)
        precondition(rules.interrupt()!.events.suffix(2).map(\.bytes) == [[0x80, 61, 0], [0xB2, 64, 0]])
        // Two seconds are 1920 ticks, which take two bytes.
        let file = [UInt8](MidiFile.data([event(5, 0x90, 60, 64), event(7, 0x80, 60, 0)]))
        precondition(file.suffix(13) == [0, 0x90, 60, 64, 0x8F, 0, 0x80, 60, 0, 0, 0xFF, 0x2F, 0])
    }

    private static func scratch() -> URL { FileManager.default.temporaryDirectory.appending(path: "piano-checks-\(UUID().uuidString)") }

    static func checkStore() throws {
        let place = scratch(), root = place.appending(path: "Sessions")
        defer { try? FileManager.default.removeItem(at: place) }
        let folder = TakeFolder(root: root, zone: TimeZone(identifier: "UTC")!)
        var one = Take(started: day, first: event(0, 0x90, 60, 64)), other = one
        one.add(event(31, 0x80, 60, 0))
        other.add(event(32, 0x80, 60, 0))
        do { _ = try folder.save(one); preconditionFailure("A folder that is not there is not made") } catch {}
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let first = try folder.save(one), again = try folder.save(one), second = try folder.save(other)
        precondition(first == again && second != first && second.lastPathComponent.hasSuffix(" (2).mid"))
        precondition(first.path.hasSuffix("/2026-12/2026-12-27/2026-12-27 19.33.20.mid"))
        // A line cut short ends its take there.
        let journal = TakeJournal(folder: place.appending(path: "journal"))
        try journal.begin(one)
        let file = place.appending(path: "journal/\(one.id.uuidString).take")
        try (Data(contentsOf: file) + Data("{\"time\":3".utf8)).write(to: file)
        precondition(journal.pending() == [one])
        try journal.remove(one.id)
        precondition(journal.pending().isEmpty)
    }

    /// The whole way, from a keyboard that comes and goes to a file.
    @MainActor static func checkRecorder() async throws {
        let place = scratch(), root = place.appending(path: "Sessions"), state = place.appending(path: "state")
        defer { try? FileManager.default.removeItem(at: place) }
        try FileManager.default.createDirectory(at: state, withIntermediateDirectories: true)
        let name = "Dayside Check \(UUID().uuidString.prefix(6))"
        var client = MIDIClientRef(), keyboard = MIDIEndpointRef()
        guard MIDIClientCreate("Dayside Check" as CFString, nil, nil, &client) == noErr else { return print("No MIDI here, recorder not checked") }
        defer { MIDIClientDispose(client) }
        func plug() { precondition(MIDISourceCreateWithProtocol(client, name as CFString, ._1_0, &keyboard) == noErr) }
        func play(_ words: UInt32...) {
            for word in words {
                var list = MIDIEventList(), word = word
                let packet = MIDIEventListInit(&list, ._1_0)
                _ = MIDIEventListAdd(&list, MemoryLayout<MIDIEventList>.size, packet, mach_absolute_time(), 1, &word)
                precondition(MIDIReceivedEventList(keyboard, &list) == noErr)
            }
        }
        /// A keyboard says now and then that it is still there, and macOS puts that in one packet with a note.
        func playTogether(_ words: [UInt32]) {
            var list = MIDIEventList()
            let packet = MIDIEventListInit(&list, ._1_0)
            _ = MIDIEventListAdd(&list, MemoryLayout<MIDIEventList>.size, packet, mach_absolute_time(), words.count, words)
            precondition(MIDIReceivedEventList(keyboard, &list) == noErr)
        }
        func status() -> Recorder.Status? {
            (try? Data(contentsOf: state.appending(path: "status.json"))).flatMap { try? JSONDecoder().decode(Recorder.Status.self, from: $0) }
        }
        func files() -> [URL] {
            (FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil)?.allObjects as? [URL] ?? []).filter { $0.pathExtension == "mid" }
        }
        func wait(_ what: String, _ done: () -> Bool) async throws {
            for _ in 0..<150 where !done() { try await Task.sleep(for: .milliseconds(100)) }
            precondition(done(), what)
        }
        precondition(Recorder.keyboard([]) == nil)
        let recorder = Recorder(folder: root, state: state, rules: TakeRecorder(silence: 1.5, shortest: 0.3), tools: { nil }) { $0.first { $0.name == name } }
        try recorder.start()
        plug()
        try await wait("A keyboard plugged in later is found") { status()?.input == name && status()?.state == .listening }

        // The folder is away, so the take waits on this Mac.
        playTogether([0x10FE_0000, 0x2090_3C40])
        play(0x20B0_407F, 0x20F8_0000)
        try await Task.sleep(for: .milliseconds(400))
        play(0x2090_3C00, 0x20B0_4000)
        try await wait("A take that cannot be saved is kept") { status()?.pending == 1 && status()?.state == .degraded }
        precondition(TakeJournal(folder: state.appending(path: "takes")).pending().first?.events.map(\.bytes)
            == [[0x90, 60, 64], [0xB0, 64, 127], [0x90, 60, 0], [0xB0, 64, 0]])
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)

        // Unplugged in the middle: the take ends there with its note let go.
        play(0x2090_4040)
        try await Task.sleep(for: .milliseconds(400))
        play(0x2090_4140)
        try await Task.sleep(for: .milliseconds(100))
        MIDIEndpointDispose(keyboard)
        try await wait("An unplugged keyboard ends the take") { files().count == 1 && status()?.input == nil }
        let cut = [UInt8](try Data(contentsOf: files()[0]))
        precondition(cut.suffix(12) == [0, 0x80, 0x40, 0, 0, 0x80, 0x41, 0, 0, 0xFF, 0x2F, 0])
        plug()
        try await wait("It is found again") { status()?.input == name }
        recorder.stop()

        // A new start saves what the last one could not.
        let next = Recorder(folder: root, state: state, rules: TakeRecorder(silence: 1.5, shortest: 0.3), tools: { nil }) { _ in nil }
        try next.start()
        try await wait("The waiting take is saved") { files().count == 2 && status()?.pending == 0 }
        next.stop()
        precondition(TakeJournal(folder: state.appending(path: "takes")).pending().isEmpty)
        // With recordings off, the session is noted and no file is made.
        let listener = Recorder(folder: nil, state: state, rules: TakeRecorder(silence: 1.5, shortest: 0.3), tools: { nil }) { $0.first { $0.name == name } }
        try listener.start()
        try await wait("The keyboard is found") { status()?.input == name && status()?.state == .listening }
        play(0x2090_3C40)
        try await Task.sleep(for: .milliseconds(400))
        play(0x2090_3C00)
        try await wait("Playing is noted") { SessionNotes(folder: state.appending(path: "sessions")).all().count == 3 }
        listener.stop()
        precondition(files().count == 2 && TakeJournal(folder: state.appending(path: "takes")).pending().isEmpty)
        let told = SessionNotes(folder: state.appending(path: "sessions")).all()
        precondition(told.count == 3 && told.allSatisfy { !$0.isSent && $0.player == nil && $0.instrument != nil }, "Each take is one session, and nobody's")
    }

    /// With stand-ins for the two tools: the first writes a file, the second copies it.
    static func checkRenderer() async throws {
        let place = scratch(), state = place.appending(path: "state"), folder = place.appending(path: "Sessions")
        defer { try? FileManager.default.removeItem(at: place) }
        for one in [state, folder] { try FileManager.default.createDirectory(at: one, withIntermediateDirectories: true) }
        func tool(_ name: String, _ script: String) throws -> URL {
            let file = place.appending(path: name)
            try Data("#!/bin/sh\n\(script)\n".utf8).write(to: file)
            try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: file.path)
            return file
        }
        let synth = try tool("synth", "cp \"$1\" \"$4\""), broken = try tool("broken", "touch \"$(dirname \"$0\")/tried\"; exit 1")
        let encoder = try tool("encoder", "while [ $# -gt 1 ]; do [ \"$1\" = -i ] && in=\"$2\"; shift; done; cp \"$in\" \"$1\"")
        let take = folder.appending(path: "one.mid"), had = folder.appending(path: "two.mid"), kept = folder.appending(path: "two.mp3")
        try Data("take".utf8).write(to: take)
        try Data("take".utf8).write(to: had)
        try Data("mine".utf8).write(to: kept)
        func left(_ renderer: TakeRenderer) -> Int {
            renderer.stop()
            return (try? JSONDecoder().decode([String].self, from: Data(contentsOf: state.appending(path: "to-render.json"))))?.count ?? -1
        }
        func wait(_ done: () -> Bool) async throws {
            for _ in 0..<200 where !done() { try await Task.sleep(for: .milliseconds(100)) }
        }
        let tried = place.appending(path: "tried")
        let failing = TakeRenderer(state: state, tools: { .init(synth: synth, encoder: broken) }) { _ in }
        failing.add(take)
        try await wait { FileManager.default.fileExists(atPath: tried.path) }
        precondition(left(failing) == 1 && (try? FileManager.default.contentsOfDirectory(atPath: folder.path).count) == 3, "A failure leaves nothing behind")
        let working = TakeRenderer(state: state, tools: { .init(synth: synth, encoder: encoder) }) { _ in }
        // Added first, so the list is empty only when both are done.
        working.add(had)
        working.again()
        try await wait { (try? String(contentsOf: state.appending(path: "to-render.json"), encoding: .utf8)) == "[]" }
        precondition(left(working) == 0, "The next start makes what is missing")
        let made = try Data(contentsOf: folder.appending(path: "one.mp3")), same = try Data(contentsOf: kept)
        precondition(made == Data("take".utf8) && same == Data("mine".utf8), "An MP3 that is there stays")
    }

    /// With a stand-in for launchctl, in a folder of its own.
    @MainActor static func checkJob() throws {
        let place = scratch()
        defer { try? FileManager.default.removeItem(at: place) }
        var asked: [String] = [], busy = 1
        let job = RecorderJob(bundleID: "test.app", program: URL(filePath: "/Apps/Test"), agents: place) { arguments in
            asked.append(arguments[0])
            if arguments[0] == "bootstrap", busy > 0 { busy -= 1; return 5 }
            return 0
        }
        precondition(job.mode == nil)
        try job.turnOn(.init(folder: URL(filePath: "/Music/Sessions")))
        precondition(job.mode?.folder?.path == "/Music/Sessions" && asked == ["bootout", "bootstrap", "bootstrap"], "One that is still ending is waited for")
        try job.turnOn(.init(folder: nil))
        precondition(job.mode == .init(folder: nil), "On, with no recordings")
        try job.turnOff()
        try job.turnOff()
        precondition(job.mode == nil && asked.last == "bootout")
        var status = Recorder.Status()
        status.state = .listening
        status.input = "Piano"
        status.written = day
        precondition(PianoRecording.line(status, now: day.addingTimeInterval(10)) == "Listening to Piano")
        precondition(PianoRecording.line(status, now: day.addingTimeInterval(21)) == "The piano listener is not running.")
    }

    /// Sessions are kept without a sign-in, sent once, and marked only by the person who says so.
    @MainActor static func checkSessions() async throws {
        let place = scratch()
        defer { try? FileManager.default.removeItem(at: place) }
        let notes = SessionNotes(folder: place, kept: 1)
        var take = Take(started: day, first: event(5, 0x90, 60, 64))
        take.add(event(65, 0x80, 60, 0))
        let session = PlayedSession(take, instrument: "Piano")!
        precondition(session.lastPlayed == day.addingTimeInterval(60) && session.notes == 1)
        precondition(PlayedSession(Take(started: day, first: event(0, 0xB0, 64, 127)), instrument: nil) == nil, "A pedal alone is not playing")
        try notes.add(session)
        var asked: [String] = [], failure: Error?, player: String?, during: (() async -> Void)?
        let played = PlayedSessions(notes: notes) { _, _, path, body in
            if let failure { throw failure }
            asked.append(path.hasSuffix("/player") ? "player" : "session")
            if let more = during { during = nil; await more() }
            if path.hasSuffix("/player") { player = try JSONDecoder().decode([String: Bool].self, from: body)["mine"]! ? "one" : nil }
            return player
        }
        await played.sendWaiting()
        precondition(asked.isEmpty && !notes.all()[0].isSent, "Nobody is signed in")
        func signIn(_ name: String) throws -> Session {
            try JSONDecoder().decode(Session.self, from: Data(#"{"server":"https://station.example","token":"t","account":{"username":"\#(name)","householdId":"h","householdName":"H"}}"#.utf8))
        }
        func settle(_ what: String, _ done: () -> Bool) async throws {
            for _ in 0..<100 where !done() { try await Task.sleep(for: .milliseconds(20)) }
            precondition(done(), what)
        }
        failure = URLError(.notConnectedToInternet)
        played.sessionChanged(try signIn("one"))
        try await Task.sleep(for: .milliseconds(100))
        precondition(!notes.all()[0].isSent && asked.isEmpty)
        failure = nil
        // Said while the session itself is on its way: neither is lost.
        during = { await played.say(true, session.id) }
        await played.sendWaiting(now: .now.addingTimeInterval(31))
        try await settle("Sent once, then marked") { asked == ["session", "player"] && notes.all()[0].player == "one" && notes.all()[0].answer == nil }
        precondition(notes.all()[0].isMine("one") && !notes.all()[0].isMine("two"))
        // Saved again by the recorder: what is known stays, and nothing is sent twice.
        try notes.add(session)
        await played.sendWaiting(now: .now.addingTimeInterval(7200))
        precondition(asked.count == 2 && notes.all()[0].player == "one")
        // One the station will not take is not sent for ever.
        try notes.add(PlayedSession(Take(started: day.addingTimeInterval(900), first: event(0, 0x90, 60, 64)), instrument: nil)!)
        failure = APIError(status: 400, code: nil)
        await played.sendWaiting(now: .now.addingTimeInterval(7200))
        precondition(notes.all().count == 1 && notes.all()[0].isRefused, "Only the newest settled ones stay")
    }
}
