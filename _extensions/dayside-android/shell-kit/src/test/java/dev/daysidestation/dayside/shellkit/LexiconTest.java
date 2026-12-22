package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

/**
 * The lexicon: the words home sent (its nouns, order and place), the default row for the words it did not send,
 * and the table of kinds with its classifier, for the callers that do not read home's words.
 */
public class LexiconTest {
    @Test public void wordsComeFromTheTermsHomeSent() throws Exception {
        Lexicon.Words w = Lexicon.of(new JSONObject("{\"kind\":\"course\",\"collection\":\"course\",\"collections\":\"courses\","
                + "\"unit\":\"lesson\",\"units\":\"lessons\",\"inOrder\":true,\"ordinal\":\"Lesson 2 of 31\"}"));
        assertEquals("Lesson 2 of 31", w.place);
        assertEquals("Lesson 2 of 31", w.ordinal(2, 31));
        assertEquals("Kept for this course", w.scoped("Kept"));
        assertEquals("Courses play in order", w.inOrderNote());
        assertEquals("31 lessons", w.count(31));
        assertEquals("course", w.kind);
    }

    /** Home's place is said as it was sent, even where the unit would compose another ("S1 E3"). */
    @Test public void thePlaceIsHomesOwnText() throws Exception {
        assertEquals("S1 E3", Lexicon.of(new JSONObject("{\"kind\":\"show\",\"unit\":\"episode\",\"ordinal\":\"S1 E3\"}")).place);
    }

    @Test public void withNoTermsThereIsOneDefaultRow() {
        for (Lexicon.Words w : new Lexicon.Words[] { Lexicon.DEFAULT, Lexicon.of((JSONObject) null), MediaFacts.NONE.words() }) {
            assertSame(Lexicon.DEFAULT, w);
            assertEquals("unknown", w.kind);
            assertEquals("Track 3 of 12", w.ordinal(3, 12));
            assertEquals("this collection", w.thisCollection());
            assertEquals("", w.place);
            assertFalse(w.inOrder);
        }
    }

    /** A container's answer names its units and has no place of its own. */
    @Test public void aContainerHasUnitWordsAndNoPlace() throws Exception {
        Lexicon.Words w = Lexicon.of(androidJson("{\"kind\":\"poems\",\"collection\":\"poem collection\",\"collections\":\"poem collections\","
                + "\"unit\":\"poem\",\"units\":\"poems\",\"inOrder\":true,\"ordinal\":null}"));
        assertEquals("", w.place);
        assertEquals("Poem 70 of 74", w.ordinal(70, 74));
    }

    /** What an item is directly in, or a show's rows are: "" when home did not say, never the default's collection. */
    @Test public void theParentWord() throws Exception {
        assertEquals("season", Lexicon.of(new JSONObject("{\"kind\":\"show\",\"parent\":\"season\"}")).parent);
        assertEquals("", Lexicon.of(androidJson("{\"kind\":\"show\",\"parent\":null}")).parent);
        assertEquals("", Lexicon.DEFAULT.parent);
    }

    /** The same words, whatever the item's place; any other word differs. */
    @Test public void theSameWordsAreTheSame() throws Exception {
        String all = "{\"kind\":\"show\",\"collection\":\"season\",\"collections\":\"seasons\",\"unit\":\"episode\",\"units\":\"episodes\",\"parent\":\"season\",\"inOrder\":false}";
        Lexicon.Words w = Lexicon.of(new JSONObject(all));
        assertTrue(w.sameAs(Lexicon.of(new JSONObject(all).put("ordinal", "S1 E3"))));
        for (String word : new String[] { "kind", "collection", "collections", "unit", "units", "parent" })
            assertFalse(word, w.sameAs(Lexicon.of(new JSONObject(all).put(word, "other"))));
        assertFalse(w.sameAs(Lexicon.of(new JSONObject(all).put("inOrder", true))));
        assertFalse(w.sameAs(Lexicon.DEFAULT));
    }

