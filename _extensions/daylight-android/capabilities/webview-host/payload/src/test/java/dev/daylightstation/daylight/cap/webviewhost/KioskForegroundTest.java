package dev.daylightstation.daylight.cap.webviewhost;

import static org.junit.Assert.*;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

public class KioskForegroundTest {
    /** A device: what it answers, and the order it was asked things in. */
    private static final class Device implements KioskForeground.Ops {
        Boolean screenOn = true;
        boolean wakeWorks = true, attached = true, inFront, relaunchAttaches = true, recallWorks = true, relaunchAsked = true;
        final List<String> calls = new ArrayList<>();

        @Override public Boolean screenOn() { return screenOn; }
        @Override public boolean wake(long waitMs) { calls.add("wake"); if (wakeWorks) screenOn = true; return screenOn; }
        @Override public boolean attached() { return attached; }
        @Override public boolean relaunch() { calls.add("relaunch"); return relaunchAsked; }
        @Override public boolean waitAttached(long ms) {
            calls.add("wait " + ms);
            if (relaunchAsked && relaunchAttaches) attached = true;
            return attached;
        }
        @Override public boolean inForeground() { return inFront; }
        @Override public boolean recall(long ms) { calls.add("recall"); if (recallWorks) inFront = true; return inFront; }
    }

    @Test public void foregroundRelaunchesWhenDetached() {
        Device d = new Device();
        d.attached = false;
        KioskForeground.Outcome o = KioskForeground.run(d);
        assertTrue(o.ok);
        assertTrue(o.attached);
        assertTrue(o.relaunched);
        assertEquals(List.of("relaunch", "wait " + KioskForeground.ATTACH_WAIT_MS, "recall"), d.calls);
        assertTrue(o.inFront);
    }

    @Test public void foregroundWakesDisplayFirst() {
        Device d = new Device();
        d.screenOn = false;
        d.attached = false;
        KioskForeground.Outcome o = KioskForeground.run(d);
        assertEquals("wake", d.calls.get(0));
        assertEquals("relaunch", d.calls.get(1));
        assertTrue(o.ok);
        assertTrue(o.screenOn);
    }

    @Test public void attachedButDarkIs200WithScreenOnFalse() {
        // The display would not come on (no way to wake it): an attached kiosk behind a dark
        // display is not resumed, and that is as far as it can go. Not a failure.
        Device d = new Device();
        d.screenOn = false;
        d.wakeWorks = false;
        d.attached = false;
        KioskForeground.Outcome o = KioskForeground.run(d);
        assertTrue(o.ok);
        assertTrue(o.attached);
        assertFalse(o.screenOn);
        assertFalse(o.inFront);
        assertFalse("no recall over a dark display: it cannot resume", d.calls.contains("recall"));
        assertNull(o.error);
    }

    @Test public void stillDetachedAfterWaitIs409() {
        Device d = new Device();
        d.attached = false;
        d.relaunchAttaches = false;
        KioskForeground.Outcome o = KioskForeground.run(d);
        assertFalse(o.ok);
        assertFalse(o.attached);
        assertEquals("no_kiosk_activity", o.error);
        assertFalse("nothing to recall", d.calls.contains("recall"));
    }

    @Test public void aRelaunchThatCouldNotBeAskedDoesNotWait() {
        Device d = new Device();
        d.attached = false;
        d.relaunchAsked = false;
        KioskForeground.Outcome o = KioskForeground.run(d);
        assertFalse(o.ok);
        assertEquals(List.of("relaunch"), d.calls);
        assertEquals("no_kiosk_activity", o.error);
    }

    @Test public void attachedAndLitButNotInFrontIsRecalledAsBefore() {
        Device d = new Device();
        KioskForeground.Outcome o = KioskForeground.run(d);
        assertEquals(List.of("recall"), d.calls);
        assertTrue(o.ok);
        assertFalse(o.relaunched);
    }

    @Test public void aRecallThatDoesNotTakeIsNotInForeground() {
        Device d = new Device();
        d.recallWorks = false;
        KioskForeground.Outcome o = KioskForeground.run(d);
        assertFalse(o.ok);
        assertEquals("not_in_foreground", o.error);
    }

    @Test public void alreadyInFrontDoesNothing() {
        Device d = new Device();
        d.inFront = true;
        KioskForeground.Outcome o = KioskForeground.run(d);
        assertTrue(o.ok);
        assertTrue(d.calls.isEmpty());
    }

    @Test public void anUnknownDisplayIsTreatedAsOn() {
        Device d = new Device();
        d.screenOn = null;
        KioskForeground.Outcome o = KioskForeground.run(d);
        assertFalse(d.calls.contains("wake"));
        assertTrue(d.calls.contains("recall"));
        assertTrue(o.ok);
    }
}
