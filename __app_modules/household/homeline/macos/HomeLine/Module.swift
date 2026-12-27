import AppKit
import DesktopCore
import DesktopShell
import SwiftUI

/// Calls to a household screen, and this Mac's screen on one. Both are the station's own pages: the call in a
/// window of this app, the sharing in the browser, whose picker chooses what to share.
public enum Registration {
    @MainActor public static func install() {
        let line = HouseholdLine()
        AppSection.contribute(.init(id: "calls", title: "Calls and Sharing", symbol: "video", order: 35) {
            AnyView(HomeLinePage(line: line))
        })
        SessionWatch.watch { line.sessionChanged($0) }
    }
}

/// A household device, with what it can take part in.
struct LineDevice: Decodable, Identifiable, Equatable {
    struct Capabilities: Decodable, Equatable { let videoCall: Bool?; let screen: Bool? }
    let id: String
    let name: String?
    let capabilities: Capabilities?
}

@MainActor final class HouseholdLine: ObservableObject {
    @Published private(set) var devices: [LineDevice]?
    @Published private(set) var problem: String?
    private let client: SessionClient
    private let window = CallWindow()
    private(set) var session: Session?

    init(client: SessionClient = SessionClient()) { self.client = client }

    var callable: [LineDevice] { devices?.filter { $0.capabilities?.videoCall == true } ?? [] }

    func sessionChanged(_ session: Session?) {
        if session != self.session { window.close(); devices = nil; problem = nil }
        self.session = session
    }

    func load() async {
        guard let session else { return }
        struct Reply: Decodable { let devices: [LineDevice] }
        do {
            let reply: Reply = try await client.request(session.server, "/api/v1/device", token: session.token)
            guard self.session == session else { return }
            devices = reply.devices
            problem = nil
        } catch {
            guard !Task.isCancelled, self.session == session else { return }
            problem = ConnectionFailure.message(error)
        }
    }

    func call() {
        guard let session else { return }
        window.open(session)
    }

    func share() {
        guard let session, let url = ServerOrigin.link("/share/screen", at: session.server) else { return }
        NSWorkspace.shared.open(url)
    }
}

struct HomeLinePage: View {
    @ObservedObject var line: HouseholdLine

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Call").font(.headline)
                if line.callable.isEmpty {
                    Text(line.devices == nil ? line.problem ?? "Checking which screens can be called…" : "No screen in the house is set up for calls.")
                        .foregroundStyle(.secondary)
                } else {
                    Text("Camera and microphone, to \(line.callable.map { $0.name ?? $0.id }.formatted()).").foregroundStyle(.secondary)
                    Button("Call…") { line.call() }
                }
            }
            Divider()
            VStack(alignment: .leading, spacing: 6) {
                Text("Share This Mac’s Screen").font(.headline)
                Text("Opens in the browser, where you pick the screen and the window to show. It needs Chrome.")
                    .foregroundStyle(.secondary)
                Button("Share Screen…") { line.share() }
            }
        }
        .frame(maxWidth: 480, alignment: .leading)
        .task { await line.load() }
    }
}
