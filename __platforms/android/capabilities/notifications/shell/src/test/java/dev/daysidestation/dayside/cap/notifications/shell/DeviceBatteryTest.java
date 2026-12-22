package dev.daysidestation.dayside.cap.notifications.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.util.List;

/** The Battery card on This device, from the payload's push-battery status. */
public class DeviceBatteryTest {
    private static JSONObject status(boolean economy) throws Exception {
        return new JSONObject().put("ok", true).put("economy", economy)
                .put("headline", economy ? "Saving battery since 2:05 PM: wake-ups over budget, 2 notifications shown smaller" : "Within the battery budget")
                .put("budgets", new JSONObject().put("wakeupsPerHour", 30).put("wakeLockMinPerDay", 10).put("cpuMinPerDay", 20))
                .put("rates", new JSONObject().put("wakeupsPerHour", 45.0).put("wakeLockMinPerDay", 4.8).put("cpuMinPerDay", -1))
                .put("downgrades", new JSONArray()
                        .put(new JSONObject().put("title", "Dryer is done").put("requested", "full-screen").put("at", 2L))
                        .put(new JSONObject().put("title", "").put("requested", "wake").put("at", 1L)));
    }

    @Test public void theHeadlineSplitsFromWhatIsOver() throws Exception {
        assertEquals("Saving battery since 2:05 PM", DeviceBattery.headline(status(true)));
        assertEquals("Wake-ups over budget, 2 notifications shown smaller", DeviceBattery.detail(status(true)));
        assertEquals("Within the battery budget", DeviceBattery.headline(status(false)));
        assertEquals("", DeviceBattery.detail(status(false)));
        assertEquals("Not measured yet", DeviceBattery.headline(new JSONObject().put("ok", false)));
        assertEquals("Not measured yet", DeviceBattery.headline(null));
    }

    @Test public void aMeasureOverBudgetFillsPastTheMark() throws Exception {
        DeviceBattery.Meter m = DeviceBattery.meters(status(true)).get(0);
        assertEquals("45 of 30 an hour", m.reading);
        assertTrue(m.over);
        assertEquals(1f, m.fill, 1e-6);
        assertEquals(30f / 45f, m.budgetAt, 1e-6);
    }

    @Test public void aMeasureUnderBudgetSitsBeforeTheMark() throws Exception {
        DeviceBattery.Meter m = DeviceBattery.meters(status(true)).get(1);
        assertEquals("4.8 of 10 min a day", m.reading);
        assertFalse(m.over);
        assertEquals(4.8f / 12.5f, m.fill, 1e-6);
        assertEquals(0.8f, m.budgetAt, 1e-6);
    }

    @Test public void anUnmeasuredMeterSaysSo() throws Exception {
        List<DeviceBattery.Meter> all = DeviceBattery.meters(status(true));
        assertEquals("Not measured", all.get(2).reading);
        assertFalse(all.get(2).measured);
        for (DeviceBattery.Meter m : DeviceBattery.meters(new JSONObject().put("rates", JSONObject.NULL))) assertFalse(m.measured);
    }

    @Test public void theCollapsedCardShowsTheMeasureNearestItsBudget() throws Exception {
        DeviceBattery.Meter m = DeviceBattery.closest(DeviceBattery.meters(status(true)));
        assertEquals("Wake-ups", m.name);
        assertEquals("Wake-ups: 150% of budget", DeviceBattery.summary(m));
        assertEquals("Nothing measured yet", DeviceBattery.summary(DeviceBattery.closest(
                DeviceBattery.meters(new JSONObject().put("rates", JSONObject.NULL)))));
    }

    @Test public void eachDowngradeSaysWhatItAskedFor() throws Exception {
        JSONArray d = DeviceBattery.downgrades(status(true));
        assertEquals("Dryer is done", DeviceBattery.downgradeTitle(d.getJSONObject(0)));
        assertEquals("(no title)", DeviceBattery.downgradeTitle(d.getJSONObject(1)));
        assertEquals("2:05 PM · asked full-screen", DeviceBattery.downgradeAsked(d.getJSONObject(0), "2:05 PM"));
    }
}
