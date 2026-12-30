package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.SeriesLine;

import dev.daysidestation.dayside.shellkit.PlayButton;

import dev.daysidestation.dayside.shellkit.PlayWords;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/**
 * A film's or an episode's own page (2026-12-11): one place for its measures and its words, so the
 * activity and its test read the same numbers. Top to bottom, in one 20 dp margin: the app bar
 * (Back, the course muted, ⋮), the artwork full width at its own shape with the resume place along
 * its foot, the title, the episode line (its season a link to the season's page), the facts line,
 * one labelled primary button with Play on… beside it, the description (three lines, More), and
 * "In this course": the episodes around this one, this one marked, then See all. Pure.
 */
final class ItemPage {
    /**
     * A season page's description: the season's own, else its show's (phone 390: Silly Symphony's one season
     * has no summary in Plex, its show has one). {@code show} is the show's about as already kept, or null.
     */
    static String summary(JSONObject about, JSONObject show) {
        String own = about == null ? "" : about.optString("summary", "").trim();
        if (!own.isEmpty() || show == null) return own;
        return show.optString("summary", "").trim();
    }

    private ItemPage() { }

    private static final String DOT = " · ";

    // ── the type scale (sp): nothing on the page uses another size ──

    /** The title: the one primary text, bold. */
    static final int TITLE_SP = 22;
    /** The course in the bar, the episode line, the description, a list row's title, the buttons. */
    static final int SECONDARY_SP = PlayWords.SECONDARY_SP;
    /** The facts line, a list row's length or state, the list's heading. */
    static final int META_SP = PlayWords.META_SP;
    /** The speed note on the primary button, "Now viewing". */
    static final int LABEL_SP = 12;

    /** The type scale, smallest first. */
    static List<Integer> typeScale() {
        List<Integer> s = new ArrayList<>();
        for (int sp : new int[] { LABEL_SP, META_SP, SECONDARY_SP, TITLE_SP }) if (!s.contains(sp)) s.add(sp);
        Collections.sort(s);
        return s;
    }

    // ── space (dp), on the 4 dp grid ──

    /** The one side margin, for every row. */
    static final int MARGIN_DP = 20;
    /** Between rows of one group (the title and its lines). */
    static final int GAP_IN_GROUP_DP = 4;
    /** Between groups (the art, what it is, the actions, the description, the list). */
    static final int GAP_BETWEEN_GROUPS_DP = 16;
    /** Between the primary button and Play on… beside it. */
    static final int GAP_BUTTONS_DP = 8;
    /** From the bar to a poster's top (a full-bleed picture starts at 0). */
    static final int TOP_GAP_DP = 8;
    /** From the description (or the button) to the list under it. */
    static final int LIST_GAP_DP = GAP_BETWEEN_GROUPS_DP;

    /** Every vertical gap between the page's sections: none is over 16 dp. */
    static int[] sectionGapsDp() { return new int[] { TOP_GAP_DP, GAP_IN_GROUP_DP, GAP_BETWEEN_GROUPS_DP, LIST_GAP_DP }; }

    /** A 22 sp title line, a 13 sp facts line, a 15 sp description line, as drawn (the line height, not the size). */
    static final int TITLE_LINE_DP = 28, FACTS_LINE_DP = 18, DESCRIPTION_LINE_DP = 20;
    /** Above and below the description: its two lines and this padding are More's 48 dp target. */
    static final int DESCRIPTION_PAD_DP = 4;
    /** The list's 13 sp "Episodes" label with its 4 dp under it. */
    static final int LIST_LABEL_DP = FACTS_LINE_DP + 4;
    /** A list row's own padding above its still. */
    static final int ROW_PAD_DP = 4;
    /** From the "Episodes" label to the first row's still: its 4 dp and the row's own 4 dp. */
    static final int LABEL_TO_ROW_DP = LIST_LABEL_DP - FACTS_LINE_DP + ROW_PAD_DP;
    /** From the facts to the description beside a poster. */
    static final int BESIDE_GAP_DP = 8;

    /**
     * How many description lines fit beside the poster: the column's height ({@code columnPx}, the
     * poster's) less what the title, the facts and the gap above the description take ({@code usedPx}),
     * in lines of {@code linePx}. 0 when none fits or the line is not known yet. Any unit.
     */
    static int besideLines(int columnPx, int usedPx, int linePx) {
        if (linePx <= 0) return 0;
        return Math.max(0, (columnPx - usedPx) / linePx);
    }

    /**
     * The extra spacing per line (px) that makes {@code lines} lines of {@code linePx} end at the foot of
     * a {@code columnPx} column: the column's spare height, under one line, shared between them. 0 for no lines.
     */
    static float besideSpread(int columnPx, int lines, int linePx) {
        if (lines <= 0 || linePx <= 0) return 0f;
        int spare = columnPx - lines * linePx;
        return spare <= 0 ? 0f : Math.min(spare, linePx - 1) / (float) lines;
    }

    /**
     * Where the page scrolls on open so the resumed row's top sits a third down the viewport: never above
     * the top (a row already in the first third stays put) nor past the end ({@code maxScroll}). Pixels.
     */
    static int scrollTarget(int rowTop, int viewport, int maxScroll) {
        int y = rowTop - viewport / 3;
        return Math.max(0, Math.min(Math.max(0, maxScroll), y));
    }

    /**
     * The season list's scroll on open (its own scroller under the fixed panel): the row before the target
     * cut about mid-row at the list's top edge, the target whole right under it. The first episode: no
     * offset ({@code before} 0). Never past the end. Pixels.
     */
    static int listScroll(int rowTop, int rowHeight, int before, int maxScroll) {
        if (before <= 0) return 0;
        int y = rowTop - rowHeight / 2;
        return Math.max(0, Math.min(Math.max(0, maxScroll), y));
    }

