package dev.daysidestation.dayside.cap.midibridge;

import dev.daysidestation.dayside.core.spi.PianoPageWitness;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.security.SecureRandom;
import java.util.Locale;

/**
 * The piano doctor: finds which layer between the piano and the page has failed,
 * applies the fix for that layer only, and logs each incident from the first failed
 * check to the one that passes again.
 *
 * Why per layer: the old reset judged every step by the echo probe alone. When the
 * piano had dropped off the router's USB port the probe died at the router, the
 * reset concluded Bluetooth was broken, and it bounced the one layer that worked.
 * Here a piano off USB is a verdict of its own, and nothing automatic touches it.
 *
 * Not thread-safe by design: the capability runs every check and fix on one thread.
 * {@link #summary}, {@link #snapshot} and {@link #maintenance} may be called from any
 * thread; they only read what the doctor thread publishes.
 */
final class PianoDoctor {
    /** Everything the doctor reads or does on the device. The JVM tests supply a fake. */
    interface Env {
        long now();
        /** Time since the tablet booted. */
        long uptimeMs();
        /** The router's base URL, or "" when none is set. */
        String jamcorderUrl();
        Jamcorder.State jamcorder(String url);
        /** Does the router's host answer ping? Asked only when its API does not. Null when it cannot be told. */
        default Boolean jamcorderPings(String url) { return null; }
        boolean bleConnected();
        /** Has the thread that runs the link stopped running its jobs? */
        default boolean connectorStuck() { return false; }
        int bleReconnects();
        long bleUptimeS();
        /**
         * MIDI bytes received since the link started, counting up, not counting the echoes of
         * the tablet's own sends (the doctor's probe, the page's setup): an echo lands after a
         * check has read the count, so counting it would show an idle check as someone
         * playing, and hide a piano gone silent.
         */
        long bytesIn();
        /**
         * Every MIDI byte received since the link started, probe echoes included. Only for
         * "has the piano answered anything": an echo after a repair is the link working.
         */
        long allBytesIn();
        /** One echo probe: ok, timeout or not-sent. */
        String echo();
        /** The piano page, or null when the kiosk has none. */
        PianoPageWitness.State page();
        Integer wifiRssi();
        String thermal();
        /** Is the tablet bonded to the router? Null when unknown. */
        Boolean targetBonded();
        /** Apply one Bluetooth rung: L1, L1b, L2, L3 or L4. */
        void applyRung(String rung) throws Exception;
        /**
         * After L4: is the speaker's bond gone, so it must be paired again? Null when
         * unknown or when no speaker is set. L4 does not pair the speaker itself.
         */
        default Boolean speakerNeedsPairing() { return null; }
        /** Restart the tablet in a moment. False when this app may not. */
        default boolean restartTablet() { return false; }
        boolean resubscribePage();
        boolean reloadPage();
        void sleep(long ms) throws InterruptedException;
        boolean stopped();
        boolean autoFix();
    }

    interface Sink { void emit(String msg, String level, JSONObject data); }

    static final long INTERVAL_MS = 60_000L; // the backend power drill's off time (POWER_DRILL_OFF_MS) must outlast this
    /** While the piano or the router is away, how often the router is asked whether it is back. */
    static final long FAST_MS = 5_000L;
    /** Fast polling lasts this long into an incident; a piano switched off for the night then waits for the minute. */
    static final long FAST_WINDOW_MS = 30 * 60_000L;
    /** An unchanged verdict is logged at most this often. A change is logged at once. */
    static final long LOG_EVERY_MS = 10 * 60_000L;
    /** A tablet that has been up less than this when the doctor starts was just rebooted. */
    static final long REBOOT_WINDOW_MS = 10 * 60_000L;
    /** Automatic fixes in one incident: the first at once, then after these waits, the last repeating. */
    static final long[] AUTO_BACKOFF_MS = { 10 * 60_000L, 30 * 60_000L, 60 * 60_000L, 2 * 60 * 60_000L, 4 * 60 * 60_000L };
    /** Checks in a row with the same failing verdict before an automatic fix: a blip is not an incident to fix. */
    static final int AUTO_AFTER_CHECKS = 2;
    /** After a failed probe, the wait before the router's USB counters are read again. */
    static final long SILENCE_SETTLE_MS = 1_500L;
    /**
     * After the piano (or the router) comes back from away, how long a failed probe is read as
     * "still booting" rather than a fault. The first inbound MIDI byte ends it early.
     * Measured 2026-12-14 over seven days of power-ons: the first real MIDI arrived 7 to 39 s
     * after the doctor saw the piano back on USB; 39 s x 1.5, rounded up.
     */
    static final long BOOT_GRACE_MS = 60_000L;
    /** A failed probe is checked again this soon; only a second failure is a fault. */
    static final long CONFIRM_MS = 5_000L;
    /** What a person's Fix answers while the piano is still starting up. */
    static final String STARTING_ADVICE = "The piano is still starting up. Try again in a moment.";
    static final long PAGE_RESUBSCRIBE_SETTLE_MS = 5_000L;
    static final long PAGE_RELOAD_SETTLE_MS = 20_000L;

    /** How long one rung of a run holds the repair lease before it must be extended. */
    static final long LEASE_TTL_MS = 5 * 60_000L;

