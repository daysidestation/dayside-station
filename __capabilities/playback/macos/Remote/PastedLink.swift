import DesktopCore
import Foundation

/// A link in the search field. What it is, and where it can play, the station says.
enum PastedLink: Equatable {
    /// `isSure` is false for words that only look like a video's ID, which are searched for as well.
    case video(String, isSure: Bool)
    case meeting(String)
    /// A Zoom link that is not one direct invitation. It can hold a passcode, so it is never searched for.
    case unclearMeeting

    static func find(_ text: String) -> PastedLink? {
        let words = text.split { $0.isWhitespace || "<>\"".contains($0) }.map(String.init)
        if words.contains(where: { $0.range(of: #"zoom\.us|zoomgov\.com|zoommtg:|zoomus:"#, options: [.regularExpression, .caseInsensitive]) != nil }) {
            let direct = #"^https://([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)*zoom\.us(:443)?/[jw]/[0-9]{9,11}/?(\?[^#\\`]*)?$"#
            let invites = Set(words.filter { $0.range(of: direct, options: [.regularExpression, .caseInsensitive]) != nil })
            return invites.count == 1 ? .meeting(invites.first!) : .unclearMeeting
        }
        if let range = text.range(of: #"https?://[^\s<>"']+"#, options: [.regularExpression, .caseInsensitive]) {
            let link = text[range].trimmingCharacters(in: CharacterSet(charactersIn: "),.;!?]"))
            return URL(string: link)?.host() == nil ? nil : .video(link, isSure: true)
        }
        let whole = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return whole.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) != nil ? .video("https://youtu.be/\(whole)", isSure: false) : nil
    }
}

/// What a pasted link turned out to be, and the screens it can open on.
struct LinkOffer: Equatable {
    struct Target: Equatable, Identifiable { let id, device, name: String }
    let link: PastedLink
    let title: String
    let detail: String
    let targets: [Target]
}

@MainActor struct LinkDesk {
    let client: SessionClient
    let session: Session

    private struct Preview: Decodable { let kind, title, channel: String?; let durationSec: Double? }
    private struct Targets: Decodable {
        struct Target: Decodable { let id: String; let label, device: String? }
        let targets: [Target]
    }

    /// Nil when nothing here can open it.
    func offer(_ link: PastedLink, screens: [HouseholdScreen]) async throws -> LinkOffer? {
        switch link {
        case .unclearMeeting: return nil
        case .video(let url, _):
            // Sent in the body: a link can be private, and paths are logged.
            let found: Preview
            do {
                found = try await client.request(session.server, "/api/v1/share/preview", method: "POST", token: session.token,
                                                 body: try JSONEncoder().encode(["url": url]), contentType: "application/json", timeout: 30)
            } catch let error as APIError where error.status == 404 || error.status == 400 { return nil }
            guard found.kind == "video", found.title ?? found.channel != nil || found.durationSec != nil else { return nil }
            let detail = ["Video", found.channel, found.durationSec.flatMap { $0 > 0 ? PlaceBar.clock($0) : nil }].compactMap { $0 }
            return LinkOffer(link: link, title: found.title ?? "Video", detail: detail.joined(separator: ". "), targets: try await targets(screens))
        case .meeting:
            struct Available: Decodable { let available: Bool? }
            var open: [LinkOffer.Target] = []
            for target in try await targets(screens) {
                let answer: Available? = try? await client.request(session.server, "/api/v1/device/\(target.device)/meetings/zoom", token: session.token)
                if answer?.available == true { open.append(target) }
            }
            return LinkOffer(link: link, title: "Zoom invitation", detail: open.isEmpty ? "No screen can open it now." : "Opens Zoom on a screen", targets: open)
        }
    }

    private func targets(_ screens: [HouseholdScreen]) async throws -> [LinkOffer.Target] {
        let reply: Targets = try await client.request(session.server, "/api/v1/share/targets", token: session.token)
        return reply.targets.compactMap { target in
            guard let device = target.device, device.range(of: "^[A-Za-z0-9][A-Za-z0-9_.-]*$", options: .regularExpression) != nil else { return nil }
            return .init(id: target.id, device: device, name: screens.first { $0.device == device }?.title ?? target.label ?? device)
        }
    }

    /// The words for how it went.
    func open(_ link: PastedLink, on target: LinkOffer.Target) async throws -> (isDone: Bool, words: String) {
        switch link {
        case .unclearMeeting: return (false, "This link cannot be opened.")
        case .video(let url, _):
            struct Reply: Decodable {}
            let _: Reply = try await client.request(session.server, "/api/v1/share/link", method: "POST", token: session.token,
                                                    body: try JSONEncoder().encode(["url": url, "target": target.id]), contentType: "application/json", timeout: 75)
            return (true, "Sent to \(target.name)")
        case .meeting(let url):
            struct Reply: Decodable { let status: String? }
            do {
                let reply: Reply = try await client.request(session.server, "/api/v1/device/\(target.device)/meetings/zoom", method: "POST", token: session.token,
                    body: try JSONEncoder().encode(["url": url, "dispatchId": UUID().uuidString.lowercased()]), contentType: "application/json", timeout: 75)
                return reply.status == "launched" ? (true, "Zoom opened on \(target.name)") : (false, "\(target.name) did not say whether Zoom opened. Look at it before you try again.")
            } catch let error as APIError {
                return (false, error.status == 409 ? "\(target.name) is busy." : "Zoom could not be opened on \(target.name).")
            }
        }
    }
}
