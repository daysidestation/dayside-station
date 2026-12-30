import Foundation

/// What a screen is playing, and its queue. A field that is missing or odd is left out, and the rest still counts.
struct PlayingSession: Decodable, Equatable {
    struct Art: Decodable, Equatable { let url: String? }
    struct Terms: Decodable, Equatable { let kind: String? }
    struct Item: Decodable, Equatable {
        var contentId, title, subtitle, artist, album, parentTitle, grandparentTitle: String?
        var duration: Double?
        var format: String?
        var thumbnail: String?
        var art: Art?
        var terms: Terms?
        var isLive: Bool?

        /// A game is known by its id too, whatever format it names: the rule of `formatOf` in
        /// shared/contracts/media/itemFormat.mjs.
        var isGame: Bool { format == "game" || contentId?.wholeMatch(of: #/(retroarch|arcade):[^\s/:]+/[^\s/:]+/#) != nil }

        /// What stands in for a missing picture.
        var symbol: String { isGame ? "gamecontroller" : format == "audio" ? "music.note" : "film" }

        init(_ entry: Entry) { contentId = entry.contentId; title = entry.title; thumbnail = entry.thumbnail; duration = entry.duration; format = entry.format }
    }
    struct Entry: Decodable, Equatable, Identifiable {
        let queueItemId: String
        let contentId: String?
        let title: String?
        let thumbnail: String?
        let duration: Double?
        let format: String?
        var id: String { queueItemId }
    }
    struct Queue: Decodable, Equatable { var items: [Entry]; var currentIndex: Int? }
    struct Config: Decodable, Equatable {
        /// Nil when it was not read, whatever number stands in for it.
        var volume: Double?
        /// False beside a number that only stands in for the level.
        let volumeKnown: Bool?
        var shuffle: Bool?
        var `repeat`: String?
        var playbackRate: Double?
        var locked: [String]?
    }

    var state: String
    var currentItem: Item?
    var queue: Queue?
    var config: Config?
    /// What the item itself takes now, when it says.
    let actions: [String]?
    /// Nil when the player has not said where it is. 0 is the start.
    private var position: Double?
    private var read = Date()

    private enum CodingKeys: CodingKey { case state, currentItem, queue, config, actions, position, positionKnown, meta }
    private struct Meta: Decodable { let updatedAt: String? }

    init(from decoder: Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        state = try box.decode(String.self, forKey: .state)
        currentItem = try? box.decodeIfPresent(Item.self, forKey: .currentItem)
        queue = try? box.decodeIfPresent(Queue.self, forKey: .queue)
        config = try? box.decodeIfPresent(Config.self, forKey: .config)
        actions = try? box.decodeIfPresent([String].self, forKey: .actions)
        if config?.volumeKnown == false { config?.volume = nil }
        if (try? box.decodeIfPresent(Bool.self, forKey: .positionKnown)) != false { position = try? box.decodeIfPresent(Double.self, forKey: .position) }
        // The place was read a while ago. A station clock that is far off is not followed.
        if let text = (try? box.decodeIfPresent(Meta.self, forKey: .meta))?.updatedAt,
           let at = try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)),
           (0...30).contains(read.timeIntervalSince(at)) { read = at }
    }

    var isPlaying: Bool { ["playing", "buffering", "loading", "stalled"].contains(state) }
    var title: String { currentItem?.title ?? "Untitled" }
    /// "Sesame Street, A Sesame Street Christmas": who and where from, without the title again.
    var detail: String? {
        guard let item = currentItem else { return nil }
        var parts: [String] = []
        for part in [item.artist ?? item.grandparentTitle, item.album ?? item.parentTitle] {
            if let part, !part.isEmpty, part != item.title, !parts.contains(part) { parts.append(part) }
        }
        return parts.isEmpty ? item.subtitle : parts.joined(separator: ", ")
    }
    var cover: String? { currentItem?.art?.url ?? currentItem?.thumbnail }
    /// Something is on. A document has its own row, with page controls.
    var isMedia: Bool { currentItem != nil && !["idle", "ready", "ended", "error"].contains(state) && currentItem?.format?.hasPrefix("readable") != true }
    var current: Entry? { queue.flatMap { queue in queue.currentIndex.flatMap { queue.items.indices.contains($0) ? queue.items[$0] : nil } } }

    /// Carried forward while it plays, so the clock runs between two looks. Nil when the player has not said.
    func place(at now: Date) -> Double? {
        guard let position else { return nil }
        let gone = state == "playing" ? max(0, now.timeIntervalSince(read)) * (config?.playbackRate ?? 1) : 0
        return min(position + gone, currentItem?.duration.flatMap { $0 > 0 ? $0 : nil } ?? .infinity)
    }

