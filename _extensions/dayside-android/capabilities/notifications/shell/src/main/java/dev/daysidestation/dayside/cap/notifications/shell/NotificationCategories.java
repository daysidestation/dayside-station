package dev.daysidestation.dayside.cap.notifications.shell;

/**
 * The words of the notification categories on This device: how loud a category is, the group it
 * reads under, and what it is for when the category itself carries no description. Pure.
 */
final class NotificationCategories {
    private NotificationCategories() { }

    /** "Connected to home": the push link's own notice (PushLinkService.CHANNEL). */
    static final String PUSH_LINK = "dayside_push_link_2";
    /** Downloads: the keep and undo notices, and the running download's own card. */
    static final String DOWNLOADS = "dayside_downloads";

    /**
     * Android's importance as what the person sees and hears (NotificationManager.IMPORTANCE_*).
     * Never "Silent": a low category still shows in the shade, and the word read as hidden.
     */
    static String level(int importance) {
        if (importance <= 0) return "Off";
        if (importance == 1) return "In the list only";
        if (importance == 2) return "Shown, no sound";
        if (importance == 3) return "Shown with sound";
        return "Pops up with sound";
    }

    /** When a running service's own notice shows; "" for a category the person switches. */
    static String shownWhile(String id) {
        if (id == null) return "";
        switch (id) {
            case "dayside_recording": return "Shown while recording";
            case "default_channel_id": return "Shown while playing";
            case "dayside_play_start": return "Shown while a play starts";
            case "dayside_service": return "Shown while running in the background";
            case "dayside_downloads_running": return "Shown while downloading";
            default: return "";
        }
    }

    /**
     * The one-line state of a category on This device. {@code androidOff}: Android blocks it (the
     * category, its group or the app's notifications); {@code personOn}: the app's own switch.
     */
    static String state(String id, int importance, boolean androidOff, boolean personOn) {
        if (androidOff || importance == 0) return "Off";
        String running = shownWhile(id);
        if (!running.isEmpty()) return running;
        if (!personOn) return "Off";
        if (PUSH_LINK.equals(id)) return "Shown while connected";
        return level(importance);
    }

    /** The household's pushes (push-<family>-<tier>) and its messages in the car; the rest are this phone's own. */
    static boolean household(String id) {
        return id != null && (id.startsWith("push-") || "dayside-car".equals(id));
    }

    /** A channel group's name as it reads before the category's own; "Dayside" (the app's own group) reads as none. */
    static String groupLabel(String groupName) {
        if (groupName == null || groupName.isEmpty() || "Dayside".equals(groupName)) return "";
        return groupName;
    }

    /** What a category is for: its own description, else the app's word for its id. */
    static String purpose(String id, String description) {
        if (description != null && !description.trim().isEmpty()) return description.trim();
        if (id == null) return "";
        switch (id) {
            case "dayside_general": return "Setup notices from the app itself";
            case "dayside_uploads": return "Voice memos and photos sending home";
            case "dayside_downloads": return "When media is kept on this device, or removed";
            case "dayside_downloads_running": return "Shown while media downloads to this device";
            case "dayside_play_start": return "Shown briefly while a play starts on a speaker or screen";
            case "dayside_recording": return "Shown while a voice memo records";
            case "default_channel_id": return "What is playing, with its controls";
            default:
                if (id.endsWith("-alert")) return "Household pushes that ask for attention";
                if (id.endsWith("-low")) return "Household pushes shown quietly";
                return "";
        }
    }

    // ── the two groups, their collapsed header, the row order and the row names ──

    static final String HOUSEHOLD = "Household", THIS_PHONE = "This phone";
    /** The groups, in the order they show. */
    static final String[] GROUPS = { HOUSEHOLD, THIS_PHONE };
    /** The last row of each group: Android's page for its categories. */
    static final String SOUND_ROW = "Sound and vibration";
    /** The app's own setup notices (dayside_general): never "General", a household push family's name. */
    static final String SETUP = "Setup and app notices";

    static String groupOf(String id) { return household(id) ? HOUSEHOLD : THIS_PHONE; }

    /** A row counts as on unless its state reads "Off". */
    static boolean on(String state) { return !"Off".equals(state); }

