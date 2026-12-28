import DesktopApp
import DesktopShell
import DesktopCore
import AVFoundation
import AppKit
import SwiftUI
import UserNotifications

@MainActor final class CompanionModel: ObservableObject {
    let profile: Profile
    private let keychain: KeychainStore
    private let defaults: UserDefaults
    private let client = SessionClient()
    private lazy var notifications = UNUserNotificationCenter.current()
    private var pending: CaptureDraft?
    @Published private var captureAttempt: UUID?
    @Published private var captureFailure: CaptureFailure?
    private let intakeRecorder = IntakeRecorder()
    private var recordingDeadline: Task<Void, Never>?
    private(set) var heldRecordingOutcome: HeldIntakePolicy.RecordingOutcome?
    private var microphonePermissionRequest: Task<Bool, Never>?
    @Published private(set) var recordingStartedAt: Date?
    @Published private(set) var holdingIntakeKey = false
    var recordingIntake: Bool { recordingStartedAt != nil }
    @Published private(set) var requestingMicrophone = false
    @Published private(set) var intakeAudio: Data?
    private var refreshRevision = 0
    private var fetchedAt: Date?
    private var snapshot: DaySnapshot?
    @Published var historyDate: String?
    @Published var historyOffset = 0
    var historyTimeZone: TimeZone { householdTimezone.flatMap(TimeZone.init(identifier:)) ?? .current }

    func intakeWeek(from: String, through: String) async throws -> [IntakeWeekDay] {
        guard let session else { throw URLError(.userAuthenticationRequired) }
        return try await client.intakeWeek(session, from: from, through: through)
    }

    func intakeDay(_ date: String) async throws -> IntakeHistoryDay {
        guard let session else { throw URLError(.userAuthenticationRequired) }
        return try await client.intakeDay(session, date: date)
    }
    private var lastConfirmedDay: String?
    private var lastConfirmedFoodRule: FoodRule?
    private var lastConfirmedTrackers: [DaySnapshot.Tracker]?
    private var householdTimezone: String?
    private var evaluationTimer: Timer?

    @Published var serverText: String
    @Published var username: String
    @Published var password = ""
    @Published var message: String?
    @Published var captureMessage: String?
    @Published private(set) var acceptance: CaptureAcceptance?
    @Published private(set) var recoveringDraft = false
    @Published private(set) var restoredDraft = false
    private var mealSavedAt: Date?
    private var suspendedDrafts: [CaptureAccountScope: SuspendedDraft] = [:]

    private struct SuspendedDraft {
        let context: CaptureContext
        let text: String
        let audio: Data?
        let pending: CaptureDraft?
        let failure: CaptureFailure?
        let message: String?
    }
    @Published var household: HouseholdContext?
    @Published private(set) var connectedServer: URL?
    @Published private(set) var session: Session? {
        didSet { SessionWatch.update(session) }
    }
    @Published private(set) var busy = false
    @Published private(set) var canRetrySessionRestore = false
    var sending: Bool { captureAttempt != nil }
    @Published private(set) var attention: AttentionState = .clear {
        didSet {
            guard attention != oldValue else { return }
            switch attention {
            case .clear: Diagnostics.reminder.notice("attention.clear")
            case .unavailable: Diagnostics.reminder.notice("attention.unavailable")
            case .due(let rule, let count):
                Diagnostics.reminder.notice("attention.due", ["food_rule": String(describing: rule?.rawValue ?? "none"), "red_trackers": String(describing: count)])
            }
            statusChanged?()
        }
    }
    @Published private(set) var rule: FoodRule?
    @Published private(set) var snoozeUntil: Date?
    @Published private(set) var trackers: [DaySnapshot.Tracker]?
    @Published private(set) var updatingDay = false
    @Published private(set) var dayUpdateError: String?
    @Published private(set) var refreshingToday = false
    @Published private(set) var lastConfirmedFood: DaySnapshot.Food?
    @Published private(set) var lastConfirmedAt: Date?
    @Published private(set) var food: DaySnapshot.Food?
    @Published private(set) var captureContext: CaptureContext?
    var captureKind: CaptureDraft.Kind? { captureContext?.kind }
    @Published var captureText = ""
    @Published private(set) var times: Profile.ReminderTimes
    @Published private(set) var notificationsEnabled = false
    @Published private(set) var wantsNotifications = false
    @Published private(set) var requestingNotificationPermission = false
    @Published private(set) var notificationPermissionDenied = false
    @Published private(set) var sendingTestBanner = false
    @Published private(set) var testBannerMessage: String?
    var statusChanged: (() -> Void)?

    init(profile: Profile, bundleID: String) {
        self.profile = profile
        keychain = KeychainStore(service: bundleID)
        defaults = UserDefaults(suiteName: bundleID) ?? .standard
        serverText = defaults.string(forKey: "server") ?? profile.serverURL?.absoluteString ?? ""
        username = defaults.string(forKey: "username") ?? profile.username ?? ""
        times = profile.reminders
    }

    func has(_ capability: String) -> Bool { profile.capabilities.contains(capability) }

