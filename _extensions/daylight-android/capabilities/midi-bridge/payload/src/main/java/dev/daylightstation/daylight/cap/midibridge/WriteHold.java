package dev.daylightstation.daylight.cap.midibridge;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;

/**
 * WriteHold — keeps MIDI OUT back while Android's MIDI service subscribes.
 *
 * Android 10's BluetoothMidiDevice reads the MIDI characteristic and writes its CCCD
 * right after the link comes up. Its packet encoder sends each packet with
 * {@code writeCharacteristic} and waits for {@code onCharacteristicWrite} before the
 * next one. While the read or the CCCD write is in flight, {@code writeCharacteristic}
 * returns false, no callback ever comes, and the encoder waits for ever: OUT is dead
 * for the life of that device while IN keeps working. The kiosk page sends its voice
 * and local-control burst about a second after every connect, so it lost that race on
 * every reconnect (2026-12-12: no echo for 17 hours; holding the burst back cured it).
 *
 * Writes that arrive in the first {@link #SETTLE_MS} after the write port opens are
 * queued here, in order, and sent once the window ends.
 */
final class WriteHold {

    static final long SETTLE_MS = 3_000L;
    /** A burst larger than this during the window is a runaway sender; drop the excess. */
    static final int MAX_HELD = 512;

    private final ArrayDeque<byte[]> held = new ArrayDeque<>();
    private long untilNanos;
    private boolean holding;
    private int dropped;

    /** The write port just opened: hold writes until {@code nowNanos + SETTLE_MS}. */
    synchronized void start(long nowNanos) {
        held.clear();
        dropped = 0;
        holding = true;
        untilNanos = nowNanos + SETTLE_MS * 1_000_000L;
    }

    /** True when {@code bytes} was kept for later; false means send it now. */
    synchronized boolean offer(byte[] bytes, long nowNanos) {
        if (!holding || nowNanos - untilNanos >= 0) return false;
        if (held.size() >= MAX_HELD) { dropped++; return true; }
        held.add(bytes.clone());
        return true;
    }

    /** The window is over: everything held, oldest first. Later writes go straight out. */
    synchronized List<byte[]> release() {
        holding = false;
        List<byte[]> out = new ArrayList<>(held);
        held.clear();
        return out;
    }

    /** The port closed: forget what was held. */
    synchronized void clear() {
        holding = false;
        held.clear();
    }

    synchronized int dropped() { return dropped; }
}
