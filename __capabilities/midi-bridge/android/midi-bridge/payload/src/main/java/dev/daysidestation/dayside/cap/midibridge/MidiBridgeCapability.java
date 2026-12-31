package dev.daysidestation.dayside.cap.midibridge;

import android.content.Context;

import dev.daysidestation.dayside.core.Capability;
import dev.daysidestation.dayside.core.CoreContext;
import dev.daysidestation.dayside.core.Diag;
import dev.daysidestation.dayside.core.Replies;
import dev.daysidestation.dayside.core.Router;
import dev.daysidestation.dayside.core.LogEvents;
import dev.daysidestation.dayside.core.SettingsRegistry;
import dev.daysidestation.dayside.core.StatusBoard;
import dev.daysidestation.dayside.core.spi.PianoDoctorAccess;
import dev.daysidestation.dayside.core.spi.RepairLeaseGate;
import dev.daysidestation.dayside.core.spi.BluetoothRole;

import org.json.JSONArray;
import dev.daysidestation.dayside.core.spi.PianoKioskTools;
import org.json.JSONObject;

import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

public final class MidiBridgeCapability implements Capability {
    private static final String TAG = "PianoBridge-WS";

    private CoreContext core;
    private MidiConfig config;
    private volatile MidiLink link;
    private volatile boolean applying;
    private volatile PianoDoctor doctor;
    /** The tablet's repair lease. It outlives the doctor so the routes can answer before the link starts. */
    private final RepairLease lease = new RepairLease(System::currentTimeMillis, LogEvents::emit);
    /** An echo probe started by the page, so a second press does not start a second. */
    private final AtomicBoolean pageProbe = new AtomicBoolean();
    private volatile DoctorEnv doctorEnv;
    private volatile ScheduledExecutorService doctorThread;
    /** A page request waiting for the doctor thread, so a second press does not queue a second fix. */
    private final AtomicBoolean doctorBusy = new AtomicBoolean();
    static final long CHECK_WAIT_MS = 30_000L;
    static final long FIX_WAIT_MS = 5 * 60_000L;
    /** Bluetooth gets this long to connect after a start before the first check. */
    static final long FIRST_CHECK_MS = 20_000L;
    /** The window the heartbeat's timing numbers cover. */
    static final long TIMING_WINDOW_MS = 60_000L;

    // Playback and capture on the bridge's side (PianoTransport). They outlive the link:
    // a midi.* setting rebuilds MidiLink, and a play must not die with it.
    private final TimingStats outLate = new TimingStats(TIMING_WINDOW_MS);
    private final TimingStats echoRtt = new TimingStats(TIMING_WINDOW_MS);
    private final EchoLedger echo = new EchoLedger(echoRtt);
    private final java.util.List<dev.daysidestation.dayside.core.spi.PianoTransport.Listener> transportListeners =
            new java.util.concurrent.CopyOnWriteArrayList<>();
    private Sequencer seq;
    private BridgeRecorder recorder;
    private volatile android.os.PowerManager.WakeLock playLock;

    @Override public String name() { return "midi-bridge"; }

    private BleMidiConnector ble() { MidiLink l = link; return l == null ? null : l.getBleConnector(); }
    private Loopback loopback() { MidiLink l = link; return l == null ? null : l.getLoopback(); }

