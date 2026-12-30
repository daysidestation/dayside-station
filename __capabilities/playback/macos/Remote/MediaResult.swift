import DesktopCore
import Foundation

/// Something the household can play or look through, as search or a list gives it.
/// A field that is missing or odd is left out, and the rest still counts.
struct MediaResult: Decodable, Identifiable, Equatable {
    struct Metadata: Decodable, Equatable {
        var type, artist, album, parentTitle, grandparentTitle, librarySectionTitle, textKind, librarySectionID, fileFormat: String?
        var childCount: Int?

        private enum CodingKeys: CodingKey { case type, artist, album, parentTitle, grandparentTitle, librarySectionTitle, textKind, librarySectionID, fileFormat, childCount }
        init(from decoder: Decoder) throws {
            let box = try decoder.container(keyedBy: CodingKeys.self)
            func text(_ key: CodingKeys) -> String? { try? box.decodeIfPresent(String.self, forKey: key) }
            type = text(.type); artist = text(.artist); album = text(.album); parentTitle = text(.parentTitle)
            grandparentTitle = text(.grandparentTitle); librarySectionTitle = text(.librarySectionTitle); textKind = text(.textKind)
            fileFormat = text(.fileFormat)
            // A number from some sources, words from others.
            librarySectionID = text(.librarySectionID) ?? (try? box.decodeIfPresent(Int.self, forKey: .librarySectionID)).map(String.init)
            childCount = try? box.decodeIfPresent(Int.self, forKey: .childCount)
        }
    }
    let id: String
    let title: String
    var type, itemType, subtitle, thumbnail, artist, mediaType: String?
    var metadata: Metadata?
    var duration, score: Double?
    var itemIndex, year, childCount: Int?
    /// The heading it goes under, and what it says it is, in the station's words.
    var group, line: String?
    /// Where to start, in seconds. Nil leaves it to the screen.
    var startAt: Double?

    init(id: String, title: String) { self.id = id; self.title = title }

    private enum CodingKeys: CodingKey {
        case id, title, type, itemType, subtitle, thumbnail, artist, mediaType, metadata, duration, score, itemIndex, year, childCount, group, line
    }
    init(from decoder: Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        func text(_ key: CodingKeys) -> String? { try? box.decodeIfPresent(String.self, forKey: key) }
        func whole(_ key: CodingKeys) -> Int? { try? box.decodeIfPresent(Int.self, forKey: key) }
        id = try box.decode(String.self, forKey: .id)
        title = text(.title) ?? id
        type = text(.type); itemType = text(.itemType); subtitle = text(.subtitle); thumbnail = text(.thumbnail)
        artist = text(.artist); mediaType = text(.mediaType); group = text(.group); line = text(.line)
        metadata = try? box.decodeIfPresent(Metadata.self, forKey: .metadata)
        duration = try? box.decodeIfPresent(Double.self, forKey: .duration)
        score = try? box.decodeIfPresent(Double.self, forKey: .score)
        itemIndex = whole(.itemIndex); year = whole(.year); childCount = whole(.childCount)
    }

    var source: String { String(id.prefix { $0 != ":" }) }

    /// The household's own lists are named by where they come from.
    var kind: String? {
        let said = metadata?.type ?? type
        return switch source {
        case "query", "menu", "program", "watchlist": source
        case "abs": said == "author" || said == "ebook" ? said : "book"
        default: metadata?.textKind ?? said
        }
    }

    /// Holds other things. It opens, where anything else is played.
    var isContainer: Bool {
        switch source {
        // A list inside a list says it is a single thing, and still opens. A saved query has no list to show until it plays.
        case "menu", "program", "watchlist": true
        case "query": false
        default: itemType.map { $0 == "container" } ?? ["show", "season", "album", "artist", "playlist", "collection"].contains(kind)
        }
    }

