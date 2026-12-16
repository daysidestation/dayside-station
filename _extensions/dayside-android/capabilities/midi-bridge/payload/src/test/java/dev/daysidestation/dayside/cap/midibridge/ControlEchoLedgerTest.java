package dev.daysidestation.dayside.cap.midibridge;

import static org.junit.Assert.*;

import org.junit.Test;

public class ControlEchoLedgerTest {
    private final ControlEchoLedger ledger = new ControlEchoLedger();

    private static byte[] bytes(int... b) {
        byte[] out = new byte[b.length];
        for (int i = 0; i < b.length; i++) out[i] = (byte) b[i];
        return out;
    }

    @Test public void anExactEchoInsideTheWindowIsTheSend() {
        ledger.written(bytes(0xB0, 0x07, 0x7F), 1_000);
        assertTrue(ledger.onControl(0xB0, 0x07, 0x7F, 1_250));
        assertFalse("consumed: a second one is not an echo", ledger.onControl(0xB0, 0x07, 0x7F, 1_300));
    }

    @Test public void aTailHeldInTheLinkUntilTheNextProbeIsStillTheEcho() {
        ledger.written(bytes(0xB0, 0x5D, 0x7F), 1_000);
        assertTrue(ledger.onControl(0xB0, 0x5D, 0x7F, 1_000 + 61_000));
    }

    @Test public void theWindowOutlastsOneDoctorInterval() {
        // The next probe is what pushes a held tail out, so the window must outlast it.
        assertTrue(ControlEchoLedger.WINDOW_MS > PianoDoctor.INTERVAL_MS);
    }

    @Test public void anEchoAfterTheWindowCounts() {
        ledger.written(bytes(0xB0, 0x07, 0x7F), 1_000);
        assertFalse(ledger.onControl(0xB0, 0x07, 0x7F, 1_000 + ControlEchoLedger.WINDOW_MS + 1));
    }

    @Test public void aMessageBeforeTheSendCounts() {
        ledger.written(bytes(0xB0, 0x40, 0x7F), 1_000);
        assertFalse(ledger.onControl(0xB0, 0x40, 0x7F, 1_000 - ControlEchoLedger.EARLY_MS - 1));
    }

    @Test public void anotherChannelControllerOrValueCounts() {
        ledger.written(bytes(0xB0, 0x07, 0x7F, 0xC0, 0x00), 1_000);
        assertFalse(ledger.onControl(0xB1, 0x07, 0x7F, 1_100));
        assertFalse(ledger.onControl(0xB0, 0x0B, 0x7F, 1_100));
        assertFalse(ledger.onControl(0xB0, 0x07, 0x7E, 1_100));
        assertFalse(ledger.onControl(0xC0, 0x01, -1, 1_100));
        assertTrue(ledger.onControl(0xC0, 0x00, -1, 1_100));
        assertTrue(ledger.onControl(0xB0, 0x07, 0x7F, 1_100));
    }

    @Test public void notesAndProbesAreNotItsBusiness() {
        ledger.written(bytes(0x90, 0x3C, 0x50, 0x80, 0x3C, 0x00), 1_000);
        assertFalse(ledger.onControl(0x90, 0x3C, 0x50, 1_100));
    }

    @Test public void oneWriteMayCarrySeveralMessagesAndRunningStatus() {
        ledger.written(bytes(0xB0, 0x00, 0x01, 0x20, 0x00, 0xC0, 0x05), 1_000);
        assertTrue(ledger.onControl(0xB0, 0x20, 0x00, 1_100));
        assertTrue(ledger.onControl(0xB0, 0x00, 0x01, 1_100));
        assertTrue(ledger.onControl(0xC0, 0x05, -1, 1_100));
    }

    @Test public void aRunawaySenderIsBounded() {
        for (int i = 0; i < ControlEchoLedger.MAX_SENDS + 10; i++) ledger.written(bytes(0xB0, 0x07, i & 0x7F), 1_000);
        assertEquals(ControlEchoLedger.MAX_SENDS, ledger.pending());
    }
}
