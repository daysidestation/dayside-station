import Foundation

/// Where takes are kept: YYYY-MM/YYYY-MM-DD/YYYY-MM-DD HH.MM.SS.mid. Nothing already there is ever replaced.
struct TakeFolder {
    let root: URL
    var zone = TimeZone.current

    func place(_ date: Date) -> (folder: URL, name: String) {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.calendar = Calendar(identifier: .gregorian)
        format.timeZone = zone
        func text(_ pattern: String) -> String { format.dateFormat = pattern; return format.string(from: date) }
        return (root.appending(path: text("yyyy-MM")).appending(path: text("yyyy-MM-dd")), text("yyyy-MM-dd HH.mm.ss"))
    }

    /// The root is not made here: a missing one is a folder that is not available, and the take waits.
    func save(_ take: Take) throws -> URL {
        guard (try? root.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true else { throw CocoaError(.fileNoSuchFile) }
        let (folder, name) = place(take.started)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let data = MidiFile.data(take.events)
        for number in 1...99 {
            let file = folder.appending(path: number == 1 ? "\(name).mid" : "\(name) (\(number)).mid")
            // Saved before, by a run that stopped before it could say so.
            if let there = try? Data(contentsOf: file), there == data { return file }
            do { try data.write(to: file, options: .withoutOverwriting); return file }
            catch let error as CocoaError where error.code == .fileWriteFileExists { continue }
        }
        throw CocoaError(.fileWriteFileExists)
    }
}

/// Takes on this Mac's own disk until they are safely in the folder: one line for the start, then one for each event,
/// so a stop at any moment loses at most the line being written.
struct TakeJournal {
    let folder: URL
    private struct Head: Codable { let id: UUID; let started: Date }

    private func file(_ id: UUID) -> URL { folder.appending(path: "\(id.uuidString).take") }

    func begin(_ take: Take) throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
        try line(Head(id: take.id, started: take.started)).write(to: file(take.id), options: .withoutOverwriting)
        try append(take.events, to: take.id)
    }

    func append(_ events: [MidiEvent], to id: UUID) throws {
        let handle = try FileHandle(forWritingTo: file(id))
        defer { try? handle.close() }
        try handle.seekToEnd()
        try handle.write(contentsOf: events.reduce(into: Data()) { $0 += try line($1) })
    }

    func remove(_ id: UUID) throws { try FileManager.default.removeItem(at: file(id)) }

    /// What an earlier run left behind, oldest first. A line cut short ends its take there.
    func pending() -> [Take] {
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        return files.filter { $0.pathExtension == "take" }.compactMap(read).sorted { $0.started < $1.started }
    }

    private func read(_ file: URL) -> Take? {
        guard let lines = try? Data(contentsOf: file).split(separator: 0x0A), let first = lines.first,
              let head = try? JSONDecoder().decode(Head.self, from: first) else { return nil }
        var take: Take?
        for line in lines.dropFirst() {
            guard let event = try? JSONDecoder().decode(MidiEvent.self, from: line) else { break }
            if take == nil { take = Take(id: head.id, started: head.started, first: event) } else { take?.add(event) }
        }
        return take
    }

    private func line(_ value: some Encodable) throws -> Data { try JSONEncoder().encode(value) + [0x0A] }
}
