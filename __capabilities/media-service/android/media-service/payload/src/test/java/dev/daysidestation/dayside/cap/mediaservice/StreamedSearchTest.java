package dev.daysidestation.dayside.cap.mediaservice;

import static org.junit.Assert.*;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** The streamed search: SSE lines, the accumulated answer, the Lists group and the stable order. */
public class StreamedSearchTest {
    private long now;

    private static JSONObject results(String source, String pending, JSONObject... items) throws Exception {
        JSONArray its = new JSONArray();
        for (JSONObject i : items) its.put(i);
        JSONObject e = new JSONObject().put("event", "results").put("source", source).put("items", its)
                .put("pending", new JSONArray(Arrays.asList(pending.isEmpty() ? new String[0] : pending.split(","))));
        if ("list".equals(source) || "query".equals(source)) e.put("tier", "own");
        return e;
    }

    private static JSONObject pending(String sources) throws Exception {
        return new JSONObject().put("event", "pending").put("sources", new JSONArray(Arrays.asList(sources.split(","))));
    }

    static JSONObject watchlist(String name, String title, int count) throws Exception {
        return new JSONObject().put("id", "watchlist:" + name).put("source", "list").put("title", title)
                .put("type", "watchlist").put("itemType", "container").put("childCount", count)
                .put("metadata", new JSONObject().put("type", "watchlist").put("listType", "watchlist").put("childCount", count));
    }

    static JSONObject movie(String id, String title) throws Exception {
        return new JSONObject().put("id", id).put("title", title).put("itemType", "leaf").put("mediaType", "video").put("mediaUrl", "/m")
                .put("metadata", new JSONObject().put("type", "movie").put("librarySectionTitle", "Movies"));
    }

    static JSONObject album(String id, String title) throws Exception {
        return new JSONObject().put("id", id).put("title", title).put("itemType", "container")
                .put("metadata", new JSONObject().put("type", "album").put("librarySectionTitle", "Music"));
    }

    static JSONObject hymn(String id, String title) throws Exception {
        return new JSONObject().put("id", id).put("title", title).put("itemType", "leaf").put("mediaUrl", "/h")
                .put("metadata", new JSONObject().put("textKind", "hymn"));
    }

    @Test public void clipSurvives() throws Exception {
        String id = "files:video/clips/boats.mp4";
        JSONObject clip = new JSONObject().put("id", id).put("title", "boats.mp4").put("source", "files")
                .put("itemType", "leaf").put("mediaType", "video").put("mediaUrl", "/media")
                .put("subtitle", "Suggestion · video/clips/boats.mp4")
                .put("metadata", new JSONObject().put("type", "clip"));
        StreamedSearch previous = new StreamedSearch(() -> now);
        previous.cancel();
        StreamedSearch current = new StreamedSearch(() -> now);
        current.accept(results("local-content", "", clip));
        assertFalse(previous.accept(results("local-content", "")));
        JSONObject plain = new JSONObject().put("items", new JSONArray().put(clip));
        for (JSONObject answer : Arrays.asList(current.found(), plain)) {
            JSONObject body = Lookup.groups(answer, null, 5, LookupTest.KINDS, "phone");
            JSONArray groups = body.getJSONArray("groups");
            assertEquals(1, groups.length());
            JSONObject row = groups.getJSONObject(0).getJSONArray("items").getJSONObject(0);
            assertEquals(id, row.getString("contentId"));
            assertEquals("video", row.getString("mediaType"));
            assertTrue(row.getBoolean("playable"));
            assertFalse(row.getBoolean("browsable"));
            assertEquals(clip.getString("subtitle"), row.getString("subtitle"));
        }
    }

    // ── SSE lines ──

    @Test public void dataLinesAreOneEventEndedByABlankLine() throws Exception {
        List<JSONObject> got = new ArrayList<>();
        SseEvents sse = new SseEvents(got::add);
        for (String line : new String[] {
                ": a comment", "event: ignored", "data: {\"event\":\"pending\",", "data: \"sources\":[\"plex\"]}", "",
                "data:{\"event\":\"complete\",\"totalMs\":5}\r", "\r",
                "data: not json", "",
                "", "id: 3" }) sse.line(line);
        assertEquals(2, got.size());
        assertEquals("pending", got.get(0).getString("event"));
        assertEquals("plex", got.get(0).getJSONArray("sources").getString(0));
        assertEquals(5, got.get(1).getInt("totalMs"));
    }

