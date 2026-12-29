package dev.daysidestation.dayside.cap.mediaservice.shell;

/**
 * What the phone's page view tells the screen, one command at a time: the page to be on, then the part of it to show.
 * A finger asks far more often than a screen can answer, so only the newest of each is kept while one is on its way,
 * and the last one is always sent. Main thread only. Pure.
 */
final class PageLink {
    interface Wire {
        void page(int page, Answer answer);
        void view(int page, float zoom, float x, float y, Answer answer);
        void later(Runnable run, long ms);
        /** The screen did not go to the page asked for. */
        void refused();
    }
    interface Answer { void came(boolean ok); }

    /** Between two views; and after a page, for the screen to have drawn it: it refuses a view of pages not up. */
    static final long VIEW_MS = 50, PAGE_MS = 150;

    private final Wire wire;
    private int page;
    private float[] view;
    private boolean busy;
    private int turn;

    PageLink(Wire wire) { this.wire = wire; }

    /** Go to {@code first}; a view of the pages before it is dropped. */
    void page(int first) { page = first; view = null; pump(); }

    void view(int first, float zoom, float x, float y) { view = new float[] { first, round(zoom), round(x), round(y) }; pump(); }

    boolean idle() { return !busy && page == 0 && view == null; }

    /** Another document or screen: nothing waiting is sent, and no answer still to come counts. */
    void drop() { page = 0; view = null; busy = false; turn++; }

    private void pump() {
        if (busy) return;
        final int mine = turn;
        if (page > 0) {
            int to = page;
            page = 0;
            busy = true;
            wire.page(to, ok -> {
                if (mine != turn) return;
                if (!ok && page == 0) { view = null; wire.refused(); }
                next(PAGE_MS);
            });
        } else if (view != null) {
            float[] v = view;
            view = null;
            busy = true;
            wire.view((int) v[0], v[1], v[2], v[3], ok -> { if (mine == turn) next(VIEW_MS); });
        }
    }

    private void next(long ms) {
        final int mine = turn;
        wire.later(() -> { if (mine == turn) { busy = false; pump(); } }, ms);
    }

    static float round(float v) { return Math.round(v * 1000f) / 1000f; }
}
