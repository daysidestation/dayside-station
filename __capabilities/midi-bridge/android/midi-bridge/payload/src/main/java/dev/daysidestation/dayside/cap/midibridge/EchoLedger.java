package dev.daysidestation.dayside.cap.midibridge;

import java.util.ArrayDeque;
import java.util.Iterator;

/**
 * The piano echoes every note it is sent back to MIDI in, 80 to 300 ms after the note
 * was due (measured 2026-12-02). This ledger pairs each echo with the note that caused
 * it, which gives two things:
 *
 * - the round trip (echo arrival minus due time), the only measure of the link that
 *   includes the piano itself;
 * - for notes the sequencer played ({@code drop}), the echo and its later note-off are
 *   not passed on as playing, so a recording is not re-recorded and an echo's note-off
 *   cannot close a key a person is holding.
 *
 * Matching follows the page ledger it replaces (midiEchoLedger.js): a note-on of the
 * same pitch from {@link #EARLY_MS} before to {@link #WINDOW_MS} after an unconsumed
 * send's due time consumes the oldest such send. Accepted cost: a real key of the same
 * pitch inside that window is taken as the echo. Notes on the probe channel are the
 * loopback's, not this ledger's.
 *
 * All times are epoch ms on the bridge's clock. Thread-safe.
 */
final class EchoLedger {
    static final long WINDOW_MS = 1200;
    static final long EARLY_MS = 50;
    static final int MAX_SENDS = 256;
    /** A dropped echo whose note-off never came stops holding its pitch after this long. */
    static final long HELD_MS = 30_000;

    private static final class Sent {
        final int pitch; final long dueMs; final boolean drop;
        Sent(int pitch, long dueMs, boolean drop) { this.pitch = pitch; this.dueMs = dueMs; this.drop = drop; }
    }

    /** What an incoming note-on turned out to be. */
    static final class Match {
        final long rttMs; final boolean drop;
        Match(long rttMs, boolean drop) { this.rttMs = rttMs; this.drop = drop; }
    }

    private final ArrayDeque<Sent> sent = new ArrayDeque<>();
    /** Pitches whose echo note-on was dropped: the echo's note-off is dropped too. Value = when. */
    private final long[] echoHeldAt = new long[128];
    private final int[] echoHeld = new int[128];
    private final TimingStats rtt;
    private long dropped;

    EchoLedger(TimingStats rtt) { this.rtt = rtt; }

    /** A note-on we handed to the piano, due to sound at {@code dueMs}. */
    synchronized void noteSent(int pitch, long dueMs, boolean drop) {
        sent.addLast(new Sent(pitch & 0x7F, dueMs, drop));
        while (sent.size() > MAX_SENDS) sent.pollFirst();
    }

    /**
     * An incoming note-on at {@code atMs}. Null when it is not an echo of ours; otherwise
     * the match, whose {@code drop} says whether the caller must swallow it.
     */
    synchronized Match onNoteOn(int pitch, long atMs) {
        pitch &= 0x7F;
        for (Iterator<Sent> it = sent.iterator(); it.hasNext(); ) {
            if (atMs - it.next().dueMs > WINDOW_MS) it.remove();
        }
        for (Iterator<Sent> it = sent.iterator(); it.hasNext(); ) {
            Sent s = it.next();
            if (s.pitch == pitch && atMs - s.dueMs >= -EARLY_MS) {
                it.remove();
                long ms = atMs - s.dueMs;
                // With the same pitch sent twice, a lost echo would hand its send to the next one and read as a
                // very late note. Only a pitch with one send waiting says how long the trip took.
                if (rtt != null && !waiting(pitch, atMs)) rtt.record(ms);
                if (s.drop) {
                    echoHeld[pitch]++;
                    echoHeldAt[pitch] = atMs;
                    dropped++;
                }
                return new Match(ms, s.drop);
            }
        }
        return null;
    }

    /** Whether another send of this pitch could also have been the one that just echoed. */
    private boolean waiting(int pitch, long atMs) {
        for (Sent s : sent) if (s.pitch == pitch && atMs - s.dueMs >= -EARLY_MS) return true;
        return false;
    }

    /** An incoming note-off: true when it closes an echo we dropped, so it is dropped too. */
    synchronized boolean onNoteOff(int pitch, long atMs) {
        pitch &= 0x7F;
        if (echoHeld[pitch] == 0) return false;
        if (atMs - echoHeldAt[pitch] > HELD_MS) { echoHeld[pitch] = 0; return false; }
        echoHeld[pitch]--;
        return true;
    }

    synchronized long dropped() { return dropped; }

    synchronized void clear() {
        sent.clear();
        java.util.Arrays.fill(echoHeld, 0);
    }
}
