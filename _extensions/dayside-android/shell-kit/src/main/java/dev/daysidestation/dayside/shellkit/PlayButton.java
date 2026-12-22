package dev.daysidestation.dayside.shellkit;

import java.util.ArrayList;
import java.util.List;

/**
 * The detail pages' split play button (show, season and episode pages), as words: one pill in two parts
 * that says WHAT plays, HOW and WHERE before it is pressed. The left part is the action: the headline
 * names what plays next ("Resume 12", "Play 13", "Shuffle How to Talk to Kids"), and in 13 sp the time
 * and the indicators of what is not the default ("5 min left · 2× · Audio"); a tap plays exactly that, a
 * hold opens HOW (shuffle, speed, quality). The right part is the target chip (an icon, "This phone" or
 * "Office", ▾): WHERE, its tap the device picker. Pure: where it plays, what fits, what TalkBack reads.
 *
 * <p>Where it plays ({@link #resolve}): a Browse scoped to a screen plays there; else the target picked
 * on this page; else the screen the phone is controlling now (the remote session the mini player
 * shows); else the last target picked on a chip, if that screen is not known to be off; else this
 * phone. A screen known to be off is passed over, and the chip says so ("Office Screen is off").
 */
public final class PlayButton {
    public static final String PHONE = TargetPicker.LOCAL;
    public static final String PHONE_NAME = "This phone";

    private static final String DOT = " · ";

    // ── the measures (dp): the left part, the divider, the chip ──

    /** The left part: its start padding, the glyph, the glyph's gap, the gap before the detail, its end padding. */
    public static final int PAD_DP = 16, GLYPH_DP = 20, GLYPH_GAP_DP = 8, DETAIL_GAP_DP = 8, END_PAD_DP = 12;
    /** The chip: the divider (1 dp of 20 % ink), its padding, the icon and its gap, the ▾. */
    public static final int DIVIDER_DP = 1, CHIP_PAD_DP = 10, ICON_DP = 18, ICON_GAP_DP = 4, CARET_DP = 16;
    /** The chip never goes below a touch target. */
    public static final int CHIP_MIN_DP = 48;
    /** ⋮ (HOW) between the action and the chip: 48 dp and its 1 dp divider, always there. */
    public static final int MORE_DP = 48;

    private PlayButton() { }

    /** What is known of a screen: answering, off (or not on), or not known (no fresh answer). */
    public enum Reach { ON, OFF, UNKNOWN }

    /** A candidate target: an id ("" for none), its name, its short name ("" for none), and what is known of it. */
    public static final class Candidate {
        public final String id, name, shortName, preposition;
        public final Reach reach;

        public Candidate(String id, String name, Reach reach) { this(id, name, "", reach); }

        public Candidate(String id, String name, String shortName, Reach reach) { this(id, name, shortName, "", reach); }

        /**
         * {@code shortName}: devices.yml {@code short_name} as the screens list carries it ("Piano"), or "";
         * {@code preposition}: devices.yml {@code preposition} ("in" / "on"), or "" (said "on").
         */
        public Candidate(String id, String name, String shortName, String preposition, Reach reach) {
            this.id = id == null ? "" : id;
            this.name = name == null || name.trim().isEmpty() ? this.id : name.trim();
            this.shortName = shortName == null ? "" : shortName.trim();
            this.preposition = preposition == null ? "" : preposition.trim();
            this.reach = reach == null ? Reach.UNKNOWN : reach;
        }

        public static Candidate none() { return new Candidate("", "", Reach.UNKNOWN); }
    }

    /** Where the button plays: the target, its name, its short name ("" for none), and why a screen was passed over ("" for none). */
    public static final class Target {
        public final String id, name, shortName, preposition, notice;

        public Target(String id, String name, String notice) { this(id, name, "", notice); }

        public Target(String id, String name, String shortName, String notice) { this(id, name, shortName, "", notice); }

