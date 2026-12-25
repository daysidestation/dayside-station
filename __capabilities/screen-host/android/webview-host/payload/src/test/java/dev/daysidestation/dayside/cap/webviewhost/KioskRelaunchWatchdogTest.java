package dev.daysidestation.dayside.cap.webviewhost;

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
    private boolean kiosk = true, closedOnPurpose, present, couldBeKiosk = true;
    private int restoresCleared;
    // What the device says, for the real hold policy.
    private String front, launched;
    private long launchedAt, resumedAt;
    private Boolean screenOn = true, keyguard = false;
    private String url = "https://kiosk.example/piano/playalong";
    private String how = "test";
    /** The drill the next loss belongs to, as the session's mark would hand it over once. */
    private String drill;
    private boolean appearsDuringRelaunch;
    private KioskRelaunchWatchdog dog;

    @Before public void setUp() {
        KioskRelaunchWatchdog.Ops ops = new KioskRelaunchWatchdog.Ops() {
            @Override public boolean isKiosk() { return kiosk; }
            @Override public boolean couldBeKiosk() { return couldBeKiosk; }
            @Override public boolean closedOnPurpose() { return closedOnPurpose; }
            @Override public KioskRelaunchPolicy.Hold hold(long absentSinceMs) {
                return KioskRelaunchPolicy.hold(front, false, "own.pkg", launched, launchedAt, resumedAt, screenOn, keyguard, absentSinceMs, now);
            }
            @Override public void clearRestore() { restoresCleared++; }
            @Override public String restoreUrl() { return url; }
            @Override public String relaunch(String u) {
                relaunched.add(u);
                // The real relaunch waits to see the Activity appear: it can arrive in that wait.
                if (appearsDuringRelaunch) back();
                return how;
            }
            @Override public void log(String msg, String level, JSONObject data) { logs.add(msg + ":" + level); logData.add(data); }
            @Override public String takeDrill() { String d = drill; drill = null; return d; }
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

    @Test public void anotherAppInFrontIsNeverCoveredAndTheHoldIsSaidOnce() throws Exception {
        // A game in front of a stopped kiosk, and Android reclaims the kiosk: the game stays.
        front = "org.example.game";
        lost();
        runNext();
        runNext();
        assertTrue(relaunched.isEmpty());
        assertEquals(Long.valueOf(KioskRelaunchPolicy.MIN_GAP_MS), delays.get(delays.size() - 1));
        List<String> held = new ArrayList<>();
        for (int i = 0; i < logs.size(); i++) if (logs.get(i).startsWith("kiosk.activity.relaunch-held")) held.add(logData.get(i).getString("reason"));
        assertEquals("once per loss", 1, held.size());
        assertTrue(held.get(0), held.get(0).contains("org.example.game"));
        front = null;
        runNext();
        assertEquals("relaunched once nothing else is in front", 1, relaunched.size());
        assertEquals("the first real attempt", 1, logData.get(logData.size() - 1).optInt("attempt"));
    }

    @Test public void appLaunchedThenTheDisplayGoesDarkRelaunchesAfterTheGrace() {
        launched = "org.example.game";
        launchedAt = now - 60_000;
        resumedAt = now - 120_000;
        screenOn = false;               // the app exited, or the display went dark
        lost();
        runNext();
        assertEquals("a dark display holds nothing: this was the incident", 1, relaunched.size());
        assertEquals(Long.valueOf(KioskRelaunchPolicy.GRACE_MS), delays.get(0));
    }

    @Test public void appLaunchedAndTheDisplayStaysOnRelaunchesAtFiveMinutes() {
        launched = "org.example.game";
        launchedAt = now - 60_000;
        resumedAt = now - 120_000;
        long lostAt = now;
        lost();
        while (relaunched.isEmpty()) runNext();
        assertEquals(KioskRelaunchPolicy.UNKNOWN_FRONT_HOLD_MS, now - lostAt);
        assertEquals(1, logs.stream().filter(l -> l.startsWith("kiosk.activity.relaunch-held")).count());
    }

    @Test public void aResetClearsTheRestoreAndTheHeldNote() {
        front = "org.example.game";
        lost();
        runNext();
        back();
        assertEquals(1, restoresCleared);
        lost();
        runNext();
        assertEquals("a new loss says its hold again", 2, logs.stream().filter(l -> l.startsWith("kiosk.activity.relaunch-held")).count());
    }

    @Test public void aBuildThatCanNeverBeAKioskDoesNotWatchAtAll() {
        // The phone: no lockdown in the build, webview.launchOnBoot false. Its window is
        // swiped away all the time; nothing is scheduled, now or every 30 s after.
        kiosk = false;
        couldBeKiosk = false;
        lost();
        assertTrue(queued.isEmpty());
        assertTrue(relaunched.isEmpty());
        assertTrue(logs.isEmpty());
    }

    @Test public void aLookAlreadyPendingStopsWhenTheDeviceCanNoLongerBeAKiosk() {
        kiosk = false;                  // a timed unlock: looking again every 30 s
        lost();
        runNext();
        assertFalse(queued.isEmpty());
        couldBeKiosk = false;           // webview.launchOnBoot turned off, no lockdown in the build
        runNext();
        assertTrue("it stops looking", queued.isEmpty());
        assertTrue(relaunched.isEmpty());
    }

    // ── drills: a loss the app caused on itself, through the console ─────────

    @Test public void aDrilledLossIsALossTheWholeChainIsLoggedAndCarriesTheDrill() throws Exception {
        drill = "drill-x";
        lost();
        assertEquals("a drill is no configuration change: no grace", Long.valueOf(0), delays.get(0));
        runNext();
        assertEquals(List.of("https://kiosk.example/piano/playalong"), relaunched);
        assertEquals(List.of("kiosk.activity.lost:warn", "kiosk.activity.relaunched:info"), logs);
        back();
        assertEquals("kiosk.activity.recovered:info", logs.get(logs.size() - 1));
        for (JSONObject d : logData) {
            assertTrue(d.getBoolean("drill"));
            assertEquals("drill-x", d.getString("drillId"));
        }
        JSONObject recovered = logData.get(logData.size() - 1);
        assertTrue(recovered.has("absentMs"));
        assertEquals(1, recovered.getInt("attempts"));
    }

    @Test public void aDrillIsStillHeldBackByAGameInFront() {
        drill = "drill-x";
        front = "com.retroarch";
        lost();
        runNext();
        assertTrue(relaunched.isEmpty());
        assertEquals(List.of("kiosk.activity.relaunch-held:info"), logs);
    }

    @Test public void aDrilledWindowTheSystemBringsBackFirstStillSaysItRecovered() throws Exception {
        drill = "drill-x";
        lost();
        back();                           // Android's HOME re-created it before the first look
        assertTrue(relaunched.isEmpty());
        assertEquals(List.of("kiosk.activity.recovered:info"), logs);
        JSONObject d = logData.get(0);
        assertEquals(0, d.getInt("attempts"));
        assertEquals("system", d.getString("by"));
        assertEquals("drill-x", d.getString("drillId"));
    }

    @Test public void theDrillEndsWithItsEpisodeTheNextLossIsRealAgain() throws Exception {
        drill = "drill-x";
        lost();
        runNext();
        back();
        int before = logs.size();
        lost();                           // a real loss later: grace, no drill fields
        assertEquals(Long.valueOf(KioskRelaunchPolicy.GRACE_MS), delays.get(delays.size() - 1));
        runNext();
        JSONObject lostData = logData.get(before);
        assertEquals("kiosk.activity.lost:warn", logs.get(before));
        assertFalse(lostData.has("drill"));
    }

    @Test public void aRealLossThatComesBackInsideTheGraceIsStillQuiet() {
        // Only a drill reports a system recovery; a rotation is still not news.
        lost();
        back();
        assertTrue(logs.isEmpty());
    }

    @Test public void lossOpenSaysWhetherALossIsBeingRepaired() {
        assertFalse(dog.lossOpen());
        lost();
        assertTrue(dog.lossOpen());
        back();
        assertFalse(dog.lossOpen());
    }

    @Test public void aWindowClosedOnPurposeDoesNotConsumeTheDrill() {
        drill = "drill-x";
        closedOnPurpose = true;
        lost();
        assertEquals("the mark is left to expire", "drill-x", drill);
    }

    @Test public void aWindowThatAppearsWhileTheRelaunchIsConfirmedIsLoggedRecoveredAfterRelaunched() {
        appearsDuringRelaunch = true;
        lost();
        runNext();
        assertEquals(List.of("kiosk.activity.lost:warn", "kiosk.activity.relaunched:info", "kiosk.activity.recovered:info"), logs);
    }
    // ── a window replaced by another with no gap (Android's HOME, display on) ──

    private final Object windowA = new Object(), windowB = new Object();

    @Test public void aWindowReplacedWithNoGapIsARecoveryNotALoss() throws Exception {
        dog.onWindow(windowA);
        dog.onWindow(windowB);
        assertEquals(List.of("kiosk.activity.replaced:info"), logs);
        assertEquals("system", logData.get(0).getString("by"));
        assertTrue("nothing to relaunch", relaunched.isEmpty());
        assertTrue(queued.isEmpty());
        assertFalse(dog.lossOpen());
    }

    @Test public void theSameWindowReportedTwiceIsNotAReplacement() {
        dog.onWindow(windowA);
        dog.onWindow(windowA);
        assertTrue(logs.isEmpty());
    }

    @Test public void aDrilledWindowReplacedWithNoGapClosesTheDrillsChain() throws Exception {
        dog.onWindow(windowA);
        drill = "drill-x";
        dog.onWindow(windowB);
        assertEquals(List.of("kiosk.activity.replaced:info"), logs);
        assertTrue(logData.get(0).getBoolean("drill"));
        assertEquals("drill-x", logData.get(0).getString("drillId"));
        assertNull("the drill is consumed: the next loss is a real one", drill);
    }

    @Test public void aWindowAfterAGapTakesTheLossPathNotTheReplacedOne() {
        dog.onWindow(windowA);
        dog.onWindow(null);
        assertEquals("the loss is being counted", 1, queued.size());
        dog.onWindow(windowB);
        assertTrue("came back inside the grace: quiet, as before", logs.isEmpty());
        assertTrue(queued.isEmpty());
    }

    @Test public void aBuildThatCanNeverBeAKioskSaysNothingOfAReplacement() {
        couldBeKiosk = false;
        dog.onWindow(windowA);
        dog.onWindow(windowB);
        assertTrue(logs.isEmpty());
    }

    @Test public void aStoppedWatchdogSaysNothingOfAReplacement() {
        dog.onWindow(windowA);
        dog.stop();
        dog.onWindow(windowB);
        assertTrue(logs.isEmpty());
    }
}
