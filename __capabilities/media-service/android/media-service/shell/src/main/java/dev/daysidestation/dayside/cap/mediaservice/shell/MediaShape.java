package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.MediaFacts;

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

    /** Home's word for a picture's shape; NONE for one it did not say or this phone does not know. */
    static Shape named(String shape) {
        if (shape == null) return Shape.NONE;
        switch (shape) {
            case "landscape": return Shape.LANDSCAPE;
            case "square": return Shape.SQUARE;
            case "tall": return Shape.TALL;
            case "vertical": return Shape.VERTICAL;
            default: return Shape.NONE;
        }
    }

    /**
     * The box home gives a video's art before it loads; NONE where the kind's own shape and the picture decide.
     * Audio is the square whatever its cover. {@code backdrop}: the box shows the item's landscape backdrop, which is
     * not the picture home described. Two answers are said of a whole kind, not of the picture, and are not taken: a
     * film's "tall" (a home film's picture may be a frame of it) and the "square" of a kind home does not know.
     */
    static Shape ofHome(MediaFacts facts, boolean video, boolean backdrop) {
        if (!video) return Shape.NONE;
        if (backdrop) return Shape.LANDSCAPE;
        Shape s = named(facts.shape());
        String kind = facts.words().kind;
        if (s == Shape.TALL && "film".equals(kind) || s == Shape.SQUARE && "unknown".equals(kind)) return Shape.NONE;
        return s;
    }

    /** The shape held for a box when home's facts come again for the same art: with a picture in the box, none is taken up. */
    static Shape held(Shape held, Shape says, boolean pictureShown) {
        return pictureShown || says == Shape.NONE ? held : says;
    }

    /**
     * The shape a box keeps once its picture is measured. Home's "tall" is said for what Plex files the item as (a
     * clip or a lesson filed as a film has a frame of itself), so a picture of another shape has the box: NONE. Every
     * other shape home gives holds.
     */
    static Shape settled(Shape home, float widthOverHeight) {
        return home == Shape.TALL && disagrees(home, widthOverHeight) ? Shape.NONE : home;
    }

    /**
     * A landscape picture more than 5 % wider than its landscape box: shown whole in it over a fill, never cut at its
     * sides. {@code heldWh}: the ratio the box was made from ({@link #boxRatio}), 0 for its own 16:9.
     */
    static boolean wider(float heldWh, float widthOverHeight) {
        if (bucket(widthOverHeight, true) != Shape.LANDSCAPE) return false;
        float box = 1f / boxRatio(Shape.LANDSCAPE, heldWh);
        return widthOverHeight > box && fitWithFill(box, widthOverHeight);
    }

    /** A picture of another shape than the one home gave its box: shown whole in it over a fill, where one of its shape fills it. */
    static boolean disagrees(Shape home, float widthOverHeight) {
        return home != Shape.NONE && widthOverHeight > 0 && bucket(widthOverHeight, true) != home;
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
