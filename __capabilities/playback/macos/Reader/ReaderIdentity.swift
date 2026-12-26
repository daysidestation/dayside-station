import Foundation

/// The Mac as one screen of the household: an ID that stays the same across launches and
/// rebuilds, and the name it was first given. Renaming happens on the station, like any screen.
struct ReaderIdentity: Equatable {
    /// The part a station page keeps as its own browser identity.
    let token: String
    let name: String
    /// The screen ID the station knows this Mac by.
    var id: String { "browser:" + token }

    /// Reads the saved identity for this build profile, or makes and saves one.
    static func load(defaults: UserDefaults, profile: String, computerName: String,
                     makeID: () -> String = { String(UUID().uuidString.lowercased().filter { $0 != "-" }.prefix(16)) }
    ) -> ReaderIdentity {
        let tokenKey = "reader.screen-id." + profile
        let nameKey = "reader.screen-name." + profile
        if let token = defaults.string(forKey: tokenKey), let name = defaults.string(forKey: nameKey) {
            return ReaderIdentity(token: token, name: name)
        }
        let trimmed = computerName.trimmingCharacters(in: .whitespacesAndNewlines)
        let identity = ReaderIdentity(token: makeID(), name: trimmed.isEmpty ? "Mac" : String(trimmed.prefix(48)))
        defaults.set(identity.token, forKey: tokenKey)
        defaults.set(identity.name, forKey: nameKey)
        return identity
    }
}
