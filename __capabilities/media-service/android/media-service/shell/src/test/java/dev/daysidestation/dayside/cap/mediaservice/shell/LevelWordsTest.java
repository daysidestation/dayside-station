package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** A shelf's level words, carried down (owner, 2026-12-16: "32 Children's Music" is the wrong label). */
public class LevelWordsTest {
    private static JSONArray words(String... pairs) throws Exception {
        JSONArray out = new JSONArray();
        for (int i = 0; i + 1 < pairs.length; i += 2) out.put(new JSONObject().put("one", pairs[i]).put("many", pairs[i + 1]));
        return out;
    }

    @Test public void theCountSaysWhatTheLevelHolds() throws Exception {
        JSONArray kids = words("series", "series", "album", "albums", "song", "songs");
        assertEquals("32\u00A0series", LevelWords.count(kids, 32));
        assertEquals("1\u00A0series", LevelWords.count(kids, 1));
        JSONArray under = LevelWords.tail(kids);
        assertEquals("1\u00A0album", LevelWords.count(under, 1));
        assertEquals("83\u00A0songs", LevelWords.count(LevelWords.tail(under), 83));
    }

    @Test public void withNoWordsThePageKeepsItsKindsWords() throws Exception {
        assertNull(LevelWords.count(null, 3));
        assertNull(LevelWords.count(new JSONArray(), 3));
        assertNull("the last level has nothing under it", LevelWords.tail(words("song", "songs")));
    }
}
