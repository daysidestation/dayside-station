package dev.daysidestation.dayside.cap.pushreceiver;

import static org.junit.Assert.*;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.time.ZoneOffset;

public class BatteryBudgetTest {
    private static final long HOUR = 3_600_000L;
    private static final long WALL = 1_800_000_000_000L;
    private static final BatteryBudget.Budgets DEFAULTS = new BatteryBudget.Budgets(30, 10, 20);

    /** Recorded snapshots: a calm hour adds a few wake-ups, a few seconds of wake lock and of CPU. */
    private static final class Recording {
        long elapsed = 10 * HOUR, cpu = 120_000, wakeLock = 60_000, net = 1_000_000, wakeups = 5, wakeMs = 0;

        BatteryBudget.Counters now() { return new BatteryBudget.Counters(elapsed, cpu, wakeLock, net, wakeups, wakeMs); }

        Recording calmHour() { elapsed += HOUR; cpu += 20_000; wakeLock += 10_000; net += 200_000; wakeups += 4; return this; }

        /** 40 pushes with the screen off, five of them wake. */
        Recording burstHour() { elapsed += HOUR; cpu += 30_000; wakeLock += 12_000; net += 400_000; wakeups += 40; wakeMs += 50_000; return this; }
    }

    private static BatteryBudget.Change sample(BatteryBudget b, Recording r, long wall) {
        return b.sample(r.now(), wall, DEFAULTS);
    }

    @Test public void theFirstSampleIsOnlyAStartingPoint() {
        BatteryBudget b = new BatteryBudget();
        Recording r = new Recording();
        assertEquals(BatteryBudget.Change.NONE, sample(b, r, WALL));
        assertFalse(b.economy());
        assertNull(b.lastRates());
    }

    @Test public void overBudgetTwiceInARowTurnsEconomyOn() {
        BatteryBudget b = new BatteryBudget();
        Recording r = new Recording();
        sample(b, r, WALL);
        assertEquals(BatteryBudget.Change.NONE, sample(b, r.burstHour(), WALL + HOUR));
        assertFalse("one hour over is not enough", b.economy());
        assertEquals(BatteryBudget.Change.ON, sample(b, r.burstHour(), WALL + 2 * HOUR));
        assertTrue(b.economy());
        assertEquals(BatteryBudget.Measure.WAKEUPS, b.overMeasure());
        assertEquals(WALL + 2 * HOUR, b.sinceMs());
        assertEquals(40.0, b.lastRates().wakeupsPerHour, 0.01);
    }

    @Test public void anHourUnderBetweenTwoOverStartsTheCountAgain() {
        BatteryBudget b = new BatteryBudget();
        Recording r = new Recording();
        sample(b, r, WALL);
        sample(b, r.burstHour(), WALL + HOUR);
        sample(b, r.calmHour(), WALL + 2 * HOUR);
        assertEquals(BatteryBudget.Change.NONE, sample(b, r.burstHour(), WALL + 3 * HOUR));
        assertFalse(b.economy());
    }

    @Test public void oneSampleUnderTurnsEconomyOff() {
        BatteryBudget b = new BatteryBudget();
        Recording r = new Recording();
        sample(b, r, WALL);
        sample(b, r.burstHour(), WALL + HOUR);
        sample(b, r.burstHour(), WALL + 2 * HOUR);
        assertEquals(BatteryBudget.Change.NONE, sample(b, r.burstHour(), WALL + 3 * HOUR));
        assertTrue(b.economy());
        assertEquals(BatteryBudget.Change.OFF, sample(b, r.calmHour(), WALL + 4 * HOUR));
        assertFalse(b.economy());
    }

