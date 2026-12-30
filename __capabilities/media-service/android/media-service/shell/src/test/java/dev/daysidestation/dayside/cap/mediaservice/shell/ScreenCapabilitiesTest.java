package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.ScreenSnapshot;

import static org.junit.Assert.*;

import androidx.media3.common.Player;

import org.json.JSONObject;
import org.junit.Test;

import java.util.Set;

/**
 * Protocol step 4: the phone's transport row and queue editing follow what the target's command handler
 * advertised (home's screen list capabilities). The phone never offers a control outside them; with none
 * advertised it keeps today's guess.
 */
public class ScreenCapabilitiesTest {
    private static final String SNAP = "{\"ok\":true,\"status\":200,\"snapshot\":{\"state\":\"playing\","
            + "\"currentItem\":{\"contentId\":\"plex:101\",\"title\":\"One\",\"duration\":200},\"position\":12,"
            + "\"queue\":{\"items\":[{\"queueItemId\":\"q:0\",\"contentId\":\"plex:100\",\"title\":\"Zero\"},"
            + "{\"queueItemId\":\"q:1\",\"contentId\":\"plex:101\",\"title\":\"One\"},"
            + "{\"queueItemId\":\"q:2\",\"contentId\":\"plex:102\",\"title\":\"Two\"}],\"currentIndex\":1},"
            + "\"config\":{\"volume\":40,\"shuffle\":false,\"repeat\":\"off\",\"playbackRate\":1}}}";

    /** A receiver that plays one item: transport and volume, nothing of the queue. */
    private static final String PLAIN = "{\"transport\":[\"play\",\"pause\",\"stop\",\"seekAbs\",\"seekRel\",\"rate\"],"
            + "\"queue\":[],\"config\":[\"volume\"],\"input\":[\"home\"],\"load\":[\"play-now\"]}";

    private static Set<Integer> offered(String caps) throws Exception {
        return ScreenPlayer.commandsFor(ScreenSnapshot.parse(new JSONObject(SNAP)), true, DeviceSurface.Capabilities.parse(caps));
    }

    @Test public void aReceiverWithoutSkipsHasNoNextOrPreviousItem() throws Exception {
        Set<Integer> c = offered(PLAIN);
        assertFalse(c.contains(Player.COMMAND_SEEK_TO_NEXT));
        assertFalse(c.contains(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM));
        assertFalse(c.contains(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM));
        assertFalse("with a previous item, Previous may skip back, which it did not advertise",
                c.contains(Player.COMMAND_SEEK_TO_PREVIOUS));
    }

    @Test public void whatItDidAdvertiseStaysOffered() throws Exception {
        Set<Integer> c = offered(PLAIN);
        assertTrue(c.contains(Player.COMMAND_PLAY_PAUSE));
        assertTrue(c.contains(Player.COMMAND_STOP));
        assertTrue(c.contains(Player.COMMAND_SEEK_BACK));
        assertTrue(c.contains(Player.COMMAND_SEEK_FORWARD));
        assertTrue(c.contains(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM));
        assertTrue(c.contains(Player.COMMAND_SET_SPEED_AND_PITCH));
        assertTrue(c.contains(Player.COMMAND_SET_DEVICE_VOLUME));
    }

    @Test public void noQueueEditsNoJumpNoShuffleNoRepeat() throws Exception {
        Set<Integer> c = offered(PLAIN);
        assertFalse(c.contains(Player.COMMAND_CHANGE_MEDIA_ITEMS));
        assertFalse("a queue tap is a jump, which it did not advertise", c.contains(Player.COMMAND_SEEK_TO_MEDIA_ITEM));
        assertFalse(c.contains(Player.COMMAND_SET_SHUFFLE_MODE));
        assertFalse(c.contains(Player.COMMAND_SET_REPEAT_MODE));
    }