    /** A null, missing or empty word is the default row's; a null, missing or empty ordinal is no place. */
    @Test public void nullMissingAndEmptyWordsReadAlike() throws Exception {
        for (String terms : new String[] {
                "{\"ordinal\":null,\"collection\":null}",
                "{}",
                "{\"kind\":null,\"collection\":null,\"collections\":null,\"unit\":null,\"units\":null,\"inOrder\":null,\"ordinal\":null}",
                "{\"kind\":\"\",\"collection\":\"\",\"collections\":\"\",\"unit\":\"\",\"units\":\"\",\"ordinal\":\"\"}" }) {
            Lexicon.Words w = Lexicon.of(androidJson(terms));
            assertEquals(terms, "unknown", w.kind);
            assertEquals(terms, "collection", w.collection);
            assertEquals(terms, "collections", w.collections);
            assertEquals(terms, "track", w.unit);
            assertEquals(terms, "tracks", w.units);
            assertEquals(terms, "", w.place);
            assertFalse(terms, w.inOrder);
        }
    }

    /** A word that is not text is no word: the default row's, never "5". */
    @Test public void aWordThatIsNotTextIsNoWord() throws Exception {
        Lexicon.Words w = Lexicon.of(androidJson("{\"unit\":5,\"units\":[\"poems\"],\"collection\":{},\"kind\":true,\"ordinal\":7}"));
        assertEquals("track", w.unit);
        assertEquals("tracks", w.units);
        assertEquals("collection", w.collection);
        assertEquals("unknown", w.kind);
        assertEquals("", w.place);
        assertEquals("track", Lexicon.of(androidJson("{\"unit\":5}")).unit);
    }

    /** JSON whose optString answers a JSON null as Android's does: with the text "null". */
    private static JSONObject androidJson(String text) throws Exception {
        return new JSONObject(text) {
            @Override public String optString(String key, String fallback) {
                Object v = opt(key);
                return v == null ? fallback : v.toString();
            }
        };
    }

    /** {kind, collection, collections, this-form, unit, units, ordinal 12 of 31, in order}. */
    private static final Object[][] TABLE = {
            { Lexicon.Kind.SHOW, "show", "shows", "this show", "episode", "episodes", "Episode 12 of 31", false },
            { Lexicon.Kind.SEASON, "season", "seasons", "this season", "episode", "episodes", "Episode 12 of 31", false },
            { Lexicon.Kind.COURSE, "course", "courses", "this course", "lesson", "lessons", "Lesson 12 of 31", true },
            { Lexicon.Kind.ALBUM, "album", "albums", "this album", "track", "tracks", "Track 12 of 31", false },
            { Lexicon.Kind.ARTIST, "artist", "artists", "this artist", "album", "albums", "Album 12 of 31", false },
            { Lexicon.Kind.PLAYLIST, "playlist", "playlists", "this playlist", "track", "tracks", "Track 12 of 31", false },
            { Lexicon.Kind.AUDIOBOOK, "book", "books", "this book", "chapter", "chapters", "Chapter 12 of 31", true },
            { Lexicon.Kind.POEMS, "poem collection", "poem collections", "this poem collection", "poem", "poems", "Poem 12 of 31", true },
            { Lexicon.Kind.SCRIPTURE, "book", "books", "this book", "chapter", "chapters", "Chapter 12 of 31", true },
            { Lexicon.Kind.TALKS, "series", "series", "this series", "talk", "talks", "Talk 12 of 31", true },
            { Lexicon.Kind.HYMNS, "hymnbook", "hymnbooks", "this hymnbook", "hymn", "hymns", "Hymn 12 of 31", false },
            { Lexicon.Kind.READALONG, "collection", "collections", "this collection", "reading", "readings", "Reading 12 of 31", true },
            { Lexicon.Kind.MUSIC, "library", "libraries", "this library", "track", "tracks", "Track 12 of 31", false },
            { Lexicon.Kind.SESSIONS, "collection", "collections", "this collection", "session", "sessions", "Session 12 of 31", true },
            { Lexicon.Kind.UNKNOWN, "collection", "collections", "this collection", "item", "items", "12 of 31", false },
    };

