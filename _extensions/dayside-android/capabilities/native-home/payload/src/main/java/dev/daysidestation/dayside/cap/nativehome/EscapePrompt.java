package dev.daysidestation.dayside.cap.nativehome;

/** One foreground submission. All transitions run on the main thread using elapsed time. */
final class EscapePrompt {
    static final long LIMIT = 120_000;
    // Only the UI mutates these. The worker checks both together immediately before POST.
    private long generation, deadline;

    synchronized long start(long nowMs) {
        deadline = nowMs + LIMIT;
        return ++generation;
    }

    synchronized void shorten(long until) { deadline = Math.min(deadline, until); }

    synchronized void cancel() {
        deadline = 0;
        generation++;
    }

    boolean matches(long id) { return generation == id; }

    synchronized boolean current(long id, long nowMs) {
        return generation == id && nowMs < deadline;
    }

    boolean consume(long id, long nowMs, boolean approved) {
        if (!current(id, nowMs)) return false;
        cancel();
        return approved;
    }
}
