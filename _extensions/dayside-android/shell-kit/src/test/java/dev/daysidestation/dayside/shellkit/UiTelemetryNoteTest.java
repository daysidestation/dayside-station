package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

public class UiTelemetryNoteTest {
    @Test public void pairsBecomeDataAndANullValueIsLeftOut() throws Exception {
        JSONObject d = UiTelemetry.data("device", "office-tv", "ok", true, "ms", 230, "code", null);
        assertEquals("office-tv", d.getString("device"));
        assertTrue(d.getBoolean("ok"));
        assertEquals(230, d.getInt("ms"));
        assertFalse(d.has("code"));
    }

    @Test public void aTransitionIsRecordedOnlyWhenTheValueChanges() {
        String key = "test.reach." + System.nanoTime();
        assertTrue(UiTelemetry.transition("Test", "remote.reach", key, "IDLE"));
        assertFalse(UiTelemetry.transition("Test", "remote.reach", key, "IDLE"));
        assertTrue(UiTelemetry.transition("Test", "remote.reach", key, "OFF"));
    }
}
