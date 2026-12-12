package dev.daylightstation.daylight.cap.mediaservice;

import static org.junit.Assert.*;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** Home's Library answer read into the phone's tiles (phone 395). */
public class LibraryShelvesTest {
    @Test public void theContractIsReadIntoTilesAndChips() throws Exception {
        JSONObject page = LibraryShelves.parse(new JSONObject(MediaServiceCapabilityTest.SHELVES), null);
        JSONArray groups = page.getJSONArray("groups");
        assertEquals("Watch", groups.getJSONObject(0).getString("title"));
        JSONObject films = groups.getJSONObject(0).getJSONArray("shelves").getJSONObject(0);
        assertEquals("films", films.getString("key"));
        assertEquals("Evenings", films.getString("word"));
        assertEquals("https://home.example/api/v1/static/img/library/shelves/films.png", films.getString("art"));
        assertEquals(12, films.getInt("count"));
        // The Other group's tile: home's word and art are null.
        JSONObject other = groups.getJSONObject(1).getJSONArray("shelves").getJSONObject(0);
        assertEquals("Workouts", other.getString("title"));
        assertEquals("", other.getString("word"));
        assertFalse(other.has("art"));
        assertEquals("library", other.getString("pageKind"));
        assertEquals("c:shelf:plex:10", other.getString("id"));
        assertEquals(2, other.getJSONArray("covers").length());
        assertEquals("Playlists", page.getJSONArray("lists").getJSONObject(0).getString("title"));
        assertEquals("playlist", page.getJSONArray("lists").getJSONObject(0).getString("icon"));
        assertEquals(2, LibraryShelves.count(groups));
    }

    @Test public void untrustworthyEntriesAreLeftOut() throws Exception {
        JSONObject answer = new JSONObject().put("groups", new JSONArray()
                .put(new JSONObject().put("title", "Empty").put("shelves", new JSONArray()
                        .put(new JSONObject().put("key", "").put("title", "No key"))
                        .put(new JSONObject().put("key", "x").put("title", "")))))
                .put("lists", new JSONArray().put(new JSONObject().put("id", "javascript:alert(1)").put("title", "Bad")));
        JSONObject page = LibraryShelves.parse(answer, null);
        assertEquals("a group with no tile left is dropped", 0, page.getJSONArray("groups").length());
        assertEquals("a list that is not household content is dropped", 0, page.getJSONArray("lists").length());
        // Covers: https only, at most four.
        JSONArray covers = new JSONArray().put("http://plain.example/a.jpg").put("https://h/1").put("https://h/2").put("https://h/3").put("https://h/4").put("https://h/5");
        JSONObject one = LibraryShelves.parse(new JSONObject().put("groups", new JSONArray().put(new JSONObject().put("title", "G")
                .put("shelves", new JSONArray().put(new JSONObject().put("key", "k").put("title", "K").put("covers", covers))))), null);
        assertEquals(4, one.getJSONArray("groups").getJSONObject(0).getJSONArray("shelves").getJSONObject(0).getJSONArray("covers").length());
    }

    @Test public void kindsIdsAndPages() {
        assertEquals("library-movies", LibraryShelves.pageKind("film"));
        assertEquals("library-movies", LibraryShelves.pageKind("clip"));
        assertEquals("library-shows", LibraryShelves.pageKind("show"));
        assertEquals("library-books", LibraryShelves.pageKind("book"));
        assertEquals("library-talks", LibraryShelves.pageKind("course"));
        assertEquals("library", LibraryShelves.pageKind("music"));
        assertEquals("library", LibraryShelves.pageKind(null));
        assertEquals("films", LibraryShelves.keyOf("shelf:films"));
        assertNull(LibraryShelves.keyOf("plex:5"));
        assertNull(LibraryShelves.keyOf("shelf:"));
        assertEquals("page=1&take=50", LibraryShelves.pageQuery(50, 0));
        assertEquals("page=3&take=50", LibraryShelves.pageQuery(50, 100));
        assertEquals("skip=25&take=50", LibraryShelves.pageQuery(50, 25));
    }
}