        public Target(String id, String name, String shortName, String preposition, String notice) {
            this.id = id;
            this.name = name;
            this.shortName = shortName == null ? "" : shortName;
            this.preposition = preposition == null ? "" : preposition;
            this.notice = notice == null ? "" : notice;
        }

        public boolean phone() { return PHONE.equals(id); }

        /** "on this phone", "in office", "on piano" (PlaceLabel). */
        public String place() {
            return phone() ? "on this phone" : PlaceLabel.inSentence(name, shortName, preposition);
        }
    }

    public static final long PICK_HOLDS_MS = 4 * 60 * 60_000L;

    /**
     * Whether the last pick stands over the screen the phone controls: it was made while the phone
     * controlled that same screen ({@code pickedOver}), so the person chose to play elsewhere, and
     * the next page must not go back to it. A screen controlled since then is the newer choice.
     */
    public static boolean pickHolds(String pickedOver, long pickedAt, String controlling, long now) {
        return pickedOver != null && !pickedOver.isEmpty() && pickedOver.equals(controlling)
                && now >= pickedAt && now - pickedAt < PICK_HOLDS_MS;
    }

    /**
     * @param scoped     a Browse opened for one screen (its target, kept as it was: never passed over)
     * @param picked     picked on this page's chip
     * @param controlling the screen the phone controls now (the mini player's remote session)
     * @param remembered the last pick on any chip (the app's prefs); the caller puts it before
     *                   {@code controlling} when {@link #pickHolds}
     */
    public static Target resolve(Candidate scoped, Candidate picked, Candidate controlling, Candidate remembered) {
        if (scoped != null && !scoped.id.isEmpty()) return new Target(scoped.id, scoped.name, scoped.shortName, scoped.preposition, "");
        String notice = "";
        for (Candidate c : new Candidate[] { picked, controlling, remembered }) {
            if (c == null || c.id.isEmpty()) continue;
            if (PHONE.equals(c.id)) return new Target(PHONE, PHONE_NAME, notice);
            if (c.reach == Reach.OFF) {
                if (notice.isEmpty()) notice = off(c.name);
                continue;
            }
            return new Target(c.id, c.name, c.shortName, c.preposition, notice);
        }
        return new Target(PHONE, PHONE_NAME, notice);
    }

    /**
     * The pick a page opened from a Continue card starts with (phone 369): the device the item was left on
     * ({@code id} a screen's target id), else this phone ("" or {@link #PHONE}). It is the page's own pick,
     * so it goes ahead of the controlled screen and the remembered one; the chip can change it.
     */
    public static Candidate armedPick(String id, String name, String shortName, String preposition) {
        if (id == null || id.isEmpty() || PHONE.equals(id)) return new Candidate(PHONE, PHONE_NAME, Reach.ON);
        return new Candidate(id, name, shortName, preposition, Reach.UNKNOWN);
    }

    /**
     * What the armed button plays on this phone (phone 377): the resume point in the page's list
     * ({@code p:<part>|<list>}), so the list is queued from it on and not the part alone. A container, a part already
     * in a list, or a page that is no list ({@code parentMediaId} not c:) plays as it is.
     */
    public static String armedPlayId(String armId, String parentMediaId) {
        String id = armId == null ? "" : armId;
        String parent = parentMediaId == null ? "" : parentMediaId;
        if (!id.startsWith("p:") || id.indexOf('|') >= 0 || !parent.startsWith("c:") || parent.length() <= 2) return id;
        String list = parent.substring(2);
        return list.equals(id.substring(2)) ? id : id + "|" + list;
    }

    /** The armed button's words: "Resume 70" with room, "Resume" without; the time "1 min left", "1 min" short. */
    public static PlayWords armedWords(String head, String time) {
        String h = head == null || head.trim().isEmpty() ? "Resume" : head.trim();
        String t = time == null ? "" : time;
        String shortTime = t.endsWith(" left") ? t.substring(0, t.length() - " left".length()) : t;
        PlayWords w = new PlayWords(h.startsWith("Resume") ? "Resume" : h, t, shortTime, "", PlayWords.said(h, t, 1f));
        w.headLong = h;
        return w;
    }

