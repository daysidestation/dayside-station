package dev.daysidestation.dayside.cap.mediaservice.shell;

/**
 * Measures how far a screen's or a speaker's reported position is from what Now playing was drawing
 * (PositionClock), for player.position.drift (ops audit 2026-12-07, finding 4: the position jitters).
 * Every tick is a sample; a tick where the report moved away from the estimate by LANDING_MS or more is
 * a landing (a poll answer re-basing the position). Summed over WINDOW_MS, then handed out once and
 * started again. Pure: the caller passes the time.
 */
final class PositionDrift {
    static boolean acceptSample(long activeGeneration, long sampleGeneration, long lastAcceptedMs, long sampleMs) {
        return activeGeneration == sampleGeneration && sampleMs > lastAcceptedMs;
    }

    /** Main-thread gate. Capture generation before queuing work and time before reading, never on delivery. */
    static final class Samples {
        private long generation, lastAcceptedMs = -1;
        long generation() { return generation; }
        void advance() { generation++; lastAcceptedMs = -1; }
        boolean accept(long captured, long observedMs) {
            if (!acceptSample(generation, captured, lastAcceptedMs, observedMs)) return false;
            lastAcceptedMs = observedMs;
            return true;
        }
    }

    static final long WINDOW_MS = 30_000, LANDING_MS = 100;

    private long windowStart = -1, lastShown = -1;
    private int ticks, landings, snaps, behind, backward;
    private long sumAbs, maxAbs, maxBack;

    /**
     * One tick: {@code estimate} is what the clock drew just before the report, {@code reported} the
     * player's position, {@code shown} what the clock draws after it.
     */
    void sample(long estimate, long reported, long shown, boolean playing, long now) {
        if (windowStart < 0) windowStart = now;
        ticks++;
        long error = estimate - reported;
        long abs = Math.abs(error);
        if (abs >= LANDING_MS) {
            landings++;
            sumAbs += abs;
            maxAbs = Math.max(maxAbs, abs);
            if (abs >= PositionClock.SNAP_MS) snaps++;
            // The clock was ahead of the report: the report pulls the position back.
            if (error > 0) behind++;
        }
        if (playing && lastShown >= 0 && shown < lastShown) {
            backward++;
            maxBack = Math.max(maxBack, lastShown - shown);
        }
        lastShown = shown;
    }

    /** A new item, a seek, another target: the next tick is not compared with the last. */
    void forget() { lastShown = -1; }

    /** The window's summary once WINDOW_MS has passed with samples (then a new window starts); else null. */
    Summary take(long now) {
        if (windowStart < 0 || now - windowStart < WINDOW_MS || ticks == 0) return null;
        Summary s = new Summary(now - windowStart, ticks, landings, landings == 0 ? 0 : sumAbs / landings, maxAbs,
                snaps, behind, backward, maxBack);
        windowStart = now;
        ticks = landings = snaps = behind = backward = 0;
        sumAbs = maxAbs = maxBack = 0;
        return s;
    }

    static final class Summary {
        final long windowMs, meanAbsMs, maxAbsMs, maxBackMs;
        final int ticks, landings, snaps, behind, backward;
        Summary(long windowMs, int ticks, int landings, long meanAbsMs, long maxAbsMs, int snaps, int behind, int backward, long maxBackMs) {
            this.windowMs = windowMs;
            this.ticks = ticks;
            this.landings = landings;
            this.meanAbsMs = meanAbsMs;
            this.maxAbsMs = maxAbsMs;
            this.snaps = snaps;
            this.behind = behind;
            this.backward = backward;
            this.maxBackMs = maxBackMs;
        }
    }
}
