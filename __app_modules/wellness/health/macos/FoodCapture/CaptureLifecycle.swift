import DesktopShell
import DesktopCore
import Foundation

public struct CaptureAccountScope: Hashable {
    private let server: URL
    private let householdID: String
    private let username: String

    public init(_ session: Session) {
        server = session.server
        householdID = session.account.householdId
        username = session.account.username
    }
}

public enum CaptureOrigin: Equatable {
    case today
    case history(String)
    case foodReminder
    case heldShortcut
}

public enum CaptureReturn: Equatable {
    case today
    case dismissAfterReceipt
}

public struct CaptureContext: Equatable {
    public let kind: CaptureDraft.Kind
    public let origin: CaptureOrigin

    public init(kind: CaptureDraft.Kind, origin: CaptureOrigin) {
        self.kind = kind
        self.origin = origin
    }

    public var intakeDate: String? {
        guard kind == .dated, case let .history(date) = origin else { return nil }
        return date
    }

    public var returnAfterAcceptance: CaptureReturn {
        origin == .heldShortcut ? .dismissAfterReceipt : .today
    }
}

public struct CaptureAcceptance: Equatable {
    public let inputID: String
    public let context: CaptureContext

    public init(inputID: String, context: CaptureContext) {
        self.inputID = inputID
        self.context = context
    }

    public var title: String {
        context.kind == .dated ? "Intake logged" : TextEntry.receipt
    }

    public var refreshesToday: Bool {
        context.kind == .dated && context.intakeDate == nil
    }
}

extension HeldIntakePolicy {
    public enum RecordingOutcome {
        case ready, tooShort, unreadable
    }

    public static func recordingOutcome(duration: TimeInterval?) -> RecordingOutcome {
        guard let duration, duration.isFinite, duration >= 0 else { return .unreadable }
        return canSend(duration: duration) ? .ready : .tooShort
    }

    public static let receiptDuration: Duration = .milliseconds(1_200)

    public static func ownsPresentation(_ expectedID: UInt64, currentID: UInt64?) -> Bool {
        expectedID == currentID
    }
}
