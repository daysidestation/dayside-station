package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.junit.Test;

public class PlayTimesTest {
    private static final long S = 1000, M = 60 * S;

    /** Elapsed is media time; what is left is the media time left spent at the rate it plays at. */
    @Test public void elapsedIsMediaTimeAndLeftIsSpentAtTheRate() {
        PlayTimes t = PlayTimes.of(22 * M + 41 * S, 24 * M + 31 * S, 2f);
        assertEquals("22:41", t.elapsed);
        assertEquals("0:55", t.left);
        assertEquals("2×", t.rate);
        assertEquals("\u22120:55", t.leftWords());
        assertEquals("at 2×", t.rateWords());
        assertEquals("22:41 elapsed, 0:55 left at 2×", t.spoken());
    }

    @Test public void atNormalSpeedTheLeftIsTheMediaLeft() {
        PlayTimes t = PlayTimes.of(16 * M + 26 * S, 16 * M + 50 * S, 1f);
        assertEquals("0:24", t.left);
        assertEquals("\u22120:24", t.leftWords());
        assertEquals("at 1× the right side is just the time left", "", t.rateWords());
        assertEquals("16:26 elapsed, 0:24 left", t.spoken());
    }

    /** "at N×" only when the rate is not 1× (phone 362: "−24:21 at 1×" said nothing). */
    @Test public void theRateOnlyWhenItIsNotOne() {
        assertEquals("", PlayTimes.of(78 * M, 102 * M, 1f).rateWords());
        assertEquals("at 1.5×", PlayTimes.of(78 * M, 102 * M, 1.5f).rateWords());
        assertEquals("at 0.75×", PlayTimes.of(78 * M, 102 * M, 0.75f).rateWords());
    }

    /** A target that has not said its rate: no estimate is made up. */
    @Test public void anUnknownRateSaysSo() {
        PlayTimes t = PlayTimes.of(5 * M, 10 * M, -1f);
        assertEquals("5:00", t.elapsed);
        assertEquals("", t.left);
        assertEquals("", t.leftWords());
        assertEquals(PlayTimes.UNCONFIRMED, t.rateWords());
        assertEquals("5:00 elapsed, " + PlayTimes.UNCONFIRMED, t.spoken());
    }

    @Test public void anUnknownLengthHasOnlyTheElapsed() {
        PlayTimes t = PlayTimes.of(5 * M, 0, 1f);
        assertEquals("5:00", t.elapsed);
        assertEquals("", t.left);
        assertEquals("", t.rateWords());
        assertEquals("5:00 elapsed", t.spoken());
    }

    @Test public void aPlaceNotSaidIsNoTime() {
        PlayTimes t = PlayTimes.of(-1, 24 * M, 2f);
        assertEquals("\u2014", t.elapsed);
        assertEquals("\u2013:\u2013\u2013", t.leftWords());
        assertEquals("", t.rateWords());
        assertEquals("Place not known yet", t.spoken());
        assertEquals("no length either", "", PlayTimes.of(-1, 0, 1f).leftWords());
    }
}