    @Test public void anEventWithoutItsBlankLineIsStillDeliveredAtTheEnd() throws Exception {
        List<JSONObject> got = new ArrayList<>();
        SseEvents sse = new SseEvents(got::add);
        sse.line("data: {\"event\":\"complete\"}");
        assertTrue(got.isEmpty());
        sse.end();
        assertEquals(1, got.size());
    }

    // ── the accumulated answer ──

    @Test public void itemsArriveInOrderAndPlexIsTimedWhenItAnswers() throws Exception {
        StreamedSearch f = new StreamedSearch(() -> now);
        f.accept(pending("list,query,readalong,text,plex"));
        assertFalse(f.heard());
        now = 4;
        assertTrue(f.accept(results("list", "query,readalong,text,plex", watchlist("scriptures2026", "Come, Follow Me 2026", 12))));
        assertEquals(4, f.firstItemMs());
        assertFalse(f.plexDone());
        f.accept(results("query", "readalong,text,plex"));
        f.accept(results("readalong", "text,plex", hymn("singalong:hymn/2", "The Star")));
        f.accept(results("text", "plex"));
        assertFalse(f.done());
        now = 5670;
        f.accept(results("plex", "", movie("plex:9", "The Star")));
        assertTrue(f.plexDone());
        assertEquals(5670, f.plexMs());
        f.accept(new JSONObject().put("event", "complete"));
        assertTrue(f.done());
        assertTrue(f.complete());
        assertFalse(f.plexLate());
        assertFalse(f.textLate());
        JSONArray items = f.found().getJSONArray("items");
        assertEquals("watchlist:scriptures2026", items.getJSONObject(0).getString("id"));
        assertEquals("plex:9", items.getJSONObject(2).getString("id"));
        assertEquals(1, f.plexFound().getJSONArray("items").length());
    }

    @Test public void aSourceThatFailsOrNeverAnswersIsLate() throws Exception {
        StreamedSearch f = new StreamedSearch(() -> now);
        f.accept(pending("list,readalong,plex"));
        f.accept(new JSONObject().put("event", "source_error").put("source", "readalong").put("pending", new JSONArray().put("list").put("plex")));
        assertTrue(f.textLate());
        assertFalse(f.plexLate());
        f.accept(results("list", "plex"));
        f.end(new java.io.IOException("dropped"));
        assertTrue("the link dropped with Plex out", f.plexLate());
        assertTrue(f.done());
        assertFalse(f.complete());
    }

    @Test public void aSourceHomeDoesNotRunIsNeverWaitedFor() throws Exception {
        StreamedSearch f = new StreamedSearch(() -> now);
        f.accept(pending("list,plex"));
        f.accept(results("list", "plex"));
        f.accept(results("plex", ""));
        f.end(null);
        assertFalse(f.textLate());
        assertFalse(f.plexLate());
    }

    @Test public void waitersReturnOnTheNextChangeAndOnCancel() throws Exception {
        StreamedSearch f = new StreamedSearch(() -> now);
        int seq = f.seq();
        Thread feeder = new Thread(() -> {
            try { Thread.sleep(50); f.accept(results("list", "plex", watchlist("a", "A list", 1))); } catch (Exception ignored) { }
        });
        feeder.start();
        long started = System.nanoTime();
        assertTrue(f.awaitChange(seq, 5_000) > seq);
        assertTrue((System.nanoTime() - started) / 1_000_000 < 4_000);
        Thread canceller = new Thread(() -> { try { Thread.sleep(50); } catch (InterruptedException ignored) { } f.cancel(); });
        canceller.start();
        started = System.nanoTime();
        f.awaitChange(f.seq(), 5_000);
        assertTrue((System.nanoTime() - started) / 1_000_000 < 4_000);
        assertTrue(f.done());
    }

    @Test public void anAuthorsBooksHoldTheSearchOpenUntilTheyCome() throws Exception {
        StreamedSearch f = new StreamedSearch(() -> now);
        f.hold();
        f.accept(new JSONObject().put("event", "complete"));
        assertFalse(f.done());
        f.release(new JSONArray().put(new JSONObject().put("id", "c:plex:51")));
        assertTrue(f.done());
        assertEquals(1, f.books().size());
    }

    // ── the Lists group ──

