import DesktopCore
import DesktopShell
import Foundation

/// What this app was built from. The build tool writes it into the app; a build outside a checkout has none.
struct AppBuild: Encodable, Equatable {
    let form = "macos"
    let id: String
    let commit: String
    let builtAt: String

    init?(_ info: [String: Any]?) {
        guard let id = info?["DaysideBuild"] as? String, let commit = info?["DaysideCommit"] as? String,
              let builtAt = info?["DaysideBuiltAt"] as? String else { return nil }
        self.id = id
        self.commit = commit
        self.builtAt = builtAt
    }

    private enum CodingKeys: CodingKey { case form, id, commit, builtAt }
}

/// Tells the station which build this Mac runs and since when, as every other paired device does
/// (device-report.v1). Only a paired Mac reports: the station takes a report from a household screen's own sign-in.
@MainActor final class StationReport {
    /// Reports go with the announcement, once a minute. The station allows some time on top of this.
    static let within = 90
    /// A station sign-in lasts five minutes. It is renewed before that, not made again for every report.
    static let keep: TimeInterval = 240

    struct Report: Encodable {
        let `protocol` = "device-report.v1"
        let deviceId: String
        let build: AppBuild
        let startedAt: String
        let bootedAt: String?
        let nextReportWithin = StationReport.within
        private enum CodingKeys: CodingKey { case `protocol`, deviceId, build, startedAt, bootedAt, nextReportWithin }
    }
    private struct Body: Encodable { let report: Report; let wait = 0
        private enum CodingKeys: CodingKey { case report, wait }
    }

    private let client: SessionClient
    private let pairing: ReaderPairing
    private let build: AppBuild?
    private let now: () -> Date
    private let startedAt: Date
    private var signedIn: (screen: String, server: URL, credential: String, at: Date)?
    private var failing = false

    init(client: SessionClient, pairing: ReaderPairing, build: AppBuild? = AppBuild(Bundle.main.infoDictionary),
         now: @escaping () -> Date = Date.init) {
        self.client = client
        self.pairing = pairing
        self.build = build
        self.now = now
        startedAt = now()
    }

    func send(to server: URL) async {
        guard let build, let screen = pairing.screen else { return }
        do {
            guard let credential = try await credential(screen, server) else { return }
            struct Reply: Decodable {}
            let body = Body(report: Report(deviceId: screen, build: build, startedAt: Self.stamp(startedAt),
                                           bootedAt: Self.booted().map(Self.stamp)))
            let _: Reply = try await client.request(server, "/api/v1/device/station/report", method: "POST",
                                                    token: credential, body: try JSONEncoder().encode(body),
                                                    contentType: "application/json")
            failing = false
        } catch {
            signedIn = nil
            // Said once, not every minute of an outage.
            if !failing { Diagnostics.app.notice("reader.report_not_sent", [:]) }
            failing = true
        }
    }

    private func credential(_ screen: String, _ server: URL) async throws -> String? {
        if let signedIn, signedIn.screen == screen, signedIn.server == server,
           now().timeIntervalSince(signedIn.at) < Self.keep { return signedIn.credential }
        let asked = now()
        guard let credential = try await pairing.signIn() else { return nil }
        signedIn = (screen, server, credential, asked)
        return credential
    }

    /// When the Mac started. Time asleep counts, so this is read from the system and not worked out from uptime.
    static func booted() -> Date? {
        var time = timeval()
        var size = MemoryLayout<timeval>.stride
        guard sysctlbyname("kern.boottime", &time, &size, nil, 0) == 0, time.tv_sec > 0 else { return nil }
        return Date(timeIntervalSince1970: TimeInterval(time.tv_sec))
    }

    private static func stamp(_ date: Date) -> String { ISO8601DateFormatter().string(from: date) }
}
