package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

public class MediaFactsTest {
    @Test public void readsTheBlockAndTravelsAsText() throws Exception {
        MediaFacts f = MediaFacts.of(new JSONObject("{\"terms\":{\"kind\":\"poems\",\"unit\":\"poem\"},\"relations\":{\"credits\":[]},\"shape\":\"tall\"}"));
        MediaFacts back = MediaFacts.decode(f.encode());
        assertEquals("poems", back.words().kind);
        assertEquals("tall", back.shape());
        assertEquals("poem", back.terms().getString("unit"));
        assertNotNull(back.relationsJson());
    }

    @Test public void nothingOrBrokenIsNone() {
        assertSame(MediaFacts.NONE, MediaFacts.of(null));
        assertSame(MediaFacts.NONE, MediaFacts.of(new JSONObject()));
        for (String text : new String[] { null, "", "{", "null", "[]", "{}" }) assertSame(text, MediaFacts.NONE, MediaFacts.decode(text));
        assertEquals("", MediaFacts.NONE.encode());
        assertSame(Lexicon.DEFAULT, MediaFacts.NONE.words());
        assertEquals("", MediaFacts.NONE.shape());
        assertNull(MediaFacts.NONE.terms());
        assertNull(MediaFacts.NONE.relationsJson());
    }

    /** What the payload writes for one track. MediaBlockTest.BLOCK asserts this same text: change both together. */
    static final String BLOCK = "{\"terms\":{\"kind\":\"music\",\"collection\":\"album\",\"collections\":\"albums\",\"unit\":\"track\",\"units\":\"tracks\",\"parent\":\"album\","
            + "\"ordinal\":\"Track 3 of 12\",\"next\":\"Next track\"},"
            + "\"relations\":{\"tree\":[{\"role\":\"parent\",\"kind\":\"album\",\"id\":\"plex:100\",\"title\":\"An Album\"},"
            + "{\"role\":\"grandparent\",\"kind\":\"artist\",\"id\":\"plex:99\",\"title\":\"A Label\"}],"
            + "\"credits\":[{\"role\":\"maker\",\"label\":\"Artist\",\"name\":\"Ada Quill\"}],"
            + "\"source\":{\"kind\":\"playlist\",\"id\":\"plex:9\",\"title\":\"Sunday\",\"ordinal\":3,\"count\":40}},\"shape\":\"square\"}";

    @Test public void readsWhatThePayloadWrites() throws Exception {
        MediaFacts f = MediaFacts.decode(BLOCK);
        assertEquals("music", f.words().kind);
        assertEquals("square", f.shape());
        assertEquals("Track 3 of 12", f.words().place);
        assertEquals("this album", f.words().thisCollection());
        assertEquals("An Album", f.relationsJson().getJSONArray("tree").getJSONObject(0).getString("title"));
        assertEquals("Ada Quill", f.relationsJson().getJSONArray("credits").getJSONObject(0).getString("name"));
        assertEquals(40, f.relationsJson().getJSONObject("source").getInt("count"));
    }

    // ── the words of the container an item is directly in ───────────────────────

    private static MediaFacts leaf(String kind, String collection, String collections, String unit, String parent, String tree) {
        return MediaFacts.decode("{\"terms\":{\"kind\":\"" + kind + "\",\"collection\":\"" + collection + "\",\"collections\":\"" + collections
                + "\",\"unit\":\"" + unit + "\",\"units\":\"" + unit + "s\",\"parent\":\"" + parent + "\",\"ordinal\":\"Item 3 of 9\",\"inOrder\":true},"
                + "\"relations\":{\"tree\":[" + tree + "]}}");
    }

    private static final String SEASON = "{\"role\":\"parent\",\"kind\":\"season\",\"id\":\"plex:20\",\"title\":\"One\"},"
            + "{\"role\":\"grandparent\",\"kind\":\"show\",\"id\":\"plex:2\",\"title\":\"A Show\"}";

