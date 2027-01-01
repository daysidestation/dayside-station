package dev.daysidestation.dayside.cap.midibridge;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.spi.PianoPageWitness;

import org.json.JSONObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

public class PianoDoctorTest {
    /** A tablet, router and page that do what the test sets, and remember every rung asked for. */
    static final class FakeEnv implements PianoDoctor.Env {
        long now = 1_000_000L;
        long uptime = 60 * 60_000L;
        boolean routerUp = true, pianoOnUsb = true, linked = true, pageVisible = true, pageSubscribed = true;
        int clients = 1;
        /** All clients the router lists; -1 for the same as {@link #clients}. */
        int clientsTotal = -1;
        int mtu = -1;
        Boolean speakerNeedsPairing;
        /** Runs inside every rung: a test's hook for what happens mid-fix. */
        Runnable duringRung;
        long routerUptimeS = 5000;
        String echo = DoctorCheck.ECHO_OK;
        long bytes;
        Boolean bonded = true;
        boolean autoFix = true;
        /** The rung after which the link is healthy again, or null for never. */
        String healsAt;
        final List<String> rungs = new ArrayList<>();
        int routerReads;
        /** The router's USB counters; -1 for a router that does not report them. */
        long usbIn = -1, usbOut = -1;
        /** When set, a probe that is sent reaches the piano (usb.out rises); the piano answers (usb.in rises) unless silent. */
        boolean silentPiano;

        /** A wall-clock jump (NTP, a manual set): moves now() and not the monotonic uptime. */
        long wallJump;
        @Override public long now() { return now + wallJump; }
        /** Monotonic: advances with the test's clock, never with a wall-clock jump. */
        @Override public long uptimeMs() { return uptime + (now - 1_000_000L); }
        String url = "http://router.test";
        @Override public String jamcorderUrl() { return url; }
        @Override public Jamcorder.State jamcorder(String url) {
            routerReads++;
            return routerUp ? new Jamcorder.State(true, pianoOnUsb, clients, clientsTotal < 0 ? clients : clientsTotal, mtu, routerUptimeS, usbIn, usbOut, null) : Jamcorder.State.unreachable("timeout");
        }
        Boolean pings = true;
        @Override public Boolean jamcorderPings(String url) { return pings; }
        @Override public boolean bleConnected() { return linked; }
        boolean stuck, mayRestart = true;
        @Override public boolean connectorStuck() { return stuck; }
        @Override public boolean restartTablet() { rungs.add("tablet-restart"); return mayRestart; }
        @Override public int bleReconnects() { return 0; }
        @Override public long bleUptimeS() { return 100; }
        /** When set, bytesIn() reads this instead of {@link #bytes}: a real link's count. */
        java.util.function.LongSupplier bytesFrom;
        /** When set, runs after a probe that echoed: its echo landing on a real link's read port. */
        Runnable echoLands;
        /** When set, allBytesIn() reads this instead of {@link #bytes}: a real link's count with echoes. */
        java.util.function.LongSupplier allBytesFrom;
        @Override public long bytesIn() { return bytesFrom != null ? bytesFrom.getAsLong() : bytes; }
        @Override public long allBytesIn() { return allBytesFrom != null ? allBytesFrom.getAsLong() : bytes; }
        @Override public String echo() {
            if (usbOut >= 0 && linked) { usbOut++; if (!silentPiano) usbIn++; }
            String r = echoNow();
            if (echoLands != null && DoctorCheck.ECHO_OK.equals(r)) echoLands.run();
            return r;
        }
        String echoNow() { return silentPiano ? DoctorCheck.ECHO_TIMEOUT : pianoOnUsb && linked && clients > 0 ? echo : DoctorCheck.ECHO_TIMEOUT; }
        @Override public PianoPageWitness.State page() { return new PianoPageWitness.State(pageVisible, pageSubscribed, 500); }
        @Override public Integer wifiRssi() { return -50; }
        @Override public String thermal() { return "none"; }
        @Override public Boolean targetBonded() { return bonded; }
        @Override public void applyRung(String rung) {
            rungs.add(rung);
            if (duringRung != null) duringRung.run();
            if (rung.equals(healsAt)) { linked = true; echo = DoctorCheck.ECHO_OK; clients = Math.max(clients, 1); clientsTotal = -1; bonded = true; }
        }
        @Override public Boolean speakerNeedsPairing() { return speakerNeedsPairing; }
        @Override public boolean resubscribePage() { rungs.add("page-resubscribe"); if ("page-resubscribe".equals(healsAt)) pageSubscribed = true; return true; }
        @Override public boolean reloadPage() { rungs.add("page-reload"); if ("page-reload".equals(healsAt)) pageSubscribed = true; return true; }
        @Override public void sleep(long ms) { now += ms; }
        @Override public boolean stopped() { return false; }
        @Override public boolean autoFix() { return autoFix; }
    }

    static final class Lines implements PianoDoctor.Sink {
        final List<String> msgs = new ArrayList<>();
        final List<JSONObject> data = new ArrayList<>();
        @Override public void emit(String msg, String level, JSONObject d) { msgs.add(msg); data.add(d); }
        int count(String msg) { int n = 0; for (String m : msgs) if (m.equals(msg)) n++; return n; }
        JSONObject last(String msg) {
            for (int i = msgs.size() - 1; i >= 0; i--) if (msgs.get(i).equals(msg)) return data.get(i);
            return null;
        }
    }

