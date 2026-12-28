import AppKit

/// Which Home section comes first, for each monitor the panel can open on. The MacBook's own screen has the camera,
/// so a section that needs one leads there until the person picks another.
@MainActor package final class HomeLead: ObservableObject {
    package struct Monitor: Equatable {
        /// The monitor's own UUID, so a choice survives unplugging and rearranging.
        package let id: String
        package let isBuiltIn: Bool
        package init(id: String, isBuiltIn: Bool) { self.id = id; self.isBuiltIn = isBuiltIn }

        package init?(_ screen: NSScreen) {
            guard let number = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber,
                  let uuid = CGDisplayCreateUUIDFromDisplayID(number.uint32Value)?.takeRetainedValue() else { return nil }
            id = CFUUIDCreateString(nil, uuid) as String
            isBuiltIn = CGDisplayIsBuiltin(number.uint32Value) != 0
        }
    }

    private static let key = "home.lead"
    private let defaults: UserDefaults
    /// The monitor the panel is open on.
    @Published package var monitor: Monitor?
    @Published private var chosen: [String: String]

    package init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        chosen = defaults.dictionary(forKey: Self.key) as? [String: String] ?? [:]
    }

    package func choose(_ section: String) {
        guard let monitor else { return }
        chosen[monitor.id] = section
        defaults.set(chosen, forKey: Self.key)
    }

    /// The section that leads here. A choice whose feature is not in this build counts as none.
    package func first(of items: [HomeSection.Item]) -> String? {
        let named = items.filter { $0.title != nil }
        if let id = monitor.flatMap({ chosen[$0.id] }), named.contains(where: { $0.id == id }) { return id }
        if monitor?.isBuiltIn == true, let camera = named.first(where: \.usesCamera) { return camera.id }
        return named.first { !$0.usesCamera }?.id ?? named.first?.id
    }

    /// Rows without a title, such as a document being read, stay on top. The leading section follows, then the rest.
    package func ordered(_ items: [HomeSection.Item]) -> [HomeSection.Item] {
        let lead = first(of: items)
        return items.filter { $0.title == nil } + items.filter { $0.title != nil && $0.id == lead }
            + items.filter { $0.title != nil && $0.id != lead }
    }
}
