package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.TargetPicker;

import static org.junit.Assert.*;

import java.util.Arrays;
import java.util.Collections;

import org.junit.Test;

/** Now playing as the device surface (DeviceSurface): the controls row per target, the header line, Switch's choices. */
public class DeviceSurfaceTest {
    @Test public void fitAndFullscreenShowBesideTheVolumeOnlyWhereTheScreenListSaysSo() {
        DeviceSurface.Picture garage = DeviceSurface.picture(DeviceSurface.Kind.SCREEN, "fit,fullscreen");
        assertTrue(garage.fit);
        assertTrue(garage.fullscreen);
        assertFalse("beside the volume, so not in the menu", garage.fitInMore);
        DeviceSurface.Picture office = DeviceSurface.picture(DeviceSurface.Kind.SCREEN, "fit");
        assertTrue(office.fit);
        assertFalse(office.fullscreen);
        DeviceSurface.Picture none = DeviceSurface.picture(DeviceSurface.Kind.SCREEN, "");
        assertFalse(none.fit || none.fullscreen || none.fitInMore);
        DeviceSurface.Picture older = DeviceSurface.picture(DeviceSurface.Kind.SCREEN, null);
        assertFalse(older.fit || older.fullscreen);
        assertTrue("an older home says nothing: Picture stays a menu row", older.fitInMore);
        DeviceSurface.Picture speaker = DeviceSurface.picture(DeviceSurface.Kind.SPEAKER, "fit,fullscreen");
        assertFalse(speaker.fit || speaker.fullscreen || speaker.fitInMore);
    }

    @Test public void theScreenListsPictureControlsAreKeptAsACommaList() throws Exception {
        assertNull(NowPlayingActivity.pictureControls(null));
        assertEquals("fullscreen,fit", NowPlayingActivity.pictureControls(new org.json.JSONArray("[\"fullscreen\",\"eject\",\"fit\",\"fit\"]")));
        assertEquals("", NowPlayingActivity.pictureControls(new org.json.JSONArray("[]")));
    }

    @Test public void aScreensPictureReportRidesTheSessionExtrasAndBack() {
        DisplayReport r = DisplayReport.decode(DisplayReport.encode("fill", 1));
        assertEquals("fill", r.fit);
        assertEquals(1, r.fullscreen);
        DisplayReport none = DisplayReport.decode("");
        assertEquals("", none.fit);
        assertEquals(-1, none.fullscreen);
        assertEquals("", DisplayReport.decode("stretch,9").fit);
    }

    @Test public void aFullscreenPressSaysWhatTheScreenDid() {
        assertEquals("Garage: fullscreen", DeviceSurface.fullscreenLine("Garage", true, true, ""));
        assertEquals("Garage: fullscreen off", DeviceSurface.fullscreenLine("Garage", true, false, ""));
        assertEquals("Nothing is playing on the garage screen",
                DeviceSurface.fullscreenLine("Garage", false, true, "Nothing is playing on the garage screen"));
        assertEquals("Garage did not take it", DeviceSurface.fullscreenLine("Garage", false, true, ""));
    }

    @Test public void theKindComesFromRemotePadAndSpeaker() {
        assertEquals(DeviceSurface.Kind.PHONE, DeviceSurface.kind(false, false, false));
        assertEquals(DeviceSurface.Kind.SCREEN, DeviceSurface.kind(true, true, false));
        assertEquals("a target that locks input is a speaker", DeviceSurface.Kind.SPEAKER, DeviceSurface.kind(true, false, false));
        assertEquals("a speaker by type, before its session answers", DeviceSurface.Kind.SPEAKER, DeviceSurface.kind(true, true, true));
        assertEquals(DeviceSurface.Kind.SCREEN, DeviceSurface.kind(true, NowPlayingActivity.padOffered(true, ""),
                NowPlayingActivity.speakerTarget("shield-tv", "livingroom-tv")));
        assertEquals(DeviceSurface.Kind.SPEAKER, DeviceSurface.kind(true, NowPlayingActivity.padOffered(true, "shuffle,input"),
                NowPlayingActivity.speakerTarget("", "office-hub")));
    }

    @Test public void aScreenHasTheDpadAndTheRailButtonsHomeNamed() {
        DeviceSurface.Controls tv = DeviceSurface.controls(DeviceSurface.Kind.SCREEN, "device", false);
        assertTrue(tv.pad);
        assertTrue(tv.power);
        assertFalse("home did not say its volume steps", tv.volume);
        assertEquals(DeviceSurface.VolumePath.NONE, tv.volumePath);
        assertTrue(tv.rail);
        assertTrue(tv.volumeKeys);

        DeviceSurface.Controls tablet = DeviceSurface.controls(DeviceSurface.Kind.SCREEN, "screen", true);
        assertTrue(tablet.power);
        assertTrue(tablet.volume);
        assertEquals("a screen's Vol +/- is home's hardware step", DeviceSurface.VolumePath.HOME_STEP, tablet.volumePath);

        DeviceSurface.Controls bare = DeviceSurface.controls(DeviceSurface.Kind.SCREEN, "", false);
        assertTrue("the D-pad needs nothing from home", bare.pad);
        assertFalse(bare.power);
        assertFalse("no rail when home named neither", bare.rail);
        assertFalse("an unknown power kind is no button", DeviceSurface.controls(DeviceSurface.Kind.SCREEN, "mains", false).power);
        assertFalse(DeviceSurface.controls(DeviceSurface.Kind.SCREEN, null, false).power);
    }

