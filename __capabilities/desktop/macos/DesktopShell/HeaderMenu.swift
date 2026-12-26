import Foundation

/// Commands a feature adds to the popover's header menu, shown while an account is signed in.
@MainActor package enum HeaderMenu {
    package struct Item: Identifiable {
        package let id: String
        package let title: String
        package let action: () -> Void
    }

    package private(set) static var items: [Item] = []

    package static func contribute(id: String, title: String, action: @escaping () -> Void) {
        precondition(!items.contains { $0.id == id })
        items.append(Item(id: id, title: title, action: action))
    }
}
