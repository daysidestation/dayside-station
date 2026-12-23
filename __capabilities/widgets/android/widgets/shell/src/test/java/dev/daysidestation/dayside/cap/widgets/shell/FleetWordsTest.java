package dev.daysidestation.dayside.cap.widgets.shell;

import static org.junit.Assert.assertEquals;

import org.json.JSONObject;
import org.junit.Test;

public class FleetWordsTest {
    private static final long NOW = java.time.Instant.parse("2026-12-08T20:00:00Z").toEpochMilli();

    @Test public void saysEachState() throws Exception {
        assertEquals("Online · Up 3 h", FleetWords.line(new JSONObject().put("state", "online").put("detail", "Up 3 h"), NOW));
        assertEquals("Last heard 2 h ago", FleetWords.line(new JSONObject().put("state", "quiet").put("lastSeenAt", "2026-12-08T18:00:00Z"), NOW));
        assertEquals("Offline · last heard 40 min ago", FleetWords.line(new JSONObject().put("state", "offline").put("lastSeenAt", "2026-12-08T19:20:00Z"), NOW));
        assertEquals("Not heard from yet", FleetWords.line(new JSONObject().put("state", "unknown"), NOW));
    }

    @Test public void agoInTheUnitThatReads() {
        assertEquals("just now", FleetWords.ago("2026-12-08T19:59:40Z", NOW));
        assertEquals("3 d ago", FleetWords.ago("2026-12-05T19:00:00Z", NOW));
        assertEquals("", FleetWords.ago("garbage", NOW));
    }

    @Test public void theEventsNoteSaysWhatTheListHolds() {
        assertEquals("12 events in the last day, newest first", FleetWords.eventsNote(12, 24, "", false));
        assertEquals("3 warnings and errors in the last day, newest first. Search to look through everything.", FleetWords.eventsNote(3, 24, "", true));
        assertEquals("No warnings or errors in the last day", FleetWords.eventsNote(0, 24, null, true));
        assertEquals("The newest 40 warnings and errors in the last day. Search to look through everything.", FleetWords.eventsNote(40, 24, "", true));
        assertEquals("Nothing with \u201cwifi\u201d in the last 6 h", FleetWords.eventsNote(0, 6, " wifi ", false));
        assertEquals("1 event with \u201cwifi\u201d in the last day", FleetWords.eventsNote(1, 24, "wifi", true));
    }

    @Test public void aTileSaysOneShortLine() throws Exception {
        assertEquals("6 speakers", FleetWords.tileLine(new JSONObject().put("state", "online").put("detail", "6 speakers"), NOW));
        assertEquals("Online", FleetWords.tileLine(new JSONObject().put("state", "online"), NOW));
        assertEquals("Offline 40 min ago", FleetWords.tileLine(new JSONObject().put("state", "offline").put("lastSeenAt", "2026-12-08T19:20:00Z"), NOW));
        assertEquals("Heard 2 h ago", FleetWords.tileLine(new JSONObject().put("state", "quiet").put("lastSeenAt", "2026-12-08T18:00:00Z"), NOW));
        assertEquals("Not heard yet", FleetWords.tileLine(new JSONObject().put("state", "unknown"), NOW));
    }
}
