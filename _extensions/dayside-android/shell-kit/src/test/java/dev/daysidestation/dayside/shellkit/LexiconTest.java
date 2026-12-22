package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

/**
 * The lexicon: the words home sent (its nouns, order and place), and the default row for the words it did not send.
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
        // Home saying "unknown" in the default's own words is still home's word: what waited for it may go on.
        Lexicon.Words said = Lexicon.of(new JSONObject());
        assertTrue(said.said());
        assertFalse(Lexicon.DEFAULT.said());
        assertFalse(Lexicon.DEFAULT.sameAs(said));
        assertTrue(Lexicon.DEFAULT.sameAs(Lexicon.DEFAULT));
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

    private static Lexicon.Words words(String kind, String collection, String unit, String units, boolean inOrder) throws Exception {
        return Lexicon.of(new JSONObject().put("kind", kind).put("collection", collection)
                .put("collections", "series".equals(collection) ? collection : collection + "s").put("unit", unit).put("units", units).put("inOrder", inOrder));
    }

    @Test public void theOrdinalAndTheCounts() throws Exception {
        Lexicon.Words poems = words("poems", "poem collection", "poem", "poems", true);
        assertEquals("Poem 70", poems.ordinal(70, 0));
        assertEquals("Poem 70 of 74", poems.ordinal(70, 74));
        assertEquals("1 poem", poems.count(1));
        assertEquals("74 poems", poems.count(74));
        assertEquals("poem", poems.unitFor(1));
        assertEquals("poems", poems.unitFor(0));
        Lexicon.Words talks = words("talks", "series", "talk", "talks", true);
        assertEquals("1 series", talks.collectionCount(1));
        assertEquals("3 series", talks.collectionCount(3));
    }

    /** Courses and books play in order; shows and playlists may shuffle, and say nothing about order. */
    @Test public void theInOrderSentence() throws Exception {
        assertEquals("Courses play in order", words("course", "course", "lesson", "lessons", true).inOrderNote());
        assertEquals("Poem collections play in order", words("poems", "poem collection", "poem", "poems", true).inOrderNote());
        assertEquals("", words("show", "show", "episode", "episodes", false).inOrderNote());
        assertEquals("", Lexicon.DEFAULT.inOrderNote());
    }

    /** The settings scope names the real thing: "Kept for this poem collection", "Saved for this show". */
    @Test public void theScopeSentenceNamesTheRealThing() throws Exception {
        Lexicon.Words lesson = words("course", "course", "lesson", "lessons", true);
        assertEquals("Kept for this poem collection", words("poems", "poem collection", "poem", "poems", true).scoped("Kept"));
        assertEquals("Saved for this show", words("show", "show", "episode", "episodes", false).scoped("Saved"));
        assertEquals("Remembered for this lesson", lesson.scopedItem("Remembered"));
        assertEquals("In this course", lesson.inThis());
        assertEquals("Open this lesson", lesson.openThis());
        assertEquals("Up to the course", lesson.upTo());
    }

    /** What home said nothing of is a "collection" of "tracks", never a "course". */
    @Test public void theDefaultIsNeverACourse() {
        Lexicon.Words o = Lexicon.DEFAULT;
        for (String s : new String[] { o.collection, o.collections, o.unit, o.units, o.scoped("Kept"), o.inOrderNote(), o.upTo() })
            assertFalse(s, s.toLowerCase(java.util.Locale.ROOT).contains("course"));
    }
}
