package dev.daysidestation.dayside.cap.midibridge;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;

/**
 * Plays a recorded take to the piano on the bridge's own clock.
 *
 * Why it exists: playback used to be clocked by the page. Studio fired each note from a
 * requestAnimationFrame loop, and score playback refilled a 400 ms lookahead from a
 * timer, so every stall of the WebView's main thread moved notes. On the piano tablet
 * that happened in two plays out of three (score.playback.stats, 30 days to 2026-12-09:
 * 7.4% of notes handed over after they were due, frame gaps p95 733 ms). Here the page
 * hands over the whole take once and only draws; nothing it does can move a note.
 *
 * Timing: every event's deadline comes from one anchor, so errors never accumulate:
 * {@code due = anchorNanos + (t - anchorPosMs) / speed}. Events due within
 * {@link #COALESCE_NS} of each other are written in one send, so a chord leaves together.
 *
 * Open takes (2026-12-09): a take loaded with {@code open} does not end at its last row;
 * it keeps its anchor and waits for {@link #queue} to append more (the Producer queues a
 * bar or more ahead, the exercise coach a phrase). {@link #trim} drops what has not
 * fired from a time on, closing the notes it would have released, so a bar-boundary
 * swap or a jump replaces the material without re-anchoring. {@code keep} on pause and
 * stop leaves named pitches sounding for the page to release (a key a child holds).
 *
 * Threading: one monitor. The playing thread holds it while it fires and waits on it in
 * between; commands take it briefly. {@link #step} is the whole firing logic and is what
 * the tests drive with a fake clock.
 */
final class Sequencer {
    static final long COALESCE_NS = 2_000_000L;
    static final long HEARTBEAT_NS = 1_000_000_000L;
    static final int MAX_ROWS = 200_000;
    static final int MAX_PARTS = 1_000;
    static final double MIN_SPEED = 0.25, MAX_SPEED = 4.0;
    /** What this sequencer understands beyond load/play/pause/seek/speed/stop: the page feature-detects with seq.status. */
    static final String[] FEATURES = { "keep", "open", "queue", "trim" };
    /** An open take drops its fired rows once this many have gone, so a loop that runs for hours stays bounded. */
    static final int COMPACT_AFTER = 20_000;
    /** Controllers that change how a held note sounds: restored on seek, reset on release. */
    static final int[] CHASED = { 64, 66, 67, 11 };

    enum State { IDLE, PLAYING, PAUSED, ENDED }

    interface Clock { long nanos(); long epochMs(); }
    interface Output { boolean write(byte[] bytes); }
    interface Frames { void emit(JSONObject frame); }
    interface Power { void playing(boolean on); }

    private final Clock clock;
    private final Output out;
    private final Frames frames;
    private final Power power;
    private final EchoLedger echo;

    // The loaded take: rows of {t, status, d1, d2} sorted by t (stable); d2 < 0 for 2-byte messages.
    private String id;
    private int[][] rows = new int[0][];
    private long durationMs;
    /** The take waits for more rows at its end instead of ending (seq.load open, until seq.queue end). */
    private boolean open;
    private boolean loadingOpen;
    // A load in progress, in parts.
    private String loadingId;
    private int loadingParts, partsSeen;
    private List<int[]> loading;

    private State state = State.IDLE;
    private String owner;
    private long anchorNanos, anchorEpochMs;
    private double anchorPosMs, speed = 1.0;
    private int next;
    private long nextHeartbeatNanos;

    // What the sequencer itself has put on the piano and must take back.
    private final boolean[][] held = new boolean[16][128];
    private int heldCount;
    private final int[][] controller = new int[16][128];

    // This play's numbers, for seq.ended.
    private long[] late = new long[256];
    private int lateN, fired, writes, writesFailed, coalesced;
    private long droppedAtStart;
    private boolean session;

    private volatile boolean closed;
    private Thread thread;

    Sequencer(Clock clock, Output out, Frames frames, Power power, EchoLedger echo) {
        this.clock = clock;
        this.out = out;
        this.frames = frames;
        this.power = power;
        this.echo = echo;
        for (int[] row : controller) Arrays.fill(row, -1);
    }

