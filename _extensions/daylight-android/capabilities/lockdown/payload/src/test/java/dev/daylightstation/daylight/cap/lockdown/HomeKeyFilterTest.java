package dev.daylightstation.daylight.cap.lockdown;

import static org.junit.Assert.*;

import android.view.KeyEvent;

import org.junit.Test;

public class HomeKeyFilterTest {
    private static final int HOME = KeyEvent.KEYCODE_HOME;

    private boolean applies;
    private int presses;
    private final HomeKeyFilter filter = new HomeKeyFilter(() -> applies, () -> presses++);

    @Test public void homeIsKeptWhileLockdownApplies() {
        applies = true;
        assertTrue("down", filter.onKey(HOME, true, 0));
        assertTrue("up", filter.onKey(HOME, false, 0));
        assertEquals(1, presses);
        assertEquals(1, filter.consumed());
    }

    @Test public void homePassesWhenLockdownDoesNotApply() {
        applies = false;
        assertFalse(filter.onKey(HOME, true, 0));
        assertFalse(filter.onKey(HOME, true, 1));
        assertFalse(filter.onKey(HOME, false, 0));
        assertEquals("Android's own Home acts, not the filter", 0, presses);
        assertEquals(0, filter.consumed());
    }

    @Test public void otherKeysAlwaysPass() {
        applies = true;
        for (int code : new int[] { KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_VOLUME_UP,
                KeyEvent.KEYCODE_MEDIA_REWIND, KeyEvent.KEYCODE_MENU, KeyEvent.KEYCODE_APP_SWITCH }) {
            assertFalse("down " + code, filter.onKey(code, true, 0));
            assertFalse("repeat " + code, filter.onKey(code, true, 1));
            assertFalse("up " + code, filter.onKey(code, false, 0));
        }
        assertEquals(0, presses);
    }

    @Test public void theActionRunsOnceOnUpNotOnDownOrRepeats() {
        applies = true;
        assertTrue(filter.onKey(HOME, true, 0));
        assertEquals("nothing on the down", 0, presses);
        // A held key: repeats, the long-press one among them.
        for (int r = 1; r <= 5; r++) assertTrue("repeat " + r, filter.onKey(HOME, true, r));
        assertEquals("nothing on the repeats", 0, presses);
        assertTrue(filter.onKey(HOME, false, 0));
        assertEquals("once, on the up", 1, presses);
    }

    @Test public void aDoubleTapIsTwoPressesBothKept() {
        applies = true;
        for (int i = 0; i < 2; i++) {
            assertTrue(filter.onKey(HOME, true, 0));
            assertTrue(filter.onKey(HOME, false, 0));
        }
        // The kiosk's HomePress debounce decides that the second one does nothing.
        assertEquals(2, presses);
    }

    @Test public void aPressFollowsTheDecisionMadeOnItsFirstDown() {
        applies = true;
        assertTrue(filter.onKey(HOME, true, 0));
        applies = false; // the kiosk left the front mid-press: the press stays whole
        assertTrue(filter.onKey(HOME, true, 1));
        assertTrue(filter.onKey(HOME, false, 0));
        assertEquals(1, presses);

        assertFalse("the next press is decided afresh", filter.onKey(HOME, true, 0));
        applies = true;
        assertFalse(filter.onKey(HOME, false, 0));
        assertEquals(1, presses);
    }

    @Test public void aPressAlreadyUnderWayWhenTheFilterArrivedPasses() {
        applies = true;
        assertFalse("a repeat with no first down seen", filter.onKey(HOME, true, 3));
        assertFalse("its up", filter.onKey(HOME, false, 0));
        assertEquals(0, presses);
    }
}
