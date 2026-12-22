package dev.daysidestation.dayside.cap.pushreceiver.shell;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class PushLinkNoticeTest {
    /** Off, each start's notice is marked deferred, so Android has not shown it when the service leaves the foreground. */
    @Test public void theStartNoticeIsDeferredOnlyWhenSwitchedOff() {
        assertTrue(PushLinkNotice.deferStart(false));
        assertFalse(PushLinkNotice.deferStart(true));
    }

    /** Android 12+ may post a foreground notice up to about 10 s late: once soon, once after that window. */
    @Test public void theNoticeIsCancelledAgainAfterOneAndElevenSeconds() {
        assertArrayEquals(new long[] { 1_000L, 11_000L }, PushLinkNotice.RECANCEL_MS);
        long last = PushLinkNotice.RECANCEL_MS[PushLinkNotice.RECANCEL_MS.length - 1];
        assertTrue(last > 10_000L);
    }

    /** Switched back on before the timer fires: the card is wanted, so it is left alone. */
    @Test public void aLateCancelRunsOnlyWhileStillSwitchedOff() {
        assertTrue(PushLinkNotice.recancel(false));
        assertFalse(PushLinkNotice.recancel(true));
    }

    /** A notice a deferred post left behind (phone 367) is cleared when the service is next created. */
    @Test public void aLeftoverNoticeIsClearedOnCreateOnlyWhenOff() {
        assertTrue(PushLinkNotice.clearLeftover(false));
        assertFalse(PushLinkNotice.clearLeftover(true));
    }

    @Test public void theLoggedActionsAreTheThreeWords() {
        assertEquals("shown", PushLinkNotice.SHOWN);
        assertEquals("removed", PushLinkNotice.REMOVED);
        assertEquals("recancelled", PushLinkNotice.RECANCELLED);
    }
}