    @Test public void aSpeakerHasTheRailWithVolumeOnlyThroughItsSession() {
        // Whatever the list says: a speaker has no D-pad and no power; its volume is the playback hub's.
        for (String power : new String[] { "", "device", "screen" }) {
            DeviceSurface.Controls c = DeviceSurface.controls(DeviceSurface.Kind.SPEAKER, power, true);
            assertFalse(c.pad);
            assertFalse(c.power);
            assertTrue(c.volume);
            assertEquals("the same path as the volume keys", DeviceSurface.VolumePath.SESSION, c.volumePath);
            assertTrue(c.rail);
            assertTrue(c.volumeKeys);
        }
    }

    @Test public void thisPhoneHasNoDeviceControls() {
        DeviceSurface.Controls c = DeviceSurface.controls(DeviceSurface.Kind.PHONE, "device", true);
        assertFalse(c.pad);
        assertFalse(c.power);
        assertFalse(c.volume);
        assertFalse(c.rail);
        assertFalse(c.volumeKeys);
    }

    /** The rug pull: a face that is not up keeps its height (INVISIBLE), never GONE, so the switch stays put. */
    @Test public void aScreensFacesAreNeverGoneSoTheZoneKeepsItsHeight() {
        final int visible = android.view.View.VISIBLE, invisible = android.view.View.INVISIBLE, gone = android.view.View.GONE;
        assertArrayEquals(new int[] { visible, invisible, gone }, DeviceSurface.faces(true, false, false, false));
        assertArrayEquals(new int[] { invisible, visible, gone }, DeviceSurface.faces(true, true, false, false));
        for (boolean up : new boolean[] { false, true }) {
            int[] f = DeviceSurface.faces(true, up, false, false);
            assertNotEquals(gone, f[0]);
            assertNotEquals(gone, f[1]);
            assertEquals("exactly one face is up", 1, (f[0] == visible ? 1 : 0) + (f[1] == visible ? 1 : 0));
        }
        // No D-pad (this phone, a speaker): the pad takes no room; the player face is the zone.
        assertArrayEquals(new int[] { visible, gone, gone }, DeviceSurface.faces(false, false, false, false));
        assertArrayEquals(new int[] { visible, gone, gone }, DeviceSurface.faces(false, true, false, false));
    }

    /**
     * The zone's height with each face up, as a FrameLayout measures it: every child that is not GONE counts.
     * The same both ways, so the rail and switch under it are at the same place in both modes.
     */
    @Test public void theZoneIsAsTallAsItsTallestFaceWhicheverIsUp() {
        int playerFace = 236, padFace = 188, readingFace = 244;
        for (int[] heights : new int[][] { { playerFace, padFace, readingFace }, { padFace, readingFace, playerFace }, { readingFace, playerFace, padFace } }) {
            int playerUp = zone(DeviceSurface.faces(true, false, true, false), heights);
            int padUp = zone(DeviceSurface.faces(true, true, true, false), heights);
            int readingUp = zone(DeviceSurface.faces(true, false, true, true), heights);
            assertEquals(playerUp, padUp);
            assertEquals(playerUp, readingUp);
            assertEquals(readingFace, readingUp);
        }
    }

    private static int zone(int[] visibility, int[] heights) {
        int h = 0;
        for (int i = 0; i < visibility.length; i++) if (visibility[i] != android.view.View.GONE) h = Math.max(h, heights[i]);
        return h;
    }

    @Test public void aBareScreenOpensTheDpadAndPutsItBackOnlyIfItOpenedIt() {
        DeviceSurface.Kind tv = DeviceSurface.Kind.SCREEN;
        assertEquals("off or idle with nothing loaded: the pad", Boolean.TRUE, DeviceSurface.autoFace(tv, false, true, false, false));
        assertNull("already on the pad", DeviceSurface.autoFace(tv, false, true, true, false));
        assertEquals("something loaded: back to the player", Boolean.FALSE, DeviceSurface.autoFace(tv, true, false, true, true));
        assertEquals("idle to playing with the pad the person chose (Daniel 3 picked with the D-pad): the player",
                Boolean.FALSE, DeviceSurface.autoFace(tv, true, false, true, false));
        assertNull("the pad turned on again while it plays: it stays until the next change", DeviceSurface.autoFace(tv, false, false, true, false));
        assertNull("still bare: the person's switch to the player is not overruled", DeviceSurface.autoFace(tv, true, true, false, false));
        assertNull("still playing", DeviceSurface.autoFace(tv, false, false, false, false));
        assertNull("a speaker has no pad", DeviceSurface.autoFace(DeviceSurface.Kind.SPEAKER, false, true, false, false));
        assertNull("nor this phone", DeviceSurface.autoFace(DeviceSurface.Kind.PHONE, false, true, false, false));
    }

    @Test public void theRailSaysWhatHomeDid() {
        assertEquals("Switching Living Room TV…", DeviceSurface.powerAsking("Living Room TV"));
        assertEquals("Living Room TV is on", DeviceSurface.powerLine("Living Room TV", true, true, "", ""));
        assertEquals("Living Room TV is off", DeviceSurface.powerLine("Living Room TV", true, false, "", ""));
        assertEquals("Portal switched", DeviceSurface.powerLine("Portal", true, null, "", ""));
        assertEquals("Living Room TV is still switching", DeviceSurface.powerLine("Living Room TV", false, null, "no_answer", ""));
        assertEquals("Living Room TV is in a call", DeviceSurface.powerLine("Living Room TV", false, null, "DEVICE_BUSY", "Active videocall in progress"));
        assertEquals("Couldn't switch Portal: Script failed", DeviceSurface.powerLine("Portal", false, null, "", " Script failed "));
        assertEquals("Couldn't switch Portal", DeviceSurface.powerLine("Portal", false, null, "", ""));
        assertEquals("Volume 56 on Portal", DeviceSurface.volumeLine("Portal", true, 56, ""));
        assertEquals("Volume changed on Portal", DeviceSurface.volumeLine("Portal", true, -1, ""));
        assertEquals("Couldn't change the volume on Portal: Volume read not supported",
                DeviceSurface.volumeLine("Portal", false, -1, "Volume read not supported"));
    }