    static final String RUNG_PAGE_RESUBSCRIBE = "page-resubscribe";
    static final String RUNG_PAGE_RELOAD = "page-reload";
    static final String RUNG_TABLET_RESTART = "tablet-restart";
    /** No unattended restart sooner than this after the last: if one did not help, another will not, and it must not loop. */
    static final long RESTART_MIN_UPTIME_MS = 30 * 60_000L;
    static final String RESTARTING_ADVICE = "The tablet is restarting. This can take up to 6 minutes.";
    static final String RESTART_BY_HAND_ADVICE = "Hold the tablet's power button and choose Restart.";

    /** One stretch of checks that do not pass. */
    static final class Incident {
        final String id;
        final String verdict;
        final long openedAt;
        volatile String lastVerdict;
        volatile int fixAttempts;
        volatile int autoFixes;
        volatile long nextAutoFixAt;
        volatile int presses;
        volatile String manual;

        Incident(String id, String verdict, long openedAt) {
            this.id = id;
            this.verdict = verdict;
            this.lastVerdict = verdict;
            this.openedAt = openedAt;
        }
    }

    private final Env env;
    private final Sink sink;
    private final RepairLease lease;
    private final SecureRandom random = new SecureRandom();

    private volatile DoctorCheck latest;
    private volatile Incident incident;
    /** The rung being applied, "check" before the first one, or null when no fix runs. */
    private volatile String fixing;
    private volatile JSONObject lastFix;

    private String lastLoggedVerdict;
    private long lastLoggedAt;
    private long lastBytesIn = -1;
    private Boolean lastPianoOnUsb;
    private long pianoOffSince;
    private long lastJamcorderUptimeS = -1;
    private Boolean lastBonded;
    private String runVerdict;
    private int runLength;
    private long lastFullAt;
    /** All MIDI bytes (echoes included) counted at the end of the last full check, after its probe's echo. */
    private long bytesAfterProbe = -1;
    /** The raw verdict of the last check, to see something come back from away. */
    private String lastRawVerdict;
    /** When the piano or the router came back from away (monotonic), and whether its boot grace runs. */
    private long backAt;
    private boolean inGrace;
    /** The MIDI switch was off since the last check: the next check starts a boot grace. */
    private boolean resumed;
    /** When the current run of failing raw verdicts began (monotonic); -1 while checks pass. */
    private long failingSince = -1;
    /** The last verdict that was a judgement, not {@code checking}. */
    private String lastJudgedVerdict;
    private long bytesAtBack;
    /** When the router's API stopped answering with the link down (monotonic); -1 while it is not away. */
    private volatile long boxAwaySince = -1;
    /** A failed probe not yet confirmed, and when it was seen (monotonic); null when none. */
    private String suspectVerdict;
    private long suspectSince;
    /** The check that raised the suspicion. */
    private DoctorCheck suspectCheck;

    PianoDoctor(Env env, Sink sink) {
        this(env, sink, new RepairLease(env::now, sink));
    }

    /** @param lease the tablet's repair lease, shared with the routes that guard on it. */
    PianoDoctor(Env env, Sink sink, RepairLease lease) {
        this.env = env;
        this.sink = sink;
        this.lease = lease;
    }

    RepairLease lease() { return lease; }

    /** Once, when the doctor starts: a tablet that just booted is a thing a person or the OS did. */
    void started() {
        long up = env.uptimeMs();
        try {
            if (up >= 0 && up < REBOOT_WINDOW_MS) manual("tablet reboot", data().put("tabletUptimeMs", up));
        } catch (JSONException e) { throw new IllegalStateException(e); }
    }

    // ── checks ──────────────────────────────────────────────────────────────

    /** Read every layer, settle the verdict, and keep the incident and the log in step. */
    DoctorCheck check(String source) { return check(source, false); }

    /**
     * @param asked a person's Fix is asking: the check reports what it reads (after the boot
     *     grace for a page Fix) rather than holding a single failure as a suspicion.
     */
    private DoctorCheck check(String source, boolean asked) {
        DoctorCheck c = new DoctorCheck();
        c.atMs = env.now();
        long mono = env.uptimeMs();
        c.source = source;
        String url = env.jamcorderUrl();
        Jamcorder.State s = null;
        if (url != null && !url.isEmpty()) {
            s = env.jamcorder(url);
            c.jamcorderUp = s.reachable;
            if (s.reachable) {
                c.pianoOnUsb = s.pianoOnUsb;
                c.jamcorderSeesTablet = s.bleClients > 0;
                c.jamcorderClients = s.bleClientsTotal;
                c.jamcorderSubscribed = s.bleClients;
                c.jamcorderMtu = s.bleMtu;
                c.jamcorderUptimeS = s.uptimeS;
                c.usbInBefore = s.usbIn;
                c.usbOutBefore = s.usbOut;
                c.usbInAfter = s.usbIn;
                c.usbOutAfter = s.usbOut;
            } else c.jamcorderPings = env.jamcorderPings(url);
        }
        c.tabletBonded = env.targetBonded();
        c.bleConnected = env.bleConnected();
        c.connectorStuck = env.connectorStuck();
        c.bleReconnects = env.bleReconnects();
        c.bleUptimeS = env.bleUptimeS();
        // Read before this check's probe. Echoes (this probe's, or a late one) never count: bytesIn() leaves them out.
        long bytes = env.bytesIn();
        c.bytesInSinceLast = lastBytesIn < 0 || bytes < lastBytesIn ? 0 : bytes - lastBytesIn;
        lastBytesIn = bytes;
        c.echo = env.echo();
        if (s != null && s.reachable && s.pianoOnUsb && !DoctorCheck.ECHO_OK.equals(c.echo)) readSilence(c, url, s);
        PianoPageWitness.State page = env.page();
        if (page != null && page.visible) {
            c.pageVisible = true;
            c.pageSubscribed = page.subscribed;
            c.pageLastFrameAgoMs = page.lastTakenAgoMs;
        }
        c.wifiRssi = env.wifiRssi();
        c.thermal = env.thermal();
        c.rawVerdict = DoctorCheck.verdictOf(c);
        c.verdict = judge(c, bytes, mono, asked);
        lastFullAt = c.atMs;
        bytesAfterProbe = env.allBytesIn();
        try { observe(c); } catch (JSONException e) { throw new IllegalStateException(e); }
        latest = c;
        return c;
    }

