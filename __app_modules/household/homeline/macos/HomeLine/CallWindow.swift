import AppKit
import DesktopCore
import DesktopShell
import WebKit

/// The station's call page in a window of its own. Closing the window hangs up, as closing the page does in a browser.
@MainActor final class CallWindow: NSObject, NSWindowDelegate, WKUIDelegate, WKNavigationDelegate {
    private var window: NSWindow?
    private var webView: WKWebView?
    private var server: URL?

    func open(_ session: Session) {
        if let window { window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true); return }
        guard let url = ServerOrigin.link("/call", at: session.server), let host = session.server.host,
              let cookie = HTTPCookie(properties: [
                .name: "dayside_session", .value: session.token, .domain: host, .path: "/", .secure: "TRUE",
                HTTPCookiePropertyKey("HttpOnly"): "TRUE", .sameSitePolicy: HTTPCookieStringPolicy.sameSiteLax,
              ]) else { return }
        server = session.server
        let configuration = WKWebViewConfiguration()
        // Nothing of the sign-in stays behind when the window closes.
        configuration.websiteDataStore = .nonPersistent()
        configuration.mediaTypesRequiringUserActionForPlayback = []
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.uiDelegate = self
        view.navigationDelegate = self
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 460, height: 780),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Call"
        window.contentView = view
        window.contentMinSize = NSSize(width: 360, height: 560)
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.center()
        self.window = window
        webView = view
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        Diagnostics.app.notice("call.window_opened")
        Task {
            await view.configuration.websiteDataStore.httpCookieStore.setCookie(cookie)
            guard webView === view else { return }
            view.load(URLRequest(url: url))
        }
    }

    func close() { window?.close() }

    func windowWillClose(_ notification: Notification) {
        // Leaving the page lets it end the call; dropping the view stops the camera.
        webView?.load(URLRequest(url: URL(string: "about:blank")!))
        webView = nil
        window = nil
        Diagnostics.app.notice("call.window_closed")
    }

    static func isStation(_ url: URL, _ server: URL?) -> Bool {
        url.absoluteString == "about:blank" ||
            (url.scheme == server?.scheme && url.host == server?.host && url.port == server?.port)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        return Self.isStation(url, server) ? .allow : .cancel
    }

    /// macOS asks the person about the camera itself. The page is asked for only when it is the station's.
    func webView(_ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin,
                 initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision {
        origin.protocol == server?.scheme && origin.host == server?.host && frame.isMainFrame ? .grant : .deny
    }
}
