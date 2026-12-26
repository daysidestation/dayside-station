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
        assertArrayEquals(new int[] { visible, invisible }, DeviceSurface.faces(true, false));
        assertArrayEquals(new int[] { invisible, visible }, DeviceSurface.faces(true, true));
        for (boolean up : new boolean[] { false, true }) {
            int[] f = DeviceSurface.faces(true, up);
            assertNotEquals(gone, f[0]);
            assertNotEquals(gone, f[1]);
            assertEquals("exactly one face is up", 1, (f[0] == visible ? 1 : 0) + (f[1] == visible ? 1 : 0));
        }
        // No D-pad (this phone, a speaker): the pad takes no room; the player face is the zone.
        assertArrayEquals(new int[] { visible, gone }, DeviceSurface.faces(false, false));
        assertArrayEquals(new int[] { visible, gone }, DeviceSurface.faces(false, true));
    }

    /**
     * The zone's height with each face up, as a FrameLayout measures it: every child that is not GONE counts.
     * The same both ways, so the rail and switch under it are at the same place in both modes.
     */
    @Test public void theZoneIsAsTallAsItsTallerFaceWhicheverIsUp() {
        int playerFace = 236, padFace = 188;
        for (int[] heights : new int[][] { { playerFace, padFace }, { padFace, playerFace } }) {
            int playerUp = zone(DeviceSurface.faces(true, false), heights);
            int padUp = zone(DeviceSurface.faces(true, true), heights);
            assertEquals(playerUp, padUp);
            assertEquals(Math.max(heights[0], heights[1]), padUp);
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
}