    /**
     * What to publish for a raw verdict. A failed probe is not a fault until it is confirmed:
     * <ul>
     * <li>Boot grace: for {@link #BOOT_GRACE_MS} after the piano or the router comes back from
     *     away, a failure reads {@link DoctorCheck#CHECKING}, unless MIDI arrives first (then
     *     the piano has booted and is judged as usual). Applies to the timer and to the page.</li>
     * <li>Confirmation: a failure seen by the timer, by an evidence check or by the page (a
     *     test note asks for one) is a suspicion ({@code checking}); only the next failing check
     *     publishes its own verdict. Such a check can close or confirm an incident, never open
     *     one alone. The operator route, a person's Fix and a fix's own checks report the raw
     *     verdict.</li>
     * </ul>
     * Away verdicts are observations, not probe judgements: they publish at once. So does OK.
     * Timing is on the monotonic clock ({@code uptimeMs}), so a wall-clock jump moves nothing.
     */
    private String judge(DoctorCheck c, long bytes, long mono, boolean asked) {
        String raw = c.rawVerdict;
        boolean ok = DoctorCheck.OK.equals(raw), away = awayVerdict(raw);
        if (!DoctorCheck.JAMCORDER_UNREACHABLE.equals(raw)) boxAwaySince = -1;
        else if (boxAwaySince < 0) boxAwaySince = mono;
        if (!away && (resumed || (lastRawVerdict != null && awayVerdict(lastRawVerdict)))) { backAt = mono; bytesAtBack = bytes; inGrace = true; }
        resumed = false;
        lastRawVerdict = raw;
        if (inGrace) {
            if (bytes < bytesAtBack) bytesAtBack = bytes;   // the link restarted its count
            if (away || bytes > bytesAtBack || mono - backAt >= BOOT_GRACE_MS) inGrace = false;
        }
        String source = c.source;
        boolean gated = "timer".equals(source) || "evidence".equals(source) || "confirm".equals(source) || "page".equals(source);
        if (ok || away || !gated) return settle(c, raw, ok, mono);
        if (inGrace) return DoctorCheck.CHECKING;
        if (asked) return settle(c, raw, false, mono);
        Incident open = incident;
        if (open != null && !awayVerdict(open.lastVerdict)) return settle(c, raw, false, mono);   // already confirmed
        // A suspicion stands until a check passes, however late the next check runs (a tablet
        // asleep holds the scheduler): two failing checks in a row confirm it.
        // Sooner than CONFIRM_MS after it is the same blip seen twice (two taps of a test note), not a second check.
        if (suspectVerdict != null && mono - suspectSince < CONFIRM_MS) return DoctorCheck.CHECKING;
        if (suspectVerdict != null) return settle(c, raw, false, mono);
        suspectVerdict = raw;
        suspectSince = mono;
        suspectCheck = c;
        return DoctorCheck.CHECKING;
    }

    /** A suspicion is waiting for its confirming check. */
    boolean suspectPending() { return suspectVerdict != null; }

    /** This check raised the waiting suspicion (it was not a repeat inside the same blip). */
    boolean suspectRaisedBy(DoctorCheck c) { return suspectVerdict != null && suspectCheck == c; }

    /**
     * The MIDI switch is off: the doctor does not run. A waiting suspicion is dropped, and the
     * next start is treated like the piano coming back: its first failures get the boot grace.
     */
    void paused() {
        suspectVerdict = null;
        suspectCheck = null;
        resumed = true;
    }

    /**
     * The confirming check for a suspicion raised between timer ticks (by the page): run
     * {@link #CONFIRM_MS} after it, once. Does nothing when no suspicion is waiting.
     */
    DoctorCheck confirmSuspect() { return suspectVerdict == null ? null : check("confirm"); }