    func restore() async {
        guard profile.requiresAccount, session == nil, !busy else { return }
        Diagnostics.auth.notice("restore.requested")
        message = nil
        busy = true
        defer { busy = false }
        do {
            guard let saved = try await keychain.load() else { canRetrySessionRestore = false; await signInOwner(); return }
            canRetrySessionRestore = false
            serverText = saved.server.absoluteString
            username = saved.account.username
            let verified = try await client.provision(server: saved.server, token: saved.token, expectedUsername: saved.account.username)
            guard verified.account.householdId == saved.account.householdId else {
                try await keychain.clear()
                message = "The household changed. Sign in again."
                return
            }
            activate(verified)
        } catch {
            Diagnostics.auth.error("restore.failed", ["reason": String(describing: Diagnostics.failure(error))])
            if (error as? APIError)?.status == 401 {
                try? await keychain.clear()
                if await signInOwner() { return }
            }
            if ConnectionFailure.canRetry(error) {
                canRetrySessionRestore = true
                message = "\(ConnectionFailure.message(error)) Your sign-in is still saved."
            } else {
                message = ConnectionFailure.message(error)
            }
        }
    }

    /// Somebody chose to sign out here. The app does not sign them in again by itself.
    private static let signedOutKey = "session.signed-out"

    /// A paired Mac that belongs to a person is signed in as them, with no form. The station decides whose it is.
    @discardableResult private func signInOwner() async -> Bool {
        guard !defaults.bool(forKey: Self.signedOutKey), let server = ServerOrigin.parse(serverText) else { return false }
        do {
            guard let proof = try await ThisScreen.owner(server),
                  let verified = try await client.ownerSession(server: server, screen: proof.id, credential: proof.credential) else { return false }
            try await keychain.save(verified)
            activate(verified)
            Diagnostics.auth.notice("owner.signed_in")
            return true
        } catch {
            Diagnostics.auth.error("owner.sign_in_failed", ["reason": Diagnostics.failure(error)])
            if ConnectionFailure.canRetry(error) { canRetrySessionRestore = true; message = ConnectionFailure.message(error) }
            return false
        }
    }

    func connect() async {
        Diagnostics.auth.notice("connect.requested")
        guard !busy, let server = ServerOrigin.parse(serverText) else {
            if !busy { message = "Enter the HTTPS address of your Dayside Station server." }
            return
        }
        busy = true
        defer { busy = false }
        do {
            let context = try await client.context(server: server)
            guard !context.needsSetup else {
                message = "Finish setting up this household in your browser first."
                return
            }
            ClientLogRelay.shared.configure(server: server)
            Diagnostics.auth.notice("connect.completed")
            household = context
            message = nil
            defaults.removeObject(forKey: Self.signedOutKey)
            if await signInOwner() { return }
            connectedServer = server
        } catch {
            Diagnostics.auth.error("connect.failed", ["reason": String(describing: Diagnostics.failure(error))])
            message = ConnectionFailure.message(error)
        }
    }

    func changeServer() {
        canRetrySessionRestore = false
        connectedServer = nil
        household = nil
        password = ""
        message = nil
    }

    func signIn() async {
        Diagnostics.auth.notice("sign_in.requested")
        guard !busy, let server = connectedServer else { return }
        busy = true
        defer { busy = false; password = "" }
        do {
            let verified = try await client.login(server: server, username: username, password: password)
            try await keychain.save(verified)
            activate(verified)
        } catch {
            Diagnostics.auth.error("sign_in.failed", ["reason": String(describing: Diagnostics.failure(error))])
            message = ConnectionFailure.message(error)
        }
    }

    func signOut() async {
        Diagnostics.auth.notice("sign_out.requested")
        guard let hadSession = session, !sending, !busy else { return }
        busy = true
        defer { busy = false }
        do {
            try await keychain.clear()
        } catch {
            message = error.localizedDescription
            return
        }
        defaults.set(true, forKey: Self.signedOutKey)
        reset()
        suspendedDrafts.removeValue(forKey: CaptureAccountScope(hadSession))
        recoveringDraft = false
        do { try await client.logout(hadSession) }
        catch { message = "Signed out on this Mac. The server could not be reached to revoke the session." }
    }

    private func activate(_ verified: Session) {
        ClientLogRelay.shared.configure(server: verified.server)
        Diagnostics.auth.notice("session.activated")
        session = verified
        canRetrySessionRestore = false
        defaults.removeObject(forKey: Self.signedOutKey)
        householdTimezone = defaults.string(forKey: accountKey("household-timezone"))
        if hasDayStatus { attention = .unavailable }
        serverText = verified.server.absoluteString
        username = verified.account.username
        defaults.set(serverText, forKey: "server")
        defaults.set(username, forKey: "username")
        times = decode(Profile.ReminderTimes.self, key: "times") ?? profile.reminders
        wantsNotifications = defaults.bool(forKey: accountKey("notifications"))
        notificationsEnabled = false
        message = nil
        if let draft = suspendedDrafts.removeValue(forKey: CaptureAccountScope(verified)) {
            captureContext = draft.context
            captureText = draft.text
            intakeAudio = draft.audio
            pending = draft.pending
            captureFailure = draft.failure
            restoredDraft = true
            captureMessage = draft.pending != nil ? "Draft restored. Select Retry when you’re ready."
                : draft.message ?? "Draft restored. Review it before sending."
            Diagnostics.capture.notice("capture.restored")
        }
        recoveringDraft = false
        Task { await refresh() }
    }

