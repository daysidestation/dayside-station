import AppKit
import DesktopCore
import DesktopShell
import Foundation
import SwiftUI

/// Records the piano. The recorder is this same program started with `--piano-recorder <folder>`, so it runs whether
/// or not the menu bar app does.
public enum Registration {
    struct Refused: LocalizedError { let errorDescription: String? }

    @MainActor public static func install() {
        if let bundleID = Bundle.main.bundleIdentifier, let program = Bundle.main.executableURL {
            let piano = PianoRecording(job: RecorderJob(bundleID: bundleID, program: program), state: state(bundleID))
            let played = PlayedSessions(notes: SessionNotes(folder: state(bundleID).appending(path: "sessions")))
            let live = LiveNotes(defaults: UserDefaults(suiteName: bundleID) ?? .standard, file: LiveWay.file(bundleID))
            // The recorder is this program too, and must never take the app's end of the way between them.
            if !InstallerCommand.isAsked(in: Array(CommandLine.arguments.dropFirst())) {
                SessionWatch.watch { session in
                    played.sessionChanged(session)
                    if session == nil { live.stop() } else { live.start() }
                }
                played.start()
                live.listen()
                _ = NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { _ in
                    MainActor.assumeIsolated { live.wake() }
                }
            }
            HomeSection.contribute(id: "piano") { AnyView(PianoRow(piano: piano, live: live)) }
            AppSection.contribute(.init(id: "piano", title: "Piano", symbol: "pianokeys", order: 45) { AnyView(PianoPage(piano: piano, played: played, live: live)) })
        }
        // The page's switch, for an installer: a folder turns recording on, `sessions` listens without
        // keeping recordings, `off` turns both off.
        InstallerCommand.contribute("--piano-recording") { arguments, _, bundleID in
            guard let program = Bundle.main.executableURL, let to = arguments.first, to == "off" || RecorderJob.Mode(argument: to) != nil else {
                throw Refused(errorDescription: "Name the folder for recordings, sessions or off.")
            }
            let job = RecorderJob(bundleID: bundleID, program: program)
            if let mode = RecorderJob.Mode(argument: to) { try job.turnOn(mode) } else { try job.turnOff() }
            return to == "off" ? "off" : "on"
        }
        InstallerCommand.contribute("--piano-recorder") { arguments, _, bundleID in
            guard let mode = arguments.first.flatMap(RecorderJob.Mode.init(argument:)) else { throw Refused(errorDescription: "Name the folder for recordings, or sessions.") }
            let state = state(bundleID)
            try FileManager.default.createDirectory(at: state, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            // Two recorders would save everything twice. The lock goes when the program ends, however it ends.
            let lock = Darwin.open(state.appending(path: "lock").path, O_CREAT | O_RDWR | O_CLOEXEC, 0o600)
            guard lock >= 0, flock(lock, LOCK_EX | LOCK_NB) == 0 else { throw Refused(errorDescription: "The recorder is already running.") }
            defer { Darwin.close(lock) }
            let recorder = Recorder(folder: mode.folder, state: state, live: LiveWay.file(bundleID))
            try recorder.start()
            await stopped()
            recorder.stop()
            return "stopped"
        }
    }

    private static func state(_ bundleID: String) -> URL {
        URL.applicationSupportDirectory.appending(path: bundleID).appending(path: "piano")
    }

    /// Until macOS or a person asks the program to end.
    private static func stopped() async {
        var sources: [DispatchSourceSignal] = []
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            var isDone = false
            for name in [SIGTERM, SIGINT] {
                signal(name, SIG_IGN)
                let source = DispatchSource.makeSignalSource(signal: name, queue: .main)
                source.setEventHandler { if !isDone { isDone = true; done.resume() } }
                source.resume()
                sources.append(source)
            }
        }
        for source in sources { source.cancel() }
    }
}