    /** Publish the raw verdict; a passing check clears a suspicion with one info line. */
    private String settle(DoctorCheck c, String raw, boolean ok, long mono) {
        String held = suspectVerdict;
        suspectVerdict = null;
        suspectCheck = null;
        if (held != null && ok) {
            try { emit("piano.doctor.suspect.cleared", "info", data().put("rawVerdict", held).put("heldMs", mono - suspectSince)); }
            catch (JSONException e) { throw new IllegalStateException(e); }
        }
        return raw;
    }

    /**
     * The probe failed with the router up and the piano on USB: read the router's USB counters
     * again, after it had time to count the probe, and compare with the read taken before it.
     */
    private void readSilence(DoctorCheck c, String url, Jamcorder.State before) {
        if (before.usbIn < 0 || before.usbOut < 0) return;
        try { env.sleep(SILENCE_SETTLE_MS); } catch (InterruptedException e) { Thread.currentThread().interrupt(); return; }
        Jamcorder.State after = env.jamcorder(url);
        if (!after.reachable || after.usbIn < 0 || after.usbOut < 0) return;
        c.usbInAfter = after.usbIn;
        c.usbOutAfter = after.usbOut;
        c.pianoSilent = DoctorCheck.silentBetween(before.usbIn, before.usbOut, after.usbIn, after.usbOut);
    }

    /** Things the doctor saw happen and did not cause, then the incident, then the log line. */
    private void observe(DoctorCheck c) throws JSONException {
        Boolean wasOnUsb = lastPianoOnUsb;
        if (lastJamcorderUptimeS >= 0 && c.jamcorderUptimeS >= 0 && c.jamcorderUptimeS < lastJamcorderUptimeS)
            manual("jamcorder restart", data().put("jamcorderUptimeS", c.jamcorderUptimeS));
        if (Boolean.FALSE.equals(lastPianoOnUsb) && Boolean.TRUE.equals(c.pianoOnUsb)) {
            Incident open = incident;
            if (open != null) open.manual = "piano power";
            manual("piano on usb again", data().put("awayMs", c.atMs - pianoOffSince));
        }
        if (Boolean.FALSE.equals(c.pianoOnUsb) && !Boolean.FALSE.equals(lastPianoOnUsb)) pianoOffSince = c.atMs;
        Boolean bonded = env.targetBonded();
        if (!"L3".equals(fixing) && !"L4".equals(fixing) && lastBonded != null && bonded != null && !bonded.equals(lastBonded))
            manual("pairing changed", data().put("bonded", bonded));
        if (c.jamcorderUptimeS >= 0) lastJamcorderUptimeS = c.jamcorderUptimeS;
        if (c.pianoOnUsb != null) lastPianoOnUsb = c.pianoOnUsb;
        if (bonded != null) lastBonded = bonded;

        // Counted on the raw verdict: the confirming check is the second of a run.
        String raw = c.rawVerdict == null ? c.verdict : c.rawVerdict;
        if (raw.equals(runVerdict)) runLength++;
        else { runVerdict = raw; runLength = 1; }
        long mono = env.uptimeMs();
        if (DoctorCheck.OK.equals(raw) || awayVerdict(raw)) failingSince = -1;
        else if (failingSince < 0) failingSince = mono;

        boolean ok = DoctorCheck.OK.equals(c.verdict);
        // Unconfirmed: no incident opens, and an open one keeps its last confirmed verdict.
        boolean checking = DoctorCheck.CHECKING.equals(c.verdict);
        if (!ok && !checking) {
            Incident was = incident;
            if (was == null) open(c, wasOnUsb);
            else if (awayVerdict(was.verdict) && awayVerdict(was.lastVerdict) && !awayVerdict(c.verdict)) {
                // Back from away with a confirmed fault: the away incident is over, this is a new one.
                close(c, was);
                open(c, wasOnUsb);
            }
        }
        Incident current = incident;
        if (current != null && !ok && !checking) current.lastVerdict = c.verdict;
        boolean changed = !c.verdict.equals(lastLoggedVerdict);
        boolean scheduled = "timer".equals(c.source) || "evidence".equals(c.source) || "confirm".equals(c.source);
        if (changed || !scheduled || c.atMs - lastLoggedAt >= LOG_EVERY_MS) {
            lastLoggedVerdict = c.verdict;
            lastLoggedAt = c.atMs;
            emit("piano.doctor.check", ok || checking ? "info" : "warn", checkData(c));
        }
        if (!checking) lastJudgedVerdict = c.verdict;
        if (ok && current != null) close(c, current);
    }

    private void open(DoctorCheck c, Boolean wasOnUsb) throws JSONException {
        Incident i = new Incident(newId(), c.verdict, c.atMs);
        incident = i;
        JSONObject d = data()
                .put("verdict", c.verdict)
                .put("previousVerdict", lastJudgedVerdict == null ? JSONObject.NULL : lastJudgedVerdict)
                .put("jamcorderUptimeS", c.jamcorderUptimeS)
                .put("bleUptimeS", c.bleUptimeS)
                .put("bleReconnects", c.bleReconnects)
                .put("tabletUptimeMs", env.uptimeMs());
        if (wasOnUsb != null && Boolean.FALSE.equals(c.pianoOnUsb)) d.put("pianoOnUsbBefore", wasOnUsb);
        emit("piano.doctor.incident.opened", "warn", d);
    }

