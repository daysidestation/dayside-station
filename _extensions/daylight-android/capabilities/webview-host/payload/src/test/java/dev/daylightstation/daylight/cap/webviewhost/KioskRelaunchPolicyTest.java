package dev.daylightstation.daylight.cap.webviewhost;

import static org.junit.Assert.*;

import org.junit.Test;

public class KioskRelaunchPolicyTest {
    private static final long T0 = 1_000_000L;

    private static KioskRelaunchPolicy.Decision decide(boolean kiosk, boolean running, boolean present,
                                                       long absentSince, int attempts, long lastAttempt, long now) {
        return KioskRelaunchPolicy.decide(kiosk, running, present, absentSince, attempts, lastAttempt, now);
    }

    @Test public void noRelaunchInsideGrace() {
        KioskRelaunchPolicy.Decision d = decide(true, true, false, T0, 0, 0, T0 + 4_000);
        assertFalse(d.relaunch);
        assertEquals("waits out the rest of the grace", 1_000, d.waitMs);
        assertEquals("grace", d.reason);
    }

    @Test public void relaunchAfterGraceEvenWithDisplayOff() {
        // The policy has no display input: the page must exist before the next wake.
        KioskRelaunchPolicy.Decision d = decide(true, true, false, T0, 0, 0, T0 + KioskRelaunchPolicy.GRACE_MS);
        assertTrue(d.relaunch);
    }

    @Test public void attachedResetsEverything() {
        KioskRelaunchPolicy.Decision d = decide(true, true, true, T0, 4, T0 + 100_000, T0 + 100_001);
        assertFalse(d.relaunch);
        assertEquals("nothing to wait for", -1, d.waitMs);
    }

    @Test public void notAKioskRightNowLooksAgainLater() {
        // A timed unlock can be open when the window dies; the lock comes back later.
        KioskRelaunchPolicy.Decision d = decide(false, true, false, T0, 0, 0, T0 + 3_600_000);
        assertFalse(d.relaunch);
        assertEquals(KioskRelaunchPolicy.MIN_GAP_MS, d.waitMs);
    }

    @Test public void stoppedNeverRelaunches() {
        KioskRelaunchPolicy.Decision d = decide(true, false, false, T0, 0, 0, T0 + 3_600_000);
        assertFalse(d.relaunch);
        assertEquals(-1, d.waitMs);
    }

    @Test public void pacesAt30sThenBacksOffTo5min() {
        long last = T0 + 60_000;
        KioskRelaunchPolicy.Decision early = decide(true, true, false, T0, 1, last, last + 10_000);
        assertFalse(early.relaunch);
        assertEquals(20_000, early.waitMs);
        assertTrue(decide(true, true, false, T0, 4, last, last + KioskRelaunchPolicy.MIN_GAP_MS).relaunch);

        KioskRelaunchPolicy.Decision backedOff = decide(true, true, false, T0, 5, last, last + KioskRelaunchPolicy.MIN_GAP_MS);
        assertFalse("after five in a row the gap is five minutes", backedOff.relaunch);
        assertEquals(KioskRelaunchPolicy.BACKOFF_MAX_MS - KioskRelaunchPolicy.MIN_GAP_MS, backedOff.waitMs);
        assertTrue("it still tries, every five minutes",
                decide(true, true, false, T0, 9, last, last + KioskRelaunchPolicy.BACKOFF_MAX_MS).relaunch);
    }

    @Test public void givesUpAfter5InARowOnce() {
        assertFalse(KioskRelaunchPolicy.givingUp(4));
        assertTrue(KioskRelaunchPolicy.givingUp(5));
        assertFalse("said once, not at every later attempt", KioskRelaunchPolicy.givingUp(6));
    }

    @Test public void restoresTheLastPageOnTheStartOriginElseTheStart() {
        String start = "https://kiosk.example/piano?device=x";
        assertEquals("https://kiosk.example/piano/playalong",
                KioskRelaunchPolicy.restoreUrl("https://kiosk.example/piano/playalong", start));
        assertEquals("another origin is never restored", start,
                KioskRelaunchPolicy.restoreUrl("https://elsewhere.example/x", start));
        assertEquals(start, KioskRelaunchPolicy.restoreUrl("", start));
        assertEquals(start, KioskRelaunchPolicy.restoreUrl(null, start));
        assertEquals("about:blank is not a page to come back to", start, KioskRelaunchPolicy.restoreUrl("about:blank", start));
        assertNull("no start URL: nothing to restore", KioskRelaunchPolicy.restoreUrl("https://kiosk.example/a", ""));
    }

    @Test public void anotherAppKnownInFrontDefers() {
        assertTrue(KioskRelaunchPolicy.deferForApp("org.example.game", "own.pkg", null, 0, 0, T0));
        assertFalse(KioskRelaunchPolicy.deferForApp("own.pkg", "own.pkg", null, 0, 0, T0));
    }

    @Test public void anUnknownFrontRightAfterTheKioskLaunchedAGameDefers() {
        long launched = T0 - 60_000, resumedBefore = T0 - 120_000;
        assertTrue("a game it launched may be what is in front",
                KioskRelaunchPolicy.deferForApp(null, "own.pkg", "org.example.game", launched, resumedBefore, T0));
        assertFalse("the kiosk was back in front after that launch: the game is over",
                KioskRelaunchPolicy.deferForApp(null, "own.pkg", "org.example.game", launched, launched + 5_000, T0));
        assertFalse("a launch long ago says nothing about now",
                KioskRelaunchPolicy.deferForApp(null, "own.pkg", "org.example.game", T0 - KioskRelaunchPolicy.LAUNCH_HOLD_MS - 1, 0, T0));
        assertFalse("nothing launched: unknown is the dark display or the keyguard",
                KioskRelaunchPolicy.deferForApp(null, "own.pkg", null, 0, 0, T0));
    }
}
