package dev.daysidestation.dayside.cap.midibridge;

import android.content.Context;
import android.media.midi.MidiDevice;
import android.media.midi.MidiInputPort;
import android.media.midi.MidiManager;
import android.media.midi.MidiOutputPort;
import android.media.midi.MidiReceiver;
import android.util.Log;

import dev.daysidestation.dayside.core.CrashLog;
import dev.daysidestation.dayside.core.NoteBus;
import dev.daysidestation.dayside.core.SocketHub;

import org.json.JSONObject;

import java.io.IOException;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * MidiLink: the MIDI half of the old piano-bridge BridgeCore. Reads the BLE-MIDI
 * instrument through MidiManager, writes raw MIDI (SysEx included) back to it, and
 * hands live notes to the core: the NoteBus first, then the control WebSocket.
 */
public class MidiLink {

    private static final String TAG = "PianoBridge";

    private final Context ctx;
    private final MidiConfig config;
    private final NoteBus notes;
    private final SocketHub socket;

    MidiLink(Context ctx, MidiConfig config, NoteBus notes, SocketHub socket) {
        this.ctx = ctx;
        this.config = config;
        this.notes = notes;
        this.socket = socket;
    }

    public Context getContext() { return ctx; }

    /** Test seam: a link with its loopback and no Android context, connector or ports. */
    static MidiLink forTest(MidiConfig config, NoteBus notes, SocketHub socket) {
        MidiLink l = new MidiLink(null, config, notes, socket);
        l.loopback = new Loopback(l);
        return l;
    }

    private MidiManager midiManager;
    private MidiDevice openMidiDevice;
    private MidiOutputPort openMidiPort;
    private MidiReceiver midiReceiver;

    // MIDI-OUT (the WRITE path: us → JamCorder → piano). In Android MIDI a device's
    // INPUT port is the one you write INTO, so this is openInputPort(0) — the mirror
    // of openMidiPort above. Added 2026-08-22.
    //
    // Why it exists: until now the APK could only READ. That left the browser as the
    // sole writer, which (a) made it a second claimant on the one BLE radio, the
    // contention behind the 2026-08-22 one-way outage, and (b) capped what could ever
    // be sent — the kiosk WebView is denied Web MIDI SysEx (NotAllowedError, verified
    // on Chrome 151 under the kiosk app of the time), so reverb/chorus could not be
    // expressed from the browser at all, no matter how healthy the link.
    private MidiInputPort openMidiInPort;
    private volatile boolean midiWriteOpen = false;
    private volatile String midiWriteLastError = null;
    // Holds OUT for a few seconds after the write port opens, while Android's MIDI
    // service is still subscribing; see WriteHold.
    private final WriteHold writeHold = new WriteHold();

    // MIDI-IN health (the note-read path: device output port → PianoMidiReceiver →
    // WS fan-out). Surfaced in /diagnostics so a dead input path is VISIBLE instead
    // of masquerading as a healthy BLE link — this bug was otherwise only findable in
    // a crash snapshot. These three are already maintained by the retry logic below;
    // exposing them is free. See connectPort / attemptOpenPort.
    private volatile boolean midiPortOpen = false;
    private volatile String midiPortLastError = null;
    private volatile int midiPortAttempts = 0;
    // Retries openOutputPort off the callback thread (the Android-10 BLE-MIDI
    // port-registration race — see attemptOpenPort). Lazily created; shut down in stop().
    private ScheduledExecutorService midiPortExec;
    // openOutputPort can NPE right after the device opens because the MidiDeviceServer
    // hasn't registered the port yet. Retry a few times ~700ms apart (the port appears
    // within a second or two); if it still fails, force a full device re-open.
    private static final int MIDI_PORT_MAX_ATTEMPTS = 8;
    private static final long MIDI_PORT_RETRY_MS = 700L;

    private BleMidiConnector bleConnector;
    private Loopback loopback;
    // Owned by the capability, which outlives this link (a midi.* setting rebuilds it).
    private volatile EchoLedger echo;
    private volatile BridgeRecorder recorder;
    private volatile TimingStats outLate;