    /** The list header's row: a 13 sp line (18 dp), 16 dp above it to the button, 4 dp under it to the progress line. */
    static final int LIST_HEADER_ROW_DP = FACTS_LINE_DP + 4;
    /** A phone's fixed parts: the status bar, the app bar, the mini player, the gesture bar. */
    static final int STATUS_DP = 24, BAR_DP = 56, MINI_DP = 72, NAV_DP = 48;

    /** Rows the list reserves before its answer: what the tapped row said (at most 200), else 6. */
    static int reservedRows(int known) { return known > 0 ? Math.min(known, 200) : 6; }

    /** The bar's Back target for TalkBack: "Back to How to Talk to Kids", "Back" without a title. */
    static String backSpoken(String previousTitle) {
        String t = previousTitle == null ? "" : previousTitle.trim();
        return t.isEmpty() ? "Back" : "Back to " + t;
    }

    /** The season page's fixed panel with a poster: 8 under the bar, the poster, 16, the button, 16, the list header, its line, the edge. */
    static int panelDp() {
        return TOP_GAP_DP + POSTER_H_DP + GAP_BETWEEN_GROUPS_DP + PRIMARY_DP + GAP_BETWEEN_GROUPS_DP + LIST_HEADER_ROW_DP + LIST_LINE_DP + 1;
    }

    /** What is left for the list on a screen {@code screenDp} tall. */
    static int listViewportDp(int screenDp) { return screenDp - STATUS_DP - BAR_DP - panelDp() - MINI_DP - NAV_DP; }

    /**
     * The header block, from the bar to the button's foot: the top gap, the poster beside its words (or the
     * words alone), the group gap, the button. A season's or a film's page.
     */
    static int headerBlockDp(boolean poster, int titleLines, int factsLines) {
        int words = titleLines * TITLE_LINE_DP + GAP_IN_GROUP_DP + factsLines * FACTS_LINE_DP;
        // Beside a poster the words (and the description in the room left) never pass its foot.
        return TOP_GAP_DP + (poster ? POSTER_H_DP : words) + GAP_BETWEEN_GROUPS_DP + PRIMARY_DP;
    }

    /** What the page adds to the window's own side margin so its rows sit at {@link #MARGIN_DP}. */
    static int insetDp(int windowMarginDp) { return Math.max(0, MARGIN_DP - Math.max(0, windowMarginDp)); }

    // ── touch targets (dp) ──

    /** Every tappable line: the season link, More, See all, the bar's ⋮. */
    static final int TARGET_DP = 48;
    /** The primary button's height, and Play on…'s side (a square). */
    static final int PRIMARY_DP = 52;
    /** A row of an episode list: its still and its padding (62 dp; the still's 16:9 sets it, not the grid). */
    static final int ROW_DP = 54 + 2 * 4;
    /** The badge on a row's still: its length or state, 12 sp, 4 dp in from the corner, 4 dp corners. */
    static final int BADGE_SP = 12, BADGE_INSET_DP = 4, BADGE_RADIUS_DP = 4;
    /** The badge's fill: black at 65 %. */
    static final int BADGE_FILL = 0xA6000000;

    // ── the art ──

    /** The hero runs edge to edge: it reaches out by the page's whole side margin. No corners. */
    static int bleedDp(int windowMarginDp) { return Math.max(0, windowMarginDp) + insetDp(windowMarginDp); }

    /** A portrait picture (a poster) sits at the start, this wide, with the words beside it. */
    static final int POSTER_W_DP = 96, POSTER_H_DP = POSTER_W_DP * 3 / 2;

    /** Whether a picture is a poster (taller than wide); not known yet: a still. */
    static boolean poster(int w, int h) { return w > 0 && h > w; }
    /** The resume place's line along the artwork's foot. */
    static final int PROGRESS_DP = 4;
    /** The shape the artwork's place has before its picture arrives: a still (16:9). */
    static final float STILL_RATIO = 16f / 9f;
    /** A tall picture (a film's poster) is never taller than this: its width gives way, its shape stays. */
    static final int ART_MAX_HEIGHT_DP = 360;
    /** A list row's thumbnail: a still at its own 16:9. */
    static final int THUMB_W_DP = 96, THUMB_H_DP = 54;
    /** The list row thumbnail's corners: square in all but name. */
    static final int THUMB_RADIUS_DP = 4;
    /** The place along a row thumbnail's foot. */
    static final int THUMB_PROGRESS_DP = 2;

    /**
     * The artwork's size in dp for {@code contentDp} of width and a picture {@code w} by {@code h}
     * (0 for unknown: a still's shape): full width at the picture's own shape, or, for a picture
     * taller than {@link #ART_MAX_HEIGHT_DP} would allow, that height at its shape. Never a filler box.
     */
    static int[] artSize(int contentDp, int w, int h) {
        float ratio = w > 0 && h > 0 ? w / (float) h : STILL_RATIO;
        int width = Math.max(0, contentDp);
        int height = Math.round(width / ratio);
        if (height > ART_MAX_HEIGHT_DP) {
            height = ART_MAX_HEIGHT_DP;
            width = Math.round(height * ratio);
        }
        return new int[] { width, height };
    }

    /** The resume place along the artwork, 0 to 1; 0 for none (not begun, watched, or no length). */
    static float progress(long resumeSec, long durationSec, boolean watched) {
        if (watched || resumeSec <= 0 || durationSec <= 0) return 0f;
        return Math.min(1f, resumeSec / (float) durationSec);
    }

