package dev.daysidestation.dayside.cap.widgets.shell;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

public class IntakeWordsTest {
    private static JSONObject s(String transport, String title, String screen) throws Exception {
        return new JSONObject().put("id", "kc-s24").put("name", "KC's S24").put("transport", transport)
                .put("title", title).put("screen", screen);
    }

    @Test public void theLineReadsLikeAPlayers() throws Exception {
        assertEquals("Endurance", IntakeWords.line(s("playing", "Endurance", ""), ""));
        assertEquals("Endurance · paused", IntakeWords.line(s("paused", "Endurance", ""), ""));
        assertEquals("Stopped", IntakeWords.line(s("stopped", "Endurance", ""), ""));
        assertEquals("Playing", IntakeWords.line(s("playing", " ", ""), ""));
        assertEquals("Connected", IntakeWords.line(s("", "", ""), ""));
        assertTrue(IntakeWords.playing(s("playing", "x", "")));
        assertFalse(IntakeWords.playing(s("paused", "x", "")));
    }

    @Test public void whereItShowsFollows() throws Exception {
        assertEquals("Endurance · on Office", IntakeWords.line(s("playing", "Endurance", "office-tv"), "Office"));
        assertEquals("Endurance · paused · on Office", IntakeWords.line(s("paused", "Endurance", "office-tv"), "Office"));
    }

    @Test public void aScreenIsNamedFromTheKeptList() {
        String kept = "[{\"id\":\"office-tv\",\"name\":\"Office\"},{\"id\":\"garage-tv\",\"name\":\"\"}]";
        assertEquals("Office", IntakeWords.screenName("office-tv", kept));
        assertEquals("garage-tv", IntakeWords.screenName("garage-tv", kept));
        assertEquals("den-tv", IntakeWords.screenName("den-tv", kept));
        assertEquals("den-tv", IntakeWords.screenName("den-tv", "not json"));
        assertEquals("", IntakeWords.screenName("", kept));
    }

    @Test public void sessionsAreReadInOrderAndNoneIsNone() {
        assertEquals(0, IntakeWords.sessions("{\"ok\":true,\"sessions\":[]}").size());
        assertEquals(0, IntakeWords.sessions("").size());
        assertEquals(0, IntakeWords.sessions("garbage").size());
        assertEquals(1, IntakeWords.sessions("{\"sessions\":[{\"id\":\"a\"},{\"name\":\"no id\"}]}").size());
    }

    @Test public void aRefusalSaysWhy() throws Exception {
        assertNull(IntakeWords.refusal(new JSONObject().put("accepted", true).put("status", 200), "move"));
        assertEquals("Home can't move a phone yet", IntakeWords.refusal(new JSONObject().put("accepted", false).put("status", 404), "move"));
        assertEquals("Home can't stop a phone yet", IntakeWords.refusal(new JSONObject().put("accepted", false).put("status", 503), "stop"));
        assertEquals("Home didn't answer", IntakeWords.refusal(new JSONObject().put("accepted", false).put("status", 0), "stop"));
        assertEquals("Couldn't stop it", IntakeWords.refusal(new JSONObject().put("accepted", false).put("status", 502), "stop"));
    }
}
