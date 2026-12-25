package dev.daysidestation.dayside.cap.webviewhost;

import dev.daysidestation.dayside.core.backend.DeviceLost;
import dev.daysidestation.dayside.core.backend.Http;
import java.util.HashMap;
import java.util.Map;

/**
 * A device somebody owns is signed in as that person on every page. Before the first page of
 * a process opens, the app shows home the device's own credential and home answers with a
 * session cookie for the device's owner (devices.yml `owner:`; POST /api/v1/auth/device-session,
 * __docs/reference/devices/ownership.md).
 *
 * A household device (a tablet, the TV) acts for nobody (`identity.user` empty) and never asks.
 * With no cookie yet the page waits for the answer, for at most WAIT_MS; with one the page
 * opens at once, and is loaded again only if home had to replace that cookie.
 */
final class OwnerSession {
    static final String PATH = "/api/v1/auth/device-session";
    static final String COOKIE = "dayside_session";
    static final long WAIT_MS = 5_000;

    /** What the session needs from the app, so the rules can be tested without a WebView. */
    interface Site {
        /** False for a household device, an emulator, or a build with no credential. */
        boolean owned();
        String origin();
        String credential();
        String cookies();
        void setCookie(String cookie);
    }

    enum Outcome { NOT_OWNED, KEPT, SIGNED_IN, REFUSED, UNREACHABLE,
        /** The household marked this device lost (DeviceLost). */
        LOST }

    private final Site site;
    private final Http http;

    OwnerSession(Site site, Http http) { this.site = site; this.http = http; }

    /** Whether the first page has to wait: this device has an owner and no session cookie. */
    boolean mustWait() { return site.owned() && !holdsCookie(site.cookies()); }

    static boolean holdsCookie(String cookies) {
        if (cookies == null) return false;
        for (String part : cookies.split(";")) {
            String c = part.trim();
            if (c.startsWith(COOKIE + "=") && c.length() > COOKIE.length() + 1) return true;
        }
        return false;
    }

    /** One request. Off the main thread. Never throws, and never logs the credential or the cookie. */
    Outcome signIn() {
        try {
            if (!site.owned()) return Outcome.NOT_OWNED;
            String origin = site.origin();
            if (!origin.startsWith("https://")) return Outcome.NOT_OWNED;
            Map<String, String> headers = new HashMap<>();
            headers.put("Authorization", "Bearer " + site.credential());
            String held = site.cookies();
            if (holdsCookie(held)) headers.put("Cookie", held);
            Http.Reply reply = http.postJson(origin + PATH, "{}", headers);
            if (DeviceLost.means(reply.status, reply.body)) return Outcome.LOST;
            if (!reply.ok()) return Outcome.REFUSED;
            String cookie = reply.header("Set-Cookie");
            if (cookie == null || !cookie.startsWith(COOKIE + "=")) return Outcome.KEPT;
            site.setCookie(cookie);
            return Outcome.SIGNED_IN;
        } catch (Exception unreachable) {
            return Outcome.UNREACHABLE;
        }
    }
}
