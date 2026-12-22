package dev.daysidestation.dayside.shellkit;

/**
 * The URL a cover is fetched from. A Plex image through the app's proxy is asked for at
 * {@link #LONG_SIDE} (the proxy resizes it: ?w=&h=), never at its original size: a film poster
 * can be a multi-megabyte 1400×2100 PNG, past what the phone downloads for a cover. One size
 * for every screen, so the disk cache holds one copy good enough for the largest draw. Pure.
 */
final class CoverUrl {
    /** The largest any phone screen draws a cover (Now playing's 900, with room). */
    static final int LONG_SIDE = 1200;
    private static final String PLEX_PROXY = "/api/v1/proxy/plex/";

    private CoverUrl() { }

    static String sized(String url) {
        if (url == null) return null;
        int at = url.indexOf(PLEX_PROXY);
        if (at < 0) return url;
        String rest = url.substring(at + PLEX_PROXY.length());
        // Already a resize, or already sized by whoever made the URL.
        if (rest.startsWith("photo/") || url.matches(".*[?&](w|width)=.*")) return url;
        return url + (url.indexOf('?') < 0 ? "?" : "&") + "w=" + LONG_SIDE + "&h=" + LONG_SIDE;
    }

    /** Whether a failed fetch of {@code sized} is worth trying again at {@code original}: only when they differ. */
    static boolean unsizedAfter(String sized, String original) { return original != null && !original.equals(sized); }
}