    private void close(DoctorCheck c, Incident i) throws JSONException {
        String by = fixing != null && !"check".equals(fixing) ? fixing
                : i.manual != null ? "manual: " + i.manual : "self";
        incident = null;
        emit("piano.doctor.incident.closed", "info", data()
                .put("incidentId", i.id)
                .put("verdict", i.verdict)
                .put("lastVerdict", i.lastVerdict)
                .put("resolvedBy", by)
                .put("durationMs", c.atMs - i.openedAt)
                .put("fixAttempts", i.fixAttempts)
                .put("presses", i.presses));
    }

    // ── the background loop ────────────────────────────────────────────────

    /** One background step. Answers how long to wait before the next. */
    long tick() {
        DoctorCheck last = latest;
        Incident open = incident;
        long now = env.now();
        boolean away = last != null && open != null && awayVerdict(last.verdict);
        if (away && now - open.openedAt < FAST_WINDOW_MS && now - lastFullAt < INTERVAL_MS) {
            // Between full checks, ask only the router whether the piano or the router is back.
            Jamcorder.State s = env.jamcorder(env.jamcorderUrl());
            boolean still = DoctorCheck.JAMCORDER_UNREACHABLE.equals(last.verdict) ? !s.reachable
                    : s.reachable && !s.pianoOnUsb;
            if (still) return FAST_MS;
        }
        if (open != null && last != null && evidenceCloses(last.verdict) && now - lastFullAt < INTERVAL_MS) {
            // Between full checks, look only for MIDI from the piano: real traffic is the piano
            // answering, and it closes the incident at once rather than on the next minute.
            // Traffic the last check already saw alongside its failure is not new evidence.
            // An echo is: a probe after a repair (the backend's own) coming back with no key pressed.
            if (last.bytesInSinceLast > 0) return INTERVAL_MS - (now - lastFullAt);
            if (env.allBytesIn() <= bytesAfterProbe) return Math.min(FAST_MS, INTERVAL_MS - (now - lastFullAt));
            return nextWait(check("evidence"));
        }
        DoctorCheck c = check("timer");
        maybeAutoFix(c);
        return nextWait(c);
    }

    private long nextWait(DoctorCheck c) {
        if (DoctorCheck.CHECKING.equals(c.verdict)) return CONFIRM_MS;
        Incident after = incident;
        if (after == null) return INTERVAL_MS;
        if (awayVerdict(c.verdict)) return env.now() - after.openedAt < FAST_WINDOW_MS ? FAST_MS : INTERVAL_MS;
        return evidenceCloses(c.verdict) && c.bytesInSinceLast == 0 ? FAST_MS : INTERVAL_MS;
    }

    /** Verdicts that inbound MIDI disproves: the piano or the link to it. A deaf page is not cured by traffic. */
    private static boolean evidenceCloses(String v) {
        return DoctorCheck.PIANO_SILENT.equals(v) || DoctorCheck.bluetooth(v);
    }

    private static boolean awayVerdict(String v) {
        return DoctorCheck.PIANO_OFF_USB.equals(v) || DoctorCheck.JAMCORDER_UNREACHABLE.equals(v);
    }

    private void maybeAutoFix(DoctorCheck c) {
        Incident i = incident;
        if (i == null || !env.autoFix() || !DoctorCheck.fixable(c.verdict) || runLength < AUTO_AFTER_CHECKS) return;
        // Confirmation is fast (seconds); a fix still waits a minute from the first failure, as before it.
        if (failingSince < 0 || env.uptimeMs() - failingSince < INTERVAL_MS) return;
        // A missing echo with no word from the router may be a piano that is switched off:
        // Bluetooth is not reset for it. (Android saying the link is down is another matter.)
        if (DoctorCheck.BLE_ZOMBIE.equals(c.verdict) && !Boolean.TRUE.equals(c.pianoOnUsb)) return;
        // Its fix restarts the tablet: never under someone's eyes, and never twice in a row.
        if (DoctorCheck.TABLET_STUCK.equals(c.verdict) && (c.pageVisible || env.uptimeMs() < RESTART_MIN_UPTIME_MS)) return;
        if (env.now() < i.nextAutoFixAt) return;
        // Someone else is mending the link: skip this cycle, and do not count it as an attempt.
        if (!lease.take(RepairLease.DOCTOR_AUTO, LEASE_TTL_MS, "check").ok) return;
        i.autoFixes++;
        i.nextAutoFixAt = env.now() + AUTO_BACKOFF_MS[Math.min(i.autoFixes - 1, AUTO_BACKOFF_MS.length - 1)];
        fix(null, "auto");
    }

    /** A person's or an owner's request to hold the lease for a run: taken before the run is queued, so an automatic run behind it backs off. */
    RepairLease.Taken acquire(String source, String owner) {
        return lease.take(ownerFor(source, owner), LEASE_TTL_MS, "check");
    }

    /** The lease owner a run under {@code source} takes. {@code owner} overrides the default for a person's run. */
    static String ownerFor(String source, String owner) {
        if (owner != null && RepairLease.validOwner(owner)) return owner;
        return isPerson(source) ? RepairLease.DOCTOR_PERSON : RepairLease.DOCTOR_AUTO;
    }

