package dev.daysidestation.dayside.cap.pushreceiver.shell;

/**
 * When the push link's "Connected to home" card may be shown or must be removed. Pure.
 *
 * <p>Android 12 and later defer showing a foreground service's notice by up to about 10 s. A
 * service that enters the foreground and leaves it at once (the switch is off) cancels its notice
 * before Android has shown it; the deferred notice is then posted afterwards as a plain notification
 * that nothing removes (seen on phone 367: the card on dayside_push_link_2 with flags=0 while the
 * service ran in the background). So, off: the start's notice is marked deferred, the cancel is
 * repeated after the deferral window, and a leftover is cleared when the service is next created.
 */
final class PushLinkNotice {
    private PushLinkNotice() { }

    /** The logged actions (push.link.notice). */
    static final String SHOWN = "shown", REMOVED = "removed", RECANCELLED = "recancelled";

    /** When the cancel is repeated after leaving the foreground: soon, then past Android's ~10 s deferral. */
    static final long[] RECANCEL_MS = { 1_000L, 11_000L };

    /** Off: the start's notice is marked FOREGROUND_SERVICE_DEFERRED, so Android holds it back. */
    static boolean deferStart(boolean shown) { return !shown; }

    /** A repeated cancel runs only while the switch is still off; switched back on, the card is wanted. */
    static boolean recancel(boolean shown) { return !shown; }

    /** Off: a notice left by an earlier deferred post is cleared when the service is created. */
    static boolean clearLeftover(boolean shown) { return !shown; }
}
