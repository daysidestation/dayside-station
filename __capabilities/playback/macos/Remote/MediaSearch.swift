import DesktopCore
import DesktopShell
import Foundation

/// Finds media and starts it on a household screen, with the same search as the Media app. Nothing plays on this Mac.
@MainActor final class MediaSearch: ObservableObject {
    enum Sending: Equatable {
        case starting(screen: String)
        case started(screen: String)
        /// It worked, in its own words.
        case done(String)
        /// The screen is showing something else, and the person chooses.
        case busy(MediaResult, HouseholdScreen, shuffled: Bool)
        case failed(String)
    }

    @Published var text = "" {
        didSet {
            guard text != oldValue else { return }
            marked = nil
            // A part of the library belongs to the words it was picked for. Emptying the field searches everything again.
            if words.isEmpty, !oldValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { scope = nil }
        }
    }
    /// The part of the library that is searched. Nil is all of it.
    @Published var scope: SearchScope?
    @Published private(set) var scopes: [SearchScope] = []
    @Published private(set) var sections: [SearchSection] = []
    /// What the same words found elsewhere, when the picked part had little or nothing.
    @Published private(set) var elsewhere: SearchSection?
    /// The words the results answer.
    @Published private(set) var answered: String?
    @Published private(set) var problem: String?
    @Published private(set) var sending: Sending?
    @Published private(set) var isSearching = false
    /// What is open, the innermost last. Empty while the results show.
    @Published private(set) var shelves: [Shelf] = []
    @Published private(set) var offer: LinkOffer?
    /// Unfinished things in the house, the latest first.
    @Published private(set) var unfinished: [MediaResult] = []
    @Published private(set) var favourites: Set<String> = []
    @Published private(set) var memory = SearchMemory()
    /// The row the arrow keys are on, and the one whose screens Return asks for.
    @Published var marked: String?
    @Published var asked: String?

    /// The episode each show and season goes on with.
    private(set) var next: [String: (item: MediaResult, label: String)] = [:]

    private struct Question: Equatable { let words: String; let scope: String? }
    private var question: Question?
    private var isComplete = false
    private var lookedAt: Date?

    private let client: SessionClient
    private let defaults: UserDefaults
    private var session: Session?

    init(client: SessionClient, defaults: UserDefaults = .standard) {
        self.client = client
        self.defaults = defaults
    }

    var results: [MediaResult] { sections.flatMap(\.items) }
    var everything: [MediaResult] { results + (elsewhere?.items ?? []) }
    private var words: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    /// A new question for the view to ask: other words, or another part of the library.
    var asking: String { text + "\n" + (scope?.key ?? "") }

    func sessionChanged(_ session: Session?) {
        self.session = session
        scope = nil
        text = ""
        clear()
        sending = nil
        scopes = []
        unfinished = []
        next = [:]
        favourites = []
        lookedAt = nil
        memory = session.flatMap { defaults.data(forKey: Self.key($0)) }.flatMap { try? JSONDecoder().decode(SearchMemory.self, from: $0) } ?? SearchMemory()
    }

    private static func key(_ session: Session) -> String { "media.search.\(session.account.householdId).\(session.account.username)" }

    private func remember(_ change: (inout SearchMemory) -> Void) {
        change(&memory)
        if let session { defaults.set(try? JSONEncoder().encode(memory), forKey: Self.key(session)) }
    }

    private func clear() {
        sections = []
        elsewhere = nil
        shelves = []
        question = nil
        isComplete = false
        answered = nil
        problem = nil
        offer = nil
        isSearching = false
        marked = nil
    }

    // MARK: Before any words

