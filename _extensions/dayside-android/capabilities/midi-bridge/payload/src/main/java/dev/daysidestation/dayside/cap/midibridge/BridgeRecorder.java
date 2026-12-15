package dev.daysidestation.dayside.cap.midibridge;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Arrays;

/**
 * Records a take where the MIDI arrives: every channel message the piano sends, with the
 * event time Android stamped on it.
 *
 * The page used to record by listening to the notes it was handed. That lost the pedal
 * (controllers never reached the recorder), and a note the page received more than a
 * second late was stamped with its arrival time instead (noteTime.js), so it landed late
 * beside correctly stamped neighbours. Here nothing passes through the page before it is
 * stamped, and a WebView stall cannot drop or move an event.
 *
 * Rows are {t, status, d1, d2} with t in ms from the start (d2 = -1 for a 2-byte message).
 * Echoes of notes the sequencer played never reach this recorder: MidiLink drops them first.
 */
final class BridgeRecorder {
    static final int MAX_ROWS = 100_000;

    interface Clock { long epochMs(); }
    interface Frames { void emit(JSONObject frame); }

    private final Clock clock;
    private final Frames frames;

    private boolean recording;
    private String owner;
    private long startMs;
    private int[] t = new int[1024], status = new int[1024], d1 = new int[1024], d2 = new int[1024];
    private int n, untimed;
    private boolean full;

    BridgeRecorder(Clock clock, Frames frames) {
        this.clock = clock;
        this.frames = frames;
    }

    synchronized JSONObject start(String caller) throws org.json.JSONException {
        recording = true;
        owner = caller;
        startMs = clock.epochMs();
        n = 0;
        untimed = 0;
        full = false;
        emit(null);
        return ok().put("state", "recording").put("startEpochMs", startMs);
    }

    /**
     * One channel message from the read port. {@code timed} is false when Android gave the
     * chunk no timestamp, so {@code eventMs} is the arrival time instead.
     */
    synchronized void onMessage(int st, int b1, int b2, long eventMs, boolean timed) {
        if (!recording || full) return;
        if (n == MAX_ROWS) {
            full = true;
            emit("full");
            return;
        }
        if (n == t.length) grow();
        t[n] = (int) Math.max(0, eventMs - startMs);
        status[n] = st;
        d1[n] = b1;
        d2[n] = b2;
        n++;
        if (!timed) untimed++;
    }

    synchronized JSONObject stop(String caller) throws org.json.JSONException {
        if (!recording) return ok().put("state", "idle").put("events", 0).put("rows", new JSONArray());
        recording = false;
        JSONObject o = ok().put("state", "idle").put("events", n).put("untimed", untimed).put("full", full);
        try {
            // Arrival order is event order except across chunks stamped out of order; sort stably by t.
            Integer[] order = new Integer[n];
            for (int i = 0; i < n; i++) order[i] = i;
            Arrays.sort(order, (a, b) -> Integer.compare(t[a], t[b]));
            JSONArray rows = new JSONArray();
            int last = 0;
            for (int k = 0; k < n; k++) {
                int i = order[k];
                JSONArray r = new JSONArray().put(t[i]).put(status[i]).put(d1[i]);
                if (d2[i] >= 0) r.put(d2[i]);
                rows.put(r);
                last = Math.max(last, t[i]);
            }
            o.put("rows", rows).put("durationMs", last).put("startEpochMs", startMs);
        } catch (Exception ignored) { }
        owner = null;
        emit(null);
        return o;
    }

    /** The owner's page went away mid-take: the take is dropped, and the page is told why. */
    synchronized void release(String caller) {
        if (!recording || caller == null || !caller.equals(owner)) return;
        recording = false;
        owner = null;
        n = 0;
        emit("release");
    }

    synchronized JSONObject status() throws org.json.JSONException {
        return ok().put("state", recording ? "recording" : "idle").put("events", n).put("untimed", untimed)
                .put("elapsedMs", recording ? clock.epochMs() - startMs : 0);
    }

    synchronized boolean recording() { return recording; }

    private void grow() {
        int cap = t.length * 2;
        t = Arrays.copyOf(t, cap);
        status = Arrays.copyOf(status, cap);
        d1 = Arrays.copyOf(d1, cap);
        d2 = Arrays.copyOf(d2, cap);
    }

    private void emit(String reason) {
        try {
            JSONObject f = new JSONObject().put("type", "rec.state").put("state", recording ? "recording" : "idle")
                    .put("events", n);
            if (reason != null) f.put("reason", reason);
            frames.emit(f);
        } catch (Exception ignored) { }
    }

    private static JSONObject ok() {
        try { return new JSONObject().put("ok", true); } catch (Exception e) { return new JSONObject(); }
    }
}
