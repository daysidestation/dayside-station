package dev.daysidestation.dayside.cap.mediaservice.shell;

import org.json.JSONObject;

import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * The speed an item plays at, from home's playback settings layer (playback-quality.md, "Playback
 * context"). On a new item the last speed home gave for its collection applies at once (the
 * {@link Cache}); home is then asked off the main thread, and its answer applies when the item is
 * still the one playing and the listener has not chosen a speed since. A speed the listener
 * chooses is posted to home as that collection's choice, once the speed has rested (a drag on the
 * slider is one choice), or when the speed sheet closes. Music stays at its decided speed whoever
 * asks, and is never posted.
 *
 * <p>When home does not answer (offline, a home without the route) or does not save a choice,
 * the phone behaves as it did before the layer: the speed memory on this phone ({@link Local},
 * LongForm's rules) decides, and a choice is kept there. Those local keys are what
 * LocalSpeedMigration hands to home, then deletes.
 *
 * <p>Home's answers and the listener's choices run on one single-thread executor of this policy's
 * own, in the order they were made; an answer is cached only when it still applies.
 *
 * <p>Pure: home, the cache, the local memory, the player, the threads and the delay are ports.
 * Main-thread methods: {@link #onItem}, {@link #onSpeedChanged} and {@link #settleChoice}.
 */
final class ContextSpeed {
    /** What the phone knows of the item playing. {@code key} is its local collection key (LongForm.speedKey, "video:" before it for a video). */
    static final class Item {
        final String contentId, listId, key;
        final boolean longForm, video;

        Item(String contentId, String listId, String key, boolean longForm, boolean video) {
            this.contentId = contentId == null ? "" : contentId;
            this.listId = listId == null ? "" : listId;
            this.key = key == null ? "" : key;
            this.longForm = longForm;
            this.video = video;
        }

        boolean same(Item o) {
            return o != null && contentId.equals(o.contentId) && listId.equals(o.listId) && key.equals(o.key)
                    && longForm == o.longForm && video == o.video;
        }
    }

    /** Home's answer for an item. */
    static final class Answer {
        final float rate;
        final String rateSource, collectionKey, contentClass;

        Answer(float rate, String rateSource, String collectionKey, String contentClass) {
            this.rate = rate;
            this.rateSource = rateSource == null ? "" : rateSource;
            this.collectionKey = collectionKey == null ? "" : collectionKey;
            this.contentClass = contentClass == null ? "" : contentClass;
        }

        /**
         * The payload's reply (op playback-settings); null when it is not an answer (no home, no route,
         * no rate), or home did not find the item (its answer is then the household's generic one).
         */
        static Answer parse(String reply) {
            try {
                JSONObject o = new JSONObject(reply);
                if (!o.optBoolean("ok", false) || !o.has("rate") || !o.optBoolean("resolved", true)) return null;
                double rate = o.optDouble("rate", Double.NaN);
                if (Double.isNaN(rate) || rate < LongForm.MIN_SPEED || rate > LongForm.MAX_SPEED) return null;
                return new Answer((float) rate, o.optString("rateSource", ""), o.optString("collectionKey", ""), o.optString("contentClass", ""));
            } catch (Exception notJson) {
                return null;
            }
        }
    }

    /** What became of a posted choice, and home's reason when it did not save it. */
    static final class Saved {
        enum Kind {
            /** Home remembers it. */
            SAVED,
            /** Home answered and did not save it (no person for this phone, an item it cannot find). */
            REFUSED,
            /** Home did not answer: offline, or a home without the route. */
            NO_ANSWER
        }

        static final Saved SAVED = new Saved(Kind.SAVED, "");
        static final Saved REFUSED = new Saved(Kind.REFUSED, "");
        static final Saved NO_ANSWER = new Saved(Kind.NO_ANSWER, "");
        /** Home's reason when this phone has no person there (an unknown device, or off the house network). */
        static final String NO_PERSON = "no-person";

        final Kind kind;
        /** Home's reason for a refusal ("no-person", "item-unresolved", "unknown-intent"); else "". */
        final String reason;

        private Saved(Kind kind, String reason) {
            this.kind = kind;
            this.reason = reason == null ? "" : reason;
        }

        static Saved refused(String reason) { return new Saved(Kind.REFUSED, reason); }

        boolean saved() { return kind == Kind.SAVED; }

        /** Home answered that this phone is no one: posting again will not change that. */
        boolean noPerson() { return kind == Kind.REFUSED && NO_PERSON.equals(reason); }

        /** The payload's reply (op playback-choice). */
        static Saved parse(String reply) {
            try {
                JSONObject o = new JSONObject(reply);
                if (!o.optBoolean("ok", false)) return NO_ANSWER;
                return o.optBoolean("saved", false) ? SAVED : refused(o.optString("reason", ""));
            } catch (Exception notJson) {
                return NO_ANSWER;
            }
        }

        @Override public boolean equals(Object o) {
            return o instanceof Saved && ((Saved) o).kind == kind && ((Saved) o).reason.equals(reason);
        }

        @Override public int hashCode() { return kind.hashCode() * 31 + reason.hashCode(); }

        @Override public String toString() { return reason.isEmpty() ? kind.name() : kind.name() + " (" + reason + ")"; }
    }

    /** Home's settings layer. Blocking, called off the main thread; never throws. */
    interface SettingsSource {
        /** Home's answer for this item, or null when there is none. */
        Answer resolve(Item item);
        /** Posts a choice; {@code scope} is "collection" or "class". */
        Saved choose(Item item, String scope, float rate);
    }

    /** The last rate home gave per local collection key. Written only from home's answers. */
    interface Cache {
        Float get(String key);
        void put(String key, float rate);
        void remove(String key);
    }

    /** The speed memory on this phone from before the layer: "speed:" + key, and LongForm.DEFAULT_KEY. */
    interface Local extends LongForm.SpeedMemory {
        boolean has(String key);
        void remove(String key);
    }

    /** The player's speed. */
    interface Speed {
        float current();
        void set(float rate);
    }

    /** Runs {@code r} on the main thread after {@code ms}. */
    interface Delay {
        void after(long ms, Runnable r);
    }

    /** Now playing's speed sheet closed: the session posts a waiting choice at once (a session command). */
    static final String ACTION_SETTLE = "dev.daysidestation.dayside.media.SPEED_SETTLED";

    /** How long the speed rests before a choice is posted: a drag on the slider is one choice. */
    static final long QUIET_MS = 1000;

    /** A choice not posted yet. */
    private static final class Choice {
        final Item item;
        final float rate;
        final int seq;

        Choice(Item item, float rate, int seq) {
            this.item = item;
            this.rate = rate;
            this.seq = seq;
        }
    }

    private final SettingsSource source;
    private final Cache cache;
    private final Local local;
    private final Speed speed;
    /** This policy's own single thread: answers and choices reach home, the cache and prefs in the order they were made. */
    private final Executor work;
    private final Executor main;
    private final Delay delay;
    /** Set once home says this phone is no one: LocalSpeedMigration posts nothing more. */
    private final AtomicBoolean migrationStopped;

    private Item current;
    /** Counts items: an answer for an earlier one is stale. Read on the work thread. */
    private volatile int generation;
    /** The generation in which the listener last chose a speed: home's answer does not undo it. Read on the work thread. */
    private volatile int chosenIn = -1;
    private float decided = 1f;
    private boolean applying;
    /** The speed this set last: its own change, heard back later, is not a choice. */
    private float applied = 1f;
    /** The latest choice, waiting for the quiet period. */
    private Choice pending;
    private int choiceSeq;
    /** The newest choice made, and its item: an older one still queued for the same item is skipped. Read on the work thread. */
    private volatile int newestChoice;
    private volatile Item newestChoiceItem;

    /**
     * @param work its own single-thread executor: never a pool shared with other work, so a
     *             slow home cannot reorder a choice behind an older one.
     * @param migrationStopped shared for the process: {@link LocalSpeedMigration#PROCESS_STOPPED}.
     */
    ContextSpeed(SettingsSource source, Cache cache, Local local, Speed speed, Executor work, Executor main,
                 Delay delay, AtomicBoolean migrationStopped) {
        this.source = source;
        this.cache = cache;
        this.local = local;
        this.speed = speed;
        this.work = work;
        this.main = main;
        this.delay = delay;
        this.migrationStopped = migrationStopped;
    }

    /** The item playing is {@code item} (an item transition, or the timeline settling): its speed. */
    void onItem(Item item) {
        if (item != null && item.same(current)) { set(decided); return; }
        // A choice for the item that is ending is still that item's.
        settleChoice();
        if (item == null) { current = null; generation++; return; }
        current = item;
        final int asked = ++generation;
        decided = immediate(item);
        set(decided);
        work.execute(() -> {
            Answer answer = source.resolve(item);
            if (answer == null || stale(asked)) return;
            float rate = LocalSpeedMigration.settle(item, answer, source, local, () -> chosenIn == asked, migrationStopped);
            // Checked again: the listener may have chosen while the migration posted.
            if (stale(asked)) return;
            if (!item.key.isEmpty()) cache.put(item.key, rate);
            main.execute(() -> {
                if (stale(asked)) return;
                decided = rate;
                set(rate);
            });
        });
    }

    /** Home's answer for generation {@code asked} no longer applies: another item plays, or the listener chose. */
    private boolean stale(int asked) { return asked != generation || chosenIn == asked; }

    /** What applies before home answers: home's last rate for the collection, else this phone's memory. */
    private float immediate(Item item) {
        Float cached = item.key.isEmpty() ? null : cache.get(item.key);
        if (cached != null) return LongForm.clampSpeed(cached);
        return item.video ? LongForm.speedForVideo(item.key, local) : LongForm.speedFor(item.longForm, item.key, local);
    }

    /**
     * The player's speed changed. Not this policy's own change, and still what the player plays at:
     * the listener chose it. Music stays at the decided speed whoever asks. A choice is posted once
     * the speed has rested {@link #QUIET_MS}, or at {@link #settleChoice}.
     */
    void onSpeedChanged(float s) {
        if (applying || Math.abs(s - applied) < 0.001f) return;
        // Media3 tells listeners later: a value the player has already left is not a choice.
        if (Math.abs(s - speed.current()) >= 0.001f) return;
        final Item item = current;
        if (item != null && !item.longForm && !item.video) {
            set(decided); // Music is not sped up.
            return;
        }
        applied = s;
        decided = s;
        chosenIn = generation;
        if (item == null) return;
        final Choice choice = new Choice(item, s, ++choiceSeq);
        pending = choice;
        newestChoice = choice.seq;
        newestChoiceItem = item;
        delay.after(QUIET_MS, () -> { if (pending == choice) settleChoice(); });
    }

    /** Posts the choice waiting for the quiet period now (the speed sheet closed, the item ended). Main thread. */
    void settleChoice() {
        final Choice choice = pending;
        if (choice == null) return;
        pending = null;
        work.execute(() -> {
            // A newer choice for the same item is on its way: this one is no longer what the listener wants.
            if (choice.seq != newestChoice && choice.item.same(newestChoiceItem)) return;
            record(choice.item, choice.rate, source, cache, local);
        });
    }

    /**
     * A speed the listener chose for {@code item}'s collection: posted to home; kept on this phone
     * (as before the layer) only when home did not save it. Off the main thread.
     */
    static Saved record(Item item, float rate, SettingsSource source, Cache cache, Local local) {
        float s = LongForm.clampSpeed(rate);
        Saved saved = source.choose(item, "collection", s);
        if (saved.saved()) {
            if (!item.key.isEmpty()) cache.put(item.key, s);
        } else {
            // Home's last answer for this collection is no longer what the listener wants.
            if (!item.key.isEmpty()) cache.remove(item.key);
            if (item.video) LongForm.rememberVideo(item.key, s, local);
            else if (item.longForm) LongForm.remember(item.key, s, local);
        }
        return saved;
    }

    private void set(float want) {
        // What the player plays at now is this policy's, set or already there: hearing it back is not a choice.
        applied = want;
        if (Math.abs(speed.current() - want) < 0.001f) return;
        applying = true;
        try { speed.set(want); } finally { applying = false; }
    }
}
