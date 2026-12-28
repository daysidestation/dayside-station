import DesktopApp
import DesktopShell
import DesktopCore
import AppKit
import SwiftUI
import UserNotifications

struct DaysideDesktop {
    @MainActor static func main() {
        if let command = InstallerCommand.named(in: Array(CommandLine.arguments.dropFirst())) { run(command) }
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        app.mainMenu = editingMenu()
        let delegate = MenuBar()
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }

    /// Runs a command and ends. It never becomes an app: macOS would then take a command that keeps running, such as
    /// the piano recorder, for the menu bar app, and quit or open that one instead.
    @MainActor private static func run(_ command: @escaping (Profile, String) async throws -> String) -> Never {
        Task {
            do {
                guard let bundleID = Bundle.main.bundleIdentifier else { throw CocoaError(.fileReadCorruptFile) }
                print(try await command(try Profile.load(), bundleID))
                exit(EXIT_SUCCESS)
            } catch {
                FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
                exit(EXIT_FAILURE)
            }
        }
        while true { RunLoop.main.run(until: .distantFuture) }
    }

    private static func editingMenu() -> NSMenu {
        let menu = NSMenu()
        let item = NSMenuItem()
        let edit = NSMenu(title: "Edit")
        for (title, action, key) in [
            ("Undo", Selector(("undo:")), "z"),
            ("Cut", #selector(NSText.cut(_:)), "x"),
            ("Copy", #selector(NSText.copy(_:)), "c"),
            ("Paste", #selector(NSText.paste(_:)), "v"),
            ("Select All", #selector(NSText.selectAll(_:)), "a")
        ] {
            edit.addItem(withTitle: title, action: action, keyEquivalent: key)
        }
        item.submenu = edit
        menu.addItem(item)
        return menu
    }
}

struct PopoverRequest: Equatable {
    enum Destination: Equatable {
        case home
        case capture(CaptureContext)
    }

    let id: UInt64
    let destination: Destination
}

@MainActor final class PopoverPresentation: ObservableObject {
    @Published var request: PopoverRequest?
    enum VoiceBlocker: Equatable {
        case existingDraft(CaptureDraft.Kind)
        case sending
    }

    @Published var voiceOnly = false
    @Published var voiceBlocker: VoiceBlocker?
    @Published var voiceReceipt: CaptureAcceptance?
    @Published var availableSize: CGSize?
    /// The full view, with a menu on the left. Every opening starts compact.
    @Published var expanded = false
}

@MainActor final class MenuBar: NSObject, NSApplicationDelegate, NSPopoverDelegate, UNUserNotificationCenterDelegate {
    private var item: NSStatusItem?
    private let popover = NSPopover()
    private let presentation = PopoverPresentation()
    private let lead = HomeLead()
    private var nextPresentationID: UInt64 = 0
    private var pendingRequest: PopoverRequest?
    private var model: CompanionModel?
    private var shortcuts: DesktopShortcuts?
    private var timer: Timer?
    private var observer: NSObjectProtocol?
    private var restoreTask: Task<Void, Never>?
    private var escapeMonitor: Any?
    private var voiceKeyDown = false
    private var heldPresentationID: UInt64?
    private var voiceKeyPresentationID: UInt64?
    private var awaitingHeldReceiptID: UInt64?
    private var previousVoiceApp: NSRunningApplication?
    private var receiptTask: Task<Void, Never>?
    private var closingPresentation: (id: UInt64, previous: NSRunningApplication?)?

    func applicationDidFinishLaunching(_ notification: Notification) {
        do {
            let profile = try Profile.load()
            guard let bundleID = Bundle.main.bundleIdentifier else { throw CocoaError(.fileReadCorruptFile) }
            if CommandLine.arguments.dropFirst().first == "--provision" {
                Task { await provision(profile: profile, bundleID: bundleID) }
                return
            }
            let model = CompanionModel(profile: profile, bundleID: bundleID)
            self.model = model
            ClientLogRelay.shared.configure(server: model.browserServer)
            Diagnostics.app.notice("app.launch")
            escapeMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
                guard event.keyCode == 53, let self, self.popover.isShown,
                      event.window === self.popover.contentViewController?.view.window,
                      self.presentation.voiceOnly ||
                        (!model.sending && (model.recordingIntake || model.intakeAudio != nil)) else { return event }
                if !self.presentation.voiceOnly { model.cancelVoiceCaptureOnEscape() }
                self.popover.performClose(nil)
                return nil
            }
            let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
            self.item = item
            item.button?.target = self
            item.button?.action = #selector(toggle)
            model.statusChanged = { [weak self] in self?.updateIcon() }
            updateIcon()
            popover.behavior = .transient
            popover.delegate = self
            NotificationCenter.default.addObserver(self, selector: #selector(windowBecameKey),
                                                   name: NSWindow.didBecomeKeyNotification, object: nil)
            NotificationCenter.default.addObserver(self, selector: #selector(windowChangedScreen),
                                                   name: NSWindow.didChangeScreenNotification, object: nil)
            let shortcuts = DesktopShortcuts(profile: profile, bundleID: bundleID)
            self.shortcuts = shortcuts
            shortcuts.perform = { [weak self] action in self?.performShortcut(action) }
            shortcuts.release = { [weak self] action in
                if action.id == "voice-intake" { self?.finishVoiceHold() }
            }
            shortcuts.registrationRemoved = { [weak self] actionID in
                if actionID == "voice-intake" { self?.resetVoiceHoldRegistration() }
            }
            let controller = NSHostingController(rootView: CompanionView(
                model: model, shortcuts: shortcuts, presentation: presentation, lead: lead,
                openCapture: { [weak self] kind, origin in self?.requestCapture(kind, origin: origin) },
                close: { [weak self] in self?.popover.performClose(nil) },
                retryHeldIntake: { [weak self] in self?.retryHeldIntake() },
                submitCapture: { [weak self] in self?.submitComposerCapture() },
                openHome: { [weak self] in self?.show(.home) }
            ))
            controller.sizingOptions = [.preferredContentSize]
            popover.contentViewController = controller
            Panel.close = { [weak self] in self?.popover.performClose(nil) }
            Panel.open = { [weak self] page in
                UserDefaults.standard.set(page, forKey: "panel.page")
                self?.presentation.expanded = true
            }

            if model.has("food-reminders") {
                let center = UNUserNotificationCenter.current()
                center.delegate = self
                center.setNotificationCategories([
                    UNNotificationCategory(identifier: "food", actions: [
                        UNNotificationAction(identifier: "log-meal", title: "Log Intake", options: [.foreground]),
                        UNNotificationAction(identifier: "snooze", title: "Snooze for 1 Hour"),
                    ], intentIdentifiers: [])
                ])
            }
            observer = NSWorkspace.shared.notificationCenter.addObserver(
                forName: NSWorkspace.didWakeNotification, object: nil, queue: .main
            ) { [weak model] _ in
                guard let model else { return }
                Task { await model.refresh(afterWake: true) }
            }
            timer = Timer.scheduledTimer(withTimeInterval: 300, repeats: true) { [weak model] _ in
                guard let model else { return }
                Task { await model.refresh() }
            }
            restoreTask = Task {
                await model.restore()
                if model.session == nil, !popover.isShown { show(.home) }
            }
        } catch {
            Diagnostics.app.error("app.launch_failed", ["reason": String(describing: Diagnostics.failure(error))])
            NSAlert(error: error).runModal()
            NSApp.terminate(nil)
        }
    }

    private func provision(profile: Profile, bundleID: String) async {
        do {
            let rawServer = CommandLine.arguments.dropFirst(2).first ?? profile.serverURL?.absoluteString ?? ""
            guard let server = ServerOrigin.parse(rawServer), isatty(STDIN_FILENO) == 1 else {
                throw ProvisionError(message: "Run --provision in a terminal with an HTTPS server URL or a profile default.")
            }
            var buffer = [CChar](repeating: 0, count: 8192)
            let token = try buffer.withUnsafeMutableBufferPointer { storage in
                guard let pointer = readpassphrase("Dayside Station session token: ", storage.baseAddress,
                                                   storage.count, RPP_REQUIRE_TTY) else {
                    throw ProvisionError(message: "Could not read the session token.")
                }
                return String(cString: pointer).trimmingCharacters(in: .whitespacesAndNewlines)
            }
            buffer = []
            guard !token.isEmpty else { throw ProvisionError(message: "A session token is required.") }
            let session = try await SessionClient().provision(server: server, token: token, expectedUsername: profile.username)
            try await KeychainStore(service: bundleID).save(session)
            print("Connected as \(session.account.username) · \(session.account.householdName)")
            exit(EXIT_SUCCESS)
        } catch {
            FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
            exit(EXIT_FAILURE)
        }
    }

    private struct ProvisionError: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    private func updateIcon() {
        guard let model else { return }
        var attention = false
        let label: String
        if case let .due(food, redTrackerCount) = model.attention {
            attention = true
            var reasons: [String] = []
            if food != nil { reasons.append("Food logging needs attention") }
            if redTrackerCount == 1 { reasons.append("1 red tracker") }
            if redTrackerCount > 1 { reasons.append("\(redTrackerCount) red trackers") }
            label = "\(model.profile.label) · \(reasons.joined(separator: " · "))"
        } else {
            label = model.profile.label
        }
        item?.button?.image = BrandMark.image(attention: attention, label: label)
        item?.button?.setAccessibilityLabel(label)
        item?.button?.toolTip = label
    }

    private func performShortcut(_ action: DesktopShortcuts.Action) {
        guard let model else { return }
        let actionKind = action.path == nil ? action.id : "browser_link"
        Diagnostics.interaction.notice("hotkey.triggered", ["action": String(describing: actionKind)])
        switch action.id {
        case "menu":
            toggle()
        case "voice-intake":
            startVoiceHold()
        case "meal", "entry":
            requestCapture(action.id == "meal" ? .dated : .entry)
        default:
            guard let path = action.path else { return }
            if model.browserServer != nil { model.open(path) }
            else { show(.home) }
        }
    }

    private func startVoiceHold() {
        guard let model, !voiceKeyDown else { return }
        voiceKeyDown = true
        if let id = awaitingHeldReceiptID, ownsHeldPresentation(id) { return }

        let frontmost = NSWorkspace.shared.frontmostApplication
        let previous = frontmost?.processIdentifier == NSRunningApplication.current.processIdentifier
            ? previousVoiceApp : frontmost

        var blocker: PopoverPresentation.VoiceBlocker?
        let destination: PopoverRequest.Destination
        if model.sending {
            blocker = .sending
            destination = .home
        } else if let kind = model.activeDraftKind {
            blocker = .existingDraft(kind)
            destination = .home
        } else if model.session == nil {
            destination = .home
        } else {
            model.startCapture(.dated, origin: .heldShortcut)
            guard let context = model.captureContext else { return }
            destination = .capture(context)
        }
        guard let id = show(destination, held: true, previous: previous, blocker: blocker),
              case .capture = destination else { return }
        voiceKeyPresentationID = id
        Task { [weak self] in
            guard let self, voiceKeyPresentationID == id, ownsHeldPresentation(id) else { return }
            await model.startHeldIntake { [weak self] in
                guard let self else { return false }
                return voiceKeyPresentationID == id && ownsHeldPresentation(id)
            }
        }
    }

    private func finishVoiceHold() {
        guard voiceKeyDown else { return }
        voiceKeyDown = false
        let id = voiceKeyPresentationID
        voiceKeyPresentationID = nil
        guard let model, let id, ownsHeldPresentation(id), model.session != nil else { return }
        switch model.finishHeldIntake() {
        case .ready:
            submitCapture(id, held: true)
        case .unreadable:
            break
        case .tooShort:
            model.discardCapture()
            Diagnostics.capture.notice("voice.hold_discarded")
            popover.performClose(nil)
        case .notStarted:
            if !model.requestingMicrophone, model.captureMessage == nil {
                popover.performClose(nil)
            }
        }
    }

    private func resetVoiceHoldRegistration() {
        guard voiceKeyDown else { return }
        voiceKeyDown = false
        let id = voiceKeyPresentationID
        voiceKeyPresentationID = nil
        if let id, ownsHeldPresentation(id) {
            model?.cancelHeldIntake()
            popover.performClose(nil)
        }
    }

    private func retryHeldIntake() {
        guard let id = heldPresentationID else { return }
        submitCapture(id, held: true)
    }

    private func submitComposerCapture() {
        guard let id = presentation.request?.id else { return }
        submitCapture(id, held: false)
    }

    private func submitCapture(_ id: UInt64, held: Bool) {
        guard let model, ownsCapturePresentation(id, held: held),
              let context = model.captureContext, model.canSendCapture else { return }
        if held, context.origin != .heldShortcut || model.intakeAudio == nil { return }
        let dismissAfterReceipt = context.returnAfterAcceptance == .dismissAfterReceipt
        guard let submission = model.beginSubmission(refreshAfterSave: !dismissAfterReceipt),
              dismissAfterReceipt else { return }
        if held { awaitingHeldReceiptID = id }
        Task { [weak self] in
            let acceptance = await submission.value
            if self?.awaitingHeldReceiptID == id { self?.awaitingHeldReceiptID = nil }
            guard let acceptance else { return }
            if acceptance.refreshesToday { Task { await model.refresh() } }
            self?.showCaptureReceipt(acceptance, id: id, held: held)
        }
    }

    private func showCaptureReceipt(_ acceptance: CaptureAcceptance, id: UInt64, held: Bool) {
        guard ownsCapturePresentation(id, held: held), model?.acceptance == acceptance,
              acceptance.context.returnAfterAcceptance == .dismissAfterReceipt else { return }
        heldPresentationID = id
        presentation.voiceOnly = true
        presentation.voiceReceipt = acceptance
        AccessibilityNotification.Announcement(acceptance.title).post()
        receiptTask = Task { [weak self] in
            do { try await Task.sleep(for: HeldIntakePolicy.receiptDuration) } catch { return }
            guard let self, ownsHeldPresentation(id), presentation.voiceReceipt == acceptance else { return }
            popover.performClose(nil)
        }
    }

    private func ownsCapturePresentation(_ id: UInt64, held: Bool) -> Bool {
        if held { return ownsHeldPresentation(id) }
        return popover.isShown &&
            !presentation.voiceOnly &&
            HeldIntakePolicy.ownsPresentation(id, currentID: pendingRequest?.id ?? presentation.request?.id)
    }

    private func ownsHeldPresentation(_ id: UInt64) -> Bool {
        popover.isShown &&
            HeldIntakePolicy.ownsPresentation(id, currentID: heldPresentationID) &&
            HeldIntakePolicy.ownsPresentation(id, currentID: pendingRequest?.id ?? presentation.request?.id)
    }

    private func invalidateHeldPresentation() {
        guard heldPresentationID != nil else { return }
        heldPresentationID = nil
        awaitingHeldReceiptID = nil
        receiptTask?.cancel()
        receiptTask = nil
        voiceKeyPresentationID = nil
        model?.cancelHeldIntake()
        previousVoiceApp = nil
    }

    private func requestCapture(_ kind: CaptureDraft.Kind, origin: CaptureOrigin = .today) {
        guard let model, model.session != nil,
              model.has(kind == .dated ? "meal-capture" : TextEntry.feature) else {
            show(.home)
            return
        }
        invalidateHeldPresentation()
        model.startCapture(kind, origin: origin)
        if let context = model.captureContext { show(.capture(context)) }
    }

    @objc private func toggle() {
        if popover.isShown { popover.performClose(nil) }
        else { show(.home); Task { await model?.refresh() } }
    }

    @discardableResult
    private func show(_ destination: PopoverRequest.Destination, held: Bool = false,
                      previous: NSRunningApplication? = nil,
                      blocker: PopoverPresentation.VoiceBlocker? = nil) -> UInt64? {
        guard let button = item?.button else { return nil }
        invalidateHeldPresentation()
        let route: String
        switch destination {
        case .home: route = "home"
        case .capture(let context): route = context.kind.rawValue
        }
        Diagnostics.interaction.notice("popover.requested", ["route": String(describing: route), "already_open": String(describing: self.popover.isShown)])
        nextPresentationID += 1
        let id = nextPresentationID
        pendingRequest = PopoverRequest(id: id, destination: destination)
        if held {
            heldPresentationID = id
            previousVoiceApp = previous
        }
        presentation.voiceBlocker = blocker
        presentation.voiceReceipt = nil
        presentation.voiceOnly = held
        popover.animates = !held
        updateAvailableSize()
        if !popover.isShown { popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY) }
        NSApp.activate(ignoringOtherApps: true)
        popover.contentViewController?.view.window?.makeKey()
        deliverRequestWhenKey()
        return id
    }

    @objc private func windowBecameKey(_ notification: Notification) {
        guard let window = notification.object as? NSWindow,
              window === popover.contentViewController?.view.window else { return }
        deliverRequestWhenKey()
    }

    private func deliverRequestWhenKey() {
        guard popover.isShown, popover.contentViewController?.view.window?.isKeyWindow == true,
              let request = pendingRequest else { return }
        pendingRequest = nil
        presentation.request = request
    }

    @objc private func windowChangedScreen(_ notification: Notification) {
        guard popover.isShown, let window = notification.object as? NSWindow,
              window === item?.button?.window || window === popover.contentViewController?.view.window else { return }
        updateAvailableSize()
    }

    func applicationDidChangeScreenParameters(_ notification: Notification) {
        updateAvailableSize()
    }

    private func updateAvailableSize() {
        guard let screen = item?.button?.window?.screen ?? NSScreen.main else { return }
        let monitor = HomeLead.Monitor(screen)
        if monitor != lead.monitor { lead.monitor = monitor }
        let frame = screen.visibleFrame
        let availableSize = CGSize(width: max(1, frame.width - 32), height: max(1, frame.height - 32))
        if availableSize != presentation.availableSize { presentation.availableSize = availableSize }
    }

    func popoverWillClose(_ notification: Notification) {
        let currentID = pendingRequest?.id ?? presentation.request?.id
        let previous = heldPresentationID.flatMap { id in
            HeldIntakePolicy.ownsPresentation(id, currentID: currentID) ? previousVoiceApp : nil
        }
        closingPresentation = currentID.map { ($0, previous) }
        invalidateHeldPresentation()
        model?.stopIntakeRecording()
    }

    func popoverDidClose(_ notification: Notification) {
        Diagnostics.interaction.notice("popover.closed")
        let closing = closingPresentation
        closingPresentation = nil
        guard !popover.isShown else { return }
        pendingRequest = nil
        presentation.request = nil
        presentation.voiceOnly = false
        presentation.voiceBlocker = nil
        presentation.voiceReceipt = nil
        presentation.expanded = false
        popover.animates = true
        guard let closing, HeldIntakePolicy.ownsPresentation(closing.id, currentID: nextPresentationID),
              let previous = closing.previous, !previous.isTerminated,
              NSRunningApplication.current.isActive,
              NSWorkspace.shared.frontmostApplication?.processIdentifier ==
                NSRunningApplication.current.processIdentifier else { return }
        previous.activate()
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
                                            willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
                                            didReceive response: UNNotificationResponse) async {
        await handleNotification(response)
    }

    private func handleNotification(_ response: UNNotificationResponse) async {
        await restoreTask?.value
        guard let model else { return }
        if response.actionIdentifier == "snooze" {
            await model.refresh()
            _ = model.handleNotification(response)
        } else if model.handleNotification(response) {
            requestCapture(.dated, origin: .foodReminder)
            Task { await model.refresh() }
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        model?.stopIntakeRecording()
        Diagnostics.app.notice("app.quit")
        NotificationCenter.default.removeObserver(self)
        if let escapeMonitor { NSEvent.removeMonitor(escapeMonitor) }
        shortcuts?.close()
        timer?.invalidate()
        if let observer { NSWorkspace.shared.notificationCenter.removeObserver(observer) }
    }
}
