package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;

import java.util.ArrayList;
import java.util.List;

import org.junit.Test;

public class TouchTrailTest {
    private static final int SLOP = 16;

    @Test public void aTapAndASwipeAreRecordedWithTheirControl() throws Exception {
        TouchTrail t = new TouchTrail(SLOP);
        t.down(100, 100, "home.screen_off", false);
        TouchTrail.Event tap = t.up(104, 102);
        assertEquals("ui.tap", tap.name);
        assertEquals("home.screen_off", tap.data.getString("control"));
        t.down(500, 100, "(none)", false);
        TouchTrail.Event swipe = t.up(100, 110);
        assertEquals("ui.swipe", swipe.name);
        assertEquals("left", swipe.data.getString("direction"));
    }

    /** A parent typing the code on the pad: every key, the delete key, and a slip across keys. */
    @Test public void aSecretPadLeavesNoEventAndNoDigit() {
        TouchTrail t = new TouchTrail(SLOP);
        List<TouchTrail.Event> logged = new ArrayList<>();
        String[] keys = { "3", "8", "6", "Delete", "6", "0", "4", "9" };
        for (int i = 0; i < keys.length; i++) {
            t.down(400 + i, 900, keys[i], true);
            TouchTrail.Event e = t.up(i % 2 == 0 ? 400 + i : 600, 900);   // taps and swipes
            if (e != null) logged.add(e);
        }
        assertEquals("no event at all", 0, logged.size());
        // A touch after the pad is recorded as usual, with nothing of the pad in it.
        t.down(10, 10, "home.parent.close", false);
        TouchTrail.Event after = t.up(10, 10);
        assertFalse(after.data.toString().matches(".*\\d.*"));
    }

    @Test public void anUpWithoutADownRecordsNothing() {
        assertNull(new TouchTrail(SLOP).up(1, 1));
    }
}
