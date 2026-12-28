import Foundation

/// One line of the station's search: a source's results, the rows that lead, or the end.
struct SearchEvent: Decodable {
    let event: String
    let source, message: String?
    let sources, pending, groups: [String]?
    let items: [MediaResult]
    /// Whether the station will say which rows lead.
    let sendsTop: Bool

    private enum CodingKeys: CodingKey { case event, source, message, sources, pending, groups, top }
    init(from decoder: Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        event = try box.decode(String.self, forKey: .event)
        source = try? box.decodeIfPresent(String.self, forKey: .source)
        message = try? box.decodeIfPresent(String.self, forKey: .message)
        sources = try? box.decodeIfPresent([String].self, forKey: .sources)
        pending = try? box.decodeIfPresent([String].self, forKey: .pending)
        groups = try? box.decodeIfPresent([String].self, forKey: .groups)
        sendsTop = (try? box.decodeIfPresent(Bool.self, forKey: .top)) ?? false
        items = (try? Entries(from: decoder))?.items ?? []
    }

    /// Nil for a line that is not an event, such as the empty one between two.
    init?(line: String) {
        guard line.hasPrefix("data:"), let read = try? JSONDecoder().decode(Self.self, from: Data(line.dropFirst(5).utf8)) else { return nil }
        self = read
    }
}

struct SearchSection: Identifiable, Equatable {
    /// Empty when there is nothing to tell apart.
    let title: String
    var items: [MediaResult]
    var id: String { title }
}

/// What a search has found so far. The station decides the order; this puts the pieces together as they arrive.
struct SearchFeed {
    static let top = "Top results"
    private(set) var results: [MediaResult] = []
    private(set) var failed: [String] = []
    private(set) var isDone = false
    private var top: [MediaResult]?
    private var groups: [String] = []
    private var awaitsTop = false
    private var pending: Set<String> = []

    mutating func take(_ event: SearchEvent) {
        if let still = event.pending ?? event.sources { pending = Set(still) }
        switch event.event {
        case "pending": awaitsTop = event.sendsTop
        case "results": merge(event.items)
        case "top": if top == nil { top = event.items; groups = event.groups ?? [] }
        case "source_error": if let source = event.source, !failed.contains(source) { failed.append(source) }
        case "complete": isDone = true; pending = []
        case "error": end()
        default: break
        }
    }

    /// The answer stopped. Sources that had not answered by then did not.
    mutating func end() {
        guard !isDone else { return }
        failed += pending.subtracting(failed).sorted()
        pending = []
        isDone = true
    }

    private mutating func merge(_ found: [MediaResult]) {
        for item in found {
            if let at = results.firstIndex(where: { $0.id == item.id }) {
                if item.score ?? 0 > results[at].score ?? 0 { results[at] = item }
            } else if let twin = twin(of: item) {
                // The same audiobook from both libraries shows once, as Plex has it.
                if item.source == "plex" { results[twin] = item }
            } else {
                results.append(item)
            }
        }
        // Equal scores keep the order they came in.
        results = results.enumerated().sorted { ($1.element.score ?? 0, $0.offset) < ($0.element.score ?? 0, $1.offset) }.map(\.element)
    }

    private func twin(of item: MediaResult) -> Int? {
        let other = item.source == "plex" ? "abs" : item.source == "abs" ? "plex" : nil
        return other.flatMap { other in
            results.firstIndex { $0.source == other && $0.title.lowercased() == item.title.lowercased() && $0.mediaType == item.mediaType }
        }
    }

    /// The rows that lead, then the rest under a heading per kind. `wanted` holds what this person chose for these
    /// words before, which leads. Empty while the leading rows are on their way, so nothing drawn has to move.
    func sections(wanted: [String: Double] = [:]) -> [SearchSection] {
        if awaitsTop, top == nil, !isDone { return [] }
        let all = ((top ?? []) + results).once
        let lead = Set((top ?? []).map(\.id))
        let chosen = all.filter { wanted[$0.id] != nil }.sorted { wanted[$0.id]! > wanted[$1.id]! }
        let others = all.filter { wanted[$0.id] == nil }
        guard top != nil else { return all.isEmpty ? [] : [SearchSection(title: "", items: chosen + others)] }
        var sections = [SearchSection(title: Self.top, items: chosen + others.filter { lead.contains($0.id) })]
        let rest = others.filter { !lead.contains($0.id) }
        let named = rest.map { $0.group ?? "More" }
        // A kind that came after the order was sent goes last.
        for title in (groups + named).reduce(into: [String](), { if !$0.contains($1) { $0.append($1) } }) {
            sections.append(SearchSection(title: title, items: rest.filter { ($0.group ?? "More") == title }))
        }
        return sections.filter { !$0.items.isEmpty }
    }
}

/// A part of the library to search in, as the household set it up: "Music", with "Hymns" inside it.
struct SearchScope: Decodable, Identifiable, Equatable {
    let key, label: String
    let params: String?
    let children: [SearchScope]?
    var id: String { key }

    /// The parts inside it that are not simply all of it again.
    var parts: [SearchScope] { (children ?? []).filter { $0.params != params || params == nil } }

    /// How closely this names where an item is. Nil when the item is not in it, or it names no place.
    func fit(_ item: MediaResult) -> Int? {
        var rank = 0
        for pair in (params ?? "").split(separator: "&") {
            let parts = pair.split(separator: "=", maxSplits: 1).map(String.init)
            guard parts.count == 2 else { continue }
            let values = parts[1].lowercased().split(separator: ",").map(String.init)
            switch parts[0] {
            case "source": guard values.contains(item.source.lowercased()) else { return nil }
            case "plex.libraryId": guard let library = item.metadata?.librarySectionID, values.contains(library) else { return nil }
            case "mediaType": guard let type = item.mediaType, values.contains(type) else { return nil }
            default: continue
            }
            rank += 1
        }
        return rank == 0 ? nil : rank
    }
}

extension [SearchScope] {
    var all: [SearchScope] { flatMap { [$0] + ($0.children ?? []) } }

    /// "Not in Music. Found in Movies": where the same words did find something.
    func heading(for items: [MediaResult], outside scope: SearchScope, found: Int) -> String {
        let named = items.compactMap { item in
            all.filter { $0.key != scope.key }.compactMap { one in one.fit(item).map { (one.label, $0) } }.max { $0.1 < $1.1 }?.0
                ?? item.metadata?.librarySectionTitle
        }.reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }
        let places = named.isEmpty ? ["other places"] : named
        let list = places.prefix(3).formatted(.list(type: .and).locale(Locale(identifier: "en_US")))
        return found > 0 ? "Also found in \(list)" : "Not in \(scope.label). Found in \(list)"
    }
}