    // ── the words ──

    /** The title's lines before it ends in "…". */
    static final int TITLE_LINES = 4;
    /** The description's lines before More. */
    static final int DESCRIPTION_LINES = 2;
    /** The inline link that ends a cut description. */
    static final String MORE = "… More";

    /**
     * The description cut to {@code fit} characters (what its collapsed lines hold), at a word, ending in
     * "… More" inside those lines; the text itself when it fits.
     */
    static String collapsed(String text, int fit) {
        String t = text == null ? "" : text.trim();
        if (t.length() <= fit) return t;
        int cut = Math.max(0, fit - MORE.length());
        int space = t.lastIndexOf(' ', cut);
        String head = (space > 0 ? t.substring(0, space) : t.substring(0, cut)).trim();
        while (!head.isEmpty() && ",.;:-–—".indexOf(head.charAt(head.length() - 1)) >= 0) head = head.substring(0, head.length() - 1);
        return head + MORE;
    }
    /** The course list: this many episodes before this one, and this many after. */
    static final int BEFORE = 2, AFTER = 5;

    /** "14:20", "1:02:03": a place as a clock says it. */
    static String clock(long sec) {
        long s = Math.max(0, sec);
        long h = s / 3600, m = (s % 3600) / 60, r = s % 60;
        return h > 0 ? String.format(Locale.ROOT, "%d:%02d:%02d", h, m, r) : String.format(Locale.ROOT, "%d:%02d", m, r);
    }

    /** "18 min left", "1 h 2 min left"; "" when nothing is left to say. */
    static String left(long resumeSec, long durationSec) {
        if (durationSec <= 0) return "";
        long rest = Math.max(0, durationSec - Math.max(0, resumeSec));
        String words = length(rest);
        return words.isEmpty() ? "" : words + " left";
    }

    /** "32 min", "1 h 42 min", "2 h"; "" for no length (VideoRows' rounding: the nearest minute, never below 1). */
    static String length(long sec) {
        if (sec <= 0) return "";
        long minutes = Math.max(1, (sec + 30) / 60);
        long h = minutes / 60, m = minutes % 60;
        if (h == 0) return m + " min";
        return m == 0 ? h + " h" : h + " h " + m + " min";
    }

    private static final String[] MONTHS = { "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec" };

    /**
     * "Watched Dec 3", "Watched Dec 3, 2025" (another year than {@code today}'s), from a date the
     * household's history gives ("2026-12-03" or "2026-12-03 21:49:21"); "Watched" without one.
     */
    static String watched(String date, String today) {
        String d = date == null ? "" : date.trim();
        if (d.length() < 10 || d.charAt(4) != '-' || d.charAt(7) != '-') return "Watched";
        try {
            int y = Integer.parseInt(d.substring(0, 4)), m = Integer.parseInt(d.substring(5, 7)), day = Integer.parseInt(d.substring(8, 10));
            if (m < 1 || m > 12 || day < 1 || day > 31) return "Watched";
            boolean thisYear = today != null && today.startsWith(d.substring(0, 4));
            return "Watched " + MONTHS[m - 1] + " " + day + (thisYear ? "" : ", " + y);
        } catch (NumberFormatException notADate) {
            return "Watched";
        }
    }

    /**
     * The facts line under the episode line: its length, or what is left of it when it is begun, then its
     * year and content rating ("32 min · 2023", "18 min left · 2023"); watched, when it was watched in place
     * of all of it ("Watched Dec 3"). {@code watchedDate}: the household's date for it ("" for none).
     */
    static String facts(long durationSec, long resumeSec, boolean watched, String watchedDate, String today, String year, String contentRating) {
        StringBuilder out = new StringBuilder();
        if (watched) {
            join(out, bound(watched(watchedDate, today)));
        } else {
            if (resumeSec > 0 && durationSec > resumeSec) join(out, bound(left(resumeSec, durationSec)));
            else join(out, bound(length(durationSec)));
            join(out, year == null || "0".equals(year) ? "" : year.trim());
        }
        join(out, contentRating == null ? "" : contentRating.trim());
        return out.toString();
    }

    /** The badge on an episode row's still: "32 min", "18 min left", "✓ 32 min" when watched; "" for none. */
    static String badge(long durationSec, long resumeSec, boolean watched) {
        if (watched) {
            String l = length(durationSec);
            return l.isEmpty() ? "\u2713" : "\u2713 " + l;
        }
        if (resumeSec > 0 && durationSec > resumeSec) return left(resumeSec, durationSec);
        return length(durationSec);
    }

    /**
     * A poster's corner in a grid: a film's length, or what is left of it once begun ("1 h 7 min left",
     * "✓ 1 h 42 min"); a show's episodes ("75 ep"). "" when home gave neither.
     */
    static String posterBadge(String kind, long durationSec, long resumeSec, boolean watched, int episodes) {
        if ("movie".equals(kind)) return badge(durationSec, resumeSec, watched);
        return "show".equals(kind) ? seasonBadge(episodes, false) : "";
    }

    /** What TalkBack reads for an episode row: "12. Title, 5 minutes left", "…, watched, 32 minutes". */
    static String rowSpoken(String rowTitle, long durationSec, long resumeSec, boolean watched) {
        String name = rowTitle == null ? "" : rowTitle;
        String state;
        if (watched) {
            String l = spokenLength(durationSec);
            state = l.isEmpty() ? "watched" : "watched, " + l;
        } else if (resumeSec > 0 && durationSec > resumeSec) {
            state = spokenLength(durationSec - resumeSec) + " left";
        } else {
            state = spokenLength(durationSec);
        }
        return state.isEmpty() ? name : name + ", " + state;
    }