    @Test public void eachWordOpensItsOwnControl() throws Exception {
        assertTrue(offered("{\"transport\":[\"skipNext\"]}").contains(Player.COMMAND_SEEK_TO_NEXT));
        assertTrue(offered("{\"transport\":[\"skipPrev\"]}").contains(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM));
        assertTrue(offered("{\"transport\":[\"skipPrev\",\"seekAbs\"]}").contains(Player.COMMAND_SEEK_TO_PREVIOUS));
        assertTrue(offered("{\"queue\":[\"jump\"]}").contains(Player.COMMAND_SEEK_TO_MEDIA_ITEM));
        assertTrue(offered("{\"queue\":[\"remove\"]}").contains(Player.COMMAND_CHANGE_MEDIA_ITEMS));
        assertTrue(offered("{\"queue\":[\"reorder\"]}").contains(Player.COMMAND_CHANGE_MEDIA_ITEMS));
        assertTrue(offered("{\"config\":[\"shuffle\"]}").contains(Player.COMMAND_SET_SHUFFLE_MODE));
        assertTrue(offered("{\"config\":[\"repeat\"]}").contains(Player.COMMAND_SET_REPEAT_MODE));
        assertFalse("queue words that are not edits open no edit", offered("{\"queue\":[\"jump\"]}").contains(Player.COMMAND_CHANGE_MEDIA_ITEMS));
    }

    @Test public void playPauseFollowsTheWordItWouldSend() throws Exception {
        assertFalse("playing: the tap sends pause", offered("{\"transport\":[\"play\"]}").contains(Player.COMMAND_PLAY_PAUSE));
        assertTrue(offered("{\"transport\":[\"pause\"]}").contains(Player.COMMAND_PLAY_PAUSE));
        Set<Integer> paused = ScreenPlayer.commandsFor(ScreenSnapshot.parse(new JSONObject(SNAP.replace("\"state\":\"playing\"", "\"state\":\"paused\""))),
                true, DeviceSurface.Capabilities.parse("{\"transport\":[\"play\"]}"));
        assertTrue(paused.contains(Player.COMMAND_PLAY_PAUSE));
    }

    @Test public void aStartOfTheFirstItemMayRestartWithoutSkipPrev() throws Exception {
        String first = SNAP.replace("\"currentIndex\":1", "\"currentIndex\":0");
        Set<Integer> c = ScreenPlayer.commandsFor(ScreenSnapshot.parse(new JSONObject(first)), true,
                DeviceSurface.Capabilities.parse("{\"transport\":[\"seekAbs\"]}"));
        assertTrue("nothing before it: Previous only restarts", c.contains(Player.COMMAND_SEEK_TO_PREVIOUS));
    }

    private static ScreenSnapshot saying(String actions) throws Exception {
        return ScreenSnapshot.parse(new JSONObject(SNAP.replace("\"position\":12", "\"position\":12,\"actions\":" + actions)));
    }

    @Test public void whatPlaysNarrowsTheButtonsToTheActionsItLists() throws Exception {
        Set<Integer> card = ScreenPlayer.commandsFor(saying("[\"skipNext\",\"move\"]"), true, null);
        assertTrue(card.contains(Player.COMMAND_SEEK_TO_NEXT));
        assertFalse(card.contains(Player.COMMAND_PLAY_PAUSE));
        assertFalse(card.contains(Player.COMMAND_SEEK_TO_PREVIOUS));
        assertFalse(card.contains(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM));
        assertTrue("a control with no word of its own is not theirs to name", card.contains(Player.COMMAND_SET_DEVICE_VOLUME));
        Set<Integer> both = ScreenPlayer.commandsFor(saying("[\"pause\",\"skipNext\"]"), true, DeviceSurface.Capabilities.parse(PLAIN));
        assertTrue(both.contains(Player.COMMAND_PLAY_PAUSE));
        assertFalse("never one the screen does not take", both.contains(Player.COMMAND_SEEK_TO_NEXT));
        assertEquals("one that lists none keeps today's buttons", offered(null),
                ScreenPlayer.commandsFor(ScreenSnapshot.parse(new JSONObject(SNAP)), true, null));
    }

    @Test public void aListAMomentBehindTheStateKeepsPlayPause() throws Exception {
        assertTrue("playing, and the list still says play", ScreenPlayer.commandsFor(saying("[\"play\",\"skipNext\"]"), true, null)
                .contains(Player.COMMAND_PLAY_PAUSE));
    }