    @Override public void register(CoreContext core) {
        this.core = core;
        seq = new Sequencer(new Sequencer.Clock() {
            @Override public long nanos() { return System.nanoTime(); }
            @Override public long epochMs() { return System.currentTimeMillis(); }
        }, bytes -> {
            MidiLink l = link;
            return l != null && config.bluetoothMidiEnabled() && l.sendMidi(bytes);
        }, this::transportFrame, this::holdAwake, echo);
        recorder = new BridgeRecorder(System::currentTimeMillis, this::transportFrame);
        core.services().provide(dev.daysidestation.dayside.core.spi.PianoTransport.class, new Transport());
        core.services().provide(PianoKioskTools.MidiTap.class, () -> {
            MidiLink current = link;
            return current != null && config.bluetoothMidiEnabled() ? current.midiInTapSnapshot() : null;
        });
        MidiConfig.declare(core.settings());
        // The piano's MIDI router, for the doctor's first two layers. Empty skips them.
        core.settings().declare("doctor.jamcorderUrl", SettingsRegistry.Type.STRING, "");
        // Off: the doctor still checks and logs, and fixes only when a person asks.
        core.settings().declare("doctor.autoFix", SettingsRegistry.Type.BOOLEAN, true);
        config = new MidiConfig(core.settings());
        core.settings().onChange(key -> {
            MidiLink l = link;
            if (!applying && l != null && key.startsWith("midi.") && !key.equals("midi.targetName")) l.reconnect();
        });
        core.services().provide(BluetoothRole.class, new MidiRole());
        // midi.enabled is the coexistence switch for the BLE-MIDI link: the connector reads
        // it at every scan and connect decision, and a change reconnects (above), so it is
        // applied the moment it changes. Off while piano-bridge still holds the link.
        dev.daysidestation.dayside.core.LiveSwitch.report(core, "midi.enabled", () -> link != null && config.bluetoothMidiEnabled());

        core.services().provide(dev.daysidestation.dayside.core.spi.PianoOutput.class, new dev.daysidestation.dayside.core.spi.PianoOutput() {
            @Override public boolean send(byte[] bytes, long delay) {
                MidiLink l = link;
                return l != null && config.bluetoothMidiEnabled() && l.scheduleMidi(bytes, delay);
            }
        });
        Router r = core.router();
        core.services().provide(RepairLeaseGate.class, lease::refusal);
        r.route("POST", "/connect", req -> {
            Router.Response busy = guarded(req, "/connect");
            if (busy != null) return busy;
            BleMidiConnector b = ble();
            if (b == null) return Replies.json(Replies.err("no_connector"));
            b.connectNow();
            return Replies.json(Replies.ok().put("action", "connect"));
        });
        r.route("POST", "/forget", req -> {
            Router.Response busy = guarded(req, "/forget");
            if (busy != null) return busy;
            BleMidiConnector b = ble();
            if (b == null) return Replies.json(Replies.err("no_connector"));
            b.forget();
            return Replies.json(Replies.ok().put("action", "forget"));
        });
        r.route("POST", "/scan", req -> {
            BleMidiConnector b = ble();
            if (b == null) return Replies.json(Replies.err("no_connector"));
            return Replies.json(Replies.ok().put("devices", b.scanForDevices(Replies.intParam(req, "ms", 4000))));
        });
        r.route("POST", "/midi/gatt", req -> {
            String hex = Replies.strParam(req, "write", null);
            // A read-only check is free to anyone; a refresh or a write changes the link.
            if (hex != null || Replies.intParam(req, "refresh", 0) == 1) {
                Router.Response busy = guarded(req, "/midi/gatt");
                if (busy != null) return busy;
            }
            BleMidiConnector b = ble();
            if (b == null) return Replies.json(Replies.err("no_connector"));
            byte[] write = null;
            if (hex != null) {
                try { write = MidiWire.parseHexBytes(hex); }
                catch (IllegalArgumentException e) { return Router.Response.json(400, Replies.err("write must be hex bytes")); }
            }
            return Replies.json(b.gattProbe(Replies.intParam(req, "refresh", 0) == 1, Replies.intParam(req, "mtu", 0), write));
        });
        r.route("GET", "/midi/tap", req -> {
            MidiLink l = link;
            return Replies.json(l == null ? Replies.err("not_ready") : Replies.ok().put("tap", l.midiInTapSnapshot()));
        });
        Router.Handler send = this::midiSend;
        r.route("GET", "/midi/send", send);
        r.route("POST", "/midi/send", send);
        r.route("GET", "/doctor", req -> {
            PianoDoctor d = doctor;
            return Replies.json(d == null ? Replies.err("not_ready") : d.snapshot());
        });
        r.route("POST", "/doctor/check", req -> {
            PianoDoctor d = doctor;
            if (d == null) return Replies.json(Replies.err("not_ready"));
            Diag.log(TAG, "/doctor/check from " + req.remote);
            onDoctor(() -> d.check("route"), CHECK_WAIT_MS);
            return Replies.json(d.snapshot());
        });
        r.route("POST", "/doctor/fix", req -> {
            PianoDoctor d = doctor;
            if (d == null) return Replies.json(Replies.err("not_ready"));
            String from = Replies.strParam(req, "from", null);
            if (from != null && !FixLadder.RUNGS.contains(from)) return Router.Response.json(400, Replies.err("from must be one of " + FixLadder.RUNGS));
            String ownerAsked = Replies.strParam(req, "owner", null);
            if (ownerAsked != null && !RepairLease.validOwner(ownerAsked)) return Router.Response.json(400, Replies.err("owner must be one of " + RepairLease.OWNERS));
            boolean confirm = Replies.intParam(req, "confirm", 0) == 1;
            if (FixLadder.needsConfirm(from) && !confirm)
                return Router.Response.json(400, new JSONObject().put("ok", false).put("code", "confirm_required"));
            Diag.log(TAG, "/doctor/fix from " + req.remote + (from == null ? "" : " from=" + from));
            // Take the lease before queueing, so an automatic run ahead of this one sees it go and backs off.
            RepairLease.Taken taken = d.acquire("route", ownerAsked);
            if (!taken.ok) return Router.Response.json(409, busyBody(taken.lease));
            JSONObject result = onDoctor(() -> d.fix(from, "route", ownerAsked, confirm), FIX_WAIT_MS);
            return "busy".equals(result.optString("code")) ? Router.Response.json(409, result) : Replies.json(result);
        });
        r.route("POST", "/doctor/lease", req -> {
            String owner = Replies.strParam(req, "owner", null);
            if (!RepairLease.validOwner(owner)) return Router.Response.json(400, Replies.err("owner must be one of " + RepairLease.OWNERS));
            long ttl = Replies.intParam(req, "ttlMs", (int) RepairLease.TTL_DEFAULT_MS);
            RepairLease.Taken t = lease.take(owner, ttl, Replies.strParam(req, "rung", null));
            if (!t.ok) return Router.Response.json(409, busyBody(t.lease));
            JSONObject o = Replies.ok().put("lease", t.lease.toJson());
            if (t.preempted != null) o.put("preempted", t.preempted);
            return Replies.json(o);
        });
        r.route("POST", "/doctor/lease/release", req -> {
            String owner = Replies.strParam(req, "owner", null);
            if (!RepairLease.validOwner(owner)) return Router.Response.json(400, Replies.err("owner must be one of " + RepairLease.OWNERS));
            return Replies.json(Replies.ok().put("released", lease.release(owner)));
        });
        r.route("GET", "/loopback", req -> {
            Loopback lb = loopback();
            return Replies.json(lb == null ? Replies.err("loopback not started") : Replies.ok().put("loopback", lb.snapshot()));
        });
        r.route("POST", "/loopback", req -> {
            Loopback lb = loopback();
            return Replies.json(lb == null ? Replies.err("loopback not started") : lb.probeAndWait());
        });
        r.route("POST", "/tone", this::tone);

        // Browser to instrument. The WebView is denied Web MIDI SysEx, so effects can only
        // reach the piano through here. Accepts {hex:"F0 …"} or {bytes:[240,65,…]}.
        core.socket().on("midi.raw", (msg, reply) -> {
            byte[] raw = null;
            String hex = msg.optString("hex", null);
            if (hex != null && !hex.isEmpty()) {
                try { raw = MidiWire.parseHexBytes(hex); }
                catch (IllegalArgumentException e) { reply.error("bad_hex", e.getMessage()); return; }
            } else {
                JSONArray arr = msg.optJSONArray("bytes");
                if (arr != null) {
                    raw = new byte[arr.length()];
                    for (int i = 0; i < arr.length(); i++) raw[i] = (byte) arr.optInt(i, 0);
                }
            }
            if (raw == null || raw.length == 0) { reply.error("no_bytes", "midi.raw needs hex or bytes"); return; }
            MidiLink l = link;
            int reps = Math.max(1, Math.min(10, msg.optInt("repeat", 1)));
            boolean okAll = l != null;
            for (int i = 0; l != null && i < reps; i++) {
                if (i > 0) { try { Thread.sleep(30L); } catch (InterruptedException ignored) { } }
                okAll &= l.sendMidi(raw);
            }
            if (!okAll) reply.error("write_failed", "MIDI write path not open");
        });

        StatusBoard board = core.status();
        board.add(StatusBoard.Surface.FRAME, name(), o -> {
            MidiLink l = link;
            o.put("midiInOpen", l != null && l.isMidiPortOpen());
            o.put("midiWriteOpen", l != null && l.isMidiWriteOpen());
            Loopback lb = loopback();
            if (lb != null) o.put("outVerified", lb.snapshot().optBoolean("outVerified"));
        });
        board.add(StatusBoard.Surface.STATUS, name(), o -> {
            MidiLink l = link;
            BleMidiConnector b = ble();
            o.put("ble", b != null ? b.status() : JSONObject.NULL);
            Loopback lb = loopback();
            if (lb != null) o.put("outVerified", lb.snapshot().optBoolean("outVerified"));
            // "BLE CONNECTED" says nothing about whether we can send.
            String werr = l == null ? null : l.getMidiWriteLastError();
            o.put("midiWrite", new JSONObject()
                    .put("open", l != null && l.isMidiWriteOpen())
                    .put("lastError", werr == null ? JSONObject.NULL : werr));
        });
        board.add(StatusBoard.Surface.HEARTBEAT, name(), o -> {
            MidiLink l = link;
            BleMidiConnector b = ble();
            JSONObject st = b == null ? null : b.status();
            String bleState = st == null ? "none" : st.optString("state", "?");
            o.put("ble", bleState);
            o.put("bleUptimeS", st == null ? 0 : st.optLong("connectedSeconds", 0));
            o.put("bleReconnects", st == null ? 0 : st.optInt("reconnects", 0));
            JSONObject fast = st == null ? null : st.optJSONObject("fastLink");
            if (fast != null) o.put("fastLink", fast);
            o.put("midiWriteOpen", l != null && l.isMidiWriteOpen());
            o.put("midiInOpen", l != null && l.isMidiPortOpen());
            boolean outVerified = false;
            Loopback lb = loopback();
            if (lb != null) {
                JSONObject s = lb.snapshot();
                outVerified = s.optBoolean("outVerified");
                o.put("outVerified", outVerified);
                o.put("loopRttMs", s.optLong("lastRttMs", -1));
                o.put("loopMisses", s.optInt("consecutiveMisses"));
            }
            o.put("linkVerdict", !"CONNECTED".equals(bleState) ? "DOWN" : (outVerified ? "VERIFIED" : "ZOMBIE"));
        });
        board.add(StatusBoard.Surface.DIAGNOSTICS, name(), o -> {
            MidiLink l = link;
            BleMidiConnector b = ble();
            o.put("midiIn", l != null ? l.midiInStatus() : JSONObject.NULL);
            o.put("ble", b != null ? b.status() : JSONObject.NULL);
        });
        // Timing over the last minute: how late this process fired the page's scheduled notes,
        // and how long the piano took to echo notes back (the whole OUT+IN round trip).
        board.add(StatusBoard.Surface.HEARTBEAT, "timing", o -> {
            o.put("outLate", outLate.snapshot());
            o.put("echoRtt", echoRtt.snapshot());
            o.put("echoesDropped", echo.dropped());
            o.put("seqState", seq.state().name().toLowerCase(java.util.Locale.ROOT));
        });
        board.add(StatusBoard.Surface.STATUS, "timing", o -> {
            o.put("outLate", outLate.snapshot());
            o.put("echoRtt", echoRtt.snapshot());
            o.put("seq", seq.status());
            o.put("recorder", recorder.status());
        });
        board.add(StatusBoard.Surface.HEARTBEAT, "doctor", o -> {
            PianoDoctor d = doctor;
            DoctorCheck c = d == null ? null : d.latest();
            o.put("doctorVerdict", c == null ? JSONObject.NULL : c.verdict);
        });
        core.services().provide(PianoKioskTools.MidiLoopback.class, new PianoKioskTools.MidiLoopback() {
            @Override public JSONObject snapshot() {
                Loopback lb = loopback();
                if (lb == null) return null;
                JSONObject s = lb.snapshot();
                try { return new JSONObject().put("outVerified", s.optBoolean("outVerified"))
                        .put("lastEchoAgoMs", s.optLong("lastEchoAgoMs", -1)).put("rttMs", s.optLong("lastRttMs", -1)); }
                catch (org.json.JSONException e) { return null; }
            }
            @Override public boolean probe() {
                final Loopback lb = loopback();
                if (lb == null || !pageProbe.compareAndSet(false, true)) return false;
                try {
                    Thread t = new Thread(() -> {
                        try { lb.probeAndWait(); } catch (Throwable e) { Diag.log(TAG, "page probe failed: " + e); }
                        finally { pageProbe.set(false); }
                    }, "PianoBridge-page-probe");
                    t.setDaemon(true);
                    t.start();
                    return true;
                } catch (Throwable e) {
                    pageProbe.set(false);
                    return false;
                }
            }
        });
        core.services().provide(PianoDoctorAccess.class, new PianoDoctorAccess() {
            @Override public JSONObject summary() { PianoDoctor d = doctor; return d == null ? null : d.summary(); }
            @Override public boolean requestCheck(String source) {
                return request(d -> pageCheck(d, source, (ms, job) -> confirmLater(d, ms, job)));
            }
            @Override public boolean requestFix(String source, String from, boolean confirm) {
                PianoDoctor d = doctor;
                if (d == null || (from != null && !FixLadder.RUNGS.contains(from)) || (FixLadder.needsConfirm(from) && !confirm)) return false;
                // A person's press: take the lease first (pre-empting an automatic owner), then queue the run.
                if (doctorBusy.get() || !d.acquire(source, null).ok) return false;
                boolean queued = request(doc -> doc.fix(from, source, null, confirm));
                if (!queued) lease.release(PianoDoctor.ownerFor(source, null));
                return queued;
            }
            @Override public void maintenance(String event, JSONObject detail) {
                PianoDoctor d = doctor;
                if (d != null) d.maintenance(event, detail);
            }
        });
    }

