import DesktopShell
import SwiftUI
import DesktopCore
import Foundation
public enum Registration {
    @MainActor public static func install() {
        TextEntry.feature = "journal-capture"
        TextEntry.title = "Journal Entry"
        TextEntry.prompt = "What would you like to remember?"
        TextEntry.receipt = "Journal sent"
        TextEntry.resume = "Resume Journal Draft"
        TextEntry.inProgress = "Journal draft in progress"
        DesktopShortcuts.contribute(id: "entry", label: TextEntry.title)
        DesktopShell.Registration.content = { profile, id in AnyView(JournalView(profile: profile, id: id)) }
        APIError.messages["shared_journal_update_required"] = "The server needs the Journalist sign-in update to send this entry."
        CaptureClient.register(.entry) { client, draft, session in
        let receipt: CaptureReceipt
        do {
            receipt = try await client.request(session.server, "/api/v1/journalist/text",
            method: "POST", token: session.token, body: draft.requestBody,
            contentType: "text/plain; charset=utf-8", inputID: draft.inputID)
        } catch let error as APIError where error.status == 400 && error.code == "user_required" {
            throw APIError(status: 400, code: "shared_journal_update_required")
        }
        guard receipt.ok, receipt.inputId == draft.inputID else { throw URLError(.badServerResponse) }
        return receipt
        }
    }
}
