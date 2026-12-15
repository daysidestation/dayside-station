package dev.daysidestation.dayside.cap.mediaservice.shell;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Locale;
import java.util.concurrent.Executor;

/**
 * The quality an item plays at, from home's playback settings layer (playback context plan 2,
 * Phase B; the sibling of {@link ContextSpeed}). On a new item the last quality home gave for its
 * collection applies at once (the {@link Cache}); home is then asked off the main thread, and its
 * answer applies when the item is still the one playing and nothing has been chosen or stepped
 * since. A quality the person picks on the sheet applies now and is posted to home as that
 * collection's choice ({@code scope: "collection"}).
 *
 * <p>Applying means asking {@link Swap} for the item at that quality, at the position playing (the
 * service builds the MediaItem); nothing is swapped when the item already plays at it.
 *
 * <p>An automatic step ({@link #autoStep}, Phase C) applies for this play only: never posted,
 * never cached, and the item's resolved quality stays home's.
 *
 * <p>When home does not answer (offline, 404), the cached quality holds, else {@code auto}.
 *
 * <p>Pure: home, the cache, the player and the threads are ports. Main-thread methods:
 * {@link #onItem}, {@link #pick}, {@link #autoStep}.
 */
final class ContextQuality {
    /** Now playing's quality sheet: the person picked {@link #ARG_QUALITY} (a session command). */
    static final String ACTION_CHOOSE = "dev.daysidestation.dayside.media.QUALITY_CHOSEN";
    static final String ARG_QUALITY = "quality";

    static final String AUTO = "auto";
    static final String AUDIO = "audio";
    /** The ladder's ids (shared/contracts/media/playbackQuality.mjs QUALITY_IDS), with auto. */
    static final List<String> IDS = Collections.unmodifiableList(Arrays.asList(
            AUTO, "2160", "1440", "1080", "720", "480", "360", "240", AUDIO));

    /** A quality id ("240p" is "240"), or null when it is not one. */
    static String qualityId(String value) {
        if (value == null) return null;
        String s = value.trim().toLowerCase(Locale.ROOT);
        if (s.endsWith("p")) s = s.substring(0, s.length() - 1);
        return IDS.contains(s) ? s : null;
    }

    /**
     * Home's quality answer for an item: the payload's parsed settings answer (PlaybackSettingsApi.Resolved,
     * its flat reply) mapped onto what this policy and the quality sheet use.
     */
    static final class Answer {
        /** The resolved quality id ("720", "auto", "audio"). */
        final String quality;
        /** Where it came from ("collection", "class", "ceiling", ...): the sheet's reason line. */
        final String source;
        /** "off", "down" or "both". */
        final String autoAdjust;
        /** The announced quality ids for the item. */
        final List<String> options;
        /** Each option's stream format ("hls", "dash") where home named one. */
        final Map<String, String> formats;
        /** The best announced rung, or "" when home did not say. */
        final String best;
        /** A ceiling (the network's, the device's) capped the quality. */
        final boolean capped;

        Answer(String quality, String source, String autoAdjust, List<String> options) {
            this(quality, source, autoAdjust, options, null, "", false);
        }

        Answer(String quality, String source, String autoAdjust, List<String> options, Map<String, String> formats,
               String best, boolean capped) {
            String q = qualityId(quality);
            this.quality = q == null ? AUTO : q;
            this.source = source == null ? "" : source;
            this.autoAdjust = "off".equals(autoAdjust) || "both".equals(autoAdjust) ? autoAdjust : "down";
            this.options = options == null ? Collections.<String>emptyList() : Collections.unmodifiableList(options);
            this.formats = formats == null ? Collections.<String, String>emptyMap() : Collections.unmodifiableMap(formats);
            String b = qualityId(best);
            this.best = b == null || AUTO.equals(b) || AUDIO.equals(b) ? bestOf(this.options) : b;
            this.capped = capped;
        }