    /** The 409 body for a lease held by someone else. */
    private static JSONObject busyBody(RepairLease.Held held) throws org.json.JSONException {
        return new JSONObject().put("ok", false).put("code", "busy").put("lease", held.toJson());
    }

    /**
     * A guarded route: null when it may run, else the 409. {@code lease=<owner>} acts
     * under that owner's lease; {@code force=1} overrides another's (logged).
     */
    private Router.Response guarded(Router.Request req, String route) {
        JSONObject refusal = lease.refusal(Replies.strParam(req, "lease", null), Replies.intParam(req, "force", 0) == 1, route);
        return refusal == null ? null : Router.Response.json(409, refusal);
    }

    /** GET|POST /midi/send?hex=F0 41 … F7[&repeat=3][&inMs=120]. hex may also be the POST body. */
    private Router.Response midiSend(Router.Request req) throws Exception {
        String hex = Replies.strParam(req, "hex", null);
        if (hex == null) hex = Replies.strParam(req, "bytes", null);   // alias
        if (hex == null && req.body != null) hex = req.body;
        if (hex == null || hex.trim().isEmpty()) return Replies.json(Replies.err("missing hex"));
        byte[] bytes;
        try { bytes = MidiWire.parseHexBytes(hex); }
        catch (IllegalArgumentException e) { return Replies.json(Replies.err(e.getMessage())); }
        if (bytes.length == 0) return Replies.json(Replies.err("no bytes"));
        MidiLink l = link;
        if (l == null) return Replies.json(Replies.err("not_ready"));
        // The instrument has no read-back and the MIDI router can drop a SysEx, so repeats
        // are the documented mitigation, spaced by more than one BLE connection interval.
        int repeat = Math.max(1, Math.min(10, Replies.intParam(req, "repeat", 1)));
        // inMs: send this many ms from now on the bridge's own clock. The page schedules
        // ahead and the bridge's timer fires on time however busy the WebView is.
        long inMs = Math.max(0, Math.min(30_000, Replies.intParam(req, "inMs", 0)));
        int sent = 0;
        if (inMs > 0) {
            if (l.scheduleMidi(bytes, inMs)) sent = repeat = 1;
        } else {
            for (int i = 0; i < repeat; i++) {
                if (i > 0) { try { Thread.sleep(30L); } catch (InterruptedException ignored) { } }
                if (l.sendMidi(bytes)) sent++;
            }
            Diag.log(TAG, "/midi/send " + req.remote + " bytes=" + bytes.length + " repeat=" + repeat + " sent=" + sent);
        }
        JSONObject o = Replies.ok();
        if (inMs > 0) o.put("inMs", inMs);
        o.put("bytes", bytes.length);
        o.put("repeat", repeat);
        o.put("sent", sent);
        o.put("writeOpen", l.isMidiWriteOpen());
        // Not a delivery claim: send() is fire-and-forget.
        o.put("note", "handed to the port; confirm delivery via JamCorder ble.in");
        return Replies.json(o);
    }