    private final FakeEnv env = new FakeEnv();
    private final Lines lines = new Lines();
    private final PianoDoctor doctor = new PianoDoctor(env, lines);

    @Test public void pianoOffUsbWithHealthyBluetoothNeverResetsBluetooth() throws Exception {
        env.pianoOnUsb = false;
        for (int i = 0; i < 5; i++) { env.now += doctor.tick(); }
        JSONObject r = doctor.fix(null, "page");
        assertEquals("piano-off-usb", r.getString("verdict"));
        assertFalse(r.getBoolean("fixed"));
        assertEquals("Turn the piano off and on again.", r.getString("advice"));
        assertTrue("no rung was applied: " + env.rungs, env.rungs.isEmpty());
        JSONObject asked = doctor.fix("L1", "route");
        assertTrue("even a named rung is refused while the piano is away", env.rungs.isEmpty());
        assertEquals("needs-a-person", asked.getString("reason"));
    }

    @Test public void pianoPowerClosesTheIncidentAsManual() throws Exception {
        env.now += doctor.tick();
        env.pianoOnUsb = false;
        long next = doctor.tick();
        assertEquals("the router is asked often while the piano is away", PianoDoctor.FAST_MS, next);
        String id = doctor.incident().id;
        JSONObject opened = lines.last("piano.doctor.incident.opened");
        assertEquals(id, opened.getString("incidentId"));
        assertEquals("piano-off-usb", opened.getString("verdict"));
        assertEquals(true, opened.get("pianoOnUsbBefore"));

        env.now += next;
        int reads = env.routerReads;
        assertEquals(PianoDoctor.FAST_MS, doctor.tick());
        assertEquals("a fast poll reads only the router", reads + 1, env.routerReads);

        env.pianoOnUsb = true;
        env.now += 7_000;
        doctor.tick();
        assertNull(doctor.incident());
        JSONObject manual = lines.last("piano.doctor.manual");
        assertEquals("piano on usb again", manual.getString("observed"));
        assertEquals(id, manual.getString("incidentId"));
        JSONObject closed = lines.last("piano.doctor.incident.closed");
        assertEquals(id, closed.getString("incidentId"));
        assertEquals("manual: piano power", closed.getString("resolvedBy"));
        assertEquals(12_000, closed.getLong("durationMs"));
        assertTrue(env.rungs.isEmpty());
    }

    @Test public void incidentLinesAllCarryOneId() throws Exception {
        doctor.tick();
        env.linked = false;
        env.healsAt = "L2";
        env.now += 60_000;
        doctor.tick();     // one failing check is a suspicion: no incident yet
        assertNull(doctor.incident());
        env.now += PianoDoctor.CONFIRM_MS;
        doctor.tick();     // the confirming check opens the incident
        String id = doctor.incident().id;
        assertTrue(id.matches("[0-9a-f]{8}"));
        assertTrue("no automatic fix within the first minute", env.rungs.isEmpty());
        env.now += 60_000;
        doctor.tick();     // a minute after the first failure: the automatic fix runs
        assertEquals(java.util.Arrays.asList("L1", "L1b", "L2"), env.rungs);
        for (int i = 0; i < lines.msgs.size(); i++) {
            String m = lines.msgs.get(i);
            if (m.startsWith("piano.doctor.fix") || m.startsWith("piano.doctor.incident"))
                assertEquals(m, id, lines.data.get(i).getString("incidentId"));
        }
        assertEquals(3, lines.count("piano.doctor.fix.attempt"));
        assertEquals("L2", lines.last("piano.doctor.incident.closed").getString("resolvedBy"));
        assertNull(doctor.incident());
    }

    @Test public void aBlipIsNotFixedAndAPersistentFaultIsFixedWithBackoff() throws Exception {
        env.linked = false;
        doctor.tick();
        assertTrue("one failing check is not enough", env.rungs.isEmpty());
        env.now += 60_000;
        doctor.tick();
        assertEquals(java.util.Arrays.asList("L1", "L1b", "L2"), env.rungs);   // nothing heals; no unattended re-pair
        env.now += 60_000;
        doctor.tick();
        assertEquals("the next automatic fix waits", 3, env.rungs.size());
        env.now += PianoDoctor.AUTO_BACKOFF_MS[0];
        doctor.tick();
        assertEquals(6, env.rungs.size());
    }

    @Test public void noEchoWithNoRouterToAskIsNotFixedAutomatically() {
        env.url = "";
        env.pianoOnUsb = false;   // switched off, but nothing can say so
        for (int i = 0; i < 4; i++) { env.now += 60_000; doctor.tick(); }
        assertEquals("ble-zombie", doctor.latest().verdict);
        assertTrue(env.rungs.isEmpty());
    }

    @Test public void noAutomaticFixWhenSwitchedOff() {
        env.autoFix = false;
        env.linked = false;
        for (int i = 0; i < 4; i++) { env.now += 60_000; doctor.tick(); }
        assertTrue(env.rungs.isEmpty());
    }

    @Test public void healthyUnchangedChecksAreLoggedAtMostEveryTenMinutes() {
        for (int i = 0; i < 25; i++) { doctor.tick(); env.now += 60_000; }
        // 25 minutes: the first check, then at 10 and 20 minutes.
        assertEquals(3, lines.count("piano.doctor.check"));
        env.linked = false;
        env.autoFix = false;
        doctor.tick();
        assertEquals("a changed verdict is logged at once", 4, lines.count("piano.doctor.check"));
        doctor.check("route");
        assertEquals("a check a person asked for is logged", 5, lines.count("piano.doctor.check"));
    }