    /// A magazine, comic or book that opens in the reader.
    var isReadable: Bool { medium == .document && !isContainer && closedFile == nil }
    /// The kind of file of an ebook that nothing here can open.
    var closedFile: String? {
        guard kind == "ebook", let file = metadata?.fileFormat?.lowercased(), !["epub", "pdf"].contains(file) else { return nil }
        return file.uppercased()
    }

    enum Shape { case poster, square, wide }
    var shape: Shape {
        switch kind {
        case "movie", "show", "season", "collection", "issue", "ebook": .poster
        case "series" where medium == .document: .poster
        case "episode", "video": .wide
        default: .square
        }
    }

    var isMusic: Bool { ["album", "artist", "playlist"].contains(kind) }

    /// What a screen needs to play it: a speaker takes sound only. Nil when nothing says.
    enum Medium: String { case video, audio, document }
    var medium: Medium? {
        if let mediaType {
            if mediaType.hasSuffix("video") { return .video }
            if mediaType.hasSuffix("audio") { return .audio }
            if mediaType == "document" { return .document }
        }
        return switch kind {
        case "movie", "episode", "show", "season", "video", "clip": .video
        case "track", "album", "artist", "book", "audiobook": .audio
        default: nil
        }
    }

    var symbol: String {
        switch kind {
        case "movie", "video": "film"
        case "show", "season", "episode": "tv"
        case "album", "artist", "track", "playlist", "hymn": "music.note"
        case "collection", "genre": "square.stack"
        case "query", "menu", "program", "watchlist": "list.bullet"
        case "photo", "image": "photo"
        case "game": "gamecontroller"
        case "author": "person"
        default: "book"
        }
    }

    private static let kinds = [
        "movie": "Movie", "show": "Show", "season": "Season", "episode": "Episode", "album": "Album", "artist": "Artist", "track": "Track",
        "playlist": "Playlist", "collection": "Collection", "genre": "Genre", "chapter": "Chapter", "talk": "Talk", "hymn": "Hymn", "poem": "Poem",
        "scripture": "Scripture", "audiobook": "Audiobook", "video": "Video", "book": "Book", "author": "Author", "ebook": "Ebook", "issue": "Issue", "query": "Saved query",
        "menu": "Menu", "program": "Program", "watchlist": "Watchlist", "photo": "Photo", "image": "Photo", "game": "Game",
    ]

    /// "Show", "Album. The Beatles", "Program. 8 items": what it is and whose, never a source's own ID.
    var detail: String {
        // A track is told from its namesakes by its artist and album, which the station's line leaves out.
        if let line, kind != "track" { return line.replacingOccurrences(of: " · ", with: ". ") }
        let from = metadata?.artist ?? metadata?.grandparentTitle ?? metadata?.parentTitle ?? subtitle
        let held = isContainer ? (childCount ?? metadata?.childCount).flatMap { $0 > 0 ? Self.count($0, of: "item") : nil } : nil
        return [kind.flatMap { Self.kinds[$0] }, from ?? held, kind == "track" ? metadata?.album ?? metadata?.parentTitle : nil]
            .compactMap { $0 }.reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }.joined(separator: ". ")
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

    /// Films, books and albums the library holds twice are one row. Episodes and tracks that share a name are different things.
    fileprivate var edition: String? {
        guard ["movie", "book", "audiobook", "album"].contains(kind) else { return nil }
        let above = metadata?.grandparentTitle ?? metadata?.parentTitle ?? metadata?.artist ?? artist ?? ""
        return [kind ?? "", title, above, year.map(String.init) ?? ""].joined(separator: "|").lowercased()
    }
}

extension [MediaResult] {
    /// Each thing once: by ID, and by edition.
    var once: [MediaResult] {
        var ids = Set<String>(), editions = Set<String>()
        return filter { ids.insert($0.id).inserted && ($0.edition.map { editions.insert($0).inserted } ?? true) }
    }
}

/// One entry the app cannot read leaves the rest of its list in place.
struct Entries: Decodable {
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
