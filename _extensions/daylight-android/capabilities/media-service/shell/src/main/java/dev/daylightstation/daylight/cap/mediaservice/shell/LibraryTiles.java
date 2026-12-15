package dev.daylightstation.daylight.cap.mediaservice.shell;

/**
 * The phone's Library page as tiles (phone 395; the payload's LibraryShelves reads home's answer): four columns of
 * square tiles, each the shelf's art (a clay emblem on the page's own colour) or, without art, a mosaic of its
 * newest covers, its title and word under it; a small heading over each group; "Your lists" as a lighter band of
 * chips at the foot. The maths and words. Pure.
 */
final class LibraryTiles {
    private LibraryTiles() { }

    /** Four columns, 8 dp apart, in the page's 16 dp margins; the same 8 dp between rows of tiles. */
    static final int COLUMNS = 4, GAP_DP = 8;
    /** Under the square: the title's and the word's lines start this far below it. */
    static final int TEXT_GAP_DP = 6;
    /** A list chip: at least a touch target tall; 2 to 4 across, each at least this wide. */
    static final int CHIP_MIN_DP = 48, CHIP_WIDE_DP = 140, CHIP_ICON_DP = 20;

    /** A tile's width (and its square's side), px: {@code COLUMNS} across {@code contentPx} with a gap between each. */
    static int tileWidth(int contentPx, int gapPx) {
        return Math.max(1, (contentPx - (COLUMNS - 1) * gapPx) / COLUMNS);
    }

    /** How many list chips across {@code contentDp}: as many 140 dp chips as fit, 2 to 4. */
    static int chipColumns(int contentDp) {
        return Math.max(2, Math.min(4, contentDp / CHIP_WIDE_DP));
    }

    /** The art at the tile's own pixel size: {@code ?w=} (or {@code &w=}) on the art's URL. */
    static String sized(String url, int px) {
        if (url == null || url.isEmpty() || px <= 0) return url == null ? "" : url;
        return url + (url.indexOf('?') >= 0 ? "&" : "?") + "w=" + px;
    }

    /**
     * The mosaic's cells for {@code n} covers, each {l, t, r, b} in a unit square: 4 a 2 x 2 grid; 3 a full-height
     * left half and two quarters on the right; 2 two halves side by side; 1 the whole square; 0 none (the glyph).
     */
    static float[][] cells(int n) {
        switch (Math.max(0, Math.min(4, n))) {
            case 1: return new float[][] { { 0, 0, 1, 1 } };
            case 2: return new float[][] { { 0, 0, .5f, 1 }, { .5f, 0, 1, 1 } };
            case 3: return new float[][] { { 0, 0, .5f, 1 }, { .5f, 0, 1, .5f }, { .5f, .5f, 1, 1 } };
            case 4: return new float[][] { { 0, 0, .5f, .5f }, { .5f, 0, 1, .5f }, { 0, .5f, .5f, 1 }, { .5f, .5f, 1, 1 } };
            default: return new float[0][];
        }
    }

    /** The part of a {@code picW} x {@code picH} picture that fills a {@code cellW} x {@code cellH} cell: its centre, never stretched. */
    static int[] crop(int picW, int picH, int cellW, int cellH) {
        if (picW <= 0 || picH <= 0 || cellW <= 0 || cellH <= 0) return new int[] { 0, 0, Math.max(0, picW), Math.max(0, picH) };
        float want = cellW / (float) cellH;
        if (picW / (float) picH > want) {
            int w = Math.max(1, Math.round(picH * want));
            return new int[] { (picW - w) / 2, 0, (picW - w) / 2 + w, picH };
        }
        int h = Math.max(1, Math.round(picW / want));
        return new int[] { 0, (picH - h) / 2, picW, (picH - h) / 2 + h };
    }

    /** TalkBack's tile: "Films, Evenings"; the title alone with no word (an "Other" tile). */
    static String spoken(String title, String word) {
        return word == null || word.isEmpty() ? title : title + ", " + word;
    }

    /** The glyph a tile with no picture shows, by the shelf's kind (CoverGlyph.Kind's name). */
    static String glyph(String kind) {
        if (kind == null) return "ALBUM";
        switch (kind) {
            case "film": case "show": case "clip": return "VIDEO";
            case "book": case "talks": case "sessions": case "poems": case "scripture": return "BOOK";
            case "hymns": case "songs": return "HYMN";
            case "collection": return "PLAYLIST";
            default:
                // A course is a book of lessons (its word is the Lexicon's to say).
                return dev.daylightstation.daylight.shellkit.Lexicon.classify(kind, "", "") == dev.daylightstation.daylight.shellkit.Lexicon.Kind.COURSE ? "BOOK" : "ALBUM";
        }
    }

    /** A list chip's icon by home's name for it (playlist, schedule, bookmark, list); a list's glyph otherwise. */
    static String icon(String name) {
        if (name == null) return "list";
        switch (name) {
            case "playlist": return "playlist";
            case "schedule": return "timer";
            case "bookmark": return "flag";
            default: return "list";
        }
    }
}
