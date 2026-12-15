package dev.daysidestation.dayside.cap.mediaservice.shell;

import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;

/**
 * Hands the speeds this phone remembered before home's playback settings layer to home, one
 * collection at a time as it is played, then forgets them here (no shims: once every key is gone,
 * nothing of the old store is left). Pure; runs on ContextSpeed's io thread with home's answer.
 *
 * <ul>
 * <li>A collection's speed ("speed:" + its key, built as LongForm.speedKey builds it, "video:"
 *     before it for a video) is posted as that collection's choice when home remembers none for
 *     this person (its rate came from a default, not a memory), applied, and removed once home saved it.
 *     When home already remembers one, the key is left alone and home's speed applies.</li>
 * <li>The old long-form default ({@link LongForm#DEFAULT_KEY}) is posted once, with the first
 *     spoken audio item, as the person's spoken class default ("for all lectures"), and removed
 *     once home saved it. A default of 1x says nothing and is removed without a post.</li>
 * </ul>
 * A key home did not save (no person for this phone, no answer) stays, and still applies. Nothing
 * is posted when the listener chose a speed during the item (their choice is the one home should
 * keep), and once home answers "no-person" nothing more is posted for the life of the process:
 * every play would be refused the same way.
 */
final class LocalSpeedMigration {
    private LocalSpeedMigration() { }

    /** Set when home said this phone is no one; the session's ContextSpeed shares it for the process. */
    static final AtomicBoolean PROCESS_STOPPED = new AtomicBoolean();

    static final String SPOKEN = "spoken";

    /** Rate sources that are this person's own memory at home (playback-quality.md, resolution order). */
    static boolean homeRemembers(String rateSource) {
        return "explicit".equals(rateSource) || "remembered".equals(rateSource) || "rememberedDefault".equals(rateSource);
    }

    /** The person's own class default at home: the old long-form default must not overwrite it. */
    static boolean homeHasClassDefault(String rateSource) {
        return homeRemembers(rateSource) || "personClass".equals(rateSource);
    }

    /**
     * The rate {@code item} plays at given home's answer, after handing over what this phone
     * remembered for it. {@code chosen} says the listener chose a speed during this item;
     * {@code stopped} is set here when home answers "no-person".
     */
    static float settle(ContextSpeed.Item item, ContextSpeed.Answer answer, ContextSpeed.SettingsSource home, ContextSpeed.Local local,
                        BooleanSupplier chosen, AtomicBoolean stopped) {
        float rate = answer.rate;
        boolean collectionMigrated = false;
        String key = "speed:" + item.key;
        if (!item.key.isEmpty() && !homeRemembers(answer.rateSource) && local.has(key)) {
            float v = LongForm.clampSpeed(local.get(key, 1f));
            if (post(item, "collection", v, home, chosen, stopped)) local.remove(key);
            rate = v;
            collectionMigrated = true;
        }
        if (!item.video && SPOKEN.equals(answer.contentClass) && !homeHasClassDefault(answer.rateSource)
                && local.has(LongForm.DEFAULT_KEY)) {
            float d = LongForm.clampSpeed(local.get(LongForm.DEFAULT_KEY, 1f));
            if (Math.abs(d - 1f) < 0.001f) {
                local.remove(LongForm.DEFAULT_KEY);
            } else {
                if (post(item, "class", d, home, chosen, stopped)) local.remove(LongForm.DEFAULT_KEY);
                // Home had only its built-in 1x: the old default is what this phone played a new collection at.
                if (!collectionMigrated && "class".equals(answer.rateSource)) rate = d;
            }
        }
        return rate;
    }

    /** Posts one remembered speed; true when home saved it. Nothing is posted after a choice, or once home said no-person. */
    private static boolean post(ContextSpeed.Item item, String scope, float rate, ContextSpeed.SettingsSource home,
                                BooleanSupplier chosen, AtomicBoolean stopped) {
        if (stopped.get() || chosen.getAsBoolean()) return false;
        ContextSpeed.Saved saved = home.choose(item, scope, rate);
        if (saved.noPerson()) stopped.set(true);
        return saved.saved();
    }
}
