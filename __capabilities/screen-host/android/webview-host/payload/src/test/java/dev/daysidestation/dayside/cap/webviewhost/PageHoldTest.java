package dev.daysidestation.dayside.cap.webviewhost;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class PageHoldTest {
    private final PageHold hold = new PageHold();

    @Test public void itEndsByItself() {
        assertFalse(hold.on(1_000));
        hold.set(1_000, 60);
        assertTrue(hold.on(60_999));
        assertEquals(1, hold.secondsLeft(60_999));
        assertFalse(hold.on(61_000));
        assertEquals(0, hold.secondsLeft(61_000));
    }

    @Test public void zeroEndsIt() {
        hold.set(1_000, 60);
        hold.set(2_000, 0);
        assertFalse(hold.on(2_001));
    }

    @Test public void anHourIsTheMost() {
        assertThrows(IllegalArgumentException.class, () -> hold.set(0, 3_601));
        assertThrows(IllegalArgumentException.class, () -> hold.set(0, -1));
    }

    @Test public void thePageComesBackUnlessSomebodyClosedItOrTurnedTheScreenOff() {
        assertFalse(hold.comesBack(0, false, true));
        hold.set(0, 60);
        assertTrue(hold.comesBack(1, false, true));
        assertFalse(hold.comesBack(1, true, true));
        assertFalse(hold.comesBack(1, false, false));
    }
}