    private func reset() {
        historyDate = nil
        historyOffset = 0
        refreshRevision += 1
        clearFoodNotifications()
        session = nil
        refreshingToday = false
        householdTimezone = nil
        notificationPermissionDenied = false
        testBannerMessage = nil
        notificationsEnabled = false
        wantsNotifications = false
        dayUpdateError = nil
        clearSnapshot()
        clearVoiceCapture()
        pending = nil
        captureAttempt = nil
        captureFailure = nil
        captureContext = nil
        captureText = ""
        captureMessage = nil
        acceptance = nil
        restoredDraft = false
        mealSavedAt = nil
        changeServer()
    }

    var browserServer: URL? {
        session?.server ?? connectedServer ?? (defaults.string(forKey: "server") ?? profile.serverURL?.absoluteString)
            .flatMap { ServerOrigin.parse($0) }
    }

    func saveBrowserServer() {
        guard !profile.requiresAccount, let server = ServerOrigin.parse(serverText) else { return }
        serverText = server.absoluteString
        defaults.set(serverText, forKey: "server")
        ClientLogRelay.shared.configure(server: server)
        message = nil
    }

    func open(_ path: String) {
        Diagnostics.interaction.notice("browser_link.requested")
        guard let server = browserServer,
              let url = ServerOrigin.link(path, at: server) else { return }
        NSWorkspace.shared.open(url)
    }

    func startCapture(_ kind: CaptureDraft.Kind, origin: CaptureOrigin = .today) {
        Diagnostics.capture.notice("capture.opened", ["kind": String(describing: kind.rawValue)])
        guard session != nil, !sending, has(kind == .dated ? "meal-capture" : TextEntry.feature) else { return }
        let existing = activeDraftContext
        if let existing, existing.kind != kind {
            captureMessage = "Finish or discard the current draft before switching."
            return
        }
        if captureKind != kind { captureMessage = nil }
        acceptance = nil
        mealSavedAt = nil
        captureContext = existing ?? CaptureContext(kind: kind, origin: origin)
    }

    func discardCapture() {
        Diagnostics.capture.notice("capture.discard_requested")
        guard !sending else { return }
        clearVoiceCapture()
        pending = nil
        captureFailure = nil
        captureText = ""
        restoredDraft = false
        captureContext = nil
        captureMessage = nil
    }

    var activeDraftContext: CaptureContext? {
        guard pending != nil || !captureText.isEmpty || intakeAudio != nil || recordingIntake else { return nil }
        return captureContext
    }

    var activeDraftKind: CaptureDraft.Kind? { activeDraftContext?.kind }

    var hasPendingCapture: Bool { pending != nil }

    var canSendCapture: Bool {
        session != nil && !busy && !sending && !recordingIntake && !requestingMicrophone &&
            (intakeAudio != nil || (!captureText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
                captureText.utf8.count <= 16_384))
    }

    func startHeldIntake(whileHeld: @escaping () -> Bool) async {
        guard whileHeld() else { return }
        holdingIntakeKey = true
        heldRecordingOutcome = nil
        await startIntakeRecording(whileHeld: whileHeld)
    }

    enum HeldIntakeResult {
        case ready, tooShort, unreadable, notStarted
    }

    func finishHeldIntake() -> HeldIntakeResult {
        guard holdingIntakeKey else { return .notStarted }
        stopIntakeRecording()
        holdingIntakeKey = false
        switch heldRecordingOutcome {
        case .ready: return .ready
        case .tooShort: return .tooShort
        case .unreadable: return .unreadable
        case nil: return .notStarted
        }
    }

    func cancelHeldIntake() {
        guard holdingIntakeKey else { return }
        holdingIntakeKey = false
        cancelVoiceCaptureOnEscape()
    }

    var needsMicrophoneSettings: Bool {
        let permission = AVCaptureDevice.authorizationStatus(for: .audio)
        return permission == .denied || permission == .restricted
    }

    var canReplaceIntakeRecording: Bool {
        captureFailure == .rejected && intakeAudio != nil && canStartIntakeRecording
    }

    private var canStartIntakeRecording: Bool {
        captureKind == .dated && !busy && !recordingIntake && !sending && pending == nil && captureText.isEmpty
    }

