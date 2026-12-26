package dev.daysidestation.dayside.cap.mediaservice;

import static org.junit.Assert.*;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** Home's Library answer read into the phone's tiles (phone 395). */
public class LibraryShelvesTest {
    @Test public void theContractIsReadIntoTiles() throws Exception {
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
        assertFalse("household lists are shelves now, not a band of chips", page.has("lists"));
        assertEquals(2, LibraryShelves.count(groups));
    }

    @Test public void aShelfThatIsOneSongbookOpensItAsAnAlbum() throws Exception {
        JSONObject answer = new JSONObject("{\"groups\":[{\"title\":\"Gospel\",\"shelves\":["
                + "{\"key\":\"hymns\",\"title\":\"Hymns\",\"kind\":\"songs\",\"opens\":\"singalong:hymn\"},"
                + "{\"key\":\"songs\",\"title\":\"Songs\",\"kind\":\"songs\"},"
                + "{\"key\":\"odd\",\"title\":\"Odd\",\"kind\":\"songs\",\"opens\":\"no id\"}]}]}");
        JSONArray tiles = LibraryShelves.parse(answer, null).getJSONArray("groups").getJSONObject(0).getJSONArray("shelves");
        assertEquals("c:singalong:hymn", tiles.getJSONObject(0).getString("id"));
        assertEquals("album", tiles.getJSONObject(0).getString("pageKind"));
        assertEquals("c:shelf:songs", tiles.getJSONObject(1).getString("id"));
        assertEquals("library", tiles.getJSONObject(1).getString("pageKind"));
        assertEquals("an id that is not a content id opens the shelf", "c:shelf:odd", tiles.getJSONObject(2).getString("id"));
    }

    @Test public void aShelfThatIsOneTextCollectionOpensThatCollectionsOwnLevel() throws Exception {
        JSONObject answer = new JSONObject("{\"groups\":[{\"title\":\"Gospel\",\"shelves\":["
                + "{\"key\":\"scripture\",\"title\":\"Scripture\",\"kind\":\"scripture\",\"opens\":\"text:scripture\"}]}]}");
        JSONObject tile = LibraryShelves.parse(answer, null).getJSONArray("groups").getJSONObject(0).getJSONArray("shelves").getJSONObject(0);
        assertEquals("c:text:scripture", tile.getString("id"));
        assertEquals("a text level, not an album", "library", tile.getString("pageKind"));
        assertTrue(BrowseTree.isTextLevel("text:scripture"));
    }

    @Test public void poetryOpensTheRealSeriesAndItsDirectoryRemainsBrowsable() throws Exception {
        JSONObject shelf = new JSONObject().put("key", "verse").put("title", "Poetry").put("kind", "poems");
        JSONObject answer = new JSONObject().put("groups", new JSONArray().put(new JSONObject()
                .put("shelves", new JSONArray().put(shelf))));
        shelf.put("opens", "text:poem/verse");
        JSONObject tile = LibraryShelves.parse(answer, null).getJSONArray("groups").getJSONObject(0).getJSONArray("shelves").getJSONObject(0);
        assertEquals("c:text:poem/verse", tile.getString("id"));
        assertEquals("series", tile.getString("pageKind"));
        shelf.put("opens", "text:poem");
        JSONObject directory = LibraryShelves.parse(answer, null).getJSONArray("groups").getJSONObject(0).getJSONArray("shelves").getJSONObject(0);
        assertEquals("c:text:poem", directory.getString("id"));
        assertEquals("library", directory.getString("pageKind"));
    }

    @Test public void untrustworthyEntriesAreLeftOut() throws Exception {
        JSONObject answer = new JSONObject().put("groups", new JSONArray()
                .put(new JSONObject().put("title", "Empty").put("shelves", new JSONArray()
                        .put(new JSONObject().put("key", "").put("title", "No key"))
                        .put(new JSONObject().put("key", "x").put("title", "")))));
        JSONObject page = LibraryShelves.parse(answer, null);
        assertEquals("a group with no tile left is dropped", 0, page.getJSONArray("groups").length());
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
        assertEquals("a panel's id is its shelf's", "movies", LibraryShelves.keyOf("shelf:movies/genres"));
        assertEquals("genres", LibraryShelves.panelOf("shelf:movies/genres"));
        assertNull("the shelf itself is home's first panel", LibraryShelves.panelOf("shelf:movies"));
        assertNull(LibraryShelves.panelOf("plex:5"));
        assertEquals("page=1&take=50", LibraryShelves.pageQuery(50, 0));
        assertEquals("page=3&take=50", LibraryShelves.pageQuery(50, 100));
        assertEquals("skip=25&take=50", LibraryShelves.pageQuery(50, 25));
    }

    /** A Plex shelf's panels become the phone's tabs: one level each, in home's order; one panel alone is no tabs. */
    @Test public void aShelfsPanelsAreItsTabs() throws Exception {
        JSONObject answer = new JSONObject("{\"panels\":[{\"key\":\"collections\",\"title\":\"Collections\",\"count\":188},"
                + "{\"key\":\"movies\",\"title\":\"Movies\",\"count\":3652},{\"key\":\"genres\",\"title\":\"Genres\",\"count\":35},"
                + "{\"key\":\"bad/key\",\"title\":\"Bad\"},{\"key\":\"decades\",\"title\":\"Decades\"}],\"items\":[]}");
        org.json.JSONArray tabs = LibraryShelves.panels(answer, "movies");
        assertEquals(4, tabs.length());
        assertEquals("c:shelf:movies/collections", tabs.getJSONObject(0).getString("id"));
        assertEquals(188, tabs.getJSONObject(0).getInt("count"));
        assertEquals("Genres", tabs.getJSONObject(2).getString("title"));
        assertFalse("no count, none said", tabs.getJSONObject(3).has("count"));
        assertNull(LibraryShelves.panels(new JSONObject("{\"panels\":[{\"key\":\"a\",\"title\":\"A\"}]}"), "movies"));
        assertNull(LibraryShelves.panels(new JSONObject("{\"items\":[]}"), "movies"));
    }
}
