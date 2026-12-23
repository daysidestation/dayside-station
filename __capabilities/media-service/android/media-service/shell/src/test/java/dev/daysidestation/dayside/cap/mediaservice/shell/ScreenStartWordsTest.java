package dev.daysidestation.dayside.cap.mediaservice.shell;

import org.json.JSONObject;
import org.junit.Test;

import static org.junit.Assert.*;

/**
 * A start on a screen (CU-14ymvzxfja2): "Starting on <screen>…" holds until the screen reports the item,
 * says what the screen is playing meanwhile, and a start that cannot succeed says why.
 */
public class ScreenStartWordsTest {
    @org.junit.Before public void forgetAnswers() { Starting.clearForTests(); }

    @Test public void aScreenStillPlayingTheOldItemHasNotTakenTheStart() {
        Starting s = new Starting("garage", "p:plex:9|plex:8", "Elf", "", "", 0);
        // The old video plays on: not the tapped id, no change seen since the tap, playing for a while.
        assertFalse("playing something is not proof it is ours", s.landed("plex:1", "", false, false, false, true));
        // The screen reports the tapped item: landed.
        assertTrue(s.landed("plex:9", "", false, false, false, false));
        // Its item changed after the tap: landed.
        assertTrue(s.landed("plex:2", "", false, true, false, false));
    }

    @Test public void thisPhonesStartStillLandsByPlayingAWhile() {
        Starting s = new Starting(NowPlayingActivity.LOCAL, "p:plex:9|plex:8", "Elf", "", "", 0);
        assertTrue(s.landed("plex:1", "", false, false, false, true));
    }

    @Test public void theLineSaysWhatPlaysThereMeanwhile() {
        Starting s = new Starting("garage", "p:plex:9|plex:8", "Elf", "", "", 0);
        assertEquals("Starting on Garage…", s.line(1_000, "Garage", ""));
        assertEquals("Starting on Garage… It is playing Rocky now", s.line(1_000, "Garage", "Rocky"));
        assertEquals("Still starting on Garage… It is playing Rocky now",
                s.line(Starting.SLOW_MS + 1, "Garage", "Rocky"));
        assertEquals("this phone never says it", "Starting…", s.line(1_000, "", "Rocky"));
    }

    @Test public void aStartThatCannotSucceedSaysWhy() throws Exception {
        assertEquals("Garage can't hear commands right now. Open the app there.", NowPlayingActivity.startLine(
                new JSONObject("{\"accepted\":false,\"status\":409,\"code\":\"NO_RECEIVER\",\"error\":\"No command handler is mounted on this device\"}"), "Garage"));
        assertEquals("Garage is off", NowPlayingActivity.startLine(
                new JSONObject("{\"accepted\":false,\"status\":409,\"code\":\"DEVICE_OFFLINE\",\"error\":\"offline\"}"), "Garage"));
        assertEquals("Garage refused it", NowPlayingActivity.startLine(
                new JSONObject("{\"accepted\":false,\"status\":409,\"code\":\"DEVICE_REFUSED\",\"error\":\"no\"}"), "Garage"));
        assertEquals("a sentence home wrote wins", "The speaker hub is busy with another speaker.", NowPlayingActivity.startLine(new JSONObject(
                "{\"accepted\":false,\"code\":\"load\",\"refusal\":\"HUB_BUSY\",\"error\":\"The speaker hub is busy with another speaker.\"}"), "Garage"));
    }

    @Test public void aCommandWithNoReceiverSaysSo() throws Exception {
        assertEquals("Garage can't hear commands right now. Open the app there.", ScreenPlayer.commandLine(new JSONObject(
                "{\"ok\":true,\"status\":409,\"accepted\":false,\"code\":\"NO_RECEIVER\",\"error\":\"No command handler is mounted on this device\"}"), "Garage"));
    }
}