    /** Starts the playing thread. {@code setup} runs on it first (thread priority). */
    synchronized void start(Runnable setup) {
        if (thread != null) return;
        closed = false;
        thread = new Thread(() -> {
            try { if (setup != null) setup.run(); } catch (Throwable ignored) { }
            loop();
        }, "PianoBridge-seq");
        thread.setDaemon(true);
        thread.start();
    }

    /** Stops playback, releases every note, and ends the thread. */
    void close() {
        synchronized (this) {
            if (state == State.PLAYING || state == State.PAUSED) finish("release");
            closed = true;
            notifyAll();
        }
        Thread t = thread;
        if (t != null) { try { t.join(1000); } catch (InterruptedException e) { Thread.currentThread().interrupt(); } }
        thread = null;
    }

    private synchronized void loop() {
        while (!closed) {
            long now = clock.nanos();
            long until = step(now);
            if (closed) break;
            try {
                if (until == Long.MAX_VALUE) wait();
                else {
                    long ns = until - clock.nanos();
                    if (ns > 0) wait(ns / 1_000_000L, (int) (ns % 1_000_000L));
                }
            } catch (InterruptedException e) { return; }
        }
    }

    // ── commands ──────────────────────────────────────────────────────────────

    /** One part of a take. The take replaces the loaded one when its last part arrives. */
    synchronized JSONObject load(String caller, String takeId, int part, int parts, JSONArray data) throws org.json.JSONException {
        return load(caller, takeId, part, parts, data, false);
    }

    /** As above; an {@code open} take keeps playing past its last row and waits for {@link #queue}. */
    synchronized JSONObject load(String caller, String takeId, int part, int parts, JSONArray data, boolean openTake) throws org.json.JSONException {
        if (takeId == null || takeId.isEmpty()) return err("id required");
        if (parts < 1 || parts > MAX_PARTS || part < 0 || part >= parts) return err("bad part");
        if (part == 0) { loadingId = takeId; loadingParts = parts; partsSeen = 0; loading = new ArrayList<>(); loadingOpen = openTake; }
        else if (!takeId.equals(loadingId) || parts != loadingParts || part != partsSeen) return err("part out of order");
        try {
            for (int i = 0; i < data.length(); i++) {
                int[] row = parseRow(data.getJSONArray(i));
                if (row == null) return abortLoad("bad row " + i + " in part " + part);
                loading.add(row);
                if (loading.size() > MAX_ROWS) return abortLoad("take too long");
            }
        } catch (Exception e) { return abortLoad("bad rows: " + e.getMessage()); }
        partsSeen++;
        JSONObject o = ok().put("part", part);
        if (partsSeen < loadingParts) return o.put("loaded", false);

        if (state == State.PLAYING || state == State.PAUSED) finish("load");
        int[][] all = loading.toArray(new int[0][]);
        Arrays.sort(all, Comparator.comparingInt(r -> r[0]));   // stable: recorded order within a tick
        id = loadingId;
        rows = all;
        durationMs = all.length == 0 ? 0 : all[all.length - 1][0];
        loading = null; loadingId = null;
        open = loadingOpen;
        owner = caller;
        state = State.IDLE;
        next = 0;
        anchorPosMs = 0;
        emitState(null);
        return o.put("loaded", true).put("events", rows.length).put("durationMs", durationMs).put("open", open);
    }

    /**
     * Appends rows to the loaded take while it plays, without re-anchoring. Rows due before
     * the current position fire at once and are counted {@code late}. {@code end} closes an
     * open take: it ends after its last row as a loaded take does.
     */
    synchronized JSONObject queue(String caller, String takeId, JSONArray data, boolean end) throws org.json.JSONException {
        if (takeId == null || !takeId.equals(id)) return err("not the loaded take");
        List<int[]> add = new ArrayList<>();
        try {
            for (int i = 0; i < data.length(); i++) {
                int[] row = parseRow(data.getJSONArray(i));
                if (row == null) return err("bad row " + i);
                add.add(row);
            }
        } catch (Exception e) { return err("bad rows: " + e.getMessage()); }
        compact();
        if (rows.length + add.size() > MAX_ROWS) return err("take too long");
        double pos = position(clock.nanos());
        int late = 0;
        for (int[] r : add) if (state == State.PLAYING && r[0] < pos) late++;
        int tailLen = rows.length - next;
        int[][] tail = new int[tailLen + add.size()][];
        System.arraycopy(rows, next, tail, 0, tailLen);
        for (int i = 0; i < add.size(); i++) tail[tailLen + i] = add.get(i);
        Arrays.sort(tail, Comparator.comparingInt(r -> r[0]));   // stable: queued after what was there at the same tick
        int[][] all = Arrays.copyOf(rows, next + tail.length);
        System.arraycopy(tail, 0, all, next, tail.length);
        rows = all;
        if (rows.length > 0) durationMs = Math.max(durationMs, rows[rows.length - 1][0]);
        if (end) open = false;
        notifyAll();
        return ok().put("queued", add.size()).put("late", late).put("events", rows.length)
                .put("durationMs", durationMs).put("open", open);
    }

