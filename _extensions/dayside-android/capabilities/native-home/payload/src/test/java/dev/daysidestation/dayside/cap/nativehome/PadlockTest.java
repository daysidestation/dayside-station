package dev.daysidestation.dayside.cap.nativehome;

import org.junit.Test;

import static org.junit.Assert.*;

public class PadlockTest {
    @Test public void thePadlockFollowsThePortAsTheDeviceTurns() {
        assertEquals("bottom", Padlock.screenEdge("bottom", 0));
        assertEquals("right", Padlock.screenEdge("bottom", 1));   // turned counter-clockwise
        assertEquals("top", Padlock.screenEdge("bottom", 2));
        assertEquals("left", Padlock.screenEdge("bottom", 3));
        assertEquals("bottom", Padlock.screenEdge("left", 1));
    }

    @Test public void theKeyEdgeSettingTakesTheFourEdgesOnly() {
        assertNull(Padlock.problem("bottom"));
        assertNull(Padlock.problem("left"));
        assertNotNull(Padlock.problem("middle"));
        assertNotNull(Padlock.problem(""));
    }

    @Test public void theHomeDriftsRoundACircleOneStepAMinute() {
        float[] a = HomeScreen.driftAt(0), b = HomeScreen.driftAt(59_999), c = HomeScreen.driftAt(60_000);
        assertArrayEquals(a, b, 0f);
        assertNotEquals(a[0] + "," + a[1], c[0] + "," + c[1]);
        assertArrayEquals(a, HomeScreen.driftAt(HomeScreen.DRIFT_STEPS * HomeScreen.DRIFT_STEP_MS), 0f);
        for (long t = 0; t < 10 * 60_000; t += 60_000) {
            float[] d = HomeScreen.driftAt(t);
            assertEquals(1.0, Math.hypot(d[0], d[1]), 1e-5);
        }
    }
}
