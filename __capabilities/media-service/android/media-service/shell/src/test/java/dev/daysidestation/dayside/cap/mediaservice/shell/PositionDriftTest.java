package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.junit.Test;

/** player.position.drift: the estimate against each report, summed per 30 s window. */
public class PositionDriftTest {
    @Test public void lateReport() {
        assertFalse(PositionDrift.acceptSample(2,1,500,600));
        assertFalse(PositionDrift.acceptSample(2,2,500,400));
        PositionDrift.Samples samples = new PositionDrift.Samples();
        PositionClock clock = new PositionClock();
        long old = samples.generation();
        assertTrue(samples.accept(old, 500));
        clock.report(10000, true, 500);
        samples.advance();
        assertFalse(samples.accept(old, 700));
        assertTrue(samples.accept(samples.generation(), 600));
        clock.reset();
        clock.report(1500, false, 600);
        assertEquals(1500, clock.at(1500));
    }

    @Test public void delayedProgress() {
        PositionClock clock = new PositionClock();
        PositionDrift.Samples samples = new PositionDrift.Samples();
        long[] errors = new long[300];
        for (int i = 0; i < errors.length; i++) {
            long now = 1000 + i * 100;
            if (i % 10 == 0 && samples.accept(0, now - 200))
                clock.report(now - 200, true, now);
            if (i % 10 == 5 && samples.accept(0, now - 900))
                clock.report(now - 900, true, now);
            errors[i] = Math.abs(now - clock.at(now));
        }
        java.util.Arrays.sort(errors);
        long p95 = errors[284];
        System.out.println("Stable playback p95 ms = " + p95);
        assertTrue(p95 < 1000);
    }

    @Test public void nothingBeforeTheWindowHasPassed() {
        PositionDrift d = new PositionDrift();
        assertNull(d.take(0));
        d.sample(1000, 1000, 1000, true, 0);
        assertNull(d.take(29_999));
    }

    @Test public void landingsSnapsAndBackwardStepsAreCounted() {
        PositionDrift d = new PositionDrift();
        d.sample(1000, 1000, 1000, true, 0);          // in step
        d.sample(1200, 1230, 1220, true, 200);        // 30 ms: not a landing
        d.sample(5000, 4400, 4800, true, 4000);       // 600 ms off: a landing, the clock ahead
        d.sample(9000, 7500, 7500, true, 8000);       // 1.5 s: a snap, and the clock was ahead
        d.sample(7400, 7400, 7400, true, 8100);       // drawn went back from 7500 to 7400
        PositionDrift.Summary s = d.take(30_000);
        assertNotNull(s);
        assertEquals(5, s.ticks);
        assertEquals(2, s.landings);
        assertEquals((600 + 1500) / 2, s.meanAbsMs);
        assertEquals(1500, s.maxAbsMs);
        assertEquals(1, s.snaps);
        assertEquals(2, s.behind);
        assertEquals(1, s.backward);
        assertEquals(100, s.maxBackMs);
        assertNull("a new window starts", d.take(30_001));
    }

    @Test public void forgetDoesNotCountTheNextTickAsAStepBack() {
        PositionDrift d = new PositionDrift();
        d.sample(60_000, 60_000, 60_000, true, 0);
        d.forget();   // a seek back to the start
        d.sample(0, 0, 0, true, 1000);
        PositionDrift.Summary s = d.take(31_000);
        assertEquals(0, s.backward);
    }
}