    @Test public void aDeafPageIsResubscribedThenReloaded() throws Exception {
        env.pageSubscribed = false;
        env.healsAt = "page-reload";
        JSONObject r = doctor.fix(null, "route");
        assertTrue(r.getBoolean("fixed"));
        assertEquals("page-reload", r.getString("rung"));
        assertEquals(java.util.Arrays.asList("page-resubscribe", "page-reload"), env.rungs);
    }

    @Test public void aNamedRungRunsOnAPassingCheck() throws Exception {
        env.healsAt = "L3";
        JSONObject r = doctor.fix("L3", "route");
        assertEquals(java.util.Collections.singletonList("L3"), env.rungs);
        assertTrue(r.getBoolean("fixed"));
    }

    @Test public void observedRestartsAndReboots() throws Exception {
        env.uptime = 90_000;
        doctor.started();
        assertEquals("tablet reboot", lines.last("piano.doctor.manual").getString("observed"));
        doctor.tick();
        env.routerUptimeS = 30;
        env.bonded = false;
        env.now += 60_000;
        doctor.tick();
        assertTrue(lines.data.stream().anyMatch(d -> "jamcorder restart".equals(d.optString("observed"))));
        assertTrue(lines.data.stream().anyMatch(d -> "pairing changed".equals(d.optString("observed"))));
    }

    @Test public void maintenanceLinesCarryTheIncidentAndCountPresses() throws Exception {
        env.pianoOnUsb = false;
        doctor.tick();
        doctor.maintenance("opened", null);
        doctor.maintenance("action", new JSONObject().put("action", "repair").put("state", "working").put("secret", "x"));
        JSONObject action = lines.last("piano.maintenance.action");
        assertEquals(doctor.incident().id, action.getString("incidentId"));
        assertEquals("piano-off-usb", action.getString("verdict"));
        assertFalse(action.has("secret"));
        assertEquals(1, doctor.incident().presses);
        try { doctor.maintenance("anything", null); fail(); } catch (IllegalArgumentException expected) { }
    }

    @Test public void theSummaryTellsThePageOnlyWhatItShows() throws Exception {
        env.pianoOnUsb = false;
        doctor.tick();
        JSONObject s = doctor.summary();
        assertEquals("piano-off-usb", s.getString("verdict"));
        assertEquals("Turn the piano off and on again.", s.getString("advice"));
        assertTrue("no fix runs: fixing is null", s.isNull("fixing"));
        assertTrue(s.isNull("lease"));
        assertFalse(s.has("check"));
    }

    @Test public void onlyAPersonReachesTheRePairAndAnAutomaticRunStopsAtL2() throws Exception {
        env.linked = false;
        doctor.fix(null, "auto");
        assertEquals(java.util.Arrays.asList("L1", "L1b", "L2"), env.rungs);
        env.rungs.clear();
        doctor.fix(null, "route");
        assertEquals(java.util.Arrays.asList("L1", "L1b", "L2", "L3"), env.rungs);
        env.rungs.clear();
        doctor.fix(null, "page");
        assertEquals("the page's Fix is a person's too", java.util.Arrays.asList("L1", "L1b", "L2", "L3"), env.rungs);
    }

    // ── the lease ───────────────────────────────────────────────────────────

    @Test public void aPersonsFixHoldsTheLeaseForTheRunAndReleasesIt() throws Exception {
        env.linked = false;
        env.healsAt = "L1b";
        final String[] seen = new String[2];
        env.duringRung = () -> {
            RepairLease.Held h = doctor.lease().current();
            seen[0] = h == null ? null : h.owner;
            seen[1] = h == null ? null : h.rung;
        };
        JSONObject r = doctor.fix(null, "route");
        assertTrue(r.getBoolean("fixed"));
        assertEquals("doctor-person", seen[0]);
        assertEquals("the lease names the rung being applied", "L1b", seen[1]);
        assertNull("released at the end", doctor.lease().current());
    }

    @Test public void anAutomaticFixTakesDoctorAuto() throws Exception {
        env.linked = false;
        final String[] owner = new String[1];
        env.duringRung = () -> owner[0] = doctor.lease().current().owner;
        doctor.fix(null, "auto");
        assertEquals("doctor-auto", owner[0]);
        assertNull(doctor.lease().current());
    }

    @Test public void theOwnerParameterNamesAnotherOwnerForARoutedFix() throws Exception {
        env.linked = false;
        final String[] owner = new String[1];
        env.duringRung = () -> owner[0] = doctor.lease().current().owner;
        doctor.fix(null, "route", "backend-link", false);
        assertEquals("backend-link", owner[0]);
    }

    @Test public void aFixRefusedByAnotherOwnerIsBusyAndAppliesNothing() throws Exception {
        env.linked = false;
        doctor.lease().take("backend-link", 60_000, "linkCycle");
        JSONObject r = doctor.fix(null, "route", "backend-speaker", false);
        assertFalse(r.getBoolean("ok"));
        assertEquals("busy", r.getString("code"));
        assertEquals("backend-link", r.getJSONObject("lease").getString("owner"));
        assertTrue(env.rungs.isEmpty());
    }

    @Test public void aPersonsFixPreEmptsABackendLease() throws Exception {
        env.linked = false;
        doctor.lease().take("backend-link", 60_000, "linkCycle");
        JSONObject r = doctor.fix(null, "route");
        assertTrue(r.getBoolean("ok"));
        assertFalse(env.rungs.isEmpty());
        assertTrue(lines.data.stream().anyMatch(d -> "preempted".equals(d.optString("action")) && "backend-link".equals(d.optString("owner"))));
    }

