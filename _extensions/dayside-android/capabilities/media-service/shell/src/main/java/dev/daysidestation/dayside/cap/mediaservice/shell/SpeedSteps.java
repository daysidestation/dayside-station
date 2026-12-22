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
     * "Remembered for this episode" for one video ("this video" when home gave it no word); "" when nothing keeps it.
     */
    static String scopeLine(Scope scope, dev.daysidestation.dayside.shellkit.Lexicon.Words words) {
        dev.daysidestation.dayside.shellkit.Lexicon.Words w = words == null ? dev.daysidestation.dayside.shellkit.Lexicon.DEFAULT : words;
        if (scope == Scope.BOOK) return w.scoped(VERB);
        if (scope == Scope.VIDEO) return unnamed(w) ? VERB + " for this video" : w.scopedItem(VERB);
        return "";
    }

    /**
     * The scope line on a screen, whose speed is kept for the item's collection: "Remembered for this course"; "this
     * video" for a video home gave no word of its own.
     */
    static String screenLine(boolean video, dev.daysidestation.dayside.shellkit.Lexicon.Words words) {
        dev.daysidestation.dayside.shellkit.Lexicon.Words w = words == null ? dev.daysidestation.dayside.shellkit.Lexicon.DEFAULT : words;
        return scopeLine(video && unnamed(w) ? Scope.VIDEO : Scope.BOOK, w);
    }

    /** "Just this poem": the one item playing, by its unit; {@code video}: it is one, and says so when home gave it no word. */
    static String justThis(boolean video, dev.daysidestation.dayside.shellkit.Lexicon.Words w) {
        return "Just this " + (video && unnamed(w) ? "video" : w.unit);
    }

    /** Home gave the item no word of its own: the default row's unit is a track's, and a video is none. */
    private static boolean unnamed(dev.daysidestation.dayside.shellkit.Lexicon.Words w) {
        dev.daysidestation.dayside.shellkit.Lexicon.Words none = dev.daysidestation.dayside.shellkit.Lexicon.DEFAULT;
        return w.kind.equals(none.kind) && w.unit.equals(none.unit);
    }
}
