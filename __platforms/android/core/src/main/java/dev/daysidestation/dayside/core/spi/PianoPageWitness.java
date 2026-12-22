package dev.daysidestation.dayside.core.spi;

/**
 * Whether the piano page is listening, for the piano doctor's last layer. Offered by
 * the kiosk window.
 */
public interface PianoPageWitness {
    /** The page as the doctor sees it. */
    final class State {
        /** The piano page is in front and on screen. When false, nothing below is judged. */
        public final boolean visible;
        public final boolean subscribed;
        /** Since the page last took from the bridge (a status poll or a frame read); -1 when never. */
        public final long lastTakenAgoMs;

        public State(boolean visible, boolean subscribed, long lastTakenAgoMs) {
            this.visible = visible;
            this.subscribed = subscribed;
            this.lastTakenAgoMs = lastTakenAgoMs;
        }
    }

    State state();

    /** Drop the page's subscription; its next status poll subscribes again. */
    boolean resubscribe();

    /** Reload the page. */
    boolean reload();
}