    /**
     * Drops every row not yet fired at or after {@code fromMs}, and closes at {@code fromMs}
     * what those rows would have closed: a note still sounding, a pedal still down. The
     * anchor is kept; the page queues what plays from there.
     */
    synchronized JSONObject trim(String caller, double fromMs) throws org.json.JSONException {
        if (rows.length == 0 && !open) return err("nothing loaded");
        double pos = position(clock.nanos());
        int cut = Math.max(0, (int) Math.ceil(Math.max(fromMs, 0)));
        List<int[]> kept = new ArrayList<>(Arrays.asList(rows).subList(0, next));
        int removed = 0;
        for (int i = next; i < rows.length; i++) {
            if (rows[i][0] < cut) kept.add(rows[i]); else removed++;
        }
        // What sounds at the cut: what is held now, as the remaining unfired rows change it.
        boolean[][] on = new boolean[16][];
        int[][] ctl = new int[16][];
        for (int ch = 0; ch < 16; ch++) { on[ch] = held[ch].clone(); ctl[ch] = controller[ch].clone(); }
        for (int i = next; i < kept.size(); i++) {
            int[] r = kept.get(i);
            int type = r[1] & 0xF0, ch = r[1] & 0x0F;
            if (type == 0x90 && r[3] > 0) on[ch][r[2]] = true;
            else if (type == 0x80 || type == 0x90) on[ch][r[2]] = false;
            else if (type == 0xB0) ctl[ch][r[2]] = r[3];
        }
        int t = (int) Math.max(cut, Math.ceil(pos));
        int closed = 0;
        for (int ch = 0; ch < 16; ch++) {
            for (int n = 0; n < 128; n++) if (on[ch][n]) { kept.add(new int[] { t, 0x80 | ch, n, 0 }); closed++; }
            for (int c : CHASED) {
                int v = ctl[ch][c];
                if (v >= 0 && v != restingValue(c)) { kept.add(new int[] { t, 0xB0 | ch, c, restingValue(c) }); closed++; }
            }
        }
        int[][] all = kept.toArray(new int[0][]);
        Arrays.sort(all, next, all.length, Comparator.comparingInt(r -> r[0]));
        rows = all;
        durationMs = rows.length == 0 ? 0 : rows[rows.length - 1][0];
        notifyAll();
        return ok().put("removed", removed).put("closed", closed).put("events", rows.length).put("durationMs", durationMs);
    }

    /** An open take forgets rows long fired, so hours of looping stay bounded. Seeking before them finds nothing. */
    private void compact() {
        if (!open || next < COMPACT_AFTER) return;
        rows = Arrays.copyOfRange(rows, next, rows.length);
        next = 0;
    }

    private JSONObject abortLoad(String why) {
        loading = null; loadingId = null;
        return err(why);
    }

    /** Rows are [t, status, d1, d2?]; channel messages only. */
    static int[] parseRow(JSONArray a) throws Exception {
        if (a.length() < 3 || a.length() > 4) return null;
        int t = a.getInt(0), status = a.getInt(1), d1 = a.getInt(2);
        int d2 = a.length() > 3 ? a.getInt(3) : -1;
        if (t < 0 || status < 0x80 || status > 0xEF || d1 < 0 || d1 > 127 || d2 > 127) return null;
        int type = status & 0xF0;
        boolean twoByte = type == 0xC0 || type == 0xD0;
        if (twoByte) d2 = -1;
        else if (d2 < 0) return null;
        return new int[] { t, status, d1, d2 };
    }

