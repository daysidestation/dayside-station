package dev.daysidestation.dayside.cap.pushreceiver;

import org.json.JSONObject;

import java.util.Arrays;
import java.util.List;

/**
 * What a push asks for (the wire's {@code attention} block, NotificationAttention on the
 * backend): a level, a catalog vibration, a sound, how long a full-screen view stays, and
 * whether it is critical. Pure. A push without a usable block asks for what its importance
 * implies, as the backend does: heads-up for high importance or a high or critical urgency,
 * else passive. An unknown vibration or sound reads as none and default.
 *
 * {@code approval} is the push's category, not part of the block: an approval card is
 * never lowered to save battery (AttentionRenderer).
 */
final class Attention {
    static final String PASSIVE = "passive";
    static final String HEADS_UP = "heads-up";
    static final String WAKE = "wake";
    static final String FULL_SCREEN = "full-screen";
    /** Softest first: a level's index is how loud it is. */
    static final List<String> LEVELS = Arrays.asList(PASSIVE, HEADS_UP, WAKE, FULL_SCREEN);
    static final List<String> SOUNDS = Arrays.asList("default", "none", "alarm");
    static final int MAX_TIMEOUT_SEC = 3600;

    final String level;
    final String vibration;
    final String sound;
    final int timeoutSec;
    final boolean critical;
    final boolean approval;

    Attention(String level, String vibration, String sound, int timeoutSec, boolean critical, boolean approval) {
        this.level = LEVELS.contains(level) ? level : PASSIVE;
        this.vibration = VibrationCatalog.has(vibration) ? vibration : VibrationCatalog.NONE;
        this.sound = SOUNDS.contains(sound) ? sound : "default";
        this.timeoutSec = Math.max(0, Math.min(MAX_TIMEOUT_SEC, timeoutSec));
        this.critical = critical;
        this.approval = approval;
    }

    static Attention of(JSONObject notification) {
        JSONObject a = notification == null ? null : notification.optJSONObject("attention");
        String implied = implied(notification);
        boolean approval = notification != null && ApprovalPrompt.CATEGORY.equals(notification.optString("category"));
        if (a == null) return new Attention(implied, VibrationCatalog.NONE, "default", 0, false, approval);
        String level = a.optString("level", "");
        return new Attention(LEVELS.contains(level) ? level : implied, a.optString("vibration", VibrationCatalog.NONE),
                a.optString("sound", "default"), a.optInt("timeoutSec", 0), a.optBoolean("critical", false), approval);
    }

    /** The level a push with no attention block asks for. */
    static String implied(JSONObject notification) {
        JSONObject p = notification == null ? null : notification.optJSONObject("presentation");
        String importance = p == null ? "default" : p.optString("importance", "default");
        String urgency = notification == null ? "" : notification.optString("urgency", "");
        boolean loud = "high".equals(importance) || "high".equals(urgency) || "critical".equals(urgency);
        return loud ? HEADS_UP : PASSIVE;
    }

    /** How loud a level is: its place in LEVELS, or -1 for an unknown one. */
    static int rank(String level) {
        return LEVELS.indexOf(level);
    }
}