    /// Stands at this place from now on, or goes on from where it is.
    mutating func hold(at place: Double? = nil) {
        let now = Date()
        position = place ?? self.place(at: now)
        read = now
    }

    mutating func remove(_ entry: Entry) {
        guard let index = queue?.items.firstIndex(of: entry) else { return }
        queue?.items.remove(at: index)
        if let now = queue?.currentIndex, index < now { queue?.currentIndex = now - 1 }
    }

    mutating func reorder(_ order: [String]) {
        guard let items = queue?.items else { return }
        let playing = current?.queueItemId
        queue?.items = items.enumerated().sorted {
            (order.firstIndex(of: $0.element.id) ?? order.count + $0.offset) < (order.firstIndex(of: $1.element.id) ?? order.count + $1.offset)
        }.map(\.element)
        if let index = queue?.items.firstIndex(where: { $0.id == playing }) { queue?.currentIndex = index }
    }
}

enum TransportAction: Equatable {
    case play, pause, stop, next, previous
    case seek(to: Double)
    case skip(Double)
    case rate(Double)

    var word: String {
        switch self {
        case .play: "play"
        case .pause: "pause"
        case .stop: "stop"
        case .next: "skipNext"
        case .previous: "skipPrev"
        case .seek: "seekAbs"
        case .skip: "seekRel"
        case .rate: "rate"
        }
    }

    var value: Double? {
        switch self {
        case .seek(let to): to
        case .skip(let by): by
        case .rate(let rate): rate
        default: nil
        }
    }
}

/// A screen with something on, and what can be done to it. The same rules as the phone's remote: what it plays and
/// what it says is locked decide, and a screen that lists what it takes narrows that further.
struct Playing: Identifiable, Equatable {
    let screen: HouseholdScreen
    let session: PlayingSession
    var id: String { screen.id }

    private func locks(_ word: String) -> Bool { session.config?.locked?.contains(word) ?? false }
    private func transport(_ word: String) -> Bool { screen.allows(\.transport, word) && session.actions?.contains(word) ?? true }
    private var length: Double { session.currentItem?.duration ?? 0 }
    private var isLive: Bool { session.currentItem?.isLive == true }
    private var count: Int { session.queue?.items.count ?? 0 }

    var isSeekable: Bool { length > 0 && !isLive && transport("seekAbs") }

    /// The queue's item before or after this one. After the last comes the first when the whole queue repeats.
    func neighbour(_ by: Int) -> PlayingSession.Entry? {
        guard let queue = session.queue, let now = queue.currentIndex else { return nil }
        if queue.items.indices.contains(now + by) { return queue.items[now + by] }
        return by > 0 && session.config?.repeat == "all" && count > 1 ? queue.items.first : nil
    }

    func takes(_ action: TransportAction) -> Bool {
        switch action {
        // One that may be paused may be played: its list follows a moment later.
        case .play, .pause: transport("play") || transport("pause")
        case .stop: transport("stop")
        case .next: transport("skipNext") && neighbour(1) != nil
        case .previous: isSeekable || transport("skipPrev") && neighbour(-1) != nil
        case .seek: isSeekable
        case .skip: length > 0 && !isLive && transport("seekRel")
        case .rate: takesRate
        }
    }

    /// Never music or a game, and only where the screen says how fast it plays.
    private var takesRate: Bool {
        let item = session.currentItem
        return transport("rate") && !locks("rate") && !isLive && item?.terms?.kind != "music" && item?.isGame != true && session.config?.playbackRate != nil
            && ["video", "audio", "dash_video", "hls_video"].contains(item?.format ?? "video")
    }
    var takesVolume: Bool { screen.allows(\.config, "volume") && session.config?.volume != nil && !locks("volume") }
    /// It takes a level, and has not said which one it stands at. A level worked out from a guess could be a jump in loudness.
    var isVolumeUnread: Bool { screen.allows(\.config, "volume") && session.config?.volumeKnown == false && session.config?.volume == nil && !locks("volume") }
    var takesShuffle: Bool { count > 1 && screen.allows(\.config, "shuffle") && !locks("shuffle") }
    var takesRepeat: Bool { session.currentItem != nil && !isLive && screen.allows(\.config, "repeat") && !locks("repeat") && session.config?.repeat != nil }
    var takesJump: Bool { count > 1 && screen.allows(\.queue, "jump") }
    /// Takes one more in its queue, however short that is now.
    var takesAdd: Bool { screen.allows(\.queue, "add") && !locks("queueEdit") }
    func takesEdit(_ word: String) -> Bool { count > 1 && screen.allows(\.queue, word) && !locks("queueEdit") }
}
