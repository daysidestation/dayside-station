package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.junit.Test;

public class PlayCueTest {
    @Test public void theRingSpinsWhileAPlayOrPauseGapIsOpen() {
        assertTrue(PlayCue.spins("Starting\u2026"));
        assertTrue(PlayCue.spins("Pausing\u2026"));
        assertFalse("another control's cue is not the play button's", PlayCue.spins("Starting Second Episode\u2026"));
        assertFalse(PlayCue.spins("Seeking to 1:20\u2026"));
        assertFalse(PlayCue.spins(""));
        assertFalse(PlayCue.spins(null));
    }

    @Test public void theButtonIsBetweenWhileStartingOrLoading() {
        assertTrue("a tapped item not landed", PlayCue.between("", true, false));
        assertTrue("asked to play, still loading", PlayCue.between("", false, true));
        assertTrue("a screen's gap", PlayCue.between("Pausing\u2026", false, false));
        assertFalse("playing or paused", PlayCue.between("", false, false));
    }
}
