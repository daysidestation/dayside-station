package dev.daysidestation.dayside.cap.mediaservice.shell;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

/**
 * Whether delivery keeps up with the item playing, measured on the phone (playback context plan
 * 2, Phase C). The evidence home's automatic quality step is decided from
 * ({@code decideQualityStep}, POST /api/v1/playback-settings/step); this class only gathers it
 * and says when it is worth asking.
 *
 * <ul>
 * <li>A <b>stall</b> is buffering while the player wants to play, after the item's first READY,
 * not within {@link #SETTLE_MS} of the start or a person's seek. It records the buffer ahead and
 * the growth rate (buffered media seconds over wall seconds, over the last {@link #GROWTH_SPAN_MS}).</li>
 * <li><b>Samples</b> of the buffer ahead, at most one per {@link #SAMPLE_EVERY_MS}.</li>
 * <li>The playback rate: home judges delivery at the rate played.</li>
 * </ul>
 *
 * <p>{@link #shouldAsk} is true on {@link #MIN_STALLS} stalls inside {@link #WINDOW_MS}, or the drain
 * shape (the buffer ahead falling, in one unbroken run of playing samples inside
 * {@link #DRAIN_WINDOW_MS}, from above {@link #HIGH_WATER_SEC} to below {@link #LOW_WATER_SEC}),
 * or one <b>long stall</b> (buffering for {@link #LONG_STALL_MS}, ongoing or ended, with growth under
 * {@link #SEVERE_GROWTH_AT_RATE} of the rate played: 2026-12-10, a 2x lecture throttled to 0.42x
 * rebuffered ~25 s at a time and asked only after 108 s),
 * at most once per {@link #ASK_EVERY_MS}. Home makes the real judgement; these mirror its defaults.
 *
 * <p>Pure: the caller passes the clock and the player's readings. One thread (the player's).
 */
final class DeliveryWatch {
    static final long WINDOW_MS = 60_000;
    static final int MIN_STALLS = 3;
    static final long SETTLE_MS = 5_000;
    static final long SAMPLE_EVERY_MS = 2_000;
    static final long GROWTH_SPAN_MS = 10_000;
    static final long ASK_EVERY_MS = 15_000;
    static final long DRAIN_WINDOW_MS = 30_000;
    static final double HIGH_WATER_SEC = 20;
    static final double LOW_WATER_SEC = 8;
    /** While stable, an up-ask (autoAdjust both) is offered at most this often; home's upAfterMs decides the step. */
    static final long UP_ASK_EVERY_MS = 30_000;
    /** One stall this long is a deficit by itself when delivery is under {@link #SEVERE_GROWTH_AT_RATE} of the rate. */
    static final long LONG_STALL_MS = 15_000;
    static final double SEVERE_GROWTH_AT_RATE = 0.5;
    /** Growth under this share of the rate is nothing arriving (the jolt ladder's case, not a step). */
    static final double MIN_GROWTH_AT_RATE = 0.1;

    private static final class Stall {
        final long atMs;
        final double bufferAheadSec;
        final Double growthRate;
        /** When the player was READY again; MIN_VALUE while it still buffers. */
        long endedAt = Long.MIN_VALUE;
        Stall(long atMs, double bufferAheadSec, Double growthRate) {
            this.atMs = atMs;
            this.bufferAheadSec = bufferAheadSec;
            this.growthRate = growthRate;
        }
    }

    private static final class Sample {
        final long atMs;
        final double bufferAheadSec;
        final boolean playing;
        Sample(long atMs, double bufferAheadSec, boolean playing) {
            this.atMs = atMs;
            this.bufferAheadSec = bufferAheadSec;
            this.playing = playing;
        }
    }

    private static final class Seek {
        final long atMs;
        final String source;
        Seek(long atMs, String source) {
            this.atMs = atMs;
            this.source = source;
        }
    }

    /** Buffered media position (s) at a wall time: growth is measured between these. */
    private static final class Point {
        final long atMs;
        final double bufferedSec;
        Point(long atMs, double bufferedSec) {
            this.atMs = atMs;
            this.bufferedSec = bufferedSec;
        }
    }

