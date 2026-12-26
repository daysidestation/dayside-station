import Foundation

/// How long to wait before each new attempt to reach the station: 1 s, 2 s, 5 s, then every 15 s.
struct ReconnectSchedule {
    private static let delays: [TimeInterval] = [1, 2, 5, 15]
    private var attempt = 0

    mutating func next() -> TimeInterval {
        defer { attempt += 1 }
        return Self.delays[min(attempt, Self.delays.count - 1)]
    }

    /// Called after a connection that worked, so the next loss starts again at one second.
    mutating func reset() { attempt = 0 }
}

/// Which network the Mac is on, so that moving to another one reconnects and staying put does not.
struct NetworkRoute {
    private var current: String??

    /// True when there is a network and it differs from the last one heard. The first report is only noted.
    mutating func changed(to route: String?) -> Bool {
        defer { current = .some(route) }
        guard let current else { return false }
        return route != nil && route != current
    }
}
