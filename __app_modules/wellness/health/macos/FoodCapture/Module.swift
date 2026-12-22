import DesktopShell
import DesktopCore
import Foundation
public enum Registration {
    @MainActor public static func install() {
        DesktopShell.Registration.companion = DaysideDesktop.main
        DesktopShortcuts.contribute(id: "meal", label: "Log Intake")
        DesktopShortcuts.contribute(id: "voice-intake", label: "Record Intake", key: 19)
        APIError.messages["unusable_input"] = "Dayside Station couldn’t find an intake entry in this input."
        APIError.messages["transcription_failed"] = "Dayside Station couldn’t transcribe the recording. Retry or record it again."
        CaptureClient.register(.dated) { client, draft, session in
            struct Result: Decodable { let committed: Bool?; let noFood: Bool?; let transcribeFailed: Bool? }
            let body = try JSONEncoder().encode(draft.healthInput)
            let result: Result = try await client.request(session.server, "/api/v1/health/nutrition/input",
                method: "POST", token: session.token, body: body, contentType: "application/json")
            if result.transcribeFailed == true {
                throw APIError(status: 422, code: "transcription_failed", confirmsCaptureRejection: true)
            }
            if result.noFood == true || result.committed == false {
                throw APIError(status: 422, code: "unusable_input", confirmsCaptureRejection: true)
            }
            guard result.committed == true else { throw URLError(.badServerResponse) }
            return CaptureReceipt(ok: true, inputId: draft.inputID, duplicate: false)
        }
    }
}
