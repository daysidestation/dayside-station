package dev.daysidestation.dayside.cap.webviewhost;

/**
 * POST /kiosk/hold: for a while the page stays up. It does not close for being idle, the screen does not time out,
 * and a home or lock screen that comes over it is answered by bringing the page back. It ends by itself, when
 * somebody presses Back, and at a restart. Pure.
 */
final class PageHold {
    static final int MOST_SEC = 3600;
    /** Long enough for what came over the page to finish opening. */
    static final long RETURN_MS = 700L;

    private volatile long until;

    /** 0 ends it. */
    void set(long nowMs, int seconds) {
        if (seconds < 0 || seconds > MOST_SEC) throw new IllegalArgumentException("'seconds' must be a whole number from 0 to " + MOST_SEC);
        until = seconds == 0 ? 0 : nowMs + seconds * 1000L;
    }

    void end() { until = 0; }

    boolean on(long nowMs) { return nowMs < until; }

    int secondsLeft(long nowMs) { return on(nowMs) ? (int) ((until - nowMs + 999) / 1000) : 0; }

    /** The page left the front. A screen that somebody switched off, and a window that was closed, stay so. */
    boolean comesBack(long nowMs, boolean closedOnPurpose, boolean screenOn) { return on(nowMs) && !closedOnPurpose && screenOn; }
}