    /**
     * The capability's echo ledger, recorder and lateness stats. Any may be null: the link
     * then neither drops echoes, records, nor times its scheduled sends.
     */
    void attach(EchoLedger echo, BridgeRecorder recorder, TimingStats outLate) {
        this.echo = echo;
        this.recorder = recorder;
        this.outLate = outLate;
    }
    // Raw MIDI-IN tap: the last chunks the read port delivered, exactly as received.
    // The only way to see what the parser is actually being handed — added when a
    // piano echo provably reached the tablet (JamCorder bleOut +1) but never
    // surfaced in the receiver (2026-08-23).
    private final java.util.ArrayDeque<String> midiInTap = new java.util.ArrayDeque<>(64);
    private volatile long midiInChunks = 0, midiInBytes = 0, midiInRunningStatusUses = 0;
    /**
     * Of {@link #midiInBytes}, those that were not an echo of the tablet's own sends: the
     * loopback probe, and the control and program changes it wrote (the page's instrument
     * setup). The doctor reads it as "the piano sent something": the probe's echo lands after
     * it reads the count, and the setup's echo after every page load, so counting them made
     * an idle check look like someone playing. Written once per chunk, so a reader never sees
     * half a chunk.
     */
    private volatile long midiInPianoBytes = 0;
    /** The control and program changes written to the piano, to know their echoes. */
    private final ControlEchoLedger controlEchoes = new ControlEchoLedger();

    /** The connector half of the old startBleMidi(). */
    public synchronized void start() {
        if (loopback == null) loopback = new Loopback(this);
        midiManager = (MidiManager) ctx.getSystemService(Context.MIDI_SERVICE);
        if (midiManager == null) {
            Log.e(TAG, "MidiManager unavailable on this device");
            return;
        }
        if (bleConnector == null) {
            bleConnector = new BleMidiConnector(ctx, config, new BleMidiConnector.Listener() {
                @Override public void onMidiDeviceOpened(MidiDevice device, String name, String mac) {
                    connectPort(device);
                }
                @Override public void onMidiDeviceClosed() {
                    closeMidi();
                }
            });
            bleConnector.start();
        } else {
            bleConnector.connectNow();
        }
    }

    public synchronized void stop() {
        if (bleConnector != null) { bleConnector.stop(); bleConnector = null; }
        if (midiPortExec != null) { midiPortExec.shutdownNow(); midiPortExec = null; }
        closeMidi();
    }

    /** After a midi.* setting change: the MIDI half of the old reloadConfigAndReconnect(). */
    public synchronized void reconnect() {
        if (bleConnector != null) { bleConnector.stop(); bleConnector = null; }
        closeMidi();
        start();
    }

    /**
     * Wire a freshly opened MidiDevice's output port 0 to the MIDI receiver — the
     * note-IN path. Delegates to the retrying opener because on the SM-T590 (Android
     * 10) BLE-MIDI stack, openOutputPort() called straight from onMidiDeviceOpened
     * frequently throws inside the framework (NPE: MidiDeviceInfo.isPrivate() on a
     * null ref) — the MidiDeviceServer hasn't registered the device's port info yet.
     * Before 2026-07-15 that throw was uncaught: it killed the callback thread, left
     * the BLE link marked CONNECTED with NO read port, and never retried → MIDI OUT
     * kept working (that's the kiosk's own Web MIDI) while MIDI IN was silently dead.
     */
    private synchronized void connectPort(MidiDevice device) {
        closeMidi(); // tear down any previous port first
        openMidiDevice = device;
        midiPortAttempts = 0;
        attemptOpenPort(device, 1);
    }

