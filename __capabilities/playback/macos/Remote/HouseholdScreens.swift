import AppKit
import DesktopCore
import DesktopShell
import Foundation

/// A screen or speaker as the station lists it.
struct HouseholdScreen: Decodable, Identifiable, Equatable {
    struct Capabilities: Decodable, Equatable { let transport: [String]?; let config: [String]? }
    let id: String
    let screenId: String?
    let name: String?
    let room: String?
    let online: Bool?
    /// Nil when it has never said what it takes.
    let capabilities: Capabilities?

    var device: String { screenId ?? id }
    var title: String { name ?? device }
    /// A browser that is not connected is a tab somebody closed, not a device to look after.
    var isListed: Bool { online == true || !id.hasPrefix("browser:") }
    func takes(_ action: String) -> Bool { capabilities?.transport?.contains(action) ?? ["play", "pause"].contains(action) }
    var takesVolume: Bool { capabilities?.config?.contains("volume") ?? false }
}

/// What a screen is playing.
struct PlayingSession: Decodable, Equatable {
    struct Item: Decodable, Equatable {
        let title: String?
        let subtitle: String?
        let parentTitle: String?
        let grandparentTitle: String?
        let duration: Double?
        let format: String?
    }
    struct Config: Decodable, Equatable { let volume: Double? }
    let state: String
    let currentItem: Item?
    let position: Double?
    let config: Config?

    var isPlaying: Bool { ["playing", "buffering", "loading", "stalled"].contains(state) }
    var title: String { currentItem?.title ?? "Untitled" }
    var detail: String? { currentItem?.grandparentTitle ?? currentItem?.parentTitle ?? currentItem?.subtitle }
    /// Something is on. A document has its own row, with page controls.
    var isMedia: Bool { currentItem != nil && !["idle", "ready", "ended", "error"].contains(state) && currentItem?.format?.hasPrefix("readable") != true }
}

struct Playing: Identifiable, Equatable {
    let screen: HouseholdScreen
    let session: PlayingSession
    var id: String { screen.id }
}

private struct Accepted: Decodable {}

enum TransportAction: Equatable {
    case play, pause, stop, next, previous
    case seek(to: Double)
    case skip(Double)

    var word: String {
        switch self {
        case .play: "play"
        case .pause: "pause"
        case .stop: "stop"
        case .next: "skipNext"
        case .previous: "skipPrev"
        case .seek: "seekAbs"
        case .skip: "seekRel"
        }
    }

    var value: Double? {
        switch self {
        case .seek(let to): to
        case .skip(let by): by
        default: nil
        }
    }
}

/// Follows the household's screens while the panel is open and sends them one command per press.
@MainActor final class HouseholdScreens: ObservableObject {
    static let interval: TimeInterval = 4

    @Published private(set) var screens: [HouseholdScreen] = []
    @Published private(set) var playing: [Playing] = []
    @Published private(set) var loaded = false
    /// Why the house could not be looked at.
    @Published private(set) var problem: String?
    /// Why the last command did not work. It names the screen.
    @Published private(set) var trouble: String?
    /// The screen the owner picked. Kept while it plays, else the first that plays is shown.
    @Published var picked: String?

    private let client: SessionClient
    private let pause: (TimeInterval) async throws -> Void
    private var session: Session?
    private var polling: Task<Void, Never>?
    private var presses: Task<Void, Never>?
    private let defaults: UserDefaults
    private static let lastKey = "media.last-screen"

    init(client: SessionClient, defaults: UserDefaults = .standard,
         pause: @escaping (TimeInterval) async throws -> Void = { try await Task.sleep(for: .seconds($0)) }) {
        self.client = client
        self.defaults = defaults
        self.pause = pause
    }

    /// Where something can be started: everything set up in the house, and browsers that are open now. Never this Mac.
    /// The last one used comes first, then those that are connected. One that is off can still be woken.
    var targets: [HouseholdScreen] {
        let last = defaults.string(forKey: Self.lastKey)
        func rank(_ screen: HouseholdScreen) -> Int { screen.id == last ? 0 : screen.online == true ? 1 : 2 }
        return screens.filter { $0.takes("play") && $0.id != ThisScreen.id && $0.device != ThisScreen.id }
            .enumerated().sorted { (rank($0.element), $0.offset) < (rank($1.element), $1.offset) }.map(\.element)
    }

    /// The screen something was started on last comes first next time.
    func startedOn(_ screen: HouseholdScreen) { defaults.set(screen.id, forKey: Self.lastKey) }

