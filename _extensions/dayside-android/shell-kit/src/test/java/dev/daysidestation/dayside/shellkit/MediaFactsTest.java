package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

public class MediaFactsTest {
    @Test public void readsTheBlockAndTravelsAsText() throws Exception {
        MediaFacts f = MediaFacts.of(new JSONObject("{\"terms\":{\"kind\":\"poems\",\"unit\":\"poem\"},\"relations\":{\"credits\":[]},\"shape\":\"tall\"}"));
        MediaFacts back = MediaFacts.decode(f.encode());
        assertEquals("poems", back.kind());
        assertEquals("tall", back.shape());
        assertEquals("poem", back.terms().getString("unit"));
        assertNotNull(back.relationsJson());
    }

    @Test public void nothingOrBrokenIsNone() {
        assertSame(MediaFacts.NONE, MediaFacts.of(null));
        assertSame(MediaFacts.NONE, MediaFacts.of(new JSONObject()));
        for (String text : new String[] { null, "", "{", "null", "[]", "{}" }) assertSame(text, MediaFacts.NONE, MediaFacts.decode(text));
        assertEquals("", MediaFacts.NONE.encode());
        assertEquals("", MediaFacts.NONE.kind());
        assertEquals("", MediaFacts.NONE.shape());
        assertNull(MediaFacts.NONE.terms());
        assertNull(MediaFacts.NONE.relationsJson());
    }
}
