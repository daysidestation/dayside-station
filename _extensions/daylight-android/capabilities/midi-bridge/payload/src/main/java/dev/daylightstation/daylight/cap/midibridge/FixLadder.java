package dev.daylightstation.daylight.cap.midibridge;

import java.util.Arrays;
import java.util.List;

/**
 * The Bluetooth fix ladder: each rung is stronger than the one before, and each is
 * judged by the piano's echo. It stops at the first rung after which the echo comes
 * back. The re-pair (L3) runs only after the rungs before it have failed in the same
 * run, or when a person asks for it by name. L4 runs only when a person names it and
 * confirms.
 */
final class FixLadder {
    /**
     * L1 app reconnect, L1b GATT cache refresh then reconnect, L2 radio bounce, L3 forget
     * and pair again, L4 clear the Bluetooth stack's data, then pair the piano again.
     */
    static final List<String> RUNGS = Arrays.asList("L1", "L1b", "L2", "L3", "L4");
    /** Where an automatic run stops. */
    static final String LAST_AUTO = "L2";
    /** Where a person's run stops unless it starts at L4. */
    static final String LAST_PERSON = "L3";
    static final String DEEP = "L4";

    interface Rungs {
        /** Apply one rung. A throw is a failed rung; the ladder goes on to the next. */
        void apply(String rung) throws Exception;
        /** After a rung: is delivery back? */
        boolean verify();
        /** The link is stopping: take no further rung. */
        boolean stopped();
    }

    interface Listener {
        void attempt(String rung);
        void result(String rung, boolean fixed, long ms, String error);
    }

    static final class Result {
        final boolean fixed;
        /** The rung after which delivery came back, or null. */
        final String rung;
        final int attempts;

        Result(boolean fixed, String rung, int attempts) {
            this.fixed = fixed;
            this.rung = rung;
            this.attempts = attempts;
        }
    }

    private FixLadder() { }

    /** The rung a verdict starts at: a stale GATT cache starts at L1b, a lost bond at L3, the rest at L1. */
    static String firstRungFor(String verdict) {
        if (DoctorCheck.BLE_STALE_CACHE.equals(verdict)) return "L1b";
        if (DoctorCheck.BLE_UNBONDED.equals(verdict)) return "L3";
        return "L1";
    }

    /** The last rung a run may reach: L2 unattended, L3 for a person. */
    static String lastRungFor(boolean person) { return person ? LAST_PERSON : LAST_AUTO; }

    /** L4 reconnects the speaker too, so it needs the person's confirmation. */
    static boolean needsConfirm(String from) { return DEEP.equals(from); }

    /** @param from the first rung, null for L1. An unknown rung is refused. */
    static Result run(String from, Rungs rungs, Listener listener, java.util.function.LongSupplier clock) {
        return run(from, null, rungs, listener, clock);
    }

    /** @param last the last rung to try, null for L3. A run that starts past it runs its first rung only. */
    static Result run(String from, String last, Rungs rungs, Listener listener, java.util.function.LongSupplier clock) {
        int start = from == null ? 0 : RUNGS.indexOf(from);
        if (start < 0) throw new IllegalArgumentException("from must be one of " + RUNGS);
        int end = RUNGS.indexOf(last == null ? LAST_PERSON : last);
        if (end < 0) throw new IllegalArgumentException("last must be one of " + RUNGS);
        int attempts = 0;
        for (int i = start; i <= Math.max(end, start); i++) {
            if (rungs.stopped()) break;
            String rung = RUNGS.get(i);
            listener.attempt(rung);
            attempts++;
            long t0 = clock.getAsLong();
            String error = null;
            try { rungs.apply(rung); }
            catch (Exception e) { error = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage(); }
            boolean fixed = !rungs.stopped() && rungs.verify();
            listener.result(rung, fixed, clock.getAsLong() - t0, error);
            if (fixed) return new Result(true, rung, attempts);
        }
        return new Result(false, null, attempts);
    }
}
