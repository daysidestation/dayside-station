import DesktopCore
@testable import DesktopShell
import Foundation
import SwiftUI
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
            #"{"state":"playing","position":61.5,"currentItem":{"title":"Rivers","grandparentTitle":"Planet","duration":3000,"format":"dash_video"},"config":{"volume":30,"playbackRate":1}}"#
        Station.answers["/api/v1/device/lamp/session"] = #"{"state":"paused","position":0,"currentItem":{"title":"Song"}}"#
        Station.answers["/api/v1/device/mac/session"] = #"{"state":"paused","currentItem":{"title":"Monthly","format":"readable_paged"}}"#
        await house.refresh()
        precondition(house.screens.map(\.title) == ["Den TV", "Lamp", "Mac", "Off"], "A closed tab is not a device")
        precondition(!Station.seen.contains("GET /api/v1/device/off/session"), "A device that is off is not asked")
        precondition(house.playing.map(\.screen.title) == ["Den TV", "Lamp"], "A document has its own row")
        precondition(house.shown?.session.title == "Rivers" && house.shown?.session.detail == "Planet")
        precondition(house.targets.map(\.title) == ["Den TV", "Lamp", "Off"], "Those that are off come last")
        house.startedOn(house.screens[3], MediaResult(id: "plex:1", title: "Film"))
        precondition(house.targets.map(\.title) == ["Off", "Den TV", "Lamp"], "The last one used comes first")
        Station.answers["/api/v1/device/lamp/session"] = #"{"state":"ended","currentItem":{"title":"Song"}}"#
        await house.refresh()
        precondition(house.playing.map(\.screen.title) == ["Den TV"], "A screen that has finished is not active")
        Station.answers["/api/v1/device/lamp/session"] = #"{"state":"paused","position":0,"currentItem":{"title":"Song"}}"#
        await house.refresh()
        house.picked = "fleet:lamp"
        precondition(house.shown?.session.title == "Song")

        // One press is one command. A control the screen does not take sends nothing.
        func on(_ title: String) -> Playing { house.playing.first { $0.screen.title == title }! }
        func sent() -> [String] { Station.seen.filter { !$0.hasPrefix("GET") }.map { $0.replacingOccurrences(of: "/api/v1/device/", with: "") } }
        Station.seen = []; Station.bodies = []
        let pausing = house.press(.pause, on: on("Den TV"))
        precondition(on("Den TV").session.state == "paused", "Shows at once")
        await pausing?.value
        precondition(on("Den TV").session.state == "paused", "And stays until the screen has caught up")
        await house.press(.seek(to: 90), on: on("Den TV"))?.value
        await house.setVolume(140, on: on("Den TV"))?.value
        precondition(house.press(.next, on: on("Den TV")) == nil && house.setVolume(10, on: on("Lamp")) == nil && house.press(.rate(2), on: on("Den TV")) == nil)
        precondition(sent() == ["POST den/session/transport", "POST den/session/transport", "PUT den/session/volume"])
        precondition(Station.bodies.map { $0["action"] as? String } == ["pause", "seekAbs", nil])
        precondition(Station.bodies[1]["value"] as? Double == 90 && Station.bodies[2]["level"] as? Int == 100)
        precondition(Set(Station.bodies.compactMap { $0["commandId"] as? String }).count == 3)

        Station.refuse = 409
        await house.press(.play, on: on("Den TV"))?.value
        precondition(house.trouble == "Den TV is not connected." && house.problem == nil)
        precondition(on("Den TV").session.state == "playing", "What did not happen no longer shows")
        Station.refuse = nil

        // A speaker never says what it takes. What it plays and what it locks decide.
        Station.answers["/api/v1/device/lamp/session"] = #"""
        {"state":"paused","position":0,"currentItem":{"title":"Two","artist":"Band","album":"Songs","duration":200,"format":"audio","queueItemId":"b","terms":{"kind":"music"},"art":{"url":"/cover"}},
         "queue":{"items":[{"queueItemId":"a","title":"One"},{"queueItemId":"b","title":"Two"},{"queueItemId":"c","title":"Three"}],"currentIndex":1},
         "config":{"volume":86,"shuffle":false,"repeat":"all","playbackRate":1,"locked":["shuffle","queueEdit","rate","subtitles","input"]},"actions":null}
        """#
        await house.refresh()
        var lamp = on("Lamp")
        precondition([.play, .stop, .next, .previous, .skip(10), .seek(to: 1)].allSatisfy(lamp.takes) && lamp.takesVolume && lamp.takesRepeat && lamp.takesJump)
        precondition(!lamp.takes(.rate(2)) && !lamp.takesShuffle && !lamp.takesEdit("remove"))
        precondition(lamp.session.detail == "Band, Songs" && lamp.session.cover == "/cover")
        Station.seen = []; Station.bodies = []
        let going = house.press(.next, on: lamp)
        precondition(on("Lamp").session.title == "Three" && on("Lamp").neighbour(1)?.title == "One", "After the last comes the first")
        await going?.value
        lamp = on("Lamp")
        await house.queue(.jump, lamp.session.queue!.items[0], on: lamp)?.value
        await house.setRepeat("one", on: on("Lamp"))?.value
        precondition(house.queue(.remove, lamp.session.queue!.items[0], on: lamp) == nil && house.setShuffle(true, on: lamp) == nil)
        precondition(sent() == ["POST lamp/session/transport", "POST lamp/session/queue/jump", "PUT lamp/session/repeat"], "\(sent())")
        precondition(Station.bodies[0]["action"] as? String == "skipNext" && Station.bodies[1]["queueItemId"] as? String == "a" && Station.bodies[2]["mode"] as? String == "one")

        // The clock runs on while it plays, and a queue can be put in order where the screen allows it.
        Station.answers["/api/v1/device/lamp/session"] = #"""
        {"state":"playing","position":30,"currentItem":{"title":"Two","duration":200,"format":"audio"},
         "queue":{"items":[{"queueItemId":"a","title":"One"},{"queueItemId":"b","title":"Two"},{"queueItemId":"c","title":"Three"}],"currentIndex":1},"config":{"repeat":"off","playbackRate":2}}
        """#
        house.sessionChanged(ReaderChecks.session)
        await house.refresh()
        lamp = on("Lamp")
        precondition(abs((lamp.session.place(at: .now.addingTimeInterval(10)) ?? 0) - 50) < 1 && lamp.session.place(at: .now.addingTimeInterval(900)) == 200)
        precondition(lamp.takes(.rate(2)))
        // A game has no speed, also when the screen names no format for it or an old wrong one.
        for more in [#""format":"game""#, #""contentId":"retroarch:gb/sample-usa""#, #""contentId":"retroarch:gb/sample-usa","format":"video""#] {
            let session = try JSONDecoder().decode(PlayingSession.self, from: Data(#"{"state":"playing","currentItem":{"title":"Sample",\#(more)},"config":{"playbackRate":1}}"#.utf8))
            precondition(!Playing(screen: lamp.screen, session: session).takes(.rate(2)) && session.currentItem?.symbol == "gamecontroller", more)
        }
        Station.seen = []; Station.bodies = []
        let moving = house.queue(.move(before: lamp.session.queue!.items[0]), lamp.session.queue!.items[2], on: lamp)
        precondition(on("Lamp").session.queue!.items.map(\.id) == ["c", "a", "b"] && on("Lamp").session.current?.id == "b", "What plays stays marked")
        await moving?.value
        precondition(sent() == ["POST lamp/session/queue/reorder"] && Station.bodies[0]["items"] as? [String] == ["c", "a", "b"])

        // 50 and 0 stand in for a level and a place that were not read. Nothing is worked out from them.
        Station.answers["/api/v1/device/lamp/session"] = #"""
        {"state":"playing","position":0,"positionKnown":false,"currentItem":{"title":"Two","duration":200,"format":"audio"},
         "queue":{"items":[{"queueItemId":"a","title":"One"},{"queueItemId":"b","title":"Two"}],"currentIndex":1},"config":{"volume":50,"volumeKnown":false,"playbackRate":1}}
        """#
        house.sessionChanged(ReaderChecks.session)
        await house.refresh()
        lamp = on("Lamp")
        precondition(!lamp.takesVolume && lamp.isVolumeUnread && lamp.session.config?.volume == nil, "The slider does not stand at 50")
        precondition(lamp.session.place(at: .now.addingTimeInterval(10)) == nil, "Nor does the clock run on from 0:00")
        Station.seen = []; Station.bodies = []
        let stepping = house.press(.skip(10), on: lamp)
        precondition(house.setVolume(55, on: lamp) == nil && on("Lamp").session.place(at: .now) == nil)
        await stepping?.value
        precondition(sent() == ["POST lamp/session/transport"] && Station.bodies[0]["value"] as? Double == 10, "The screen takes this step itself")
        await house.press(.previous, on: on("Lamp"))?.value
        precondition(Station.bodies.last!["action"] as? String == "seekAbs" && Station.bodies.last!["value"] as? Double == 0, "Previous starts it again, never the one before")
        await house.press(.seek(to: 90), on: on("Lamp"))?.value
        precondition(abs((on("Lamp").session.place(at: .now) ?? 0) - 90) < 2, "A place that was asked for is one")

        // Arrows go to a screen that takes them, playing or not.
        func screen(_ more: String) throws -> HouseholdScreen { try JSONDecoder().decode(HouseholdScreen.self, from: Data(#"{"id":"x","online":true\#(more)}"#.utf8)) }
        let plain = try screen(""), speaker = try screen(#","type":"speaker""#), closed = try screen(#","capabilities":{"input":[]}"#)
        precondition(plain.takesKeys && !speaker.takesKeys && !closed.takesKeys)
        Station.seen = []; Station.bodies = []
        await house.key(.left, on: plain)?.value
        await house.key(.select, on: plain)?.value
        precondition(sent() == ["POST x/input", "POST x/input"] && Station.bodies[0]["direction"] as? String == "left" && Station.bodies[1]["action"] as? String == "select")
        precondition(PlaceBar.clock(61) == "1:01" && PlaceBar.clock(3725) == "1:02:05")
        house.sessionChanged(nil)
        precondition(house.playing.isEmpty && house.screens.isEmpty)
    }

    @MainActor static func checkSearch() async throws {
        typealias Station = HouseStation
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [Station.self]
        let suite = "search-checks.\(UUID().uuidString)", defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let search = MediaSearch(client: SessionClient(configuration: config), defaults: defaults)
        let stream = "/api/v1/content/query/search/stream"
        search.sessionChanged(ReaderChecks.session)
        Station.seen = []
        search.text = " p "
        await search.search()
        precondition(Station.seen.isEmpty, "One letter asks nothing")
        let show1 = #"{"id":"plex:1","title":"Planet","itemType":"container","score":9,"group":"Shows","metadata":{"type":"show","year":2006}}"#
        let track2 = #"{"id":"plex:2","title":"Mars","score":8,"group":"Songs","mediaType":"audio","metadata":{"type":"track","artist":"Holst","parentTitle":"The Planets"}}"#
        Station.answers[stream] = "data: {\"event\":\"pending\",\"sources\":[\"plex\"],\"top\":true}\n\ndata: {\"event\":\"results\",\"source\":\"plex\",\"items\":[\(track2),\(show1)],\"pending\":[]}\n\ndata: {\"event\":\"top\",\"items\":[\(show1)],\"groups\":[\"Songs\"]}\n\ndata: {\"event\":\"complete\"}\n\n"
        search.text = "a + b"
        await search.search()
        precondition(search.results.map(\.id) == ["plex:1", "plex:2"], "What leads comes first, and nothing is listed twice")
        precondition(search.sections.map(\.title) == ["Top results", "Songs"])
        precondition(search.results.map(\.detail) == ["Show", "Track. Holst. The Planets"] && search.answered == "a + b")
        precondition(Station.queries.contains { $0.contains("text=a%20%2B%20b") })

        // A screen in use is replaced only after a yes, and a press is never sent twice.
        let den = try JSONDecoder().decode(HouseholdScreen.self, from: Data(#"{"id":"fleet:den","screenId":"den","name":"Den TV"}"#.utf8))
        let found = search.results
        Station.queries = []
        await search.search()
        precondition(Station.queries.isEmpty, "Coming back to the page does not search again")
        Station.refuseLoad = 409
        await search.play(search.results[0], on: den)
        precondition(search.sending == .busy(search.results[0], den, shuffled: false))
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

        // What holds other things opens, and the way back is kept.
        search.text = "a + b"
        await search.search()
        let show = search.results[0]
        precondition(show.isContainer && !search.results[1].isContainer)
        Station.answers["/api/v1/list/plex/1/expand"] = #"{"total":1,"items":[{"id":"plex:10","title":"Season 1","type":"season","itemType":"container","childCount":2}]}"#
        Station.answers["/api/v1/list/plex/10/expand"] = #"{"total":3,"items":[{"id":"plex:11","title":"Poles","type":"episode","itemType":"leaf","duration":3200},{"title":"Broken"}]}"#
        await search.open(show)
        precondition(search.shelves.map(\.item.id) == ["plex:1"] && search.shelves[0].items.map(\.title) == ["Poles"], "One season goes straight to its episodes")
        precondition(search.shelves[0].items[0].fact == "53 min" && search.shelves[0].hasMore)
        Station.answers["/api/v1/list/plex/10/expand"] = #"{"total":3,"items":[{"id":"plex:12","title":"Caves","type":"episode","itemType":"leaf"}]}"#
        await search.more(search.shelves[0].id)
        precondition(search.shelves[0].items.map(\.title) == ["Poles", "Caves"] && !search.shelves[0].hasMore && Station.queries.last == "take=50&skip=2")
        await search.search()
        precondition(search.shelves.count == 1, "The same words on another page keep what is open")
        await search.open(try JSONDecoder().decode(MediaResult.self, from: Data(#"{"id":"text:a/b","title":"Texts","itemType":"container"}"#.utf8)), from: search.shelves[0])
        precondition(search.shelves.count == 2 && search.shelves[1].problem != nil && !search.shelves[1].isLoading)
        search.back()
        precondition(search.shelves.map(\.item.id) == ["plex:1"])
        await search.open(show)
        precondition(search.shelves.count == 1, "Opened from the results again, it starts over")
        search.text = "other"
        await search.search()
        precondition(search.shelves.isEmpty)
        try await checkSearchParity(search, defaults, show1, track2)
        search.sessionChanged(nil)
        precondition(search.results.isEmpty && search.text.isEmpty && search.sending == nil && search.memory.recents.isEmpty)
        search.sessionChanged(ReaderChecks.session)
        precondition(!search.memory.recents.isEmpty, "The same person finds their searches again")
        search.sessionChanged(nil)
        checkSearchPieces()
        checkReadingHere(search)
    }

    /// The rest of what the Media app's search does: parts of the library, what is unfinished, queues and links.
    @MainActor static func checkSearchParity(_ search: MediaSearch, _ defaults: UserDefaults, _ show: String, _ track: String) async throws {
        typealias Station = HouseStation
        let stream = "/api/v1/content/query/search/stream"
        Station.answers["/api/v1/media/config"] = #"{"searchScopes":[{"key":"all","label":"All","params":"take=50"},{"key":"music","label":"Music","params":"source=plex&plex.libraryId=5","children":[{"key":"lib","label":"Music","params":"source=plex&plex.libraryId=5"},{"key":"hymns","label":"Hymns","params":"source=singalong"}]},{"key":"tv","label":"TV Shows","params":"source=plex&plex.libraryId=8"}]}"#
        Station.answers["/api/v1/media/household/carry-on"] = #"{"items":[{"contentId":"plex:70","title":"Jungles","type":"episode","parentId":"7","grandparentId":"1","parentIndex":2,"itemIndex":7,"grandparentTitle":"Planet","lastPlayed":"2026-01-02","finished":false,"playhead":0},{"contentId":"text:a","playContentId":"text:a/2","title":"Tales","type":"book","partTitle":"Two","lastPlayed":"2026-01-03","playhead":2400},{"contentId":"plex:9","title":"Seen","finished":true},{"contentId":"plex:81","title":"Tides","type":"movie","reason":"next-episode","playhead":0,"lastPlayed":"2026-01-01"},{"odd":1}]}"#
        Station.answers["/api/v1/media/household/favourites"] = #"{"items":[{"id":"plex:2"}]}"#
        await search.prepare()
        precondition(search.scopes.map(\.key) == ["all", "music", "tv"] && search.scopes[1].parts.map(\.key) == ["hymns"])
        precondition(search.unfinished.map(\.id) == ["text:a/2", "plex:70", "plex:81"] && search.unfinished[1].detail == "Planet")
        precondition(search.next["plex:1"]?.label == "Continue S2E7" && search.favourites == ["plex:2"])
        // It starts at the place its row stands for; one with no place yet starts as anything does.
        let study = try JSONDecoder().decode(HouseholdScreen.self, from: Data(#"{"id":"fleet:study","screenId":"study","name":"Study TV"}"#.utf8))
        Station.answers["/api/v1/device/study/load"] = #"{"ok":true}"#
        let (tales, jungles) = (search.unfinished[0], search.unfinished[1])
        Station.queries = []
        await search.play(tales, on: study)
        await search.play(jungles, on: study)
        await search.play(search.unfinished[2], on: study)
        let sent = Station.queries.filter { $0.contains("play=") }.map { URLComponents(string: "?" + $0)?.queryItems?.first { $0.name == "itemAction" }?.value }
        let action = try JSONSerialization.jsonObject(with: Data((sent[0] ?? "{}").utf8)) as? [String: Any]
        let place = action?["item"] as? [String: Any]
        precondition(sent.count == 3 && sent[1] == nil && sent[2]?.contains(#""seconds":0"#) == true && action?["kind"] as? String == "playNow" && action?["tappedAt"] is NSNumber && action?["operationId"] is String)
        precondition(place?["contentId"] as? String == "text:a/2" && place?["seconds"] as? Double == 2400 && place?["resume"] as? Bool == false)

        // A part of the library that has little says where else the words were found.
        let house = show.replacingOccurrences(of: #""year":2006"#, with: #""librarySectionID":8"#)
        search.text = "mars"
        search.scope = search.scopes[1]
        Station.queries = []
        Station.answers[stream] = "data: {\"event\":\"results\",\"source\":\"plex\",\"items\":[\(house)],\"pending\":[]}\n\ndata: {\"event\":\"complete\"}\n\n"
        await search.search()
        precondition(Station.queries.count == 2 && Station.queries[0].hasSuffix("&source=plex&plex.libraryId=5") && Station.queries[1].hasSuffix("&take=50"))
        precondition(search.elsewhere == nil, "What was shown is not shown again")
        search.text = ""
        precondition(search.scope == nil, "Other words search everything again")

        // A source that does not answer is named as missing, and what did answer stays.
        search.text = "planet"
        Station.answers[stream] = "data: {\"event\":\"pending\",\"sources\":[\"plex\",\"abs\"],\"top\":true}\n\ndata: {\"event\":\"results\",\"source\":\"plex\",\"items\":[\(show),\(track)],\"pending\":[\"abs\"]}\n\n"
        await search.search()
        precondition(search.results.map(\.id) == ["plex:1", "plex:2"] && search.problem == "Some libraries did not answer." && !search.isSearching)

        // What was chosen for these words leads the next time, and the words are kept.
        let den = try JSONDecoder().decode(HouseholdScreen.self, from: Data(#"{"id":"fleet:den","screenId":"den","name":"Den TV"}"#.utf8))
        Station.bodies = []; Station.seen = []
        await search.enqueue(search.results[1], next: true, on: den)
        precondition(Station.seen == ["POST /api/v1/device/den/session/queue/add-up-next"] && Station.bodies.last?["contentId"] as? String == "plex:2")
        precondition(search.sending == .done("Mars plays next on Den TV") && !search.results.isEmpty, "The search stays, to add more")
        precondition(search.memory.recents.first?.text == "planet")
        await search.search(again: true)
        precondition(search.results.first?.id == "plex:2")
        search.mark(1, within: search.results); search.mark(1, within: search.results); search.mark(1, within: search.results)
        precondition(search.marked == "plex:1", "The last row is the end")
        await search.setFavourite(search.results[1], true)
        precondition(search.favourites == ["plex:1", "plex:2"] && Station.bodies.last?["kind"] as? String == "collection")
        await search.setFavourite(search.results[1], false)
        precondition(search.favourites == ["plex:2"] && Station.queries.last == "id=plex:1")

        // A link is looked up and never searched for.
        Station.seen = []; Station.queries = []
        search.text = "https://video.example/watch?v=private"
        await search.search()
        precondition(Station.seen.contains("POST /api/v1/share/preview") && !Station.seen.contains("GET \(stream)") && Station.queries.isEmpty)
        precondition(search.offer == nil && search.problem == "Nothing here can play this link.")
        search.text = "https://zoom.us/u/abc"
        Station.seen = []
        await search.search()
        precondition(Station.seen.isEmpty && search.problem == "Use one direct Zoom meeting or webinar link.")
        search.text = ""
        await search.search()
        precondition(search.problem == nil)
    }

    /// Something to read opens on this Mac at one press. Without a reader it is sent to a screen like anything else.
    @MainActor static func checkReadingHere(_ search: MediaSearch) {
        func item(_ json: String) -> MediaResult { try! JSONDecoder().decode(MediaResult.self, from: Data(json.utf8)) }
        let issue = item(#"{"id":"komga:b","title":"December 1985","itemType":"leaf","mediaType":"document","metadata":{"type":"issue"}}"#)
        let film = item(#"{"id":"plex:1","title":"Film","mediaType":"video"}"#)
        var read: [String] = [], closed = 0, works = true
        let before = (ThisScreen.read, Panel.close)
        defer { (ThisScreen.read, Panel.close) = before }
        ThisScreen.read = nil
        Panel.close = { closed += 1 }
        precondition(!search.readsHere(issue))
        ThisScreen.read = { read.append($0); return works }
        precondition(search.readsHere(issue) && !search.readsHere(film))
        search.readHere(film)
        search.readHere(issue)
        precondition(read == ["komga:b"] && closed == 1 && search.sending == nil)
        works = false
        search.readHere(issue)
        precondition(closed == 1 && search.sending == .failed("This Mac has no display to read on."))
        search.dismiss()
    }

    static func checkSearchPieces() {
        precondition(PastedLink.find("look https://youtu.be/abc?t=4).") == .video("https://youtu.be/abc?t=4", isSure: true))
        precondition(PastedLink.find("dQw4w9WgXcQ") == .video("https://youtu.be/dQw4w9WgXcQ", isSure: false) && PastedLink.find("tabernacle songs") == nil)
        precondition(PastedLink.find("Join: https://us02.zoom.us/j/12345678901?pwd=x\nor call") == .meeting("https://us02.zoom.us/j/12345678901?pwd=x"))
        precondition(PastedLink.find("https://zoom.us.evil.example/j/12345678901") == .unclearMeeting && PastedLink.find("https://zoom.us/j/1") == .unclearMeeting)
        func item(_ json: String) -> MediaResult { try! JSONDecoder().decode(MediaResult.self, from: Data(json.utf8)) }
        let list = item(#"{"id":"query:songs","title":"Songs","type":"surround-segments","metadata":{"type":"surround-segments"}}"#)
        precondition(list.detail == "Saved query" && !list.isContainer && list.medium == nil)
        // Pages and ebooks go to a screen that shows pages, a Kindle file to none, and a magazine opens to its issues.
        let issue = item(#"{"id":"komga:b","title":"December 1985","itemType":"leaf","mediaType":"document","metadata":{"type":"issue","parentTitle":"Sample Geographic"}}"#)
        precondition(issue.medium == .document && !issue.isContainer && issue.isReadable && issue.detail == "Issue. Sample Geographic" && issue.shape == .poster)
        let ebook = item(#"{"id":"abs:e","title":"A Novel","type":"ebook","mediaType":"document"}"#)
        precondition(ebook.isReadable && ebook.detail == "Ebook" && !item(#"{"id":"abs:a","title":"A","type":"audiobook","mediaType":"audio"}"#).isReadable)
        let kindle = item(#"{"id":"abs:k","title":"K","mediaType":"document","metadata":{"type":"ebook","fileFormat":"mobi"}}"#)
        precondition(kindle.closedFile == "MOBI" && !kindle.isReadable)
        precondition(item(#"{"id":"komga:series:s","title":"S","itemType":"container","mediaType":"document","metadata":{"type":"series"}}"#).isContainer)
        let program = item(#"{"id":"program:morning","title":"Morning","itemType":"leaf","childCount":8}"#)
        precondition(program.isContainer && program.detail == "Program. 8 items")
        precondition(item(#"{"id":"plex:1","title":"A","duration":"odd","metadata":{"type":"movie","librarySectionID":6}}"#).metadata?.librarySectionID == "6")
        precondition([item(#"{"id":"plex:1","title":"A","type":"movie"}"#), item(#"{"id":"plex:2","title":"a","type":"movie"}"#), item(#"{"id":"plex:3","title":"A","type":"episode"}"#)].once.map(\.id) == ["plex:1", "plex:3"])
        // The same words, a while later and half typed.
        var memory = SearchMemory(); let day = Date(timeIntervalSince1970: 1_000_000)
        memory.pick("plex:1", for: "Sónic!", now: day)
        precondition(memory.wanted(for: "sonic", now: day)["plex:1"] == 1 && memory.wanted(for: "son", now: day)["plex:1"] == 0.6)
        precondition(abs(memory.wanted(for: "SONIC", now: day.addingTimeInterval(30 * 86400))["plex:1"]! - 0.5) < 0.001 && memory.wanted(for: "so", now: day).isEmpty)
        let parts = try! JSONDecoder().decode([SearchScope].self, from: Data(#"[{"key":"m","label":"Music","params":"source=plex&plex.libraryId=5"},{"key":"f","label":"Movies","params":"source=plex&plex.libraryId=6"}]"#.utf8))
        let film = item(#"{"id":"plex:1","title":"A","metadata":{"librarySectionID":6}}"#)
        precondition(parts.heading(for: [list, film], outside: parts[0], found: 0) == "Not in Music. Found in Movies")
        precondition(parts.heading(for: [list], outside: parts[0], found: 1) == "Also found in other places")
        // Rows that lead are waited for, so nothing drawn moves.
        var feed = SearchFeed()
        feed.take(SearchEvent(line: #"data: {"event":"pending","sources":["plex","abs"],"top":true}"#)!)
        feed.take(SearchEvent(line: #"data: {"event":"results","source":"abs","items":[{"id":"abs:1","title":"Emma","score":5,"mediaType":"audio"}],"pending":["plex"]}"#)!)
        precondition(feed.sections().isEmpty && SearchEvent(line: ": keep-alive") == nil)
        feed.take(SearchEvent(line: #"data: {"event":"results","source":"plex","items":[{"id":"plex:5","title":"Emma","score":4,"mediaType":"audio"}],"pending":[]}"#)!)
        feed.end()
        precondition(feed.sections().map { $0.items.map(\.id) } == [["plex:5"]] && feed.failed.isEmpty)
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
        let suite = "lead-checks.\(UUID().uuidString)", defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let item = { (id: String, title: String?, camera: Bool) in HomeSection.Item(id: id, title: title, usesCamera: camera) { _ in AnyView(EmptyView()) } }
        let items = [item("media", "Media", false), item("reading", nil, false), item("calls", "Calls", true)]
        let lead = HomeLead(defaults: defaults)
        precondition(lead.ordered(items).map(\.id) == ["reading", "media", "calls"], "Media leads where the monitor is unknown")
        lead.monitor = .init(id: "built-in", isBuiltIn: true)
        precondition(lead.ordered(items).map(\.id) == ["reading", "calls", "media"], "Calls lead beside the camera")
        lead.choose("media")
        precondition(lead.first(of: items) == "media")
        lead.monitor = .init(id: "wide", isBuiltIn: false)
        lead.choose("calls")
        let again = HomeLead(defaults: defaults)
        again.monitor = .init(id: "wide", isBuiltIn: false)
        precondition(again.first(of: items) == "calls" && again.first(of: Array(items.prefix(2))) == "media", "Remembered for each monitor")
        precondition(StationWindow.ring("a\"b") == #"window.daysideCallTarget = "a\"b";"#)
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