    private final List<Stall> stalls = new ArrayList<>();
    private final List<Sample> samples = new ArrayList<>();
    private final List<Seek> seeks = new ArrayList<>();
    private final ArrayDeque<Point> points = new ArrayDeque<>();
    private boolean ready;
    private long settleUntil = Long.MIN_VALUE;
    private long lastSampleAt = Long.MIN_VALUE;
    private long lastAskAt = Long.MIN_VALUE;
    private float playbackRate = 1f;
    /** Since when there has been no stall and the buffer ahead above high water; MIN_VALUE when it is not. */
    private long stableSince = Long.MIN_VALUE;
    private long lastUpAskAt = Long.MIN_VALUE;

    /** A new item starts: what was measured belongs to the last one. The start settles like a seek. */
    void onItem(long now) {
        stalls.clear();
        samples.clear();
        seeks.clear();
        points.clear();
        ready = false;
        lastSampleAt = Long.MIN_VALUE;
        lastAskAt = Long.MIN_VALUE;
        lastUpAskAt = Long.MIN_VALUE;
        stableSince = Long.MIN_VALUE;
        seek(now, "start");
    }

    /** A person seeks: the buffer refills from there; stalls within {@link #SETTLE_MS} are startup. */
    void onSeek(long now) { seek(now, "user"); }

    private void seek(long now, String source) {
        seeks.add(new Seek(now, source));
        settleUntil = now + SETTLE_MS;
        // The buffered position jumps with a seek: growth starts again from here.
        points.clear();
    }

    /** The player reached READY. */
    void onReady(long now) {
        ready = true;
        if (!stalls.isEmpty()) {
            Stall last = stalls.get(stalls.size() - 1);
            if (last.endedAt == Long.MIN_VALUE) last.endedAt = now;
        }
    }

    private static long durationMs(Stall s, long now) { return (s.endedAt == Long.MIN_VALUE ? now : s.endedAt) - s.atMs; }

    private boolean longStall(long now) {
        for (Stall s : stalls) {
            if (s.atMs > now || now - s.atMs > WINDOW_MS || s.growthRate == null || durationMs(s, now) < LONG_STALL_MS) continue;
            double atRate = s.growthRate / playbackRate;
            if (atRate >= MIN_GROWTH_AT_RATE && atRate < SEVERE_GROWTH_AT_RATE) return true;
        }
        return false;
    }

    void setPlaybackRate(float rate) { playbackRate = rate > 0 ? rate : 1f; }

    /** The player is buffering. {@code bufferedSec} is the buffered media position (seconds). */
    void onBuffering(long now, boolean playWhenReady, double bufferAheadSec, double bufferedSec) {
        if (!playWhenReady || !ready || now < settleUntil) return;
        point(now, bufferedSec);
        stalls.add(new Stall(now, bufferAheadSec, growth(now)));
        stableSince = Long.MIN_VALUE;
        prune(now);
    }

    /** The buffer ahead while the item is on (called on a timer); kept at most every {@link #SAMPLE_EVERY_MS}. */
    void sample(long now, boolean playing, double bufferAheadSec, double bufferedSec) {
        if (lastSampleAt != Long.MIN_VALUE && now - lastSampleAt < SAMPLE_EVERY_MS) return;
        lastSampleAt = now;
        samples.add(new Sample(now, bufferAheadSec, playing));
        // A pause neither makes nor breaks stability.
        if (playing && bufferAheadSec > HIGH_WATER_SEC) { if (stableSince == Long.MIN_VALUE) stableSince = now; }
        else if (playing) stableSince = Long.MIN_VALUE;
        point(now, bufferedSec);
        prune(now);
    }

    private void point(long now, double bufferedSec) {
        points.add(new Point(now, bufferedSec));
        while (!points.isEmpty() && now - points.peekFirst().atMs > GROWTH_SPAN_MS) points.pollFirst();
    }

    /** Buffered media seconds per wall second over the last {@link #GROWTH_SPAN_MS}; null with under two points. */
    private Double growth(long now) {
        if (points.size() < 2) return null;
        Point first = points.peekFirst(), last = points.peekLast();
        long span = last.atMs - first.atMs;
        if (span <= 0) return null;
        return Math.max(0, (last.bufferedSec - first.bufferedSec) / (span / 1000.0));
    }

