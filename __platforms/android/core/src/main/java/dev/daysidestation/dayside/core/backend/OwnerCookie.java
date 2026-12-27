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
 * webview-host provides the session (OwnerPages). A device somebody owns lends its owner's. A
 * household screen lends the pairing its pages have (StationSession in the shell), so the app's
 * requests open what the screen's areas open (__docs/reference/iam/shared-screens.md). Without
 * either, every request goes out as it did before.
 */
public final class OwnerCookie {
    static final String NAME = "dayside_session";
    static final String SCREEN = "__Host-dayside_station";
    /** A pairing is renewed with the screen's own key. Home refuses these beside its cookie. */
    private static final String PAIRING = "/api/v1/device/station/";
    /** Refused requests ask home for a new session at most this often. */
    static final long RENEW_EVERY_MS = 60_000;

    public interface Session {
        /** Home's https origin. */
        String origin();
        /** The cookie jar's line for that origin, or null. */
        String cookies();
        /** Which cookie of that jar is lent. */
        default String cookie() { return NAME; }
        /** Asks home for the owner's session once, waiting for the answer. True when there is one. */
        boolean renew();
    }

    private static volatile Session session;
    private static final Object renewing = new Object();
    private static long renewedAt = Long.MIN_VALUE;

    private OwnerCookie() { }

    /** The pairing of a screen nobody owns. The shell renews it by itself, so there is nothing to ask for. */
    public static Session screen(String origin, java.util.function.Supplier<String> jar) {
        return new Session() {
            @Override public String origin() { return origin; }
            @Override public String cookies() { return jar.get(); }
            @Override public String cookie() { return SCREEN; }
            @Override public boolean renew() { return false; }
        };
    }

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
        // Some reads operate the screen. Home takes those only from its own page or app.
        else if (cookie.startsWith(SCREEN)) c.setRequestProperty("Sec-Fetch-Site", "same-origin");
        return true;
    }

    /** Which sign-in a request to this address goes out with, to tell one from the next. Never the session itself; 0 is none. */
    public static int mark(String url) {
        String cookie = forUrl(url);
        return cookie == null ? 0 : cookie.hashCode();
    }

    /** The lent cookie, "name=value", for a URL at home, or null. No other cookie leaves the jar. */
    static String forUrl(String url) {
        Session s = session;
        if (!atHome(s, url)) return null;
        try {
            if (new java.net.URL(url).getPath().startsWith(PAIRING)) return null;
            String jar = s.cookies(), name = s.cookie();
            if (jar == null) return null;
            for (String part : jar.split(";")) {
                String cookie = part.trim();
                if (cookie.startsWith(name + "=") && cookie.length() > name.length() + 1) return cookie;
            }
        } catch (RuntimeException | java.net.MalformedURLException noJar) { /* A request without a session is what it was before. */ }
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
