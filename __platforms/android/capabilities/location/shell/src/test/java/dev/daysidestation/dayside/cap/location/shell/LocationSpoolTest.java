package dev.daysidestation.dayside.cap.location.shell;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

public class LocationSpoolTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    @Test public void aFixCarriesNullForEveryUnknownReadingAndAnIdOfInstallAndTime() throws Exception {
        JSONObject fix = LocationSpool.fix("0123456789ab", "fix", 1_796_000_000_000L, 47.6, -122.3, 12f, null, null, null, 0.64f);
        assertEquals("p-0123456789ab-1796000000000", fix.getString("id"));
        assertEquals("2026-11-30T00:53:20.000Z", fix.getString("at"));
        assertTrue(fix.isNull("altitudeM"));
        assertTrue(fix.isNull("speedMps"));
        assertTrue(fix.isNull("bearing"));
        assertEquals(12.0, fix.getDouble("accuracyM"), 0.001);
        assertEquals(0.64, fix.getDouble("battery"), 0.001);
        JSONObject beat = LocationSpool.fix("0123456789ab", "heartbeat", 5L, 1, 2, null, null, null, null, null);
        assertTrue(beat.getString("id").startsWith("h-"));
        JSONObject fence = LocationSpool.geofence("0123456789ab", "home", "enter", 7L, null, null, null);
        assertEquals("e-0123456789ab-7-home-enter", fence.getString("id"));
        assertFalse(fence.has("lat"));
    }

    @Test public void takenLinesAreForgottenAndAnUnfinishedTakeComesBackFirst() throws Exception {
        File dir = tmp.newFolder();
        LocationSpool.append(dir, Arrays.asList(new JSONObject().put("id", "a"), new JSONObject().put("id", "b")));
        assertTrue(LocationSpool.waiting(dir));
        List<JSONObject> first = LocationSpool.take(dir);
        assertEquals(2, first.size());
        // The payload died before it queued them: a receiver appends meanwhile, and both come back in order.
        LocationSpool.append(dir, Collections.singletonList(new JSONObject().put("id", "c")));
        List<JSONObject> again = LocationSpool.take(dir);
        assertEquals(3, again.size());
        assertEquals("a", again.get(0).getString("id"));
        assertEquals("c", again.get(2).getString("id"));
        LocationSpool.taken(dir);
        assertFalse(LocationSpool.waiting(dir));
        assertTrue(LocationSpool.take(dir).isEmpty());
    }

    @Test public void theInstallIdIsMadeOnceAndTheActivityDefaultsToUnknown() throws Exception {
        File dir = tmp.newFolder();
        String id = LocationSpool.installId(dir);
        assertTrue(id.matches("[0-9a-f]{12}"));
        assertEquals(id, LocationSpool.installId(dir));
        assertEquals("unknown", LocationSpool.activity(dir));
        LocationSpool.setActivity(dir, "in_vehicle");
        assertEquals("in_vehicle", LocationSpool.activity(dir));
        assertFalse(LocationSpool.requests(dir).optBoolean("trail"));
        LocationSpool.writeRequests(dir, new JSONObject().put("trail", true));
        assertTrue(LocationSpool.requests(dir).getBoolean("trail"));
    }
}
