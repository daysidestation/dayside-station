import Foundation

/// A paged document to open: which one, the page it opens at and the article within it.
struct ReaderDocument: Equatable {
    let contentId: String
    var isGame: Bool { contentId.hasPrefix("app:game/") }
    var page: Int? = nil
    /// The first and last page of the article being read.
    var range: ClosedRange<Int>? = nil
}

/// A command sent to this screen, reduced to what the app does with it while no document is open.
struct ReaderCommand: Equatable {
    enum Action: Equatable {
        /// Put this document on the reading monitor.
        case open(ReaderDocument)
        /// A page turn, zoom or the like. The page takes these, so with no document open there is nothing to do them to.
        case reading
        /// A command this screen does not take, named by the word a sender would have used.
        case unsupported(String)
    }

    let commandId: String
    let sentAt: Date?
    let action: Action

    /// Commands older than this are dropped on arrival. It is the time the station itself keeps
    /// answering a repeated command, so nothing a sender has given up on opens later.
    static let freshness: TimeInterval = 60

    /// Nil for anything that is not a command for this screen, and for one the shared contract refuses.
    static func parse(_ text: String, screen: String) -> ReaderCommand? {
        guard let frame = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any],
              frame["type"] as? String == "command",
              let commandId = frame["commandId"] as? String, !commandId.isEmpty,
              let command = frame["command"] as? String else { return nil }
        if let target = frame["targetDevice"] as? String, target != screen { return nil }
        if let topic = frame["topic"] as? String, topic != "screen:" + screen { return nil }
        let params = frame["params"] as? [String: Any] ?? [:]
        let action: Action
        switch command {
        case "display":
            guard let document = document(params) else { return nil }
            // `stay` sets the picture under everything on a wall screen. The Mac has nothing to put it under.
            action = params["stay"] == nil ? .open(document) : .unsupported("display")
        case "reading":
            action = .reading
        case "queue":
            action = .unsupported(params["op"] as? String ?? "play-now")
        default:
            action = .unsupported(params["action"] as? String ?? params["setting"] as? String ?? command)
        }
        return ReaderCommand(commandId: commandId, sentAt: (frame["ts"] as? String).flatMap(date), action: action)
    }

    func isStale(at now: Date) -> Bool {
        guard let sentAt else { return false }
        return now.timeIntervalSince(sentAt) > Self.freshness
    }

    /// The same rules as the shared contract: a page is a positive whole number and a range is two of them in order.
    private static func document(_ params: [String: Any]) -> ReaderDocument? {
        guard let contentId = params["contentId"] as? String, !contentId.isEmpty else { return nil }
        var document = ReaderDocument(contentId: contentId)
        if let value = params["page"] {
            guard let page = value as? Int, page > 0 else { return nil }
            document.page = page
        }
        if let value = params["range"] {
            guard let ends = value as? [Int], ends.count == 2, ends[0] > 0, ends[0] <= ends[1] else { return nil }
            document.range = ends[0]...ends[1]
        }
        return document
    }

    private static func date(_ text: String) -> Date? {
        let precise = ISO8601DateFormatter()
        precise.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return precise.date(from: text) ?? ISO8601DateFormatter().date(from: text)
    }
}
