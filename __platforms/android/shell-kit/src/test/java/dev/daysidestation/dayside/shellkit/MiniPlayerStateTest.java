package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.*;

import org.junit.Test;

public class MiniPlayerStateTest {
    private static NowPlayingNote.Entry e(String target, String title, boolean playing, long at, boolean starting, String detail) {
        return new NowPlayingNote.Entry(target, "Office", title, "Boethius", "", playing, false, 0, 60_000, at, null, starting, detail);
    }

    @Test public void upWhenThereIsAnItemNeverNothingPlaying() {
        assertFalse(MiniPlayerState.shown(null, "", 0));
        assertTrue(MiniPlayerState.shown(e("local", "Book", false, 0, false, ""), "", 10));
    }

    /** A paused item is up like a playing one; with no entry and a saved queue the screen wakes the service. */
    @Test public void pausedShowsAndAMissingEntryWakesTheSavedQueue() {
        assertTrue(MiniPlayerState.shown(e("local", "Spindrift", false, 0, false, ""), "", 600_000));
        assertTrue(MiniPlayerState.shown(e("local", "Spindrift", true, 0, false, ""), "", 600_000));
        assertTrue(MiniPlayerState.wake(null, true));
        assertFalse(MiniPlayerState.wake(null, false));
        assertFalse(MiniPlayerState.wake(e("local", "Spindrift", false, 0, false, ""), true));
    }

    @Test public void aSwipeDownHoldsUntilTheNextItem() {
        NowPlayingNote.Entry a = e("local", "Book", true, 0, false, "");
        String hid = MiniPlayerState.key(a);
        assertFalse(MiniPlayerState.shown(a, hid, 10));
        assertTrue(MiniPlayerState.shown(e("local", "Next book", true, 0, false, ""), hid, 10));
    }

    @Test public void theSecondLine() {
        assertEquals("Starting…", MiniPlayerState.line(e("local", "Book", false, 0, true, "")));
        assertEquals("On Office", MiniPlayerState.line(e("tv", "Book", true, 0, false, "")));
        assertEquals("Chapter 2 of 9", MiniPlayerState.line(e("local", "Book", true, 0, false, "Chapter 2 of 9")));
        assertEquals("Boethius", MiniPlayerState.line(e("local", "Book", true, 0, false, "")));
    }

    /** A magazine open on a screen has no Play; everything else keeps it, dimmed while it has no player. */
    @Test public void playOnlyForWhatCanBePlayed() {
        assertTrue(MiniPlayerState.offersPlay(e("tv", "Film", false, 0, false, "")));
        assertTrue(MiniPlayerState.offersPlay(with(true)));
        assertFalse(MiniPlayerState.offersPlay(with(false)));
    }

    private static NowPlayingNote.Entry with(boolean plays) {
        return new NowPlayingNote.Entry("tv", "Office", "August 2010", "", "", false, false, 0, -1, 0, new NowPlayingNote.Transport() {
            @Override public void playPause() { }
            @Override public void next() { }
            @Override public boolean canPlayPause() { return plays; }
        }, false, "");
    }

    @Test public void aStartThatNeverPlaysGoes() {
        NowPlayingNote.Entry s = e("local", "Book", false, 0, true, "");
        assertTrue(MiniPlayerState.shown(s, "", 1000));
        assertFalse(MiniPlayerState.shown(s, "", MiniPlayerState.STARTING_MS + 1));
    }

    /** Play/Pause flips at once and the player's next report has the last word. */
    @Test public void playPauseIsOptimistic() {
        NowPlayingNote.Entry playing = e("local", "Book", true, 100, false, "");
        assertFalse(MiniPlayerState.playing(playing, 200, false));
        assertTrue(MiniPlayerState.playing(e("local", "Book", true, 300, false, ""), 200, false));
        assertTrue(MiniPlayerState.playing(playing, -1, false));
    }

    @Test public void aShareStartSaysItsLiveLineInTheBar() {
        assertEquals("Fetching 40%", MiniPlayerState.line(e("local", "A clip", false, 0, true, "Fetching 40%")));
        assertEquals("Starting…", MiniPlayerState.line(e("local", "A clip", false, 0, true, "")));
    }

    /** A film says its year and the time left, never the cast its file carries (phone 387). */
    @Test public void aVideoSaysItsContextAndTimeLeft() {
        assertEquals("1990 · 10 min left", MiniPlayerState.videoLine("1990", 93 * 60_000L, 103 * 60_000L));
        assertEquals("10 min left", MiniPlayerState.videoLine("", 93 * 60_000L, 103 * 60_000L));
        assertEquals("1990", MiniPlayerState.videoLine("1990", 0, -1));
        NowPlayingNote.Entry film = new NowPlayingNote.Entry("local", "", "Home Alone", "1990", "", true, false,
                93 * 60_000L, 103 * 60_000L, 0, null, false, "", "plex:1", "", true, "");
        assertEquals("1990 · 10 min left", MiniPlayerState.line(film));
    }

    @Test public void aPlaceNotSaidCountsNothingDown() {
        NowPlayingNote.Entry film = new NowPlayingNote.Entry("tv", "Office", "Harbor", "", "", true, false, -1, 103 * 60_000L, 0, null);
        assertEquals("1990", MiniPlayerState.videoLine("1990", -1, 103 * 60_000L));
        assertEquals("it does not start counting from 0", -1, film.positionAt(5_000));
        assertEquals(-1f, film.fractionAt(5_000), 0);
    }
}
