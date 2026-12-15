package dev.daysidestation.dayside.shellkit;

/**
 * The rules of the one notice (Notice): how long it stays, which swipe puts it away, where it sits, and the one
 * slot it lives in. Phone 385, the owner: "a big old undismissible 'stopped and cleared' toast with Undo that covers
 * important buttons oftentimes, and then I can't swipe it away". Pure: px and ms, no views.
 */
public final class NoticeRules {
    private NoticeRules() { }

    /** How long it shows, then it goes by itself (and what it offered is kept: nothing is undone). */
    public static final long SHOW_MS = 4_000;
    /** A sideways swipe this far puts it away (either way). */
    public static final float SIDEWAYS_DP = 48f;
    /** A swipe down this far puts it away. */
    public static final float DOWN_DP = 24f;
    /** A fling this fast (px/s) puts it away from a shorter swipe, sideways or down. */
    public static final float FLING_PX_S = 1000f;
    /** Its height: one line, a 40 dp pill. */
    public static final int HEIGHT_DP = 40;
    /** The gap between it and what it keeps clear (the mini rails, the bottom nav, Now playing's controls). */
    public static final int GAP_DP = 8;

    /** How it went: the swipe, its time, its action, a newer one, or a touch elsewhere or leaving the screen. */
    public enum How { SWIPE, TIMEOUT, UNDO, REPLACED, TAP, NAV;
        public String word() { return name().toLowerCase(java.util.Locale.ROOT); }
    }

    /** Whether a drag on it of dx, dy px (down positive), let go at vx, vy px/s, puts it away. Up never does. */
    public static boolean dismisses(float dx, float dy, float vx, float vy, float density) {
        boolean sideways = Math.abs(dx) >= Math.abs(dy);
        if (sideways) return Math.abs(dx) >= SIDEWAYS_DP * density || Math.abs(vx) >= FLING_PX_S;
        return dy >= DOWN_DP * density || vy >= FLING_PX_S;
    }

    /** Where it follows the finger while dragged: sideways freely, down only (never up over the screen). */
    public static float[] follow(float dx, float dy) {
        return Math.abs(dx) >= Math.abs(dy) ? new float[] { dx, 0f } : new float[] { 0f, Math.max(0f, dy) };
    }

    /**
     * The top of what it must keep clear, in the host's px: the highest of {@code tops} (the mini rails' top, the
     * bottom nav's, Now playing's controls'), the host's bottom when there is none. Values ≤ 0 or past the bottom are
     * ignored (a view that is not there).
     */
    public static int keepClearTop(int hostBottom, int... tops) {
        int top = hostBottom;
        for (int t : tops) if (t > 0 && t < top) top = t;
        return top;
    }

    /** Its rect {l, t, r, b} in the host: centred, {@code width} wide (at most the host less 16 dp a side), just above {@code clearTop}. */
    public static int[] place(int hostWidth, int clearTop, int width, float density) {
        int side = Math.round(16 * density), h = Math.round(HEIGHT_DP * density), gap = Math.round(GAP_DP * density);
        int w = Math.min(width, hostWidth - 2 * side);
        int l = (hostWidth - w) / 2, b = clearTop - gap;
        return new int[] { l, b - h, l + w, b };
    }

    /** Whether two rects {l, t, r, b} overlap. */
    public static boolean intersects(int[] a, int[] b) {
        return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
    }

    /** Whether a touch at x, y lands on it; anywhere else it goes through to the screen beneath. */
    public static boolean on(int[] rect, float x, float y) {
        return x >= rect[0] && x < rect[2] && y >= rect[1] && y < rect[3];
    }

    /**
     * The one slot: at most one notice, a newer one replacing it. Each goes once, saying how; a second end (a late
     * timer, a swipe after its Undo) is nothing.
     */
    public static final class Slot {
        /** Told once per notice as it goes. */
        public interface Ended { void ended(long id, How how); }

        private final Ended ended;
        private long current = -1, shownAt, next;

        public Slot(Ended ended) { this.ended = ended; }

        /** A new one shows at {@code now}: the one showing goes as replaced. Its id. */
        public long show(long now) {
            if (current >= 0) end(current, How.REPLACED);
            current = next++;
            shownAt = now;
            return current;
        }

        /** Ends {@code id} saying how; false when it is not the one showing (already gone). */
        public boolean end(long id, How how) {
            if (id != current || id < 0) return false;
            current = -1;
            ended.ended(id, how);
            return true;
        }

        /** At {@code now}: the one showing goes when its time is up. */
        public boolean tick(long now) {
            return current >= 0 && now - shownAt >= SHOW_MS && end(current, How.TIMEOUT);
        }

        /** The one showing, or -1. */
        public long showing() { return current; }
    }
}
