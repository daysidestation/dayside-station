package dev.daylightstation.daylight.cap.webviewhost;

import org.json.JSONObject;

import java.util.function.LongSupplier;

/**
 * Starts a destroyed kiosk Activity again, at the page it was on. Fed by the shell's
 * KioskHost component watch: present (an Activity exists, resumed or stopped behind
 * another app) or gone (it was destroyed). Only "gone" is acted on, after
 * {@link KioskRelaunchPolicy#GRACE_MS}, so a configuration change that re-creates the
 * Activity by itself is left alone. A kiosk stopped behind Settings is never touched.
 *
 * Thread-safe; does no Android work itself (that is {@link Ops}).
 */
final class KioskRelaunchWatchdog {
    interface Ops {
        /** The kiosk is this device's front: webview.launchOnBoot, or lockdown holding the device. */
        boolean isKiosk();
        /**
         * The build could ever be a kiosk (webview.launchOnBoot, or lockdown in the build).
         * False on the phone: its window is swiped away all the time, and nothing watches.
         */
        boolean couldBeKiosk();
        /** The session itself closed the window (Back, idle close): not a loss. */
        boolean closedOnPurpose();
        /** Why a due relaunch is held back right now (see KioskRelaunchPolicy.hold), or null. */
        KioskRelaunchPolicy.Hold hold(long absentSinceMs);
        /** Forget the page a relaunch was to restore. */
        void clearRestore();
        /** The page to come back to, read when the window is lost. Null: the start page. */
        String restoreUrl();
        /**
         * Start the kiosk Activity to open url. Returns how, ending "-unconfirmed" when no
         * Activity was seen to appear, or null when it could not be asked at all.
         */
        String relaunch(String url);
        void log(String msg, String level, JSONObject data);
    }

    interface Cancellable { void cancel(); }

    interface Scheduler { Cancellable schedule(Runnable r, long delayMs); }

    private final Ops ops;
    private final Scheduler scheduler;
    private final LongSupplier clock;

    // Guarded by this.
    private boolean running;
    private long absentSince;          // 0 while present
    private boolean lossReported;
    private int attempts;
    private long lastAttempt;
    private String url;
    private Cancellable pending;
    private boolean gaveUpSaid;
    private boolean heldSaid;

    KioskRelaunchWatchdog(Ops ops, Scheduler scheduler, LongSupplier clock) {
        this.ops = ops;
        this.scheduler = scheduler;
        this.clock = clock;
    }

    synchronized void start() { running = true; }

    /** Cancels a pending relaunch. A run that was already handed to the scheduler does nothing. */
    synchronized void stop() {
        running = false;
        cancelPending();
    }

    /** The shell published a kiosk Activity (present) or withdrew it (gone). */
    synchronized void onComponent(boolean present) {
        if (!running) return;
        if (present) {
            boolean wasLost = absentSince != 0;
            if (wasLost && attempts > 0) {
                ops.log("kiosk.activity.recovered", "info", data("absentMs", clock.getAsLong() - absentSince, "attempts", attempts));
            }
            reset();
            return;
        }
        if (absentSince != 0) return;           // already counting
        if (ops.closedOnPurpose()) return;
        if (!ops.couldBeKiosk()) return;
        absentSince = clock.getAsLong();
        url = ops.restoreUrl();
        schedule(KioskRelaunchPolicy.GRACE_MS);
    }

    private void evaluate() {
        String launchUrl;
        int attempt;
        long absentMs;
        synchronized (this) {
            pending = null;
            if (!running || absentSince == 0) return;
            if (!ops.couldBeKiosk()) { reset(); return; }
            long now = clock.getAsLong();
            KioskRelaunchPolicy.Decision d = KioskRelaunchPolicy.decide(ops.isKiosk(), running, false,
                    absentSince, attempts, lastAttempt, now);
            if (!d.relaunch) {
                if (d.waitMs >= 0) schedule(d.waitMs);
                return;
            }
            KioskRelaunchPolicy.Hold hold = ops.hold(absentSince);
            if (hold != null) {
                schedule(hold.waitMs);
                if (!heldSaid) {
                    heldSaid = true;
                    ops.log("kiosk.activity.relaunch-held", "info", data("reason", hold.reason, "absentMs", now - absentSince));
                }
                return;
            }
            absentMs = now - absentSince;
            if (!lossReported) {
                lossReported = true;
                ops.log("kiosk.activity.lost", "warn", data("absentMs", absentMs));
            }
            attempts++;
            lastAttempt = now;
            attempt = attempts;
            launchUrl = url;
            // The next look: paced, or backed off once this many in a row have not brought it back.
            schedule(attempts >= KioskRelaunchPolicy.GIVE_UP_AFTER ? KioskRelaunchPolicy.BACKOFF_MAX_MS : KioskRelaunchPolicy.MIN_GAP_MS);
            if (KioskRelaunchPolicy.givingUp(attempts) && !gaveUpSaid) {
                gaveUpSaid = true;
                ops.log("kiosk.activity.relaunch-gave-up", "warn", data("attempts", attempts,
                        "absentMs", absentMs, "nextEveryMs", KioskRelaunchPolicy.BACKOFF_MAX_MS));
            }
        }
        // Outside the lock: the start may take a moment, and the component callback must not wait on it.
        String how = null;
        try { how = ops.relaunch(launchUrl); } catch (RuntimeException e) { how = null; }
        boolean took = how != null && !how.endsWith("-unconfirmed");
        ops.log("kiosk.activity.relaunched", took ? "info" : "warn",
                data("attempt", attempt, "how", how == null ? "failed" : how, "absentMs", absentMs));
    }

    private void schedule(long delayMs) {
        cancelPending();
        pending = scheduler.schedule(this::evaluate, delayMs);
    }

    private void cancelPending() {
        Cancellable p = pending;
        pending = null;
        if (p != null) p.cancel();
    }

    private void reset() {
        cancelPending();
        absentSince = 0;
        lossReported = false;
        attempts = 0;
        lastAttempt = 0;
        url = null;
        gaveUpSaid = false;
        heldSaid = false;
        ops.clearRestore();
    }

    /** Key, value, key, value. Never the page address: the log store is read by people. */
    private static JSONObject data(Object... kv) {
        JSONObject o = new JSONObject();
        for (int i = 0; i + 1 < kv.length; i += 2) {
            try { o.put((String) kv[i], kv[i + 1]); } catch (Exception ignored) { }
        }
        return o;
    }
}
