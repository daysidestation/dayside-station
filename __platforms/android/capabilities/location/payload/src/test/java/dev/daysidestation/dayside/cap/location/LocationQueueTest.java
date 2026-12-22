package dev.daysidestation.dayside.cap.location;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.cap.location.shell.LocationSpool;

import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;

public class LocationQueueTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    static final String INSTALL = "0123456789ab";
    static final long T0 = 1_796_000_000_000L;

    static List<JSONObject> fixes(long fromMs, int n, long stepMs) {
        List<JSONObject> out = new ArrayList<>();
        for (int i = 0; i < n; i++) out.add(LocationSpool.fix(INSTALL, "fix", fromMs + i * stepMs, 47.6, -122.3, 10f, null, null, null, null));
        return out;
    }

    static List<JSONObject> heartbeats(long fromMs, int n, long stepMs) {
        List<JSONObject> out = new ArrayList<>();
        for (int i = 0; i < n; i++) out.add(LocationSpool.fix(INSTALL, "heartbeat", fromMs + i * stepMs, 47.6, -122.3, null, null, null, null, null));
        return out;
    }

    /** Spec item 12. */
    @Test public void aRestartMidUploadResendsTheSameBatchId() throws Exception {
        File dir = tmp.newFolder();
        LocationQueue q = new LocationQueue(dir, INSTALL);
        q.add(fixes(T0, 3, 1000), T0);
        q.close();
        LocationQueue.Batch out = q.next();
        assertNotNull(out);
        // The process dies with the batch out and no answer.
        LocationQueue after = new LocationQueue(dir, INSTALL);
        LocationQueue.Batch again = after.next();
        assertEquals(out.batchId, again.batchId);
        assertEquals(3, again.points.length());
        // A batch closed after the restart never reuses the id.
        after.add(fixes(T0 + 10_000, 1, 1000), T0);
        after.close();
        after.done(again.batchId);
        assertNotEquals(out.batchId, after.next().batchId);
    }

    @Test public void aBatchClosesAt200PointsAfter15MinutesOrAtAnEvent() throws Exception {
        LocationQueue q = new LocationQueue(tmp.newFolder(), INSTALL);
        q.add(fixes(T0, 199, 1000), T0);
        assertEquals(0, q.batches());
        q.add(fixes(T0 + 500_000, 1, 1000), T0);
        assertEquals("200 points close a batch", 1, q.batches());

        q.add(fixes(T0 + 600_000, 2, 1000), T0 + 600_000);
        assertFalse(q.closeIfDue(T0 + 600_000 + LocationQueue.BATCH_AGE_MS - 1));
        assertTrue("its oldest point is 15 minutes old", q.closeIfDue(T0 + 600_000 + LocationQueue.BATCH_AGE_MS));
        assertEquals(2, q.batches());

        q.add(Collections.singletonList(LocationSpool.geofence(INSTALL, "home", "exit", T0 + 700_000, 47.6, -122.3, 20f)), T0 + 700_000);
        assertEquals("an event closes its batch at once", 3, q.batches());
    }

    @Test public void anIdAlreadyInTheOpenBatchIsNotAddedTwice() throws Exception {
        LocationQueue q = new LocationQueue(tmp.newFolder(), INSTALL);
        assertEquals(2, q.add(fixes(T0, 2, 1000), T0));
        assertEquals(0, q.add(fixes(T0, 2, 1000), T0));
        assertEquals(2, q.depth());
    }

    @Test public void refusedPointsAreKeptAsideAndTheRestAreGone() throws Exception {
        LocationQueue q = new LocationQueue(tmp.newFolder(), INSTALL);
        List<JSONObject> lines = fixes(T0, 4, 1000);
        q.add(lines, T0);
        q.close();
        LocationQueue.Batch b = q.next();
        q.parkSome(b.batchId, new HashSet<>(Collections.singletonList(lines.get(1).getString("id"))), "HTTP 422");
        assertNull(q.next());
        assertEquals(1, q.parked());
        assertEquals(0, q.depth());
    }

    @Test public void a413SplitsTheBatchUnderNewIdsAndA400ParksIt() throws Exception {
        LocationQueue q = new LocationQueue(tmp.newFolder(), INSTALL);
        q.add(fixes(T0, 10, 1000), T0);
        q.close();
        String id = q.next().batchId;
        q.split(id);
        assertEquals(2, q.batches());
        LocationQueue.Batch first = q.next();
        assertNotEquals(id, first.batchId);
        assertEquals(5, first.points.length());
        q.park(first.batchId, "HTTP 400 invalid_batch");
        assertEquals(1, q.batches());
        assertEquals(1, q.parked());
    }

    @Test public void aboveTheCapHeartbeatsGoFirstThenOldFixesAreThinned() throws Exception {
        LocationQueue q = new LocationQueue(tmp.newFolder(), INSTALL, 300);
        q.add(heartbeats(T0, 100, 3_600_000), T0);
        q.close();
        q.add(fixes(T0, 200, 30_000), T0);
        assertEquals(300, q.depth());
        q.add(fixes(T0 + 10_000_000, 50, 30_000), T0);
        assertTrue(q.depth() <= 300);
        // Heartbeats went first: 50 of them.
        int beats = 0;
        LocationQueue.Batch oldest = q.next();
        for (int i = 0; i < oldest.points.length(); i++) if ("heartbeat".equals(oldest.points.getJSONObject(i).getString("kind"))) beats++;
        assertEquals(50, beats);

        LocationQueue thin = new LocationQueue(tmp.newFolder(), INSTALL, 250);
        thin.add(fixes(T0, 200, 30_000), T0);
        thin.add(fixes(T0 + 10_000_000, 100, 30_000), T0);
        assertTrue("fixes 30 s apart are thinned to one every 5 minutes", thin.depth() <= 250);
    }
}
