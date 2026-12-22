package dev.daysidestation.dayside.cap.midibridge;

import java.util.ArrayDeque;
import java.util.Iterator;

/**
 * The piano echoes control and program changes it is sent, as it echoes notes
 * ({@link EchoLedger}). The kiosk page sends its instrument setup on every load (local
 * control, bank select, voice, reverb, chorus, volume), and part of it came back into
 * the doctor's "MIDI since the last check": one check after each reload read 3 to 6
 * bytes in an empty room (seen 2026-12-15).
 *
 * This ledger records every control change and program change at the moment it is
 * written to the port. An incoming one matches when its status byte (so its channel),
 * its controller or program, and its value are all the same, from {@link #EARLY_MS}
 * before to {@link #WINDOW_MS} after the write; it consumes the oldest such write, so
 * one send excuses one echo. Anything that differs in any byte, a pedal, a sound chosen
 * at the panel, a volume turned, is never matched, and notes never are. Accepted cost:
 * the identical control from a person inside the window of an identical send whose echo
 * has not come back is taken as the echo, once per send. That includes the sequencer's
 * pedal (CC64 during a take, and the resting {@code B0 40 00} when it ends): if those
 * echoes are lost, one identical pedal message within the window can be taken as the
 * echo. Notes still count, so a person playing is never read as an empty room by this.
 *
 * It only says which incoming bytes were the echo; it drops nothing. Times are monotonic
 * ms on the bridge's clock. Thread-safe.
 */
final class ControlEchoLedger {
    /**
     * How long after its write an echo still matches. Most arrive within 150 ms, but the
     * last message of a burst can sit in the link until the next traffic pushes it out:
     * on the tablet (2026-12-16) a setup tail came back 15 s late, just ahead of the next
     * probe's echo. The doctor probes every check, so a tail is out within one interval;
     * this allows half as much again (90 s).
     */
    static final long WINDOW_MS = PianoDoctor.INTERVAL_MS * 3 / 2;
    static final long EARLY_MS = EchoLedger.EARLY_MS;
    /** The page's setup is a handful of messages; a runaway sender is not remembered past this. */
    static final int MAX_SENDS = 64;

    private static final class Sent {
        final int status, data1, data2; final long atMs;
        Sent(int status, int data1, int data2, long atMs) { this.status = status; this.data1 = data1; this.data2 = data2; this.atMs = atMs; }
    }

    private final ArrayDeque<Sent> sent = new ArrayDeque<>();

    /** {@code bytes} went to the port at {@code atMs}: remember its control and program changes. */
    synchronized void written(byte[] bytes, long atMs) {
        int running = 0;
        for (int i = 0; i < bytes.length; ) {
            int b = bytes[i] & 0xFF;
            int status, d;
            if (b >= 0xF8) { i++; continue; }                          // realtime
            if (b >= 0xF0) { running = 0; i++; continue; }             // system common, SysEx: skip to the next status
            if (b >= 0x80) { status = running = b; d = i + 1; }
            else if (running != 0) { status = running; d = i; }
            else { i++; continue; }                                    // stray data byte
            int type = status & 0xF0;
            int len = (type == 0xC0 || type == 0xD0) ? 1 : 2;
            if (d + len > bytes.length) break;
            if (type == 0xB0) remember(new Sent(status, bytes[d] & 0x7F, bytes[d + 1] & 0x7F, atMs));
            else if (type == 0xC0) remember(new Sent(status, bytes[d] & 0x7F, -1, atMs));
            i = d + len;
        }
    }

    private void remember(Sent s) {
        sent.addLast(s);
        while (sent.size() > MAX_SENDS) sent.pollFirst();
    }

    /**
     * An incoming control change ({@code data2} its value) or program change ({@code data2}
     * -1) at {@code atMs}. True when it is the echo of a write, which it then consumes.
     */
    synchronized boolean onControl(int status, int data1, int data2, long atMs) {
        for (Iterator<Sent> it = sent.iterator(); it.hasNext(); ) {
            if (atMs - it.next().atMs > WINDOW_MS) it.remove();
        }
        for (Iterator<Sent> it = sent.iterator(); it.hasNext(); ) {
            Sent s = it.next();
            if (s.status == status && s.data1 == data1 && s.data2 == data2 && atMs - s.atMs >= -EARLY_MS) {
                it.remove();
                return true;
            }
        }
        return false;
    }

    /** Writes not yet matched or expired. */
    synchronized int pending() { return sent.size(); }
}
