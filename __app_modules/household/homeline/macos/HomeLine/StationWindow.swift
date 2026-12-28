import AppKit
import DesktopCore
import DesktopShell
import ScreenCaptureKit
import WebKit

/// One of the station's pages in a window of its own. Closing the window hangs up or stops sharing, as closing the
/// page does in a browser.
@MainActor final class StationWindow: NSObject, NSWindowDelegate, WKUIDelegate, WKNavigationDelegate {
    enum Page: String {
        case call, share
        var path: String { self == .call ? "/call" : "/share/screen" }
        var title: String { self == .call ? "Call" : "Share Screen" }
        var size: NSSize { self == .call ? NSSize(width: 460, height: 780) : NSSize(width: 600, height: 560) }
    }

    let page: Page
    /// The window opened or closed.
    var changed: (Bool) -> Void = { _ in }
    private var window: NSWindow?
    private var webView: WKWebView?
    private var bridge: CaptureBridge?
    private var server: URL?

    init(_ page: Page) { self.page = page }

    /// `calls` is the room a call page rings as soon as the camera is ready.
    /// `sharing` is what the page gets when it asks what to share. Without it the person is asked then.
    func open(_ session: Session, calls: String? = nil, sharing: SCContentFilter? = nil) {
        if let window { bridge?.chosen = sharing; show(window); return }
        guard let url = ServerOrigin.link(page.path, at: session.server), let host = session.server.host,
              let cookie = HTTPCookie(properties: [
                .name: "dayside_session", .value: session.token, .domain: host, .path: "/", .secure: "TRUE",
                HTTPCookiePropertyKey("HttpOnly"): "TRUE", .sameSitePolicy: HTTPCookieStringPolicy.sameSiteLax,
              ]) else { return }
        server = session.server
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: page.size),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        let configuration = WKWebViewConfiguration()
        // Nothing of the sign-in stays behind when the window closes.
        configuration.websiteDataStore = .nonPersistent()
        configuration.mediaTypesRequiringUserActionForPlayback = []
        // Pictures keep going out while another window covers this one.
        configuration.preferences.inactiveSchedulingPolicy = .none
        if page == .share {
            let server = session.server
            let bridge = CaptureBridge(window: window) { Self.isStation($0, server) }
            configuration.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: CapturePage.handler)
            configuration.userContentController.addUserScript(
                WKUserScript(source: CapturePage.script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            bridge.chosen = sharing
            self.bridge = bridge
        }
        if let calls, let script = Self.ring(calls) {
            configuration.userContentController.addUserScript(
                WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.uiDelegate = self
        view.navigationDelegate = self
        bridge?.webView = view
        window.title = page.title
        window.contentView = view
        window.contentMinSize = NSSize(width: 360, height: 420)
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.center()
        self.window = window
        webView = view
        show(window)
        changed(true)
        Diagnostics.app.notice("station_window.opened", ["page": page.rawValue])
        Task {
            await view.configuration.websiteDataStore.httpCookieStore.setCookie(cookie)
            guard webView === view else { return }
            view.load(URLRequest(url: url))
        }
    }

    /// Only the app that holds the page can set this. A link to the page never starts a call.
    static func ring(_ device: String) -> String? {
        guard let name = try? JSONEncoder().encode(device) else { return nil }
        return "window.daysideCallTarget = \(String(decoding: name, as: UTF8.self));"
    }

    private func show(_ window: NSWindow) {
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
    }

    func close() { window?.close() }

    func windowWillClose(_ notification: Notification) {
        bridge?.stop()
        bridge = nil
        // Leaving the page lets it end the call or the share. It is kept a moment so that message gets out.
        if let webView {
            webView.load(URLRequest(url: URL(string: "about:blank")!))
            Task { try? await Task.sleep(for: .seconds(3)); withExtendedLifetime(webView) {} }
        }
        webView = nil
        window = nil
        changed(false)
        Diagnostics.app.notice("station_window.closed", ["page": page.rawValue])
    }

    static func isStation(_ url: URL, _ server: URL?) -> Bool {
        url.scheme == server?.scheme && url.host == server?.host && url.port == server?.port
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        return url.absoluteString == "about:blank" || Self.isStation(url, server) ? .allow : .cancel
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard let window, self.webView === webView else { return }
        Diagnostics.app.error("station_window.failed", ["page": page.rawValue, "reason": Diagnostics.failure(error)])
        let alert = NSAlert()
        alert.messageText = "The page did not load"
        alert.informativeText = ConnectionFailure.message(error)
        alert.beginSheetModal(for: window) { [weak self] _ in self?.close() }
    }

    /// macOS itself asks the person about the camera. Only the station's call page may use it.
    func webView(_ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin,
                 initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision {
        page == .call && origin.protocol == server?.scheme && origin.host == server?.host && frame.isMainFrame ? .grant : .deny
    }
}
