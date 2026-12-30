package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.ShowContext;
import dev.daysidestation.dayside.shellkit.TextIds;

import static org.junit.Assert.*;

import org.junit.Test;

/** A screen that reports off: Resume on this phone and Choose device in place of the transport (the approved frame). */
public class ScreenOffTest {
    static ScreenOff.Place lecture(float rate) {
        return new ScreenOff.Place("office-tv", "plex:900", "Episode 11", "https://art/900.jpg", true, true, "", 986_000);
    }

    @Test public void anOffScreenWithWhatWasOnItShowsTheTwoActions() {
        assertTrue(ScreenOff.showsActions(true, "OFF", lecture(2f), "office-tv"));
        assertTrue(ScreenOff.showsActions(true, "NOT_ON", lecture(2f), "office-tv"));
    }

    @Test public void notOffNotARemoteOrNothingKnownShowsNone() {
        assertFalse(ScreenOff.showsActions(true, "ON", lecture(2f), "office-tv"));
        assertFalse(ScreenOff.showsActions(true, "IDLE", lecture(2f), "office-tv"));
        assertFalse(ScreenOff.showsActions(true, "", lecture(2f), "office-tv"));
        assertFalse(ScreenOff.showsActions(false, "OFF", lecture(2f), "office-tv"));
        assertFalse(ScreenOff.showsActions(true, "OFF", null, "office-tv"));
        // What was on another screen is not this one's.
        assertFalse(ScreenOff.showsActions(true, "OFF", lecture(2f), "kitchen-tv"));
    }

    @Test public void theWordsNameTheScreen() {
        assertEquals("Resume on this phone", ScreenOff.RESUME);
        assertEquals("Choose device", ScreenOff.CHOOSE);
        assertEquals("Office Screen is off", ScreenOff.line("Office Screen"));
    }

    /** The place, never the screen's rate: the course's remembered rate applies here (ContextSpeedTest). */
    @Test public void resumingHerePlaysTheItemAtTheScreensPlace() {
        ScreenOff.Place p = lecture(2f);
        assertEquals("p:plex:900", p.playId());
        assertEquals(986_000, p.positionMs);
    }

    @Test public void aTextItemResumesUnderItsCanonicalLeaf() {
        ScreenOff.Place talk = new ScreenOff.Place("office-tv", "plex:77", "A talk", "", false, true, "talk", 1000);
        assertEquals("p:" + TextIds.leafCanonical("plex:77"), talk.playId());
    }

    /**
     * Phone 361: Resume on this phone is the same item. A screen playing a course at Audio only may not report a video
     * format; an item that names its show is still asked for as video, so home's audio-only profile never answers it.
     */
    @Test public void aCourseEpisodeResumesAsVideoEvenWhenTheScreenDidNotSaySo() {
        ScreenOff.Place said = new ScreenOff.Place("office-tv", "plex:900", "Episode 11", "", false, true, "", 23_000);
        ShowContext course = ShowContext.decode("{\"showId\":\"plex:226458\",\"seasonId\":\"plex:643859\"}");
        assertTrue(ScreenOff.resumesAsVideo(said, course));
        assertTrue(ScreenOff.resumesAsVideo(lecture(2f), ShowContext.NONE));
        assertFalse("a song is never asked as video", ScreenOff.resumesAsVideo(said, ShowContext.NONE));
        assertFalse(ScreenOff.resumesAsVideo(null, course));
    }

    /** -1 asks for the saved place; 0 would be from the start. */
    @Test public void aPlaceTheScreenNeverSaidIsLeftToTheSavedOne() {
        assertEquals(-1, new ScreenOff.Place("office-tv", "plex:900", "Episode 11", "", true, true, "", -1).positionMs);
    }
}