    @Test public void theAutomaticFixSkipsTheCycleWhileAnotherOwnerHoldsTheLease() {
        env.linked = false;
        doctor.lease().take("backend-link", 600_000, "linkCycle");
        for (int i = 0; i < 3; i++) { env.now += 60_000; doctor.tick(); }
        assertTrue("no rung ran: " + env.rungs, env.rungs.isEmpty());
        assertEquals("a skipped cycle is not an attempt", 0, doctor.incident().autoFixes);
        doctor.lease().release("backend-link");
        env.now += 60_000;
        doctor.tick();
        assertFalse(env.rungs.isEmpty());
    }

    @Test public void aPersonWhoPreEmptsAnAutomaticRunMakesItBackOff() throws Exception {
        env.linked = false;
        env.duringRung = () -> doctor.lease().take("doctor-person", 60_000, "check");
        JSONObject r = doctor.fix(null, "auto");
        assertEquals("the run stopped after the rung the person pre-empted", java.util.Collections.singletonList("L1"), env.rungs);
        assertFalse(r.getBoolean("fixed"));
        assertEquals("the person's lease is not the automatic run's to release", "doctor-person", doctor.lease().current().owner);
    }

    // ── first rung, gating, steps ───────────────────────────────────────────

    @Test public void aStaleCacheStartsAtL1b() throws Exception {
        env.clients = 0;
        env.clientsTotal = 1;
        env.mtu = 23;
        env.healsAt = "L1b";
        JSONObject r = doctor.fix(null, "route");
        assertEquals("ble-stale-cache", r.getString("verdict"));
        assertEquals(java.util.Collections.singletonList("L1b"), env.rungs);
        assertTrue(r.getBoolean("fixed"));
    }

    @Test public void aLostBondStartsAtL3ForAPerson() throws Exception {
        env.bonded = false;
        env.healsAt = "L3";
        env.echo = DoctorCheck.ECHO_TIMEOUT;
        JSONObject r = doctor.fix(null, "page");
        assertEquals("ble-unbonded", r.getString("verdict"));
        assertEquals(java.util.Collections.singletonList("L3"), env.rungs);
        assertTrue(r.getBoolean("fixed"));
    }

    @Test public void aLostBondIsNeedsAPersonForAnAutomaticRun() throws Exception {
        env.bonded = false;
        env.echo = DoctorCheck.ECHO_TIMEOUT;
        JSONObject r = doctor.fix(null, "auto");
        assertEquals("ble-unbonded", r.getString("verdict"));
        assertEquals("needs-a-person", r.getString("reason"));
        assertEquals("Tap Fix to pair the tablet with the piano again.", r.getString("advice"));
        assertTrue(env.rungs.isEmpty());
    }

    @Test public void anOrdinaryFailureStartsAtL1() throws Exception {
        env.linked = false;
        doctor.fix(null, "auto");
        assertEquals("L1", env.rungs.get(0));
    }

    @Test public void l4NeedsConfirmAndRunsAlone() throws Exception {
        JSONObject refused = doctor.fix("L4", "route");
        assertFalse(refused.getBoolean("ok"));
        assertEquals("confirm_required", refused.getString("code"));
        assertTrue(env.rungs.isEmpty());
        assertNull("no lease was taken for a refused request", doctor.lease().current());
        env.healsAt = "L4";
        env.linked = false;
        env.speakerNeedsPairing = true;
        JSONObject r = doctor.fix("L4", "route", null, true);
        assertEquals(java.util.Collections.singletonList("L4"), env.rungs);
        assertTrue(r.getBoolean("fixed"));
        assertTrue(r.getBoolean("speakerNeedsPairing"));
    }

    @Test public void speakerNeedsPairingIsReportedOnlyWhenL4Ran() throws Exception {
        env.linked = false;
        env.healsAt = "L1";
        env.speakerNeedsPairing = true;
        assertFalse(doctor.fix(null, "route").has("speakerNeedsPairing"));
    }

    @Test public void anUnknownRungIsRefused() {
        try { doctor.fix("L9", "route"); fail(); } catch (IllegalArgumentException expected) { }
    }

    @Test public void theResultListsEveryRungOfTheRunWithItsOutcome() throws Exception {
        env.linked = false;
        env.healsAt = "L2";
        JSONObject r = doctor.fix(null, "route");
        org.json.JSONArray steps = r.getJSONArray("steps");
        assertEquals(3, steps.length());
        assertEquals("L1", steps.getJSONObject(0).getString("rung"));
        assertFalse(steps.getJSONObject(0).getBoolean("fixed"));
        assertTrue(steps.getJSONObject(0).isNull("error"));
        assertTrue(steps.getJSONObject(0).has("ms"));
        assertEquals("L1b", steps.getJSONObject(1).getString("rung"));
        assertEquals("L2", steps.getJSONObject(2).getString("rung"));
        assertTrue(steps.getJSONObject(2).getBoolean("fixed"));
    }

    @Test public void aFailedRungCarriesItsError() throws Exception {
        env.linked = false;
        env.duringRung = () -> { throw new IllegalStateException("not device owner"); };
        JSONObject r = doctor.fix("L4", "route", null, true);
        assertFalse(r.getBoolean("fixed"));
        assertEquals("not device owner", r.getJSONArray("steps").getJSONObject(0).getString("error"));
    }

    // ── what the page and GET /doctor read ──────────────────────────────────

