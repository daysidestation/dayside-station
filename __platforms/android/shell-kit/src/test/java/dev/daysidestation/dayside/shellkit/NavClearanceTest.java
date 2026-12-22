package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.*;

import org.junit.Test;

/** Phone 389: the bottom row's bottom stays at or above the screen's height less the navigation inset. */
public class NavClearanceTest {
    private static final int SCREEN = 2340, NAV = 144;   // an S24 with three-button navigation, px

    @Test public void aWindowAboveTheBarNeedsNothing() {
        assertEquals(0, NavClearance.pad(SCREEN - NAV, SCREEN, NAV));
        assertEquals(0, NavClearance.pad(SCREEN, SCREEN, 0));
    }

    @Test public void aWindowBehindTheBarIsPaddedByThePartUnderIt() {
        assertEquals(NAV, NavClearance.pad(SCREEN, SCREEN, NAV));
        assertEquals(40, NavClearance.pad(SCREEN - NAV + 40, SCREEN, NAV));
    }

    @Test public void thePaddedRowIsClear() {
        int rootBottom = SCREEN;
        int pad = NavClearance.pad(rootBottom, SCREEN, NAV);
        int rowBottom = rootBottom - pad;
        assertTrue(NavClearance.clear(rowBottom, SCREEN, NAV));
        assertFalse("phone 389: the row ran 8 dp (24 px) past the bar's top", NavClearance.clear(SCREEN - NAV + 24, SCREEN, NAV));
    }
}