    /// The household's parts of the library, what is unfinished, and the favourites. Asked at most once a minute.
    func prepare() async {
        guard let session, lookedAt.map({ Date.now.timeIntervalSince($0) > 60 }) ?? true else { return }
        lookedAt = .now
        struct Config: Decodable { let searchScopes: [SearchScope]? }
        struct Unfinished: Decodable { let items: [Entry]; struct Entry: Decodable { let value: CarryOn?; init(from decoder: Decoder) { value = try? CarryOn(from: decoder) } } }
        async let config: Config? = try? client.request(session.server, "/api/v1/media/config", token: session.token)
        async let list: Unfinished? = try? client.request(session.server, "/api/v1/media/household/carry-on?limit=12", token: session.token)
        async let kept: Entries? = try? client.request(session.server, "/api/v1/media/household/favourites", token: session.token)
        let (parts, open, stars) = await (config, list, kept)
        guard self.session == session else { return }
        // What did not answer is asked for again next time.
        if parts == nil || open == nil { lookedAt = nil }
        if let found = parts?.searchScopes { scopes = found }
        if let open {
            let entries = open.items.compactMap(\.value)
            unfinished = Array(entries.filter { $0.finished != true }.sorted { $0.lastPlayed ?? "" > $1.lastPlayed ?? "" }.map(\.item).prefix(4))
            next = entries.reduce(into: [:]) { next, entry in
                guard entry.type == "episode" else { return }
                for parent in [entry.grandparentId, entry.parentId].compactMap({ $0 }) {
                    let id = "\(entry.item.source):\(parent)"
                    if next[id] == nil { next[id] = (entry.item, entry.label) }
                }
            }
        }
        if let stars { favourites = Set(stars.items.map(\.id)) }
    }

    private struct CarryOn: Decodable {
        let contentId: String
        let playContentId, title, thumbnail, type, parentTitle, grandparentTitle, byline, partTitle, lastPlayed, reason, parentId, grandparentId: String?
        let itemIndex, parentIndex: Int?
        let finished: Bool?
        let playhead: Double?

        var item: MediaResult {
            var item = MediaResult(id: playContentId ?? contentId, title: title ?? "Untitled")
            item.thumbnail = thumbnail
            item.type = type
            // One thing to go on with, whatever it is a part of.
            item.itemType = "leaf"
            // The row stands for one place, and its press starts there; a next episode at its beginning.
            item.startAt = reason == "next-episode" ? 0 : playhead.flatMap { $0 > 0 ? $0 : nil }
            item.line = [grandparentTitle ?? byline, partTitle ?? parentTitle].compactMap { $0 }.joined(separator: ". ")
            return item
        }
        var label: String {
            guard let parentIndex, let itemIndex else { return "Continue" }
            return "Continue S\(parentIndex)E\(itemIndex)"
        }
    }

    func search(_ recent: SearchMemory.Recent) {
        text = recent.text
        scope = scopes.all.first { $0.key == recent.scope }
    }
    func forget(_ recent: SearchMemory.Recent) { remember { $0.forget(recent) } }
    func forgetRecents() { remember { $0.forgetRecents() } }

    // MARK: Searching

    /// Results show as the station sends them, once it has said which rows lead.
    func search(again: Bool = false) async {
        let words = words
        let link = PastedLink.find(words)
        guard let session, words.count >= 2 else { clear(); return }
        let question = Question(words: words, scope: scope?.key)
        // Other words leave what was open. The same words, on another page of the app, do not.
        if question != self.question { shelves = [] }
        self.question = question
        // Coming back to a page asks nothing new.
        if !again, isComplete, words == answered, problem == nil { return }
        isComplete = false
        problem = nil
        elsewhere = nil
        switch sending {
        case .starting, .busy: break
        default: sending = nil
        }
        isSearching = true
        offer = nil
        if let link {
            let isOnlyLink = if case .video(_, isSure: false) = link { false } else { true }
            await look(at: link, question, session, isOnlyLink: isOnlyLink)
            guard isCurrent(question, session) else { return }
            if isOnlyLink {
                sections = []
                answered = words
                isSearching = false
                isComplete = true
                return
            }
        }
        let wanted = memory.wanted(for: words)
        do {
            let feed = try await read(words, scope, session, question) { [weak self] feed in
                let sections = feed.sections(wanted: wanted)
                if !sections.isEmpty { self?.sections = sections }
            }
            guard isCurrent(question, session) else { return }
            sections = feed.sections(wanted: wanted)
            if !feed.failed.isEmpty { problem = sections.isEmpty ? "Some libraries did not answer, so this may have been missed." : "Some libraries did not answer." }
        } catch {
            guard isCurrent(question, session) else { return }
            sections = []
            problem = ConnectionFailure.message(error)
        }
        answered = words
        if let scope, scope.key != scopes.first?.key, results.count <= 2, problem == nil { await lookElsewhere(words, scope, session, question) }
        guard isCurrent(question, session) else { return }
        isSearching = false
        isComplete = true
    }

