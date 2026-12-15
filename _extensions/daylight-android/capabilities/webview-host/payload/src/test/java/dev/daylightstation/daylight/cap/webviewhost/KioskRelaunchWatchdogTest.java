package dev.daylightstation.daylight.cap.webviewhost;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

public class KioskRelaunchWatchdogTest {
    private long now = 1_000_000L;
    private final List<Long> delays = new ArrayList<>();
    private final List<Runnable> queued = new ArrayList<>();
    private int cancelled;
    private final List<String> relaunched = new ArrayList<>();
    private final List<String> logs = new ArrayList<>();
    private final List<JSONObject> logData = new ArrayList<>();
    private boolean kiosk = true, closedOnPurpose, present, otherApp;
    private String url = "https://kiosk.example/piano/playalong";
    private String how = "test";
    private KioskRelaunchWatchdog dog;

    @Before public void setUp() {
        KioskRelaunchWatchdog.Ops ops = new KioskRelaunchWatchdog.Ops() {
            @Override public boolean isKiosk() { return kiosk; }
            @Override public boolean closedOnPurpose() { return closedOnPurpose; }
            @Override public boolean otherAppInFront() { return otherApp; }
            @Override public String restoreUrl() { return url; }
            @Override public String relaunch(String u) { relaunched.add(u); return how; }
            @Override public void log(String msg, String level, JSONObject data) { logs.add(msg + ":" + level); logData.add(data); }
        };
        KioskRelaunchWatchdog.Scheduler scheduler = (r, delayMs) -> {
            delays.add(delayMs);
            queued.add(r);
            return () -> { cancelled++; queued.remove(r); };
        };
        dog = new KioskRelaunchWatchdog(ops, scheduler, () -> now);
        dog.start();
    }

    /** Run what is due, after moving the clock to it. */
    private void runNext() {
        assertFalse("nothing scheduled", queued.isEmpty());
        Runnable r = queued.remove(0);
        now += delays.get(delays.size() - 1);
        r.run();
    }

    private void lost() { present = false; dog.onComponent(false); }
    private void back() { present = true; dog.onComponent(true); }

    @Test public void aDestroyedKioskIsRelaunchedAtThePageItWasOnAfterTheGrace() {
        lost();
        assertEquals("first look at the end of the grace", Long.valueOf(KioskRelaunchPolicy.GRACE_MS), delays.get(0));
        assertTrue("nothing said inside the grace: a config change comes back by itself", logs.isEmpty());
        runNext();
        assertEquals(List.of("https://kiosk.example/piano/playalong"), relaunched);
        assertEquals(List.of("kiosk.activity.lost:warn", "kiosk.activity.relaunched:info"), logs);
        back();
        assertEquals("kiosk.activity.recovered:info", logs.get(logs.size() - 1));
        assertTrue("nothing left to run", queued.isEmpty());
    }

    @Test public void theUrlIsTakenWhenTheWindowIsLostNotWhenItIsRelaunched() {
        lost();
        url = "https://kiosk.example/piano";   // what the session would answer later
        runNext();
        assertEquals(List.of("https://kiosk.example/piano/playalong"), relaunched);
    }

    @Test public void configChangeDestroyThatComesBackInsideTheGraceIsLeftAlone() {
        lost();
        back();
        assertEquals("the pending look was cancelled", 1, cancelled);
        assertTrue(relaunched.isEmpty());
        assertTrue("a rotation is not news", logs.isEmpty());
    }

    @Test public void stoppedButAttachedIsLeftAlone() {
        // A person unlocked the kiosk to use Settings: the kiosk is stopped behind it, never null.
        back();
        assertTrue(queued.isEmpty());
        assertTrue(relaunched.isEmpty());
    }

    @Test public void stopCancelsAPendingRelaunch() {
        lost();
        dog.stop();
        assertEquals(1, cancelled);
        assertTrue(queued.isEmpty());
        dog.onComponent(false);
        assertTrue("a stopped watchdog schedules nothing", queued.isEmpty());
        assertTrue(relaunched.isEmpty());
    }

