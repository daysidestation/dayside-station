package dev.daysidestation.dayside.cap.mediaservice.shell;

/**
 * The one row of times under Now playing's seek bar, honest about speed (the frame of 2026-12-11):
 * "22:41" on the left, in media time, as the bar is; "−0:55 at 2×" on the right, the media time left
 * divided by the rate the target actually plays at, the rate dimmer and only when it is not 1× ("−24:21" at 1×). A target that has not said its
 * rate gets no estimate: the right side says {@link #UNCONFIRMED}. Pure.
 */
final class PlayTimes {
    static final String UNCONFIRMED = "Playback speed unconfirmed";

    /** "22:41". */
    final String elapsed;
    /** "0:55", or "" when the length or the rate is not known. */
    final String left;
    /** "2×", or "" when the rate is not known. */
    final String rate;
    private final boolean lengthKnown;

    private PlayTimes(String elapsed, String left, String rate, boolean lengthKnown) {
        this.elapsed = elapsed;
        this.left = left;
        this.rate = rate;
        this.lengthKnown = lengthKnown;
    }

    /** @param rate the rate the target reports; 0 or less when it has not said */
    static PlayTimes of(long positionMs, long durationMs, float rate) {
        boolean length = durationMs > 0, known = rate > 0;
        String left = length && known ? NowPlayingActivity.clock(LongForm.remainingAtSpeed(positionMs, durationMs, rate)) : "";
        return new PlayTimes(NowPlayingActivity.clock(positionMs), left, known ? LongForm.speedLabel(rate) : "", length);
    }

    /** The right side's time: "−0:55" (a minus sign, U+2212), or "" when it is not known. */
    String leftWords() { return left.isEmpty() ? "" : "\u2212" + left; }

    /** The dimmer words after it: "at 2×"; the unconfirmed line; "" with no length, and "" at 1× (it says nothing). */
    String rateWords() {
        if (!lengthKnown) return "";
        if (rate.isEmpty()) return UNCONFIRMED;
        return atOne() ? "" : "at " + rate;
    }

    private boolean atOne() { return "1×".equals(rate); }

    /** What TalkBack reads for the pair. */
    String spoken() {
        if (!lengthKnown) return elapsed + " elapsed";
        if (rate.isEmpty()) return elapsed + " elapsed, " + UNCONFIRMED;
        return elapsed + " elapsed, " + left + " left" + (atOne() ? "" : " at " + rate);
    }
}
