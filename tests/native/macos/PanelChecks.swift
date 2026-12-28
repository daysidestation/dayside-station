import DesktopCore
import DesktopShell
import Foundation
@testable import FoodCapture
@testable import HomeLine
@testable import Remote
@testable import ThisMac

/// Checks for the full view's own pages: the media remote and the drawing of this Mac's monitors.
enum PanelChecks {
    @MainActor static func run() async throws {
        try await checkRemote()
        try await checkSearch()
        try await checkHomeLine()
        checkCapture()
        checkMonitorLayout()
        precondition(["00:05", "13:00", "23:59"].allSatisfy { ReminderTime.text(ReminderTime.date($0)) == $0 })
        checkSections()
    }

    @MainActor static func checkHomeLine() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [HouseStation.self]
        let line = HouseholdLine(client: SessionClient(configuration: config))
        line.sessionChanged(ReaderChecks.session)
        HouseStation.answers["/api/v1/device"] =
            #"{"devices":[{"id":"den","name":"Den TV","capabilities":{"videoCall":true}},{"id":"lamp","capabilities":{"videoCall":false}},{"id":"old"}]}"#
        await line.load()
        precondition(line.callable.map(\.id) == ["den"])
        line.sessionChanged(nil)
        precondition(line.devices == nil)
        // Only the station's own pages load, and only they get the camera.
        let server = ReaderChecks.session.server
        precondition(StationWindow.isStation(server.appending(path: "call"), server))
        precondition(!StationWindow.isStation(URL(string: "https://elsewhere.example/call")!, server))
    }

    @MainActor static func checkRemote() async throws {
        typealias Station = HouseStation
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [Station.self]
        let suite = "panel-checks.\(UUID().uuidString)", defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let house = HouseholdScreens(client: SessionClient(configuration: config), defaults: defaults)
        await house.refresh()
        precondition(Station.seen.isEmpty, "Signed out, nothing is asked")
        house.sessionChanged(ReaderChecks.session)

        Station.answers["/api/v1/media/screens"] = #"""
        {"screens":[
          {"id":"fleet:den","screenId":"den","name":"Den TV","room":"Den","online":true,"capabilities":{"transport":["play","pause","seekAbs"],"config":["volume"]}},
          {"id":"fleet:lamp","screenId":"lamp","name":"Lamp","online":true,"capabilities":null},
          {"id":"fleet:mac","screenId":"mac","name":"Mac","online":true,"capabilities":{"transport":[]}},
          {"id":"fleet:off","screenId":"off","name":"Off","online":false},
          {"id":"browser:gone","name":"Old tab","online":null}]}
        """#
        Station.answers["/api/v1/device/den/session"] =
            #"{"state":"playing","position":61.5,"currentItem":{"title":"Rivers","grandparentTitle":"Planet","duration":3000,"format":"dash_video"},"config":{"volume":30}}"#
        Station.answers["/api/v1/device/lamp/session"] = #"{"state":"paused","position":0,"currentItem":{"title":"Song"}}"#
        Station.answers["/api/v1/device/mac/session"] = #"{"state":"paused","currentItem":{"title":"Monthly","format":"readable_paged"}}"#
        await house.refresh()
        precondition(house.screens.map(\.title) == ["Den TV", "Lamp", "Mac", "Off"], "A closed tab is not a device")
        precondition(!Station.seen.contains("GET /api/v1/device/off/session"), "A device that is off is not asked")
        precondition(house.playing.map(\.screen.title) == ["Den TV", "Lamp"], "A document has its own row")
        precondition(house.shown?.session.title == "Rivers" && house.shown?.session.detail == "Planet")
        precondition(house.targets.map(\.title) == ["Den TV", "Lamp", "Off"], "Those that are off come last")
        house.startedOn(house.screens[3])
        precondition(house.targets.map(\.title) == ["Off", "Den TV", "Lamp"], "The last one used comes first")
        Station.answers["/api/v1/device/lamp/session"] = #"{"state":"ended","currentItem":{"title":"Song"}}"#
        await house.refresh()
        precondition(house.playing.map(\.screen.title) == ["Den TV"], "A screen that has finished is not active")
        Station.answers["/api/v1/device/lamp/session"] = #"{"state":"paused","position":0,"currentItem":{"title":"Song"}}"#
        await house.refresh()
        house.picked = "fleet:lamp"
        precondition(house.shown?.session.title == "Song")

        // One press is one command. A control the screen does not take sends nothing.
        let den = house.screens[0], lamp = house.screens[1]
        Station.seen = []; Station.bodies = []
        await house.press(.pause, on: den)?.value
        await house.press(.seek(to: 90), on: den)?.value
        await house.setVolume(140, on: den)?.value
        precondition(house.press(.next, on: den) == nil && house.setVolume(10, on: lamp) == nil)
        precondition(Station.seen.filter { !$0.hasPrefix("GET") } == [
            "POST /api/v1/device/den/session/transport", "POST /api/v1/device/den/session/transport", "PUT /api/v1/device/den/session/volume"])
        precondition(Station.bodies.map { $0["action"] as? String } == ["pause", "seekAbs", nil])
        precondition(Station.bodies[1]["value"] as? Double == 90 && Station.bodies[2]["level"] as? Int == 100)
        precondition(Set(Station.bodies.compactMap { $0["commandId"] as? String }).count == 3)

        Station.refuse = 409
        await house.press(.pause, on: den)?.value
        precondition(house.trouble == "Den TV is not connected." && house.problem == nil)
        Station.refuse = nil
        precondition(RemoteControls.clock(61) == "1:01" && RemoteControls.clock(3725) == "1:02:05")
        house.sessionChanged(nil)
        precondition(house.playing.isEmpty && house.screens.isEmpty)
    }

    @MainActor static func checkSearch() async throws {
        typealias Station = HouseStation
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [Station.self]
        let search = MediaSearch(client: SessionClient(configuration: config))
        search.sessionChanged(ReaderChecks.session)
        Station.seen = []
        search.text = " p "
        await search.search()
        precondition(Station.seen.isEmpty, "One letter asks nothing")
        Station.answers["/api/v1/content/query/search"] = #"""
        {"items":[{"id":"plex:1","title":"Planet","itemType":"container","metadata":{"type":"show","year":2006}},
          {"id":"plex:2","title":"Mars","metadata":{"type":"track","artist":"Holst","parentTitle":"The Planets"}}]}
        """#
        search.text = "a + b"
        await search.search()
        precondition(search.results.map(\.id) == ["plex:1", "plex:2"], "Both sources answer, and nothing is listed twice")
        precondition(search.results.map(\.detail) == ["Show", "Track. Holst"] && search.answered == "a + b")
        precondition(Station.queries.contains { $0.contains("text=a%20%2B%20b") })

        // A screen in use is replaced only after a yes, and a press is never sent twice.
        let den = try JSONDecoder().decode(HouseholdScreen.self, from: Data(#"{"id":"fleet:den","screenId":"den","name":"Den TV"}"#.utf8))
        let found = search.results
        Station.queries = []
        await search.search()
        precondition(Station.queries.isEmpty, "Coming back to the page does not search again")
        Station.refuseLoad = 409
        await search.play(search.results[0], on: den)
        precondition(search.sending == .busy(search.results[0], den))
        Station.refuseLoad = nil
        Station.answers["/api/v1/device/den/load"] = #"{"ok":true}"#
        await search.play(search.results[0], on: den, replacing: true)
        precondition(search.sending == .started(screen: "Den TV") && Station.queries.count == 2)
        precondition(search.text.isEmpty && search.results.isEmpty, "Once it plays, the search makes room for the remote")
        precondition(Station.queries.allSatisfy { $0.contains("play=plex:1") && $0.contains("ifBusy=ask") && $0.contains("deferredRetry=0") })
        precondition(!Station.queries[0].contains("replaceOk") && Station.queries[1].contains("replaceOk=1"))
        Station.answers["/api/v1/device/den/load"] = #"{"ok":false}"#
        await search.play(found[1], on: den)
        precondition(search.sending == .failed("Den TV did not start it."))
        search.sessionChanged(nil)
        precondition(search.results.isEmpty && search.text.isEmpty && search.sending == nil)
    }

    static func checkCapture() {
        // Even sizes, never larger than a household screen shows, and a small window is not blown up.
        precondition(ScreenCapture.fitted(CGSize(width: 1920, height: 1080), scale: 2) == CGSize(width: 1920, height: 1080))
        precondition(ScreenCapture.fitted(CGSize(width: 1080, height: 1920), scale: 1) == CGSize(width: 606, height: 1080))
        precondition(ScreenCapture.fitted(CGSize(width: 301, height: 201), scale: 1) == CGSize(width: 300, height: 200))
        precondition(ScreenCapture.byteStream(Data([0, 0, 0, 2, 9, 8, 0, 0, 0, 1, 7])) == Data([0, 0, 0, 1, 9, 8, 0, 0, 0, 1, 7]))
        precondition(ScreenCapture.byteStream(Data([0, 0, 0, 9, 1])).isEmpty, "A length past the end is dropped")
    }

    static func checkMonitorLayout() {
        precondition(monitorLayout([], in: CGSize(width: 100, height: 100)).isEmpty)
        // A wide monitor with an upright one on its right, lower by 500: y points up in macOS and down in the drawing.
        let places = monitorLayout([CGRect(x: 0, y: 0, width: 2000, height: 1000), CGRect(x: 2000, y: -500, width: 1000, height: 2000)],
                                   in: CGSize(width: 300, height: 400))
        precondition(places == [CGRect(x: 0, y: 50, width: 200, height: 100), CGRect(x: 200, y: 0, width: 100, height: 200)])
    }

    @MainActor static func checkSections() {
        ThisMac.Registration.install()
        Remote.Registration.install()
        HomeLine.Registration.install()
        precondition(AppSection.items.map(\.id) == ["media", "calls", "this-mac", "devices"], "Menu order, not install order")
        precondition(HomeSection.items.contains { $0.id == "media" })
    }

    final class HouseStation: URLProtocol {
        static var answers: [String: String] = [:]
        static var seen: [String] = []
        static var bodies: [[String: Any]] = []
        static var refuse: Int?
        static var queries: [String] = []
        static var refuseLoad: Int?
        private static let lock = NSLock()
        override class func canInit(with request: URLRequest) -> Bool { true }
        override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
        override func stopLoading() {}
        override func startLoading() {
            let path = request.url!.path, isRead = request.httpMethod == "GET"
            Self.lock.lock()
            defer { Self.lock.unlock() }
            Self.seen.append("\(request.httpMethod!) \(path)")
            if let stream = request.httpBodyStream {
                stream.open()
                Self.bodies.append((try? JSONSerialization.jsonObject(with: stream)) as? [String: Any] ?? [:])
                stream.close()
            }
            if let query = request.url!.query(percentEncoded: true) { Self.queries.append(query) }
            let answer = isRead ? Self.answers[path] : "{}"
            let status = path.hasSuffix("/load") && Self.refuseLoad != nil ? Self.refuseLoad! : !isRead ? Self.refuse ?? 200 : answer == nil ? 404 : 200
            client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil,
                headerFields: ["Content-Type": "application/json"])!, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data((answer ?? "{}").utf8))
            client?.urlProtocolDidFinishLoading(self)
        }
    }
}
