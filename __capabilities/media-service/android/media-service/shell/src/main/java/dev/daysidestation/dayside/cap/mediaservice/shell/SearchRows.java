package dev.daysidestation.dayside.cap.mediaservice.shell;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * How a search drawn as its sources answer grows, pure. Each row and heading on screen has a
 * key; a new state of the same search is drawn by inserting only what is new, so a row the
 * person may be about to tap never moves up or is rebuilt under their finger. When what is
 * shown is not kept, in order, in the new state, the page is drawn again whole.
 */
final class SearchRows {
    private SearchRows() { }

    static boolean current(int request, int generation) {
        return request == generation;
    }

    /** The leading rows' group: always whole. */
    static final String TOP = "top";
    /** Rows a group below the top results shows before See all. */
    static final int GROUP_ROWS = 3;

    /** How many of a group's {@code count} rows are drawn. Never fewer as a group grows, so no drawn row goes away. */
    static int shown(String group, int count, boolean opened) {
        return opened || TOP.equals(group) || count <= GROUP_ROWS ? count : GROUP_ROWS;
    }

    /**
     * The positions in {@code next} of the keys to insert (ascending: inserting in this order at
     * these positions gives {@code next}), or null when {@code shown} is not an in-order part of
     * {@code next} (a key gone or moved) or a key repeats.
     */
    static int[] inserts(List<String> shown, List<String> next) {
        Set<String> seen = new HashSet<>();
        for (String k : next) if (!seen.add(k)) return null;
        int[] out = new int[next.size()];
        int n = 0, p = 0;
        for (int i = 0; i < next.size(); i++) {
            if (p < shown.size() && shown.get(p).equals(next.get(i))) { p++; continue; }
            out[n++] = i;
        }
        if (p != shown.size()) return null;
        int[] trimmed = new int[n];
        System.arraycopy(out, 0, trimmed, 0, n);
        return trimmed;
    }
}
