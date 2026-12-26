import AppKit
import DesktopCore
import WebKit

private final class ReaderPanel: NSWindow {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }
}

/// The reader's window: borderless, covering the reading monitor, holding the station page.
/// It is an ordinary window above the menu bar, so only that display is covered and no Space moves.
@MainActor final class ReaderWindow: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    static let fallbackNotice = "Reading monitor not connected. Showing here."

    private let identity: ReaderIdentity
    private let settings: ReaderSettings
    /// Called after the window has closed, however it closed.
    var closed: () -> Void = {}
    /// A message from the page's `reader` handler.
    var message: (Any) -> Void = { _ in }

    private var window: ReaderPanel?
    private var webView: WKWebView?
    private var server: URL?
    private var notice: NSTextField?
    private var noticeTimer: Timer?
    private var previousApp: NSRunningApplication?
    private var keys: Any?
    private var screens: NSObjectProtocol?
    private var shownOn: String?

    init(identity: ReaderIdentity, settings: ReaderSettings) {
        self.identity = identity
        self.settings = settings
    }

    var isShown: Bool { window?.isVisible == true }

    /// Opens the document on the reading monitor. False when no display or address can be found.
    func show(_ document: ReaderDocument, session: Session) -> Bool {
        guard let choice = readingDisplay(saved: settings.saved, connected: ReaderScreens.connected()),
              let screen = ReaderScreens.screen(for: choice.display),
              let url = ReaderPage.url(server: session.server, document: document),
              let cookie = ReaderPage.cookie(session) else { return false }
        if server != session.server { forget() }
        server = session.server
        let webView = self.webView ?? makeWebView()
        self.webView = webView
        let window = self.window ?? makeWindow(holding: webView)
        self.window = window
        if !window.isVisible {
            let front = NSWorkspace.shared.frontmostApplication
            previousApp = front?.processIdentifier == ProcessInfo.processInfo.processIdentifier ? nil : front
        }
        place(window, on: screen, display: choice.display, fallback: choice.isFallback)
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(webView)
        watch()
        // The sign-in goes into the cookie store before the page is asked for.
        webView.configuration.websiteDataStore.httpCookieStore.setCookie(cookie) { [weak webView] in
            webView?.load(URLRequest(url: url))
        }
        return true
    }

    /// Hides the window, empties the page and gives focus back to the app that had it. A document
    /// closed from the phone while the owner works in another app takes no focus from that app.
    func close() {
        guard let window, window.isVisible else { return }
        let hadFocus = NSApp.isActive
        window.orderOut(nil)
        unwatch()
        hideNotice()
        if let blank = URL(string: "about:blank") { webView?.load(URLRequest(url: blank)) }
        if hadFocus, let previousApp, !previousApp.isTerminated { previousApp.activate() }
        previousApp = nil
        shownOn = nil
        closed()
    }

    /// Sign-out: closes the window and drops the page with its sign-in.
    func forget() {
        close()
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: "reader")
        webView?.removeFromSuperview()
        webView = nil
        window = nil
        notice = nil
        server = nil
    }

    /// A display was plugged in or out, or the setting changed, while reading.
    func displaysChanged() {
        guard let window, window.isVisible,
              let choice = readingDisplay(saved: settings.saved, connected: ReaderScreens.connected()),
              let screen = ReaderScreens.screen(for: choice.display) else { return }
        guard choice.display.id != shownOn || window.frame != screen.frame else { return }
        place(window, on: screen, display: choice.display, fallback: choice.isFallback)
    }

    private func place(_ window: NSWindow, on screen: NSScreen, display: Display, fallback: Bool) {
        let moved = shownOn != display.id
        shownOn = display.id
        window.setFrame(screen.frame, display: true)
        if fallback, moved { showNotice() } else if !fallback { hideNotice() }
    }

    private func makeWebView() -> WKWebView {
        let configuration = WKWebViewConfiguration()
        // Kept in memory only, so the session is never written to disk by the page.
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.addUserScript(WKUserScript(
            source: ReaderPage.script(identity), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        configuration.userContentController.add(self, name: "reader")
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = self
        view.autoresizingMask = [.width, .height]
        return view
    }

    private func makeWindow(holding webView: WKWebView) -> ReaderPanel {
        let window = ReaderPanel(contentRect: .zero, styleMask: .borderless, backing: .buffered, defer: true)
        window.isReleasedWhenClosed = false
        window.backgroundColor = .black
        window.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 1)
        window.collectionBehavior = [.fullScreenAuxiliary, .stationary]
        window.hidesOnDeactivate = false
        let content = NSView()
        webView.frame = content.bounds
        content.addSubview(webView)
        let label = NSTextField(labelWithString: Self.fallbackNotice)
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

    /// Escape and Command-W close the reader. Every other key goes to the page.
    private func watch() {
        if keys == nil {
            keys = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
                guard let self, event.window === self.window else { return event }
                let command = event.modifierFlags.intersection(.deviceIndependentFlagsMask) == .command
                guard event.keyCode == 53 || (command && event.charactersIgnoringModifiers == "w") else { return event }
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
