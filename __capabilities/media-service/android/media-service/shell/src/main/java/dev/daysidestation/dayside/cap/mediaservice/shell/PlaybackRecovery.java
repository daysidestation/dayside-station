package dev.daysidestation.dayside.cap.mediaservice.shell;

import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;

/**
 * What the phone's player does after a playback error on a streamed item. Pure: the
 * service passes in the error code, the HTTP status (or -1) and whether the item is
 * kept on this phone, and acts on the answer.
 *
 * <ul>
 *   <li>Its stream session was released (a 410 for an item that names one, spec S4): ask for a
 *       fresh stream at once ({@link Action#REMINT}); never a skip.</li>
 *   <li>The item itself will not play (a decode or format error, a 404 or 410 for it):
 *       skip to the next item, at most {@link #MAX_SKIPS} in a row, then stop on the
 *       item and say so. One item that plays resets the count.</li>
 *   <li>Home cannot be reached (connection failed or timed out, or a web page came in the item's place, MediaHttp), or answers a 5xx or a 401/403/408/429:
 *       stay on the item at its position, show {@link #LOST} (no answer) or {@link #HOME_REFUSED}
 *       (an HTTP status, so home was reached), and prepare again after
 *       2 and 5 s, every 10 s for five minutes, then every 30 s while the session lives. The player keeps
 *       playWhenReady through an error, so a retry that works plays on where it was.</li>
 * </ul>
 *
 * Before this, every error skipped, so with home unreachable a queue ran to its end
 * (up to 500 items) in seconds and the place was lost; see
 * ops:docs/_wip/audits/2026-11-26-phone-liminal-states-audit.md (H2).
 */
final class PlaybackRecovery {
    enum Action { SKIP, HOLD, STOP, REMINT }

    static final int MAX_SKIPS = 3;
    static final long[] RETRY_MS = { 2_000, 5_000, 10_000, 30_000 };
    /** How many tries, about five minutes of them, before the wait grows to the last step. */
    private static final int SOON = 30;
    /** Nothing came back from home: the connection failed or timed out. */
    static final String LOST = "Lost connection to home · will resume";
    /** Home answered, with an HTTP error (a 5xx, a 401/403/408/429): it is there, it did not send the item. Held and retried. */
    static final String HOME_REFUSED = "Home couldn't send this · trying again";
    static final String WONT_PLAY = "This item won't play";
    /** A part of something kept (automatically or not) whose copy is not complete yet, with home out of reach. */
    static final String NOT_YET = "Not on this phone yet: needs a connection";

    /** Where the failed item plays from (KeepStore.where). */
    static final int NOT_KEPT = 0, KEPT_NOT_YET = 1, ON_PHONE = 2;

    /** The line Now playing shows for this phone's player error; "" when none is set. */
    private static volatile String shown = "";

    private int skips;
    private int retries;

    /** The status line for the current error, as the service last set it. */
    static String statusNow() { return shown; }

    /**
     * Whether an error on this item goes through the video path (the service's onVideoError: repair waits, a
     * decoder retry, the stage's Try again): a video, an item that announced rungs, or one playing at a video
     * quality (Audio only is a video's quality). Never music's HOLD with its lines.
     */
    static boolean videoPath(boolean video, boolean hasQualities, String quality) {
        if (video || hasQualities) return true;
        String q = quality == null ? null : ContextQuality.qualityId(quality);
        return q != null && !ContextQuality.AUTO.equals(q);
    }

    /** True when the error means home could not be reached, not that the item is bad. */
    static boolean isNetwork(int code, int httpStatus) {
        switch (code) {
            case PlaybackException.ERROR_CODE_IO_UNSPECIFIED:
            case PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED:
            case PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT:
            case PlaybackException.ERROR_CODE_IO_INVALID_HTTP_CONTENT_TYPE:
                return true;
            case PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS:
                return httpStatus < 0 || httpStatus >= 500 || httpStatus == 401 || httpStatus == 403
                        || httpStatus == 408 || httpStatus == 429;
            default:
                return false;
        }
    }