    @Test public void theHouseholdsListsAreTheFirstGroupAndOpenAsAPlaylist() throws Exception {
        JSONObject found = new JSONObject().put("items", new JSONArray()
                .put(album("plex:2", "Come Follow Me Songs"))
                .put(watchlist("scriptures2026", "Come, Follow Me 2026", 12))
                .put(new JSONObject().put("id", "query:fhe-songs").put("source", "query").put("title", "FHE songs")
                        .put("metadata", new JSONObject().put("type", "plex").put("category", "list")))
                .put(new JSONObject().put("id", "program:morning").put("title", "Morning").put("itemType", "container").put("childCount", 1)));
        JSONObject out = Lookup.groups(found, null, 5, LookupTest.KINDS, "phone");
        JSONArray groups = out.getJSONArray("groups");
        assertEquals("lists", groups.getJSONObject(0).getString("key"));
        assertEquals("Lists", groups.getJSONObject(0).getString("title"));
        JSONArray lists = groups.getJSONObject(0).getJSONArray("items");
        assertEquals(3, lists.length());
        JSONObject w = lists.getJSONObject(0);
        assertEquals("c:watchlist:scriptures2026", w.getString("id"));
        assertEquals("watchlist:scriptures2026", w.getString("contentId"));
        assertEquals("playlist", w.getString("kind"));
        assertTrue(w.getBoolean("browsable"));
        assertEquals("Watchlist · 12 items", w.getString("subtitle"));
        assertEquals("Saved query", lists.getJSONObject(1).getString("subtitle"));
        assertEquals("Program · 1 item", lists.getJSONObject(2).getString("subtitle"));
        assertEquals("albums", groups.getJSONObject(1).getString("key"));
    }

    @Test public void listLinesNameTheKind() {
        assertEquals("Menu · 3 items", Lookup.listLine("menu:fhe", 3));
        assertEquals("Watchlist", Lookup.listLine("watchlist:x", 0));
        assertTrue(Lookup.householdList("menu:fhe"));
        assertFalse(Lookup.householdList("menu:"));
        assertFalse(Lookup.householdList("plex:1"));
    }

    // ── the stable order ──

    private static List<String> keys(JSONObject body) throws Exception {
        List<String> out = new ArrayList<>();
        JSONArray g = body.getJSONArray("groups");
        for (int i = 0; i < g.length(); i++) out.add(g.getJSONObject(i).getString("key"));
        return out;
    }

    @Test public void aLateGroupGoesBelowWhatIsShownAndListsStayFirst() throws Exception {
        List<String> shown = new ArrayList<>();
        JSONObject first = Lookup.groups(new JSONObject().put("items", new JSONArray()
                .put(watchlist("a", "A", 2)).put(hymn("singalong:hymn/2", "The Star"))), null, 5, LookupTest.KINDS, "phone");
        Lookup.stableOrder(first, shown);
        assertEquals(Arrays.asList("lists", "hymns"), keys(first));
        // Plex arrives: Movies would sort above Hymns; it goes after it.
        JSONObject second = Lookup.groups(new JSONObject().put("items", new JSONArray()
                .put(watchlist("a", "A", 2)).put(hymn("singalong:hymn/2", "The Star")).put(movie("plex:9", "The Star")).put(album("plex:3", "Stars"))),
                null, 5, LookupTest.KINDS, "phone");
        assertEquals(Arrays.asList("lists", "movies", "hymns", "albums"), keys(second));
        Lookup.stableOrder(second, shown);
        assertEquals(Arrays.asList("lists", "hymns", "movies", "albums"), keys(second));
        assertEquals(Arrays.asList("hymns", "movies", "albums"), shown);
    }

    @Test public void streamedAuthorsBooksGoAfterTheBooksShown() throws Exception {
        JSONObject body = new JSONObject().put("groups", new JSONArray().put(new JSONObject().put("key", "books").put("title", "Books")
                .put("items", new JSONArray().put(new JSONObject().put("id", "c:plex:1"))).put("more", 0)));
        Lookup.appendBooks(body, new JSONArray().put(new JSONObject().put("id", "c:plex:1")).put(new JSONObject().put("id", "c:plex:2")));
        JSONArray items = body.getJSONArray("groups").getJSONObject(0).getJSONArray("items");
        assertEquals(2, items.length());
        assertEquals("c:plex:1", items.getJSONObject(0).getString("id"));
        assertEquals("c:plex:2", items.getJSONObject(1).getString("id"));
        JSONObject none = new JSONObject().put("groups", new JSONArray().put(new JSONObject().put("key", "albums")));
        Lookup.appendBooks(none, new JSONArray().put(new JSONObject().put("id", "c:plex:5")));
        assertEquals("books", none.getJSONArray("groups").getJSONObject(1).getString("key"));
    }

