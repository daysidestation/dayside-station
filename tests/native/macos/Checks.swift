import DesktopShell
import JournalCapture
@testable import FoodCapture
import Foundation
import DesktopCore
import DesktopApp

@main
struct CoreChecks {
    @MainActor static func main() async throws {
        JournalCapture.Registration.install()
        FoodCapture.Registration.install()
        let json = #"{"id":"shared","label":"Dayside","capabilities":["links"],"links":[],"reminders":{"lunch":"13:00","evening":"20:00"}}"#
        let profile = try JSONDecoder().decode(Profile.self, from: Data(json.utf8))
        precondition(profile.serverURL == nil && profile.username == nil)
        precondition(!profile.requiresAccount)
        let personal = json.replacingOccurrences(of: #""links"],"links""#, with: #""links","food-reminders"],"links""#)
        let personalProfile = try JSONDecoder().decode(Profile.self, from: Data(personal.utf8))
        precondition(personalProfile.requiresAccount)
        precondition(profile.capabilities == ["links"])
        precondition(ServerOrigin.parse("https://test.example/") != nil)
        precondition(ServerOrigin.parse("https://test.example/extra") == nil)
        let trackerOrigin = ServerOrigin.parse("https://test.example")!
        precondition(TrackerLink.resolve("https://strava.example/activities/1", at: trackerOrigin)?.host == "strava.example")
        precondition(TrackerLink.resolve("/health", at: trackerOrigin)?.host == "test.example")
        precondition(TrackerLink.resolve("file:///etc/passwd", at: trackerOrigin) == nil)
        precondition(!HeldIntakePolicy.canSend(duration: nil))
        precondition(!HeldIntakePolicy.canSend(duration: 1.99))
        precondition(HeldIntakePolicy.canSend(duration: 2.0))
        precondition(!HeldIntakePolicy.canSend(duration: .infinity))
        precondition(!HeldIntakePolicy.canSend(duration: .nan))
        precondition(HeldIntakePolicy.recordingOutcome(duration: 1.99) == .tooShort)
        precondition(HeldIntakePolicy.recordingOutcome(duration: 2.0) == .ready)
        precondition(HeldIntakePolicy.recordingOutcome(duration: nil) == .unreadable)
        precondition(HeldIntakePolicy.recordingOutcome(duration: .nan) == .unreadable)
        precondition(HeldIntakePolicy.recordingOutcome(duration: -1) == .unreadable)
        precondition(HeldIntakePolicy.ownsPresentation(1, currentID: 1))
        precondition(!HeldIntakePolicy.ownsPresentation(1, currentID: 2))
        precondition(!HeldIntakePolicy.ownsPresentation(1, currentID: nil))
        precondition(HeldIntakePolicy.receiptDuration == .milliseconds(1_200))
        precondition(ConnectionFailure.canRetry(URLError(.networkConnectionLost)))
        precondition(!ConnectionFailure.canRetry(URLError(.serverCertificateUntrusted)))
        let voice = CaptureDraft(intakeAudio: Data([1, 2, 3]))
        precondition(voice.healthInput["type"] == "voice")
        precondition(voice.healthInput["content"] == "data:audio/mp4;base64,AQID")
        precondition(voice.healthInput["operationId"] == voice.inputID)
        let draft = CaptureDraft(kind: .dated, text: "Soup")
        precondition(draft.requestBody == Data("Soup".utf8) && draft.inputID.count == 36)
        checkPopoverRoutes()
        checkCaptureContexts()
        try checkFoodBudget()
        try checkReminders()
        try checkReminderDelivery()
        try checkSnoozeAcrossFoodRules()
        checkEndingSnooze()
        checkFoodNotificationActions()
        try await checkAccountAndCapture()
        try await checkFirstRun()
        try await checkKeychainSave()
        try await ReaderChecks.run()
        try await PanelChecks.run()
        try await PianoChecks.run()
        print("Desktop core checks passed")
    }

    @MainActor static func checkFirstRun() async throws {
        let json = #"{"id":"isolated","label":"Sample","capabilities":[],"links":[],"reminders":{"lunch":"13:00","evening":"20:00"}}"#
        let profile = try JSONDecoder().decode(Profile.self, from: Data(json.utf8))
        let model = CompanionModel(profile: profile, bundleID: UUID().uuidString)
        precondition(model.serverText == "" && model.username == "" && model.session == nil)
        precondition(model.times.lunch == "13:00" && model.times.evening == "20:00")
    }

    // The runner swaps in SecItem stand-ins, so this never touches a real keychain.
    static func checkKeychainSave() async throws {
        let json = #"{"server":"https://example.invalid","token":"fixture","account":{"username":"test","householdId":"fixture","householdName":"sample"}}"#
        try await KeychainStore(service: "example.test").save(try JSONDecoder().decode(Session.self, from: Data(json.utf8)))
        precondition(keychainItemAdded)
    }

    static func checkCaptureContexts() {
        let held = CaptureContext(kind: .dated, origin: .heldShortcut)
        let today = CaptureContext(kind: .dated, origin: .today)
        let reminder = CaptureContext(kind: .dated, origin: .foodReminder)
        let journal = CaptureContext(kind: .entry, origin: .today)
        precondition(held.returnAfterAcceptance == .dismissAfterReceipt)
        precondition(today.returnAfterAcceptance == .today)
        precondition(reminder.returnAfterAcceptance == .today)
        precondition(journal.returnAfterAcceptance == .today)
        for context in [held, today, reminder] {
            let acceptance = CaptureAcceptance(inputID: "intake", context: context)
            precondition(acceptance.title == "Intake logged")
            precondition(acceptance.refreshesToday)
        }
        let acceptance = CaptureAcceptance(inputID: "journal", context: journal)
        precondition(acceptance.title == "Journal sent")
        precondition(!acceptance.refreshesToday)
    }

    static func checkFoodBudget() throws {
        let json = #"{"food":1930,"exercise":195,"maintenance":2000,"range":{"floor":1200,"top":1600}}"#
        let budget = try JSONDecoder().decode(FoodBudget.self, from: Data(json.utf8))
        precondition(budget.goalStart == 1200 && budget.baseEnd == 1600)
        precondition(budget.goalEnd == 1795 && budget.breakEven == 2195)
        precondition(budget.position == .above && budget.axisEnd == 2500)
        precondition(budget.fraction(budget.food) == 1930.0 / 2500.0)

        let cappedJSON = #"{"food":2300,"exercise":195,"maintenance":1500,"range":{"floor":1200,"top":1600}}"#
        let capped = try JSONDecoder().decode(FoodBudget.self, from: Data(cappedJSON.utf8))
        precondition(capped.baseEnd == 1600 && capped.goalEnd == 1695)
        precondition(capped.position == .surplus)
    }

    static func checkPopoverRoutes() {
        precondition(PopoverRoute.home.width(available: 1000) == 320)
        precondition(PopoverRoute.setup.width(available: 1000) == 320)
        precondition(PopoverRoute.reminders.width(available: 1000) == 320)
        precondition(PopoverRoute.capture(.dated).width(available: 1000) == 400)
        precondition(PopoverRoute.shortcuts.width(available: 1000) == 400)
        precondition(PopoverRoute.capture(.dated).width(available: 360) == 360)
        precondition(PopoverRoute.captureDestination(requested: .entry, activeDraft: .dated) == .capture(.dated))
        precondition(PopoverRoute.captureDestination(requested: .entry, activeDraft: nil) == .capture(.entry))
    }

    static func checkAccountAndCapture() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [TestProtocol.self]
        let client = SessionClient(configuration: config)
        let server = ServerOrigin.parse("https://test.example")!
        let session = try await client.login(server: server, username: "alice", password: "test")
        precondition(session.account.username == "alice")
        for (token, expected) in [("expired", "alice"), ("valid", "bob")] {
            do {
                _ = try await client.provision(server: server, token: token, expectedUsername: expected)
                preconditionFailure("Unexpected provision success")
            } catch let error as APIError { precondition(error.status == 401 && !ConnectionFailure.canRetry(error)) }
        }
        let draft = CaptureDraft(kind: .dated, text: "Soup")
        let capture = CaptureClient(client: client)
        do {
            _ = try await capture.submit(draft, session: session)
            preconditionFailure("Expected the first response to be lost")
        } catch let error as URLError {
            precondition(error.code == .timedOut && ConnectionFailure.canRetry(error))
            precondition(CaptureFailure(error) == .unconfirmed)
        }
        let receipt = try await capture.submit(draft, session: session)
        precondition(receipt.ok && receipt.inputId == draft.inputID)
        precondition(TestProtocol.mealOperations == [draft.inputID: 2], "Timeout and retry must produce one logical meal write")

        TestProtocol.accountChanged = true
        let otherAccount = try await client.provision(server: server, token: "valid", expectedUsername: "bob")
        precondition(CaptureAccountScope(otherAccount) != CaptureAccountScope(session))
        do {
            _ = try await capture.submit(draft, session: session)
            preconditionFailure("A mismatched account must fail before capture")
        } catch let error as APIError {
            precondition(error.status == 401 && CaptureFailure(error) == .sessionExpired)
        }
        TestProtocol.accountChanged = false
        let signedInAgain = try await client.provision(server: server, token: "renewed", expectedUsername: "alice")
        precondition(signedInAgain != session && CaptureAccountScope(signedInAgain) == CaptureAccountScope(session))
        precondition(TestProtocol.mealOperations == [draft.inputID: 2])

        let journal = CaptureDraft(kind: .entry, text: "Test entry")
        do {
            _ = try await capture.submit(journal, session: session)
            preconditionFailure("A receipt for another input must fail")
        } catch let error as URLError {
            precondition(error.code == .badServerResponse && CaptureFailure(error) == .unconfirmed)
        }
        let journalReceipt = try await capture.submit(journal, session: session)
        precondition(journalReceipt.inputId == journal.inputID && journalReceipt.duplicate)
        precondition(TestProtocol.journalInputs == [journal.inputID, journal.inputID])

        let audio = Data([1, 2, 3])
        let recording = CaptureDraft(intakeAudio: audio)
        do {
            _ = try await capture.submit(recording, session: session)
            preconditionFailure("A failed transcription must require correction")
        } catch let error as APIError {
            precondition(error.status == 422 && error.code == "transcription_failed")
            precondition(!ConnectionFailure.canRetry(error) && CaptureFailure(error) == .operationRejected)
        }
        for (text, code, expected) in [
            ("HTTP rejection", "transcription_failed", CaptureFailure.rejected),
            ("No food", "unusable_input", .operationRejected)
        ] {
            do {
                _ = try await capture.submit(CaptureDraft(kind: .dated, text: text), session: session)
                preconditionFailure("Expected a capture rejection")
            } catch let error as APIError {
                precondition(error.status == 422 && error.code == code && CaptureFailure(error) == expected)
            }
        }
        let correction = CaptureDraft(intakeAudio: Data([4, 5, 6]))
        let correctedReceipt = try await capture.submit(correction, session: session)
        precondition(correctedReceipt.inputId == correction.inputID && correction.inputID != recording.inputID)
        precondition(TestProtocol.mealOperations == [draft.inputID: 2, correction.inputID: 1])
        let unconfirmed = CaptureDraft(kind: .dated, text: "Unconfirmed meal")
        do {
            _ = try await capture.submit(unconfirmed, session: session)
            preconditionFailure("An incomplete response must leave delivery unconfirmed")
        } catch {
            precondition((error as? URLError)?.code == .badServerResponse,
                         "A missing commit result is ambiguous and must preserve the operation ID")
        }
        let unavailable = ServerOrigin.parse("https://unavailable.example")!
        do {
            _ = try await client.verify(server: unavailable, token: session.token)
            preconditionFailure("Expected gateway failure")
        } catch let error as APIError {
            precondition(error.status == 502 && ConnectionFailure.canRetry(error))
            precondition(ConnectionFailure.message(error).contains("temporarily unavailable"))
        }
        let zone = TimeZone(identifier: "America/Los_Angeles")!
        let anchor = ISO8601DateFormatter().date(from: "2026-11-05T08:30:00Z")!
        let week = IntakeWeek.dates(ending: anchor, weeksBack: 0, timezone: zone)
        precondition(week == ["2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"])
        precondition(IntakeWeek.weeksBack(for: "2026-10-29", now: anchor, timezone: zone) == 1)
        let totals = try await client.intakeWeek(session, from: week[0], through: week[6])
        precondition(totals.first?.food == 180)
        let past = try await client.intakeDay(session, date: "2026-10-30")
        precondition(past.date == "2026-10-30" && past.food.calories == 180)
        precondition(past.loggedEntries.first?.name == "Toast")
        let pastContext = CaptureContext(kind: .dated, origin: .history(past.date))
        precondition(!CaptureAcceptance(inputID: "test", context: pastContext).refreshesToday)
        let pastText = CaptureDraft(kind: .dated, text: "Toast", date: pastContext.intakeDate)
        let pastVoice = CaptureDraft(intakeAudio: Data([1, 2, 3]), date: pastContext.intakeDate)
        precondition(pastText.healthInput["date"] == past.date && pastVoice.healthInput["date"] == past.date)
        precondition(pastText.healthInput["operationId"] == pastText.inputID)
        do {
            _ = try await capture.submit(pastText, session: session)
            preconditionFailure("Expected first backdated text response to time out")
        } catch let error as URLError {
            precondition(error.code == .timedOut)
        }
        let historicalRetry = try await capture.submit(pastText, session: session)
        precondition(historicalRetry.inputId == pastText.inputID)
        precondition(CaptureDraft(kind: .dated, text: "Toast").healthInput["date"] == nil)
        let snapshot = try await client.today(session)
        precondition(snapshot.food?.loggedEntries == 1 && snapshot.food?.calories == 420)
        precondition(snapshot.food?.status == "done" && snapshot.timezone == "America/Los_Angeles")
        precondition(snapshot.food?.budget?.goalEnd == 1795)
        precondition(snapshot.trackers?.first?.label == "Exercise")
        let partialServer = ServerOrigin.parse("https://partial.example")!
        let partialSession = try await client.login(server: partialServer, username: "alice", password: "test")
        precondition(CaptureAccountScope(partialSession) != CaptureAccountScope(session))
        let partial = try await client.today(partialSession, knownTimezone: "America/New_York")
        precondition(partial.food?.calories == 420 && partial.trackers == nil)
        precondition(partial.timezone == "America/New_York")
    }