    private func isCurrent(_ question: Question, _ session: Session) -> Bool {
        !Task.isCancelled && question.words == words && question.scope == scope?.key && session == self.session
    }

    private func read(_ words: String, _ scope: SearchScope?, _ session: Session, _ question: Question, onChange: (SearchFeed) -> Void) async throws -> SearchFeed {
        var query = URLComponents()
        query.queryItems = [.init(name: "text", value: words)]
        // A plus sign is a space to the station.
        var encoded = (query.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B")
        let extra = (scope ?? scopes.first)?.params ?? "take=50"
        if !extra.isEmpty { encoded += "&" + (extra.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "") }
        var feed = SearchFeed()
        do {
            for try await line in client.lines(session.server, "/api/v1/content/query/search/stream?\(encoded)", token: session.token) {
                guard isCurrent(question, session) else { return feed }
                guard let event = SearchEvent(line: line) else { continue }
                feed.take(event)
                onChange(feed)
                if feed.isDone { break }
            }
        } catch {
            // Part of an answer is still an answer. The rest is named as missing.
            if feed.results.isEmpty { throw error }
        }
        feed.end()
        return feed
    }

    private func lookElsewhere(_ words: String, _ scope: SearchScope, _ session: Session, _ question: Question) async {
        let shown = Set(results.map(\.id))
        guard let feed = try? await read(words, nil, session, question, onChange: { _ in }), isCurrent(question, session) else { return }
        let more = feed.sections(wanted: memory.wanted(for: words)).flatMap(\.items).filter { !shown.contains($0.id) }
        if !more.isEmpty { elsewhere = SearchSection(title: scopes.heading(for: more, outside: scope, found: shown.count), items: more) }
    }

    private func look(at link: PastedLink, _ question: Question, _ session: Session, isOnlyLink: Bool) async {
        if link == .unclearMeeting { problem = "Use one direct Zoom meeting or webinar link."; return }
        do {
            struct Reply: Decodable { let screens: [HouseholdScreen] }
            let house: Reply? = try? await client.request(session.server, "/api/v1/media/screens", token: session.token)
            let found = try await LinkDesk(client: client, session: session).offer(link, screens: house?.screens ?? [])
            guard isCurrent(question, session) else { return }
            offer = found
            if found == nil, isOnlyLink { problem = "Nothing here can play this link." }
        } catch {
            if isCurrent(question, session), isOnlyLink { problem = ConnectionFailure.message(error) }
        }
    }

    /// The arrow keys, through the rows in reading order.
    func mark(_ step: Int, within shown: [MediaResult]) {
        guard !shown.isEmpty else { return }
        let at = marked.flatMap { id in shown.firstIndex { $0.id == id } }
        marked = shown[min(max((at ?? (step > 0 ? -1 : shown.count)) + step, 0), shown.count - 1)].id
    }

    // MARK: Looking through

    static let page = 50

    /// Opens something that holds other things, from the results or from what is open.
    func open(_ item: MediaResult, from shelf: Shelf? = nil) async {
        if shelf == nil { chose(item) }
        let depth = shelf.flatMap { from in shelves.firstIndex { $0.id == from.id } }.map { $0 + 1 } ?? 0
        let opened = Shelf(item: item, source: item.id)
        shelves = shelves.prefix(depth) + [opened]
        await more(opened.id)
    }

    /// What somebody opens or plays is what they meant by their words.
    private func chose(_ item: MediaResult) {
        guard let answered, everything.contains(where: { $0.id == item.id }) else { return }
        remember { $0.remember(answered, in: scope); $0.pick(item.id, for: answered) }
    }

    func back() { if !shelves.isEmpty { shelves.removeLast() } }

    /// The first entries of what was opened, or the next ones.
    func more(_ id: Shelf.ID) async {
        guard let session, let shelf = shelves.first(where: { $0.id == id }), !shelf.isLoading, shelf.read == 0 || shelf.hasMore else { return }
        change(id) { $0.isLoading = true; $0.problem = nil }
        do {
            var source = shelf.source, found = try await list(source, after: shelf.read, session)
            if shelf.read == 0, shelf.item.kind == "show", found.total == 1, let only = found.items.first, only.isContainer {
                source = only.id
                found = try await list(source, after: 0, session)
            }
            guard self.session == session else { return }
            change(id) { shelf in
                shelf.source = source
                shelf.items += found.items.filter { one in !shelf.items.contains { $0.id == one.id } }
                shelf.read += found.read
                // A list that ends early has no more, whatever it said.
                shelf.total = found.read == 0 ? shelf.read : found.total ?? shelf.read
                shelf.isLoading = false
            }
        } catch {
            guard self.session == session else { return }
            change(id) { $0.isLoading = false; $0.problem = ConnectionFailure.message(error) }
        }
    }

    private func change(_ id: Shelf.ID, _ apply: (inout Shelf) -> Void) {
        if let index = shelves.firstIndex(where: { $0.id == id }) { apply(&shelves[index]) }
    }

    private func list(_ id: String, after: Int, _ session: Session) async throws -> Entries {
        let parts = id.split(separator: ":", maxSplits: 1).map { $0.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? "" }
        guard parts.count == 2 else { throw URLError(.badURL) }
        return try await client.request(session.server, "/api/v1/list/\(parts[0])/\(parts[1])/expand?take=\(Self.page)&skip=\(after)", token: session.token)
    }

    // MARK: Playing

    /// The place to start at, as the Media app sends it: the screen then keeps to it.
    private struct Start: Encodable {
        struct Item: Encodable { let contentId, title: String; let seconds: Double; let resume = false }
        let kind = "playNow"
        let operationId: String
        let tappedAt: Int
        let item: Item

        init?(_ item: MediaResult, _ operation: String) {
            guard let place = item.startAt else { return nil }
            operationId = operation
            tappedAt = Int(Date.now.timeIntervalSince1970 * 1000)
            self.item = Item(contentId: item.id, title: item.title, seconds: place)
        }
        var query: URLQueryItem? {
            guard let data = try? JSONEncoder().encode(self) else { return nil }
            return .init(name: "itemAction", value: String(decoding: data, as: UTF8.self))
        }
    }

    /// One press starts it once. A screen in use is not taken over until the person says so.
    func play(_ item: MediaResult, on screen: HouseholdScreen, replacing: Bool = false, shuffled: Bool = false) async {
        guard let session, let path = HouseholdScreens.path(screen, "load") else { return }
        if case .starting = sending { return }
        if !replacing { chose(item) }
        struct Reply: Decodable { let ok: Bool? }
        sending = .starting(screen: screen.title)
        let operation = UUID().uuidString
        var query = URLComponents()
        query.queryItems = [.init(name: "play", value: item.id), .init(name: "dispatchId", value: operation),
                            .init(name: "deferredRetry", value: "0"), .init(name: "ifBusy", value: "ask")]
            + (replacing ? [.init(name: "replaceOk", value: "1")] : []) + (shuffled ? [.init(name: "shuffle", value: "1")] : [])
            + (shuffled ? [] : [Start(item, operation)?.query].compactMap { $0 })
        let encoded = (query.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B")
        do {
            let reply: Reply = try await client.request(session.server, "\(path)?\(encoded)", token: session.token, timeout: 75)
            guard self.session == session else { return }
            if reply.ok == false {
                sending = .failed("\(screen.title) did not start it.")
            } else {
                // The search is done, and the screens that are playing show again.
                sending = .started(screen: screen.title)
                text = ""
                clear()
            }
            Diagnostics.app.notice("remote.play", ["ok": reply.ok == false ? "false" : "true"])
        } catch {
            guard self.session == session else { return }
            switch (error as? APIError)?.status {
            case 409 where !replacing: sending = .busy(item, screen, shuffled: shuffled)
            case .some: sending = .failed("\(screen.title) did not start it.")
            // A screen that was off can take longer to wake than one request waits.
            case nil where (error as? URLError)?.code == .timedOut: sending = .failed("\(screen.title) is taking a while. It may still start.")
            case nil: sending = .failed(ConnectionFailure.message(error))
            }
            Diagnostics.app.error("remote.play_failed", ["reason": Diagnostics.failure(error)])
        }
    }

    /// Whether it opens on this Mac: something to read, in an app that has the reader.
    func readsHere(_ item: MediaResult) -> Bool { item.isReadable && ThisScreen.read != nil }

    /// Opens it full screen on this Mac's reading monitor. The panel closes, and the search is still there afterwards.
    func readHere(_ item: MediaResult) {
        guard readsHere(item), let read = ThisScreen.read else { return }
        chose(item)
        guard read(item.id) else { sending = .failed("This Mac has no display to read on."); return }
        sending = nil
        Panel.close()
    }

    /// Puts it in the queue of a screen that is playing: next, or at the end. The search stays, to add more.
    func enqueue(_ item: MediaResult, next: Bool, on screen: HouseholdScreen) async {
        struct Command: Encodable { let contentId: String; let commandId = UUID().uuidString }
        if case .starting = sending { return }
        chose(item)
        let word = next ? "add-up-next" : "add"
        let failure = await write(HouseholdScreens.path(screen, "session/queue/" + word), "POST", Command(contentId: item.id), as: "queue-" + word)
        sending = failure == nil ? .done(next ? "\(item.title) plays next on \(screen.title)" : "Added to the queue on \(screen.title)")
            : .failed("\(screen.title) did not add it.")
    }

    func setFavourite(_ item: MediaResult, _ isOne: Bool) async {
        struct Command: Encodable { let id, kind, title: String; let thumbnail, type: String? }
        let path = "/api/v1/media/household/favourites"
        let command = Command(id: item.id, kind: item.isContainer ? "collection" : "item", title: item.title, thumbnail: item.thumbnail, type: item.type ?? item.metadata?.type)
        var allowed = CharacterSet.urlQueryAllowed
        allowed.remove(charactersIn: "&+=?")
        let failure = isOne ? await write(path, "POST", command, as: "favourite")
            : await write("\(path)?id=\(item.id.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")", "DELETE", Optional<Command>.none, as: "unfavourite")
        if let failure { sending = .failed(ConnectionFailure.message(failure)); return }
        if isOne { favourites.insert(item.id) } else { favourites.remove(item.id) }
        sending = .done(isOne ? "Added to favourites" : "Removed from favourites")
    }

    func setWatched(_ item: MediaResult, _ isWatched: Bool) async {
        struct Command: Encodable { let contentId: String; let watched: Bool }
        let failure = await write("/api/v1/media/household/watched", "POST", Command(contentId: item.id, watched: isWatched), as: "watched")
        sending = failure.map { .failed(ConnectionFailure.message($0)) } ?? .done(isWatched ? "Marked watched" : "Marked unwatched")
        lookedAt = nil
    }

    private struct Accepted: Decodable {}
    private func write(_ path: String?, _ method: String, _ command: (some Encodable)?, as word: String) async -> Error? {
        guard let session, let path else { return URLError(.badURL) }
        do {
            let _: Accepted = try await client.request(session.server, path, method: method, token: session.token,
                                                    body: try command.map { try JSONEncoder().encode($0) }, contentType: "application/json")
            Diagnostics.app.notice("search.action", ["action": word])
            return nil
        } catch {
            Diagnostics.app.error("search.action_failed", ["action": word, "reason": Diagnostics.failure(error)])
            return error
        }
    }

    func open(_ offer: LinkOffer, on target: LinkOffer.Target) async {
        guard let session else { return }
        if case .starting = sending { return }
        sending = .starting(screen: target.name)
        do {
            let (isDone, words) = try await LinkDesk(client: client, session: session).open(offer.link, on: target)
            guard self.session == session else { return }
            if isDone { text = ""; clear() }
            sending = isDone ? .done(words) : .failed(words)
        } catch {
            guard self.session == session else { return }
            sending = .failed("\(target.name) did not start this. Check that screen, then try again.")
        }
    }

    func dismiss() { sending = nil }
}
