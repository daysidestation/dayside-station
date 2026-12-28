import DesktopCore
import DesktopShell
import Foundation

/// The reader's calls to the station: the screen list over HTTP and the command socket.
enum ReaderStation {
    /// Puts this Mac in the household's screen list, or refreshes when it was last seen.
    static func announce(client: SessionClient, session: Session, identity: ReaderIdentity) async throws {
        struct Reply: Decodable {}
        let body = try JSONEncoder().encode(["id": identity.id, "name": identity.name])
        let _: Reply = try await client.request(session.server, "/api/v1/media/screens/announce", method: "POST",
                                                token: session.token, body: body, contentType: "application/json")
    }
}