    @Test public void everyKindHasItsWords() {
        assertEquals("the table covers every kind", Lexicon.Kind.values().length, TABLE.length);
        for (Object[] row : TABLE) {
            Lexicon.Words w = Lexicon.of((Lexicon.Kind) row[0]);
            String k = row[0].toString();
            assertEquals(k, row[1], w.collection);
            assertEquals(k, row[2], w.collections);
            assertEquals(k, row[3], w.thisCollection());
            assertEquals(k, row[4], w.unit);
            assertEquals(k, row[5], w.units);
            assertEquals(k, row[6], w.ordinal(12, 31));
            assertEquals(k, row[7], w.inOrder);
        }
    }

    /** The item labels (owner, 2026-12-11): a course's lesson, a show's episode, an album's track, an unknown's bare place. */
    @Test public void theItemLabels() {
        assertEquals("Lesson 2 of 31", Lexicon.of(Lexicon.Kind.COURSE).ordinal(2, 31));
        assertEquals("Episode 3 of 10", Lexicon.of(Lexicon.Kind.SHOW).ordinal(3, 10));
        assertEquals("Track 3 of 12", Lexicon.of(Lexicon.Kind.ALBUM).ordinal(3, 12));
        assertEquals("Chapter 4 of 20", Lexicon.of(Lexicon.Kind.AUDIOBOOK).ordinal(4, 20));
        assertEquals("Session 4 of 12", Lexicon.of(Lexicon.Kind.SESSIONS).ordinal(4, 12));
        assertEquals("3 of 12", Lexicon.of(Lexicon.Kind.UNKNOWN).ordinal(3, 12));
        assertEquals("3", Lexicon.of(Lexicon.Kind.UNKNOWN).ordinal(3, 0));
        assertEquals("Open this lesson", Lexicon.of(Lexicon.Kind.COURSE).openThis());
        assertEquals("Open this item", Lexicon.of(Lexicon.Kind.UNKNOWN).openThis());
        assertEquals("Up to the course", Lexicon.of(Lexicon.Kind.COURSE).upTo());
        // Fitness: by the item's library section until home says the kind (library_kinds).
        assertEquals(Lexicon.Kind.SESSIONS, Lexicon.classify("", "", "plex:9", "Fitness"));
        assertEquals(Lexicon.Kind.SESSIONS, Lexicon.classify("fitness", "", "plex:9"));
        assertEquals(Lexicon.Kind.UNKNOWN, Lexicon.classify("", "", "plex:9", "Movies"));
    }

    @Test public void theOrdinalWithoutACountAndTheCounts() {
        assertEquals("Poem 70", Lexicon.of(Lexicon.Kind.POEMS).ordinal(70, 0));
        assertEquals("Poem 70 of 74", Lexicon.of(Lexicon.Kind.POEMS).ordinal(70, 74));
        assertEquals("1 poem", Lexicon.of(Lexicon.Kind.POEMS).count(1));
        assertEquals("74 poems", Lexicon.of(Lexicon.Kind.POEMS).count(74));
        assertEquals("1 series", Lexicon.of(Lexicon.Kind.TALKS).collectionCount(1));
        assertEquals("3 series", Lexicon.of(Lexicon.Kind.TALKS).collectionCount(3));
    }

    /** Courses and books play in order; shows, playlists and music may shuffle, and say nothing about order. */
    @Test public void theInOrderSentence() {
        assertEquals("Courses play in order", Lexicon.of(Lexicon.Kind.COURSE).inOrderNote());
        assertEquals("Books play in order", Lexicon.of(Lexicon.Kind.AUDIOBOOK).inOrderNote());
        assertEquals("Poem collections play in order", Lexicon.of(Lexicon.Kind.POEMS).inOrderNote());
        assertEquals("", Lexicon.of(Lexicon.Kind.SHOW).inOrderNote());
        assertEquals("", Lexicon.of(Lexicon.Kind.PLAYLIST).inOrderNote());
    }

    /** The settings scope names the real thing: "Kept for this poem collection", "Saved for this show". */
    @Test public void theScopeSentenceNamesTheRealThing() {
        assertEquals("Kept for this poem collection", Lexicon.of(Lexicon.Kind.POEMS).scoped("Kept"));
        assertEquals("Saved for this show", Lexicon.of(Lexicon.Kind.SHOW).scoped("Saved"));
        assertEquals("Saved for this album", Lexicon.of(Lexicon.Kind.ALBUM).scoped("Saved"));
        assertEquals("In this season", Lexicon.of(Lexicon.Kind.SEASON).inThis());
        assertEquals("In this course", Lexicon.of(Lexicon.Kind.COURSE).inThis());
        assertEquals("Open the show", Lexicon.of(Lexicon.Kind.SHOW).openThe());
    }