    /** The route and the page are a person at the tablet; a timer is not. */
    static boolean isPerson(String source) { return "route".equals(source) || "page".equals(source); }

    // ── fixes ──────────────────────────────────────────────────────────────

    /** A person's run from the route or the page, with the defaults. */
    JSONObject fix(String from, String source) { return fix(from, source, null, false); }

    /**
     * Check, then apply the fix for the layer that failed. A piano off USB gets advice and
     * nothing else. A router whose API is dead may still have working Bluetooth, which is what
     * carries the notes, so the rungs up to L2 are tried; L3 and L4 forget the pairing and are
     * refused, since a router that is gone cannot be paired again. {@code from} runs the Bluetooth ladder
     * from that rung, even on a passing check (for a person testing a rung); it is still
     * refused while the piano is away. With no {@code from} the verdict
     * picks the first rung.
     *
     * <p>A person's run (source route or page) ends at L3 and holds the lease as
     * doctor-person, or as {@code owner} when that names another. An automatic run
     * ends at L2 and holds it as doctor-auto. A run that starts at L4 needs {@code confirm}.
     * The lease is held for the run and released at its end. Answers
     * {"ok":false,"code":"busy"} when another owner holds it, and
     * {"ok":false,"code":"confirm_required"} for L4 without confirm.
     */
    JSONObject fix(String from, String source, String ownerAsked, boolean confirm) {
        if (from != null && !FixLadder.RUNGS.contains(from))
            throw new IllegalArgumentException("from must be one of " + FixLadder.RUNGS);
        try {
            if (FixLadder.needsConfirm(from) && !confirm)
                return new JSONObject().put("ok", false).put("code", "confirm_required");
        } catch (JSONException e) { throw new IllegalStateException(e); }
        final boolean person = isPerson(source);
        final String owner = ownerFor(source, ownerAsked);
        RepairLease.Taken taken = lease.take(owner, LEASE_TTL_MS, "check");
        if (!taken.ok) {
            try { return new JSONObject().put("ok", false).put("code", "busy").put("lease", taken.lease.toJson()); }
            catch (JSONException e) { throw new IllegalStateException(e); }
        }
        fixing = "check";
        try {
            DoctorCheck before = check(source, true);
            Incident i = incident;
            final String incidentId = i == null ? null : i.id;
            final JSONArray steps = new JSONArray();
            JSONObject r = new JSONObject().put("ok", true).put("verdict", before.verdict)
                    .put("incidentId", incidentId == null ? JSONObject.NULL : incidentId);
            if (from == null && DoctorCheck.CHECKING.equals(before.verdict)) {
                // The piano has just come back and is still starting: nothing to fix yet.
                r.put("fixed", false).put("reason", "checking").put("advice", STARTING_ADVICE).put("steps", steps);
                return remember(r);
            }
            if (DoctorCheck.TABLET_STUCK.equals(before.verdict)) return restartTablet(r, steps, incidentId, source, owner);
            final boolean boxAway = DoctorCheck.JAMCORDER_UNREACHABLE.equals(before.verdict);
            boolean boxLadder = boxAway && (from == null || FixLadder.RUNGS.indexOf(from) <= FixLadder.RUNGS.indexOf(FixLadder.LAST_AUTO));
            String advice = boxLadder ? null : advice(before);
            // A lost bond is the one piece of advice a person's Fix acts on: it pairs again.
            if (advice != null && !(person && DoctorCheck.BLE_UNBONDED.equals(before.verdict))) {
                r.put("fixed", false).put("reason", "needs-a-person").put("advice", advice).put("steps", steps);
                emit("piano.doctor.fix.result", "warn", data(incidentId).put("rung", JSONObject.NULL)
                        .put("before", before.verdict).put("fixed", false).put("reason", "needs-a-person").put("source", source));
                return remember(r);
            }
            if (from == null && DoctorCheck.OK.equals(before.verdict)) return remember(r.put("fixed", true).put("reason", "nothing-to-fix").put("steps", steps));
            final DoctorCheck[] after = { before };
            if (from == null && DoctorCheck.PAGE_DEAF.equals(before.verdict)) {
                String fixedBy = null;
                for (String rung : new String[] { RUNG_PAGE_RESUBSCRIBE, RUNG_PAGE_RELOAD }) {
                    attempt(incidentId, rung, after[0].verdict, source);
                    long t0 = env.now();
                    fixing = rung;
                    lease.take(owner, LEASE_TTL_MS, rung);
                    boolean done = RUNG_PAGE_RESUBSCRIBE.equals(rung) ? env.resubscribePage() : env.reloadPage();
                    try { env.sleep(RUNG_PAGE_RESUBSCRIBE.equals(rung) ? PAGE_RESUBSCRIBE_SETTLE_MS : PAGE_RELOAD_SETTLE_MS); }
                    catch (InterruptedException e) { Thread.currentThread().interrupt(); }
                    after[0] = check("fix");
                    boolean fixed = !DoctorCheck.PAGE_DEAF.equals(after[0].verdict);
                    result(incidentId, rung, fixed, env.now() - t0, done ? null : "not applied", after[0].verdict, source);
                    steps.put(step(rung, fixed, env.now() - t0, done ? null : "not applied"));
                    if (fixed) { fixedBy = rung; break; }
                    if (env.stopped()) break;
                }
                return remember(r.put("fixed", fixedBy != null).put("rung", fixedBy == null ? JSONObject.NULL : fixedBy)
                        .put("after", after[0].verdict).put("steps", steps));
            }
            // L3 forgets the router and pairs again, and L4 clears the Bluetooth stack and pairs
            // again. Unattended, the pairing prompt goes unanswered on this tablet and the
            // router is left unpaired (five failures on 2026-12-09), so only a person reaches
            // L3, and only a confirmed person L4. An automatic run stops at L2.
            final String start = from != null ? from : FixLadder.firstRungFor(before.verdict);
            FixLadder.Result ladder = FixLadder.run(start, boxAway ? FixLadder.LAST_AUTO : FixLadder.lastRungFor(person), new FixLadder.Rungs() {
                @Override public void apply(String rung) throws Exception {
                    fixing = rung;
                    if (!lease.take(owner, LEASE_TTL_MS, rung).ok) throw new IllegalStateException("lease lost");
                    env.applyRung(rung);
                }
                @Override public boolean verify() {
                    after[0] = check("fix");
                    return DoctorCheck.OK.equals(after[0].verdict) || DoctorCheck.PAGE_DEAF.equals(after[0].verdict);
                }
                // A person who pre-empts the lease is the signal to back off.
                @Override public boolean stopped() { return env.stopped() || !lease.heldBy(owner); }
            }, new FixLadder.Listener() {
                String beforeRung = before.verdict;
                @Override public void attempt(String rung) { PianoDoctor.this.attempt(incidentId, rung, beforeRung, source); }
                @Override public void result(String rung, boolean fixed, long ms, String error) {
                    PianoDoctor.this.result(incidentId, rung, fixed, ms, error, after[0].verdict, source);
                    steps.put(step(rung, fixed, ms, error));
                    beforeRung = after[0].verdict;
                }
            }, env::now);
            r.put("fixed", ladder.fixed).put("rung", ladder.rung == null ? JSONObject.NULL : ladder.rung)
                    .put("attempts", ladder.attempts).put("after", after[0].verdict).put("steps", steps);
            if (!ladder.fixed && DoctorCheck.JAMCORDER_UNREACHABLE.equals(after[0].verdict))
                r.put("reason", "box-unreachable").put("advice", advice(after[0]));
            for (int k = 0; k < steps.length(); k++) {
                if ("L4".equals(steps.getJSONObject(k).optString("rung"))) {
                    Boolean needs = env.speakerNeedsPairing();
                    r.put("speakerNeedsPairing", Boolean.TRUE.equals(needs));
                }
            }
            return remember(r);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        } finally {
            fixing = null;
            lease.release(owner);
        }
    }

