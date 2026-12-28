import DesktopCore
import Foundation

/// Keeps the recorder running from login on, whether or not the menu bar app is open: a launchd job of this user that
/// starts this app's own program. It exists only while listening is turned on.
struct RecorderJob {
    /// Nil keeps no recordings: only that someone played, and for how long.
    struct Mode: Equatable {
        static let noRecordings = "sessions"
        var folder: URL?

        init(folder: URL?) { self.folder = folder }
        init?(argument: String) {
            guard argument == Self.noRecordings || argument.hasPrefix("/") else { return nil }
            folder = argument == Self.noRecordings ? nil : URL(filePath: argument)
        }
        var argument: String { folder?.path ?? Self.noRecordings }
    }

    struct Failed: LocalizedError { let errorDescription: String? }

    let label: String
    let program: URL
    let agents: URL
    /// Runs launchctl with these arguments and gives its exit status.
    let launchctl: ([String]) -> Int32

    init(bundleID: String, program: URL, agents: URL = URL.libraryDirectory.appending(path: "LaunchAgents"),
         launchctl: @escaping ([String]) -> Int32 = RecorderJob.run) {
        label = bundleID + ".piano-recorder"
        self.program = program
        self.agents = agents
        self.launchctl = launchctl
    }

    private var file: URL { agents.appending(path: label + ".plist") }
    private var domain: String { "gui/\(getuid())" }

    /// What it does now. Nil while it is off.
    var mode: Mode? {
        guard let data = try? Data(contentsOf: file),
              let job = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any],
              let arguments = job["ProgramArguments"] as? [String], arguments.count == 3 else { return nil }
        return Mode(argument: arguments[2])
    }

    func turnOn(_ mode: Mode) throws {
        let job: [String: Any] = [
            "Label": label,
            "ProgramArguments": [program.path, "--piano-recorder", mode.argument],
            "RunAtLoad": true,
            "KeepAlive": true,
            // A recorder that cannot start is not started over and over.
            "ThrottleInterval": 30,
            "ProcessType": "Interactive",
            "LimitLoadToSessionType": "Aqua",
        ]
        try FileManager.default.createDirectory(at: agents, withIntermediateDirectories: true)
        _ = launchctl(["bootout", "\(domain)/\(label)"])
        try PropertyListSerialization.data(fromPropertyList: job, format: .xml, options: 0).write(to: file, options: .atomic)
        // The one before may still be saving its take.
        for _ in 0..<20 {
            if launchctl(["bootstrap", domain, file.path]) == 0 { return }
            Thread.sleep(forTimeInterval: 0.5)
        }
        try? FileManager.default.removeItem(at: file)
        throw Failed(errorDescription: "macOS did not start the recorder.")
    }

    /// The take being played is saved first.
    func turnOff() throws {
        _ = launchctl(["bootout", "\(domain)/\(label)"])
        if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
    }

    private static func run(_ arguments: [String]) -> Int32 {
        let process = Process()
        process.executableURL = URL(filePath: "/bin/launchctl")
        process.arguments = arguments
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        do { try process.run() } catch { return -1 }
        process.waitUntilExit()
        return process.terminationStatus
    }
}
