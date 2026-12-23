package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.PlayButton;
import dev.daysidestation.dayside.shellkit.PlayWords;
import dev.daysidestation.dayside.shellkit.TargetPicker;

import static org.junit.Assert.*;

import org.junit.Test;

import java.util.Arrays;
import java.util.List;

public class PlayButtonTest {
    private static final String DOT = " · ";
    private static final PlayButton.Candidate NONE = PlayButton.Candidate.none();

    private static PlayButton.Candidate screen(String id, String name, PlayButton.Reach reach) { return new PlayButton.Candidate(id, name, reach); }

    private static final PlayButton.Candidate OFFICE = screen("office-tv", "Office Screen", PlayButton.Reach.ON);
    private static final PlayButton.Candidate OFFICE_OFF = screen("office-tv", "Office Screen", PlayButton.Reach.OFF);
    private static final PlayButton.Candidate LIVING = screen("livingroom-tv", "Living Room TV", PlayButton.Reach.UNKNOWN);
    private static final PlayButton.Candidate PHONE = new PlayButton.Candidate(PlayButton.PHONE, "This phone", PlayButton.Reach.ON);

    // ── where it plays ──

    @Test public void noSessionAndNothingRememberedIsThisPhone() {
        PlayButton.Target t = PlayButton.resolve(NONE, NONE, NONE, NONE);
        assertTrue(t.phone());
        assertEquals("This phone", t.name);
        assertEquals("", t.notice);
    }

    @Test public void aSessionOnAScreenIsThatScreen() {
        PlayButton.Target t = PlayButton.resolve(NONE, NONE, OFFICE, LIVING);
        assertEquals("office-tv", t.id);
        assertEquals("Office Screen", t.name);
        assertEquals("", t.notice);
    }

    @Test public void aScreenNotKnownEitherWayIsStillTheTarget() {
        assertEquals("livingroom-tv", PlayButton.resolve(NONE, NONE, screen("livingroom-tv", "Living Room TV", PlayButton.Reach.UNKNOWN), NONE).id);
    }

    @Test public void theControlledScreenOffIsThisPhoneWithTheNotice() {
        PlayButton.Target t = PlayButton.resolve(NONE, NONE, OFFICE_OFF, NONE);
        assertTrue(t.phone());
        assertEquals("Office Screen is off", t.notice);
    }

    @Test public void aScopedBrowseKeepsItsTargetWhateverElseIsKnown() {
        PlayButton.Target t = PlayButton.resolve(screen("kitchen", "Kitchen", PlayButton.Reach.UNKNOWN), PHONE, OFFICE, LIVING);
        assertEquals("kitchen", t.id);
        assertEquals("", t.notice);
    }

    @Test public void withNoSessionTheLastPickIsRememberedIfItIsNotOff() {
        assertEquals("livingroom-tv", PlayButton.resolve(NONE, NONE, NONE, LIVING).id);
        PlayButton.Target off = PlayButton.resolve(NONE, NONE, NONE, OFFICE_OFF);
        assertTrue("the remembered screen is off: this phone", off.phone());
        assertEquals("Office Screen is off", off.notice);
        assertTrue("This phone remembered", PlayButton.resolve(NONE, NONE, NONE, PHONE).phone());
    }

    @Test public void theControlledScreenComesBeforeTheRememberedPick() {
        assertEquals("office-tv", PlayButton.resolve(NONE, NONE, OFFICE, LIVING).id);
        assertEquals("controlled one off: the remembered one", "livingroom-tv", PlayButton.resolve(NONE, NONE, OFFICE_OFF, LIVING).id);
        assertEquals("and it still says why", "Office Screen is off", PlayButton.resolve(NONE, NONE, OFFICE_OFF, LIVING).notice);
    }

    @Test public void aPickOnThisPageWinsOverTheSessionEvenThisPhone() {
        assertTrue(PlayButton.resolve(NONE, PHONE, OFFICE, LIVING).phone());
        assertEquals("livingroom-tv", PlayButton.resolve(NONE, LIVING, OFFICE, NONE).id);
    }

    @Test public void offAtTheTapSaysItAndPlaysHere() {
        assertEquals("Office Screen is off" + DOT + "playing here", PlayButton.offAtTap("Office Screen", false));
        assertEquals("Office Screen can't be reached" + DOT + "playing here", PlayButton.offAtTap("Office Screen", true));
    }

    // ── the chip ──

    @Test public void theChipAlwaysNamesWhereItPlaysEvenThisPhone() {
        assertEquals(Arrays.asList("This phone", "Phone", ""), Arrays.asList(PlayButton.chipNames(PlayButton.resolve(NONE, NONE, NONE, NONE))));
        assertEquals(Arrays.asList("Office", ""), Arrays.asList(PlayButton.chipNames(PlayButton.resolve(NONE, NONE, OFFICE, NONE))));
        assertEquals("Living Room", PlayButton.shortName("Living Room TV"));
        assertEquals("Screen", PlayButton.shortName("Screen"));
        assertEquals("Kitchen", PlayButton.shortName("Kitchen"));
    }

