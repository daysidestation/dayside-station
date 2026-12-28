import Foundation

/// One channel message, at a time in seconds on a clock that only runs forward.
struct MidiEvent: Codable, Equatable {
    let time: Double
    let bytes: [UInt8]

    /// Nil for anything a take does not keep: clock, active sensing, system exclusive, pressure.
    init?(time: Double, bytes: [UInt8]) {
        guard let status = bytes.first else { return nil }
        let length: Int
        switch status >> 4 {
        case 0x8, 0x9, 0xB, 0xE: length = 3
        case 0xC: length = 2
        default: return nil
        }
        guard bytes.count == length, bytes.dropFirst().allSatisfy({ $0 < 0x80 }) else { return nil }
        self.time = time
        self.bytes = bytes
    }

    var isNote: Bool { bytes[0] >> 4 == 0x8 || bytes[0] >> 4 == 0x9 }
    /// A note-on with no velocity is a release.
    var isPress: Bool { bytes[0] >> 4 == 0x9 && bytes[2] > 0 }
}

struct Take: Codable, Equatable {
    let id: UUID
    let started: Date
    private(set) var events: [MidiEvent]

    init(id: UUID = UUID(), started: Date, first: MidiEvent) {
        self.id = id
        self.started = started
        events = [first]
    }

    mutating func add(_ event: MidiEvent) { events.append(event) }

    /// From the first event to the last. The silence that ended the take is not part of it.
    var duration: Double { max(0, (events.last?.time ?? 0) - (events.first?.time ?? 0)) }
    var presses: Int { events.reduce(0) { $0 + ($1.isPress ? 1 : 0) } }

    /// Lets go of what was still held, for a take cut off by an unplugged keyboard or a stopped recorder.
    mutating func release() {
        guard let end = events.last?.time else { return }
        var notes = Set<[UInt8]>(), pedals = Set<UInt8>()
        for event in events {
            let channel = event.bytes[0] & 0x0F
            if event.isNote {
                if event.isPress { notes.insert([channel, event.bytes[1]]) } else { notes.remove([channel, event.bytes[1]]) }
            } else if event.bytes[0] >> 4 == 0xB, event.bytes[1] == 64 {
                if event.bytes[2] >= 64 { pedals.insert(channel) } else { pedals.remove(channel) }
            }
        }
        let releases = notes.sorted { $0.lexicographicallyPrecedes($1) }.map { [0x80 | $0[0], $0[1], 0] }
            + pedals.sorted().map { [0xB0 | $0, 64, 0] }
        events += releases.compactMap { MidiEvent(time: end, bytes: $0) }
    }
}

/// Decides where one take ends and the next begins.
struct TakeRecorder {
    /// So much without a note ends a take, and a take shorter than this is not kept. Both in seconds.
    var silence = 30.0
    var shortest = 30.0
    private(set) var take: Take?

    func keeps(_ take: Take) -> Bool { take.duration >= shortest }

    /// The take that this event ended by coming late, if any.
    mutating func add(_ event: MidiEvent, at date: Date) -> Take? {
        let ended = finish(at: event.time)
        if take == nil { take = Take(started: date, first: event) } else { take?.add(event) }
        return ended
    }

    /// The take, once nothing has been played for long enough.
    mutating func finish(at time: Double) -> Take? {
        guard let last = take?.events.last, time - last.time >= silence else { return nil }
        defer { take = nil }
        return take
    }

    /// The take as it stands, with nothing left sounding.
    mutating func interrupt() -> Take? {
        take?.release()
        defer { take = nil }
        return take
    }
}

/// A standard MIDI file: one track, 480 ticks to a beat at the default 120 beats a minute, so 960 ticks a second.
enum MidiFile {
    static let ticksPerSecond = 960.0

    static func data(_ events: [MidiEvent]) -> Data {
        var track: [UInt8] = []
        let start = events.first?.time ?? 0
        var last = 0
        for event in events {
            // Counted from the start, so rounding never adds up over a long take.
            let tick = max(last, Int(((event.time - start) * ticksPerSecond).rounded()))
            track += quantity(tick - last) + event.bytes
            last = tick
        }
        track += [0, 0xFF, 0x2F, 0]
        return Data(Array("MThd".utf8) + big(6, 4) + big(1, 2) + big(1, 2) + big(480, 2)
            + Array("MTrk".utf8) + big(track.count, 4) + track)
    }

    static func quantity(_ value: Int) -> [UInt8] {
        var rest = value >> 7, bytes = [UInt8(value & 0x7F)]
        while rest > 0 { bytes.insert(UInt8(rest & 0x7F) | 0x80, at: 0); rest >>= 7 }
        return bytes
    }

    private static func big(_ value: Int, _ count: Int) -> [UInt8] {
        (0..<count).reversed().map { UInt8((value >> ($0 * 8)) & 0xFF) }
    }
}
