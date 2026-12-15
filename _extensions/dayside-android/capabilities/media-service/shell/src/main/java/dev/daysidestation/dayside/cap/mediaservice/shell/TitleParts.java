package dev.daysidestation.dayside.cap.mediaservice.shell;

import java.util.List;

/**
 * A title's section and its own words (phone 370): when at least two titles of the same season (this one and
 * another) share the words before " - " or ": ", those words are the section and the rest is the title
 * ("The Goal of Sexual Integration - Introduction" is "Introduction" in "The Goal of Sexual Integration"). A prefix
 * only this title has stays in it; with no sibling titles nothing splits. A classical movement after ": " ("II.
 * Romance", "1. Allegro") splits from its work on its own. Pure.
 */
final class TitleParts {
    private static final String[] SEPARATORS = { " - ", ": " };

    final String section, title;

    private TitleParts(String section, String title) {
        this.section = section;
        this.title = title;
    }

    boolean split() { return !section.isEmpty(); }

    /** A movement after a work's ": ": a Roman numeral or a number, then a dot ("II. Romance", "1. Allegro"). */
    private static final java.util.regex.Pattern MOVEMENT = java.util.regex.Pattern.compile("^(?:[IVXLC]+|\\d+)\\.\\s+\\S.*");

    static TitleParts split(String title, List<String> siblings) {
        String t = title == null ? "" : title.trim();
        // A classical movement (phone 371): "Piano Concerto No. 1 ..., Op. 11: II. Romance. Larghetto" is the work
        // over "II. Romance. Larghetto", siblings or not.
        int colon = t.indexOf(": ");
        if (colon > 0) {
            String work = t.substring(0, colon).trim(), rest = t.substring(colon + 2).trim();
            if (!work.isEmpty() && MOVEMENT.matcher(rest).matches()) return new TitleParts(work, rest);
        }
        if (t.isEmpty() || siblings == null || siblings.isEmpty()) return new TitleParts("", t);
        for (String sep : SEPARATORS) {
            int at = t.indexOf(sep);
            if (at <= 0) continue;
            String prefix = t.substring(0, at).trim(), rest = t.substring(at + sep.length()).trim();
            if (prefix.isEmpty() || rest.isEmpty()) continue;
            for (String s : siblings) {
                String other = s == null ? "" : s.trim();
                if (!other.equals(t) && other.startsWith(prefix + sep)) return new TitleParts(prefix, rest);
            }
        }
        return new TitleParts("", t);
    }
}
