package dev.daylightstation.daylight.cap.mediaservice.shell;

/**
 * Where a video's picture sits in the fullscreen window (phone 390). Three scale modes, never a stretch: the aspect
 * ratio always holds.
 * <ul>
 *   <li>{@link Mode#FIT}: the whole picture, centred, with bars beside or above it (the default);</li>
 *   <li>{@link Mode#FILL}: covers the window, the overflow cropped;</li>
 *   <li>{@link Mode#ORIGINAL}: the video's own pixel size, 1:1 and centred; larger than the window it crops as Fill
 *   does, smaller it sits with bars all round.</li>
 * </ul>
 * The window is the whole screen, the cutout side too: the picture is centred in it, and the cutout is only a hole
 * over black. Where the picture is cropped, a drag pans it ({@link #pan}), clamped so no black shows past an edge.
 * Pure.
 */
final class VideoFit {
    private VideoFit() { }

    enum Mode { FIT, FILL, ORIGINAL }

    /** The picture's rectangle in the window, in px; {@code left} and {@code top} may be negative (a crop). */
    static final class Box {
        final int left, top, width, height;
        Box(int left, int top, int width, int height) { this.left = left; this.top = top; this.width = width; this.height = height; }
        @Override public String toString() { return width + "x" + height + "@" + left + "," + top; }
    }

    /** Width over height on screen: the decoded size, its pixel ratio, a quarter turn not yet applied. 16:9 when unknown. */
    static float displayAspect(int width, int height, float pixelRatio, int rotationDegrees) {
        if (width <= 0 || height <= 0) return 16f / 9f;
        float par = pixelRatio > 0f ? pixelRatio : 1f;
        float a = width * par / height;
        return rotationDegrees == 90 || rotationDegrees == 270 ? 1f / a : a;
    }

    /** The picture's own size on screen at 1:1, {width, height} px: the decoded size with its pixel ratio and turn. */
    static int[] originalSize(int vw, int vh, float par, int rotation) {
        float p = par > 0f ? par : 1f;
        int w = Math.round(vw * p), h = vh;
        return rotation == 90 || rotation == 270 ? new int[] { h, w } : new int[] { w, h };
    }

    /** The picture's box for {@code mode} in a {@code winW} x {@code winH} window, centred. */
    static Box place(Mode mode, int winW, int winH, int vw, int vh, float par, int rotation) {
        float aspect = displayAspect(vw, vh, par, rotation);
        int w, h;
        if (mode == Mode.ORIGINAL && vw > 0 && vh > 0) {
            int[] own = originalSize(vw, vh, par, rotation);
            w = own[0];
            h = own[1];
        } else if (mode == Mode.FILL) {
            w = winW;
            h = Math.round(w / aspect);
            if (h < winH) { h = winH; w = Math.round(h * aspect); }
        } else {
            w = winW;
            h = Math.round(w / aspect);
            if (h > winH) { h = winH; w = Math.round(h * aspect); }
        }
        return new Box(Math.round((winW - w) / 2f), Math.round((winH - h) / 2f), w, h);
    }

    /**
     * The surface's box for a picture box when the file has its own bars (ActiveArea): the picture box is where
     * the lit part goes; the whole frame is larger by the bars' shares, around it. Without bars, the picture box.
     */
    static Box surfaceFor(Box picture, float[] share) {
        if (share == null) return picture;
        float sw = share[2] - share[0], sh = share[3] - share[1];
        if (sw <= 0f || sh <= 0f) return picture;
        int w = Math.round(picture.width / sw), h = Math.round(picture.height / sh);
        return new Box(picture.left - Math.round(share[0] * w), picture.top - Math.round(share[1] * h), w, h);
    }

    /** The lit part's size in the file's pixels, {w, h}: what Fit, Fill and Original place (no bars: the file's). */
    static int[] litSize(int vw, int vh, float[] share) {
        if (share == null) return new int[] { vw, vh };
        return new int[] { Math.max(1, Math.round(vw * (share[2] - share[0]))), Math.max(1, Math.round(vh * (share[3] - share[1]))) };
    }

    /** Whether the picture is cropped on each axis {x, y}: only there does a drag pan it. */
    static boolean[] cropped(Box b, int winW, int winH) { return new boolean[] { b.width > winW, b.height > winH }; }

    /**
     * The box moved by a pan of {@code dx}, {@code dy} px from centre, clamped so the picture always covers the
     * window on a cropped axis (no black past its edge); an axis with nothing cropped stays centred.
     */
    static Box pan(Box b, int winW, int winH, int dx, int dy) {
        int left = b.width > winW ? clamp(b.left + dx, winW - b.width, 0) : b.left;
        int top = b.height > winH ? clamp(b.top + dy, winH - b.height, 0) : b.top;
        return new Box(left, top, b.width, b.height);
    }

    /** The pan a drag leaves, as an offset from centre: what {@link #pan} kept (the clamp has the last word). */
    static int[] offset(Box centred, Box panned) { return new int[] { panned.left - centred.left, panned.top - centred.top }; }

    private static int clamp(int v, int lo, int hi) { return Math.max(lo, Math.min(hi, v)); }

    /** A tap on the scale button: Fit, Fill, Original, then Fit again. */
    static Mode next(Mode now) {
        switch (now) {
            case FIT: return Mode.FILL;
            case FILL: return Mode.ORIGINAL;
            default: return Mode.FIT;
        }
    }

    /** A pinch out fills, a pinch in fits; a small one changes nothing. */
    static Mode afterPinch(Mode now, float scale) {
        if (scale > 1.05f) return Mode.FILL;
        if (scale < 0.95f) return Mode.FIT;
        return now;
    }

    /** The mode's name, shown for a second after each change and on the button: "Fit", "Fill", "Original". */
    static String name(Mode mode) {
        switch (mode) {
            case FILL: return "Fill";
            case ORIGINAL: return "Original";
            default: return "Fit";
        }
    }

    static Mode parse(String stored) {
        if ("FILL".equals(stored)) return Mode.FILL;
        if ("ORIGINAL".equals(stored)) return Mode.ORIGINAL;
        return Mode.FIT;
    }

    /** Where a mode is kept: per collection or show, the scope play-through uses (Autoplay.keyOf). */
    /**
     * The chip's second line, where the choice is kept: films share one ("Remembered for films", phone 391: it
     * said "this collection" for a film); a show or a list takes the lexicon's words for its kind.
     */
    static String remembered(String scope, String lexiconWords) {
        if (Autoplay.FILMS.equals(scope)) return "Remembered for films";
        return lexiconWords == null ? "" : lexiconWords;
    }

    static String prefKey(String scope) { return "fit." + (scope == null || scope.isEmpty() ? "kind:video" : scope); }
}
