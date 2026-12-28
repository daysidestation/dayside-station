import CoreMIDI
import Foundation

/// A keyboard or another place MIDI comes from.
package struct MidiSource: Equatable {
    /// Stays the same when the device is unplugged and comes back.
    package let id: Int32
    package let name: String
    let endpoint: MIDIEndpointRef

    /// The sources that are connected now.
    package static func connected() -> [MidiSource] {
        (0..<MIDIGetNumberOfSources()).compactMap { index in
            let endpoint = MIDIGetSource(index)
            var id: Int32 = 0, offline: Int32 = 0, name: Unmanaged<CFString>?
            guard endpoint != 0, MIDIObjectGetIntegerProperty(endpoint, kMIDIPropertyUniqueID, &id) == noErr else { return nil }
            MIDIObjectGetIntegerProperty(endpoint, kMIDIPropertyOffline, &offline)
            guard offline == 0, MIDIObjectGetStringProperty(endpoint, kMIDIPropertyDisplayName, &name) == noErr,
                  let name = name?.takeRetainedValue() else { return nil }
            return MidiSource(id: id, name: name as String, endpoint: endpoint)
        }
    }
}

/// Listens to one source, and finds it again after it was unplugged. Everything it reports arrives on `queue`.
package final class MidiInput: @unchecked Sendable {
    package enum Event: Equatable {
        /// Seconds on the Mac's own clock, which only runs forward, and one channel message.
        case message(time: Double, bytes: [UInt8])
        /// The source being listened to. Nil while there is none.
        case source(name: String?)
    }

    private let queue: DispatchQueue
    private let choose: ([MidiSource]) -> MidiSource?
    private let report: (Event) -> Void
    private var client = MIDIClientRef(), port = MIDIPortRef()
    private var current: MidiSource?

    /// `choose` picks from what is connected. Nil waits for something better.
    package init(queue: DispatchQueue, choose: @escaping ([MidiSource]) -> MidiSource?, report: @escaping (Event) -> Void) {
        self.queue = queue
        self.choose = choose
        self.report = report
    }

    /// macOS tells about changes on the run loop of the thread this is called on, which has to keep running.
    package func open() throws {
        try check(MIDIClientCreateWithBlock("Dayside" as CFString, &client) { [weak self] message in
            guard message.pointee.messageID == .msgSetupChanged else { return }
            self?.queue.async { self?.look() }
        })
        try check(MIDIInputPortCreateWithProtocol(client, "In" as CFString, ._1_0, &port) { [queue, report] list, _ in
            let found = Self.messages(list)
            guard !found.isEmpty else { return }
            // Nothing slow happens on CoreMIDI's own thread.
            queue.async { for one in found { report(one) } }
        })
        queue.async { self.look() }
    }

    package func close() {
        if port != 0 { MIDIPortDispose(port) }
        if client != 0 { MIDIClientDispose(client) }
        (port, client) = (0, 0)
    }

    /// Called on `queue`, when something changed and now and then in case a change went unsaid.
    package func look() {
        guard port != 0 else { return }
        let sources = MidiSource.connected()
        // A keyboard that is there is kept, whatever else is plugged in.
        if let current, sources.contains(where: { $0.id == current.id && $0.endpoint == current.endpoint }) { return }
        if let current {
            MIDIPortDisconnectSource(port, current.endpoint)
            self.current = nil
            report(.source(name: nil))
        }
        guard let next = choose(sources), MIDIPortConnectSource(port, next.endpoint, nil) == noErr else { return }
        current = next
        report(.source(name: next.name))
    }

    /// How many words a message has, by its type.
    private static let lengths = [1, 1, 1, 2, 2, 4, 1, 1, 2, 2, 2, 3, 3, 4, 4, 4]

    private static func messages(_ list: UnsafePointer<MIDIEventList>) -> [Event] {
        var found: [Event] = []
        for packet in list.unsafeSequence() {
            let stamp = packet.pointee.timeStamp == 0 ? mach_absolute_time() : packet.pointee.timeStamp
            var rest = 0
            for word in packet.words() {
                // What is left of a longer message.
                if rest > 0 { rest -= 1; continue }
                let type = Int(word >> 28)
                rest = lengths[type] - 1
                // Type 2 is a channel message of the first MIDI version. Other types are not music, and can come first in
                // the same packet: a keyboard's "still here" often does.
                guard type == 2 else { continue }
                let status = UInt8(word >> 16 & 0xFF), one = UInt8(word >> 8 & 0x7F), two = UInt8(word & 0x7F)
                let short = status >> 4 == 0xC || status >> 4 == 0xD
                found.append(.message(time: seconds(stamp), bytes: short ? [status, one] : [status, one, two]))
            }
        }
        return found
    }

    package static func seconds(_ ticks: UInt64) -> Double { Double(ticks) * scale }
    package static var now: Double { seconds(mach_absolute_time()) }
    private static let scale: Double = {
        var base = mach_timebase_info_data_t()
        mach_timebase_info(&base)
        return Double(base.numer) / Double(base.denom) / 1_000_000_000
    }()

    private func check(_ status: OSStatus) throws {
        guard status == noErr else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
    }
}
