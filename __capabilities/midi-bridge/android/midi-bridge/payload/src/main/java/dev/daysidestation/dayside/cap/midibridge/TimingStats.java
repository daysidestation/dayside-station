package dev.daysidestation.dayside.cap.midibridge;

import org.json.JSONObject;

import java.util.Arrays;

/**
 * Millisecond samples over a sliding window, read as n / p50 / p95 / max. Used for how
 * late the bridge fires a scheduled note and how long the piano takes to echo one, so
 * timing can be read from the heartbeat instead of guessed.
 *
 * Bounded: at most {@link #CAP} samples are kept; past that the oldest are dropped,
 * which only narrows the window during an unusually dense passage.
 */
final class TimingStats {
    static final int CAP = 4096;

    interface Clock { long nowMs(); }

    private final long windowMs;
    private final Clock clock;
    private final long[] at = new long[CAP];
    private final long[] value = new long[CAP];
    private int head, size;
    private long total;

    TimingStats(long windowMs) { this(windowMs, System::currentTimeMillis); }

    TimingStats(long windowMs, Clock clock) {
        this.windowMs = windowMs;
        this.clock = clock;
    }

    synchronized void record(long ms) {
        int i = (head + size) % CAP;
        if (size == CAP) { head = (head + 1) % CAP; size--; }
        at[i] = clock.nowMs();
        value[i] = ms;
        size++;
        total++;
    }

    private void expire(long now) {
        while (size > 0 && now - at[head] > windowMs) { head = (head + 1) % CAP; size--; }
    }

    /** {n, p50, p95, max, total}; percentiles are -1 with no samples in the window. */
    synchronized JSONObject snapshot() {
        expire(clock.nowMs());
        long[] v = new long[size];
        for (int k = 0; k < size; k++) v[k] = value[(head + k) % CAP];
        Arrays.sort(v);
        JSONObject o = new JSONObject();
        try {
            o.put("n", size);
            o.put("p50", size == 0 ? -1 : v[(size - 1) / 2]);
            o.put("p95", size == 0 ? -1 : v[Math.min(size - 1, (int) Math.ceil(size * 0.95) - 1)]);
            o.put("max", size == 0 ? -1 : v[size - 1]);
            o.put("total", total);
        } catch (Exception ignored) { }
        return o;
    }

    /** Percentiles over an arbitrary list, for a play's summary. Same shape as snapshot(). */
    static JSONObject summarize(long[] samples, int count) {
        long[] v = Arrays.copyOf(samples, count);
        Arrays.sort(v);
        JSONObject o = new JSONObject();
        try {
            o.put("n", count);
            o.put("p50", count == 0 ? -1 : v[(count - 1) / 2]);
            o.put("p95", count == 0 ? -1 : v[Math.min(count - 1, (int) Math.ceil(count * 0.95) - 1)]);
            o.put("max", count == 0 ? -1 : v[count - 1]);
        } catch (Exception ignored) { }
        return o;
    }
}