    var shown: Playing? {
        playing.first { $0.id == picked } ?? playing.first { $0.session.isPlaying } ?? playing.first
    }

    func sessionChanged(_ session: Session?) {
        self.session = session
        screens = []
        playing = []
        loaded = false
        problem = nil
        trouble = nil
    }

    func followPopover(_ center: NotificationCenter) {
        _ = center.addObserver(forName: NSPopover.willShowNotification, object: nil, queue: nil) { [weak self] _ in
            MainActor.assumeIsolated { self?.start() }
        }
        _ = center.addObserver(forName: NSPopover.willCloseNotification, object: nil, queue: nil) { [weak self] _ in
            MainActor.assumeIsolated { self?.polling?.cancel(); self?.polling = nil }
        }
    }

    private func start() {
        polling?.cancel()
        problem = nil
        trouble = nil
        polling = Task { [weak self, pause] in
            while !Task.isCancelled {
                await self?.refresh()
                do { try await pause(Self.interval) } catch { return }
            }
        }
    }

    func refresh() async {
        guard let session else { return }
        struct Reply: Decodable { let screens: [HouseholdScreen] }
        do {
            let reply: Reply = try await client.request(session.server, "/api/v1/media/screens", token: session.token)
            let listed = reply.screens.filter(\.isListed)
            let before = playing
            let found = await withTaskGroup(of: Playing?.self) { [client] group in
                for screen in listed where screen.online == true {
                    group.addTask {
                        guard let path = Self.path(screen, "session") else { return nil }
                        do {
                            let now: PlayingSession = try await client.request(session.server, path, token: session.token, timeout: 5)
                            return now.isMedia ? Playing(screen: screen, session: now) : nil
                        } catch is URLError {
                            // No answer says nothing about what is on, so what was last seen stays.
                            return before.first { $0.id == screen.id }
                        } catch {
                            // Nothing on, or off: both answer without a session.
                            return nil
                        }
                    }
                }
                var all: [Playing] = []
                for await one in group { if let one { all.append(one) } }
                return all
            }
            guard !Task.isCancelled, self.session == session else { return }
            screens = listed.sorted { ($0.room ?? "~", $0.title) < ($1.room ?? "~", $1.title) }
            playing = found.sorted { $0.screen.title < $1.screen.title }
            loaded = true
            problem = nil
        } catch {
            guard !Task.isCancelled, self.session == session else { return }
            // What was last seen stays; the next look may succeed.
            if !loaded { problem = ConnectionFailure.message(error) }
        }
    }

    @discardableResult func press(_ action: TransportAction, on screen: HouseholdScreen) -> Task<Void, Never>? {
        guard screen.takes(action.word) else { return nil }
        struct Command: Encodable { let commandId: String; let action: String; let value: Double? }
        return send(Command(commandId: UUID().uuidString, action: action.word, value: action.value),
                    "session/transport", "POST", to: screen, as: action.word)
    }

    @discardableResult func setVolume(_ level: Int, on screen: HouseholdScreen) -> Task<Void, Never>? {
        guard screen.takesVolume else { return nil }
        struct Command: Encodable { let commandId: String; let level: Int }
        return send(Command(commandId: UUID().uuidString, level: min(100, max(0, level))),
                    "session/volume", "PUT", to: screen, as: "volume")
    }

    /// Commands go out in order, one at a time, and are never repeated.
    private func send(_ command: some Encodable, _ operation: String, _ method: String,
                      to screen: HouseholdScreen, as word: String) -> Task<Void, Never> {
        let earlier = presses
        let task = Task { [weak self] in
            await earlier?.value
            guard let self, let session, let path = Self.path(screen, operation) else { return }
            do {
                let _: Accepted = try await client.request(session.server, path, method: method, token: session.token,
                                                        body: try JSONEncoder().encode(command), contentType: "application/json")
                trouble = nil
                Diagnostics.app.notice("remote.sent", ["action": word])
            } catch {
                guard self.session == session else { return }
                trouble = switch (error as? APIError)?.status {
                case 409: "\(screen.title) is not connected."
                case 502: "\(screen.title) did not answer."
                default: ConnectionFailure.message(error)
                }
                Diagnostics.app.error("remote.failed", ["action": word, "reason": Diagnostics.failure(error)])
            }
            await refresh()
        }
        presses = task
        return task
    }

    nonisolated static func path(_ screen: HouseholdScreen, _ operation: String) -> String? {
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove("/")
        return screen.device.addingPercentEncoding(withAllowedCharacters: allowed).map { "/api/v1/device/\($0)/\(operation)" }
    }
}