    /** The rungs all run on the stuck thread. The step is never recorded as a success here: the link is judged after the restart. */
    private JSONObject restartTablet(JSONObject r, JSONArray steps, String incidentId, String source, String owner) throws JSONException {
        attempt(incidentId, RUNG_TABLET_RESTART, DoctorCheck.TABLET_STUCK, source);
        fixing = RUNG_TABLET_RESTART;
        lease.take(owner, LEASE_TTL_MS, RUNG_TABLET_RESTART);
        boolean restarting = env.restartTablet();
        String error = restarting ? null : "not allowed";
        result(incidentId, RUNG_TABLET_RESTART, false, 0, error, DoctorCheck.TABLET_STUCK, source);
        steps.put(step(RUNG_TABLET_RESTART, false, 0, error));
        return remember(r.put("fixed", false).put("reason", restarting ? "restarting" : "needs-a-person")
                .put("advice", restarting ? RESTARTING_ADVICE : RESTART_BY_HAND_ADVICE).put("steps", steps));
    }

    /** What to tell a person about this check, now: a router's advice changes with how long it has been away. */
    private String advice(DoctorCheck c) {
        if (!DoctorCheck.JAMCORDER_UNREACHABLE.equals(c.verdict)) return DoctorCheck.advice(c.verdict);
        long since = boxAwaySince;
        return DoctorCheck.boxAdvice(c.box(), since < 0 ? 0 : env.uptimeMs() - since);
    }

    private static JSONObject step(String rung, boolean fixed, long ms, String error) {
        try {
            return new JSONObject().put("rung", rung).put("fixed", fixed).put("ms", ms)
                    .put("error", error == null ? JSONObject.NULL : error);
        } catch (JSONException e) { throw new IllegalStateException(e); }
    }

    private void attempt(String incidentId, String rung, String before, String source) {
        Incident i = incident;
        if (i != null) i.fixAttempts++;
        try {
            emit("piano.doctor.fix.attempt", "info", data(incidentId).put("rung", rung).put("before", before).put("source", source));
        } catch (JSONException e) { throw new IllegalStateException(e); }
    }

    private void result(String incidentId, String rung, boolean fixed, long ms, String error, String after, String source) {
        try {
            JSONObject d = data(incidentId).put("rung", rung).put("fixed", fixed).put("ms", ms).put("after", after).put("source", source);
            if (error != null) d.put("error", error);
            emit("piano.doctor.fix.result", fixed ? "info" : "warn", d);
        } catch (JSONException e) { throw new IllegalStateException(e); }
    }

