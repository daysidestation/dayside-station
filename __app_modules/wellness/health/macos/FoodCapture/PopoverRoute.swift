import DesktopShell
import DesktopCore
public enum PopoverRoute: Equatable {
    case setup
    case home
    case capture(CaptureDraft.Kind)
    case shortcuts
    case reminders

    public static func captureDestination(
        requested: CaptureDraft.Kind,
        activeDraft: CaptureDraft.Kind?
    ) -> PopoverRoute {
        .capture(activeDraft ?? requested)
    }

    public func width(available: Double) -> Double {
        let preferred: Double
        switch self {
        case .setup, .home, .reminders:
            preferred = 320
        case .capture, .shortcuts:
            preferred = 400
        }
        return min(preferred, available)
    }
}
