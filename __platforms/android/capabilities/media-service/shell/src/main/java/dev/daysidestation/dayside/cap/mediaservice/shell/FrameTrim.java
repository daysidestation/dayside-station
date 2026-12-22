package dev.daysidestation.dayside.cap.mediaservice.shell;

/**
 * A still with a frame baked into it: a picture centred inside a flat border of one colour on all
 * four sides (a course recorded as a small window on a grey card: Plex's thumbnail is 720 × 405 with
 * the picture 480 × 270 in the middle). Drawn as it comes, the border reads as a letterbox inside the
 * page's art, whatever the view's scale type. This finds the picture inside, so it can be scaled to
 * fill instead.
 *
 * <p>Only a true window is trimmed: the four corners one colour, every line of the border that colour,
 * the border even on opposite sides, and the picture inside about the still's own shape. A slide with
 * a flat background and its words off centre is left whole. Pure: it reads a small copy's pixels.
 */
final class FrameTrim {
    private FrameTrim() { }

    /** How far a border pixel's channel may stray from the corners' colour (JPEG noise). */
    static final int TOLERANCE = 24;
    /** Opposite borders may differ by this share of the side (a window is centred). */
    static final float EVEN = 0.04f;
    /** The thinnest border worth trimming, as a share of the side. */
    static final float MIN_BORDER = 0.03f;
    /** The picture inside must be the still's shape within this share. */
    static final float SAME_SHAPE = 0.10f;
    /** The picture inside must keep at least this share of the area. */
    static final float MIN_AREA = 0.2f;

    /**
     * The picture inside a framed still, as {left, top, right, bottom} in {@code argb}'s pixels (right
     * and bottom exclusive), one pixel in from the soft edge; null when the still has no frame to trim.
     */
    static int[] inner(int[] argb, int w, int h) {
        if (argb == null || w < 8 || h < 8 || argb.length < w * h) return null;
        int[] c = { argb[0], argb[w - 1], argb[(h - 1) * w], argb[h * w - 1] };
        int ref = mean(c);
        for (int p : c) if (!near(p, ref)) return null;
        int top = 0;
        while (top < h && rowIs(argb, w, top, ref)) top++;
        if (top >= h) return null;   // one flat colour: nothing inside
        int bottom = h;
        while (bottom > top && rowIs(argb, w, bottom - 1, ref)) bottom--;
        int left = 0;
        while (left < w && colIs(argb, w, h, left, ref)) left++;
        int right = w;
        while (right > left && colIs(argb, w, h, right - 1, ref)) right--;
        int b = h - bottom, r = w - right;
        // A window: a border on all four sides, even on opposite sides.
        if (left < w * MIN_BORDER || r < w * MIN_BORDER || top < h * MIN_BORDER || b < h * MIN_BORDER) return null;
        if (Math.abs(left - r) > w * EVEN || Math.abs(top - b) > h * EVEN) return null;
        int iw = right - left, ih = bottom - top;
        if (iw * ih < MIN_AREA * w * h) return null;
        float outer = w / (float) h, in = iw / (float) ih;
        if (Math.abs(in - outer) / outer > SAME_SHAPE) return null;
        // One pixel in: the picture's edge is soft where it meets the border.
        return new int[] { left + 1, top + 1, right - 1, bottom - 1 };
    }

    /** {@code box} (in a w-wide copy's pixels) in a picture {@code fullW} × {@code fullH}: {x, y, width, height}. */
    static int[] scale(int[] box, int w, int h, int fullW, int fullH) {
        int x = Math.round(box[0] * fullW / (float) w), y = Math.round(box[1] * fullH / (float) h);
        int x2 = Math.round(box[2] * fullW / (float) w), y2 = Math.round(box[3] * fullH / (float) h);
        x = Math.max(0, Math.min(fullW - 1, x));
        y = Math.max(0, Math.min(fullH - 1, y));
        return new int[] { x, y, Math.max(1, Math.min(fullW, x2) - x), Math.max(1, Math.min(fullH, y2) - y) };
    }

    /** {@code box} (from {@link #inner} on a w × h copy) as shares of the frame: {left, top, right, bottom}, 0 to 1. */
    static float[] share(int[] box, int w, int h) {
        if (box == null || w <= 0 || h <= 0) return null;
        return new float[] { box[0] / (float) w, box[1] / (float) h, box[2] / (float) w, box[3] / (float) h };
    }

    /**
     * Where a live video's surface goes inside its box so the picture fills the box edge to edge, as
     * {left, top, width, height} in px relative to the box (left and top at or below 0: the surface is larger
     * than the box and the box clips it). {@code frameRatio} is the frame's height over its width; {@code window}
     * the picture inside a baked-in border as shares ({@link #share}), or null for the whole frame. The window
     * is scaled to cover the box (centre crop), never stretched: the surface keeps the frame's shape.
     */
    static int[] cover(int boxW, int boxH, float frameRatio, float[] window) {
        if (boxW <= 0 || boxH <= 0 || !(frameRatio > 0)) return new int[] { 0, 0, Math.max(0, boxW), Math.max(0, boxH) };
        float l = 0, t = 0, r = 1, b = 1;
        if (window != null && window.length == 4 && window[2] > window[0] && window[3] > window[1]) {
            l = window[0]; t = window[1]; r = window[2]; b = window[3];
        }
        double sw = Math.max(boxW / (double) (r - l), boxH / ((b - t) * (double) frameRatio));
        double sh = sw * frameRatio;
        long width = Math.round(Math.ceil(sw - 1e-6)), height = Math.round(Math.ceil(sh - 1e-6));
        long left = Math.round(boxW / 2.0 - (l + r) / 2.0 * sw), top = Math.round(boxH / 2.0 - (t + b) / 2.0 * sh);
        return new int[] { (int) left, (int) top, (int) width, (int) height };
    }

    private static boolean rowIs(int[] px, int w, int y, int ref) {
        for (int x = 0; x < w; x++) if (!near(px[y * w + x], ref)) return false;
        return true;
    }

    private static boolean colIs(int[] px, int w, int h, int x, int ref) {
        for (int y = 0; y < h; y++) if (!near(px[y * w + x], ref)) return false;
        return true;
    }

    private static int mean(int[] c) {
        int r = 0, g = 0, b = 0;
        for (int p : c) { r += (p >> 16) & 0xff; g += (p >> 8) & 0xff; b += p & 0xff; }
        return 0xff000000 | ((r / c.length) << 16) | ((g / c.length) << 8) | (b / c.length);
    }

    private static boolean near(int p, int ref) {
        return Math.abs(((p >> 16) & 0xff) - ((ref >> 16) & 0xff)) <= TOLERANCE
                && Math.abs(((p >> 8) & 0xff) - ((ref >> 8) & 0xff)) <= TOLERANCE
                && Math.abs((p & 0xff) - (ref & 0xff)) <= TOLERANCE;
    }
}
