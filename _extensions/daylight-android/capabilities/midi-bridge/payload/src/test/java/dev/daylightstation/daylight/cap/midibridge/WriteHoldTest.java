package dev.daylightstation.daylight.cap.midibridge;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.List;
import org.junit.Test;

public class WriteHoldTest {

    private static final long MS = 1_000_000L;

    @Test public void writesBeforeThePortOpensAreNotHeld() {
        WriteHold h = new WriteHold();
        assertFalse(h.offer(new byte[] { (byte) 0x90, 60, 64 }, 0));
    }

    @Test public void theConnectBurstIsHeldInOrderAndReleasedTogether() {
        // 2026-12-12: the page's local-control, bank and voice burst ~1 s after connect
        // wedged Android's MIDI encoder while it was still subscribing.
        WriteHold h = new WriteHold();
        h.start(0);
        byte[] local = { (byte) 0xB0, 0x7A, 0x7F };
        byte[] voice = { (byte) 0xC0, 0x76 };
        assertTrue(h.offer(local, 800 * MS));
        assertTrue(h.offer(voice, 810 * MS));
        List<byte[]> out = h.release();
        assertEquals(2, out.size());
        assertArrayEquals(local, out.get(0));
        assertArrayEquals(voice, out.get(1));
        assertFalse("after release writes go straight out", h.offer(voice, 900 * MS));
    }

    @Test public void heldBytesAreCopies() {
        WriteHold h = new WriteHold();
        h.start(0);
        byte[] b = { (byte) 0x90, 60, 64 };
        h.offer(b, MS);
        b[1] = 0;
        assertEquals(60, h.release().get(0)[1]);
    }

    @Test public void writesAfterTheWindowAreNotHeld() {
        WriteHold h = new WriteHold();
        h.start(0);
        assertFalse(h.offer(new byte[] { 1 }, WriteHold.SETTLE_MS * MS));
    }

    @Test public void aRunawayBurstIsCapped() {
        WriteHold h = new WriteHold();
        h.start(0);
        for (int i = 0; i < WriteHold.MAX_HELD + 5; i++) assertTrue(h.offer(new byte[] { 1 }, MS));
        assertEquals(5, h.dropped());
        assertEquals(WriteHold.MAX_HELD, h.release().size());
    }

    @Test public void closingThePortForgetsTheHeldWrites() {
        WriteHold h = new WriteHold();
        h.start(0);
        h.offer(new byte[] { 1 }, MS);
        h.clear();
        assertEquals(0, h.release().size());
        assertFalse(h.offer(new byte[] { 1 }, 2 * MS));
    }
}
