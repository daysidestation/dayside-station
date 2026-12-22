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
}