    /** devices.yml short_name wins ("Piano" for "Piano Tablet"); without one the chip guesses from the name. */
    @Test public void theChipPrefersTheConfiguredShortNameAndElseGuesses() {
        PlayButton.Candidate piano = new PlayButton.Candidate("yellow-room-tablet", "Piano Tablet", "Piano", PlayButton.Reach.ON);
        for (PlayButton.Target t : new PlayButton.Target[] {
                PlayButton.resolve(piano, NONE, NONE, NONE),
                PlayButton.resolve(NONE, piano, NONE, NONE),
                PlayButton.resolve(NONE, NONE, piano, NONE),
                PlayButton.resolve(NONE, NONE, NONE, piano) }) {
            assertEquals("Piano", t.shortName);
            assertEquals(Arrays.asList("Piano", ""), Arrays.asList(PlayButton.chipNames(t)));
            // TalkBack says the place (PlaceLabel): no preposition configured is "on".
            assertEquals("Playing on piano. Change device", PlayButton.chipSpoken(t));
        }
        PlayButton.Candidate blank = new PlayButton.Candidate("office-tv", "Office Screen", " ", PlayButton.Reach.ON);
        assertEquals(Arrays.asList("Office", ""), Arrays.asList(PlayButton.chipNames(PlayButton.resolve(NONE, blank, NONE, NONE))));
        assertEquals("Piano", PlayButton.shortName("Piano Tablet", "Piano"));
        assertEquals("Office", PlayButton.shortName("Office Screen", ""));
        assertEquals("Office", PlayButton.shortName("Office Screen", null));
    }

    @Test public void theChipNeverGoesUnderATouchTarget() {
        assertTrue(PlayButton.chipFixed(1f, false) >= PlayButton.CHIP_MIN_DP);
    }

    // ── TalkBack ──

    @Test public void talkBackReadsTheWholeSentenceAndWhereItPlays() {
        ItemPage.SeasonButton b = ItemPage.seasonPrimary(Arrays.asList(new ItemPage.Episode(12, 1925, 1617, false, "2026-12-11 07:29:22")), 2f);
        PlayButton.Target office = PlayButton.resolve(NONE, NONE, OFFICE, NONE);
        assertEquals("Resume episode 12, 5 minutes left, at 2 times, on office", PlayButton.actionSpoken(b, office, 2f, "auto"));
        assertEquals("Resume episode 12, 5 minutes left, at 2 times, Audio only, on this phone",
                PlayButton.actionSpoken(b, PlayButton.resolve(NONE, NONE, NONE, NONE), 2f, "audio"));
        assertEquals("Playing on office. Change device", PlayButton.chipSpoken(office));
        // devices.yml preposition and short name: "Playing in office".
        PlayButton.Target in = PlayButton.resolve(NONE, NONE,
                new PlayButton.Candidate("office-tv", "Office Screen", "Office", "in", PlayButton.Reach.ON), NONE);
        assertEquals("in", in.preposition);
        assertEquals("Playing in office. Change device", PlayButton.chipSpoken(in));
        assertEquals("Resume episode 12, 5 minutes left, at 2 times, in office", PlayButton.actionSpoken(b, in, 2f, "auto"));
        assertEquals("Playing on this phone. Change device", PlayButton.chipSpoken(PlayButton.resolve(NONE, NONE, NONE, NONE)));
    }

    @Test public void theOptionsButtonSaysWhatIsNotTheDefault() {
        assertEquals("Playback options: default", PlayButton.howSpoken(1f, "auto", false));
        assertEquals("Playback options: 2 times speed, Audio only", PlayButton.howSpoken(2f, "audio", false));
        assertEquals("Playback options: shuffle, 480p", PlayButton.howSpoken(1f, "480", true));
    }

    // ── WHAT, HOW, WHERE ──

