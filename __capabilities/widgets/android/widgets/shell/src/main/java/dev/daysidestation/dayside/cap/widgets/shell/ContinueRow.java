package dev.daysidestation.dayside.cap.widgets.shell;

import dev.daysidestation.dayside.shellkit.Lexicon;
import dev.daysidestation.dayside.shellkit.MediaFacts;
import dev.daysidestation.dayside.shellkit.PlayButton;

import org.json.JSONObject;

/**
 * The words of a Continue listening row on the Play tab (lookup spec §13): one row per book,
 * so its line says which part it is in and what is left in the whole book
 * ("William Shakespeare · Part 2 of 5 · 1 h 30 min left"), and the one-time review row's
 * label for older entries. Pure.
 */
final class ContinueRow {
    private ContinueRow() { }

    /** What is left: in the book when home says (remainingSec), else in the part. */
    static long leftSeconds(JSONObject row) {
        if (row.has("remainingSec")) return Math.max(0, row.optLong("remainingSec"));
        return Math.max(0, row.optLong("duration") - row.optLong("playhead"));
    }

    /** "Part 2 of 5 · 1 h 30 min left", or the time left alone for a single item. */
    static String progress(JSONObject row) {
        // A text collection's part, in home's words ("Poem 70 of 74 · 1 min left in poem", readalong spec 8.4).
        String said = textLine(row);
        if (!said.isEmpty()) return said;
        // Else the payload's (a scripture part home names itself: "Chapter 32 of 63", a D&C "Section 4 of 138").
        if (!row.optString("textLine", "").isEmpty()) return row.optString("textLine");
        // No length known (no remaining time and no duration): no time is said, never "under a minute".
        boolean known = row.has("remainingSec") || row.optLong("duration") > 0;
        String left = known ? PhoneHomeActivity.timeLeft(leftSeconds(row)) : "";
        int n = row.optInt("partIndex", 0), of = row.optInt("partCount", 0);
        String part = n > 0 && of > 1 ? "Part " + n + " of " + of : "";
        return part.isEmpty() ? left : left.isEmpty() ? part : part + " · " + left;
    }

    /** What home said the part the row plays is (the payload's {@code media} block); NONE when it said nothing. */
    private static MediaFacts media(JSONObject row) { return MediaFacts.of(row.optJSONObject("media")); }

    /**
     * A text collection's counted part (a poem, a talk; Lexicon.ordinal) and what is left of it; "" when home names
     * the part itself (a scripture chapter's partTitle), the part is not counted or its length is not known.
     */
    static String textLine(JSONObject row) {
        String textKind = row.optString("textKind", "");
        if (textKind.isEmpty() || !row.optString("partTitle", "").isEmpty() && "scripture".equals(textKind)) return "";
        int n = row.optInt("partIndex", 0), of = row.optInt("partCount", 0);
        long duration = row.optLong("duration", 0);
        if (n <= 0 || of <= 1 || duration <= 0) return "";
        Lexicon.Words w = media(row).words();
        long left = Math.max(0, duration - row.optLong("playhead", 0));
        return w.ordinal(n, of) + " · " + dev.daysidestation.dayside.shellkit.TimeLeft.amount(left) + " left in " + w.unit;
    }

    /** The row's second line: the author (never the title again), then the progress, then where it was left ("In office"). */
    static String line(JSONObject row) {
        String by = row.optString("subtitle", ""), title = row.optString("title", "");
        String p = progress(row);
        String said = by.isEmpty() || by.equalsIgnoreCase(title) ? p : p.isEmpty() ? by : by + " · " + p;
        return withPlace(said, row);
    }

    /** {@code line} with " · In office" when home says the row was left on another device. */
    static String withPlace(String line, JSONObject row) {
        String place = place(row);
        if (place.isEmpty()) return line == null ? "" : line;
        return line == null || line.isEmpty() ? place : line + " · " + place;
    }

    /** "In office" (PlaceLabel) for a row home says was left on another device; "" for none (or this phone). */
    static String place(JSONObject row) {
        return dev.daysidestation.dayside.shellkit.PlaceLabel.of(row == null ? null : row.optJSONObject("device"));
    }

    /** Home says the row was left on another device it can name (long-press offers Resume on this phone). */
    static boolean leftElsewhere(JSONObject row) {
        return !place(row).isEmpty() && !targetOf(row).isEmpty();
    }

    /** This phone, as the detail pages' chip names it (PlayButton.PHONE). */
    static final String PHONE = "local";

    /**
     * Where a tap on a Continue card or row goes (owner, phone 369, 2026-12-11): ALWAYS the item's course or
     * collection page, never a device's Now playing. The page's play button comes armed: what it resumes
     * ({@code armHead} "Resume 70", {@code armTime} "1 min left") and where ({@code target}: the device the
     * row names, else this phone). One more tap continues it where it was left; the chip can change it first.
     */
    static final class Page {
        /** Browse's level: its parent id and kind, and the header's words until the page's own arrive. */
        String parent = "", kind = "", title = "", subtitle = "", art = "";
        /** No book of its own known: the page is the part's album, asked of home first (openBookOf). */
        boolean lookup;
        /** What the button resumes: its play node, its content id, its words and its text kind ("" for none). */
        String armId = "", armContent = "", armHead = "", armTime = "", armTextKind = "";
        /** An "Up next" card: the button starts its episode at the beginning. */
        boolean armNext;
        /** Home's words for what the button resumes, so the page has them on its first frame. */
        MediaFacts media = MediaFacts.NONE;
        /** Where it plays: a screen's target id or {@link #PHONE}, and the screen's full name ("" for the phone). */
        String target = PHONE, targetName = "";
    }

