import DesktopCore
import Foundation

/// What the web view needs to show a document: the address, the sign-in and the page script.
enum ReaderPage {
    /// The station's screen page with one thing to show. The address never carries the session.
    static func url(server: URL, document: ReaderDocument) -> URL? {
        guard var parts = URLComponents(url: server, resolvingAgainstBaseURL: false) else { return nil }
        parts.path = "/screen"
        var allowed = CharacterSet.urlQueryAllowed
        allowed.remove(charactersIn: "&=+#?")
        guard let value = document.contentId.addingPercentEncoding(withAllowedCharacters: allowed) else { return nil }
        var query = "display=" + value
        if let page = document.page { query += "&page=\(page)" }
        if let range = document.range { query += "&range=\(range.lowerBound)-\(range.upperBound)" }
        parts.percentEncodedQuery = query
        return parts.url
    }

    /// The app's own session as the station's session cookie, so the page needs no sign-in form.
    /// It goes into the web view's cookie store, which is kept in memory only.
    static func cookie(_ session: Session) -> HTTPCookie? {
        guard let host = session.server.host else { return nil }
        return HTTPCookie(properties: [
            .name: "dayside_session", .value: session.token, .domain: host, .path: "/",
            .secure: "TRUE", HTTPCookiePropertyKey("HttpOnly"): "TRUE",
            .sameSitePolicy: HTTPCookieStringPolicy.sameSiteLax,
        ])
    }

    /// The session of this Mac as a paired screen. The page then runs as the screen, with no person signed in.
    static func cookie(server: URL, station credential: String) -> HTTPCookie? {
        guard let host = server.host else { return nil }
        return HTTPCookie(properties: [
            .name: "__Host-dayside_station", .value: credential, .domain: host, .path: "/",
            .secure: "TRUE", HTTPCookiePropertyKey("HttpOnly"): "TRUE",
            .sameSitePolicy: HTTPCookieStringPolicy.sameSiteStrict,
        ])
    }

    /// Only the station's own pages load in the reader.
    static func allows(_ url: URL, server: URL) -> Bool {
        url.absoluteString == "about:blank" ||
            (url.scheme == server.scheme && url.host == server.host && url.port == server.port)
    }

    /// Runs before the page's own code. It gives the page this Mac's screen identity, so the
    /// station sees one screen and not two, says that somebody sits at this screen, and tells the app when something opens or closes.
    /// A document that replaces another leaves the page empty for a moment, so an empty page
    /// counts as closed only when it stays empty.
    static func script(_ identity: ReaderIdentity) -> String {
        func literal(_ value: String) -> String {
            let data = (try? JSONSerialization.data(withJSONObject: [value])) ?? Data("[\"\"]".utf8)
            return String(String(decoding: data, as: UTF8.self).dropFirst().dropLast())
        }
        let device = identity.station.map { "window.__DAYSIDE_DEVICE_ID = \(literal($0));" } ?? ""
        return """
        (function () {
          window.__DAYSIDE_NEAR = true;
          \(device)
          try {
            localStorage.setItem('ds_device_id', \(literal(identity.token)));
            localStorage.setItem('ds_screen_name', \(literal(identity.name)));
          } catch (e) {}
          var shown = false, closing = null, game = false;
          function here() {
            return !!document.querySelector('.screen-overlay--fullscreen, .document-reader, .paged-reader, .screen-game');
          }
          function tell(type) {
            shown = type === 'open';
            try { window.webkit.messageHandlers.reader.postMessage({ type: type, game: game }); } catch (e) {}
          }
          function look() {
            if (here()) {
              if (closing) { clearTimeout(closing); closing = null; }
              var playing = !!document.querySelector('.screen-game');
              var reading = !!document.querySelector('.document-reader, .paged-reader');
              if (!shown || (playing && !game) || (reading && game)) {
                game = playing || (!reading && location.search.includes('display=app:game/'));
                tell('open');
              }
            } else if (shown && !closing) {
              closing = setTimeout(function () { closing = null; if (!here()) tell('close'); }, 300);
            }
          }
          new MutationObserver(look).observe(document, { childList: true, subtree: true });
        })();
        """
    }
}
