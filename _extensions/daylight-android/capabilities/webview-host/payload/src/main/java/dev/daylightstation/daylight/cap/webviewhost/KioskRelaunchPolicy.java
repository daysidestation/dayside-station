package dev.daylightstation.daylight.cap.webviewhost;

/**
 * Should a kiosk Activity that is gone be started again now? Pure Java.
 *
 * The kiosk Activity can be destroyed while the app process lives on (Android
 * reclaiming it, a task removed). Nothing else starts it again: the lockdown watcher
 * does not recall over a dark display or the keyguard, and its keep-screen-on flag
 * left with the window, so the display keeps dropping back off. The display is
 * deliberately not an input here: the page must exist before the next wake.
 */
final class KioskRelaunchPolicy {
    /** A configuration change destroys and re-creates the Activity itself; this is its time to do so. */
    static final long GRACE_MS = 5_000;
    /** At most one relaunch per this long. */
    static final long MIN_GAP_MS = 30_000;
    /** The gap once {@link #GIVE_UP_AFTER} relaunches in a row have not brought it back. */
    static final long BACKOFF_MAX_MS = 300_000;
    static final int GIVE_UP_AFTER = 5;
    /** How long after the kiosk launched an app an unknown front is taken to be that app. */
    static final long LAUNCH_HOLD_MS = 2 * 60 * 60_000L;

    static final class Decision {
        final boolean relaunch;
        /** When to look again; -1 for not at all (until the window is lost again). */
        final long waitMs;
        final String reason;

        Decision(boolean relaunch, long waitMs, String reason) {
            this.relaunch = relaunch;
            this.waitMs = waitMs;
            this.reason = reason;
        }
    }

    private KioskRelaunchPolicy() { }

    /**
     * @param kiosk the kiosk is this device's front (webview.launchOnBoot, or lockdown holding it)
     * @param running the capability is started and not stopping
     * @param present a kiosk Activity exists (stopped behind another app counts as present)
     * @param absentSinceMs when it was seen gone
     * @param attemptsInRow relaunches since it was lost, none of which brought it back
     * @param lastAttemptMs when the last relaunch was asked (0: none)
     */
    static Decision decide(boolean kiosk, boolean running, boolean present, long absentSinceMs,
                           int attemptsInRow, long lastAttemptMs, long nowMs) {
        // Not a kiosk at this moment (a timed unlock is open): look again, since the lock
        // can come back while the window is still gone.
        if (!kiosk) return new Decision(false, MIN_GAP_MS, "not a kiosk");
        if (!running) return new Decision(false, -1, "stopped");
        if (present) return new Decision(false, -1, "present");
        long absent = nowMs - absentSinceMs;
        if (absent < GRACE_MS) return new Decision(false, GRACE_MS - absent, "grace");
        if (attemptsInRow <= 0) return new Decision(true, MIN_GAP_MS, "absent");
        boolean backedOff = attemptsInRow >= GIVE_UP_AFTER;
        long gap = backedOff ? BACKOFF_MAX_MS : MIN_GAP_MS;
        long since = nowMs - lastAttemptMs;
        if (since < gap) return new Decision(false, gap - since, backedOff ? "backed off" : "paced");
        return new Decision(true, gap, "still absent");
    }

    /**
     * Hold the relaunch: another app is known to be in front (a game the kiosk allows),
     * or the front is unknown and the kiosk launched an app after it was last in front.
     * Unknown with nothing launched is the dark display or the keyguard: not held.
     */
    static boolean deferForApp(String front, String ownPackage, String lastLaunched, long lastLaunchAtMs,
                               long lastResumedAtMs, long nowMs) {
        if (front != null) return !front.equals(ownPackage);
        return lastLaunched != null && lastLaunchAtMs > lastResumedAtMs && nowMs - lastLaunchAtMs <= LAUNCH_HOLD_MS;
    }

    /** True exactly once: when the relaunches in a row reach the give-up count. */
    static boolean givingUp(int attemptsInRow) { return attemptsInRow == GIVE_UP_AFTER; }

    /**
     * The page a relaunched kiosk opens: the one it was on when it is on the start URL's
     * origin, else the start URL. Null when no start URL is set.
     */
    static String restoreUrl(String current, String start) {
        if (start == null || start.isEmpty()) return null;
        String startOrigin = OriginPolicy.originOf(start);
        if (current != null && startOrigin != null && startOrigin.equals(OriginPolicy.originOf(current))) return current;
        return start;
    }
}
