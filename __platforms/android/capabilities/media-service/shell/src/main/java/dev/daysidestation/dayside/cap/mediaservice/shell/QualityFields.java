package dev.daysidestation.dayside.cap.mediaservice.shell;

import org.json.JSONObject;

/**
 * What makes a saved queue item the same item after a restart (phone 361): the quality it played at, its neutral
 * quality request and rungs, the answer's own address, MIME and stream flag (what "auto" plays), and a stream
 * request's address without its session. Before these were saved, a video at Audio only came back as the played
 * rung's address with its released session and no rungs: no Quality to pick, and a stale stream. Pure.
 */
final class QualityFields {
    private QualityFields() { }

    static final String QUALITY = "q";
    static final String QUALITY_REQUEST = "qr";
    static final String QUALITY_OPTIONS = "qo";
    static final String ANSWER_URL = "au";
    static final String ANSWER_MIME = "am";
    static final String ANSWER_STREAM = "as";
    static final String STREAM_REQUEST = "sr";

    /**
     * Adds an item's quality fields to its saved form ({@code url} and {@code mime} stay the played ones, for an older
     * reader). {@code quality} "auto" (or none) is not written. {@code streamRequest}: the item's neutral stream
     * request without its session (StreamSessions.EXTRA_REQUEST), or null.
     */
    static void write(JSONObject saved, String quality, String qualityRequest, String options, String answerUrl,
                      String answerMime, boolean answerStream, String streamRequest) throws org.json.JSONException {
        String q = ContextQuality.qualityId(quality);
        boolean rungs = qualityRequest != null && !qualityRequest.isEmpty();
        if (rungs) {
            saved.put(QUALITY_REQUEST, qualityRequest);
            if (options != null && !options.isEmpty()) saved.put(QUALITY_OPTIONS, options);
            if (answerUrl != null && !answerUrl.isEmpty()) {
                saved.put(ANSWER_URL, answerUrl);
                if (answerMime != null && !answerMime.isEmpty()) saved.put(ANSWER_MIME, answerMime);
                if (answerStream) saved.put(ANSWER_STREAM, true);
            }
            if (q != null && !ContextQuality.AUTO.equals(q)) saved.put(QUALITY, q);
        }
        if (streamRequest != null && !streamRequest.isEmpty()) saved.put(STREAM_REQUEST, streamRequest);
    }

    /**
     * The address to rebuild the track on: the answer's own when the item announced rungs (its quality is
     * re-planned from it), else a stream request without its old session, else the saved played address.
     */
    static String answerUrl(JSONObject saved) {
        String au = saved.optString(ANSWER_URL, "");
        if (!au.isEmpty() && !saved.optString(QUALITY_REQUEST, "").isEmpty()) return au;
        String sr = saved.optString(STREAM_REQUEST, "");
        if (!sr.isEmpty()) return sr;
        return saved.optString("url", "");
    }

    /** Restores the stream flag, the quality request and rungs, and the answer's MIME onto a track built on {@link #answerUrl}. */
    static void read(JSONObject saved, TrackAnswer.Track track) {
        String qr = saved.optString(QUALITY_REQUEST, "");
        boolean fromAnswer = !qr.isEmpty() && !saved.optString(ANSWER_URL, "").isEmpty();
        if (fromAnswer) {
            track.streamRequest = saved.optBoolean(ANSWER_STREAM, false);
            String am = saved.optString(ANSWER_MIME, "");
            track.mime = track.video && !am.isEmpty() ? am : null;
        } else if (!saved.optString(STREAM_REQUEST, "").isEmpty()) {
            track.streamRequest = true;
        }
        if (track.video && !qr.isEmpty()) {
            track.qualityRequest = qr;
            String o = saved.optString(QUALITY_OPTIONS, "");
            track.qualityOptions = o.isEmpty() ? java.util.Collections.<String>emptyList() : java.util.Arrays.asList(o.split(","));
        }
    }

    /** The quality the item played at ("auto" when none was saved). */
    static String quality(JSONObject saved) {
        String q = ContextQuality.qualityId(saved.optString(QUALITY, ""));
        return q == null ? ContextQuality.AUTO : q;
    }

    /** The played rung's format ("hls", "dash"), read from its saved MIME; null when it was neither. */
    static String format(JSONObject saved) {
        String mime = saved.optString("mime", "");
        if (QualityRequests.DASH.equals(mime)) return "dash";
        if (QualityRequests.HLS.equals(mime)) return "hls";
        return null;
    }
}