    private int fixSeq;

    private JSONObject remember(JSONObject r) throws JSONException {
        r.put("seq", ++fixSeq);
        lastFix = r;
        return r;
    }

    // ── what others read ────────────────────────────────────────────────────

    /** GET /doctor: the latest check, the open incident and the fix in progress. */
    JSONObject snapshot() {
        try {
            JSONObject o = new JSONObject().put("ok", true);
            DoctorCheck c = latest;
            if (c == null) o.put("check", JSONObject.NULL);
            else o.put("check", c.toJson().put("agoMs", env.now() - c.atMs));
            Incident i = incident;
            o.put("incident", i == null ? JSONObject.NULL : new JSONObject().put("id", i.id).put("verdict", i.verdict)
                    .put("lastVerdict", i.lastVerdict).put("openedAgoMs", env.now() - i.openedAt)
                    .put("fixAttempts", i.fixAttempts).put("presses", i.presses)
                    .put("manual", i.manual == null ? JSONObject.NULL : i.manual));
            o.put("fixing", fixing == null ? JSONObject.NULL : fixing);
            o.put("lease", lease.json());
            o.put("jamcorder", c == null ? JSONObject.NULL : c.jamcorderJson());
            JSONObject f = lastFix;
            o.put("lastFix", f == null ? JSONObject.NULL : new JSONObject(f.toString()));
            o.put("advice", c == null || advice(c) == null ? JSONObject.NULL : advice(c));
            return o;
        } catch (JSONException e) { throw new IllegalStateException(e); }
    }

    /** What the page may know: the verdict, what to tell a person, the rung being applied (null when none), the lease, and the last fix. */
    JSONObject summary() {
        try {
            DoctorCheck c = latest;
            Incident i = incident;
            JSONObject o = new JSONObject()
                    .put("verdict", c == null ? JSONObject.NULL : c.verdict)
                    .put("checkedAgoMs", c == null ? JSONObject.NULL : env.now() - c.atMs)
                    .put("incidentId", i == null ? JSONObject.NULL : i.id)
                    .put("advice", c == null || advice(c) == null ? JSONObject.NULL : advice(c))
                    .put("fixing", fixing == null ? JSONObject.NULL : fixing)
                    .put("lease", lease.json())
                    .put("jamcorder", c == null ? JSONObject.NULL : c.jamcorderJson());
            JSONObject f = lastFix;
            if (f != null) {
                JSONObject last = new JSONObject().put("fixed", f.optBoolean("fixed")).put("seq", f.optInt("seq"));
                for (String key : new String[] { "verdict", "rung", "reason", "advice", "after", "incidentId" })
                    if (f.opt(key) instanceof String) last.put(key, f.getString(key));
                JSONArray steps = f.optJSONArray("steps");
                last.put("steps", steps == null ? new JSONArray() : new JSONArray(steps.toString()));
                if (f.has("speakerNeedsPairing")) last.put("speakerNeedsPairing", f.optBoolean("speakerNeedsPairing"));
                o.put("lastFix", last);
            }
            return o;
        } catch (JSONException e) { throw new IllegalStateException(e); }
    }

    /** The maintenance panel opened, closed or pressed something. Logged with the incident it was used in. */
    void maintenance(String event, JSONObject detail) {
        if (!"opened".equals(event) && !"closed".equals(event) && !"action".equals(event))
            throw new IllegalArgumentException("event must be opened, closed or action");
        Incident i = incident;
        DoctorCheck c = latest;
        if ("action".equals(event) && i != null) i.presses++;
        JSONObject d = data(i == null ? null : i.id);
        try {
            d.put("verdict", c == null ? JSONObject.NULL : c.verdict);
            if (detail != null) for (String key : new String[] { "action", "state", "tool" }) {
                Object v = detail.opt(key);
                if (v instanceof String && ((String) v).length() <= 64) d.put(key, v);
            }
        } catch (JSONException e) { throw new IllegalStateException(e); }
        emit("piano.maintenance." + event, "info", d);
    }

    DoctorCheck latest() { return latest; }
    Incident incident() { return incident; }

    // ── helpers ────────────────────────────────────────────────────────────

    private void manual(String observed, JSONObject d) {
        try { d.put("observed", observed); } catch (JSONException e) { throw new IllegalStateException(e); }
        emit("piano.doctor.manual", "info", d);
    }

    private JSONObject checkData(DoctorCheck c) {
        try { return c.toJson().put("incidentId", incident == null ? JSONObject.NULL : incident.id); }
        catch (JSONException e) { throw new IllegalStateException(e); }
    }

    private JSONObject data() {
        Incident i = incident;
        return data(i == null ? null : i.id);
    }

    private static JSONObject data(String incidentId) {
        try { return new JSONObject().put("incidentId", incidentId == null ? JSONObject.NULL : incidentId); }
        catch (JSONException e) { throw new IllegalStateException(e); }
    }

    private void emit(String msg, String level, JSONObject d) {
        try { sink.emit(msg, level, d); } catch (RuntimeException ignored) { }
    }

    private String newId() {
        return String.format(Locale.US, "%08x", random.nextInt());
    }
}
