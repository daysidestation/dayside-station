import AppKit
import DesktopCore
import DesktopShell
import Foundation

/// A screen or speaker as the station lists it.
struct HouseholdScreen: Decodable, Identifiable, Equatable {
    struct Capabilities: Decodable, Equatable { let transport, config, queue, input, reading: [String]? }
    let id: String
    let screenId: String?
    let name: String?
    let room: String?
    let type: String?
    let shortName: String?
    let online: Bool?
    /// Nil when it has never said what it takes.
    let capabilities: Capabilities?

    var device: String { screenId ?? id }
    var title: String { name ?? device }
    var symbol: String {
        switch type {
        case "speaker": title.contains("Head") ? "headphones" : "hifispeaker.fill"
        case "phone": "iphone"
        case "android-tablet": "ipad.landscape"
        case "browser": "laptopcomputer"
        default: "tv"
        }
    }
    /// A browser that is not connected is a tab somebody closed, not a device to look after.
    var isListed: Bool { online == true || !id.hasPrefix("browser:") }
    /// Whether something can be started on it.
    var takesPlay: Bool { allows(\.transport, "play") }
    /// Whether it shows pages. A browser is mostly a tab that does not, so it has to say so.
    var takesPages: Bool { capabilities.map { $0.reading?.isEmpty == false } ?? !(type == "browser" || id.hasPrefix("browser:")) }
    /// One that has never said what it takes, as a speaker, is not held back here: what it plays decides.
    func allows(_ kind: KeyPath<Capabilities, [String]?>, _ word: String) -> Bool { capabilities.map { $0[keyPath: kind]?.contains(word) ?? false } ?? true }
    /// Arrows, OK and Back.
    var takesKeys: Bool { online == true && allows(\.input, "navigate") && !["speaker", "phone", "browser"].contains(type) }
}

