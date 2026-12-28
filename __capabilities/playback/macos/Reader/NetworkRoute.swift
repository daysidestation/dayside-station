import Foundation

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
