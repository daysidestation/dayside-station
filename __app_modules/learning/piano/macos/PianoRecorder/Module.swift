import DesktopCore
import DesktopShell
import Foundation

/// Records the piano. The recorder is this same program started with `--piano-recorder <folder>`, so it runs whether
/// or not the menu bar app does.
public enum Registration {
    struct Refused: LocalizedError { let errorDescription: String? }

    @MainActor public static func install() {
        InstallerCommand.contribute("--piano-recorder") { arguments, _, bundleID in
            guard let folder = arguments.first, folder.hasPrefix("/") else { throw Refused(errorDescription: "Name the folder for recordings.") }
            let state = URL.applicationSupportDirectory.appending(path: bundleID).appending(path: "piano")
            try FileManager.default.createDirectory(at: state, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            // Two recorders would save everything twice. The lock goes when the program ends, however it ends.
            let lock = Darwin.open(state.appending(path: "lock").path, O_CREAT | O_RDWR | O_CLOEXEC, 0o600)
            guard lock >= 0, flock(lock, LOCK_EX | LOCK_NB) == 0 else { throw Refused(errorDescription: "The recorder is already running.") }
            defer { Darwin.close(lock) }
            let recorder = Recorder(folder: URL(filePath: folder), state: state)
            try recorder.start()
            await stopped()
            recorder.stop()
            return "stopped"
        }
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