    /**
     * One attempt to open output port 0 and attach the receiver, guarded so a
     * framework throw can never kill the thread. On failure it reschedules itself
     * (~700ms backoff) up to MIDI_PORT_MAX_ATTEMPTS — the port registers within a
     * second or two. If every attempt fails, force a full device re-open via the
     * connector (a fresh openBluetoothDevice resets the race), so the note-IN path
     * can never wedge permanently. Guarded by identity: a newer connect (or a
     * closeMidi) that supersedes `device` abandons this retry chain.
     */
    private synchronized void attemptOpenPort(MidiDevice device, int attempt) {
        if (device != openMidiDevice) return; // superseded by a newer connect/close
        midiPortAttempts = attempt;
        MidiOutputPort port = null;
        try {
            port = device.openOutputPort(0);
        } catch (Throwable t) {
            midiPortLastError = t.getClass().getSimpleName() + ": " + t.getMessage();
            Log.w(TAG, "openOutputPort attempt " + attempt + " threw", t);
        }
        if (port != null) {
            openMidiPort = port;
            midiReceiver = new PianoMidiReceiver();
            openMidiPort.connect(midiReceiver);
            midiPortOpen = true;
            midiPortLastError = null;
            Log.i(TAG, "MIDI output port connected (attempt " + attempt + ")");
            CrashLog.note("MIDI", "note-IN port connected (attempt " + attempt + ")");
            attemptOpenWritePort(device, 1);
            return;
        }
        if (attempt >= MIDI_PORT_MAX_ATTEMPTS) {
            Log.e(TAG, "MIDI output port failed after " + attempt + " attempts — forcing device re-open");
            CrashLog.note("MIDI", "note-IN port FAILED after " + attempt
                    + " attempts (" + midiPortLastError + ") — forcing reconnect");
            if (bleConnector != null) bleConnector.connectNow(); // full reopen resets the port race
            return;
        }
        scheduleOpenPortRetry(device, attempt + 1);
    }

    /**
     * One attempt to open the device's INPUT port — the write path to the piano.
     * Mirrors attemptOpenPort's defensiveness because it races the same Android-10
     * BLE-MIDI port-registration bug: openInputPort() can throw (or hand back null)
     * for a second or two after the device opens.
     *
     * Deliberately NON-fatal, unlike the read path. If every attempt fails we log and
     * leave midiWriteOpen false rather than forcing a BLE reconnect: a reconnect would
     * tear down the note-IN path that is (by then) already working, trading a working
     * direction for a broken one. A dead write path is visible in /status and
     * /diagnostics, and the next reconnect retries it anyway.
     */
    private synchronized void attemptOpenWritePort(MidiDevice device, int attempt) {
        if (device != openMidiDevice) return; // superseded by a newer connect/close
        MidiInputPort port = null;
        try {
            port = device.openInputPort(0);
        } catch (Throwable t) {
            midiWriteLastError = t.getClass().getSimpleName() + ": " + t.getMessage();
            Log.w(TAG, "openInputPort attempt " + attempt + " threw", t);
        }
        if (port != null) {
            openMidiInPort = port;
            midiWriteOpen = true;
            midiWriteLastError = null;
            writeHold.start(System.nanoTime());
            final MidiInputPort opened = port;
            ensureMidiPortExec().schedule(() -> {
                try { releaseHeldWrites(opened); }
                catch (Throwable t) { Log.e(TAG, "held-write release crashed", t); }
            }, WriteHold.SETTLE_MS, TimeUnit.MILLISECONDS);
            Log.i(TAG, "MIDI input port (write path) connected (attempt " + attempt + ")");
            CrashLog.note("MIDI", "note-OUT port connected (attempt " + attempt + ")");
            return;
        }
        if (attempt >= MIDI_PORT_MAX_ATTEMPTS) {
            Log.e(TAG, "MIDI write port failed after " + attempt + " attempts — OUT stays closed");
            CrashLog.note("MIDI", "note-OUT port FAILED after " + attempt
                    + " attempts (" + midiWriteLastError + ")");
            return;
        }
        final MidiDevice d = device;
        final int next = attempt + 1;
        ensureMidiPortExec().schedule(() -> {
            try { attemptOpenWritePort(d, next); }
            catch (Throwable t) { Log.e(TAG, "write-port retry crashed", t); }
        }, MIDI_PORT_RETRY_MS, TimeUnit.MILLISECONDS);
    }

