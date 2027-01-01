package dev.daysidestation.dayside.cap.midibridge;

import java.util.concurrent.Executor;
import java.util.function.LongSupplier;

/**
 * Tells whether a thread still runs its jobs, without waiting on it: one small job is left with the thread, and
 * its age is how long the thread has been stuck.
 *
 * Why (2027-01-01): Android's own MIDI service hung, and the connector's first call into it never returned. Every
 * later connect was queued behind that call and reported as accepted, the state stayed IDLE with no error, and six
 * app installs changed nothing. Only a tablet restart did.
 */
final class ThreadPulse {
    /** No job of the connector takes this long; one that does is not coming back. */
    static final long STUCK_MS = 30_000L;

    private final Executor thread;
    private final LongSupplier clock;
    private long waitingSince = -1;
    private int beat;

    ThreadPulse(Executor thread, LongSupplier clock) {
        this.thread = thread;
        this.clock = clock;
    }

    /** How long the oldest unanswered job has waited, 0 when none. Leaves a new job when none is waiting. */
    synchronized long stuckMs() {
        if (waitingSince >= 0) return clock.getAsLong() - waitingSince;
        waitingSince = clock.getAsLong();
        final int mine = ++beat;
        thread.execute(() -> answered(mine));
        return 0;
    }

    private synchronized void answered(int which) { if (which == beat) waitingSince = -1; }

    /** The thread dropped its queue, our job with it. It is running, or it could not have. */
    synchronized void reset() { waitingSince = -1; }
}
