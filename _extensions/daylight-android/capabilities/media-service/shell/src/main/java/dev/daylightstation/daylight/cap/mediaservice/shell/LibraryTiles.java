package dev.daylightstation.daylight.cap.mediaservice.shell;

/**
 * The phone's Library page as tiles (phone 395; the payload's LibraryShelves reads home's answer): four columns of
 * square tiles, each the shelf's art (a clay emblem on the page's own colour) or, without art, a mosaic of its
 * newest covers, its title (up to two lines) under it; a small heading over each group. The maths and words. Pure.
 */
final class LibraryTiles {
    private LibraryTiles() { }

    /** Four columns, 8 dp apart, in the page's 16 dp margins; the same 8 dp between rows of tiles. */
    static final int COLUMNS = 4, GAP_DP = 8;
    /** Under the square: the title's and the word's lines start this far below it. */
    static final int TEXT_GAP_DP = 6;

    /** A tile's width (and its square's side), px: {@code COLUMNS} across {@code contentPx} with a gap between each. */
    static int tileWidth(int contentPx, int gapPx) {
        return Math.max(1, (contentPx - (COLUMNS - 1) * gapPx) / COLUMNS);
    }

    /**
     * How many tiles each row of a group holds: the fewest rows {@code columns} across allows, with the
     * tiles shared evenly between them, the fuller rows first (6 in 4 columns: 3 and 3; 7: 4 and 3).
     */
    static int[] rowCounts(int n, int columns) {
        if (n <= 0) return new int[0];
        int c = Math.max(1, columns), rows = (n + c - 1) / c;
        int[] out = new int[rows];
        for (int r = 0; r < rows; r++) out[r] = n / rows + (r < n % rows ? 1 : 0);
        return out;
    }

    /**
     * Where each of a row's {@code count} tiles starts, px: tiles {@code cellPx} wide spread across
     * {@code widthPx} with equal room around each (space-around), so a short row sits centred.
     */
    static int[] rowStarts(int count, int cellPx, int widthPx) {
        if (count <= 0) return new int[0];
        float room = Math.max(0, widthPx - count * cellPx) / (float) count;
        int[] out = new int[count];
        for (int i = 0; i < count; i++) out[i] = Math.round(room / 2 + i * (cellPx + room));
        return out;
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

    /** How far a background pixel's channel may stray from the corner's colour. */
    static final int EMBLEM_TOLERANCE = 24;
    /** The room kept around an emblem when its art is cropped to it, as a share of the emblem's side. */
    static final float EMBLEM_PAD = 0.06f;

    /**
     * The square of shelf art to draw: the emblem (every pixel unlike the corner's colour) with
     * {@link #EMBLEM_PAD} around it, centred on it and kept inside the picture, as {left, top, right,
     * bottom} in {@code argb}'s pixels (right and bottom exclusive). Null when there is no emblem or it
     * already fills the art (nothing to crop).
     */
    static int[] emblemBox(int[] argb, int w, int h) {
        if (argb == null || w < 4 || h < 4 || argb.length < w * h) return null;
        int ref = argb[0], l = w, t = h, r = -1, b = -1;
        for (int y = 0; y < h; y++) {
            for (int x = 0; x < w; x++) {
                if (!near(argb[y * w + x], ref)) {
                    if (x < l) l = x;
                    if (x > r) r = x;
                    if (y < t) t = y;
                    if (y > b) b = y;
                }
            }
        }
        if (r < 0) return null;
        int side = Math.max(r - l + 1, b - t + 1);
        side = Math.min(Math.min(w, h), Math.round(side * (1 + 2 * EMBLEM_PAD)));
        if (side >= Math.min(w, h) * 0.95f) return null;
        int cx = (l + r + 1) / 2, cy = (t + b + 1) / 2;
        int left = Math.max(0, Math.min(w - side, cx - side / 2));
        int top = Math.max(0, Math.min(h - side, cy - side / 2));
        return new int[] { left, top, left + side, top + side };
    }

    private static boolean near(int p, int ref) {
        return Math.abs(((p >>> 24) & 0xff) - ((ref >>> 24) & 0xff)) <= EMBLEM_TOLERANCE
                && Math.abs(((p >> 16) & 0xff) - ((ref >> 16) & 0xff)) <= EMBLEM_TOLERANCE
                && Math.abs(((p >> 8) & 0xff) - ((ref >> 8) & 0xff)) <= EMBLEM_TOLERANCE
                && Math.abs((p & 0xff) - (ref & 0xff)) <= EMBLEM_TOLERANCE;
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
}
