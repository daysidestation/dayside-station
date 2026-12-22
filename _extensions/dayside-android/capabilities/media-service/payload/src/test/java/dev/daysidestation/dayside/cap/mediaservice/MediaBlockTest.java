package dev.daysidestation.dayside.cap.mediaservice;

import static org.junit.Assert.*;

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

    @Test public void anAnswerWithoutTermsHasNoBlock() throws Exception {
        assertNull(MediaBlock.of(new JSONObject("{\"title\":\"x\"}")));
        assertNull(MediaBlock.of(null));
    }
}
