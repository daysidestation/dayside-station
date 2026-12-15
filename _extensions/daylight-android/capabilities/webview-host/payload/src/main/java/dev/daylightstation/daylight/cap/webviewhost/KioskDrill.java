package dev.daylightstation.daylight.cap.webviewhost;

import java.util.concurrent.atomic.AtomicLong;

/**
 * The kiosk-loss drill (`POST /kiosk/drill/loss`): the app destroys its own kiosk window
 * the way the system does, so the relaunch watchdog can be proven on a device with no
 * USB debugging. Pure Java: who may be drilled, and the mark that tells the watchdog the
 * next loss is the drill's.
 *
 * The mark rides beside the watchdog's loss, never on the session's "closed on purpose"
 * flag: the watchdog must take a drilled window as lost, exactly as a reclaimed one.
 */
final class KioskDrill {
    /** No touch, key or note for this long: the same five minutes as the household's piano idle check. */
    static final long QUIET_MS = 5 * 60_000L;
    /** A mark the window's loss does not follow within this long is dropped, so a later real loss is never labelled a drill. */
    static final long MARK_MS = 15_000L;

    private static final AtomicLong SEQ = new AtomicLong();

    private KioskDrill() { }

    /**
     * Why the drill may not run now, as the device's fixed word, or null when it may.
     *
     * @param couldBeKiosk a watchdog watches this build at all
     * @param kiosk the kiosk is the device's front now (not a timed unlock)
     * @param lossOpen the watchdog is already repairing a loss
     * @param attached a kiosk Activity exists
     * @param front the app known to be in front, or null when unknown
     * @param sinceInputMs since the last touch or key in the window; -1 when none
     * @param sinceNoteMs since the last note on the keyboard; -1 when none
     */
    static String refusal(boolean couldBeKiosk, boolean kiosk, boolean lossOpen, boolean attached,
                          String front, String ownPackage, long sinceInputMs, long sinceNoteMs) {
        if (!couldBeKiosk || !kiosk) return "not_a_kiosk";
        if (lossOpen) return "kiosk_loss_in_progress";
        if (!attached) return "no_kiosk_activity";
        if (front != null && !front.equals(ownPackage)) return "another_app_in_front";
        if (recent(sinceInputMs) || recent(sinceNoteMs)) return "child_active";
        return null;
    }

    private static boolean recent(long sinceMs) { return sinceMs >= 0 && sinceMs < QUIET_MS; }

    static String newId(long nowMs) {
        return "drill-" + Long.toString(nowMs, 36) + "-" + SEQ.incrementAndGet();
    }

    /** The drill the next loss of the window belongs to. Thread-safe. */
    static final class Mark {
        private String id;
        private long atMs;
        /** The last drill taken, and when: the destroyed line is written after the watchdog took it. */
        private String takenId;
        private long takenAtMs;

        synchronized void set(String drillId, long nowMs) { id = drillId; atMs = nowMs; }

        /** The pending drill, without taking it; null when none or stale. */
        synchronized String peek(long nowMs) {
            return id != null && nowMs - atMs < MARK_MS ? id : null;
        }

        /** The pending drill, once; null when none or stale. */
        synchronized String take(long nowMs) {
            String d = peek(nowMs);
            id = null;
            if (d != null) { takenId = d; takenAtMs = nowMs; }
            return d;
        }

        /** The pending drill, or one taken within {@link #MARK_MS}; for the lifecycle line's cause. */
        synchronized String recent(long nowMs) {
            String d = peek(nowMs);
            if (d != null) return d;
            return takenId != null && nowMs - takenAtMs < MARK_MS ? takenId : null;
        }

        synchronized void clear() { id = null; takenId = null; }
    }
}
