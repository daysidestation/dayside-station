package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.junit.Test;

/** The pickers' order is decided before the sheet draws, and a fresh answer never moves a tile (the owner's "dance"). */
public class PickerOrderTest {
    private static List<String> sorted(List<String> configured, Map<String, PickerOrder.Activity> now, String current) {
        return PickerOrder.sort(configured, id -> id, id -> now.getOrDefault(id, PickerOrder.Activity.IDLE), current);
    }

    @Test public void currentFirstThenContentThenIdleInConfiguredOrder() {
        List<String> configured = Arrays.asList("livingroom", "office", "portal", "tablet", "kitchen", "garage");
        Map<String, PickerOrder.Activity> now = new HashMap<>();
        now.put("tablet", PickerOrder.Activity.PAUSED);
        now.put("kitchen", PickerOrder.Activity.PLAYING);
        now.put("garage", PickerOrder.Activity.PLAYING);
        now.put("livingroom", PickerOrder.Activity.OFF);
        assertEquals(Arrays.asList("portal", "kitchen", "garage", "tablet", "livingroom", "office"), sorted(configured, now, "portal"));
        assertEquals("the current one leads even when it plays", Arrays.asList("garage", "kitchen", "tablet", "livingroom", "office", "portal"),
                sorted(configured, now, "garage"));
    }

    @Test public void tiesKeepTheConfiguredOrder() {
        List<String> configured = Arrays.asList("c", "a", "b");
        Map<String, PickerOrder.Activity> now = new HashMap<>();
        for (String id : configured) now.put(id, PickerOrder.Activity.PLAYING);
        assertEquals(configured, sorted(configured, now, "none"));
        now.clear();
        assertEquals(configured, sorted(configured, now, null));
    }

    @Test public void aSnapshotsActivity() throws Exception {
        assertEquals(PickerOrder.Activity.IDLE, PickerOrder.of(null));
        assertEquals(PickerOrder.Activity.PAUSED, PickerOrder.of(ScreenSnapshot.parse(new org.json.JSONObject(
                "{\"ok\":true,\"status\":200,\"snapshot\":{\"state\":\"paused\",\"currentItem\":{\"contentId\":\"plex:1\"}}}"))));
        assertEquals(PickerOrder.Activity.PLAYING, PickerOrder.of(ScreenSnapshot.parse(new org.json.JSONObject(
                "{\"ok\":true,\"status\":200,\"snapshot\":{\"state\":\"playing\",\"currentItem\":{\"contentId\":\"plex:1\"}}}"))));
        assertEquals(PickerOrder.Activity.OFF, PickerOrder.of(ScreenSnapshot.parse(new org.json.JSONObject("{\"ok\":true,\"status\":503}"))));
        assertEquals(PickerOrder.Activity.IDLE, PickerOrder.of(ScreenSnapshot.parse(new org.json.JSONObject("{\"ok\":true,\"status\":204}"))));
    }

    private static String picker() throws Exception {
        return new String(Files.readAllBytes(Paths.get("src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/TargetPicker.java")),
                StandardCharsets.UTF_8);
    }

    /** Opening with a cached snapshot: the rows are sorted and bound from it before the sheet shows (the first frame). */
    @Test public void theSheetDrawsInItsFinalOrderFromTheCache() throws Exception {
        String src = picker();
        int show = src.indexOf("sheet.show();"), sort = src.indexOf("PickerOrder.sort(");
        assertTrue("sorted from the cache", sort > 0 && sort < show);
        assertTrue("each row bound from its cached snapshot", src.contains("ScreenMemory.recall("));
        assertFalse("no layout animation on the grid or the lists", src.contains("new android.animation.LayoutTransition()"));
    }

    /** A fresh answer while the sheet is open changes the tile's contents in place: it is never filed again. */
    @Test public void aMidSheetUpdateChangesContentsNotPositions() throws Exception {
        String src = picker();
        int at = src.indexOf("main.post(() -> {\n                    answer[0] = encoded;");
        assertTrue(at > 0);
        String answered = src.substring(at, src.indexOf("});\n            });", at));
        assertTrue(answered.contains("row.bind("));
        assertFalse("never moved", answered.contains("file("));
        assertTrue("the order is logged", src.contains(".put(\"order\""));
    }
}