    @Test public void theSnapshotCarriesTheLeaseTheJamcorderBlockAndTheStepsOfTheLastFix() throws Exception {
        env.clients = 0;
        env.clientsTotal = 1;
        env.mtu = 23;
        env.linked = false;
        doctor.check("timer");
        doctor.lease().take("backend-link", 60_000, "linkCycle");
        JSONObject s = doctor.snapshot();
        assertEquals("backend-link", s.getJSONObject("lease").getString("owner"));
        JSONObject j = s.getJSONObject("jamcorder");
        assertTrue(j.getBoolean("up"));
        assertEquals(1, j.getInt("clients"));
        assertEquals(0, j.getInt("subscribed"));
        assertEquals(23, j.getInt("mtu"));
        doctor.lease().release("backend-link");
        doctor.fix("L2", "route");
        JSONObject after = doctor.snapshot();
        assertTrue(after.isNull("lease"));
        assertEquals("L2", after.getJSONObject("lastFix").getJSONArray("steps").getJSONObject(0).getString("rung"));
        JSONObject page = doctor.summary();
        assertEquals("L2", page.getJSONObject("lastFix").getJSONArray("steps").getJSONObject(0).getString("rung"));
        assertEquals(1, page.getJSONObject("jamcorder").getInt("clients"));
    }

    @Test public void fixingNamesTheRungBeingApplied() throws Exception {
        env.linked = false;
        final String[] seen = new String[2];
        env.duringRung = () -> { if (seen[0] == null) { seen[0] = doctor.summary().optString("fixing"); seen[1] = doctor.snapshot().optString("fixing"); } };
        doctor.fix("L2", "route");
        assertEquals("L2", seen[0]);
        assertEquals("L2", seen[1]);
        assertTrue(doctor.summary().isNull("fixing"));
    }

    @Test public void aProbeThePianoNeverAnswersIsPianoSilentAndNoBluetoothRungRuns() throws Exception {
        FakeEnv env = new FakeEnv();
        env.usbIn = 0; env.usbOut = 157; env.silentPiano = true;
        Lines lines = new Lines();
        PianoDoctor d = new PianoDoctor(env, lines);
        DoctorCheck c = d.check("route");
        assertEquals("piano-silent", c.verdict);
        assertEquals(158, c.usbOutAfter);
        assertEquals(0, c.usbInAfter);
        JSONObject r = d.fix(null, "route");
        assertEquals("piano-silent", r.getString("verdict"));
        assertFalse(r.getBoolean("fixed"));
        assertEquals("needs-a-person", r.getString("reason"));
        assertEquals("The piano stopped answering. Restarting the piano.", r.getString("advice"));
        assertTrue(env.rungs.isEmpty());
        JSONObject j = d.snapshot().getJSONObject("jamcorder");
        assertEquals(0, j.getInt("usbIn"));
        assertTrue(j.getInt("usbOut") > 157);
        assertEquals("piano-silent", lines.last("piano.doctor.check").getString("verdict"));
    }

    @Test public void anAutomaticRunNeverFixesAPianoSilent() {
        FakeEnv env = new FakeEnv();
        env.usbIn = 0; env.usbOut = 157; env.silentPiano = true;
        PianoDoctor d = new PianoDoctor(env, new Lines());
        d.tick(); d.tick(); d.tick();
        assertTrue(env.rungs.isEmpty());
    }

    @Test public void aRouterWithoutUsbCountersFallsThroughToTheBluetoothVerdict() {
        FakeEnv env = new FakeEnv();
        env.silentPiano = true;   // counters stay -1
        assertEquals("ble-zombie", new PianoDoctor(env, new Lines()).check("route").verdict);
    }

    // ── no false alarms: boot grace, confirmation, evidence ─────────────────

    /** incident.opened lines whose verdict is a probe judgement, not an away observation. */
    private int judgedOpens() throws Exception {
        int n = 0;
        for (int i = 0; i < lines.msgs.size(); i++) {
            if (!lines.msgs.get(i).equals("piano.doctor.incident.opened")) continue;
            String v = lines.data.get(i).getString("verdict");
            if (!v.equals("piano-off-usb") && !v.equals("jamcorder-unreachable")) n++;
        }
        return n;
    }

    /** The piano is switched off (an away incident opens), then on again: on USB, taking the probe, not answering yet. */
    private long switchedOffThenOnBooting() {
        env.usbIn = 0; env.usbOut = 100;
        env.now += doctor.tick();
        env.pianoOnUsb = false;
        env.now += doctor.tick();
        assertEquals("piano-off-usb", doctor.incident().verdict);
        env.now += PianoDoctor.FAST_MS;
        env.pianoOnUsb = true;
        env.silentPiano = true;
        return env.now;
    }

    @Test public void offThenOnWithNoEchoDuringGraceOpensNoIncident() throws Exception {
        long back = switchedOffThenOnBooting();
        long next;
        do {
            next = doctor.tick();
            JSONObject s = doctor.summary();
            assertEquals("checking", s.getString("verdict"));
            assertTrue("nothing to tell a person while it boots", s.isNull("advice"));
            assertEquals(PianoDoctor.CONFIRM_MS, next);
            env.now += next;
        } while (env.now - back < PianoDoctor.BOOT_GRACE_MS - PianoDoctor.CONFIRM_MS);
        assertEquals(0, judgedOpens());
        assertEquals("the raw verdict is kept for diagnosis", "piano-silent",
                lines.last("piano.doctor.check").getString("rawVerdict"));
        assertTrue("the backend reads checking, not piano-silent",
                !"piano-silent".equals(doctor.snapshot().getJSONObject("check").getString("verdict")));
    }

