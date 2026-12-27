import AppKit
import DesktopCore
import Foundation

/// What the popover's buttons and the assignable shortcuts do to a document.
enum ReadingAction: String, CaseIterable {
    case next, previous, zoomIn, zoomOut, close

    var id: String { "reading-" + rawValue }

    var label: String {
        switch self {
        case .next: "Next page"
        case .previous: "Previous page"
        case .zoomIn: "Zoom in"
        case .zoomOut: "Zoom out"
        case .close: "Close document"
        }
    }

    /// The word a screen advertises when it takes this.
    var word: String {
        switch self {
        case .next, .previous: "turn"
        case .zoomIn, .zoomOut: "zoom"
        case .close: "close"
        }
    }

    var to: String? {
        switch self {
        case .next: "next"
        case .previous: "prev"
        case .zoomIn: "in"
        case .zoomOut: "out"
        case .close: nil
        }
    }
}

/// A document open on a household screen, as the popover shows it.
struct ReadingPlace: Equatable {
    let screen: String
    let screenName: String
    let title: String
    let pages: [Int]
    let pageCount: Int?
    let actions: [ReadingAction]

    /// "126 / 128", or "126–127 / 128" with two pages showing.
    var position: String {
        let first = pages.first ?? 1, last = pages.last ?? first
        return (first == last ? "\(first)" : "\(first)–\(last)") + (pageCount.map { " / \($0)" } ?? "")
    }
}

/// Finds the household screen that is showing a document and sends it reading commands.
/// Works for any screen whose activities or session have an open document, whatever kind of device it is.
@MainActor final class ReadingControl: ObservableObject {
    static let interval: TimeInterval = 4
    /// A shortcut trusts what was last seen for this long before it looks again.
    static let trusted: TimeInterval = 10

    private struct Screen: Decodable {
        struct Capabilities: Decodable { let reading: [String]? }
        let id: String
        /// The device's own ID, for a screen that is not a browser.
        let screenId: String?
        let name: String?
        let online: Bool?
        /// Nil when the screen has never said what it takes.
        let capabilities: Capabilities?

        var device: String { screenId ?? id }

        /// What the screen says it takes. Everything, when it never said.
        var actions: [ReadingAction] {
            guard let capabilities else { return ReadingAction.allCases }
            return ReadingAction.allCases.filter { (capabilities.reading ?? []).contains($0.word) }
        }

        /// The list can leave a browser screen's connection out, and its activities settle it.
        /// Any other screen that is showing a document is listed as connected.
        var mayRead: Bool { (online ?? id.hasPrefix("browser:")) && (capabilities.map { !($0.reading ?? []).isEmpty } ?? true) }
    }

    /// A document on a screen, from whichever report has it.
    private struct Document {
        let title: String?
        let pages: [Int]
        let pageCount: Int?
        let actions: [ReadingAction]
    }

    /// The session of a screen that does not report activities, or whose activities this user may not read.
    /// The station refuses a command that is not allowed.
    private struct Playing: Decodable {
        struct Item: Decodable { let title: String? }
        struct Reading: Decodable {
            let page: Int
            let pages: [Int]?
            let pageCount: Int
        }
        let currentItem: Item?
        let reading: Reading?
    }

    private struct Snapshot: Decodable {
        /// One activity. Only the parts of an open document are read, so any other kind decodes too.
        struct Activity: Decodable {
            struct Payload: Decodable { let title: String? }
            struct Progress: Decodable {
                let kind: String
                let current: Double?
                let to: Double?
                let total: Double?
            }
            struct Context: Decodable {
                struct Payload: Decodable { let actions: [String]? }
                let schema: String
                let payload: Payload?
            }
            let schema: String
            let primary: Bool?
            let focused: Bool?
            let payload: Payload?
            let progress: [Progress]?
            let contexts: [Context]?

