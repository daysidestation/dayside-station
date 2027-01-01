package dev.daysidestation.dayside.cap.midibridge;

import static org.junit.Assert.*;

import org.junit.Test;

import java.util.ArrayDeque;

public class ThreadPulseTest {
    private final ArrayDeque<Runnable> queue = new ArrayDeque<>();
    private long now = 1_000;
    private final ThreadPulse pulse = new ThreadPulse(queue::add, () -> now);

    @Test public void aRunningThreadIsNeverStuck() {
        for (int i = 0; i < 5; i++) {
            assertEquals(0, pulse.stuckMs());
            queue.poll().run();
            now += 60_000;
        }
    }

    @Test public void aBlockedThreadAgesAndRecovers() {
        pulse.stuckMs();
        now += 45_000;
        assertEquals(45_000, pulse.stuckMs());
        assertEquals("one job waits, however often it is asked", 1, queue.size());
        queue.poll().run();
        assertEquals(0, pulse.stuckMs());
    }

    @Test public void aClearedQueueDoesNotReadAsStuck() {
        pulse.stuckMs();
        Runnable dropped = queue.poll();
        pulse.reset();
        now += 60_000;
        assertEquals(0, pulse.stuckMs());
        dropped.run();   // a late job from before the reset answers for nobody
        now += 40_000;
        assertEquals(40_000, pulse.stuckMs());
    }
}
