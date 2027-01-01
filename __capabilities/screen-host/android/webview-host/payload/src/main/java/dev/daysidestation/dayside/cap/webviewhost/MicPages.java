package dev.daysidestation.dayside.cap.webviewhost;

import java.net.URI;
import java.net.URLDecoder;

/**
 * Which station pages may use the microphone on a device where pages otherwise may not
 * ({@code webview.micPages}). Pure Java. An entry is how an address on the station begins:
 * "/kid/" or "/screen/den?open=visit/". It is matched against the address the app itself
 * loaded, because a page that a call opened takes the call out of its address at once, and
 * so that a page cannot give itself the right. The page must still be at the path it was
 * loaded at. The camera is never given here, and nobody is asked.
 */
final class MicPages {
    private MicPages() {}

    static boolean allows(String pages, String start, String loaded, String current, String requester, boolean external) {
        String origin = OriginPolicy.originOf(start);
        if (pages == null || external || origin == null || !origin.startsWith("https://")) return false;
        for (String url : new String[] { loaded, current, requester })
            if (url == null || !origin.equals(OriginPolicy.originOf(url))) return false;
        String asked = address(loaded), path = path(loaded);
        if (asked == null || path == null || !path.equals(path(current))) return false;
        for (String entry : pages.split(",")) {
            String begins = entry.trim();
            if (usable(begins) && asked.startsWith(begins)) return true;
        }
        return false;
    }

    /** What is wrong with a value of the setting, or null. */
    static String problem(Object pages) {
        for (String entry : String.valueOf(pages).split(",")) {
            String begins = entry.trim();
            if (!begins.isEmpty() && !usable(begins)) return "'" + begins + "' is not the start of a page's address, such as /call/";
        }
        return null;
    }

    private static boolean usable(String begins) {
        return begins.length() > 1 && begins.startsWith("/") && !begins.startsWith("//");
    }

    /** The path and the decoded query. Null for a path that is not in its plain form. */
    private static String address(String url) {
        try {
            String path = path(url), query = URI.create(url).getRawQuery();
            if (path == null) return null;
            return query == null ? path : path + "?" + URLDecoder.decode(query, "UTF-8");
        } catch (java.io.UnsupportedEncodingException | IllegalArgumentException invalid) {
            return null;
        }
    }

    private static String path(String url) {
        try {
            URI uri = URI.create(url);
            String raw = uri.getRawPath();
            return raw != null && raw.equals(uri.normalize().getRawPath()) ? raw : null;
        } catch (IllegalArgumentException invalid) {
            return null;
        }
    }
}
