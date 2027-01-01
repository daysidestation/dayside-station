import AppKit
import DesktopCore
import WebKit

/// The reader's window, holding the station page. It is an ordinary window that goes full screen on
/// the reading monitor, so it has a Space of its own there, beside the full-screen apps.
@MainActor final class ReaderWindow: NSObject, WKScriptMessageHandler, WKNavigationDelegate, NSWindowDelegate {
    static let fallbackNotice = "Reading monitor not connected. Showing here."

    /// Another identity needs another page: this one was given the old ID and its sign-in.
    var identity: ReaderIdentity { didSet { if identity != oldValue { forget() } } }
    /// This Mac's session as a paired screen. Nil when it is not paired.
    var signIn: () async throws -> String? = { nil }
    private let settings: ReaderSettings
    /// Called after the window has closed, however it closed.
    var closed: () -> Void = {}
    /// A message from the page's `reader` handler.
    var message: (Any) -> Void = { _ in }

    private var window: NSWindow?
    /// A document should be showing. The window can take a second to follow, as macOS animates it.
    private var wanted = false
    /// False once the owner has taken the window out of full screen, until the next document.
    private var fullScreen = true
    /// macOS is moving the window in or out of full screen and takes no other request until done.
    private var moving = false
    private var target: NSScreen?
    private var returnFocus = false
    /// The page shows a document, so it takes Escape: it may have a panel to close first.
    private var pageTakesEscape = false
    private var webView: WKWebView?
    private var server: URL?
    /// The document's address, and the owner's sign-in for a Mac that is not paired.
    private var page: (url: URL, cookie: HTTPCookie)?
    private var loading: Task<Void, Never>?
    private var renewal: Timer?
    private var notice: NSTextField?
    private var noticeTimer: Timer?
    private var previousApp: NSRunningApplication?
    private var keys: Any?
    private var screens: NSObjectProtocol?
    private var shownOn: String?
    private var showingGame = false
    private func monitor(game: Bool) -> (display: Display, isFallback: Bool)? {
        readingDisplay(saved: game ? settings.gameDisplay : settings.saved, connected: ReaderScreens.connected(), game: game)
    }

    init(identity: ReaderIdentity, settings: ReaderSettings) {
        self.identity = identity
        self.settings = settings
    }

    var isShown: Bool { wanted }