    @Test public void graceEndsAtFirstInboundByte() throws Exception {
        switchedOffThenOnBooting();
        env.now += doctor.tick();
        assertEquals("checking", doctor.latest().verdict);
        env.bytes += 40;              // the piano sends: it has booted
        env.silentPiano = false;
        doctor.tick();
        assertEquals("ok", doctor.latest().verdict);
        assertNull(doctor.incident());
        assertEquals("manual: piano power", lines.last("piano.doctor.incident.closed").getString("resolvedBy"));
        assertEquals(0, judgedOpens());
    }

    @Test public void deadPianoStillOpensAfterGraceAndConfirm() throws Exception {
        long back = switchedOffThenOnBooting();
        for (int i = 0; i < 40 && judgedOpens() == 0; i++) env.now += doctor.tick();
        assertEquals(1, judgedOpens());
        JSONObject opened = lines.last("piano.doctor.incident.opened");
        assertEquals("piano-silent", opened.getString("verdict"));
        long at = doctor.incident().openedAt - back;
        assertTrue("not before the grace: " + at, at >= PianoDoctor.BOOT_GRACE_MS);
        assertTrue("one confirm after the grace: " + at, at <= PianoDoctor.BOOT_GRACE_MS + 2 * (PianoDoctor.CONFIRM_MS + PianoDoctor.SILENCE_SETTLE_MS));
        assertEquals("the away incident ended when the piano came back", "manual: piano power",
                lines.last("piano.doctor.incident.closed").getString("resolvedBy"));
        JSONObject s = doctor.summary();
        assertEquals("piano-silent", s.getString("verdict"));
        assertEquals("The piano stopped answering. Restarting the piano.", s.getString("advice"));
    }

    @Test public void singleFailedProbeOpensNoIncident() throws Exception {
        env.now += doctor.tick();
        env.echo = DoctorCheck.ECHO_TIMEOUT;   // one ble-zombie blip
        long next = doctor.tick();
        assertEquals("checking", doctor.summary().getString("verdict"));
        assertEquals(PianoDoctor.CONFIRM_MS, next);
        assertNull(doctor.incident());
        env.echo = DoctorCheck.ECHO_OK;
        env.now += next;
        doctor.tick();
        assertEquals("ok", doctor.summary().getString("verdict"));
        assertEquals(0, lines.count("piano.doctor.incident.opened"));
        assertEquals(1, lines.count("piano.doctor.suspect.cleared"));
        JSONObject cleared = lines.last("piano.doctor.suspect.cleared");
        assertEquals("ble-zombie", cleared.getString("rawVerdict"));
        assertEquals(PianoDoctor.CONFIRM_MS, cleared.getLong("heldMs"));
    }

    @Test public void twoFailingChecksOpenIncidentWithSecondVerdict() throws Exception {
        env.now += doctor.tick();
        env.echo = DoctorCheck.ECHO_TIMEOUT;
        env.now += doctor.tick();
        env.linked = false;                    // the second check finds the link down
        env.autoFix = false;
        long second = env.now;
        doctor.tick();
        assertEquals(1, lines.count("piano.doctor.incident.opened"));
        assertEquals("ble-down", lines.last("piano.doctor.incident.opened").getString("verdict"));
        assertEquals(second, doctor.incident().openedAt);
        assertEquals("the last real verdict, not checking", "ok",
                lines.last("piano.doctor.incident.opened").getString("previousVerdict"));
        assertEquals(0, lines.count("piano.doctor.suspect.cleared"));
    }

    @Test public void personCheckReportsRawVerdict() {
        env.echo = DoctorCheck.ECHO_TIMEOUT;
        DoctorCheck c = doctor.check("route");
        assertEquals("ble-zombie", c.verdict);
        assertNotNull("a person asked: the incident opens at once", doctor.incident());
    }

    @Test public void autoFixNeverRunsOnUnconfirmedVerdict() {
        env.linked = false;
        env.now += doctor.tick();
        assertTrue("one failed check is a suspicion: " + env.rungs, env.rungs.isEmpty());
        assertNull(doctor.incident());
        doctor.tick();
        assertNotNull("the confirming check opens the incident", doctor.incident());
        assertTrue("but a fix waits a minute from the first failure: " + env.rungs, env.rungs.isEmpty());
        env.now += PianoDoctor.INTERVAL_MS;    // the next full check, a minute after the confirming one
        doctor.tick();
        assertEquals("past a minute from the first failure the automatic fix runs", "L1", env.rungs.get(0));
    }

    @Test public void inboundMidiDuringIncidentClosesWithinFastMs() throws Exception {
        env.usbIn = 0; env.usbOut = 100; env.silentPiano = true;
        env.now += doctor.tick();
        long next = doctor.tick();
        assertEquals("piano-silent", doctor.incident().verdict);
        assertEquals("an open incident watches for evidence", PianoDoctor.FAST_MS, next);
        env.now += next;
        int reads = env.routerReads;
        assertEquals(PianoDoctor.FAST_MS, doctor.tick());
        assertEquals("no traffic: no full check", reads, env.routerReads);
        env.now += PianoDoctor.FAST_MS;
        env.silentPiano = false;
        env.bytes += 566;                      // someone plays
        doctor.tick();
        assertNull("closed at once, not on the next minute", doctor.incident());
        assertEquals("evidence", lines.last("piano.doctor.check").getString("source"));
    }