    synchronized JSONObject play(String caller, Double fromMs, Double newSpeed) throws org.json.JSONException {
        if (rows.length == 0 && !open) return err("nothing loaded");
        owner = caller;
        if (newSpeed != null) speed = clampSpeed(newSpeed);
        double pos = fromMs != null ? clampPos(fromMs)
                : (state == State.ENDED || state == State.IDLE && !open && anchorPosMs >= durationMs) ? 0 : position(clock.nanos());
        if (state != State.PLAYING) {
            if (!session) openSession();
            release();
            chase(pos);
        }
        anchor(pos);
        state = State.PLAYING;
        nextHeartbeatNanos = clock.nanos() + HEARTBEAT_NS;
        power.playing(true);
        emitState(null);
        notifyAll();
        return ok().put("state", "playing");
    }

    synchronized JSONObject pause(String caller) throws org.json.JSONException { return pause(caller, null); }

    /** As above; pitches in {@code keep} are left sounding (the page releases them). */
    synchronized JSONObject pause(String caller, int[] keep) throws org.json.JSONException {
        if (state != State.PLAYING) return ok().put("state", stateName());
        anchorPosMs = position(clock.nanos());
        release(keep);
        state = State.PAUSED;
        power.playing(false);
        emitState(null);
        return ok().put("state", "paused");
    }

    /** Re-anchors at {@code ms}: releases what is held and restores the controllers there. No resound. */
    synchronized JSONObject seek(String caller, double ms) throws org.json.JSONException {
        if (rows.length == 0 && !open) return err("nothing loaded");
        double pos = clampPos(ms);
        release();
        chase(pos);
        if (state == State.PLAYING) anchor(pos);
        else {
            anchorPosMs = pos;
            next = indexAt(pos);
            if (state == State.ENDED) state = State.PAUSED;
        }
        emitState(null);
        notifyAll();
        return ok().put("posMs", pos);
    }

    synchronized JSONObject setSpeed(String caller, double s) throws org.json.JSONException {
        double v = clampSpeed(s);
        if (state == State.PLAYING) {
            double pos = position(clock.nanos());
            speed = v;
            anchor(pos);
        } else speed = v;
        emitState(null);
        notifyAll();
        return ok().put("speed", speed);
    }

    synchronized JSONObject stop(String caller) throws org.json.JSONException { return stop(caller, null); }

    /** As above; pitches in {@code keep} are left sounding (the page releases them). */
    synchronized JSONObject stop(String caller, int[] keep) throws org.json.JSONException {
        if (state == State.PLAYING || state == State.PAUSED) finish("stop", keep);
        else release(keep);
        open = false;
        anchorPosMs = 0;
        next = 0;
        state = State.IDLE;
        emitState(null);
        return ok().put("state", "idle");
    }

    /** The owner's page went away. Only its own playback is stopped. */
    synchronized void release(String caller) {
        if (caller == null || !caller.equals(owner)) return;
        if (state == State.PLAYING || state == State.PAUSED) {
            finish("release");
            anchorPosMs = 0;
            next = 0;
            state = State.IDLE;
            emitState("release");
        }
        owner = null;
    }

    synchronized JSONObject status() throws org.json.JSONException {
        return stateFrame(null).put("ok", true).put("features", new JSONArray(Arrays.asList(FEATURES)));
    }

    // ── the firing logic ──────────────────────────────────────────────────────

