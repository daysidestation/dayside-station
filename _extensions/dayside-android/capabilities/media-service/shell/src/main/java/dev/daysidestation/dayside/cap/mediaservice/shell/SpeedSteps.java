package dev.daysidestation.dayside.cap.mediaservice.shell;

/**
 * The speed control's presets and its scope line (SpeedControl, phone 376: one control, one line). Pure.
 */
final class SpeedSteps {
    private SpeedSteps() { }

    /** The notches: 0.5× to 3× (SpeedScale.STOPS, phone 386; 1× is "Normal"). */
    static final float[] PRESETS = SpeedScale.STOPS;

    /** What the chosen speed is remembered for: a long item's book or series, or one video. */
    enum Scope { NONE, BOOK, VIDEO }

    /** The one verb of every sheet's scope line (phone 387: one sheet used another verb). */
    static final String VERB = "Remembered";

    /**
     * The speed sheet's one scope line, from the lexicon (phone 376: the sheet said "this poem collection" in one
     * line and "this book" in another): "Remembered for this poem collection" for a long item's collection,
     * "Remembered for this episode" for one video; "" when nothing keeps it.
     */
    static String scopeLine(Scope scope, dev.daysidestation.dayside.shellkit.Lexicon.Words words) {
        dev.daysidestation.dayside.shellkit.Lexicon.Words w = words == null ? dev.daysidestation.dayside.shellkit.Lexicon.of(dev.daysidestation.dayside.shellkit.Lexicon.Kind.UNKNOWN) : words;
        if (scope == Scope.BOOK) return w.scoped(VERB);
        if (scope == Scope.VIDEO) return w.scopedItem(VERB);
        return "";
    }
}
