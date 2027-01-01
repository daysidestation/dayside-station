import AppKit
import DesktopApp
import DesktopCore
import DesktopShell
import Network
import SwiftUI

public enum Registration {
    @MainActor public static func install() {
        InstallerCommand.contribute("--station", run: ReaderPairing.installer)
        if let profile = try? Profile.load() { SessionHandover.include(ReaderPairing.place(profile.id)) }
        ThisScreen.owner = { server in
            try await ReaderFeature.proof(for: server)
        }
        HeaderMenu.contribute(id: "reading-monitor", title: "Reading & Game Monitors…") { ReaderFeature.shared?.showSettings() }
        let control = ReadingControl(client: SessionClient())
        // This order is the order in the Keyboard Shortcuts editor.
        for action in ReadingAction.allCases {
            DesktopShortcuts.contribute(id: action.id, label: action.label) { control.press(action, from: "shortcut") }
        }
        HomeSection.contribute(id: "reading") { _ in AnyView(ReadingRow(control: control)) }
        control.followPopover(.default)
        SessionWatch.watch { session in
            ReaderFeature.sessionChanged(session)
            control.sessionChanged(session, ownScreen: ReaderFeature.shared?.screenID)
            ThisScreen.id = ReaderFeature.shared?.screenID
        }
        ReaderFeature.screenChanged = { control.ownScreen = $0; ThisScreen.id = $0 }
    }
}

/// The reader as the running app has it: the receiver, the window and what wakes them.
@MainActor final class ReaderFeature {
    private(set) static var shared: ReaderFeature?
    /// This Mac became another screen of the household.
    static var screenChanged: (String) -> Void = { _ in }

    /// Starts the receiver once a session exists and stops it on sign-out.
    static func sessionChanged(_ session: Session?) {
        if let session {
            if shared == nil { shared = ReaderFeature() }
            shared?.signedIn(session)
        } else {
            shared?.signedOut()
        }
    }

