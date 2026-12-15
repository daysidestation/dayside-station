package dev.daylightstation.daylight.cap.mediaservice;

import java.text.Normalizer;
import java.util.Locale;

/**
 * Where a title-ordered level reaches a letter or a beginning of a title (the phone's A–Z rail and its scoped
 * search on a long level, owner 2026-12-15): home's shelves are sorted by title (the library route's sortTitle,
 * a leading article left out) and a Plex library by its titleSort, so the first title at or after a prefix is
 * found by halving, one title read per step (about 14 reads for 11,000 titles). Pure: the reads are the caller's.
 */
final class LevelSeek {
    private LevelSeek() { }

    /** One title of the level by its place (0-based), or null past its end. */
    interface Probe { String titleAt(int skip) throws Exception; }

    /** A title as home sorts it: lower case, accents folded, a leading "the", "a" or "an" left out. */
    static String key(String title) {
        String t = Normalizer.normalize(title == null ? "" : title.trim(), Normalizer.Form.NFD).replaceAll("\\p{M}+", "").toLowerCase(Locale.ROOT);
        if (t.startsWith("the ")) t = t.substring(4);
        else if (t.startsWith("an ")) t = t.substring(3);
        else if (t.startsWith("a ")) t = t.substring(2);
        return t.trim();
    }

    /**
     * The place of the first of {@code total} titles whose sort key is at or after {@code prefix}'s; {@code total}
     * when none is. "#" or an empty prefix is the level's start.
     */
    static int lowerBound(String prefix, int total, Probe probe) throws Exception {
        String want = key(prefix);
        if (want.isEmpty() || "#".equals(want) || total <= 0) return 0;
        int lo = 0, hi = total;
        while (lo < hi) {
            int mid = (lo + hi) >>> 1;
            String title = probe.titleAt(mid);
            if (title == null) { hi = mid; continue; }
            if (key(title).compareTo(want) < 0) lo = mid + 1; else hi = mid;
        }
        return lo;
    }
}
