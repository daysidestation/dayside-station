package dev.daysidestation.dayside.cap.pushreceiver;

import java.util.Locale;

/**
 * Which Android notification channel a push uses. Pure.
 *
 * Each family (the producer's presentation.channel, slugged; "general" without one) is a
 * channel group, so the owner can turn a whole family off in Settings (push-standard rule
 * 4). Inside it, a channel per tier, made the first time a push needs it:
 *
 *   low         passive pushes: in the tray, no sound
 *   alert       heads-up and louder, the default sound
 *   alert-mute  heads-up and louder, no sound (sound: none)
 *   alarm       heads-up and louder, the alarm sound (sound: alarm)
 *
 * Channel ids are push-&lt;family&gt;-&lt;tier&gt;; the group id is push-&lt;family&gt;. No channel
 * vibrates on its own: the renderer plays the catalog pattern itself.
 */
final class ChannelPlan {
    static final String DEFAULT_FAMILY = "general";
    private static final int MAX_FAMILY = 32;

    enum Tier {
        LOW("low", "Low priority"),
        ALERT("alert", "Alerts"),
        ALERT_MUTE("alert-mute", "Alerts without sound"),
        ALARM("alarm", "Alarms");

        final String id;
        final String label;

        Tier(String id, String label) {
            this.id = id;
            this.label = label;
        }

        boolean high() { return this != LOW; }
    }

    private ChannelPlan() { }

    static Tier tier(String level, String sound) {
        if (Attention.PASSIVE.equals(level)) return Tier.LOW;
        if ("none".equals(sound)) return Tier.ALERT_MUTE;
        if ("alarm".equals(sound)) return Tier.ALARM;
        return Tier.ALERT;
    }

    /** "DoNow approvals" → "donow-approvals"; nothing usable → "general". */
    static String family(String channel) {
        if (channel == null) return DEFAULT_FAMILY;
        String slug = channel.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "-").replaceAll("^-+|-+$", "");
        if (slug.length() > MAX_FAMILY) slug = slug.substring(0, MAX_FAMILY).replaceAll("-+$", "");
        return slug.isEmpty() || "null".equals(slug) ? DEFAULT_FAMILY : slug;
    }

    /**
     * The family's name in Settings, in sentence case: the producer's own words, or "General". A
     * family sent as a bare id ("approvals", "household-alerts") reads "Approvals", "Household
     * alerts"; words with the producer's own capitals ("DoNow approvals") are kept as written.
     */
    static String familyLabel(String channel) {
        String f = family(channel);
        if (DEFAULT_FAMILY.equals(f) || channel == null) return "General";
        String trimmed = channel.trim();
        if (trimmed.equals(trimmed.toLowerCase(Locale.ROOT))) trimmed = trimmed.replaceAll("[-_\\s]+", " ").trim();
        if (trimmed.length() > 40) trimmed = trimmed.substring(0, 40).trim();
        return trimmed.substring(0, 1).toUpperCase(Locale.ROOT) + trimmed.substring(1);
    }

    /**
     * The name an existing push group should have, or null when it already reads right (or is not a
     * push group). Groups made before familyLabel was sentence-cased carry the raw id ("approvals");
     * creating a group again with the same id renames it, so this runs on every start.
     */
    static String renamed(String groupId, String currentName) {
        if (groupId == null || !groupId.startsWith("push-")) return null;
        String want = familyLabel(currentName == null || currentName.trim().isEmpty() ? groupId.substring(5) : currentName);
        return want.equals(currentName) ? null : want;
    }

    static String groupId(String family) {
        return "push-" + family;
    }

    static String channelId(String family, Tier tier) {
        return "push-" + family + "-" + tier.id;
    }
}