    /** "Office Screen is off". */
    public static String off(String name) { return name + " is off"; }

    /** At the tap, the screen did not answer: this phone plays, and says why ("Office Screen is off · playing here"). */
    public static String offAtTap(String name, boolean unreachable) {
        return name + (unreachable ? " can't be reached" : " is off") + DOT + "playing here";
    }

    // ── the chip's words ──

    /**
     * A screen's short name: its configured one (devices.yml {@code short_name}: "Piano" for "Piano
     * Tablet") when it has one, else {@link #shortName(String)}'s guess.
     */
    public static String shortName(String name, String configured) {
        String c = configured == null ? "" : configured.trim();
        return c.isEmpty() ? shortName(name) : c;
    }

    /** The guess at a short name: "Office Screen" → "Office", "Living Room TV" → "Living Room"; the name if nothing is left. */
    public static String shortName(String name) {
        return PlaceLabel.guessShort(name);
    }

    /** The chip's names, longest first, down to none (the icon alone): "This phone", "Phone", "". */
    public static String[] chipNames(Target t) {
        if (t.phone()) return new String[] { PHONE_NAME, "Phone", "" };
        return new String[] { shortName(t.name, t.shortName), "" };
    }

    /** A quality as an indicator: "Audio", "480p"; "" for Auto. */
    public static String qualityWord(String quality) {
        String q = PlayQuality.id(quality);
        if (q == null || PlayQuality.AUTO.equals(q)) return "";
        return PlayQuality.AUDIO.equals(q) ? "Audio" : q + "p";
    }

    /** HOW it plays, only where it is not the default: "2× · Audio"; "" at 1× and Auto (shuffle is the headline's). */
    public static String indicators(float rate, String quality) {
        StringBuilder out = new StringBuilder(PlayWords.speedNote(rate));
        String q = qualityWord(quality);
        if (!q.isEmpty()) out.append(out.length() > 0 ? DOT : "").append(q);
        return out.toString();
    }

    /** What TalkBack reads for the chip: "Playing in office. Change device" (PlaceLabel). */
    public static String chipSpoken(Target t) {
        return "Playing " + t.place() + ". Change device";
    }

    /** What TalkBack reads for the action: "Resume episode 12, 5 minutes left, at 2 times, Audio only, in office". */
    public static String actionSpoken(PlayWords w, Target t, float rate, String quality) {
        StringBuilder out = new StringBuilder(w.spoken);
        String speed = PlayWords.spokenSpeed(rate);
        if (!speed.isEmpty()) out.append(", ").append(speed);
        String q = PlayQuality.id(quality);
        if (q != null && !PlayQuality.AUTO.equals(q)) out.append(", ").append(PlayQuality.label(q));
        if (t != null) out.append(", ").append(t.place());
        return out.toString();
    }

    /** The parts of the button and what a touch on each opens: the action plays, its hold is HOW, the chip is WHERE. */
    public enum Part { ACTION, MORE, CHIP }

    public enum Does { PLAY, HOW, WHERE }

    public static Does touch(Part part, boolean hold) {
        if (part == Part.CHIP) return Does.WHERE;
        if (part == Part.MORE) return Does.HOW;
        return hold ? Does.HOW : Does.PLAY;
    }


    /** What TalkBack reads for ⋮: "Playback options: 2 times speed, Audio only" or "Playback options: default". */
    public static String howSpoken(float rate, String quality, boolean shuffle) {
        StringBuilder out = new StringBuilder();
        if (shuffle) out.append("shuffle");
        String speed = PlayWords.speedNote(rate);
        if (!speed.isEmpty()) out.append(out.length() > 0 ? ", " : "").append(speed, 0, speed.length() - 1).append(" times speed");
        String q = PlayQuality.id(quality);
        if (q != null && !PlayQuality.AUTO.equals(q)) out.append(out.length() > 0 ? ", " : "").append(PlayQuality.label(q));
        return "Playback options: " + (out.length() == 0 ? "default" : out.toString());
    }

