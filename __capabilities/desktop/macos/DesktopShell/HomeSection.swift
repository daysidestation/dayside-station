import SwiftUI

/// A row a feature adds above the popover's own Home sections. A section with nothing to show draws nothing.
@MainActor package enum HomeSection {
    package struct Item: Identifiable {
        package let id: String
        /// Its name in "Show First on This Screen". A section without one is not offered there.
        package let title: String?
        package let usesCamera: Bool
        /// Told whether it leads, so it can show more of itself.
        package let view: (_ leads: Bool) -> AnyView
    }

    package private(set) static var items: [Item] = []

    /// Rails under Home's own footer, for what goes on by itself.
    package private(set) static var rails: [Item] = []

    package static func rail(id: String, view: @escaping () -> AnyView) {
        precondition(!rails.contains { $0.id == id })
        rails.append(Item(id: id, title: nil, usesCamera: false) { _ in view() })
    }

    package static func contribute(id: String, title: String? = nil, usesCamera: Bool = false,
                                   view: @escaping (_ leads: Bool) -> AnyView) {
        precondition(!items.contains { $0.id == id })
        items.append(Item(id: id, title: title, usesCamera: usesCamera, view: view))
    }
}