    /** POST /tone[?note=60][&velocity=127][&ms=700]: volume up, one note, then an echo probe. */
    private Router.Response tone(Router.Request req) throws Exception {
        MidiLink l = link;
        if (l == null) return Replies.json(Replies.err("not_ready"));
        int note = Math.max(0, Math.min(127, Replies.intParam(req, "note", 60)));
        int vel = Math.max(1, Math.min(127, Replies.intParam(req, "velocity", 127)));
        int ms = Math.max(50, Math.min(5000, Replies.intParam(req, "ms", 700)));
        boolean vOk = l.sendMidi(new byte[] { (byte) 0xB0, 0x07, 0x7F });
        if (!vOk) {
            // No write port: nothing to play and nothing to verify.
            Diag.log(TAG, "/tone " + req.remote + " refused: write port closed");
            return Replies.json(Replies.err(Loopback.REASON_WRITE_PORT_CLOSED)
                    .put("note", note).put("velocity", vel).put("ms", ms).put("sent", false).put("echoed", false));
        }
        boolean onOk = l.sendMidi(new byte[] { (byte) 0x90, (byte) note, (byte) vel });
        try { Thread.sleep(ms); } catch (InterruptedException ignored) { }
        boolean offOk = l.sendMidi(new byte[] { (byte) 0x80, (byte) note, 0 });
        Diag.log(TAG, "/tone " + req.remote + " note=" + note + " vel=" + vel + " ms=" + ms + " sent=" + (vOk && onOk && offOk));
        JSONObject o = Replies.ok().put("note", note).put("velocity", vel).put("ms", ms).put("sent", vOk && onOk && offOk);
        Loopback lb = l.getLoopback();
        if (lb != null) {
            JSONObject probe = lb.probeAndWait();
            o.put("delivery", probe.optBoolean("echoed")
                    ? "VERIFIED - piano echoed a follow-up probe in " + probe.optLong("rttMs") + "ms"
                    : "UNVERIFIED - no echo; the tone may not have reached the piano");
            o.put("echoed", probe.optBoolean("echoed"));
        }
        o.put("audibility", "delivery is proven by the echo; SOUND still depends on the piano's own volume/headphones");
        return Replies.json(o);
    }

