package dev.daysidestation.dayside.cap.mediaservice.shell;

/**
 * Where a screen said its item is. An answer that could not read the place ({@code positionKnown: false}) carries 0,
 * which is no place: the last one said stands, counted on, and before any was said there is none. Pure.
 */
final class RemotePlace {
    private long ms;
    private boolean known;

    /** An answer about the item. @param shownMs where it is drawn now, for an answer without a place of its own */
    void onAnswer(boolean given, long positionMs, long shownMs) {
        if (given) { ms = positionMs; known = true; }
        else if (known) ms = shownMs;
    }

    void newItem() { ms = 0; known = false; }

    long ms() { return ms; }
    boolean known() { return known; }
}