    private void prune(long now) {
        for (Iterator<Stall> i = stalls.iterator(); i.hasNext(); ) if (now - i.next().atMs > WINDOW_MS) i.remove();
        for (Iterator<Sample> i = samples.iterator(); i.hasNext(); ) if (now - i.next().atMs > WINDOW_MS) i.remove();
        for (Iterator<Seek> i = seeks.iterator(); i.hasNext(); ) if (now - i.next().atMs > WINDOW_MS) i.remove();
    }

    /** Stalls inside the window. */
    int stallCount(long now) {
        int n = 0;
        for (Stall s : stalls) if (s.atMs <= now && now - s.atMs <= WINDOW_MS) n++;
        return n;
    }

    private boolean draining(long now) {
        List<Sample> run = new ArrayList<>();
        for (Sample s : samples) {
            if (s.atMs > now || now - s.atMs > DRAIN_WINDOW_MS) continue;
            if (s.playing) run.add(s); else run.clear();
        }
        if (run.size() < 2) return false;
        Sample last = run.get(run.size() - 1);
        if (last.bufferAheadSec >= LOW_WATER_SEC) return false;
        for (Sample s : run) if (s != last && s.bufferAheadSec > HIGH_WATER_SEC) return true;
        return false;
    }

    /** Worth asking home for a step now; true at most once per {@link #ASK_EVERY_MS}, and counts as the ask. */
    boolean shouldAsk(long now) {
        if (lastAskAt != Long.MIN_VALUE && now - lastAskAt < ASK_EVERY_MS) return false;
        if (stallCount(now) < MIN_STALLS && !draining(now) && !longStall(now)) return false;
        lastAskAt = now;
        return true;
    }

    /** Since when delivery has been stable (no stall, the buffer ahead above high water), or null. */
    Long stableSinceMs() { return stableSince == Long.MIN_VALUE ? null : stableSince; }

    /**
     * Worth asking home for a step back up now (autoAdjust both, after a step down): delivery has been stable, at most
     * once per {@link #UP_ASK_EVERY_MS}, and counts as the ask. Home decides whether it has been stable long enough.
     */
    boolean upAskDue(long now) {
        if (stableSince == Long.MIN_VALUE) return false;
        if (lastUpAskAt != Long.MIN_VALUE && now - lastUpAskAt < UP_ASK_EVERY_MS) return false;
        lastUpAskAt = now;
        return true;
    }

    /**
     * The evidence, as the step request's {@code evidence} (decideQualityStep's shape):
     * {@code {atMs, playbackRate, stalls:[{atMs, bufferAheadSec, growthRate|null, durationMs}],
     * samples:[{atMs, bufferAheadSec, playing}], seeks:[{atMs, source}]}}. Times are this phone's
     * clock; {@code atMs} is the "now" they are judged at.
     */
    JSONObject body(long now) {
        try {
            JSONObject o = new JSONObject();
            o.put("atMs", now);
            o.put("playbackRate", (double) playbackRate);
            if (stableSince != Long.MIN_VALUE) o.put("stableSinceMs", stableSince);
            JSONArray st = new JSONArray();
            for (Stall s : stalls) {
                JSONObject j = new JSONObject().put("atMs", s.atMs).put("bufferAheadSec", s.bufferAheadSec);
                j.put("growthRate", s.growthRate == null ? JSONObject.NULL : (Object) s.growthRate);
                j.put("durationMs", Math.max(0, durationMs(s, now)));
                st.put(j);
            }
            o.put("stalls", st);
            JSONArray sa = new JSONArray();
            for (Sample s : samples) sa.put(new JSONObject().put("atMs", s.atMs).put("bufferAheadSec", s.bufferAheadSec).put("playing", s.playing));
            o.put("samples", sa);
            JSONArray se = new JSONArray();
            for (Seek s : seeks) se.put(new JSONObject().put("atMs", s.atMs).put("source", s.source));
            o.put("seeks", se);
            return o;
        } catch (org.json.JSONException cannot) {
            return new JSONObject();
        }
    }
}