    /** A row's title runs to two lines at most; its description fills what is left of the box. */
    static final int ROW_TITLE_LINES = 2;
    /** The armed row's open affordance at its end (a hold opens it too). */
    static final String OPEN_GLYPH = "\u203A";

    /** A row's height: its picture (a still, or a season's poster) and 4 dp above and below. Armed or not, any words. */
    static int rowHeightDp(boolean poster) { return poster ? SEASON_ROW_DP : ROW_DP; }

    /** The lines of description that fit {@code leftPx} under a title {@code titlePx} tall in a box {@code boxPx} tall. */
    static int descriptionLines(int boxPx, int titlePx, int lineHeightPx) {
        if (lineHeightPx <= 0) return 0;
        return Math.max(0, (boxPx - titlePx) / lineHeightPx);
    }

    /** How a row's words fit its fixed box: the title's lines (two at most), then the description's. */
    static final class RowFit {
        final int heightDp, titleLines, descriptionLines;

        private RowFit(int heightDp, int titleLines, int descriptionLines) {
            this.heightDp = heightDp;
            this.titleLines = titleLines;
            this.descriptionLines = descriptionLines;
        }

        /** {@code titleLines}: the title's lines uncut; the line heights in dp. */
        static RowFit of(boolean poster, int titleLines, int titleLineDp, int descriptionLineDp) {
            int box = rowHeightDp(poster) - 2 * ROW_PAD_DP;
            int title = Math.max(1, Math.min(ROW_TITLE_LINES, titleLines));
            return new RowFit(rowHeightDp(poster), title, descriptionLines(box, title * titleLineDp, descriptionLineDp));
        }
    }

    /** TalkBack for an episode row: "Episode 12, Title, 5 minutes left. Description"; a course's is "Lesson 12". */
    static String rowSpokenFull(dev.daysidestation.dayside.shellkit.Lexicon.Words words, int number, String title, long durationSec, long resumeSec, boolean watched, String summary) {
        String state = rowSpoken("", durationSec, resumeSec, watched);
        if (state.startsWith(", ")) state = state.substring(2);
        StringBuilder out = new StringBuilder();
        if (number > 0) out.append(words.ordinal(number, 0)).append(", ");
        out.append(title == null ? "" : title.trim());
        if (!state.isEmpty()) out.append(", ").append(state);
        String d = summary == null ? "" : summary.trim();
        if (!d.isEmpty()) out.append(". ").append(d);
        return out.toString();
    }

    /** A season row's badge: "8 ep", "✓ 8 ep" when all are watched; "" with no count. */
    static String seasonBadge(int episodes, boolean allWatched) {
        if (episodes <= 0) return "";
        return (allWatched ? "\u2713 " : "") + episodes + " ep";
    }

    /** A season row's poster (2:3) and its row: the poster and 4 dp above and below. */
    static final int POSTER_ROW_W_DP = 44, POSTER_ROW_H_DP = 66, SEASON_ROW_DP = POSTER_ROW_H_DP + 2 * 4;
    /** A row's text line at 15 sp (Roboto Condensed's line, rounded up): three fit the 54 dp still. */
    static final int ROW_TEXT_LINE_DP = 18;

    /** "32 minutes", "1 hour 2 minutes", "1 minute" (the badge's rounding, in words); "" for no length. */
    static String spokenLength(long sec) {
        if (sec <= 0) return "";
        long minutes = Math.max(1, (sec + 30) / 60);
        long h = minutes / 60, m = minutes % 60;
        String hs = h == 0 ? "" : h + (h == 1 ? " hour" : " hours");
        String ms = m == 0 ? "" : m + (m == 1 ? " minute" : " minutes");
        return hs.isEmpty() ? ms : ms.isEmpty() ? hs : hs + " " + ms;
    }

    /** "12. Title", or the title alone when there is no number. */
    static String rowTitle(int number, String title) {
        String t = title == null ? "" : title.trim();
        return number > 0 ? number + ". " + t : t;
    }

    // ── the primary button ──

    /** What the one primary button does. */
    enum Primary {
        /** Not begun: from the start. */
        PLAY,
        /** Begun: from its place. */
        RESUME,
        /** Watched: from the start again. */
        PLAY_AGAIN,
        /** The mini player already holds this item: its player, not a second start. */
        OPEN_PLAYER
    }

    /**
     * The primary button's words, on one line in two parts: the action ({@code head}: "Resume", "Play
     * again", "Resume episode 12") and the detail in 13 sp ("5 min left · 2×"). The detail's time comes
     * in two lengths ({@code time} "5 min left", {@code timeShort} "5 min") so it can shrink
     * (PlayButton.fit); {@code speed} is "2×", "" at 1×. {@code spoken}: the head, time and speed in
     * words ("Resume episode 12, 5 minutes left, at 2 times"); PlayButton adds where it plays.
     */
    static class Words extends PlayWords {
        Words(String head, String time, String timeShort, String speed, String spoken) {
            super(head, time, timeShort, speed, spoken);
        }
    }

    /** The primary button for an item: what it does and its words. */
    static final class Button extends Words {
        final Primary does;
        /** A next episode: played for the first time, from its beginning. */
        boolean next;

        Button(Primary does, String head, String time, String timeShort, String speed, String spoken) {
            super(head, time, timeShort, speed, spoken);
            this.does = does;
        }

        /** Where its press starts, in ms: 0, or -1 (where home says). */
        long startAtMs() { return next || does == Primary.PLAY_AGAIN ? 0 : -1; }
    }

