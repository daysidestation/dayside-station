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
        assertEquals("Page 91 · Flows", new DeviceState.Card("Mac", false).render(reply, "", null, 100).secondLine());
    }

    @Test public void revokedActivityRestoresLegacyTileAfterFailedCheck() throws Exception {
        JSONObject failed = new JSONObject().put("status",500);
        for (String state : new String[]{"playing","paused"}) {
            DeviceState.Card card = new DeviceState.Card("TV",false);
            JSONObject snapshot = snap(state,true).put("position",2);
            snapshot.getJSONObject("currentItem").put("duration",60).put("thumbnail","cover");
            JSONObject success = new JSONObject().put("status",200).put("snapshot",snapshot);
            boolean playing = "playing".equals(state);
            String label = "Private";
            assertEquals(label,card.render(success,"Private",null,100).secondLine());
            assertEquals(label,card.render(failed,"Private",null,200).secondLine());
            assertEquals(true,card.usesActivity);
            dev.daysidestation.dayside.shellkit.DeviceTileModel restored = card.render(failed,"",null,300);
            assertEquals(false,card.usesActivity);
            assertEquals("Flows",restored.now.title);
            assertEquals("cover",restored.now.thumbnail);
            assertEquals(100,restored.now.receivedAtMs);
            assertEquals("playing".equals(state),restored.now.playing);
        }
        DeviceState.Card unknown = new DeviceState.Card("Speaker",false);
        assertEquals("Private",unknown.render(failed,"Private",null,100).status);
        assertEquals("Status unavailable",unknown.render(failed,"",null,200).status);
    }

    /** The older session answer may still be of the item before: nothing of it shows beside the activity. */
    @Test public void aCardShowsTheActivityAndNothingOfAnOlderSession() throws Exception {
        JSONObject snapshot = snap("playing",true).put("position",12);
        snapshot.getJSONObject("currentItem").put("title","temples").put("duration",100).put("thumbnail","old");
        JSONObject older = new JSONObject().put("status",200).put("snapshot",snapshot);
        JSONObject doc = new JSONObject().put("title","August 2010").put("picture","cover").put("fraction",0.82).put("place","104\u2013105");
        dev.daysidestation.dayside.shellkit.DeviceTileModel m = new DeviceState.Card("Office",false).render(older,"August 2010 \u00b7 Pages 104\u2013105 of 128",doc,100);
        assertEquals("August 2010",m.secondLine());
        assertEquals("cover",m.now.thumbnail);
        assertEquals(0.82f,m.fraction(5000),1e-4);
        assertEquals("104\u2013105",m.trailing(5000));

        JSONObject song = new JSONObject().put("title","Flows").put("picture","art").put("state","playing").put("position",13).put("duration",100).put("rate",1);
        m = new DeviceState.Card("Office",false).render(older,"Flows \u00b7 playing \u00b7 0:13 of 1:40",song,1000);
        assertEquals("Flows",m.secondLine());
        assertEquals("0:15",m.trailing(3000));

        JSONObject plain = new JSONObject().put("title","Fitness");
        m = new DeviceState.Card("Garage",false).render(older,"Fitness",plain,100);
        assertEquals("Fitness",m.secondLine());
        assertEquals(false,m.showsThumbnail());
        assertEquals(false,m.hasBar());
    }

    @Test public void aFailedCheckKeepsWhatWasShown() {
        assertEquals("home restarting", DeviceState.ASLEEP, DeviceState.after(DeviceState.ASLEEP, DeviceState.UNKNOWN));
        assertEquals(DeviceState.PLAYING, DeviceState.after(DeviceState.PLAYING, DeviceState.UNKNOWN));
        assertEquals("nothing shown yet", DeviceState.UNKNOWN, DeviceState.after(DeviceState.UNKNOWN, DeviceState.UNKNOWN));
        assertEquals("first check", DeviceState.UNKNOWN, DeviceState.after(null, DeviceState.UNKNOWN));
        assertEquals("a real answer always lands", DeviceState.OFF, DeviceState.after(DeviceState.READY, DeviceState.OFF));
    }

    @Test public void aPlaceNotReadDrawsNoBarAndNoTime() throws Exception {
        JSONObject snapshot = snap("playing",true).put("position",0).put("positionKnown",false);
        snapshot.getJSONObject("currentItem").put("duration",60);
        dev.daysidestation.dayside.shellkit.DeviceTileModel tile = new DeviceState.Card("TV",false)
                .render(new JSONObject().put("status",200).put("snapshot",snapshot),"",null,100);
        assertEquals(-1L,tile.now.positionMs);
    }
}