    /// Leaves the station when the Mac sleeps and returns when it wakes. Returns the observers, for removal.
    static func observeSleep(_ center: NotificationCenter, receiver: ReaderReceiver) -> [NSObjectProtocol] {
        [center.addObserver(forName: NSWorkspace.willSleepNotification, object: nil, queue: nil) { [weak receiver] _ in
            MainActor.assumeIsolated { receiver?.rest() }
        },
        center.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: nil) { [weak receiver] _ in
            MainActor.assumeIsolated { receiver?.wake() }
        }]
    }

    private let receiver: ReaderReceiver
    private let window: ReaderWindow
    private let settings: ReaderSettings
    private let pairing: ReaderPairing
    private let network = NWPathMonitor()
    private var route = NetworkRoute()
    private var session: Session?
    private var activity: NSObjectProtocol?
    private var settingsPanel: NSPanel?

    var screenID: String { receiver.identity.listedID }

    private init?() {
        guard let bundleID = Bundle.main.bundleIdentifier, let profile = try? Profile.load() else { return nil }
        let defaults = UserDefaults.app(bundleID)
        let identity = ReaderIdentity.load(defaults: defaults, profile: profile.id,
                                           computerName: Host.current().localizedName ?? "")
        let client = SessionClient()
        settings = ReaderSettings(defaults: defaults)
        pairing = ReaderPairing(client: client, defaults: defaults, profile: profile.id, vault: .keychain(bundleID))
        let report = StationReport(client: client, pairing: pairing)
        window = ReaderWindow(identity: identity, settings: settings)
        receiver = ReaderReceiver(identity: identity, environment: .init(
            connect: { session, receiver in LiveSocket(server: session.server, credential: session.token, listener: receiver) },
            announce: { [pairing] session, identity in
                if case .refused = pairing.state { Task { _ = try? await pairing.signIn() } }
                Task { try? await ReaderStation.announce(client: client, session: session, identity: identity) }
                Task { await report.send(to: session.server) }
            },
            after: { delay, action in
                let timer = Timer(timeInterval: delay, repeats: false) { _ in
                    MainActor.assumeIsolated { action() }
                }
                // Common modes, so an open menu does not hold up the beat.
                RunLoop.main.add(timer, forMode: .common)
                return { timer.invalidate() }
            },
            now: Date.init,
            log: { event, fields in Diagnostics.app.notice(event, fields) }))
        receiver.readGames = { session in try await ReaderStation.games(client: client, session: session) }
        receiver.open = { [unowned self] document in
            guard let session = self.session else { return false }
            return self.window.show(document, session: session)
        }
        receiver.close = { [unowned self] in self.window.close() }
        receiver.reload = { [unowned self] in self.window.reload() }
        window.closed = { [unowned self] in self.receiver.pageReleased() }
        window.message = { [unowned self] body in self.receiver.pageMessage(body) }
        // While the pairing is refused the page opens as before, with the owner's own sign-in.
        window.signIn = { [unowned self] in self.pairing.screen == nil ? nil : try await self.pairing.signIn() }
        pairing.changed = { [unowned self] in self.identify() }
        settings.changed = { [unowned self] in self.window.displaysChanged() }
        _ = Self.observeSleep(NSWorkspace.shared.notificationCenter, receiver: receiver)
        _ = NotificationCenter.default.addObserver(forName: NSApplication.willTerminateNotification,
                                                   object: nil, queue: nil) { [unowned self] _ in
            MainActor.assumeIsolated { self.quit() }
        }
        _ = NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification,
                                                   object: nil, queue: .main) { [unowned self] _ in
            MainActor.assumeIsolated { self.settings.refresh() }
        }
        network.pathUpdateHandler = { [weak self] path in
            MainActor.assumeIsolated {
                guard let self else { return }
                let place = path.status == .satisfied
                    ? "\(path.availableInterfaces.first?.name ?? "") \(path.gateways)" : nil
                if self.route.changed(to: place) { self.receiver.networkChanged() }
            }
        }
        network.start(queue: .main)
    }

    private func signedIn(_ session: Session) {
        if self.session != nil, self.session != session { signedOut() }
        self.session = session
        // Keeps the presence timers on time while the app sits idle. The Mac may still sleep.
        if activity == nil {
            activity = ProcessInfo.processInfo.beginActivity(
                options: .userInitiatedAllowingIdleSystemSleep, reason: "Listening for documents to read")
        }
        pairing.use(session.server)
        ThisScreen.signIn = { [pairing] in try await pairing.signIn().map { (session.server, $0) } }
        identify()
        receiver.start(session: session)
        ThisScreen.read = { [receiver] in receiver.show(ReaderDocument(contentId: $0)) }
        checkPairing()
    }

    /// Which screen this is, and its session, before anybody signed in. The station then says whose Mac it is.
    static func proof(for server: URL) async throws -> (id: String, credential: String)? {
        if shared == nil { shared = ReaderFeature() }
        return try await shared?.proof(server)
    }

    private func proof(_ server: URL) async throws -> (id: String, credential: String)? {
        if session == nil { pairing.use(server) }
        guard let credential = try await pairing.signIn(), let id = pairing.screen else { return nil }
        return (id, credential)
    }

    /// The paired screen when there is one, else the browser screen this Mac always was.
    private func identify() {
        let identity = receiver.identity.paired(as: pairing.screen)
        guard identity != receiver.identity else { return }
        receiver.become(identity)
        window.identity = identity
        Self.screenChanged(screenID)
    }

    /// Finds out at once whether the pairing still holds, and not when a document is sent.
    private func checkPairing() {
        Task { [pairing] in _ = try? await pairing.signIn() }
    }

    private func signedOut() {
        session = nil
        pairing.use(nil)
        ThisScreen.signIn = { nil }
        ThisScreen.read = nil
        receiver.stop()
        window.forget()
        if let activity { ProcessInfo.processInfo.endActivity(activity) }
        activity = nil
    }

    /// Tells the station the screen is gone, so the next send fails at once and not after a wait.
    private func quit() {
        guard session != nil else { return }
        signedOut()
        // The process ends when this returns, and the last frame leaves on another thread.
        Thread.sleep(forTimeInterval: 0.2)
    }

    func showSettings() {
        if settingsPanel == nil {
            let panel = NSPanel(contentViewController: ReaderSettingsView.controller(settings, pairing))
            panel.title = "Reading & Game Monitors"
            panel.styleMask = [.titled, .closable]
            panel.isReleasedWhenClosed = false
            settingsPanel = panel
        }
        settings.refresh()
        settingsPanel?.center()
        NSApp.activate(ignoringOtherApps: true)
        settingsPanel?.makeKeyAndOrderFront(nil)
    }
}