    /**
     * Fires everything due at {@code now} and answers when to wake next
     * ({@code Long.MAX_VALUE}: nothing to do until a command).
     */
    synchronized long step(long now) {
        if (state != State.PLAYING) return Long.MAX_VALUE;
        if (now >= nextHeartbeatNanos) {
            emitState(null);
            nextHeartbeatNanos = now + HEARTBEAT_NS;
        }
        if (next < rows.length) {
            long due = dueNanos(rows[next][0]);
            if (due <= now) {
                ByteArrayOutputStream buf = new ByteArrayOutputStream(16);
                int count = 0;
                while (next < rows.length && dueNanos(rows[next][0]) <= now + COALESCE_NS) {
                    int[] r = rows[next];
                    buf.write(r[1]); buf.write(r[2]); if (r[3] >= 0) buf.write(r[3]);
                    track(r, dueNanos(r[0]));
                    next++;
                    count++;
                }
                boolean ok = out.write(buf.toByteArray());
                writes++;
                fired += count;
                if (count > 1) coalesced += count - 1;
                recordLate((now - due) / 1_000_000L);
                if (!ok) {
                    writesFailed++;
                    linkDropped();
                    return Long.MAX_VALUE;
                }
            }
        }
        if (next >= rows.length && open) {
            // An open take waits at its end for more rows; the clock keeps running.
            return nextHeartbeatNanos;
        }
        if (next >= rows.length) {
            // The last event has gone out: the take is over.
            finish("end");
            anchorPosMs = durationMs;
            state = State.ENDED;
            emitState(null);
            return Long.MAX_VALUE;
        }
        return Math.min(dueNanos(rows[next][0]), nextHeartbeatNanos);
    }

    private void track(int[] r, long dueNanos) {
        int status = r[1], type = status & 0xF0, ch = status & 0x0F;
        if (type == 0x90 && r[3] > 0) {
            if (!held[ch][r[2]]) { held[ch][r[2]] = true; heldCount++; }
            if (echo != null) echo.noteSent(r[2], anchorEpochMs + (dueNanos - anchorNanos) / 1_000_000L, true);
        } else if (type == 0x80 || type == 0x90) {
            if (held[ch][r[2]]) { held[ch][r[2]] = false; heldCount--; }
        } else if (type == 0xB0) {
            controller[ch][r[2]] = r[3];
        }
    }

    /** The write failed: the link dropped. Pause, and say why; resuming is the page's call. */
    private void linkDropped() {
        anchorPosMs = position(clock.nanos());
        // The link is down, so the note-offs may not arrive either; forget what was held.
        clearHeld();
        state = State.PAUSED;
        power.playing(false);
        emitEnded("link");
        session = false;
        emitState("link");
    }

    // ── helpers ───────────────────────────────────────────────────────────────

    private void anchor(double pos) {
        anchorNanos = clock.nanos();
        anchorEpochMs = clock.epochMs();
        anchorPosMs = pos;
        next = indexAt(pos);
    }

    private long dueNanos(int t) {
        return anchorNanos + (long) (((t - anchorPosMs) / speed) * 1_000_000.0);
    }

    private double position(long now) {
        if (state != State.PLAYING) return anchorPosMs;
        double p = anchorPosMs + (now - anchorNanos) / 1_000_000.0 * speed;
        return Math.max(0, open ? p : Math.min(durationMs, p));
    }

    /** The first event at or after {@code pos}. */
    private int indexAt(double pos) {
        int lo = 0, hi = rows.length;
        while (lo < hi) {
            int mid = (lo + hi) >>> 1;
            if (rows[mid][0] < pos) lo = mid + 1; else hi = mid;
        }
        return lo;
    }

    private double clampPos(double ms) { return Math.max(0, open ? ms : Math.min(durationMs, ms)); }

    private static double clampSpeed(double s) {
        if (Double.isNaN(s)) return 1.0;
        return Math.max(MIN_SPEED, Math.min(MAX_SPEED, s));
    }

    /** Note-offs for every note the sequencer holds and resets for its controllers, in one write. */
    private void release() { release((int[]) null); }

    /** As above, leaving the pitches in {@code keep} sounding: the page owns their release now. */
    private void release(int[] keep) {
        boolean[] spare = new boolean[128];
        if (keep != null) for (int k : keep) if (k >= 0 && k < 128) spare[k] = true;
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        for (int ch = 0; ch < 16; ch++) {
            for (int n = 0; n < 128; n++) {
                if (held[ch][n] && !spare[n]) { buf.write(0x80 | ch); buf.write(n); buf.write(0); }
            }
            for (int c : CHASED) {
                int v = controller[ch][c];
                if (v >= 0 && v != restingValue(c)) { buf.write(0xB0 | ch); buf.write(c); buf.write(restingValue(c)); }
                controller[ch][c] = -1;
            }
        }
        clearHeld();
        byte[] b = buf.toByteArray();
        if (b.length > 0) out.write(b);
    }

