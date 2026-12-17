package dev.daysidestation.dayside.cap.widgets.shell;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * The Play tab's one "Continue" (owner, phones 391 to 393): what this household is in the middle of, audio and
 * video together, newest first, as 16:9 cards in a 3-column, 2-row grid that pages sideways (6 to a page, the
 * newest on page 1). The card is the whole thing: its picture (the item's own landscape still, else the film's or
 * show's landscape art, else the cover whole on a blurred, darkened copy of itself; ContinueArt), a gradient over
 * the bottom, the title and the time left ("43m left") in it, the bar on its bottom edge. Pure.
 */
final class ContinueList {
    private ContinueList() { }

    /** The grid: 3 columns, 2 rows to a page; 8 dp between columns and rows. */
    static final int COLS = 3, ROWS = 2, PER_PAGE = COLS * ROWS, GAP_DP = 8;
    /** A card is never wider than this (a wide screen keeps 3 columns and centres the grid). */
    static final int CARD_MAX_DP = 200;
    /** The blurred tile is drawn at the largest card a phone has (16:9), and cropped to the card's own size. */
    static final int TILE_W_DP = 200, TILE_H_DP = 113;
    /** In the card: the side and top padding, the room under the words (just above the bar), the bar on the bottom edge. */
    static final int PAD_DP = 6, UNDER_DP = 4, BAR_DP = 3;
    /** The page dots: 5 dp, 6 dp apart, in a 16 dp strip under the grid (only for 2 or more pages). */
    static final int DOT_DP = 5, DOT_GAP_DP = 6, DOTS_DP = 16;
    /**
     * The scrim over the whole card (phone 394: the words sat above where the old shade got dark): 35 % black at
     * the top, 60 % by a third of the way down (where the title can start), 85 % at the foot.
     */
    static final float SCRIM_TOP = 0.35f, SCRIM_MID = 0.60f, SCRIM_MID_AT = 0.35f, SCRIM_FOOT = 0.85f;

    /** The scrim's black, 0 to 1, at {@code f} of the card's height from its top. */
    static float scrimAlpha(float f) {
        f = Math.max(0f, Math.min(1f, f));
        if (f < SCRIM_MID_AT) return SCRIM_TOP + (SCRIM_MID - SCRIM_TOP) * f / SCRIM_MID_AT;
        return SCRIM_MID + (SCRIM_FOOT - SCRIM_MID) * (f - SCRIM_MID_AT) / (1f - SCRIM_MID_AT);
    }

    /** The scrim's three colours, top, a third down, foot (for a GradientDrawable). */
    static int[] scrimColors() {
        return new int[] { Math.round(SCRIM_TOP * 255) << 24, Math.round(SCRIM_MID * 255) << 24, Math.round(SCRIM_FOOT * 255) << 24 };
    }

    /**
     * White text's contrast (WCAG) over a picture pixel of sRGB value {@code v} (0 to 1, grey) under {@code alpha}
     * black: the worst pixel is white (Godzilla's sky), so this at {@code v} 1 is the bound for any picture.
     */
    static double whiteContrast(double v, double alpha) {
        double under = v * (1 - alpha);
        double lin = under <= 0.04045 ? under / 12.92 : Math.pow((under + 0.055) / 1.055, 2.4);
        return 1.05 / (lin + 0.05);
    }

    /** Where the title's line starts, as a share of the card's height from its top (the text sits on the bar). */
    static float titleTop(int cardH, int titleLine, int timeLine, int under, int bar) {
        return cardH <= 0 ? 0f : Math.max(0f, cardH - bar - under - timeLine - titleLine) / (float) cardH;
    }

    /** Which picture a card shows (home.continue.art's kinds). */
    static final String STILL = "still", BACKDROP = "backdrop", BLURRED = "blurred";
    /** Wider than tall by this much is a landscape picture (16:9 is 1.78; a square, a poster or a collage is not). */
    static final float LANDSCAPE = 1.3f;

    /** One row: the item and whether it is a video (a film or an episode). */
    static final class Row {
        final JSONObject item;
        final boolean video;
        Row(JSONObject item, boolean video) { this.item = item; this.video = video; }

        /** "audio", "episode" or "film", for home.continue's kinds. */
        String kind() { return !video ? "audio" : "episode".equals(item.optString("kind")) ? "episode" : "film"; }
    }

    /**
     * Audio and video rows as one list, newest first by when each was last played; rows with no time keep
     * their own order after the timed ones (stable). Video only when {@code videoShown} (online).
     */
    static List<Row> merge(JSONArray audio, JSONArray video, boolean videoShown) {
        List<Row> rows = new ArrayList<>();
        for (int i = 0; audio != null && i < audio.length(); i++) {
            JSONObject o = audio.optJSONObject(i);
            if (o != null) rows.add(new Row(o, false));
        }
        for (int i = 0; videoShown && video != null && i < video.length(); i++) {
            JSONObject o = video.optJSONObject(i);
            if (o != null) rows.add(new Row(o, true));
        }
        List<Row> out = new ArrayList<>(rows);
        out.sort((a, b) -> Long.compare(epoch(b.item.optString("lastPlayed")), epoch(a.item.optString("lastPlayed"))));
        return out;
    }

    /** A backend time as epoch ms (ISO with or without an offset, or "yyyy-MM-dd HH:mm:ss" as UTC); none or junk is last. */
    static long epoch(String at) {
        if (at == null || at.trim().isEmpty()) return Long.MIN_VALUE;
        String t = at.trim().replace(' ', 'T');
        try { return java.time.OffsetDateTime.parse(t).toInstant().toEpochMilli(); } catch (RuntimeException notOffset) { /* next */ }
        try { return java.time.LocalDateTime.parse(t).toInstant(java.time.ZoneOffset.UTC).toEpochMilli(); } catch (RuntimeException junk) { return Long.MIN_VALUE; }
    }

    /** How many pages {@code total} cards take: 6 to a page; none for none. */
    static int pages(int total) {
        return total <= 0 ? 0 : (total + PER_PAGE - 1) / PER_PAGE;
    }

    /** The cards on {@code page} (from 0), {from, to}: newest first, so page 1 always holds the newest six. */
    static int[] slice(int total, int page) {
        int from = Math.max(0, Math.min(total, page * PER_PAGE));
        return new int[] { from, Math.min(total, from + PER_PAGE) };
    }

    /** A card's width, px: three across {@code contentPx} with two gaps, never wider than {@code maxPx}. */
    static int cardWidth(int contentPx, int gapPx, int maxPx) {
        return Math.max(1, Math.min(maxPx, (contentPx - (COLS - 1) * gapPx) / COLS));
    }

    /** A card's height, px: 16:9. */
    static int cardHeight(int cardW) {
        return Math.max(1, Math.round(cardW * 9f / 16f));
    }

    /**
     * A page's height, px: the rows its {@code cards} fill, one or two. Three cards or fewer take one row, so the
     * shelf closes up when an item is removed. The pager stands as tall as its tallest page, so with more than one
     * page every page is two rows and a swipe never changes the height.
     */
    static int pageHeight(int cardH, int gapPx, int cards) {
        int rows = Math.max(1, Math.min(ROWS, (cards + COLS - 1) / COLS));
        return rows * cardH + (rows - 1) * gapPx;
    }

    /** The grid's left edge in the page, px: centred when the cards are capped (a wide screen), else 0. */
    static int gridLeft(int contentPx, int cardW, int gapPx) {
        return Math.max(0, (contentPx - (COLS * cardW + (COLS - 1) * gapPx)) / 2);
    }

    /** Card {@code i} of its page, {x, y} px from the page's corner: left to right, top row first. */
    static int[] cell(int i, int left, int cardW, int cardH, int gapPx) {
        return new int[] { left + (i % COLS) * (cardW + gapPx), (i / COLS) * (cardH + gapPx) };
    }

    /** Page dots only for two or more pages; one page has no dots and no strip. */
    static boolean dots(int pages) { return pages >= 2; }

    /**
     * Whether the time-left line fits under the title in a card {@code cardH} px tall at the font scale in use
     * (the line heights): both lines, the padding above, the room under them and the bar. Else the time goes
     * first (the bar still shows how far in); the title is never clipped.
     */
    static boolean timeFits(int cardH, int titleLinePx, int timeLinePx, int padPx, int underPx, int barPx) {
        return padPx + titleLinePx + timeLinePx + underPx + barPx <= cardH;
    }

    /** The card's time line: "43m left", "1h 29m left", "<1m left"; "Up next" for an offer; "" with no length known. */
    static String timeLine(JSONObject item, boolean video) {
        if (video) {
            if (item.optBoolean("upNext", false)) return "Up next";
            long left = item.optLong("leftSec", 0);
            return left > 0 ? dev.daysidestation.dayside.shellkit.TimeLeft.compact(left) : "";
        }
        long left = leftSeconds(item);
        return left < 0 ? "" : dev.daysidestation.dayside.shellkit.TimeLeft.compact(left);
    }

    /**
     * What is left, seconds, the way the old row said it: a counted text part (a poem, a talk) its own part, else
     * the whole book from its place; -1 when no length is known.
     */
    static long leftSeconds(JSONObject item) {
        if (!ContinueRow.textLine(item).isEmpty()) return Math.max(0, item.optLong("duration") - item.optLong("playhead"));
        if (!item.has("remainingSec") && item.optLong("duration") <= 0) return -1;
        return ContinueRow.leftSeconds(item);
    }

    /** TalkBack's card: "Godzilla, 43 min left, 55 % watched" ("listened" for audio). */
    static String spoken(String title, JSONObject item, boolean video, float share) {
        StringBuilder b = new StringBuilder(title);
        if (video && item.optBoolean("upNext", false)) b.append(", up next");
        else {
            long left = video ? item.optLong("leftSec", 0) : leftSeconds(item);
            if (left >= 0 && (left > 0 || !video)) b.append(", ").append(dev.daysidestation.dayside.shellkit.TimeLeft.words(left));
        }
        int pct = Math.round(share * 100);
        if (pct > 0) b.append(", ").append(pct).append(" % ").append(video ? "watched" : "listened");
        return b.toString();
    }

    /** The card's small cast glyph: the item is playing now on another device home can name. */
    static boolean playingElsewhere(JSONObject item) {
        return ContinueRow.leftElsewhere(item) && "playing".equals(item.optString("deviceState", ""));
    }

    /** A picture this shape fills the tile: wider than tall by {@link #LANDSCAPE} (a known size only). */
    static boolean landscape(int w, int h) {
        return w > 0 && h > 0 && w >= h * LANDSCAPE;
    }

    /**
     * The tile's picture, in the owner's order (phone 392): the item's own picture when it is landscape (an
     * episode's or clip's still); else the film's or show's background art when it loaded and is landscape (a
     * proxy fallback that answers a poster or a collage is not); else the cover blurred behind itself. "" when
     * nothing loaded (the glyph stays). Sizes are the loaded pictures' (0 for none).
     */
    static String pick(int ownW, int ownH, int backW, int backH) {
        if (landscape(ownW, ownH)) return STILL;
        if (landscape(backW, backH)) return BACKDROP;
        return ownW > 0 && ownH > 0 || backW > 0 && backH > 0 ? BLURRED : "";
    }

    /** The cover drawn whole on the blurred tile: its width at the tile's full height, never wider than the tile. */
    static int wholeWidth(int tileW, int tileH, int picW, int picH) {
        if (picW <= 0 || picH <= 0 || tileW <= 0 || tileH <= 0) return 0;
        return Math.max(1, Math.min(tileW, Math.round(tileH * (picW / (float) picH))));
    }

    /**
     * A box blur of {@code px} (ARGB, {@code w} x {@code h}) in place, {@code passes} times each way (three passes
     * is close to a Gaussian). {@code r} is the radius in pixels; the edges repeat their last pixel.
     */
    static void blur(int[] px, int w, int h, int r, int passes) {
        if (r <= 0 || w <= 0 || h <= 0 || px.length < w * h) return;
        int[] tmp = new int[Math.max(w, h)];
        for (int p = 0; p < passes; p++) {
            for (int y = 0; y < h; y++) blurLine(px, y * w, 1, w, r, tmp);
            for (int x = 0; x < w; x++) blurLine(px, x, w, h, r, tmp);
        }
    }

    private static void blurLine(int[] px, int start, int step, int n, int r, int[] tmp) {
        int win = 2 * r + 1;
        long a = 0, red = 0, g = 0, b = 0;
        for (int i = -r; i <= r; i++) {
            int c = px[start + Math.max(0, Math.min(n - 1, i)) * step];
            a += c >>> 24; red += (c >> 16) & 0xff; g += (c >> 8) & 0xff; b += c & 0xff;
        }
        for (int i = 0; i < n; i++) {
            tmp[i] = (int) (a / win) << 24 | (int) (red / win) << 16 | (int) (g / win) << 8 | (int) (b / win);
            int out = px[start + Math.max(0, i - r) * step], in = px[start + Math.min(n - 1, i + r + 1) * step];
            a += (in >>> 24) - (out >>> 24);
            red += ((in >> 16) & 0xff) - ((out >> 16) & 0xff);
            g += ((in >> 8) & 0xff) - ((out >> 8) & 0xff);
            b += (in & 0xff) - (out & 0xff);
        }
        for (int i = 0; i < n; i++) px[start + i * step] = tmp[i];
    }

    /** Counts of tile kinds, for home.continue.art: {"backdrop":2,"blurred":1}. */
    static java.util.Map<String, Integer> artCounts(java.util.Collection<String> kinds) {
        java.util.Map<String, Integer> n = new java.util.TreeMap<>();
        for (String k : kinds) if (k != null && !k.isEmpty()) n.merge(k, 1, Integer::sum);
        return n;
    }

    /** home.continue's kinds: "audio:2,episode:1,film:1". */
    static String kinds(List<Row> rows) {
        java.util.Map<String, Integer> n = new java.util.TreeMap<>();
        for (Row r : rows) n.merge(r.kind(), 1, Integer::sum);
        StringBuilder b = new StringBuilder();
        for (java.util.Map.Entry<String, Integer> e : n.entrySet()) b.append(b.length() == 0 ? "" : ",").append(e.getKey()).append(':').append(e.getValue());
        return b.toString();
    }

    /** How far in, 0 to 1, from seconds played of seconds long. */
    static float share(long played, long duration) {
        return duration > 0 ? Math.max(0f, Math.min(1f, played / (float) duration)) : 0f;
    }
}