    func startIntakeRecording(whileHeld: (() -> Bool)? = nil, replacing: Bool = false) async {
        guard let session, let context = captureContext, canStartIntakeRecording,
              (replacing ? canReplaceIntakeRecording : intakeAudio == nil) else { return }
        var permission = AVCaptureDevice.authorizationStatus(for: .audio)
        if requestingMicrophone || permission == .notDetermined {
            let granted = await requestMicrophonePermission()
            guard self.session == session, captureContext == context, canStartIntakeRecording,
                  (replacing ? canReplaceIntakeRecording : intakeAudio == nil) else { return }
            if let whileHeld {
                guard whileHeld() else { return }
                permission = granted ? .authorized : .denied
            } else {
                let action = replacing ? "Record Again" : "Record Voice"
                captureMessage = granted ? "Microphone ready. Select \(action) to begin."
                    : "Allow microphone access for Dayside in System Settings to record intake."
                return
            }
        }
        guard permission == .authorized else {
            captureMessage = "Allow microphone access for Dayside in System Settings to record intake."
            return
        }
        do {
            try intakeRecorder.start()
            recordingStartedAt = Date()
            captureMessage = nil
            Diagnostics.capture.notice("voice.recording_started")
            recordingDeadline = Task { [weak self] in
                do { try await Task.sleep(for: .seconds(IntakeRecorder.maximumSeconds)) } catch { return }
                self?.stopIntakeRecording()
            }
        } catch {
            captureMessage = "Couldn’t start the microphone."
        }
    }

    private func requestMicrophonePermission() async -> Bool {
        if let microphonePermissionRequest { return await microphonePermissionRequest.value }
        requestingMicrophone = true
        let request = Task { [weak self] in
            defer {
                self?.microphonePermissionRequest = nil
                self?.requestingMicrophone = false
            }
            return await AVCaptureDevice.requestAccess(for: .audio)
        }
        microphonePermissionRequest = request
        return await request.value
    }

    func cancelVoiceCaptureOnEscape() {
        guard captureKind == .dated, !sending, pending == nil, !restoredDraft,
              captureFailure == nil, recordingIntake || intakeAudio != nil else { return }
        discardCapture()
        Diagnostics.capture.notice("voice.cancelled")
    }

    func stopIntakeRecording() {
        guard recordingIntake else { return }
        recordingDeadline?.cancel()
        recordingDeadline = nil
        recordingStartedAt = nil
        do {
            let recording = try intakeRecorder.stop()
            if holdingIntakeKey {
                let outcome = HeldIntakePolicy.recordingOutcome(duration: (try? AVAudioPlayer(data: recording))?.duration)
                heldRecordingOutcome = outcome
                if outcome == .unreadable { throw IntakeRecorder.RecordingError.unreadable }
            }
            intakeAudio = recording
            captureFailure = nil
            Diagnostics.capture.notice("voice.recording_ready")
        } catch IntakeRecorder.RecordingError.tooShort {
            if holdingIntakeKey { heldRecordingOutcome = .tooShort }
            captureMessage = IntakeRecorder.RecordingError.tooShort.localizedDescription
        } catch {
            if holdingIntakeKey {
                heldRecordingOutcome = .unreadable
                captureMessage = "Hold the intake shortcut again or open the recorder to try again."
            } else {
                captureMessage = error.localizedDescription
            }
        }
    }

    var intakeAudioDuration: TimeInterval? {
        guard let intakeAudio else { return nil }
        return (try? AVAudioPlayer(data: intakeAudio))?.duration
    }

    func playIntakeRecording() {
        guard let intakeAudio else { return }
        do { try intakeRecorder.play(intakeAudio) }
        catch { captureMessage = error.localizedDescription }
    }

    private func clearVoiceCapture() {
        recordingDeadline?.cancel()
        recordingDeadline = nil
        intakeRecorder.cancel()
        heldRecordingOutcome = nil
        holdingIntakeKey = false
        recordingStartedAt = nil
        intakeAudio = nil
    }

    func beginSubmission(refreshAfterSave: Bool) -> Task<CaptureAcceptance?, Never>? {
        guard let session, let captureContext, canSendCapture else { return nil }
        let date = captureContext.intakeDate
        let draft = pending ?? intakeAudio.map { CaptureDraft(intakeAudio: $0, date: date) }
            ?? CaptureDraft(kind: captureContext.kind, text: captureText, date: date)
        let attempt = UUID()
        let started = ContinuousClock.now
        Diagnostics.capture.notice("capture.submitted", ["kind": String(describing: draft.kind.rawValue), "input_id": String(describing: draft.inputID), "retry": String(describing: self.pending != nil)])
        pending = draft
        captureAttempt = attempt
        if captureFailure != .unconfirmed { captureFailure = nil }
        captureMessage = nil
        return Task {
            await submitClaimedDraft(draft, context: captureContext, session: session, attempt: attempt,
                                     refreshAfterSave: refreshAfterSave, started: started)
        }
    }

