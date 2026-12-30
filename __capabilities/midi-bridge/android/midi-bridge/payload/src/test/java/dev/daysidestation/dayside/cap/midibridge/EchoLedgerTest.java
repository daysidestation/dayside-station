package dev.daysidestation.dayside.cap.midibridge;

import static org.junit.Assert.*;

import org.junit.Test;

public class EchoLedgerTest {
    final long[] now = { 10_000 };
    final TimingStats rtt = new TimingStats(60_000, () -> now[0]);
    final EchoLedger ledger = new EchoLedger(rtt);

    @Test public void anEchoInsideTheWindowMatchesTheOldestSendOfItsPitch() throws Exception {
        ledger.noteSent(60, 1000, true);
        ledger.noteSent(60, 1100, true);
        EchoLedger.Match m = ledger.onNoteOn(60, 1150);
        assertEquals(150, m.rttMs);
        assertEquals(50, ledger.onNoteOn(60, 1150).rttMs);
        assertNull("both sends consumed", ledger.onNoteOn(60, 1150));
    }

    @Test public void anotherPitchIsNeverTaken() {
        ledger.noteSent(60, 1000, true);
        assertNull(ledger.onNoteOn(61, 1100));
    }

    @Test public void tooEarlyIsAPersonNotAnEcho() {
        ledger.noteSent(60, 1000, true);
        assertNull(ledger.onNoteOn(60, 1000 - EchoLedger.EARLY_MS - 1));
        assertNotNull("and the send is left for its echo", ledger.onNoteOn(60, 1100));
    }

    @Test public void aSendPastTheWindowExpires() {
        ledger.noteSent(60, 1000, true);
        assertNull(ledger.onNoteOn(60, 1000 + EchoLedger.WINDOW_MS + 1));
    }

    @Test public void onlyADroppedEchoTakesItsNoteOff() {
        ledger.noteSent(60, 1000, false);   // a page note: timed, not dropped
        EchoLedger.Match m = ledger.onNoteOn(60, 1200);
        assertFalse(m.drop);
        assertFalse(ledger.onNoteOff(60, 1300));

        ledger.noteSent(62, 2000, true);
        assertTrue(ledger.onNoteOn(62, 2100).drop);
        assertTrue(ledger.onNoteOff(62, 2400));
        assertFalse("one echo, one note-off", ledger.onNoteOff(62, 2500));
        assertEquals(1, ledger.dropped());
    }

    @Test public void everyMatchIsARoundTripSample() throws Exception {
        ledger.noteSent(60, 1000, false);
        ledger.noteSent(62, 1000, true);
        ledger.onNoteOn(60, 1090);
        ledger.onNoteOn(62, 1250);
        assertEquals(2, rtt.snapshot().getInt("n"));
        assertEquals(250, rtt.snapshot().getInt("max"));
    }

    @Test public void aRepeatedPitchIsNoSampleWhileAnotherSendOfItWaits() throws Exception {
        ledger.noteSent(60, 1000, true);   // its echo is lost
        ledger.noteSent(60, 1900, true);
        assertTrue(ledger.onNoteOn(60, 1950).drop);
        assertEquals("950 ms was never measured", 0, rtt.snapshot().getInt("n"));
    }

    @Test public void timingStatsForgetPastTheWindow() throws Exception {
        TimingStats s = new TimingStats(1000, () -> now[0]);
        s.record(5);
        now[0] += 500;
        s.record(9);
        assertEquals(2, s.snapshot().getInt("n"));
        now[0] += 600;
        assertEquals(1, s.snapshot().getInt("n"));
        assertEquals(9, s.snapshot().getInt("p50"));
        assertEquals(2, s.snapshot().getInt("total"));
    }
}