    static func checkReminders() throws {
        let fixtures = try JSONDecoder().decode([ReminderFixture].self, from: Data(contentsOf: URL(fileURLWithPath: "Tests/DesktopCoreTests/reminders.json")))
        for fixture in fixtures {
            let now = ISO8601DateFormatter().date(from: fixture.now)!
            let snapshot = fixture.unavailable == true ? nil : DaySnapshot(date: "2026-12-02", timezone: "America/Los_Angeles",
                food: DaySnapshot.Food(loggedEntries: fixture.entries, calories: fixture.calories,
                    status: fixture.status, minCalories: 1200), trackers: fixture.trackers)
            let fetchedAt = snapshot.map { _ in now.addingTimeInterval(-fixture.age) }
            let times = Profile.ReminderTimes(lunch: "13:00", evening: "20:00")
            var history = fixture.history ?? .init()
            let decision = ReminderPolicy.evaluate(snapshot: snapshot, fetchedAt: fetchedAt, now: now,
                times: times, history: history)
            precondition(decision.rule == fixture.expected && (fixture.notify == nil || decision.notify == fixture.notify), fixture.name)

            precondition(ReminderPolicy.isFresh(snapshot: snapshot, fetchedAt: fetchedAt, now: now)
                == (fixture.expectedUnavailable != true), fixture.name)

            let expectedAttention: AttentionState
            let redTrackerCount = fixture.redTrackerCount ?? 0
            if fixture.expectedUnavailable == true {
                expectedAttention = .unavailable
            } else if fixture.expected != nil || redTrackerCount > 0 {
                expectedAttention = .due(food: fixture.expected, redTrackerCount: redTrackerCount)
            } else {
                expectedAttention = .clear
            }
            let attention = ReminderPolicy.attention(snapshot: snapshot, fetchedAt: fetchedAt, now: now,
                foodRule: decision.rule)
            precondition(attention == expectedAttention, fixture.name)
            if redTrackerCount > 0 {
                let withoutTrackers = ReminderPolicy.attention(snapshot: snapshot, fetchedAt: fetchedAt, now: now,
                    foodRule: decision.rule, includesTrackers: false)
                let expectedWithoutTrackers: AttentionState = decision.rule.map { .due(food: $0, redTrackerCount: 0) } ?? .clear
                precondition(withoutTrackers == expectedWithoutTrackers, fixture.name)
            }

            if let boundary = fixture.nextBoundary {
                precondition(ReminderPolicy.nextBoundary(after: now, timezone: "America/Los_Angeles", times: times)
                    == ISO8601DateFormatter().date(from: boundary), fixture.name)
            }
            if decision.notify {
                history.markNotified()
                let next = ReminderPolicy.evaluate(snapshot: snapshot, fetchedAt: fetchedAt, now: now,
                    times: times, history: history)
                precondition(next.rule == fixture.expected && !next.notify, fixture.name)
            }
        }
    }