    @Override public void start() {
        Context ctx = (Context) core.shell().context();
        // JVM tests boot every capability with no Android context: there is no MIDI service to ask.
        if (ctx == null) return;
        MidiLink l = new MidiLink(ctx, config, core.notes(), core.socket());
        l.attach(echo, recorder, outLate);
        l.start();
        link = l;
        try {
            android.os.PowerManager pm = ctx.getSystemService(android.os.PowerManager.class);
            if (pm != null) {
                android.os.PowerManager.WakeLock lock = pm.newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK, "dayside:piano-seq");
                lock.setReferenceCounted(false);
                playLock = lock;
            }
        } catch (Throwable e) { Diag.log(TAG, "no wake lock for playback: " + e); }
        // Audio priority: the playing thread's lateness is the audible part of this design.
        seq.start(() -> android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_URGENT_AUDIO));
        DoctorEnv env = new DoctorEnv(ctx, core, config, () -> link);
        PianoDoctor d = new PianoDoctor(env, LogEvents::emit, lease);
        ScheduledExecutorService t = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread th = new Thread(r, "PianoBridge-doctor");
            th.setDaemon(true);
            return th;
        });
        doctorEnv = env;
        doctor = d;
        doctorThread = t;
        t.execute(d::started);
        scheduleTick(t, d, FIRST_CHECK_MS);
    }

    /** The background loop: one tick, then the next when the tick says. Idle while the MIDI switch is off. */
    private void scheduleTick(ScheduledExecutorService t, PianoDoctor d, long delayMs) {
        try {
            t.schedule(() -> {
                long next = PianoDoctor.INTERVAL_MS;
                try {
                    if (config.bluetoothMidiEnabled() && link != null) next = d.tick();
                    else d.paused();   // a suspicion does not outlive the switch; the next start has grace
                }
                catch (Throwable e) { Diag.log(TAG, "doctor tick failed: " + e); }
                if (doctor == d) scheduleTick(t, d, next);
            }, delayMs, TimeUnit.MILLISECONDS);
        } catch (RejectedExecutionException stopped) { }
    }

    /** Runs a job once, later. The doctor thread in the app; a recorder in the tests. */
    interface Later { void after(long ms, Runnable job); }

    /**
     * A check the page asked for (a test note's re-check). A failure it sees is a suspicion,
     * and only the check that raised it schedules the confirming check: exactly one,
     * {@link PianoDoctor#CONFIRM_MS} later. A second tap inside the same blip schedules nothing.
     */
    static void pageCheck(PianoDoctor d, String source, Later later) {
        DoctorCheck c = d.check(source);
        if (d.suspectRaisedBy(c)) later.after(PianoDoctor.CONFIRM_MS, d::confirmSuspect);
    }

    /** One job on the doctor thread after {@code ms}, while this doctor still runs. Not a second tick loop. */
    private void confirmLater(PianoDoctor d, long ms, Runnable job) {
        ScheduledExecutorService t = doctorThread;
        if (t == null) return;
        try {
            t.schedule(() -> {
                try { if (doctor == d && config.bluetoothMidiEnabled() && link != null) job.run(); }
                catch (Throwable e) { Diag.log(TAG, "doctor confirm failed: " + e); }
            }, ms, TimeUnit.MILLISECONDS);
        } catch (RejectedExecutionException stopped) { }
    }

    /** Run on the doctor thread and wait for the answer. */
    private <T> T onDoctor(java.util.concurrent.Callable<T> job, long waitMs) throws Exception {
        ScheduledExecutorService t = doctorThread;
        if (t == null) throw new IllegalStateException("not_ready");
        return t.submit(job).get(waitMs, TimeUnit.MILLISECONDS);
    }

    /** A page request: queued on the doctor thread unless one is already waiting there. */
    private boolean request(java.util.function.Consumer<PianoDoctor> job) {
        PianoDoctor d = doctor;
        ScheduledExecutorService t = doctorThread;
        if (d == null || t == null || !config.bluetoothMidiEnabled() || !doctorBusy.compareAndSet(false, true)) return false;
        try {
            t.execute(() -> {
                try { job.accept(d); }
                catch (Throwable e) { Diag.log(TAG, "doctor request failed: " + e); }
                finally { doctorBusy.set(false); }
            });
            return true;
        } catch (RejectedExecutionException stopped) {
            doctorBusy.set(false);
            return false;
        }
    }

    /** Test seam: a link with no Android behind it. */
    void useLinkForTest(MidiLink l) { l.attach(echo, recorder, outLate); link = l; }

    /** Test seam: the sequencer, to drive with step() instead of its thread. */
    Sequencer sequencerForTest() { return seq; }

    /** Every transport frame goes to the page; a play's summary also goes to the log store. */
    private void transportFrame(JSONObject frame) {
        for (dev.daysidestation.dayside.core.spi.PianoTransport.Listener l : transportListeners) {
            try { l.frame(frame); } catch (Throwable ignored) { }
        }
        if ("seq.ended".equals(frame.optString("type"))) {
            try { LogEvents.emit("piano.seq.summary", "info", frame); } catch (Throwable ignored) { }
        }
    }

    /** A partial wake lock while the sequencer plays, so a dark screen cannot slow its clock. */
    private void holdAwake(boolean on) {
        android.os.PowerManager.WakeLock lock = playLock;
        if (lock == null) return;
        try {
            if (on) lock.acquire(60 * 60_000L);   // bounded: a lost release cannot hold the CPU forever
            else if (lock.isHeld()) lock.release();
        } catch (Throwable ignored) { }
    }

    /** The page's door to the sequencer and the recorder. */
    private final class Transport implements dev.daysidestation.dayside.core.spi.PianoTransport {
        @Override public JSONObject call(String owner, String method, JSONObject arg) {
            JSONObject a = arg == null ? new JSONObject() : arg;
            try {
                switch (method == null ? "" : method) {
                    case "seq.load": {
                        JSONArray rows = a.optJSONArray("rows");
                        return seq.load(owner, a.optString("id", null), a.optInt("part", 0), a.optInt("parts", 1),
                                rows == null ? new JSONArray() : rows, a.optBoolean("open", false));
                    }
                    case "seq.queue": {
                        JSONArray rows = a.optJSONArray("rows");
                        return seq.queue(owner, a.optString("id", null), rows == null ? new JSONArray() : rows, a.optBoolean("end", false));
                    }
                    case "seq.trim": return seq.trim(owner, a.getDouble("fromMs"));
                    case "seq.play":
                        return seq.play(owner, a.has("fromMs") ? a.getDouble("fromMs") : null,
                                a.has("speed") ? a.getDouble("speed") : null);
                    case "seq.pause": return seq.pause(owner, pitches(a.optJSONArray("keep")));
                    case "seq.seek": return seq.seek(owner, a.getDouble("ms"));
                    case "seq.speed": return seq.setSpeed(owner, a.getDouble("speed"));
                    case "seq.stop": return seq.stop(owner, pitches(a.optJSONArray("keep")));
                    case "seq.status": return seq.status();
                    case "rec.start": return recorder.start(owner);
                    case "rec.stop": return recorder.stop(owner);
                    case "rec.status": return recorder.status();
                    default: return Replies.err("unknown method " + method);
                }
            } catch (Exception e) {
                return Replies.err(method + ": " + e.getMessage());
            }
        }

        /** A JSON array of MIDI pitches, or null. Anything that is not 0..127 is ignored. */
        private int[] pitches(JSONArray a) {
            if (a == null) return null;
            int[] out = new int[a.length()];
            for (int i = 0; i < a.length(); i++) out[i] = a.optInt(i, -1);
            return out;
        }

        @Override public void release(String owner) {
            seq.release(owner);
            recorder.release(owner);
        }

        @Override public void listen(Listener l) { if (l != null) transportListeners.add(l); }

        @Override public void unlisten(Listener l) { transportListeners.remove(l); }
    }

    @Override public void stop() {
        DoctorEnv env = doctorEnv;
        ScheduledExecutorService t = doctorThread;
        doctor = null;
        doctorEnv = null;
        doctorThread = null;
        if (env != null) env.stop();
        if (t != null) {
            t.shutdownNow();
            try { t.awaitTermination(2, TimeUnit.SECONDS); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        }
        seq.close();
        holdAwake(false);
        MidiLink l = link;
        link = null;
        if (l != null) l.stop();
    }

    /** The instrument link, as bluetooth-controls sees it. */
    private final class MidiRole implements BluetoothRole {
        @Override public String profile() { return "midi"; }
        @Override public String address() { return config.targetMac(); }
        @Override public String name() { return config.targetName(); }
        @Override public boolean enabled() { return config.bluetoothMidiEnabled(); }
        @Override public boolean present() { return ble() != null; }
        @Override public String connectedAddress() {
            BleMidiConnector b = ble();
            JSONObject st = b == null ? null : b.status();
            return st != null && "CONNECTED".equals(st.optString("state")) ? st.optString("connectedMac", "") : "";
        }
        @Override public boolean connectedTo(String address) {
            String now = connectedAddress();
            return !now.isEmpty() && now.equalsIgnoreCase(address);
        }
        @Override public void nudge() { BleMidiConnector b = ble(); if (b != null) b.connectNow(); }
        @Override public void assign(String address, String name) {
            applying = true;
            try {
                // One write: a failure leaves the old instrument assigned, not half of a new one.
                java.util.Map<String, Object> values = new java.util.LinkedHashMap<>();
                values.put("midi.targetMac", address);
                values.put("midi.targetName", name);
                values.put("midi.enabled", true);
                core.settings().setAll(values);
            } finally { applying = false; }
            MidiLink l = link;
            if (l != null) l.reconnect();
        }
        @Override public void rename(String name) { core.settings().set("midi.targetName", name); }
        @Override public void disable() { core.settings().set("midi.enabled", false); }
        @Override public boolean pauseDiscovery() { BleMidiConnector b = ble(); return b == null || b.pauseDiscoveryForPairing(); }
        @Override public void resumeDiscovery() { BleMidiConnector b = ble(); if (b != null) b.resumeDiscoveryAfterPairing(); }
    }
}
