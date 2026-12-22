package dev.daysidestation.dayside.core.spi;

/**
 * Provided by `push-receiver`: shows a card on this phone at an attention level, rendered
 * exactly as a household push is (its AttentionRenderer: the device maximum, the
 * full-screen grant, Do Not Disturb), for an answer that arrives with no push behind it,
 * such as a sticker tap's response. In process only; no Android type crosses it. A
 * consumer must cope with the provider being absent and with a card that is not shown
 * (notifications off).
 *
 * A notice is shown on a lock screen, so it names the action, never content.
 */
public interface AttentionNotices {
    final class Notice {
        /** [a-z0-9-]{1,40}; one card per id, a new one replaces it. */
        public String id;
        public String title;
        /** May be null. */
        public String body;
        /** passive, heads-up, wake or full-screen; an unknown level reads as passive. */
        public String attention = "heads-up";
        /** A catalog pattern (none, tick, double, long, car-here, alarm). */
        public String vibration = "none";
        /** The card goes after this many seconds; 0 leaves it. */
        public int timeoutSec;
    }

    /** Shows the notice; true when it appeared. Never throws on a notice it cannot show. */
    boolean show(Notice notice);
}
