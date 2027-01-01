import AppKit
import CryptoKit
import DesktopCore
@testable import DesktopShell
import Foundation
import SwiftUI
@testable import Reader

// Checks for the document reader. Nothing here opens a window or a socket.
enum ReaderChecks {
    @MainActor static func run() async throws {
        checkReadingDisplay()
        checkReconnectSchedule()
        checkIdentity()
        checkPage()
        checkCommands()
        try await checkAnnounce()
        try await checkPairing()
        try await checkOwner()
        checkBecome()
        checkPresence()
        let mac = Bench()
        mac.receiver.readGames = { _ in ["gb:web"] }
        _ = mac.connected()
        await mac.receiver.gameRequest?.value
        let presence = mac.socket.frames("command-handler-presence:" + identity.id).last
        precondition((presence?["capabilities"] as? [String: [String]])?["games"] == ["gb:web"])
        mac.command("game", #""command":"display","params":{"contentId":"app:game/gb/sample"}"#)
        precondition(mac.opened.last?.isGame == true)
        mac.receiver.stop()
        checkDelivery()
        checkHandover()
        checkReconnect()
        checkPageMessages()
        checkStuckPage()
        checkWindow()
        try await checkReadingControl()
        checkReadingRow()
        try writeFrames()
        checkWiring()
    }

    /// Runs last: installing the feature makes it follow the account session from then on.
    @MainActor static func checkWiring() {
        let center = NotificationCenter()
        let bench = Bench().connected()
        let observers = ReaderFeature.observeSleep(center, receiver: bench.receiver)
        let count = bench.sockets.count
        center.post(name: NSWorkspace.willSleepNotification, object: nil)
        precondition(bench.socket.closed && bench.sockets.count == count)
        center.post(name: NSWorkspace.didWakeNotification, object: nil)
        precondition(bench.sockets.count == count + 1)
        observers.forEach(center.removeObserver)

        SessionWatch.update(nil)
        var heard: [Session?] = []
        SessionWatch.watch { heard.append($0) }
        SessionWatch.update(session)
        SessionWatch.update(session)
        SessionWatch.update(nil)
        precondition(heard == [nil, session, nil])

        // The five actions and the Home row exist only once the reader is installed.
        func reading() -> [String] { DesktopShortcuts.contributions.filter { $0.id.hasPrefix("reading-") }.map(\.label) }
        precondition(reading().isEmpty && HomeSection.items.isEmpty)
        Reader.Registration.install()
        precondition(HeaderMenu.items.map(\.title) == ["Reading & Game Monitors…"])
        precondition(reading() == ["Next page", "Previous page", "Zoom in", "Zoom out", "Close document"])
        precondition(DesktopShortcuts.contributions.filter { $0.id.hasPrefix("reading-") }.allSatisfy { $0.run != nil })
        // A key macOS uses itself is refused with a reason, and the same key with a modifier is not.
        let kept = DesktopShortcuts.keptByMacOS, store = "shortcut-checks-\(UUID().uuidString)"
        defer { DesktopShortcuts.keptByMacOS = kept; UserDefaults().removePersistentDomain(forName: store) }
        DesktopShortcuts.keptByMacOS = { [.init(key: 15), .init(key: 14), .init(key: 16, control: true)] }
        let shortcuts = DesktopShortcuts(profile: try! JSONDecoder().decode(Profile.self, from: Data(
            #"{"id":"check","label":"Check","capabilities":[],"links":[],"reminders":{"lunch":"12:00","evening":"18:00"}}"#.utf8)), bundleID: store)
        let next = shortcuts.actions.first { $0.label == "Next page" }!
        precondition(shortcuts.update(.init(key: 15), action: next)?.hasPrefix("macOS uses F15 itself.") == true && shortcuts.values[next.id] == nil)
        precondition(DesktopShortcuts.keptAlone == "macOS uses F14 and F15 itself." || Locale.current.language.languageCode != .english)
        precondition(shortcuts.update(.init(key: 15, command: true, option: true, control: true), action: next) == nil && shortcuts.values[next.id]?.key == 15)
        shortcuts.close()
        precondition(HomeSection.items.map(\.id) == ["reading"])
    }

    static func checkReadingDisplay() {
        let laptop = Display(id: "laptop", name: "Built-in", width: 1728, height: 1117, isMain: true)
        let wide = Display(id: "wide", name: "Wide", width: 2560, height: 1440, isMain: false)
        let tall = Display(id: "tall", name: "Tall", width: 1440, height: 2560, isMain: false)
        let taller = Display(id: "taller", name: "Taller", width: 1600, height: 2880, isMain: false)

        precondition(readingDisplay(saved: nil, connected: [tall, laptop], game: true)?.display == laptop)
        precondition(readingDisplay(saved: "wide", connected: [laptop, wide], game: true)?.display == wide)
        precondition(readingDisplay(saved: "gone", connected: [tall, laptop], game: true)?.isFallback == true)
        let saved = readingDisplay(saved: "wide", connected: [laptop, wide, tall])
        precondition(saved?.display == wide && saved?.isFallback == false)
        let unplugged = readingDisplay(saved: "gone", connected: [laptop, wide, tall])
        precondition(unplugged?.display == tall && unplugged?.isFallback == true)
        let single = readingDisplay(saved: nil, connected: [wide])
        precondition(single?.display == wide && single?.isFallback == false)
        let automatic = readingDisplay(saved: nil, connected: [laptop, tall, taller, wide])
        precondition(automatic?.display == taller && automatic?.isFallback == false)
        let noPortrait = readingDisplay(saved: "gone", connected: [wide, laptop])
        precondition(noPortrait?.display == laptop && noPortrait?.isFallback == true)
        precondition(readingDisplay(saved: "tall", connected: []) == nil)
        precondition(tall.summary == "Tall · 1440 × 2560")
    }

    static func checkReconnectSchedule() {
        var schedule = ReconnectSchedule()
        precondition((0..<5).map { _ in schedule.next() } == [1, 2, 5, 15, 15])
        schedule.reset()
        precondition(schedule.next() == 1 && schedule.next() == 2)
    }

    static func checkIdentity() {
        let suite = "reader-checks-" + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        var made = 0
        let make = { made += 1; return "00000000-0000-4000-8000-00000000000\(made)" }
        let first = ReaderIdentity.load(defaults: defaults, profile: "companion", computerName: "Study Mac", makeID: make)
        let again = ReaderIdentity.load(defaults: defaults, profile: "companion", computerName: "Renamed Mac", makeID: make)
        let other = ReaderIdentity.load(defaults: defaults, profile: "links", computerName: "Study Mac", makeID: make)
        precondition(first == again && made == 2)
        precondition(first.id != other.id)
        precondition(first.name == "Study Mac" && again.name == "Study Mac")
        precondition(ReaderIdentity.load(defaults: defaults, profile: "blank", computerName: "  ", makeID: make).name == "Mac")
        // The default token is one the station accepts as a browser screen.
        let minted = ReaderIdentity.load(defaults: defaults, profile: "minted", computerName: "Mac")
        precondition(minted.id.range(of: "^browser:[a-f0-9]{16}$", options: .regularExpression) != nil)
        precondition(minted.id == "browser:" + minted.token)
    }

    static let identity = ReaderIdentity(token: "a1b2c3d4e5f60718", name: "Study Mac")
    static let session = try! JSONDecoder().decode(Session.self, from: Data(
        #"{"server":"https://test.example","token":"fixture-secret","account":{"username":"test","householdId":"fixture","householdName":"sample"}}"#.utf8))

    static func checkPage() {
        let game = ReaderDocument(contentId: "app:game/gb/sample")
        precondition(game.isGame && ReaderPage.url(server: session.server, document: game)?.absoluteString == "https://test.example/screen?display=app:game/gb/sample")
        let url = ReaderPage.url(server: session.server, document: ReaderDocument(contentId: "komga:book 1&x=y"))!
        precondition(url.absoluteString == "https://test.example/screen?display=komga:book%201%26x%3Dy")
        let article = ReaderPage.url(server: session.server, document: ReaderDocument(contentId: "komga:7", page: 125, range: 125...128))!
        precondition(article.absoluteString == "https://test.example/screen?display=komga:7&page=125&range=125-128")
        precondition(!url.absoluteString.contains(session.token))
        let cookie = ReaderPage.cookie(session)!
        precondition(cookie.name == "dayside_session" && cookie.value == session.token)
        precondition(cookie.domain == "test.example" && cookie.path == "/" && cookie.isSecure && cookie.isHTTPOnly)
        precondition(cookie.sameSitePolicy == .sameSiteLax)
        let script = ReaderPage.script(identity)
        precondition(script.contains(#""a1b2c3d4e5f60718""#) && script.contains(#""Study Mac""#))
        precondition(script.contains("messageHandlers.reader") && !script.contains(session.token))
        precondition(script.contains("__DAYSIDE_NEAR = true") && !script.contains("__DAYSIDE_DEVICE_ID"))
        // A paired Mac: the page is the household screen, signed in as the screen and not as the owner.
        let paired = identity.paired(as: "study-mac")
        precondition(paired.id == "study-mac" && paired.listedID == "fleet:study-mac" && identity.listedID == identity.id)
        precondition(paired.paired(as: nil) == identity)
        precondition(ReaderPage.script(paired).contains(#"__DAYSIDE_DEVICE_ID = "study-mac""#))
        let own = ReaderPage.cookie(server: session.server, station: "dss1~fixture")!
        precondition(own.name == "__Host-dayside_station" && own.value == "dss1~fixture" && own.path == "/")
        precondition(own.isSecure && own.isHTTPOnly && own.sameSitePolicy == .sameSiteStrict)
        precondition(ReaderPage.allows(URL(string: "https://test.example/screen")!, server: session.server))
        precondition(!ReaderPage.allows(URL(string: "https://other.example/screen")!, server: session.server))
    }

    static func checkCommands() {
        let id = identity.id
        func parse(_ json: String) -> ReaderCommand? { ReaderCommand.parse(json, screen: id) }
        let display = parse(#"{"type":"command","targetDevice":"browser:a1b2c3d4e5f60718","command":"display","params":{"contentId":"komga:7","page":125,"range":[125,128]},"commandId":"c1","ts":"2030-01-01T00:00:00.000Z","topic":"screen:browser:a1b2c3d4e5f60718"}"#)
        precondition(display?.commandId == "c1" && display?.sentAt != nil)
        precondition(display?.action == .open(ReaderDocument(contentId: "komga:7", page: 125, range: 125...128)))
        let plain = parse(#"{"type":"command","command":"display","params":{"contentId":"komga:8"},"commandId":"c2"}"#)
        precondition(plain?.action == .open(ReaderDocument(contentId: "komga:8")) && plain?.sentAt == nil)
        // A page or range the contract refuses opens nothing.
        for wrong in [#""page":0"#, #""page":1.5"#, #""page":"3""#, #""range":[9,3]"#, #""range":[1]"#, #""range":[0,2]"#] {
            precondition(parse(#"{"type":"command","command":"display","params":{"contentId":"komga:8",\#(wrong)},"commandId":"c2"}"#) == nil)
        }
        let turn = parse(#"{"type":"command","command":"reading","params":{"action":"turn","to":"next"},"commandId":"c3"}"#)
        precondition(turn?.action == .reading)
        let play = parse(#"{"type":"command","command":"queue","params":{"op":"play-now","contentId":"plex:1"},"commandId":"c3"}"#)
        precondition(play?.action == .unsupported("play-now"))
        let stay = parse(#"{"type":"command","command":"display","params":{"contentId":"art:1","stay":true},"commandId":"c3"}"#)
        precondition(stay?.action == .unsupported("display"))
        let pause = parse(#"{"type":"command","command":"transport","params":{"action":"pause"},"commandId":"c4"}"#)
        precondition(pause?.action == .unsupported("pause"))
        let add = parse(#"{"type":"command","command":"queue","params":{"op":"add","contentId":"komga:9"},"commandId":"c5"}"#)
        precondition(add?.action == .unsupported("add"))
        precondition(parse(#"{"type":"command","targetDevice":"browser:other","command":"display","params":{"contentId":"x:1"},"commandId":"c6"}"#) == nil)
        precondition(parse(#"{"type":"command","command":"display","params":{"contentId":"x:1"}}"#) == nil)
        precondition(parse(#"{"type":"heartbeat","ts":1}"#) == nil && parse("not json") == nil)
    }

    /// The made-up server: records what the announce asked for and answers like the station.
    final class AnnounceProtocol: URLProtocol {
        static var seen: [URLRequest] = []
        static var bodies: [Data] = []
        override class func canInit(with request: URLRequest) -> Bool { true }
        override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
        override func startLoading() {
            Self.seen.append(request)
            var body = Data()
            if let stream = request.httpBodyStream {
                stream.open()
                var buffer = [UInt8](repeating: 0, count: 4096)
                while stream.hasBytesAvailable {
                    let count = stream.read(&buffer, maxLength: buffer.count)
                    if count <= 0 { break }
                    body.append(buffer, count: count)
                }
                stream.close()
            } else if let data = request.httpBody { body = data }
            Self.bodies.append(body)
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil,
                                           headerFields: ["Content-Type": "application/json"])!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            let json = request.url?.path == "/api/v1/emulator/library"
                ? #"{"systems":{"snes":{"core":"test"},"gb":{}}}"# : #"{"screen":{"id":"browser:a1b2c3d4e5f60718"}}"#
            client?.urlProtocol(self, didLoad: Data(json.utf8))
            client?.urlProtocolDidFinishLoading(self)
        }
        override func stopLoading() {}
    }

    /// The pairing half of a station: gives a code, then the pairing, then sessions against a signature.
    final class PairingStation: URLProtocol {
        static var approved = false
        static var removed = false
        static var foreign = false
        static var key = ""
        static var seen: [String] = []
        /// The last report, and whether the station takes one.
        static var report: [String: Any]?
        static var takesReports = true
        static func reset() { approved = false; removed = false; foreign = false; key = ""; seen = [] }
        static let challenge = "dayside.station.session.v1~fixture~screen.study-mac~1~99~nonce"

        override class func canInit(with request: URLRequest) -> Bool { true }
        override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
        override func startLoading() {
            let action = request.url!.path.replacingOccurrences(of: "/api/v1/device/station/", with: "")
            precondition(request.httpMethod == "POST")
            precondition(request.value(forHTTPHeaderField: "Authorization") == (action == "report" ? "Bearer dss1~fixture" : nil))
            var data = Data()
            let stream = request.httpBodyStream!
            stream.open()
            var buffer = [UInt8](repeating: 0, count: 4096)
            while case let count = stream.read(&buffer, maxLength: buffer.count), count > 0 { data.append(buffer, count: count) }
            stream.close()
            Self.seen.append(action)
            if action == "report" {
                let body = try! JSONSerialization.jsonObject(with: data) as! [String: Any]
                precondition(body["wait"] as? Int == 0)
                Self.report = body["report"] as? [String: Any]
                return Self.takesReports ? answer(200, #"{"commands":[]}"#) : answer(401, "Unauthorized")
            }
            let body = try! JSONDecoder().decode([String: String].self, from: data)
            switch action {
            case "pair":
                Self.key = body["publicKey"]!
                answer(200, Self.approved
                    ? #"{"paired":{"id":"study-mac","householdId":"fixture","credentialId":"screen.study-mac"}}"#
                    : #"{"code":"ABCD2345","expiresAt":1}"#)
            case "challenge":
                precondition(body == ["credentialId": "screen.study-mac"])
                if Self.removed { return answer(401, "Unauthorized") }
                answer(200, #"{"challenge":"\#(Self.foreign ? "something else" : Self.challenge)","expiresAt":1}"#)
            default:
                let key = try! P256.Signing.PublicKey(derRepresentation: Data(base64Encoded: Self.key)!)
                let proof = try! P256.Signing.ECDSASignature(derRepresentation: Data(base64Encoded: body["signature"]!)!)
                precondition(body["challenge"] == Self.challenge && key.isValidSignature(proof, for: Data(Self.challenge.utf8)))
                answer(200, #"{"credential":"dss1~fixture","expiresAt":1}"#)
            }
        }
        private func answer(_ status: Int, _ body: String) {
            let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil,
                                           headerFields: ["Content-Type": "application/json"])!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(body.utf8))
            client?.urlProtocolDidFinishLoading(self)
        }
        override func stopLoading() {}
    }

    /// Stands in for the Secure Enclave, which a build machine may not have.
    struct LooseKey: ReaderKey {
        let key: P256.Signing.PrivateKey
        var saved: Data { key.rawRepresentation }
        var publicKey: Data { key.publicKey.derRepresentation }
        func sign(_ message: Data) throws -> Data { try key.signature(for: message).derRepresentation }
    }

    @MainActor static func checkPairing() async throws {
        PairingStation.reset()
        let suite = "reader-checks-pairing-" + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [PairingStation.self]
        let client = SessionClient(configuration: config)
        let server = session.server
        var changes = 0
        var kept: [String: Data] = [:]
        let vault = ReaderPairing.Vault(read: { kept[$0] }, write: { kept[$0] = $1 }, delete: { kept[$0] = nil })
        func pairing() -> ReaderPairing {
            let pairing = ReaderPairing(client: client, defaults: defaults, profile: "companion", vault: vault, keys: .init(
                make: { LooseKey(key: .init()) }, restore: { LooseKey(key: try .init(rawRepresentation: $0)) }))
            pairing.changed = { changes += 1 }
            pairing.use(server)
            return pairing
        }

        let first = pairing()
        let none = try await first.signIn()
        precondition(first.state == .unpaired && none == nil && PairingStation.seen.isEmpty)
        var more = await first.askOnce(server)
        let offered = PairingStation.key
        precondition(more && first.state == .asking(code: "ABCD2345") && changes == 0)
        // The app started again while the code was waiting: the same key, so the same code.
        let again = pairing()
        more = await again.askOnce(server)
        precondition(more && PairingStation.key == offered)
        let page = again.approval(of: "ABCD2345", name: "Kim & Lee’s Mac")
        precondition(page?.absoluteString == server.absoluteString
            + "/admin/household/screens#code=ABCD2345&name=Kim%20%26%20Lee%E2%80%99s%20Mac&areas=media")
        PairingStation.approved = true
        more = await again.askOnce(server)
        precondition(!more && again.state == .paired("study-mac") && again.screen == "study-mac" && changes == 1)

        // Kept over a start, and signed in with the saved key.
        let later = pairing()
        precondition(later.screen == "study-mac")
        var credential = try await later.signIn()
        precondition(credential == "dss1~fixture")
        // Reports its build once a minute on one sign-in, and signs in again when that is old or refused.
        let build = AppBuild(["DaysideBuild": "0123456789", "DaysideCommit": String(repeating: "0123456789", count: 4),
                              "DaysideBuiltAt": "2030-01-01T00:00:00.000Z"])!
        var clock = Date()
        let report = StationReport(client: client, pairing: later, build: build, now: { clock })
        PairingStation.seen = []
        await report.send(to: server)
        clock += 60
        await report.send(to: server)
        precondition(PairingStation.seen == ["challenge", "session", "report", "report"])
        precondition(PairingStation.report?["deviceId"] as? String == "study-mac" && StationReport.booted()! < Date())
        clock += StationReport.keep
        PairingStation.takesReports = false
        PairingStation.seen = []
        await report.send(to: server)
        precondition(PairingStation.seen == ["challenge", "session", "report"])
        PairingStation.takesReports = true
        await report.send(to: server)
        precondition(PairingStation.seen.count == 6)
        // A build that does not know what it is says nothing, and neither does a Mac that is not paired.
        PairingStation.seen = []
        await StationReport(client: client, pairing: later, build: nil).send(to: server)
        await StationReport(client: client, pairing: ReaderPairing(client: client, defaults: defaults, profile: "other",
                vault: .init(read: { _ in nil }, write: { _, _ in }, delete: { _ in })),
                            build: build).send(to: server)
        precondition(PairingStation.seen.isEmpty && AppBuild([:]) == nil)

        // Another station does not get this pairing.
        later.use(URL(string: "https://other.example")!)
        precondition(later.state == .unpaired)
        later.use(server)

        // It signs nothing but a challenge made for this screen.
        PairingStation.foreign = true
        PairingStation.seen = []
        credential = try? await later.signIn()
        precondition(credential == nil && PairingStation.seen == ["challenge"] && later.screen == "study-mac")
        PairingStation.foreign = false

        // Removed in Admin: the Mac is a browser screen again, and comes back if the station accepts it.
        PairingStation.removed = true
        credential = try? await later.signIn()
        precondition(credential == nil && later.state == .refused("study-mac") && later.screen == nil && changes == 2)
        PairingStation.removed = false
        credential = try await later.signIn()
        precondition(credential != nil && later.screen == "study-mac" && changes == 3)
        // Pairing again uses a new key.
        PairingStation.removed = true
        _ = try? await later.signIn()
        PairingStation.approved = false
        more = await later.askOnce(server)
        precondition(more && PairingStation.key != offered)

        // By an installer: no code, and the pairing in use stays until the new key works.
        defaults.removePersistentDomain(forName: suite)
        kept = [:]
        PairingStation.reset()
        let installed = pairing()
        var answer = try await installed.install(["check", "study-mac"])
        precondition(answer.paired == false && PairingStation.seen.isEmpty)
        let key = try await installed.install(["offer"]).publicKey!
        let same = try await pairing().install(["offer"]).publicKey
        precondition(same == key && installed.screen == nil)
        let wrong = try? await installed.install(["accept", "study-mac", "fixture", "screen.other"])
        precondition(wrong == nil && PairingStation.seen.isEmpty)
        PairingStation.key = key
        PairingStation.removed = true
        let early = try? await installed.install(["accept", "study-mac", "fixture", "screen.study-mac"])
        precondition(early == nil && installed.screen == nil)
        PairingStation.removed = false
        answer = try await installed.install(["accept", "study-mac", "fixture", "screen.study-mac"])
        precondition(answer.paired == true && installed.screen == "study-mac")
        answer = try await pairing().install(["check", "study-mac"])
        precondition(answer.paired == true)
        answer = try await pairing().install(["check", "den-mac"])
        precondition(answer.paired == false)
        let next = try await pairing().install(["offer"]).publicKey
        precondition(next != key && pairing().screen == "study-mac")
        // The app was showing a code meanwhile: it takes the pairing and does not write over it.
        defaults.removePersistentDomain(forName: suite)
        kept = [:]
        PairingStation.reset()
        let showing = pairing()
        more = await showing.askOnce(server)
        precondition(more && showing.screen == nil)
        PairingStation.key = try await pairing().install(["offer"]).publicKey!
        _ = try await pairing().install(["accept", "study-mac", "fixture", "screen.study-mac"])
        PairingStation.seen = []
        more = await showing.askOnce(server)
        precondition(!more && showing.screen == "study-mac" && PairingStation.seen.isEmpty && pairing().screen == "study-mac")
        // An older version kept it among the settings. It moves out of them once and still works.
        let name = ReaderPairing.place("companion"), old = kept[name]!
        kept = [:]
        defaults.set(old, forKey: name)
        PairingStation.seen = []
        let moved = pairing()
        credential = try await moved.signIn()
        precondition(moved.screen == "study-mac" && credential != nil && kept[name] == old && defaults.data(forKey: name) == nil)
        precondition(defaults.dictionaryRepresentation().keys.allSatisfy { !$0.hasPrefix("reader.station.") }, "Nothing is left where any program can read it")
        precondition(ReaderPairing.names("screen.study-mac.2", "study-mac") && !ReaderPairing.names("screen.study-mac.x", "study-mac"))
    }

    /// Answers for a Mac that belongs to somebody, or to nobody.
    final class OwnerStation: URLProtocol {
        static var owned = true
        static var asked: URLRequest?
        override class func canInit(with request: URLRequest) -> Bool { true }
        override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
        override func stopLoading() {}
        override func startLoading() {
            let path = request.url!.path, signsIn = path == "/api/v1/auth/device-session"
            if signsIn { Self.asked = request } else { precondition(request.value(forHTTPHeaderField: "Authorization") == "Bearer owner-token") }
            let body = signsIn ? (Self.owned ? #"{"user":"pat","renewed":true,"token":"owner-token"}"# : #"{"code":"unauthenticated"}"#)
                : path.hasSuffix("/sessions") ? #"{"sessions":[{"username":"pat","current":true}]}"# : #"{"householdName":"Home","householdId":"fixture","needsSetup":false}"#
            client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: signsIn && !Self.owned ? 401 : 200, httpVersion: nil,
                headerFields: ["Content-Type": "application/json"])!, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(body.utf8))
            client?.urlProtocolDidFinishLoading(self)
        }
    }

    @MainActor static func checkOwner() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [OwnerStation.self]
        let client = SessionClient(configuration: config)
        let signedIn = try await client.ownerSession(server: session.server, screen: "study-mac", credential: "dss1~fixture")
        precondition(signedIn?.account.username == "pat" && signedIn?.token == "owner-token")
        let asked = OwnerStation.asked!
        precondition(asked.httpMethod == "POST" && asked.value(forHTTPHeaderField: "X-Dayside-Device") == "fleet:study-mac")
        precondition(asked.value(forHTTPHeaderField: "Authorization") == "Bearer dss1~fixture")
        OwnerStation.owned = false
        let nobody = try await client.ownerSession(server: session.server, screen: "study-mac", credential: "dss1~fixture")
        precondition(nobody == nil, "The form is shown")
    }

    /// Paired while the app runs: the browser screen says it is gone, and the household screen appears.
    @MainActor static func checkBecome() {
        let bench = Bench().connected()
        let before = bench.socket
        bench.receiver.become(identity.paired(as: "study-mac"))
        precondition(before.closed && before.frames("command-handler-presence:" + identity.id).last?["online"] as? Bool == false)
        precondition(bench.sockets.count == 2)
        bench.receiver.connectionOpened(bench.socket)
        precondition(bench.socket.sent[0]["topics"] as? [String] == ["screen:study-mac"])
        precondition(bench.socket.frames("device-state").first?["deviceId"] as? String == "study-mac")
        precondition(bench.socket.frames("command-handler-presence:study-mac").first?["online"] as? Bool == true)
        bench.receiver.become(bench.receiver.identity)
        precondition(bench.sockets.count == 2)
        bench.receiver.stop()
    }

    static func checkAnnounce() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [AnnounceProtocol.self]
        try await ReaderStation.announce(client: SessionClient(configuration: config), session: session, identity: identity)
        precondition(AnnounceProtocol.seen.count == 1)
        let request = AnnounceProtocol.seen[0]
        precondition(request.httpMethod == "POST" && request.url?.path == "/api/v1/media/screens/announce")
        precondition(request.url?.query == nil)
        precondition(request.value(forHTTPHeaderField: "Authorization") == "Bearer fixture-secret")
        let body = try JSONSerialization.jsonObject(with: AnnounceProtocol.bodies[0]) as? [String: String]
        precondition(body == ["id": "browser:a1b2c3d4e5f60718", "name": "Study Mac"])
        let games = try await ReaderStation.games(client: SessionClient(configuration: config), session: session)
        precondition(games == ["gb:web", "snes:web"])
        let upgrade = LiveSocket.request(session.server, session.token)!
        precondition(upgrade.url?.absoluteString == "wss://test.example/ws")
        precondition(upgrade.value(forHTTPHeaderField: "Authorization") == "Bearer fixture-secret")
        precondition(upgrade.value(forHTTPHeaderField: "Origin") == "https://test.example")
    }

    /// Stands in for the socket, the clock and the station, and records what the receiver does.
    @MainActor final class Bench {
        final class Socket: LiveConnection {
            let unsent = 0
            var sent: [[String: Any]] = []
            var closed = false
            func send(_ text: String) {
                sent.append((try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any] ?? [:])
            }
            func close() { closed = true }
            func frames(_ topic: String) -> [[String: Any]] { sent.filter { $0["topic"] as? String == topic } }
        }
        struct Timer { let delay: TimeInterval; let action: () -> Void; var cancelled = false }
        var sockets: [Socket] = []
        var timers: [Timer] = []
        var announces = 0
        var logs: [String] = []
        var opened: [ReaderDocument] = []
        var closes = 0
        var reloads = 0
        var accepts = true
        var now = ISO8601DateFormatter().date(from: "2030-01-01T00:00:10Z")!
        lazy var receiver: ReaderReceiver = {
            let receiver = ReaderReceiver(identity: ReaderChecks.identity, environment: .init(
                connect: { [unowned self] _, _ in let socket = Socket(); self.sockets.append(socket); return socket },
                announce: { [unowned self] _, _ in self.announces += 1 },
                after: { [unowned self] delay, action in
                    self.timers.append(Timer(delay: delay, action: action))
                    let index = self.timers.count - 1
                    return { [unowned self] in self.timers[index].cancelled = true }
                },
                now: { [unowned self] in self.now },
                log: { [unowned self] event, _ in self.logs.append(event) }))
            receiver.open = { [unowned self] document in self.opened.append(document); return self.accepts }
            receiver.close = { [unowned self] in self.closes += 1 }
            receiver.reload = { [unowned self] in self.reloads += 1 }
            return receiver
        }()
        var socket: Socket { sockets.last! }
        var pending: [TimeInterval] { timers.filter { !$0.cancelled }.map(\.delay) }
        /// Runs the newest live timer with this delay, as if that much time had passed.
        func fire(_ delay: TimeInterval) {
            guard let index = timers.lastIndex(where: { !$0.cancelled && $0.delay == delay }) else {
                preconditionFailure("No timer waiting \(delay) s")
            }
            timers[index].cancelled = true
            timers[index].action()
        }
        func connected() -> Bench {
            receiver.start(session: ReaderChecks.session)
            receiver.connectionOpened(socket)
            return self
        }
        func command(_ id: String, _ rest: String, ts: String = "2030-01-01T00:00:09.000Z") {
            receiver.connectionReceived(socket, text: #"{"type":"command","commandId":"\#(id)","ts":"\#(ts)",\#(rest)}"#)
        }
    }

    @MainActor static func checkPresence() {
        let idle = Bench()
        _ = idle.receiver
        precondition(idle.sockets.isEmpty && idle.announces == 0 && idle.timers.isEmpty)

        let bench = Bench()
        bench.receiver.start(session: session)
        precondition(bench.sockets.count == 1 && bench.announces == 1 && bench.socket.sent.isEmpty)
        bench.receiver.connectionOpened(bench.socket)
        let subscribe = bench.socket.sent[0]
        precondition(subscribe["type"] as? String == "bus_command" && subscribe["action"] as? String == "subscribe")
        precondition(subscribe["topics"] as? [String] == ["screen:browser:a1b2c3d4e5f60718"])
        let presence = bench.socket.frames("command-handler-presence:browser:a1b2c3d4e5f60718")
        precondition(presence.count == 1 && presence[0]["online"] as? Bool == true)
        precondition(presence[0]["deviceId"] as? String == identity.id && presence[0]["ts"] is String)
        let capabilities = presence[0]["capabilities"] as? [String: [String]]
        precondition(capabilities?["load"] == ["display"] && capabilities?["transport"] == [])
        precondition(capabilities?["reading"] == ["turn", "goTo", "zoom", "fit", "pan", "view", "layout", "close"])
        let state = bench.socket.frames("device-state")
        precondition(state.count == 1 && state[0]["deviceId"] as? String == identity.id && state[0]["reason"] as? String == "initial")
        precondition((state[0]["snapshot"] as? [String: Any])?["state"] as? String == "idle")
        precondition(bench.logs.contains("reader.announced"))
        precondition(!bench.socket.sent.contains { "\($0)".contains("fixture-secret") })

        // State every 5 s, presence every 10 s, the registry every 60 s.
        for _ in 0..<12 { bench.fire(5) }
        precondition(bench.socket.frames("device-state").count == 13)
        precondition(bench.socket.frames("command-handler-presence:browser:a1b2c3d4e5f60718").count == 7)
        precondition(bench.announces == 2)

        // Sign-out says so at once, closes the reader and leaves nothing running.
        bench.receiver.stop()
        let last = bench.socket.sent.last!
        precondition(last["online"] as? Bool == false && last["capabilities"] == nil)
        precondition(bench.socket.closed && bench.closes == 1 && bench.pending.isEmpty)
        bench.receiver.wake()
        precondition(bench.sockets.count == 1)
    }

    @MainActor static func checkDelivery() {
        let bench = Bench().connected()
        let play = #""command":"display","params":{"contentId":"komga:7","page":125,"range":[125,128]}"#
        bench.command("c1", play)
        precondition(bench.opened == [ReaderDocument(contentId: "komga:7", page: 125, range: 125...128)])
        let ack = bench.socket.frames("device-ack")
        precondition(ack.count == 1 && ack[0]["commandId"] as? String == "c1" && ack[0]["ok"] as? Bool == true)
        precondition(ack[0]["deviceId"] as? String == identity.id && ack[0]["appliedAt"] is String)

        // The same command twice runs once. A command the reader does not take is refused at once.
        let other = Bench().connected()
        other.accepts = false
        other.command("c2", play)
        other.command("c2", play)
        precondition(other.opened == [ReaderDocument(contentId: "komga:7", page: 125, range: 125...128)])
        let failed = other.socket.frames("device-ack")
        precondition(failed.count == 1 && failed[0]["ok"] as? Bool == false && failed[0]["code"] as? String == "COMMAND_FAILED")
        other.command("c3", #""command":"transport","params":{"action":"pause"}"#)
        let refused = other.socket.frames("device-ack").last!
        precondition(refused["ok"] as? Bool == false && refused["code"] as? String == "UNSUPPORTED")

        other.command("c3b", #""command":"reading","params":{"action":"turn","to":"next"}"#)
        let idle = other.socket.frames("device-ack").last!
        precondition(idle["code"] as? String == "NO_DOCUMENT" && idle["error"] as? String == "No document is open on this screen")

        // An old command is dropped with a log line and no answer; nothing opens late.
        other.command("c4", play, ts: "2029-12-31T23:59:09.000Z")
        precondition(other.opened.count == 1 && other.socket.frames("device-ack").count == 3)
        precondition(other.logs.contains("reader.command_stale"))
        other.command("c5", play, ts: "2029-12-31T23:59:11.000Z")
        precondition(other.opened.count == 2)

        // Picked in the app's own search, it opens the same way, and the page is the screen from then on.
        let own = Bench().connected()
        let frames = own.socket.sent.count
        precondition(own.receiver.show(ReaderDocument(contentId: "komga:7")) && own.opened.map(\.contentId) == ["komga:7"])
        precondition(own.logs.contains("reader.document_requested") && own.socket.sent.count == frames)
        own.accepts = false
        precondition(!own.receiver.show(ReaderDocument(contentId: "komga:8")) && own.logs.contains("reader.open_failed"))
        let signedOut = Bench()
        precondition(!signedOut.receiver.show(ReaderDocument(contentId: "komga:7")) && signedOut.opened.isEmpty)
    }

    @MainActor static func checkHandover() {
        // While a document is open the page is the screen: the app says nothing and takes nothing.
        let bench = Bench().connected()
        let play = #""command":"display","params":{"contentId":"komga:7","page":125,"range":[125,128]}"#
        bench.command("c1", play)
        let before = bench.socket.sent.count
        bench.fire(5); bench.fire(5)
        bench.command("c2", play)
        precondition(bench.socket.sent.count == before && bench.opened.count == 1)
        // When the window closes the app answers for the screen again, at once and once more shortly after.
        bench.receiver.pageReleased()
        let presence = bench.socket.frames("command-handler-presence:browser:a1b2c3d4e5f60718")
        precondition(presence.count == 2 && presence.last?["online"] as? Bool == true)
        bench.fire(2)
        precondition(bench.socket.frames("command-handler-presence:browser:a1b2c3d4e5f60718").count == 3)
        bench.command("c3", play)
        precondition(bench.opened.count == 2)
    }

    @MainActor static func checkReconnect() {
        let bench = Bench().connected()
        var waits: [TimeInterval] = []
        for _ in 0..<5 {
            let lost = bench.socket
            bench.receiver.connectionLost(lost)
            let wait = bench.pending
            precondition(wait.count == 1)
            waits.append(wait[0])
            bench.fire(wait[0])
            precondition(bench.socket !== lost)
        }
        precondition(waits == [1, 2, 5, 15, 15] && bench.sockets.count == 6)
        // A connection that works starts the schedule again, and announces again.
        bench.receiver.connectionOpened(bench.socket)
        precondition(bench.socket.frames("command-handler-presence:browser:a1b2c3d4e5f60718").count == 1)
        bench.receiver.connectionLost(bench.socket)
        precondition(bench.pending == [1])
        // A stale socket's events are not acted on.
        bench.receiver.connectionLost(bench.sockets[0])
        precondition(bench.pending == [1])

        // Waking reconnects at once, without waiting out the schedule.
        let count = bench.sockets.count
        bench.receiver.wake()
        precondition(bench.sockets.count == count + 1 && bench.pending.isEmpty)
        bench.receiver.connectionOpened(bench.socket)
        let live = bench.socket
        bench.receiver.wake()
        precondition(live.closed && bench.socket !== live)

        // Going to sleep says so and stays away until the Mac wakes, whatever the network does.
        bench.receiver.connectionOpened(bench.socket)
        let sleeping = bench.sockets.count
        bench.receiver.rest()
        precondition(bench.socket.sent.last?["online"] as? Bool == false && bench.socket.closed && bench.pending.isEmpty)
        bench.receiver.networkChanged()
        precondition(bench.sockets.count == sleeping)
        bench.receiver.wake()
        bench.receiver.connectionOpened(bench.socket)
        bench.receiver.networkChanged()
        precondition(bench.sockets.count == sleeping + 2)

        var route = NetworkRoute()
        precondition(!route.changed(to: "en0 a") && !route.changed(to: "en0 a"))
        precondition(route.changed(to: "en0 b") && !route.changed(to: nil) && route.changed(to: "en0 b"))

        // Sign-out during a wait cancels it.
        bench.receiver.connectionLost(bench.socket)
        bench.receiver.stop()
        precondition(bench.pending.isEmpty && bench.closes == 1)
        bench.receiver.connectionOpened(bench.socket)
        precondition(bench.socket.sent.isEmpty)
    }

    @MainActor static func checkPageMessages() {
        let bench = Bench().connected()
        bench.receiver.pageMessage(["type": "open"])
        precondition(bench.logs.contains("reader.document_opened") && bench.closes == 0)
        bench.receiver.pageMessage(["type": "close"])
        precondition(bench.closes == 1)
        bench.receiver.pageMessage(["type": "dance"])
        bench.receiver.pageMessage("open")
        precondition(bench.closes == 1 && bench.logs.filter { $0 == "reader.message_ignored" }.count == 2)
    }

    /// A page that never shows its document is asked for twice more, then the app takes the screen back.
    @MainActor static func checkStuckPage() {
        let show = #""command":"display","params":{"contentId":"komga:7"}"#
        let bench = Bench().connected()
        bench.command("c1", show)
        bench.fire(ReaderReceiver.patience)
        bench.fire(ReaderReceiver.patience)
        precondition(bench.reloads == 2 && bench.closes == 0)
        bench.fire(ReaderReceiver.patience)
        precondition(bench.reloads == 2 && bench.closes == 1 && bench.logs.last == "reader.page_gave_up")
        bench.receiver.pageReleased()
        bench.command("c2", show)
        precondition(bench.opened.count == 2)
        // A document that shows, a closed window and a sign-out each end the wait.
        bench.receiver.pageMessage(["type": "open"])
        precondition(!bench.pending.contains(ReaderReceiver.patience))
        bench.receiver.pageReleased()
        bench.command("c3", show)
        bench.receiver.pageReleased()
        precondition(!bench.pending.contains(ReaderReceiver.patience))
        bench.command("c4", show)
        bench.receiver.stop()
        precondition(bench.pending.isEmpty)
    }

    /// The reader has its own Space: a normal window that can go full screen, never one that floats
    /// over other apps or joins their Spaces.
    @MainActor static func checkWindow() {
        let defaults = UserDefaults(suiteName: "reader-checks-window")!
        let window = ReaderWindow(identity: identity, settings: ReaderSettings(defaults: defaults)).makeWindow()
        precondition(window.level == .normal && window.styleMask.isSuperset(of: [.titled, .closable, .resizable]))
        precondition(window.collectionBehavior.contains(.fullScreenPrimary))
        precondition(window.collectionBehavior.isDisjoint(with: [.fullScreenAuxiliary, .stationary, .canJoinAllSpaces]))
        precondition(window.title == "Dayside Station" && !window.isVisible)
    }

    /// Leaves what the app says to the station, and the script it gives the page, for the caller to hold
    /// against the station's own contracts.
    @MainActor static func writeFrames() throws {
        guard let path = ProcessInfo.processInfo.environment["READER_FRAMES"] else { return }
        let bench = Bench().connected()
        bench.command("c1", #""command":"reading","params":{"action":"turn","to":"next"}"#)
        bench.command("c2", #""command":"display","params":{"contentId":"komga:7"}"#)
        let socket = bench.socket
        bench.receiver.pageReleased()
        bench.receiver.rest()
        let url = ReaderPage.url(server: session.server, document: ReaderDocument(contentId: "komga:7", page: 125, range: 125...128))!
        let record: [String: Any] = ["frames": socket.sent, "script": ReaderPage.script(identity), "url": url.absoluteString,
                                     "report": PairingStation.report!]
        try JSONSerialization.data(withJSONObject: record).write(to: URL(fileURLWithPath: path))
    }

    // MARK: Reading controls

    /// A made-up station with some screens. Records every request in order.
    final class StationProtocol: URLProtocol {
        static let lock = NSLock()
        static var screens = "[]"
        static var sessions: [String: String] = [:]
        static var postStatus = 200
        static var away: Set<String> = []
        static var refused: Set<String> = []
        static var seen: [String] = []
        static var posts: [[String: String]] = []

        static func reset() { screens = "[]"; sessions = [:]; postStatus = 200; seen = []; posts = []; away = []; refused = [] }

        override class func canInit(with request: URLRequest) -> Bool { true }
        override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
        override func startLoading() {
            Self.lock.lock()
            defer { Self.lock.unlock() }
            precondition(request.value(forHTTPHeaderField: "Authorization") == "Bearer fixture-secret")
            precondition(!request.url!.absoluteString.contains("fixture-secret"))
            let path = request.url!.path
            Self.seen.append("\(request.httpMethod!) \(path)")
            if request.httpMethod == "POST" {
                var body = Data()
                let stream = request.httpBodyStream!
                stream.open()
                var buffer = [UInt8](repeating: 0, count: 4096)
                while case let count = stream.read(&buffer, maxLength: buffer.count), count > 0 { body.append(buffer, count: count) }
                stream.close()
                Self.posts.append(try! JSONDecoder().decode([String: String].self, from: body))
                answer(Self.postStatus, #"{"ok":true}"#)
            } else if path == "/api/v1/media/screens" {
                answer(200, #"{"screens":\#(Self.screens)}"#)
            } else if let session = Self.sessions[path] {
                // Without `view=detail` the station sends a short form that leaves out what may be done.
                let short = path.hasSuffix("/activities") && request.url!.query?.contains("view=detail") != true
                answer(200, short ? session.replacingOccurrences(of: #",\{"schema":"controlTarget".*?\]\}\}"#, with: "", options: .regularExpression) : session)
            } else if Self.refused.contains(path) {
                answer(403, "Forbidden")
            } else if Self.away.contains(path) {
                answer(404, #"{"error":"Device not found"}"#)
            } else {
                answer(204, "")
            }
        }
        private func answer(_ status: Int, _ body: String) {
            let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil,
                                           headerFields: ["Content-Type": "application/json"])!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(body.utf8))
            client?.urlProtocolDidFinishLoading(self)
        }
        override func stopLoading() {}
    }

    /// A screen's activities with a document open in it, beside something else that is on.
    static func reading(_ pages: ClosedRange<Int> = 126...126, of total: Int = 128, title: String? = "Sample Monthly",
                        actions: [String] = ["turn", "goTo", "zoom", "fit", "pan", "view", "layout", "close", "move"]) -> String {
        let words = actions.map { "\"\($0)\"" }.joined(separator: ",")
        let named = title.map { #","title":"\#($0)""# } ?? ""
        return #"{"version":1,"deviceId":"den","revision":4,"activities":["#
            + #"{"id":"m","schema":"media.playback","version":1,"label":"Playback","primary":false,"payload":{"state":"playing"},"progress":[]},"#
            + #"{"id":"r","schema":"reading.session","version":1,"label":"Reading","primary":true,"payload":{"workId":"sample:1"\#(named)},"#
            + #""progress":[{"key":"page","kind":"pages","unit":"pages","direction":"up","current":\#(pages.lowerBound),"to":\#(pages.upperBound),"total":\#(total),"rate":0,"advancing":false}],"#
            + #""contexts":[{"schema":"view","version":1,"payload":{"zoom":1,"fit":"page","layout":"single"}},"#
            + #"{"schema":"controlTarget","version":1,"payload":{"activityId":"r","actions":[\#(words)]}}]}]}"#
    }

    @MainActor static func checkReadingControl() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StationProtocol.self]
        let client = SessionClient(configuration: config)
        typealias Station = StationProtocol
        func screen(_ id: String, _ device: String?, _ capabilities: String, online: Bool? = true) -> String {
            #"{"id":"\#(id)","screenId":\#(device.map { "\"\($0)\"" } ?? "null"),"name":"Den","online":\#(online.map { "\($0)" } ?? "null"),"capabilities":\#(capabilities)}"#
        }
        let all = #"{"reading":["turn","goTo","zoom","fit","pan","view","layout","close"]}"#
        var time = Date(timeIntervalSince1970: 0)
        let control = ReadingControl(client: client, now: { time }, pause: { _ in try await Task.sleep(for: .seconds(3600)) })
        await control.refresh()
        precondition(Station.seen.isEmpty)
        control.sessionChanged(session, ownScreen: identity.id)

        // No screen reading: no row. A screen that is away or takes no reading is not asked.
        Station.screens = "[" + [screen("fleet:den", "den", all), screen("fleet:off", "off", all, online: false),
                                 screen("fleet:tv", "tv", #"{"load":["display"]}"#)].joined(separator: ",") + "]"
        await control.refresh()
        precondition(control.place == nil)
        precondition(Station.seen == ["GET /api/v1/media/screens", "GET /api/v1/device/den/activities"])

        // A screen that is reading gives the row its title, place and controls.
        Station.sessions["/api/v1/device/den/activities"] = reading()
        await control.refresh()
        precondition(control.place == ReadingPlace(screen: "den", screenName: "Den", title: "Sample Monthly",
                                                   pages: [126], pageCount: 128, actions: ReadingAction.allCases))
        precondition(control.place?.position == "126 / 128")
        // From then on only that screen is asked.
        Station.seen = []
        await control.refresh()
        precondition(Station.seen == ["GET /api/v1/device/den/activities"])

        // Next sends one command with an ID of its own each time.
        Station.seen = []
        await control.press(.next, from: "check").value
        await control.press(.previous, from: "check").value
        await control.press(.zoomIn, from: "check").value
        precondition(Station.seen == Array(repeating: "POST /api/v1/device/den/reading", count: 3))
        precondition(Station.posts.map { "\($0["action"]!) \($0["to"]!)" } == ["turn next", "turn prev", "zoom in"])
        precondition(Set(Station.posts.map { $0["commandId"]! }).count == 3)

        // A refusal shows and is not sent again.
        Station.posts = []
        Station.postStatus = 409
        await control.press(.next, from: "check").value
        precondition(Station.posts.count == 1 && control.problem == "Den is not connected.")
        Station.postStatus = 200

        // A shortcut long after the last look checks first.
        time += 60
        Station.seen = []
        await control.press(.next, from: "check").value
        precondition(Station.seen == ["GET /api/v1/device/den/activities", "POST /api/v1/device/den/reading"])
        precondition(control.problem == nil)

        // Close sends no `to`, and the row goes when the document does.
        Station.posts = []
        Station.sessions = [:]
        await control.press(.close, from: "check").value
        precondition(Station.posts.count == 1 && Station.posts[0]["action"] == "close" && Station.posts[0]["to"] == nil)
        precondition(control.place == nil)
        await control.press(.next, from: "check").value
        precondition(Station.posts.count == 1)

        // The list says nothing about a browser screen's connection, so its activities are asked, under its whole
        // ID. One that is not there is not asked again until the next full look.
        let own = "/api/v1/device/\(identity.id)/activities"
        Station.screens = "[" + [screen("browser:gone", nil, "null", online: nil), screen("fleet:new", "new", "null", online: nil),
                                 screen(identity.id, nil, "null", online: nil)].joined(separator: ",") + "]"
        Station.away = ["/api/v1/device/browser:gone/activities"]
        Station.seen = []
        await control.refresh(everyScreen: true)
        await control.refresh()
        precondition(Station.seen == ["GET /api/v1/media/screens", "GET \(own)", "GET /api/v1/device/browser:gone/activities",
                                      "GET /api/v1/media/screens", "GET \(own)"])
        Station.sessions = [own: reading()]
        await control.refresh()
        precondition(control.place?.screen == identity.id && control.place?.actions == ReadingAction.allCases)

        // A screen that takes only page turns gets only those.
        Station.screens = "[" + screen("fleet:den", "den", all) + "," + screen(identity.id, nil, #"{"reading":["turn"]}"#) + "]"
        Station.sessions = [own: reading(2...3, of: 9, title: nil, actions: ["turn"])]
        await control.refresh(everyScreen: true)
        precondition(control.place?.actions == [.next, .previous] && control.place?.screen == identity.id)
        precondition(control.place?.position == "2–3 / 9" && control.place?.title == "Document")
        Station.posts = []
        await control.press(.zoomIn, from: "check").value
        precondition(Station.posts.isEmpty)

        // A screen whose activities this user may not read gives no row, and is not asked again.
        Station.refused = [own]
        Station.sessions = [:]
        await control.refresh(everyScreen: true)
        precondition(control.place == nil)
        Station.seen = []
        await control.refresh()
        await control.refresh(everyScreen: true)
        precondition(!Station.seen.contains("GET \(own)"), "Opening the panel again does not ask it again")
        Station.refused = []
        // The right may be given later, so a refusal does not last.
        time += ReadingControl.refusalLasts
        await control.refresh()
        precondition(Station.seen.contains("GET \(own)"))

        // Looks when the popover opens and stops when it closes.
        let center = NotificationCenter()
        control.followPopover(center)
        precondition(!control.isLooking)
        center.post(name: NSPopover.willShowNotification, object: nil)
        precondition(control.isLooking)
        center.post(name: NSPopover.willCloseNotification, object: nil)
        precondition(!control.isLooking)

        // Somebody who may not control the screen sees the place and no buttons.
        Station.sessions = [own: reading(actions: [])]
        await control.refresh(everyScreen: true)
        precondition(control.place?.position == "126 / 128" && control.place?.actions == [])

        // A screen that never said what it takes is asked too. Sign-out clears the row.
        Station.screens = "[" + screen("fleet:den", "den", "null") + "]"
        Station.sessions = ["/api/v1/device/den/activities": reading()]
        await control.refresh(everyScreen: true)
        precondition(control.place?.actions == ReadingAction.allCases)
        control.sessionChanged(nil, ownScreen: nil)
        precondition(control.place == nil)
    }

    /// The row takes no room, not even a gap, while nothing is being read.
    @MainActor static func checkReadingRow() {
        let control = ReadingControl(client: SessionClient())
        func height(_ row: Bool) -> CGFloat {
            NSHostingView(rootView: VStack(spacing: 14) {
                if row { AnyView(ReadingRow(control: control)) }
                Text("Home")
            }).fittingSize.height
        }
        precondition(height(true) == height(false))
    }
}
