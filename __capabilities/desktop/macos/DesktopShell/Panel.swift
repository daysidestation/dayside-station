import Foundation

/// The menu bar panel, for a feature that has no window of its own.
@MainActor package enum Panel {
    /// The panel floats above every other window, so a question from macOS would open behind it where nobody can
    /// answer. Close it before anything that makes macOS ask.
    package static var close: () -> Void = {}
    /// Opens the full view at a page.
    package static var open: (_ page: String) -> Void = { _ in }
}

/// This Mac as the household lists it, when it is one of its screens.
@MainActor package enum ThisScreen {
    package static var id: String?
    /// Opens a document on this Mac's reading monitor. Nil while it takes none. False when there is nowhere to show it.
    package static var read: ((_ contentId: String) -> Bool)?
    /// The station, and a session there as this screen. Nil when this Mac is not paired. It is never a person's.
    /// The same for a station nobody signed in to here, to ask it whose Mac this is.
    package static var owner: (_ server: URL) async throws -> (id: String, credential: String)? = { _ in nil }
    package static var signIn: () async throws -> (server: URL, credential: String)? = { nil }
}