    @Test public void theHeaderSaysWhatTheTargetIsDoing() {
        DeviceSurface.Kind tv = DeviceSurface.Kind.SCREEN, phone = DeviceSurface.Kind.PHONE;
        assertEquals("Playing", DeviceSurface.reachLine(tv, "PLAYING_OR_PAUSED", true, true, true, false));
        assertEquals("Paused", DeviceSurface.reachLine(tv, "PLAYING_OR_PAUSED", true, true, false, false));
        assertEquals("Ready", DeviceSurface.reachLine(tv, "IDLE", true, false, false, false));
        assertEquals("Off", DeviceSurface.reachLine(tv, "OFF", true, false, false, false));
        assertEquals("Off", DeviceSurface.reachLine(tv, "NOT_ON", true, false, false, false));
        assertEquals("Unreachable", DeviceSurface.reachLine(tv, "UNREACHABLE", true, false, false, false));
        assertEquals("Unreachable", DeviceSurface.reachLine(tv, "ERROR", true, false, false, false));
        assertEquals("Checking…", DeviceSurface.reachLine(tv, "", true, false, false, false));
        assertEquals("Connecting…", DeviceSurface.reachLine(tv, "", false, false, false, false));
        assertEquals("a cast in flight", "Starting…", DeviceSurface.reachLine(tv, "IDLE", true, false, false, true));
        assertEquals("a cast to an off screen", "Waking…", DeviceSurface.reachLine(tv, "OFF", true, false, false, true));
        assertEquals("Idle", DeviceSurface.reachLine(phone, "", true, false, false, false));
        assertEquals("Playing", DeviceSurface.reachLine(phone, "", true, true, true, false));
    }

    private static final String PHONE = TargetPicker.LOCAL;

    /** The view switcher only ever shows: whatever plays where, a pick there moves nothing. */
    @Test public void aViewPickNeverMoves() {
        for (String shown : new String[] { PHONE, "office-tv" }) for (boolean session : new boolean[] { true, false })
            for (String picked : new String[] { PHONE, "office-tv", "livingroom-tv", "speaker-blue" }) {
                DeviceSurface.Act a = DeviceSurface.act(DeviceSurface.Picker.VIEW, shown, session, picked);
                assertTrue(shown + " -> " + picked + ": " + a, a == DeviceSurface.Act.SHOW || a == DeviceSurface.Act.NONE);
                assertEquals(picked.equals(shown) ? DeviceSurface.Act.NONE : DeviceSurface.Act.SHOW, a);
            }
    }

    /** The WHERE chip only ever moves (the view follows the move): never a bare switch of what is shown. */
    @Test public void aMovePickNeverOnlyShows() {
        for (String shown : new String[] { PHONE, "office-tv" }) for (boolean session : new boolean[] { true, false })
            for (String picked : new String[] { PHONE, "office-tv", "livingroom-tv", "speaker-blue" })
                assertNotEquals(DeviceSurface.Act.SHOW, DeviceSurface.act(DeviceSurface.Picker.MOVE, shown, session, picked));
    }

    @Test public void whatAMoveDoes() {
        assertEquals(DeviceSurface.Act.HAND_OFF, DeviceSurface.act(DeviceSurface.Picker.MOVE, PHONE, true, "office-tv"));
        assertEquals(DeviceSurface.Act.PULL, DeviceSurface.act(DeviceSurface.Picker.MOVE, "office-tv", true, PHONE));
        assertEquals(DeviceSurface.Act.RELAY, DeviceSurface.act(DeviceSurface.Picker.MOVE, "office-tv", true, "speaker-blue"));
        assertEquals("the device hosting it already", DeviceSurface.Act.NONE, DeviceSurface.act(DeviceSurface.Picker.MOVE, "office-tv", true, "office-tv"));
        assertEquals("no session: nothing to move", DeviceSurface.Act.NONE, DeviceSurface.act(DeviceSurface.Picker.MOVE, PHONE, false, "office-tv"));
    }

    /** A move asks only when it takes playback from someone using the device: a busy speaker (SpeakerBusy). */
    @Test public void aMoveAsksOnlyForABusySpeaker() {
        assertTrue(DeviceSurface.moveAsks(true, SpeakerBusy.Decision.OFFER_BUSY));
        assertFalse(DeviceSurface.moveAsks(true, SpeakerBusy.Decision.SEND));
        assertFalse(DeviceSurface.moveAsks(true, SpeakerBusy.Decision.OFFER_UNCHECKED));
        assertFalse("no rule for a screen, so none is added", DeviceSurface.moveAsks(false, SpeakerBusy.Decision.OFFER_BUSY));
        assertEquals("Speaker Blue is already playing", DeviceSurface.moveAsksLine("Speaker Blue"));
    }

    @Test public void searchIsScopedToADeviceNotToThisPhone() {
        assertTrue(DeviceSurface.scopedSearch(DeviceSurface.Kind.SCREEN));
        assertTrue(DeviceSurface.scopedSearch(DeviceSurface.Kind.SPEAKER));
        assertFalse(DeviceSurface.scopedSearch(DeviceSurface.Kind.PHONE));
    }

