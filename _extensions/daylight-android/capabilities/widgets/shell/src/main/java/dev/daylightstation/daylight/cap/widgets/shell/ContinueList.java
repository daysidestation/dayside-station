package dev.daylightstation.daylight.cap.widgets.shell;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * The Play tab's one "Continue" list (owner, phone 391): what this household is in the middle of, audio and
 * video together, newest first. One row type: the cover in a fixed 16:9 slot (a still fills it; a square
 * cover or a 2:3 poster is drawn whole at the slot's full height, at its start), the text column at the
 * same x on every row, the title and one second line, the bar. As many whole rows as fit above the mini
 * player, then "See all". Pure.
 */
final class ContinueList {
    private ContinueList() { }

    /** The cover slot, dp: 16:9, so an episode's still fills it; a square is 64 x 64 in it, a 2:3 poster 44 x 64. */
    static final int SLOT_W_DP = 114, SLOT_H_DP = 64;
    /** Every row: the slot and 8 dp above and below. */
    static final int ROW_DP = SLOT_H_DP + 16;
    /** The "See all" row. */
    static final int MORE_DP = 48;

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
     * How many rows to show in {@code availPx} (from under the heading to the mini player's top): all when
     * they fit; else as many whole rows as fit with the "See all" row under them, at least one.
     */
    static int fits(int availPx, int rowPx, int morePx, int total) {
        if (total <= 0) return 0;
        if (availPx <= 0 || rowPx <= 0) return Math.min(total, 3);
        if ((long) total * rowPx <= availPx) return total;
        return Math.max(1, Math.min(total, (availPx - morePx) / rowPx));
    }

    /**
     * The cover's width in the slot, px: a picture at least as wide as the slot's shape fills it (cropped
     * to it); a narrower one (a square cover, a poster) is drawn whole at the slot's height. Nothing is
     * stretched, nothing left blank but the slot's end beside a narrow cover.
     */
    static int coverWidth(int slotW, int slotH, int picW, int picH) {
        if (picW <= 0 || picH <= 0 || slotW <= 0 || slotH <= 0) return slotW;
        float aspect = picW / (float) picH, slot = slotW / (float) slotH;
        if (aspect >= slot * 0.95f) return slotW;
        return Math.max(1, Math.min(slotW, Math.round(slotH * aspect)));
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
