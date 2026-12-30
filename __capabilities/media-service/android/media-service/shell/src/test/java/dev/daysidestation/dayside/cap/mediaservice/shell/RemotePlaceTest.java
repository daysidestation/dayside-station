package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.junit.Test;

public class RemotePlaceTest {
    @Test public void aPlaceIsUnknownUntilTheScreenSaysOne() {
        RemotePlace p = new RemotePlace();
        assertFalse(p.known());
        p.onAnswer(false, 0, 0);
        assertFalse("0 stands in for it", p.known());
        p.onAnswer(true, 0, 0);
        assertTrue("0 that was read is the start", p.known());
        assertEquals(0, p.ms());
    }

    /** One answer that could not read it: the clock goes on from the last place, never back to 0. */
    @Test public void anAnswerWithoutAPlaceKeepsTheOneShown() {
        RemotePlace p = new RemotePlace();
        p.onAnswer(true, 60_000, 0);
        p.onAnswer(false, 0, 63_000);
        assertTrue(p.known());
        assertEquals(63_000, p.ms());
    }

    @Test public void anotherItemForgetsIt() {
        RemotePlace p = new RemotePlace();
        p.onAnswer(true, 60_000, 0);
        p.newItem();
        assertFalse(p.known());
        assertEquals(0, p.ms());
    }
}