    /** Power lives in ⋮: turning a screen off names it and asks first; turning an off one on does not ask. */
    @Test public void powerIsAMenuRowAndTurningOffAsks() {
        assertEquals("Turn off Office Screen\u2026", DeviceSurface.powerRow("Office Screen", "PLAYING_OR_PAUSED"));
        assertTrue(DeviceSurface.powerAsks("PLAYING_OR_PAUSED"));
        assertEquals("Turn on Office Screen", DeviceSurface.powerRow("Office Screen", "OFF"));
        assertFalse(DeviceSurface.powerAsks("NOT_ON"));
        assertEquals("Turn off Office Screen? Playback stops there.", DeviceSurface.powerOffAsk("Office Screen"));
    }

    // ── a screen's sound mix (audio-mix §5h, §6c) ──────────────────────────────

    private static DeviceSurface.MixAdvert advert(String json) throws Exception {
        return DeviceSurface.mixAdvert(new org.json.JSONObject(json));
    }

    /** The advertisement as GET …/mix serves it (its `advertisement`), or the advertisement alone. */
    @Test public void mixAdvertParsesTheAdvertisedShape() throws Exception {
        DeviceSurface.MixAdvert a = advert("{\"channels\":[\"master\",\"video\",\"music\"],\"step\":5,\"locks\":[\"video\"],\"phoneVolume\":\"master\"}");
        assertEquals(Arrays.asList("master", "video", "music"), a.channels);
        assertEquals(5, a.step);
        assertEquals(Collections.singletonList("video"), a.locks);
        assertEquals("master", a.phoneVolume);
        DeviceSurface.MixAdvert inView = advert("{\"revision\":3,\"channels\":{\"master\":{\"level\":70}},"
                + "\"advertisement\":{\"channels\":[\"master\"],\"step\":5,\"locks\":[],\"phoneVolume\":\"output\"}}");
        assertEquals("output", inView.phoneVolume);
        assertEquals(Collections.singletonList("master"), inView.channels);
    }

    @Test public void unknownChannelIdsAreDroppedAndMasterComesFirst() throws Exception {
        DeviceSurface.MixAdvert a = advert("{\"channels\":[\"music\",\"kazoo\",\"master\",\"music\",\"games\"],\"step\":5,\"locks\":[],\"phoneVolume\":\"master\"}");
        assertEquals(Arrays.asList("master", "music", "games"), a.channels);
        assertEquals(Arrays.asList("master", "music", "games"), DeviceSurface.mixRows(a));
    }

    @Test public void aBrokenOrMissingAdvertIsNone() throws Exception {
        assertNull(DeviceSurface.mixAdvert(null));
        assertNull(advert("{}"));
        assertNull(advert("{\"channels\":[\"master\"],\"phoneVolume\":\"loud\"}"));
        DeviceSurface.MixAdvert odd = advert("{\"channels\":[\"master\"],\"step\":7,\"phoneVolume\":\"master\"}");
        assertEquals("a step that does not divide 100 is the grid of 5", 5, odd.step);
    }

    @Test public void theSingleControlOfAMasterScreenIsTheMixsMaster() throws Exception {
        DeviceSurface.Controls c = DeviceSurface.controls(DeviceSurface.Kind.SCREEN, "", false,
                advert("{\"channels\":[\"master\"],\"step\":5,\"locks\":[],\"phoneVolume\":\"master\"}"));
        assertEquals(DeviceSurface.VolumePath.MIX_MASTER, c.volumePath);
        assertTrue("Vol − / Vol + are drawn", c.volume);
    }

    @Test public void anOutputScreenKeepsItsHardwareStep() throws Exception {
        DeviceSurface.MixAdvert output = advert("{\"channels\":[\"master\"],\"step\":5,\"locks\":[],\"phoneVolume\":\"output\"}");
        assertEquals(DeviceSurface.VolumePath.HOME_STEP, DeviceSurface.controls(DeviceSurface.Kind.SCREEN, "", true, output).volumePath);
        assertEquals("no hardware step said: as today", DeviceSurface.VolumePath.NONE,
                DeviceSurface.controls(DeviceSurface.Kind.SCREEN, "", false, output).volumePath);
    }

    @Test public void noAdvertIsTodaysPath() {
        assertEquals(DeviceSurface.VolumePath.HOME_STEP, DeviceSurface.controls(DeviceSurface.Kind.SCREEN, "", true, null).volumePath);
        assertEquals(DeviceSurface.VolumePath.NONE, DeviceSurface.controls(DeviceSurface.Kind.SCREEN, "", false, null).volumePath);
        assertEquals(DeviceSurface.VolumePath.HOME_STEP, DeviceSurface.controls(DeviceSurface.Kind.SCREEN, "", true).volumePath);
    }

    @Test public void aSpeakerOrThisPhoneNeverUsesTheMix() throws Exception {
        DeviceSurface.MixAdvert master = advert("{\"channels\":[\"master\"],\"step\":5,\"locks\":[],\"phoneVolume\":\"master\"}");
        assertEquals(DeviceSurface.VolumePath.SESSION, DeviceSurface.controls(DeviceSurface.Kind.SPEAKER, "", false, master).volumePath);
        assertEquals(DeviceSurface.VolumePath.NONE, DeviceSurface.controls(DeviceSurface.Kind.PHONE, "", false, master).volumePath);
    }

