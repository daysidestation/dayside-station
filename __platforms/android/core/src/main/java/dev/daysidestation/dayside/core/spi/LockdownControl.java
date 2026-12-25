package dev.daysidestation.dayside.core.spi;

/** Provided by `lockdown`. */
public interface LockdownControl {
    boolean locked();

    /** Package in front per the last fresh sample, or null when unknown. */
    String front();

    /** The lock is on and the app in front is one it does not allow. Also true over a dark display. */
    default boolean frontNotAllowed() { return false; }

    /** Class of the resumed activity per the last fresh sample, or null when unknown. */
    String frontActivity();

    /** The last package seen in front other than the kiosk, or null. */
    String lastAway();

    /** Allow a package until it has been in front and left again. */
    void allowWhileInFront(String packageName);

    /**
     * As above, for one activity of the package (a full class name), or the whole
     * package when activity is null. A launch that an activity-level allow rule let
     * through passes its activity, so nothing else of that package is exempt with it.
     */
    void allowWhileInFront(String packageName, String activity);

    /** Allow a rule (AllowRules syntax) for a limited time. Capped at one hour. */
    void allowFor(String rule, long durationMs);

    /** End every timed exemption granted for exactly this rule, before its time is up. Unknown rules are ignored. */
    void revoke(String rule);

    /** Bring the kiosk to the front and wait up to waitMs. True when the kiosk Activity is resumed. */
    boolean recall(long waitMs);
}
