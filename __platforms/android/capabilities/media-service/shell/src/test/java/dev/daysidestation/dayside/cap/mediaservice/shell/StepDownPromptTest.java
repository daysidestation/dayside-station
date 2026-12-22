package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.junit.Test;

/** "Auto switched to 480p · Keep 720p" on Now playing when an automatic step down happens (the approved frame). */
public class StepDownPromptTest {
    final StepDownPrompt p = new StepDownPrompt();

    @Test public void aFreshStepDownPromptsOnceWithItsKeepAction() {
        StepDownPrompt.Shown s = p.check("plex:1", true, 1, 500, "480", "720");
        assertNotNull(s);
        assertEquals("Auto switched to 480p", s.words);
        assertEquals("Keep 720p", s.action);
        assertNull("the same step does not prompt again", p.check("plex:1", true, 1, 900, "480", "720"));
    }

    @Test public void aSecondStepPromptsAgain() {
        assertNotNull(p.check("plex:1", true, 1, 0, "720", "1080"));
        assertNotNull(p.check("plex:1", true, 2, 0, "480", "1080"));
    }

    @Test public void anOldStepIsNotNews() {
        // Now playing opened long after the step: the chip says it; the sheet still offers Keep.
        assertNull(p.check("plex:1", true, 1, StepDownPrompt.SHOW_MS + 1, "480", "720"));
    }

    @Test public void noStepDownNoPrompt() {
        assertNull(p.check("plex:1", false, 1, 0, "480", "720"));
        assertNull(p.check("plex:1", true, 0, 0, "480", "720"));
        assertNull(p.check("plex:1", true, 1, 0, "", "720"));
        assertNull(p.check("plex:1", true, 1, 0, "480", ""));
    }

    @Test public void anotherItemsStepIsItsOwn() {
        assertNotNull(p.check("plex:1", true, 1, 0, "480", "720"));
        assertNotNull(p.check("plex:2", true, 1, 0, "480", "720"));
    }

    /** The one notice's time (phone 385: about 4 s, was 6). */
    @Test public void itLastsTheNoticesTime() {
        assertEquals(4_000, StepDownPrompt.SHOW_MS);
    }
}
