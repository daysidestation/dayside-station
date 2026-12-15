package dev.daysidestation.dayside.cap.location;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.cap.location.shell.LocationEngineGms;
import dev.daysidestation.dayside.cap.location.shell.LocationSpool;
import dev.daysidestation.dayside.core.CoreRuntime;
import dev.daysidestation.dayside.core.SettingsRegistry;
import dev.daysidestation.dayside.core.SpecialPermissions;
import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.testing.FakeContext;
import dev.daysidestation.dayside.core.testing.FakeShell;
import dev.daysidestation.dayside.core.testing.TestCore;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicLong;

public class LocationCapabilityTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    /** The phone, as far as the capability can see it. */
    static final class FakeEngine implements LocationEngine {
        JSONObject applied = new JSONObject();
        boolean appliedNull;
        int applies;
        boolean watching;
        JSONArray fences = new JSONArray();
        int stops;
        int heartbeatMin;
        JSONObject table;
        JSONObject permissions;
        String activity = "unknown";
        final List<JSONObject> spool = new ArrayList<>();
        boolean network = true;

        FakeEngine(boolean granted) throws Exception {
            permissions = new JSONObject();
            for (String step : new String[] { "fine", "background", "activity", "notifications", "batteryExempt", "locationOn" }) permissions.put(step, granted);
        }

        @Override public boolean apply(JSONObject row) { applies++; appliedNull = row == null; applied = row; return true; }
        @Override public boolean watchActivity(boolean on) { watching = on; return true; }
        @Override public boolean setFences(JSONArray f) { fences = f == null ? new JSONArray() : f; return true; }
        @Override public void stopAll() { stops++; watching = false; fences = new JSONArray(); applied = null; appliedNull = true; }
        @Override public void scheduleHeartbeat(int minutes) { heartbeatMin = minutes; }
        @Override public void writeTable(JSONObject t) { table = t; }
        @Override public JSONObject permissions() { return permissions; }
        @Override public String activity() { return activity; }
        @Override public List<JSONObject> take() { return new ArrayList<>(spool); }
        @Override public void taken() { spool.clear(); }
        @Override public String installId() { return LocationQueueTest.INSTALL; }
        @Override public boolean onWifi(String ssid) { return false; }
        @Override public boolean networkUp() { return network; }
        @Override public String appVersion() { return "0.1-phone.test"; }
    }

    private static final String PLACES = "{\"places\":[{\"id\":\"home\",\"name\":\"Home\",\"kind\":\"home\",\"lat\":47.6,\"lng\":-122.3,"
            + "\"radiusM\":120,\"geofence\":true},{\"id\":\"school\",\"kind\":\"school\",\"lat\":47.7,\"lng\":-122.4,\"radiusM\":100,\"geofence\":true}],"
            + "\"etag\":\"\\\"places-3\\\"\"}";

    private CoreRuntime core;
    private final AtomicLong now = new AtomicLong(LocationQueueTest.T0);

    private LocationCapability capability(FakeEngine engine, FakeHttp http) throws Exception {
        core = TestCore.create(tmp.newFolder());
        LocationCapability cap = new LocationCapability(engine, http, tmp.newFolder(), now::get, () -> "tok-1");
        core.add(cap);
        core.prepare(new JSONObject());
        core.settings().set(Backend.USER, "kim");
        core.settings().set(Backend.BASE_URL, "https://home.example");
        // The notifications capability declares the switches on a device.
        for (String id : new String[] { "location", "location-background", "activity" }) {
            core.settings().declare(SpecialPermissions.switchKey(id), SettingsRegistry.Type.BOOLEAN, true);
        }
        return cap;
    }

    /** Spec item 15, and the profile switch. */
    @Test public void aPassRegistersTheHomeFenceFromPlacesAndTheCurrentActivitysRequest() throws Exception {
        FakeEngine engine = new FakeEngine(true);
        FakeHttp http = new FakeHttp().get(200, PLACES);
        LocationCapability cap = capability(engine, http);
        cap.pass();
        assertTrue(engine.watching);
        assertEquals(1, engine.fences.length());
        assertEquals("home", engine.fences.getJSONObject(0).getString("id"));
        assertEquals(120, engine.fences.getJSONObject(0).getDouble("radiusM"), 0.01);
        assertEquals("Bearer tok-1", http.calls.get(0).headers.get("Authorization"));
        assertTrue(http.calls.get(0).url.endsWith("/api/v1/location/places?user=kim"));
        assertEquals(60, engine.heartbeatMin);
        // Unknown samples as walking (balanced).
        assertEquals(Profiles.BALANCED_POWER, engine.applied.getInt("priority"));
        assertTrue(engine.table.getBoolean("trail"));
        assertTrue("the shell half watches the activity after a reboot", engine.table.getBoolean("activity"));
        // The shell half applies the same rows by itself on each transition.
        for (String activity : Profiles.ACTIVITIES) {
            Profiles.Request want = Profiles.forState("balanced", activity, false);
            JSONObject row = LocationEngineGms.rowFor(engine.table, activity);
            assertEquals(activity, want == null ? null : want.toJson().toString(), row == null ? null : row.toString());
        }
        // A setting change rewrites the table on the next pass; the fence list is not asked for again yet.
        engine.activity = "in_vehicle";
        core.settings().set(LocationCapability.PROFILE, "precise");
        cap.pass();
        assertEquals(15_000L, engine.applied.getLong("intervalMs"));
        assertEquals("precise", engine.table.getString("profile"));
        assertEquals(1, http.calls.size());
    }

    @Test public void stopLeavesTheRequestsAndTurningTheTrailOffStopsThem() throws Exception {
        FakeEngine engine = new FakeEngine(true);
        LocationCapability cap = capability(engine, new FakeHttp().get(200, PLACES));
        cap.pass();
        cap.stop();
        assertEquals("the trail goes on while the payload is not loaded", 0, engine.stops);
        assertTrue(engine.watching);
        core.settings().set(LocationCapability.TRAIL, false);
        cap.pass();
        assertEquals(1, engine.stops);
        assertFalse(engine.table.getBoolean("trail"));
    }

    @Test public void withoutAllTheTimeNothingIsRequested() throws Exception {
        FakeEngine engine = new FakeEngine(false);
        LocationCapability cap = capability(engine, new FakeHttp().get(200, PLACES));
        cap.pass();
        assertFalse(engine.watching);
        assertEquals(0, engine.applies);
        JSONObject status = TestCore.get(core, "/location/status");
        assertFalse(status.getBoolean("armed"));
    }

    @Test public void storeUnconfiguredKeepsTheQueueAndWaitsAsAsked() throws Exception {
        FakeEngine engine = new FakeEngine(true);
        FakeHttp http = new FakeHttp().get(200, PLACES)
                .post(503, "{\"ok\":false,\"error\":\"store_unconfigured\",\"retryAfterSeconds\":3600}")
                .post(200, "{\"ok\":true,\"stored\":true,\"duplicate\":false}");
        LocationCapability cap = capability(engine, http);
        engine.spool.add(LocationSpool.geofence(LocationQueueTest.INSTALL, "home", "exit", now.get(), 47.6, -122.3, 25f));
        engine.spool.addAll(LocationQueueTest.fixes(now.get(), 3, 1000));
        long next = cap.pass();
        assertEquals("the event closed the batch, which was sent once", 1, http.posts().size());
        assertEquals(now.get() + 3_600_000L, next);
        assertTrue(engine.spool.isEmpty());
        JSONObject status = TestCore.get(core, "/location/status");
        assertEquals(1, status.getInt("batches"));
        // Nothing is sent before the hour is up.
        now.addAndGet(60_000L);
        cap.pass();
        assertEquals(1, http.posts().size());
        now.addAndGet(3_600_000L);
        cap.pass();
        assertEquals(2, http.posts().size());
        String first = new JSONObject(http.posts().get(0).body).getString("batchId");
        assertEquals("the same batch id again", first, new JSONObject(http.posts().get(1).body).getString("batchId"));
        JSONObject client = new JSONObject(http.posts().get(1).body).getJSONObject("client");
        assertEquals("balanced", client.getString("profile"));
        assertTrue(client.getJSONObject("permissions").getBoolean("background"));
        assertEquals(0, TestCore.get(core, "/location/status").getInt("batches"));
    }

    @Test public void offlineSendsNothingAndCountsNothing() throws Exception {
        FakeEngine engine = new FakeEngine(true);
        engine.network = false;
        FakeHttp http = new FakeHttp().get(200, PLACES);
        LocationCapability cap = capability(engine, http);
        engine.spool.add(LocationSpool.geofence(LocationQueueTest.INSTALL, "home", "enter", now.get(), null, null, null));
        cap.pass();
        assertTrue(http.posts().isEmpty());
        assertEquals(1, TestCore.get(core, "/location/status").getInt("batches"));
    }

    @Test public void withNoAndroidContextNothingStartsAndNoThreadIsLeft() throws Exception {
        CoreRuntime bare = TestCore.create(tmp.newFolder());
        LocationCapability cap = new LocationCapability();
        bare.add(cap);
        bare.prepare(new JSONObject());
        cap.start();
        assertEquals(0, FakeContext.liveThreads(LocationCapability.WORKER));
        cap.stop();
        assertEquals(0, TestCore.get(bare, "/location/status").getInt("waiting"));
    }

    @Test public void switchedOffTakesNoFixesAndSendsNothingAndOnAgainResumes() throws Exception {
        for (String id : new String[] { "location", "location-background" }) {
            tmp.delete();
            tmp.create();
            FakeEngine engine = new FakeEngine(true);
            FakeHttp http = new FakeHttp().get(200, PLACES).post(200, "{\"ok\":true,\"stored\":true,\"duplicate\":false}");
            LocationCapability cap = capability(engine, http);
            cap.pass();
            core.settings().set(SpecialPermissions.switchKey(id), false);
            engine.spool.add(LocationSpool.geofence(LocationQueueTest.INSTALL, "home", "exit", now.get(), 47.6, -122.3, 25f));
            cap.pass();
            assertEquals(id, 1, engine.stops);
            assertFalse(id, engine.table.getBoolean("trail"));
            assertEquals(id + ": nothing taken from the spool", 1, engine.spool.size());
            assertTrue(id, http.posts().isEmpty());
            assertFalse(TestCore.get(core, "/location/status").getBoolean("armed"));
            List<String> notes = ((FakeShell) core.shell()).notes;
            assertTrue(notes.toString(), notes.contains("LOCATION not recording: switched off on This device"));
            // Every later pass while off does the same, and says it once.
            cap.pass();
            assertEquals(1, engine.stops);
            assertEquals(1, java.util.Collections.frequency(notes, "LOCATION not recording: switched off on This device"));
            // On again: armed and sending at the next pass.
            core.settings().set(SpecialPermissions.switchKey(id), true);
            cap.pass();
            assertTrue(id, engine.watching);
            assertTrue(id, engine.table.getBoolean("trail"));
            assertTrue(id, engine.spool.isEmpty());
            assertEquals(id, 1, http.posts().size());
        }
    }

    /** A backlog of batches stops at the batch on its way when the person switches off. */
    @Test public void switchedOffWhileABacklogIsSendingSendsNoFurtherBatch() throws Exception {
        FakeEngine engine = new FakeEngine(true);
        FakeHttp http = new FakeHttp().get(200, PLACES)
                .post(200, "{\"ok\":true,\"stored\":true,\"duplicate\":false}")
                .post(200, "{\"ok\":true,\"stored\":true,\"duplicate\":false}");
        LocationCapability cap = capability(engine, http);
        // Two batches wait while the phone is offline.
        engine.network = false;
        engine.spool.add(LocationSpool.geofence(LocationQueueTest.INSTALL, "home", "exit", now.get(), 47.6, -122.3, 25f));
        cap.pass();
        engine.spool.add(LocationSpool.geofence(LocationQueueTest.INSTALL, "home", "enter", now.get() + 1, 47.6, -122.3, 25f));
        cap.pass();
        assertEquals(2, TestCore.get(core, "/location/status").getInt("batches"));
        engine.network = true;
        http.onPost = () -> core.settings().set(SpecialPermissions.switchKey("location"), false);
        cap.pass();
        assertEquals("the batch already on its way, and no other", 1, http.posts().size());
        assertEquals(1, TestCore.get(core, "/location/status").getInt("batches"));
    }

    @Test public void activitySwitchedOffWatchesNoTransitionsAndSamplesAsUnknown() throws Exception {
        FakeEngine engine = new FakeEngine(true);
        engine.activity = "in_vehicle";
        FakeHttp http = new FakeHttp().get(200, PLACES).post(200, "{\"ok\":true,\"stored\":true,\"duplicate\":false}");
        LocationCapability cap = capability(engine, http);
        core.settings().set(SpecialPermissions.switchKey("activity"), false);
        engine.spool.add(LocationSpool.geofence(LocationQueueTest.INSTALL, "home", "exit", now.get(), 47.6, -122.3, 25f));
        cap.pass();
        assertFalse(engine.watching);
        assertFalse("the shell half watches no activity after a reboot either", engine.table.getBoolean("activity"));
        assertEquals(Profiles.forState("balanced", "unknown", false).toJson().toString(), engine.applied.toString());
        assertEquals("the trail is still kept", 1, http.posts().size());
        assertEquals("unknown", new JSONObject(http.posts().get(0).body).getJSONObject("client").getString("activity"));
        assertEquals("unknown", TestCore.get(core, "/location/status").getString("activity"));
        // On again: the transitions are watched at the next pass.
        core.settings().set(SpecialPermissions.switchKey("activity"), true);
        cap.pass();
        assertTrue(engine.watching);
        assertTrue(engine.table.getBoolean("activity"));
    }

    /** The This device page reads this through the LocationStatus service. */
    @Test public void theStatusSaysWhatTheTrailIsDoingAndTheServiceAnswersTheSame() throws Exception {
        FakeEngine engine = new FakeEngine(true);
        FakeHttp http = new FakeHttp().get(200, PLACES)
                .post(403, "{\"ok\":false,\"error\":\"device_not_allowed\"}")
                .post(200, "{\"ok\":true,\"stored\":true,\"duplicate\":false}");
        LocationCapability cap = capability(engine, http);
        dev.daysidestation.dayside.core.spi.LocationStatus service = core.services().find(dev.daysidestation.dayside.core.spi.LocationStatus.class);
        assertNotNull(service);
        cap.pass();
        assertEquals("sending", service.status().getString("state"));
        engine.spool.add(LocationSpool.geofence(LocationQueueTest.INSTALL, "home", "exit", now.get(), 47.6, -122.3, 25f));
        cap.pass();
        JSONObject refused = TestCore.get(core, "/location/status");
        assertEquals("refused", refused.getString("state"));
        assertEquals("not_allowed", refused.getString("detail"));
        // Accepted later: sending again, the refusal forgotten.
        now.addAndGet(RETRY_WAIT_MS);
        cap.pass();
        assertEquals("sending", service.status().getString("state"));
        assertEquals("", service.status().getString("detail"));
        core.settings().set(SpecialPermissions.switchKey("location"), false);
        cap.pass();
        assertEquals("off", service.status().getString("state"));
    }

    private static final long RETRY_WAIT_MS = LocationCapability.RETRY_CAP_MS + 1;

    @Test public void withoutAllTheTimeTheStateIsStopped() throws Exception {
        LocationCapability cap = capability(new FakeEngine(false), new FakeHttp().get(200, PLACES));
        cap.pass();
        assertEquals("stopped", TestCore.get(core, "/location/status").getString("state"));
    }

    @Test public void aRefusedNoticeOpensPermissionsAndData() throws Exception {
        FakeEngine engine = new FakeEngine(true);
        FakeHttp http = new FakeHttp().get(200, PLACES).post(403, "{\"ok\":false,\"error\":\"device_not_allowed\"}");
        LocationCapability cap = capability(engine, http);
        List<String> posted = new ArrayList<>();
        core.services().provide(dev.daysidestation.dayside.core.spi.LocalNotices.class, new dev.daysidestation.dayside.core.spi.LocalNotices() {
            @Override public void post(String id, String channel, String title, String text, String linkUri) { posted.add(id + " " + linkUri); }
            @Override public void cancel(String id) { }
        });
        engine.spool.add(LocationSpool.geofence(LocationQueueTest.INSTALL, "home", "exit", now.get(), 47.6, -122.3, 25f));
        cap.pass();
        assertEquals(java.util.Arrays.asList("location-refused dayside://settings/location"), posted);
    }

    /** Nothing is being sent once the person switches off, so "Location not sent" goes. */
    @Test public void switchingLocationOffCancelsTheRefusedNotice() throws Exception {
        FakeEngine engine = new FakeEngine(true);
        FakeHttp http = new FakeHttp().get(200, PLACES).post(403, "{\"ok\":false,\"error\":\"device_not_allowed\"}");
        LocationCapability cap = capability(engine, http);
        List<String> cancelled = new ArrayList<>();
        core.services().provide(dev.daysidestation.dayside.core.spi.LocalNotices.class, new dev.daysidestation.dayside.core.spi.LocalNotices() {
            @Override public void post(String id, String channel, String title, String text, String linkUri) { }
            @Override public void cancel(String id) { cancelled.add(id); }
        });
        engine.spool.add(LocationSpool.geofence(LocationQueueTest.INSTALL, "home", "exit", now.get(), 47.6, -122.3, 25f));
        cap.pass();
        assertTrue(cancelled.isEmpty());
        core.settings().set(SpecialPermissions.switchKey("location"), false);
        cap.pass();
        assertEquals(java.util.Arrays.asList(LocationCapability.REFUSED_NOTICE), cancelled);
    }
}