    /**
     * Write raw MIDI bytes to the piano. This is the whole point of the write path:
     * the caller hands over already-framed MIDI (including SysEx, which the kiosk
     * WebView is permanently forbidden from sending), and we put it on the wire.
     *
     * Fire-and-forget by nature — the MDG-400 has no read-back — so the honest return
     * value is "did we hand it to the port", not "did the piano act on it". Confirm
     * delivery at the far end with the JamCorder's `ble.in` counter
     * (tools/cli/piano-midi-e2e.cli.mjs), which is outside this process's control.
     */
    public synchronized boolean sendMidi(byte[] bytes) {
        if (bytes == null || bytes.length == 0) return false;
        MidiInputPort port = openMidiInPort;
        if (port == null) {
            midiWriteLastError = "write port not open";
            return false;
        }
        if (writeHold.offer(bytes, System.nanoTime())) return true;
        return writeNow(port, bytes);
    }

    /** The settle window after an open is over: send what was held, oldest first. */
    private synchronized void releaseHeldWrites(MidiInputPort port) {
        if (port != openMidiInPort) return; // closed or reopened; closeMidi cleared the hold
        java.util.List<byte[]> held = writeHold.release();
        int dropped = writeHold.dropped();
        if (!held.isEmpty() || dropped > 0) {
            dev.daysidestation.dayside.core.Diag.log(TAG, "released " + held.size() + " writes held while the link settled"
                    + (dropped > 0 ? " (" + dropped + " dropped)" : ""));
        }
        for (byte[] b : held) {
            if (!writeNow(port, b)) return;
        }
    }

    /** Puts bytes on a port: the write port's send, or a test's sink. */
    interface Wire { void send(byte[] bytes) throws IOException; }

    private synchronized boolean writeNow(MidiInputPort port, byte[] bytes) {
        return writeTo(b -> port.send(b, 0, b.length), bytes);
    }

    private synchronized boolean writeTo(Wire wire, byte[] bytes) {
        try {
            // Before the send, so an echo can never arrive ahead of its record.
            wrote(bytes);
            wire.send(bytes);
            return true;
        } catch (Throwable t) {
            // A flap between the null-check and the send lands here. Mark the path
            // closed so /status stops advertising a port that no longer works; the
            // next device open re-runs attemptOpenWritePort.
            midiWriteOpen = false;
            midiWriteLastError = t.getClass().getSimpleName() + ": " + t.getMessage();
            Log.w(TAG, "sendMidi failed", t);
            return false;
        }
    }

    /**
     * Schedule a MIDI message {@code delayMs} from now on the bridge's own clock.
     * This is the jank-immune audio plane for score/composer/studio playback: the
     * kiosk page dispatches events up to ~400ms ahead (its transport lookahead),
     * and THIS process's timer fires them on time regardless of how badly the
     * WebView main thread is starving. Replaces Web MIDI's timestamped send()
     * (out.send(bytes, atMs)) — the handle that fails silently when zombie.
     * delayMs <= 0 sends immediately.
     */
    public boolean scheduleMidi(byte[] bytes, long delayMs) {
        if (bytes == null || bytes.length == 0) return false;
        // Every page note goes into the echo ledger (not dropped: the page has its own
        // ledger for exercises), so the heartbeat can report the piano's round trip.
        noteEchoes(bytes, System.currentTimeMillis() + Math.max(0, delayMs));
        if (delayMs <= 0) return sendMidi(bytes);
        if (openMidiInPort == null) { midiWriteLastError = "write port not open"; return false; }
        final long dueNanos = System.nanoTime() + delayMs * 1_000_000L;
        ensureMidiPortExec().schedule(() -> {
            // How late this process fired it: the bridge's share of score-playback timing.
            TimingStats late = outLate;
            if (late != null) late.record(Math.max(0, (System.nanoTime() - dueNanos) / 1_000_000L));
            if (!sendMidi(bytes)) Log.w(TAG, "scheduled sendMidi failed (delayMs=" + delayMs + ")");
        }, delayMs, java.util.concurrent.TimeUnit.MILLISECONDS);
        return true;
    }

