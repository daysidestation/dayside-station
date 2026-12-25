package dev.daysidestation.dayside.cap.audiorecorder;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

/**
 * Whether a recording is under way, and why it ended. Holds no Android class.
 *
 * It ends when a person stops it, after {@link #MAX_MS}, when the disk runs low, or when the
 * microphone is lost and does not come back. If the app itself is restarted in the middle (a
 * crash, an update), the same recording goes on, unless it was away for {@link #RESUME_MS}.
 */
final class RoomRecorder {
    static final long PIECE_MS = 60_000;
    static final long SYNC_MS = 3_000;
    static final long MAX_MS = 6 * 60 * 60_000L;
    static final long RESUME_MS = 5 * 60_000;
    /** Free space needed to start, and to go on. */
    static final long START_FREE = 1_000_000_000L;
    static final long STOP_FREE = 500_000_000L;
    private static final int REOPENS = 5;
    private static final String LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";

    interface Events { void say(String event, String level, JSONObject data); }

    private final File root;
    private final Supplier<Microphone> microphones;
    private final LongSupplier clock;
    private final LongSupplier free;
    private final Events events;
    /** Called when a piece or an ending is ready to send. */
    private final Runnable ready;
    /** Held while recording: keeps the processor awake with the screen off. */
    private final java.util.function.Consumer<Boolean> awake;

    private Recording current;
    private Microphone mic;
    private int session;
    private int reopens;
    private volatile float level;
    private volatile float loudest;
    private long lastSync;
    private JSONObject last;

    RoomRecorder(File root, Supplier<Microphone> microphones, LongSupplier clock, LongSupplier free,
                 java.util.function.Consumer<Boolean> awake, Events events, Runnable ready) {
        this.root = root;
        this.microphones = microphones;
        this.clock = clock;
        this.free = free;
        this.awake = awake;
        this.events = events;
        this.ready = ready;
    }

    /** After the app starts: go on with a recording that was cut off a moment ago, close older ones. */
    synchronized void resume() {
        for (Recording r : Recording.all(root)) {
            if (r.finished()) continue;
            long away = clock.getAsLong() - r.lastWrite();
            boolean goOn = current == null && away >= 0 && away < RESUME_MS && r.durationMs() < MAX_MS && free.getAsLong() > STOP_FREE;
            if (goOn) {
                try {
                    open(r);
                    event("recorder.resumed", "warn", r, "awayMs", away);
                    continue;
                } catch (IOException | RuntimeException refused) {
                    event("recorder.resume-failed", "warn", r, "error", String.valueOf(refused.getMessage()));
                }
            }
            close(r, r.lastWrite(), "interrupted");
        }
        ready.run();
    }

    /** Null when it is recording now (also when it already was), else why it is not. */
    synchronized String start() {
        if (current != null) return null;
        if (free.getAsLong() < START_FREE) return "storage_low";
        Recording r = null;
        try {
            Microphone probe = microphones.get();
            long now = clock.getAsLong();
            r = Recording.create(root, id(now), now, probe.sampleRate(), probe.channels());
            reopens = 0;
            loudest = 0;
            open(r);
        } catch (IOException | RuntimeException refused) {
            if (r != null) r.delete();
            say("recorder.start-failed", "error", "error", String.valueOf(refused.getMessage()));
            return "microphone_unavailable";
        }
        event("recorder.started", "info", r, "sampleRate", r.sampleRate());
        return null;
    }

    /** The person's Stop. False when nothing was being recorded. */
    boolean stop() { return end("stopped"); }

    /** The app is going away (an update). The recording is left open for {@link #resume}. */
    void suspend() {
        Microphone m;
        Recording r;
        synchronized (this) { m = mic; r = current; }
        // Outside the lock: the last frames are delivered from the microphone's own thread.
        if (m != null) m.stop();
        synchronized (this) {
            if (r == null || current != r) return;
            session++;
            try { r.cut(); } catch (IOException kept) { /* mended at the next start */ }
            current = null;
            mic = null;
            awake.accept(false);
        }
    }

    private boolean end(String reason) {
        Microphone m;
        Recording r;
        synchronized (this) {
            if (current == null) return false;
            m = mic;
            r = current;
        }
        if (m != null) m.stop();
        synchronized (this) {
            if (current != r) return true;
            session++;
            current = null;
            mic = null;
            level = 0;
            awake.accept(false);
            close(r, clock.getAsLong(), reason);
        }
        ready.run();
        return true;
    }