    /** Unknown is "collection" / "item", never "course". */
    @Test public void theUnknownFallbackIsNeverACourse() {
        Lexicon.Words w = Lexicon.of(Lexicon.Kind.UNKNOWN);
        assertEquals("collection", w.collection);
        assertEquals("item", w.unit);
        assertEquals(Lexicon.Kind.UNKNOWN, Lexicon.classify("", "", ""));
        assertEquals(Lexicon.Kind.UNKNOWN, Lexicon.classify("gizmo", null, "x:1"));
        assertSame(w, Lexicon.of((Lexicon.Kind) null));
        for (Lexicon.Kind k : Lexicon.Kind.values()) {
            if (k == Lexicon.Kind.COURSE) continue;
            Lexicon.Words o = Lexicon.of(k);
            for (String s : new String[] { o.collection, o.collections, o.unit, o.units, o.scoped("Kept"), o.inOrderNote(), o.upTo() })
                assertFalse(k + ": " + s, s.toLowerCase(java.util.Locale.ROOT).contains("course"));
        }
    }

    /** The classifier: a text kind first, then the id's shape, then the library kind, then unknown. */
    @Test public void theClassifierReadsWhatTheAppKnows() {
        assertEquals(Lexicon.Kind.POEMS, Lexicon.classify("", "poem", "readalong:poetry/remedy/70"));
        assertEquals(Lexicon.Kind.POEMS, Lexicon.classify("series", "", "text:poem/remedy"));
        assertEquals(Lexicon.Kind.POEMS, Lexicon.classify("", "", "readalong:poetry/remedy/70"));
        assertEquals(Lexicon.Kind.SCRIPTURE, Lexicon.classify("scripture-book", "", "text:scripture/bom/alma"));
        assertEquals(Lexicon.Kind.SCRIPTURE, Lexicon.classify("", "scripture", ""));
        assertEquals(Lexicon.Kind.TALKS, Lexicon.classify("", "talk", ""));
        assertEquals(Lexicon.Kind.TALKS, Lexicon.classify("series", "", "text:talk/2025/10"));
        assertEquals(Lexicon.Kind.HYMNS, Lexicon.classify("", "hymn", ""));
        assertEquals(Lexicon.Kind.READALONG, Lexicon.classify("", "", "readalong:stories/one"));
        assertEquals(Lexicon.Kind.SHOW, Lexicon.classify("show", "", "plex:1"));
        assertEquals(Lexicon.Kind.SEASON, Lexicon.classify("season", "", "plex:2"));
        assertEquals(Lexicon.Kind.ALBUM, Lexicon.classify("album", "", "plex:3"));
        assertEquals(Lexicon.Kind.ARTIST, Lexicon.classify("artist", "", "plex:4"));
        assertEquals(Lexicon.Kind.PLAYLIST, Lexicon.classify("playlist", "", "plex:5"));
        assertEquals(Lexicon.Kind.AUDIOBOOK, Lexicon.classify("book", "", "plex:6"));
        assertEquals(Lexicon.Kind.AUDIOBOOK, Lexicon.classify("audiobook", "", "plex:6"));
        assertEquals(Lexicon.Kind.TALKS, Lexicon.classify("series", "", "plex:7"));
        assertEquals(Lexicon.Kind.MUSIC, Lexicon.classify("music", "", "plex:8"));
        // A named season (a course): the season's own title says so.
        assertEquals(Lexicon.Kind.COURSE, Lexicon.season("How to Talk to Kids"));
        assertEquals(Lexicon.Kind.SEASON, Lexicon.season("Season 2"));
        assertEquals(Lexicon.Kind.SEASON, Lexicon.season("Specials"));
        assertEquals(Lexicon.Kind.SEASON, Lexicon.season(""));
    }
}
