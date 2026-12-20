package dev.daysidestation.dayside.cap.nativehome;

/** Elapsed time includes deep sleep. Never persist a grant across payloads. */
final class AndroidVisit {
    static final long DURATION_MS = 300000L;
    private long deadline;

    boolean begin(long elapsedMs) {
        if (started()) return false;
        deadline = elapsedMs + DURATION_MS;
        return true;
    }

    boolean started() { return deadline != 0; }
    boolean active(long elapsedMs) { return started() && elapsedMs < deadline; }
    void end() { deadline = 0; }
}
