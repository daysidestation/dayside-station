import AppKit

/// One connected display, as the reader needs it to choose where to open.
struct Display: Equatable {
    /// The display's own UUID, so a saved choice survives replugging and rearranging.
    let id: String
    let name: String
    let width: Double
    let height: Double
    let isMain: Bool

    var summary: String { "\(name) · \(Int(width)) × \(Int(height))" }
}

/// The saved display if it is connected; else the tallest portrait display; else the main one.
/// `isFallback` is true only when a saved choice could not be used.
func readingDisplay(saved: String?, connected: [Display], game: Bool = false) -> (display: Display, isFallback: Bool)? {
    guard !connected.isEmpty else { return nil }
    if let saved, let match = connected.first(where: { $0.id == saved }) { return (match, false) }
    if game { return (connected.first(where: \.isMain) ?? connected[0], saved != nil) }
    let portrait = connected.filter { $0.height > $0.width }.max { $0.height < $1.height }
    let pick = portrait ?? connected.first(where: \.isMain) ?? connected[0]
    return (pick, saved != nil)
}

@MainActor enum ReaderScreens {
    static func id(of screen: NSScreen) -> String? {
        guard let number = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber,
              let uuid = CGDisplayCreateUUIDFromDisplayID(number.uint32Value)?.takeRetainedValue() else { return nil }
        return CFUUIDCreateString(nil, uuid) as String
    }

    static func connected() -> [Display] {
        let main = NSScreen.screens.first
        return NSScreen.screens.compactMap { screen in
            guard let id = id(of: screen) else { return nil }
            return Display(id: id, name: screen.localizedName, width: screen.frame.width,
                           height: screen.frame.height, isMain: screen === main)
        }
    }

    static func screen(for display: Display) -> NSScreen? {
        NSScreen.screens.first { id(of: $0) == display.id }
    }
}