    @Test public void trafficAFailingCheckAlreadySawDoesNotReProbeEveryFewSeconds() {
        env.autoFix = false;
        env.echo = DoctorCheck.ECHO_TIMEOUT;   // keys arrive but the probe is lost: a one-way link
        env.now += doctor.tick();
        env.bytes += 50;
        assertEquals(PianoDoctor.INTERVAL_MS, doctor.tick());
        assertEquals("ble-zombie", doctor.incident().verdict);
        env.now += PianoDoctor.FAST_MS;
        env.bytes += 50;
        int reads = env.routerReads;
        long next = doctor.tick();
        assertEquals("no new full check", reads, env.routerReads);
        assertEquals("the next full check waits for the minute", PianoDoctor.INTERVAL_MS - PianoDoctor.FAST_MS, next);
    }

    @Test public void aPageCheckOnAHealthyLinkWithOneLostEchoOpensNoIncident() throws Exception {
        env.now += doctor.tick();
        env.echo = DoctorCheck.ECHO_TIMEOUT;   // the test note's re-check loses one echo
        env.bytes += 50;                       // while the piano is sending
        DoctorCheck c = doctor.check("page");
        assertEquals("checking", c.verdict);
        assertNull(doctor.incident());
        assertTrue(doctor.suspectPending());
        assertTrue(doctor.summary().isNull("advice"));
        env.echo = DoctorCheck.ECHO_OK;
        env.now += PianoDoctor.CONFIRM_MS;
        assertEquals("ok", doctor.confirmSuspect().verdict);
        assertEquals(0, lines.count("piano.doctor.incident.opened"));
        assertEquals(1, lines.count("piano.doctor.suspect.cleared"));
        assertNull("nothing left to confirm", doctor.confirmSuspect());
    }

    @Test public void aPageCheckFailureConfirmedFiveSecondsLaterOpensTheIncident() throws Exception {
        env.now += doctor.tick();
        env.echo = DoctorCheck.ECHO_TIMEOUT;
        doctor.check("page");
        env.now += PianoDoctor.CONFIRM_MS;
        assertEquals("ble-zombie", doctor.confirmSuspect().verdict);
        assertEquals(1, lines.count("piano.doctor.incident.opened"));
    }

    @Test public void aStalledSchedulerStillConfirmsADeadLink() throws Exception {
        env.autoFix = false;
        env.now += doctor.tick();
        env.echo = DoctorCheck.ECHO_TIMEOUT;
        doctor.tick();                         // suspicion
        env.now += 10 * 60_000L;               // the tablet slept; the next tick is ten minutes late
        doctor.tick();
        assertNotNull("two failing checks in a row confirm, however far apart", doctor.incident());
        assertEquals("ble-zombie", lines.last("piano.doctor.incident.opened").getString("verdict"));
    }

    @Test public void theBootGraceRunsOnTheMonotonicClock() throws Exception {
        switchedOffThenOnBooting();
        env.now += doctor.tick();
        env.wallJump = 2 * 60 * 60_000L;       // the wall clock jumps two hours
        env.now += doctor.tick();
        env.now += doctor.tick();              // on the wall clock, the grace would be over and this the confirm
        assertEquals("still in the grace", "checking", doctor.latest().verdict);
        assertEquals(0, judgedOpens());
    }

    @Test public void aPersonsFixWhileThePianoBootsRunsNoRung() throws Exception {
        switchedOffThenOnBooting();
        env.now += doctor.tick();
        JSONObject r = doctor.fix(null, "page");
        assertFalse(r.getBoolean("fixed"));
        assertEquals("checking", r.getString("reason"));
        assertTrue(env.rungs.isEmpty());
        assertEquals(0, judgedOpens());
    }

    @Test public void twoTapsInsideOneBlipAreOneFailure() throws Exception {
        env.now += doctor.tick();
        env.echo = DoctorCheck.ECHO_TIMEOUT;
        assertEquals("checking", doctor.check("page").verdict);
        env.now += 1_000;                      // the second tap, a second later
        assertEquals("checking", doctor.check("page").verdict);
        assertNull("not a confirmation: too soon after the suspicion", doctor.incident());
        env.echo = DoctorCheck.ECHO_OK;
        env.now += PianoDoctor.CONFIRM_MS;
        assertEquals("ok", doctor.confirmSuspect().verdict);
        assertEquals(0, lines.count("piano.doctor.incident.opened"));
    }

    @Test public void aSuspicionPendingWhenThePianoPowersOffIsDropped() throws Exception {
        env.now += doctor.tick();
        env.echo = DoctorCheck.ECHO_TIMEOUT;
        env.now += doctor.tick();
        assertTrue(doctor.suspectPending());
        env.pianoOnUsb = false;
        env.now += doctor.tick();
        assertFalse(doctor.suspectPending());
        env.now += PianoDoctor.FAST_MS;
        env.pianoOnUsb = true;                 // back on, the probe still failing: booting
        env.now += doctor.tick();
        env.now += doctor.tick();
        assertEquals("a fresh start, inside the grace", "checking", doctor.latest().verdict);
        assertEquals(0, judgedOpens());
    }

