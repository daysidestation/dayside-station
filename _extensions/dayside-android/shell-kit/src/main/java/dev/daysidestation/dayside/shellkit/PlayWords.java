package dev.daysidestation.dayside.shellkit;

import java.util.Locale;

/**
 * The words of a split play button's action (PlayButton, SplitPlayButton): the headline of what plays next
 * ("Resume 12", "Play", "Shuffle How to Talk to Kids"), the time left, the speed, and what TalkBack reads.
 * Detail pages build them from an item (ItemPage.Words extends this); the tag admin builds a plain "Play".
 * Pure.
 */
public class PlayWords {
    /** The type sizes the play button sets (sp): the secondary line and the meta line. */
    public static final int SECONDARY_SP = 15, META_SP = 13;
    public static final float MIN_SPEED = 0.5f, MAX_SPEED = 3f;

    public final String head, time, timeShort, speed, spoken;
    /** The action with what it plays when there is room ("Resume 12"); the head when there is no more to say. */
    public String headLong;
    /** Longer still, with the episode's own title ("Resume E3 · Forest Cabin Fireplace"); null when there is none. */
    public String headTitled;

    public PlayWords(String head, String time, String timeShort, String speed, String spoken) {
        this.head = head;
        this.headLong = head;
        this.time = time == null ? "" : time;
        this.timeShort = timeShort == null ? "" : timeShort;
        this.speed = speed == null ? "" : speed;
        this.spoken = spoken;
    }

    /** A bare action with no time or speed: "Play". */
    public static PlayWords of(String head) { return new PlayWords(head, "", "", "", head); }

    /** Shuffle as the headline: "Shuffle How to Talk to Kids" (a show, a numbered season, a playlist; never a course). */
    public static PlayWords shuffle(String title) {
        String name = title == null ? "" : title.trim();
        return new PlayWords("Shuffle " + name, "", "", "", "Shuffle " + name);
    }

    /** "2×", "1.25×"; "" for 1× or an unknown rate. */
    public static String speedNote(float rate) {
        if (!(rate > 0) || Math.abs(rate - 1f) < 0.001f) return "";
        return speedLabel(rate);
    }

    /** "at 2 times", "at 1.25 times"; "" for 1× or an unknown rate. */
    public static String spokenSpeed(float rate) {
        String note = speedNote(rate);
        return note.isEmpty() ? "" : "at " + note.substring(0, note.length() - 1) + " times";
    }

    /** "Resume episode 12, 5 minutes left": the parts there are (the speed and the target are PlayButton's). */
    public static String said(String head, String time, float rate) {
        StringBuilder out = new StringBuilder(head);
        if (time != null && !time.isEmpty()) out.append(", ").append(time);
        return out.toString();
    }

    /** A speed held to the range and to 0.05 steps. */
    public static float clampSpeed(float s) {
        if (Float.isNaN(s) || s <= 0) return 1f;
        float c = Math.max(MIN_SPEED, Math.min(MAX_SPEED, s));
        return Math.round(c * 20f) / 20f;
    }

    /** "1×", "1.2×", "1.25×". */
    public static String speedLabel(float s) {
        String n = String.format(Locale.US, "%.2f", clampSpeed(s));
        while (n.contains(".") && (n.endsWith("0") || n.endsWith("."))) n = n.substring(0, n.length() - 1);
        return n + "×";
    }
}
