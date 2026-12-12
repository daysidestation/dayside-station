package dev.daylightstation.daylight.shellkit;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** Home's Continue pager inside the page's vertical scroll (phone 393): sideways pages, vertical scrolls. */
public class SnapPagerTest {
    private static final int SLOP = 24;

    @Test public void aSidewaysDragIsThePagers() {
        assertTrue(SnapPager.claims(-40, 5, SLOP, true));
        assertTrue(SnapPager.claims(40, -20, SLOP, true));
    }

    @Test public void aVerticalOrDiagonalDragIsThePagesScroll() {
        assertFalse("straight down", SnapPager.claims(3, 80, SLOP, true));
        assertFalse("diagonal, not clearly sideways", SnapPager.claims(40, 30, SLOP, true));
        assertFalse("inside the slop", SnapPager.claims(-20, 0, SLOP, true));
        assertFalse("no page that way", SnapPager.claims(-60, 0, SLOP, false));
    }

    @Test public void aLetGoSnapsOnePageAtATime() {
        assertEquals("nearest", 0, SnapPager.target(0.4f, 0, 400, 2));
        assertEquals("nearest", 1, SnapPager.target(0.6f, 0, 400, 2));
        assertEquals("a fling left goes on one", 1, SnapPager.target(0.1f, -2000, 400, 3));
        assertEquals("a fling right goes back one", 0, SnapPager.target(0.9f, 2000, 400, 3));
        assertEquals("never past the end", 1, SnapPager.target(1.0f, -2000, 400, 2));
        assertEquals("Page 2 of 3", SnapPager.spoken(1, 3));
    }
}
