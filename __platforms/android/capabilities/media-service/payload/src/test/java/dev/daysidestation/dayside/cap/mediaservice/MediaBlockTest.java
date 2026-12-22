package dev.daysidestation.dayside.cap.mediaservice;

import static org.junit.Assert.*;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class MediaBlockTest {
    static final String TRACK = "{\"terms\":{\"kind\":\"music\",\"collection\":\"album\",\"collections\":\"albums\",\"unit\":\"track\","
            + "\"units\":\"tracks\",\"parent\":\"album\",\"grandparent\":\"album artist\",\"ordinal\":\"Track 3 of 12\",\"next\":\"Next track\","
            + "\"inOrder\":false,\"roles\":{\"maker\":\"Artist\",\"owner\":\"Album artist\"}},"
            + "\"relations\":{\"tree\":[{\"role\":\"parent\",\"kind\":\"album\",\"id\":\"plex:100\",\"title\":\"An Album\"},"
            + "{\"role\":\"grandparent\",\"kind\":\"artist\",\"id\":\"plex:99\",\"title\":\"A Label\"}],"
            + "\"credits\":[{\"role\":\"maker\",\"label\":\"Artist\",\"name\":\"Ada Quill\"}],"
            + "\"source\":{\"kind\":\"playlist\",\"id\":\"plex:9\",\"title\":\"Sunday\",\"ordinal\":3,\"count\":40}},"
            + "\"art\":{\"url\":\"/api/v1/proxy/x\",\"shape\":\"square\"}}";

    @Test public void keepsWhatTheScreensReadAndDropsTheRest() throws Exception {
        JSONObject b = MediaBlock.of(new JSONObject(TRACK));
        assertEquals("track", b.getJSONObject("terms").getString("unit"));
        assertFalse("credits carry their own labels", b.getJSONObject("terms").has("roles"));
        assertEquals("square", b.getString("shape"));
        assertEquals("Sunday", b.getJSONObject("relations").getJSONObject("source").getString("title"));
        assertTrue("1,000 of these ride in one queue: " + b.toString().length(), b.toString().length() <= 700);
    }

    @Test public void aBrokenAnswerIsReadForWhatItHas() throws Exception {
        assertNull(MediaBlock.of(new JSONObject("{\"terms\":\"music\",\"relations\":{\"tree\":[]}}")));
        JSONObject b = MediaBlock.of(new JSONObject("{\"terms\":{\"kind\":\"music\",\"unit\":null,\"inOrder\":\"?\"},"
                + "\"relations\":{\"tree\":\"x\",\"credits\":[null,7],\"source\":[]},\"art\":\"/a.jpg\"}"));
        assertEquals("{\"terms\":{\"kind\":\"music\"}}", b.toString());
    }

    /** Home could not read what would name the kind: the shell must know, on an item and on a row. */
    @Test public void unsureWordsSayTheyAre() throws Exception {
        JSONObject b = MediaBlock.of(new JSONObject("{\"terms\":{\"kind\":\"show\",\"unsure\":true}}"));
        assertTrue(b.getJSONObject("terms").getBoolean("unsure"));
        assertTrue(MediaBlock.unsure(b));
        assertTrue("a row", MediaBlock.unsure(MediaBlock.asRow(b)));
        for (String sure : new String[] { "{\"terms\":{\"kind\":\"show\"}}", "{\"terms\":{\"kind\":\"show\",\"unsure\":false}}", "{\"terms\":{\"kind\":\"show\",\"unsure\":null}}" }) {
            JSONObject s = MediaBlock.of(new JSONObject(sure));
            assertFalse(s.getJSONObject("terms").has("unsure"));
            assertFalse(MediaBlock.unsure(s));
        }
        assertFalse(MediaBlock.unsure(null));
        assertNull("unsure of nothing", MediaBlock.of(new JSONObject("{\"terms\":{\"unsure\":true}}")));
    }

    @Test public void anAnswerWithoutTermsHasNoBlock() throws Exception {
        assertNull(MediaBlock.of(new JSONObject("{\"title\":\"x\"}")));
        assertNull(MediaBlock.of(null));
    }

    /** What {@link #TRACK} becomes. The shell reads this same text in MediaFactsTest.BLOCK: change both together. */
    static final String BLOCK = "{\"terms\":{\"kind\":\"music\",\"collection\":\"album\",\"collections\":\"albums\",\"unit\":\"track\",\"units\":\"tracks\",\"parent\":\"album\","
            + "\"ordinal\":\"Track 3 of 12\",\"next\":\"Next track\"},"
            + "\"relations\":{\"tree\":[{\"role\":\"parent\",\"kind\":\"album\",\"id\":\"plex:100\",\"title\":\"An Album\"},"
            + "{\"role\":\"grandparent\",\"kind\":\"artist\",\"id\":\"plex:99\",\"title\":\"A Label\"}],"
            + "\"credits\":[{\"role\":\"maker\",\"label\":\"Artist\",\"name\":\"Ada Quill\"}],"
            + "\"source\":{\"kind\":\"playlist\",\"id\":\"plex:9\",\"title\":\"Sunday\",\"ordinal\":3,\"count\":40}},\"shape\":\"square\"}";

    @Test public void theBlockIsTheTextTheShellReads() throws Exception {
        JSONObject b = MediaBlock.of(new JSONObject(TRACK));
        assertEquals(sorted(new JSONObject(BLOCK)), sorted(b));
    }

    @Test public void anEntryWithNothingKnownIsLeftOutAndTakesNoPlace() throws Exception {
        StringBuilder empties = new StringBuilder();
        for (int i = 0; i < 6; i++) empties.append("{},{\"other\":1},");
        JSONObject b = MediaBlock.of(new JSONObject("{\"terms\":{\"kind\":\"music\"},\"relations\":{"
                + "\"tree\":[" + empties + "{\"role\":\"parent\",\"title\":\"An Album\"}],"
                + "\"credits\":[" + empties + "{\"name\":\"Ada Quill\"}],\"source\":{\"other\":true,\"count\":0}}}"));
        assertEquals(sorted(new JSONObject("{\"terms\":{\"kind\":\"music\"},\"relations\":{"
                + "\"tree\":[{\"role\":\"parent\",\"title\":\"An Album\"}],\"credits\":[{\"name\":\"Ada Quill\"}]}}")), sorted(b));
        JSONObject none = MediaBlock.of(new JSONObject("{\"terms\":{\"kind\":\"music\"},\"relations\":{\"tree\":[{}],\"credits\":[{}],\"source\":{}}}"));
        assertFalse(none.toString(), none.has("relations"));
        assertNull("terms with no known word are no terms", MediaBlock.of(new JSONObject("{\"terms\":{\"other\":\"x\"}}")));
    }

    @Test public void theFirstSixCreditsAreKeptInOrder() throws Exception {
        StringBuilder eight = new StringBuilder();
        for (int i = 1; i <= 8; i++) eight.append(i == 1 ? "" : ",").append("{\"name\":\"Player ").append(i).append("\"}");
        JSONArray kept = MediaBlock.of(new JSONObject("{\"terms\":{\"kind\":\"music\"},\"relations\":{\"credits\":[" + eight + "]}}"))
                .getJSONObject("relations").getJSONArray("credits");
        assertEquals(6, kept.length());
        for (int i = 0; i < 6; i++) assertEquals("Player " + (i + 1), kept.getJSONObject(i).getString("name"));
    }

    /** JSON as text with every object's keys in order: two blocks that say the same are equal. */
    static String sorted(Object v) throws Exception {
        StringBuilder out = new StringBuilder();
        if (v instanceof JSONObject) {
            java.util.TreeSet<String> keys = new java.util.TreeSet<>();
            for (java.util.Iterator<String> k = ((JSONObject) v).keys(); k.hasNext(); ) keys.add(k.next());
            for (String k : keys) out.append(k).append('=').append(sorted(((JSONObject) v).get(k))).append(';');
            return "{" + out + "}";
        }
        if (v instanceof JSONArray) {
            for (int i = 0; i < ((JSONArray) v).length(); i++) out.append(sorted(((JSONArray) v).get(i))).append(',');
            return "[" + out + "]";
        }
        return v instanceof String ? JSONObject.quote((String) v) : String.valueOf(v);
    }

    // Home's answers as its describer writes them: terms, relations and art beside the item's own fields.

    /** One poem: what a list row, a text level row and a Continue row carry. */
    static final String DESCRIBED_POEM = "\"terms\":{\"kind\":\"poems\",\"collection\":\"poem collection\",\"collections\":\"poem collections\",\"unit\":\"poem\",\"units\":\"poems\","
            + "\"parent\":\"poem collection\",\"grandparent\":\"anthology\",\"ordinal\":\"Poem 70\",\"next\":\"Next poem\",\"inOrder\":true,\"roles\":{\"maker\":\"Poet\",\"owner\":\"Editor\"}},"
            + "\"relations\":{\"tree\":[{\"role\":\"parent\",\"kind\":\"collection\",\"id\":\"readalong:poetry/sample\",\"title\":\"Sample Poems\"}],"
            + "\"credits\":[{\"role\":\"maker\",\"label\":\"Poet\",\"name\":\"Ada Quill\"}]},\"art\":{\"url\":\"/t/70\",\"shape\":\"square\"}";

    /** A book itself: a container has no ordinal. */
    static final String DESCRIBED_BOOK = "\"terms\":{\"kind\":\"book\",\"collection\":\"book\",\"collections\":\"books\",\"unit\":\"chapter\",\"units\":\"chapters\","
            + "\"parent\":\"book\",\"grandparent\":\"series\",\"ordinal\":null,\"next\":\"Next chapter\",\"inOrder\":true,\"roles\":{\"maker\":\"Author\",\"narrator\":\"Narrator\"}},"
            + "\"relations\":{\"tree\":[{\"role\":\"parent\",\"kind\":\"artist\",\"id\":\"plex:50\",\"title\":\"Ada Quill\"}],\"credits\":[]},\"art\":{\"url\":\"/t/500\",\"shape\":\"square\"}";

    /** A named season: a course of lessons. */
    static final String DESCRIBED_COURSE = "\"terms\":{\"kind\":\"course\",\"collection\":\"course\",\"collections\":\"courses\",\"unit\":\"lesson\",\"units\":\"lessons\","
            + "\"parent\":\"course\",\"grandparent\":\"collection\",\"ordinal\":null,\"next\":\"Next lesson\",\"inOrder\":true,\"roles\":{\"maker\":\"Presenter\",\"owner\":\"Provider\"}},"
            + "\"relations\":{\"tree\":[],\"credits\":[]},\"art\":{\"url\":null,\"shape\":\"landscape\"}";

    /** A scripture chapter. */
    static final String DESCRIBED_CHAPTER = "\"terms\":{\"kind\":\"scripture\",\"collection\":\"book\",\"collections\":\"books\",\"unit\":\"chapter\",\"units\":\"chapters\","
            + "\"parent\":\"book\",\"grandparent\":\"volume\",\"ordinal\":\"Chapter 32\",\"next\":\"Next chapter\",\"inOrder\":true,\"roles\":{}},"
            + "\"relations\":{\"tree\":[],\"credits\":[]},\"art\":{\"url\":null,\"shape\":\"square\"}";

    /** A talk. */
    static final String DESCRIBED_TALK = "\"terms\":{\"kind\":\"talks\",\"collection\":\"series\",\"collections\":\"series\",\"unit\":\"talk\",\"units\":\"talks\","
            + "\"parent\":\"series\",\"grandparent\":\"speaker\",\"ordinal\":\"Talk 3 of 33\",\"next\":\"Next talk\",\"inOrder\":true,\"roles\":{\"maker\":\"Speaker\",\"owner\":\"Publisher\"}},"
            + "\"relations\":{\"tree\":[],\"credits\":[]},\"art\":{\"url\":null,\"shape\":\"square\"}";

    /** {@code o} with a description's fields ({@link #DESCRIBED_POEM}) put on it, as home assigns them. */
    static JSONObject described(JSONObject o, String description) throws Exception {
        JSONObject d = new JSONObject("{" + description + "}");
        for (java.util.Iterator<String> k = d.keys(); k.hasNext(); ) { String key = k.next(); o.put(key, d.get(key)); }
        return o;
    }

    /** The unit a node, an about or a row says ("poem"), from its block. */
    static String unit(JSONObject o) throws Exception { return o.getJSONObject("media").getJSONObject("terms").getString("unit"); }
}