    /** The collapsed header's summary: "6 on", "4 on · 1 off", "All off"; "" for an empty group. */
    static String summary(int on, int off) {
        if (on <= 0 && off <= 0) return "";
        if (on <= 0) return "All off";
        if (off <= 0) return on + " on";
        return on + " on · " + off + " off";
    }

    /** What TalkBack reads for a group's header: "Household, 6 on, collapsed". */
    static String headerSaid(String name, String summary, boolean open) {
        return name + (summary == null || summary.isEmpty() ? "" : ", " + summary) + (open ? ", expanded" : ", collapsed");
    }

    /** A household push's tier (push-<family>-<tier>): alert, alert-mute, alarm or low; null for any other category. */
    static String tier(String id) {
        if (id == null || !id.startsWith("push-")) return null;
        if (id.endsWith("-alert-mute")) return "alert-mute";
        if (id.endsWith("-alert")) return "alert";
        if (id.endsWith("-alarm")) return "alarm";
        if (id.endsWith("-low")) return "low";
        return null;
    }

    /** A tier as it reads after the family's name, from the tier names Alerts, Alerts without sound, Alarms, Low priority. */
    static String tierWord(String tier) {
        if (tier == null) return "";
        switch (tier) {
            case "alarm": return "alarm";
            case "alert": return "urgent";
            case "alert-mute": return "urgent, no sound";
            case "low": return "low priority";
            default: return "";
        }
    }

    /** Loudest first: alarm, urgent, urgent with no sound, low priority. */
    private static int tierRank(String tier) {
        if (tier == null) return 0;
        switch (tier) {
            case "alarm": return 1;
            case "alert": return 2;
            case "alert-mute": return 3;
            default: return 4;
        }
    }

    /** First letter capitalized, the rest as written. */
    static String capitalized(String s) {
        if (s == null || s.isEmpty()) return "";
        return s.substring(0, 1).toUpperCase(java.util.Locale.ROOT) + s.substring(1);
    }

    /** Sentence case for a name that may be a bare id: "household-alerts" reads "Household alerts"; own capitals are kept. */
    static String sentence(String s) {
        if (s == null) return "";
        String t = s.trim();
        if (t.equals(t.toLowerCase(java.util.Locale.ROOT))) t = t.replaceAll("[-_\\s]+", " ").trim();
        return capitalized(t);
    }

    /**
     * A row's name. A household push family reads as its name alone ("Calendar") when it has one tier,
     * and as "Household alerts — urgent", "Household alerts — low priority" when it has more; the state
     * line says how loud. Any other category is its own name, after its group's where it has one.
     */
    static String rowName(String id, String name, String groupName, boolean familyHasTiers) {
        if ("dayside_general".equals(id)) return SETUP;
        String own = name == null ? "" : name;
        String group = sentence(groupLabel(groupName));
        String tier = tier(id);
        if (tier != null && !group.isEmpty()) return familyHasTiers ? group + " — " + tierWord(tier) : group;
        return group.isEmpty() || group.equals(own) ? own : group + " · " + own;
    }

    /** The rows' order: the switchable first, then the notices a running service shows; within each by family, loudest tier first, then name. */
    static <T> java.util.Comparator<T> rowOrder(java.util.function.Function<T, String> id,
                                                java.util.function.Function<T, String> group,
                                                java.util.function.Function<T, String> name) {
        return (x, y) -> {
            int bySwitch = Boolean.compare(!dev.daysidestation.dayside.shellkit.NotificationChoices.switchable(id.apply(x)),
                    !dev.daysidestation.dayside.shellkit.NotificationChoices.switchable(id.apply(y)));
            if (bySwitch != 0) return bySwitch;
            int byGroup = sentence(groupLabel(group.apply(x))).compareToIgnoreCase(sentence(groupLabel(group.apply(y))));
            if (byGroup != 0) return byGroup;
            int byTier = Integer.compare(tierRank(tier(id.apply(x))), tierRank(tier(id.apply(y))));
            if (byTier != 0) return byTier;
            return String.valueOf(name.apply(x)).compareToIgnoreCase(String.valueOf(name.apply(y)));
        };
    }
}
