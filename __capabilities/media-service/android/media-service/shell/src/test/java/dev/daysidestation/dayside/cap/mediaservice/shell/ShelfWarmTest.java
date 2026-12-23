package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Before;
import org.junit.Test;

/** The Library's shelves, warm: a first page asked for ahead stands in for a few minutes. */
public class ShelfWarmTest {
    @Before public void empty() { ShelfWarm.clear(); }

    @Test public void aWarmPageStandsInUntilItIsStale() {
        String k = ShelfWarm.key("c:shelf:movies", "library-movies");
        ShelfWarm.put(k, "{\"ok\":true,\"items\":[]}", 1000);
        assertEquals("{\"ok\":true,\"items\":[]}", ShelfWarm.fresh(k, 1000 + ShelfWarm.FRESH_MS));
        assertNull(ShelfWarm.fresh(k, 1001 + ShelfWarm.FRESH_MS));
        assertNull(ShelfWarm.fresh(k, 1002));   // gone once stale
    }

    @Test public void onlyAnAnswerWithRowsIsKeptAndTheOldestGoFirst() {
        ShelfWarm.put("a|", "{\"ok\":false}", 1);
        assertNull(ShelfWarm.fresh("a|", 1));
        for (int i = 0; i <= ShelfWarm.MAX; i++) ShelfWarm.put("s" + i + "|", "{\"items\":[]}", 1);
        assertNull(ShelfWarm.fresh("s0|", 1));
        assertEquals("{\"items\":[]}", ShelfWarm.fresh("s" + ShelfWarm.MAX + "|", 1));
    }

    @Test public void videoShelvesAskAsVideo() {
        assertEquals("library-shows", ShelfWarm.videoKind("library-shows"));
        assertNull(ShelfWarm.videoKind("library"));
        assertNull(ShelfWarm.videoKind(null));
    }

    private static org.json.JSONObject page(String level, String row) throws Exception {
        return new org.json.JSONObject("{\"ok\":true,\"media\":{\"terms\":" + level + "},\"items\":[{\"id\":\"c:plex:1\"},{\"id\":\"c:plex:2\",\"media\":{\"terms\":" + row + "}}]}");
    }

    /** A page whose name or any row home was not sure of is asked for again when it is opened. */
    @Test public void anUnsurePageIsNotKept() throws Exception {
        String sure = "{\"kind\":\"course\"}", unsure = "{\"kind\":\"show\",\"unsure\":true}";
        org.junit.Assert.assertTrue(ShelfWarm.keeps(page(sure, sure)));
        org.junit.Assert.assertFalse("the level", ShelfWarm.keeps(page(unsure, sure)));
        org.junit.Assert.assertFalse("a row", ShelfWarm.keeps(page(sure, unsure)));
        org.junit.Assert.assertTrue("no words at all is an older home", ShelfWarm.keeps(new org.json.JSONObject("{\"ok\":true,\"items\":[{\"id\":\"c:plex:1\"}]}")));
        org.junit.Assert.assertFalse(ShelfWarm.keeps(new org.json.JSONObject("{\"ok\":true,\"items\":[],\"offline\":true}")));
        org.junit.Assert.assertFalse(ShelfWarm.keeps(new org.json.JSONObject("{\"ok\":false}")));
    }

    @Test public void bothWarmersAsk() throws Exception {
        String browse = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/BrowseActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertEquals(2, browse.split("ShelfWarm\\.put\\(", -1).length - 1);
        assertEquals(2, browse.split("ShelfWarm\\.keeps\\(a\\)", -1).length - 1);
    }
}
