import DesktopCore
import Foundation

/// Something the household can play or look through, as search or a list gives it.
struct MediaResult: Decodable, Identifiable, Equatable {
    struct Metadata: Decodable, Equatable {
        let type, artist, parentTitle, grandparentTitle: String?
    }
    let id: String
    let title: String
    let type, itemType, subtitle, thumbnail, artist: String?
    let metadata: Metadata?
    let duration: Double?
    let itemIndex, year, childCount: Int?

    var kind: String? { metadata?.type ?? type }

    /// Holds other things. It opens, where anything else is played.
    var isContainer: Bool { itemType.map { $0 == "container" } ?? ["show", "season", "album", "artist", "playlist", "collection"].contains(kind) }

    enum Shape { case poster, square, wide }
    var shape: Shape {
        switch kind {
        case "movie", "show", "season", "collection": .poster
        case "episode", "video": .wide
        default: .square
        }
    }

    var isMusic: Bool { ["album", "artist", "playlist"].contains(kind) }

    var symbol: String {
        switch kind {
        case "movie", "video": "film"
        case "show", "season", "episode": "tv"
        case "album", "artist", "track", "playlist", "hymn": "music.note"
        case "collection": "square.stack"
        default: "book"
        }
    }

    /// "Show", "Album. The Beatles": what it is and whose, never a source's own ID.
    var detail: String {
        let kinds = ["movie": "Movie", "show": "Show", "season": "Season", "episode": "Episode", "album": "Album", "artist": "Artist",
                     "track": "Track", "playlist": "Playlist", "collection": "Collection", "chapter": "Chapter", "talk": "Talk",
                     "hymn": "Hymn", "poem": "Poem", "scripture": "Scripture", "audiobook": "Audiobook", "video": "Video", "book": "Book"]
        let name = (metadata?.type).flatMap { kinds[$0] } ?? type.flatMap { kinds[$0] }
        let from = metadata?.artist ?? metadata?.grandparentTitle ?? metadata?.parentTitle ?? subtitle
        return [name, from].compactMap { $0 }.joined(separator: ". ")
    }

    /// One fact, for a list whose heading already says what it is and whose.
    var fact: String? {
        if let count = childCount, count > 0, isContainer { return Self.count(count, of: kind == "season" ? "episode" : kind == "show" ? "season" : "item") }
        if let duration, duration > 0 {
            let minutes = Int((duration / 60).rounded())
            return kind == "track" || minutes < 1 ? PlaceBar.clock(duration) : minutes < 60 ? "\(minutes) min" : "\(minutes / 60) hr \(minutes % 60) min"
        }
        return year.map(String.init)
    }

    static func count(_ number: Int, of unit: String) -> String { "\(number) \(unit)\(number == 1 ? "" : "s")" }
}

/// One entry the app cannot read leaves the rest of its list in place.
private struct Entries: Decodable {
    private struct Entry: Decodable { let item: MediaResult?; init(from decoder: Decoder) { item = try? MediaResult(from: decoder) } }
    let items: [MediaResult]
    let total: Int?
    let read: Int
    private enum CodingKeys: CodingKey { case items, total }
    init(from decoder: Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self), all = try box.decode([Entry].self, forKey: .items)
        items = all.compactMap(\.item)
        read = all.count
        total = try? box.decodeIfPresent(Int.self, forKey: .total)
    }
}

/// Something opened to look through: a collection, a show, an album.
struct Shelf: Identifiable, Equatable {
    let id = UUID()
    let item: MediaResult
    /// Whose list it is: a show with one season goes straight to its episodes.
    var source: String
    var items: [MediaResult] = []
    /// How many entries were asked for so far, and how many there are.
    var read = 0
    var total: Int?
    var isLoading = false
    var problem: String?
    var hasMore: Bool { read > 0 && read < total ?? 0 }
}

