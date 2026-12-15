package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.shellkit.DeviceTileModel;
import org.json.JSONObject;
import org.junit.Test;

/** The one Play on picker: what each screen's row says, and whether it can be picked. */
public class TargetPickerTest {
    private static ScreenSnapshot snap(int status, String body) throws Exception {
        JSONObject reply = new JSONObject().put("ok", true).put("status", status);
        if (body != null) reply.put("snapshot", new JSONObject(body));
        return ScreenSnapshot.parse(reply);
    }

    private static String line(ScreenSnapshot s) { return TargetPicker.tileModel("Office", s, 0).secondLine(); }

    /** Phone 375: idle is blank (no second line); off says so; playing has its title. */
    @Test public void eachStateHasItsLine() throws Exception {
        assertEquals("Off", line(snap(503, null)));
        assertEquals("Off", line(snap(404, null)));
        assertEquals("idle says nothing", "", line(snap(204, null)));
        assertFalse(TargetPicker.tileModel("Office", snap(204, null), 0).hasSecondLine());
        String playing = "{\"state\":\"playing\",\"currentItem\":{\"title\":\"Moyda\",\"queueItemId\":\"q1\",\"contentId\":\"plex:1\"},"
                + "\"queue\":{\"items\":[{\"queueItemId\":\"q1\",\"contentId\":\"plex:1\",\"title\":\"Moyda\"}],\"currentIndex\":0}}";
        assertEquals("Moyda", line(snap(200, playing)));
        assertEquals("Moyda · paused", line(snap(200, playing.replace("\"playing\"", "\"paused\""))));
        assertEquals("Can't check", line(ScreenSnapshot.unreachable()));
    }

    /** The fleet session shape screens and hub speakers share: position (s), currentItem.duration (s), thumbnail. */
    @Test public void aPlayingAnswerHasItsBarOnlyWithARealDuration() throws Exception {
        String body = "{\"state\":\"playing\",\"position\":30,\"currentItem\":{\"title\":\"Moyda\",\"duration\":120,"
                + "\"thumbnail\":\"https://home/api/v1/display/plex/9\",\"queueItemId\":\"q1\",\"contentId\":\"plex:9\"}}";
        DeviceTileModel m = TargetPicker.tileModel("Kitchen", snap(200, body), 1000);
        assertTrue(m.hasBar());
        assertTrue(m.showsThumbnail());
        assertEquals(0.25f, m.fraction(1000), 1e-4);
        assertEquals(0.5f, m.fraction(31_000), 1e-4);
        DeviceTileModel noDuration = TargetPicker.tileModel("Kitchen", snap(200, body.replace(",\"duration\":120", "")), 0);
        assertFalse("no duration: no bar", noDuration.hasBar());
        DeviceTileModel nullPosition = TargetPicker.tileModel("Kitchen", snap(200, body.replace("\"position\":30", "\"position\":null")), 0);
        assertFalse("an older hub's null position: no bar", nullPosition.hasBar());
        assertEquals("Moyda", nullPosition.secondLine());
    }

    @Test public void anOffScreenCannotBePickedUnlessItIsInUse() throws Exception {
        assertFalse(TargetPicker.pickable(snap(503, null), false));
        assertFalse(TargetPicker.pickable(snap(404, null), false));
        assertTrue(TargetPicker.pickable(snap(503, null), true));
        assertTrue(TargetPicker.pickable(snap(204, null), false));
        assertTrue(TargetPicker.pickable(ScreenSnapshot.unreachable(), false));
    }

    /** The cached screens list carries each screen's shortName (devices.yml short_name); none is "". */
    @Test public void theCachedScreensCarryTheirShortNames() {
        java.util.List<TargetPicker.Target> ts = NowPlayingActivity.cachedScreens(
                "[{\"id\":\"yellow-room-tablet\",\"name\":\"Piano Tablet\",\"type\":\"android-tablet\",\"shortName\":\"Piano\"},"
                + "{\"id\":\"office-tv\",\"name\":\"Office Screen\",\"type\":\"linux-pc\"}]");
        assertEquals("Piano", TargetPicker.shortNameOf(ts, "yellow-room-tablet"));
        assertEquals("", TargetPicker.shortNameOf(ts, "office-tv"));
        assertEquals("", TargetPicker.shortNameOf(ts, "den-tv"));
        assertTrue(TargetPicker.lists(ts, "office-tv"));
        assertFalse(TargetPicker.lists(ts, "den-tv"));
    }

    /** The cached screens list carries each screen's preposition; the place reads it ("in office"), "on" when none. */
    @Test public void theCachedScreensCarryTheirPrepositions() {
        java.util.List<TargetPicker.Target> ts = NowPlayingActivity.cachedScreens(
                "[{\"id\":\"office-tv\",\"name\":\"Office Screen\",\"shortName\":\"Office\",\"preposition\":\"in\"},"
                + "{\"id\":\"den-tv\",\"name\":\"Den TV\"}]");
        assertEquals("in", TargetPicker.prepositionOf(ts, "office-tv"));
        assertEquals("", TargetPicker.prepositionOf(ts, "den-tv"));
        assertEquals("in office", TargetPicker.placeOf(ts, "office-tv", "Office Screen"));
        assertEquals("on den", TargetPicker.placeOf(ts, "den-tv", "Den TV"));
    }
}
