package dev.daysidestation.dayside.cap.webviewhost;

import org.json.JSONObject;

/**
 * webview.closeIdleSec: on a device whose home is the native home (the tablet), the kiosk
 * window is opened over it for a cast and closes by itself once nothing has happened in it
 * for that long, so the device is back on its locked home. 0 (every kiosk's default) never closes.
 *
 * <p>Something happening is any of: a touch, a key, a page load, sound playing, a screen command the
 * page received ({@code dayside.activity("command")}), a media element of the page playing, loading or
 * seeking (asked of the page with {@link #PROBE} before the window closes), and a move the page says is
 * in progress ({@code dayside.activity("move", true|false)}). Never closed while media is starting: a move
 * silenced the tablet while the new video was still loading, the window closed mid-move and the WebView
 * paused (2026-12-11). Pure.
 */
final class IdleClose {
    /** How often the window checks, while it is in front. */
    static final long CHECK_MS = 15_000L;
    /** A move the page said started and never said ended holds the window no longer than this. */
    static final long MOVE_HOLD_MAX_MS = 120_000L;

    /** What the page's media elements are doing. */
    enum Media { NONE, PLAYING, STARTING }

    /** What a page can say happened in it (BridgeDispatcher "activity"). */
    enum Page { COMMAND, MOVE, MEDIA }

    /**
     * The page's media, read by evaluateJavascript: {playing, starting} counts over the top document and every
     * same-origin frame. Playing: not paused, not ended. Starting: asked to play or fetching, not yet able to play
     * on (readyState under HAVE_FUTURE_DATA, or networkState LOADING), or seeking; an element that failed is neither.
     */
    static final String PROBE = "(function(){var p=0,s=0;"
            + "function scan(d){var m;try{m=d.querySelectorAll('video,audio');}catch(e){return;}"
            + "for(var i=0;i<m.length;i++){var e=m[i];if(e.error||e.ended)continue;"
            + "var src=!!(e.currentSrc||e.src||e.srcObject||e.querySelector&&e.querySelector('source'));if(!src)continue;"
            + "if(e.seeking){s++;continue;}"
            + "if(!e.paused&&e.readyState>=3){p++;continue;}"
            + "if(!e.paused||e.networkState===2)s++;}"
            + "var f;try{f=d.querySelectorAll('iframe');}catch(e){return;}"
            + "for(var j=0;j<f.length;j++){try{var cd=f[j].contentDocument;if(cd)scan(cd);}catch(e){}}}"
            + "scan(document);return {playing:p,starting:s};})()";

    private IdleClose() { }

    static boolean due(long nowMs, long lastActivityMs, int idleSec, boolean soundPlaying) {
        return due(nowMs, lastActivityMs, idleSec, soundPlaying, Media.NONE, -1);
    }

    /**
     * @param media        the page's media (NONE until it was asked, or when it could not answer)
     * @param moveSinceMs  when the page said a move began (-1: none in progress)
     */
    static boolean due(long nowMs, long lastActivityMs, int idleSec, boolean soundPlaying, Media media, long moveSinceMs) {
        if (idleSec <= 0 || soundPlaying) return false;
        if (media != Media.NONE) return false;
        if (moving(nowMs, moveSinceMs)) return false;
        return nowMs - lastActivityMs >= idleSec * 1000L;
    }

    /** A move the page reported holds the window, up to MOVE_HOLD_MAX_MS from when it began. */
    static boolean moving(long nowMs, long moveSinceMs) {
        return moveSinceMs >= 0 && nowMs - moveSinceMs < MOVE_HOLD_MAX_MS;
    }

    /** {@link #PROBE}'s answer as evaluateJavascript hands it back (JSON text, "null" when the page had none). */
    static Media media(String answer) {
        if (answer == null) return Media.NONE;
        try {
            JSONObject o = new JSONObject(answer);
            if (o.optInt("starting", 0) > 0) return Media.STARTING;
            if (o.optInt("playing", 0) > 0) return Media.PLAYING;
        } catch (Exception notAnObject) {
            return Media.NONE;
        }
        return Media.NONE;
    }

    /** The bridge's activity call: {"kind":"command"|"move"|"media","on":bool} or a bare kind; null when not one. */
    static Page page(String kind) {
        if (kind == null) return null;
        switch (kind) {
            case "command": return Page.COMMAND;
            case "move": return Page.MOVE;
            case "media": return Page.MEDIA;
            default: return null;
        }
    }
}