    @Test public void anEpisodesParentIsItsSeasonNotItsShow() {
        MediaFacts episode = leaf("show", "show", "shows", "episode", "season", SEASON);
        Lexicon.Words w = episode.parentWords();
        assertEquals("season", w.collection);
        assertEquals("seasons", w.collections);
        assertEquals("episode", w.unit);
        assertEquals("the place is the episode's, not the season's", "", w.place);
        assertEquals("the episode's own words are unchanged", "show", episode.words().collection);
        assertEquals("Item 3 of 9", episode.words().place);
    }

    @Test public void aLessonsParentIsItsCourse() {
        Lexicon.Words w = leaf("course", "course", "courses", "lesson", "course", SEASON).parentWords();
        assertEquals("course", w.collection);
        assertEquals("courses", w.collections);
        assertTrue(w.inOrder);
    }

    /** A row carries no tree: its {@code parent} word names what it is directly in, never its show. */
    @Test public void withNoTreeTheParentWordSpeaks() {
        MediaFacts row = MediaFacts.decode("{\"terms\":{\"kind\":\"show\",\"collection\":\"show\",\"collections\":\"shows\",\"unit\":\"episode\",\"units\":\"episodes\",\"parent\":\"season\"}}");
        assertEquals("In this season", row.parentWords().inThis());
        assertEquals("In this album", MediaFacts.decode("{\"terms\":{\"collection\":\"album\",\"collections\":\"albums\",\"parent\":\"album\"}}").parentWords().inThis());
        assertEquals("no parent word: the collection", "In this show", MediaFacts.decode("{\"terms\":{\"collection\":\"show\"}}").parentWords().inThis());
    }

    /** The container's words travel to its own page as a block; none for an item home said nothing of. */
    @Test public void theParentsWordsAsABlock() {
        MediaFacts season = MediaFacts.decode(leaf("show", "show", "shows", "episode", "season", SEASON).parentFacts().encode());
        assertTrue(season.hasWords());
        assertEquals("season", season.words().collection);
        assertEquals("", season.words().place);
        assertEquals("", season.parentId());
        assertSame(MediaFacts.NONE, MediaFacts.NONE.parentFacts());
    }

    @Test public void anyOtherParentIsTheItemsCollectionByHomesOwnWord() {
        // A collection home renamed ("anthology") is that on its page too, whatever the plain parent word is.
        Lexicon.Words w = leaf("poems", "anthology", "anthologies", "poem", "poem collection",
                "{\"role\":\"parent\",\"kind\":\"collection\",\"id\":\"readalong:poetry/sample\"}").parentWords();
        assertEquals("anthology", w.collection);
        assertEquals("anthologies", w.collections);
        assertSame(Lexicon.DEFAULT, MediaFacts.NONE.parentWords());
    }

    @Test public void theParentIsTheNearestInTheTree() {
        assertEquals("plex:20", leaf("show", "show", "shows", "episode", "season", SEASON).parentId());
        assertEquals("", leaf("show", "show", "shows", "episode", "season", "{\"role\":\"grandparent\",\"id\":\"plex:2\"}").parentId());
        assertEquals("", MediaFacts.NONE.parentId());
    }

    @Test public void onlyABlockWithTermsHasWords() {
        assertTrue(MediaFacts.decode("{\"terms\":{\"kind\":\"music\"}}").hasWords());
        assertFalse(MediaFacts.decode("{\"shape\":\"square\"}").hasWords());
        assertFalse(MediaFacts.NONE.hasWords());
    }

    @Test public void theParentsKind() throws Exception {
        assertEquals("season", MediaFacts.decode("{\"relations\":{\"tree\":[{\"role\":\"grandparent\",\"kind\":\"show\"},{\"role\":\"parent\",\"kind\":\"season\"}]}}").parentKind());
        assertEquals("", MediaFacts.decode("{\"relations\":{\"tree\":[{\"role\":\"parent\",\"kind\":null}]}}").parentKind());
        assertEquals("", MediaFacts.NONE.parentKind());
    }
}