    private void open(Recording r) throws IOException {
        Microphone m = microphones.get();
        if (m.sampleRate() != r.sampleRate() || m.channels() != r.channels()) throw new IOException("the microphone changed");
        final int mine = ++session;
        current = r;
        mic = m;
        lastSync = clock.getAsLong();
        awake.accept(true);
        try {
            m.start(new Microphone.Listener() {
                @Override public void frame(byte[] aac, int length) throws IOException { write(mine, aac, length); }
                @Override public void level(float value) { level = value; if (value > loudest) loudest = value; }
                @Override public void failed(String why) { new Thread(() -> lost(mine, why), "room-recorder-lost").start(); }
            });
        } catch (IOException | RuntimeException refused) {
            session++;
            current = null;
            mic = null;
            awake.accept(false);
            throw refused;
        }
    }

    private void write(int from, byte[] aac, int length) throws IOException {
        String over = null;
        boolean piece = false;
        synchronized (this) {
            if (from != session || current == null) return;
            Recording r = current;
            r.frame(aac, length);
            long now = clock.getAsLong();
            if (r.openMs() >= PIECE_MS) {
                r.cut();
                piece = true;
                reopens = 0;
                if (free.getAsLong() < STOP_FREE) over = "storage_low";
            } else if (now - lastSync >= SYNC_MS || now < lastSync) {
                r.sync();
                lastSync = now;
            }
            if (r.durationMs() >= MAX_MS) over = "time_limit";
        }
        if (piece) ready.run();
        if (over != null) {
            final String why = over;
            // stop() waits for this thread, so another one asks for it.
            new Thread(() -> end(why), "room-recorder-end").start();
        }
    }

    /** The microphone went away: open it again, a few times, then end what there is. */
    private void lost(int from, String why) {
        while (true) {
            synchronized (this) {
                if (from != session || current == null) return;
                event("recorder.microphone-lost", "warn", current, "error", why);
                if (++reopens > REOPENS) break;
            }
            try { Thread.sleep(1000L * reopens); } catch (InterruptedException stopping) { return; }
            synchronized (this) {
                if (from != session || current == null) return;
                Recording r = current;
                try {
                    open(r);
                    event("recorder.microphone-back", "info", r, "tries", reopens);
                    return;
                } catch (IOException | RuntimeException again) {
                    why = String.valueOf(again.getMessage());
                    // open() let go of the recording: take it back for the next try.
                    current = r;
                    from = session;
                }
            }
        }
        end("microphone_lost");
    }

    private void close(Recording r, long at, String reason) {
        try {
            r.finish(at, reason);
        } catch (IOException failed) {
            event("recorder.write-failed", "error", r, "error", String.valueOf(failed.getMessage()));
        }
        try {
            last = new JSONObject().put("id", r.id()).put("reason", reason).put("durationMs", r.durationMs()).put("endedAt", at);
            say("recorder.ended", "stopped".equals(reason) ? "info" : "warn", "id", r.id(), "reason", reason,
                    "durationMs", r.durationMs(), "pieces", r.pieces(), "loudest", Math.round(loudest * 100) / 100.0);
        } catch (JSONException impossible) { throw new IllegalStateException(impossible); }
        // Nothing was ever heard from the microphone: there is nothing to send.
        if (r.pieces() == 0) r.delete();
    }

    /** The recording under way, or null: the sender leaves its open piece alone. */
    synchronized Recording current() { return current; }

    synchronized JSONObject status() throws JSONException {
        JSONObject s = new JSONObject().put("recording", current != null);
        if (current != null) {
            s.put("id", current.id()).put("startedAt", current.startedAt()).put("elapsedMs", current.durationMs())
                    .put("level", Math.round(level * 1000) / 1000.0);
        }
        if (last != null) s.put("last", last);
        return s;
    }

    private static String id(long now) {
        StringBuilder id = new StringBuilder(new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.ROOT).format(new Date(now))).append('-');
        java.util.Random random = new java.util.Random();
        for (int i = 0; i < 4; i++) id.append(LETTERS.charAt(random.nextInt(LETTERS.length())));
        return id.toString();
    }

    private void event(String name, String level, Recording r, String key, Object value) {
        say(name, level, "id", r.id(), "durationMs", r.durationMs(), key, value);
    }

    private void say(String name, String level, Object... pairs) {
        JSONObject data = new JSONObject();
        try {
            for (int i = 0; i < pairs.length; i += 2) data.put((String) pairs[i], pairs[i + 1]);
        } catch (JSONException impossible) { throw new IllegalStateException(impossible); }
        events.say(name, level, data);
    }
}
