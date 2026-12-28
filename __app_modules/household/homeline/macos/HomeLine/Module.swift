import AppKit
import DesktopCore
import DesktopShell
import ScreenCaptureKit
import SwiftUI

/// Calls to a household screen, and this Mac's screen on one. Both are the station's own pages in windows of this app.
/// The app does the filming, with its own picker.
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
    @Published private(set) var isCalling = false
    @Published private(set) var isSharing = false
    private let client: SessionClient
    private let calling = StationWindow(.call)
    private let sharing = StationWindow(.share)
    private(set) var session: Session?

    init(client: SessionClient = SessionClient()) {
        self.client = client
        calling.changed = { [weak self] in self?.isCalling = $0 }
        sharing.changed = { [weak self] in self?.isSharing = $0 }
    }

    var callable: [LineDevice] { devices?.filter { $0.capabilities?.videoCall == true } ?? [] }

    func sessionChanged(_ session: Session?) {
        if session != self.session { calling.close(); sharing.close(); devices = nil; problem = nil }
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

    func call() { open(calling) }
    func share(_ source: SCContentFilter? = nil) { open(sharing, sharing: source) }

    private func open(_ window: StationWindow, sharing: SCContentFilter? = nil) {
        guard let session else { return }
        Panel.close()
        window.open(session, sharing: sharing)
    }
}

struct HomeLinePage: View {
    @ObservedObject var line: HouseholdLine
    @State private var isAllowed = ShareSource.isAllowed()

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 1) {
                    Text("Call home").font(.headline)
                    Text(callDetail).font(.callout).foregroundStyle(.secondary)
                }
                Spacer()
                Button(line.isCalling ? "Show Call" : "Call…") { line.call() }.disabled(line.callable.isEmpty)
            }
            Divider()
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 1) {
                    Text("Share on a TV or tablet").font(.headline)
                    Text(shareDetail).font(.callout).foregroundStyle(.secondary)
                }
                Spacer()
                if line.isSharing || !isAllowed { Button(line.isSharing ? "Show Sharing" : "Share…") { line.share() } }
            }
            if isAllowed, !line.isSharing { SourceGrid(columns: 4) { line.share($0) } }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .task { isAllowed = ShareSource.isAllowed(); await line.load() }
    }

    private var shareDetail: String {
        if line.isSharing { return "The sharing window is open" }
        return isAllowed ? "Pick what to show, then where" : "Show a window or the whole screen"
    }

    private var callDetail: String {
        if !line.callable.isEmpty { return line.callable.map { $0.name ?? $0.id }.formatted() }
        return line.devices == nil ? line.problem ?? "Checking which screens can be called" : "No screen in the house is set up for calls"
    }
}