    private func submitClaimedDraft(_ draft: CaptureDraft, context: CaptureContext, session: Session,
                                    attempt: UUID, refreshAfterSave: Bool,
                                    started: ContinuousClock.Instant) async -> CaptureAcceptance? {
        let elapsedMilliseconds = {
            let elapsed = started.duration(to: .now).components
            return elapsed.seconds * 1000 + elapsed.attoseconds / 1_000_000_000_000_000
        }
        guard self.session == session, captureAttempt == attempt, pending?.inputID == draft.inputID else { return nil }
        defer {
            if captureAttempt == attempt { captureAttempt = nil }
        }
        do {
            let receipt = try await CaptureClient(client: client).submit(draft, session: session)
            guard self.session == session, captureAttempt == attempt, pending?.inputID == receipt.inputId else {
                Diagnostics.capture.notice("capture.receipt_ignored", ["input_id": String(describing: draft.inputID), "ms": String(describing: elapsedMilliseconds())])
                return nil
            }
            Diagnostics.capture.notice("capture.accepted", ["kind": String(describing: draft.kind.rawValue), "input_id": String(describing: draft.inputID), "duplicate": String(describing: receipt.duplicate), "ms": String(describing: elapsedMilliseconds())])
            pending = nil
            captureFailure = nil
            clearVoiceCapture()
            captureText = ""
            restoredDraft = false
            let acceptance = CaptureAcceptance(inputID: receipt.inputId, context: context)
            if let date = context.intakeDate {
                historyDate = date
                historyOffset = IntakeWeek.weeksBack(for: date, now: Date(), timezone: historyTimeZone) ?? 0
            }
            self.acceptance = acceptance
            mealSavedAt = acceptance.refreshesToday ? Date() : nil
            self.captureContext = nil
            captureAttempt = nil
            if acceptance.refreshesToday && refreshAfterSave { await refresh() }
            return self.session == session && self.acceptance == acceptance ? acceptance : nil
        } catch {
            let failure = CaptureFailure(error)
            Diagnostics.capture.error("capture.failed", ["kind": String(describing: draft.kind.rawValue), "input_id": String(describing: draft.inputID), "outcome": String(describing: failure.rawValue), "reason": String(describing: Diagnostics.failure(error)), "ms": String(describing: elapsedMilliseconds())])
            guard self.session == session, captureAttempt == attempt, pending?.inputID == draft.inputID else { return nil }
            switch failure {
            case .unconfirmed:
                captureFailure = .unconfirmed
                captureMessage = "\(ConnectionFailure.message(error)) Your draft is still here. Select Retry to check delivery."
            case .rejected where captureFailure == .unconfirmed:
                captureMessage = "\(ConnectionFailure.message(error)) Delivery of the original attempt is still unconfirmed."
                Diagnostics.capture.notice("capture.retry_unconfirmed", ["input_id": String(describing: draft.inputID)])
            case .rejected, .operationRejected:
                captureFailure = .rejected
                pending = nil
                captureMessage = ConnectionFailure.message(error)
            case .sessionExpired:
                await markSessionExpired(captureRequestRejected: true)
            }
            return nil
        }
    }

    func setDayClosure(_ closure: SessionClient.DayClosure) async {
        guard let session, let snapshot, food != nil, !updatingDay else { return }
        updatingDay = true
        dayUpdateError = nil
        defer { updatingDay = false }
        do {
            try await client.setDayClosure(closure, date: snapshot.date, session: session)
            guard self.session == session else { return }
            Diagnostics.reminder.notice("day.closure_saved", ["status": String(describing: closure.rawValue)])
            await refresh()
        } catch {
            guard self.session == session else { return }
            dayUpdateError = "Day status couldn’t be updated. Try again."
            if (error as? APIError)?.status == 401 { await markSessionExpired() }
        }
    }

    var todayAcceptance: CaptureAcceptance? {
        guard let acceptance, acceptance.context.returnAfterAcceptance == .today else { return nil }
        return acceptance
    }

    func dismissEntryReceipt(_ receipt: CaptureAcceptance) {
        guard receipt.context.kind == .entry, todayAcceptance == receipt else { return }
        acceptance = nil
    }

    var mealReceiptDetail: String? {
        guard has("food-reminders"), todayAcceptance?.refreshesToday == true, let saved = mealSavedAt,
              lastConfirmedAt.map({ $0 < saved }) ?? true else { return nil }
        return refreshingToday ? "Updating Today’s budget…" : "Refresh Today to check the updated total."
    }

    private var hasDayStatus: Bool { has("food-reminders") || has("tracker-status") }

    func refresh(afterWake: Bool = false) async {
        guard let session, hasDayStatus else { return }
        refreshRevision += 1
        let revision = refreshRevision
        refreshingToday = true
        defer { if revision == refreshRevision { refreshingToday = false } }
        if afterWake {
            snapshot = nil
            fetchedAt = nil
            await evaluate(deliverNotifications: false)
        }
        if has("food-reminders") { await refreshNotificationPermission(for: session) }
        guard revision == refreshRevision else { return }
        let requestedAt = Date()
        do {
            let result = try await client.today(session, knownTimezone: householdTimezone)
            guard revision == refreshRevision else { return }
            snapshot = result
            fetchedAt = requestedAt
            if householdTimezone != result.timezone, TimeZone(identifier: result.timezone) != nil {
                householdTimezone = result.timezone
                defaults.set(result.timezone, forKey: accountKey("household-timezone"))
            }
            await evaluate()
        } catch {
            guard revision == refreshRevision else { return }
            snapshot = nil
            fetchedAt = nil
            if (error as? APIError)?.status == 401 {
                await markSessionExpired()
            } else {
                await evaluate(deliverNotifications: false)
            }
        }
    }

