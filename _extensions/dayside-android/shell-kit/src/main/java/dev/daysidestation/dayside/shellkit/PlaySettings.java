package dev.daysidestation.dayside.shellkit;

import java.util.concurrent.Executor;

/**
 * The detail pages' HOW (the split button's hold opens its sheet): shuffle, the speed and the quality the
 * button plays at. A change applies to the chip at once and never starts playback; it is recorded for the
 * course through home's settings layer, as Now playing records it ({@code POST
 * /api/v1/playback-settings/choice}, scope "collection", through the host's client). A play runs after every change made before it, in order on the one {@code work} executor, so
 * home holds the choice when the player asks it: the phone's player then plays at that speed and asks
 * its stream at that quality (ContextSpeed, ContextQuality, QualityRequests).
 *
 * <p>Pure: home is the {@link Client}, the thread is {@code work}. Main-thread methods.
 */
public final class PlaySettings {
    /** Home's settings layer for this page's course. Blocking, on {@code work}. */
    public interface Client {
        void speed(String scope, float rate);
        void quality(String scope, String quality);
        /** Shuffle for this collection: kept in the app's prefs (home's settings layer has no shuffle field). */
        void shuffle(boolean on);
    }

    /** A start: where the settings stand when it runs. */
    public interface Start {
        void play(float rate, String quality, boolean shuffle);
    }

    public static final String SCOPE = "collection";

    private final Client client;
    private final Executor work;
    private float rate;
    private String quality;
    private boolean shuffle;

    public PlaySettings(float rate, String quality, Client client, Executor work) {
        this.rate = rate;
        String q = PlayQuality.id(quality);
        this.quality = q == null ? PlayQuality.AUTO : q;
        this.client = client;
        this.work = work;
    }

    public float rate() { return rate; }

    public String quality() { return quality; }

    public boolean shuffle() { return shuffle; }

    /** What was remembered on this phone for the collection (the prefs), shown, never recorded back. */
    public void remembered(boolean shuffle) { this.shuffle = shuffle; }

    /** The sheet's shuffle: the headline says it now; kept for the collection. Plays nothing. */
    public void shuffle(boolean on) {
        if (on == shuffle) return;
        shuffle = on;
        work.execute(() -> client.shuffle(on));
    }

    /** Home's answer for the course landed: shown, never recorded back. */
    public void answered(float rate, String quality) {
        if (rate > 0) this.rate = PlayWords.clampSpeed(rate);
        String q = PlayQuality.id(quality);
        if (q != null) this.quality = q;
    }

    /** The sheet's speed: the chip shows it now; home records it for the course. Plays nothing. */
    public void speed(float r) {
        final float s = PlayWords.clampSpeed(r);
        if (Math.abs(s - rate) < 0.001f) return;
        rate = s;
        work.execute(() -> client.speed(SCOPE, s));
    }

    /** The sheet's quality: as {@link #speed}. */
    public void quality(String q) {
        final String id = PlayQuality.id(q);
        if (id == null || id.equals(quality)) return;
        quality = id;
        work.execute(() -> client.quality(SCOPE, id));
    }

    /** The action's tap: starts after the changes made before it reached home, at the settings as they stand. */
    public void play(Start start) {
        final float r = rate;
        final String q = quality;
        final boolean sh = shuffle;
        work.execute(() -> start.play(r, q, sh));
    }

    /** The sheet's quality rows when the item announced none before playback: Auto, 720p, 480p, Audio only. */
    public static final String[] LADDER = { PlayQuality.AUTO, "720", "480", PlayQuality.AUDIO };
}
