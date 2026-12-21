package dev.daysidestation.dayside.cap.quickinput.shell;

import java.net.IDN;
import java.net.URLDecoder;
import java.util.regex.Pattern;

/** Mirrors device-dispatch/shared/zoomInvite.mjs. Normalization is only for rejection. */
public final class ZoomInvite {
    private static final String ROOT = "(?i:https://(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)*zoom\\.us(?::443)?)";
    private static final String END = "/?(?:\\?[^\\p{Cc}\\\\#\u0060]*)?";
    private static final Pattern JOIN = Pattern.compile(ROOT + "/[jw]/[0-9]{9,11}" + END);
    private static final Pattern DETAIL = Pattern.compile(ROOT + "/(?i:u/[a-z0-9_-]+|meeting/[0-9]{9,11}/ics)" + END);
    private static final Pattern EMBEDDED = Pattern.compile("(?i)https?:/+([^/?#']+)");
    private static final Pattern SCHEME = Pattern.compile("(?i)^[a-z][a-z0-9+.-]*:");
    private static final Pattern CANDIDATE = Pattern.compile("(?i)zoom\\.us|zoomgov\\.com|zoommtg:|zoomus:");
    private static final Pattern SPLIT = Pattern.compile("[\\s\\p{Z}\ufeff<>\"]+");
    final String kind, url;

    private ZoomInvite(String kind, String url) { this.kind = kind; this.url = url; }

    private static boolean sensitive(String token) {
        if (CANDIDATE.matcher(token).find()) return true;
        if (!token.contains("%") && token.chars().allMatch(c -> c < 128)) return false;
        // Browsers skip extra separators after a special scheme. Only inspect this
        // normalized authority for rejection. JOIN still checks the original token.
        int first = 0;
        while (first < token.length() && token.charAt(first) < 0x20) first++;
        String normalized = token.substring(first).replace('\\', '/');
        java.util.regex.Matcher embedded = EMBEDDED.matcher(normalized);
        while (embedded.find()) {
            if (sensitiveHost(embedded.group(1))) return true;
        }
        java.util.regex.Matcher scheme = SCHEME.matcher(normalized);
        int start = scheme.find() ? scheme.end() : 0;
        while (start < normalized.length() && normalized.charAt(start) == '/') start++;
        return sensitiveHost(normalized.substring(start).split("[/?#]", 2)[0]);
    }

    private static boolean sensitiveHost(String authority) {
        String host = authority.substring(authority.lastIndexOf('@') + 1).split(":", 2)[0];
        try {
            return CANDIDATE.matcher(IDN.toASCII(URLDecoder.decode(host, "UTF-8"))).find();
        } catch (Exception malformed) { return false; }
    }

    static ZoomInvite classify(String text) {
        boolean candidate = false;
        String found = null;
        if (text != null) for (String token : SPLIT.split(text)) {
            if (!sensitive(token)) continue;
            if (token.length() > 4096 || token.indexOf('/', 8) > 270) return new ZoomInvite("unsupported", null);
            candidate = true;
            if (DETAIL.matcher(token).matches()) continue;
            if (!JOIN.matcher(token).matches() || (found != null && !found.equals(token))) {
                return new ZoomInvite("unsupported", null);
            }
            found = token;
        }
        return new ZoomInvite(found != null ? "join" : candidate ? "unsupported" : "other", found);
    }

    public static boolean direct(String url) {
        return url != null && url.equals(classify(url).url);
    }
}
