import DesktopCore
import Foundation

/// Something the household can play, as search finds it.
struct MediaResult: Decodable, Identifiable, Equatable {
    struct Metadata: Decodable, Equatable {
        let type: String?
        let artist: String?
        let parentTitle: String?
        let grandparentTitle: String?
    }
    let id: String
    let title: String
    let type: String?
    let subtitle: String?
    let metadata: Metadata?

    var symbol: String {
        switch metadata?.type ?? type {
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
                     "hymn": "Hymn", "poem": "Poem", "scripture": "Scripture", "audiobook": "Audiobook", "video": "Video"]
        let kind = (metadata?.type).flatMap { kinds[$0] } ?? type.flatMap { kinds[$0] }
        let from = metadata?.artist ?? metadata?.grandparentTitle ?? metadata?.parentTitle ?? subtitle
        return [kind, from].compactMap { $0 }.joined(separator: ". ")
    }
}

/// Finds media and starts it on a household screen. Nothing plays on this Mac.
@MainActor final class MediaSearch: ObservableObject {
    enum Sending: Equatable {
        case starting(screen: String)
        case started(screen: String)
        /// The screen is showing something else, and the person chooses.
        case busy(MediaResult, HouseholdScreen)
        case failed(String)
    }

    @Published var text = ""
    @Published private(set) var results: [MediaResult] = []
    /// The words the results answer.
    @Published private(set) var answered: String?
    @Published private(set) var problem: String?
    @Published private(set) var sending: Sending?
    @Published private(set) var isSearching = false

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
        answered = nil
        problem = nil
        isSearching = false
    }

    private var words: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// Plex and the texts are asked apart, so the quicker one shows first.
    func search(again: Bool = false) async {
        let words = words
        guard let session, words.count >= 2 else { clear(); return }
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
        struct Reply: Decodable { let items: [MediaResult] }
        var query = URLComponents()
        query.queryItems = [.init(name: "text", value: words), .init(name: "take", value: "20"), .init(name: "source", value: sources)]
        // A plus sign is a space to the station.
        let encoded = (query.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B")
        let reply: Reply = try await client.request(session.server, "/api/v1/content/query/search?\(encoded)", token: session.token)
        return reply.items
    }

    /// One press starts it once. A screen in use is not taken over until the person says so.
    func play(_ item: MediaResult, on screen: HouseholdScreen, replacing: Bool = false) async {
        guard let session, let path = HouseholdScreens.path(screen, "load") else { return }
        if case .starting = sending { return }
        struct Reply: Decodable { let ok: Bool? }
        sending = .starting(screen: screen.title)
        var query = URLComponents()
        query.queryItems = [.init(name: "play", value: item.id), .init(name: "dispatchId", value: UUID().uuidString),
                            .init(name: "deferredRetry", value: "0"), .init(name: "ifBusy", value: "ask")]
            + (replacing ? [.init(name: "replaceOk", value: "1")] : [])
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
            case 409 where !replacing: sending = .busy(item, screen)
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