    @Test public void mixRowLabelsAreTheSpecLabels() {
        assertEquals("Master", DeviceSurface.mixRowLabel("master"));
        assertEquals("Video", DeviceSurface.mixRowLabel("video"));
        assertEquals("Music", DeviceSurface.mixRowLabel("music"));
        assertEquals("Background", DeviceSurface.mixRowLabel("background"));
        assertEquals("Effects", DeviceSurface.mixRowLabel("effects"));
        assertEquals("Games", DeviceSurface.mixRowLabel("games"));
        assertEquals("Instrument", DeviceSurface.mixRowLabel("instrument"));
        assertEquals("Voice", DeviceSurface.mixRowLabel("voice"));
        assertNull(DeviceSurface.mixRowLabel("kazoo"));
    }

    /** A refused change says why in plain words, never the bare code. */
    @Test public void aMixAnswerIsSaidPlainly() {
        assertEquals("Master 55 on Screen A", DeviceSurface.mixLine("Screen A", "master", true, 55, false, "", ""));
        assertEquals("Music muted on Screen A", DeviceSurface.mixLine("Screen A", "music", true, 60, true, "", ""));
        assertEquals("Master changed on Screen A", DeviceSurface.mixLine("Screen A", "master", true, -1, false, "", ""));
        assertEquals("Master: Locked on this screen", DeviceSurface.mixLine("Screen A", "master", false, -1, false, "MIX_LOCKED", "x"));
        assertEquals("Video: This screen does not have that channel",
                DeviceSurface.mixLine("Screen A", "video", false, -1, false, "CHANNEL_NOT_DECLARED", ""));
        assertEquals("Master: Screen A did not answer", DeviceSurface.mixLine("Screen A", "master", false, -1, false, "no_answer", ""));
        assertEquals("Master: Couldn't change the sound on Screen A: boom",
                DeviceSurface.mixLine("Screen A", "master", false, -1, false, "", "boom"));
    }

    // ── the phone's own volume keys on a screen (audio-mix §5h) ──

    @Test public void volumeKeysOnAnOutputScreenStepItsHardwareNeverMaster() throws Exception {
        DeviceSurface.MixAdvert output = advert("{\"channels\":[\"master\",\"video\"],\"step\":5,\"locks\":[],\"phoneVolume\":\"output\"}");
        assertEquals(DeviceSurface.VolumePath.HOME_STEP, DeviceSurface.keyVolumePath(DeviceSurface.Kind.SCREEN, true, output));
        // Home offers no hardware step: the keys stay the phone's own, still never Master.
        assertEquals(DeviceSurface.VolumePath.NONE, DeviceSurface.keyVolumePath(DeviceSurface.Kind.SCREEN, false, output));
    }

    @Test public void volumeKeysOnAMasterScreenStepItsMaster() throws Exception {
        DeviceSurface.MixAdvert master = advert("{\"channels\":[\"master\",\"video\"],\"step\":5,\"locks\":[],\"phoneVolume\":\"master\"}");
        assertEquals(DeviceSurface.VolumePath.MIX_MASTER, DeviceSurface.keyVolumePath(DeviceSurface.Kind.SCREEN, true, master));
        assertEquals(DeviceSurface.VolumePath.MIX_MASTER, DeviceSurface.keyVolumePath(DeviceSurface.Kind.SCREEN, false, master));
    }

    @Test public void aLongPressOnVolumeOpensTheSoundSheetOnlyOnAScreenWithAMix() throws Exception {
        DeviceSurface.MixAdvert master = advert("{\"channels\":[\"master\",\"video\"],\"step\":5,\"locks\":[],\"phoneVolume\":\"master\"}");
        assertTrue(DeviceSurface.soundOnHold(DeviceSurface.Kind.SCREEN, master));
        assertFalse(DeviceSurface.soundOnHold(DeviceSurface.Kind.SCREEN, null));
        assertFalse(DeviceSurface.soundOnHold(DeviceSurface.Kind.SPEAKER, master));
        assertFalse(DeviceSurface.soundOnHold(DeviceSurface.Kind.PHONE, master));
    }

    @Test public void volumeKeysWithoutAMixKeepTheSessionVolume() {
        assertEquals(DeviceSurface.VolumePath.SESSION, DeviceSurface.keyVolumePath(DeviceSurface.Kind.SCREEN, true, null));
        assertEquals(DeviceSurface.VolumePath.SESSION, DeviceSurface.keyVolumePath(DeviceSurface.Kind.SPEAKER, false, null));
    }

    private static final String GARAGE_CAPS = "{\"transport\":[\"play\",\"pause\"],\"queue\":[],\"config\":[\"volume\"],\"input\":[\"home\",\"escape\"],\"load\":[\"play-now\"]}";
    private static final String FULL_PAD_CAPS = "{\"transport\":[\"play\"],\"queue\":[],\"config\":[],\"input\":[\"navigate\",\"select\",\"escape\",\"home\"],\"load\":[]}";

    @Test public void advertisedCapabilitiesAreReadFromTheScreenListsJson() {
        DeviceSurface.Capabilities caps = DeviceSurface.Capabilities.parse(GARAGE_CAPS);
        assertNotNull(caps);
        assertTrue(caps.has("input", "home"));
        assertFalse(caps.has("input", "navigate"));
        assertFalse(caps.has("queue", "clear"));
        assertNull("nothing said: unknown", DeviceSurface.Capabilities.parse(null));
        assertNull(DeviceSurface.Capabilities.parse(""));
        assertNull("junk is unknown, not an empty set", DeviceSurface.Capabilities.parse("not json"));
        assertNull("all lists empty is unknown too", DeviceSurface.Capabilities.parse("{\"transport\":[],\"input\":[]}"));
        DeviceSurface.Capabilities reader = DeviceSurface.Capabilities.parse("{\"reading\":[\"turn\",\"zoom\"]}");
        assertNotNull("a screen that takes only reading words said something", reader);
        assertTrue(reader.has("reading", "turn"));
        assertFalse(reader.has("reading", "pan"));
    }