    @Test public void anEmptyListTakesEveryTransportControlAway() throws Exception {
        ScreenSnapshot none = saying("[]");
        Set<Integer> c = ScreenPlayer.commandsFor(none, true, null);
        for (int command : new int[] { Player.COMMAND_PLAY_PAUSE, Player.COMMAND_STOP, Player.COMMAND_SEEK_TO_NEXT, Player.COMMAND_SEEK_TO_PREVIOUS,
                Player.COMMAND_SEEK_BACK, Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM, Player.COMMAND_SET_SPEED_AND_PITCH, Player.COMMAND_CHANGE_MEDIA_ITEMS })
            assertFalse("" + command, c.contains(command));
        assertTrue("the volume is the screen's", c.contains(Player.COMMAND_SET_DEVICE_VOLUME));
        assertTrue(none.locks("transport"));
        assertFalse(saying("[\"skipNext\"]").locks("transport"));
    }

    @Test public void onlyWhatSaysItCannotMoveLosesMove() throws Exception {
        assertFalse(saying("[\"skipNext\",\"move\"]").locks("move"));
        assertTrue(saying("[\"skipNext\"]").locks("move"));
        assertFalse(ScreenSnapshot.parse(new JSONObject(SNAP)).locks("move"));
        String open = SNAP.replace("\"position\":12", "\"position\":12,\"actions\":[\"pause\"],\"reading\":{\"page\":4,\"actions\":[\"turn\",\"move\"]}");
        assertFalse("an open document speaks for itself", ScreenSnapshot.parse(new JSONObject(open)).locks("move"));
    }

    @Test public void withNoCapabilitiesTheTypeGuessIsUnchanged() throws Exception {
        Set<Integer> guess = ScreenPlayer.commandsFor(ScreenSnapshot.parse(new JSONObject(SNAP)), true);
        Set<Integer> none = ScreenPlayer.commandsFor(ScreenSnapshot.parse(new JSONObject(SNAP)), true, null);
        assertEquals(guess, none);
        assertTrue(none.contains(Player.COMMAND_CHANGE_MEDIA_ITEMS));
        assertTrue(none.contains(Player.COMMAND_SEEK_TO_NEXT));
    }

    @Test public void capabilitiesNeverAddWhatTheSnapshotDidNotOffer() throws Exception {
        String full = "{\"transport\":[\"play\",\"pause\",\"skipNext\",\"skipPrev\",\"seekAbs\",\"seekRel\",\"rate\",\"stop\"],"
                + "\"queue\":[\"jump\",\"remove\",\"clear\",\"reorder\"],\"config\":[\"shuffle\",\"repeat\",\"volume\"]}";
        String locked = SNAP.replace("\"playbackRate\":1", "\"locked\":[\"shuffle\",\"queueEdit\"]");
        Set<Integer> c = ScreenPlayer.commandsFor(ScreenSnapshot.parse(new JSONObject(locked)), true, DeviceSurface.Capabilities.parse(full));
        assertFalse(c.contains(Player.COMMAND_SET_SHUFFLE_MODE));
        assertFalse(c.contains(Player.COMMAND_CHANGE_MEDIA_ITEMS));
        assertFalse("nothing is offered while reads fail",
                ScreenPlayer.commandsFor(ScreenSnapshot.parse(new JSONObject(SNAP)), false, DeviceSurface.Capabilities.parse(full)).contains(Player.COMMAND_PLAY_PAUSE));
    }

    // ── a picture's own music, and Move to… ────────────────────────────────────

    private static final String SCENE = "{\"ok\":true,\"status\":200,\"snapshot\":{\"state\":\"playing\","
            + "\"currentItem\":{\"contentId\":\"plex:101\",\"title\":\"One\",\"duration\":200},\"position\":12,"
            + "\"meta\":{\"sound\":{\"upcoming\":[{\"contentId\":\"plex:101\"},{\"contentId\":\"plex:102\"}]}}}}";

    private static boolean nextSong(String snap, String caps) throws Exception {
        return ScreenPlayer.offersNextSong(ScreenSnapshot.parse(new JSONObject(snap)), true, DeviceSurface.Capabilities.parse(caps));
    }