    private void clearHeld() {
        for (boolean[] row : held) Arrays.fill(row, false);
        heldCount = 0;
    }

    static int restingValue(int c) { return c == 11 ? 127 : 0; }

    /** Sends the chased controllers' values at {@code pos} for every channel the take uses them on. */
    private void chase(double pos) {
        int[][] at = new int[16][128];
        boolean[][] used = new boolean[16][128];
        for (int[] r : rows) {
            if ((r[1] & 0xF0) != 0xB0 || !isChased(r[2])) continue;
            int ch = r[1] & 0x0F;
            if (!used[ch][r[2]]) { used[ch][r[2]] = true; at[ch][r[2]] = restingValue(r[2]); }
            if (r[0] < pos) at[ch][r[2]] = r[3];
        }
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        for (int ch = 0; ch < 16; ch++) {
            for (int c : CHASED) {
                if (!used[ch][c]) continue;
                int now = controller[ch][c] < 0 ? restingValue(c) : controller[ch][c];
                if (at[ch][c] != now) { buf.write(0xB0 | ch); buf.write(c); buf.write(at[ch][c]); }
                controller[ch][c] = at[ch][c];
            }
        }
        byte[] b = buf.toByteArray();
        if (b.length > 0) out.write(b);
    }

    private static boolean isChased(int c) {
        for (int x : CHASED) if (x == c) return true;
        return false;
    }

    private void openSession() {
        session = true;
        lateN = fired = writes = writesFailed = coalesced = 0;
        droppedAtStart = echo == null ? 0 : echo.dropped();
    }

    /** Ends the current play: releases, reports, and leaves the state to the caller. */
    private void finish(String reason) { finish(reason, (int[]) null); }

    private void finish(String reason, int[] keep) {
        release(keep);
        power.playing(false);
        if (session) emitEnded(reason);
        session = false;
    }

    private void recordLate(long ms) {
        if (lateN == late.length) late = Arrays.copyOf(late, late.length * 2);
        late[lateN++] = Math.max(0, ms);
    }

    private void emitEnded(String reason) {
        try {
            JSONObject summary = new JSONObject()
                    .put("events", fired).put("writes", writes).put("writesFailed", writesFailed)
                    .put("coalesced", coalesced).put("late", TimingStats.summarize(late, lateN))
                    .put("echoesDropped", echo == null ? 0 : echo.dropped() - droppedAtStart)
                    .put("speed", speed).put("durationMs", durationMs);
            frames.emit(new JSONObject().put("type", "seq.ended").put("id", id == null ? JSONObject.NULL : id)
                    .put("reason", reason).put("summary", summary));
        } catch (Exception ignored) { }
    }

    private void emitState(String reason) {
        try { frames.emit(stateFrame(reason)); } catch (Exception ignored) { }
    }

    private JSONObject stateFrame(String reason) {
        JSONObject o = new JSONObject();
        try {
            long now = clock.nanos();
            boolean playing = state == State.PLAYING;
            double pos = position(now);
            o.put("type", "seq.state")
                    .put("id", id == null ? JSONObject.NULL : id)
                    .put("state", stateName())
                    .put("posMs", Math.round(pos))
                    // The page's clock: pos(now) = anchorPosMs + (Date.now() - anchorEpochMs) * speed while playing.
                    .put("anchorPosMs", Math.round(pos))
                    .put("anchorEpochMs", clock.epochMs())
                    .put("speed", speed)
                    .put("playing", playing)
                    .put("durationMs", durationMs)
                    .put("open", open)
                    .put("events", rows.length);
            if (reason != null) o.put("reason", reason);
        } catch (Exception ignored) { }
        return o;
    }

    private String stateName() { return state.name().toLowerCase(java.util.Locale.ROOT); }

    synchronized State state() { return state; }

    synchronized int heldCount() { return heldCount; }

    private static JSONObject ok() {
        try { return new JSONObject().put("ok", true); } catch (Exception e) { return new JSONObject(); }
    }

    private static JSONObject err(String why) {
        try { return new JSONObject().put("ok", false).put("error", why); } catch (Exception e) { return new JSONObject(); }
    }
}
