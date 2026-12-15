package dev.daysidestation.dayside.cap.mediaservice.shell;

/**
 * The shape of Now playing's media box (phone 371, the owner's media analysis): it comes from what is shown and the
 * kind of item, never from the layout mode, and it is fixed before the picture loads. Which layout a shape gets (full
 * bleed, poster, cover, vertical) is the presentation resolver's (Presentation). Pure.
 */
final class MediaShape {
    private MediaShape() { }

    /** An inset picture's margin from the window's edges. */
    static final int INSET_DP = 16;

    enum Shape { LANDSCAPE, SQUARE, TALL, VERTICAL, NONE }

    /** The kinds of item, by their picture, words and transport. */
    enum Kind { TV_EPISODE, COURSE_LESSON, FILM, CLIP, SESSION, TRACK, AUDIOBOOK, TALK, TEXT }

    /** A kind's shape before (or without) its picture. */
    static Shape defaultShape(Kind k) {
        switch (k) {
            case TV_EPISODE: case COURSE_LESSON: case FILM: case CLIP: case SESSION: return Shape.LANDSCAPE;
            case TRACK: case AUDIOBOOK: case TALK: return Shape.SQUARE;
            default: return Shape.NONE;
        }
    }

    /** A picture's width over height into its bucket; vertical is a video's only (a tall cover is TALL). */
    static Shape bucket(float widthOverHeight, boolean video) {
        float r = widthOverHeight;
        if (!(r > 0)) return Shape.NONE;
        if (video && r <= 0.6f) return Shape.VERTICAL;
        if (r <= 0.85f) return Shape.TALL;
        if (r < 1.2f) return Shape.SQUARE;
        return Shape.LANDSCAPE;
    }

    /** Inset by the page margins with rounded corners: everything but a landscape picture. */
    static boolean inset(Shape s) { return s != Shape.LANDSCAPE; }

    /**
     * The box's height over its width: landscape from the picture's ratio when known, clamped 16:9 to 2.39:1; a tall
     * one its own (capped by the square's height where it is laid); square and none 1.
     */
    static float boxRatio(Shape s, float widthOverHeight) {
        switch (s) {
            case LANDSCAPE: {
                float r = widthOverHeight > 0 ? widthOverHeight : 16f / 9f;
                r = Math.max(16f / 9f, Math.min(2.39f, r));
                return 1f / r;
            }
            case TALL: case VERTICAL: return widthOverHeight > 0 ? 1f / widthOverHeight : 1.5f;
            default: return 1f;
        }
    }

    /** A loaded picture whose shape is not its box's (by more than 5 %) is fitted inside it with a fill. */
    static boolean fitWithFill(float boxWidthOverHeight, float imageWidthOverHeight) {
        if (!(boxWidthOverHeight > 0) || !(imageWidthOverHeight > 0)) return false;
        return Math.abs(boxWidthOverHeight / imageWidthOverHeight - 1f) > 0.05f;
    }

    /** The transport for a kind: skips back and forward (seconds, 0 none) and whether prev/next have places. */
    static final class Transport {
        final int back, forward;
        final boolean prev, next;

        Transport(int back, int forward, boolean prev, boolean next) {
            this.back = back;
            this.forward = forward;
            this.prev = prev;
            this.next = next;
        }
    }

    static Transport transport(Kind k) {
        switch (k) {
            case TV_EPISODE: case COURSE_LESSON: return new Transport(10, 10, true, true);
            case FILM: case CLIP: return new Transport(10, 30, false, false);
            case SESSION: return new Transport(30, 30, false, false);
            case AUDIOBOOK: case TALK: return new Transport(15, 30, true, true);
            case TEXT: return new Transport(0, 0, true, true);
            default: return new Transport(0, 0, true, true);
        }
    }
}