    /** Registers the note-ons in {@code bytes} (due at {@code dueMs}) for round-trip timing only. */
    private void noteEchoes(byte[] bytes, long dueMs) {
        EchoLedger e = echo;
        if (e == null) return;
        for (int i = 0; i + 2 < bytes.length; i++) {
            int st = bytes[i] & 0xFF;
            if ((st & 0xF0) == 0x90 && (st & 0x0F) != Loopback.PROBE_CHANNEL && (bytes[i + 2] & 0x7F) > 0) {
                e.noteSent(bytes[i + 1] & 0x7F, dueMs, false);
                i += 2;
            }
        }
    }

    public boolean isMidiWriteOpen() { return midiWriteOpen; }

    public boolean isMidiPortOpen() { return midiPortOpen; }

    public Loopback getLoopback() { return loopback; }

    private void tapMidiIn(byte[] data, int offset, int count) {
        midiInChunks++; midiInBytes += count;
        StringBuilder sb = new StringBuilder(count * 3 + 16);
        sb.append(System.currentTimeMillis() % 100000).append(' ');
        for (int k = 0; k < count; k++) sb.append(String.format("%02X ", data[offset + k] & 0xFF));
        synchronized (midiInTap) { if (midiInTap.size() >= 64) midiInTap.pollFirst(); midiInTap.addLast(sb.toString().trim()); }
    }

    /** Last raw chunks from the read port + counters. The ground truth for "what did the parser get". */
    public org.json.JSONObject midiInTapSnapshot() {
        org.json.JSONObject o = new org.json.JSONObject();
        try {
            o.put("chunks", midiInChunks); o.put("bytes", midiInBytes); o.put("runningStatusUses", midiInRunningStatusUses);
            org.json.JSONArray a = new org.json.JSONArray();
            synchronized (midiInTap) { for (String c : midiInTap) a.put(c); }
            o.put("recent", a);
        } catch (Exception ignored) { }
        return o;
    }

    /** MIDI bytes the read port has delivered since this link started. */
    public long midiInBytes() { return midiInBytes; }

    /**
     * MIDI bytes the read port has delivered since this link started, less the loopback
     * probe's echoes (note {@link Loopback#PROBE_NOTE}, which no key can play) and the
     * echoes of control and program changes this link wrote ({@link ControlEchoLedger}:
     * the same bytes, within 90 s of the write, one echo per write). Real notes, a
     * pedal, a sound chosen at the panel are never taken out, whatever chunk or running
     * status they share with an echo.
     */
    public long midiInPianoBytes() { return midiInPianoBytes; }

    public String getMidiWriteLastError() { return midiWriteLastError; }

    /** The port-retry executor, created on first use. Shared by the read and write
     *  port openers; shut down in stop(). */
    private synchronized ScheduledExecutorService ensureMidiPortExec() {
        if (midiPortExec == null || midiPortExec.isShutdown()) {
            midiPortExec = Executors.newSingleThreadScheduledExecutor(r -> {
                Thread t = new Thread(r, "PianoBridge-midiport"); t.setDaemon(true); return t;
            });
        }
        return midiPortExec;
    }

    private void scheduleOpenPortRetry(final MidiDevice device, final int nextAttempt) {
        ensureMidiPortExec().schedule(() -> {
            try { attemptOpenPort(device, nextAttempt); }
            catch (Throwable t) { Log.e(TAG, "port-open retry crashed", t); }
        }, MIDI_PORT_RETRY_MS, TimeUnit.MILLISECONDS);
    }

    /** MIDI-IN health for /diagnostics: is the read port open, and are notes flowing? */
    public JSONObject midiInStatus() {
        JSONObject o = new JSONObject();
        try {
            o.put("portOpen", midiPortOpen);
            o.put("attempts", midiPortAttempts);
            o.put("lastError", midiPortLastError == null ? JSONObject.NULL : midiPortLastError);
        } catch (Exception ignored) { }
        return o;
    }

    // --- accessors used by MidiBridgeCapability ---

    public BleMidiConnector getBleConnector() { return bleConnector; }

    public MidiConfig getConfig() { return config; }

    /** Test seam: the receiver the read port is connected to, without a MidiDevice. */
    MidiReceiver receiverForTest() { return new PianoMidiReceiver(); }