    @Test public void aSuspicionPendingWhenTheMidiSwitchGoesOffIsDroppedAndTheNextStartHasGrace() throws Exception {
        env.now += doctor.tick();
        env.echo = DoctorCheck.ECHO_TIMEOUT;
        env.now += doctor.tick();
        assertTrue(doctor.suspectPending());
        doctor.paused();                       // the MIDI switch went off
        assertFalse(doctor.suspectPending());
        assertNull(doctor.confirmSuspect());
        env.now += 10 * 60_000L;               // switched on again later; the link still failing at first
        env.now += doctor.tick();
        env.now += doctor.tick();
        assertEquals("not a confirmation of the old suspicion: a fresh start with grace", "checking", doctor.latest().verdict);
        assertEquals(0, lines.count("piano.doctor.incident.opened"));
    }

    /** The router hangs: its API and its Bluetooth stop, and it still answers ping (2026-12-31). */
    private void hang() { env.routerUp = false; env.linked = false; env.now += doctor.tick(); }

    @Test public void aPersonsFixOnAHungRouterTriesBluetoothAndThenSaysWhatToDo() throws Exception {
        hang();
        env.now += DoctorCheck.BOX_RESTART_MS;
        JSONObject r = doctor.fix(null, "page");
        assertEquals("[L1, L1b, L2]", env.rungs.toString());
        assertFalse(r.getBoolean("fixed"));
        assertEquals("box-unreachable", r.getString("reason"));
        assertEquals(3, r.getJSONArray("steps").length());
        assertTrue(r.getString("advice"), r.getString("advice").contains("frozen"));
        JSONObject summary = doctor.summary();
        assertEquals("the page matches the fix to the incident", summary.getString("incidentId"), summary.getJSONObject("lastFix").getString("incidentId"));
        assertEquals("hung", summary.getJSONObject("jamcorder").getString("box"));
        assertTrue(summary.getString("advice").contains("Unplug"));
    }

    @Test public void aFixHealsALinkWhoseRouterApiIsDead() throws Exception {
        hang();
        env.healsAt = "L1";
        JSONObject r = doctor.fix(null, "page");
        assertTrue(r.getBoolean("fixed"));
        assertEquals("ok", r.getString("after"));
        assertNull("working notes end the incident", doctor.incident());
    }

    @Test public void pairingIsNeverForgottenWhileTheRouterIsAway() throws Exception {
        hang();
        assertEquals("needs-a-person", doctor.fix("L3", "route").getString("reason"));
        assertEquals("needs-a-person", doctor.fix("L4", "page", null, true).getString("reason"));
        assertTrue(env.rungs.toString(), env.rungs.isEmpty());
    }

    @Test public void nothingAutomaticRunsForAHungRouterAndItsAdviceAges() throws Exception {
        hang();
        assertTrue(doctor.summary().getString("advice").contains("Wait a minute"));
        for (int i = 0; i < 60; i++) env.now += doctor.tick();
        assertTrue(env.rungs.toString(), env.rungs.isEmpty());
        assertTrue(doctor.summary().getString("advice").contains("Unplug"));
        env.routerUp = true; env.linked = true;
        env.now += PianoDoctor.INTERVAL_MS;
        doctor.tick();
        hang();
        assertTrue("a new outage starts over", doctor.summary().getString("advice").contains("Wait a minute"));
    }

    /** Android's MIDI service hangs: the link's thread never returns, with the router healthy (2027-01-01). */
    private void freeze() { env.linked = false; env.stuck = true; }

    @Test public void aFrozenTabletIsRestartedByAPersonsFixAndNotCalledFixed() throws Exception {
        freeze();
        JSONObject r = doctor.fix(null, "page");
        assertEquals("tablet-stuck", r.getString("verdict"));
        assertEquals("[tablet-restart]", env.rungs.toString());
        assertEquals("restarting", r.getString("reason"));
        assertFalse(r.getBoolean("fixed"));
        assertFalse(lines.last("piano.doctor.fix.result").getBoolean("fixed"));
    }

    @Test public void aFrozenTabletThatMayNotRestartItselfSaysWhatToDo() throws Exception {
        freeze();
        env.mayRestart = false;
        JSONObject r = doctor.fix(null, "page");
        assertEquals("needs-a-person", r.getString("reason"));
        assertTrue(r.getString("advice").contains("power button"));
    }

    @Test public void unattendedItRestartsOnlyWithThePageHiddenAndNeverInALoop() {
        freeze();
        for (int i = 0; i < 20; i++) env.now += doctor.tick();
        assertTrue("someone is looking at the page: " + env.rungs, env.rungs.isEmpty());
        env.pageVisible = false;
        env.now += doctor.tick();
        assertEquals("[tablet-restart]", env.rungs.toString());

        FakeEnv fresh = new FakeEnv();   // it has only just started, and it is frozen again
        fresh.uptime = 60_000;
        fresh.linked = false; fresh.stuck = true; fresh.pageVisible = false;
        PianoDoctor again = new PianoDoctor(fresh, lines);
        while (fresh.uptimeMs() < PianoDoctor.RESTART_MIN_UPTIME_MS) { assertTrue("no loop: " + fresh.rungs, fresh.rungs.isEmpty()); fresh.now += again.tick(); }
        for (int i = 0; i < 3; i++) fresh.now += again.tick();
        assertEquals("[tablet-restart]", fresh.rungs.toString());
    }

    @Test public void aHungRouterIsNamedBeforeAFrozenTablet() {
        freeze();
        env.routerUp = false;
        env.now += doctor.tick();
        assertEquals("jamcorder-unreachable", doctor.latest().verdict);
        env.routerUp = true;
        env.now += PianoDoctor.INTERVAL_MS;
        assertEquals("tablet-stuck", doctor.check("route").verdict);
    }
}
