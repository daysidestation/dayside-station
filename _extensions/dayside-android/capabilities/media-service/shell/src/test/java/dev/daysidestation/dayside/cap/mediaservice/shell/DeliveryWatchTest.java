package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** Whether delivery keeps up, measured on the phone (playback context plan 2, Task 24). */
public class DeliveryWatchTest {
    final DeliveryWatch w = new DeliveryWatch();

    /** An item started at {@code t} and became READY a second later. */
    void started(long t) { w.onItem(t); w.onReady(t + 1000); }

    void stall(long t) { w.onBuffering(t, true, 0.2, t / 2000.0); }

    @Test public void threeStallsInAMinuteAsk() throws Exception {
        started(0);
        stall(10_000);
        stall(20_000);
        assertFalse(w.shouldAsk(20_000));
        stall(30_000);
        assertTrue(w.shouldAsk(30_000));
        assertEquals(3, w.stallCount(30_000));
    }

    @Test public void stallsOutsideTheWindowAreForgotten() throws Exception {
        started(0);
        stall(10_000);
        stall(20_000);
        stall(80_000);
        assertFalse(w.shouldAsk(80_000));
    }

    @Test public void seeksAndTheStartSettle() throws Exception {
        w.onItem(0);
        stall(500); // before the first READY: startup
        w.onReady(1000);
        stall(3000); // within 5 s of the start
        w.onSeek(20_000);
        stall(22_000); // within 5 s of a seek
        assertEquals(0, w.stallCount(22_000));
        stall(26_000);
        assertEquals(1, w.stallCount(26_000));
    }

    @Test public void bufferingWhilePausedIsNotAStall() throws Exception {
        started(0);
        w.onBuffering(10_000, false, 0, 5);
        assertEquals(0, w.stallCount(10_000));
    }

    @Test public void aDrainWhilePlayingAsks() throws Exception {
        started(0);
        for (long t = 10_000, i = 0; t <= 34_000; t += 2000, i++) w.sample(t, true, 30 - i * 2.1, t / 1000.0);
        assertTrue(w.shouldAsk(34_000));
    }

    @Test public void aPausedBufferIsNotADrain() throws Exception {
        started(0);
        for (long t = 10_000, i = 0; t <= 34_000; t += 2000, i++) w.sample(t, false, 30 - i * 2.1, t / 1000.0);
        assertFalse(w.shouldAsk(34_000));
    }

    @Test public void aPauseInsideTheWindowBreaksTheDrain() throws Exception {
        started(0);
        for (long t = 10_000, i = 0; t <= 34_000; t += 2000, i++) w.sample(t, i != 6, 30 - i * 2.1, t / 1000.0);
        assertFalse(w.shouldAsk(34_000));
    }

    @Test public void samplesAreTakenEveryTwoSeconds() throws Exception {
        started(0);
        w.sample(10_000, true, 10, 20);
        w.sample(10_500, true, 10, 20.5);
        w.sample(12_000, true, 10, 22);
        assertEquals(2, w.body(12_000).getJSONArray("samples").length());
    }

    @Test public void asksAreRateLimited() throws Exception {
        started(0);
        stall(10_000);
        stall(20_000);
        stall(30_000);
        assertTrue(w.shouldAsk(30_000));
        stall(35_000);
        assertFalse(w.shouldAsk(35_000));
        assertFalse(w.shouldAsk(44_999));
        assertTrue(w.shouldAsk(45_000));
    }

    @Test public void aNewItemForgetsEverything() throws Exception {
        started(0);
        stall(10_000);
        stall(20_000);
        stall(30_000);
        started(31_000);
        assertEquals(0, w.stallCount(31_000));
        assertFalse(w.shouldAsk(40_000));
    }

