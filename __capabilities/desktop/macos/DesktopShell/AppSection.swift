import SwiftUI

/// A page a feature adds to the full view, with its own line in the menu on the left.
@MainActor package enum AppSection {
    package struct Item: Identifiable {
        package let id: String
        package let title: String
        package let symbol: String
        /// Lower comes first.
        package let order: Int
        package let view: () -> AnyView

        package init(id: String, title: String, symbol: String, order: Int, view: @escaping () -> AnyView) {
            self.id = id
            self.title = title
            self.symbol = symbol
            self.order = order
            self.view = view
        }
    }

    package private(set) static var items: [Item] = []

    package static func contribute(_ item: Item) {
        precondition(!items.contains { $0.id == item.id })
        items = (items + [item]).sorted { $0.order < $1.order }
    }
}
