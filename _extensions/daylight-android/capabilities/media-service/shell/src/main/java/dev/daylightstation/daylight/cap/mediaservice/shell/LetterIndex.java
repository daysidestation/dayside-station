package dev.daylightstation.daylight.cap.mediaservice.shell;

import org.json.JSONObject;

import java.text.Normalizer;
import java.util.List;
import java.util.Locale;

/**
 * A long browse level's A–Z index (owner, 2026-12-15: a vertical drag slider on the right, not a strip of letters
 * over the list). The letters, the letter a row sorts under, where a letter's rows start among the rows loaded,
 * whether a level reads in title order (then the index covers the whole level: a letter not loaded yet is asked
 * of home by the payload's {@code seek}), and the ids of the pages a window of the level reads. Pure.
 */
final class LetterIndex {
    private LetterIndex() { }

    /** The rail's letters, top to bottom: '#' (digits and the rest) first, as home sorts them. */
    static final String LETTERS = "#ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    /** A level of fewer loaded rows than this, all of it loaded, has no rail. */
    static final int MIN_ROWS = 40;
    /** The page a level reads at a time (the payload's page size). */
    static final int PAGE = 50;

    /** The first letter a row sorts under: a leading "The ", "A " or "An " left out (as home and Plex sort), accents folded. */
    static char letterOf(String title) {
        String t = sortKey(title);
        if (t.isEmpty()) return '#';
        char c = Character.toUpperCase(t.charAt(0));
        return c >= 'A' && c <= 'Z' ? c : '#';
    }

    /** A title as it sorts: lower case, accents folded, a leading article left out (home's sortTitle). */
    static String sortKey(String title) {
        String t = Normalizer.normalize(title == null ? "" : title.trim(), Normalizer.Form.NFD).replaceAll("\\p{M}+", "").toLowerCase(Locale.ROOT);
        if (t.startsWith("the ")) t = t.substring(4);
        else if (t.startsWith("an ")) t = t.substring(3);
        else if (t.startsWith("a ")) t = t.substring(2);
        return t.trim();
    }

    /** Whether a row is a title of the level (not its More or Earlier row, not a heading). */
    static boolean content(JSONObject r) {
        return !r.optString("id").startsWith("m:") && !"section".equals(r.optString("kind"));
    }

    /**
     * Whether the rows read in title order (a few out of place allowed: an accented or oddly punctuated title
     * that home sorts its own way). Rows under '#' are not counted. Fewer than two letters cannot tell: false.
     */
    static boolean sorted(List<JSONObject> rows) {
        char prev = 0;
        int counted = 0, backwards = 0;
        java.util.Set<Character> letters = new java.util.HashSet<>();
        for (JSONObject r : rows) {
            if (!content(r)) continue;
            char c = letterOf(r.optString("title"));
            if (c == '#') continue;
            counted++;
            letters.add(c);
            if (prev != 0 && c < prev) backwards++;
            prev = c;
        }
        return letters.size() >= 2 && backwards <= Math.max(1, counted / 20);
    }

    /** The index of the first loaded title at or after {@code letter} (sorted rows), or -1 when every one is before it. */
    static int firstAtOrAfter(List<JSONObject> rows, char letter) {
        for (int i = 0; i < rows.size(); i++) {
            JSONObject r = rows.get(i);
            if (content(r) && letterOf(r.optString("title")) >= letter) return i;
        }
        return -1;
    }

    /** The index of the first loaded title under {@code letter} (rows in any order), or -1. */
    static int firstUnder(List<JSONObject> rows, char letter) {
        for (int i = 0; i < rows.size(); i++) {
            JSONObject r = rows.get(i);
            if (content(r) && letterOf(r.optString("title")) == letter) return i;
        }
        return -1;
    }

    /** The index of the first title among the rows, or -1. */
    static int firstContent(List<JSONObject> rows) {
        for (int i = 0; i < rows.size(); i++) if (content(rows.get(i))) return i;
        return -1;
    }

    /** Which letters the loaded titles start with, as a mask over {@link #LETTERS}. */
    static boolean[] present(List<JSONObject> rows) {
        boolean[] on = new boolean[LETTERS.length()];
        for (JSONObject r : rows) if (content(r)) on[LETTERS.indexOf(letterOf(r.optString("title")))] = true;
        return on;
    }

    /** The letter under a touch {@code y} along a rail {@code height} tall with {@code pad} px at each end. */
    static int indexAt(float y, float height, float pad) {
        float span = Math.max(1f, height - 2 * pad);
        int i = (int) Math.floor((y - pad) / span * LETTERS.length());
        return Math.max(0, Math.min(LETTERS.length() - 1, i));
    }

    /** The level's size as its More row says it (the payload's {@code total}), or -1 when there is no More row or it does not say. */
    static int totalOf(List<JSONObject> rows) {
        for (int i = rows.size() - 1; i >= 0; i--) {
            JSONObject r = rows.get(i);
            if (r.optString("id").startsWith("m:") && !r.optBoolean("earlier")) return r.optInt("total", -1);
        }
        return -1;
    }

    /** Whether the level has titles not loaded: a More row, or a window that starts past its first title. */
    static boolean more(List<JSONObject> rows, int windowStart) {
        if (windowStart > 0) return true;
        for (JSONObject r : rows) if (r.optString("id").startsWith("m:")) return true;
        return false;
    }

    /**
     * Whether the index covers the whole level: it reads in title order and more of it is not loaded (a More row,
     * or a window that starts past its first title).
     */
    static boolean wholeLevel(List<JSONObject> rows, int windowStart) {
        return more(rows, windowStart) && sorted(rows);
    }

    /** The page id that reads a level from title {@code skip}: "m:&lt;skip&gt;|&lt;content id&gt;" (the payload's More id). */
    static String pageId(String levelId, int skip) {
        String cid = levelId == null ? "" : levelId.startsWith("c:") ? levelId.substring(2) : levelId;
        return "m:" + Math.max(0, skip) + "|" + cid;
    }

    /** The Earlier row over a window that starts at title {@code windowStart}: it reads the page before. */
    static JSONObject earlierRow(String levelId, int windowStart) {
        try {
            return new JSONObject().put("id", pageId(levelId, Math.max(0, windowStart - PAGE))).put("title", "Earlier titles")
                    .put("earlier", true).put("browsable", true).put("start", Math.max(0, windowStart - PAGE));
        } catch (org.json.JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