    var cachedTodayFood: DaySnapshot.Food? {
        confirmedDay(at: Date()) == nil ? nil : lastConfirmedFood
    }

    private func confirmedDay(at now: Date) -> String? {
        guard let lastConfirmedDay, let householdTimezone,
              ReminderPolicy.isHouseholdDay(lastConfirmedDay, timezone: householdTimezone, now: now) else { return nil }
        return lastConfirmedDay
    }

    private func clearConfirmedDay() {
        lastConfirmedDay = nil
        lastConfirmedFood = nil
        lastConfirmedAt = nil
        lastConfirmedFoodRule = nil
        lastConfirmedTrackers = nil
    }

    private func clearSnapshot() {
        snapshot = nil
        fetchedAt = nil
        clearConfirmedDay()
        trackers = nil
        food = nil
        rule = nil
        snoozeUntil = nil
        attention = session == nil ? .clear : .unavailable
        scheduleEvaluation()
    }

    private func markSessionExpired(captureRequestRejected: Bool = false) async {
        guard let session else { return }
        Diagnostics.auth.notice("session.expired")
        stopIntakeRecording()
        let context = activeDraftContext
        if let context {
            suspendedDrafts[CaptureAccountScope(session)] = SuspendedDraft(
                context: context, text: captureText, audio: intakeAudio, pending: pending,
                failure: sending && !captureRequestRejected ? .unconfirmed : captureFailure,
                message: captureMessage)
            Diagnostics.capture.notice("capture.suspended")
        }
        reset()
        recoveringDraft = context != nil
        message = "Your session expired. Sign in again."
        let wasBusy = busy
        busy = true
        defer { busy = wasBusy }
        try? await keychain.clear()
        await signInOwner()
    }

    func setTimes(lunch: String, evening: String) {
        let pattern = #"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$"#
        guard lunch.range(of: pattern, options: .regularExpression) != nil,
              evening.range(of: pattern, options: .regularExpression) != nil, lunch < evening else {
            message = "The evening reminder has to come after lunch."
            return
        }
        Diagnostics.reminder.notice("schedule.updated")
        times = .init(lunch: lunch, evening: evening)
        save(times, key: "times")
        message = nil
        Task { await evaluate() }
    }

    private func refreshNotificationPermission(for accountSession: Session) async {
        let settings = await notifications.notificationSettings()
        guard session == accountSession else { return }
        let authorized = settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional
        let available = authorized && settings.alertSetting == .enabled && settings.alertStyle != .none
        notificationPermissionDenied = settings.authorizationStatus == .denied || (authorized && !available)
        notificationsEnabled = wantsNotifications && available
    }

    func enableNotifications() async {
        guard let session, !requestingNotificationPermission else { return }
        requestingNotificationPermission = true
        defer { requestingNotificationPermission = false }
        do {
            _ = try await notifications.requestAuthorization(options: [.alert, .sound])
            guard self.session == session else { return }
            wantsNotifications = true
            defaults.set(true, forKey: accountKey("notifications"))
            await refreshNotificationPermission(for: session)
            Diagnostics.reminder.notice("notification.permission", ["granted": String(describing: self.notificationsEnabled)])
            if notificationsEnabled { await evaluate() }
        } catch { message = error.localizedDescription }
    }

    func disableNotifications() {
        Diagnostics.reminder.notice("notification.disabled")
        wantsNotifications = false
        notificationsEnabled = false
        defaults.set(false, forKey: accountKey("notifications"))
        clearFoodNotifications()
        removeFoodNotifications(["dayside-test-banner"])
        testBannerMessage = nil
    }

    func sendTestBanner() async {
        guard let session, !sendingTestBanner else { return }
        sendingTestBanner = true
        defer { sendingTestBanner = false }
        testBannerMessage = nil
        await refreshNotificationPermission(for: session)
        guard self.session == session else { return }
        guard notificationsEnabled else {
            testBannerMessage = "Enable Dayside banners in macOS, then try again."
            return
        }
        let content = UNMutableNotificationContent()
        content.title = "Dayside test banner"
        content.body = "Your Mac can show Dayside reminders."
        let request = UNNotificationRequest(identifier: "dayside-test-banner", content: content,
            trigger: UNTimeIntervalNotificationTrigger(timeInterval: 2, repeats: false))
        do {
            try await notifications.add(request)
            guard self.session == session, wantsNotifications else {
                removeFoodNotifications([request.identifier])
                return
            }
            Diagnostics.reminder.notice("notification.test_enqueued")
            testBannerMessage = "Test queued. Check your banner or Notification Center."
        } catch {
            guard self.session == session else { return }
            Diagnostics.reminder.error("notification.test_failed", ["reason": String(describing: Diagnostics.failure(error))])
            testBannerMessage = "macOS couldn’t queue the test banner."
        }
    }

    private func snoozableFood(at now: Date) -> (day: String, rule: FoodRule)? {
        guard let day = confirmedDay(at: now), let rule else { return nil }
        return (day, rule)
    }

