package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

import org.junit.Test;

/**
 * Phone 377: Now playing's transport taps logged as their words ("Play", "Next") or not at all, and Previous was dimmed
 * on a poem with nine played before it (long-form withholds the track skips; Previous had no command of its own).
 */
public class TransportTapsTest {
    private static String source(String name) throws Exception {
        return new String(Files.readAllBytes(Paths.get("src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/" + name)),
                StandardCharsets.UTF_8);
    }

    @Test public void eachTapLogsWhatItDoes() {
        assertEquals("play", TransportRow.tapControl(false));
        assertEquals("pause", TransportRow.tapControl(true));
        assertEquals("prev", TransportRow.PREV);
        assertEquals("next", TransportRow.NEXT);
        assertEquals("skip-10", TransportRow.BACK);
        assertEquals("skip+10", TransportRow.FORWARD);
    }

    @Test public void bothTransportsTagTheirButtons() throws Exception {
        for (String name : new String[] { "NowPlayingActivity.java", "CompactTransport.java" }) {
            String s = source(name);
            for (String tag : new String[] { "TransportRow.PREV)", "TransportRow.NEXT)", "TransportRow.tapControl(playing)" }) {
                assertTrue(name + " tags " + tag, s.contains(tag));
            }
            assertTrue(name, s.contains("TransportRow.BACK") && s.contains("TransportRow.FORWARD"));
        }
    }

    @Test public void previousIsEnabledAndSentByItsOwnCommandOnALongItem() throws Exception {
        String s = source("NowPlayingActivity.java");
        assertTrue(s.contains("enable(prev, hasItem && canSkipPrevious())"));
        assertTrue(s.contains("new SessionCommand(CarControls.PREV_ACTION, Bundle.EMPTY), Bundle.EMPTY)"));
        assertFalse("no Previous reads the withheld command alone", s.contains("hasItem && can(Player.COMMAND_SEEK_TO_PREVIOUS)"));
    }
}
