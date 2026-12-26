import SwiftUI

/// A row a feature adds above the popover's own Home sections. A section with nothing to show draws nothing.
@MainActor package enum HomeSection {
    package struct Item: Identifiable {
        package let id: String
        package let view: () -> AnyView
    }

    package private(set) static var items: [Item] = []

    package static func contribute(id: String, view: @escaping () -> AnyView) {
        precondition(!items.contains { $0.id == id })
        items.append(Item(id: id, view: view))
    }
}
