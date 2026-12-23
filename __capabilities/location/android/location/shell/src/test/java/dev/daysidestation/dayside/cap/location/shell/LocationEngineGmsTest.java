package dev.daysidestation.dayside.cap.location.shell;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

public class LocationEngineGmsTest {
    @Test public void restoreWatchesNoActivityAndTakesTheUnknownRowWhileTheActivitySwitchIsOff() throws Exception {
        JSONObject off = new JSONObject().put("trail", true).put("activity", false);
        assertFalse(LocationEngineGms.watchesActivity(off));
        assertEquals("unknown", LocationEngineGms.restoreActivity(off, "in_vehicle"));
        JSONObject on = new JSONObject().put("trail", true).put("activity", true);
        assertTrue(LocationEngineGms.watchesActivity(on));
        assertEquals("in_vehicle", LocationEngineGms.restoreActivity(on, "in_vehicle"));
    }

    /** A table written before the activity field existed: the activity was always watched then. */
    @Test public void aTableWithNoActivityFieldWatchesActivity() throws Exception {
        JSONObject older = new JSONObject().put("trail", true);
        assertTrue(LocationEngineGms.watchesActivity(older));
        assertEquals("walking", LocationEngineGms.restoreActivity(older, "walking"));
    }
}
