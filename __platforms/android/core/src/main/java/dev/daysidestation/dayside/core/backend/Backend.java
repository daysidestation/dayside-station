package dev.daysidestation.dayside.core.backend;

import dev.daysidestation.dayside.core.CoreContext;
import dev.daysidestation.dayside.core.SettingsRegistry;
import dev.daysidestation.dayside.core.kiosk.Origins;

import java.util.regex.Pattern;

/**
 * Where the backend is and who is asking. The three settings are declared by the
 * first capability that calls from(); a build with no such capability never sees them.
 *
 *   backend.baseUrl   the backend's origin. Empty: the origin of webview.startUrl.
 *   identity.user     the household user this install acts for. Empty: not configured.
 *   identity.device   sent as X-Dayside-Device. Empty: "fleet:<device id>". On an Android
 *                     emulator either one becomes "<id>-emulator" (Emulator): an emulator
 *                     never speaks as the device whose build it runs.
 *
 * None is a secret, and none is written in a device file: an address or a name is a
 * {placeholder} resolved from the private file when the payload is built.
 */
public final class Backend {
    public static final String BASE_URL = "backend.baseUrl";
    public static final String USER = "identity.user";
    public static final String DEVICE = "identity.device";
    private static final String START_URL = "webview.startUrl";

    /** What the backend accepts as X-Dayside-Device. */
    private static final Pattern DEVICE_ID = Pattern.compile("(fleet|browser):[A-Za-z0-9._-]{1,96}");
    /** A user name goes into a query string; it is held to what needs no escaping. */
    private static final Pattern USER_NAME = Pattern.compile("[A-Za-z0-9._-]{1,64}");

    private final SettingsRegistry settings;
    private final String deviceId;
    private final boolean emulator;

    private final String phoneOrigin;

    private Backend(SettingsRegistry settings, String deviceId, boolean emulator, String phoneOrigin) {
        this.phoneOrigin = phoneOrigin;
        this.settings = settings;
        this.deviceId = deviceId;
        this.emulator = emulator;
    }

    public static Backend from(CoreContext core) {
        String pin = "";
        try { if (core.shell() != null) pin = core.shell().phoneOrigin(); }
        catch (LinkageError legacy) { /* No runtime credential on an older shell. */ }
        return from(core.settings(), core.deviceId(), dev.daysidestation.dayside.core.Emulator.running(), pin);
    }

    public static String phoneCredential(CoreContext core) {
        if (core == null || core.shell() == null) return "";
        try {
            return core.shell().phoneCredential(from(core).baseUrl());
        } catch (IllegalStateException | LinkageError unavailable) {
            return "";
        }
    }

    /** Get a provisioned phone credential only for the already selected HTTPS request origin. */
    public static String phoneCredentialForUrl(dev.daysidestation.dayside.api.ShellServices shell, String requestUrl) {
        if (shell == null) return "";
        String origin = Origins.of(requestUrl);
        try {
            if (origin == null || !origin.startsWith("https://") || !origin.equals(shell.phoneOrigin())) return "";
            return shell.phoneCredential(origin);
        } catch (IllegalStateException | LinkageError unavailable) {
            return "";
        }
    }

    public static Backend from(SettingsRegistry s, String deviceId) {
        return from(s, deviceId, dev.daysidestation.dayside.core.Emulator.running());
    }

    /** {@code emulator}: whether this install runs on an Android emulator (Emulator.running()). */
    public static Backend from(SettingsRegistry s, String deviceId, boolean emulator) {
        return from(s, deviceId, emulator, "");
    }

    static Backend from(SettingsRegistry s, String deviceId, boolean emulator, String pin) {
        declareOnce(s, BASE_URL, value -> ((String) value).isEmpty() || Origins.of((String) value) != null
                ? null : "is not an http(s) URL");
        declareOnce(s, USER, value -> ((String) value).isEmpty() || USER_NAME.matcher((String) value).matches()
                ? null : "must be 1 to 64 letters, digits, '.', '_' or '-'");
        declareOnce(s, DEVICE, value -> ((String) value).isEmpty() || DEVICE_ID.matcher((String) value).matches()
                ? null : "must be fleet:<id> or browser:<id>");
        return new Backend(s, deviceId, emulator, pin);
    }

    private static void declareOnce(SettingsRegistry s, String key, SettingsRegistry.Rule rule) {
        synchronized (s) {
            try { s.get(key); }
            catch (SettingsRegistry.UnknownSettingException absent) { s.declare(key, SettingsRegistry.Type.STRING, "", rule); }
        }
    }

    /** True when a base can be worked out. A capability checks this at start and says so once when it cannot. */
    public boolean configured() {
        try { baseUrl(); return true; } catch (IllegalStateException e) { return false; }
    }

    /** scheme://host[:port], from backend.baseUrl or else from webview.startUrl. */
    public String baseUrl() {
        String explicit = (String) settings.get(BASE_URL);
        if (!explicit.isEmpty()) return origin(explicit);
        String start;
        try { start = (String) settings.get(START_URL); }
        catch (SettingsRegistry.UnknownSettingException noWebview) { start = ""; }
        if (start.isEmpty()) throw new IllegalStateException("backend not configured: set backend.baseUrl");
        return origin(start);
    }