    @Test public void theDpadDrawsOnlyTheKeysTheScreenAdvertises() {
        DeviceSurface.PadKeys garage = DeviceSurface.padKeys(DeviceSurface.Kind.SCREEN, DeviceSurface.Capabilities.parse(GARAGE_CAPS));
        assertTrue(garage.back);
        assertTrue(garage.home);
        assertFalse("no arrows unless navigate is advertised", garage.arrows);
        assertFalse("no OK unless select is advertised", garage.ok);
        DeviceSurface.PadKeys full = DeviceSurface.padKeys(DeviceSurface.Kind.SCREEN, DeviceSurface.Capabilities.parse(FULL_PAD_CAPS));
        assertTrue(full.arrows && full.ok && full.back && full.home);
    }

    @Test public void withNoCapabilitiesTheDpadIsTodaysTypeGuess() {
        DeviceSurface.PadKeys guess = DeviceSurface.padKeys(DeviceSurface.Kind.SCREEN, null);
        assertTrue(guess.arrows && guess.ok && guess.back && guess.home);
        assertTrue(DeviceSurface.controls(DeviceSurface.Kind.SCREEN, "", false, null, null).pad);
        DeviceSurface.Controls old = DeviceSurface.controls(DeviceSurface.Kind.SCREEN, "device", true);
        DeviceSurface.Controls same = DeviceSurface.controls(DeviceSurface.Kind.SCREEN, "device", true, null, null);
        assertEquals(old.pad, same.pad);
        assertEquals(old.power, same.power);
        assertEquals(old.volumePath, same.volumePath);
    }

    @Test public void aScreenThatAdvertisesNoInputHasNoPad() {
        DeviceSurface.Capabilities noInput = DeviceSurface.Capabilities.parse("{\"transport\":[\"play\"],\"input\":[]}");
        assertFalse(DeviceSurface.controls(DeviceSurface.Kind.SCREEN, "", false, null, noInput).pad);
        DeviceSurface.PadKeys none = DeviceSurface.padKeys(DeviceSurface.Kind.SCREEN, noInput);
        assertFalse(none.arrows || none.ok || none.back || none.home);
        assertTrue("Home and Back only is still a pad", DeviceSurface.controls(DeviceSurface.Kind.SCREEN, "", false, null,
                DeviceSurface.Capabilities.parse(GARAGE_CAPS)).pad);
    }

    @Test public void capabilitiesNeverGiveASpeakerOrThisPhoneAPad() {
        assertFalse(DeviceSurface.controls(DeviceSurface.Kind.SPEAKER, "", false, null, DeviceSurface.Capabilities.parse(FULL_PAD_CAPS)).pad);
        assertFalse(DeviceSurface.controls(DeviceSurface.Kind.PHONE, "", false, null, DeviceSurface.Capabilities.parse(FULL_PAD_CAPS)).pad);
    }

    // ── the reading face: a document open on the screen ──

    private static final String READING_SNAP = "{\"reading\":{\"page\":126,\"pages\":[126,127],\"pageCount\":128,"
            + "\"range\":null,\"zoom\":1,\"fit\":\"page\",\"layout\":\"double\"}}";

    private static DeviceSurface.Reading reading(String snapshot) throws Exception {
        return DeviceSurface.Reading.of(new org.json.JSONObject(snapshot));
    }

    private static DeviceSurface.Controls screen(String caps) {
        return DeviceSurface.controls(DeviceSurface.Kind.SCREEN, "", false, null, DeviceSurface.Capabilities.parse(caps));
    }

    @Test public void anAppsOwnControlsAreRowsInItsWords() {
        java.util.List<DeviceSurface.AppControl> rows = DeviceSurface.AppControl.decode("{\"activityId\":\"a\",\"items\":[{\"id\":\"next\",\"label\":\"Next picture\"},"
                + "{\"id\":\"end\",\"label\":\"End workout\",\"confirm\":true},{\"id\":\"x\",\"label\":\"Not now\",\"available\":false}]}");
        assertEquals(2, rows.size());
        assertEquals("Next picture", rows.get(0).row());
        assertEquals("End workout\u2026", rows.get(1).row());
        assertEquals("a", rows.get(1).activityId);
        assertTrue(DeviceSurface.AppControl.decode("").isEmpty() && DeviceSurface.AppControl.decode("{").isEmpty());
    }

    @Test public void aControlSaysWhatIsLostAndWaitsForASave() {
        java.util.List<DeviceSurface.AppControl> rows = DeviceSurface.AppControl.decode("{\"activityId\":\"a\",\"items\":["
                + "{\"id\":\"stop\",\"label\":\"Stop\",\"confirm\":true,\"warning\":\"This game does not keep progress.\"},"
                + "{\"id\":\"save\",\"label\":\"Save and stop\",\"confirm\":true,\"saves\":true}]}");
        assertEquals("Stop on Den TV? This game does not keep progress.", rows.get(0).question("Den TV"));
        assertEquals("Save and stop on Den TV?", rows.get(1).question("Den TV"));
        assertEquals("one that answers at once", 4000, rows.get(0).waitMs());
        assertTrue("home itself waits 12 seconds for a save", rows.get(1).waitMs() > 12_000);
    }

