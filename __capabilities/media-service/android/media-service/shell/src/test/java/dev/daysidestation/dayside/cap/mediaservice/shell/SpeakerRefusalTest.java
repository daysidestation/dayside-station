package dev.daysidestation.dayside.cap.mediaservice.shell;

import org.junit.Test;
import static org.junit.Assert.*;

public class SpeakerRefusalTest {
    @Test public void unsupportedClipKeepsTheStationsWordsWithoutRetry() {
        Starting start = new Starting("speaker-test", "", "Boats", "", "", 0);
        start.speaker = new StartEvidence(new String[]{"play", "files:video/clips/boats.mp4", ""}, false, 0);
        start.refuseSpeaker("Speakers cannot play local clips.", true);
        assertEquals("Speakers cannot play local clips.", start.failedLine("Test"));
        assertFalse(start.canRetrySpeaker());
    }

    @Test public void transientRefusalRetainsRetry() {
        Starting start = new Starting("speaker-test", "", "Music", "", "", 0);
        start.speaker = new StartEvidence(new String[]{"play", "plex:42", ""}, false, 0);
        start.refuseSpeaker("The speaker is busy", false);
        assertEquals("The speaker is busy", start.failedLine("Test"));
        assertTrue(start.canRetrySpeaker());
    }

    @Test public void rejectUnsupportedSourceBeforePausing() {
        assertTrue(StartEvidence.moveRefusal("files:video/clips/boats.mp4", "").contains("local clips"));
        assertFalse(StartEvidence.moveRefusal("plex:42", "files:video/clips").isEmpty());
        assertFalse(StartEvidence.moveRefusal("other:item", "plex:7").isEmpty());
        assertEquals("", StartEvidence.moveRefusal("plex:42", "watchlist:queue_1"));
        assertEquals("", StartEvidence.moveRefusal("plex:42", "plex:7"));
        assertEquals("", StartEvidence.moveRefusal("plex:42", ""));
    }
}