            /// A document a remote can work says how it is shown.
            var isOpenDocument: Bool { schema == "reading.session" && has("view") && pages != nil }
            var pages: Progress? { progress?.first { $0.kind == "pages" && $0.current != nil } }
            /// What this user may do to it now. None without the right to control the screen.
            var actions: [ReadingAction] {
                let words = contexts?.first { $0.schema == "controlTarget" }?.payload?.actions ?? []
                return ReadingAction.allCases.filter { words.contains($0.word) }
            }
            private func has(_ schema: String) -> Bool { contexts?.contains { $0.schema == schema } ?? false }
        }
        let activities: [Activity]

        var document: Document? {
            let open = activities.filter(\.isOpenDocument)
            guard let activity = open.first(where: { $0.primary == true || $0.focused == true }) ?? open.first,
                  let shown = activity.pages, let first = shown.current.map({ Int($0) }) else { return nil }
            return Document(title: activity.payload?.title,
                            pages: Array(Set([first, shown.to.map { Int($0) } ?? first])).sorted(),
                            pageCount: shown.total.map { Int($0) }, actions: activity.actions)
        }
    }

    @Published private(set) var place: ReadingPlace?
    @Published private(set) var problem: String?

    private let client: SessionClient
    private let pause: (TimeInterval) async throws -> Void
    private let now: () -> Date
    private var session: Session?
    private var ownScreen: String?
    private var shown: Screen?
    private var checked: Date?
    /// Screens that turned out not to be connected. Not asked again until the popover next opens.
    private var away: Set<String> = []
    /// Screens whose activities were refused. Only their session is asked until the popover next opens.
    private var refused: Set<String> = []
    private var polling: Task<Void, Never>?
    private var presses: Task<Void, Never>?

    init(client: SessionClient, now: @escaping () -> Date = Date.init,
         pause: @escaping (TimeInterval) async throws -> Void = { try await Task.sleep(for: .seconds($0)) }) {
        self.client = client
        self.now = now
        self.pause = pause
    }

    func sessionChanged(_ session: Session?, ownScreen: String?) {
        self.session = session
        self.ownScreen = ownScreen
        forget()
        problem = nil
    }

    // MARK: Looking

    /// Looks while the popover is open and stops when it closes.
    func followPopover(_ center: NotificationCenter) {
        _ = center.addObserver(forName: NSPopover.willShowNotification, object: nil, queue: nil) { [weak self] _ in
            MainActor.assumeIsolated { self?.startLooking() }
        }
        _ = center.addObserver(forName: NSPopover.willCloseNotification, object: nil, queue: nil) { [weak self] _ in
            MainActor.assumeIsolated { self?.stopLooking() }
        }
    }

    var isLooking: Bool { polling != nil }

    private func startLooking() {
        stopLooking()
        problem = nil
        polling = Task { [weak self, pause] in
            // The first look goes over every screen, so what each one takes is up to date.
            await self?.refresh(everyScreen: true)
            while !Task.isCancelled {
                do { try await pause(Self.interval) } catch { return }
                await self?.refresh()
            }
        }
    }

    private func stopLooking() {
        polling?.cancel()
        polling = nil
    }

    /// Asks the screen already shown first, and the others only when it is not reading.
    func refresh(everyScreen: Bool = false) async {
        guard let session else { return }
        if everyScreen { away = []; refused = [] }
        do {
            var found: (Screen, Document)?
            if !everyScreen, let shown, let document = try await reading(shown, session) { found = (shown, document) }
            if found == nil { found = try await search(session) }
            guard !Task.isCancelled, self.session == session else { return }
            checked = now()
            shown = found?.0
            place = found.map { Self.place($0.0, $0.1) }
        } catch {
            // Sign-out and a closed popover cancel the request. The station being out of reach
            // leaves the row as it was until the next look.
            if let api = error as? APIError, api.status == 401 || api.status == 403, self.session == session { forget() }
        }
    }

    private func forget() {
        place = nil
        shown = nil
        checked = nil
        away = []
        refused = []
    }