    private String origin(String url) {
        String origin = Origins.of(url);
        // The value is not echoed: it can be a private address.
        if (origin == null) throw new IllegalStateException("the backend base is not an http(s) URL");
        if (!phoneOrigin.isEmpty() && (!origin.startsWith("https://") || !phoneOrigin.equals(origin)))
            throw new IllegalStateException("untrusted phone backend");
        return origin;
    }

    /** An absolute URL for a backend path. The path must start with exactly one '/'. */
    public String url(String path) {
        return baseUrl() + checkedPath(path);
    }

    /**
     * A path on the backend, or IllegalArgumentException. One leading slash, no
     * backslash and no control character: nothing a URL parser could read as another host.
     */
    public static String checkedPath(String path) {
        if (path == null || !path.startsWith("/") || path.startsWith("//") || path.indexOf('\\') >= 0) {
            throw new IllegalArgumentException("path must start with a single '/'");
        }
        for (int i = 0; i < path.length(); i++) {
            if (path.charAt(i) < 0x20 || path.charAt(i) == 0x7f) throw new IllegalArgumentException("path contains a control character");
        }
        return path;
    }

    /** The first segment holds unreserved characters only, so nothing can hide "api". Those after it may hold an id. */
    private static final Pattern PAGE_PATH =
            Pattern.compile("/|/[A-Za-z0-9._~-]+(/([A-Za-z0-9._~:!()*-]|%[0-9A-Fa-f]{2})+)*/?");
    /** An escape that would end or hide a segment, or that no address holds: '/', '\\', '.' and control characters. */
    private static final Pattern HIDING_ESCAPE = Pattern.compile("%(2[EFef]|5[Cc]|[01][0-9A-Fa-f]|7[Ff])");
    private static final Pattern PAGE_TAIL = Pattern.compile("[A-Za-z0-9._~%&=+:,@/!*()$;?#-]*");
    private static final int PAGE_MAX = 2000;

    /**
     * A path of the household site that a link may open in the page, or
     * IllegalArgumentException. Stricter than {@link #checkedPath}, because a link can
     * come from any app or web page on the device:
     *
     *  - the first segment holds letters, digits, '.', '_', '~' and '-' only. Those after it may
     *    also hold ':', '!', '(', ')', '*' and percent escapes (the id of an item), but no escape of
     *    '/', '\\', '.' or a control character. No segment is empty, "." or "..": what is checked
     *    is what the server sees;
     *  - the first segment is never "api" in any case: opening a page must not be a way
     *    to send a request to an API route from a device the backend trusts;
     *  - an optional query and fragment of URL characters, with no quotes, angle
     *    brackets, spaces or control characters.
     */
    public static String pagePath(String raw) {
        if (raw == null || raw.length() > PAGE_MAX) throw new IllegalArgumentException("not a page path");
        int cut = raw.length();
        for (char stop : new char[] { '?', '#' }) {
            int i = raw.indexOf(stop);
            if (i >= 0 && i < cut) cut = i;
        }
        String path = raw.substring(0, cut);
        String tail = raw.substring(cut);
        if (!PAGE_PATH.matcher(path).matches() || HIDING_ESCAPE.matcher(path).find() || !PAGE_TAIL.matcher(tail).matches()) {
            throw new IllegalArgumentException("not a page path");
        }
        for (String segment : path.split("/")) {
            if (segment.equals(".") || segment.equals("..")) throw new IllegalArgumentException("not a page path");
        }
        String first = path.length() > 1 ? path.substring(1).split("/")[0] : "";
        if (first.equalsIgnoreCase("api")) throw new IllegalArgumentException("a link cannot open an API route");
        return raw;
    }

    /** The absolute URL of a page path on the backend's origin. */
    public String pageUrl(String path) { return baseUrl() + pagePath(path); }

    /** A media or image reference made absolute, or null when it points anywhere but the backend. */
    public String absolute(String ref) {
        if (ref == null || ref.isEmpty()) return null;
        if (ref.startsWith("/")) {
            try { return baseUrl() + checkedPath(ref); } catch (IllegalArgumentException elsewhere) { return null; }
        }
        // Compared as origins: a prefix test would accept a host that only starts like the backend.
        return baseUrl().equals(Origins.of(ref)) ? ref : null;
    }

    /** The canonical origin and user as one snapshot for an operation bound to a household. */
    public SiteUser siteUser() {
        synchronized (settings) {
            return new SiteUser(baseUrl(), user());
        }
    }

    public static final class SiteUser {
        public final String origin;
        public final String user;

        private SiteUser(String origin, String user) {
            this.origin = origin;
            this.user = user;
        }
    }

    /** The household user this install acts for. Empty when unset. */
    public String user() { return (String) settings.get(USER); }

    /** Sent as X-Dayside-Device. A fleet id must be a key in the household devices.yml. */
    public String deviceHeader() {
        String d = (String) settings.get(DEVICE);
        String header = d.isEmpty() ? "fleet:" + deviceId : d;
        if (!emulator) return header;
        int colon = header.indexOf(':');
        return header.substring(0, colon + 1) + dev.daysidestation.dayside.core.Emulator.twin(header.substring(colon + 1));
    }

    /** Whether this install runs on an Android emulator: its header is then its own (Emulator). */
    public boolean onEmulator() { return emulator; }
}
