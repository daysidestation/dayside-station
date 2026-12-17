package dev.daysidestation.dayside.cap.widgets.shell;

import static org.junit.Assert.assertEquals;

import org.json.JSONArray;
import org.junit.Test;

public class PlayingCountTest {
    private static final String LISTED = "[{\"id\":\"livingroom-tv\"},{\"id\":\"office-tv\"},{\"id\":\"speaker-blue\",\"type\":\"speaker\"}]";

    @Test public void countsOnlyThePlayersTheDevicesTabLists() {
        JSONArray playing = new JSONArray().put("livingroom-tv").put("speaker-blue").put("phone-owner");
        assertEquals(2, PlayingCount.of(playing, LISTED));
    }

    @Test public void withNoListKeptEveryIdHomeGaveCounts() {
        assertEquals(2, PlayingCount.of(new JSONArray().put("a").put("b").put("a"), ""));
    }

    @Test public void theIdsComeInTheDevicesListsOrder() {
        JSONArray playing = new JSONArray().put("speaker-blue").put("phone-owner").put("livingroom-tv");
        assertEquals(java.util.Arrays.asList("livingroom-tv", "speaker-blue"), PlayingCount.ids(playing, LISTED));
        assertEquals(java.util.Arrays.asList("b", "a"), PlayingCount.ids(new JSONArray().put("b").put("a").put("b"), ""));
    }

    @Test public void nothingPlayingIsZero() {
        assertEquals(0, PlayingCount.of(new JSONArray(), LISTED));
        assertEquals(0, PlayingCount.of(null, LISTED));
    }
}
