package dev.daysidestation.dayside.cap.mediaservice;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.backend.Http;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.io.File;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public class IntakeRemoteTest {
    private final List<String> calls = new ArrayList<>();
    private final Map<String, Http.Reply> replies = new HashMap<>();
    private Http.Reply fallback = new Http.Reply(200, "{\"ok\":true}");

    private final Http http = new Http() {
        @Override public Reply get(String url) { calls.add("GET " + url); return replies.getOrDefault(url, fallback); }
        @Override public Reply postJson(String url, String json) { calls.add("POST " + url + " " + json); return replies.getOrDefault(url, fallback); }
        @Override public Reply postFile(String url, String contentType, File file, Map<String, String> headers) {
            throw new AssertionError("no uploads");
        }
    };

    private final IntakeRemote remote = new IntakeRemote(http, path -> "https://home.example" + path);

    private static final String LIST = "https://home.example/api/v1/intake";

    /** Each session is named fields only; the screen comes from the session's own answer when the list lacks it. */
    @Test public void sessionsCarryNamedFieldsAndTheirScreen() throws Exception {
        replies.put(LIST, new Http.Reply(200, "{\"ok\":true,\"sessions\":[{\"sourceId\":\"kc-s24\",\"sourceName\":\"KC's S24\","
                + "\"transport\":\"playing\",\"track\":{\"title\":\"Endurance\",\"artist\":\"A\",\"album\":null,\"durationMs\":1000},"
                + "\"positionMs\":500,\"sampledAt\":\"x\",\"host\":\"10.0.0.9\"}]}"));
        replies.put(LIST + "/kc-s24", new Http.Reply(200, "{\"ok\":true,\"session\":{\"sourceId\":\"kc-s24\",\"screen\":\"office-tv\"}}"));
        JSONArray sessions = remote.sessions().getJSONArray("sessions");
        assertEquals(1, sessions.length());
        JSONObject s = sessions.getJSONObject(0);
        assertEquals("kc-s24", s.getString("id"));
        assertEquals("KC's S24", s.getString("name"));
        assertEquals("playing", s.getString("transport"));
        assertEquals("Endurance", s.getString("title"));
        assertEquals("", s.getString("album"));
        assertEquals(1000, s.getLong("durationMs"));
        assertEquals("office-tv", s.getString("screen"));
        assertFalse("only named fields leave", s.toString().contains("10.0.0.9"));
        assertEquals(2, calls.size());
    }

    /** A list that already says the screen (null: none) is not asked again; a bad id is skipped. */
    @Test public void aListWithTheScreenIsReadOnceAndBadIdsAreDropped() throws Exception {
        replies.put(LIST, new Http.Reply(200, "{\"ok\":true,\"sessions\":[{\"sourceId\":\"kc-s24\",\"screen\":null,\"transport\":\"weird\"},"
                + "{\"sourceId\":\"../x\"},{\"sourceId\":\"tab\",\"screen\":\"../../x\"}]}"));
        JSONArray sessions = remote.sessions().getJSONArray("sessions");
        assertEquals(2, sessions.length());
        assertEquals("", sessions.getJSONObject(0).getString("screen"));
        assertEquals("", sessions.getJSONObject(0).getString("transport"));
        assertEquals("kc-s24", sessions.getJSONObject(0).getString("name"));
        assertEquals("", sessions.getJSONObject(1).getString("screen"));
        assertEquals(1, calls.size());
    }

    /** The screen lookup failing leaves "": the list still answers. */
    @Test public void aSessionWhoseOwnAnswerFailsHasNoScreen() throws Exception {
        replies.put(LIST, new Http.Reply(200, "{\"ok\":true,\"sessions\":[{\"sourceId\":\"kc-s24\"}]}"));
        replies.put(LIST + "/kc-s24", new Http.Reply(500, ""));
        assertEquals("", remote.sessions().getJSONArray("sessions").getJSONObject(0).getString("screen"));
    }

    @Test public void anEmptyListIsNoSessions() throws Exception {
        replies.put(LIST, new Http.Reply(200, "{\"ok\":true,\"sessions\":[]}"));
        assertEquals(0, remote.sessions().getJSONArray("sessions").length());
    }

    @Test(expected = MediaApi.Refused.class)
    public void aRefusedListIsRefused() throws Exception {
        replies.put(LIST, new Http.Reply(503, ""));
        remote.sessions();
    }

    @Test public void commandsMoveAndStopPostToTheirRoutes() throws Exception {
        assertTrue(remote.command("kc-s24", "pause").getBoolean("accepted"));
        assertEquals("POST " + LIST + "/kc-s24/command {\"command\":\"pause\"}", calls.get(0));
        remote.move("kc-s24", "office-tv");
        assertEquals("POST " + LIST + "/kc-s24/move {\"screen\":\"office-tv\"}", calls.get(1));
        remote.stop("kc-s24");
        assertEquals("POST " + LIST + "/kc-s24/stop {}", calls.get(2));
    }

    /** A route not there yet (404) is handed back, not thrown: the tab says it is not available. */
    @Test public void aMissingRouteIsAnswerNotAnError() throws Exception {
        fallback = new Http.Reply(404, "<html>Cannot POST</html>");
        JSONObject reply = remote.move("kc-s24", "office-tv");
        assertEquals(404, reply.getInt("status"));
        assertFalse(reply.getBoolean("accepted"));
    }

    @Test public void badCommandsSourcesAndScreensSendNothing() throws Exception {
        String[][] bad = { {"kc-s24", "stop"}, {"kc-s24", ""}, {"../x", "play"}, {"", "play"} };
        for (String[] b : bad) {
            try { remote.command(b[0], b[1]); fail("sent " + b[0] + " " + b[1]); } catch (IllegalArgumentException expected) { }
        }
        try { remote.move("kc-s24", "../x"); fail(); } catch (IllegalArgumentException expected) { }
        try { remote.stop("KC S24"); fail(); } catch (IllegalArgumentException expected) { }
        assertTrue(calls.isEmpty());
    }
}
