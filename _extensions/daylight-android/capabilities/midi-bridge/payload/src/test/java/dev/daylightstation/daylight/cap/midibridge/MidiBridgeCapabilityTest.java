package dev.daylightstation.daylight.cap.midibridge;

import static org.junit.Assert.*;

import dev.daylightstation.daylight.core.CoreRuntime;
import dev.daylightstation.daylight.core.StatusBoard;
import dev.daylightstation.daylight.core.spi.BluetoothRole;
import dev.daylightstation.daylight.core.testing.TestCore;

import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.util.Collections;

public class MidiBridgeCapabilityTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    private CoreRuntime registered() throws Exception {
        CoreRuntime core = TestCore.create(tmp.newFolder());
        new MidiBridgeCapability().register(core);
        return core;
    }

    @Test public void declaresItsSettingsAndOffersTheMidiRole() throws Exception {
        CoreRuntime core = registered();
        assertEquals(15000, core.settings().get("midi.scanTimeoutMs"));
        BluetoothRole role = core.services().find(BluetoothRole.class);
        assertEquals("midi", role.profile());
        assertFalse(role.present());
        assertEquals("", role.connectedAddress());
        assertTrue("with no connector there is no scan to pause", role.pauseDiscovery());
    }

    @Test public void routesAnswerAsTheBridgeDidBeforeTheLinkExists() throws Exception {
        CoreRuntime core = registered();
        assertEquals("no_connector", TestCore.post(core, "/connect").getString("error"));
        assertEquals("no_connector", TestCore.post(core, "/forget").getString("error"));
        assertEquals("loopback not started", TestCore.get(core, "/loopback").getString("error"));
        assertEquals("missing hex", TestCore.post(core, "/midi/send").getString("error"));
        JSONObject odd = TestCore.call(core, "GET", "/midi/send", Collections.singletonMap("hex", "F0 4"), null);
        assertTrue(odd.getString("error").contains("odd number of hex digits"));
        assertEquals(404, TestCore.post(core, "/reset").getInt("_status"));
        assertEquals("not_ready", TestCore.get(core, "/doctor").getString("error"));
        assertEquals("not_ready", TestCore.post(core, "/doctor/check").getString("error"));
    }

    @Test public void theHeartbeatSaysTheLinkIsDownWhenThereIsNone() throws Exception {
        CoreRuntime core = registered();
        JSONObject beat = core.status().collect(StatusBoard.Surface.HEARTBEAT, new JSONObject());
        assertEquals("none", beat.getString("ble"));
        assertEquals("DOWN", beat.getString("linkVerdict"));
        assertFalse(beat.getBoolean("midiWriteOpen"));
    }

    @Test public void everyRouteTheOldBridgesClientsUseIsRegistered() throws Exception {
        CoreRuntime core = registered();
        for (String route : new String[] {
                "POST /connect", "POST /forget", "POST /scan",        // pbctl
                "GET /midi/tap",                                       // bridgeMidiTap.js
                "GET /midi/send", "POST /midi/send",                   // bridgeMidiOut.js, pbctl
                "GET /doctor", "POST /doctor/check", "POST /doctor/fix", // the piano doctor
                "POST /doctor/lease", "POST /doctor/lease/release",      // the repair lease
                "GET /loopback", "POST /loopback",                     // pbctl, backend health probe
                "POST /tone",                                          // pbctl
                "POST /midi/gatt",                                     // GATT cache check and refresh
        }) {
            assertTrue(route, core.router().routes().contains(route));
        }
    }

    // ── the repair lease routes ─────────────────────────────────────────────

    private static JSONObject post(CoreRuntime core, String path, String... kv) throws Exception {
        java.util.Map<String, String> q = new java.util.LinkedHashMap<>();
        for (int i = 0; i < kv.length; i += 2) q.put(kv[i], kv[i + 1]);
        return TestCore.call(core, "POST", path, q, null);
    }

    @Test public void theLeaseIsTakenExtendedRefusedPreemptedAndReleasedOverHttp() throws Exception {
        CoreRuntime core = registered();
        JSONObject taken = post(core, "/doctor/lease", "owner", "backend-link", "ttlMs", "30000", "rung", "linkCycle");
        assertTrue(taken.getBoolean("ok"));
        assertEquals("backend-link", taken.getJSONObject("lease").getString("owner"));
        assertEquals("linkCycle", taken.getJSONObject("lease").getString("rung"));
        assertFalse(taken.has("preempted"));
        assertTrue(post(core, "/doctor/lease", "owner", "backend-link").getBoolean("ok"));

        JSONObject busy = post(core, "/doctor/lease", "owner", "backend-speaker");
        assertEquals(409, busy.getInt("_status"));
        assertFalse(busy.getBoolean("ok"));
        assertEquals("busy", busy.getString("code"));
        assertEquals("backend-link", busy.getJSONObject("lease").getString("owner"));

        JSONObject pre = post(core, "/doctor/lease", "owner", "doctor-person");
        assertEquals(200, pre.getInt("_status"));
        assertEquals("backend-link", pre.getString("preempted"));

        assertFalse(post(core, "/doctor/lease/release", "owner", "backend-link").getBoolean("released"));
        assertTrue(post(core, "/doctor/lease/release", "owner", "doctor-person").getBoolean("released"));
        assertEquals(400, post(core, "/doctor/lease", "owner", "nobody").getInt("_status"));
        assertEquals(400, post(core, "/doctor/lease").getInt("_status"));
    }

    @Test public void theDefaultTtlIsTwoMinutes() throws Exception {
        CoreRuntime core = registered();
        org.json.JSONObject lease = post(core, "/doctor/lease", "owner", "backend-link").getJSONObject("lease");
        assertEquals(120_000, lease.getLong("expiresAt") - lease.getLong("startedAt"), 50);
    }

    @Test public void guardedRoutesRefuseWhileAnotherOwnerHoldsTheLease() throws Exception {
        CoreRuntime core = registered();
        for (String route : new String[] { "/connect", "/forget" }) {
            assertEquals("free: runs as before", "no_connector", post(core, route).getString("error"));
        }
        post(core, "/doctor/lease", "owner", "doctor-person", "rung", "L3");
        for (String route : new String[] { "/connect", "/forget" }) {
            JSONObject busy = post(core, route);
            assertEquals(route, 409, busy.getInt("_status"));
            assertEquals(route, "busy", busy.getString("code"));
            assertEquals("doctor-person", busy.getJSONObject("lease").getString("owner"));
            assertEquals("another owner's lease does not open it", 409, post(core, route, "lease", "backend-link").getInt("_status"));
            assertEquals("the holder runs", "no_connector", post(core, route, "lease", "doctor-person").getString("error"));
            assertEquals("force overrides", "no_connector", post(core, route, "force", "1").getString("error"));
        }
    }

    @Test public void gattIsGuardedOnlyWhenItRefreshesOrWrites() throws Exception {
        CoreRuntime core = registered();
        post(core, "/doctor/lease", "owner", "backend-link");
        assertEquals("a read changes nothing", "no_connector", post(core, "/midi/gatt").getString("error"));
        assertEquals(409, post(core, "/midi/gatt", "refresh", "1").getInt("_status"));
        assertEquals(409, post(core, "/midi/gatt", "write", "90 3C 7F").getInt("_status"));
        assertEquals("no_connector", post(core, "/midi/gatt", "refresh", "1", "lease", "backend-link").getString("error"));
        assertEquals("no_connector", post(core, "/midi/gatt", "refresh", "1", "force", "1").getString("error"));
    }

    @Test public void theGateOtherCapabilitiesAskAnswersFromTheSameLease() throws Exception {
        CoreRuntime core = registered();
        dev.daylightstation.daylight.core.spi.RepairLeaseGate gate =
                core.services().find(dev.daylightstation.daylight.core.spi.RepairLeaseGate.class);
        assertNull(gate.refusal(null, false, "/bluetooth/pair"));
        post(core, "/doctor/lease", "owner", "backend-speaker");
        assertEquals("busy", gate.refusal(null, false, "/bluetooth/pair").getString("code"));
        assertNull(gate.refusal("backend-speaker", false, "/bluetooth/pair"));
        assertNull(gate.refusal(null, true, "/bluetooth/pair"));
    }

    @Test public void startWithoutAnAndroidContextDoesNothingAndStopTwiceIsSafe() throws Exception {
        CoreRuntime core = TestCore.create(tmp.newFolder());
        MidiBridgeCapability midi = new MidiBridgeCapability();
        midi.register(core);
        midi.start();
        assertEquals("not_ready", TestCore.get(core, "/midi/tap").getString("error"));
        midi.stop();
        midi.stop();
    }

    /** The piano's heartbeat body lost these fields when the heartbeat moved to core; this is where they come back. */
    @Test public void aLinkContributesEveryMidiFieldTheOldHeartbeatSent() throws Exception {
        CoreRuntime core = TestCore.create(tmp.newFolder());
        MidiBridgeCapability midi = new MidiBridgeCapability();
        midi.register(core);
        midi.useLinkForTest(MidiLink.forTest(new MidiConfig(core.settings()), core.notes(), core.socket()));

        JSONObject beat = core.status().collect(StatusBoard.Surface.HEARTBEAT, new JSONObject());
        for (String field : new String[] { "ble", "bleUptimeS", "bleReconnects", "midiWriteOpen", "midiInOpen",
                "outVerified", "loopRttMs", "loopMisses", "linkVerdict" }) {
            assertTrue(field, beat.has(field));
        }
        // No connector in a JVM test: the values are the old heartbeat's for a bridge with no BLE link.
        assertEquals("none", beat.getString("ble"));
        assertEquals(0, beat.getLong("bleUptimeS"));
        assertEquals(0, beat.getInt("bleReconnects"));
        assertFalse(beat.getBoolean("midiInOpen"));
        assertFalse(beat.getBoolean("outVerified"));
        assertEquals(-1, beat.getLong("loopRttMs"));
        assertEquals("DOWN", beat.getString("linkVerdict"));
        assertFalse(beat.has("_errors"));
    }

    @Test public void statusCarriesTheFieldsTheBackendHealthProbeReads() throws Exception {
        CoreRuntime core = registered();
        JSONObject status = core.status().collect(StatusBoard.Surface.STATUS, new JSONObject());
        assertTrue(status.isNull("ble"));
        assertFalse(status.getJSONObject("midiWrite").getBoolean("open"));
        assertTrue(status.getJSONObject("midiWrite").isNull("lastError"));
    }

    // ── a real start, over a fake Android context ───────────────────────────

    /**
     * The JVM has no MIDI service, so a real start builds the link and stops where a
     * device without one would, before any connector exists. The connector's own
     * threads, scans and ports are on the on-device list.
     */
    @Test public void aRealStartWithNoMidiServiceBuildsTheLinkAndStopDropsIt() throws Exception {
        java.io.File dir = tmp.newFolder();
        dev.daylightstation.daylight.core.testing.FakeContext ctx = new dev.daylightstation.daylight.core.testing.FakeContext(dir);
        CoreRuntime core = TestCore.createWithContext(dir, ctx);
        try {
            MidiBridgeCapability midi = new MidiBridgeCapability();
            core.add(midi);
            core.prepare(new JSONObject());
            JSONObject before = TestCore.post(core, "/loopback");
            midi.start();
            JSONObject running = TestCore.post(core, "/loopback");
            assertNotEquals("the loopback route has a link to ask now", before.toString(), running.toString());
            assertEquals("write_port_closed", running.getString("reason"));
            assertTrue(ctx.receivers.isEmpty());
            midi.stop();
            assertEquals("and has none again after stop", before.toString(), TestCore.post(core, "/loopback").toString());
            assertEquals("the doctor's thread ended with the link", 0,
                    dev.daylightstation.daylight.core.testing.FakeContext.liveThreads("PianoBridge-doctor"));
            midi.stop();
        } finally {
            TestCore.releaseMainThread();
        }
    }

    // ── the page's check and its one confirm ───────────────────────────────

    /** Records what was scheduled instead of running it. */
    static final class Recorder implements MidiBridgeCapability.Later {
        final java.util.List<Long> delays = new java.util.ArrayList<>();
        final java.util.List<Runnable> jobs = new java.util.ArrayList<>();
        @Override public void after(long ms, Runnable job) { delays.add(ms); jobs.add(job); }
    }

    @Test public void aPageCheckThatRaisesASuspicionSchedulesExactlyOneConfirmFiveSecondsLater() {
        PianoDoctorTest.FakeEnv env = new PianoDoctorTest.FakeEnv();
        PianoDoctorTest.Lines lines = new PianoDoctorTest.Lines();
        PianoDoctor d = new PianoDoctor(env, lines);
        env.now += d.tick();
        env.echo = DoctorCheck.ECHO_TIMEOUT;
        Recorder later = new Recorder();
        MidiBridgeCapability.pageCheck(d, "page", later);
        assertEquals(Collections.singletonList(PianoDoctor.CONFIRM_MS), later.delays);
        env.now += 1_000;
        MidiBridgeCapability.pageCheck(d, "page", later);   // a second tap inside the same blip
        assertEquals("still one confirm", 1, later.delays.size());
        env.now += PianoDoctor.CONFIRM_MS;
        later.jobs.get(0).run();
        assertNotNull("the confirm ran and the link is still dead", d.incident());
        assertEquals("confirm", d.latest().source);
    }

    @Test public void aPassingPageCheckSchedulesNothing() {
        PianoDoctorTest.FakeEnv env = new PianoDoctorTest.FakeEnv();
        PianoDoctor d = new PianoDoctor(env, new PianoDoctorTest.Lines());
        Recorder later = new Recorder();
        MidiBridgeCapability.pageCheck(d, "page", later);
        assertTrue(later.delays.isEmpty());
    }
}