    /** {@link #primary(boolean, boolean, long, long, float, String)}, for one opened from an "Up next" card when {@code next}: an old place of its own is not resumed. */
    static Button primary(boolean inPlayer, boolean watched, long resumeSec, long durationSec, float rate, String title, boolean next) {
        Button b = primary(inPlayer, watched, next ? 0 : resumeSec, durationSec, rate, title);
        b.next = next;
        return b;
    }

    /**
     * The primary button for an item: Open player when the mini player shows it ({@code inPlayer}), Play
     * again when it is watched, Resume when it has a place ("5 min left"), else Play (its length). The speed
     * ("2×") when home remembers one other than 1× for the course ({@code rate} ≤ 0: not known); never on
     * Open player, whose player already says its speed.
     */
    static Button primary(boolean inPlayer, boolean watched, long resumeSec, long durationSec, float rate, String title) {
        String name = title == null ? "" : title.trim();
        if (inPlayer) return new Button(Primary.OPEN_PLAYER, "Open player", "", "", "", "Open player for " + name);
        String speed = PlayWords.speedNote(rate);
        String length = length(durationSec);
        if (watched) return new Button(Primary.PLAY_AGAIN, "Play again", length, length, speed, PlayWords.said("Play " + name + " again", spokenLength(durationSec), rate));
        if (resumeSec > 0) {
            String left = left(resumeSec, durationSec);
            String rest = durationSec > resumeSec ? length(durationSec - resumeSec) : "";
            String saidLeft = durationSec > resumeSec ? spokenLength(durationSec - resumeSec) + " left" : "";
            return new Button(Primary.RESUME, "Resume", left, rest, speed, PlayWords.said("Resume " + name, saidLeft, rate));
        }
        return new Button(Primary.PLAY, "Play", length, length, speed, PlayWords.said("Play " + name, spokenLength(durationSec), rate));
    }

    // ── the episode line ──

    /** "Episode 12 of 31" by the item's own unit, and the season's words ("How to Talk to Kids", "Season 2", or ""), from the series block. */
    static String[] episodeLine(SeriesLine series, dev.daysidestation.dayside.shellkit.Lexicon.Words words) {
        if (series == null) return new String[] { "", "" };
        return new String[] { series.place(words), series.season() };
    }

    /** The list's heading, by what the episode is directly in (MediaFacts.parentWords): "In this season", "In this course". */
    static String listHeading(dev.daysidestation.dayside.shellkit.Lexicon.Words in) { return in.inThis(); }

    /** "See all 31", or "See all" without a count. */
    static String seeAll(int count) { return count > 0 ? "See all " + count : "See all"; }

    // ── the course list ──

    /** The rows of the list around this one: [from, to) of the season's episodes, and where this one is. */
    static final class Window {
        static final Window NONE = new Window(0, 0, -1);
        final int from, to, current;

        Window(int from, int to, int current) {
            this.from = from;
            this.to = to;
            this.current = current;
        }

        boolean shows() { return current >= 0 && to - from > 1; }
    }

    /**
     * The episodes shown around {@code currentId} in {@code ids} (the season's, in order): {@link #BEFORE}
     * before and {@link #AFTER} after, with what one edge cannot show given to the other, so the list keeps
     * its length near the start or the end of a season. NONE when this one is not among them, or alone.
     */
    static Window window(List<String> ids, String currentId) { return window(ids, currentId, BEFORE, AFTER); }

    static Window window(List<String> ids, String currentId, int before, int after) {
        if (ids == null || currentId == null || currentId.isEmpty()) return Window.NONE;
        int at = ids.indexOf(currentId);
        if (at < 0 || ids.size() < 2) return Window.NONE;
        int from = at - before, to = at + after + 1;
        if (from < 0) { to = Math.min(ids.size(), to - from); from = 0; }
        if (to > ids.size()) { from = Math.max(0, from - (to - ids.size())); to = ids.size(); }
        return new Window(from, to, at);
    }

    /** A row's episode number from its facts ("episode"), else 0. */
    static int episodeOf(JSONObject row) { return row == null ? 0 : row.optInt("episode", 0); }

    /** A fact's words bound with no-break spaces: a facts line wraps only between facts, at " · ". */
    static String bound(String fact) { return fact == null ? "" : fact.replace(' ', '\u00A0'); }

    private static void join(StringBuilder out, String part) {
        if (part == null || part.isEmpty()) return;
        if (out.length() > 0) out.append(DOT);
        out.append(part);
    }
    // ── the season page ──

    /** A season's facts: "31 episodes · 11 h 7 min · 12 watched" (none watched: not said). */
    static String seasonFacts(int count, long totalSec, int watchedCount) {
        StringBuilder out = new StringBuilder();
        if (count > 0) join(out, bound(count + (count == 1 ? " episode" : " episodes")));
        join(out, bound(length(totalSec)));
        if (watchedCount > 0) join(out, bound(watchedCount + " watched"));
        return out.toString();
    }

    /** The panel's facts on a season page: its length and year ("11 h 7 min · 2019"); the counts are the list header's. */
    static String seasonLength(long totalSec, int year) {
        StringBuilder out = new StringBuilder();
        join(out, bound(length(totalSec)));
        if (year > 0) join(out, String.valueOf(year));
        return out.toString();
    }

    /** A season's progress as its list header says it: counts, the time in all and the time left. */
    static final class Progress {
        final int count, watched, inProgress;
        final long totalSec, leftSec;

