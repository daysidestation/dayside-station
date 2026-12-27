package dev.daysidestation.dayside.cap.widgets.shell;

import static org.junit.Assert.assertEquals;

import org.json.JSONObject;
import org.junit.Test;

public class DeviceStateTest {
    private static JSONObject snap(String state, boolean item) throws Exception {
        JSONObject s = new JSONObject().put("state", state);
        if (item) s.put("currentItem", new JSONObject().put("title", "Flows"));
        return s;
    }

    @Test public void aLoadedItemIsPlayingOrPaused() throws Exception {
        assertEquals(DeviceState.PLAYING, DeviceState.of(200, snap("playing", true), false));
        assertEquals(DeviceState.PAUSED, DeviceState.of(200, snap("paused", true), true));
    }

    @Test public void answeringWithNothingLoadedIsReady() throws Exception {
        assertEquals(DeviceState.READY, DeviceState.of(204, null, null));
        assertEquals(DeviceState.READY, DeviceState.of(200, snap("idle", false), false));
    }

    @Test public void notAnsweringIsAsleepWhenHomeCanWakeItElseOff() {
        assertEquals(DeviceState.ASLEEP, DeviceState.of(503, null, true));
        assertEquals(DeviceState.OFF, DeviceState.of(503, null, false));
        assertEquals(DeviceState.OFF, DeviceState.of(404, null, false));
        assertEquals("wake path not known", DeviceState.UNKNOWN, DeviceState.of(503, null, null));
        assertEquals("no answer", DeviceState.UNKNOWN, DeviceState.of(0, null, true));
    }

    @Test public void anUnreadableReplyDoesNotSayThePlayerIsOff() {
        assertEquals("Status unavailable", DeviceState.of(0, null, true).word());
        assertEquals("Status unavailable", DeviceState.of(502, null, false).word());
        assertEquals("Off", DeviceState.of(503, null, false).word());
    }

    @Test public void offGoesLastAndDimmed() {
        assertEquals(2, DeviceState.OFF.rank());
        assertEquals(0, DeviceState.ASLEEP.rank());
        assertEquals("a send wakes it, so it reads as idle: blank", "", DeviceState.ASLEEP.word());
        assertEquals("idle is blank", "", DeviceState.READY.word());
        assertEquals("Off", DeviceState.OFF.word());
        assertEquals(true, DeviceState.OFF.dimmed());
        assertEquals(false, DeviceState.ASLEEP.dimmed());
    }

    @Test public void anOpenDocumentSaysItsPage() throws Exception {
        JSONObject open = snap("paused", true).put("reading", new JSONObject().put("page", 91));
        JSONObject reply = new JSONObject().put("status", 200).put("snapshot", open);
        assertEquals("Page 91 · Flows", new DeviceState.Card("Mac", false).render(reply, "", false, 100).secondLine());
    }

    @Test public void revokedActivityRestoresLegacyTileAfterFailedCheck() throws Exception {
        JSONObject failed = new JSONObject().put("status",500);
        for (String state : new String[]{"playing","paused"}) {
            DeviceState.Card card = new DeviceState.Card("TV",false);
            JSONObject snapshot = snap(state,true).put("position",2);
            snapshot.getJSONObject("currentItem").put("duration",60).put("thumbnail","cover");
            JSONObject success = new JSONObject().put("status",200).put("snapshot",snapshot);
            boolean playing = "playing".equals(state);
            String label = playing ? "Private" : "Private …";
            assertEquals(label,card.render(success,"Private",playing,100).secondLine());
            assertEquals(label,card.render(failed,"Private",playing,200).secondLine());
            assertEquals(true,card.usesActivity);
            dev.daysidestation.dayside.shellkit.DeviceTileModel restored = card.render(failed,"",playing,300);
            assertEquals(false,card.usesActivity);
            assertEquals("Flows",restored.now.title);
            assertEquals("cover",restored.now.thumbnail);
            assertEquals(100,restored.now.receivedAtMs);
            assertEquals("playing".equals(state),restored.now.playing);
        }
        DeviceState.Card unknown = new DeviceState.Card("Speaker",false);
        assertEquals("Private …",unknown.render(failed,"Private",false,100).status);
        assertEquals("Status unavailable",unknown.render(failed,"",false,200).status);
    }

    @Test public void aFailedCheckKeepsWhatWasShown() {
        assertEquals("home restarting", DeviceState.ASLEEP, DeviceState.after(DeviceState.ASLEEP, DeviceState.UNKNOWN));
        assertEquals(DeviceState.PLAYING, DeviceState.after(DeviceState.PLAYING, DeviceState.UNKNOWN));
        assertEquals("nothing shown yet", DeviceState.UNKNOWN, DeviceState.after(DeviceState.UNKNOWN, DeviceState.UNKNOWN));
        assertEquals("first check", DeviceState.UNKNOWN, DeviceState.after(null, DeviceState.UNKNOWN));
        assertEquals("a real answer always lands", DeviceState.OFF, DeviceState.after(DeviceState.READY, DeviceState.OFF));
    }
}
