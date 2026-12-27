import AppKit
import DesktopCore
import ScreenCaptureKit
import WebKit

/// Answers the sharing page when it asks for a screen: shows the picker, films what the person picked and hands the
/// pictures over. Nothing is filmed without a pick.
@MainActor final class CaptureBridge: NSObject, WKScriptMessageHandlerWithReply {
    weak var webView: WKWebView?
    /// Picked before the page asked. Used once.
    var chosen: SCContentFilter?
    private weak var window: NSWindow?
    private let allows: (URL) -> Bool
    private var capture: ScreenCapture?

    init(window: NSWindow, allows: @escaping (URL) -> Bool) {
        self.window = window
        self.allows = allows
    }

    func userContentController(_ controller: WKUserContentController,
                               didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard message.frameInfo.isMainFrame, let url = message.frameInfo.request.url, allows(url) else { return (nil, "refused") }
        switch message.body as? String {
        case "start":
            stop()
            guard let filter = await pick() else { return (nil, "nothing picked") }
            let capture = ScreenCapture(filter) { [weak self] picture in
                let data = picture.data.base64EncodedString()
                let codec = picture.codec.map { "'\($0)'" } ?? "null"
                DispatchQueue.main.async {
                    self?.webView?.evaluateJavaScript("daysideCapture.picture('\(data)',\(picture.isKey),\(picture.microseconds),\(codec))")
                }
            } ended: { [weak self] in
                DispatchQueue.main.async {
                    self?.capture = nil
                    self?.webView?.evaluateJavaScript("daysideCapture.ended()")
                }
            }
            self.capture = capture
            return (["width": capture.size.width, "height": capture.size.height], nil)
        case "ready":
            guard let capture else { return (nil, "nothing picked") }
            do {
                try await capture.start()
                Diagnostics.app.notice("screen_capture.started")
                return (true, nil)
            } catch {
                Diagnostics.app.error("screen_capture.failed", ["reason": Diagnostics.failure(error)])
                self.capture = nil
                return (nil, "not started")
            }
        case "stop":
            stop()
            return (true, nil)
        default:
            return (nil, "refused")
        }
    }

    func stop() {
        guard let capture else { return }
        self.capture = nil
        Diagnostics.app.notice("screen_capture.stopped")
        Task { await capture.stop() }
    }

    private func pick() async -> SCContentFilter? {
        guard let window else { return nil }
        if let chosen { self.chosen = nil; return chosen }
        // The first time, macOS asks. A yes counts from the app's next start.
        guard CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess() else {
            Diagnostics.app.notice("screen_capture.not_allowed")
            let alert = NSAlert()
            alert.messageText = "Let Dayside record the screen"
            alert.informativeText = "In System Settings, turn on Dayside under Screen & System Audio Recording. Then quit Dayside and open it again."
            alert.addButton(withTitle: "Open System Settings")
            alert.addButton(withTitle: "Cancel")
            if await alert.beginSheetModal(for: window) == .alertFirstButtonReturn,
               let settings = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture") {
                NSWorkspace.shared.open(settings)
            }
            return nil
        }
        return await SourcePicker.choose(over: window)
    }
}
