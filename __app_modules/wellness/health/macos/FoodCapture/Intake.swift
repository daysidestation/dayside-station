import Foundation
import DesktopCore
public enum HeldIntakePolicy {
    public static let minimumSeconds = 2

    public static func canSend(duration: TimeInterval?) -> Bool {
        guard let duration, duration.isFinite else { return false }
        return duration >= Double(minimumSeconds)
    }
}

extension CaptureDraft {
    public init(intakeAudio: Data, date: String? = nil) {
        self.init(kind: .dated, text: "", date: date, audio: intakeAudio)
    }

    public var healthInput: [String: String] {
        var input = ["type": "text", "content": text, "operationId": inputID]
        if let audio {
            input["type"] = "voice"
            input["content"] = "data:audio/mp4;base64,\(audio.base64EncodedString())"
        }
        input["date"] = date
        return input
    }
}