    func snooze(at now: Date = Date()) {
        Diagnostics.reminder.notice("snooze.requested")
        guard let food = snoozableFood(at: now) else { return }
        var history = loadHistory(day: food.day)
        history.snooze(until: now.addingTimeInterval(3600))
        Diagnostics.reminder.notice("snooze.applied", ["duration_seconds": "3600"])
        save(history, key: "food-history")
        clearFoodNotifications()
        Task { await evaluate(deliverNotifications: false) }
    }

    func endSnooze() {
        guard let day = confirmedDay(at: Date()), snoozeUntil != nil else { return }
        var history = loadHistory(day: day)
        history.endSnooze()
        save(history, key: "food-history")
        Diagnostics.reminder.notice("snooze.ended")
        Task { await evaluate(deliverNotifications: false) }
    }

    private func evaluateFood(now: Date, history: DailyReminderHistory? = nil)
        -> (decision: ReminderDecision, candidate: FoodRule?) {
        let snapshot = has("food-reminders") ? self.snapshot : nil
        let candidate = ReminderPolicy.evaluate(snapshot: snapshot, fetchedAt: fetchedAt, now: now, times: times)
        guard let rule = candidate.rule, let snapshot else { return (candidate, nil) }
        let history = history ?? loadHistory(day: snapshot.date)
        let decision = ReminderPolicy.evaluate(snapshot: snapshot, fetchedAt: fetchedAt, now: now, times: times,
            history: history.history(for: rule))
        return (decision, rule)
    }

    private func scheduleEvaluation(now: Date = Date()) {
        evaluationTimer?.invalidate()
        evaluationTimer = nil
        guard session != nil, let householdTimezone else { return }

        let boundary = ReminderPolicy.nextBoundary(after: now, timezone: householdTimezone, times: times)
        let history = decode(DailyReminderHistory.self, key: "food-history")
        let snoozeEnd = history.flatMap { history -> Date? in
            guard ReminderPolicy.isHouseholdDay(history.day, timezone: householdTimezone, now: now),
                  let end = history.snoozeDeadline, end > now else { return nil }
            return end
        }
        let refreshDate = [boundary, snoozeEnd].compactMap { $0 }.min()
        let expiry = fetchedAt.map { $0.addingTimeInterval(ReminderPolicy.snapshotLifetime) }
        guard let schedule = ReminderSchedule(now: now, refreshAt: refreshDate, expiresAt: expiry) else { return }
        let timer = Timer(fire: schedule.deadline, interval: 0, repeats: false) { [weak self] timer in
            guard let self else { return }
            let timerID = ObjectIdentifier(timer)
            Task { @MainActor in
                guard self.evaluationTimer.map(ObjectIdentifier.init) == timerID else { return }
                // Update the menu bar immediately and confirm timed alerts with a fresh request.
                await self.evaluate(deliverNotifications: false)
                if schedule.shouldRefresh(at: Date()) { await self.refresh() }
            }
        }
        evaluationTimer = timer
        RunLoop.main.add(timer, forMode: .common)
    }

    private func evaluate(deliverNotifications: Bool = true) async {
        guard session != nil, hasDayStatus else { return }
        let now = Date()
        if lastConfirmedDay != nil, confirmedDay(at: now) == nil {
            clearConfirmedDay()
            clearFoodNotifications()
        }
        let fresh = ReminderPolicy.isFresh(snapshot: snapshot, fetchedAt: fetchedAt, now: now) ? snapshot : nil
        let history = (fresh?.date ?? confirmedDay(at: now)).map { loadHistory(day: $0) }
        let (decision, candidate) = evaluateFood(now: now, history: history)
        food = fresh?.food
        if let fresh {
            lastConfirmedDay = fresh.date
            if let food {
                lastConfirmedFood = food
                lastConfirmedAt = fetchedAt
                lastConfirmedFoodRule = candidate
            }
            if let trackers = fresh.trackers { lastConfirmedTrackers = trackers }
        }
        trackers = has("tracker-status") ? lastConfirmedTrackers : nil

        // A failed read can retain a confirmed rule, but only a fresh read can generate one.
        let confirmedRule = lastConfirmedFoodRule
        let snoozed = confirmedRule != nil && (history?.snoozeDeadline.map { $0 > now } ?? false)
        rule = snoozed ? nil : confirmedRule
        snoozeUntil = snoozed ? history?.snoozeDeadline : nil
        attention = lastConfirmedFood == nil && trackers == nil
            ? .unavailable : ReminderPolicy.attention(foodRule: rule, trackers: trackers)
        scheduleEvaluation(now: now)

        if food != nil { clearFoodNotifications(except: rule) }
        guard deliverNotifications, decision.notify, notificationsEnabled, let currentSession = session,
              let candidate = decision.rule, var history else { return }
        let day = history.day
        let content = UNMutableNotificationContent()
        content.title = candidate == .lunch ? "No food logged today" : "Food log may be incomplete"
        content.body = "Log a meal in Dayside Station."
        content.categoryIdentifier = "food"
        content.sound = .default
        content.userInfo = ["account": accountKey(""), "date": day, "rule": candidate.rawValue]
        // Reserve delivery before suspension so overlapping refreshes cannot enqueue it twice.
        let previous = history
        let deliveryID = history.markNotified(for: candidate)
        let historyKey = accountKey("food-history")
        save(history, defaultsKey: historyKey)

        let requestID = "food-\(candidate.rawValue)-\(deliveryID.uuidString)"
        if let previousID = activeFoodNotifications.updateValue(requestID, forKey: candidate.rawValue) {
            removeFoodNotifications([previousID])
        }
        let request = UNNotificationRequest(identifier: requestID, content: content, trigger: nil)
        do {
            try await notifications.add(request)
            Diagnostics.reminder.notice("notification.enqueued", ["rule": String(describing: candidate.rawValue), "id": String(describing: requestID)])
        } catch {
            Diagnostics.reminder.error("notification.enqueue_failed", ["rule": String(describing: candidate.rawValue), "reason": String(describing: Diagnostics.failure(error))])
            releaseNotification(deliveryID, restoring: previous, for: candidate, day: day, defaultsKey: historyKey)
            if activeFoodNotifications[candidate.rawValue] == requestID {
                activeFoodNotifications.removeValue(forKey: candidate.rawValue)
            }
        }
        if session != currentSession || activeFoodNotifications[candidate.rawValue] != requestID {
            removeFoodNotifications([requestID])
        }
    }

