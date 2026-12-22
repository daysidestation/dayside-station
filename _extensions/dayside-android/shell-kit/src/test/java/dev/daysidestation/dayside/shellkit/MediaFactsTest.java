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

    // ── words home is not sure of ─────────────────────────────────────────────

    private static MediaFacts said(String kind, boolean unsure, String source) {
        return MediaFacts.decode("{\"terms\":{\"kind\":\"" + kind + "\"" + (unsure ? ",\"unsure\":true" : "") + "}"
                + (source.isEmpty() ? "" : ",\"relations\":{\"tree\":[{\"role\":\"parent\",\"kind\":\"season\",\"id\":\"plex:" + kind + "\"}],\"source\":{\"id\":\"" + source + "\"}}") + "}");
    }

    @Test public void homeSaysWhenItIsUnsure() {
        assertTrue(said("show", true, "").unsure());
        assertTrue(said("show", true, "").words().unsure);
        assertFalse(said("show", true, "").sure());
        assertTrue(said("show", false, "").sure());
        assertFalse(said("show", false, "").unsure());
        assertFalse("no words are not sure ones", MediaFacts.NONE.sure());
        assertFalse(MediaFacts.NONE.unsure());
        assertFalse(Lexicon.DEFAULT.unsure);
        assertTrue("what it says of its season is no surer", said("show", true, "").parentFacts().unsure());
        assertFalse("a screen drawn with unsure words is drawn again with sure ones", said("show", true, "").words().sameAs(said("show", false, "").words()));
    }

    @Test public void unsureWordsNeverReplaceSureOnes() {
        MediaFacts course = said("course", false, ""), guess = said("show", true, "");
        assertSame(course, course.or(guess));
        assertSame("nothing better is known", guess, MediaFacts.NONE.or(guess));
        MediaFacts later = said("show", true, "");
        assertSame(later, guess.or(later));
        assertSame(course, guess.or(course));
        MediaFacts show = said("show", false, "");
        assertSame("the newest of two sure ones", show, course.or(show));
        assertSame("an answer with no words", course, course.or(MediaFacts.NONE));
    }

    /** A list's copy of an item: all it says when it is as sure, else only where the item was started from. */
    @Test public void aListTeachesAnItemWhatItIsSureOf() throws Exception {
        MediaFacts own = said("course", false, "plex:1"), sure = said("show", false, "plex:2"), unsure = said("show", true, "plex:2");
        assertSame(sure, own.learned(sure));
        assertSame(own, own.learned(MediaFacts.NONE));
        assertSame(unsure, MediaFacts.NONE.learned(unsure));
        MediaFacts now = own.learned(unsure);
        assertEquals("course", now.words().kind);
        assertTrue(now.sure());
        assertEquals("plex:2", now.relationsJson().getJSONObject("source").getString("id"));
        assertEquals("its own tree", "plex:course", now.parentId());
        assertEquals("the first is not changed", "plex:1", own.relationsJson().getJSONObject("source").getString("id"));
        assertSame("the same source is nothing new", now, now.learned(unsure));
        assertSame("no source named", own, own.learned(said("show", true, "")));
        assertEquals("plex:2", said("course", false, "").learned(unsure).relationsJson().getJSONObject("source").getString("id"));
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
