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
}
