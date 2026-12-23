package dev.daysidestation.dayside.cap.mediaservice;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

public class LevelMediaTest {
    @Test public void theLevelAskedForLongestAgoIsDropped() throws Exception {
        LevelMedia held = new LevelMedia(2);
        JSONObject block = new JSONObject().put("terms", new JSONObject());
        held.note("plex:1", block);
        held.note("plex:2", block);
        assertSame(block, held.get("plex:1"));
        held.note("plex:3", block);
        assertNull(held.get("plex:2"));
        assertNotNull(held.get("plex:1"));
        held.note("plex:1", null);
        assertNull("an answer without words leaves none", held.get("plex:1"));
    }

    @Test public void anUnsureBlockNeverReplacesASureOne() throws Exception {
        LevelMedia held = new LevelMedia(2);
        JSONObject sure = new JSONObject("{\"terms\":{\"kind\":\"course\"}}"), unsure = new JSONObject("{\"terms\":{\"kind\":\"show\",\"unsure\":true}}");
        held.note("plex:1", unsure);
        assertSame("the only one there is", unsure, held.get("plex:1"));
        held.note("plex:1", sure);
        assertSame(sure, held.get("plex:1"));
        held.note("plex:1", unsure);
        assertSame(sure, held.get("plex:1"));
    }
}