    /// Opens the document on the reading monitor. False when no display or address can be found.
    func show(_ document: ReaderDocument, session: Session) -> Bool {
        guard let choice = monitor(game: document.isGame),
              let screen = ReaderScreens.screen(for: choice.display),
              let url = ReaderPage.url(server: session.server, document: document),
              let cookie = ReaderPage.cookie(session) else { return false }
        if server != session.server { forget() }
        showingGame = document.isGame
        server = session.server
        let window = self.window ?? makeWindow()
        self.window = window
        let webView = self.webView ?? makeWebView(in: window)
        self.webView = webView
        if !wanted {
            let front = NSWorkspace.shared.frontmostApplication
            previousApp = front?.processIdentifier == ProcessInfo.processInfo.processIdentifier ? nil : front
            fullScreen = true
        }
        wanted = true
        pageTakesEscape = false
        returnFocus = false
        place(on: screen, display: choice.display, fallback: choice.isFallback)
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(webView)
        watch()
        page = (url, cookie)
        load()
        renewal?.invalidate()
        let renewal = Timer(timeInterval: ReaderPairing.renew, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.renew() }
        }
        RunLoop.main.add(renewal, forMode: .common)
        self.renewal = renewal
        return true
    }

    /// The sign-in goes into the cookie store before the page is asked for. A station that cannot be reached
    /// leaves the page empty, and the receiver asks again.
    private func load() {
        loading?.cancel()
        guard let page, let server, let webView else { return }
        loading = Task { [signIn] in
            do {
                let station = try await signIn()
                guard !Task.isCancelled,
                      let cookie = station.map({ ReaderPage.cookie(server: server, station: $0) }) ?? page.cookie else { return }
                await webView.configuration.websiteDataStore.httpCookieStore.setCookie(cookie)
                guard !Task.isCancelled else { return }
                webView.load(URLRequest(url: page.url, cachePolicy: .reloadIgnoringLocalCacheData))
            } catch {
                Diagnostics.app.error("reader.sign_in_failed", ["reason": Diagnostics.failure(error)])
            }
        }
    }

    /// The screen's session is short, so it is made new while the page is open.
    private func renew() {
        guard wanted, let server, let webView else { return }
        Task { [signIn] in
            guard let station = try? await signIn(), let cookie = ReaderPage.cookie(server: server, station: station) else { return }
            await webView.configuration.websiteDataStore.httpCookieStore.setCookie(cookie)
        }
    }

    /// Asks the station for the page again, after a load that never showed a document.
    func reload() {
        guard wanted else { return }
        pageTakesEscape = false
        load()
    }

    /// Empties the page, removes the window with its Space and gives focus back to the app that had
    /// it. A document closed from the phone while the owner works in another app takes no focus from
    /// that app.
    func close() {
        guard wanted else { return }
        wanted = false
        returnFocus = NSApp.isActive
        unwatch()
        hideNotice()
        loading?.cancel(); loading = nil
        renewal?.invalidate(); renewal = nil
        page = nil
        if let blank = URL(string: "about:blank") { webView?.load(URLRequest(url: blank)) }
        shownOn = nil
        settle()
        closed()
    }

    /// Sign-out: closes the window and drops the page with its sign-in.
    func forget() {
        close()
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: "reader")
        webView?.removeFromSuperview()
        webView = nil
        server = nil
    }

    /// A display was plugged in or out, or the setting changed, while reading.
    func displaysChanged() {
        guard wanted, let window,
              let choice = monitor(game: showingGame),
              let screen = ReaderScreens.screen(for: choice.display) else { return }
        guard choice.display.id != shownOn || window.screen != screen else { return }
        place(on: screen, display: choice.display, fallback: choice.isFallback)
    }

    private func place(on screen: NSScreen, display: Display, fallback: Bool) {
        let moved = shownOn != display.id
        shownOn = display.id
        target = screen
        settle()
        if fallback, moved { showNotice() } else if !fallback { hideNotice() }
    }

    // MARK: Full screen

    /// Takes the window one step towards where it should be. Each finished move calls it again.
    private func settle() {
        guard let window, !moving else { return }
        let isFull = window.styleMask.contains(.fullScreen)
        let isPlaced = target == nil || window.screen == target
        if isFull {
            if !wanted || !isPlaced { window.toggleFullScreen(nil) }
        } else if wanted {
            if !window.isVisible || !isPlaced, let area = target?.visibleFrame {
                window.setFrame(area.insetBy(dx: area.width * 0.1, dy: area.height * 0.1), display: true)
            }
            window.makeKeyAndOrderFront(nil)
            if fullScreen { window.toggleFullScreen(nil) }
        } else {
            window.orderOut(nil)
            if returnFocus, let previousApp, !previousApp.isTerminated { previousApp.activate() }
            returnFocus = false
            previousApp = nil
        }
    }

    // AppKit calls these on the main thread.

    nonisolated func windowWillEnterFullScreen(_ notification: Notification) {
        MainActor.assumeIsolated { moving = true }
    }

    nonisolated func windowDidEnterFullScreen(_ notification: Notification) {
        MainActor.assumeIsolated {
            moving = false
            fullScreen = true
            Diagnostics.app.notice("reader.full_screen")
            settle()
            if wanted, let webView { window?.makeFirstResponder(webView) }
        }
    }

    nonisolated func windowWillExitFullScreen(_ notification: Notification) {
        MainActor.assumeIsolated {
            moving = true
            // Neither closing nor changing display asked for this, so the owner did. Leave it a window.
            if wanted, let window, target == nil || window.screen == target { fullScreen = false }
        }
    }

    nonisolated func windowDidExitFullScreen(_ notification: Notification) {
        MainActor.assumeIsolated {
            moving = false
            settle()
        }
    }

    nonisolated func windowDidFailToEnterFullScreen(_ window: NSWindow) {
        MainActor.assumeIsolated {
            moving = false
            fullScreen = false
            Diagnostics.app.error("reader.full_screen_failed")
            settle()
        }
    }

    nonisolated func windowDidFailToExitFullScreen(_ window: NSWindow) {
        MainActor.assumeIsolated { moving = false }
    }

    nonisolated func windowShouldClose(_ sender: NSWindow) -> Bool {
        MainActor.assumeIsolated { close() }
        return false
    }

    private func makeWebView(in window: NSWindow) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        // Kept in memory only, so the session is never written to disk by the page.
        configuration.mediaTypesRequiringUserActionForPlayback = []
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.addUserScript(WKUserScript(
            source: ReaderPage.script(identity), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        configuration.userContentController.add(self, name: "reader")
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = self
        view.autoresizingMask = [.width, .height]
        if let content = window.contentView {
            view.frame = content.bounds
            content.addSubview(view, positioned: .below, relativeTo: notice)
        }
        return view
    }

    func makeWindow() -> NSWindow {
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 800, height: 1000),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                              backing: .buffered, defer: true)
        window.isReleasedWhenClosed = false
        window.backgroundColor = .black
        window.title = "Dayside Station"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.collectionBehavior = [.fullScreenPrimary, .managed]
        window.delegate = self
        let content = NSView()
        let label = NSTextField(labelWithString: showingGame ? "Game monitor not connected. Showing here." : Self.fallbackNotice)
        label.textColor = .white
        label.backgroundColor = NSColor.black.withAlphaComponent(0.75)
        label.drawsBackground = true
        label.alignment = .center
        label.font = .systemFont(ofSize: 15, weight: .medium)
        label.isHidden = true
        label.translatesAutoresizingMaskIntoConstraints = false
        content.addSubview(label)
        NSLayoutConstraint.activate([
            label.centerXAnchor.constraint(equalTo: content.centerXAnchor),
            label.topAnchor.constraint(equalTo: content.topAnchor, constant: 48),
            label.widthAnchor.constraint(greaterThanOrEqualToConstant: 380),
            label.heightAnchor.constraint(greaterThanOrEqualToConstant: 28),
        ])
        notice = label
        window.contentView = content
        return window
    }

    private func showNotice() {
        notice?.isHidden = false
        noticeTimer?.invalidate()
        noticeTimer = Timer.scheduledTimer(withTimeInterval: 4, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { self?.hideNotice() }
        }
        Diagnostics.app.notice("reader.fallback_display")
    }

    private func hideNotice() {
        noticeTimer?.invalidate()
        noticeTimer = nil
        notice?.isHidden = true
    }

    /// Command-W closes the reader, and so does Escape until the page shows a document. The page then
    /// takes Escape itself, and says so when it closes. Every other key goes to the page.
    private func watch() {
        if keys == nil {
            keys = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
                guard let self, event.window === self.window else { return event }
                let command = event.modifierFlags.intersection(.deviceIndependentFlagsMask) == .command
                guard (event.keyCode == 53 && !self.pageTakesEscape) || (command && event.charactersIgnoringModifiers == "w") else { return event }
                self.close()
                return nil
            }
        }
        if screens == nil {
            screens = NotificationCenter.default.addObserver(
                forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main
            ) { [weak self] _ in MainActor.assumeIsolated { self?.displaysChanged() } }
        }
    }

    private func unwatch() {
        if let keys { NSEvent.removeMonitor(keys) }
        keys = nil
        if let screens { NotificationCenter.default.removeObserver(screens) }
        screens = nil
    }

    // MARK: The page
    // WebKit calls these on the main thread.

    nonisolated func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        MainActor.assumeIsolated {
            guard message.name == "reader", message.frameInfo.isMainFrame, let server,
                  message.frameInfo.securityOrigin.host == server.host else { return }
            pageTakesEscape = (message.body as? [String: Any])?["type"] as? String == "open"
            if pageTakesEscape, let game = (message.body as? [String: Any])?["game"] as? Bool, game != showingGame {
                showingGame = game
                displaysChanged()
            }
            self.message(message.body)
        }
    }

    nonisolated func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                             decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        MainActor.assumeIsolated {
            // Only the station's own pages load here, and nothing opens a second window.
            guard action.targetFrame != nil, let url = action.request.url, let server else {
                decisionHandler(.cancel)
                return
            }
            let inside = action.targetFrame?.isMainFrame == false || ReaderPage.allows(url, server: server)
            decisionHandler(inside ? .allow : .cancel)
        }
    }

    nonisolated func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                             decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        MainActor.assumeIsolated {
            // A station that is restarting answers with an error page. Close rather than show that.
            if response.isForMainFrame, let status = (response.response as? HTTPURLResponse)?.statusCode, status >= 400 {
                decisionHandler(.cancel)
                Diagnostics.app.error("reader.page_failed", ["reason": "http_\(status)"])
                close()
            } else {
                decisionHandler(.allow)
            }
        }
    }

    nonisolated func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                             withError error: Error) {
        MainActor.assumeIsolated { pageFailed(error) }
    }

    nonisolated func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        MainActor.assumeIsolated { pageFailed(error) }
    }

    nonisolated func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        MainActor.assumeIsolated {
            Diagnostics.app.error("reader.page_stopped")
            close()
        }
    }

    private func pageFailed(_ error: Error) {
        // Leaving a page for the next one cancels the old load. That is not a failure.
        if (error as? URLError)?.code == .cancelled { return }
        // The window is already closed when a refused page reports that its load was interrupted.
        guard isShown else { return }
        Diagnostics.app.error("reader.page_failed", ["reason": Diagnostics.failure(error)])
        close()
    }
}