/// Finds media and starts it on a household screen. Nothing plays on this Mac.
@MainActor final class MediaSearch: ObservableObject {
    enum Sending: Equatable {
        case starting(screen: String)
        case started(screen: String)
        /// The screen is showing something else, and the person chooses.
        case busy(MediaResult, HouseholdScreen, shuffled: Bool)
        case failed(String)
    }

    @Published var text = ""
    @Published private(set) var results: [MediaResult] = []
    /// The words the results answer.
    @Published private(set) var answered: String?
    @Published private(set) var problem: String?
    @Published private(set) var sending: Sending?
    @Published private(set) var isSearching = false
    /// What is open, the innermost last. Empty while the results show.
    @Published private(set) var shelves: [Shelf] = []
    private var asked: String?

    private let client: SessionClient
    private var session: Session?

    init(client: SessionClient) { self.client = client }

    func sessionChanged(_ session: Session?) {
        self.session = session
        text = ""
        clear()
        sending = nil
    }

    private func clear() {
        results = []
        shelves = []
        asked = nil
        answered = nil
        problem = nil
        isSearching = false
    }

    private var words: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// Plex and the texts are asked apart, so the quicker one shows first.
    func search(again: Bool = false) async {
        let words = words
        guard let session, words.count >= 2 else { clear(); return }
        // Other words leave what was open. The same words, on another page of the app, do not.
        if words != asked { shelves = [] }
        asked = words
        // Coming back to a page asks nothing new.
        if !again, words == answered, problem == nil { return }
        problem = nil
        switch sending {
        case .starting, .busy: break
        default: sending = nil
        }
        isSearching = true
        async let texts = find(words, "readalong,singalong,local", session)
        var failure: Error?
        do {
            let found = try await find(words, "plex", session)
            guard isCurrent(words, session) else { return }
            results = found
        } catch { failure = error }
        let more = (try? await texts) ?? []
        guard isCurrent(words, session) else { return }
        if failure != nil { results = [] }
        results += more.filter { one in !results.contains { $0.id == one.id } }
        answered = words
        isSearching = false
        if let failure {
            problem = results.isEmpty ? ConnectionFailure.message(failure) : "Movies, shows and music could not be searched."
        }
    }

    private func isCurrent(_ words: String, _ session: Session) -> Bool {
        !Task.isCancelled && words == self.words && session == self.session
    }

    private func find(_ words: String, _ sources: String, _ session: Session) async throws -> [MediaResult] {
        var query = URLComponents()
        query.queryItems = [.init(name: "text", value: words), .init(name: "take", value: "20"), .init(name: "source", value: sources)]
        // A plus sign is a space to the station.
        let encoded = (query.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B")
        let reply: Entries = try await client.request(session.server, "/api/v1/content/query/search?\(encoded)", token: session.token)
        return reply.items
    }

    // MARK: Looking through

    static let page = 50

    /// Opens something that holds other things, from the results or from what is open.
    func open(_ item: MediaResult, from shelf: Shelf? = nil) async {
        let depth = shelf.flatMap { from in shelves.firstIndex { $0.id == from.id } }.map { $0 + 1 } ?? 0
        let opened = Shelf(item: item, source: item.id)
        shelves = shelves.prefix(depth) + [opened]
        await more(opened.id)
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

    /// One press starts it once. A screen in use is not taken over until the person says so.
    func play(_ item: MediaResult, on screen: HouseholdScreen, replacing: Bool = false, shuffled: Bool = false) async {
        guard let session, let path = HouseholdScreens.path(screen, "load") else { return }
        if case .starting = sending { return }
        struct Reply: Decodable { let ok: Bool? }
        sending = .starting(screen: screen.title)
        var query = URLComponents()
        query.queryItems = [.init(name: "play", value: item.id), .init(name: "dispatchId", value: UUID().uuidString),
                            .init(name: "deferredRetry", value: "0"), .init(name: "ifBusy", value: "ask")]
            + (replacing ? [.init(name: "replaceOk", value: "1")] : []) + (shuffled ? [.init(name: "shuffle", value: "1")] : [])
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

    func dismiss() { sending = nil }
}
