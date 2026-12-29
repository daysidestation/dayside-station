package dev.daysidestation.dayside.cap.mediaservice.shell;

import org.json.JSONObject;

/** One speaker tap. Its load is retained for Retry, its command id only for this attempt. */
final class StartEvidence {
    final String[] load;
    final boolean shuffle;
    final long atMs;
    static final long POLL_MS = 400;
    final String dispatch;
    boolean reconnecting;
    String confirmedItem = "";

    StartEvidence(String[] load, boolean shuffle, long atMs) {
        this(load, shuffle, atMs, java.util.UUID.randomUUID().toString());
    }

    StartEvidence(String[] load, boolean shuffle, long atMs, String dispatch) {
        this.dispatch = dispatch;
        this.load = load.clone();
        this.shuffle = shuffle;
        this.atMs = atMs;
    }

    /** Check again at each network boundary. Executor and parent lookup time count against this tap. */
    long remaining(StartEvidence owner, long askedAt, long now) {
        return owner == this ? Math.max(0, PlayBudget.SCREEN_MS - (now - askedAt)) : 0;
    }

    static boolean matches(String requested, String reported, boolean loaded, boolean advancing,
                           boolean paused, boolean outputLive) {
        return requested != null && !requested.isEmpty() && requested.equals(reported)
                && loaded && advancing && !paused && outputLive;
    }

    /** Mirror the hub queue contract before a handoff can pause either kind of source. */
    static String moveRefusal(String item, String queue) {
        if (item.startsWith("files:") || queue.startsWith("files:"))
            return "Speakers cannot play local clips. Play this on your phone instead.";
        if (!item.matches("(?:plex:)?[0-9]+") || (!queue.isEmpty()
                && !queue.matches("(?:plex:)?[0-9]+|watchlist:[A-Za-z0-9_-]{1,128}")))
            return "This source cannot play on a speaker.";
        return "";
    }

    enum Result { WAIT, FAILED, STARTED }

    Result observe(JSONObject status) {
        reconnecting = status == null || status.optBoolean("stale");
        if (dispatch.isEmpty() || reconnecting
                || !dispatch.equals(status.optString("dispatchId"))) return Result.WAIT;
        String phase = status.optString("phase");
        if ("failed".equals(phase)) return Result.FAILED;
        JSONObject output = status.optJSONObject("speaker");
        if (!"started".equals(phase) || output == null) return Result.WAIT;
        String current = status.optString("contentId", "");
        String expected = "play".equals(load[0]) ? load[1] : load[2];
        if (current.isEmpty() || (!expected.isEmpty() && !expected.equals(current))) return Result.FAILED;
        if (!matches(dispatch, status.optString("dispatchId"), "confirmed".equals(status.optString("stepStatus")),
                output.optBoolean("advancing"), output.optBoolean("paused", true), output.optBoolean("outputLive")))
            return Result.WAIT;
        confirmedItem = current;
        return Result.STARTED;
    }
}
