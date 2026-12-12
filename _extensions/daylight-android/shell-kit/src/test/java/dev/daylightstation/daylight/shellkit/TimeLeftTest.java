package dev.daylightstation.daylight.shellkit;

import org.junit.Test;

import static org.junit.Assert.assertEquals;

public class TimeLeftTest {
    @Test public void oneFormEverywhere() {
        assertEquals("1 h 38 min left", TimeLeft.words(98 * 60 + 29));
        // Rounded down, everywhere (phone 392): 2603 s is 43 min 23 s, "43 min left" on the mini bar and the Continue row.
        assertEquals("43 min left", TimeLeft.words(2603));
        assertEquals("43 min left", TimeLeft.words(2639));
        assertEquals("1 h 36 min left", TimeLeft.words(5809));
        assertEquals("36 min left", TimeLeft.words(36 * 60));
        assertEquals("1 h 0 min left", TimeLeft.words(3600));
        assertEquals("<1 min left", TimeLeft.words(29));
        assertEquals("<1 min left", TimeLeft.words(59));
        assertEquals("1 min left", TimeLeft.words(60));
        assertEquals("<1 min left", TimeLeft.words(-5));
        assertEquals("2 h 46 min", TimeLeft.amount(166 * 60));
    }

    @Test public void theCompactFormForASmallCard() {
        assertEquals("43m left", TimeLeft.compact(2603));
        assertEquals("1h 29m left", TimeLeft.compact(89 * 60 + 59));
        assertEquals("1h 0m left", TimeLeft.compact(3600));
        assertEquals("<1m left", TimeLeft.compact(32));
        assertEquals("<1m left", TimeLeft.compact(-1));
        assertEquals("the long form under a minute is short too", "<1 min", TimeLeft.amount(32));
    }
}
