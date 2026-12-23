package dev.daysidestation.dayside.cap.notifications.shell;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * The Battery card on This device, from the push link's battery status (the payload's port
 * push-battery, {"op":"status"}): a headline, and each measure of the last sample as a meter
 * against its budget. Pure, so every state is checked in a JVM test.
 */
final class DeviceBattery {
    private DeviceBattery() { }

    /** One measure against its budget. {@code fill} and {@code budgetAt} are fractions of the track. */
    static final class Meter {
        final String name, reading;
        final float fill, budgetAt;
        final boolean measured, over;
        /** The measure as a percentage of its budget; -1 when not measured. */
        final int percent;

        Meter(String name, String reading, float fill, float budgetAt, boolean measured, boolean over, int percent) {
            this.name = name; this.reading = reading; this.fill = fill; this.budgetAt = budgetAt;
            this.measured = measured; this.over = over; this.percent = percent;
        }
    }

    /** "Within budget", "Saving battery since 2:05 PM", or that nothing is measured yet. */
    static String headline(JSONObject status) {
        if (status == null || !status.optBoolean("ok")) return "Not measured yet";
        String h = status.optString("headline", "");
        if (h.isEmpty()) return "Not measured yet";
        int colon = h.indexOf(": ");
        return colon > 0 ? h.substring(0, colon) : h;
    }

    /** What is over budget, after the headline's colon: "wake-ups over budget, 2 notifications shown smaller". */
    static String detail(JSONObject status) {
        String h = status == null ? "" : status.optString("headline", "");
        int colon = h.indexOf(": ");
        if (colon < 0) return "";
        String d = h.substring(colon + 1).trim();
        return d.isEmpty() ? "" : Character.toUpperCase(d.charAt(0)) + d.substring(1);
    }

    static boolean saving(JSONObject status) {
        return status != null && status.optBoolean("economy");
    }

    /** The three meters, in order; each "not measured" until the first sample. */
    static List<Meter> meters(JSONObject status) {
        JSONObject r = status == null ? null : status.optJSONObject("rates");
        JSONObject b = status == null ? null : status.optJSONObject("budgets");
        List<Meter> out = new ArrayList<>();
        out.add(meter("Wake-ups", "an hour", r, b, "wakeupsPerHour"));
        out.add(meter("Kept awake", "min a day", r, b, "wakeLockMinPerDay"));
        out.add(meter("Processor", "min a day", r, b, "cpuMinPerDay"));
        return out;
    }

    /**
     * A meter's track runs to 125% of the budget, or further when the measure is past that, so the
     * budget mark always sits inside the track and an overrun shows past it.
     */
    static Meter meter(String name, String unit, JSONObject rates, JSONObject budgets, String key) {
        double value = rates == null ? -1 : rates.optDouble(key, -1);
        int budget = budgets == null ? 0 : budgets.optInt(key, 0);
        if (value < 0 || budget <= 0) return new Meter(name, "Not measured", 0f, budget > 0 ? 0.8f : 0f, false, false, -1);
        double scale = Math.max(budget * 1.25, value);
        boolean over = value > budget;
        return new Meter(name, number(value) + " of " + budget + " " + unit,
                (float) (value / scale), (float) (budget / scale), true, over, (int) Math.round(value * 100 / budget));
    }

    /** The measure nearest its budget, or furthest past it: the one the collapsed card shows. Null when none is measured. */
    static Meter closest(List<Meter> meters) {
        Meter best = null;
        for (Meter m : meters) if (m.measured && (best == null || m.percent > best.percent)) best = m;
        return best;
    }

    /** The collapsed card's line: "Kept awake: 117% of budget", or that nothing is measured yet. */
    static String summary(Meter closest) {
        return closest == null ? "Nothing measured yet" : closest.name + ": " + closest.percent + "% of budget";
    }

    /** One push shown smaller: its title and what it asked for. */
    static String downgradeTitle(JSONObject d) {
        String title = d.optString("title", "");
        return title.isEmpty() ? "(no title)" : title;
    }

    static String downgradeAsked(JSONObject d, String time) {
        return time + " · asked " + d.optString("requested", "?");
    }

    static JSONArray downgrades(JSONObject status) {
        JSONArray a = status == null ? null : status.optJSONArray("downgrades");
        return a == null ? new JSONArray() : a;
    }

    private static String number(double v) {
        return v == Math.rint(v) ? String.valueOf((long) v) : String.format(Locale.ROOT, "%.1f", v);
    }
}
