package dev.daylightstation.daylight.cap.mediaservice.shell;

/**
 * The picture inside a video's own black bars (phone 391: Godzilla is a 16:9 file with the 1.37:1 film
 * pillarboxed in it, so Fill cropped the file and the bars stayed). Read from a small copy of a decoded
 * frame: the rows and columns where enough pixels are brighter than {@link #LUMA} are picture. A dark
 * scene can look like bars, so a result counts only when a second frame a few seconds later agrees
 * ({@link #agree}). Shares of the frame, {left, top, right, bottom}, 0 to 1. Pure.
 */
final class ActiveArea {
    private ActiveArea() { }

    /** A pixel brighter than this luma (of 255) is picture, not bar. */
    static final int LUMA = 16;
    /** A row or column is picture when at least this share of its pixels are (noise and a stray subtitle are not). */
    static final float LIT = 0.03f;
    /** A border thinner than this share of the side is no border. */
    static final float MIN_BORDER = 0.02f;
    /** Two frames agree when every edge is within this share. */
    static final float SAME = 0.02f;
    /** Less than this share of a side lit is a dark scene, not a picture: no answer. */
    static final float MIN_KEPT = 0.4f;

    static final float[] WHOLE = { 0f, 0f, 1f, 1f };

    /** The lit rectangle of {@code argb} ({@code w} x {@code h}) as shares; null when the frame is too dark to say. */
    static float[] find(int[] argb, int w, int h) {
        if (argb == null || w < 8 || h < 8 || argb.length < w * h) return null;
        int needRow = Math.max(2, Math.round(w * LIT)), needCol = Math.max(2, Math.round(h * LIT));
        int top = -1, bottom = -1, left = -1, right = -1;
        for (int y = 0; y < h; y++) {
            int lit = 0;
            for (int x = 0; x < w; x++) if (luma(argb[y * w + x]) > LUMA) lit++;
            if (lit >= needRow) { if (top < 0) top = y; bottom = y; }
        }
        for (int x = 0; x < w; x++) {
            int lit = 0;
            for (int y = 0; y < h; y++) if (luma(argb[y * w + x]) > LUMA) lit++;
            if (lit >= needCol) { if (left < 0) left = x; right = x; }
        }
        if (top < 0 || left < 0) return null;
        float[] s = { left / (float) w, top / (float) h, (right + 1) / (float) w, (bottom + 1) / (float) h };
        if (s[2] - s[0] < MIN_KEPT || s[3] - s[1] < MIN_KEPT) return null;
        return s;
    }

    /** Whether two frames' answers are the same rectangle (within {@link #SAME} on every edge). */
    static boolean agree(float[] a, float[] b) {
        if (a == null || b == null) return false;
        for (int i = 0; i < 4; i++) if (Math.abs(a[i] - b[i]) > SAME) return false;
        return true;
    }

    /** The two answers as one: the wider of each edge (a bright edge in either frame is picture). */
    static float[] union(float[] a, float[] b) {
        return new float[] { Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3]) };
    }

    /** Whether the frame has bars worth cutting away: a border of at least {@link #MIN_BORDER} on some side. */
    static boolean cropped(float[] s) {
        return s != null && (s[0] >= MIN_BORDER || s[1] >= MIN_BORDER || s[2] <= 1 - MIN_BORDER || s[3] <= 1 - MIN_BORDER);
    }

    /** The picture's size in the file's pixels, {w, h}, and its corner, {x, y}: for player.active-area. */
    static int[] pixels(float[] s, int vw, int vh) {
        return new int[] { Math.round((s[2] - s[0]) * vw), Math.round((s[3] - s[1]) * vh), Math.round(s[0] * vw), Math.round(s[1] * vh) };
    }

    private static int luma(int argb) {
        int r = (argb >> 16) & 0xff, g = (argb >> 8) & 0xff, b = argb & 0xff;
        return (r * 299 + g * 587 + b * 114) / 1000;
    }
}