    /** Test seam: the write path itself, with {@code wire} standing in for the open write port. */
    boolean writeForTest(Wire wire, byte[] bytes) { return writeTo(wire, bytes); }

    /** Test seam: the clock writes and arrivals are stamped with. */
    void clockForTest(java.util.function.LongSupplier c) { echoClock = c; }

    /**
     * Monotonic ms for the control-echo ledger: when a write went out and when a chunk arrived.
     * Not wall time, so a clock step cannot stretch or cut the window.
     * Arrival, not the chunk's MIDI event time: an echo is matched by how long after its
     * write it reached us, and a tail held in the link arrives long after it was sent.
     */
    private volatile java.util.function.LongSupplier echoClock = () -> System.nanoTime() / 1_000_000L;

    private void wrote(byte[] bytes) { controlEchoes.written(bytes, echoClock.getAsLong()); }

    private synchronized void closeMidi() {
        if (midiPortOpen) notes.inputReset();
        midiPortOpen = false;
        midiWriteOpen = false;
        writeHold.clear();
        try {
            if (openMidiInPort != null) openMidiInPort.close();
        } catch (IOException e) {
            Log.w(TAG, "Error closing MIDI write port", e);
        } finally {
            openMidiInPort = null;
        }
        try {
            if (openMidiPort != null) {
                if (midiReceiver != null) openMidiPort.disconnect(midiReceiver);
                openMidiPort.close();
            }
        } catch (IOException e) {
            Log.w(TAG, "Error closing MIDI port", e);
        } finally {
            openMidiPort = null;
            midiReceiver = null;
        }
        try {
            if (openMidiDevice != null) openMidiDevice.close();
        } catch (IOException e) {
            Log.w(TAG, "Error closing MIDI device", e);
        } finally {
            openMidiDevice = null;
        }
    }

    /**
     * Parses raw MIDI bytes into note-on/off + CC, publishes them on the NoteBus
     * and fans the notes out to connected WS clients (browser visualizers).
     * MIDI running status IS handled (see runningStatus below). The earlier
     * note here — "not handled for brevity, most BLE-MIDI keyboards send full
     * status bytes" — was an assumption the hardware disproved on 2026-08-23:
     * the piano's echo reached this receiver as a data-first chunk and was
     * discarded as stray, which is also why some real notes had been vanishing.
     */
    private class PianoMidiReceiver extends MidiReceiver {
        // MIDI RUNNING STATUS: a sender may omit the status byte when it repeats the
        // previous one, so a chunk can legitimately START with a data byte. Treating
        // that as "stray" and skipping it dropped every running-status message on the
        // floor — which is how a piano echo reached the tablet (JamCorder bleOut +1)
        // yet never appeared in this receiver. Remember the last status across chunks.
        private int runningStatus = 0;

        @Override
        public void onSend(byte[] data, int offset, int count, long timestamp) {
            // Tap first, before any parsing decision can hide a byte.
            tapMidiIn(data, offset, count);
            int[] echoBytes = { 0 };
            try { parse(data, offset, count, timestamp, echoBytes); }
            finally { midiInPianoBytes += count - echoBytes[0]; }
        }