    @Test public void aSessionWithReadingSelectsTheReadingFace() throws Exception {
        DeviceSurface.Reading open = reading(READING_SNAP);
        assertEquals(126, open.page);
        assertEquals(128, open.pageCount);
        assertEquals("126 / 128", open.pageLine());
        DeviceSurface.Controls unknown = screen(null);
        assertEquals(DeviceSurface.Face.READING, DeviceSurface.face(unknown, false, open));
        assertEquals("the document takes the zone from a pad that was up too", DeviceSurface.Face.READING, DeviceSurface.face(unknown, true, open));
    }

    @Test public void withoutReadingTheFaceIsTheExistingChoice() throws Exception {
        assertNull(reading("{\"state\":\"playing\"}"));
        assertNull(DeviceSurface.Reading.of(null));
        assertNull("a page that is no page is no document", reading("{\"reading\":{\"page\":0,\"pageCount\":3}}"));
        DeviceSurface.Controls unknown = screen(null);
        assertEquals(DeviceSurface.Face.PLAYER, DeviceSurface.face(unknown, false, null));
        assertEquals(DeviceSurface.Face.PAD, DeviceSurface.face(unknown, true, null));
        DeviceSurface.Controls noPad = screen("{\"transport\":[\"play\"],\"input\":[]}");
        assertEquals(DeviceSurface.Face.PLAYER, DeviceSurface.face(noPad, true, null));
        DeviceSurface.Controls speaker = DeviceSurface.controls(DeviceSurface.Kind.SPEAKER, "", false, null, null);
        assertEquals("a speaker shows no document", DeviceSurface.Face.PLAYER, DeviceSurface.face(speaker, false, reading(READING_SNAP)));
    }

    @Test public void aScreenThatSaidNothingShowsEveryReadingControl() {
        DeviceSurface.ReadingKeys keys = screen(null).reading;
        assertTrue(keys.turn && keys.zoom && keys.fit && keys.pan && keys.close);
        assertFalse(DeviceSurface.controls(DeviceSurface.Kind.SPEAKER, "", false, null, null).reading.any());
        assertFalse(DeviceSurface.controls(DeviceSurface.Kind.PHONE, "", false, null, null).reading.any());
    }

    @Test public void withOnlyTurnAdvertisedOnlyThePageControlsArePresent() throws Exception {
        DeviceSurface.Controls turner = screen("{\"transport\":[\"play\"],\"reading\":[\"turn\"]}");
        assertTrue(turner.reading.turn);
        assertFalse(turner.reading.zoom || turner.reading.fit || turner.reading.pan || turner.reading.close);
        assertEquals(DeviceSurface.Face.READING, DeviceSurface.face(turner, false, reading(READING_SNAP)));
        DeviceSurface.Controls none = screen("{\"transport\":[\"play\"],\"input\":[\"navigate\"]}");
        assertFalse(none.reading.any());
        assertEquals("a screen that said it takes no reading command has no reading face",
                DeviceSurface.Face.PAD, DeviceSurface.face(none, true, reading(READING_SNAP)));
    }

    @Test public void theFaceThatIsNotUpKeepsItsPlaceInTheZone() {
        final int visible = 0, invisible = 4, gone = 8;
        assertArrayEquals(new int[] { invisible, invisible, visible }, DeviceSurface.faces(true, false, true, true));
        assertArrayEquals(new int[] { invisible, invisible, visible }, DeviceSurface.faces(true, true, true, true));
        assertArrayEquals(new int[] { visible, invisible, invisible }, DeviceSurface.faces(true, false, true, false));
        assertArrayEquals(new int[] { invisible, visible, invisible }, DeviceSurface.faces(true, true, true, false));
        assertArrayEquals(new int[] { invisible, gone, visible }, DeviceSurface.faces(false, false, true, true));
        assertArrayEquals("no reading face: the two faces as before", new int[] { visible, gone, gone }, DeviceSurface.faces(false, false, false, false));
        assertArrayEquals(new int[] { invisible, visible, gone }, DeviceSurface.faces(true, true, false, false));
    }

    @Test public void theRingTurnsThePageAtZoomOneAndPansWhenZoomedIn() throws Exception {
        DeviceSurface.ReadingKeys all = screen(null).reading;
        DeviceSurface.Reading whole = reading(READING_SNAP);
        assertArrayEquals(new String[] { "turn", "to", "prev" }, DeviceSurface.ringPress("left", whole, all));
        assertArrayEquals(new String[] { "turn", "to", "next" }, DeviceSurface.ringPress("right", whole, all));
        assertArrayEquals("up and down scroll a page fitted to its width", new String[] { "pan", "direction", "up" }, DeviceSurface.ringPress("up", whole, all));
        DeviceSurface.Reading zoomed = reading("{\"reading\":{\"page\":3,\"pageCount\":9,\"zoom\":1.5,\"fit\":\"width\"}}");
        assertTrue(zoomed.zoomed());
        assertArrayEquals(new String[] { "pan", "direction", "left" }, DeviceSurface.ringPress("left", zoomed, all));
        assertArrayEquals(new String[] { "pan", "direction", "down" }, DeviceSurface.ringPress("down", zoomed, all));
        DeviceSurface.ReadingKeys turnOnly = screen("{\"reading\":[\"turn\"]}").reading;
        assertArrayEquals("no pan to send: left still turns", new String[] { "turn", "to", "prev" }, DeviceSurface.ringPress("left", zoomed, turnOnly));
        assertNull(DeviceSurface.ringPress("up", zoomed, turnOnly));
        DeviceSurface.ReadingKeys panOnly = screen("{\"reading\":[\"pan\"]}").reading;
        assertArrayEquals(new String[] { "pan", "direction", "right" }, DeviceSurface.ringPress("right", whole, panOnly));
        assertNull(DeviceSurface.ringPress("sideways", whole, all));
        assertEquals("Previous page", DeviceSurface.ringSaid(DeviceSurface.ringPress("left", whole, all)));
        assertEquals("Next page", DeviceSurface.ringSaid(DeviceSurface.ringPress("right", whole, all)));
        assertEquals("Pan left", DeviceSurface.ringSaid(DeviceSurface.ringPress("left", zoomed, all)));
    }

