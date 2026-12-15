package dev.daylightstation.daylight.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** A shelf in panels (owner, 2026-12-15): Collections 188 · Movies 3652 · Genres 35 · Decades 14. */
public class ShelfPanelsTest {
    private static JSONArray movies() throws Exception {
        return new JSONArray()
                .put(new JSONObject().put("id", "c:shelf:movies/collections").put("title", "Collections").put("count", 188))
                .put(new JSONObject().put("id", "c:shelf:movies/movies").put("title", "Movies").put("count", 3652))
                .put(new JSONObject().put("id", "c:shelf:movies/genres").put("title", "Genres").put("count", 35))
                .put(new JSONObject().put("id", "c:shelf:movies/decades").put("title", "Decades"));
    }

    @Test public void aPanelBelongsToItsShelf() {
        assertEquals("c:shelf:movies", ShelfPanels.root("c:shelf:movies"));
        assertEquals("c:shelf:movies", ShelfPanels.root("c:shelf:movies/genres"));
        assertNull(ShelfPanels.root("c:plex:library/sections/6/all?genre=4493"));
        assertNull(ShelfPanels.root("c:shelf:"));
        assertNull(ShelfPanels.root(null));
        assertTrue(ShelfPanels.isPanelOf("c:shelf:movies/genres", "c:shelf:movies"));
        assertFalse(ShelfPanels.isPanelOf("c:shelf:movies", "c:shelf:movies"));
        assertFalse(ShelfPanels.isPanelOf("c:shelf:moviesx/genres", "c:shelf:movies"));
    }

    @Test public void theShelfItselfIsTheFirstTab() throws Exception {
        assertEquals(0, ShelfPanels.indexOf(movies(), "c:shelf:movies"));
        assertEquals(2, ShelfPanels.indexOf(movies(), "c:shelf:movies/genres"));
        assertEquals(-1, ShelfPanels.indexOf(movies(), "c:plex:5"));
        assertEquals(-1, ShelfPanels.indexOf(null, "c:shelf:movies"));
    }

    @Test public void aTabSaysItsTitleAndCount() throws Exception {
        assertEquals("188 Collections", ShelfPanels.label(movies().getJSONObject(0)));
        assertEquals("no count known: the title alone", "Movies", ShelfPanels.label(new JSONObject().put("title", "Movies").put("count", JSONObject.NULL)));
        assertEquals("Decades", ShelfPanels.label(movies().getJSONObject(3)));
    }

    @Test public void aShelfOpensOnItsLastPanel() {
        assertEquals("c:shelf:movies/genres", ShelfPanels.opening("c:shelf:movies", "c:shelf:movies/genres"));
        assertEquals("none kept", "c:shelf:movies", ShelfPanels.opening("c:shelf:movies", null));
        assertEquals("another shelf's", "c:shelf:movies", ShelfPanels.opening("c:shelf:movies", "c:shelf:shows/genres"));
        assertEquals("a panel asked for is that panel", "c:shelf:movies/decades", ShelfPanels.opening("c:shelf:movies/decades", "c:shelf:movies/genres"));
        assertEquals("c:plex:5", ShelfPanels.opening("c:plex:5", "c:shelf:movies/genres"));
    }

    @Test public void aSwipeStopsAtEitherEnd() throws Exception {
        assertEquals(1, ShelfPanels.step(movies(), 0, 1));
        assertEquals(-1, ShelfPanels.step(movies(), 0, -1));
        assertEquals(-1, ShelfPanels.step(movies(), 3, 1));
        assertEquals(-1, ShelfPanels.step(null, 0, 1));
    }
}
