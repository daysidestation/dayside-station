package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

/**
 * Play anyway and "Replace it?" on the phone. The phone only asks: home and the screen decide, and a
 * fingerprint at the screen's own reader is what lifts a workout's lock (shared/contracts/media).
 */
public class ScreenPlayAnywayTest {
    @Test public void aPlayAnywayIsAPlayWithTheGovernanceOverride() throws Exception {
        JSONObject r = ScreenCommands.playAnyway("garage-tv");
        assertEquals("garage-tv", r.getString("device"));
        assertEquals("transport", r.getString("command"));
        assertEquals("play", r.getString("action"));
        assertEquals("governance", r.getString("override"));
        assertFalse("a plain play never carries it", ScreenCommands.playWhenReady("garage-tv", true).has("override"));
    }

    @Test public void aStartThatAsksCarriesTheQuestionAndLaterTheYes() throws Exception {
        JSONObject load = ScreenCommands.load("garage-tv", "play", "plex:1", false);
        assertFalse(load.has("askIfBusy"));
        JSONObject asking = ScreenCommands.askingIfBusy(load);
        assertTrue(asking.getBoolean("askIfBusy"));
        assertFalse(asking.has("replaceOk"));
        JSONObject yes = ScreenCommands.replaceConfirmed(load);
        assertTrue(yes.getBoolean("askIfBusy"));
        assertTrue(yes.getBoolean("replaceOk"));
    }

    @Test public void theLockedLineSaysWhatToDoAndTheWorkoutHasItLocked() throws Exception {
        JSONObject reply = new JSONObject("{\"ok\":true,\"status\":502,\"accepted\":false,\"code\":\"GOVERNED\",\"error\":\"The workout has the video locked\"}");
        String line = ScreenPlayer.commandLine(reply, "Garage");
        assertTrue(line, line.contains("workout has the video locked"));
        assertTrue(line, line.contains("play again to play anyway"));
        assertTrue(ScreenPlayer.isGoverned(reply));
        assertFalse(ScreenPlayer.isGoverned(new JSONObject("{\"status\":502,\"code\":\"DEVICE_REFUSED\"}")));
        assertFalse(ScreenPlayer.isGoverned(null));
    }

    @Test public void theSecondPlayCountsOnlyJustAfterTheLockedAnswer() {
        long t = 100_000;
        assertFalse("never refused", ScreenPlayer.playAnywayArmed(0, t));
        assertTrue(ScreenPlayer.playAnywayArmed(t - 1_000, t));
        assertTrue(ScreenPlayer.playAnywayArmed(t - ScreenPlayer.PLAY_ANYWAY_MS + 1, t));
        assertFalse("too long ago: a new play is a plain play", ScreenPlayer.playAnywayArmed(t - ScreenPlayer.PLAY_ANYWAY_MS - 1, t));
    }

    @Test public void aBusyScreenSaysWhatItIsShowingAndOffersNothingWithoutAWord() throws Exception {
        assertEquals("Garage is showing Forza Horizon 5", NowPlayingActivity.startLine(new JSONObject(
                "{\"accepted\":false,\"status\":409,\"code\":\"SCREEN_BUSY\",\"showing\":{\"title\":\"Forza Horizon 5\",\"state\":\"paused\"}}"), "Garage"));
        assertEquals("Garage is showing something", NowPlayingActivity.startLine(new JSONObject(
                "{\"accepted\":false,\"status\":409,\"code\":\"SCREEN_BUSY\",\"showing\":{\"title\":\"\"}}"), "Garage"));
        assertTrue(NowPlayingActivity.isBusy(new JSONObject("{\"accepted\":false,\"code\":\"SCREEN_BUSY\"}")));
        assertFalse(NowPlayingActivity.isBusy(new JSONObject("{\"accepted\":true}")));
        assertFalse(NowPlayingActivity.isBusy(new JSONObject("{\"accepted\":false,\"code\":\"DEVICE_OFFLINE\"}")));
    }

    // A visible button on the refusal line: the same second press, offered while it is still armed.
    @Test public void theOfferIsPublishedOnlyWhileTheSecondPressIsArmed() {
        long t = 100_000;
        assertEquals("", ScreenPlayer.playAnywayOffer(0, t));
        assertEquals("1", ScreenPlayer.playAnywayOffer(t - 1_000, t));
        assertEquals("", ScreenPlayer.playAnywayOffer(t - ScreenPlayer.PLAY_ANYWAY_MS - 1, t));
    }

    @Test public void nowPlayingOffersPlayAnywayOnlyForTheServicesWord() {
        assertTrue(NowPlayingActivity.offersPlayAnyway("1"));
        assertFalse(NowPlayingActivity.offersPlayAnyway(""));
        assertFalse(NowPlayingActivity.offersPlayAnyway(null));
        assertEquals("Play anyway", NowPlayingActivity.PLAY_ANYWAY_ACTION);
        assertEquals("1", RemoteControlService.playAnywayExtraValue(true));
        assertEquals("", RemoteControlService.playAnywayExtraValue(false));
    }
}