    private func search(_ session: Session) async throws -> (Screen, Document)? {
        struct Reply: Decodable { let screens: [Screen] }
        let reply: Reply = try await client.request(session.server, "/api/v1/media/screens", token: session.token)
        let candidates = reply.screens.filter { $0.mayRead && !away.contains($0.id) }
        let order = [shown?.id, ownScreen].compactMap { $0 }
        let first = order.compactMap { id in candidates.first { $0.id == id } }
        for screen in first + candidates.filter({ !order.contains($0.id) }) {
            try Task.checkCancellation()
            if let document = try await reading(screen, session) { return (screen, document) }
        }
        return nil
    }

    /// The document on a screen: from its activities, else from its session. Only the full form says what may be done.
    private func reading(_ screen: Screen, _ session: Session) async throws -> Document? {
        if !refused.contains(screen.id), let path = Self.path(screen.device, "activities?version=1&view=detail") {
            do {
                let snapshot: Snapshot? = try await client.request(session.server, path, token: session.token)
                if let document = snapshot?.document { return document }
            } catch let error as APIError where error.status != 401 {
                if error.status == 403 || error.status == 404 { refused.insert(screen.id) }
            } catch is DecodingError {}
        }
        guard let path = Self.path(screen.device, "session") else { return nil }
        do {
            let playing: Playing? = try await client.request(session.server, path, token: session.token)
            guard let playing, let reading = playing.reading else { return nil }
            return Document(title: playing.currentItem?.title, pages: reading.pages ?? [reading.page],
                            pageCount: reading.pageCount, actions: screen.actions)
        } catch let error as APIError where error.status != 401 {
            away.insert(screen.id)
            return nil
        } catch is DecodingError {
            return nil
        }
    }

    private static func place(_ screen: Screen, _ document: Document) -> ReadingPlace {
        let title = document.title ?? ""
        return ReadingPlace(screen: screen.device, screenName: screen.name ?? "a screen",
                            title: title.isEmpty ? "Document" : title,
                            pages: document.pages, pageCount: document.pageCount, actions: document.actions)
    }

    private static func path(_ device: String, _ operation: String) -> String? {
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove("/")
        return device.addingPercentEncoding(withAllowedCharacters: allowed).map { "/api/v1/device/\($0)/\(operation)" }
    }

    // MARK: Pressing

    /// Sends one command to the screen in the row. Presses go out in order, one at a time, and are never repeated.
    @discardableResult func press(_ action: ReadingAction, from source: String) -> Task<Void, Never> {
        let earlier = presses
        let task = Task { [weak self] in
            await earlier?.value
            await self?.send(action, from: source)
        }
        presses = task
        return task
    }

    private func send(_ action: ReadingAction, from source: String) async {
        guard let session else { return }
        // With the popover closed nothing has been looking, so look before acting.
        if place == nil || checked.map({ now().timeIntervalSince($0) > Self.trusted }) ?? true {
            await refresh(everyScreen: place == nil)
        }
        guard self.session == session else { return }
        guard let place, place.actions.contains(action), let path = Self.path(place.screen, "reading") else {
            Diagnostics.app.notice("reading.not_sent", ["action": action.id, "from": source])
            return
        }
        struct Reply: Decodable {}
        do {
            var body = ["commandId": UUID().uuidString, "action": action.word]
            body["to"] = action.to
            let _: Reply = try await client.request(session.server, path, method: "POST", token: session.token,
                                                    body: try JSONEncoder().encode(body), contentType: "application/json")
            guard self.session == session else { return }
            problem = nil
            checked = now()
            Diagnostics.app.notice("reading.sent", ["action": action.id, "from": source])
        } catch {
            guard self.session == session else { return }
            problem = Self.message(error, screen: place.screenName)
            Diagnostics.app.error("reading.failed", ["action": action.id, "from": source, "reason": Diagnostics.failure(error)])
        }
        if isLooking || action == .close { await refresh() }
    }

    private static func message(_ error: Error, screen: String) -> String {
        switch (error as? APIError)?.status {
        case 409: "\(screen) is not connected."
        case 422: "\(screen) does not take that."
        case 502: "\(screen) did not answer."
        default: ConnectionFailure.message(error)
        }
    }
}