    @Test public void theHeadlineNamesWhatPlaysNext() {
        List<ItemPage.Episode> begun = Arrays.asList(new ItemPage.Episode(11, 1036, 0, true, ""), new ItemPage.Episode(12, 1925, 1617, false, "2026-12-11 07:29:22"));
        assertEquals("Resume 12", ItemPage.seasonPrimary(begun, 1f).headLong);
        assertEquals("Resume", ItemPage.seasonPrimary(begun, 1f).head);
        assertEquals("5 min left", ItemPage.seasonPrimary(begun, 1f).time);
        List<ItemPage.Episode> fresh = Arrays.asList(new ItemPage.Episode(1, 120, 0, false, ""), new ItemPage.Episode(2, 360, 0, false, ""));
        assertEquals("Play 1", ItemPage.seasonPrimary(fresh, 1f).headLong);
        List<ItemPage.Episode> next = Arrays.asList(new ItemPage.Episode(12, 120, 0, true, ""), new ItemPage.Episode(13, 360, 0, false, ""));
        assertEquals("Play 13", ItemPage.seasonPrimary(next, 1f).headLong);
        List<ItemPage.Episode> done = Arrays.asList(new ItemPage.Episode(1, 120, 0, true, ""), new ItemPage.Episode(2, 360, 0, true, ""));
        assertEquals("Start over", ItemPage.seasonPrimary(done, 1f).headLong);
        assertEquals("Shuffle How to Talk to Kids", PlayWords.shuffle("How to Talk to Kids").head);
        assertEquals("Shuffle Finlayson-Fife Courses", PlayWords.shuffle("Finlayson-Fife Courses").headLong);
    }

    @Test public void indicatorsAreOnlyWhatIsNotTheDefault() {
        assertEquals("", PlayButton.indicators(1f, "auto"));
        assertEquals("", PlayButton.indicators(-1f, null));
        assertEquals("2×", PlayButton.indicators(2f, "auto"));
        assertEquals("Audio", PlayButton.indicators(1f, "audio"));
        assertEquals("2×" + DOT + "480p", PlayButton.indicators(2f, "480"));
    }

    @Test public void aHoldOrTheOptionsButtonIsHowTheChipIsWhereATapPlays() {
        assertEquals(PlayButton.Does.PLAY, PlayButton.touch(PlayButton.Part.ACTION, false));
        assertEquals(PlayButton.Does.HOW, PlayButton.touch(PlayButton.Part.ACTION, true));
        assertEquals(PlayButton.Does.HOW, PlayButton.touch(PlayButton.Part.MORE, false));
        assertEquals(PlayButton.Does.WHERE, PlayButton.touch(PlayButton.Part.CHIP, false));
        assertEquals(PlayButton.Does.WHERE, PlayButton.touch(PlayButton.Part.CHIP, true));
    }

    // ── one line, whatever the width ──

    /** 8 dp a character for the headline, 6 for the detail, 7 for the chip's name, 1 px a dp. */
    private static final PlayButton.Measure M = new PlayButton.Measure() {
        @Override public float head(String s) { return 8 * s.length(); }
        @Override public float detail(String s) { return 6 * s.length(); }
        @Override public float chip(String s) { return 7 * s.length(); }
    };

    private static ItemPage.Words resume12() {
        return ItemPage.seasonPrimary(Arrays.asList(new ItemPage.Episode(12, 1925, 1617, false, "2026-12-11 07:29:22")), 2f);
    }

    private static ItemPage.Words resume() { return ItemPage.primary(false, false, 1617, 1925, 2f, "Ep"); }

    private static String[] phone() { return PlayButton.chipNames(PlayButton.resolve(NONE, NONE, NONE, NONE)); }

    private static String[] office() { return PlayButton.chipNames(PlayButton.resolve(NONE, NONE, OFFICE, NONE)); }

    private static void fits(String why, String head, String detail, String chip, PlayButton.Fit f) {
        assertEquals(why, head, f.head);
        assertEquals(why, detail, f.detail);
        assertEquals(why, chip, f.chip);
    }

    @Test public void withRoomEverythingShows() {
        fits("410", "Resume 12", "5 min left" + DOT + "2×", "This phone", PlayButton.fit(resume12(), "2×", phone(), 410, 1f, M));
    }

    @Test public void theTimeGoesFirstThenTheTitlePartTheIndicatorsStay() {
        fits("380: left goes", "Resume 12", "5 min" + DOT + "2×", "This phone", PlayButton.fit(resume12(), "2×", phone(), 380, 1f, M));
        fits("330: the time goes", "Resume 12", "2×", "This phone", PlayButton.fit(resume12(), "2×", phone(), 330, 1f, M));
        fits("305: the number goes", "Resume", "2×", "This phone", PlayButton.fit(resume12(), "2×", phone(), 305, 1f, M));
    }

    @Test public void thenTheChipShortensThenIsItsIconAloneTheOptionsAlwaysThere() {
        fits("280", "Resume", "2×", "Phone", PlayButton.fit(resume12(), "2×", phone(), 280, 1f, M));
        fits("230", "Resume", "2×", "", PlayButton.fit(resume12(), "2×", phone(), 230, 1f, M));
        fits("220: as little as it gets, the speed still there", "Resume", "2×", "", PlayButton.fit(resume12(), "2×", phone(), 220, 1f, M));
        assertTrue("⋮ is in the fixed part", PlayButton.leftFixed(1f) >= PlayButton.MORE_DP + PlayButton.DIVIDER_DP);
    }