        /** @param echoBytes [0] counts up the bytes that echoed the tablet's own sends (probe, setup). */
        private void parse(byte[] data, int offset, int count, long timestamp, int[] echoBytes) {
            int i = offset;
            int end = offset + count;
            // Epoch ms of this MIDI event, from the receiver's nanoTime-based timestamp.
            // Sampled once per chunk: every message in one BLE packet shares `timestamp`.
            long t = MidiWire.midiEventEpochMs(timestamp, System.currentTimeMillis(), System.nanoTime());
            long arrived = echoClock.getAsLong();
            boolean timed = timestamp > 0;
            EchoLedger ledger = echo;
            BridgeRecorder rec = recorder;
            while (i < end) {
                int status = data[i] & 0xFF;
                // `d` = index of the FIRST DATA byte of this message. With an explicit
                // status it is i+1; under running status the byte at i IS data, so d = i.
                int d;
                if (status < 0x80) {
                    // Data byte with no status: running status. If we know the last
                    // channel status, apply it; else the byte truly is stray.
                    if (runningStatus >= 0x80 && runningStatus < 0xF0) {
                        status = runningStatus;
                        midiInRunningStatusUses++;
                        d = i;
                    } else { i++; continue; }
                } else if (status < 0xF0) {
                    runningStatus = status; // channel message: becomes the running status
                    d = i + 1;
                } else if (status >= 0xF8) {
                    i++; continue; // realtime (clock/active-sense): never affects running status
                } else {
                    runningStatus = 0; // system common / SysEx: clears running status
                    d = i + 1;
                }
                int type = status & 0xF0;

                if (type == 0x90 && d + 1 < end) { // note on
                    int note = data[d] & 0x7F;
                    int vel = data[d + 1] & 0x7F;
                    // Loopback probe coming back from the piano: record the echo and
                    // swallow it — it must never light a key on screen or wake the display.
                    if (loopback != null && loopback.onInboundNote(status, note, vel)) { echoBytes[0] += d + 2 - i; i = d + 2; continue; }
                    if (vel == 0) {
                        // An echo's note-off closes nothing a person is holding: drop it with its note-on.
                        if (ledger != null && ledger.onNoteOff(note, t)) { i = d + 2; continue; }
                        if (rec != null) rec.onMessage(status, note, 0, t, timed);
                        handleNoteOff(note, t);
                    } else {
                        // The piano repeating a note the sequencer played is not playing.
                        EchoLedger.Match echoed = ledger == null ? null : ledger.onNoteOn(note, t);
                        if (echoed != null && echoed.drop) { i = d + 2; continue; }
                        if (rec != null) rec.onMessage(status, note, vel, t, timed);
                        // Subscribers first (the synth, so sound comes before anything else;
                        // from phase 3 also the screen wake and the touch pulse), then the page.
                        notes.noteOn(note, vel, t, status & 15);
                        socket.broadcast(MidiWire.buildNote("note.on", note, vel, t));
                    }
                    i = d + 2;
                } else if (type == 0x80 && d + 1 < end) { // note off
                    int note = data[d] & 0x7F;
                    if (loopback != null && note == Loopback.PROBE_NOTE) { echoBytes[0] += d + 2 - i; i = d + 2; continue; }
                    if (ledger != null && ledger.onNoteOff(note, t)) { i = d + 2; continue; }
                    if (rec != null) rec.onMessage(status, note, data[d + 1] & 0x7F, t, timed);
                    handleNoteOff(note, t);
                    i = d + 2;
                } else if (type == 0xB0 && d + 1 < end) { // control change
                    int cc = data[d] & 0x7F;
                    int val = data[d + 1] & 0x7F;
                    // The piano repeating setup we wrote is not someone at it. Still passed on as before.
                    if (controlEchoes.onControl(status, cc, val, arrived)) echoBytes[0] += d + 2 - i;
                    if (rec != null) rec.onMessage(status, cc, val, t, timed);
                    // With its event time, so a pedal lines up with the notes it holds.
                    notes.controlChange(cc, val, status & 15, t);
                    i = d + 2;
                } else if ((type == 0xA0 || type == 0xE0) && d + 1 < end) { // poly pressure, pitch bend
                    if (rec != null) rec.onMessage(status, data[d] & 0x7F, data[d + 1] & 0x7F, t, timed);
                    i = d + 2;
                } else if ((type == 0xC0 || type == 0xD0) && d < end) { // program change, channel pressure
                    if (type == 0xC0 && controlEchoes.onControl(status, data[d] & 0x7F, -1, arrived)) echoBytes[0] += d + 1 - i;
                    if (rec != null) rec.onMessage(status, data[d] & 0x7F, -1, t, timed);
                    i = d + 1;
                } else {
                    // Unhandled status (pitch bend, aftertouch, sysex, etc.) — skip 1.
                    i++;
                }
            }
        }

        private void handleNoteOff(int note, long t) {
            notes.noteOff(note, t);
            socket.broadcast(MidiWire.buildNote("note.off", note, -1, t));
        }
    }
}
