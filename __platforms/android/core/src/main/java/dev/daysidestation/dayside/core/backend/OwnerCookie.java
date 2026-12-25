package dev.daysidestation.dayside.core.backend;

import dev.daysidestation.dayside.core.kiosk.Origins;
import java.net.CookieHandler;
import java.net.HttpURLConnection;
import java.net.URI;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * The signed-in owner on the app's own requests (__docs/reference/devices/ownership.md). The
 * WebView holds the session home gave this device's owner; a request about what the owner sees
 * or does carries the same one. Only to home's own https origin, and never beside the device's
 * credential: a request with an Authorization header speaks for the device, not for the owner.
 *
 * Two ways on. BackendHttp puts it on its own requests (on()). Every other download of this
 * process, the installed screens' streams and pictures among them, gets it from the process's
 * cookie handler, which Android asks about each address a request goes to, redirects included.
 *
 * webview-host provides the session (OwnerPages), and only on a device somebody owns. Without
 * one, every request goes out as it did before.
 */
public final class OwnerCookie {
    static final String NAME = "dayside_session";
    /** Refused requests ask home for a new session at most this often. */
    static final long RENEW_EVERY_MS = 60_000;

    public interface Session {
        /** Home's https origin. */
        String origin();
        /** The cookie jar's line for that origin, or null. */
        String cookies();
        /** Asks home for the owner's session once, waiting for the answer. True when there is one. */
        boolean renew();
    }

    private static volatile Session session;
    private static final Object renewing = new Object();
    private static long renewedAt = Long.MIN_VALUE;

    private OwnerCookie() { }

    /** Null on a device nobody owns, and when its provider stops. */
    public static void provide(Session s) {
        synchronized (renewing) {
            session = s;
            renewedAt = Long.MIN_VALUE;
            if (s != null) CookieHandler.setDefault(DOWNLOADS);
            else if (CookieHandler.getDefault() == DOWNLOADS) CookieHandler.setDefault(null);
        }
    }

    static final CookieHandler DOWNLOADS = new CookieHandler() {
        @Override public Map<String, List<String>> get(URI at, Map<String, List<String>> headers) {
            for (String name : headers.keySet()) {
                if ("Authorization".equalsIgnoreCase(name) || "Cookie".equalsIgnoreCase(name)) return Collections.emptyMap();
            }
            String cookie = forUrl(at.toString());
            return cookie == null ? Collections.emptyMap()
                    : Collections.singletonMap("Cookie", Collections.singletonList(cookie));
        }

        /** The jar is the WebView's: nothing a download answers changes who is signed in. */
        @Override public void put(URI at, Map<String, List<String>> headers) { }
    };

    /** Puts the session on a request to home, before it is sent. True when it carries one. For a
     *  request without the device's credential. */
    public static boolean on(HttpURLConnection c) {
        String url = c.getURL().toString(), cookie = forUrl(url);
        if (cookie == null) return false;
        c.setRequestProperty("Cookie", cookie);
        String method = c.getRequestMethod();
        if (!"GET".equals(method) && !"HEAD".equals(method)) c.setRequestProperty("Origin", Origins.of(url));
        return true;
    }

    /** "dayside_session=..." for a URL at home, or null. No other cookie leaves the jar. */
    static String forUrl(String url) {
        Session s = session;
        if (!atHome(s, url)) return null;
        try {
            String jar = s.cookies();
            if (jar == null) return null;
            for (String part : jar.split(";")) {
                String cookie = part.trim();
                if (cookie.startsWith(NAME + "=") && cookie.length() > NAME.length() + 1) return cookie;
            }
        } catch (RuntimeException noJar) { /* A request without a session is what it was before. */ }
        return null;
    }

    private static boolean atHome(Session s, String url) {
        if (s == null || DeviceLost.lost()) return false;
        try {
            String origin = Origins.of(s.origin());
            return origin != null && origin.startsWith("https://") && origin.equals(Origins.of(url));
        } catch (RuntimeException notConfigured) { return false; }
    }

    /**
     * Home did not accept {@code used} (null: there was no session yet). True when the session is another one now, so a read can be
     * asked once more. Requests refused together wait for one renewal.
     */
    static boolean renewed(String used, String url) {
        synchronized (renewing) {
            if (!atHome(session, url)) return false;
            String now = forUrl(url);
            if (now != null && !now.equals(used)) return true;
            Session s = session;
            long at = System.nanoTime() / 1_000_000;
            if (renewedAt != Long.MIN_VALUE && at - renewedAt < RENEW_EVERY_MS) return false;
            renewedAt = at;
            try { if (!s.renew()) return false; } catch (RuntimeException failed) { return false; }
            now = forUrl(url);
            return now != null && !now.equals(used);
        }
    }
}