        Progress(int count, int watched, int inProgress, long totalSec, long leftSec) {
            this.count = count;
            this.watched = watched;
            this.inProgress = inProgress;
            this.totalSec = totalSec;
            this.leftSec = leftSec;
        }

        /** The progress line's shares: watched, in progress (0..1 of the count). */
        float watchedShare() { return count <= 0 ? 0f : watched / (float) count; }

        float inProgressShare() { return count <= 0 ? 0f : inProgress / (float) count; }
    }

    /**
     * The season's progress over its episodes (the rows' watched rule): watched, begun, and the media time
     * left over every episode not watched (a begun one's rest). {@code count} is the season's own when larger.
     */
    static Progress progress(List<Episode> eps, int count) {
        int watched = 0, begun = 0;
        long total = 0, left = 0;
        for (Episode e : eps) {
            long d = Math.max(0, e.durationSec);
            total += d;
            if (e.watched) { watched++; continue; }
            if (e.begun()) begun++;
            left += Math.max(0, d - e.resumeSec);
        }
        return new Progress(Math.max(count, eps.size()), watched, begun, total, left);
    }

    /** The list header's left, in the season's own units: "31 episodes", "31 lessons"; "" until home has said what they are. */
    static String countWords(int count, dev.daysidestation.dayside.shellkit.Lexicon.Words season) { return season.said() ? season.count(count) : ""; }

    /** TalkBack for a season row's ›, by home's word for the row: "Open season", "Open course". */
    static String openSeasonWords(dev.daysidestation.dayside.shellkit.Lexicon.Words row) { return "Open " + (row.said() ? row.collection : "season"); }

    /** Whether a season's page offers Shuffle: home has said what it is, is sure of it, and it does not play in order. */
    static boolean seasonShuffles(dev.daysidestation.dayside.shellkit.Lexicon.Words season) { return season.said() && !season.unsure && !season.inOrder; }

    /** Whether a show's page offers Shuffle: unless home has said it plays in order (a course), which it does whatever is asked. */
    static boolean showShuffles(dev.daysidestation.dayside.shellkit.Lexicon.Words show) { return !(show.said() && show.inOrder); }

    /** A show's count on its poster: "5 seasons", "5 courses". */
    static String seasonCountWords(int count, dev.daysidestation.dayside.shellkit.Lexicon.Words show) { return count + " " + (count == 1 ? seasonWord(show) : seasonWord(show) + "s"); }

    /** The heading over a show's rows: "Seasons", "Courses". */
    static String seasonsHeading(dev.daysidestation.dayside.shellkit.Lexicon.Words show) {
        String s = seasonWord(show);
        return Character.toUpperCase(s.charAt(0)) + s.substring(1) + "s";
    }

    /**
     * What a show's rows are: its {@code units} are what they hold (episodes, lessons), never the rows. A show of
     * courses holds courses, by its parent word; any other, seasons.
     */
    private static String seasonWord(dev.daysidestation.dayside.shellkit.Lexicon.Words show) {
        return dev.daysidestation.dayside.shellkit.Lexicon.COURSE.equals(show.kind) && !show.parent.isEmpty() ? show.parent : "season";
    }

    /** A show's list header right: "All watched", "2 finished", "" when none is (started needs per-season counts). */
    static String showSummary(int finished, int seasons) {
        if (seasons > 0 && finished >= seasons) return "All watched";
        return finished > 0 ? finished + " finished" : "";
    }

    /**
     * A show's season as the household has watched it (home's counts, the payload's facts {@code episodes},
     * {@code watchedEpisodes}, {@code startedEpisodes}, {@code leftSec}); {@code known} false when the row
     * has none (an older home, or a count that failed).
     */
    static final class SeasonCounts {
        final boolean known;
        final int episodes, watched, started;
        final long leftSec;

        SeasonCounts(boolean known, int episodes, int watched, int started, long leftSec) {
            this.known = known;
            this.episodes = Math.max(0, episodes);
            this.watched = Math.max(0, Math.min(this.episodes, watched));
            this.started = Math.max(0, started);
            this.leftSec = Math.max(0, leftSec);
        }

        static SeasonCounts of(org.json.JSONObject row) {
            if (row == null || !row.has("episodes") || row.optInt("episodes", 0) <= 0) return new SeasonCounts(false, 0, 0, 0, 0);
            return new SeasonCounts(true, row.optInt("episodes"), row.optInt("watchedEpisodes"), row.optInt("startedEpisodes"), row.optLong("leftSec"));
        }

        boolean finished() { return known && episodes > 0 && watched >= episodes; }

        /** Begun and not finished: an episode watched or under way. */
        boolean begun() { return known && !finished() && (watched > 0 || started > 0); }

        /** How far through, 0..1 (watched episodes over all). */
        float share() { return !known || episodes == 0 ? 0f : watched / (float) episodes; }
    }

    /** A long time said roughly, for a show: "31 h" from an hour up (to the nearest hour), "45 min" under. */
    static String roughLength(long sec) {
        if (sec <= 0) return "";
        if (sec < 3600) return length(sec);
        return Math.round(sec / 3600.0) + " h";
    }

    /**
     * A show's list header right from its seasons' counts: "2 started · 1 finished · 31 h left" (parts that are
     * zero left out), "All watched", "Not started · 40 h". Null when no season has counts (the older words stand).
     */
    static String showProgress(List<SeasonCounts> seasons) {
        int started = 0, finished = 0, known = 0;
        long left = 0;
        for (SeasonCounts c : seasons) {
            if (!c.known) continue;
            known++;
            if (c.finished()) finished++;
            else if (c.begun()) started++;
            left += c.leftSec;
        }
        if (known == 0) return null;
        if (finished == known && known == seasons.size()) return "All watched";
        StringBuilder sb = new StringBuilder();
        if (started == 0 && finished == 0) {
            String len = roughLength(left);
            return len.isEmpty() ? "Not started" : "Not started" + DOT + bound(len);
        }
        join(sb, started > 0 ? bound(started + " started") : "");
        join(sb, finished > 0 ? bound(finished + " finished") : "");
        join(sb, left > 0 ? bound(roughLength(left) + " left") : "");
        return sb.toString();
    }

