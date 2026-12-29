import DesktopCore
import Foundation

/// Makes an MP3 of each saved take, one at a time and apart from the recording. What is still to do is remembered,
/// so a failed one is tried again later. Files this recorder did not save are left alone.
final class TakeRenderer: @unchecked Sendable {
    struct Tools {
        let synth: URL
        let encoder: URL

        /// Homebrew's TiMidity and FFmpeg, if they are installed.
        static func installed() -> Tools? {
            func find(_ name: String) -> URL? {
                ["/opt/homebrew/bin", "/usr/local/bin"].map { URL(filePath: "\($0)/\(name)") }
                    .first { FileManager.default.isExecutableFile(atPath: $0.path) }
            }
            guard let synth = find("timidity"), let encoder = find("ffmpeg") else { return nil }
            return Tools(synth: synth, encoder: encoder)
        }
    }

    private struct Failed: Error {}
    private let queue = DispatchQueue(label: "dev.daysidestation.desktop.piano-renderer", qos: .utility)
    private let list: URL
    private let tools: () -> Tools?
    private let changed: (Int) -> Void
    private var waiting: [String]
    private let lock = NSLock()
    private var running: Process?
    private var stopped = false

    /// `changed` gets how many are still to do, on the renderer's own queue.
    init(state: URL, tools: @escaping () -> Tools? = Tools.installed, changed: @escaping (Int) -> Void) {
        list = state.appending(path: "to-render.json")
        self.tools = tools
        self.changed = changed
        waiting = (try? JSONDecoder().decode([String].self, from: Data(contentsOf: list))) ?? []
    }

    func add(_ take: URL) {
        queue.async { [self] in
            if !waiting.contains(take.path) { waiting.insert(take.path, at: 0) }
            remember()
            work()
        }
    }

    func again() { queue.async { self.work() } }

    /// Ends what is running. It is made again at the next start.
    func stop() {
        lock.withLock { stopped = true; running?.terminate() }
        queue.sync {}
    }

    private func remember() {
        try? JSONEncoder().encode(waiting).write(to: list, options: .atomic)
        changed(waiting.count)
    }

    private func work() {
        guard !waiting.isEmpty else { return changed(0) }
        guard let tools = tools() else { return changed(waiting.count) }
        for path in waiting {
            if lock.withLock({ stopped }) { return }
            let take = URL(filePath: path)
            do {
                // A take somebody deleted needs no MP3. A folder that is away says nothing about the take.
                if FileManager.default.fileExists(atPath: path) { try render(take, tools) }
                else if FileManager.default.fileExists(atPath: take.deletingLastPathComponent().path) == false { continue }
                waiting.removeAll { $0 == path }
                remember()
            } catch {
                Diagnostics.app.error("piano.render_failed", ["reason": Diagnostics.failure(error)])
            }
        }
        changed(waiting.count)
    }

    /// Where a take's MP3 goes. A station's media folder keeps takes under `midi/piano/log` and their sound under
    /// `audio/piano`, in folders of the same names, and the station looks there before making one itself. Any other
    /// folder gets the MP3 beside the take. Nil if this Mac has no copy of the station's `audio` folder: making one
    /// here would clash with the station's own when the two are synced, so the station makes that MP3.
    static func sound(for take: URL) -> URL? {
        let beside = take.deletingPathExtension().appendingPathExtension("mp3")
        var parts = beside.pathComponents
        let log = ["midi", "piano", "log"]
        guard parts.count > log.count,
              let at = (0...(parts.count - log.count)).last(where: { Array(parts[$0..<($0 + log.count)]) == log })
        else { return beside }
        let audio = Array(parts[..<at]) + ["audio"]
        guard let folder = NSURL.fileURL(withPathComponents: audio),
              FileManager.default.fileExists(atPath: folder.path) else { return nil }
        parts.replaceSubrange(at..<(at + log.count), with: ["audio", "piano"])
        return NSURL.fileURL(withPathComponents: parts) ?? beside
    }

    private func render(_ take: URL, _ tools: Tools) throws {
        guard let result = Self.sound(for: take), !FileManager.default.fileExists(atPath: result.path) else { return }
        let place = FileManager.default.temporaryDirectory.appending(path: "piano-render-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        defer { try? FileManager.default.removeItem(at: place) }
        let wave = place.appending(path: "take.wav"), sound = place.appending(path: "take.mp3")
        try run(tools.synth, [take.path, "-Ow", "-o", wave.path])
        try run(tools.encoder, ["-nostdin", "-loglevel", "error", "-i", wave.path, "-af", "loudnorm=I=-16:TP=-1.5:LRA=11",
                                "-codec:a", "libmp3lame", "-qscale:a", "2", sound.path])
        try FileManager.default.createDirectory(at: result.deletingLastPathComponent(), withIntermediateDirectories: true)
        // Moving never replaces a file that has appeared since.
        try FileManager.default.moveItem(at: sound, to: result)
        Diagnostics.app.notice("piano.take_rendered")
    }

    private func run(_ tool: URL, _ arguments: [String]) throws {
        let process = Process()
        process.executableURL = tool
        process.arguments = arguments
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        try lock.withLock {
            guard !stopped else { throw Failed() }
            try process.run()
            running = process
        }
        // One that hangs must not hold up the takes after it.
        let limit = DispatchWorkItem { process.terminate() }
        DispatchQueue.global().asyncAfter(deadline: .now() + 600, execute: limit)
        process.waitUntilExit()
        limit.cancel()
        lock.withLock { running = nil }
        guard process.terminationStatus == 0, process.terminationReason == .exit else { throw Failed() }
    }
}
