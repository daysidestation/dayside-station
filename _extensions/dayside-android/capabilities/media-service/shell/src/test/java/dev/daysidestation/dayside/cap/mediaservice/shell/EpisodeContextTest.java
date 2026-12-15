package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

public class EpisodeContextTest {
    private static JSONObject parents(String show) throws Exception {
        return new JSONObject().put("show", new JSONObject().put("id", show).put("kind", "show"))
                .put("season", new JSONObject().put("id", "c:plex:59494").put("kind", "season"));
    }

    @Test public void aBareEpisodeGoesInItsShowsQueueStartedAtItself() throws Exception {
        String[] bare = Starting.screenLoad("p:plex:266151");
        assertTrue(EpisodeContext.asks(bare));
        assertArrayEquals(new String[] { "queue", "plex:59493", "plex:266151" }, EpisodeContext.inShow(bare, parents("c:plex:59493")));
    }

    @Test public void anEpisodeOnItsSeasonsPageRollsOnThroughTheShow() throws Exception {
        String[] season = Starting.screenLoad("p:plex:266151|plex:59494");
        assertEquals("plex:266151", EpisodeContext.item(season));
        assertArrayEquals(new String[] { "queue", "plex:59493", "plex:266151" }, EpisodeContext.inShow(season, parents("c:plex:59493")));
    }

    @Test public void notAnEpisodeOrNoAnswerIsSentAsItWas() throws Exception {
        String[] track = Starting.screenLoad("p:plex:7|plex:5");
        JSONObject album = new JSONObject().put("album", new JSONObject().put("id", "c:plex:5"));
        assertSame(track, EpisodeContext.inShow(track, album));
        assertSame(track, EpisodeContext.inShow(track, null));
        assertSame("an id the screen would refuse", track, EpisodeContext.inShow(track, parents("c:plex:5?x")));
        String[] list = Starting.screenLoad("c:plex:59493");
        assertFalse("a whole list asks nothing", EpisodeContext.asks(list));
        assertFalse("only Plex has shows", EpisodeContext.asks(Starting.screenLoad("p:readalong:talks/x/1")));
        assertSame(list, EpisodeContext.inShow(list, parents("c:plex:59493")));
    }

    @Test public void theRequestNamesTheShowAndTheEpisode() throws Exception {
        String[] sent = EpisodeContext.inShow(Starting.screenLoad("p:plex:266151"), parents("c:plex:59493"));
        JSONObject request = ScreenCommands.load("livingroom-tv", sent[0], sent[1], true, sent[2]);
        assertEquals("plex:59493", request.getString("queue"));
        assertEquals("plex:266151", request.getString("startItem"));
        assertFalse("never a bare play", request.has("play"));
        assertTrue(request.getBoolean("shuffle"));
    }
}
