package dev.daylightstation.daylight.cap.webviewhost;

/**
 * One URL waiting for a window. A link can arrive when no kiosk Activity is up (the
 * phone's window was swiped away); the Activity that attaches next loads this in
 * place of the start page. Pure Java.
 */
final class PendingOpen {
    /** A link that led to no window within this long is forgotten. */
    static final long KEEP_MS = 60_000;

    static final class Request {
        final String url, loadId;
        final long setAt;
        final boolean outside, shortcut;

        Request(String url, String loadId, long setAt, boolean outside, boolean shortcut) {
            this.url = url;
            this.loadId = loadId;
            this.setAt = setAt;
            this.outside = outside;
            this.shortcut = shortcut;
        }
    }

    private Request pending;

    synchronized void set(String url, String loadId, long nowMs) { pending = new Request(url, loadId, nowMs, false, false); }

    synchronized void set(String url, String loadId, long nowMs, boolean fromOutside) {
        pending = new Request(url, loadId, nowMs, fromOutside, true);
    }

    /**
     * The page a relaunched kiosk comes back to, in place of the start page. Not a link:
     * it outlives a link's minute and waits for the next attach, up to ten minutes. A
     * link or load waiting in the other slot still comes first.
     */
    private String restore;
    private long restoreSetAt;
    /** A restore page older than this is stale: the window it was for has long gone. */
    static final long RESTORE_KEEP_MS = 10 * 60_000L;

    synchronized void setRestore(String url, long nowMs) { restore = url; restoreSetAt = nowMs; }

    synchronized void clearRestore() { restore = null; }

    /** The restore page, once: the attach that reads it consumes it. Null when none or stale. */
    synchronized String takeRestore(long nowMs) {
        String r = restore;
        restore = null;
        return r != null && nowMs - restoreSetAt <= RESTORE_KEEP_MS ? r : null;
    }

    /** Consume the complete launch together, including where it came from. */
    synchronized Request takeRequest(long nowMs) {
        Request request = pending;
        pending = null;
        return request != null && nowMs - request.setAt <= KEEP_MS ? request : null;
    }
}