    static func checkReminderDelivery() throws {
        let start = Date(timeIntervalSinceReferenceDate: 100)
        let expiry = start.addingTimeInterval(10)
        let boundary = start.addingTimeInterval(20)
        let schedule = ReminderSchedule(now: start, refreshAt: boundary, expiresAt: expiry)!
        precondition(schedule.deadline == expiry)
        precondition(!schedule.shouldRefresh(at: expiry))
        precondition(schedule.shouldRefresh(at: boundary))
        precondition(schedule.shouldRefresh(at: boundary.addingTimeInterval(1)))

        let old = Data(#"{"notified":true}"#.utf8)
        let existing = try JSONDecoder().decode(ReminderHistory.self, from: old)
        precondition(existing.notified)
        let previous = ReminderHistory(notified: true, snoozedUntil: start)
        var reservation = previous
        let delivery = reservation.markNotified()
        let data = try JSONEncoder().encode(reservation)
        var saved = try JSONDecoder().decode(ReminderHistory.self, from: data)
        precondition(saved.releaseNotification(delivery, restoring: previous))
        precondition(saved == previous)

        let laterDelivery = saved.markNotified()
        precondition(laterDelivery != delivery)
        precondition(!saved.releaseNotification(delivery, restoring: previous))
        saved.snoozedUntil = boundary
        precondition(!saved.releaseNotification(laterDelivery, restoring: previous))
        precondition(saved.snoozedUntil == boundary)
    }

    static func checkFoodNotificationActions() {
        let now = ISO8601DateFormatter().date(from: "2026-12-02T21:00:00Z")!
        func eligible(_ action: FoodNotificationAction, account: String? = "account",
                      day: String = "2026-12-02", activeID: String? = nil, due: FoodRule? = nil) -> Bool {
            action.isEligible(notificationAccount: "account", currentAccount: account, date: day,
                timezone: "UTC", now: now, rule: .evening, notificationID: "current",
                activeID: activeID, dueRule: due)
        }
        precondition(eligible(.openMeal), "Opening capture must not depend on a fresh Today read")
        precondition(!eligible(.openMeal, account: "other"))
        precondition(!eligible(.openMeal, day: "2026-12-01"))
        precondition(!eligible(.snooze, activeID: "old", due: .evening))
        precondition(!eligible(.snooze, activeID: "current"), "Resolved food cannot be snoozed")
        precondition(!eligible(.snooze, activeID: "current", due: .lunch), "Snooze must match the current food rule")
        precondition(!eligible(.snooze, account: nil, activeID: "current", due: .evening))
        precondition(!eligible(.snooze, day: "2026-12-01", activeID: "current", due: .evening))
        precondition(eligible(.snooze, activeID: "current", due: .evening))
    }

    static func checkEndingSnooze() {
        var history = DailyReminderHistory(day: "2026-12-02")
        _ = history.markNotified(for: .lunch)
        history.snooze(until: Date().addingTimeInterval(3600))
        history.endSnooze()
        precondition(history.snoozeDeadline == nil)
        precondition(history.history(for: .lunch).notified)
        precondition(!history.history(for: .evening).notified)
    }

    static func checkSnoozeAcrossFoodRules() throws {
        let iso = ISO8601DateFormatter()
        let day = "2026-12-02"
        let timezone = "America/Los_Angeles"
        let lunch = iso.date(from: "2026-12-03T03:50:00Z")!
        let evening = iso.date(from: "2026-12-03T04:00:00Z")!
        let expiry = lunch.addingTimeInterval(3600)
        let midnight = iso.date(from: "2026-12-03T08:00:00Z")!
        let times = Profile.ReminderTimes(lunch: "13:00", evening: "20:00")
        let snapshot = DaySnapshot(date: day, timezone: timezone,
            food: .init(loggedEntries: 0, calories: 0, status: nil, minCalories: 1200), trackers: nil)

        var history = DailyReminderHistory(day: day)
        _ = history.markNotified(for: .lunch)
        history.snooze(until: expiry)
        func decision(at now: Date, for rule: FoodRule) -> ReminderDecision {
            ReminderPolicy.evaluate(snapshot: snapshot, fetchedAt: now, now: now, times: times,
                history: history.history(for: rule))
        }
        precondition(decision(at: lunch, for: .lunch).rule == nil)
        precondition(decision(at: evening, for: .evening).rule == nil)
        precondition(decision(at: expiry, for: .evening).notify)
        let previous = history
        let id = history.markNotified(for: .evening)
        precondition(!decision(at: expiry, for: .evening).notify)
        precondition(history.history(for: .lunch).notified && history.snoozeDeadline == nil)
        precondition(history.releaseNotification(id, restoring: previous, for: .evening))
        precondition(decision(at: expiry, for: .evening).notify)
        let retry = history.markNotified(for: .evening)
        let newerSnooze = expiry.addingTimeInterval(3600)
        history.snooze(until: newerSnooze)
        precondition(history.releaseNotification(retry, restoring: previous, for: .evening))
        precondition(history.snoozeDeadline == newerSnooze && history.history(for: .lunch).notified)

        let legacy = Data(#"{"day":"2026-12-02","rules":{"lunch":{"notified":true,"snoozedUntil":818568000}}}"#.utf8)
        let decoded = try JSONDecoder().decode(DailyReminderHistory.self, from: legacy)
        precondition(decoded.history(for: .evening).snoozedUntil != nil)
        precondition(ReminderPolicy.isHouseholdDay(day, timezone: timezone, now: evening))
        precondition(!ReminderPolicy.isHouseholdDay(day, timezone: timezone, now: midnight))
    }

    struct ReminderFixture: Decodable {
        let name: String
        let now: String
        let entries: Int
        let calories: Double
        let status: String?
        let age: Double
        let expected: FoodRule?
        let notify: Bool?
        let history: ReminderHistory?
        let trackers: [DaySnapshot.Tracker]?
        let redTrackerCount: Int?
        let unavailable: Bool?
        let expectedUnavailable: Bool?
        let nextBoundary: String?
    }
}


private final class TestProtocol: URLProtocol {
    static var mealOperations: [String: Int] = [:]
    static var journalInputs: [String] = []
    static var accountChanged = false

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        precondition(request.value(forHTTPHeaderField: "X-Trace-Id").flatMap(UUID.init(uuidString:)) != nil)
        let path = request.url!.path
        let bearer = request.value(forHTTPHeaderField: "Authorization")
        switch path {
        case "/api/v1/auth/token":
            respond(200, #"{"token":"valid"}"#)
        case "/api/v1/auth/context":
            respond(200, #"{"householdId":"home","householdName":"Home","needsSetup":false}"#)
        case "/api/v1/auth/sessions":
            if request.url?.host == "unavailable.example" { respond(502, "{}"); return }
            if bearer == "Bearer valid" && Self.accountChanged {
                respond(200, #"{"sessions":[{"username":"bob","current":true}]}"#)
            } else if bearer == "Bearer valid" || bearer == "Bearer renewed" {
                respond(200, #"{"sessions":[{"username":"bob","current":false},{"username":"alice","current":true}]}"#)
            } else {
                respond(401, #"{"error":"Authentication required"}"#)
            }
        case "/api/v1/health/budget/range":
            precondition(bearer == "Bearer valid" && request.url?.query == "from=2026-10-30&to=2026-11-05")
            respond(200, #"{"days":[{"date":"2026-10-30","food":180}]}"#)
        case "/api/v1/health/day":
            if request.url?.query == "date=2026-10-30" {
                respond(200, #"{"date":"2026-10-30","items":[{"name":"Toast","calories":180},{"kind":"group","calories":99},{"status":"pending","calories":400}]}"#)
                return
            }
            precondition(bearer == "Bearer valid" && request.timeoutInterval == 10)
            respond(200, #"{"date":"2026-12-02","dayStatus":{"today":"2026-12-02","status":"done","minCalories":1200},"budget":{"food":420,"exercise":195,"maintenance":2000,"range":{"floor":1200,"top":1600}},"items":[{"calories":420,"status":"accepted"},{"calories":900,"status":"pending"},{"calories":99,"kind":"group"}]}"#)
        case "/api/v1/status":
            if request.url?.host == "partial.example" { respond(503, "{}"); return }
            respond(200, #"{"config":{"households":{"home":{"timezone":"America/Los_Angeles"}}}}"#)
        case "/api/v1/home/entropy":
            if request.url?.host == "partial.example" { respond(503, "{}"); return }
            respond(200, #"{"items":[{"id":"exercise","name":"Exercise","status":"green","url":"/fitness"}]}"#)
        case "/api/v1/health/nutrition/input":
            precondition(bearer == "Bearer valid" && request.httpMethod == "POST")
            precondition(request.value(forHTTPHeaderField: "Content-Type") == "application/json")
            let payload = try! JSONDecoder().decode([String: String].self, from: readRequestBody())
            let operationID = payload["operationId"]!
            precondition(UUID(uuidString: operationID) != nil)
            if payload["content"] == "data:audio/mp4;base64,AQID" {
                respond(200, #"{"transcribeFailed":true,"committed":false}"#)
                return
            }
            if payload["content"] == "HTTP rejection" {
                respond(422, #"{"error":"transcription_failed"}"#)
                return
            }
            if payload["content"] == "No food" {
                respond(200, #"{"noFood":true,"committed":false}"#)
                return
            }
            if payload["content"] == "Unconfirmed meal" {
                respond(200, "{}")
                return
            }
            if payload["content"] == "Toast" {
                precondition(payload["date"] == "2026-10-30")
            }
            let priorAttempts = Self.mealOperations[operationID, default: 0]
            Self.mealOperations[operationID] = priorAttempts + 1
            if payload["type"] == "text" && priorAttempts == 0 {
                client?.urlProtocol(self, didFailWithError: URLError(.timedOut))
            } else {
                respond(200, #"{"committed":true}"#)
            }
        case "/api/v1/journalist/text":
            precondition(bearer == "Bearer valid" && request.httpMethod == "POST")
            precondition(request.value(forHTTPHeaderField: "Content-Type") == "text/plain; charset=utf-8")
            let inputID = request.value(forHTTPHeaderField: "X-Dayside-Input-Id")!
            Self.journalInputs.append(inputID)
            let receiptID = Self.journalInputs.count == 1 ? "other-input" : inputID
            respond(200, #"{"ok":true,"inputId":"\#(receiptID)","duplicate":true}"#)
        default:
            preconditionFailure("Unexpected request: \(path)")
        }
    }

    private func readRequestBody() -> Data {
        if let body = request.httpBody { return body }
        guard let stream = request.httpBodyStream else {
            preconditionFailure("Missing HTTP request body")
        }
        stream.open()
        defer { stream.close() }
        var body = Data()
        var buffer = [UInt8](repeating: 0, count: 1024)
        while true {
            let count = stream.read(&buffer, maxLength: buffer.count)
            precondition(count >= 0)
            if count == 0 { return body }
            body.append(contentsOf: buffer.prefix(count))
        }
    }

    private func respond(_ status: Int, _ body: String) {
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