    /**
     * The season a show's button resumes: one with an episode under way (the last such, the newest the counts can
     * tell), else the first not finished that is begun, else the first not finished; -1 when no season has counts
     * or every one is finished.
     */
    static int resumeSeason(List<SeasonCounts> seasons) {
        boolean any = false;
        for (SeasonCounts c : seasons) any |= c.known;
        if (!any) return -1;
        for (int i = seasons.size() - 1; i >= 0; i--) if (seasons.get(i).known && !seasons.get(i).finished() && seasons.get(i).started > 0) return i;
        for (int i = 0; i < seasons.size(); i++) if (seasons.get(i).begun()) return i;
        for (int i = 0; i < seasons.size(); i++) if (seasons.get(i).known && !seasons.get(i).finished()) return i;
        return -1;
    }

    /**
     * The show's button for a season: "Resume Season 2 · Ep 4" when it is begun (the next episode after those
     * watched: the counts know how many, not which, so this is a season watched in order), else "Play Season 2".
     */
    static Words showSeason(String seasonTitle, SeasonCounts c) {
        String t = seasonTitle == null ? "" : seasonTitle.trim();
        if (c == null || !c.begun()) return seasonOfShow(t);
        int next = Math.min(c.episodes, c.watched + 1);
        String head = "Resume " + t + DOT + "Ep " + next;
        return new Words(head, "", "", "", "Resume " + t + ", episode " + next);
    }

    /**
     * The list header's right, longest first: "4 watched · 2 in progress · 6 h 12 min left", then without
     * "in progress", then without the time left. "All watched"; "Not started · 11 h 7 min" then "Not
     * started". Parts that are zero are left out.
     */
    static String[] summaries(Progress p) {
        if (p.count > 0 && p.watched >= p.count) return new String[] { "All watched" };
        if (p.watched == 0 && p.inProgress == 0) {
            String len = bound(length(p.totalSec));
            return len.isEmpty() ? new String[] { "Not started" } : new String[] { "Not started" + DOT + len, "Not started" };
        }
        String w = p.watched > 0 ? bound(p.watched + " watched") : "";
        String b = p.inProgress > 0 ? bound(p.inProgress + " in progress") : "";
        String l = p.leftSec > 0 ? bound(length(p.leftSec) + " left") : "";
        List<String> out = new java.util.ArrayList<>();
        for (String[] parts : new String[][] { { w, b, l }, { w, l }, { w } }) {
            StringBuilder sb = new StringBuilder();
            for (String part : parts) join(sb, part);
            String words = sb.length() == 0 ? (b.isEmpty() ? "" : b) : sb.toString();
            if (!words.isEmpty() && !out.contains(words)) out.add(words);
        }
        return out.toArray(new String[0]);
    }

    /** The longest summary that fits {@code roomPx} as {@code width} measures it; the shortest when none does. */
    static String summaryFor(String[] summaries, float roomPx, java.util.function.ToDoubleFunction<String> width) {
        for (String s : summaries) if (width.applyAsDouble(s) <= roomPx) return s;
        return summaries.length == 0 ? "" : summaries[summaries.length - 1];
    }

    /** The list header with its progress line, at most. */
    static final int LIST_HEADER_DP = 32, LIST_LINE_DP = 2;

    /** One episode of a season's list, as its row says it. {@code lastPlayed}: the household's "2026-12-10 21:49:21", or "". */
    static final class Episode {
        final int number;
        final long durationSec, resumeSec;
        final boolean watched;
        final String lastPlayed;

        Episode(int number, long durationSec, long resumeSec, boolean watched, String lastPlayed) {
            this.number = number;
            this.durationSec = durationSec;
            this.resumeSec = watched ? 0 : Math.max(0, resumeSec);
            this.watched = watched;
            this.lastPlayed = lastPlayed == null ? "" : lastPlayed;
        }

        boolean begun() { return !watched && resumeSec > 0; }

        static Episode of(JSONObject row) {
            return new Episode(episodeOf(row), row.optLong("durationSec", 0), row.optLong("resumeSec", 0), row.optBoolean("watched"), row.optString("lastPlayed", ""));
        }
    }

    /** A season's primary: its words, the row it plays (-1: the season itself) and whether from 0. */
    static final class SeasonButton extends Words {
        final int index;
        final boolean fromStart;
        /** A next episode: played for the first time, from its beginning ({@link #upNext}). */
        boolean next;

        SeasonButton(String head, String time, String timeShort, String speed, String spoken, int index, boolean fromStart) {
            super(head, time, timeShort, speed, spoken);
            this.index = index;
            this.fromStart = fromStart;
        }

        /** Where its press starts, in ms: 0, or -1 (where home says). */
        long startAtMs() { return fromStart || next ? 0 : -1; }
    }

