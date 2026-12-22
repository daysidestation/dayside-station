package dev.daysidestation.dayside.cap.pushreceiver;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;

import java.io.File;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;

public class CarRouterTest {
    private final List<String> phone = new ArrayList<>();
    private final List<String> car = new ArrayList<>();
    private boolean projecting;
    private boolean carWorks = true;
    private File state;
    private CarRouter router;

    private final PushRenderer phoneRenderer = new PushRenderer() {
        @Override public Result post(JSONObject n) { phone.add(n.optString("title")); return new Result(true, "heads-up", "heads-up", null); }
        @Override public void cancel(String id) { }
        @Override public void dismiss(String tag) { }
        @Override public void outcome(String tag, String notificationId, String text) { }
        @Override public void restore(String tag) { }
    };

    @Before public void setUp() throws Exception {
        state = new File(Files.createTempDirectory("car").toFile(), CarRouter.STATE_FILE);
        router = new CarRouter(phoneRenderer, n -> { if (carWorks) car.add(n.optJSONObject("car").optString("spoken")); return carWorks; },
                () -> projecting, state, line -> { });
    }

    private static JSONObject push(String id, String title, String mode, String spoken) throws Exception {
        JSONObject n = new JSONObject().put("id", id).put("title", title).put("body", "b");
        if (mode != null) n.put("car", new JSONObject().put("mode", mode).put("spoken", spoken == null ? JSONObject.NULL : spoken));
        return n;
    }

    @Test public void offTheCarEveryPushGoesToThePhone() throws Exception {
        router.post(push("1", "Garage open", "speak", "The garage is open."));
        router.post(push("2", "Worksheet passed", "hold", null));
        assertEquals(java.util.Arrays.asList("Garage open", "Worksheet passed"), phone);
        assertTrue(car.isEmpty());
    }

    @Test public void whileProjectingSpeakGoesToTheCarHoldWaitsNeverStaysOnThePhone() throws Exception {
        projecting = true;
        PushRenderer.Result spoken = router.post(push("1", "Garage open", "speak", "The garage is open."));
        PushRenderer.Result held = router.post(push("2", "Worksheet passed", "hold", null));
        router.post(push("3", "Build failed", "never", null));
        router.post(push("4", "Old producer", null, null));
        assertEquals(java.util.Arrays.asList("The garage is open."), car);
        assertEquals(java.util.Arrays.asList("Build failed"), phone);
        assertEquals("car", spoken.rendered);
        assertTrue(held.shown);
        assertEquals("held", held.rendered);
        assertEquals(2, router.readHeld().length());
    }

    @Test public void aSpokenPushWithoutTextIsHeld() throws Exception {
        projecting = true;
        router.post(push("1", "Garage open", "speak", " "));
        assertTrue(car.isEmpty());
        assertEquals(1, router.readHeld().length());
    }

    @Test public void aCarMessageThatCannotBePostedShowsOnThePhone() throws Exception {
        projecting = true;
        carWorks = false;
        router.post(push("1", "Garage open", "speak", "The garage is open."));
        assertEquals(java.util.Arrays.asList("Garage open"), phone);
    }

    @Test public void theDriveEndsWithOneSummaryCardAndAnEmptyList() throws Exception {
        projecting = true;
        for (int i = 1; i <= 7; i++) router.post(push(String.valueOf(i), "Update " + i, "hold", null));
        projecting = false;
        router.projectionEnded();
        assertEquals(1, phone.size());
        assertEquals("7 updates while you drove", phone.get(0));
        assertEquals(0, router.readHeld().length());
        router.projectionEnded();
        assertEquals(1, phone.size());
    }

    @Test public void theSummaryListsTheNewestTitles() throws Exception {
        org.json.JSONArray held = new org.json.JSONArray();
        for (int i = 1; i <= 7; i++) held.put(new JSONObject().put("id", String.valueOf(i)).put("title", "Update " + i));
        JSONObject s = CarRouter.summary(held);
        assertEquals("Update 7\nUpdate 6\nUpdate 5\nUpdate 4\nUpdate 3\nand 2 more", s.getString("body"));
        assertEquals(CarRouter.SUMMARY_TAG, s.getJSONObject("presentation").getString("tag"));
    }

    @Test public void theHeldListKeepsTheNewest() throws Exception {
        projecting = true;
        for (int i = 1; i <= CarRouter.MAX_HELD + 5; i++) router.post(push(String.valueOf(i), "U" + i, "hold", null));
        assertEquals(CarRouter.MAX_HELD, router.readHeld().length());
        assertEquals("U" + (CarRouter.MAX_HELD + 5), router.readHeld().getJSONObject(CarRouter.MAX_HELD - 1).getString("title"));
    }
}