    @Test public void aPicturesMusicOffersItsNextSongThoughItsQueueIsEmpty() throws Exception {
        assertTrue(nextSong(SCENE, ""));
        assertTrue(nextSong(SCENE, "{\"transport\":[\"skipNext\"]}"));
        assertFalse("not advertised", nextSong(SCENE, PLAIN));
        assertFalse("one song only", nextSong(SCENE.replace(",{\"contentId\":\"plex:102\"}", ""), ""));
        assertFalse("a player over it has its own queue", nextSong(SCENE.replace("\"sound\"", "\"playbackOwner\":{\"sessionId\":\"s\"},\"sound\""), ""));
        assertFalse("the queue's own Next", nextSong(SNAP, ""));
    }

    @Test public void eachPressOfNextGoesOnFromTheSongShown() throws Exception {
        ScreenSnapshot snap = ScreenSnapshot.parse(new JSONObject(SCENE.replace("{\"contentId\":\"plex:102\"}",
                "{\"queueItemId\":\"music:1\",\"contentId\":\"plex:102\",\"title\":\"Two\",\"artist\":\"A\"},{\"contentId\":\"plex:103\",\"title\":\"Three\"}")));
        ScreenSnapshot.Entry two = ScreenPlayer.songAfter(snap.songs, snap.currentEntry());
        assertEquals("Two", two.title);
        assertEquals("A", two.artist);
        assertEquals("the id it will have once it plays", "current:plex:102", two.queueItemId);
        ScreenSnapshot.Entry three = ScreenPlayer.songAfter(snap.songs, two);
        assertEquals("Three", three.title);
        assertNull("past what the screen named: sent, nothing to show yet", ScreenPlayer.songAfter(snap.songs, three));
    }

    @Test public void theNextSongIsNotAMedia3Command() throws Exception {
        // Media3 drops a Next with no next item: a notification's button would do nothing.
        assertFalse(ScreenPlayer.commandsFor(ScreenSnapshot.parse(new JSONObject(SCENE)), true, null).contains(Player.COMMAND_SEEK_TO_NEXT));
        assertEquals("skipNext", ScreenCommands.nextSong("livingroom-tv").getString("action"));
    }

    @Test public void moveToLeavesOutAScreenThatSaidItStartsNothing() {
        assertFalse(DeviceSurface.takesMove(DeviceSurface.Capabilities.parse("{\"transport\":[\"play\",\"pause\"],\"config\":[\"volume\"],\"load\":[]}")));
        assertTrue(DeviceSurface.takesMove(DeviceSurface.Capabilities.parse(PLAIN)));
        assertTrue("said nothing: home answers for it", DeviceSurface.takesMove(null));
    }

    @Test public void anItemSaysWhichScreenItWasReadFrom() {
        assertTrue(ScreenPlayer.isOn(ScreenPlayer.onScreen("office-tv", null), "office-tv"));
        assertTrue(ScreenPlayer.isOn(ScreenPlayer.onScreen("office-tv", "hd:50"), "office-tv"));
        assertFalse("the source's item, held a moment longer", ScreenPlayer.isOn(ScreenPlayer.onScreen("livingroom-tv", null), "office-tv"));
        assertFalse(ScreenPlayer.isOn(ScreenPlayer.onScreen("office-tv-2", null), "office-tv"));
        assertFalse(ScreenPlayer.isOn(null, "office-tv"));
    }

    /** The system's card counts on from 0 and Media3 takes 0 for the start: neither may be offered or believed. */
    @Test public void aPlaceNotReadOffersNoSeekingAndPreviousStartsTheItemAgain() throws Exception {
        Set<Integer> all = offered(null);
        assertTrue(all.contains(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM));
        assertEquals(all, ScreenPlayer.offeredAt(all, true));
        Set<Integer> unread = ScreenPlayer.offeredAt(all, false);
        assertFalse(unread.contains(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM));
        assertTrue("a step from wherever it is", unread.contains(Player.COMMAND_SEEK_FORWARD));
        assertTrue(unread.contains(Player.COMMAND_SEEK_TO_PREVIOUS));
        // Media3 goes to the item before when position <= this; the position stands at 0.
        assertTrue(0 > ScreenPlayer.previousWithinMs(false));
        assertEquals(3000, ScreenPlayer.previousWithinMs(true));
    }
}