    /**
     * What a season's one button plays, said exactly: "Resume episode 12" with "5 min left" (the begun
     * episode last played), else "Play episode N" with its length (the first not watched), else "Start
     * over" (all watched: the first, from 0). "Play" for the season itself before its episodes are known.
     */
    static SeasonButton seasonPrimary(List<Episode> eps, float rate) {
        String speed = PlayWords.speedNote(rate);
        if (eps == null || eps.isEmpty()) return new SeasonButton("Play", "", "", speed, PlayWords.said("Play", "", rate), -1, false);
        int begun = -1;
        for (int i = 0; i < eps.size(); i++) {
            Episode e = eps.get(i);
            if (!e.begun()) continue;
            if (begun < 0 || e.lastPlayed.compareTo(eps.get(begun).lastPlayed) > 0) begun = i;
        }
        if (begun >= 0) {
            Episode e = eps.get(begun);
            boolean known = e.durationSec > e.resumeSec;
            SeasonButton b = new SeasonButton("Resume", left(e.resumeSec, e.durationSec), known ? length(e.durationSec - e.resumeSec) : "", speed,
                    PlayWords.said("Resume episode " + numberOf(e, begun), known ? spokenLength(e.durationSec - e.resumeSec) + " left" : "", rate), begun, false);
            b.headLong = "Resume " + numberOf(e, begun);
            return b;
        }
        for (int i = 0; i < eps.size(); i++) {
            Episode e = eps.get(i);
            if (e.watched) continue;
            SeasonButton b = new SeasonButton("Play", length(e.durationSec), length(e.durationSec), speed,
                    PlayWords.said("Play episode " + numberOf(e, i), spokenLength(e.durationSec), rate), i, false);
            b.headLong = "Play " + numberOf(e, i);
            return b;
        }
        Episode first = eps.get(0);
        return new SeasonButton("Start over", length(first.durationSec), length(first.durationSec), speed,
                PlayWords.said("Start over from episode " + numberOf(first, 0), spokenLength(first.durationSec), rate), 0, true);
    }

    /**
     * The button for the armed row of a season's list (a tap arms a row, it does not open it): "Resume 3"
     * with "2 min left" when begun, "Play again 3" (from 0) when watched, else "Play 3" with its length.
     */
    static SeasonButton armed(Episode e, int index, float rate) {
        String speed = PlayWords.speedNote(rate);
        int n = numberOf(e, index);
        SeasonButton b;
        if (e.begun()) {
            boolean known = e.durationSec > e.resumeSec;
            b = new SeasonButton("Resume", left(e.resumeSec, e.durationSec), known ? length(e.durationSec - e.resumeSec) : "", speed,
                    PlayWords.said("Resume episode " + n, known ? spokenLength(e.durationSec - e.resumeSec) + " left" : "", rate), index, false);
            b.headLong = "Resume " + n;
        } else if (e.watched) {
            b = new SeasonButton("Play again", length(e.durationSec), length(e.durationSec), speed,
                    PlayWords.said("Play episode " + n + " again", spokenLength(e.durationSec), rate), index, true);
            b.headLong = "Play again " + n;
        } else {
            b = new SeasonButton("Play", length(e.durationSec), length(e.durationSec), speed,
                    PlayWords.said("Play episode " + n, spokenLength(e.durationSec), rate), index, false);
            b.headLong = "Play " + n;
        }
        return b;
    }

    /** The button for the episode of an "Up next" card: "Play 3" from its beginning, whatever old place its row holds. */
    static SeasonButton upNext(Episode e, int index, float rate) {
        SeasonButton b = armed(new Episode(e.number, e.durationSec, 0, e.watched, e.lastPlayed), index, rate);
        b.next = true;
        return b;
    }

    /** The armed row: the one tapped on this page ({@code armedId}, never kept past it) if it is listed, else the button's own. */
    static int armedIndex(List<String> ids, String armedId, int defaultIndex) {
        int at = armedId == null || armedId.isEmpty() ? -1 : ids.indexOf(armedId);
        return at >= 0 ? at : defaultIndex;
    }

    /** A show's button for its armed season: "Play How to Talk to Kids", headline long and short alike. */
    static Words seasonOfShow(String seasonTitle) {
        String t = seasonTitle == null ? "" : seasonTitle.trim();
        Words w = new Words("Play " + t, "", "", "", "Play " + t);
        return w;
    }

    /**
     * A season button's words with its episode's title (phone 386): "Resume E3 · Forest Cabin Fireplace", a course's
     * lesson by its number alone ("Play 3 · Boundaries"). Never the season ("Season 1 ·"): the page says that. Null
     * for the season itself, Start over, or an episode with no title.
     */
    static String titled(SeasonButton b, Episode e, String episodeTitle, boolean lessons) {
        String t = episodeTitle == null ? "" : episodeTitle.trim();
        if (b == null || e == null || b.index < 0 || t.isEmpty() || b.head.equals(b.headLong)) return null;
        return b.head + " " + (lessons ? "" : "E") + numberOf(e, b.index) + DOT + t;
    }

    /**
     * A season button's three rungs (phone 387): the titled words, then the episode alone, then the action. An
     * episode keeps its "E" on every rung that names it ("Resume E2 · Log Fireplace" → "Resume E2" → "Resume"); a
     * course's lesson is said as one ("Play 3 · Boundaries" → "Lesson 3" → "Play"). Start over keeps its one rung.
     */
    static void ladder(SeasonButton b, Episode e, String episodeTitle, dev.daysidestation.dayside.shellkit.Lexicon.Words season) {
        if (b == null || e == null || b.index < 0 || b.head.equals(b.headLong)) return;
        int n = numberOf(e, b.index);
        b.headTitled = titled(b, e, episodeTitle, season.inOrder);
        b.headLong = season.inOrder ? season.ordinal(n, 0) : b.head + " E" + n;
    }

    private static int numberOf(Episode e, int index) { return e.number > 0 ? e.number : index + 1; }

}
