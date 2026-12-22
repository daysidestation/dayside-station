package dev.daysidestation.dayside.cap.mediaservice.shell;

import org.json.JSONObject;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * How a browse level lays out its rows (owner, 2026-12-15: "grid instead of list is generally better"), chosen
 * from the rows themselves. Films, shows and seasons, or rows whose art home calls tall: a poster grid, three
 * across a phone. Rows with art of their own: a square cover grid, three across. Anything else (people, authors,
 * plain lists, rows that all share one picture): two columns of compact text rows with no cover. A level of
 * numbered parts, a detail page, a text page or search keeps its own rows ({@link #ROWS}); BrowseActivity decides
 * that before asking. Pure.
 */
final class LevelShape {
    private LevelShape() { }

    enum Shape { ROWS, POSTERS, COVERS, TEXT }

    /** A poster or cover cell: at least this wide (three across a 360 or 412 dp phone), at most this many across. */
    static final int ART_MIN_DP = 100, ART_MAX_COLUMNS = 8;
    /** A text cell: at least this wide (two across a phone), at most this many across. */
    static final int TEXT_MIN_DP = 156, TEXT_MAX_COLUMNS = 4;
    /** Between cells across, and between rows of art cells (a text cell's own padding spaces its rows). */
    static final int GAP_DP = 8, ART_ROW_GAP_DP = 12;
    /** A compact text cell's least height: a touch target. */
    static final int TEXT_MIN_HEIGHT_DP = 48;
    /** Fewer content rows than this with one picture between them still count their art. */
    static final int SHARED_ART_MIN_ROWS = 4;

    /**
     * The shape of a browse level's rows. {@code rowKinds}: each row's kind as the page resolves it (its own, else
     * the page's child kind), in the rows' order; a More row ("m:") and a section heading do not count.
     */
    static Shape of(List<JSONObject> rows, List<String> rowKinds) {
        int content = 0, video = 0, tall = 0, art = 0, people = 0;
        Set<String> pictures = new HashSet<>();
        for (int i = 0; i < rows.size(); i++) {
            JSONObject r = rows.get(i);
            String id = r.optString("id");
            if (id.startsWith("m:") || "section".equals(r.optString("kind"))) continue;
            content++;
            String vk = r.optBoolean("video") ? r.optString("kind", "") : "";
            if ("movie".equals(vk) || "show".equals(vk) || "season".equals(vk)) video++;
            String url = r.optString("artUrl", "");
            // A tall row with no picture (a genre, a decade) is a name: it never makes the level a wall of empty posters.
            if ("tall".equals(r.optString("artShape")) && !url.isEmpty()) tall++;
            if (!url.isEmpty()) { art++; pictures.add(url); }
            String k = i < rowKinds.size() ? MediaKind.normal(rowKinds.get(i)) : "";
            // An author is a person whatever address their portrait has (it is often empty). A Talks shelf's rows are
            // taken for speakers, but those with a picture are its conferences and series: covers, not names.
            if ("author".equals(k) || ("speaker".equals(k) && url.isEmpty())) people++;
        }
        if (content == 0) return Shape.ROWS;
        if (2 * people > content) return Shape.TEXT;
        if (2 * video >= content || 2 * tall > content) return Shape.POSTERS;
        boolean shared = content >= SHARED_ART_MIN_ROWS && pictures.size() <= 1;
        return 2 * art > content && !shared ? Shape.COVERS : Shape.TEXT;
    }

    /**
     * The picture a level of playable rows all share ({@code p:} ids, at least two, one picture between them), or
     * null: such a level is an album (a conference's talks, a program's tracks, a book of poems), drawn as one,
     * its cover once over its list, never a grid of the same picture or two columns of names.
     */
    static String albumArt(List<JSONObject> rows) {
        int content = 0;
        String picture = null;
        for (JSONObject r : rows) {
            String id = r.optString("id");
            if (id.startsWith("m:") || "section".equals(r.optString("kind"))) continue;
            if (!id.startsWith("p:")) return null;
            String url = r.optString("artUrl", "");
            if (url.isEmpty()) return null;
            if (picture == null) picture = url;
            else if (!picture.equals(url)) return null;
            content++;
        }
        return content >= 2 ? picture : null;
    }

    /** The least cell width of a shape, dp (0 for the plain rows, which BrowseActivity sizes itself). */
    static int minDp(Shape s) {
        switch (s) {
            case POSTERS: case COVERS: return ART_MIN_DP;
            case TEXT: return TEXT_MIN_DP;
            default: return 0;
        }
    }

    /** The most columns of a shape. */
    static int maxColumns(Shape s) {
        switch (s) {
            case POSTERS: case COVERS: return ART_MAX_COLUMNS;
            case TEXT: return TEXT_MAX_COLUMNS;
            default: return 1;
        }
    }

    /** Whether the shape is cells inside the page margins (not flat rows reaching into them). */
    static boolean grid(Shape s) { return s != Shape.ROWS; }

    /** A cell's art, height over width: 2:3 for a poster, square for a cover. */
    static float artRatio(Shape s) { return s == Shape.POSTERS ? 1.5f : 1f; }
}
