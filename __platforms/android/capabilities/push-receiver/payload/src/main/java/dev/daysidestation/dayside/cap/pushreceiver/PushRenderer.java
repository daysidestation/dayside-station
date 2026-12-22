package dev.daysidestation.dayside.cap.pushreceiver;

import org.json.JSONObject;

/**
 * Shows a household push on this device. Behind an interface so the link runs in JVM
 * tests. How loud it is (passive, heads-up, wake, full-screen, a vibration) is decided by
 * AttentionRenderer; the Android one is AndroidPushRenderer.
 */
interface PushRenderer {
    /** What was shown, for the ack. {@code shown} false: nothing appeared, and the push is not acked. */
    final class Result {
        final boolean shown;
        final String rendered;
        final String requested;
        final String reason;

        Result(boolean shown, String rendered, String requested, String reason) {
            this.shown = shown;
            this.rendered = rendered;
            this.requested = requested;
            this.reason = reason;
        }

        static Result notShown(String requested, String reason) { return new Result(false, "none", requested, reason); }
    }

    Result post(JSONObject notification);

    /** Removes the notification with this id, if shown. */
    void cancel(String id);

    /** Removes every notification shown under this tag. */
    void dismiss(String tag);

    /** Replaces the card under this tag with a short line saying how a press on it ended (no buttons). */
    void outcome(String tag, String notificationId, String text);

    /** Shows the card under this tag again as it was last posted, without alerting (an inline reply that was not sent). */
    void restore(String tag);
}