    @Test public void eachMeasureCountsAgainstItsOwnBudget() {
        // Wake lock: 30 s in an hour is 12 min a day, over 10.
        BatteryBudget wl = new BatteryBudget();
        Recording r = new Recording();
        sample(wl, r, WALL);
        r.elapsed += HOUR; r.wakeLock += 30_000;
        sample(wl, r, WALL + HOUR);
        r.elapsed += HOUR; r.wakeLock += 30_000;
        assertEquals(BatteryBudget.Change.ON, sample(wl, r, WALL + 2 * HOUR));
        assertEquals(BatteryBudget.Measure.WAKE_LOCK, wl.overMeasure());
        assertEquals(12.0, wl.lastRates().wakeLockMinPerDay, 0.01);

        // CPU: 60 s in an hour is 24 min a day, over 20.
        BatteryBudget cpu = new BatteryBudget();
        Recording c = new Recording();
        sample(cpu, c, WALL);
        c.elapsed += HOUR; c.cpu += 60_000;
        sample(cpu, c, WALL + HOUR);
        c.elapsed += HOUR; c.cpu += 60_000;
        assertEquals(BatteryBudget.Change.ON, sample(cpu, c, WALL + 2 * HOUR));
        assertEquals(BatteryBudget.Measure.CPU, cpu.overMeasure());
    }

    @Test public void theScreenKeptOnByWakePushesCountsAsWakeLockTime() {
        BatteryBudget b = new BatteryBudget();
        Recording r = new Recording();
        sample(b, r, WALL);
        r.elapsed += HOUR; r.wakeMs += 30_000;
        sample(b, r, WALL + HOUR);
        assertEquals(12.0, b.lastRates().wakeLockMinPerDay, 0.01);
    }

    @Test public void aMeasureThePlatformWillNotGiveIsLeftOut() {
        BatteryBudget b = new BatteryBudget();
        b.sample(new BatteryBudget.Counters(HOUR, -1, -1, -1, 0, 0), WALL, DEFAULTS);
        b.sample(new BatteryBudget.Counters(2 * HOUR, -1, -1, -1, 2, 0), WALL + HOUR, DEFAULTS);
        assertEquals(-1, b.lastRates().cpuMinPerDay, 0.0);
        assertEquals(0.0, b.lastRates().wakeLockMinPerDay, 0.0);
        assertEquals(2.0, b.lastRates().wakeupsPerHour, 0.0);
        assertFalse(b.economy());
    }

    @Test public void aCounterThatWentBackStartsAgainWithoutAVerdict() {
        // A reboot (elapsed back) or the platform's battery stats reset (CPU back).
        BatteryBudget b = new BatteryBudget();
        Recording r = new Recording();
        sample(b, r, WALL);
        sample(b, r.burstHour(), WALL + HOUR);
        r.burstHour();
        r.cpu = 1_000;
        assertEquals(BatteryBudget.Change.NONE, sample(b, r, WALL + 2 * HOUR));
        assertFalse("the reset sample is not a second hour over", b.economy());
        assertEquals(BatteryBudget.Change.NONE, sample(b, r.burstHour(), WALL + 3 * HOUR));
        assertFalse(b.economy());
        Recording rebooted = new Recording();
        rebooted.elapsed = 1_000;
        assertEquals(BatteryBudget.Change.NONE, sample(b, rebooted, WALL + 4 * HOUR));
        assertFalse(b.economy());
    }

    @Test public void dueFollowsThePeriodAndAClockThatWentBack() {
        BatteryBudget b = new BatteryBudget();
        assertTrue(b.due(5 * HOUR, HOUR));
        Recording r = new Recording();
        sample(b, r, WALL);
        assertFalse(b.due(r.elapsed + HOUR - 1, HOUR));
        assertTrue(b.due(r.elapsed + HOUR, HOUR));
        assertTrue("after a reboot", b.due(1_000, HOUR));
    }

    @Test public void downgradesKeepTheLastTwentyAndCountSinceEconomyBegan() {
        BatteryBudget b = economyOn();
        for (int i = 0; i < 25; i++) b.downgraded("n" + i, "Laundry " + i, "full-screen", WALL + 3 * HOUR + i);
        JSONArray kept = b.describe(DEFAULTS, ZoneOffset.UTC).optJSONArray("downgrades");
        assertEquals(20, kept.length());
        assertEquals("newest first", "n24", kept.optJSONObject(0).optString("id"));
        assertEquals("full-screen", kept.optJSONObject(0).optString("requested"));
        assertEquals(25, b.shownSmaller());
    }