    /**
     * @param video a Continue watching row (a film or an episode); else a Continue listening row (a book, a
     *              text collection, a single long item)
     */
    static Page page(JSONObject row, boolean video) {
        Page p = new Page();
        String id = row.optString("id", ""), cid = row.optString("contentId", "");
        p.art = row.optString("art", "");
        p.armId = id;
        p.armContent = cid;
        p.media = media(row);
        if (!targetOf(row).isEmpty()) { p.target = targetOf(row); p.targetName = targetNameOf(row); }
        if (video) {
            p.armNext = row.optBoolean("upNext", false);
            int bar = id.indexOf('|');
            if ("episode".equals(row.optString("kind")) && id.startsWith("p:") && bar > 0) {
                // The season's page, armed on this episode; the season's name comes with the page.
                p.parent = "c:" + id.substring(bar + 1);
                p.kind = "season";
                p.subtitle = row.optString("title", "");
            } else {
                p.parent = id.isEmpty() ? "p:" + cid : id;
                p.kind = row.optString("kind", "movie").isEmpty() ? "movie" : row.optString("kind", "movie");
                p.title = row.optString("title", "");
                p.subtitle = row.optString("label", "");
            }
            return p;
        }
        p.title = row.optString("title", "");
        p.subtitle = row.optString("subtitle", "");
        String textKind = row.optString("textKind", "");
        p.armTextKind = textKind;
        if (!textKind.isEmpty()) {
            p.parent = "c:" + cid;
            p.kind = cid.startsWith("text:scripture/") ? "scripture-book" : "series";
        } else if (grouped(row)) {
            p.parent = "c:" + cid;
            p.kind = "book";
        } else {
            p.lookup = true;
        }
        int n = row.optInt("partIndex", 0);
        // "Resume poem 70": the part by home's word for it (phone 378: "Resume 70").
        if (n > 0 && row.optInt("partCount", 0) > 1) {
            String place = p.media.words().ordinal(n, 0);
            p.armHead = "Resume " + Character.toLowerCase(place.charAt(0)) + place.substring(1);
        } else p.armHead = "Resume";
        // What is left of the part it resumes when its length is known (a poem's minute), else of the whole.
        long duration = row.optLong("duration", 0);
        long left = duration > 0 && n > 0 ? Math.max(0, duration - row.optLong("playhead", 0)) : leftSeconds(row);
        p.armTime = duration > 0 || row.has("remainingSec") ? PhoneHomeActivity.timeLeft(left) : "";
        return p;
    }

    /** The device as Now playing names a target: a devices.yml key for "fleet:" ids, any other screen id whole; "" for none. */
    static String targetOf(JSONObject row) {
        JSONObject d = row == null ? null : row.optJSONObject("device");
        String id = d == null ? "" : d.optString("id", "");
        return id.startsWith("fleet:") ? id.substring("fleet:".length()) : id;
    }

    /** The device's full name (Now playing's target name). */
    static String targetNameOf(JSONObject row) {
        JSONObject d = row == null ? null : row.optJSONObject("device");
        return d == null ? "" : d.optString("name", targetOf(row));
    }

    /**
     * Resume on this phone is a move (the device paused, this phone at its place) when that device has
     * the item now, playing or paused; otherwise it is a plain resume here from where home has it.
     */
    static boolean resumeHereMoves(JSONObject row) {
        String state = row == null ? "" : row.optString("deviceState", "");
        return !targetOf(row).isEmpty() && ("playing".equals(state) || "paused".equals(state));
    }

    /** The ids a device's session may hold for this row (its part, then its book), comma-joined, for the pull. */
    static String pullIds(JSONObject row) {
        String play = row.optString("playContentId", ""), cid = row.optString("contentId", "");
        if (play.isEmpty() || play.equals(cid)) return cid;
        return cid.isEmpty() ? play : play + "," + cid;
    }

    /** "Review 3 older items" (the one-time row), or "" for none. */
    static String reviewLabel(int count) {
        if (count <= 0) return "";
        return "Review " + count + (count == 1 ? " older item" : " older items");
    }

    /** Whether the row is a book's part (its page is the book's own id; no lookup needed). */
    /**
     * What Resume on this phone plays (phone 377): a part of a book or collection in its list
     * ({@code p:<part>|<book>}), so the list is queued from it on; anything else as it is.
     */
    static String listPlayId(JSONObject row) {
        String id = row.optString("id", ""), cid = row.optString("contentId", "");
        if (!id.startsWith("p:") || id.indexOf('|') >= 0 || cid.isEmpty() || !grouped(row)) return id;
        return id + "|" + cid;
    }

    static boolean grouped(JSONObject row) {
        String play = row.optString("playContentId", "");
        return !play.isEmpty() && !play.equals(row.optString("contentId"));
    }
}
