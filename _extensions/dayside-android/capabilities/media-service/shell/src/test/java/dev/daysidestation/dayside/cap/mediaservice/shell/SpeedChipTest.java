package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.junit.Test;

public class SpeedChipTest {
    /** The chip says the rate the target plays at, in its fixed treatment, when nothing contradicts it. */
    @Test public void itShowsTheActualRate() {
        SpeedChip c = SpeedChip.of(2f, -1f, 2f, false, "Office Screen", dev.daysidestation.dayside.shellkit.Lexicon.of(dev.daysidestation.dayside.shellkit.Lexicon.Kind.COURSE));
        assertEquals("2×", c.label);
        assertFalse(c.warn);
        assertEquals("", c.line);
        assertNull(c.retry);
        assertEquals("Speed 2×", c.description);
    }

    /** The approved frame: a TV that plays at 1× when 2× is saved for the course says so, and offers Retry 2×. */
    @Test public void aTargetPlayingBelowTheSavedRateTurnsAmberAndOffersARetry() {
        SpeedChip c = SpeedChip.of(1f, -1f, 2f, false, "Office Screen", dev.daysidestation.dayside.shellkit.Lexicon.of(dev.daysidestation.dayside.shellkit.Lexicon.Kind.COURSE));
        assertEquals("1×", c.label);
        assertTrue(c.warn);
        assertEquals("Office Screen is playing at 1×. 2× is saved for this course.", c.line);
        // The words are the item's kind's (the lexicon): a show's, a poem collection's.
        assertEquals("Office Screen is playing at 1×. 2× is saved for this show.",
                SpeedChip.of(1f, -1f, 2f, false, "Office Screen", dev.daysidestation.dayside.shellkit.Lexicon.of(dev.daysidestation.dayside.shellkit.Lexicon.Kind.SHOW)).line);
        assertEquals("Office Screen is playing at 1×. 2× is saved for this poem collection.",
                SpeedChip.of(1f, -1f, 2f, false, "Office Screen", dev.daysidestation.dayside.shellkit.Lexicon.of(dev.daysidestation.dayside.shellkit.Lexicon.Kind.POEMS)).line);
        assertEquals("Retry 2×", c.retry);
        assertEquals(2f, c.retryRate, 0.001f);
        assertTrue(c.description.contains("playing at 1×"));
    }

    /** What this phone asked of the target for this item wins over what home remembers, and is said as asked. */
    @Test public void anAskedRateIsTheOneThatCounts() {
        SpeedChip c = SpeedChip.of(1f, 1.5f, 2f, false, "Office Screen", dev.daysidestation.dayside.shellkit.Lexicon.of(dev.daysidestation.dayside.shellkit.Lexicon.Kind.COURSE));
        assertTrue(c.warn);
        assertEquals("Office Screen is playing at 1×. You asked for 1.5×.", c.line);
        assertEquals("Retry 1.5×", c.retry);
        assertFalse("asked and playing agree", SpeedChip.of(1.5f, 1.5f, 2f, false, "Office Screen", dev.daysidestation.dayside.shellkit.Lexicon.of(dev.daysidestation.dayside.shellkit.Lexicon.Kind.COURSE)).warn);
    }

    /** While a speed change is on its way the target has not had its say yet: no amber. */
    @Test public void aPendingChangeIsNotAMismatch() {
        assertFalse(SpeedChip.of(1f, 2f, 2f, true, "Office Screen", dev.daysidestation.dayside.shellkit.Lexicon.of(dev.daysidestation.dayside.shellkit.Lexicon.Kind.COURSE)).warn);
    }

    /** A target that has not reported its rate: no number made up, and no mismatch claimed. */
    @Test public void anUnreportedRateIsUnconfirmed() {
        SpeedChip c = SpeedChip.of(-1f, -1f, 2f, false, "Office Screen", dev.daysidestation.dayside.shellkit.Lexicon.of(dev.daysidestation.dayside.shellkit.Lexicon.Kind.COURSE));
        assertEquals("—", c.label);
        assertFalse(c.warn);
        assertEquals("Speed, Office Screen hasn’t reported it", c.description);
    }

    @Test public void thisPhoneNeverWarns() {
        assertFalse(SpeedChip.of(1.25f, -1f, -1f, false, "This phone", dev.daysidestation.dayside.shellkit.Lexicon.of(dev.daysidestation.dayside.shellkit.Lexicon.Kind.COURSE)).warn);
        assertEquals("1.25×", SpeedChip.of(1.25f, -1f, -1f, false, "This phone", dev.daysidestation.dayside.shellkit.Lexicon.of(dev.daysidestation.dayside.shellkit.Lexicon.Kind.COURSE)).label);
    }

    @Test public void aScreensRateReportRidesAsOneExtra() {
        float[] r = SpeedChip.decode(SpeedChip.encode(1f, 2f, true));
        assertEquals(1f, r[0], 0.001f);
        assertEquals(2f, r[1], 0.001f);
        assertEquals(1f, r[2], 0.001f);
        float[] none = SpeedChip.decode("");
        assertEquals(-1f, none[0], 0.001f);
        assertEquals(-1f, SpeedChip.decode("x;y;z")[1], 0.001f);
    }
}
