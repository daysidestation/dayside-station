package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class ShowContextTest {
    private static JSONObject reply(JSONObject currentItem) throws Exception {
        JSONObject item = new JSONObject().put("queueItemId", "q1").put("contentId", "plex:266154").put("title", "Shadowlands")
                .put("parentId", "59494").put("grandparentTitle", "Bluey (2018)");
        JSONObject snap = new JSONObject().put("state", "playing").put("currentItem", currentItem)
                .put("queue", new JSONObject().put("currentIndex", 0).put("items", new JSONArray().put(item)))
                .put("config", new JSONObject().put("shuffle", true));
        return new JSONObject().put("ok", true).put("status", 200).put("snapshot", snap);
    }

    @Test public void theSnapshotsCurrentItemNamesTheShowAndSeason() throws Exception {
        JSONObject cur = new JSONObject().put("contentId", "plex:266154").put("showId", "plex:59493").put("seasonId", "plex:59494")
                .put("showTitle", "Bluey (2018)").put("seasonTitle", "Season 1");
        ScreenSnapshot s = ScreenSnapshot.parse(reply(cur));
        assertEquals("plex:59493", s.context.showId);
        assertEquals("plex:59494", s.context.seasonId);
        assertEquals("Season 1", s.context.seasonTitle);
        assertTrue("the snapshot's shuffle is the button's state", s.shuffle);
        assertEquals("c:plex:59494", ShowContext.page(s.context.seasonId));
        // Through the session extra and back.
        assertEquals(s.context, ShowContext.decode(s.context.encode()));
    }

    @Test public void rawQueueFieldsAreNeverReadAndMissingIdsAreNone() throws Exception {
        ScreenSnapshot s = ScreenSnapshot.parse(reply(new JSONObject().put("contentId", "plex:266154")));
        assertSame(ShowContext.NONE, s.context);
        assertEquals("", s.context.encode());
        assertSame(ShowContext.NONE, ShowContext.decode(""));
        assertSame(ShowContext.NONE, ShowContext.decode("not json"));
    }

    @Test public void oneIdIsEnoughAndABadIdIsNone() throws Exception {
        ShowContext season = ShowContext.of(new JSONObject().put("seasonId", "plex:59494").put("showId", "59493"));
        assertTrue(season.hasSeason());
        assertFalse("a raw id is not a content id", season.hasShow());
        assertEquals("", season.showTitle);
    }
}