    @Test public void aRunThatLandsAfterStopDoesNothing() {
        lost();
        Runnable r = queued.get(0);
        dog.stop();
        now += KioskRelaunchPolicy.GRACE_MS;
        r.run();
        assertTrue(relaunched.isEmpty());
    }

    @Test public void notAKioskWhileTheWindowDiesButOneWhenTheLockReturns() {
        kiosk = false;                 // a timed unlock is open
        lost();
        runNext();
        assertTrue(relaunched.isEmpty());
        assertEquals("it keeps looking", Long.valueOf(KioskRelaunchPolicy.MIN_GAP_MS), delays.get(delays.size() - 1));
        runNext();
        assertTrue(relaunched.isEmpty());
        kiosk = true;                  // the lock re-engaged, display dark
        runNext();
        assertEquals(1, relaunched.size());
    }

    @Test public void aRelaunchThatDidNotTakeIsLoggedAsSuch() throws Exception {
        how = "lockdown-recall-unconfirmed";
        lost();
        runNext();
        assertEquals("kiosk.activity.relaunched:warn", logs.get(logs.size() - 1));
        assertEquals("lockdown-recall-unconfirmed", logData.get(logData.size() - 1).getString("how"));
    }

    @Test public void aWindowTheKioskClosedOnPurposeIsNotReopened() {
        closedOnPurpose = true;
        lost();
        if (!queued.isEmpty()) runNext();
        assertTrue(relaunched.isEmpty());
    }

    @Test public void retriesArePacedAndTheGiveUpIsSaidOnce() {
        lost();
        runNext();                                  // attempt 1 at the grace
        for (int i = 2; i <= 5; i++) {
            assertEquals(Long.valueOf(KioskRelaunchPolicy.MIN_GAP_MS), delays.get(delays.size() - 1));
            runNext();
        }
        assertEquals(5, relaunched.size());
        assertEquals("then every five minutes", Long.valueOf(KioskRelaunchPolicy.BACKOFF_MAX_MS), delays.get(delays.size() - 1));
        long gaveUp = logs.stream().filter(l -> l.startsWith("kiosk.activity.relaunch-gave-up")).count();
        assertEquals(1, gaveUp);
        runNext();
        runNext();
        assertEquals(7, relaunched.size());
        assertEquals("still once", 1, logs.stream().filter(l -> l.startsWith("kiosk.activity.relaunch-gave-up")).count());
        back();
        // A new loss starts the count again.
        lost();
        runNext();
        assertEquals(8, relaunched.size());
        assertEquals(Long.valueOf(KioskRelaunchPolicy.MIN_GAP_MS), delays.get(delays.size() - 1));
    }

    @Test public void theRelaunchLineSaysTheAttemptAndHowLongItWasGone() throws Exception {
        lost();
        runNext();
        JSONObject relaunchLine = logData.get(1);
        assertEquals(1, relaunchLine.getInt("attempt"));
        assertEquals("test", relaunchLine.getString("how"));
        assertEquals(KioskRelaunchPolicy.GRACE_MS, relaunchLine.getLong("absentMs"));
        assertFalse("the page address stays out of the log store", relaunchLine.has("url"));
    }

    @Test public void anotherAppInFrontIsNeverCoveredAndTheLookComesBackLater() {
        // A game in front of a stopped kiosk, and Android reclaims the kiosk: the game stays.
        otherApp = true;
        lost();
        runNext();
        assertTrue(relaunched.isEmpty());
        assertEquals(Long.valueOf(KioskRelaunchPolicy.MIN_GAP_MS), delays.get(delays.size() - 1));
        otherApp = false;
        runNext();
        assertEquals("relaunched once nothing else is in front", 1, relaunched.size());
        JSONObject relaunchLine = logData.get(logData.size() - 1);
        assertEquals("the first real attempt", 1, relaunchLine.optInt("attempt"));
    }
}
