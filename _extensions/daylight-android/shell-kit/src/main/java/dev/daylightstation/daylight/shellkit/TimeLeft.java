package dev.daylightstation.daylight.shellkit;

/**
 * One rule for "time left" on every phone surface (the author's book row, the book page,
 * Continue listening, the queue's book row, Now playing's "left in book"): what remains of
 * the whole book from its current place, at 1× (the book's own length, whatever the speed),
 * in one form, whole minutes rounded down: "1 h 38 min left", "36 min left", "<1 min left".
 * Before this
 * (2026-11-27) the author row said "1 h 38 min left" and the book page "36 min left" for
 * the same book. Pure.
 */
public final class TimeLeft {
    private TimeLeft() { }

    /** "1 h 38 min left", "36 min left", "<1 min left". */
    public static String words(long seconds) {
        return amount(seconds) + " left";
    }

    /** The amount alone: "1 h 38 min", "36 min", "<1 min" (for "… left in book"). */
    public static String amount(long seconds) {
        // One rule everywhere (owner, phone 392): whole minutes left, rounded down. The Continue row
        // (the payload's VideoRows.runtime) and the mini bar said 44 and 43 for one paused film when one
        // rounded to the nearest minute and the other read a later position; both floor now.
        long minutes = Math.max(0, seconds) / 60;
        if (minutes >= 60) return (minutes / 60) + " h " + (minutes % 60) + " min";
        // "<1 min", never "Under a minute" (phone 393): the long form cut "Poem 71 of 74 · Under a minute…".
        return minutes > 0 ? minutes + " min" : "<1 min";
    }

    /**
     * The shortest form, for a small card (home's Continue grid, phone 393): "43m left", "1h 29m left",
     * "<1m left". The same rule, whole minutes rounded down.
     */
    public static String compact(long seconds) {
        long minutes = Math.max(0, seconds) / 60;
        if (minutes >= 60) return (minutes / 60) + "h " + (minutes % 60) + "m left";
        return minutes > 0 ? minutes + "m left" : "<1m left";
    }
}