    @Test public void theHeadlineSaysSinceWhenWhatAndHowMany() {
        BatteryBudget b = economyOn();
        b.downgraded("n1", "Laundry", "wake", WALL + 3 * HOUR);
        b.downgraded("n2", "Dryer", "full-screen", WALL + 3 * HOUR);
        String since = java.time.format.DateTimeFormatter.ofLocalizedTime(java.time.format.FormatStyle.SHORT)
                .format(java.time.Instant.ofEpochMilli(WALL + 2 * HOUR).atZone(ZoneOffset.UTC));
        assertEquals("Saving battery since " + since + ": wake-ups over budget, 2 notifications shown smaller",
                b.headline(ZoneOffset.UTC));
        assertEquals("Within the battery budget", new BatteryBudget().headline(ZoneOffset.UTC));
    }

    @Test public void turningOffAndOnAgainStartsTheCountAgain() {
        BatteryBudget b = economyOn();
        b.downgraded("n1", "Laundry", "wake", WALL);
        Recording r = new Recording();
        r.elapsed = 100 * HOUR;
        b.sample(r.now(), WALL, DEFAULTS);
        b.sample(r.calmHour().now(), WALL + HOUR, DEFAULTS);
        assertFalse(b.economy());
        b.sample(r.burstHour().now(), WALL + 2 * HOUR, DEFAULTS);
        b.sample(r.burstHour().now(), WALL + 3 * HOUR, DEFAULTS);
        assertTrue(b.economy());
        assertEquals(0, b.shownSmaller());
        assertEquals("the list stays", 1, b.describe(DEFAULTS, ZoneOffset.UTC).optJSONArray("downgrades").length());
    }

    @Test public void theStateSurvivesARestart() throws Exception {
        BatteryBudget b = economyOn();
        b.downgraded("n1", "Laundry", "wake", WALL);
        BatteryBudget back = BatteryBudget.fromJson(new JSONObject(b.toJson().toString()));
        assertTrue(back.economy());
        assertEquals(b.sinceMs(), back.sinceMs());
        assertEquals(BatteryBudget.Measure.WAKEUPS, back.overMeasure());
        assertEquals(1, back.shownSmaller());
        assertEquals(b.describe(DEFAULTS, ZoneOffset.UTC).toString(), back.describe(DEFAULTS, ZoneOffset.UTC).toString());
        assertFalse("the next sample is measured from the saved one", back.due(b.lastElapsedMs() + 1, HOUR));
    }

    @Test public void unreadableStateStartsFresh() throws Exception {
        assertFalse(BatteryBudget.fromJson(new JSONObject().put("economy", "yes").put("downgrades", 7)).economy());
        assertFalse(BatteryBudget.fromJson(null).economy());
    }

    @Test public void theStatusCarriesTheBudgetsAndTheLastRates() throws Exception {
        BatteryBudget b = economyOn();
        JSONObject d = b.describe(DEFAULTS, ZoneOffset.UTC);
        assertTrue(d.getBoolean("economy"));
        assertEquals("wakeups", d.getString("over"));
        assertEquals(30, d.getJSONObject("budgets").getInt("wakeupsPerHour"));
        assertEquals(40.0, d.getJSONObject("rates").getDouble("wakeupsPerHour"), 0.01);
        assertTrue(d.getString("headline").startsWith("Saving battery since"));
    }

    private static BatteryBudget economyOn() {
        BatteryBudget b = new BatteryBudget();
        Recording r = new Recording();
        sample(b, r, WALL);
        sample(b, r.burstHour(), WALL + HOUR);
        sample(b, r.burstHour(), WALL + 2 * HOUR);
        assertTrue(b.economy());
        return b;
    }
}