    @Test public void growthIsBufferedMediaOverWallTimeInTheLastTenSeconds() throws Exception {
        started(0);
        w.sample(20_000, true, 4, 100);
        w.sample(24_000, true, 2, 102);
        w.onBuffering(28_000, true, 0.1, 104); // 4 media s in 8 wall s
        JSONObject stall = w.body(28_000).getJSONArray("stalls").getJSONObject(0);
        assertEquals(0.5, stall.getDouble("growthRate"), 0.001);
        assertEquals(0.1, stall.getDouble("bufferAheadSec"), 0.001);
        assertEquals(28_000, stall.getLong("atMs"));
    }

    @Test public void growthIsNullWithoutTwoPoints() throws Exception {
        started(0);
        w.onBuffering(28_000, true, 0.1, 104);
        assertTrue(w.body(28_000).getJSONArray("stalls").getJSONObject(0).isNull("growthRate"));
    }

    @Test public void theBodyCarriesTheRateTheClockAndTheSeeks() throws Exception {
        started(0);
        w.setPlaybackRate(2f);
        w.onSeek(9000);
        JSONObject body = w.body(10_000);
        assertEquals(2.0, body.getDouble("playbackRate"), 0.001);
        assertEquals(10_000, body.getLong("atMs"));
        JSONArray seeks = body.getJSONArray("seeks");
        assertEquals("start", seeks.getJSONObject(0).getString("source"));
        assertEquals("user", seeks.getJSONObject(1).getString("source"));
    }

    @Test public void stableDeliveryOffersAnUpAsk_atMostEveryThirtySeconds_andAStallEndsIt() throws Exception {
        started(0);
        assertFalse(w.upAskDue(5_000));
        w.sample(10_000, true, 25, 35);
        assertEquals(Long.valueOf(10_000), w.stableSinceMs());
        assertTrue(w.upAskDue(12_000));
        assertFalse(w.upAskDue(20_000));
        assertTrue(w.upAskDue(42_000));
        assertEquals(10_000, w.body(42_000).getLong("stableSinceMs"));
        stall(50_000);
        assertNull(w.stableSinceMs());
        assertFalse(w.upAskDue(80_000));
        assertFalse(w.body(80_000).has("stableSinceMs"));
    }

    @Test public void aLowBufferIsNotStable_andAPauseChangesNothing() throws Exception {
        started(0);
        w.sample(10_000, true, 25, 35);
        w.sample(12_000, false, 3, 35);
        assertEquals(Long.valueOf(10_000), w.stableSinceMs());
        w.sample(14_000, true, 5, 19);
        assertNull(w.stableSinceMs());
    }

    /** Growth 0.33 media s a wall s (10 s of points), then a stall at 20 s; the watch plays at 2x. */
    void slowThenStalled() {
        started(0);
        w.setPlaybackRate(2f);
        w.sample(10_000, true, 1, 10);
        w.sample(16_000, true, 0.5, 12);
        w.onBuffering(20_000, true, 0, 13.3);
    }

    @Test public void oneLongStallUnderHalfTheRateAsks() throws Exception {
        slowThenStalled();
        assertFalse(w.shouldAsk(34_000));
        assertTrue(w.shouldAsk(35_000));
    }

    @Test public void aLongStallNeedsDeliveryUnderHalfTheRate() throws Exception {
        slowThenStalled();
        w.setPlaybackRate(0.5f); // 0.33 is two thirds of 0.5x
        assertFalse(w.shouldAsk(40_000));
    }

    @Test public void aStallThatEndedEarlyIsNotLong() throws Exception {
        slowThenStalled();
        w.onReady(30_000);
        assertFalse(w.shouldAsk(40_000));
        assertEquals(10_000, w.body(40_000).getJSONArray("stalls").getJSONObject(0).getLong("durationMs"));
    }

    @Test public void anOngoingStallReportsItsDurationSoFar() throws Exception {
        slowThenStalled();
        assertEquals(7_000, w.body(27_000).getJSONArray("stalls").getJSONObject(0).getLong("durationMs"));
    }
}
