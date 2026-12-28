import Foundation

/// What this Mac remembers of one person's searches: the words they acted on, and what they chose for them.
/// Typing and looking are never kept.
struct SearchMemory: Codable, Equatable {
    struct Recent: Codable, Equatable, Identifiable {
        let text: String
        let scope, label: String?
        var id: String { text.lowercased() }
    }
    struct Pick: Codable, Equatable { let id: String; var count: Double; var at: Date }

    private(set) var recents: [Recent] = []
    private(set) var picks: [String: [Pick]] = [:]

    mutating func remember(_ text: String, in scope: SearchScope?) {
        let entry = Recent(text: text, scope: scope?.key, label: scope?.label)
        recents = Array(([entry] + recents.filter { $0.id != entry.id }).prefix(20))
    }
    mutating func forget(_ recent: Recent) { recents.removeAll { $0.id == recent.id } }
    mutating func forgetRecents() { recents = [] }

    /// Case, accents and punctuation do not make other words.
    static func key(_ words: String) -> String {
        words.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
            .components(separatedBy: .alphanumerics.inverted).filter { !$0.isEmpty }.joined(separator: " ")
    }

    /// A choice fades by half every 30 days.
    private static func weight(_ pick: Pick, _ now: Date) -> Double {
        pick.count * pow(0.5, max(0, now.timeIntervalSince(pick.at)) / (30 * 86400))
    }

    mutating func pick(_ id: String, for words: String, now: Date = .now) {
        let key = Self.key(words)
        guard key.count >= 2 else { return }
        var kept = picks[key] ?? []
        let count = kept.first { $0.id == id }?.count ?? 0
        kept = [Pick(id: id, count: count + 1, at: now)] + kept.filter { $0.id != id }
        picks[key] = Array(kept.sorted { Self.weight($0, now) > Self.weight($1, now) }.prefix(6))
        if picks.count > 200, let oldest = picks.min(by: { ($0.value.map(\.at).max() ?? now) < ($1.value.map(\.at).max() ?? now) })?.key { picks[oldest] = nil }
    }

    /// How much each thing is wanted for these words. Words still being typed count for less.
    func wanted(for words: String, now: Date = .now) -> [String: Double] {
        let key = Self.key(words)
        guard key.count >= 2 else { return [:] }
        var scores: [String: Double] = [:]
        for (stored, items) in picks {
            let share = stored == key ? 1 : key.count >= 3 && stored.hasPrefix(key) ? 0.6 : stored.count >= 3 && key.hasPrefix(stored) ? 0.5 : 0
            if share > 0 { for item in items { scores[item.id, default: 0] += share * Self.weight(item, now) } }
        }
        return scores
    }
}
