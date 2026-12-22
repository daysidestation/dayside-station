package dev.daysidestation.dayside.cap.mediaservice.shell;

/**
 * Where a video plays at a quality (playback context plan 2, Task 15). A video that announced rungs carries
 * its neutral quality request ({@code <origin>/api/v1/stream/<id>?quality=auto&session=...}, the payload's
 * StreamUrls.forQuality); a rung or audio only is that request with its {@code quality} set, naming a new
 * stream session. {@code auto} is the answer's own address, as the queue gave it. The phone never rewrites
 * any other part of an address. Pure.
 */
final class QualityRequests {
    private QualityRequests() { }

    static final String HLS = "application/x-mpegURL";
    static final String DASH = "application/dash+xml";

    /** What the player opens for one quality. {@code request} and {@code session} are null when it is no stream request. */
    static final class Plan {
        final String url, request, session, mime;

        Plan(String url, String request, String session, String mime) {
            this.url = url;
            this.request = request;
            this.session = session;
            this.mime = mime;
        }
    }

    /** {@code request} with its {@code quality} query value set to {@code quality} (appended when it has none). */
    static String withQuality(String request, String quality) {
        int q = request.indexOf('?');
        String base = q < 0 ? request : request.substring(0, q);
        String query = q < 0 ? "" : request.substring(q + 1);
        StringBuilder out = new StringBuilder();
        boolean set = false;
        for (String part : query.isEmpty() ? new String[0] : query.split("&")) {
            if (part.isEmpty()) continue;
            if (out.length() > 0) out.append('&');
            if (part.equals("quality") || part.startsWith("quality=")) {
                if (set) { out.setLength(Math.max(0, out.length() - 1)); continue; }
                out.append("quality=").append(quality);
                set = true;
            } else out.append(part);
        }
        if (!set) out.insert(0, "quality=" + quality + (out.length() > 0 ? "&" : ""));
        return base + "?" + out;
    }

    /** The MIME of a stream format ("hls", "dash"); HLS when it is not named (the neutral route's default). */
    static String mimeFor(String format) {
        return "dash".equals(format) ? DASH : HLS;
    }

    /** {@code mime}, or what {@code url} says by itself when it is missing. */
    static String orFromUrl(String mime, String url) {
        return mime != null && !mime.isEmpty() ? mime : mimeForUrl(url);
    }

    /** The neutral route's path: a content id ({@code source:...}) as its first segment, unlike a singalong file under it. */
    private static final java.util.regex.Pattern NEUTRAL = java.util.regex.Pattern.compile("/api/v1/stream/[a-z][a-z0-9-]*(:|%3a)");

    /**
     * The MIME an address says by itself, for when nothing else does (defence in depth, phone 361): a Plex transcode
     * ({@code start.m3u8}, {@code start.mpd}) or any {@code .m3u8}/{@code .mpd}, and the neutral route asked at a rung or
     * Audio only (HLS, DASH when its {@code format} or {@code protocol} says so). Null for anything that may be a file:
     * the neutral route at "auto" (it may answer the file itself), a proxied file, an audio rendition.
     */
    static String mimeForUrl(String url) {
        if (url == null || url.isEmpty()) return null;
        int q = url.indexOf('?');
        String path = (q < 0 ? url : url.substring(0, q)).toLowerCase(java.util.Locale.ROOT);
        String query = q < 0 ? "" : url.substring(q + 1);
        if (path.endsWith(".m3u8")) return HLS;
        if (path.endsWith(".mpd")) return DASH;
        if (!NEUTRAL.matcher(path).find()) return null;
        String quality = param(query, "quality");
        if (quality == null || ContextQuality.AUTO.equals(ContextQuality.qualityId(quality))) return null;
        String format = param(query, "format");
        if (format == null) format = param(query, "protocol");
        return mimeFor(format);
    }

    private static String param(String query, String name) {
        for (String part : query.split("&")) {
            int eq = part.indexOf('=');
            if (eq > 0 && part.substring(0, eq).equals(name)) return part.substring(eq + 1);
        }
        return null;
    }

    /**
     * Where the item plays at {@code quality}; null when it cannot (no quality request, or not a quality id).
     *
     * @param answerUrl     the address the queue gave (without a stream session)
     * @param answerStream  that address is a neutral stream request (it names a stream session)
     * @param answerMime    the MIME the queue gave, or null
     * @param qualityRequest the item's neutral quality request, or "" when it announced no rungs
     * @param format        the option's format ("hls", "dash"), or null
     * @param newSession    a fresh stream session id
     */
    static Plan plan(String answerUrl, boolean answerStream, String answerMime, String qualityRequest,
                     String quality, String format, String newSession) {
        String q = ContextQuality.qualityId(quality);
        if (q == null || qualityRequest == null || qualityRequest.isEmpty()) return null;
        if (ContextQuality.AUTO.equals(q)) {
            if (answerUrl == null || answerUrl.isEmpty()) return null;
            return answerStream
                    ? new Plan(StreamSessions.urlFor(answerUrl, newSession), answerUrl, newSession, orFromUrl(answerMime, answerUrl))
                    : new Plan(answerUrl, null, null, orFromUrl(answerMime, answerUrl));
        }
        String request = withQuality(qualityRequest, q);
        return new Plan(StreamSessions.urlFor(request, newSession), request, newSession, mimeFor(format));
    }
}