        /**
         * The payload's reply (op playback-settings); null when it is not an answer, or home did not find the item
         * (it then announced nothing to choose from).
         */
        static Answer parse(String reply) {
            try {
                JSONObject o = new JSONObject(reply);
                if (!o.optBoolean("ok", false) || !o.optBoolean("resolved", true)) return null;
                List<String> options = new ArrayList<>();
                JSONArray a = o.optJSONArray("options");
                for (int i = 0; a != null && i < a.length(); i++) {
                    String id = qualityId(a.optString(i, ""));
                    if (id != null && !options.contains(id)) options.add(id);
                }
                Map<String, String> formats = new HashMap<>();
                JSONObject f = o.optJSONObject("formats");
                for (java.util.Iterator<String> k = f == null ? null : f.keys(); k != null && k.hasNext(); ) {
                    String id = k.next();
                    formats.put(id, f.optString(id, ""));
                }
                return new Answer(o.optString("quality", ""), o.optString("qualitySource", ""), o.optString("autoAdjust", ""),
                        options, formats, o.optString("best", ""), o.optBoolean("capped", false));
            } catch (Exception notJson) {
                return null;
            }
        }

        /** The highest announced rung ("" when it announced none). */
        static String bestOf(List<String> options) {
            for (String id : IDS) if (!AUTO.equals(id) && !AUDIO.equals(id) && options.contains(id)) return id;
            return "";
        }

        /**
         * The item announced a rung or audio only: a quality can be chosen. Auto alone (YouTube's /play today) is no
         * choice, whatever "best" says; with no options at all, a best home named still is one.
         */
        boolean choosable() {
            for (String o : options) if (!AUTO.equals(o)) return true;
            return options.isEmpty() && !best.isEmpty();
        }
    }

    /** Home's settings layer for quality. Blocking, called off the main thread; never throws. */
    interface SettingsSource {
        /** Home's answer for this item, or null when there is none. */
        Answer resolve(ContextSpeed.Item item);
        /** Posts a choice; {@code scope} is "collection". */
        ContextSpeed.Saved choose(ContextSpeed.Item item, String scope, String quality);
    }

    /** The last quality per local collection key: home's answers, and the person's picks. */
    interface Cache {
        String get(String key);
        void put(String key, String quality);
        void remove(String key);
    }

    /** Plays the current item at {@code quality} from {@code atMs} (QueueController.replaceNow). */
    interface Swap {
        void to(String quality, long atMs);
    }

    /** The item playing. */
    interface Playing {
        /** The quality tag of the MediaItem playing ("auto" for the answer's own URL). */
        String quality();
        long positionMs();
    }

    private final SettingsSource source;
    private final Cache cache;
    private final Swap swap;
    private final Playing playing;
    /** Its own single-thread executor, as ContextSpeed's: answers and choices in the order made. */
    private final Executor work;
    private final Executor main;

    private ContextSpeed.Item current;
    /** Counts items: an answer for an earlier one is stale. Read on the work thread. */
    private volatile int generation;
    /** The generation in which the person picked, or an automatic step was taken: home's answer does not undo it. */
    private volatile int overriddenIn = -1;
    /** The item's quality: home's answer, the cache's, or the person's pick. Not an automatic step. */
    private String decided = AUTO;
    /** Home's answer for the item playing, once it has come. */
    private Answer answer;
    /** The quality the last automatic step put in force for this play ("" for none), its direction, and the rung before the first. */
    private String stepTo = "", stepDirection = "", stepFrom = "";
    /** When each automatic step of this play was taken (the step request's {@code steps}; the phone's clock). */
    private final List<Long> stepsAt = new ArrayList<>();
    /** The person chose Keep for this play: auto-adjust is off until the next item. */
    private boolean kept;

    ContextQuality(SettingsSource source, Cache cache, Swap swap, Playing playing, Executor work, Executor main) {
        this.source = source;
        this.cache = cache;
        this.swap = swap;
        this.playing = playing;
        this.work = work;
        this.main = main;
    }

    /** The item's quality (not an automatic step's). */
    String decided() { return decided; }

    /** What plays now, an automatic step included. */
    String playing() { return playing.quality(); }

    /** Home's answer for the item playing (autoAdjust, options, the resolved quality), or null. */
    Answer answer() { return answer; }

