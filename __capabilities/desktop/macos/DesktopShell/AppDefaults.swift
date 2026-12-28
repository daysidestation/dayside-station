import Foundation

extension UserDefaults {
    /// The settings of the app with this identifier. A running app's own are `standard`: macOS warns when they are
    /// opened by name, and may give nothing that works.
    package static func app(_ bundleID: String) -> UserDefaults {
        bundleID == Bundle.main.bundleIdentifier ? .standard : UserDefaults(suiteName: bundleID) ?? .standard
    }
}