    /**
     * The next step after an error. {@code kept}: the item plays from this phone, so an
     * IO error is the file's, never the network's. {@code playing}: the person wanted it
     * playing (playWhenReady); a paused item is never skipped past.
     */
    Action onError(int code, int httpStatus, boolean kept, boolean playing, boolean hasNext) {
        return onError(code, httpStatus, kept, playing, hasNext, false);
    }

    /** As above; {@code streamed}: the item names a stream session (StreamSessions), so a 410 is its release. */
    Action onError(int code, int httpStatus, boolean kept, boolean playing, boolean hasNext, boolean streamed) {
        return onError(code, httpStatus, kept ? ON_PHONE : NOT_KEPT, playing, hasNext, streamed);
    }

    /** True when the error is a released stream session (spec S4): the item is fine, its stream is gone. */
    static boolean isReleased(int code, int httpStatus, boolean streamed) {
        return streamed && code == PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS && httpStatus == 410;
    }

    /**
     * As above, by where the item plays from. Only a copy on this phone makes an IO error the
     * file's; a kept part still downloading streams like any other, so with home out of reach
     * it holds (never skips past the place) and says it is not on this phone yet.
     */
    Action onError(int code, int httpStatus, int where, boolean playing, boolean hasNext) {
        return onError(code, httpStatus, where, playing, hasNext, false);
    }

    Action onError(int code, int httpStatus, int where, boolean playing, boolean hasNext, boolean streamed) {
        if (where != ON_PHONE && isReleased(code, httpStatus, streamed)) return Action.REMINT;
        if (where != ON_PHONE && isNetwork(code, httpStatus)) {
            // A status is an answer: home was reached (phone 361 said "Lost connection" for a 502 home sent).
            boolean answered = code == PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS && httpStatus > 0;
            shown = where == KEPT_NOT_YET ? NOT_YET : answered ? HOME_REFUSED : LOST;
            return Action.HOLD;
        }
        if (playing && hasNext && skips < MAX_SKIPS) {
            skips++;
            shown = WONT_PLAY;
            return Action.SKIP;
        }
        shown = skips >= MAX_SKIPS ? stoppedLine(skips) : WONT_PLAY;
        return Action.STOP;
    }

    /** "This item won't play · 3 in a row didn't, so playback stopped". */
    static String stoppedLine(int skipped) {
        return WONT_PLAY + " · " + skipped + " in a row didn't, so playback stopped";
    }

    /** The wait before the next retry of a held item; counts the retry. */
    long nextRetryMs() { return retryDelayMs(retries++); }

    /** 2 and 5 s, then 10 s for the first five minutes, then 30 s for good. */
    static long retryDelayMs(int attempt) {
        if (attempt < 0) attempt = 0;
        return attempt >= SOON ? RETRY_MS[3] : RETRY_MS[Math.min(attempt, 2)];
    }

    /** Something played: the counts and the line start again. */
    void played() {
        skips = 0;
        retries = 0;
        shown = "";
    }

    /** The person picked another item or another list: retries start again, skips stand. */
    void moved() {
        retries = 0;
        if (LOST.equals(shown) || NOT_YET.equals(shown) || HOME_REFUSED.equals(shown)) shown = "";
    }

    /** The service is going: no line is left behind for a later Now playing. */
    void release() {
        played();
    }

    int skips() { return skips; }

    /**
     * Whether a playback state ends the sleep timer. ENDED does. IDLE does only when the
     * person stopped playback: an error also leaves the player IDLE, and a network drop
     * that recovers must keep the timer.
     */
    static boolean endsSleepTimer(int state, boolean playerError) {
        if (state == Player.STATE_ENDED) return true;
        return state == Player.STATE_IDLE && !playerError;
    }
}