    @Test public void theEpisodePageAt280And220() {
        fits("a screen at 280", "Resume", "2×", "Office", PlayButton.fit(resume(), "2×", office(), 280, 1f, M));
        fits("a screen at 220", "Resume", "2×", "", PlayButton.fit(resume(), "2×", office(), 220, 1f, M));
        fits("Audio stays too", "Resume", "2×" + DOT + "Audio", "", PlayButton.fit(resume(), "2×" + DOT + "Audio", office(), 220, 1f, M));
    }

    @Test public void atTheDefaultsThereIsNoIndicator() {
        ItemPage.Words w = ItemPage.primary(false, false, 0, 1925, 1f, "Ep");
        fits("wide", "Play", "32 min", "This phone", PlayButton.fit(w, "", phone(), 420, 1f, M));
        fits("narrow", "Play", "", "", PlayButton.fit(w, "", phone(), 150, 1f, M));
    }

    @Test public void openPlayerHasNoChip() {
        ItemPage.Words w = ItemPage.primary(true, false, 860, 1925, 2f, "Ep");
        PlayButton.Fit f = PlayButton.fit(w, "", null, 300, 1f, M);
        assertEquals("", f.detail);
        assertNull(f.chip);
    }

    /**
     * A page opened from a Continue card comes armed (phone 369): the chip is on the device the item was
     * left on, picked on this page, ahead of the controlled screen and the remembered pick; with no device
     * named, this phone. The button's words name the resume point ("Resume 70 · 1 min left").
     */
    @Test public void aContinueCardsPageIsArmedOnTheDeviceItWasLeftOn() {
        PlayButton.Candidate office = PlayButton.armedPick("office-tv", "Office Screen", "Office", "in");
        PlayButton.Candidate piano = new PlayButton.Candidate("piano", "Piano Tablet", PlayButton.Reach.ON);
        PlayButton.Target t = PlayButton.resolve(null, office, piano, piano);
        assertEquals("office-tv", t.id);
        assertEquals("in office", t.place());
        PlayButton.Candidate here = PlayButton.armedPick("", "", "", "");
        assertTrue(PlayButton.resolve(null, here, piano, piano).phone());
        assertTrue(PlayButton.resolve(null, PlayButton.armedPick("local", "", "", ""), piano, piano).phone());
        // A screen scoped by the page still wins (a Browse opened for one screen).
        assertEquals("piano", PlayButton.resolve(piano, office, null, null).id);

        PlayWords w = PlayButton.armedWords("Resume 70", "1 min left");
        assertEquals("Resume 70", w.headLong);
        assertEquals("Resume", w.head);
        assertEquals("1 min left", w.time);
        assertEquals("1 min", w.timeShort);
        assertEquals("Resume 70, 1 min left", w.spoken);
        PlayWords bare = PlayButton.armedWords("Resume", "");
        assertEquals("Resume", bare.headLong);
        assertEquals("", bare.timeShort);
    }

    /**
     * Phone 377: Remedy's poem 70, resumed from its Continue card, played alone ("History · 9", then "Then: Stop", Next
     * and the scope toggle with nothing to offer). The armed play names the page's list, so the collection is queued
     * from the poem on.
     */
    @Test public void theArmedPlayCarriesItsPagesList() {
        assertEquals("p:readalong:poetry/remedy/70|text:poem/remedy",
                PlayButton.armedPlayId("p:readalong:poetry/remedy/70", "c:text:poem/remedy"));
        assertEquals("a book's part, its book", "p:plex:502|plex:500", PlayButton.armedPlayId("p:plex:502", "c:plex:500"));
        assertEquals("already in a list", "p:plex:901|plex:900", PlayButton.armedPlayId("p:plex:901|plex:900", "c:plex:900"));
        assertEquals("no list page", "p:plex:600", PlayButton.armedPlayId("p:plex:600", "p:plex:600"));
        assertEquals("p:plex:600", PlayButton.armedPlayId("p:plex:600", ""));
        assertEquals("the item is the page", "p:plex:500", PlayButton.armedPlayId("p:plex:500", "c:plex:500"));
        assertEquals("a container plays whole", "c:plex:500", PlayButton.armedPlayId("c:plex:500", "c:plex:700"));
    }

    @Test public void aPickHoldsOnTheNextPageWhileTheSameScreenIsControlled() {
        long at = 1_000_000L;
        assertTrue(PlayButton.pickHolds("headset", at, "headset", at + 60_000));
        assertFalse("another screen controlled since", PlayButton.pickHolds("headset", at, "office", at + 60_000));
        assertFalse("picked with nothing controlled", PlayButton.pickHolds("", at, "headset", at + 60_000));
        assertFalse("long ago", PlayButton.pickHolds("headset", at, "headset", at + PlayButton.PICK_HOLDS_MS));
    }
}