    /** The quality an item would start at before home answers: for the next item's pre-swap. */
    String cachedFor(ContextSpeed.Item item) {
        String q = item == null || item.key.isEmpty() ? null : qualityId(cache.get(item.key));
        return q == null ? AUTO : q;
    }

    /** The item playing is {@code item}: its quality. */
    void onItem(ContextSpeed.Item item) {
        if (item != null && item.same(current)) return;
        forgetSteps();
        kept = false;
        if (item == null) { current = null; answer = null; generation++; return; }
        current = item;
        answer = null;
        final int asked = ++generation;
        decided = cachedFor(item);
        apply(decided);
        work.execute(() -> {
            Answer a = source.resolve(item);
            if (a == null || asked != generation) return;
            if (overriddenIn != asked && !item.key.isEmpty()) cache.put(item.key, a.quality);
            main.execute(() -> {
                if (asked != generation) return;
                answer = a;
                if (overriddenIn == asked) return;
                decided = a.quality;
                apply(a.quality);
            });
        });
    }

    /** The person picked {@code value} on the quality sheet: applied now, posted as the collection's choice. */
    void pick(String value) {
        final String q = qualityId(value);
        final ContextSpeed.Item item = current;
        if (q == null || item == null) return;
        overriddenIn = generation;
        decided = q;
        forgetSteps();
        apply(q);
        work.execute(() -> {
            source.choose(item, "collection", q);
            // Kept here whether or not home saved it: with no answer, this phone's last pick is the best guess.
            if (!item.key.isEmpty()) cache.put(item.key, q);
        });
    }

    /**
     * An automatic step (Phase C): this play only. Never posted, never cached; ignored after Keep. {@code direction} is
     * "down" or "up"; {@code atMs} the phone's clock (the next step request's {@code steps}); {@code from} the rung
     * that played when it was asked (the frame's, under auto).
     */
    void autoStep(String value, String direction, long atMs, String from) {
        final String q = qualityId(value);
        if (q == null || current == null || kept) return;
        if (stepTo.isEmpty()) stepFrom = qualityId(from) == null ? "" : qualityId(from);
        overriddenIn = generation;
        stepTo = q;
        stepDirection = "up".equals(direction) ? "up" : "down";
        stepsAt.add(atMs);
        // Back at the item's own quality: no step in force any more.
        if (q.equals(decided)) { stepTo = ""; stepDirection = ""; }
        apply(q);
    }

    /** An automatic step down, at once (tests, and a caller with no clock). */
    void autoStep(String value) { autoStep(value, "down", 0, playing.quality()); }

    /**
     * Keep (the badge's sheet after a step down): auto-adjust is off for this play, and the item goes back to its own
     * quality. An explicit level-1 setting for this play, never posted.
     */
    void keep() {
        if (current == null) return;
        kept = true;
        forgetSteps();
        apply(decided);
    }

    private void forgetSteps() {
        stepTo = "";
        stepDirection = "";
        stepFrom = "";
        stepsAt.clear();
    }

    /** An automatic step down is in force for this play: the badge's arrow, and the sheet's Keep row. */
    boolean steppedDown() { return !stepTo.isEmpty() && "down".equals(stepDirection) && stepTo.equals(qualityId(playing.quality())); }

    /** What Keep goes back to: the item's own quality, or the rung it played before the first step when that is auto. */
    String keepLabelQuality() { return AUTO.equals(decided) && !stepFrom.isEmpty() ? stepFrom : decided; }

    /** The auto-adjust mode for this play: off after Keep, else home's ("down" before home answers). */
    String autoAdjust() {
        if (kept) return "off";
        return answer == null ? "down" : answer.autoAdjust;
    }

    /** When this play's automatic steps were taken (the step request's {@code steps}). */
    List<Long> stepsAt() { return Collections.unmodifiableList(new ArrayList<>(stepsAt)); }

    private void apply(String q) {
        if (q.equals(qualityId(playing.quality()))) return;
        swap.to(q, playing.positionMs());
    }
}