    func handleNotification(_ response: UNNotificationResponse) -> Bool {
        let action: FoodNotificationAction
        switch response.actionIdentifier {
        case "snooze": action = .snooze
        case "log-meal", UNNotificationDefaultActionIdentifier: action = .openMeal
        default: return false
        }
        return handleFoodNotification(action, request: response.notification.request)
    }

    private func handleFoodNotification(_ action: FoodNotificationAction, request: UNNotificationRequest) -> Bool {
        let info = request.content.userInfo
        let rawRule = info["rule"] as? String
        let now = Date()
        let activeID = rawRule.map { activeFoodNotifications[$0] ?? "food-\($0)" }
        let eligible = action.isEligible(
            notificationAccount: info["account"] as? String,
            currentAccount: session == nil ? nil : accountKey(""),
            date: info["date"] as? String, timezone: householdTimezone, now: now,
            rule: rawRule.flatMap(FoodRule.init(rawValue:)),
            notificationID: request.identifier, activeID: activeID,
            dueRule: action == .snooze ? snoozableFood(at: now)?.rule : nil
        )
        Diagnostics.reminder.notice("notification.responded", ["snooze": String(describing: action == .snooze), "eligible": String(describing: eligible)])
        guard eligible else { return false }
        if action == .snooze { snooze(at: now); return false }
        return true
    }

    private var activeFoodNotifications: [String: String] {
        get { defaults.dictionary(forKey: "active-food-notifications") as? [String: String] ?? [:] }
        set { defaults.set(newValue, forKey: "active-food-notifications") }
    }

    private func clearFoodNotifications(except rule: FoodRule? = nil) {
        let foodRules: [FoodRule] = [.lunch, .evening]
        let cleared = foodRules.filter { $0 != rule }
        var active = activeFoodNotifications
        let ids = cleared.flatMap { rule in
            // Include notifications created by earlier versions of the app.
            ["food-\(rule.rawValue)", active.removeValue(forKey: rule.rawValue)].compactMap { $0 }
        }
        if active != activeFoodNotifications { activeFoodNotifications = active }
        if !ids.isEmpty { removeFoodNotifications(ids) }
    }

    private func removeFoodNotifications(_ ids: [String]) {
        notifications.removeDeliveredNotifications(withIdentifiers: ids)
        notifications.removePendingNotificationRequests(withIdentifiers: ids)
    }

    private func loadHistory(day: String) -> DailyReminderHistory {
        guard let history = decode(DailyReminderHistory.self, key: "food-history"), history.day == day else {
            return DailyReminderHistory(day: day)
        }
        return history
    }

    private func releaseNotification(_ id: UUID, restoring previous: DailyReminderHistory, for rule: FoodRule,
                                     day: String, defaultsKey: String) {
        guard var history = decode(DailyReminderHistory.self, defaultsKey: defaultsKey), history.day == day,
              history.releaseNotification(id, restoring: previous, for: rule) else { return }
        save(history, defaultsKey: defaultsKey)
    }

    private func accountKey(_ key: String) -> String {
        guard let session else { return key }
        return [session.server.absoluteString, session.account.householdId, session.account.username, key]
            .map { "\($0.utf8.count):\($0)" }.joined()
    }

    private func decode<T: Decodable>(_ type: T.Type, key: String) -> T? {
        decode(type, defaultsKey: accountKey(key))
    }

    private func decode<T: Decodable>(_ type: T.Type, defaultsKey: String) -> T? {
        defaults.data(forKey: defaultsKey).flatMap { try? JSONDecoder().decode(type, from: $0) }
    }

    private func save<T: Encodable>(_ value: T, key: String) {
        save(value, defaultsKey: accountKey(key))
    }

    private func save<T: Encodable>(_ value: T, defaultsKey: String) {
        if let data = try? JSONEncoder().encode(value) { defaults.set(data, forKey: defaultsKey) }
    }
}
