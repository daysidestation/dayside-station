package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.junit.Test;

/** A sideways swipe on the control zone flips its face (ZoneSwipe), and never takes a swipe down to close. */
public class ZoneSwipeTest {
    /** A 2.625 density phone (420 dpi) with its 8 dp touch slop. */
    private static final float DENSITY = 2.625f, SLOP = 21f;
    private final ZoneSwipe rule = new ZoneSwipe(DENSITY, SLOP);
    private final DismissGesture close = new DismissGesture(DENSITY, SLOP);

    private static float dp(float v) { return v * DENSITY; }

    @Test public void itStartsOnlyOnTheZonesBackgroundOfATargetWithADpad() {
        assertTrue(ZoneSwipe.mayStart(true, true, false, false));
        assertFalse("a ring key takes its touch on touch-down", ZoneSwipe.mayStart(true, true, true, false));
        assertFalse("off the zone", ZoneSwipe.mayStart(true, false, false, false));
        assertFalse("this phone or a speaker: one face", ZoneSwipe.mayStart(false, true, false, false));
        assertFalse("the close drag has it", ZoneSwipe.mayStart(true, true, false, true));
    }

    @Test public void clearlySidewaysIsTakenShortOfThatItWaits() {
        assertEquals(ZoneSwipe.Move.UNDECIDED, rule.decide(dp(10), 0));
        assertEquals("past the slop, short of 24 dp", ZoneSwipe.Move.UNDECIDED, rule.decide(dp(20), dp(2)));
        assertEquals(ZoneSwipe.Move.MINE, rule.decide(dp(24), dp(5)));
        assertEquals(ZoneSwipe.Move.MINE, rule.decide(-dp(30), -dp(10)));
        assertEquals("less than twice as far across as down is not sideways", ZoneSwipe.Move.NOT_MINE, rule.decide(dp(30), dp(15) + 1));
    }

    /** Down is the close's: the zone lets go of it, and the close takes it. Never both. */
    @Test public void itNeverFightsTheSwipeDownToClose() {
        float[][] moves = {
            { 0, dp(20) }, { dp(5), dp(20) }, { dp(10), dp(40) }, { dp(30), dp(14) }, { dp(40), dp(10) },
            { dp(60), dp(2) }, { -dp(50), dp(20) }, { dp(4), -dp(30) }, { dp(15), dp(15) },
        };
        for (float[] m : moves) {
            boolean zone = rule.decide(m[0], m[1]) == ZoneSwipe.Move.MINE;
            boolean dismiss = close.decide(m[0], m[1]) == DismissGesture.Move.DISMISS;
            assertFalse("both took " + m[0] + "," + m[1], zone && dismiss);
        }
        assertEquals(ZoneSwipe.Move.NOT_MINE, rule.decide(dp(3), dp(20)));
        assertEquals(DismissGesture.Move.DISMISS, close.decide(dp(3), dp(20)));
        // A clearly sideways drag: the close lets go of it first (past the slop), the zone takes it.
        assertEquals(DismissGesture.Move.NOT_MINE, close.decide(dp(24), dp(5)));
        assertEquals(ZoneSwipe.Move.MINE, rule.decide(dp(24), dp(5)));
    }

    @Test public void leftBringsTheDpadRightThePlayer() {
        assertEquals(Boolean.TRUE, rule.flipTo(-dp(80), dp(4), false));
        assertEquals(Boolean.FALSE, rule.flipTo(dp(80), -dp(4), true));
        assertNull("already the D-pad", rule.flipTo(-dp(80), 0, true));
        assertNull("already the player", rule.flipTo(dp(80), 0, false));
        assertNull("too short", rule.flipTo(-dp(50), 0, false));
        assertNull("went off up or down", rule.flipTo(-dp(80), dp(50), false));
    }
}
