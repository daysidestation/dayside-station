package dev.daylightstation.daylight.cap.widgets.shell;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * The Play tab's one "Continue" list (owner, phones 391 and 392): what this household is in the middle of, audio
 * and video together, newest first. One row type: one 16:9 picture tile (the item's own landscape still, else
 * the film's or show's landscape art, else the cover whole on a blurred, darkened copy of itself; ContinueArt),
 * the text column 16 dp after it at the same x on every row, the title, one second line and the bar. The top 3
 * rows (fewer when 3 whole rows do not fit above the mini player), then "N more", which opens the rest in place.
 * Pure.
 */
final class ContinueList {
    private ContinueList() { }

    /** The picture tile, dp: 16:9 at the row's art height (a 64 dp tall tile is 114 dp wide). */
    static final int SLOT_W_DP = 114, SLOT_H_DP = 64;
    /** Every row: the tile and 8 dp above and below. */
    static final int ROW_DP = SLOT_H_DP + 16;
    /** Between the tile and the text column, on every row. */
    static final int GUTTER_DP = 16;
    /** The "N more" / "Show fewer" row: one line, at least a touch target tall. */
    static final int MORE_DP = 48;
    /** Rows shown before "N more" (owner, phone 392). Expanded or not is never remembered: home opens at this. */
    static final int CAP = 3;

    /** Which picture a row's tile shows (home.continue.art's kinds). */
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

    /**
     * How many rows to show collapsed: the top {@link #CAP}, then "N more" when there are more. Where even those
     * do not fit in {@code availPx} (from under the heading to the mini player's top) with the "more" row under
     * them, fewer whole rows, at least one. {@code availPx} -1 (not laid out yet): the cap.
     */
    static int shown(int availPx, int rowPx, int morePx, int total) {
        if (total <= 0) return 0;
        int n = Math.min(CAP, total);
        if (availPx <= 0 || rowPx <= 0) return n;
        while (n > 1 && (long) n * rowPx + (total > n ? morePx : 0) > availPx) n--;
        return n;
    }

    /** The "more" row's words: "4 more" collapsed, "Show fewer" open; "" when there is nothing past the cap. */
    static String moreWords(int total, int shown, boolean expanded) {
        if (total <= shown) return "";
        return expanded ? "Show fewer" : (total - shown) + " more";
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

    /**
     * {@code line} cut to fit {@code widthPx} at a word: the words that fit, then "…" (never a cut inside a
     * word). A first word too long alone is cut where it fits.
     */
    static String fitAtWord(String line, float widthPx, java.util.function.ToDoubleFunction<String> measure) {
        if (line == null || line.isEmpty() || measure.applyAsDouble(line) <= widthPx) return line == null ? "" : line;
        String ell = "…";
        String[] words = line.split(" ");
        StringBuilder kept = new StringBuilder();
        for (String w : words) {
            String next = kept.length() == 0 ? w : kept + " " + w;
            String trimmed = next.replaceAll("[\\s·,]+$", "");
            if (measure.applyAsDouble(trimmed + ell) > widthPx) break;
            kept.setLength(0);
            kept.append(next);
        }
        if (kept.length() == 0) {
            int n = line.length();
            while (n > 1 && measure.applyAsDouble(line.substring(0, n) + ell) > widthPx) n--;
            return line.substring(0, n) + ell;
        }
        return kept.toString().replaceAll("[\\s·,]+$", "") + ell;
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
