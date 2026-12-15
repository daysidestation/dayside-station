package dev.daysidestation.dayside.cap.mediaservice;

import dev.daysidestation.dayside.core.backend.Backend;

import java.util.regex.Pattern;

/**
 * The neutral stream request (GET /api/v1/stream/:contentId, spec S1): "this item, at this
 * quality, with this stream session". The phone asks for a stream by content id and quality and
 * never rewrites the address home gave it. Pure.
 */
final class StreamUrls {
    private StreamUrls() { }

    /** A neutral stream request on any origin: the route followed by a content id ("plex:41"). */
    private static final Pattern NEUTRAL = Pattern.compile("/api/v1/stream/[a-z][a-z0-9-]*(:|%3A)");

    /** Whether {@code url} is a neutral stream request (not a singalong or readalong file under /api/v1/stream). */
    static boolean isStreamRequest(String url) {
        return url != null && NEUTRAL.matcher(url).find();
    }

    /** Whether an item announced at least one ladder rung (a number): only then can it be asked for at a quality. */
    static boolean hasRung(java.util.List<String> options) {
        for (String id : options == null ? java.util.Collections.<String>emptyList() : options) {
            try { Integer.parseInt(id); return true; } catch (NumberFormatException notARung) { /* auto, audio */ }
        }
        return false;
    }

    /**
     * {@code <origin>/api/v1/stream/<contentId>?quality=<q>&session=<s>[&streamSession=<id>]}. The id is
     * encoded as one path segment, its source's colon kept readable.
     */
    static String forQuality(Backend backend, String contentId, String quality, String session, String streamSession) {
        if (contentId == null || contentId.isEmpty()) throw new IllegalArgumentException("a stream needs a content id");
        StringBuilder url = new StringBuilder(backend.url("/api/v1/stream/" + ContentPath.encode(contentId).replace("%3A", ":")));
        url.append("?quality=").append(ContentPath.encode(quality == null || quality.isEmpty() ? "auto" : quality));
        if (session != null && !session.isEmpty()) url.append("&session=").append(ContentPath.encode(session));
        if (streamSession != null && !streamSession.isEmpty()) url.append("&streamSession=").append(ContentPath.encode(streamSession));
        return url.toString();
    }
}
