package dev.daysidestation.dayside.cap.webviewhost;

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

    private static KioskRelaunchPolicy.Hold hold(String front, String launched, long launchAt, long resumedAt,
                                                 Boolean screenOn, Boolean keyguard, long absentSince, long now) {
        return KioskRelaunchPolicy.hold(front, false, "own.pkg", launched, launchAt, resumedAt, screenOn, keyguard, absentSince, now);
    }

    @Test public void anotherAppKnownInFrontHoldsWhateverTheDisplayAndForAsLongAsItIsThere() {
        KioskRelaunchPolicy.Hold h = hold("org.example.game", null, 0, 0, false, true, T0, T0 + 86_400_000L);
        assertNotNull(h);
        assertTrue(h.reason, h.reason.contains("org.example.game"));
        assertEquals(KioskRelaunchPolicy.MIN_GAP_MS, h.waitMs);
        assertNull("our own package in front is not a hold", hold("own.pkg", null, 0, 0, true, false, T0, T0 + 10_000));
    }

    @Test public void anAppTheLockDoesNotAllowNeverHolds() {
        assertNull(KioskRelaunchPolicy.hold("org.example.makershome", true, "own.pkg", null, 0, 0, false, true, T0, T0 + 10_000));
    }

    @Test public void anUnknownFrontAfterALaunchHoldsOnlyOnALitUnlockedDisplayForFiveMinutes() {
        long launched = T0 - 60_000, resumedBefore = T0 - 120_000;
        KioskRelaunchPolicy.Hold h = hold(null, "org.example.game", launched, resumedBefore, true, false, T0, T0 + 10_000);
        assertNotNull("lit and unlocked: the app it launched may be what is in front", h);
        assertEquals(KioskRelaunchPolicy.MIN_GAP_MS, h.waitMs);
        KioskRelaunchPolicy.Hold late = hold(null, "org.example.game", launched, resumedBefore, true, false, T0, T0 + 280_000);
        assertEquals("the last wait ends at the five minutes", 20_000, late.waitMs);
        assertNull("five minutes from the loss, not from the launch",
                hold(null, "org.example.game", launched, resumedBefore, true, false, T0, T0 + KioskRelaunchPolicy.UNKNOWN_FRONT_HOLD_MS));
    }

    @Test public void aDarkDisplayOrTheKeyguardNeverHolds() {
        long launched = T0 - 60_000;
        assertNull(hold(null, "org.example.game", launched, 0, false, false, T0, T0 + 10_000));
        assertNull(hold(null, "org.example.game", launched, 0, true, true, T0, T0 + 10_000));
        assertNull("not knowing the display is not a reason to wait", hold(null, "org.example.game", launched, 0, null, false, T0, T0 + 10_000));
        assertNull(hold(null, "org.example.game", launched, 0, true, null, T0, T0 + 10_000));
    }

    @Test public void anUnknownFrontWithNoLaunchSinceTheKioskWasInFrontNeverHolds() {
        assertNull(hold(null, null, 0, 0, true, false, T0, T0 + 10_000));
        assertNull("the kiosk was back in front after that launch",
                hold(null, "org.example.game", T0 - 60_000, T0 - 5_000, true, false, T0, T0 + 10_000));
    }
}
