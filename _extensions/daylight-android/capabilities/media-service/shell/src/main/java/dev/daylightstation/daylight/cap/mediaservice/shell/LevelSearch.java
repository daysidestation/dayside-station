package dev.daylightstation.daylight.cap.mediaservice.shell;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * A search of one level only (owner, 2026-12-15: "enter hymns and songs, search for something, then see results"):
 * a shelf, a songbook, an author list. A level of at most {@link #SMALL} titles (or one not in title order) is read
 * whole once and its titles matched word by word; a longer one in title order is searched by the start of a title
 * (the payload's seek, as the A–Z rail: "tolk" finds Tolkien among 11,000). A songbook's number goes to that song.
 * The words and the matching. Pure.
 */
final class LevelSearch {
    private LevelSearch() { }

    /** A level this long or shorter is read whole and matched anywhere in a title. */
    static final int SMALL = 1000;
    /** A search by a title's start reads at most this many pages from where it lands. */
    static final int PREFIX_PAGES = 4;
    /** A pause in typing this long searches. */
    static final long DEBOUNCE_MS = 250;

    /** How a level is searched. */
    enum Way { LOADED, WHOLE, PREFIX }

    /**
     * {@code more}: the level has titles not loaded; {@code total}: its size as its More row says (-1 unknown);
     * {@code sorted}: it reads in title order.
     */
    static Way way(boolean more, int total, boolean sorted) {
        if (!more) return Way.LOADED;
        if (sorted && (total < 0 || total > SMALL)) return Way.PREFIX;
        return Way.WHOLE;
    }

    /** A title as it is matched: lower case, accents folded, "&amp;" as "and", single spaces. */
    static String fold(String s) {
        String t = java.text.Normalizer.normalize(s == null ? "" : s, java.text.Normalizer.Form.NFD).replaceAll("\\p{M}+", "")
                .toLowerCase(java.util.Locale.ROOT).replace("&", " and ");
        return t.replaceAll("[^\\p{L}\\p{N}']+", " ").trim();
    }

    /** Only digits: a songbook's number. */
    static boolean isNumber(String q) {
        String t = q == null ? "" : q.trim();
        return !t.isEmpty() && t.length() <= 5 && t.chars().allMatch(Character::isDigit);
    }

    /** Whether every word of {@code query} is in the row's title (in any order). */
    static boolean matches(JSONObject row, String query) {
        String title = fold(row.optString("title"));
        for (String w : fold(query).split(" ")) if (!w.isEmpty() && !title.contains(w)) return false;
        return true;
    }

    /** Whether the row's title, as it sorts, starts with {@code query}'s. */
    static boolean startsWith(JSONObject row, String query) {
        String want = LetterIndex.sortKey(query);
        return !want.isEmpty() && LetterIndex.sortKey(row.optString("title")).startsWith(want);
    }

    /** The titles among {@code rows} that match (More and Earlier rows and headings never do). */
    static List<JSONObject> found(List<JSONObject> rows, String query) {
        List<JSONObject> out = new ArrayList<>();
        for (JSONObject r : rows) if (LetterIndex.content(r) && matches(r, query)) out.add(r);
        return out;
    }

    /** What the status line says of a search: "12 found", "Nothing here matches “x”". */
    static String words(int count, String query, Way way) {
        if (count > 0) return count + " found";
        String q = query == null ? "" : query.trim();
        return way == Way.PREFIX ? "No title starts with “" + q + "”" : "Nothing here matches “" + q + "”";
    }
}
