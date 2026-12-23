package dev.daysidestation.dayside.cap.mediaservice.shell;

/**
 * A sideways swipe on the control zone flips between the player and the D-pad, as pages would: a
 * swipe to the left brings the D-pad (the switch's right side), to the right the player. An
 * accelerator only: the switch under the rail is the page indicator and the primary control, and
 * the accessible one (TalkBack sees no swipe).
 *
 * <p>The rules, apart from the views. A swipe starts only on the zone's own background: never on a
 * key (a ring key takes the touch on touch-down to repeat while held), the seek bar or another
 * control. It is taken only when it goes clearly sideways, at least {@link #START_DP} and twice as
 * far across as up or down, so the screen's swipe down to close (DismissGesture, which lets go of
 * anything sideways) keeps every drag that goes down. Let go past {@link #FLIP_DP} and it flips.
 *
 * <p>Distances in px; the thresholds are dp scaled by density.
 */
final class ZoneSwipe {
    /** What a move means so far. */
    enum Move { UNDECIDED, MINE, NOT_MINE }

    /** Sideways travel before the swipe is taken from the views under it. */
    static final float START_DP = 24f;
    /** Sideways must beat up-or-down by this much. */
    static final float ACROSS_OVER_DOWN = 2f;
    /** Let go this far across and the zone flips. */
    static final float FLIP_DP = 56f;

    private final float density, slop;

    ZoneSwipe(float density, float slopPx) {
        this.density = density;
        this.slop = slopPx;
    }

    /**
     * Whether a touch that lands here may become a flip: the zone has two faces, the touch is on the
     * zone and not on any key or control there, and the screen's own drag (the swipe down to close) has
     * not taken it.
     */
    static boolean mayStart(boolean twoFaces, boolean onZone, boolean onControl, boolean dismissDragging) {
        return twoFaces && onZone && !onControl && !dismissDragging;
    }

    /** From the finger's travel since the touch (right and down are positive). */
    Move decide(float dx, float dy) {
        float across = Math.abs(dx), down = Math.abs(dy);
        if (across >= Math.max(slop, START_DP * density) && across >= down * ACROSS_OVER_DOWN) return Move.MINE;
        // Up or down before it is clearly sideways: the screen's (the close), or nobody's.
        if (down > slop && across < down * ACROSS_OVER_DOWN) return Move.NOT_MINE;
        return Move.UNDECIDED;
    }

    /**
     * On letting go of a taken swipe: the face it asks for, or null for none. {@code true} is the D-pad
     * (a swipe to the left), {@code false} the player; null when it was short or went off sideways, or the
     * zone already shows that face.
     */
    Boolean flipTo(float dx, float dy, boolean padUp) {
        float across = Math.abs(dx);
        if (across < FLIP_DP * density || across < Math.abs(dy) * ACROSS_OVER_DOWN) return null;
        boolean pad = dx < 0;
        return pad == padUp ? null : pad;
    }
}