    // ── the leading rows ──

    private static JSONObject set(String id, String type, String sectionType, String title) throws Exception {
        return new JSONObject().put("id", id).put("title", title).put("itemType", "container")
                .put("metadata", new JSONObject().put("type", type).put("librarySectionType", sectionType));
    }

    @Test public void theLeadingRowsAreWaitedForThenDrawnFirstAndTheGroupsFollowHomesOrder() throws Exception {
        StreamedSearch f = new StreamedSearch(() -> now);
        f.accept(pending("list,plex").put("top", true));
        assertTrue(f.awaitingTop());
        JSONObject films = set("plex:9", "collection", "movie", "Christmas");
        JSONObject music = set("plex:library/sections/8/all?type=9&genre=77", "genre", "artist", "Holiday");
        f.accept(results("plex", "list", album("plex:1", "Christmas Hits"), movie("plex:2", "Christmas Film"), films, music));
        assertTrue(f.awaitingTop());
        f.accept(new JSONObject().put("event", "top").put("groups", new JSONArray().put("Movies").put("Albums").put("Photos"))
                .put("items", new JSONArray().put(new JSONObject(films.toString()).put("line", "Movie collection · 147 films"))));
        assertFalse(f.awaitingTop());

        JSONObject body = Lookup.groups(f.found(), f.top(), f.headings(), null, 5, LookupTest.KINDS, "phone", null);
        JSONArray groups = body.getJSONArray("groups");
        List<String> keys = new ArrayList<>();
        for (int i = 0; i < groups.length(); i++) keys.add(groups.getJSONObject(i).getString("key"));
        assertEquals(Arrays.asList("top", "movies", "albums", "collections"), keys);
        JSONObject lead = groups.getJSONObject(0).getJSONArray("items").getJSONObject(0);
        assertEquals("c:plex:9", lead.getString("id"));
        assertEquals("Movie collection · 147 films", lead.getString("topLine"));
        assertEquals("a film collection opens as posters", "library-movies", lead.getString("kind"));
        assertEquals("library-shows", Lookup.kindOf(set("plex:10", "collection", "show", "Cartoons"), LookupTest.KINDS));
        assertEquals("playlist", Lookup.kindOf(set("plex:11", "collection", "artist", "Carols"), LookupTest.KINDS));
        // The collection is not listed twice; the genre opens as its library's page does.
        JSONArray sets = groups.getJSONObject(3).getJSONArray("items");
        assertEquals(1, sets.length());
        assertEquals("library", sets.getJSONObject(0).getString("kind"));
        assertEquals("c:plex:library/sections/8/all?type=9&genre=77", sets.getJSONObject(0).getString("id"));

        // A list that answers late goes below what is on screen.
        List<String> shown = new ArrayList<>();
        Lookup.stableOrder(body, shown);
        f.accept(results("list", "", watchlist("x", "Christmas list", 4)));
        JSONObject later = Lookup.groups(f.found(), f.top(), f.headings(), null, 5, LookupTest.KINDS, "phone", null);
        Lookup.stableOrder(later, shown);
        JSONArray after = later.getJSONArray("groups");
        assertEquals("top", after.getJSONObject(0).getString("key"));
        assertEquals("lists", after.getJSONObject(4).getString("key"));
    }

    @Test public void aStreamThatEndsWithoutLeadingRowsIsDrawnAnyway() throws Exception {
        StreamedSearch f = new StreamedSearch(() -> now);
        f.accept(pending("plex").put("top", true));
        f.end(null);
        assertFalse(f.awaitingTop());
    }

    @Test public void aFilmGenreOpensTheMoviesPageAndTheCarNeverGetsIt() throws Exception {
        JSONObject found = new JSONObject().put("items", new JSONArray().put(set("plex:library/sections/1/all?genre=5", "genre", "movie", "Holiday")));
        JSONObject row = Lookup.groups(found, null, 5, LookupTest.KINDS, "phone").getJSONArray("groups").getJSONObject(0).getJSONArray("items").getJSONObject(0);
        assertEquals("library-movies", row.getString("kind"));
        assertEquals(0, Lookup.groups(found, null, 5, LookupTest.KINDS, "car").getJSONArray("groups").length());
    }
}