    @Test public void aDocumentThatSaysWhatCanBeDoneShowsOnlyThoseKeys() throws Exception {
        DeviceSurface.Reading open = DeviceSurface.Reading.decode(
                reading("{\"reading\":{\"page\":4,\"actions\":[\"turn\",\"zoom\",\"move\"]}}").encode());
        DeviceSurface.ReadingKeys keys = screen(null).forDocument(open).reading;
        assertTrue(keys.turn && keys.zoom);
        assertFalse(keys.fit || keys.pan || keys.close);
        assertFalse("never a key the screen does not take", screen("{\"reading\":[\"turn\"]}").forDocument(open).reading.zoom);
        assertTrue("a document that does not say keeps the screen's own", screen(null).forDocument(reading(READING_SNAP)).reading.close);
        DeviceSurface.Reading fixed = reading("{\"reading\":{\"page\":4,\"actions\":[\"move\"]}}");
        assertEquals("nothing to press: the page is still shown", DeviceSurface.Face.READING, DeviceSurface.face(screen(null).forDocument(fixed), false, fixed));
    }

    @Test public void theFitKeyNamesTheFitItGoesTo() throws Exception {
        DeviceSurface.Reading page = reading(READING_SNAP);
        assertEquals("width", page.nextFit());
        assertEquals("Fit to width", page.fitSaid());
        DeviceSurface.Reading width = reading("{\"reading\":{\"page\":3,\"pageCount\":9,\"zoom\":1,\"fit\":\"width\"}}");
        assertEquals("page", width.nextFit());
        assertEquals("Fit to page", width.fitSaid());
    }

    @Test public void aDocumentRidesTheSessionExtrasAndBack() throws Exception {
        DeviceSurface.Reading back = DeviceSurface.Reading.decode(reading(READING_SNAP).encode());
        assertEquals(126, back.page);
        assertEquals(128, back.pageCount);
        assertEquals(1f, back.zoom, 0.001f);
        assertEquals("page", back.fit);
        assertNull(DeviceSurface.Reading.decode(""));
        assertNull(DeviceSurface.Reading.decode(null));
        assertNull(DeviceSurface.Reading.decode("junk"));
        assertEquals("", DeviceSurface.Reading.encode(null));
        DeviceSurface.Reading pair = DeviceSurface.Reading.decode(reading("{\"reading\":{\"page\":28,\"to\":29,\"pageCount\":100}}").encode());
        assertEquals("28\u201329 / 100", pair.pageLine());
        assertEquals("Pages 28\u201329 of 100", pair.pageSaid());
        assertEquals("a count the screen did not say is left out", "7", reading("{\"reading\":{\"page\":7}}").pageLine());
    }

    @Test public void aRowThatClosesDoesNotLookLikePlay() {
        java.util.List<DeviceSurface.AppControl> rows = DeviceSurface.AppControl.decode("{\"activityId\":\"a\",\"items\":["
                + "{\"id\":\"next\",\"label\":\"Next picture\"},{\"id\":\"close\",\"label\":\"Close\"},"
                + "{\"id\":\"leave\",\"label\":\"Leave game\",\"confirm\":true},{\"id\":\"started\",\"label\":\"Started\"}]}");
        assertEquals(R.drawable.dayside_np_next, rows.get(0).icon());
        assertEquals(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_close, rows.get(1).icon());
        assertEquals("one that asks first", dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_stop, rows.get(2).icon());
        assertEquals(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play, rows.get(3).icon());
    }

    @Test public void aScreenInUseIsSaidBeforeItsScreens() {
        assertEquals("Piano · A small tune", DeviceSurface.aboutLine(false, "Piano · A small tune", "TV on, Desk on"));
        assertEquals("TV on, Desk on", DeviceSurface.aboutLine(false, "", "TV on, Desk on"));
        assertEquals("what plays has the title", "TV on, Desk on", DeviceSurface.aboutLine(true, "Piano", "TV on, Desk on"));
        assertEquals("", DeviceSurface.aboutLine(false, "", ""));
    }

    /** A level cannot be worked out from one that was not read; a screen's own hardware step needs none. */
    @Test public void keysOnALevelNotReadTakeTheHardwareStepWhereThereIsOne() {
        assertEquals(DeviceSurface.VolumePath.HOME_STEP, DeviceSurface.keyVolumePath(DeviceSurface.Kind.SCREEN, true, null, true));
        assertEquals(DeviceSurface.VolumePath.SESSION, DeviceSurface.keyVolumePath(DeviceSurface.Kind.SCREEN, true, null, false));
        assertEquals(DeviceSurface.VolumePath.NONE, DeviceSurface.keyVolumePath(DeviceSurface.Kind.SCREEN, false, null, true));
        assertEquals(DeviceSurface.VolumePath.NONE, DeviceSurface.keyVolumePath(DeviceSurface.Kind.SPEAKER, true, null, true));
    }
}
