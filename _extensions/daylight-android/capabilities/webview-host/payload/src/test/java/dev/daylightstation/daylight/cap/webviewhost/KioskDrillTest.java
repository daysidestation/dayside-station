package dev.daylightstation.daylight.cap.webviewhost;

import static org.junit.Assert.*;

import org.junit.Test;

public class KioskDrillTest {
    private static final String OWN = "own.pkg";
    private static final long QUIET = KioskDrill.QUIET_MS;

    /** A payload up long enough to have seen any input, that launched nothing since its window came back. */
    private static String refusal(boolean couldBeKiosk, boolean kiosk, boolean lossOpen, boolean attached,
                                  String front, long sinceInputMs, long sinceNoteMs) {
        return KioskDrill.refusal(couldBeKiosk, kiosk, lossOpen, attached, front, OWN, sinceInputMs, sinceNoteMs,
                QUIET, 0, 0);
    }

    @Test public void anIdleAttachedKioskMayBeDrilled() {
        assertNull(refusal(true, true, false, true, null, -1, -1));
        assertNull("its own window in front", refusal(true, true, false, true, OWN, -1, -1));
        assertNull("the last touch is older than the quiet window", refusal(true, true, false, true, null, QUIET, QUIET + 1));
    }

    @Test public void aBuildNothingWatchesIsNotDrilled() {
        // No watchdog would bring the window back: the drill would only take it away.
        assertEquals("not_a_kiosk", refusal(false, false, false, true, null, -1, -1));
        assertEquals("a timed unlock is open", "not_a_kiosk", refusal(true, false, false, true, null, -1, -1));
    }

    @Test public void aLossAlreadyBeingRepairedIsNotDrilledAgain() {
        assertEquals("kiosk_loss_in_progress", refusal(true, true, true, false, null, -1, -1));
    }

    @Test public void thereMustBeAWindowToLose() {
        assertEquals("no_kiosk_activity", refusal(true, true, false, false, null, -1, -1));
    }

    @Test public void aGameInFrontIsNeverDrilled() {
        assertEquals("another_app_in_front", refusal(true, true, false, true, "com.retroarch", -1, -1));
    }

    @Test public void aChildTouchingTheScreenOrPlayingThePianoIsNeverDrilled() {
        assertEquals("child_active", refusal(true, true, false, true, null, 0, -1));
        assertEquals("child_active", refusal(true, true, false, true, null, QUIET - 1, -1));
        assertEquals("a note on the keyboard", "child_active", refusal(true, true, false, true, null, -1, 1_000));
        assertEquals("child_active", refusal(true, true, false, true, null, -1, QUIET - 1));
    }

    @Test public void theQuietWindowIsTheIdleScriptsFiveMinutes() {
        assertEquals(5 * 60_000L, KioskDrill.QUIET_MS);
    }

    @Test public void aMarkIsTakenOnceAndOnlyWhileFresh() {
        KioskDrill.Mark m = new KioskDrill.Mark();
        assertNull(m.take(0));
        m.set("drill-a", 1_000);
        assertEquals("drill-a", m.peek(1_000 + KioskDrill.MARK_MS - 1));
        assertEquals("drill-a", m.take(1_000 + KioskDrill.MARK_MS - 1));
        assertNull("taken once", m.take(1_001));
        m.set("drill-b", 1_000);
        assertNull("a loss that did not follow in time is not the drill's", m.take(1_000 + KioskDrill.MARK_MS));
        assertNull(m.peek(1_000));
    }

    @Test public void aMarkCanBeWithdrawn() {
        KioskDrill.Mark m = new KioskDrill.Mark();
        m.set("drill-a", 1_000);
        m.clear("drill-a");
        assertNull(m.take(1_001));
    }

    @Test public void drillIdsAreDistinctAndSayTheyAreDrills() {
        String a = KioskDrill.newId(1_000), b = KioskDrill.newId(1_000);
        assertTrue(a.startsWith("drill-"));
        assertNotEquals(a, b);
    }

    @Test public void theDestroyedLineStillKnowsTheDrillAfterTheWatchdogTookIt() {
        // The shell withdraws the window (the watchdog takes the mark) before the session
        // hears the detach that writes kiosk.lifecycle destroyed.
        KioskDrill.Mark m = new KioskDrill.Mark();
        m.set("drill-a", 1_000);
        assertEquals("drill-a", m.take(1_050));
        assertEquals("drill-a", m.recent(1_060));
        assertNull("only for as long as a mark lives", m.recent(1_050 + KioskDrill.MARK_MS));
        assertNull(new KioskDrill.Mark().recent(0));
    }

    @Test public void noInputSinceAPayloadThatJustStartedIsNotQuiet() {
        // -1 means "none seen", and a payload up for less than the quiet window has not been watching long enough.
        assertEquals("just_started", KioskDrill.refusal(true, true, false, true, null, OWN, -1, -1, QUIET - 1, 0, 0));
        assertEquals("just_started", KioskDrill.refusal(true, true, false, true, null, OWN, -1, -1, 0, 0, 0));
        assertNull(KioskDrill.refusal(true, true, false, true, null, OWN, -1, -1, QUIET, 0, 0));
    }

    @Test public void anUnknownFrontAfterTheKioskLaunchedAnAppIsAGameInFront() {
        // The watchdog's own hold: launched at 2000, not resumed since (last resume 1000).
        assertEquals("another_app_in_front", KioskDrill.refusal(true, true, false, true, null, OWN, -1, -1, QUIET, 2_000, 1_000));
        assertNull("back in front since the launch", KioskDrill.refusal(true, true, false, true, null, OWN, -1, -1, QUIET, 1_000, 2_000));
        assertNull("a known own front wins", KioskDrill.refusal(true, true, false, true, OWN, OWN, -1, -1, QUIET, 2_000, 1_000));
    }

    @Test public void aFailedDrillWithdrawsOnlyItsOwnMark() {
        KioskDrill.Mark m = new KioskDrill.Mark();
        m.set("drill-b", 1_000);
        m.clear("drill-a");               // an older request failing late
        assertEquals("drill-b", m.peek(1_001));
        m.clear("drill-b");
        assertNull(m.peek(1_001));
    }

    @Test public void aWindowThatAttachesEndsTheTakenDrillsLabel() {
        KioskDrill.Mark m = new KioskDrill.Mark();
        m.set("drill-a", 1_000);
        m.take(1_010);
        m.attached();                     // the relaunched window is up: the drill is over
        assertNull("a real destroy right after is not the drill's", m.recent(1_020));
    }

    @Test public void attachingLeavesAPendingMarkAlone() {
        KioskDrill.Mark m = new KioskDrill.Mark();
        m.set("drill-a", 1_000);
        m.attached();
        assertEquals("drill-a", m.peek(1_001));
    }
}
