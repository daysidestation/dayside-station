import DesktopCore
import Foundation
import MidiBridge

/// Listens to the keyboard and saves what is played, with no screen, sign-in or network.
/// A take is on this Mac's disk within a second and stays there until it is safely in the folder.
final class Recorder: @unchecked Sendable {
    /// What the app and a health check read. Written every few seconds, so an old one means a dead recorder.
    struct Status: Codable, Equatable {
        enum State: String, Codable { case waiting, listening, recording, degraded }
        var state = State.waiting
        var input: String?
        var lastPlayed: Date?
        var lastSaved: Date?
        /// Takes that are finished and not in the folder yet.
        var pending = 0
        /// Saved takes without an MP3 yet.
        var unrendered = 0
        var problem: String?
        var written = Date.distantPast
    }

    private let queue = DispatchQueue(label: "dev.daysidestation.desktop.piano-recorder", qos: .userInitiated)
    /// Nil keeps no recordings.
    private let takes: TakeFolder?
    private let journal: TakeJournal
    private let sessions: SessionNotes
    private let statusFile: URL
    /// Tells the menu bar app what is being played, for the station's screens.
    private let live: LiveWay.Out?
    private let choose: ([MidiSource]) -> MidiSource?
    private var recorder: TakeRecorder
    private var input: MidiInput?
    private var timer: DispatchSourceTimer?
    /// Played and not in the journal yet.
    private var unsaved: [MidiEvent] = []
    private var journaled: UUID?
    /// Finished takes whose folder could not be reached.
    private var waiting: [Take] = []
    private var ticks = 0
    private var lastInput: String?
    private var status = Status()
    private var renderer: TakeRenderer?

    init(folder: URL?, state: URL, live: URL? = nil, rules: TakeRecorder = TakeRecorder(),
         tools: @escaping () -> TakeRenderer.Tools? = TakeRenderer.Tools.installed,
         choose: @escaping ([MidiSource]) -> MidiSource? = Recorder.keyboard) {
        takes = folder.map { TakeFolder(root: $0) }
        journal = TakeJournal(folder: state.appending(path: "takes"))
        sessions = SessionNotes(folder: state.appending(path: "sessions"))
        statusFile = state.appending(path: "status.json")
        self.live = live.map(LiveWay.Out.init)
        recorder = rules
        self.choose = choose
        renderer = TakeRenderer(state: state, tools: tools) { [weak self] count in
            self?.queue.async { self?.status.unrendered = count }
        }
    }

    /// The piano by name. Anything else plugged in is left alone.
    static func keyboard(_ sources: [MidiSource]) -> MidiSource? {
        sources.first { $0.name.contains("Digital Keyboard") || $0.name.localizedCaseInsensitiveContains("yamaha") }
    }

    func start() throws {
        let input = MidiInput(queue: queue, choose: choose) { [weak self] in self?.take($0) }
        self.input = input
        queue.sync {
            // Cut off when the recorder last stopped.
            for var take in journal.pending() { take.release(); finish(take) }
        }
        try input.open()
        renderer?.again()
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now() + 1, repeating: 1)
        timer.setEventHandler { [weak self] in self?.tick() }
        timer.resume()
        self.timer = timer
    }

    /// Saves what is being played and stops.
    func stop() {
        input?.close()
        queue.sync {
            timer?.cancel()
            interrupt()
        }
        renderer?.stop()
        queue.sync { report() }
    }

    private func take(_ event: MidiInput.Event) {
        switch event {
        case .source(let name):
            // Unplugged: what was held is let go, and the take ends there.
            if name == nil { interrupt() } else { lastInput = name }
            status.input = name
            Diagnostics.app.notice(name == nil ? "piano.input_lost" : "piano.input_found")
            report()
        case .message(let time, let bytes):
            guard let event = MidiEvent(time: time, bytes: bytes) else { return }
            let now = Date()
            let playing = recorder.take?.id
            if let ended = recorder.add(event, at: now) { close(ended) }
            if let live, let take = recorder.take {
                if take.id != playing { live.send(.began(take, on: status.input ?? "")) }
                if let message = LiveMessage(event, in: take.id, at: now) { live.send(message) }
            }
            unsaved.append(event)
            status.lastPlayed = now
        }
    }

    private func tick() {
        ticks += 1
        checkpoint()
        if let ended = recorder.finish(at: MidiInput.now) { close(ended) }
        if ticks % 5 == 0 { input?.look(); report() }
        if ticks % 60 == 0, !waiting.isEmpty {
            let again = waiting
            waiting = []
            for take in again { finish(take) }
        }
        if ticks % 600 == 0, status.unrendered > 0 { renderer?.again() }
    }

    /// Puts what was just played on the disk.
    private func checkpoint() {
        guard let take = recorder.take, !unsaved.isEmpty else { return }
        do {
            if journaled == take.id { try journal.append(unsaved, to: take.id) } else { try journal.begin(take); journaled = take.id }
            unsaved = []
            if status.problem == Self.diskProblem { status.problem = nil }
        } catch {
            // The take itself is still whole in memory, and the next second tries again.
            status.problem = Self.diskProblem
            Diagnostics.app.error("piano.checkpoint_failed", ["reason": Diagnostics.failure(error)])
        }
    }

    private static let diskProblem = "This Mac's disk did not take the recording."
    private static let folderProblem = "The recordings folder cannot be reached. Finished takes are kept on this Mac."

    private func interrupt() {
        let heard = recorder.take?.events.count ?? 0
        guard let cut = recorder.interrupt() else { return }
        for event in cut.events.dropFirst(heard) { if let message = LiveMessage(event, in: cut.id, at: .now) { live?.send(message) } }
        close(cut)
    }

    /// A take ended while the recorder was running.
    private func close(_ take: Take) {
        live?.send(.ended(take, kept: recorder.keeps(take), at: .now))
        unsaved = []
        // One that ended before its first checkpoint is not in the journal yet.
        if journaled != take.id, recorder.keeps(take) { try? journal.begin(take) }
        journaled = nil
        finish(take)
    }

    private func finish(_ take: Take) {
        guard recorder.keeps(take) else { try? journal.remove(take.id); return }
        // What was played is told whether or not the file can be saved.
        if let session = PlayedSession(take, instrument: status.input ?? lastInput) {
            do { try sessions.add(session) } catch { Diagnostics.app.error("piano.session_not_kept", ["reason": Diagnostics.failure(error)]) }
        }
        guard let takes else {
            try? journal.remove(take.id)
            Diagnostics.app.notice("piano.session_noted", ["seconds": "\(Int(take.duration))", "notes": "\(take.presses)"])
            return report()
        }
        do {
            renderer?.add(try takes.save(take))
            try? journal.remove(take.id)
            status.lastSaved = Date()
            if waiting.isEmpty, status.problem == Self.folderProblem { status.problem = nil }
            Diagnostics.app.notice("piano.take_saved", ["seconds": "\(Int(take.duration))", "notes": "\(take.presses)"])
        } catch {
            waiting.append(take)
            status.problem = Self.folderProblem
            Diagnostics.app.error("piano.save_failed", ["reason": Diagnostics.failure(error)])
        }
        report()
    }

    private func report() {
        status.pending = waiting.count
        status.state = status.problem != nil ? .degraded : recorder.take != nil ? .recording : status.input == nil ? .waiting : .listening
        status.written = Date()
        try? JSONEncoder().encode(status).write(to: statusFile, options: .atomic)
    }
}