private struct Accepted: Decodable {}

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
    var targets: [HouseholdScreen] { targets(where: \.takesPlay) }
    private func targets(where takes: KeyPath<HouseholdScreen, Bool>) -> [HouseholdScreen] {
        let last = defaults.string(forKey: Self.lastKey)
        func rank(_ screen: HouseholdScreen) -> Int { screen.id == last ? 0 : screen.online == true ? 1 : 2 }
        return screens.filter { $0[keyPath: takes] && $0.id != ThisScreen.id && $0.device != ThisScreen.id }
            .enumerated().sorted { (rank($0.element), $0.offset) < (rank($1.element), $1.offset) }.map(\.element)
    }

    /// The screens that can play this. Films and music each have their own last one, which comes first.
    func targets(for item: MediaResult) -> [HouseholdScreen] {
        if item.closedFile != nil { return [] }
        let able = targets(where: item.medium == .document ? \.takesPages : \.takesPlay).filter { item.medium == nil || item.medium == .audio || !["speaker", "phone"].contains($0.type) }
        guard let kind = item.medium, let last = defaults.string(forKey: "\(Self.lastKey).\(kind.rawValue)"), let first = able.first(where: { $0.id == last }) else { return able }
        return [first] + able.filter { $0.id != last }
    }

    /// The screen this is on now.
    func playing(_ item: MediaResult) -> Playing? { playing.first { $0.session.currentItem?.contentId == item.id } }

    /// The screen something was started on last comes first next time.
    func startedOn(_ screen: HouseholdScreen, _ item: MediaResult) {
        defaults.set(screen.id, forKey: Self.lastKey)
        if let kind = item.medium { defaults.set(screen.id, forKey: "\(Self.lastKey).\(kind.rawValue)") }
        picked = screen.id
    }

    /// The screen the remote is for: the one picked, playing or not, else the first that plays.
    var remote: HouseholdScreen? { screens.first { $0.id == picked } ?? shown?.screen }

    var shown: Playing? {
        playing.first { $0.id == picked } ?? playing.first { $0.session.isPlaying } ?? playing.first
    }

    func sessionChanged(_ session: Session?) {
        self.session = session
        screens = []
        playing = []
        asks = [:]
        pictures.removeAllObjects()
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
                            let now: PlayingSession? = try await client.request(session.server, path, token: session.token, timeout: 5)
                            return now.flatMap { $0.isMedia ? Playing(screen: screen, session: $0) : nil }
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
            playing = found.map(settle).sorted { $0.screen.title < $1.screen.title }
            loaded = true
            problem = nil
        } catch {
            guard !Task.isCancelled, self.session == session else { return }
            // What was last seen stays; the next look may succeed.
            if !loaded { problem = ConnectionFailure.message(error) }
        }
    }

    // MARK: What was asked

    /// What a press asked for. It shows at once and stays until the screen reports it or has had its time.
    private struct Ask {
        let key: String
        let until: Date
        let isMet: (PlayingSession) -> Bool
        let apply: (inout PlayingSession) -> Void
    }
    static let patience: TimeInterval = 6
    private var asks: [String: [Ask]] = [:]

    private func settle(_ found: Playing) -> Playing {
        var session = found.session
        let open = (asks[found.id] ?? []).filter { $0.until > .now && !$0.isMet(session) }
        asks[found.id] = open
        for ask in open { ask.apply(&session) }
        return Playing(screen: found.screen, session: session)
    }

    private func ask(_ key: String, on playing: Playing, isMet: @escaping (PlayingSession) -> Bool, apply: @escaping (inout PlayingSession) -> Void) {
        asks[playing.id] = (asks[playing.id] ?? []).filter { $0.key != key } + [Ask(key: key, until: .now.addingTimeInterval(Self.patience), isMet: isMet, apply: apply)]
        self.playing = self.playing.map { $0.id == playing.id ? settle($0) : $0 }
    }

    // MARK: Commands

    @discardableResult func press(_ action: TransportAction, on playing: Playing) -> Task<Void, Never>? {
        guard playing.takes(action) else { return nil }
        var action = action
        let session = playing.session
        // Previous goes back to the start first, as on the phone.
        if action == .previous, playing.isSeekable, (session.place(at: .now) ?? .infinity) > 3 || playing.neighbour(-1) == nil { action = .seek(to: 0) }
        switch action {
        case .play, .pause:
            let wanted = action == .play
            ask("play", on: playing, isMet: { $0.isPlaying == wanted }) { $0.hold(); $0.state = wanted ? "playing" : "paused" }
        case .next, .previous:
            if let entry = playing.neighbour(action == .next ? 1 : -1) { askItem(entry, on: playing) }
        case .seek(let to):
            ask("seek", on: playing, isMet: { $0.place(at: .now).map { abs($0 - to) < 8 } ?? false }) { $0.hold(at: to) }
        case .skip(let by):
            // The screen takes the step itself. Where it lands shows once the screen says.
            guard let from = session.place(at: .now) else { break }
            let to = min(max(0, from + by), session.currentItem?.duration ?? .infinity)
            ask("seek", on: playing, isMet: { $0.place(at: .now).map { abs($0 - to) < 5 } ?? false }) { $0.hold(at: to) }
        case .rate(let rate):
            ask("rate", on: playing, isMet: { $0.config?.playbackRate == rate }) { $0.hold(); $0.config?.playbackRate = rate }
        case .stop: break
        }
        struct Command: Encodable { let commandId: String; let action: String; let value: Double? }
        return send(Command(commandId: UUID().uuidString, action: action.word, value: action.value),
                    "session/transport", "POST", to: playing.screen, as: action.word)
    }

    private func askItem(_ entry: PlayingSession.Entry, on playing: Playing) {
        ask("item", on: playing, isMet: { $0.current?.queueItemId == entry.queueItemId }) { session in
            guard let index = session.queue?.items.firstIndex(where: { $0.queueItemId == entry.queueItemId }) else { return }
            session.queue?.currentIndex = index
            session.currentItem = .init(entry)
            session.state = "playing"
            session.hold(at: 0)
        }
    }

    enum QueueEdit { case jump, remove, clear, move(before: PlayingSession.Entry) }

    @discardableResult func queue(_ edit: QueueEdit, _ entry: PlayingSession.Entry? = nil, on playing: Playing) -> Task<Void, Never>? {
        struct Command: Encodable { let commandId = UUID().uuidString; var queueItemId: String?; var from: String?; var to: String?; var items: [String]? }
        func go(_ command: Command, _ word: String) -> Task<Void, Never>? { send(command, "session/queue/" + word, "POST", to: playing.screen, as: "queue-" + word) }
        switch edit {
        case .jump:
            guard playing.takesJump, let entry else { return nil }
            askItem(entry, on: playing)
            return go(.init(queueItemId: entry.queueItemId), "jump")
        case .remove:
            guard playing.takesEdit("remove"), let entry else { return nil }
            ask("remove." + entry.queueItemId, on: playing, isMet: { $0.queue?.items.contains(entry) != true }) { $0.remove(entry) }
            return go(.init(queueItemId: entry.queueItemId), "remove")
        case .clear:
            return playing.takesEdit("clear") ? go(.init(), "clear") : nil
        case .move(let before):
            guard playing.takesEdit("reorder"), let entry, entry != before, var items = playing.session.queue?.items else { return nil }
            items.removeAll { $0 == entry }
            guard let place = items.firstIndex(of: before) else { return nil }
            items.insert(entry, at: place)
            let order = items.map(\.queueItemId)
            ask("order", on: playing, isMet: { $0.queue?.items.map(\.queueItemId) == order }) { $0.reorder(order) }
            return go(.init(items: order), "reorder")
        }
    }

    @discardableResult func setShuffle(_ on: Bool, on playing: Playing) -> Task<Void, Never>? {
        guard playing.takesShuffle else { return nil }
        struct Command: Encodable { let commandId = UUID().uuidString; let enabled: Bool }
        ask("shuffle", on: playing, isMet: { $0.config?.shuffle == on }) { $0.config?.shuffle = on }
        return send(Command(enabled: on), "session/shuffle", "PUT", to: playing.screen, as: "shuffle")
    }

    @discardableResult func setRepeat(_ mode: String, on playing: Playing) -> Task<Void, Never>? {
        guard playing.takesRepeat else { return nil }
        struct Command: Encodable { let commandId = UUID().uuidString; let mode: String }
        ask("repeat", on: playing, isMet: { $0.config?.repeat == mode }) { $0.config?.repeat = mode }
        return send(Command(mode: mode), "session/repeat", "PUT", to: playing.screen, as: "repeat")
    }

    @discardableResult func setVolume(_ level: Int, on playing: Playing) -> Task<Void, Never>? {
        guard playing.takesVolume else { return nil }
        let level = min(100, max(0, level))
        struct Command: Encodable { let commandId = UUID().uuidString; let level: Int }
        ask("volume", on: playing, isMet: { $0.config?.volume == Double(level) }) { $0.config?.volume = Double(level) }
        return send(Command(level: level), "session/volume", "PUT", to: playing.screen, as: "volume")
    }

    enum Key: String { case up, down, left, right, select, escape, home }

    /// One press of the screen's own remote. Works with nothing playing, to find something.
    @discardableResult func key(_ key: Key, on screen: HouseholdScreen) -> Task<Void, Never>? {
        guard screen.takesKeys else { return nil }
        struct Command: Encodable { let commandId = UUID().uuidString; let action: String; let direction: String? }
        let moves = [.up, .down, .left, .right].contains(key)
        return send(Command(action: moves ? "navigate" : key.rawValue, direction: moves ? key.rawValue : nil), "input", "POST", to: screen, as: "key")
    }

    // MARK: Pictures

    private let pictures = NSCache<NSString, NSImage>()

    /// A cover from the station. Nothing is fetched from anywhere else.
    func picture(_ path: String, points: CGFloat? = nil) async -> NSImage? {
        var path = path
        // Plex makes a small one, so a long list does not fetch whole posters.
        if let points, path.hasPrefix("/api/v1/proxy/plex/"), !path.contains("?") { path += "?w=\(Int(points * 2))&h=\(Int(points * 2))" }
        if let had = pictures.object(forKey: path as NSString) { return had }
        guard let session, let data = try? await client.file(session.server, path, token: session.token), let image = NSImage(data: data),
              self.session == session else { return nil }
        pictures.setObject(image, forKey: path as NSString)
        return image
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
                // It did not happen, so what was asked no longer shows.
                asks[screen.id] = nil
                trouble = switch (error as? APIError)?.status {
                case 409: "\(screen.title) is not connected."
                case 502: "\(screen.title) did not answer."
                case 422: "\(screen.title) cannot do that."
                default: ConnectionFailure.message(error)
                }
                Diagnostics.app.error("remote.failed", ["action": word, "reason": Diagnostics.failure(error)])
            }
            await refresh()
            // A screen often reports a change a moment after it took the command.
            if asks[screen.id]?.isEmpty == false {
                try? await pause(0.8)
                await refresh()
            }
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
