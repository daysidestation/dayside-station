package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.util.List;

public class ShelfTilesTest {
    private static JSONObject it(String id, String kind, String type) throws Exception {
        return new JSONObject().put("id", id).put("kind", kind).put("type", type).put("title", "T " + id);
    }

    @Test public void pinsComeFirstAndAPinnedPlayIsNotShownTwice() throws Exception {
        JSONObject shelf = new JSONObject()
                .put("pinned", new JSONArray().put(it("plex:1", "item", "movie")))
                .put("played", new JSONArray().put(it("plex:2", "item", "movie")).put(it("plex:1", "item", "movie")));
        List<ShelfTiles.Tile> tiles = ShelfTiles.of(shelf);
        assertEquals(2, tiles.size());
        assertTrue(tiles.get(0).pinned);
        assertEquals("Unpin", tiles.get(0).pinAction());
        assertEquals("Pin", tiles.get(1).pinAction());
        assertEquals("plex:2", tiles.get(1).id);
    }

    @Test public void aShowCarriesOnInsideItsQueueAndAnAlbumQueues() throws Exception {
        JSONObject shelf = new JSONObject().put("played", new JSONArray()
                .put(it("plex:59493", "collection", "show").put("lastContentId", "plex:266154"))
                .put(it("plex:album", "collection", "album"))
                .put(it("plex:bare", "collection", "show"))
                .put(it("plex:671918#2", "item", "movie")));
        List<ShelfTiles.Tile> tiles = ShelfTiles.of(shelf);
        // The show's queue from the episode played here last: never the episode alone (a one-item queue, no Next).
        assertEquals("p:plex:266154|plex:59493", tiles.get(0).mediaId);
        assertArrayEquals(new String[] { "queue", "plex:59493", "plex:266154" }, Starting.screenLoad(tiles.get(0).mediaId));
        assertEquals("c:plex:album", tiles.get(1).mediaId);
        assertEquals("a show with no last episode plays from home's start", "c:plex:bare", tiles.get(2).mediaId);
        assertEquals("p:plex:671918#2", tiles.get(3).mediaId);
        assertArrayEquals(new String[] { "play", "plex:671918#2", "" }, Starting.screenLoad(tiles.get(3).mediaId));
    }

    @Test public void atMostTwoRowsOfFour() throws Exception {
        JSONArray played = new JSONArray();
        for (int i = 0; i < 12; i++) played.put(it("plex:" + i, "item", "movie"));
        assertEquals(ShelfTiles.MAX, ShelfTiles.of(new JSONObject().put("played", played)).size());
        assertEquals(8, ShelfTiles.MAX);
    }
}