    // ── what fits ──

    /** The widths of the words as drawn (the action at 15 sp bold, the detail at 13 sp, the chip's name). */
    public interface Measure {
        float head(String s);
        float detail(String s);
        float chip(String s);
    }

    /** What the button shows: the headline ("Resume 12", "Resume"), the detail ("5 min left · 2× · Audio") and the chip's name (null: no chip). */
    public static final class Fit {
        public final String head, detail, chip;

        public Fit(String head, String detail, String chip) {
            this.head = head;
            this.detail = detail;
            this.chip = chip;
        }
    }

    /** "5 min left · 2× · Audio": the parts there are. */
    public static String detail(String time, String indicators) {
        StringBuilder out = new StringBuilder();
        if (time != null && !time.isEmpty()) out.append(time);
        if (indicators != null && !indicators.isEmpty()) out.append(out.length() > 0 ? DOT : "").append(indicators);
        return out.toString();
    }

    /** The fixed parts of the left part, and of the chip with a name ({@code named}) or without. */
    public static float leftFixed(float dp) { return dp * (PAD_DP + GLYPH_DP + GLYPH_GAP_DP + END_PAD_DP + DIVIDER_DP + MORE_DP); }

    public static float chipFixed(float dp, boolean named) {
        float w = dp * (DIVIDER_DP + 2 * CHIP_PAD_DP + ICON_DP + CARET_DP + (named ? ICON_GAP_DP : 0));
        return Math.max(w, dp * CHIP_MIN_DP);
    }

    /**
     * What fits on one line in {@code pillWidth} (pixels at {@code dp} pixels a dp). Shrinks in this order,
     * never wrapping: "left" leaves the time ("5 min left" → "5 min"), the time goes, the headline's title
     * part goes ("Resume How to Talk to Kids · 12" → "Resume 12"), then the chip's name shortens and goes
     * to its icon. The indicators ({@code indicators}: "2× · Audio") never go. Past that the headline is
     * cut where it is drawn. {@code chip} null: no chip (Open player).
     */
    public static Fit fit(PlayWords w, String indicators, String[] chip, float pillWidth, float dp, Measure m) {
        // The head's rungs, longest first (phone 387: "Resume E2 · Log Fireplace" → "Resume E2" → "Resume"); on each
        // rung the time shortens and goes before the head steps down, so no rung is skipped for a time.
        List<String> heads = new ArrayList<>();
        for (String h : new String[] { w.headTitled, w.headLong, w.head }) if (h != null && !h.isEmpty() && !heads.contains(h)) heads.add(h);
        List<String[]> rungs = new ArrayList<>();
        for (String h : heads) {
            boolean last = h.equals(w.head) && heads.size() > 1;
            if (!last || heads.size() == 1) {
                rungs.add(new String[] { h, detail(w.time, indicators) });
                rungs.add(new String[] { h, detail(w.timeShort, indicators) });
            }
            rungs.add(new String[] { h, detail("", indicators) });
        }
        String[][] lefts = rungs.toArray(new String[0][]);
        String[] names = chip == null ? new String[] { null } : chip;
        for (String[] l : lefts) {
            if (fits(m.head(l[0]), l[1], names[0], pillWidth, dp, m)) return new Fit(l[0], l[1], names[0]);
        }
        String least = detail("", indicators);
        for (int c = 1; c < names.length; c++) {
            if (fits(m.head(w.head), least, names[c], pillWidth, dp, m)) return new Fit(w.head, least, names[c]);
        }
        return new Fit(w.head, least, names[names.length - 1]);
    }

    private static boolean fits(float head, String detail, String chip, float pillWidth, float dp, Measure m) {
        float used = leftFixed(dp) + head;
        if (detail != null && !detail.isEmpty()) used += dp * DETAIL_GAP_DP + m.detail(detail);
        if (chip != null) used += chipFixed(dp, !chip.isEmpty()) + (chip.isEmpty() ? 0 : m.chip(chip));
        return used <= pillWidth;
    }
}
